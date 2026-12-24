import test from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../js/workout.js';
import { parseBackup } from '../js/model.js';
import { FakeStorage, fixture, set, testStore } from './helpers.js';

const doSet = store => {
  const { item, values } = W.current(store.active);
  const { active } = W.completeSet(store.active, item.id, values);
  store.setActive(active);
};

test('a workout started at 23:50 survives midnight and 03:00 and stays one session', async () => {
  const { store, local, clock } = await testStore({ at: '2026-12-21T23:50:00' });
  store.start('monday');
  doSet(store);
  for (const at of ['2026-12-22T00:05:00', '2026-12-22T03:05:00']) {
    const again = (await testStore({ local, at })).store;
    assert.equal(again.active.id, store.active.id);
    assert.equal(again.active.items[0].sets.length, 1);
    assert.equal(again.start('tuesday').dayId, 'monday', 'an unfinished workout is never replaced');
  }
  clock.now = new Date('2026-12-22T00:30:00').getTime();
  const session = store.finish();
  assert.deepEqual([session.date, session.end - session.start], ['2026-12-21', 40 * 6e4]);
  assert.equal(store.workouts.length, 1);
});

test('acceptance 8: finishing twice saves once; finishing nothing saves nothing', async () => {
  const { store } = await testStore();
  store.start('monday');
  assert.equal(store.finish(), null);
  assert.ok(store.active, 'an empty workout stays open');
  doSet(store);
  assert.ok(store.finish());
  assert.equal(store.finish(), null);
  assert.deepEqual([store.workouts.length, store.active], [1, null]);
});

test('a crash between filing and clearing the workout is repaired at boot', async () => {
  const { store, local } = await testStore();
  store.start('monday');
  doSet(store);
  const active = local.getItem('poco3.active');
  store.finish();
  local.setItem('poco3.active', active);
  const again = (await testStore({ local })).store;
  assert.deepEqual([again.workouts.length, again.active], [1, null]);
});

test('acceptance 7: damaged storage never stops the app', async () => {
  const keys = ['sessions', 'program', 'exercises', 'body', 'active', 'settings', 'sync', 'meta'].map(k => `poco3.${k}`);
  for (const junk of ['{', 'null', '[]', '{}', '{"rev":5,"data":null}', '{"rev":5,"data":{}}', '{"rev":5,"data":[null,1,{}]}', '{"rev":5,"data":"x"}', '{"rev":5,"data":{"days":[{}],"items":[{}],"start":1,"plates":5}}']) {
    const { store } = await testStore({ local: new FakeStorage(Object.fromEntries(keys.map(k => [k, junk]))) });
    assert.ok(store.program.days.length, junk);
    assert.ok(store.next().day);
    if (store.active) store.discard();
    store.start('monday');
    store.setActive(W.addExercise(store.active, 'dip', store.context()));
    doSet(store);
    assert.ok(store.finish());
  }
  const v1 = { poco_workout_plan: '{}', poco_workout_history: '[null,{"exercises":7}]', 'poco_session_monday_2026-12-01': '[' };
  assert.equal((await testStore({ local: new FakeStorage(v1) })).store.program.days.length, 7);
});

test('v1 data migrates once on first start and the old keys stay as they were', async () => {
  const old = JSON.parse(fixture('v1-storage.json')), local = new FakeStorage(old);
  const { store } = await testStore({ local });
  assert.equal(store.workouts.length, 9);
  assert.deepEqual([store.meta.v1.sessions, store.meta.v1.recovered, store.meta.v1.duplicates], [7, 2, 1]);
  assert.equal(store.program.days.find(d => d.id === 'wednesday').items[0].sets, 4);
  assert.ok(store.catalog.some(ex => ex.ar.startsWith('ضغط كتف')));
  for (const [key, value] of Object.entries(old)) assert.equal(local.getItem(key), value);
  store.deleteSession(store.workouts[0].id);
  assert.equal((await testStore({ local })).store.workouts.length, 8, 'not migrated a second time');
});

test('history: edit, delete, undo; an edit always beats the version it changed', async () => {
  const { store, local, clock } = await testStore();
  store.start('monday');
  doSet(store);
  const { id, u } = store.finish();
  clock.now -= 5e6; // the phone's clock went backwards
  store.deleteSession(id);
  assert.deepEqual([store.workouts.length, store.history('pull-up').length], [0, 0]);
  store.restoreSession(id);
  assert.equal(store.workouts.length, 1);
  assert.ok(store.session(id).u > u + 1);
  store.saveSession({ ...store.session(id), note: 'تعبان شوية' });
  assert.equal((await testStore({ local })).store.session(id).note, 'تعبان شوية');
});

test('program editing works on a copy; exercises keep their history when renamed', async () => {
  const { store } = await testStore();
  const copy = structuredClone(store.program);
  copy.days[0].items.pop();
  assert.equal(store.program.days[0].items.length, 5, 'cancel needs no work');
  store.saveProgram(copy);
  assert.equal(store.program.days[0].items.length, 4);
  assert.equal(store.saveProgram({ days: [] }), null);
  store.start('monday');
  doSet(store);
  store.finish();
  store.saveExercise({ id: 'pull-up', ar: 'عقلة واسعة', unit: 'lb', step: 5 });
  assert.deepEqual([store.exercise('pull-up').ar, store.exercise('pull-up').main, store.history('pull-up').length], ['عقلة واسعة', true, 1]);
  const mine = store.saveExercise({ ar: 'ضغط بالأستك', kind: 'body', primary: ['chest'] });
  assert.equal(store.catalog[0].id, mine.id);
  store.deleteExercise(mine.id);
  assert.deepEqual([store.catalog.some(ex => ex.id === mine.id), store.exercise(mine.id).ar], [false, 'ضغط بالأستك']);
  assert.equal(store.saveExercise({ kind: 'body' }), null);
});

