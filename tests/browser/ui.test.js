// The interface as he uses it: every step here is a real tap.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { inApp, launch, openPhone, serveApp } from './helpers.js';
import { fixture } from '../helpers.js';

let browser, server;
before(async () => { [browser, server] = [await launch(), await serveApp()]; });
after(async () => { await browser.close(); await server.close(); });

const GUARD = 480; // the app ignores a second tap on a button that has just appeared
const settle = (page, ms = GUARD) => page.waitForTimeout(ms);
const tap = (page, name) => page.getByRole('button', { name }).first().click();
const plain = text => text.replace(/[\u2066-\u2069]/g, '');
const START = 'امشي على البرنامج ده', DONE = 'تمت الجولة', SKIP = 'ابدأ دلوقتي', FINISH = 'احفظ وانهي التمرين', BACK = 'اقفل';

async function open(options) {
  const page = await openPhone(browser, server.url, options);
  await tap(page, START);
  await settle(page, 300);
  return page;
}
const reload = async page => { await page.reload(); await page.waitForSelector('.tabbar'); await settle(page); };
const savedSets = page => inApp(page, 'app => app.store.active?.items.reduce((n, it) => n + it.sets.length, 0) ?? null');

/** Finish the current set with the one main button, whatever the exercise. */
async function oneSet(page) {
  const skip = page.getByRole('button', { name: SKIP });
  if (await skip.isVisible()) { await skip.click(); await settle(page); }
  const done = page.getByRole('button', { name: DONE }), timed = page.getByRole('button', { name: 'سجّلها من غير مؤقت' });
  await done.or(timed).first().click();
  await settle(page);
}

/** Made-up training, ending two days ago. The day follows the rotation, so 6n + 1 workouts make today a training day. */
const seed = (page, count) => inApp(page, `async (app, W, count) => {
  const { store } = app, m = await import('./js/model.js'), days = store.program.days.filter(d => d.items.length), sessions = [];
  for (let i = 0; i < count; i++) {
    const day = days[i % days.length], date = m.addDays(store.today, -2 - (count - 1 - i) * 2), start = new Date(date + 'T18:00:00').getTime();
    sessions.push({ id: 'seed' + i, u: start, start, end: start + 36e5, date, dayId: day.id, dayName: day.name, dayKind: day.kind, bw: 78, note: '', items: day.items.map((it, k) => {
      const { kind } = store.exercise(it.exId), timed = kind === 'time' || kind === 'cardio';
      return { id: 'i' + k, exId: it.exId, note: '', group: null, goal: it, sets: Array.from({ length: it.sets }, (_, n) => ({ id: 's' + n, kg: kind === 'body' && i > count / 2 ? 5 : null, reps: timed ? null : 6 + (i + n) % 4, sec: timed ? it.min : null, at: start + n * 1e5 })) };
    }) });
  }
  await store.applyRemote({ sessions });
}`, count);

test('airplane mode: cold start, 14 sets with one tap each, finish, and it is all in the history', async () => {
  const page = await openPhone(browser, server.url), context = page.context();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    while (!navigator.serviceWorker.controller) await new Promise(r => setTimeout(r, 20));
  });
  await server.stop();
  await page.close();
  const phone = await context.newPage(), problems = [];
  phone.on('pageerror', e => problems.push(e.message));
  await phone.goto(server.url);
  await tap(phone, START);
  await settle(phone, 300);
  await tap(phone, 'ابدأ التمرين');
  await settle(phone);
  for (let i = 0; i < 14; i++) {
    await oneSet(phone);
    assert.equal(await savedSets(phone), i + 1);
  }
  await tap(phone, FINISH);
  await phone.getByText('عاش! خلّصت').waitFor();
  await settle(phone);
  await tap(phone, 'تمام');
  await settle(phone);
  await tap(phone, 'السجل');
  assert.match(plain(await phone.locator('.session-row').innerText()), /تمرين أ\s+14 جولة/);
  assert.deepEqual(problems, []);
  await server.start();
  await context.close();
});

