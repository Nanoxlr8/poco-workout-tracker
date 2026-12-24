// All of the owner's data. localStorage is written synchronously on every change; IndexedDB keeps
// a second copy (flushed to disk right away) and the snapshots. Boot takes whichever is newer.
import {
  COLLECTIONS, DEFAULT_SETTINGS, VERSION, compact, emptyRecords, localDate, mergeRecords, migrateV1, nextU,
  normalizeActive, normalizeBody, normalizeExercise, normalizeProgram, normalizeRecords, normalizeSession, normalizeSettings,
  parseBackup, uid,
} from './model.js';
import { LIBRARY, defaultProgram, resolveExercise } from './library.js';
import { deload, estimateMinutes, firstWeekday, indexHistory, nextDay, plannedPerWeek, sessionSummary } from './progress.js';
import { startWorkout, toSession, totalDone } from './workout.js';
import { setDigits } from './format.js';

const PREFIX = 'poco3.';
const MAX_SNAPSHOTS = 5;
const IDB_WAIT = 1500;

// Stored under PREFIX + key as {"rev": number, "data": ...}. The higher rev wins at boot.
const KEYS = {
  sessions: { empty: () => [], clean: raw => normalizeRecords({ sessions: raw }).records.sessions, write: compact },
  program: { empty: defaultProgram, clean: raw => normalizeProgram(raw) ?? defaultProgram(), write: compact },
  exercises: { empty: () => [], clean: raw => normalizeRecords({ exercises: raw }).records.exercises, write: compact },
  body: { empty: () => [], clean: raw => normalizeRecords({ body: raw }).records.body, write: compact },
  active: { empty: () => null, clean: normalizeActive, write: JSON.stringify },
  settings: { empty: () => normalizeSettings({}), clean: normalizeSettings, write: JSON.stringify },
  sync: { empty: () => ({}), clean: raw => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}, write: JSON.stringify },
  meta: { empty: () => ({}), clean: raw => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}, write: JSON.stringify },
};

// ---------- IndexedDB: a small key-value table and a snapshot table ----------

function openDatabase(factory) {
  if (!factory) return Promise.resolve(null);
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), IDB_WAIT);
    const done = db => { clearTimeout(timer); resolve(db); };
    try {
      const request = factory.open('poco3', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('kv');
        request.result.createObjectStore('snapshots', { keyPath: 'id' });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        done(request.result);
      };
      request.onerror = request.onblocked = () => done(null);
    } catch { done(null); }
  });
}

/** Run `work(objectStore)` in one transaction; resolves with the request result, null on failure. */
function transact(db, table, mode, work, durability = 'default') {
  if (!db) return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const tx = db.transaction(table, mode, { durability });
      const request = work(tx.objectStore(table));
      tx.oncomplete = () => resolve(request?.result ?? true);
      tx.onerror = tx.onabort = () => resolve(null);
    } catch { resolve(null); }
  });
}

/** Records of `from` that `other` lacks or has in an older version. */
function newerRecords(from, other) {
  const seen = new Map(other.map(r => [r.id, r.u]));
  return from.filter(r => !(seen.get(r.id) >= r.u));
}

const parseStored = text => {
  try {
    const value = JSON.parse(text);
    return value && typeof value.rev === 'number' && 'data' in value ? value : null;
  } catch { return null; }
};

/** Read what v1 left in this browser. The old keys are never changed. */
export function readV1(local) {
  const read = key => { try { return JSON.parse(local.getItem(key)); } catch { return null; } };
  const open = [];
  for (let i = 0; i < local.length; i++) {
    const match = /^poco_session_([a-z]+)_(\d{4}-\d\d-\d\d)$/.exec(local.key(i));
    if (match) open.push({ day: match[1], date: match[2], logs: read(local.key(i)) });
  }
  const plan = read('poco_workout_plan'), history = read('poco_workout_history');
  return plan || history || open.length ? { plan, history, open } : null;
}

export class Store {
  #local; #db; #now; #rev = {}; #listeners = new Set(); #cache = {}; #pending = new Set(); #failed = new Map(); #lastSnapshot = 0;

