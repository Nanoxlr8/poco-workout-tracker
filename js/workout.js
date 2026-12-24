// The workout in progress, as pure functions: each takes the active workout and returns a new one.
// The caller saves the result with store.setActive(), so every tap is on disk before the next one.
import { localDate, normalizeGoal, normalizeSession, normalizeSet, uid } from './model.js';
import { nextTarget } from './progress.js';

export const MAX_REST = 300;

const replaceItem = (active, id, change) => ({
  ...active, items: active.items.map(it => it.id === id ? { ...it, ...change(it) } : it),
});
export const itemOf = (active, id) => active.items.find(it => it.id === id) ?? null;

/** Finished sets that count toward the plan (warm-ups do not). */
export const doneSets = item => item.sets.filter(s => s.tag !== 'warm').length;
export const isItemDone = item => item.skipped || doneSets(item) >= item.goal.sets;

/**
 * Context for building targets: {exercise(id), history(id), today, rules}. The store provides it
 * as store.context().
 */
function buildItem(plan, context) {
  const ex = context.exercise(plan.exId), goal = normalizeGoal(plan);
  const target = nextTarget({ ex, item: goal, history: context.history(ex.id), today: context.today, rules: context.rules });
  return {
    id: uid(), exId: ex.id, note: '', group: plan.group ?? null, goal, sets: [], skipped: false,
    targets: target.sets, reason: target.reason,
  };
}

/** Start a program day, or an empty workout when `day` is null. */
export function startWorkout(day, context, { now = Date.now(), bw = null } = {}) {
  return {
    id: uid(), u: now, del: false, start: now, end: now, date: localDate(now),
    dayId: day?.id ?? null, dayName: day?.name ?? 'تمرين حر', dayKind: day?.kind ?? 'train',
    bw, note: '', dupOf: null, items: (day?.items ?? []).map(it => buildItem(it, context)),
    itemIdx: 0, warm: {}, draft: null, restEndsAt: null, restTotal: 0, work: null,
  };
}

/** Values the set panel shows: what he typed, else his last set today, else the target. */
export function prefill(active, itemId) {
  const item = itemOf(active, itemId), counted = item.sets.filter(s => s.tag !== 'warm');
  const planFor = i => item.targets[Math.min(i, item.targets.length - 1)];
  const target = planFor(counted.length) ?? { kg: null, reps: item.goal.max, sec: null };
  // A drop set is lighter on purpose, so it says nothing about the next one.
  const last = counted.findLastIndex(s => s.tag !== 'drop'), before = counted[last], planned = planFor(last);
  const changedLoad = before && planned && (before.kg ?? 0) !== (planned.kg ?? 0);
  const draft = active.draft?.itemId === itemId ? active.draft : {};
  return {
    kg: 'kg' in draft ? draft.kg : changedLoad ? before.kg : target.kg,
    reps: 'reps' in draft ? draft.reps : target.reps,
    sec: 'sec' in draft ? draft.sec : target.sec,
  };
}

/** The current exercise with everything the screen needs, or null for an empty workout. */
export function current(active) {
  const item = active.items[active.itemIdx];
  if (!item) return null;
  return { item, index: active.itemIdx, setIndex: doneSets(item), values: prefill(active, item.id), done: isItemDone(item) };
}

/** Remember a value while it is being typed or stepped, before the set is finished. */
export function setDraft(active, itemId, values) {
  const kept = active.draft?.itemId === itemId ? active.draft : { itemId };
  return { ...active, draft: { ...kept, ...values } };
}

const groupOf = (active, item) => item.group ? active.items.filter(it => it.group === item.group && !it.skipped) : [item];

/** Index of the next unfinished exercise after `from`, wrapping round; -1 when all are done. */
function nextUnfinished(active, from) {
  const n = active.items.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (!isItemDone(active.items[i])) return i;
  }
  return -1;
}

/**
 * Save the current set. `values` = {kg, reps, sec, rir?, tag?}. Moves on by itself: to the other
 * half of a superset without rest, to the next exercise after the last set, and starts the rest.
 * Returns {active, set, rest, allDone}; rest is 0 when none is due.
 */