test('reloading at any point loses nothing and comes back to the same place, rest included', async () => {
  const page = await open();
  await tap(page, 'ابدأ التمرين');
  await settle(page);
  await page.getByRole('button', { name: 'زوّد التكرارات' }).click();
  const number = () => page.locator('.value-number').last().innerText();
  const typed = await number();
  await reload(page);
  assert.equal(await number(), typed, 'a value that was only stepped is kept');
  await tap(page, DONE);
  await settle(page, 1500);
  const seconds = async () => { const [m, s] = (await page.locator('.ring-number').innerText()).split(':').map(Number); return m * 60 + s; };
  const before = await seconds(), at = Date.now();
  await reload(page);
  const passed = (Date.now() - at) / 1000, now = await seconds();
  assert.ok(Math.abs(before - passed - now) <= 1.5, `${before} s left, ${passed} s later ${now}`);
  assert.equal(await savedSets(page), 1);
  await page.locator('.effort .chip').nth(1).click();
  await reload(page);
  assert.equal(await inApp(page, 'app => app.store.active.items[0].sets[0].rir'), 1);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

for (const [from, to, date] of [['2026-12-21T23:50:00', '2026-12-22T00:30:00', '2026-12-21'], ['2026-12-22T02:50:00', '2026-12-22T03:05:00', '2026-12-22']]) {
  test(`a workout from ${from.slice(11, 16)} to ${to.slice(11, 16)} is one workout, dated by its start`, async () => {
    const context = await browser.newContext({ viewport: { width: 393, height: 786 }, isMobile: true, hasTouch: true, locale: 'ar-EG', timezoneId: 'Asia/Riyadh' });
    const page = await context.newPage();
    const zone = '+03:00';
    await page.clock.install({ time: new Date(from + zone) });
    await page.goto(server.url);
    await tap(page, START);
    await page.clock.runFor(1000);
    await tap(page, 'ابدأ التمرين');
    await page.clock.runFor(1000);
    await tap(page, DONE);
    await page.clock.runFor(1000);
    await page.clock.setSystemTime(new Date(to + zone));
    await page.reload();
    await page.waitForSelector('.gym');
    await page.clock.runFor(1000);
    await tap(page, DONE);
    await page.clock.runFor(1000);
    await tap(page, 'إنهاء');
    await page.clock.runFor(1000);
    await tap(page, 'خلّص واحفظ كده');
    await page.clock.runFor(1000);
    const saved = await inApp(page, 'app => app.store.workouts.map(s => [s.date, s.dayId, s.items[0].sets.length, Math.round((s.end - s.start) / 6e4)])');
    assert.deepEqual(saved, [[date, 'monday', 2, from.includes('23:50') ? 40 : 15]]);
    await context.close();
  });
}

test('double taps: one set, one rest, one workout', async () => {
  const page = await open();
  await tap(page, 'ابدأ التمرين');
  await settle(page);
  const box = await page.getByRole('button', { name: DONE }).boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  assert.equal(await savedSets(page), 1);
  assert.equal(await page.locator('.gym').getAttribute('data-mode'), 'rest', 'the second tap did not skip the rest');
  await settle(page);
  for (let i = 0; i < 13; i++) await oneSet(page);
  const end = await page.getByRole('button', { name: FINISH }).boundingBox();
  await page.touchscreen.tap(end.x + 100, end.y + 30);
  await page.touchscreen.tap(end.x + 100, end.y + 30);
  await settle(page, 700);
  assert.equal(await inApp(page, 'app => app.store.workouts.length'), 1);
  assert.equal(await inApp(page, 'app => app.store.active'), null);
  await page.context().close();
});

test('undo: a set, a deleted set, a deleted workout and a skipped exercise all come back', async () => {
  const page = await open();
  await seed(page, 7);
  await tap(page, 'ابدأ التمرين');
  await settle(page);
  await tap(page, DONE);
  await settle(page);
  await tap(page, 'تراجع');
  await settle(page);
  assert.equal(await savedSets(page), 0);
  await tap(page, 'تخطّي');
  await settle(page);
  await tap(page, 'تراجع');
  assert.equal(await inApp(page, 'app => app.store.active.items[0].skipped'), false);
  await settle(page);
  await page.getByRole('button', { name: 'ارجع للرئيسية' }).click();
  await settle(page);
  await tap(page, 'السجل');
  await page.locator('.session-row').first().click();
  await settle(page);
  const count = () => inApp(page, 'app => app.store.workouts[0].items.flatMap(it => it.sets).length');
  const all = await count();
  await page.locator('.page .set-done').first().click();
  await settle(page);
  await tap(page, 'امسح الجولة');
  await settle(page);
  assert.equal(await count(), all - 1);
  await tap(page, 'تراجع');
  assert.equal(await count(), all);
  await tap(page, 'خيارات التمرينة');
  await settle(page);
  await tap(page, 'امسح التمرينة');
  await settle(page);
  assert.equal(await inApp(page, 'app => app.store.workouts.length'), 6);
  await tap(page, 'تراجع');
  assert.equal(await inApp(page, 'app => app.store.workouts.length'), 7);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test('the back button closes the sheet, then the page, then the workout screen, and keeps the workout', async () => {
  const page = await open();
  await tap(page, 'ابدأ التمرين');
  await settle(page);
  await tap(page, 'المزيد');
  await settle(page);
  await tap(page, 'تاريخ التمرين وأرقامه'); // closes the sheet and opens a page in the same tap
  await settle(page);
  await tap(page, 'الوحدة ومقدار الزيادة');
  await settle(page);
  const layers = () => page.evaluate(() => ['.sheet', '.page', '.gym'].filter(s => document.querySelector(`${s}:not([inert]), ${s}:has(~ .sheet)`)));
  const state = async () => { await settle(page); return [await page.locator('.sheet').count(), await page.locator('.page').count(), await page.locator('.gym').count()]; };
  assert.deepEqual(await state(), [1, 1, 1], `${await layers()}`);
  await page.goBack();
  assert.deepEqual(await state(), [0, 1, 1]);
  await page.goBack();
  assert.deepEqual(await state(), [0, 0, 1]);
  await page.goBack();
  assert.deepEqual(await state(), [0, 0, 0]);
  assert.equal(new URL(page.url()).href, server.url, 'still in the app');
  assert.notEqual(await savedSets(page), null);
  await tap(page, 'أكمل التمرين');
  assert.deepEqual(await state(), [0, 0, 1]);
  await page.context().close();
});

test('a full disk: the workout screen says so, and the sets survive a reload', async () => {
  const page = await open();
  await tap(page, 'ابدأ التمرين');
  await settle(page);
  await page.evaluate(() => { for (const size of [100000, 100]) try { for (let i = 0; ; i++) localStorage.setItem(`other${size}-${i}`, 'x'.repeat(size)); } catch { /* full */ } });
  await oneSet(page);
  await oneSet(page);
  await oneSet(page);
  await tap(page, SKIP);
  await page.getByText('آخر تغيير لسه ما اتحفظش').first().waitFor();
  await reload(page);
  assert.equal(await savedSets(page), 3);
  await page.context().close();
});

test('own number pad: decimals, no system keyboard, and typing is saved key by key', async () => {
  const page = await open();
  await inApp(page, `(app, W) => {
    app.store.start(null);
    app.store.setActive(W.addExercise(app.store.active, 'bench-press', app.store.context()));
  }`);
  await tap(page, 'أكمل التمرين');
  await settle(page);
  await tap(page, DONE); // the first time, the app asks for the weight
  await settle(page);
  const press = async keys => { for (const key of keys) await page.locator('.pad-key').filter({ hasText: new RegExp(`^${key === '.' ? '\\.' : key}$`) }).click(); };
  await press('62.5');
  assert.equal(await page.evaluate(() => document.activeElement.matches('input, textarea')), false);
  assert.equal(await inApp(page, 'app => app.store.active.draft.kg'), 62.5);
  await tap(page, 'سجّل الجولة');
  await settle(page);
  assert.deepEqual(await inApp(page, 'app => app.store.active.items[0].sets.map(s => [s.kg, s.reps])'), [[62.5, 6]]);
  await tap(page, SKIP);
  await settle(page);
  await tap(page, 'الأقراص');
  await settle(page);
  assert.match(plain(await page.locator('.plates-text').innerText()), /كل ناحية: 20 \+ 1\.25/);
  await page.getByRole('button', { name: 'عملتها' }).first().click();
  await page.getByRole('button', { name: BACK }).click();
  await settle(page);
  assert.deepEqual(await inApp(page, 'app => app.store.active.items[0].sets.map(s => s.tag)'), [null, 'warm']);
  await page.context().close();
});

test('the undo message never covers the number pad', async () => {
  const page = await open();
  await tap(page, 'ابدأ التمرين');
  await settle(page);
  await tap(page, 'تخطّي');
  await settle(page);
  await page.locator('.value').first().click();
  await settle(page);
  assert.ok(await page.locator('.toast').isVisible());
  for (const key of await page.locator('.pad-key:enabled').all()) await key.click({ trial: true, timeout: 1000 });
  await page.context().close();
});

test('today-only changes: swap, superset and reorder leave the program alone', async () => {
  const page = await open(), program = () => inApp(page, 'app => JSON.stringify(app.store.program)'), before = await program();
  const names = () => inApp(page, 'app => app.store.active.items.map(it => it.exId)');
  await tap(page, 'ابدأ التمرين');
  await settle(page);
  await tap(page, 'بدّل');
  await settle(page);
  await page.getByRole('button', { name: /سحب أمامي واسع/ }).first().click();
  await settle(page);
  assert.equal((await names())[0], 'lat-pulldown');
  await tap(page, 'المزيد');
  await settle(page);
  await tap(page, 'اعمله سوبر سيت');
  await settle(page);
  await page.locator('.sheet').getByRole('button', { name: /تمرين الضغط/ }).click();
  await settle(page);
  assert.match(await page.locator('.ex-tag').innerText(), /سوبر سيت مع تمرين الضغط/);
  await page.locator('.gym-list').click();
  await settle(page);
  const grip = await page.locator('.sheet .grip').nth(4).boundingBox();
  await page.mouse.move(grip.x + 20, grip.y + 20);
  await page.mouse.down();
  await page.mouse.move(grip.x + 20, grip.y - 90, { steps: 6 });
  await page.mouse.move(grip.x + 20, grip.y - 130, { steps: 6 });
  await page.mouse.up();
  await settle(page);
  assert.deepEqual(await names(), ['lat-pulldown', 'push-up', 'farmer-carry', 'dip', 'chin-up']);
  assert.equal(await program(), before);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test('timed work: the timer counts, and its seconds become the set', async () => {
  const page = await open();
  await inApp(page, '(app, W) => { app.store.start("monday"); app.store.setActive(W.goTo(app.store.active, 4)); }');
  await tap(page, 'أكمل التمرين');
  await settle(page);
  await tap(page, 'ابدأ المؤقت');
  await settle(page, 7300); // five seconds to pick up the weights, then about two of work
  await tap(page, 'خلّصت');
  await settle(page);
  const [sec] = await inApp(page, 'app => app.store.active.items[4].sets.map(s => s.sec)');
  assert.ok(sec >= 1 && sec <= 4, `${sec}`);
  await page.context().close();
});

test('pressing "إنهاء" while the timer runs keeps the walk', async () => {
  const page = await open();
  await inApp(page, `(app, W) => {
    app.store.start(null);
    app.store.setActive(W.addExercise(app.store.active, 'walk', app.store.context()));
    app.store.setActive(W.startWork(app.store.active, app.store.active.items[0].id, 1200, { now: Date.now() - 900e3 }));
  }`);
  await tap(page, 'أكمل التمرين');
  await settle(page);
  await tap(page, 'إنهاء');
  await page.getByRole('heading', { name: 'ملخص التمرين' }).waitFor();
  assert.equal(await inApp(page, 'app => Math.round(app.store.workouts[0].items[0].sets[0].sec / 60)'), 15);
  await page.context().close();
});

test('the program editor saves at once, and one tap brings the old program back', async () => {
  const page = await open(), days = () => inApp(page, 'app => app.store.program.days.map(d => [d.name, d.items.length])'), before = await days();
  await tap(page, 'عدّل البرنامج');
  await settle(page);
  await page.locator('.program .sort-main').first().click();
  await settle(page);
  await page.locator('.day-editor .sort-main').first().click();
  await settle(page);
  const sheet = page.locator('.sheet'), first = () => inApp(page, 'app => app.store.program.days[0].items[0]');
  for (let i = 0; i < 5; i++) await sheet.getByRole('button', { name: 'زوّد أقل تكرارات' }).click();
  assert.deepEqual(await first().then(it => [it.min, it.max]), [11, 11], 'the lower bound pushes the upper one');
  await sheet.getByRole('button', { name: 'شيله من اليوم' }).click();
  await settle(page);
  assert.equal((await days())[0][1], 4);
  await tap(page, 'أضف تمرين');
  await settle(page);
  await page.getByPlaceholder('دوّر بالعربي').fill('لاترال <b>x</b>');
  await tap(page, 'أضف "لاترال <b>x</b>"');
  await settle(page);
  await tap(page, 'أضف التمرين');
  await settle(page);
  await page.getByRole('button', { name: BACK }).last().click();
  await settle(page);
  assert.ok(await page.getByText('لاترال <b>x</b>').isVisible(), 'text stays text');
  await page.goBack();
  await settle(page);
  await tap(page, 'ارجع زي ما كان');
  assert.deepEqual(await days(), before);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test('import: a broken file changes nothing, v1 data is previewed first and then added', async () => {
  const page = await open();
  await tap(page, 'الإعدادات');
  const choose = async buffer => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tap(page, 'استورد نسخة')]);
    await chooser.setFiles({ name: 'backup.txt', mimeType: 'text/plain', buffer: Buffer.from(buffer) });
    await page.locator('.sheet').waitFor();
    await settle(page);
  };
  for (const bad of ['{}', '[]', '{"plan":{}}', '<img src=x onerror=alert(1)>']) {
    await choose(bad);
    assert.ok(await page.getByText('الملف ما اتفتحش').isVisible(), bad);
    await page.goBack();
    await settle(page);
  }
  await choose(fixture('v1-progress.json'));
  assert.equal(await inApp(page, 'app => app.store.workouts.length'), 0, 'nothing is added before he agrees');
  await tap(page, 'أضفها');
  await page.waitForFunction(async () => (await (await import('./js/main.js')).ready).store.workouts.length > 0);
  await reload(page);
  await tap(page, 'السجل');
  assert.ok(await page.locator('.session-row').count() > 0);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

test('first start with v1 data: it says what was moved and keeps his program', async () => {
  const page = await openPhone(browser, server.url);
  await page.evaluate(entries => { localStorage.clear(); for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v); }, JSON.parse(fixture('v1-storage.json')));
  await page.evaluate(() => new Promise(done => { const r = indexedDB.deleteDatabase('poco3'); r.onsuccess = r.onerror = done; }));
  await page.reload();
  await page.getByText('كل تمارينك معاك').waitFor();
  assert.match(plain(await page.locator('.welcome .notice').innerText()), /اتنقل 9 تمرينات/);
  await tap(page, START);
  await settle(page);
  await reload(page);
  assert.equal(await page.locator('.welcome').count(), 0, 'shown once only');
  await page.context().close();
});

/** Open every screen and state in turn and call check(name) on each. */
async function tour(page, check) {
  const step = async (name, action) => { await action?.(); await settle(page); await check(name); };
  const back = async () => { await page.goBack(); await settle(page); };
  await step('home');
  await step('choose a day', () => tap(page, 'اختر يوم تاني')); await back();
  await step('program', () => tap(page, 'عدّل البرنامج'));
  await step('day', () => page.locator('.program .sort-main').first().click());
  await step('item', () => page.locator('.day-editor .sort-main').first().click()); await back(); await back(); await back();
  await step('history', () => tap(page, 'السجل'));
  await step('workout', () => page.locator('.session-row').first().click());
  await step('edit set', () => page.locator('.page .set-done').first().click()); await back(); await back();
  await step('progress', () => tap(page, 'التقدم'));
  await step('exercise', () => page.locator('.view:not([hidden]) .list .row').first().click()); await back();
  await step('settings', () => tap(page, 'الإعدادات'));
  for (const name of ['البار والأقراص', 'قواعد زيادة الوزن', 'اربط الكمبيوتر']) { await step(name, () => tap(page, name)); await back(); }
  await tap(page, 'التمرين');
  await step('gym', () => tap(page, 'ابدأ التمرين'));
  await step('warm-up', () => tap(page, 'الإحماء الأول')); await back();
  await step('number pad', () => page.locator('.value').first().click()); await back();
  for (const name of ['المزيد', 'بدّل', 'ملاحظة']) { await step(name, () => tap(page, name)); await back(); }
  await step('exercise list', () => page.locator('.gym-list').click()); await back();
  await step('record and rest', async () => {
    for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'زوّد التكرارات' }).click();
    await tap(page, DONE);
    await page.locator('.record').waitFor();
  });
  await step('ending early', () => tap(page, 'إنهاء')); await back();
  await inApp(page, '(app, W) => { app.timer.skip(); app.store.setActive(W.goTo(app.store.active, 4)); }');
  await step('timed set');
  await step('working', () => tap(page, 'ابدأ المؤقت'));
  await step('finished', async () => {
    await inApp(page, `(app, W) => {
      let a = { ...app.store.active, work: null };
      for (const it of a.items) while (!W.isItemDone(W.itemOf(a, it.id))) a = W.completeSet(a, it.id, W.prefill(a, it.id)).active;
      app.store.setActive(W.clearRest(a));
    }`);
  });
  await step('summary', () => tap(page, FINISH));
}

test('every button on every screen is at least 48 px', async () => {
  const page = await open(), small = new Set();
  await seed(page, 13);
  await tour(page, async name => {
    for (const found of await page.evaluate(() => [...document.querySelectorAll('button, input, textarea')]
      .filter(el => el.checkVisibility() && !el.closest('[inert]')).map(el => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 47.5 || box.height < 47.5)
      .map(({ el, box }) => `${el.className} "${el.textContent || el.ariaLabel}" ${Math.round(box.width)}x${Math.round(box.height)}`))) small.add(`${name}: ${found}`);
  });
  assert.deepEqual([...small], []);
  assert.deepEqual(page.problems, []);
  await page.context().close();
});

for (const [width, scale, digits] of [[360, 100, 'arab'], [360, 130, 'latn'], [393, 130, 'latn']]) {
  test(`nothing sticks out at ${width} px with ${scale}% text`, async () => {
    const page = await open({ viewport: { width, height: 740 } }), wide = new Set();
    await seed(page, 13);
    await inApp(page, `app => app.store.saveSettings({ digits: '${digits}' })`);
    await page.evaluate(size => { document.documentElement.style.fontSize = `${size}%`; }, scale);
    await tour(page, async name => {
      for (const found of await page.evaluate(() => [...document.querySelectorAll('#app *')]
        .filter(el => el.checkVisibility() && !el.closest('[inert], .scroller, svg, .sr'))
        .filter(el => { const box = el.getBoundingClientRect(); return box.width && (box.left < -0.5 || box.right > innerWidth + 0.5); })
        .map(el => `${el.className || el.tagName} "${el.textContent.slice(0, 40)}"`))) wide.add(`${name}: ${found}`);
      for (const found of await page.evaluate(() => [...document.querySelectorAll('.row, .stepper, .notice, .labelled, .field')]
        .filter(el => el.checkVisibility() && !el.closest('[inert]') && el.scrollHeight > el.clientHeight + 1)
        .map(el => `${el.className} "${el.textContent.slice(0, 40)}" runs into the next line`))) wide.add(`${name}: ${found}`);
      for (const found of await page.evaluate(() => [...document.querySelectorAll('button, .row-title, .stat-value, .set span')]
        .filter(el => el.checkVisibility() && !el.closest('[inert]') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
        .map(el => `${el.className} "${el.textContent.slice(0, 40)}" ${el.scrollWidth} in ${el.clientWidth}`))) wide.add(`${name}: ${found}`);
    });
    assert.deepEqual([...wide], []);
    await page.context().close();
  });
}

test('420 workouts: every screen costs under 100 ms of processor time on a phone four times slower', async () => {
  const page = await open(), client = await page.context().newCDPSession(page), slow = [];
  await seed(page, 421);
  await reload(page);
  // Thread time leaves out waiting for other programs, so a busy test machine does not matter.
  await client.send('Performance.enable', { timeDomain: 'threadTicks' });
  await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const spent = async () => (await client.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value * 1000;
  const cost = async (name, selector, index = 0) => {
    const start = await spent();
    await page.evaluate(([css, i]) => new Promise(done => {
      [...document.querySelectorAll(css)].filter(el => el.checkVisibility() && !el.closest('[inert]'))[i].click();
      requestAnimationFrame(() => { const { port1, port2 } = new MessageChannel(); port1.onmessage = done; port2.postMessage(0); });
    }), [selector, index]);
    const ms = await spent() - start;
    if (ms > 100) slow.push(`${name}: ${Math.round(ms)} ms`);
    await settle(page);
  };
  await cost('history', '[data-tab=history]');
  await cost('month before', '.month-bar .icon-btn');
  await cost('workout', '.session-row');
  await cost('back', '.page .icon-btn');
  await cost('progress', '[data-tab=progress]');
  await cost('exercise', '.view .list .row');
  await cost('older times', '.page .text-btn');
  await cost('back', '.page .icon-btn');
  await cost('settings', '[data-tab=settings]');
  await cost('home', '[data-tab=home]');
  await cost('program', '.view-actions .icon-btn');
  await cost('back', '.page .icon-btn');
  await cost('gym', '.view-footer .huge');
  await cost('plus', '.value-btn', 1);
  await cost('number pad', '.value');
  await cost('close', '.sheet .icon-btn');
  await cost('set done', '.complete');
  await cost('skip rest', '.panel .huge');
  await cost('swap', '.tool');
  assert.deepEqual(slow, []);
  await page.context().close();
});
