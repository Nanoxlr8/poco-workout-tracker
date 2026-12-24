// التقدم: consistency, muscles, body weight, and a page for each exercise.
import { button, h, icon } from './dom.js';
import { createView, openPage } from './view.js';
import { openSheet, toast } from './sheet.js';
import { bodyField, chips, empty, row, section, stat, volumeText, weightNumber } from './parts.js';
import { openKeypad } from './keypad.js';
import { editExercise } from './editors.js';
import { lineChart, muscleBars, sparkline, weekBlocks } from './charts.js';
import { openSession } from './summary.js';
import { app } from './app-state.js';
import { MUSCLES } from '../library.js';
import { WORDS, count, dateText, duration, isolate, num, performanceText, unitName, weight } from '../format.js';
import { addDays } from '../model.js';
import { consistency, metricsFor, muscleSets, series, setE1rm } from '../progress.js';

const METRICS = { e1rm: 'أقصى تقديري', load: 'أعلى وزن', reps: 'أكتر تكرارات', volume: 'الحجم', sec: 'أطول مدة' };
const metricName = (ex, metric) => ex.kind === 'assist' && metric === 'load' ? 'أقل مساعدة' : METRICS[metric];
const RANGES = [[90, `${num(3)} شهور`], [365, 'سنة'], [0, 'الكل']];

export function progressView() {
  let all = false;
  const view = createView({
    title: 'التقدم', keys: ['sessions', 'body', 'settings', 'exercises', 'program'],
    body() {
      const { store } = app;
      if (!store.workouts.length) {
        return [empty('chart', 'أرقامك هتظهر هنا', 'بعد أول تمرينة هتشوف التزامك، وعضلاتك، وتطور كل تمرين.'), bodyCard()];
      }
      return [consistencyCard(), exerciseList(all, () => { all = true; view.refresh(); }), muscleCard(), bodyCard()];
    },
  });
  return view;
}

function consistencyCard() {
  const { store } = app;
  const c = consistency(store.sessions, { goal: store.weeklyGoal, first: store.weekFirst, today: store.today, weeks: 12 });
  return h('section', { class: 'card pad' },
    h('div', { class: 'streak' }, h('span', { class: 'streak-number' }, num(c.streak)),
      h('div', {}, h('h2', {}, streakText(c.streak)), h('p', {}, `الأسبوع ده: ${num(c.thisWeek)} من ${num(c.goal)}`))),
    weekBlocks(c));
}

const streakText = n => n === 0 ? 'كمّل أسبوع وابدأ سلسلتك' : n === 1 ? 'أسبوع كامل' : `${n === 2 ? 'أسبوعين' : n <= 10 ? 'أسابيع' : 'أسبوع'} ورا بعض`;

function exerciseList(all, showAll) {
  const { store } = app, list = [...store.index].map(([id, history]) => ({ ex: store.exercise(id), history })).filter(({ ex }) => !ex.fixed)
    .sort((a, b) => b.ex.main - a.ex.main || b.history.length - a.history.length);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 6);
  return section('التمارين', h('div', { class: 'card list' }, shown.map(({ ex, history }) => {
    const recent = history.slice(0, 20), metric = metricsFor(ex, recent)[0], points = metric ? series(ex, recent, metric) : [];
    return row({
      title: ex.ar, detail: points.length ? `${metricName(ex, metric)}: ${valueText(ex, metric)(points.at(-1).value)}` : null,
      end: [points.length > 0 && sparkline(points.map(p => p.value)), icon('forward', 18)], onclick: () => openExercise(ex.id),
    });
  })), list.length > shown.length && button({ class: 'text-btn', text: `كل التمارين (${num(list.length)})`, onclick: showAll }));
}

function muscleCard() {
  const { store } = app, weeks = muscleSets(store.sessions, { exercise: id => store.exercise(id), first: store.weekFirst, today: store.today, weeks: 5 });
  const [now, ...before] = weeks, items = Object.entries(MUSCLES).map(([id, name]) => ({
    name, value: now.muscles[id] ?? 0, usual: Math.round(before.reduce((n, w) => n + (w.muscles[id] ?? 0), 0) / before.length * 10) / 10,
  })).filter(i => i.value || i.usual).sort((a, b) => b.value - a.value || b.usual - a.usual);
  if (!items.length) return null;
  return section('جولات كل عضلة الأسبوع ده', h('div', { class: 'card pad' }, muscleBars(items),
    h('p', { class: 'hint key' }, h('i', { class: 'key-mark' }), 'العلامة هي متوسطك في آخر 4 أسابيع. العضلة المساعدة بتتحسب نص جولة.'.replace('4', num(4)))));
}

function logBodyweight(date) {
  const { store } = app, unit = store.settings.unit;
  openKeypad({
    title: date ? `وزنك ${dateText(date)}` : 'وزنك النهارده', fields: [bodyField(unit)], values: { kg: store.bodyLog.find(b => b.date === date)?.kg ?? store.bodyweight }, doneText: 'سجّل الوزن',
    ondone({ kg }) {
      if (kg === null) return;
      if (store.saveBodyweight(kg, date)) toast('اتسجل وزنك'); else toast('الرقم ده مش منطقي، راجعه', { icon: 'info' });
    },
  });
}

