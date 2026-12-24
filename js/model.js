// Pure data model v3: ids, dates, parsing, normalising, merging, v1 migration, backups.
// Nothing here touches the DOM or storage, and nothing here throws on bad input.
import { KG_PER_LB } from './format.js';
import { LIBRARY, V1_NAMES, V1_EXERCISE_IDS, defaultProgram, resolveExercise } from './library.js';

export const VERSION = 3;
export const COLLECTIONS = ['sessions', 'programs', 'exercises', 'body'];
export const KINDS = ['weight', 'body', 'assist', 'time', 'cardio'];
const TAGS = ['warm', 'drop', 'fail'];
const PROGRAM_ID = 'main';

export const DEFAULT_SETTINGS = {
  sound: true,
  vibrate: true,
  keepAwake: true,
  keepAlive: false,
  offerAlerts: true, // ask once, during a rest, whether to ring on a locked phone
  welcomed: false,
  digits: 'latn',
  unit: 'kg',
  weekStart: -1,
  weeklyGoal: 0,
  rules: { bodyFirstLoad: 2.5, minRir: 1, confirm: 1, reducePct: 10, lowRuns: 2, gapDays: 14, holdStep: 5 },
  plates: {
    kg: { bar: 20, list: [25, 20, 15, 10, 5, 2.5, 1.25] },
    lb: { bar: 45, list: [45, 35, 25, 10, 5, 2.5] },
  },
};

// ---------- ids and dates ----------

/** Random 16-character id. Works on plain http, where crypto.randomUUID is missing. */
export function uid() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.random() * 256;
  return Array.from(bytes, b => 'abcdefghijklmnopqrstuvwxyz012345'[b & 31]).join('');
}

/** Stable short hash, used for ids that must come out equal on every device. */
export function hash(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Local calendar date of a timestamp as YYYY-MM-DD. */
export function localDate(ms = Date.now()) {
  const d = new Date(ms), two = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Day number of a YYYY-MM-DD date; differences between two of them are whole days. */
export const dayNumber = date => Math.round(Date.parse(date + 'T00:00:00Z') / 864e5);
export const dayDiff = (from, to) => dayNumber(to) - dayNumber(from);
export const addDays = (date, n) => new Date((dayNumber(date) + n) * 864e5).toISOString().slice(0, 10);
const isDate = v => typeof v === 'string' && DATE.test(v) && !Number.isNaN(dayNumber(v)) && addDays(v, 0) === v;
const dateNoon = date => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d, 12).getTime(); };

// ---------- text and numbers ----------

/** Arabic-Indic and Persian digits to 0-9, Arabic decimal and thousands marks to '.' and ''. */
export const latinDigits = text => String(text)
  .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660)
  .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6f0)
  .replace(/٫/g, '.').replace(/٬/g, '');

/** "٢٠٫٥", "20,5", " 20.5 " -> 20.5; anything that is not one plain number -> null. */
export function parseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const t = latinDigits(value).trim().replace(',', '.');
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

/** Fold spelling variants so "إطالات" finds "اطالات". */
export const fold = text => latinDigits(text).normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();