export function completeSet(active, itemId, values, now = Date.now()) {
  const set = normalizeSet({ ...values, id: uid(), at: now });
  const item = itemOf(active, itemId);
  if (!set || !item || !(set.reps > 0 || set.sec > 0)) return { active, set: null, rest: 0, allDone: false };
  let next = replaceItem(active, itemId, it => ({ sets: [...it.sets, set], skipped: false }));
  next = { ...next, u: now, draft: null, work: null, restEndsAt: null, restTotal: 0 };
  if (set.tag === 'warm') return { active: next, set, rest: 0, allDone: false };

  const mine = itemOf(next, itemId), group = groupOf(next, mine), round = doneSets(mine);
  const partner = [...group.slice(group.indexOf(mine) + 1), ...group.slice(0, group.indexOf(mine))]
    .find(it => doneSets(it) < Math.min(round, it.goal.sets));
  const at = it => next.items.indexOf(it);
  if (partner) return { active: { ...next, itemIdx: at(partner) }, set, rest: 0, allDone: false };

  const again = group.find(it => !isItemDone(it));
  const index = again ? at(again) : nextUnfinished(next, at(mine));
  if (index === -1) return { active: { ...next, itemIdx: at(mine) }, set, rest: 0, allDone: true };
  const rest = Math.max(...group.map(it => it.goal.rest));
  next = { ...next, itemIdx: index };
  return { active: startRest(next, rest, now), set, rest, allDone: false };
}

/** Change a finished set: values, effort (rir) or tag. */
export function editSet(active, itemId, setId, values) {
  return replaceItem(active, itemId, it => ({
    sets: it.sets.map(s => s.id === setId ? normalizeSet({ ...s, ...values }) ?? s : s),
  }));
}

/** Remove a finished set. */
export function removeSet(active, itemId, setId) {
  const next = replaceItem(active, itemId, it => ({ sets: it.sets.filter(s => s.id !== setId) }));
  return { ...clearRest(next), itemIdx: next.items.findIndex(it => it.id === itemId) };
}

/** The undo of completeSet: back to that exercise with the same numbers ready, and no rest. */
export function undoSet(active, itemId, setId) {
  const { kg, reps, sec } = itemOf(active, itemId).sets.find(s => s.id === setId) ?? {};
  return kg === undefined ? active : setDraft(removeSet(active, itemId, setId), itemId, { kg, reps, sec });
}

/** Change how many sets are planned today; never below what is already done. */
export function planSets(active, itemId, n) {
  return replaceItem(active, itemId, it => ({ goal: { ...it.goal, sets: Math.min(30, Math.max(1, doneSets(it), n)) } }));
}

// ---------- today-only changes ----------

/** Swap an exercise for today. Sets already done stay under the old one. */
export function swapExercise(active, itemId, exId, context) {
  const index = active.items.findIndex(it => it.id === itemId), old = active.items[index];
  const left = Math.max(1, old.goal.sets - doneSets(old));
  const sameKind = (context.exercise(exId).kind === 'time') === (context.exercise(old.exId).kind === 'time')
    && (context.exercise(exId).kind === 'cardio') === (context.exercise(old.exId).kind === 'cardio');
  const goal = sameKind ? old.goal : { ...old.goal, ...defaultGoal(context.exercise(exId)) };
  const fresh = buildItem({ ...goal, sets: left, exId, group: old.group }, context);
  const kept = old.sets.length ? [{ ...old, goal: { ...old.goal, sets: Math.max(1, doneSets(old)) } }] : [];
  const items = [...active.items.slice(0, index), ...kept, fresh, ...active.items.slice(index + 1)];
  return { ...active, items, itemIdx: items.indexOf(fresh), draft: null, work: null };
}

/** Starting targets for an exercise that has none yet. */
export function defaultGoal(ex) {
  if (ex.kind === 'cardio') return { sets: 1, min: 1200, max: 1200, rest: 0 };
  if (ex.kind === 'time') return { sets: 3, min: 20, max: 45, rest: 60 };
  return { sets: 3, min: ex.main ? 6 : 8, max: ex.main ? 10 : 12, rest: ex.main ? 150 : 90 };
}

