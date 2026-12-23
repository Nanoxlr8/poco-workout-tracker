// الإعدادات: alerts, display, training rules, data and the app itself.
import { button, fill, h } from './dom.js';
import { createView } from './view.js';
import { openSheet, toast } from './sheet.js';
import { chips, row, section, stepper, toggle } from './parts.js';
import { chooseBackup, confirmClear, openPairing, openSnapshots, saveBackup, saveCsv, savedLine, shareBackup } from './data.js';
import { canInstall, install } from './home.js';
import { app } from './app-state.js';
import { WORDS, clock, count, isolate, num, unitName } from '../format.js';
import { DEFAULT_SETTINGS } from '../model.js';
import { plannedPerWeek } from '../progress.js';
import { alertStatus, requestAlerts } from '../timer.js';

const set = patch => app.store.saveSettings(patch);
const DAYS = ['الأحد', 'الاثنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];

export function settingsView() {
  const choice = (label, key, options, cls = 'even') => h('div', { class: 'labelled' }, h('span', {}, label),
    chips({ label, class: cls, value: app.store.settings[key], options, onpick: value => set({ [key]: value }) }));
  return createView({
    title: 'الإعدادات', className: 'settings', keys: ['settings', 'sync', 'meta', 'program', 'sessions'],
    body() {
      const { settings, program, workouts } = app.store, { wakeLock, sync, updater } = app;
      const onOff = (key, title, detail, name) => toggle({ icon: name, title, detail, on: settings[key], onchange: on => set({ [key]: on }) });
      return [
        section('وقت التمرين', h('div', { class: 'card list' },
          alertRow(),
          row({ icon: 'timer', title: 'جرّب التنبيه والشاشة مقفولة', detail: 'اختبار دقيقة ونص، اعمله مرة قبل أول تمرين', onclick: openAlertTest }),
          onOff('sound', 'الصوت', null, 'sound'), onOff('vibrate', 'الاهتزاز', null, 'vibrate'),
          onOff('keepAwake', 'الشاشة تفضل منورة', wakeLock.state === 'refused' ? 'الموبايل رافض دلوقتي، غالباً عشان توفير البطارية' : 'طول ما التمرين شغال', 'sun'),
          onOff('keepAlive', 'وضع مضمون للتنبيه', 'لو التنبيه بيتأخر والشاشة مقفولة. بيستهلك بطارية أكتر', 'shield'))),
        section('العرض', h('div', { class: 'card pad' },
          choice('الوحدة للوزن', 'unit', [['kg', 'كيلو'], ['lb', 'رطل']]),
          h('p', { class: 'hint' }, 'لوزن جسمك والتمارين الجديدة. وحدة كل تمرين بتتغير من صفحته.'),
          choice('الأرقام', 'digits', [['latn', '123'], ['arab', '١٢٣']]),
          choice('أول يوم في الأسبوع', 'weekStart', [[-1, 'تلقائي'], ...[6, 0, 1, 2, 3, 4, 5].map(d => [d, DAYS[d]])], 'scroller'))),
        section('التدريب', h('div', { class: 'card list' },
          stepper({
            label: 'هدف الأسبوع', detail: `تلقائي = ${num(plannedPerWeek(program))} زي البرنامج`, value: settings.weeklyGoal, max: 7, onchange: weeklyGoal => set({ weeklyGoal }),
            format: n => n ? num(n) : 'تلقائي',
          }),
          row({ icon: 'plates', title: 'البار والأقراص', detail: 'اللي موجودة في الجيم بتاعك', onclick: openPlateSettings }),
          row({ icon: 'sliders', title: 'قواعد زيادة الوزن', detail: 'إمتى نقترح تزود أو تقلل', onclick: openRules }))),
        section('بياناتك', h('div', { class: 'card list' },
          h('div', { class: 'row data-line' }, h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, workouts.length ? count(workouts.length, WORDS.workout) : 'لسه مفيش تمارين'), h('span', { class: 'row-detail' }, savedLine()))),
          row({ icon: 'laptop', title: sync.status.pc ? 'الكمبيوتر مربوط' : 'اربط الكمبيوتر', detail: sync.status.pc ? sync.status.text : 'نسخة تانية تلقائي في البيت', onclick: openPairing }),
          row({ icon: 'share', title: 'ابعت نسخة احتياطية', detail: 'لدرايف أو تليجرام أو أي مكان', onclick: shareBackup }),
          row({ icon: 'download', title: 'نزّل نسخة على الموبايل', onclick: saveBackup }),
          row({ icon: 'upload', title: 'استورد نسخة', detail: 'من ملف، حتى لو من النسخة القديمة', onclick: chooseBackup }),
          row({ icon: 'list', title: 'نزّل جدول للإكسل', onclick: saveCsv }),
          row({ icon: 'undo', title: 'نسخ التطبيق التلقائية', onclick: openSnapshots }),
          workouts.length > 0 && row({ icon: 'trash', class: 'danger', title: 'امسح السجل كله', onclick: confirmClear }))),
        section('التطبيق', h('div', { class: 'card list' },
          canInstall() && row({ icon: 'phone', title: 'ثبّت التطبيق', detail: 'يفتح من الشاشة الرئيسية', onclick: install }),
          updater.supported
            ? navigator.serviceWorker.controller ? row({ icon: 'check', title: 'جاهز يشتغل من غير نت' }) : row({ icon: 'download', title: 'بيجهّز نفسه للشغل من غير نت' })
            : row({ icon: 'info', title: 'محتاج نت أو الكمبيوتر', detail: 'افتح التطبيق من عنوان https عشان يشتغل في الجيم' }),
          updater.supported && (updater.available
            ? row({ icon: 'download', title: 'فيه تحديث جاهز', detail: app.store.active ? 'هيتاح بعد ما تخلص التمرين' : 'دوس عشان يتركّب', onclick: () => { if (!updater.apply()) toast('خلّص التمرين الأول', { icon: 'info' }); } })
            : row({ icon: 'sync', title: 'دوّر على تحديث', onclick: checkUpdate })))),
      ];
    },
  });
}

