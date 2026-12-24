import test from 'node:test';
import assert from 'node:assert/strict';
import {
  consistency, deload, detectRecords, e1rm, estimateMinutes, firstWeekday, indexHistory, metricsFor, muscleSets, nextDay, nextTarget,
  plannedPerWeek, platesFor, recordText, series, sessionSummary, sessionTotals, warmupRamp, weekStart,
} from '../js/progress.js';
import { addDays, normalizeSession } from '../js/model.js';
import { defaultProgram, resolveExercise, usualStep } from '../js/library.js';
import { clock, count, dateText, nextStep, setDigits, setText, WORDS } from '../js/format.js';
import { set } from './helpers.js';

const ex = id => resolveExercise(id);
let serial = 0;
/** session('2026-12-21', {squat: [set(10, 60)]}, {bw: 80}) */
const session = (date, work, more = {}) => {
  const start = new Date(`${date}T18:00:00`).getTime();
  return normalizeSession({
    id: `s${++serial}`, start, end: start + 45 * 6e4, date, ...more,
    items: Object.entries(work).map(([exId, sets]) => ({ exId, sets, goal: more.goal })),
  });
};
const plain = text => text.replace(/[\u2066-\u2069]/g, '');
const target = (id, sessions, { item = { sets: 3, min: 6, max: 10 }, today = '2026-12-23', rules, exercise = ex(id) } = {}) => {
  const out = nextTarget({ ex: exercise, item, history: indexHistory(sessions).get(id) ?? [], today, rules });
  return { ...out, reason: plain(out.reason), kg: out.sets.map(s => s.kg), reps: out.sets.map(s => s.reps ?? s.sec) };
};
const threeOf = (reps, kg, more) => [set(reps, kg, more), set(reps, kg, more), set(reps, kg, more)];

test('rule 1: every set at max adds one step and returns to min', () => {
  const t = target('squat', [session('2026-12-21', { squat: threeOf(10, 60) })]);
  assert.deepEqual([t.rule, t.kg, t.reps, t.change], ['add-load', [62.5, 62.5, 62.5], [6, 6, 6], 2.5]);
  assert.equal(t.reason, 'كمّلت 3 جولات × 10 تكرارات، زوّد 2.5 كجم');
  const twice = target('squat', [session('2026-12-19', { squat: threeOf(10, 60) }), session('2026-12-21', { squat: threeOf(11, 60) })]);
  assert.match(twice.reason, /مرتين/);
  assert.equal(target('squat', [session('2026-12-21', { squat: threeOf(10, 60) })], { rules: { confirm: 2 } }).rule, 'hold');
});

test('rule 1: effort at zero, or an unfinished workout, keeps the load', () => {
  const tired = target('squat', [session('2026-12-21', { squat: [set(10, 60, { rir: 1 }), set(10, 60), set(10, 60, { rir: 0 })] })]);
  assert.deepEqual([tired.rule, tired.kg[0], tired.reps], ['hold', 60, [10, 10, 10]]);
  const short = target('squat', [session('2026-12-21', { squat: [set(10, 60)] }, { goal: { sets: 3, min: 6, max: 10, rest: 90 } })]);
  assert.deepEqual([short.rule, short.kg[0]], ['hold', 60]);
  const fewerPlanned = target('squat', [session('2026-12-21', { squat: [set(10, 60), set(10, 60)] }, { goal: { sets: 2, min: 6, max: 10, rest: 90 } })]);
  assert.deepEqual([fewerPlanned.rule, fewerPlanned.kg], ['add-load', [62.5, 62.5, 62.5]]);
});

test('rule 1: bodyweight starts at +2.5 kg, assistance goes down, holds get longer, pyramids move together', () => {
  assert.deepEqual(target('pull-up', [session('2026-12-21', { 'pull-up': threeOf(10) })]).kg, [2.5, 2.5, 2.5]);
  assert.deepEqual(target('pull-up', [session('2026-12-21', { 'pull-up': threeOf(10, 5) })]).kg, [7.5, 7.5, 7.5]);
  const assist = target('assisted-pull-up', [session('2026-12-21', { 'assisted-pull-up': threeOf(10, 20) })]);
  assert.deepEqual([assist.kg[0], assist.change], [15, -5]);
  assert.equal(assist.reason, 'كمّلت 3 جولات × 10 تكرارات، قلّل المساعدة 5 كجم');
  const plank = target('plank', [session('2026-12-21', { plank: [{ sec: 45 }, { sec: 45 }] })], { item: { sets: 2, min: 20, max: 45 } });
  assert.deepEqual([plank.rule, plank.reps], ['add-rep', [50, 45]]);
  const carry = target('farmer-carry', [session('2026-12-21', { 'farmer-carry': [{ sec: 45, kg: 24 }] })], { item: { sets: 1, min: 30, max: 45 } });
  assert.deepEqual([carry.kg, carry.reps], [[26.5], [30]]);
  assert.deepEqual(target('squat', [session('2026-12-21', { squat: [set(10, 50), set(10, 60), set(10, 70)] })]).kg, [52.5, 62.5, 72.5]);
});