function bodyCard() {
  const { bodyLog, settings: { unit } } = app.store;
  const points = [...bodyLog].reverse().map(b => ({ date: b.date, value: b.kg }));
  return section('وزن الجسم', h('div', { class: 'card pad' },
    points.length ? lineChart({ points: points.map(p => ({ ...p, value: Number(unit === 'lb' ? p.value / 0.45359237 : p.value) })), label: 'وزن الجسم', height: 150, format: v => isolate(`${num(Math.round(v * 10) / 10)} ${unitName(unit)}`) })
      : h('p', { class: 'hint' }, 'سجّل وزنك مرة كل أسبوع. بيه بنحسب قوتك في العقلة والمتوازي والضغط.'),
    h('div', { class: 'pair' }, button({ class: 'big quiet', icon: 'plus', text: 'سجّل وزنك', onclick: () => logBodyweight() }),
      points.length > 0 && button({ class: 'big quiet', icon: 'list', text: 'القياسات', onclick: openBodyLog }))));
}

function openBodyLog() {
  const { store } = app, sheet = openSheet({
    title: 'وزن الجسم',
    body: () => store.bodyLog.map(b => h('div', { class: 'row' },
      h('button', { type: 'button', class: 'row-main plain', onclick: () => { sheet.close(); logBodyweight(b.date); } }, h('span', { class: 'row-title' }, isolate(`${weightNumber(b.kg, store.settings.unit)} ${unitName(store.settings.unit)}`)), h('span', { class: 'row-detail' }, dateText(b.date))),
      button({ class: 'icon-btn', icon: 'trash', label: `امسح قياس ${dateText(b.date)}`, onclick: () => { store.deleteBodyweight(b.date); sheet.refresh(); toast('اتمسح القياس', { undo: () => store.saveBodyweight(b.kg, b.date) }); } }))),
  });
}

const valueText = (ex, metric) => v => metric === 'reps' ? isolate(count(v, WORDS.rep)) : metric === 'sec' ? duration(v, ex.kind)
  : metric === 'volume' ? volumeText(v, ex.unit) : weight(v, ex.unit);

/** Everything about one exercise: chart, best numbers and every time it was done. */
export function openExercise(id) {
  let metric = null, range = 0, shown = 8;
  const { store } = app;
  const page = openPage({
    title: () => store.exercise(id).ar, keys: ['sessions', 'exercises', 'settings', 'body'], className: 'exercise', nested: true,
    actions: () => button({ class: 'icon-btn', icon: 'sliders', label: 'الوحدة ومقدار الزيادة', onclick: () => editExercise(store.exercise(id)) }),
    body() {
      const ex = store.exercise(id), history = store.history(id), metrics = metricsFor(ex, history);
      const muscles = [...ex.primary, ...ex.secondary].map(m => MUSCLES[m]).join('، ');
      const about = h('p', { class: 'session-date' }, [ex.en, muscles].filter(Boolean).join(' · '));
      if (!history.length || !metrics.length) return [about, empty('chart', 'لسه مسجلتش التمرين ده', 'أول ما تعمله هتلاقي تطورك هنا.')];
      if (!metrics.includes(metric)) metric = metrics[0];
      const points = series(ex, history, metric), since = range ? addDays(store.today, -range) : '';
      const visible = points.filter(p => p.date >= since), format = valueText(ex, metric);
      const redraw = set => value => { set(value); page.refresh(); };
      return [
        about,
        h('div', { class: 'card pad' },
          metrics.length > 1 && chips({ label: 'الرقم المعروض', class: 'scroller', value: metric, options: metrics.map(m => [m, metricName(ex, m)]), onpick: redraw(v => { metric = v; }) }),
          visible.length ? lineChart({ points: visible, format, label: metricName(ex, metric) }) : h('p', { class: 'hint' }, 'مفيش تمارين في الفترة دي.'),
          points.length > 1 && chips({ label: 'الفترة', class: 'even', value: range, options: RANGES, onpick: redraw(v => { range = v; }) })),
        ex.kind !== 'weight' && ex.kind !== 'time' && !store.bodyweight && h('p', { class: 'hint' }, 'سجّل وزن جسمك في صفحة التقدم عشان نحسب لك أقصى وزن تقديري.'),
        bests(ex, history),
        section('كل المرات', h('div', { class: 'card list' }, history.slice(0, shown).map(p => row({
          title: performanceText(ex, p.sets), detail: dateText(p.date), onclick: () => openSession(p.sessionId),
        }))), history.length > shown && button({ class: 'text-btn', text: `كمان (باقي ${num(history.length - shown)})`, onclick: () => { shown += 30; page.refresh(); } })),
      ];
    },
  });
}

function bests(ex, history) {
  const sets = history.flatMap(p => p.sets.map(set => ({ set, bw: p.bw }))), top = (list, of) => list.reduce((a, b) => of(b) > of(a) ? b : a);
  const cells = [], timed = ex.kind === 'time' || ex.kind === 'cardio';
  if (timed) cells.push(stat(duration(top(sets, s => s.set.sec ?? 0).set.sec ?? 0, ex.kind), 'أطول مدة'));
  else {
    cells.push(stat(num(top(sets, s => s.set.reps ?? 0).set.reps ?? 0), 'أكتر تكرارات'));
    const best = Math.max(0, ...sets.map(s => setE1rm(ex, s.set, s.bw) ?? 0));
    if (best) cells.push(stat(weightNumber(best, ex.unit), 'أقصى تقديري', unitName(ex.unit)));
  }
  const loaded = sets.filter(s => s.set.kg > 0);
  if (loaded.length && ex.kind !== 'assist') cells.push(stat(weightNumber(top(loaded, s => s.set.kg).set.kg, ex.unit), 'أعلى وزن', unitName(ex.unit)));
  cells.push(stat(num(history.length), 'مرة'));
  return h('div', { class: 'stats' }, cells.slice(0, 3));
}