const KG_WORDS = 'كجم|كغم|كغ|كج|كيلوجرام|كيلو|kgs|kg|kilos|kilo|k';
const LB_WORDS = 'lbs|lb|رطل|باوند';
const LOAD = new RegExp(`^\\+?\\s*(\\d+(?:\\.\\d+)?|\\.\\d+)\\s*\\+?\\s*(${KG_WORDS}|${LB_WORDS})?\\.?$`, 'i');
const LOAD_INSIDE = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${KG_WORDS}|${LB_WORDS})(?![\\p{L}\\p{N}])`, 'iu');

/**
 * Read a free-text v1 load. A clear number becomes kg; whatever else was written comes back in
 * `note` so the caller can keep it.
 */
export function parseLoad(value) {
  if (typeof value === 'number') return { kg: value > 0 && value < 1000 ? value : null, note: '' };
  const original = cleanText(value, 200);
  const t = latinDigits(original).replace(/(\d),(\d)/g, '$1.$2')
    .replace(/وزن الجسم|وزن جسم|bodyweight|\bbw\b/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t === '+') return { kg: null, note: '' };
  const toKg = (n, unit) => {
    const kg = new RegExp(`^(${LB_WORDS})$`, 'i').test(unit ?? '') ? n * KG_PER_LB : n;
    return kg > 0 && kg < 1000 ? Math.round(kg * 1000) / 1000 : null;
  };
  const exact = t.match(LOAD);
  if (exact) {
    const kg = toKg(Number(exact[1]), exact[2]);
    return { kg, note: kg == null && Number(exact[1]) ? original : '' };
  }
  const inside = (t.match(/\d+(?:\.\d+)?/g) ?? []).length === 1 && !/[-−]\s*\d/.test(t) && t.match(LOAD_INSIDE);
  return { kg: inside ? toKg(Number(inside[1]), inside[2]) : null, note: original };
}

/** Plain text only: valid unicode, no control characters, trimmed and length-limited. */
export function cleanText(value, max = 200) {
  if (typeof value !== 'string') return '';
  return value.toWellFormed().replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max).toWellFormed();
}

const ID = /^[\w.:-]{1,80}$/;
const cleanId = (value, seed) => typeof value === 'string' && ID.test(value) ? value
  : 'h-' + hash(JSON.stringify([value ?? null, seed ?? null]));
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = v => Array.isArray(v) ? v : [];
const between = (value, min, max) => {
  const n = parseNumber(value);
  return n === null || n < min || n > max ? null : n;
};
const whole = (value, min, max) => { const n = between(value, min, max); return n === null ? null : Math.round(n); };
const time = value => whole(value, 0, 9e15);
const clamp = (value, min, max, fallback) => {
  const n = parseNumber(value);
  return n === null ? fallback : Math.round(Math.min(max, Math.max(min, n)));
};

// ---------- normalising ----------

export function normalizeSet(raw, seed) {
  if (!isObject(raw)) return null;
  const kg = between(raw.kg, 0, 1000);
  const set = {
    id: cleanId(raw.id, seed),
    kg: kg === null ? null : Math.round(kg * 1000) / 1000,
    reps: whole(raw.reps, 0, 9999),
    sec: whole(raw.sec, 0, 864e2),
    rir: whole(raw.rir, 0, 10),
    tag: TAGS.includes(raw.tag) ? raw.tag : null,
    at: time(raw.at),
  };
  return set.kg === null && set.reps === null && set.sec === null ? null : set;
}

/** Targets of one exercise: sets, rep (or second) range and rest. Always min <= max. */
export function normalizeGoal(raw) {
  const max = clamp(raw?.max, 1, 864e2, 10);
  return {
    sets: clamp(raw?.sets, 1, 30, 3),
    min: clamp(raw?.min, 1, max, max),
    max,
    rest: clamp(raw?.rest, 0, 300, 90),
  };
}

const uniqueIds = items => {
  const seen = new Set();
  return items.map(item => {
    let id = item.id;
    while (seen.has(id)) id = `${item.id.slice(0, 70)}-${seen.size}`;
    seen.add(id);
    return id === item.id ? item : { ...item, id };
  });
};

function normalizeItem(raw, seed) {
  if (!isObject(raw) || typeof raw.exId !== 'string' || !raw.exId) return null;
  return {
    id: cleanId(raw.id, seed),
    exId: cleanId(raw.exId),
    note: cleanText(raw.note, 500),
    group: raw.group ? cleanId(raw.group) : null,
    goal: isObject(raw.goal) ? normalizeGoal(raw.goal) : null,
    sets: uniqueIds(list(raw.sets).map((s, i) => normalizeSet(s, `${seed}/${i}`)).filter(Boolean)),
  };
}

/** A finished workout. Returns null when it has no usable date. */
export function normalizeSession(raw) {
  if (!isObject(raw)) return null;
  const start = time(raw.start) || (isDate(raw.date) ? dateNoon(raw.date) : null);
  if (!start) return null;
  const id = cleanId(raw.id, start);
  return {
    id,
    u: time(raw.u) ?? start,
    del: raw.del === true,
    start,
    end: Math.max(time(raw.end) ?? start, start),
    date: isDate(raw.date) ? raw.date : localDate(start),
    dayId: raw.dayId ? cleanId(raw.dayId) : null,
    dayName: cleanText(raw.dayName, 80),
    dayKind: ['train', 'light', 'recovery', 'rest'].includes(raw.dayKind) ? raw.dayKind : 'train',
    bw: between(raw.bw, 20, 400),
    note: cleanText(raw.note, 2000),
    dupOf: raw.dupOf ? cleanId(raw.dupOf) : null,
    items: uniqueIds(list(raw.items).map((it, i) => normalizeItem(it, `${id}/${i}`)).filter(Boolean)),
  };
}

/** The workout in progress: a session plus live state (see workout.js). */
export function normalizeActive(raw) {
  const base = normalizeSession(raw);
  if (!base) return null;
  const items = base.items.map((item, i) => {
    const src = list(raw.items).filter(it => isObject(it) && typeof it.exId === 'string' && it.exId)[i];
    return {
      ...item,
      goal: item.goal ?? normalizeGoal(),
      skipped: src?.skipped === true,
      reason: cleanText(src?.reason, 300),
      targets: list(src?.targets).filter(isObject).map(t => ({
        kg: between(t.kg, 0, 1000), reps: whole(t.reps, 0, 9999), sec: whole(t.sec, 0, 864e2),
      })),
    };
  });
  const itemById = id => items.some(it => it.id === id);
  return {
    ...base,
    items,
    itemIdx: Math.min(whole(raw.itemIdx, 0, 999) ?? 0, Math.max(0, items.length - 1)),
    warm: Object.fromEntries(Object.entries(isObject(raw.warm) ? raw.warm : {}).filter(([k, v]) => ID.test(k) && v === true)),
    draft: isObject(raw.draft) && itemById(raw.draft.itemId) ? {
      itemId: raw.draft.itemId,
      ...Object.fromEntries(['kg', 'reps', 'sec'].filter(k => k in raw.draft).map(k =>
        [k, k === 'kg' ? between(raw.draft.kg, 0, 1000) : whole(raw.draft[k], 0, 864e2)])),
    } : null,
    restEndsAt: time(raw.restEndsAt),
    restTotal: whole(raw.restTotal, 0, 300) ?? 0,
    work: isObject(raw.work) && itemById(raw.work.itemId) && time(raw.work.startedAt)
      ? { itemId: raw.work.itemId, startedAt: time(raw.work.startedAt), goal: whole(raw.work.goal, 0, 864e2) ?? 0 } : null,
  };
}

export function normalizeProgram(raw) {
  if (!isObject(raw)) return null;
  const days = uniqueIds(list(raw.days).map((day, i) => {
    if (!isObject(day)) return null;
    const id = cleanId(day.id, i);
    return {
      id,
      name: cleanText(day.name, 80) || 'يوم بدون اسم',
      focus: cleanText(day.focus, 120),
      kind: ['train', 'light', 'recovery', 'rest'].includes(day.kind) ? day.kind : 'train',
      warmup: uniqueIds(list(day.warmup).filter(w => isObject(w) && typeof w.exId === 'string').map((w, k) => ({
        id: cleanId(w.id, `${id}/w${k}`), exId: cleanId(w.exId), text: cleanText(w.text, 120), sec: whole(w.sec, 0, 3600) ?? 0,
      }))),
      items: uniqueIds(list(day.items).filter(it => isObject(it) && typeof it.exId === 'string' && it.exId).map((it, k) => ({
        id: cleanId(it.id, `${id}/${k}`), exId: cleanId(it.exId), ...normalizeGoal(it),
        group: it.group ? cleanId(it.group) : null, note: cleanText(it.note, 500),
      }))),
    };
  }).filter(Boolean));
  if (!days.length) return null;
  const known = new Set(days.map(d => d.id));
  const rotation = list(raw.rotation).filter(id => known.has(id));
  return {
    id: PROGRAM_ID,
    u: time(raw.u) ?? 0,
    del: false,
    name: cleanText(raw.name, 80) || 'برنامجي',
    rotation: rotation.length ? rotation : days.map(d => d.id),
    days,
  };
}

/** A custom exercise, or the owner's changes to a library one (then only changed fields exist). */
export function normalizeExercise(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string') return null;
  const id = cleanId(raw.id), builtIn = LIBRARY.some(ex => ex.id === id);
  const ex = { id, u: time(raw.u) ?? 0, del: raw.del === true };
  const ar = cleanText(raw.ar, 80), en = cleanText(raw.en, 80);
  if (ar) ex.ar = ar;
  if (en) ex.en = en;
  if (KINDS.includes(raw.kind)) ex.kind = raw.kind;
  if (typeof raw.equip === 'string') ex.equip = cleanText(raw.equip, 20);
  for (const key of ['primary', 'secondary', 'alts']) {
    if (Array.isArray(raw[key])) ex[key] = raw[key].filter(v => typeof v === 'string' && ID.test(v)).slice(0, 20);
  }
  if (raw.unit === 'kg' || raw.unit === 'lb') ex.unit = raw.unit;
  const step = between(raw.step, 0.1, 100);
  if (step !== null) ex.step = step;
  if (typeof raw.note === 'string') ex.note = cleanText(raw.note, 500);
  if (builtIn) return ex;
  return ex.ar ? { en: '', kind: 'weight', equip: '', primary: [], secondary: [], alts: [], unit: 'kg', step: 2.5, ...ex } : null;
}

export function normalizeBody(raw) {
  const kg = between(raw?.kg, 20, 400);
  return kg !== null && isDate(raw.date)
    ? { id: 'bw-' + raw.date, u: time(raw.u) ?? 0, del: raw.del === true, date: raw.date, kg: Math.round(kg * 100) / 100 } : null;
}

/** Fill in and type-check settings against the defaults; unknown keys are dropped. */
export function normalizeSettings(raw, defaults = DEFAULT_SETTINGS) {
  const out = {};
  for (const [key, value] of Object.entries(defaults)) {
    const given = raw?.[key];
    if (Array.isArray(value)) {
      const numbers = list(given).map(v => between(v, 0.1, 100)).filter(v => v !== null);
      out[key] = numbers.length ? [...new Set(numbers)].sort((a, b) => b - a) : [...value];
    } else if (isObject(value)) out[key] = normalizeSettings(isObject(given) ? given : {}, value);
    else if (typeof value === 'number') out[key] = between(given, -1, 1000) ?? value;
    else out[key] = typeof given === typeof value ? given : value;
  }
  return out;
}

const NORMALIZERS = { sessions: normalizeSession, programs: normalizeProgram, exercises: normalizeExercise, body: normalizeBody };

/** Clean every record of a {sessions, programs, exercises, body} object; bad ones are counted. */
export function normalizeRecords(raw) {
  const records = {};
  let skipped = 0;
  for (const name of COLLECTIONS) {
    const byId = new Map();
    for (const item of list(raw?.[name])) {
      const clean = NORMALIZERS[name](item);
      if (!clean) skipped++;
      else if (!byId.has(clean.id) || clean.u >= byId.get(clean.id).u) byId.set(clean.id, clean);
    }
    records[name] = [...byId.values()];
  }
  return { records, skipped };
}

export const emptyRecords = () => ({ sessions: [], programs: [], exercises: [], body: [] });

// ---------- storage form and merging ----------

/** JSON without empty fields; normalising restores them. */
export const compact = value => JSON.stringify(value, (key, v) =>
  v === null || v === '' || (key === 'del' && v === false) ? undefined : v);

const sameContent = (a, b) => compact(a) === compact(b);

/**
 * Merge incoming records into existing ones by id. The newer `u` wins, deletions included; on an
 * exact tie the incoming record wins. Returns the merged list, the ids that changed, and the
 * existing versions that were replaced.
 */
export function mergeRecords(existing, incoming) {
  const byId = new Map(existing.map(r => [r.id, r]));
  const changed = [], replaced = [];
  for (const record of incoming) {
    const mine = byId.get(record.id);
    if (mine && (record.u < mine.u || sameContent(record, mine))) continue;
    if (mine) replaced.push(mine);
    byId.set(record.id, record);
    changed.push(record.id);
  }
  return { list: changed.length ? [...byId.values()] : existing, changed, replaced };
}

/** Timestamp for an edit: now, but always later than the version being edited. */
export const nextU = (record, now = Date.now()) => Math.max(now, (record?.u ?? 0) + 1);

// ---------- v1 migration ----------

const V1_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const V1_RIR = { 0: 0, '1-2': 1, '3+': 3 };
const TEN_MINUTES = 6e5;
const NAME_TO_ID = new Map([
  ...LIBRARY.map(ex => [fold(ex.ar), ex.id]),
  ...Object.entries(V1_NAMES).map(([name, id]) => [fold(name), id]),
]);

const isV1Plan = plan => isObject(plan) && V1_DAYS.some(d => isObject(plan[d]) && Array.isArray(plan[d].exercises));

/**
 * Convert everything v1 stored. `raw` = {plan, history, open: [{day, date, logs}], updated}.
 * Ids and timestamps are derived from the old data, so migrating the same workouts on the phone
 * and from the PC file gives identical records and merging them creates no doubles.
 */
export function migrateV1(raw, now = Date.now()) {
  const plan = isV1Plan(raw?.plan) ? raw.plan : null;
  const planned = new Map(); // v1 exercise id -> plan entry
  const timed = new Set();
  for (const day of V1_DAYS) for (const ex of list(plan?.[day]?.exercises)) {
    if (!isObject(ex)) continue;
    planned.set(ex.id, ex);
    if (ex.isTimed) timed.add(fold(ex.nameAr ?? ''));
  }
  const custom = new Map();
  const updated = Date.parse(raw?.updated) || now;

  const exerciseFor = (name, en, loads) => {
    const key = fold(name), known = NAME_TO_ID.get(key);
    if (known) return resolveExercise(known);
    const id = 'cx-' + hash(key || name);
    const loaded = loads.some(load => parseLoad(load).kg !== null);
    if (!custom.has(id)) {
      custom.set(id, normalizeExercise({
        id, u: 1, ar: cleanText(name, 80) || 'تمرين قديم', en: cleanText(en, 80),
        kind: timed.has(key) ? 'time' : loaded ? 'weight' : 'body',
      }));
    } else if (loaded && custom.get(id).kind === 'body') custom.get(id).kind = 'weight';
    return custom.get(id);
  };
  const enNames = new Map([...planned.values()].map(ex => [fold(ex.nameAr ?? ''), ex.nameEn]));

  /** v1 sets of one exercise -> a v3 item, or a note when it was only "passive rest". */
  const convertItem = (name, sets, id) => {
    const rows = list(sets).filter(isObject);
    if (V1_NAMES[name] === null) return { note: `${cleanText(name)}: ${rows.map(s => cleanText(String(s.reps ?? ''))).join('، ')}` };
    const ex = exerciseFor(name, enNames.get(fold(name)), rows.map(s => s.load));
    const notes = new Set();
    const out = rows.map((s, i) => {
      const { kg, note } = parseLoad(s.load);
      if (note) notes.add(note);
      const amount = whole(s.reps, 0, 9999) ?? 0;
      return {
        id: `${id}-${i}`, kg, rir: V1_RIR[s.rir] ?? null,
        reps: ex.kind === 'time' || ex.kind === 'cardio' ? null : amount,
        sec: ex.kind === 'time' ? amount : ex.kind === 'cardio' ? Math.min(amount, 1440) * 60 : null,
      };
    });
    return { item: { id, exId: ex.id, note: [...notes].join(' / '), sets: out } };
  };

  const convertSession = (id, ms, u, dayKey, dayName, entries, note) => {
    const items = [], notes = note ? [note] : [];
    entries.forEach(([name, sets], i) => {
      const { item, note: text } = convertItem(name, sets, `${id}-${i}`);
      if (item) items.push(item); else notes.push(text);
    });
    const known = defaultProgram().days.find(d => d.id === dayKey);
    return normalizeSession({
      id, u, start: ms, end: ms, dayId: V1_DAYS.includes(dayKey) ? dayKey : null, dayName: dayName || known?.name,
      dayKind: known?.kind, note: notes.join('\n'), items,
    });
  };

  const sessions = [], usedIds = new Set();
  let duplicates = 0;
  const history = list(raw?.history).filter(isObject);
  for (const old of history) {
    const stamp = Number(/^sess_(\d{12,14})$/.exec(old.id)?.[1]) || null;
    const parsed = Date.parse(old.date) || stamp;
    const ms = parsed || updated;
    let id = 'v1-' + (stamp ?? hash(JSON.stringify(old)));
    if (usedIds.has(id)) id += '-' + hash(JSON.stringify(old));
    if (usedIds.has(id)) continue; // the very same entry twice in one file
    usedIds.add(id);
    const type = V1_SESSION_TYPES[old.sessionType] ?? cleanText(old.sessionType, 80);
    const session = convertSession(id, ms, ms, old.dayKey, type,
      Object.entries(isObject(old.exercises) ? old.exercises : {}),
      parsed ? '' : cleanText(`تاريخ غير واضح في النسخة القديمة: ${old.dateFormatted ?? old.date ?? ''}`));
    session.sig = JSON.stringify([old.dayKey, old.exercises]);
    sessions.push(session);
  }
  sessions.sort((a, b) => a.start - b.start);
  sessions.forEach((session, i) => {
    const twin = sessions.slice(Math.max(0, i - 10), i)
      .find(other => other.sig === session.sig && session.start - other.start <= TEN_MINUTES);
    if (twin && session.items.length) { session.dupOf = twin.dupOf ?? twin.id; duplicates++; }
  });
  for (const session of sessions) delete session.sig;
  const fromHistory = sessions.length;

  // Workouts that were ticked off but never finished; v1 hid them after 3 a.m.
  for (const open of list(raw?.open)) {
    if (!isObject(open?.logs) || !V1_DAYS.includes(open.day) || !isDate(open.date)) continue;
    const entries = Object.entries(open.logs).map(([exId, sets]) => {
      const id = V1_EXERCISE_IDS[exId];
      const name = planned.get(exId)?.nameAr ?? (id === undefined ? 'تمرين محذوف' : Object.keys(V1_NAMES).find(n => V1_NAMES[n] === id));
      return [name, list(sets).filter(s => isObject(s) && s.done === true)];
    }).filter(([name, sets]) => sets.length && V1_NAMES[name] !== null);
    const done = entries.reduce((n, [, sets]) => n + sets.length, 0);
    const finished = sessions.some(s => s.dayId === open.day && Math.abs(dayDiff(s.date, open.date)) <= 1
      && s.items.reduce((n, it) => n + it.sets.length, 0) >= done);
    if (!done || finished) continue;
    const session = convertSession(`v1-open-${open.day}-${open.date}`, dateNoon(open.date),
      Date.parse(open.date + 'T12:00:00Z') + done, open.day, '', entries, 'تمرينة لم تُحفظ في النسخة القديمة، تم استرجاعها');
    const { list: merged } = mergeRecords(sessions, [session]);
    sessions.splice(0, sessions.length, ...merged);
  }

  const programs = plan ? [migratePlan(plan, exerciseFor)] : [];
  const total = pick => sessions.reduce((n, s) => n + s.items.reduce((m, it) =>
    m + it.sets.reduce((k, set) => k + (pick(set) ?? 0), 0), 0), 0);
  return {
    records: { sessions, programs, exercises: [...custom.values()], body: [] },
    report: {
      sessions: fromHistory, recovered: sessions.length - fromHistory, duplicates,
      customExercises: custom.size, sets: total(() => 1), reps: total(s => s.reps), sec: total(s => s.sec),
    },
  };
}

const V1_SESSION_TYPES = {
  'Workout A': 'تمرين أ', 'Workout B': 'تمرين ب', Recovery: 'استشفاء',
  'Light Full-Body': 'تمرين خفيف', 'Complete Rest': 'راحة تامة',
};
const V1_RHYTHM = { hard: 'train', recovery: 'recovery', light: 'light', rest: 'rest' };

function migratePlan(plan, exerciseFor) {
  const defaults = defaultProgram();
  const days = V1_DAYS.filter(key => isObject(plan[key])).map(key => {
    const old = plan[key], base = defaults.days.find(d => d.id === key);
    const items = list(old.exercises).filter(ex => isObject(ex) && V1_NAMES[ex.nameAr] !== null).map((ex, i) => {
      const def = exerciseFor(ex.nameAr ?? '', ex.nameEn, [ex.load]);
      const target = whole(ex.targetReps, 1, 9999) ?? 10;
      const scale = def.kind === 'cardio' ? 60 : 1;
      const { note: loadNote } = parseLoad(ex.load);
      return {
        id: `${key}-${cleanId(ex.id, i)}`, exId: def.id, sets: ex.sets, max: target * scale,
        min: def.kind === 'cardio' ? target * scale : Math.max(1, Math.round(target * 0.6)),
        rest: ex.restSec, note: [cleanText(ex.notes, 400), loadNote].filter(Boolean).join(' - '),
      };
    });
    return {
      id: key, name: base.name, kind: V1_RHYTHM[old.rhythm] ?? base.kind, items,
      focus: cleanText(old.goalAr, 120) || base.focus, warmup: list(old.warmup).length ? base.warmup : [],
    };
  });
  return normalizeProgram({ ...defaults, u: 2, days, rotation: days.map(d => d.id) });
}

// ---------- backups ----------

export const NOT_A_BACKUP = 'الملف ده مش نسخة احتياطية من التطبيق';

/** The v1 fields of an exported file or of the PC's old workout_progress.json. */
export function v1Payload(raw) {
  const open = isObject(raw.currentSession) && typeof raw.lastUpdated === 'string'
    ? [{ day: raw.activeDay, date: raw.lastUpdated.slice(0, 10), logs: raw.currentSession }] : list(raw.open);
  return { plan: raw.plan, history: raw.history, open, updated: raw.lastUpdated ?? raw.exportDate ?? raw.updated };
}

/**
 * Read a backup of any age: a v3 backup, the PC's v3 file, a v1 export or the v1 PC file.
 * Returns {ok:true, version, records, settings, active, summary} or {ok:false, error}.
 */
export function parseBackup(input, now = Date.now()) {
  let raw = input;
  if (typeof input === 'string') {
    try { raw = JSON.parse(input.replace(/^\ufeff/, '')); } catch { return { ok: false, error: NOT_A_BACKUP }; }
  }
  if (!isObject(raw)) return { ok: false, error: NOT_A_BACKUP };
  let records, skipped = 0, version = VERSION, report = null;
  if (raw.v === VERSION && raw.app === 'poco') {
    ({ records, skipped } = normalizeRecords(raw));
    if (isObject(raw.legacy)) {
      const old = migrateV1(v1Payload(raw.legacy), now).records;
      for (const name of COLLECTIONS) records[name] = mergeRecords(old[name], records[name]).list;
    }
  } else if (isV1Plan(raw.plan) || list(raw.history).some(isObject)) {
    version = 1;
    const migrated = migrateV1(v1Payload(raw), now);
    ({ records, skipped } = normalizeRecords(migrated.records));
    report = migrated.report;
  } else return { ok: false, error: NOT_A_BACKUP };
  const active = version === VERSION ? normalizeActive(raw.active) : null;
  if (!COLLECTIONS.some(name => records[name].length) && !active) {
    return { ok: false, error: 'النسخة دي فاضية، مفيهاش أي بيانات' };
  }
  const live = records.sessions.filter(s => !s.del).map(s => s.date).sort();
  return {
    ok: true, version, records, active, report,
    settings: isObject(raw.settings) ? normalizeSettings(raw.settings) : null,
    summary: {
      sessions: live.length, from: live[0] ?? null, to: live.at(-1) ?? null, skipped,
      customExercises: records.exercises.filter(ex => ex.ar && !ex.del).length, program: records.programs.length > 0,
    },
  };
}
