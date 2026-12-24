// Starts everything below the interface and hands it over as one object.
import { openStore } from './store.js';
import { createFeedback, createTimer, createWakeLock } from './timer.js';
import { createSync, newAddress, readLaunch } from './sync.js';
import { createUpdater } from './pwa.js';

async function boot() {
  const store = await openStore();
  const feedback = createFeedback(store), sync = createSync(store);
  const launch = await readLaunch(location.hash);
  // A pairing key or a whole history must not stay in the address bar.
  if (launch.type !== 'none') history.replaceState(null, '', location.pathname + location.search);
  sync.start();
  return {
    store, feedback, sync, launch,
    timer: createTimer(store, feedback),
    wakeLock: createWakeLock(store),
    updater: createUpdater(store),
    newAddress: await newAddress(),
  };
}

/** Resolves with {store, feedback, timer, wakeLock, sync, updater, launch, newAddress}. */
export const ready = boot();
