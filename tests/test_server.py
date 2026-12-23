import http.client
import io
import json
import os
import re
import socket
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "server"))

import qr  # noqa: E402
import serve  # noqa: E402

KEY = "TESTKEY23456"
APP = "https://someone.github.io/poco-workout-tracker/"


def session(record_id="s1", u=1, **more):
    return {"id": record_id, "u": u, "start": 1_700_000_000_000, "date": "2026-12-21", "dayName": "تمرين أ",
            "items": [{"exId": "dip", "sets": [{"kg": 5, "reps": 8}, {"reps": 7}]}], **more}


def body(since=None, names=None, **records):
    return {"v": 3, "device": "phone", "since": since, "records": records, "names": names or {}}


class ServerCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = folder.name
        for stream in ("stdout", "stderr"):
            patcher = mock.patch.object(sys, stream, io.StringIO())
            patcher.start()
            self.addCleanup(patcher.stop)
        self.start()

    def start(self):
        self.storage = serve.Storage(self.dir, self.dir)
        self.server = serve.Server(("127.0.0.1", 0), self.storage, KEY, APP)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.addCleanup(self.stop)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def request(self, method, path, data=None, headers=None, timeout=5):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        try:
            connection.request(method, path, data, {"X-Poco-Key": KEY, **(headers or {})} if method == "POST" else headers or {})
            response = connection.getresponse()
            return response.status, response.read(), response.headers
        finally:
            connection.close()

    def sync(self, payload, **headers):
        status, reply, _ = self.request("POST", "/api/sync", json.dumps(payload), headers)
        return status, json.loads(reply)

    def path(self, *parts):
        return os.path.join(self.dir, *parts)

    def text(self, *parts):
        with open(self.path(*parts), encoding="utf-8") as f:
            return f.read()

    def write(self, name, text):
        with open(self.path(name), "w", encoding="utf-8") as f:
            f.write(text)


class Acceptance11(ServerCase):
    def test_idle_connections_do_not_block(self):
        idle = [socket.create_connection(("127.0.0.1", self.port)) for _ in range(20)]
        idle[0].sendall(b"POST /api/sync HTTP/1.1\r\nHost: localhost\r\nContent-Length: 50\r\n\r\n{")
        started = time.monotonic()
        self.assertEqual(self.request("GET", "/")[0], 200)
        self.assertEqual(self.sync(body())[0], 200)
        self.assertLess(time.monotonic() - started, 2)
        for connection in idle:
            connection.close()

    def test_silent_connection_is_dropped(self):
        with mock.patch.object(serve.Handler, "timeout", 0.3):
            with socket.create_connection(("127.0.0.1", self.port), timeout=3) as idle:
                self.assertEqual(idle.recv(10), b"")

    def test_body_limits(self):
        self.assertEqual(self.request("POST", "/api/sync", b"x" * (6 * 1024 * 1024))[0], 413)
        self.assertEqual(self.request("POST", "/api/sync", headers={"Content-Length": "999999999999"})[0], 413)
        for bad in ("abc", "-5", ""):
            self.assertEqual(self.request("POST", "/api/sync", headers={"Content-Length": bad})[0], 400, bad)

    def test_only_app_files_are_served(self):
        self.sync(body(sessions=[session()]))
        for path in ("/.git/config", "/workout_progress.json", "/../workout_progress.json", "/server/serve.py", "/js/", "/js/../server/serve.py",
                     "/workout_backups/server.json", "/README.md", "/api/sync", "/api/load-progress", "/%2e%2e/workout_log.md", "/tests/helpers.js"):
            self.assertEqual(self.request("GET", path)[0], 404, path)

    def test_wrong_key(self):
        self.assertEqual(self.sync(body(sessions=[session()]), **{"X-Poco-Key": "NOPE"})[0], 401)
        self.assertEqual(self.sync(body(), **{"X-Poco-Key": ""})[0], 401)
        self.assertFalse(os.path.exists(self.path("workout_progress.json")))
        self.assertEqual(self.request("POST", "/api/save-progress", b"{}")[0], 404, "a v1 page still open cannot overwrite anything")

    def test_failed_save_leaves_everything_intact(self):
        self.sync(body(sessions=[session()]))
        before, memory = self.text("workout_progress.json"), self.storage.state
        with mock.patch.object(serve.os, "replace", side_effect=OSError("disk full")):
            self.assertEqual(self.sync(body(sessions=[session("s2")]))[0], 500)
        self.assertEqual(self.text("workout_progress.json"), before)
        self.assertIs(self.storage.state, memory)
        status, reply = self.sync(body(sessions=[session("s2")]))
        self.assertEqual((status, len(json.loads(self.text("workout_progress.json"))["sessions"])), (200, 2), "the retry works")

    def test_invalid_uploads_change_nothing(self):
        self.sync(body(sessions=[session()]))
        before = self.text("workout_progress.json")
        bad = [b"", b"{", b"[]", b"{}", b'{"v":3}', b"\xff\xfe", b"[" * 100000, b'{"v":3,"records":{"sessions":[]},"x":NaN}', b'{"v":3,"records":{"x":[]}}',
               b'{"v":3,"records":{"sessions":{}}}', b'{"v":3,"records":{"body":[{"id":"a","u":1e999}]}}',
               *(json.dumps(body(sessions=[s])).encode() for s in (
                   None, {}, session(u=-1), session(u="5"), session(u=True), session("../x"), session("a" * 81), session(date="x"), session(start=None),
                   session(items=[1]), session(items=[{"exId": "x", "sets": [{"kg": "20"}]}])))]
        for data in bad:
            self.assertEqual(self.request("POST", "/api/sync", data)[0], 400, data[:80])
        self.assertEqual(self.text("workout_progress.json"), before)


