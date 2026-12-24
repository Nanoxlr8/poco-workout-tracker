// Small building blocks shared by the screens.
import { animate, button, fill, h, icon } from './dom.js';
import { num, unitName, weightValue, fromUnit, toUnit, isolate } from '../format.js';

export const section = (title, ...children) =>
  h('section', { class: 'section' }, title && h('h2', { class: 'section-title' }, title), children);

/** One tappable or plain line: icon, title, detail below, value at the end. */
export function row({ icon: name, title, detail, value, onclick, end, class: cls = '', ...rest }) {
  const inside = [
    name && h('span', { class: 'row-icon' }, icon(name, 22)),
    h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, title), detail && h('span', { class: 'row-detail' }, detail)),
    value !== undefined && value !== null && h('span', { class: 'row-value' }, value),
    end ?? (onclick && icon('forward', 18)),
  ];
  return onclick ? h('button', { type: 'button', class: `row ${cls}`, onclick, ...rest }, inside) : h('div', { class: `row ${cls}`, ...rest }, inside);
}

export function toggle({ title, detail, on, onchange, icon: name }) {
  const el = row({
    icon: name, title, detail, role: 'switch', 'aria-checked': on, class: 'toggle', end: h('span', { class: 'switch' }),
    onclick: () => { on = !on; el.setAttribute('aria-checked', on); onchange(on); },
  });
  return el;
}

/** A row of choices: options = [[value, label]]. `value` null means nothing chosen yet. */
export function chips({ label, options, value, onpick, class: cls = '' }) {
  const box = h('div', { class: `chips ${cls}`, role: 'group', 'aria-label': label });
  const draw = () => fill(box, options.map(([v, text]) => button({
    class: 'chip', text, 'aria-pressed': v === value,
    onclick: () => { value = onpick(v) === false ? value : v; draw(); },
  })));
  draw();
  return box;
}

/**
 * Call `step(direction)` on a tap and repeatedly while the finger stays down, faster over time.
 * Keyboard presses arrive as plain clicks.
 */
export function holdable(el, step) {
  let timer = null, repeated = false;
  const stop = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('pointerdown', event => {
    if (event.button) return;
    repeated = false;
    let wait = 130;
    const again = () => { if (!el.isConnected) return; repeated = true; step(); wait = Math.max(55, wait * 0.93); timer = setTimeout(again, wait); };
    timer = setTimeout(again, 420);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, stop);
  el.addEventListener('contextmenu', event => event.preventDefault());
  el.addEventListener('click', () => { stop(); if (!repeated) step(); repeated = false; });
  return el;
}

/** Minus, value, plus on one line, for settings and the editor. */
export function stepper({ label, detail, value, min = 0, max = 999, step = 1, format = num, onchange }) {
  const shown = h('output', { class: 'stepper-value' }, format(value));
  const move = by => {
    const next = Math.min(max, Math.max(min, Math.round((value + by) * 100) / 100));
    if (next === value) return;
    value = next;
    shown.textContent = format(value);
    onchange(value);
  };
  return h('div', { class: 'stepper' },
    h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, label), detail && h('span', { class: 'row-detail' }, detail)),
    h('span', { class: 'stepper-box' },
      holdable(button({ class: 'icon-btn tone', icon: 'minus', label: `قلّل ${label}` }), () => move(-step)), shown,
      holdable(button({ class: 'icon-btn tone', icon: 'plus', label: `زوّد ${label}` }), () => move(step))));
}

export const stat = (value, label, unit) => h('div', { class: 'stat' },
  h('span', { class: 'stat-value' }, value, unit && h('small', {}, unit)), h('span', { class: 'stat-label' }, label));

export const empty = (name, title, text, action) => h('div', { class: 'empty' },
  h('span', { class: 'empty-icon' }, icon(name, 32)), h('h2', {}, title), text && h('p', {}, text), action);

export const notice = ({ icon: name, title, text, actions = [], class: cls = '' }) =>
  h('div', { class: `notice ${cls}`, role: 'status' }, icon(name, 22),
    h('div', { class: 'notice-main' }, h('strong', {}, title), text && h('p', {}, text),
      actions.length ? h('div', { class: 'notice-actions' }, actions) : null));

export const textField = ({ label, value, placeholder, oninput, multiline, max = 80, hideLabel, dir }) => {
  const input = h(multiline ? 'textarea' : 'input', {
    class: 'field-input', value: value ?? '', placeholder, dir, maxlength: max, rows: multiline ? 4 : null,
    ...(!multiline && { type: 'text', enterkeyhint: 'done', autocomplete: 'off' }), oninput: event => oninput(event.target.value),
    onkeydown: event => { if (!multiline && event.key === 'Enter') event.target.blur(); },
  });
  return h('label', { class: 'field' }, h('span', { class: hideLabel ? 'sr' : 'field-label' }, label), input);
};

