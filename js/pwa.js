// Service worker registration and app updates.

/**
 * Register the service worker. Returns {supported, available, apply(), check(), onChange(fn)}.
 * `available` turns true when a new version is downloaded; apply() installs it and reloads, but
 * refuses (returns false) while a workout is in progress.
 */
export function createUpdater(store, win = globalThis) {
  const worker = win.navigator?.serviceWorker, listeners = new Set();
  let registration = null, available = false, applying = false, checked = Date.now();
  const announce = () => {
    if (!worker.controller || !registration.waiting || available) return;
    available = true;
    for (const fn of listeners) fn();
  };
  const check = () => { checked = Date.now(); return registration?.update().catch(() => {}); };

  if (worker) {
    worker.addEventListener('controllerchange', () => { if (applying) win.location.reload(); });
    worker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      registration = reg;
      announce();
      reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', announce));
    }).catch(() => {});
    win.document.addEventListener('visibilitychange', () => {
      if (win.document.visibilityState === 'visible' && Date.now() - checked > 36e5) check();
    });
  }
  return {
    supported: !!worker,
    get available() { return available; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    check,
    apply() {
      if (store.active || !registration?.waiting) return false;
      applying = true;
      registration.waiting.postMessage({ t: 'update' });
      return true;
    },
  };
}
