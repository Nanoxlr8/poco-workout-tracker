import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, compact, emptyRecords, fold, localDate, mergeRecords, migrateV1, normalizeProgram, normalizeSession, normalizeSettings,
  parseBackup, parseLoad, parseNumber, uid, v1Payload,
} from '../js/model.js';
import { LIBRARY, EQUIPMENT, MUSCLES, V1_EXERCISE_IDS, V1_NAMES, alternatives, defaultProgram, resolveExercise } from '../js/library.js';
import { readV1 } from '../js/store.js';
import { FakeStorage, fixture } from './helpers.js';

test('numbers and loads are read from Arabic and Latin text', () => {
  assert.equal(parseNumber('٨'), 8);
  assert.equal(parseNumber('۲۰٫۵'), 20.5);
  assert.equal(parseNumber('20,5'), 20.5);
  assert.equal(parseNumber('8 reps'), null);
  assert.equal(parseNumber(''), null);
  const loads = {
    'وزن الجسم': [null, ''], '20 كجم': [20, ''], '٢٠': [20, ''], '٢٠٫٥ كيلو': [20.5, ''], '+5 كجم': [5, ''], '10+ كجم': [10, ''],
    'وزن الجسم + 10': [10, ''], '45 lb': [20.412, ''], '20 kg': [20, ''], '0': [null, ''],
    'شنطة 10 كيلو': [10, 'شنطة 10 كيلو'], '2x24': [null, '2x24'], '24" band': [null, '24" band'], '-20 كجم': [null, '-20 كجم'],
    'أوزان ثقيلة': [null, 'أوزان ثقيلة'], '10-12 كجم': [null, '10-12 كجم'], '5000': [null, '5000'],
  };
  for (const [text, [kg, note]] of Object.entries(loads)) assert.deepEqual(parseLoad(text), { kg, note }, text);
});