test('rule 2: one more rep on the first set below max', () => {
  const t = target('pull-up', [session('2026-12-21', { 'pull-up': [set(10), set(8), set(7)] })]);
  assert.deepEqual([t.rule, t.reps, t.reason], ['add-rep', [10, 9, 7], 'زوّد تكرار واحد في الجولة التانية']);
  assert.deepEqual(target('dead-hang', [session('2026-12-21', { 'dead-hang': [{ sec: 43 }] })], { item: { sets: 1, min: 20, max: 45 } }).reps, [45]);
  assert.deepEqual(target('squat', [session('2026-12-21', { squat: [set(5, 40, { tag: 'warm' }), set(8, 60), set(12, 30, { tag: 'drop' })] })]).reps, [9, 8, 8], 'warm-up and drop sets are ignored');
});

test('rule 3: first set below min twice at the same load suggests about 10% less', () => {
  const low = [session('2026-12-19', { squat: [set(5, 60), set(5, 60)] }), session('2026-12-21', { squat: [set(4, 60), set(4, 60)] })];
  const t = target('squat', low);
  assert.deepEqual([t.rule, t.kg[0]], ['reduce', 55]);
  assert.match(t.reason, /مرتين ورا بعض، انزل من 60 كجم لـ 55 كجم/);
  assert.equal(target('squat', low.slice(1)).rule, 'add-rep', 'one bad day is not enough');
  assert.equal(target('squat', [...low, session('2026-12-22', { squat: [set(5, 55)] })]).rule, 'add-rep', 'not again right after a cut');
  assert.deepEqual(target('pull-up', [session('2026-12-19', { 'pull-up': [set(5)] }), session('2026-12-21', { 'pull-up': [set(4)] })]).reps, [3, 3, 3]);
  assert.equal(target('squat', [session('2026-12-19', { squat: [set(5, 2.5)] }), session('2026-12-21', { squat: [set(4, 2.5)] })]).kg[0], 0);
});

test('rule 4: a gap of 14 days suggests 10% less once', () => {
  const before = session('2026-12-01', { squat: threeOf(8, 100) });
  const t = target('squat', [before], { today: '2026-12-15' });
  assert.deepEqual([t.rule, t.kg[0], t.reps[0]], ['comeback', 90, 8]);
  assert.match(t.reason, /بقالك 14 يوم/);
  assert.equal(target('squat', [before], { today: '2026-12-14' }).rule, 'add-rep');
  assert.equal(target('squat', [before, session('2026-12-15', { squat: threeOf(8, 90) })], { today: '2026-12-17' }).rule, 'add-rep');
  assert.equal(target('squat', [before], { today: '2026-12-15', rules: { gapDays: 30 } }).rule, 'add-rep');
});

test('targets in pounds move on the pound grid; the first workout and cardio have plain goals', () => {
  const pounds = { ...ex('squat'), unit: 'lb', step: 5 };
  const t = target('squat', [session('2026-12-21', { squat: threeOf(10, 45 * 0.45359237) })], { exercise: pounds });
  assert.match(t.reason, /زوّد 5 رطل/);
  assert.equal(Math.round(t.kg[0] / 0.45359237 * 10) / 10, 50);
  assert.deepEqual([target('squat', []).rule, target('squat', []).kg[0]], ['first', null]);
  const walk = target('walk', [session('2026-12-21', { walk: [{ sec: 1200 }] })], { item: { sets: 1, min: 1500, max: 1500 } });
  assert.deepEqual([walk.rule, walk.reps], ['repeat', [1500]]);
});

