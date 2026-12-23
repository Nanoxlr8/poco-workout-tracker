// السجل: a month at a time, as a calendar and as a list.
import { animate, button, h, icon } from './dom.js';
import { createView } from './view.js';
import { ask, openSheet } from './sheet.js';
import { empty, isTraining, row, volumeText } from './parts.js';
import { openSession } from './summary.js';
import { app } from './app-state.js';
import { WORDS, count, dateText, digits, num } from '../format.js';
import { addDays, uid } from '../model.js';
import { sessionTotals, weekStart } from '../progress.js';

const monthName = (month, style = 'long') => {
  const [y, m] = month.split('-').map(Number);
  return digits(new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: style, year: 'numeric' }).format(new Date(y, m - 1, 15)));
};
export const weekdayLetter = date => new Intl.DateTimeFormat('ar-EG', { weekday: 'narrow' }).format(new Date(`${date}T12:00:00`));
const shift = (month, by) => {
  const [y, m] = month.split('-').map(Number), d = new Date(y, m - 1 + by, 15);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** One workout as a line: day, name, what was done. */
export function sessionRow(s) {
  const t = sessionTotals(s, id => app.store.exercise(id)), minutes = Math.round(t.durationSec / 60);
  const facts = [count(t.sets, WORDS.set), minutes > 0 && count(minutes, WORDS.minute), t.volume > 0 && volumeText(t.volume, app.store.settings.unit)];
  return h('button', { type: 'button', class: 'session-row', onclick: () => openSession(s.id) },
    h('span', { class: 'day-badge' }, h('b', {}, num(Number(s.date.slice(8)))), h('small', {}, new Intl.DateTimeFormat('ar-EG', { weekday: 'short' }).format(new Date(`${s.date}T12:00:00`)))),
    h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, s.dayName || 'تمرينة'), h('span', { class: 'row-detail' }, s.dupOf ? 'نسخة مكررة، مش محسوبة' : facts.filter(Boolean).join(' · '))),
    icon('forward', 18));
}

export function historyView() {
  let month = app.store.today.slice(0, 7);
  const go = to => { month = to; view.refresh(); };
  const change = by => {
    const next = shift(month, by);
    if (next > app.store.today.slice(0, 7)) return;
    go(next);
    animate(view.el.querySelector('.view-content'), [{ transform: `translateX(${by * 24}px)`, opacity: 0.2 }, { transform: 'none', opacity: 1 }], 180);
  };

  const calendar = byDate => {
    const first = `${month}-01`, days = new Date(...month.split('-').map(Number), 0).getDate(), { today } = app.store;
    const start = weekStart(first, app.store.weekFirst), cells = [];
    for (let date = start; date < addDays(first, days); date = addDays(date, 1)) {
      if (date < first) { cells.push(h('span')); continue; }
      const found = byDate.get(date) ?? [], trained = found.some(isTraining);
      cells.push(h('button', {
        type: 'button', class: `day ${found.length ? trained ? 'trained' : 'light' : ''} ${date === today ? 'today' : ''}`, disabled: date > today,
        'aria-label': `${dateText(date)}${found.length ? `، ${found.map(s => s.dayName).join('، ')}` : ''}`, onclick: () => openDay(date, found),
      }, num(Number(date.slice(8)))));
    }
    return h('div', { class: 'calendar' }, Array.from({ length: 7 }, (_, i) => h('span', { class: 'weekday' }, weekdayLetter(addDays(start, i)))), cells);
  };

  const view = createView({
    title: 'السجل', keys: ['sessions', 'settings', 'exercises'],
    actions: () => button({ class: 'icon-btn', icon: 'plus', label: 'سجّل تمرينة قديمة', onclick: () => addPast(app.store.today) }),
    body() {
      const all = app.store.workouts;
      if (!all.length) return empty('calendar', 'لسه مفيش تمارين', 'أول ما تخلّص تمرينة هتلاقيها هنا، وتقدر تعدّلها أو تمسحها في أي وقت.');
      const shown = all.filter(s => s.date.startsWith(month)), real = shown.filter(s => !s.dupOf), byDate = Map.groupBy(shown, s => s.date);
      const sets = real.reduce((n, s) => n + sessionTotals(s, id => app.store.exercise(id)).sets, 0);
      return [
        h('div', { class: 'month-bar' },
          button({ class: 'icon-btn', icon: 'back', label: 'الشهر اللي فات', onclick: () => change(-1) }),
          h('button', { type: 'button', class: 'month-name', onclick: () => pickMonth(all, go) }, monthName(month), icon('down', 16)),
          button({ class: 'icon-btn', icon: 'forward', label: 'الشهر اللي بعده', disabled: month >= app.store.today.slice(0, 7), onclick: () => change(1) })),
        h('div', { class: 'card' }, calendar(byDate)),
        shown.length ? [h('p', { class: 'month-sum' }, `${count(real.length, WORDS.workout)} · ${count(sets, WORDS.set)}`), h('div', { class: 'card list' }, shown.map(sessionRow))]
          : h('p', { class: 'hint center' }, 'مفيش تمارين في الشهر ده.'),
      ];
    },
  });
  return view;
}

function openDay(date, found) {
  if (found.length === 1) { openSession(found[0].id); return; }
  if (!found.length) {
    ask({ title: dateText(date), text: 'مفيش تمرين متسجل في اليوم ده.', choices: [{ text: 'سجّل تمرينة في اليوم ده', icon: 'plus', class: 'accent', run: () => addPast(date) }] });
    return;
  }
  const sheet = openSheet({ title: dateText(date), body: () => found.map(s => row({ title: s.dayName, detail: count(s.items.reduce((n, it) => n + it.sets.length, 0), WORDS.set), onclick: () => { sheet.close(); openSession(s.id); } })) });
}

function pickMonth(all, go) {
  const months = new Map();
  for (const s of all) months.set(s.date.slice(0, 7), (months.get(s.date.slice(0, 7)) ?? 0) + 1);
  const sheet = openSheet({ title: 'اختر شهر', body: () => [...months].map(([m, n]) => row({ title: monthName(m), value: count(n, WORDS.workout), onclick: () => { sheet.close(); go(m); } })) });
}

/** Write down a workout done without the phone. Nothing is stored until its first set. */
function addPast(date) {
  const create = day => {
    const [y, m, d] = date.split('-').map(Number), start = Math.min(Date.now() - 36e5, new Date(y, m - 1, d, 18).getTime()), id = uid();
    openSession(id, {
      id, u: 0, del: false, start, end: start + 36e5, date, dayId: day?.id ?? null, dayName: day?.name ?? 'تمرين حر', dayKind: day?.kind ?? 'train', bw: app.store.bodyweight, note: '', dupOf: null,
      items: (day?.items ?? []).map(it => ({ id: uid(), exId: it.exId, note: '', group: null, goal: { sets: it.sets, min: it.min, max: it.max, rest: it.rest }, sets: [] })),
    });
  };
  const sheet = openSheet({
    title: `تمرينة ${dateText(date)}`,
    body: () => [...app.store.program.days.filter(day => day.items.length).map(day => row({ title: day.name, detail: day.focus, onclick: () => { sheet.close(); create(day); } })),
      row({ title: 'تمرين حر', detail: 'اختار التمارين بنفسك', onclick: () => { sheet.close(); create(null); } })],
  });
}
