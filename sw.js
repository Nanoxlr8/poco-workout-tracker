// Offline copy of the app, and the alarm that rings while the page is hidden or frozen.
// The deploy workflow and server/serve.py replace 'dev' with the version being served.
const VERSION = 'dev';
const CACHE = `poco-${VERSION}`;
const SCOPE = self.registration.scope;
const V1_CACHE = 'workout-tracker-v1';
const ALARM_TAG = 'poco-rest';

self.addEventListener('install', event => event.waitUntil(download()));

/** Fetch every app file past all caches; the version query also defeats a CDN's stale copy. */
async function download() {
  const get = async file => {
    const response = await fetch(`${SCOPE}${file}?v=${VERSION}`, { cache: 'reload' });
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    return response;
  };
  const files = await (await get('app-files.json')).json();
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(async file => {
    const response = await get(file);
    await cache.put(SCOPE + file, new Response(await response.blob(), { headers: { 'Content-Type': response.headers.get('Content-Type') } }));
  }));
}

self.addEventListener('activate', event => event.waitUntil((async () => {
  // Other apps may share this origin, so only this app's old caches go.
  for (const name of await caches.keys()) {
    if ((name.startsWith('poco-') && name !== CACHE) || name === V1_CACHE) await caches.delete(name);
  }
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(SCOPE) || url.href.startsWith(`${SCOPE}api/`)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const file = request.mode === 'navigate' ? `${SCOPE}index.html` : url.origin + url.pathname;
    return await cache.match(file) ?? fetch(request);
  })());
});

// One alarm at a time. waitUntil keeps the worker alive until it rings, for up to five minutes.
let alarm = null;

function stopAlarm() {
  if (!alarm) return;
  clearTimeout(alarm.timer);
  alarm.done();
  alarm = null;
}

async function ring({ title, body, at }) {
  const pages = await self.clients.matchAll({ type: 'window' });
  if (pages.some(page => page.visibilityState === 'visible')) return; // the open page rings itself
  await self.registration.showNotification(title, {
    body, tag: ALARM_TAG, renotify: true, timestamp: at, vibrate: [300, 100, 300, 100, 300],
    dir: 'rtl', lang: 'ar', icon: `${SCOPE}icons/icon-192.png`, badge: `${SCOPE}icons/badge-96.png`,
  });
}

self.addEventListener('message', event => {
  const message = event.data;
  if (message.t === 'update') self.skipWaiting();
  if (message.t === 'rest') {
    stopAlarm();
    event.waitUntil(new Promise(done => {
      const timer = setTimeout(async () => {
        alarm = null;
        await ring(message).catch(() => {}); // no notification permission
        done();
      }, Math.max(0, message.at - Date.now()));
      alarm = { timer, done };
    }));
  }
  if (message.t === 'cancel') {
    stopAlarm();
    event.waitUntil(self.registration.getNotifications({ tag: ALARM_TAG }).then(shown => shown.forEach(n => n.close())));
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window' });
    return page ? page.focus() : self.clients.openWindow(SCOPE);
  })());
});
