// The sync client against the real Python server on localhost.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as W from '../js/workout.js';
import { parseBackup } from '../js/model.js';
import { backupFile, createSync, parsePairing, readBackupFile, readLaunch, toCsv, transferLink } from '../js/sync.js';
import { FakeStorage, fixture, testStore } from './helpers.js';

const KEY = 'TESTKEY23456';
const root = mkdtempSync(join(tmpdir(), 'poco-sync-'));
const servers = [];
after(() => { for (const s of servers) s.kill(); rmSync(root, { recursive: true, force: true }); });

/** Start the server on a data folder; resolves with its address. */
async function serve(name, files = {}) {
  const dir = join(root, name);
  mkdirSync(dir);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  const code = `
import sys; sys.path.insert(0, ${JSON.stringify(new URL('../server', import.meta.url).pathname)})
import serve
s = serve.Server(("127.0.0.1", 0), serve.Storage(${JSON.stringify(dir)}, ${JSON.stringify(dir)}), "${KEY}")
print(s.server_address[1], flush=True)
s.serve_forever()`;
  const child = spawn('python3', ['-c', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(child);
  const port = await new Promise(done => child.stdout.once('data', d => done(parseInt(d))));
  return { dir, pc: `127.0.0.1:${port}`, key: KEY, stop: () => new Promise(done => { child.once('exit', done); child.kill(); }) };
}

const device = async (options = {}) => {
  const { store, clock } = await testStore(options);
  return { store, clock, sync: createSync(store) };
};
const train = ({ store }, dayId) => {
  store.start(dayId);
  const { item, values } = W.current(store.active);
  store.setActive(W.completeSet(store.active, item.id, values).active);
  return store.finish();
};
const ids = store => store.workouts.map(s => s.id).sort();
const saved = server => JSON.parse(readFileSync(join(server.dir, 'workout_progress.json'), 'utf8'));

let pc;
before(async () => { pc = await serve('pc'); });

test('acceptance 6: two devices end with the union, a fresh one receives everything and erases nothing', async () => {
  const phone = await device(), laptop = await device();
  train(phone, 'monday');
  phone.store.saveBodyweight(82);
  train(laptop, 'wednesday');
  assert.equal((await phone.sync.pair(pc)).state, 'ok');
  assert.equal((await laptop.sync.pair(pc)).state, 'ok');
  assert.equal((await phone.sync.syncNow()).state, 'ok');
  assert.equal(phone.store.workouts.length, 2);
  assert.deepEqual(ids(phone.store), ids(laptop.store));
  assert.equal(laptop.store.bodyweight, 82);

  const fresh = await device();
  await fresh.sync.pair(pc);
  assert.deepEqual(ids(fresh.store), ids(phone.store));
  assert.equal(saved(pc).sessions.length, 2, 'the PC count is unchanged');
  assert.deepEqual(phone.sync.status.pending, 0);
});

test('an edited program and deletions travel; undo after a sync travels too', async () => {
  const a = await device(), b = await device({ at: '2026-12-23T19:00:00' });
  await a.sync.pair(pc);
  const count = a.store.workouts.length, session = train(a, 'monday');
  a.store.saveProgram({ ...a.store.program, name: 'برنامج الشتا' });
  assert.equal(a.sync.status.pending, 2);
  await a.sync.syncNow();
  await b.sync.pair(pc);
  assert.deepEqual([b.store.program.name, b.store.workouts.length], ['برنامج الشتا', count + 1], 'a default program never beats an edited one');
  b.store.deleteSession(session.id);
  await b.sync.syncNow();
  await a.sync.syncNow();
  assert.equal(a.store.workouts.length, count);
  a.store.restoreSession(session.id);
  await a.sync.syncNow();
  await b.sync.syncNow();
  assert.equal(b.store.workouts.length, count + 1);
});

test('when both sides edited one workout, the newer edit wins everywhere and the other is kept in the backups', async () => {
  const a = await device(), b = await device({ at: '2026-12-23T20:00:00' });
  await a.sync.pair(pc);
  const { id } = train(a, 'friday');
  await a.sync.syncNow();
  await b.sync.pair(pc);
  b.store.saveSession({ ...b.store.session(id), note: 'من اللابتوب' });
  a.store.saveSession({ ...a.store.session(id), note: 'من الموبايل' });
  await b.sync.syncNow();
  await a.sync.syncNow();
  assert.deepEqual([a.store.session(id).note, b.store.session(id).note], ['من اللابتوب', 'من اللابتوب']);
  const file = readdirSync(join(pc.dir, 'workout_backups')).find(n => n.startsWith('conflicts-'));
  assert.match(readFileSync(join(pc.dir, 'workout_backups', file), 'utf8'), /من الموبايل/);
});

test('the v1 PC file reaches the phone, comes back converted, and nothing is lost or doubled', async () => {
  const old = fixture('v1-progress.json'), server = await serve('v1', { 'workout_progress.json': old });
  const fresh = await device();
  assert.equal((await fresh.sync.pair(server)).state, 'ok');
  assert.equal(fresh.store.workouts.length, 8);
  const file = saved(server);
  assert.deepEqual([file.v, file.sessions.length, file.legacy.history.length], [3, 8, 7]);
  assert.equal(readFileSync(join(server.dir, 'workout_backups', 'original-v1.json'), 'utf8'), old);
  const log = readFileSync(join(server.dir, 'workout_log.md'), 'utf8');
  assert.match(log, /\| 2026-11-30 \| تمرين أ \| 14 \| /);
  assert.match(log, /ضغط كتف &lt;b>دمبل/);

  const phone = await device({ local: new FakeStorage(JSON.parse(fixture('v1-storage.json'))) });
  await phone.sync.pair(server);
  assert.equal(phone.store.workouts.length, 9, 'same workouts from both sides, plus the one only the phone had');
  assert.equal(saved(server).sessions.length, 9);
});

test('a PC that lost its file gets everything again', async () => {
  const phone = await device();
  await phone.sync.pair(pc);
  const all = ids(phone.store), other = await serve('empty');
  phone.store.saveSync({ ...phone.store.sync, pc: other.pc });
  const late = train(phone, 'monday');
  assert.equal((await phone.sync.syncNow()).state, 'ok');
  assert.deepEqual(saved(other).sessions.map(s => s.id).sort(), [...all, late.id].sort());
});

test('a long history is sent in several requests', async () => {
  const server = await serve('big'), phone = await device();
  const items = [{ exId: 'dip', note: 'م'.repeat(400), sets: Array.from({ length: 20 }, () => ({ reps: 8, kg: 5 })) }];
  const sessions = Array.from({ length: 1500 }, (_, i) => ({ id: `big${i}`, u: 5, start: 1.6e12 + i * 864e5, items }));
  const { store } = phone;
  await store.importBackup(parseBackup({ app: 'poco', v: 3, sessions }));
  let requests = 0;
  const sync = createSync(store, { fetch: (...args) => { requests++; assert.ok(Buffer.byteLength(args[1].body) < 5e6); return fetch(...args); } });
  assert.equal((await sync.pair(server)).state, 'ok');
  assert.ok(requests > 1, `${requests} requests`);
  assert.equal(saved(server).sessions.length, 1500);
});

test('an edit made while a request is running is sent afterwards', async () => {
  const phone = await device();
  let edited = false;
  const sync = createSync(phone.store, { fetch: async (...args) => {
    const reply = await fetch(...args);
    if (!edited) { edited = true; phone.store.saveBodyweight(77, '2026-01-05'); }
    return reply;
  } });
  await sync.pair(pc);
  assert.ok(saved(pc).body.some(b => b.kg === 77));
  assert.equal(sync.status.pending, 0);
});

test('a workout finished while the reply is being stored still goes to the PC', async () => {
  const a = await device(), b = await device(), other = await serve('late');
  const syncA = createSync(a.store), syncB = createSync(b.store);
  await syncA.pair(other); await syncB.pair(other);
  a.store.saveBodyweight(80); await syncA.syncNow(); await syncB.syncNow();
  a.clock.now += 1000; a.store.saveBodyweight(81); await syncA.syncNow();
  // b receives a changed record, so it takes a snapshot first; he taps meanwhile
  const { snapshot } = b.store;
  b.store.snapshot = reason => { b.store.saveBodyweight(70, '2026-01-02'); return snapshot.call(b.store, reason); };
  await syncB.syncNow();
  assert.ok(saved(other).body.some(r => r.kg === 70));
});

test('failures are quiet, honest states and change nothing', async () => {
  const phone = await device();
  assert.deepEqual([phone.sync.status.state, phone.sync.status.text], ['unpaired', 'محفوظ على الموبايل']);
  assert.equal((await phone.sync.pair({ ...pc, key: 'WRONGKEY9999' })).state, 'key');
  const gone = await serve('gone');
  await gone.stop();
  assert.equal((await phone.sync.pair(gone)).state, 'away');
  const hanging = createSync(phone.store, { fetch: (url, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))) });
  phone.store.saveSync({ ...phone.store.sync, cursor: 'x:1' });
  const from = Date.now();
  const keepAlive = setTimeout(() => {}, 10000);
  assert.equal((await hanging.syncNow()).state, 'away');
  clearTimeout(keepAlive);
  assert.ok(Date.now() - from < 4500, 'gives up after 3 s');
  const strange = createSync(phone.store, { fetch: async () => new Response('{}') });
  assert.equal((await strange.syncNow()).state, 'error');
  phone.sync.unpair();
  assert.equal(phone.sync.status.pc, null);
});