  constructor(local, db, now) { this.#local = local; this.#db = db; this.#now = now; }

  /** Load everything, repair what is damaged and migrate v1 data once. Never throws. */
  async load() {
    const mirror = await transact(this.#db, 'kv', 'readonly', kv => {
      const out = { result: {} };
      for (const key of Object.keys(KEYS)) kv.get(key).onsuccess = e => { out.result[key] = e.target.result; };
      return out;
    }) ?? {};
    for (const [key, spec] of Object.entries(KEYS)) {
      const text = this.#read(key), here = parseStored(text), there = parseStored(mirror[key] ?? null);
      const best = !here || (there && there.rev > here.rev) ? there ?? here : here;
      if (text && !here) await transact(this.#db, 'kv', 'readwrite', kv => kv.put(text, `damaged.${key}.${this.#now()}`));
      this[key] = this.#clean(spec, best);
      this.#rev[key] = best?.rev ?? 0;
      if (best && best !== here) this.#write(key);
      else if (best && best !== there) this.#mirror({ [key]: text });
    }
    // Finishing writes the session before clearing the workout; repair a crash between the two.
    if (this.active && this.session(this.active.id)) this.#set({ active: null });
    if (!this.meta.migrated) await this.#migrate();
    setDigits(this.settings.digits);
    return this;
  }

  #clean(spec, stored) {
    if (!stored) return spec.empty();
    try { return spec.clean(stored.data) ?? spec.empty(); } catch { return spec.empty(); }
  }

  #read(key) { try { return this.#local.getItem(PREFIX + key); } catch { return null; } }

