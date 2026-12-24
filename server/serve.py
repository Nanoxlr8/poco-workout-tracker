"""Home PC side of the workout tracker: serves the app on the local network and merges workouts.

Data lives next to the app folder, where it always was: workout_progress.json and workout_log.md.
Backups and the pairing key are in workout_backups beside them. Standard library only.
"""

import argparse
import hashlib
import hmac
import http.server
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import socketserver
import sys
import threading
import time
from datetime import datetime
from urllib.parse import urlsplit

import qr

APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.dirname(APP_DIR)
PORT = 8080
MAX_BODY = 5 * 1024 * 1024
SOCKET_TIMEOUT = 10
KEEP_BACKUPS = 30
VERSION = 3
COLLECTIONS = ("sessions", "programs", "exercises", "body")
RECORD_ID = re.compile(r"[\w.:-]{1,80}", re.ASCII)
MAX_TIME = 9 * 10 ** 15

# Written out because Windows may map .js to text/plain, which browsers refuse for modules.
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
}


class BadRequest(Exception):
    """The upload is not valid; nothing was changed."""


# ---------- validation ----------

def clean_text(value, limit):
    """Valid unicode on one line, so neither JSON nor the Markdown table can break."""
    if not isinstance(value, str):
        return ""
    value = value.encode("utf-8", "replace").decode("utf-8")
    return " ".join(value.split())[:limit]


def _repair(value):
    """Replace broken surrogate characters anywhere inside a JSON value."""
    if isinstance(value, str):
        return value.encode("utf-8", "replace").decode("utf-8")
    if isinstance(value, list):
        return [_repair(v) for v in value]
    if isinstance(value, dict):
        return {_repair(k): _repair(v) for k, v in value.items()}
    return value


def _check_session(record):
    if not isinstance(record.get("start"), int) or not re.fullmatch(r"\d{4}-\d\d-\d\d", str(record.get("date"))):
        raise BadRequest("session without a date")
    items = record.get("items", [])
    if not isinstance(items, list):
        raise BadRequest("session items")
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("exId"), str):
            raise BadRequest("session item")
        sets = item.get("sets", [])
        if not isinstance(sets, list) or not all(isinstance(s, dict) for s in sets):
            raise BadRequest("session sets")
        for one in sets:
            for key in ("kg", "reps", "sec"):
                value = one.get(key)
                if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float))):
                    raise BadRequest("session numbers")


def parse_upload(body):
    """Decode and check a sync request completely before anything is stored."""
    def reject(name):
        raise BadRequest(f"number {name}")
    try:
        data = _repair(json.loads(body.decode("utf-8"), parse_constant=reject))
        json.dumps(data, allow_nan=False)
    except (ValueError, RecursionError) as error:
        raise BadRequest("not valid JSON") from error
    if not isinstance(data, dict) or data.get("v") != VERSION:
        raise BadRequest("unknown version")
    records = data.get("records")
    if not isinstance(records, dict) or not set(records) <= set(COLLECTIONS):
        raise BadRequest("records")
    for name, rows in records.items():
        if not isinstance(rows, list):
            raise BadRequest(name)
        for record in rows:
            if not isinstance(record, dict) or not isinstance(record.get("id"), str) or not RECORD_ID.fullmatch(record["id"]):
                raise BadRequest(f"{name} id")
            stamp = record.get("u")
            if isinstance(stamp, bool) or not isinstance(stamp, int) or not 0 <= stamp <= MAX_TIME:
                raise BadRequest(f"{name} time")
            if name == "sessions":
                _check_session(record)
    names = data.get("names", {})
    if not isinstance(names, dict):
        raise BadRequest("names")
    since = data.get("since")
    return {
        "since": since if isinstance(since, str) else "",
        "device": clean_text(data.get("device"), 40),
        "records": records,
        "names": {k: clean_text(v, 80) for k, v in names.items() if RECORD_ID.fullmatch(k) and isinstance(v, str)},
    }


# ---------- storage ----------