test('e1RM: Epley, 1 to 12 reps, with bodyweight only when it is known', () => {
  assert.equal(e1rm(100, 1), 100);
  assert.equal(e1rm(100, 10), 133.3);
  assert.equal(e1rm(100, 13), null);
  const history = bw => indexHistory([session('2026-12-21', { 'pull-up': [set(6, 10)] }, { bw })]).get('pull-up');
  assert.deepEqual(series(ex('pull-up'), history(80), 'e1rm').map(p => p.value), [108]);
  assert.deepEqual(series(ex('pull-up'), history(null), 'e1rm'), []);
  assert.deepEqual(metricsFor(ex('pull-up'), history(null)), ['load', 'reps', 'volume']);
});

test('records compare with earlier sessions only and the first session is a baseline', () => {
  const index = indexHistory([session('2026-12-19', { squat: [set(8, 60), set(10, 50), set(3, 90, { tag: 'warm' })] })]), history = index.get('squat');
  const types = (s, done) => detectRecords({ ex: ex('squat'), set: { rir: null, tag: null, sec: null, ...s }, history, done }).map(r => r.type);
  assert.deepEqual(detectRecords({ ex: ex('squat'), set: set(10, 100), history: [] }), []);
  assert.deepEqual(types(set(5, 62.5)), ['weight']);
  assert.deepEqual(types(set(8, 62.5)), ['weight', 'e1rm']);
  assert.deepEqual(types(set(9, 60)), ['reps', 'e1rm']);
  assert.deepEqual(types(set(8, 60)), [], 'equal is not a record');
  assert.deepEqual(types(set(8, 55)), [], 'already beaten by a heavier set');
  assert.deepEqual(types(set(9, 60), [set(9, 60)]), [], 'announced once per workout');
  assert.deepEqual(types(set(20, 100, { tag: 'warm' })), []);
  assert.equal(plain(recordText(ex('squat'), { type: 'reps', value: 9, previous: 8 })), 'رقم جديد: 9 تكرارات بدل 8');

  const assisted = indexHistory([session('2026-12-19', { 'assisted-dip': [set(8, 30)] })]).get('assisted-dip');
  const [r] = detectRecords({ ex: ex('assisted-dip'), set: set(6, 25), history: assisted });
  assert.deepEqual([r.type, r.value, r.previous], ['weight', 25, 30]);
  const hang = indexHistory([session('2026-12-19', { 'dead-hang': [{ sec: 40 }] })]).get('dead-hang');
  assert.equal(detectRecords({ ex: ex('dead-hang'), set: { sec: 41 }, history: hang })[0].type, 'time');
  const heavier = indexHistory([session('2026-12-19', { 'pull-up': [set(8)] }, { bw: 80 })]).get('pull-up');
  assert.deepEqual(detectRecords({ ex: ex('pull-up'), set: set(8), history: heavier, bw: 82 }), [], 'gaining weight is not a record');
});

test('totals keep reps, seconds and minutes apart; the summary compares with last time', () => {
  const old = session('2026-12-19', { squat: [set(8, 60), set(8, 60)], 'pull-up': [set(8)] });
  const now = session('2026-12-21', {
    squat: [set(10, 20, { tag: 'warm' }), set(9, 60), set(10, 60)], 'pull-up': [set(8, 5)],
    'farmer-carry': [{ sec: 45, kg: 20 }], walk: [{ sec: 1500 }], 'assisted-dip': [set(10, 20)],
  });
  assert.deepEqual(sessionTotals(now, ex), { sets: 6, reps: 37, holdSec: 45, cardioSec: 1500, volume: 1180, durationSec: 2700 });
  const summary = sessionSummary(now, { index: indexHistory([old, now]), exercise: ex });
  assert.deepEqual(summary.records.map(r => [r.exId, r.type, r.value, r.previous]), [['squat', 'reps', 10, 8], ['squat', 'e1rm', 80, 76], ['pull-up', 'weight', 5, 0]]);
  assert.deepEqual(summary.changes[0], { exId: 'squat', measure: 'reps', amount: { from: 16, to: 19 }, kg: { from: 60, to: 60 }, sets: { from: 2, to: 2 } });
});

test('deleted and double-saved sessions count nowhere', () => {
  const day = '2026-12-21', sessions = [session(day, { squat: [set(8, 60)] }), session(day, { squat: [set(8, 60)] }, { dupOf: 'x' }), session(day, { squat: [set(8, 60)] }, { del: true })];
  assert.equal(indexHistory(sessions).get('squat').length, 1);
  assert.equal(muscleSets(sessions, { exercise: ex, today: day, weeks: 1 })[0].muscles.quads, 1);
});