async function checkUpdate() {
  if (!navigator.onLine) { toast('محتاج نت عشان ندوّر', { icon: 'info' }); return; }
  toast('بندوّر على تحديث', { icon: 'sync' });
  await app.updater.check();
  setTimeout(() => { if (!app.updater.available) toast('عندك آخر نسخة'); }, 2500);
}

// ---------- alerts ----------

function alertRow() {
  const { supported, permission } = alertStatus(), ask = async () => { await requestAlerts(); set({ offerAlerts: false }); };
  if (!supported) return row({ icon: 'bell', title: 'تنبيه الشاشة المقفولة مش متاح هنا', detail: 'بيشتغل لما تفتح التطبيق من عنوان https' });
  if (permission === 'granted') return row({ icon: 'bell', title: 'تنبيه نهاية الراحة شغال', detail: 'هيرن والشاشة مقفولة أو وانت في تطبيق تاني' });
  if (permission === 'denied') return row({ icon: 'bell', title: 'التنبيه مقفول من الموبايل', detail: 'افتح إعدادات الموبايل، التطبيقات، تماريني، الإشعارات، واسمح بيها' });
  return row({ icon: 'bell', title: 'فعّل تنبيه نهاية الراحة', detail: 'عشان يرن والشاشة مقفولة', onclick: ask });
}

const phoneSteps = () => h('ol', { class: 'steps' },
  h('li', {}, 'اضغط ضغطة طويلة على أيقونة التطبيق (أو كروم) وافتح "معلومات التطبيق".'),
  h('li', {}, 'من "توفير البطارية" اختار "بدون قيود".'),
  h('li', {}, 'شغّل "التشغيل التلقائي".'),
  h('li', {}, 'من "الإشعارات" اسمح بالصوت وبالظهور على شاشة القفل.'),
  h('li', {}, 'ارجع هنا وجرّب تاني. لو لسه، شغّل "وضع مضمون للتنبيه".'));

/** Lock the phone for 90 seconds and see whether it rings; if not, show the phone settings to change. */
function openAlertTest() {
  if (app.store.active) { toast('خلّص التمرين الأول وبعدين جرّب', { icon: 'info' }); return; }
  let phase = 'start', stop = null;
  const left = h('bdi', { class: 'test-left' });
  const go = to => { phase = to; sheet.refresh(); };
  const start = async () => {
    if (alertStatus().permission === 'default') await requestAlerts();
    if (alertStatus().supported && alertStatus().permission !== 'granted') { go('failed'); return; }
    app.timer.test();
    go('running');
    stop = app.timer.onTick(state => {
      if (state.mode === 'test') left.textContent = clock(state.left);
      else if (phase === 'running') { stop?.(); go('ask'); }
    });
  };
  const bodies = {
    start: () => h('p', { class: 'ask-text' }, 'دوس ابدأ، اقفل الشاشة، واستنى دقيقة ونص. المفروض الموبايل يرن ويهتز لوحده.'),
    running: () => [left, h('p', { class: 'ask-text center' }, 'اقفل الشاشة دلوقتي.')],
    ask: () => h('p', { class: 'ask-text' }, 'رن أو اهتز في ميعاده وانت قافل الشاشة؟'),
    failed: () => [h('p', { class: 'ask-text' }, 'شاومي بيقفل التطبيقات في الخلفية عشان البطارية. الخطوات دي بتتعمل مرة واحدة:'), phoneSteps()],
    good: () => h('p', { class: 'ask-text' }, 'تمام، كده تقدر تقفل الشاشة بين الجولات وانت مطمن.'),
  };
  const feet = {
    start: () => button({ class: 'big accent', text: 'ابدأ الاختبار', onclick: start }),
    running: () => button({ class: 'big quiet', text: 'وقّف الاختبار', onclick: () => sheet.close() }),
    ask: () => [button({ class: 'big accent', text: 'أيوه، رن', onclick: () => go('good') }), button({ class: 'big quiet', text: 'لأ، أو اتأخر', onclick: () => go('failed') })],
    failed: () => button({ class: 'big accent', text: 'جرّب تاني', onclick: start }),
    good: () => button({ class: 'big accent', text: 'تمام', onclick: () => sheet.close() }),
  };
  const sheet = openSheet({
    title: 'اختبار التنبيه', body: () => bodies[phase](), footer: () => feet[phase](),
    onClose() { const running = phase === 'running'; phase = 'closed'; stop?.(); if (running) app.timer.cancelTest(); },
  });
}