def write_atomic(path, text):
    """Write beside the target and swap it in, so a failure leaves the old file untouched."""
    temporary = f"{path}.tmp"
    with open(temporary, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    for attempt in range(5):
        try:
            os.replace(temporary, path)
            return
        except PermissionError:  # Windows: a virus scanner or OneDrive holds the file for a moment
            if attempt == 4:
                raise
            time.sleep(0.2)


class Storage:
    """All records in memory, mirrored to workout_progress.json. Every method is thread-safe."""

    def __init__(self, data_dir=DATA_DIR, app_dir=APP_DIR):
        self.json_path = os.path.join(data_dir, "workout_progress.json")
        self.log_path = os.path.join(data_dir, "workout_log.md")
        self.backup_dir = os.path.join(data_dir, "workout_backups")
        self.old_copy = os.path.join(app_dir, "workout_progress.json")
        self.lock = threading.Lock()
        os.makedirs(self.backup_dir, exist_ok=True)
        self.state = self._load()

    @staticmethod
    def _empty():
        return {"store": secrets.token_hex(6), "seq": 0, "records": {name: {} for name in COLLECTIONS},
                "seqs": {}, "names": {}, "legacy": None}

    def _load(self):
        candidates = [self.json_path]
        candidates += [os.path.join(self.backup_dir, name) for name in sorted(os.listdir(self.backup_dir), reverse=True)
                       if name.startswith("workout_progress-") and name.endswith(".json")]
        candidates.append(self.old_copy)
        for path in candidates:
            if not os.path.exists(path):
                continue
            state = self._read(path)
            if state is None:
                if path == self.json_path:
                    saved = os.path.join(self.backup_dir, f"damaged-{datetime.now():%Y%m%d-%H%M%S}.json")
                    shutil.copyfile(path, saved)
                    print(f"WARNING: {path} is damaged. A copy is in {saved}; using the newest good backup.")
                continue
            if path != self.json_path:
                # Older than what phones have seen, so they must send everything again.
                state["store"] = secrets.token_hex(6)
                print(f"Loaded {path}")
            return state
        return self._empty()

    def _read(self, path):
        """Parse a v3 file, or wrap a v1 file for the app to convert. None when it is damaged."""
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
        except (OSError, ValueError, RecursionError):
            return None
        if not isinstance(data, dict):
            return None
        state = self._empty()
        if data.get("v") != VERSION:
            if not isinstance(data.get("history"), list) and not isinstance(data.get("plan"), dict):
                return None
            state["legacy"] = data
            return state
        try:
            checked = parse_upload(json.dumps({"v": VERSION, "records": {n: data.get(n, []) for n in COLLECTIONS},
                                               "names": data.get("names", {})}).encode())
            state.update(store=str(data["store"]), seq=int(data["seq"]), names=checked["names"], legacy=data.get("legacy"))
            for name in COLLECTIONS:
                for record in checked["records"][name]:
                    state["records"][name][record["id"]] = record
                    state["seqs"][f"{name}/{record['id']}"] = int(data["seqs"].get(f"{name}/{record['id']}", state["seq"]))
            return state
        except (BadRequest, KeyError, TypeError, ValueError, AttributeError):
            return None

    @staticmethod
    def _dump(state):
        """One record per line: compact, but still readable and easy to compare."""
        def line(value):
            return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        parts = ['"app":"poco"', f'"v":{VERSION}', f'"store":{line(state["store"])}', f'"seq":{state["seq"]}',
                 f'"updated":{line(datetime.now().isoformat(timespec="seconds"))}']
        for name in COLLECTIONS:
            rows = ",\n".join(line(record) for record in state["records"][name].values())
            parts.append(f'"{name}":[\n{rows}\n]')
        parts += [f'"names":{line(state["names"])}', f'"seqs":{line(state["seqs"])}', f'"legacy":{line(state["legacy"])}']
        return "{\n" + ",\n".join(parts) + "\n}\n"

    def sync(self, upload):
        """Merge an upload and return the reply. Memory changes only after the file is safely written."""
        with self.lock:
            store, _, seen = upload["since"].partition(":")
            known = store == self.state["store"] and seen.isdigit()
            since = int(seen) if known else 0
            state = {**self.state, "records": {n: dict(r) for n, r in self.state["records"].items()},
                     "seqs": dict(self.state["seqs"]), "names": {**self.state["names"], **upload["names"]}}
            answer, accepted, losers, seq = set(), set(), [], state["seq"] + 1
            for name, rows in upload["records"].items():
                for record in rows:
                    key, mine = f"{name}/{record['id']}", state["records"][name].get(record["id"])
                    if mine == record:
                        accepted.add(key)
                    elif mine is None or record["u"] > mine["u"]:
                        # The sender had not seen this version, so both sides edited it.
                        if mine is not None and state["seqs"][key] > since:
                            losers.append((key, mine))
                        state["records"][name][record["id"]] = record
                        state["seqs"][key], state["seq"] = seq, seq
                        accepted.add(key)
                        if name == "exercises" and clean_text(record.get("ar"), 80):
                            state["names"][record["id"]] = clean_text(record["ar"], 80)
                    else:
                        losers.append((key, record))
                        answer.add(key)
            if state["seq"] != self.state["seq"]:
                self._save(state)
                self.state = state
            if losers:
                self._keep_losers(losers, upload["device"])
            reply = {name: [] for name in COLLECTIONS}
            for key, number in state["seqs"].items():
                if (number > since and key not in accepted) or key in answer:
                    name, _, record_id = key.partition("/")
                    reply[name].append(state["records"][name][record_id])
            out = {"v": VERSION, "cursor": f"{state['store']}:{state['seq']}", "records": reply}
            if upload["since"] and not known:
                out["reset"] = True
            if not known and state["legacy"]:
                out["legacy"] = state["legacy"]
            return out

    def _save(self, state):
        text = self._dump(state)
        self._backup()
        write_atomic(self.json_path, text)
        try:
            write_atomic(self.log_path, workout_log(state))
        except OSError as error:
            print(f"WARNING: could not update {self.log_path}: {error}")
        print(f"[{datetime.now():%H:%M:%S}] Saved {len(live_sessions(state))} workouts")

    def _backup(self):
        """Keep the file as it was at the start of each day, for the last 30 days with changes."""
        if not os.path.exists(self.json_path):
            return
        if self.state["legacy"] and not self.state["seq"]:
            original = os.path.join(self.backup_dir, "original-v1.json")
            if not os.path.exists(original):
                shutil.copyfile(self.json_path, original)
        today = os.path.join(self.backup_dir, f"workout_progress-{datetime.now():%Y-%m-%d}.json")
        if not os.path.exists(today):
            shutil.copyfile(self.json_path, today + ".tmp")
            os.replace(today + ".tmp", today)
        dated = sorted(n for n in os.listdir(self.backup_dir) if re.fullmatch(r"workout_progress-\d{4}-\d\d-\d\d\.json", n))
        for name in dated[:-KEEP_BACKUPS]:
            os.remove(os.path.join(self.backup_dir, name))

    def _keep_losers(self, losers, device):
        path = os.path.join(self.backup_dir, f"conflicts-{datetime.now():%Y-%m}.jsonl")
        with open(path, "a", encoding="utf-8", newline="\n") as f:
            for key, record in losers:
                f.write(json.dumps({"time": datetime.now().isoformat(timespec="seconds"), "device": device,
                                    "record": key, "lost": record}, ensure_ascii=False) + "\n")


# ---------- the readable log ----------

def live_sessions(state):
    return sorted((s for s in state["records"]["sessions"].values() if not s.get("del")), key=lambda s: s["start"])


def _cell(text):
    return clean_text(text, 2000).replace("\\", "\\\\").replace("|", "\\|").replace("<", "&lt;")


def _set_text(one):
    parts = []
    if one.get("kg"):
        parts.append(f"{one['kg']:g} كجم")
    if one.get("reps") is not None:
        parts.append(f"{one['reps']:g}")
    if one.get("sec") is not None:
        seconds = int(one["sec"])
        parts.append(f"{seconds // 60} دقيقة" if seconds >= 300 and seconds % 60 == 0 else f"{seconds} ثانية")
    return " × ".join(parts)


def workout_log(state):
    """Markdown table of every workout, newest first."""
    sessions = live_sessions(state)
    rows = []
    for session in reversed(sessions):
        sets, details = [], []
        for item in session.get("items", []):
            sets += item.get("sets", [])
            name = _cell(state["names"].get(item["exId"], item["exId"]))
            details.append(f"**{name}**: " + "، ".join(_set_text(s) for s in item.get("sets", [])))
        reps = sum(s.get("reps") or 0 for s in sets)
        note = [_cell(session["note"])] if isinstance(session.get("note"), str) and session["note"] else []
        rows.append(f"| {session['date']} | {_cell(session.get('dayName'))} | {len(sets)} | {reps:g} | {'<br>'.join(details + note)} |")
    return "\n".join([
        "# سجل التمارين", "", f"*آخر تحديث: {datetime.now():%Y-%m-%d %H:%M}*", "",
        f"- عدد التمرينات: {len(sessions)}", "",
        "| التاريخ | اليوم | الجولات | التكرارات | التفاصيل |", "|---|---|---|---|---|", *rows, "",
    ])


# ---------- settings and addresses ----------

def load_config(backup_dir):
    """Pairing key and app address, kept outside the app folder so updating the app keeps them."""
    path = os.path.join(backup_dir, "server.json")
    try:
        with open(path, encoding="utf-8") as f:
            config = json.load(f)
        if re.fullmatch(r"[A-Z2-9]{12}", config["key"]):
            return config, path
    except (OSError, ValueError, KeyError, TypeError):
        pass
    config = {"key": "".join(secrets.choice("ABCDEFGHJKMNPQRSTUVWXYZ23456789") for _ in range(12)), "app": None}
    write_atomic(path, json.dumps(config))
    return config, path


def github_pages_address(app_dir):
    """https://<owner>.github.io/<repo>/ from the git remote, or None for a plain download."""
    try:
        with open(os.path.join(app_dir, ".git", "config"), encoding="utf-8") as f:
            match = re.search(r"url\s*=\s*\S*github\.com[:/]([\w-]+)/([\w.-]+?)(?:\.git)?/?\s*$", f.read(), re.MULTILINE)
    except OSError:
        return None
    return f"https://{match[1].lower()}.github.io/{match[2]}/" if match else None


def clean_app_address(text):
    parts = urlsplit((text or "").strip())
    if parts.scheme != "https" or not parts.hostname:
        return None
    path = parts.path if parts.path.endswith("/") else parts.path.rpartition("/")[0] + "/"
    return f"https://{parts.netloc}{path}"


def lan_addresses():
    """This PC's addresses, the one used for the default route first."""
    found = []
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))
            found.append(s.getsockname()[0])
        except OSError:
            pass
    try:
        found += socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError:
        pass
    return [ip for ip in dict.fromkeys(found) if not ip.startswith("127.")] or ["127.0.0.1"]


