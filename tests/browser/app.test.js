import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { KEY, inApp, launch, openPhone, serveApp } from './helpers.js';
import { fixture } from '../helpers.js';

let browser, server;
before(async () => { [browser, server] = [await launch(), await serveApp()]; });
after(async () => { await browser.close(); await server.close(); });

const oneSet = `(app, W) => {
  app.store.start('monday');
  const { item, values } = W.current(app.store.active);
  app.store.setActive(W.completeSet(app.store.active, item.id, values).active);
}`;
const offlineReady = page => page.evaluate(async () => {
  await navigator.serviceWorker.ready;
  while (!navigator.serviceWorker.controller) await new Promise(r => setTimeout(r, 20));
});
const rest = ms => new Promise(r => setTimeout(r, ms));

test('works with the server gone: cold start, full workout, finish, and nothing is lost', async () => {
  const page = await openPhone(browser, server.url), context = page.context();
  await offlineReady(page);
  await server.stop();
  await page.close();
  const again = await context.newPage();
  await again.goto(server.url);
  await inApp(again, oneSet);
  await again.reload();
  const done = await inApp(again, `(app, W) => {
    const before = app.store.active.items[0].sets.length;
    for (let i = 0; i < 13; i++) {
      const { item, values } = W.current(app.store.active);
      app.store.setActive(W.completeSet(app.store.active, item.id, values).active);
    }
    const session = app.store.finish();
    return [before, session.items.flatMap(it => it.sets).length];
  }`);
  assert.deepEqual(done, [1, 14]);
  await again.goto(`${server.url}index.html?x=1`);
  assert.equal(await inApp(again, 'app => app.store.workouts.length'), 1);
  await server.start();
  await context.close();
});

test('IndexedDB brings back what localStorage lost or never wrote', async () => {
  const page = await openPhone(browser, server.url);
  await inApp(page, oneSet);
  await inApp(page, 'app => app.store.flush()');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  assert.equal(await inApp(page, 'app => app.store.active.items[0].sets.length'), 1);
  // The last two taps reached IndexedDB but Chrome was killed before localStorage was written out.
  const stale = await page.evaluate(() => localStorage.getItem('poco3.active'));
  await inApp(page, oneSet);
  await inApp(page, 'app => app.store.flush()');
  await page.evaluate(text => localStorage.setItem('poco3.active', text), stale);
  await page.reload();
  assert.equal(await inApp(page, 'app => app.store.active.items[0].sets.length'), 2);
  await page.evaluate(() => localStorage.setItem('poco3.active', '{broken'));
  await page.reload();
  assert.equal(await inApp(page, 'app => app.store.active.items[0].sets.length'), 2);
  await page.context().close();
});

test('snapshots: five are kept, routine syncs take two at most, and restoring can be undone', async () => {
  const page = await openPhone(browser, server.url);
  const result = await inApp(page, `async (app, W) => {
    const { store } = app, oneWorkout = ${oneSet};
    oneWorkout(app, W); store.finish();
    await store.snapshot('import');
    oneWorkout(app, W); store.finish();
    store.saveProgram({ ...store.program, name: 'جديد' });
    const [first] = await store.listSnapshots();
    await store.restoreSnapshot(first.id);
    const back = [store.workouts.length, store.program.name];
    const [undo] = await store.listSnapshots();
    await store.restoreSnapshot(undo.id);
    const again = [store.workouts.length, store.program.name];
    for (let i = 0; i < 4; i++) await store.snapshot('sync');
    const reasons = (await store.listSnapshots()).map(s => s.reason);
    for (let i = 0; i < 6; i++) await store.snapshot('import');
    await store.clearHistory();
    return { back, again, reasons, total: (await store.listSnapshots()).length, left: store.workouts.length };
  }`);
  assert.deepEqual(result, {
    back: [1, 'برنامج القوة'], again: [2, 'جديد'], reasons: ['sync', 'sync', 'restore', 'restore', 'import'], total: 5, left: 0,
  });
  await page.context().close();
});

test('two open tabs stay in step', async () => {
  const page = await openPhone(browser, server.url), other = await page.context().newPage();
  await other.goto(server.url);
  await inApp(other, 'app => app.store.settings');
  await inApp(page, oneSet);
  await other.waitForFunction(async () => (await (await import('./js/main.js')).ready).store.active !== null);
  await inApp(other, 'app => app.store.finish()');
  await page.waitForFunction(async () => (await (await import('./js/main.js')).ready).store.active === null);
  assert.equal(await inApp(page, 'app => app.store.finish()'), null);
  assert.equal(await inApp(page, 'app => app.store.workouts.length'), 1);
  await page.context().close();
});

test('pairing link and real sync through the browser; the key does not stay in the address', async () => {
  const phone = await openPhone(browser, `${server.url}#pair=${server.pc}|${KEY}`), laptop = await openPhone(browser, server.url);
  assert.equal(new URL(phone.url()).hash, '');
  await inApp(phone, oneSet);
  await inApp(phone, 'app => app.store.finish()');
  const pair = '(app, W, pairing) => app.sync.pair(pairing ?? app.launch.pairing).then(s => s.state)';
  assert.equal(await inApp(phone, pair), 'ok');
  assert.equal(await inApp(laptop, pair, { pc: server.pc, key: KEY }), 'ok');
  assert.equal(await inApp(laptop, 'app => app.store.workouts.length'), 1);
  assert.deepEqual([phone.problems, laptop.problems], [[], []], 'no console errors, so the content policy allows all of this');
  await phone.context().close();
  await laptop.context().close();
});

