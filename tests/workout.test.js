import test from 'node:test';
import assert from 'node:assert/strict';
import * as W from '../js/workout.js';
import { normalizeActive } from '../js/model.js';
import { createTimer } from '../js/timer.js';
import { set, testStore } from './helpers.js';

const start = async (dayId = 'monday') => {
  const { store, clock } = await testStore();
  return { store, clock, active: store.start(dayId) };
};
const NOW = new Date('2026-12-23T18:00:00').getTime();

test('a full workout is one tap per set, moves on by itself and ends', async () => {
  let { active } = await start(), taps = 0, result;
  assert.deepEqual(W.remaining(active), { sets: 14, exercises: 5 });
  do {
    const here = W.current(active);
    result = W.completeSet(active, here.item.id, here.values, NOW + taps * 1000);
    active = result.active;
    taps++;
  } while (!result.allDone);
  assert.equal(taps, 14);
  assert.equal(result.rest, 0, 'no rest after the last set');
  assert.equal(active.restEndsAt, null);
  assert.deepEqual(W.remaining(active), { sets: 0, exercises: 0 });
  assert.deepEqual(active.items.map(it => it.sets.length), [3, 3, 3, 2, 3]);
  assert.deepEqual(normalizeActive(JSON.parse(JSON.stringify(active))), active, 'survives a reload unchanged');
});

test('rest is a deadline; extend, shorten, cap and undo work on it', async () => {
  let { active } = await start();
  const [item] = active.items, done = W.completeSet(active, item.id, set(8), NOW);
  assert.deepEqual([done.rest, done.active.restEndsAt, done.active.restTotal], [150, NOW + 150e3, 150]);
  active = W.extendRest(done.active, 30, NOW + 10e3);
  assert.deepEqual([active.restEndsAt, active.restTotal], [NOW + 180e3, 180]);
  assert.equal(W.extendRest(active, -15, NOW + 177e3).restEndsAt, null, 'minus 15 with 3 s left ends it');
  assert.equal(W.extendRest(active, 600, NOW).restEndsAt, NOW + W.MAX_REST * 1000);
  assert.equal(W.extendRest(active, 30, NOW + 200e3).restEndsAt, NOW + 230e3, 'extending a finished rest starts from now');
  assert.equal(W.startRest(active, 0, NOW).restEndsAt, null, 'rest can be zero');
  const undone = W.removeSet(done.active, item.id, done.set.id);
  assert.deepEqual([undone.restEndsAt, undone.items[0].sets.length, undone.itemIdx], [null, 0, 0]);
});

test('typed values are kept, and a changed weight fills the next sets', async () => {
  let { active } = await start();
  const id = active.items[0].id;
  active = W.setDraft(active, id, { kg: 5 });
  active = W.setDraft(active, id, { reps: 7 });
  assert.deepEqual(W.prefill(active, id), { kg: 5, reps: 7, sec: null });
  assert.deepEqual(normalizeActive(JSON.parse(JSON.stringify(active))).draft, { itemId: id, kg: 5, reps: 7 });
  ({ active } = W.completeSet(active, id, W.prefill(active, id), NOW));
  assert.deepEqual(W.prefill(active, id), { kg: 5, reps: 6, sec: null });
  assert.equal(W.completeSet(active, id, set(0)).set, null, 'an empty set is not saved');
});

test('supersets alternate and rest only after the pair', async () => {
  let { active } = await start();
  const [a, b] = active.items;
  active = W.groupExercises(active, [a.id, b.id]);
  const log = [];
  for (let i = 0; i < 6; i++) {
    const { item, values } = W.current(active), result = W.completeSet(active, item.id, values, NOW);
    log.push([item.id === a.id ? 'a' : 'b', result.rest]);
    active = result.active;
  }
  assert.deepEqual(log, [['a', 0], ['b', 150], ['a', 0], ['b', 150], ['a', 0], ['b', 150]]);
  assert.equal(active.itemIdx, 2);
});

test('warm-up sets do not use up planned sets or start a rest', async () => {
  let { active } = await start();
  const id = active.items[0].id, result = W.completeSet(active, id, { ...set(5), tag: 'warm' }, NOW);
  assert.equal(result.rest, 0);
  assert.equal(W.current(result.active).setIndex, 0);
});