# ---------- HTTP ----------

class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    request_queue_size = 32
    # On Windows address reuse would let two servers share the port without any error.
    allow_reuse_address = os.name != "nt"

    def __init__(self, address, storage, key, app_address=None, app_dir=APP_DIR):
        self.storage, self.key, self.app_address = storage, key, app_address
        with open(os.path.join(app_dir, "app-files.json"), encoding="utf-8") as f:
            names = json.load(f)
        self.files = {f"/{name}": os.path.join(app_dir, *name.split("/")) for name in [*names, "sw.js", "app-files.json"]}
        self.files["/"] = self.files["/index.html"]
        super().__init__(address, Handler)

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], OSError):  # phones drop connections all the time
            super().handle_error(request, client_address)

    def app_version(self):
        """Changes with any app file, so the service worker on this PC notices an update."""
        digest = hashlib.sha256()
        for path in sorted(set(self.files.values())):
            with open(path, "rb") as f:
                digest.update(f.read())
        return digest.hexdigest()[:12]


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "poco"
    sys_version = ""
    timeout = SOCKET_TIMEOUT
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def _allowed_origins(self):
        origins = {f"http://{self.headers.get('Host', '')}"}
        if self.server.app_address:
            parts = urlsplit(self.server.app_address)
            origins.add(f"{parts.scheme}://{parts.netloc}")
        return origins

    def _host_ok(self):
        """Only a real address or this PC's own name; a foreign name means DNS rebinding."""
        host = urlsplit(f"//{self.headers.get('Host', '')}").hostname or ""
        own = socket.gethostname().lower()
        if host in ("localhost", own, f"{own}.local"):
            return True
        try:
            ipaddress.ip_address(host)
            return True
        except ValueError:
            return False

    def _guard(self):
        """Host and Origin checks shared by every request. Sends the refusal itself."""
        origin = self.headers.get("Origin")
        if self._host_ok() and (origin is None or origin in self._allowed_origins()):
            return True
        self._json(403, {"error": "origin"})
        return False

    def _send(self, status, body, content_type, extra=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin")
        if origin in self._allowed_origins():
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        for name, value in extra:
            self.send_header(name, value)
        if status >= 400:
            self.close_connection = True
            self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status, value):
        self._send(status, json.dumps(value, ensure_ascii=False).encode("utf-8"), CONTENT_TYPES[".json"])

    def do_OPTIONS(self):
        if self._guard():
            self._send(204, b"", "text/plain", [
                ("Access-Control-Allow-Methods", "GET, POST"),
                ("Access-Control-Allow-Headers", "Content-Type, X-Poco-Key"),
                ("Access-Control-Allow-Private-Network", "true"),
                ("Access-Control-Max-Age", "600"),
            ])

    def do_GET(self):
        if not self._guard():
            return
        path = urlsplit(self.path).path
        if path == "/app-address.json":
            self._json(200, {"app": self.server.app_address})
            return
        file = self.server.files.get(path)
        if not file:
            self._json(404, {"error": "not found"})
            return
        with open(file, "rb") as f:
            body = f.read()
        if path == "/sw.js":
            body = body.replace(b"VERSION = 'dev'", f"VERSION = '{self.server.app_version()}'".encode())
        self._send(200, body, CONTENT_TYPES[os.path.splitext(file)[1]])

    do_HEAD = do_GET

    def do_POST(self):
        if not self._guard():
            return
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal():
            self._json(400, {"error": "length"})
            return
        size = int(length)
        if size > MAX_BODY:
            # Read a moderate excess away in small pieces, so the phone gets the answer and not a reset.
            while size > 0 and int(length) <= 4 * MAX_BODY:
                piece = self.rfile.read(min(size, 65536))
                size = size - len(piece) if piece else 0
            self._json(413, {"error": "too large"})
            return
        body = self.rfile.read(size)
        if urlsplit(self.path).path != "/api/sync":
            self._json(404, {"error": "not found"})
        elif not hmac.compare_digest(self.headers.get("X-Poco-Key", "").encode(), self.server.key.encode()):
            self._json(401, {"error": "key"})
        elif len(body) == size:
            self._sync(body)

    def _sync(self, body):
        try:
            reply = self.server.storage.sync(parse_upload(body))
        except BadRequest as error:
            self._json(400, {"error": str(error)})
        except OSError as error:
            print(f"ERROR: could not save: {error}. The previous file is unchanged.")
            self._json(500, {"error": "save"})
        else:
            self._json(200, reply)