  async #migrate() {
    const old = readV1(this.#local);
    const meta = { ...this.meta, migrated: this.#now() };
    if (!old) { this.#set({ meta }); return; }
    const { records, report } = migrateV1(old, this.#now());
    if (this.sessions.length) await this.snapshot('migration');
    this.#set({ ...this.#merged(records).next, meta: { ...meta, v1: report } });
  }

  // ---------- writing ----------

  #write(key) {
    const text = `{"rev":${this.#rev[key]},"data":${KEYS[key].write(this[key])}}`;
    try {
      this.#local.setItem(PREFIX + key, text);
      this.#failed.delete(key);
    } catch (error) { this.#failed.set(key, String(error?.name ?? error)); }
    this.#mirror({ [key]: text });
  }

  #mirror(entries) {
    const job = transact(this.#db, 'kv', 'readwrite', kv => { for (const [k, v] of Object.entries(entries)) kv.put(v, k); }, 'strict');
    this.#pending.add(job);
    job.finally(() => this.#pending.delete(job));
  }

  /** Replace whole keys, save them and tell the listeners. */
  #set(next) {
    const changed = Object.keys(next);
    for (const key of changed) {
      this[key] = next[key];
      this.#rev[key] = Math.max(this.#now(), this.#rev[key] + 1);
    }
    this.#forget(changed);
    // `sessions` goes first and `active` last, so a crash can only repeat a finish, never lose it.
    // Keys whose last write failed are tried again each time.
    const due = new Set([...changed, ...this.#failed.keys()]);
    for (const key of Object.keys(KEYS)) if (key !== 'active' && due.has(key)) this.#write(key);
    // With no second copy, a finished workout that could not be filed stays on disk as unfinished.
    if (due.has('active') && (this.#db || !this.#failed.has('sessions'))) this.#write('active');
    this.#emit(changed);
  }

  #emit(changed) { for (const fn of [...this.#listeners]) fn(new Set(changed)); }

  /** Drop computed values, except when only the running workout changed: that happens on every tap. */
  #forget(changed) { if (changed.some(key => !['active', 'sync', 'meta'].includes(key))) this.#cache = {}; }

  /** Save edited records of one collection and queue them for the PC. */
  #put(collection, records) {
    const { next, touched } = this.#merged({ ...emptyRecords(), [collection]: records });
    this.#set({ ...next, sync: this.#queued(touched) });
  }

  #merged(records) {
    const next = {}, touched = [], replaced = emptyRecords();
    for (const name of COLLECTIONS) {
      if (!records[name].length) continue;
      const mine = name === 'programs' ? [this.program] : this[name];
      const result = mergeRecords(mine, records[name]);
      if (!result.changed.length) continue;
      if (name === 'programs') next.program = result.list[0]; else next[name] = result.list;
      touched.push(...result.changed.map(id => `${name}/${id}`));
      replaced[name] = result.replaced;
    }
    return { next, touched, replaced };
  }

  #queued(touched) {
    return this.sync.cursor ? { ...this.sync, dirty: [...new Set([...(this.sync.dirty ?? []), ...touched])] } : this.sync;
  }

  /** Call `fn(changedKeys)` after every change; returns the unsubscribe function. */
  subscribe(fn) { this.#listeners.add(fn); return () => this.#listeners.delete(fn); }

  /** Resolves when everything written so far is on disk in IndexedDB. */
  async flush() { await Promise.all(this.#pending); }

  /** Where the data is: {saved, mirrored, error}. `saved` is false while anything is not written. */
  get health() { return { saved: !this.#failed.size, mirrored: !!this.#db, error: [...this.#failed.values()][0] ?? null }; }

  /**
   * Take over what another tab wrote. Wired to the window 'storage' event. Records are merged and
   * the union written back, so two tabs that saved at the same moment do not erase each other.
   */
  adopt(storageKey, text) {
    const key = storageKey?.startsWith(PREFIX) ? storageKey.slice(PREFIX.length) : null;
    const stored = key in KEYS ? parseStored(text) : null;
    if (!stored) return;
    if (Array.isArray(this[key])) {
      const theirs = this.#clean(KEYS[key], stored), newer = newerRecords(theirs, this[key]);
      if (newer.length || newerRecords(this[key], theirs).length) this.#set({ [key]: mergeRecords(this[key], newer).list });
      else this.#rev[key] = Math.max(this.#rev[key], stored.rev);
      return;
    }
    if (stored.rev <= this.#rev[key]) return;
    this[key] = this.#clean(KEYS[key], stored);
    this.#rev[key] = stored.rev;
    this.#forget([key]);
    if (key === 'settings') setDigits(this.settings.digits);
    this.#emit([key]);
  }

  // ---------- reading ----------

  #memo(name, make) { return name in this.#cache ? this.#cache[name] : this.#cache[name] = make(); }

  /** Finished workouts, newest first, without deleted ones. */
  get workouts() { return this.#memo('workouts', () => this.sessions.filter(s => !s.del).sort((a, b) => b.start - a.start)); }
  get index() { return this.#memo('index', () => indexHistory(this.sessions)); }
  get today() { return localDate(this.#now()); }
  session(id) { return this.sessions.find(s => s.id === id) ?? null; }

  /** Performances of one exercise, newest first (see progress.indexHistory). */
  history(exId) { return this.index.get(exId) ?? []; }

  /** Any exercise by id, always an object, even for one that was deleted. */
  exercise(id) {
    const all = this.#memo('exercise', () => new Map());
    if (!all.has(id)) all.set(id, resolveExercise(id, this.exercises.find(ex => ex.id === id)));
    return all.get(id);
  }

  /** Library plus his own exercises, without deleted ones. */
  get catalog() {
    return this.#memo('catalog', () => [
      ...this.exercises.filter(ex => !ex.del && !LIBRARY.some(b => b.id === ex.id)).map(ex => this.exercise(ex.id)),
      ...LIBRARY.map(ex => this.exercise(ex.id)),
    ]);
  }

  /** Latest body weight in kg, or null. */
  get bodyweight() { return this.bodyLog[0]?.kg ?? null; }
  get bodyLog() { return this.#memo('bodyLog', () => this.body.filter(b => !b.del).sort((a, b) => b.date.localeCompare(a.date))); }

  /** What workout.js needs to build targets. */
  context() {
    return { exercise: id => this.exercise(id), history: id => this.history(id), today: this.today, rules: this.settings.rules };
  }
  next() { return nextDay(this.program, this.sessions, this.today); }
  estimate(day) { return estimateMinutes(day, this.sessions); }
  get deload() {
    return this.#memo(`deload${this.today}`, () => deload({ program: this.program, index: this.index, exercise: id => this.exercise(id), today: this.today, rules: this.settings.rules }));
  }
  get weekFirst() { return firstWeekday(this.settings.weekStart); }
  get weeklyGoal() { return this.settings.weeklyGoal || plannedPerWeek(this.program); }
  summary(session) { return sessionSummary(session, { index: this.index, exercise: id => this.exercise(id) }); }

  // ---------- the workout in progress ----------

  /** Save the active workout. Pass the value returned by a function of workout.js. */
  setActive(active) { if (active !== this.active) this.#set({ active }); return active; }

  /** Start a program day (or an empty workout with null). An unfinished one is never replaced. */
  start(dayId = null) {
    if (this.active) return this.active;
    const day = this.program.days.find(d => d.id === dayId) ?? null;
    return this.setActive(startWorkout(day, this.context(), { now: this.#now(), bw: this.bodyweight }));
  }

  /**
   * Finish: one atomic step that files the workout and clears it. Returns the session, or null when
   * there is nothing to save (no workout, or no set done yet), so a double tap is harmless.
   */
  finish() {
    if (!this.active || !totalDone(this.active)) return null;
    const session = toSession(this.active, this.#now());
    const { next, touched } = this.#merged({ ...emptyRecords(), sessions: [session] });
    this.#set({ ...next, sync: this.#queued(touched), active: null });
    globalThis.navigator?.storage?.persist?.().catch(() => {});
    return session;
  }

  discard() { this.#set({ active: null }); }

  // ---------- history, program, exercises, body weight, settings ----------

  /** Save an edited or hand-made session. */
  saveSession(session) {
    const clean = normalizeSession({ ...session, u: nextU(this.session(session.id), this.#now()) });
    if (clean) this.#put('sessions', [clean]);
    return clean;
  }
  /** Delete; undo with restoreSession(id), which keeps working after a restart. */
  deleteSession(id) { return this.#mark(id, true); }
  restoreSession(id) { return this.#mark(id, false); }
  #mark(id, del) { const s = this.session(id); return s && this.saveSession({ ...s, del }); }

  /** Delete the whole history, after a snapshot. */
  async clearHistory() {
    await this.snapshot('clear');
    this.#put('sessions', this.workouts.map(s => ({ ...s, del: true, u: nextU(s, this.#now()) })));
  }

  /** Save an edited copy of the program. Returns null and saves nothing when it has no days. */
  saveProgram(program) {
    const clean = normalizeProgram({ ...program, u: nextU(this.program, this.#now()) });
    if (clean) this.#put('programs', [clean]);
    return clean;
  }
  resetProgram() { return this.saveProgram(defaultProgram()); }

  /**
   * Add a custom exercise (no id: needs `ar` and `kind`) or change fields of any exercise, e.g.
   * {id:'dip', unit:'lb', step:5}. Returns the full exercise, or null when the name is missing.
   */
  saveExercise(fields) {
    const id = fields.id ?? 'cx-' + uid(), before = this.exercises.find(ex => ex.id === id);
    const clean = normalizeExercise({ ...before, ...fields, id, u: nextU(before, this.#now()) });
    if (!clean) return null;
    this.#put('exercises', [clean]);
    return this.exercise(id);
  }
  /** Hide a custom exercise from the list (its history keeps the name); undo with del:false. */
  deleteExercise(id) { return this.saveExercise({ id, del: true }); }

  saveBodyweight(kg, date = this.today) {
    const clean = normalizeBody({ kg, date, u: nextU(this.body.find(b => b.date === date), this.#now()) });
    if (clean) this.#put('body', [clean]);
    return clean;
  }
  deleteBodyweight(date) {
    const entry = this.body.find(b => b.date === date);
    if (entry) this.#put('body', [{ ...entry, del: true, u: nextU(entry, this.#now()) }]);
  }

  /** Merge a partial settings object, one level deep for `rules` and `plates`. */
  saveSettings(patch) {
    const merged = { ...this.settings };
    for (const [key, value] of Object.entries(patch)) {
      const nested = typeof DEFAULT_SETTINGS[key] === 'object';
      merged[key] = nested ? { ...this.settings[key], ...value } : value;
    }
    const settings = normalizeSettings(merged);
    setDigits(settings.digits);
    this.#set({ settings });
    return settings;
  }

  // ---------- backups and snapshots ----------

  /** Everything as a backup object (readable by parseBackup on any device). */
  exportBackup() {
    return {
      app: 'poco', v: VERSION, exported: new Date(this.#now()).toISOString(),
      sessions: this.sessions, programs: [this.program], exercises: this.exercises, body: this.body,
      settings: this.settings, active: this.active,
    };
  }

  /**
   * Merge a parsed backup (from model.parseBackup) after taking a snapshot. Nothing already here is
   * removed; newer edits win. Settings come along only if none were ever chosen here.
   * Returns {added, updated} session counts.
   */
  async importBackup(parsed) {
    await this.snapshot('import');
    const before = new Set(this.sessions.map(s => s.id));
    const { next, touched } = this.#merged(parsed.records);
    const active = !this.active && parsed.active && !before.has(parsed.active.id) ? { active: parsed.active } : {};
    const settings = parsed.settings && !this.#rev.settings ? { settings: parsed.settings } : {};
    this.#set({ ...next, ...settings, ...active, sync: this.#queued(touched) });
    setDigits(this.settings.digits);
    const ids = touched.filter(t => t.startsWith('sessions/')).map(t => t.slice(9));
    const added = ids.filter(id => !before.has(id)).length;
    return { added, updated: ids.length - added };
  }

  /** Keep a full copy; the newest five stay, of which at most two come from syncing. */
  async snapshot(reason) {
    if (!this.#db) return null;
    const id = this.#lastSnapshot = Math.max(this.#now(), this.#lastSnapshot + 1);
    const entry = { id, reason, sessions: this.workouts.length, json: compact(this.exportBackup()) };
    if (!await transact(this.#db, 'snapshots', 'readwrite', t => t.put(entry), 'strict')) return null;
    const all = await this.listSnapshots(), old = all.filter(s => s.reason === 'sync').slice(2);
    old.push(...all.filter(s => !old.includes(s)).slice(MAX_SNAPSHOTS));
    if (old.length) await transact(this.#db, 'snapshots', 'readwrite', t => { for (const s of old) t.delete(s.id); });
    return id;
  }

  /** [{id, reason, sessions}] newest first; id is the time it was taken. */
  async listSnapshots() {
    const all = await transact(this.#db, 'snapshots', 'readonly', t => t.getAll()) ?? [];
    return all.map(({ id, reason, sessions }) => ({ id, reason, sessions })).sort((a, b) => b.id - a.id);
  }

  /**
   * Go back to a snapshot exactly: later workouts are deleted, changed ones get their old content.
   * The present state is snapshotted first, so this can be undone too. Returns true on success.
   */
  async restoreSnapshot(id) {
    const entry = await transact(this.#db, 'snapshots', 'readonly', t => t.get(id));
    const parsed = entry?.json && parseBackup(entry.json);
    if (!parsed?.ok) return false;
    await this.snapshot('restore');
    const now = this.#now(), records = emptyRecords();
    for (const name of COLLECTIONS) {
      const mine = name === 'programs' ? [this.program] : this[name], then = new Map(parsed.records[name].map(r => [r.id, r]));
      for (const r of mine) {
        const old = then.get(r.id);
        if (!old && !r.del) records[name].push({ ...r, del: true, u: nextU(r, now) });
        else if (old && compact(old) !== compact(r)) records[name].push({ ...old, u: nextU(r, now) });
        then.delete(r.id);
      }
      records[name].push(...then.values());
    }
    const { next, touched } = this.#merged(records);
    this.#set({ ...next, settings: parsed.settings ?? this.settings, sync: this.#queued(touched) });
    setDigits(this.settings.digits);
    return true;
  }

  // ---------- used by sync.js ----------

  saveSync(sync) { this.#set({ sync }); }

  /** Records waiting for the PC: the changed ones, or everything before the first sync. */
  outgoing() {
    const { cursor, dirty = [] } = this.sync, wanted = new Set(dirty), records = emptyRecords();
    for (const name of COLLECTIONS) {
      const mine = name === 'programs' ? [this.program] : this[name];
      records[name] = cursor ? mine.filter(r => wanted.has(`${name}/${r.id}`)) : mine;
    }
    return records;
  }

  /**
   * Merge records received from the PC and store the new sync state in the same step. Replacing
   * local records takes a snapshot first; `syncState()` is asked only after it, because he may have
   * finished a set or a workout meanwhile. `fresh` = these still have to be sent to the PC.
   */
  async applyRemote(raw, syncState = () => this.sync, fresh = false) {
    const { records } = normalizeRecords(raw);
    if (COLLECTIONS.some(name => this.#merged(records).replaced[name].length)) await this.snapshot('sync');
    const { next, touched } = this.#merged(records), sync = syncState();
    this.#set({ ...next, sync: fresh ? { ...sync, dirty: [...new Set([...(sync.dirty ?? []), ...touched])] } : sync });
    return touched.length;
  }
}

/** Open the data of this browser. Options are for tests. */
export async function openStore({ local = globalThis.localStorage, idb = globalThis.indexedDB, now = Date.now } = {}) {
  const store = await new Store(local, await openDatabase(idb), now).load();
  globalThis.addEventListener?.('storage', e => store.adopt(e.key, e.newValue));
  return store;
}
