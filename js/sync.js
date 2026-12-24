// Sync with the home PC, backups in and out, and the links that carry a pairing or old data.
import { COLLECTIONS, NOT_A_BACKUP, VERSION, emptyRecords, latinDigits, localDate, migrateV1, parseBackup, uid, v1Payload } from './model.js';
import { KIND_NAMES } from './library.js';
import { weightValue } from './format.js';

const BATCH_CHARS = 1.2e6; // well under the server's 5 MB even for Arabic text
const MAX_INFLATED = 40e6;
const MAX_LINK = 1.8e6; // Chrome refuses addresses over 2 MB
const BACKGROUND_WAIT = 3000;
const PATIENT_WAIT = 60000; // Chrome's permission question counts as waiting

const TEXT = {
  unpaired: 'محفوظ على الموبايل',
  syncing: 'بيزامن مع الكمبيوتر',
  ok: 'متزامن مع الكمبيوتر',
  away: 'محفوظ على الموبايل، والكمبيوتر مش متاح دلوقتي',
  ask: 'محفوظ على الموبايل، دوس مزامنة عشان كروم يسمح بالوصول للكمبيوتر',
  blocked: 'كروم مانع الوصول لأجهزة الشبكة، اسمح بيه من إعدادات الموقع',
  key: 'كود الربط اتغيّر، امسح الكود من الكمبيوتر تاني',
  error: 'الكمبيوتر رد بخطأ، بياناتك محفوظة على الموبايل',
};

// ---------- pairing ----------

const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|[a-z0-9-]+\.local)$/;

/**
 * Read "192.168.1.5:8080|KEY", the whole pairing link, or the two typed by hand with a space.
 * Only home-network addresses are accepted. Returns {pc, key} or null.
 */