test('settings merge, are checked, and body weight has one entry per day', async () => {
  const { store, local } = await testStore();
  store.saveSettings({ vibrate: false, rules: { gapDays: 21 }, plates: { kg: { bar: 15, list: [10, 20, 20, -3] } } });
  const again = (await testStore({ local })).store.settings;
  assert.deepEqual([again.vibrate, again.sound, again.rules.gapDays, again.rules.reducePct, again.plates.kg, again.plates.lb.bar], [false, true, 21, 10, { bar: 15, list: [20, 10] }, 45]);
  store.saveBodyweight(82);
  store.saveBodyweight(81.5);
  assert.deepEqual([store.bodyLog.length, store.bodyweight], [1, 81.5]);
  store.deleteBodyweight(store.today);
  assert.equal(store.bodyweight, null);
  assert.equal(store.saveBodyweight(7), null);
});

test('import merges and never removes what is here', async () => {
  const phone = (await testStore({ local: new FakeStorage(JSON.parse(fixture('v1-storage.json'))) })).store;
  const { store } = await testStore();
  store.start('monday');
  doSet(store);
  store.finish();
  const result = await store.importBackup(parseBackup(JSON.stringify(phone.exportBackup())));
  assert.deepEqual([result.added, store.workouts.length], [9, 10]);
  phone.saveSettings({ weeklyGoal: 5 });
  const fresh = (await testStore()).store;
  await fresh.importBackup(parseBackup(phone.exportBackup()));
  assert.equal(fresh.settings.weeklyGoal, 5, 'a new phone takes the settings over');
  phone.saveSettings({ weeklyGoal: 3 });
  await fresh.importBackup(parseBackup(phone.exportBackup()));
  assert.equal(fresh.settings.weeklyGoal, 5, 'a phone in use keeps its own');
  assert.deepEqual(await store.importBackup(parseBackup(JSON.stringify(phone.exportBackup()))), { added: 0, updated: 0 });
});

test('a finished workout that does not fit on the disk is not lost', async () => {
  const { store, local } = await testStore(), write = local.setItem.bind(local);
  store.start('monday');
  doSet(store);
  local.setItem = (key, value) => { if (key === 'poco3.sessions') throw new Error('full'); write(key, value); };
  store.finish();
  assert.equal(store.health.saved, false, 'a later small write does not hide the failure');
  assert.equal((await testStore({ local: new FakeStorage(Object.fromEntries(Array.from({ length: local.length }, (_, i) => [local.key(i), local.getItem(local.key(i))]))) })).store.active.items[0].sets.length, 1);
  local.setItem = write;
  store.saveBodyweight(80);
  assert.equal(store.health.saved, true, 'the next change writes it');
  const again = (await testStore({ local })).store;
  assert.deepEqual([again.workouts.length, again.active], [1, null]);
});

test('a full disk is reported, not hidden; other tabs are followed', async () => {
  const { store, local } = await testStore(), seen = [];
  local.failing = true;
  store.saveBodyweight(80);
  assert.equal(store.health.saved, false);
  local.failing = false;
  store.saveBodyweight(81);
  assert.equal(store.health.saved, true);
  const other = (await testStore({ local, at: '2026-12-23T18:00:01' })).store;
  store.subscribe(changed => seen.push(...changed));
  other.saveBodyweight(90);
  store.adopt('poco3.body', local.getItem('poco3.body'));
  store.adopt('unrelated', '{}');
  assert.deepEqual([store.bodyweight, seen], [90, ['body']]);
});

test('two tabs that save at the same moment keep both workouts', async () => {
  const { local, store: a } = await testStore(), { store: b } = await testStore({ local });
  const past = (id, date) => ({ id, start: Date.parse(date), items: [{ id: 'i', exId: 'dip', sets: [{ id: 's', reps: 5 }] }] });
  a.saveSession(past('a', '2026-12-01T10:00'));
  const fromA = local.getItem('poco3.sessions');
  b.saveSession(past('b', '2026-12-02T10:00')); // b had not heard of a yet and overwrites it
  a.adopt('poco3.sessions', local.getItem('poco3.sessions'));
  b.adopt('poco3.sessions', fromA);
  const text = local.getItem('poco3.sessions');
  a.adopt('poco3.sessions', text);
  assert.equal(local.getItem('poco3.sessions'), text, 'once they agree nobody writes again');
  assert.deepEqual([a, b, (await testStore({ local })).store].map(s => s.workouts.map(w => w.id)), Array(3).fill(['b', 'a']));
});

test('420 workouts load, index and save quickly and fit in storage', async () => {
  const { store, local } = await testStore();
  const items = store.program.days[0].items.map(it => ({ exId: it.exId, sets: Array.from({ length: it.sets }, (_, i) => set(8, 20, { id: `x${i}`, rir: 1, at: 1.7e12 })) }));
  const sessions = Array.from({ length: 420 }, (_, i) => ({ id: `s${i}`, u: 1, start: 1.7e12 + i * 864e5, end: 1.7e12 + i * 864e5 + 3e6, dayId: 'monday', items }));
  await store.importBackup(parseBackup({ app: 'poco', v: 3, sessions }));
  assert.ok(local.getItem('poco3.sessions').length < 1.2e6);
  const from = performance.now();
  const again = (await testStore({ local })).store;
  again.start('monday');
  assert.equal(again.history('dip').length, 420);
  const took = performance.now() - from;
  assert.ok(took < 400, `${took} ms`);
});
