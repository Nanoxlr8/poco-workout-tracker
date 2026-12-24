// Rest and exercise timers in three layers: the page draws time from a stored deadline, the
// service worker rings while the page is hidden or frozen, and on return the state is recomputed.
// Also the screen wake lock, sounds and vibration.
import { current, extendRest, clearRest, startRest, stopWork, workSeconds } from './workout.js';
import { num, ordinal, setText } from './format.js';

// A service worker event may live five minutes; hand the alarm over safely inside that.
const WORKER_LIMIT = 285e3;
// Later than this after the deadline, a ring would only confuse.
const RING_WINDOW = 3000;

const TONES = {
  set: [[784, 0, 0.09]],
  rest: [[587, 0, 0.16], [880, 0.18, 0.3], [587, 0.6, 0.16], [880, 0.78, 0.45]],
  work: [[880, 0, 0.16], [880, 0.22, 0.16], [1175, 0.44, 0.5]],
  record: [[659, 0, 0.12], [784, 0.13, 0.12], [1047, 0.26, 0.4]],
};
const BUZZ = {
  tap: [15],
  set: [45],
  rest: [300, 100, 300, 100, 300],
  work: [200, 80, 200],
  record: [60, 50, 60, 50, 220],
};

/** Sound and vibration. Both follow the owner's settings. */
export function createFeedback(store, win = globalThis) {
  let audio = null, hum = null;
  const unlock = () => {
    const Context = win.AudioContext;
    if (!Context) return;
    audio ??= new Context();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  };
  // Starting the sound engine is slow, so the first tap does not wait for it.
  win.addEventListener?.('click', () => { if (audio) unlock(); else setTimeout(unlock, 400); }, true);
  return {
    /** kind: 'tap', 'set', 'rest', 'work' or 'record'. */
    play(kind) {
      if (store.settings.vibrate) win.navigator?.vibrate?.(BUZZ[kind]);
      if (!store.settings.sound || !TONES[kind]) return;
      unlock();
      for (const [frequency, delay, length] of audio ? TONES[kind] : []) {
        const at = audio.currentTime + delay, tone = audio.createOscillator(), gain = audio.createGain();
        tone.type = 'triangle';
        tone.frequency.value = frequency;
        gain.gain.setValueAtTime(0.7, at);
        gain.gain.exponentialRampToValueAtTime(0.001, at + length);
        tone.connect(gain).connect(audio.destination);
        tone.start(at);
        tone.stop(at + length);
      }
    },
    /** A tone too quiet to hear keeps Chrome from freezing the hidden page. */
    keepAlive(on) {
      if (on && !hum) {
        unlock();
        if (!audio) return;
        const tone = audio.createOscillator(), gain = audio.createGain();
        tone.frequency.value = 30;
        gain.gain.value = 0.001;
        tone.connect(gain).connect(audio.destination);
        tone.start();
        hum = tone;
      } else if (!on && hum) { hum.stop(); hum = null; }
    },
  };
}

/** Keeps the screen on during a workout and asks again whenever the page comes back. */
export function createWakeLock(store, win = globalThis) {
  const doc = win.document;
  let lock = null, asking = false, state = win.navigator?.wakeLock ? 'off' : 'unsupported';
  const wanted = () => !!store.active && store.settings.keepAwake && doc.visibilityState === 'visible';
  const update = async () => {
    if (state === 'unsupported') return;
    if (!wanted()) { lock?.release().catch(() => {}); return; }
    if (lock || asking) return;
    asking = true;
    try {
      lock = await win.navigator.wakeLock.request('screen');
      state = 'on';
      lock.addEventListener('release', () => { lock = null; state = 'off'; });
    } catch { state = 'refused'; }
    asking = false;
    if (lock && !wanted()) lock.release().catch(() => {});
  };
  doc.addEventListener('visibilitychange', update);
  store.subscribe(update);
  update();
  /** 'on', 'off', 'refused' (battery saver) or 'unsupported' (plain http). */
  return { get state() { return state; } };
}

/**
 * The timer follows store.active: whatever changes restEndsAt or work re-arms every layer.
 * `post(message)` reaches the service worker; tests pass their own.
 */