# ---------- start ----------

def ask_app_address():
    """Once, for a copy without git: the address shown in the phone's browser."""
    if not sys.stdin or not sys.stdin.isatty():
        return None
    print("\nWhat is the app's address on your phone? It looks like https://NAME.github.io/poco-workout-tracker/")
    return clean_app_address(input("Paste it here (or press Enter to skip): "))


def show_pairing(config, port):
    address = lan_addresses()
    link = f"{config['app'] or f'http://{address[0]}:{port}/'}#pair={address[0]}:{port}|{config['key']}"
    line = "=" * 64
    print(f"\n{line}\n  WORKOUT TRACKER - HOME SYNC IS RUNNING\n{line}")
    print("\nScan this once with the phone camera (same Wi-Fi as this PC):\n")
    try:
        print(qr.terminal(link))
    except (ValueError, UnicodeEncodeError):
        print("(the link is too long to draw here, use the text below)")
    print(f"\nOr open this link on the phone:\n  {link}")
    print(f"\nOr type in the app's settings:\n  {address[0]}:{port}  {'-'.join(re.findall('....', config['key']))}")
    if len(address) > 1:
        print(f"\nIf the phone cannot connect, try: {', '.join(address[1:])}")
    print(f"\nTo open the app on this PC:\n  http://localhost:{port}/#pair=localhost:{port}|{config['key']}")


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description="Home sync for the workout tracker")
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--app", help="address of the app on the phone, https://...")
    options = parser.parse_args()

    try:
        storage = Storage()
        config, config_path = load_config(storage.backup_dir)
        app = clean_app_address(options.app) or github_pages_address(APP_DIR) or config.get("app")
        if app is None:
            app = ask_app_address() or ""  # empty = he skipped the question, do not ask again
        if app != config.get("app"):
            config["app"] = app
            write_atomic(config_path, json.dumps(config))
    except OSError as error:
        sys.exit(f"Cannot use the folder {DATA_DIR}: {error}\nMove the app into a folder you can write to, such as Downloads.")
    try:
        server = Server(("", options.port), storage, config["key"], app or None)
    except OSError:
        sys.exit(f"Port {options.port} is busy. The tracker may already be running in another window: close it and try again.")

    show_pairing(config, options.port)
    print(f"\nWorkouts are saved in:\n  {storage.json_path}\n  {storage.log_path}")
    print("\nLeave this window open. Press Ctrl+C to stop.\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")


if __name__ == "__main__":
    main()
