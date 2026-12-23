// التمرين: what to do today, in one glance and one tap.
import { button, h, icon } from './dom.js';
import { createView } from './view.js';
import { openSheet, toast } from './sheet.js';
import { isTraining, notice, row } from './parts.js';
import { openGym, startGym } from './gym.js';
import { openProgram } from './program.js';
import { openSession, whenText } from './summary.js';
import { weekdayLetter } from './history.js';
import { app } from './app-state.js';
import * as W from '../workout.js';
import { WORDS, count, dateText, isolate, num, sets, weight } from '../format.js';
import { addDays, dayDiff } from '../model.js';
import { consistency, nextTarget, weekStart } from '../progress.js';
import { backupFile, shareFile, transferLink } from '../sync.js';

let installPrompt = null;
export function watchInstall(changed) {
  addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; changed(); });
  addEventListener('appinstalled', () => { installPrompt = null; changed(); });
}
export const canInstall = () => installPrompt !== null;
export const install = () => { installPrompt?.prompt(); installPrompt = null; };

export function homeView() {
  return createView({
    title: () => dateText(app.store.today), className: 'home', keys: ['active', 'sessions', 'program', 'settings', 'exercises', 'meta'],
    actions: () => button({ class: 'icon-btn', icon: 'edit', label: 'عدّل البرنامج', onclick: openProgram }),
    body: () => [...messages(), weekStrip(), app.store.active ? activeHero(app.store.active) : todayHero()],
    footer: () => app.store.active ? activeButtons() : startButtons(),
  });
}

// ---------- things he should know ----------

function messages() {
  const { store, newAddress, updater } = app, out = [];
  if (!store.health.saved) {
    out.push(notice({
      icon: 'info', class: 'alarm', title: 'آخر تغيير لسه ما اتحفظش', text: 'مساحة التخزين مليانة. خد نسخة من بياناتك دلوقتي وفضّي مساحة على الموبايل.',
      actions: [button({ class: 'small accent', text: 'خد نسخة', onclick: () => shareFile(backupFile(store)) })],
    }));
  }
  if (newAddress) {
    out.push(notice({
      icon: 'phone', title: 'انقل للنسخة اللي بتشتغل من غير نت', text: 'العنوان ده بيشتغل في البيت بس. بياناتك هتتنقل معاك.',
      actions: [button({ class: 'small accent', text: 'انقل بياناتي', onclick: moveAway })],
    }));
  }
  if (store.active) return out;
  if (updater.available) out.push(notice({ icon: 'download', title: 'فيه تحديث جاهز', actions: [button({ class: 'small accent', text: 'حدّث دلوقتي', onclick: () => updater.apply() })] }));
  if (installPrompt) out.push(notice({ icon: 'phone', title: 'ثبّت التطبيق على الموبايل', text: 'هيفتح من الشاشة الرئيسية ويشتغل من غير نت.', actions: [button({ class: 'small accent', text: 'ثبّته', onclick: install })] }));
  if (store.deload.suggest) out.push(notice({ icon: 'moon', title: 'جسمك محتاج أسبوع أخف', text: store.deload.reason }));
  return out;
}

async function moveAway() {
  const link = await transferLink(app.store, app.newAddress);
  if (link) location.href = link;
  else {
    await shareFile(backupFile(app.store));
    toast('بياناتك كتير على الرابط. خد الملف ده واستورده في العنوان الجديد', { icon: 'info' });
  }
}

function weekStrip() {
  const { store } = app, start = weekStart(store.today, store.weekFirst), trained = new Map();
  for (const s of store.workouts) { if (s.date < start) break; trained.set(s.date, trained.get(s.date) || isTraining(s)); }
  const c = consistency(store.sessions, { goal: store.weeklyGoal, first: store.weekFirst, today: store.today, weeks: 1 });
  return h('section', { class: 'week-strip', 'aria-label': `الأسبوع ده ${num(c.thisWeek)} من ${num(c.goal)}` },
    h('div', { class: 'week-days' }, Array.from({ length: 7 }, (_, i) => {
      const date = addDays(start, i), done = trained.get(date);
      return h('span', { class: `week-day ${done ? 'done' : done === false ? 'light' : ''} ${date === store.today ? 'today' : ''}` }, h('small', {}, weekdayLetter(date)), h('i', {}, done ? icon('check', 16) : num(Number(date.slice(8)))));
    })),
    h('p', { class: 'week-text' }, h('span', {}, h('b', {}, num(c.thisWeek)), ` من ${num(c.goal)} تمرينات الأسبوع ده`), c.streak > 0 && h('span', { class: 'week-streak' }, icon('flame', 18), count(c.streak, WORDS.week))));
}

// ---------- the main thing ----------

function planRows(day) {
  const { store } = app, { rules } = store.settings;
  return h('div', { class: 'plan' }, day.items.map(it => {
    const ex = store.exercise(it.exId), target = nextTarget({ ex, item: it, history: store.history(ex.id), today: store.today, rules });
    const range = ex.kind === 'cardio' ? isolate(count(it.max / 60, WORDS.minute)) : ex.kind === 'time' ? isolate(`${num(it.max)} ث`) : it.min === it.max ? num(it.max) : isolate(`${num(it.min)}-${num(it.max)}`);
    return h('div', { class: 'plan-row' }, h('span', { class: 'plan-name' }, ex.ar),
      target.change > 0 && ex.kind !== 'assist' && h('span', { class: 'delta up' }, isolate(`+${weight(target.change, ex.unit).slice(1, -1)}`)),
      h('span', { class: 'plan-sets' }, it.sets === 1 ? range : `${sets(it.sets)} × ${range}`));
  }));
}