test('swap, skip, add and move change today only', async () => {
  const { store, active: first } = await start(), context = store.context(), program = JSON.stringify(store.program);
  let active = W.completeSet(first, first.items[0].id, set(8), NOW).active;
  active = W.swapExercise(active, active.items[0].id, 'lat-pulldown', context);
  assert.deepEqual(active.items.slice(0, 2).map(it => [it.exId, it.goal.sets, it.sets.length]), [['pull-up', 1, 1], ['lat-pulldown', 2, 0]]);
  assert.equal(active.itemIdx, 1);
  active = W.swapExercise(active, active.items[2].id, 'plank', context);
  assert.deepEqual([active.items[2].exId, active.items[2].goal.max, active.items[2].targets[0].sec], ['plank', 45, 20], 'reps never become seconds');
  active = W.skipExercise(active, active.items[2].id);
  assert.equal(active.itemIdx, 3);
  active = W.addExercise(active, 'barbell-curl', context);
  assert.deepEqual([active.items.length, active.itemIdx, active.items.at(-1).goal.max], [7, 6, 12]);
  active = W.moveExercise(active, 6, 1);
  assert.deepEqual([active.items[1].exId, active.itemIdx], ['barbell-curl', 1]);
  active = W.planSets(active, active.items[0].id, 0);
  assert.equal(active.items[0].goal.sets, 1);
  assert.equal(JSON.stringify(store.program), program);
});

test('timed work measures from its start, with time to get ready', async () => {
  let { active } = await start();
  const carry = active.items[4];
  active = W.startWork(active, carry.id, 45, { now: NOW, lead: 5 });
  assert.equal(W.workSeconds(active, NOW + 3000), 0);
  active = W.stopWork(active, NOW + 45900);
  assert.deepEqual([active.work, W.prefill(active, carry.id).sec], [null, 40]);
});

test('finishing late uses the last set as the end, dated by the start', async () => {
  const { active } = await start();
  const done = W.completeSet(active, active.items[0].id, set(8), NOW + 6e5).active;
  assert.equal(W.toSession(done, NOW + 7e5).end, NOW + 7e5);
  assert.equal(W.toSession(done, NOW + 9e7).end, NOW + 6e5);
  assert.equal(W.toSession(done, NOW + 9e7).items.length, 1);
});

test('a finished set, its effort and the notes can be changed during the workout', async () => {
  let { active } = await start();
  const [item] = active.items, done = W.completeSet(active, item.id, set(8), NOW);
  active = W.editSet(done.active, item.id, done.set.id, { rir: 2, kg: 5 });
  assert.deepEqual([W.itemOf(active, item.id).sets[0].rir, W.itemOf(active, item.id).sets[0].kg, active.restEndsAt], [2, 5, NOW + 150e3]);
  assert.equal(W.editSet(active, item.id, done.set.id, { reps: null, kg: null }).items[0].sets.length, 1, 'an emptied set keeps its old values');
  active = W.setNote(W.setNote(active, item.id, 'كتف شمال'), null, 'يوم حلو');
  active = W.toggleWarmup(active, 'monday-w1');
  assert.deepEqual([active.items[0].note, active.note, active.warm], ['كتف شمال', 'يوم حلو', { 'monday-w1': true }]);
  assert.equal(W.goTo(active, 99).itemIdx, 4);
});

test('undo brings back the numbers; a drop set does not lower the next set', async () => {
  const { store } = await testStore(), base = W.addExercise(W.startWorkout(null, store.context()), 'bench-press', store.context());
  const id = base.items[0].id, one = W.completeSet(base, id, { kg: 62.5, reps: 7 });
  const back = W.undoSet(one.active, id, one.set.id);
  assert.deepEqual([W.totalDone(back), back.restEndsAt, W.prefill(back, id).kg, W.prefill(back, id).reps], [0, null, 62.5, 7]);
  assert.equal(W.undoSet(back, id, 'gone'), back);
  const drop = W.completeSet(one.active, id, { kg: 40, reps: 12, tag: 'drop' }).active;
  assert.equal(W.prefill(drop, id).kg, 62.5);
});

test('adding or skipping another exercise does not stop a running timer', async () => {
  const { store, clock } = await testStore();
  let active = W.addExercise(W.startWorkout(null, store.context()), 'walk', store.context());
  const walk = active.items[0].id;
  active = W.addExercise(W.startWork(active, walk, 1200, { now: clock.now }), 'dip', store.context());
  assert.equal(active.work.itemId, walk);
  assert.equal(W.skipExercise(active, active.items[1].id).work.itemId, walk);
  assert.equal(W.skipExercise(active, walk).work, null);
});

test('a walk keeps the page awake until the worker can take the alarm; a normal rest does not need it', async () => {
  const { store, clock } = await testStore(), awake = [], posted = [];
  const win = { document: { visibilityState: 'visible', addEventListener() {} } };
  const timer = createTimer(store, { play() {}, keepAlive: on => awake.push(on) }, { win, now: () => clock.now, post: m => posted.push(m.t) });
  store.start(null);
  store.setActive(W.addExercise(store.active, 'walk', store.context()));
  store.setActive(W.startWork(store.active, store.active.items[0].id, 1200, { now: clock.now }));
  assert.deepEqual([awake.at(-1), posted.at(-1)], [true, 'cancel']);
  clock.now += 1000e3;
  store.saveSettings({ sound: false }); // any change redraws the timer
  assert.equal(awake.at(-1), false);
  timer.startRest(150);
  store.setActive({ ...store.active, work: null });
  assert.deepEqual([awake.at(-1), posted.at(-1)], [false, 'rest']);
  store.discard();
});