export function createTimer(store, feedback, { win = globalThis, now = Date.now, post = workerPost(win) } = {}) {
  const doc = win.document, listeners = new Set();
  let armed = '', rung = '', testAt = 0, tick = null, handOver = null;

  /** The one deadline that matters now: {kind, at} or null. */
  const deadline = () => {
    const active = store.active;
    if (active?.work?.goal) return { kind: 'work', at: active.work.startedAt + active.work.goal * 1000 };
    if (active?.restEndsAt) return { kind: 'rest', at: active.restEndsAt };
    return testAt ? { kind: 'test', at: testAt } : null;
  };

  /**
   * {mode:'rest', left, total, over}: seconds left, or `over` seconds since it ended.
   * {mode:'work', elapsed, goal, left, lead}: `lead` = seconds until it starts.
   * {mode:'test', left} or {mode:'idle'}.
   */
  const state = () => {
    const active = store.active, t = now();
    if (active?.work) {
      const { startedAt, goal, itemId } = active.work, elapsed = workSeconds(active, t);
      return { mode: 'work', itemId, elapsed, goal, left: Math.max(0, goal - elapsed), lead: Math.max(0, Math.ceil((startedAt - t) / 1000)) };
    }
    if (active?.restEndsAt) {
      const ms = active.restEndsAt - t;
      return { mode: 'rest', left: Math.max(0, Math.ceil(ms / 1000)), total: active.restTotal, over: Math.max(0, Math.floor(-ms / 1000)) };
    }
    return testAt > t ? { mode: 'test', left: Math.ceil((testAt - t) / 1000) } : { mode: 'idle' };
  };

  const message = ({ kind, at }) => {
    if (kind === 'test') return { t: 'rest', at, title: 'التنبيه شغال', body: 'كده هيوصلك تنبيه الراحة والشاشة مقفولة' };
    const here = current(store.active), ex = here && store.exercise(here.item.exId);
    if (kind === 'work') return { t: 'rest', at, title: 'الوقت خلص', body: ex?.ar ?? '' };
    const next = here && !here.done
      ? `${ex.ar}، الجولة ${ordinal(here.setIndex)} من ${num(here.item.goal.sets)}: ${setText(ex, here.values)}` : 'يلا نكمل';
    return { t: 'rest', at, title: 'الراحة خلصت', body: next };
  };

  const arm = () => {
    clearTimeout(handOver);
    const due = deadline(), wait = due ? due.at - now() : 0;
    post({ t: 'cancel' });
    if (wait <= 0) return;
    if (wait <= WORKER_LIMIT) post(message(due));
    else handOver = setTimeout(arm, wait - WORKER_LIMIT);
  };

  const run = () => {
    clearTimeout(tick);
    const due = deadline(), t = now(), key = due ? `${due.kind}${due.at}` : '';
    if (key !== armed) { armed = key; arm(); }
    // A walk is longer than the worker may wait, so the page has to stay awake until it can hand over.
    feedback.keepAlive(!!due && due.at - t > (store.settings.keepAlive ? 0 : WORKER_LIMIT));
    if (due && t >= due.at && rung !== key) {
      rung = key;
      const visible = doc.visibilityState === 'visible';
      if ((visible || store.settings.keepAlive) && t - due.at < RING_WINDOW) feedback.play(due.kind === 'work' ? 'work' : 'rest');
      if (due.kind === 'test') testAt = 0;
    }
    const view = state();
    for (const fn of [...listeners]) fn(view);
    if (view.mode !== 'idle') {
      const base = store.active?.work?.startedAt ?? store.active?.restEndsAt ?? testAt;
      tick = setTimeout(run, 1000 - (((t - base) % 1000) + 1000) % 1000 + 5);
    }
  };

  store.subscribe(changed => { if (changed.has('active') || changed.has('settings')) run(); });
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible') return;
    if (!deadline() || deadline().at <= now()) post({ t: 'cancel' }); // clears a notification already shown
    else arm(); // Android may have stopped the worker meanwhile
    run();
  });
  run();

  return {
    state,
    /** fn(state) now, every second while a timer runs, and on every change. Returns unsubscribe. */
    onTick(fn) { listeners.add(fn); fn(state()); return () => listeners.delete(fn); },
    startRest: sec => store.active && store.setActive(startRest(store.active, sec, now())),
    extend: sec => store.active && store.setActive(extendRest(store.active, sec, now())),
    skip: () => store.active && store.setActive(clearRest(store.active)),
    stopWork: () => store.active && store.setActive(stopWork(store.active, now())),
    /** Ring after `sec` seconds so he can lock the phone and check. */
    test(sec = 90) { testAt = now() + sec * 1000; run(); },
    cancelTest() { testAt = 0; run(); },
  };
}

function workerPost(win) {
  const worker = win.navigator?.serviceWorker;
  return message => worker?.ready.then(registration => registration.active.postMessage(message));
}

/** Can a locked phone ring? {supported, permission: 'granted' | 'denied' | 'default'}. */
export const alertStatus = (win = globalThis) => ({
  supported: !!win.navigator?.serviceWorker && 'Notification' in win,
  permission: win.Notification?.permission ?? 'denied',
});

/** Ask for notifications; call it from a tap. Resolves with the resulting permission. */
export const requestAlerts = async (win = globalThis) =>
  win.Notification ? win.Notification.requestPermission() : 'denied';