test('pairing accepts the link, a scanned or typed code, and only home addresses', async () => {
  const good = { pc: '192.168.1.5:8080', key: 'ABCD2345EFGH' };
  for (const text of ['https://x.github.io/app/#pair=192.168.1.5:8080|ABCD2345EFGH', '#pair=192.168.1.5:8080%7CABCD2345EFGH', '192.168.1.5:8080 abcd-2345-efgh', '١٩٢.١٦٨.١.٥ ABCD-2345-EFGH']) {
    assert.deepEqual(parsePairing(text), good, text);
  }
  for (const text of ['', null, '8.8.8.8:80|ABCD2345EFGH', 'evil.com|ABCD2345EFGH', '192.168.1.5:8080|', '192.168.1.5.evil.com:80|ABCD2345EFGH', '%E0%A4%A']) assert.equal(parsePairing(text), null, text);
  assert.deepEqual(await readLaunch('#pair=192.168.1.5:8080|ABCD2345EFGH'), { type: 'pair', pairing: good });
  assert.equal((await readLaunch('#pair=evil.com|x')).type, 'bad');
});

test('the transfer link carries everything to the new address; a damaged one is refused', async () => {
  const old = (await testStore({ local: new FakeStorage(JSON.parse(fixture('v1-storage.json'))) })).store;
  const link = await transferLink(old, 'https://x.github.io/poco-workout-tracker/');
  assert.match(link, /^https:\/\/x\.github\.io\/poco-workout-tracker\/#import=[\w-]+$/);
  const launch = await readLaunch(new URL(link).hash);
  assert.deepEqual([launch.type, launch.backup.summary.sessions, launch.backup.summary.customExercises], ['import', 9, 1]);
  const { store } = await testStore();
  await store.importBackup(launch.backup);
  assert.deepEqual(ids(store), ids(old));
  assert.equal((await readLaunch(new URL(link).hash.slice(0, -40))).type, 'bad');
  assert.equal((await readLaunch('#import=%%%')).type, 'bad');
  assert.equal((await readLaunch('')).type, 'none');
});

test('a backup file is .txt, reads back, and a foreign file is refused', async () => {
  const phone = await device();
  train(phone, 'monday');
  const file = backupFile(phone.store), backup = await readBackupFile(file);
  assert.match(file.name, /^poco-backup-\d{4}-\d\d-\d\d\.txt$/);
  assert.deepEqual([backup.ok, backup.summary.sessions], [true, 1]);
  assert.doesNotMatch(await file.text(), /"key"/, 'the pairing key stays on the phone');
  assert.equal((await readBackupFile(new File(['صورة'], 'x.png'))).ok, false);
});

test('CSV has one line per set and cannot run formulas', async () => {
  const phone = await device();
  train(phone, 'monday');
  phone.store.saveExercise({ id: 'pull-up', ar: '=1+1, "x"' });
  const lines = toCsv(phone.store).split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^2026-12-23,تمرين أ,"'=1\+1, ""x""",Pull-up,وزن الجسم,1,,6,/);
});