class Requests(ServerCase):
    def test_origins_and_host(self):
        app = "https://someone.github.io"
        status, _, headers = self.request("OPTIONS", "/api/sync", headers={"Origin": app, "Access-Control-Request-Private-Network": "true"})
        self.assertEqual((status, headers["Access-Control-Allow-Origin"], headers["Access-Control-Allow-Private-Network"]), (204, app, "true"))
        self.assertIn("X-Poco-Key", headers["Access-Control-Allow-Headers"])
        self.assertEqual(self.request("POST", "/api/sync", json.dumps(body()), {"Origin": app})[0], 200)
        self.assertEqual(self.request("POST", "/api/sync", json.dumps(body()), {"Origin": f"http://127.0.0.1:{self.port}"})[0], 200)
        for origin in ("https://evil.example", "null", "https://someone.github.io.evil.example"):
            status, _, headers = self.request("POST", "/api/sync", json.dumps(body()), {"Origin": origin, "Content-Type": "text/plain"})
            self.assertEqual((status, headers["Access-Control-Allow-Origin"]), (403, None))
        self.assertEqual(self.request("GET", "/", headers={"Host": "evil.example"})[0], 403)

    def test_app_files_types_and_version(self):
        with open(os.path.join(ROOT, "app-files.json"), encoding="utf-8") as f:
            for name in json.load(f):
                status, data, headers = self.request("GET", f"/{name}?v=1")
                self.assertEqual((status, len(data)), (200, os.path.getsize(os.path.join(ROOT, name))), name)
        self.assertEqual(self.request("GET", "/js/main.js")[2]["Content-Type"], "text/javascript; charset=utf-8")
        self.assertRegex(self.request("GET", "/sw.js")[1].decode(), r"const VERSION = '[0-9a-f]{12}';")
        self.assertEqual(json.loads(self.request("GET", "/app-address.json")[1]), {"app": APP})