test('sets per muscle: main 1, helping 0.5, by week', () => {
  const [thisWeek, lastWeek] = muscleSets([
    session('2026-12-21', { dip: threeOf(8), 'push-up': [set(8), set(9, null, { tag: 'warm' })], 'arm-circles': [set(15)], walk: [{ sec: 900 }] }),
    session('2026-12-18', { dip: [set(8)] }),
  ], { exercise: ex, first: 6, today: '2026-12-23', weeks: 2 });
  assert.deepEqual([thisWeek.start, thisWeek.muscles], ['2026-12-19', { chest: 4, triceps: 3.5, shoulders: 2, abs: 0.5 }]);
  assert.deepEqual(lastWeek.muscles, { chest: 1, triceps: 1, shoulders: 0.5 });
});

test('weeks start on Saturday in Egypt and Sunday in Saudi Arabia, or as set', () => {
  assert.equal(firstWeekday(-1, 'ar-EG'), 6);
  assert.equal(firstWeekday(-1, 'ar-SA'), 0);
  assert.equal(firstWeekday(1, 'ar-EG'), 1);
  assert.equal(weekStart('2026-12-23', 6), '2026-12-19');
  assert.equal(weekStart('2026-12-19', 6), '2026-12-19');
  assert.equal(weekStart('2026-12-19', 0), '2026-12-13');
});

test('consistency counts weeks that met the goal and never breaks on the current week', () => {
  const at = dates => dates.map(d => session(d, { squat: [set(8, 60)] }));
  const options = { goal: 2, first: 6, today: '2026-12-23' };
  const past = at(['2026-12-05', '2026-12-07', '2026-12-13', '2026-12-15']);
  assert.deepEqual((({ streak, thisWeek }) => [streak, thisWeek])(consistency(past, options)), [2, 0]);
  assert.equal(consistency([...past, ...at(['2026-12-19', '2026-12-20'])], options).streak, 3);
  assert.equal(consistency([...past, ...at(['2026-12-20', '2026-12-20'])], options).streak, 2, 'two on one day count once');
  assert.equal(consistency(at(['2026-12-05', '2026-12-07']), options).streak, 0, 'an empty week breaks it');
  const walks = ['2026-12-19', '2026-12-20'].map(d => session(d, { walk: [{ sec: 900 }] }, { dayKind: 'recovery' }));
  assert.equal(consistency(walks, options).thisWeek, 0);
  assert.equal(plannedPerWeek(defaultProgram()), 4);
});

test('next workout follows the rotation, so a missed day only moves it later', () => {
  const program = defaultProgram(), done = (date, dayId) => session(date, { dip: [set(8)] }, { dayId });
  const at = (sessions, today) => { const n = nextDay(program, sessions, today); return [n.day.id, n.isRest, n.doneToday, n.next.id, n.nextIn]; };
  assert.deepEqual(at([], '2026-12-23'), ['monday', false, false, 'monday', 0]);
  const monday = [done('2026-12-21', 'monday')];
  assert.deepEqual(at(monday, '2026-12-21'), ['wednesday', false, true, 'wednesday', 2]);
  assert.deepEqual(at(monday, '2026-12-22'), ['tuesday', true, false, 'wednesday', 1]);
  assert.deepEqual(at(monday, '2026-12-23'), ['wednesday', false, false, 'wednesday', 0]);
  assert.deepEqual(at(monday, '2026-12-28'), ['wednesday', false, false, 'wednesday', 0]);
  assert.deepEqual(at([...monday, done('2026-12-22', 'tuesday')], '2026-12-23'), ['wednesday', false, false, 'wednesday', 0]);
  const saturday = [done('2026-12-26', 'saturday')];
  assert.deepEqual(at(saturday, '2026-12-27'), ['sunday', true, false, 'monday', 1]);
  assert.deepEqual(at(saturday, '2026-12-28'), ['monday', false, false, 'monday', 0]);
  const twice = { ...program, rotation: ['monday', 'wednesday', 'monday', 'saturday'] };
  const ab = [done('2026-12-19', 'monday'), done('2026-12-20', 'wednesday'), done('2026-12-21', 'monday')];
  assert.equal(nextDay(twice, ab, '2026-12-23').day.id, 'saturday', 'the second A of the cycle is told apart from the first');
});