// ---------- the numbers of a set ----------

const weightField = (ex, label) => ({
  key: 'kg', label, unit: unitName(ex.unit), step: ex.step, decimals: true, max: ex.unit === 'lb' ? 2200 : 1000,
  show: kg => kg === null || kg === undefined ? null : weightValue(kg, ex.unit), store: value => fromUnit(value, ex.unit),
});
const plain = { show: v => v ?? null, store: v => Math.round(v) };

/** What can be entered for one set of this exercise, in reading order. */
export function fieldsFor(ex) {
  if (ex.kind === 'cardio') return [{ key: 'sec', label: 'المدة', unit: 'دقيقة', step: 1, max: 1440, decimals: true, show: s => s === null ? null : Math.round(s / 6) / 10, store: m => Math.round(m * 60) }];
  const amount = ex.kind === 'time' ? { key: 'sec', label: 'المدة', unit: 'ثانية', step: 5, max: 3600, ...plain }
    : { key: 'reps', label: 'التكرارات', unit: 'تكرار', step: 1, max: 999, ...plain };
  if (!ex.load) return [amount];
  const label = ex.kind === 'assist' ? 'وزن المساعدة' : ex.kind === 'body' ? 'وزن إضافي' : ex.each ? 'وزن كل إيد' : 'الوزن';
  return [weightField(ex, label), amount];
}
export const bodyField = unit => ({ ...weightField({ unit, step: 0.1 }, 'وزن الجسم'), max: unit === 'lb' ? 880 : 400 });

export const weightNumber = (kg, unit) => num(Math.round(toUnit(kg, unit) * 10) / 10);
/** Large totals without decimals: "12,400 كجم". */
export const volumeText = (kg, unit) => isolate(`${thousands(Math.round(toUnit(kg, unit)))} ${unitName(unit)}`);
export const thousands = n => num(n).replace(/[\d٠-٩](?=([\d٠-٩]{3})+$)/g, '$&,');

/**
 * Reorder a list by dragging its .grip buttons (or with the arrow keys on them).
 * onmove(from, to) is called once, when the finger lifts.
 */
export function sortable(list, onmove) {
  const rows = () => [...list.children];
  list.addEventListener('pointerdown', event => {
    const grip = event.target.closest('.grip');
    if (!grip) return;
    const item = grip.closest('.sort-item'), all = rows(), from = all.indexOf(item), boxes = all.map(r => r.getBoundingClientRect());
    const scroller = list.closest('.scroll, .sheet-body'), scrolled = scroller.scrollTop;
    let to = from;
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    item.classList.add('dragging');
    const move = e => {
      const box = scroller.getBoundingClientRect();
      if (e.clientY > box.bottom - 60) scroller.scrollTop += 8;
      if (e.clientY < box.top + 60) scroller.scrollTop -= 8;
      const dy = e.clientY - event.clientY + scroller.scrollTop - scrolled;
      const middle = boxes[from].top + boxes[from].height / 2 + dy;
      to = boxes.filter((b, i) => i !== from && b.top + b.height / 2 < middle).length;
      all.forEach((r, i) => {
        const shift = i === from ? dy : i > from && i <= to ? -boxes[from].height - 8 : i < from && i >= to ? boxes[from].height + 8 : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const end = () => {
      grip.removeEventListener('pointermove', move);
      item.classList.remove('dragging');
      for (const r of all) r.style.transform = '';
      if (to !== from) onmove(from, to);
      else animate(item, [{ opacity: 0.7 }, { opacity: 1 }], 120);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end, { once: true });
    grip.addEventListener('pointercancel', end, { once: true });
  });
  list.addEventListener('keydown', event => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key], grip = event.target.closest('.grip');
    if (!by || !grip) return;
    event.preventDefault();
    const from = rows().indexOf(grip.closest('.sort-item')), to = from + by;
    if (to < 0 || to >= rows().length) return;
    onmove(from, to);
    list.children[to]?.querySelector('.grip')?.focus();
  });
  return list;
}
export const grip = name => button({ class: 'icon-btn grip', icon: 'grip', label: `غيّر ترتيب ${name}، بالسحب أو بالأسهم` });
/** Training days count toward the week; recovery and rest days do not. */
export const isTraining = day => ['train', 'light'].includes(day.dayKind ?? day.kind);