class Merging(ServerCase):
    def test_empty_client_only_receives(self):
        self.sync(body(sessions=[session("s1"), session("s2")]))
        before = self.text("workout_progress.json")
        status, reply = self.sync(body())
        self.assertEqual((status, len(reply["records"]["sessions"])), (200, 2))
        self.assertEqual(self.text("workout_progress.json"), before)
        self.assertNotIn(self.dir, json.dumps(reply), "no paths in answers")

    def test_cursor_sends_only_news(self):
        _, first = self.sync(body(sessions=[session("s1", u=500)]))
        self.assertEqual(first["records"]["sessions"], [], "own records are not echoed")
        self.sync(body(sessions=[session("old-edit", u=1)]))
        _, news = self.sync(body(since=first["cursor"]))
        self.assertEqual([s["id"] for s in news["records"]["sessions"]], ["old-edit"], "an old timestamp arriving late is still news")
        self.assertEqual(self.sync(body(since=news["cursor"]))[1]["records"]["sessions"], [])

    def test_newest_wins_and_losers_are_kept(self):
        _, first = self.sync(body(sessions=[session(u=5, note="a")]))
        _, reply = self.sync(body(since=first["cursor"], sessions=[session(u=3, note="late")]))
        self.assertEqual(reply["records"]["sessions"][0]["note"], "a", "the sender gets the winning version")
        self.sync(body(since=first["cursor"], sessions=[session(u=6, note="b")]))
        self.sync(body(since=first["cursor"], sessions=[session(u=9, note="", **{"del": True})]))
        lost = [json.loads(line)["lost"]["note"] for line in self.text("workout_backups", next(
            n for n in os.listdir(self.path("workout_backups")) if n.startswith("conflicts"))).splitlines()]
        self.assertEqual(lost, ["late", "b"], "a normal edit is not a conflict, a blind one is")
        self.assertTrue(json.loads(self.text("workout_progress.json"))["sessions"][0]["del"])

    def test_restart_keeps_state_and_cursor(self):
        _, first = self.sync(body(sessions=[session()], names={"dip": "المتوازي"}))
        self.start()
        _, reply = self.sync(body(since=first["cursor"]))
        self.assertEqual((reply["records"]["sessions"], reply["cursor"]), ([], first["cursor"]))
        self.assertEqual(self.sync(body(since="other:9"))[1]["reset"], True)
        self.assertIn("المتوازي", self.text("workout_log.md"))

    def test_v1_file_is_handed_over_and_kept(self):
        old = json.dumps({"history": [{"id": "sess_1"}], "plan": {}})
        self.write("workout_progress.json", old)
        self.start()
        _, reply = self.sync(body())
        self.assertEqual(reply["legacy"]["history"], [{"id": "sess_1"}])
        self.assertEqual(self.text("workout_progress.json"), old, "not touched before the app sends it back")
        _, reply = self.sync(body(sessions=[session()]))
        self.assertEqual(self.text("workout_backups", "original-v1.json"), old)
        self.assertNotIn("legacy", self.sync(body(since=reply["cursor"]))[1])
        self.start()
        self.assertIn("legacy", self.sync(body())[1])

    def test_damaged_file_falls_back_to_the_backup(self):
        self.write("workout_backups/workout_progress-2026-12-01.json", '{"app":')
        _, first = self.sync(body(sessions=[session("s1")]))
        with mock.patch.object(serve, "datetime", wraps=serve.datetime) as clock:
            clock.now.return_value = serve.datetime(2030, 1, 1)
            self.sync(body(sessions=[session("s2")]))
        self.write("workout_progress.json", '{"app":"poco","v":3,"sessi')
        self.start()
        _, reply = self.sync(body(since=first["cursor"]))
        self.assertEqual([s["id"] for s in reply["records"]["sessions"]], ["s1"])
        self.assertTrue(reply["reset"], "phones are asked for everything")
        self.assertTrue(any(n.startswith("damaged-") for n in os.listdir(self.path("workout_backups"))))

    def test_thirty_dated_backups(self):
        with mock.patch.object(serve, "datetime", wraps=serve.datetime) as clock:
            for day in range(40):
                clock.now.return_value = serve.datetime(2027, 1 + day // 28, 1 + day % 28, 9)
                self.sync(body(sessions=[session(f"d{day}")]))
                self.sync(body(sessions=[session(f"e{day}")]))
        dated = sorted(n for n in os.listdir(self.path("workout_backups")) if n.startswith("workout_progress-"))
        self.assertEqual((len(dated), dated[-1]), (30, "workout_progress-2027-02-12.json"))
        self.assertEqual(len(json.loads(self.text("workout_backups", dated[-1]))["sessions"]), 78, "the state at the start of that day")

    def test_parallel_phones(self):
        def push(n):
            for i in range(10):
                self.sync(body(sessions=[session(f"p{n}-{i}")]))
        threads = [threading.Thread(target=push, args=(n,)) for n in range(6)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(len(json.loads(self.text("workout_progress.json"))["sessions"]), 60)

    def test_log_cannot_be_broken_by_text(self):
        nasty = "a|b\n| x | <script>\ud800"
        self.assertEqual(self.sync(body(sessions=[session(note=nasty, dayName=nasty)], names={"dip": nasty}))[0], 200)
        rows = [line for line in self.text("workout_log.md").splitlines() if line.startswith("| 2026")]
        self.assertEqual(len(rows), 1)
        self.assertEqual(len(re.findall(r"(?<!\\)\|", rows[0])), 6)
        self.assertNotIn("<script", rows[0])
        self.assertIn("5 كجم × 8، 7", rows[0])


class Setup(unittest.TestCase):
    def test_addresses(self):
        self.assertEqual(serve.clean_app_address(" https://a.github.io/app/index.html#x "), "https://a.github.io/app/")
        self.assertEqual(serve.clean_app_address("https://a.github.io"), "https://a.github.io/")
        for bad in ("", None, "http://a.example/", "nonsense"):
            self.assertIsNone(serve.clean_app_address(bad))
        with tempfile.TemporaryDirectory() as folder:
            self.assertIsNone(serve.github_pages_address(folder))
            os.mkdir(os.path.join(folder, ".git"))
            for url in ("https://github.com/Some-One/gym.app.git", "git@github.com:Some-One/gym.app.git", "https://github.com/Some-One/gym.app"):
                with open(os.path.join(folder, ".git", "config"), "w", encoding="utf-8") as f:
                    f.write(f'[remote "origin"]\n\turl = {url}\n\tfetch = +refs/*\n')
                self.assertEqual(serve.github_pages_address(folder), "https://some-one.github.io/gym.app/")

    def test_key_survives_restarts(self):
        with tempfile.TemporaryDirectory() as folder:
            first, path = serve.load_config(folder)
            self.assertRegex(first["key"], r"^[A-Z2-9]{12}$")
            self.assertEqual(serve.load_config(folder)[0], first)
            with open(path, "w", encoding="utf-8") as f:
                f.write("{")
            self.assertNotEqual(serve.load_config(folder)[0]["key"], first["key"])

    def test_busy_port_has_a_clear_message(self):
        with socket.socket() as taken, tempfile.TemporaryDirectory() as folder:
            taken.bind(("0.0.0.0", 0))
            taken.listen()
            port = str(taken.getsockname()[1])
            with mock.patch.object(sys, "argv", ["serve.py", "--port", port, "--app", APP]), \
                    mock.patch.object(serve.Storage.__init__, "__defaults__", (folder, folder)):
                with self.assertRaises(SystemExit) as stopped:
                    serve.main()
        self.assertIn(f"Port {port} is busy", str(stopped.exception))

    def test_qr(self):
        rows = qr.matrix("https://someone.github.io/poco-workout-tracker/#pair=192.168.100.100:8080|TESTKEY23456")
        self.assertEqual((len(rows), {len(r) for r in rows}), (37, {37}))
        finder = [[1] * 7, [1, 0, 0, 0, 0, 0, 1], [1, 0, 1, 1, 1, 0, 1]]
        for i, line in enumerate(finder):
            self.assertEqual([int(c) for c in rows[i][:7]], line)
        # Known answer from an independent encoder.
        self.assertEqual("".join("1" if c else "0" for row in qr.matrix("GYM") for c in row), GYM)
        with self.assertRaises(ValueError):
            qr.matrix("x" * (qr.MAX_BYTES + 1))
        self.assertEqual(len(qr.terminal("GYM").splitlines()), 13)


GYM = (
    "111111100101101111111100000100111001000001101110101101101011101101110100101001011101101110100010101011101"
    "100000100000101000001111111101010101111111000000001101100000000111011111111011000100011101010110001001100"
    "101111100110100011111101011000010001000001101101110100101010111000000001001010100110111111101001011101111"
    "100000101011110111001101110101101011100101101110100100001000110101110101010100010001100000101100001000110"
    "111111101000101010111"
)

if __name__ == "__main__":
    unittest.main()