function todayHero() {
  const { store } = app, { day, isRest, doneToday, next, nextIn } = store.next(), coming = next && `التمرين الجاي: ${next.name}، ${whenText(nextIn)}`;
  if (doneToday) {
    const last = store.workouts[0];
    return h('section', { class: 'hero' }, h('span', { class: 'done-mark' }, icon('check', 32)), h('h2', { class: 'hero-name' }, 'خلّصت تمرين النهارده'), h('p', { class: 'hero-sub' }, coming ?? 'ارتاح كويس.'),
      row({ class: 'card', title: last.dayName, detail: 'شوف اللي عملته النهارده', onclick: () => openSession(last.id) }));
  }
  if (isRest) {
    return h('section', { class: 'hero' }, h('span', { class: 'hero-label' }, day.kind === 'rest' ? 'النهارده راحة' : 'يوم استشفاء'), h('h2', { class: 'hero-name' }, day.name), h('p', { class: 'hero-sub' }, [day.focus, coming].filter(Boolean).join('. ')),
      day.items.length ? planRows(day) : h('span', { class: 'rest-moon' }, icon('moon', 72)));
  }
  const { minutes } = store.estimate(day);
  return h('section', { class: 'hero' }, h('span', { class: 'hero-label' }, 'تمرين النهارده'), h('h2', { class: 'hero-name' }, day.name),
    h('p', { class: 'hero-sub' }, [day.focus, `حوالي ${count(minutes, WORDS.minute)}`].filter(Boolean).join(' · ')), planRows(day));
}

function startButtons() {
  const { day, isRest, doneToday, next } = app.store.next();
  const other = button({ class: 'text-btn', text: 'اختر يوم تاني', onclick: chooseDay });
  if (doneToday) return other;
  if (!isRest) return [button({ class: 'huge accent', text: 'ابدأ التمرين', onclick: () => startGym(day.id) }), other];
  return [
    day.items.length ? button({ class: 'big quiet', icon: 'walk', text: 'سجّل الاستشفاء', onclick: () => startGym(day.id) }) : button({ class: 'big quiet', icon: 'walk', text: 'سجّل مشي', onclick: walk }),
    h('div', { class: 'pair' }, next && button({ class: 'text-btn', text: `ابدأ ${next.name}`, onclick: () => startGym(next.id) }), other),
  ];
}
function walk() {
  const { store } = app;
  store.start(null);
  store.setActive({ ...W.addExercise(store.active, 'walk', store.context()), dayName: 'مشي', dayKind: 'recovery' });
  openGym();
}

function chooseDay() {
  const { store } = app, last = new Map();
  for (const s of store.workouts) if (s.dayId && !last.has(s.dayId)) last.set(s.dayId, s.date);
  const ago = date => { const n = dayDiff(date, store.today); return n === 0 ? 'النهارده' : n === 1 ? 'امبارح' : `من ${count(n, WORDS.day)}`; };
  const start = id => { sheet.close(); startGym(id); };
  const sheet = openSheet({
    title: 'هتلعب إيه؟',
    body: () => [...store.program.days.filter(d => d.items.length).map(d => row({ title: d.name, detail: d.focus, value: last.has(d.id) ? ago(last.get(d.id)) : null, onclick: () => start(d.id) })),
      row({ icon: 'plus', title: 'تمرين حر', detail: 'ابدأ فاضي وأضف اللي تلعبه', onclick: () => start(null) })],
  });
}

// ---------- a workout is running ----------

function activeHero(active) {
  const done = W.totalDone(active), old = active.date !== app.store.today && Date.now() - lastTouch(active) > 4 * 36e5;
  return h('section', { class: 'hero' }, h('span', { class: 'hero-label' }, old ? `لسه مفتوح من ${dateText(active.date)}` : 'التمرين شغال'), h('h2', { class: 'hero-name' }, active.dayName),
    h('p', { class: 'hero-sub' }, done ? `${sets(done)} متسجلة، وكلها محفوظة` : 'لسه مفيش جولات متسجلة'),
    h('div', { class: 'plan' }, active.items.map(it => h('div', { class: `plan-row ${W.isItemDone(it) ? 'finished' : ''}` }, h('span', { class: 'plan-name' }, app.store.exercise(it.exId).ar), h('span', { class: 'plan-sets' }, `${num(W.doneSets(it))} من ${num(it.goal.sets)}`)))));
}
const activeButtons = () => button({ class: 'huge accent', text: 'أكمل التمرين', onclick: openGym });

/** When the running workout was last used; an old one waits on the home screen. */
export const lastTouch = active => Math.max(active.start, active.restEndsAt ?? 0, active.work?.startedAt ?? 0, ...active.items.flatMap(it => it.sets.map(s => s.at ?? 0)));