export function parsePairing(text) {
  let value = String(text ?? '').trim();
  try { value = decodeURIComponent(value); } catch { /* typed by hand, not encoded */ }
  const [address = '', key = ''] = latinDigits(value.replace(/^.*#pair=/, '')).split(/[|\s]+/);
  const [host, port = '8080'] = address.toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '').split(':');
  const clean = key.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return PRIVATE_HOST.test(host) && /^\d{2,5}$/.test(port) && clean.length >= 8 ? { pc: `${host}:${port}`, key: clean } : null;
}

// ---------- the sync protocol ----------

const isLoopback = pc => /^(localhost|127\.)/.test(pc);
/** Chrome's permission state -> the status to show. */
const REFUSED = { denied: 'blocked', prompt: 'ask' };

/** First slice of `records` that fits in one request, plus the ids it holds. */
function firstBatch(records) {
  const batch = emptyRecords(), sent = new Map();
  let size = 0;
  for (const name of COLLECTIONS) for (const record of records[name]) {
    size += JSON.stringify(record).length;
    if (sent.size && size > BATCH_CHARS) return { batch, sent };
    batch[name].push(record);
    sent.set(`${name}/${record.id}`, record.u);
  }
  return { batch, sent };
}

/**
 * Background sync. Returns {status, onChange(fn), pair, unpair, syncNow, start}.
 * status = {state, text, at, pending}: `state` is a key of TEXT above, `at` the last success in ms,
 * `pending` how many changes the PC does not have yet.
 */
export function createSync(store, { win = globalThis, fetch = win.fetch?.bind(win), now = Date.now } = {}) {
  const listeners = new Set();
  let state = store.sync.pc ? 'away' : 'unpaired', running = null, timer = null;

  const status = () => {
    const { at = 0, pc = null } = store.sync;
    const pending = pc ? Object.values(store.outgoing()).reduce((n, records) => n + records.length, 0) : 0;
    const shown = state === 'away' && at && !pending ? 'ok' : state;
    return { state: shown, text: TEXT[shown], at, pending, pc };
  };
  const setState = next => { state = next; for (const fn of [...listeners]) fn(status()); };

  /** Chrome's local network permission: 'granted', 'prompt', 'denied', or 'granted' where unknown. */
  async function permission() {
    if (win.location?.protocol !== 'https:') return 'granted';
    for (const name of [isLoopback(store.sync.pc) ? 'loopback-network' : 'local-network', 'local-network-access']) {
      try { return (await win.navigator.permissions.query({ name })).state; } catch { /* other name */ }
    }
    return 'granted';
  }

  async function exchange(wait) {
    const { pc, key, cursor = null } = store.sync, outgoing = store.outgoing();
    const { batch, sent } = firstBatch(outgoing);
    const names = Object.fromEntries(batch.sessions.flatMap(s => s.items.map(it => [it.exId, store.exercise(it.exId).ar])));
    const response = await fetch(`http://${pc}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Poco-Key': key },
      body: JSON.stringify({ v: VERSION, device: store.sync.device, since: cursor, records: batch, names }),
      signal: AbortSignal.timeout(wait),
      ...(win.location?.protocol === 'https:' && { targetAddressSpace: isLoopback(pc) ? 'loopback' : 'local' }),
    });
    if (response.status === 401) return 'key';
    if (!response.ok) return 'error';
    const reply = await response.json();
    if (reply?.v !== VERSION || typeof reply.cursor !== 'string') return 'error';

    // Still to send: whatever did not fit, and whatever was edited while the request was running.
    const syncState = () => {
      const latest = store.sync, queued = new Set(latest.dirty ?? []), dirty = [];
      for (const name of COLLECTIONS) for (const r of name === 'programs' ? [store.program] : store[name]) {
        const id = `${name}/${r.id}`;
        if (sent.get(id) !== r.u && (!cursor || queued.has(id))) dirty.push(id);
      }
      // A PC that lost its file has a new identity: forget the cursor and send everything again.
      return { ...latest, cursor: reply.reset ? null : reply.cursor, at: now(), dirty: reply.reset ? [] : dirty };
    };
    await store.applyRemote(reply.records, syncState);
    if (reply.legacy) await store.applyRemote(migrateV1(v1Payload(reply.legacy), now()).records, undefined, true);
    return store.sync.cursor && !store.sync.dirty.length ? 'done' : 'more';
  }

  async function run(interactive) {
    if (!store.sync.pc) return setState('unpaired');
    const allowed = await permission();
    if (allowed === 'denied' || (allowed === 'prompt' && !interactive)) return setState(REFUSED[allowed]);
    setState('syncing');
    try {
      let result = 'more';
      for (let round = 0; result === 'more' && round < 50; round++) {
        result = await exchange(interactive || !store.sync.cursor ? PATIENT_WAIT : BACKGROUND_WAIT);
      }
      setState(result === 'done' ? 'ok' : result === 'key' ? 'key' : 'error');
    } catch { setState(REFUSED[await permission()] ?? 'away'); } // he may just have refused Chrome's question
  }

  /** Sync once; calls made meanwhile join it. `interactive` may show Chrome's permission question. */
  const syncNow = async ({ interactive = false } = {}) => {
    running ??= run(interactive).finally(() => { running = null; });
    await running;
    return status();
  };

  return {
    get status() { return status(); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    syncNow,
    /** Save a pairing the owner confirmed and run the first full sync. */
    async pair({ pc, key }) {
      await running;
      store.saveSync({ device: store.sync.device ?? uid(), pc, key, cursor: null, at: 0, dirty: [] });
      return syncNow({ interactive: true });
    },
    unpair() { store.saveSync({ device: store.sync.device }); setState('unpaired'); },
    /** Sync now, after each change, and whenever the app comes back to the screen. */
    start() {
      const soon = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { if (store.sync.pc) syncNow(); }, 1500);
      };
      store.subscribe(changed => {
        if (!running && ['sessions', 'program', 'exercises', 'body'].some(key => changed.has(key))) soon();
      });
      win.document?.addEventListener('visibilitychange', () => { if (win.document.visibilityState === 'visible') soon(); });
      soon();
    },
  };
}

// ---------- links: #pair= and #import= ----------

const pipe = (bytes, stream) => new Blob([bytes]).stream().pipeThrough(stream);

async function gzip(text) {
  const bytes = new Uint8Array(await new Response(pipe(text, new CompressionStream('gzip'))).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function gunzip(encoded) {
  const bytes = Uint8Array.from(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of pipe(bytes, new DecompressionStream('gzip'))) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length > MAX_INFLATED) throw new Error('too big');
  }
  return text + decoder.decode();
}

/**
 * What the app was opened with. Nothing is applied: the interface asks first, then calls
 * sync.pair(pairing) or store.importBackup(backup).
 * Returns {type:'none'} | {type:'pair', pairing} | {type:'import', backup} | {type:'bad', error}.
 */
export async function readLaunch(hash) {
  if (hash?.startsWith('#pair=')) {
    const pairing = parsePairing(hash);
    return pairing ? { type: 'pair', pairing } : { type: 'bad', error: 'كود الربط مش سليم، امسحه من الكمبيوتر تاني' };
  }
  if (hash?.startsWith('#import=')) {
    let backup;
    try { backup = parseBackup(await gunzip(hash.slice(8))); } catch { backup = { ok: false, error: 'الرابط ناقص أو تالف، انقل البيانات بملف' }; }
    return backup.ok ? { type: 'import', backup } : { type: 'bad', error: backup.error };
  }
  return { type: 'none' };
}

/** Link that carries all data to the app's new address; null when it is too long for a link. */
export async function transferLink(store, appAddress) {
  const link = `${appAddress.replace(/#.*$/, '')}#import=${await gzip(JSON.stringify(store.exportBackup()))}`;
  return link.length > MAX_LINK ? null : link;
}

/**
 * On the old http address of the PC, the app's https address to move to; null anywhere else or
 * when the PC does not know it.
 */
export async function newAddress(win = globalThis) {
  if (win.isSecureContext) return null;
  try {
    const response = await win.fetch('app-address.json', { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    return (await response.json()).app ?? null;
  } catch { return null; }
}

// ---------- files ----------

const FILE_ERROR = { ok: false, error: NOT_A_BACKUP };

/** Read a chosen file into a parsed backup for preview (see model.parseBackup). */
export async function readBackupFile(file) {
  if (!file || file.size > MAX_INFLATED) return FILE_ERROR;
  try { return parseBackup(await file.text()); } catch { return FILE_ERROR; }
}

export const backupFile = store =>
  new File([JSON.stringify(store.exportBackup())], `poco-backup-${localDate()}.txt`, { type: 'text/plain' });

/** Save a file to the phone's downloads. */
export function download(file, win = globalThis) {
  const url = win.URL.createObjectURL(file), link = win.document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => win.URL.revokeObjectURL(url), 60000);
}

/** Share to Drive, Telegram and so on, or download where sharing files is not possible. */
export async function shareFile(file, win = globalThis) {
  if (!win.navigator.canShare?.({ files: [file] })) { download(file, win); return 'downloaded'; }
  try { await win.navigator.share({ files: [file], title: file.name }); return 'shared'; } catch (error) {
    if (error.name === 'AbortError') return 'cancelled';
    download(file, win);
    return 'downloaded';
  }
}

const TAG_NAMES = { warm: 'إحماء', drop: 'دروب', fail: 'لآخر نفس' };

/** One line per set, oldest first, in kg. Opens correctly in Excel. */
export function toCsv(store) {
  const cell = value => {
    const text = String(value ?? '');
    const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const rows = [['التاريخ', 'اليوم', 'التمرين', 'Exercise', 'النوع', 'الجولة', 'الوزن كجم', 'التكرارات', 'الثواني', 'الاحتياطي RIR', 'نوع الجولة', 'ملاحظة']];
  for (const s of [...store.workouts].reverse()) for (const item of s.items) {
    const ex = store.exercise(item.exId);
    item.sets.forEach((set, i) => rows.push([s.date, s.dayName, ex.ar, ex.en, KIND_NAMES[ex.kind], i + 1,
      set.kg === null ? '' : weightValue(set.kg), set.reps, set.sec, set.rir, TAG_NAMES[set.tag], item.note]));
  }
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}
export const csvFile = store => new File([toCsv(store)], `poco-${localDate()}.csv`, { type: 'text/csv' });