// ---------- plates and rules ----------

const ALL_PLATES = { kg: [25, 20, 15, 10, 5, 2.5, 2, 1.25, 1, 0.5], lb: [55, 45, 35, 25, 10, 5, 2.5, 1.25] };

function openPlateSettings() {
  let { unit } = app.store.settings;
  openSheet({
    title: 'البار والأقراص',
    body(sheet) {
      const { bar, list } = app.store.settings.plates[unit], save = patch => set({ plates: { [unit]: { ...app.store.settings.plates[unit], ...patch } } });
      const box = h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'الأقراص الموجودة' });
      const draw = have => fill(box, ALL_PLATES[unit].map(plate => button({
        class: 'chip', text: num(plate), 'aria-pressed': have.includes(plate),
        onclick() {
          const next = have.includes(plate) ? have.filter(p => p !== plate) : [...have, plate];
          if (!next.length) { toast('لازم قرص واحد على الأقل', { icon: 'info' }); return; }
          save({ list: next });
          draw(next);
        },
      })));
      draw(list);
      return [
        chips({ label: 'الوحدة', class: 'even', value: unit, options: [['kg', 'كيلو'], ['lb', 'رطل']], onpick: next => { unit = next; sheet.refresh(); } }),
        stepper({ label: 'وزن البار', value: bar, min: unit === 'kg' ? 5 : 10, max: unit === 'kg' ? 30 : 65, step: unit === 'kg' ? 2.5 : 5, format: v => isolate(`${num(v)} ${unitName(unit)}`), onchange: value => save({ bar: value }) }),
        h('div', { class: 'labelled' }, h('span', {}, 'الأقراص الموجودة'), box),
      ];
    },
    footer: sheet => button({ class: 'big accent', text: 'تمام', onclick: () => sheet.close() }),
  });
}

function openRules() {
  openSheet({
    title: 'قواعد زيادة الوزن',
    body(sheet) {
      const { rules } = app.store.settings, rule = (key, label, detail, options) => stepper({ label, detail, value: rules[key], onchange: value => set({ rules: { [key]: value } }), ...options });
      return [
        rule('confirm', 'زوّد بعد كام مرة كاملة', 'كل الجولات على أعلى تكرار', { min: 1, max: 4 }),
        rule('minRir', 'أقل احتياطي عشان نزوّد', 'لو سجّلت كان فاضل كام تكرار', { max: 4 }),
        rule('bodyFirstLoad', 'أول وزن إضافي لوزن الجسم', 'عقلة ومتوازي وضغط', { min: 0.5, max: 20, step: 0.5, format: v => `${num(v)} كجم` }),
        rule('holdStep', 'زيادة التمارين بالوقت', null, { min: 1, max: 30, format: v => `${num(v)} ث` }),
        rule('lowRuns', 'قلّل بعد كام مرة ضعيفة', 'أول جولة أقل من أقل تكرار', { min: 1, max: 5 }),
        rule('gapDays', 'ارجع أخف بعد غياب', null, { min: 7, max: 60, format: n => count(n, WORDS.day) }),
        rule('reducePct', 'مقدار التخفيف', null, { min: 5, max: 30, step: 5, format: v => `${num(v)}%` }),
        button({ class: 'text-btn', icon: 'undo', text: 'رجّع القيم الأصلية', onclick: () => { set({ rules: DEFAULT_SETTINGS.rules }); sheet.refresh(); } }),
      ];
    },
    footer: sheet => button({ class: 'big accent', text: 'تمام', onclick: () => sheet.close() }),
  });
}