test('old data arrives through the import link, and hostile text stays text', async () => {
  const old = await openPhone(browser, server.url);
  await old.evaluate(entries => { localStorage.clear(); for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); }, JSON.parse(fixture('v1-storage.json')));
  await old.evaluate(() => new Promise(done => { const r = indexedDB.deleteDatabase('poco3'); r.onsuccess = r.onerror = done; }));
  await old.reload();
  const link = await old.evaluate(async () => {
    const { store } = await (await import('./js/main.js')).ready;
    return (await import('./js/sync.js')).transferLink(store, location.href);
  });
  const fresh = await openPhone(browser, link);
  const result = await inApp(fresh, `async app => {
    const before = app.store.workouts.length, { summary } = app.launch.backup;
    await app.store.importBackup(app.launch.backup);
    return [before, summary.sessions, app.store.workouts.length, location.hash];
  }`);
  assert.deepEqual(result, [0, 9, 9, '']);
  assert.equal(await inApp(fresh, 'async app => (await app.store.listSnapshots())[0].reason'), 'import');
  await old.context().close();
  await fresh.context().close();
});

test('an update waits for the workout to end, and other apps on the origin keep their caches', async () => {
  const page = await openPhone(browser, server.url);
  await offlineReady(page);
  await page.evaluate(() => Promise.all([caches.open('noodle-v3'), caches.open('poco-ancient'), caches.open('workout-tracker-v1')]));
  assert.equal(await inApp(page, 'app => app.updater.available'), false);
  await inApp(page, oneSet);
  appendFileSync(join(server.app, 'js/main.js'), "\nexport const marker = 'new version';\n");
  const waiting = await inApp(page, `async app => {
    await app.updater.check();
    if (!app.updater.available) await new Promise(done => app.updater.onChange(done));
    return [app.updater.available, app.updater.apply()];
  }`);
  assert.deepEqual(waiting, [true, false], 'refused during a workout');
  await inApp(page, 'app => app.store.finish()');
  await Promise.all([page.waitForNavigation(), inApp(page, 'app => app.updater.apply()').catch(() => {})]);
  assert.equal(await page.evaluate(async () => (await import('./js/main.js')).marker), 'new version');
  const names = await page.evaluate(() => caches.keys());
  assert.equal(names.length, 2);
  assert.ok(names.includes('noodle-v3') && !names.includes('poco-ancient'));
  assert.equal(await inApp(page, 'app => app.store.workouts.length'), 1);
  await page.context().close();
});

test('a reload during the rest shows the right time and rings once at the end', async () => {
  const page = await openPhone(browser, server.url);
  await inApp(page, oneSet);
  await inApp(page, '(app, W) => app.store.setActive(W.startRest(app.store.active, 4))');
  await rest(1200);
  await page.reload();
  const first = await inApp(page, `app => {
    window.rings = [];
    const play = navigator.vibrate;
    navigator.vibrate = pattern => { window.rings.push(pattern.length); return true; };
    return app.timer.state();
  }`);
  assert.deepEqual([first.mode, first.total, first.over], ['rest', 4, 0]);
  assert.ok(first.left >= 2 && first.left <= 3, `${first.left}`);
  await rest(4500);
  const last = await inApp(page, 'app => ({ ...app.timer.state(), rings: window.rings })');
  assert.deepEqual([last.left, last.rings], [0, [5]]);
  assert.ok(last.over >= 1);
  await inApp(page, 'app => app.timer.skip()');
  assert.equal((await inApp(page, 'app => app.timer.state()')).mode, 'idle');
  await page.context().close();
});

test('the service worker rings with the next set when no page is visible; extend and skip reach it', async () => {
  const page = await openPhone(browser, server.url, { permissions: ['notifications'] }), context = page.context();
  await offlineReady(page);
  const worker = context.serviceWorkers()[0];
  // Record notifications in the worker; headless Chromium does not show them.
  await worker.evaluate(() => {
    self.shown = [];
    ServiceWorkerRegistration.prototype.showNotification = async (title, options) => { self.shown.push({ title, late: Date.now() - options.timestamp, body: options.body, tag: options.tag }); };
  });
  const shown = () => worker.evaluate(() => self.shown);
  await inApp(page, oneSet);
  await inApp(page, '(app, W) => app.store.setActive(W.startRest(app.store.active, 1))');
  await rest(1500);
  assert.deepEqual(await shown(), [], 'a visible page rings itself');
  await inApp(page, '(app, W) => { app.store.setActive(W.startRest(app.store.active, 60)); app.timer.extend(-58); }');
  await rest(100);
  await page.goto('about:blank');
  await rest(2500);
  const [ring, ...more] = await shown();
  assert.deepEqual([more.length, ring.title, ring.tag], [0, 'الراحة خلصت', 'poco-rest']);
  assert.match(ring.body.replace(/[\u2066-\u2069]/g, ''), /^العقلة - قبضة علوية، الجولة التانية من 3: 6 تكرارات$/);
  assert.ok(ring.late < 500, `${ring.late} ms late`);

  await page.goto(server.url);
  await inApp(page, '(app, W) => { app.store.setActive(W.startRest(app.store.active, 1)); app.timer.skip(); }');
  await page.goto('about:blank');
  await rest(1500);
  assert.equal((await shown()).length, 1, 'a skipped rest stays silent');
  await context.close();
});