/** Add an exercise for today and go to it; a timer that is running goes on. `goal` overrides the starting targets. */
export function addExercise(active, exId, context, goal = {}) {
  const item = buildItem({ ...defaultGoal(context.exercise(exId)), ...goal, exId }, context);
  return { ...active, items: [...active.items, item], itemIdx: active.items.length, draft: null };
}

/** Skip an exercise (or bring it back) and move to the next unfinished one. */
export function skipExercise(active, itemId, skipped = true) {
  const next = replaceItem(active, itemId, () => ({ skipped }));
  const index = next.items.findIndex(it => it.id === itemId);
  const to = skipped ? nextUnfinished(next, index) : index;
  return { ...next, itemIdx: to === -1 ? index : to, draft: null, work: active.work?.itemId === itemId ? null : active.work };
}

/** Move an exercise to another position; the current exercise stays current. */
export function moveExercise(active, from, to) {
  const currentId = active.items[active.itemIdx]?.id, items = [...active.items];
  items.splice(to, 0, ...items.splice(from, 1));
  return { ...active, items, itemIdx: Math.max(0, items.findIndex(it => it.id === currentId)) };
}

export const goTo = (active, index) =>
  ({ ...active, itemIdx: Math.max(0, Math.min(active.items.length - 1, index)) });

/** Pair exercises as a superset, or separate them with one id. */
export function groupExercises(active, itemIds) {
  const group = itemIds.length > 1 ? uid() : null;
  return { ...active, items: active.items.map(it => itemIds.includes(it.id) ? { ...it, group } : it) };
}

/** Note on one exercise, or on the whole workout when `itemId` is null. */
export const setNote = (active, itemId, note) =>
  itemId ? replaceItem(active, itemId, () => ({ note })) : { ...active, note };

export const toggleWarmup = (active, warmupId) => ({ ...active, warm: { ...active.warm, [warmupId]: !active.warm[warmupId] } });

// ---------- rest and timed work: deadlines only, never counters ----------

export function startRest(active, seconds, now = Date.now()) {
  const total = Math.min(MAX_REST, Math.max(0, Math.round(seconds)));
  return total ? { ...active, restEndsAt: now + total * 1000, restTotal: total } : clearRest(active);
}

/** Add or remove seconds. Shortening past zero ends the rest; extending a finished one restarts it. */
export function extendRest(active, seconds, now = Date.now()) {
  const left = Math.max(0, ((active.restEndsAt ?? now) - now) / 1000) + seconds;
  if (left <= 0) return clearRest(active);
  const sec = Math.min(MAX_REST, left);
  return { ...active, restEndsAt: Math.round(now + sec * 1000), restTotal: Math.max(Math.round(sec), Math.min(MAX_REST, active.restTotal + seconds)) };
}

export const clearRest = active => ({ ...active, restEndsAt: null, restTotal: 0 });

/** Start timing a hold, carry or walk. `lead` = seconds to get into position first. */
export const startWork = (active, itemId, goal, { now = Date.now(), lead = 0 } = {}) =>
  ({ ...clearRest(active), work: { itemId, startedAt: now + lead * 1000, goal } });

export const workSeconds = (active, now = Date.now()) =>
  active.work ? Math.max(0, Math.floor((now - active.work.startedAt) / 1000)) : 0;

/** Stop the exercise timer; the measured seconds become the draft of the current set. */
export function stopWork(active, now = Date.now()) {
  if (!active.work) return active;
  return { ...setDraft(active, active.work.itemId, { sec: workSeconds(active, now) }), work: null };
}

// ---------- finishing ----------

/** What is still open: {sets, exercises}. */
export function remaining(active) {
  const open = active.items.filter(it => !isItemDone(it));
  return { sets: open.reduce((n, it) => n + it.goal.sets - doneSets(it), 0), exercises: open.length };
}

export const totalDone = active => active.items.reduce((n, it) => n + it.sets.length, 0);

/** Turn the active workout into a history record with the same id, dated by its start. */
export function toSession(active, now = Date.now()) {
  const lastSet = Math.max(active.start, ...active.items.flatMap(it => it.sets.map(s => s.at ?? 0)));
  return normalizeSession({
    ...active, u: now, end: now - lastSet > 36e5 ? lastSet : now,
    items: active.items.filter(it => it.sets.length || it.note),
  });
}
