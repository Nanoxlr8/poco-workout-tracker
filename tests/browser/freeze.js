// Acceptance 5, run by hand (takes 3 minutes and needs a display):
//   xvfb-run -a node tests/browser/freeze.js [seconds]
// Hides the page behind another tab with Android's background freezing switched on, and checks that
// the service worker still shows the rest notification on time. Drives Chromium directly because
// Playwright keeps every page "visible".
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveApp } from './helpers.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const seconds = Number(process.argv[2] ?? 150), PORT = 9339;
const wait = ms => new Promise(r => setTimeout(r, ms));
const api = async (path, method = 'GET') => (await fetch(`http://127.0.0.1:${PORT}${path}`, { method })).json().catch(() => null);

async function connect(url) {
  const socket = new WebSocket(url), waiting = new Map();
  let id = 0;
  await new Promise(done => { socket.onopen = done; });
  socket.onmessage = e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result ?? m.error); };
  const send = (method, params = {}) => new Promise(done => { waiting.set(++id, done); socket.send(JSON.stringify({ id, method, params })); });
  return {
    send, close: () => socket.close(),
    run: async code => (await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true })).result?.value,
  };
}

const server = await serveApp(), profile = mkdtempSync(join(tmpdir(), 'poco-freeze-'));
const browser = spawn(chromium.executablePath(), ['--no-sandbox', '--no-proxy-server', '--no-first-run', '--disable-gpu', `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`, '--enable-features=stop-in-background', 'about:blank'], { stdio: 'ignore' });
let failed = true;
try {
  await wait(4000);
  const cover = (await api('/json/list')).find(t => t.type === 'page');
  const tab = await api(`/json/new?${encodeURIComponent(server.url)}`, 'PUT'), page = await connect(tab.webSocketDebuggerUrl);
  await page.send('Browser.grantPermissions', { permissions: ['notifications'], origin: new URL(server.url).origin });
  const at = await page.run(`
    const { ready } = await import('./js/main.js'), W = await import('./js/workout.js'), app = await ready;
    await navigator.serviceWorker.ready;
    window.froze = []; document.addEventListener('freeze', () => window.froze.push(Date.now()));
    app.store.start('monday');
    app.store.setActive(W.startRest(app.store.active, ${seconds}));
    return app.store.active.restEndsAt;`);
  page.close();
  const inWorker = async code => {
    const worker = await connect((await api('/json/list')).find(t => t.type === 'service_worker').webSocketDebuggerUrl);
    const value = await worker.run(code);
    worker.close(); // an attached debugger would keep the worker alive and spoil the test
    return value;
  };
  await inWorker(`
    const show = self.registration.showNotification.bind(self.registration);
    self.registration.showNotification = (...args) => { self.rangAt = Date.now(); return show(...args); };`);
  await api(`/json/activate/${cover.id}`).catch(() => {});
  await wait(at - Date.now() + 2500);
  await api(`/json/activate/${tab.id}`).catch(() => {});
  const back = await connect(tab.webSocketDebuggerUrl);
  const result = await back.run(`
    const { ready } = await import('./js/main.js'), app = await ready;
    return { froze: window.froze, over: app.timer.state().over };`);
  back.close();
  const rang = await inWorker('return self.rangAt ?? null;').catch(() => null), late = rang && rang - at;
  console.log({ seconds, pageFrozenAfter: result.froze.map(t => Math.round((t - at) / 1000) + seconds), ringLateMs: late, shownOnReturn: result.over });
  failed = late === null || late > 2000 || (seconds > 70 && !result.froze.length);
} finally {
  browser.kill();
  await server.close();
  await wait(500);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
