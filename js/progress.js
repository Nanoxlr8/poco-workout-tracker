// Pure training logic: targets, records, volume, consistency, plates. No DOM, no storage.
import { addDays, dayDiff, dayNumber, DEFAULT_SETTINGS } from './model.js';
import { count, duration, fromUnit, nextStep, num, ordinal, sets as setsText, toUnit, weight, WORDS } from './format.js';

const round = (n, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;
const isTimed = ex => ex.kind === 'time' || ex.kind === 'cardio';
const measure = ex => isTimed(ex) ? 'sec' : 'reps';

/** Sets that count for targets and records: not warm-ups and not drop sets. */
export const workingSets = sets => sets.filter(s => s.tag !== 'warm' && s.tag !== 'drop');

/** Sessions that count in every number: not deleted and not flagged as a double save. */
const countable = sessions => sessions.filter(s => !s.del && !s.dupOf);

/** Comparable difficulty in kg: more added weight is harder, more assistance is easier. */
const loadOf = (ex, set) => ex.kind === 'assist' ? -(set.kg ?? 0) : set.kg ?? 0;

/** Epley estimate from a total load; only meaningful for 1 to 12 reps. */
export function e1rm(kg, reps) {
  if (!(kg > 0) || !(reps >= 1 && reps <= 12)) return null;
  return round(reps === 1 ? kg : kg * (1 + reps / 30), 1);
}

/** Total load of one set including the body for bodyweight moves; null when it is unknown. */
function totalLoad(ex, set, bw) {
  if (ex.kind === 'weight') return set.kg;
  if (ex.kind === 'body') return bw ? bw + (set.kg ?? 0) : null;
  if (ex.kind === 'assist') return bw ? Math.max(0, bw - (set.kg ?? 0)) : null;
  return null;
}
export const setE1rm = (ex, set, bw) => e1rm(totalLoad(ex, set, bw), set.reps);

// ---------- history index ----------

/**
 * Map of exercise id -> performances, newest first. A performance is
 * {sessionId, start, date, bw, goal, note, sets} with working sets only.
 */
export function indexHistory(sessions) {
  const index = new Map();
  for (const s of countable(sessions).sort((a, b) => b.start - a.start)) {
    const inSession = new Map();
    for (const item of s.items) {
      const sets = workingSets(item.sets);
      if (!sets.length) continue;
      const seen = inSession.get(item.exId);
      if (seen) { seen.sets = [...seen.sets, ...sets]; continue; }
      const performance = { sessionId: s.id, start: s.start, date: s.date, bw: s.bw, goal: item.goal, note: item.note, sets };
      inSession.set(item.exId, performance);
      if (!index.has(item.exId)) index.set(item.exId, []);
      index.get(item.exId).push(performance);
    }
  }
  return index;
}

// ---------- next target ----------

const same = (a, b) => Math.abs(a - b) < 0.01;
const kgValue = (ex, kg) => weight(kg, ex.unit);

/** Move a weight by whole steps in the exercise's own unit. */
const addSteps = (ex, kg, steps) => fromUnit(nextStep(toUnit(kg, ex.unit), steps * ex.step), ex.unit);

/** `pct` percent lighter, on the step grid and always at least one step lighter. */
function lighter(ex, kg, pct) {
  const value = toUnit(kg, ex.unit);
  const wanted = Math.round(value * (1 - pct / 100) / ex.step + 1e-9) * ex.step;
  return fromUnit(Math.max(0, Math.min(wanted, value - ex.step)), ex.unit);
}

function belowMin(ex, performance, min) {
  return (performance.sets[0][measure(ex)] ?? 0) < min;
}

/** Rule 3: the first set was under `min` in the last `runs` workouts at the same load. */
function isStalled(ex, history, min, runs = 2) {
  const recent = history.slice(0, runs);
  return !ex.fixed && recent.length === runs && recent.every(p => belowMin(ex, p, min))
    && recent.every(p => same(loadOf(ex, p.sets[0]), loadOf(ex, recent[0].sets[0])));
}

/** Every planned working set reached `max`, with enough effort left where it was recorded. */
function maxedOut(ex, performance, max, minRir) {
  const key = measure(ex), { sets, goal } = performance;
  return {
    reps: sets.every(s => (s[key] ?? 0) >= max),
    all: sets.length >= (goal?.sets ?? 1),
    fresh: sets.every(s => s.rir === null || s.rir >= minRir),
  };
}

/**
 * Double progression for one exercise. `item` = {sets, min, max}; `history` = its performances,
 * newest first. Returns {rule, reason, sets:[{kg, reps, sec}], change} where rule is one of
 * first, repeat, add-rep, add-load, hold, reduce, comeback and change is the load change in kg.
 */
export function nextTarget({ ex, item, history, today, rules }) {
  const R = { ...DEFAULT_SETTINGS.rules, ...rules }, key = measure(ex);
  const make = (kg, amount) => ({ kg, reps: key === 'reps' ? amount : null, sec: key === 'sec' ? amount : null });
  const amountText = n => key === 'sec' ? duration(n, ex.kind) : count(n, WORDS.rep);
  const repeat = value => Array.from({ length: item.sets }, (_, i) => value(i));
  const last = history[0];

  if (!last) {
    const reason = isTimed(ex) || ex.fixed ? 'أول مرة: امشي على هدف البرنامج'
      : ex.kind === 'weight' ? `أول مرة: اختار وزن تكمّل بيه من ${num(item.min)} لـ ${amountText(item.max)}`
        : `أول مرة: هدفك من ${num(item.min)} لـ ${amountText(item.max)}`;
    return { rule: 'first', reason, change: 0, sets: repeat(() => make(null, ex.fixed ? item.max : item.min)) };
  }

  const lastSet = i => last.sets[Math.min(i, last.sets.length - 1)];
  const amount = i => lastSet(i)[key] ?? 0;
  if (ex.fixed) {
    return { rule: 'repeat', reason: 'نفس هدف البرنامج', change: 0, sets: repeat(i => make(lastSet(i).kg, item.max)) };
  }

  const loaded = last.sets.some(s => s.kg > 0);
  const top = last.sets.reduce((a, s) => loadOf(ex, s) > loadOf(ex, a) ? s : a);

  /** Rules 3 and 4: about 10% easier. Without a load to cut, cut the reps instead. */
  const easier = (rule, why) => {
    if (loaded && ex.kind !== 'assist') {
      const target = kg => kg > 0 ? lighter(ex, kg, R.reducePct) : kg;
      return {
        rule, change: round(target(top.kg) - top.kg, 3),
        reason: `${why}، انزل من ${kgValue(ex, top.kg)} لـ ${kgValue(ex, target(top.kg))}`,
        sets: repeat(i => make(target(lastSet(i).kg), Math.min(item.max, Math.max(item.min, amount(i))))),
      };
    }
    if (ex.kind === 'assist') {
      return {
        rule, change: ex.step, reason: `${why}، زوّد المساعدة ${kgValue(ex, ex.step)}`,
        sets: repeat(i => make(addSteps(ex, lastSet(i).kg ?? 0, 1), Math.min(item.max, Math.max(item.min, amount(i))))),
      };
    }
    const less = n => Math.max(1, Math.min(n - 1, Math.round(n * (1 - R.reducePct / 100))));
    return {
      rule, change: 0, reason: `${why}، قلّل شوية أو العب نسخة أسهل`,
      sets: repeat(i => make(lastSet(i).kg, Math.min(item.max, less(amount(i))))),
    };
  };

  const gap = dayDiff(last.date, today);
  if (gap >= R.gapDays) return easier('comeback', `بقالك ${count(gap, WORDS.day)} بعيد عن التمرين ده`);
  if (isStalled(ex, history, item.min, R.lowRuns)) {
    return easier('reduce', `أول جولة أقل من ${amountText(item.min)} ${R.lowRuns === 2 ? 'مرتين ورا بعض' : `${num(R.lowRuns)} مرات ورا بعض`}`);
  }

  const state = maxedOut(ex, last, item.max, R.minRir);
  if (state.reps && state.all && state.fresh) {
    let runs = 0;
    for (const p of history) {
      const s = maxedOut(ex, p, item.max, R.minRir);
      if (!(s.reps && s.all && s.fresh) || !same(loadOf(ex, p.sets[0]), loadOf(ex, last.sets[0]))) break;
      runs++;
    }
    const done = `كمّلت ${setsText(last.sets.length)} × ${amountText(item.max)}`;
    const times = runs === 1 ? '' : runs === 2 ? ' مرتين' : ` ${num(runs)} مرات`;
    if (runs < R.confirm) {
      return { rule: 'hold', reason: `${done}${times}، أكّدها كمان مرة وبعدين زوّد`, change: 0, sets: repeat(i => make(lastSet(i).kg, item.max)) };
    }
    if (ex.kind === 'weight' && !loaded) {
      return { rule: 'hold', reason: 'سجّل الوزن المرة دي عشان نحسب لك الزيادة', change: 0, sets: repeat(() => make(null, item.max)) };
    }
    if (ex.kind === 'assist' && !loaded) {
      return { rule: 'hold', reason: `${done}${times} من غير مساعدة، جرّب النسخة الحرة`, change: 0, sets: repeat(() => make(0, item.max)) };
    }
    if (ex.kind === 'assist') {
      const less = kg => addSteps(ex, kg ?? 0, -1);
      return {
        rule: 'add-load', change: round(less(top.kg) - top.kg, 3), reason: `${done}${times}، قلّل المساعدة ${kgValue(ex, top.kg - less(top.kg))}`,
        sets: repeat(i => make(less(lastSet(i).kg), item.min)),
      };
    }
    if (ex.load && (loaded || ex.kind === 'body')) {
      const more = kg => kg > 0 ? addSteps(ex, kg, 1) : ex.kind === 'body' && !loaded ? R.bodyFirstLoad : kg;
      return {
        rule: 'add-load', change: round(more(top.kg ?? 0) - (top.kg ?? 0), 3),
        reason: `${done}${times}، زوّد ${kgValue(ex, more(top.kg ?? 0) - (top.kg ?? 0))}`,
        sets: repeat(i => make(more(lastSet(i).kg ?? 0), item.min)),
      };
    }
    const bump = key === 'sec' ? R.holdStep : 1;
    return {
      rule: 'add-rep', change: 0, reason: `${done}${times}، زوّد ${amountText(bump)} في الجولة الأولى`,
      sets: repeat(i => make(lastSet(i).kg, amount(i) + (i === 0 ? bump : 0))),
    };
  }

  const first = Array.from({ length: item.sets }, (_, i) => i).find(i => amount(i) < item.max);
  if (first === undefined) {
    return {
      rule: 'hold', change: 0, sets: repeat(i => make(lastSet(i).kg, item.max)),
      reason: state.all ? 'وصلت للهدف على آخرك، ثبّت الوزن ونفّذها أريح' : `كمّل ${setsText(last.goal.sets)} الأول وبعدين زوّد`,
    };
  }
  const bump = Math.min(key === 'sec' ? R.holdStep : 1, item.max - amount(first));
  return {
    rule: 'add-rep', change: 0, reason: `زوّد ${amountText(bump)} في الجولة ${ordinal(first)}`,
    sets: repeat(i => make(lastSet(i).kg, Math.min(item.max, amount(i)) + (i === first ? bump : 0))),
  };
}

/** Rule 3 on two or more main lifts within a fortnight: suggest an easy week. */
export function deload({ program, index, exercise, today, rules }) {
  const R = { ...DEFAULT_SETTINGS.rules, ...rules }, minimum = new Map();
  for (const day of program.days) for (const it of day.items) minimum.set(it.exId, Math.min(it.min, minimum.get(it.exId) ?? Infinity));
  const exIds = [...minimum].filter(([id, min]) => {
    const history = index.get(id) ?? [];
    return exercise(id).main && isStalled(exercise(id), history, min, R.lowRuns) && dayDiff(history[0].date, today) <= 14;
  }).map(([id]) => id);
  if (exIds.length < 2) return { suggest: false, exIds, reason: '' };
  return { suggest: true, exIds, reason: `أداءك نزل في ${count(exIds.length, WORDS.exercise)} أساسية، خد أسبوع أخف بنص الجولات` };
}

// ---------- records ----------

/**
 * Records broken by one working set. `history` holds earlier sessions only, `done` the earlier
 * sets of this workout. The first session of an exercise is a baseline and never a record.
 * Returns [{type: 'weight'|'reps'|'e1rm'|'time', value, previous}], most impressive first.
 */
export function detectRecords({ ex, set, history, done = [], bw = null }) {
  if (!history.length || ex.fixed || !workingSets([set]).length) return [];
  const key = measure(ex), mine = set[key] ?? 0, load = loadOf(ex, set);
  if (!mine) return [];
  const before = [...history.flatMap(p => p.sets.map(s => ({ s, bw: p.bw }))), ...workingSets(done).map(s => ({ s, bw }))];
  if (before.some(({ s }) => loadOf(ex, s) >= load - 0.01 && (s[key] ?? 0) >= mine)) return [];

  const records = [];
  const heaviest = Math.max(...before.map(({ s }) => loadOf(ex, s)));
  if (load > heaviest + 0.01) {
    records.push({ type: 'weight', value: set.kg ?? 0, previous: Math.abs(heaviest) });
  } else {
    const best = Math.max(0, ...before.filter(({ s }) => loadOf(ex, s) >= load - 0.01).map(({ s }) => s[key] ?? 0));
    records.push({ type: key === 'sec' ? 'time' : 'reps', value: mine, previous: best });
  }
  const now = setE1rm(ex, set, bw), past = before.map(x => setE1rm(ex, x.s, x.bw)).filter(v => v !== null);
  if (now !== null && past.length && now > Math.max(...past)) records.push({ type: 'e1rm', value: now, previous: Math.max(...past) });
  return records;
}

/** One line for a record, e.g. "رقم جديد: 12 تكرار بدل 10". */
export function recordText(ex, { type, value, previous }) {
  if (type === 'weight' && ex.kind === 'assist') return `رقم جديد: مساعدة ${kgValue(ex, value)} بس بدل ${kgValue(ex, previous)}`;
  if (type === 'weight') return `أعلى وزن: ${kgValue(ex, value)}${previous ? ` بدل ${kgValue(ex, previous)}` : ''}`;
  if (type === 'e1rm') return `أقوى تقدير لأقصى وزن: ${kgValue(ex, value)}`;
  if (type === 'time') return `أطول مدة: ${duration(value, ex.kind)} بدل ${duration(previous, ex.kind)}`;
  return `رقم جديد: ${count(value, WORDS.rep)} بدل ${num(previous)}`;
}

// ---------- totals ----------

/** Separate totals of a session; reps, held seconds and cardio seconds are never added up. */
export function sessionTotals(session, exercise) {
  const total = { sets: 0, reps: 0, holdSec: 0, cardioSec: 0, volume: 0, durationSec: Math.round((session.end - session.start) / 1000) };
  for (const item of session.items) {
    const ex = exercise(item.exId);
    for (const set of item.sets) {
      if (set.tag === 'warm') continue;
      total.sets++;
      total.reps += set.reps ?? 0;
      total[ex.kind === 'cardio' ? 'cardioSec' : 'holdSec'] += set.sec ?? 0;
      if (ex.kind !== 'assist') total.volume += (set.kg ?? 0) * (set.reps ?? 0);
    }
  }
  total.volume = round(total.volume);
  return total;
}

const topLoad = (ex, sets) => sets.reduce((best, s) => best === null || loadOf(ex, s) > loadOf(ex, best) ? s : best, null)?.kg ?? null;
const sumOf = (sets, key) => sets.reduce((n, s) => n + (s[key] ?? 0), 0);

/**
 * Everything the finish screen shows: totals, records and the change from last time per exercise.
 * `index` may include this session; only earlier ones are compared.
 */
export function sessionSummary(session, { index, exercise }) {
  const records = [], changes = [];
  const doneByEx = new Map();
  for (const item of session.items) {
    const ex = exercise(item.exId), sets = workingSets(item.sets);
    if (!sets.length) continue;
    const history = (index.get(item.exId) ?? []).filter(p => p.start < session.start && p.sessionId !== session.id);
    const done = doneByEx.get(item.exId) ?? [];
    const best = new Map();
    for (const set of sets) {
      for (const r of detectRecords({ ex, set, history, done, bw: session.bw })) best.set(r.type, { ...r, previous: best.get(r.type)?.previous ?? r.previous });
      done.push(set);
    }
    doneByEx.set(item.exId, done);
    for (const r of best.values()) records.push({ exId: item.exId, ...r, text: recordText(ex, r) });
    if (history.length) {
      const key = measure(ex), last = history[0].sets;
      changes.push({
        exId: item.exId, measure: key,
        amount: { from: sumOf(last, key), to: sumOf(sets, key) },
        kg: { from: topLoad(ex, last), to: topLoad(ex, sets) },
        sets: { from: last.length, to: sets.length },
      });
    }
  }
  return { ...sessionTotals(session, exercise), records, changes };
}

// ---------- weeks ----------

/** First day of the week (0 = Sunday): the setting, else the region, else Saturday. */
export function firstWeekday(setting = -1, locale = globalThis.navigator?.language) {
  if (setting >= 0 && setting <= 6) return setting;
  try {
    const info = new Intl.Locale(locale);
    return (info.getWeekInfo?.() ?? info.weekInfo).firstDay % 7;
  } catch { return 6; }
}
export const weekStart = (date, first = 6) => addDays(date, -((dayNumber(date) + 4 - first + 7) % 7));

/** Training days the rotation plans per seven days. */
export function plannedPerWeek(program) {
  const kinds = new Map(program.days.map(d => [d.id, d.kind]));
  const training = program.rotation.filter(id => ['train', 'light'].includes(kinds.get(id))).length;
  return Math.max(1, Math.min(7, Math.round(training * 7 / Math.max(7, program.rotation.length))));
}

/**
 * Consecutive weeks that met the goal. Two workouts on one day count once, recovery days do not
 * count, and the current week can only add to the streak.
 * Returns {streak, goal, thisWeek, weeks:[{start, done, met}]} with the newest week first.
 */
export function consistency(sessions, { goal, first = 6, today, weeks = 12 }) {
  const days = new Map();
  for (const s of countable(sessions)) {
    if (!['train', 'light'].includes(s.dayKind) || s.date > today) continue;
    const start = weekStart(s.date, first);
    if (!days.has(start)) days.set(start, new Set());
    days.get(start).add(s.date);
  }
  const current = weekStart(today, first), done = start => days.get(start)?.size ?? 0;
  let streak = done(current) >= goal ? 1 : 0;
  for (let w = addDays(current, -7); done(w) >= goal; w = addDays(w, -7)) streak++;
  return {
    streak, goal, thisWeek: done(current),
    weeks: Array.from({ length: weeks }, (_, i) => {
      const start = addDays(current, -7 * i);
      return { start, done: done(start), met: done(start) >= goal };
    }),
  };
}

/** Sets per muscle per week, newest week first: 1 for a main muscle, 0.5 for a helping one. */
export function muscleSets(sessions, { exercise, first = 6, today, weeks = 8 }) {
  const current = weekStart(today, first);
  const out = Array.from({ length: weeks }, (_, i) => ({ start: addDays(current, -7 * i), muscles: {} }));
  for (const s of countable(sessions)) {
    const week = out[dayDiff(weekStart(s.date, first), current) / 7];
    if (!week) continue;
    for (const item of s.items) {
      const ex = exercise(item.exId);
      if (ex.fixed) continue;
      const n = item.sets.filter(set => set.tag !== 'warm').length;
      for (const m of ex.primary) week.muscles[m] = (week.muscles[m] ?? 0) + n;
      for (const m of ex.secondary) week.muscles[m] = (week.muscles[m] ?? 0) + n / 2;
    }
  }
  return out;
}

/** Points for a chart, oldest first. metric: 'load', 'e1rm', 'reps', 'sec' or 'volume'. */
export function series(ex, history, metric) {
  const best = {
    load: p => topLoad(ex, p.sets),
    e1rm: p => Math.max(0, ...p.sets.map(s => setE1rm(ex, s, p.bw) ?? 0)) || null,
    reps: p => Math.max(0, ...p.sets.map(s => s.reps ?? 0)) || null,
    sec: p => Math.max(0, ...p.sets.map(s => s.sec ?? 0)) || null,
    volume: p => round(p.sets.reduce((n, s) => n + (s.kg ?? 0) * (s.reps ?? 0), 0)) || null,
  }[metric];
  return [...history].reverse().map(p => ({ date: p.date, sessionId: p.sessionId, value: best(p) })).filter(p => p.value !== null);
}

/** Metrics that have data for this exercise, the most useful first. */
export const metricsFor = (ex, history) => {
  // Only part of the body moves in a squat or a crunch, so an estimated maximum means nothing there.
  const loaded = history.some(p => p.sets.some(s => s.kg > 0)), body = ex.kind === 'body';
  const order = isTimed(ex) ? ['sec', 'load'] : body && !ex.main ? ['reps', 'load', 'volume']
    : ex.kind === 'assist' ? ['e1rm', 'load', 'reps'] : body && !loaded ? ['reps', 'e1rm'] : ['e1rm', 'load', 'reps', 'volume'];
  return order.filter(metric => history.some(p => series(ex, [p], metric).length));
};

// ---------- what to train next ----------

/**
 * Follow the rotation from the last workout. Rest and recovery slots pass by themselves, one per
 * calendar day, so a missed day only moves the plan later.
 * Returns {day, isRest, doneToday, next, nextIn}: `day` is what today is for, `next` the coming
 * training day and `nextIn` how many days away it is (0 = today).
 */
export function nextDay(program, sessions, today) {
  const byId = new Map(program.days.map(d => [d.id, d]));
  const slots = program.rotation.map(id => byId.get(id)), n = slots.length;
  const training = day => day.kind === 'train' || day.kind === 'light';
  const past = countable(sessions).filter(s => program.rotation.includes(s.dayId)).sort((a, b) => a.start - b.start).slice(-60);
  let pos = -1;
  for (const s of past) {
    for (let k = 1; k <= n; k++) {
      if (slots[(pos + k + n) % n].id === s.dayId) { pos = (pos + k + n) % n; break; }
    }
  }
  const elapsed = past.length ? Math.max(0, dayDiff(past.at(-1).date, today)) : 0;
  const doneToday = past.length > 0 && elapsed === 0;
  let restPassed = past.length ? Math.max(0, elapsed - 1) : n, day = null, ahead = doneToday ? 1 : 0;
  for (let k = 1; k <= n; k++) {
    const slot = slots[(pos + k + n) % n];
    if (training(slot)) return { day: day ?? slot, isRest: day !== null && !training(day), doneToday, next: slot, nextIn: ahead };
    if (restPassed > 0) { restPassed--; continue; }
    if (!doneToday) day ??= slot;
    ahead++;
  }
  const slot = slots[(pos + 1) % n];
  return { day: slot, isRest: !training(slot), doneToday, next: null, nextIn: 0 };
}

/** Expected minutes: the median of his last five real workouts of that day, else from the plan. */
export function estimateMinutes(day, sessions) {
  const real = countable(sessions).filter(s => s.dayId === day.id).map(s => (s.end - s.start) / 6e4)
    .filter(m => m >= 5 && m <= 240).slice(-5).sort((a, b) => a - b);
  if (real.length) return { minutes: Math.round(real[real.length >> 1]), source: 'history' };
  const seconds = day.items.reduce((sum, it) => sum + it.sets * ((it.max > 60 ? it.max : 40) + it.rest), 0);
  return { minutes: Math.max(5, Math.round(seconds / 60)), source: 'plan' };
}

// ---------- plates and warm-up ----------

/**
 * Plates for one side of the bar, in the caller's unit. Finds the reachable total closest to the
 * target (the lighter one on a tie) with the fewest plates.
 * Returns {perSide:[{plate, n}], total, exact}.
 */
export function platesFor(target, { bar, list }) {
  const unit = 100, plates = [...new Set(list)].filter(p => p > 0).map(p => Math.round(p * unit)).sort((a, b) => b - a);
  const side = Math.round((target - bar) / 2 * unit);
  if (side <= 0 || !plates.length) return { perSide: [], total: bar, exact: same(target, bar) };
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  const grain = plates.reduce(gcd), size = Math.ceil((side + plates.at(-1)) / grain);
  const fewest = new Array(size + 1).fill(Infinity), used = new Array(size + 1).fill(0);
  fewest[0] = 0;
  for (let i = 1; i <= size; i++) for (const p of plates) {
    const j = i - p / grain;
    if (j >= 0 && fewest[j] + 1 < fewest[i]) { fewest[i] = fewest[j] + 1; used[i] = p; }
  }
  let best = 0;
  for (let i = 0; i <= size; i++) {
    if (fewest[i] < Infinity && Math.abs(i * grain - side) < Math.abs(best * grain - side)) best = i;
  }
  const counts = new Map();
  for (let i = best; i > 0; i -= used[i] / grain) counts.set(used[i], (counts.get(used[i]) ?? 0) + 1);
  return {
    perSide: [...counts].sort((a, b) => b[0] - a[0]).map(([p, n]) => ({ plate: p / unit, n })),
    total: round(bar + 2 * best * grain / unit), exact: best * grain === side,
  };
}

/** Warm-up sets leading to a working weight in kg; empty when the weight needs none. */
export function warmupRamp(ex, kg, plates = DEFAULT_SETTINGS.plates) {
  if (ex.kind !== 'weight' || !kg) return [];
  const barbell = ex.equip === 'barbell';
  const floor = barbell ? fromUnit(plates[ex.unit].bar, ex.unit) : 0;
  const snap = share => Math.max(floor, fromUnit(Math.round(toUnit(kg * share, ex.unit) / ex.step) * ex.step, ex.unit));
  const steps = [...(barbell ? [[0, 10]] : []), [0.5, 8], [0.7, 5], [0.85, 2]];
  const out = [];
  for (const [share, reps] of steps) {
    const load = snap(share);
    if (load > 0 && load < kg - 0.01 && load > (out.at(-1)?.kg ?? 0) + 0.01) out.push({ kg: load, reps, sec: null, tag: 'warm' });
  }
  return out;
}