test('dates are local, never UTC', () => {
  assert.equal(localDate(new Date(2026, 11, 22, 0, 30).getTime()), '2026-12-22');
  assert.equal(localDate(new Date(2026, 11, 21, 23, 50).getTime()), '2026-12-21');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('ids are unique and work without crypto.randomUUID', () => {
  const ids = new Set(Array.from({ length: 2000 }, uid));
  assert.equal(ids.size, 2000);
  assert.match([...ids][0], /^[a-z0-5]{16}$/);
});

test('library: ids, muscles, equipment and alternatives are consistent; every v1 name is known', () => {
  const ids = new Set(LIBRARY.map(ex => ex.id));
  assert.equal(ids.size, LIBRARY.length);
  assert.equal(new Set(LIBRARY.map(ex => fold(ex.ar))).size, LIBRARY.length);
  for (const ex of LIBRARY) {
    for (const alt of ex.alts) assert.ok(ids.has(alt) && alt !== ex.id, `${ex.id} -> ${alt}`);
    for (const m of [...ex.primary, ...ex.secondary]) assert.ok(MUSCLES[m], `${ex.id}: ${m}`);
    assert.ok(EQUIPMENT[ex.equip], ex.id);
    assert.ok(ex.kind === 'cardio' || ex.primary.length, ex.id);
  }
  for (const id of [...Object.values(V1_NAMES), ...Object.values(V1_EXERCISE_IDS)]) assert.ok(id === null || ids.has(id), id);
  assert.equal(Object.keys(V1_EXERCISE_IDS).length, 27);
  for (const day of defaultProgram().days) for (const it of [...day.items, ...day.warmup]) assert.ok(ids.has(it.exId), it.exId);
  assert.deepEqual(normalizeProgram(defaultProgram()), defaultProgram());
  assert.equal(alternatives('dip', LIBRARY)[0].id, 'assisted-dip');
  assert.equal(resolveExercise('gone').ar, 'تمرين محذوف');
});

test('merge: newest wins, deletions included, and both orders give the same result', () => {
  const s = (id, u, note, del = false) => normalizeSession({ id, u, note, del, start: 1e12 });
  const a = [s('one', 5, 'a'), s('two', 9, 'a'), s('gone', 20, 'a', true)];
  const b = [s('two', 7, 'b'), s('three', 1, 'b'), s('gone', 10, 'b')];
  const sort = list => [...list].sort((x, y) => x.id.localeCompare(y.id));
  const ab = mergeRecords(a, b), ba = mergeRecords(b, a);
  assert.deepEqual(sort(ab.list), sort(ba.list));
  assert.deepEqual(ab.changed, ['three']);
  assert.equal(ba.replaced.length, 2);
  assert.equal(ab.list.find(r => r.id === 'gone').del, true);
  assert.equal(mergeRecords(a, a).list, a, 'merging the same data changes nothing');
});

const v1Expected = file => {
  // Independent count from the raw v1 file, the way the audit defines it.
  const out = { sessions: file.history.length, sets: 0, reps: 0, hold: 0, minutes: 0 };
  for (const h of file.history) for (const [name, sets] of Object.entries(h.exercises)) {
    if (name.includes('راحة سلبية')) continue;
    for (const s of sets) {
      out.sets++;
      if (/المشي الخفيف|إطالات|الدراجة/.test(name)) out.minutes += s.reps;
      else if (name.includes('حمل الأوزان')) out.hold += s.reps;
      else out.reps += s.reps;
    }
  }
  return out;
};
const totals = sessions => {
  const out = { sessions: sessions.length, sets: 0, reps: 0, hold: 0, minutes: 0 };
  for (const s of sessions) for (const it of s.items) for (const x of it.sets) {
    out.sets++;
    out.reps += x.reps ?? 0;
    if (resolveExercise(it.exId).kind === 'cardio') out.minutes += x.sec / 60; else out.hold += x.sec ?? 0;
  }
  return out;
};

test('acceptance 9: a file written by the real v1 app migrates completely', () => {
  const raw = JSON.parse(fixture('v1-progress.json'));
  const { records, report } = migrateV1(v1Payload(raw));
  const finished = records.sessions.filter(s => !s.id.startsWith('v1-open-'));
  assert.deepEqual(totals(finished), v1Expected(raw));
  assert.equal(report.sessions, raw.history.length);
  assert.equal(raw.history.reduce((n, h) => n + h.totalReps, 0) > totals(finished).reps, true, 'v1 had added seconds to reps');

  const [first, twice] = finished;
  assert.equal(first.date, '2026-11-30');
  assert.deepEqual([first.dayId, first.dayName, first.dayKind], ['monday', 'تمرين أ', 'train']);
  assert.equal(twice.dupOf, first.id, 'the double save is flagged, not deleted');
  assert.equal(report.duplicates, 1);
  assert.deepEqual(first.items.map(it => it.exId), ['pull-up', 'push-up', 'dip', 'chin-up', 'farmer-carry']);
  assert.deepEqual(first.items[0].sets.map(s => s.reps), [9, 8, 7]);
  assert.equal(first.items[2].sets[0].kg, 5);
  const carry = first.items[4];
  assert.deepEqual(carry.sets.map(s => [s.kg, s.reps, s.sec, s.rir]), [[null, null, 40, 1], [24, null, 45, 0], [null, null, 45, 1]]);
  assert.equal(carry.note, '2x24 / أوزان ثقيلة', 'text that is not a number is kept');

  const custom = records.exercises[0];
  assert.deepEqual([records.exercises.length, custom.ar, custom.en, custom.kind], [1, 'ضغط كتف <b>دمبل</b>', 'DB Shoulder Press', 'weight']);
  const wednesday = finished.find(s => s.dayId === 'wednesday');
  assert.deepEqual(wednesday.items.find(it => it.exId === custom.id).sets.map(s => s.kg), [12.5, 12.5, 12.5]);
  assert.deepEqual(wednesday.items[1].sets.slice(0, 2).map(s => s.kg), [20, 10]);

  const [program] = records.programs, day = program.days.find(d => d.id === 'wednesday');
  assert.deepEqual([program.days.length, day.items[0].sets, day.items[0].min, day.items[0].max], [7, 4, 6, 10]);
  assert.deepEqual([day.items.at(-1).exId, day.items.at(-1).rest], [custom.id, 75]);
  assert.equal(program.days.find(d => d.id === 'tuesday').items[0].max, 25 * 60, 'walking is minutes, not seconds');
  assert.equal(program.days.find(d => d.id === 'sunday').items.length, 0);

  const open = records.sessions.filter(s => s.id.startsWith('v1-open-'));
  assert.deepEqual(open.map(s => [s.id, s.items.flatMap(it => it.sets).length]), [['v1-open-wednesday-2026-12-09', 4]]);
});

test('migrating the phone and the PC copies gives one set of records, and recovers hidden workouts', () => {
  const phone = migrateV1(readV1(new FakeStorage(JSON.parse(fixture('v1-storage.json')))));
  const pc = migrateV1(v1Payload(JSON.parse(fixture('v1-progress.json'))));
  assert.equal(phone.report.sessions, pc.report.sessions);
  const recovered = phone.records.sessions.filter(s => s.id.startsWith('v1-open-')).map(s => s.id).sort();
  assert.deepEqual(recovered, ['v1-open-friday-2026-12-04', 'v1-open-wednesday-2026-12-09'], 'the workout v1 lost after 3 a.m. is back');
  const merged = mergeRecords(phone.records.sessions, pc.records.sessions);
  assert.equal(merged.list.length, phone.records.sessions.length);
  assert.deepEqual(merged.changed, []);
  assert.deepEqual(mergeRecords(phone.records.exercises, pc.records.exercises).changed, []);
});

test('an odd v1 history never throws and never loses a session', () => {
  const twin = { id: 'sess_1700000000000', date: 'garbage', exercises: { x: [{ reps: 5, load: 7 }] } };
  const { records } = migrateV1({
    history: [twin, { ...twin, exercises: { y: [{ reps: '٦' }] } }, { dateFormatted: 'قديم' }, null, 'x', { exercises: 'bad', date: 5 },
      { date: '2024-01-01T10:00:00Z', dayKey: 'monday', exercises: { constructor: [{ reps: 3 }], __proto__: [] } }],
    plan: { monday: { exercises: [null, { nameAr: 'تمرين الضغط', targetReps: 0, sets: 'x', restSec: 900 }] } },
  }, Date.parse('2026-01-01'));
  assert.equal(records.sessions.length, 5);
  assert.equal(new Set(records.sessions.map(s => s.id)).size, 5);
  assert.equal(records.programs[0].days[0].items[0].rest, 300);
});

test('acceptance 7: bad backups are rejected with a message, HTML stays harmless text', () => {
  for (const bad of ['{}', '[]', '{"plan":{}}', '{"plan":{},"history":[]}', 'null', '5', '"x"', '', '{', '<html></html>',
    '{"app":"poco","v":3}', '{"app":"poco","v":3,"sessions":[{}],"programs":[{"days":[]}]}', '{"v":99,"app":"poco","sessions":[]}']) {
    const result = parseBackup(bad);
    assert.equal(result.ok, false, bad);
    assert.ok(result.error.length > 10);
  }
  const evil = '"><img src=x onerror=alert(1)>';
  const result = parseBackup({
    app: 'poco', v: 3,
    sessions: [{ id: evil, u: 5, start: 1.7e12, dayName: evil, note: evil, items: [{ id: evil, exId: evil, sets: [{ id: evil, kg: evil, reps: 5, tag: evil }] }] }],
    exercises: [{ id: 'cx-1', ar: evil, kind: evil, primary: [evil, 'chest'] }],
    programs: [{ name: evil, rotation: [evil], days: [{ id: evil, name: evil, items: [{ exId: evil, sets: evil }] }] }],
    settings: { digits: 7, sound: 'yes', rules: { gapDays: evil }, plates: { kg: { list: [evil] } } },
  });
  assert.equal(result.ok, true);
  const [session] = result.records.sessions;
  assert.match(session.id, /^h-\w+$/);
  assert.equal(session.dayName, evil, 'kept as plain text');
  assert.match(session.items[0].exId, /^h-\w+$/);
  assert.deepEqual([session.items[0].sets[0].kg, session.items[0].sets[0].tag], [null, null]);
  assert.deepEqual(result.records.exercises[0].primary, ['chest']);
  assert.deepEqual(result.records.programs[0].rotation, [result.records.programs[0].days[0].id]);
  assert.deepEqual(result.settings, normalizeSettings({}));
});

test('records survive storage and a full backup round trip', () => {
  const { records } = migrateV1(readV1(new FakeStorage(JSON.parse(fixture('v1-storage.json')))));
  const back = parseBackup(compact({ app: 'poco', v: 3, ...records }));
  assert.deepEqual(back.records, records);
  assert.equal(parseBackup(JSON.stringify({ app: 'poco', v: 3, ...emptyRecords(), legacy: JSON.parse(fixture('v1-progress.json')) })).summary.sessions, 8);
});