test('estimated length: his own median, else from the plan', () => {
  const [day] = defaultProgram().days;
  assert.deepEqual(estimateMinutes(day, []), { minutes: 39, source: 'plan' });
  const own = [30, 50, 0, 40, 600].map((min, i) => ({ ...session(addDays('2026-12-01', i), { dip: [set(8)] }, { dayId: 'monday' }) , min }))
    .map(s => ({ ...s, end: s.start + s.min * 6e4 }));
  assert.deepEqual(estimateMinutes(day, own), { minutes: 40, source: 'history' });
});

test('deload is suggested when two main lifts stall in the same fortnight', () => {
  const stalled = { dip: [set(4)], 'pull-up': [set(5)] };
  const ask = (sessions, today = '2026-12-23') => deload({ program: defaultProgram(), index: indexHistory(sessions), exercise: ex, today });
  const both = [session('2026-12-19', stalled), session('2026-12-21', stalled)];
  assert.deepEqual(ask(both).exIds.sort(), ['dip', 'pull-up']);
  assert.match(plain(ask(both).reason), /أداءك نزل في تمرينين/);
  assert.equal(ask(both.slice(1)).suggest, false);
  assert.equal(ask([session('2026-12-19', { dip: [set(4)] }), session('2026-12-21', { dip: [set(4)] })]).suggest, false);
  assert.equal(ask(both, '2027-01-20').suggest, false);
});

test('plates: per side, fewest plates, nearest reachable weight', () => {
  const kg = { bar: 20, list: [25, 20, 15, 10, 5, 2.5, 1.25] };
  assert.deepEqual(platesFor(100, kg), { perSide: [{ plate: 25, n: 1 }, { plate: 15, n: 1 }], total: 100, exact: true });
  assert.deepEqual(platesFor(62.5, kg).perSide, [{ plate: 20, n: 1 }, { plate: 1.25, n: 1 }]);
  assert.deepEqual(platesFor(100, { bar: 20, list: [25, 20] }), { perSide: [{ plate: 20, n: 2 }], total: 100, exact: true });
  assert.deepEqual(platesFor(61, kg), { perSide: [{ plate: 20, n: 1 }], total: 60, exact: false });
  assert.deepEqual(platesFor(15, kg), { perSide: [], total: 20, exact: false });
  assert.deepEqual(platesFor(135, { bar: 45, list: [45, 35, 25, 10, 5, 2.5] }).perSide, [{ plate: 45, n: 1 }]);
});

test('warm-up ramp climbs to the working weight without repeats', () => {
  assert.deepEqual(warmupRamp(ex('squat'), 100).map(s => [s.kg, s.reps]), [[20, 10], [50, 8], [70, 5], [85, 2]]);
  assert.deepEqual(warmupRamp(ex('squat'), 30).map(s => s.kg), [20, 25]);
  assert.deepEqual(warmupRamp(ex('squat'), 20), []);
  assert.deepEqual(warmupRamp(ex('pull-up'), 10), []);
});

test('texts follow the chosen digits', () => {
  assert.equal(plain(setText(ex('pull-up'), set(8, 5, { sec: null }))), '+5 كجم × 8');
  setDigits('arab');
  assert.equal(plain(setText(ex('squat'), set(8, 62.5, { sec: null }))), '٦٢٫٥ كجم × ٨');
  setDigits('latn');
  assert.equal(plain(setText(ex('walk'), { kg: null, reps: null, sec: 1500 })), '25 دقيقة');
  assert.deepEqual([95, 3700, -3].map(clock), ['1:35', '1:01:40', '0:00']);
  assert.deepEqual([1, 2, 5, 12, 103].map(n => count(n, WORDS.set)), ['جولة واحدة', 'جولتين', '5 جولات', '12 جولة', '103 جولات']);
  assert.match(dateText('2026-12-21', new Date(2026, 11, 23)), /^الاثنين.? 21 ديسمبر$/);
  assert.match(dateText('2025-12-21', new Date(2026, 11, 23)), /2025/);
});

test('changing the unit moves weights and steps onto the grid of the new unit', () => {
  assert.deepEqual([nextStep(44.1, 5), nextStep(44.1, -5), nextStep(45, 5), nextStep(20.41, 2.5), nextStep(22, 2.5), nextStep(1, -2.5)], [50, 40, 50, 22.5, 24.5, 0]);
  assert.deepEqual([usualStep('lateral-raise', 'lb'), usualStep('lateral-raise', 'kg'), usualStep('bench-press', 'lb'), usualStep('leg-press', 'lb'), usualStep(null, 'kg')], [2.5, 1, 5, 20, 2.5]);
});
