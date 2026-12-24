// Hand-written SVG charts. Time runs from left to right, so getting stronger looks like going up.
import { h, svg } from './dom.js';
import { dayDiff } from '../model.js';
import { dateText, digits, num } from '../format.js';

const W = 340, PAD = 14;
const MAX_POINTS = 90;

/** With years of data, keep the best value of each stretch of days so the line stays readable. */
function thin(points) {
  if (points.length <= MAX_POINTS) return points;
  const size = Math.max(1, Math.ceil((dayDiff(points[0].date, points.at(-1).date) + 1) / MAX_POINTS)), best = new Map();
  for (const p of points) {
    const slot = Math.floor(dayDiff(points[0].date, p.date) / size), kept = best.get(slot);
    if (!kept || p.value >= kept.value) best.set(slot, p);
  }
  return [...best.values()];
}

/** Two or three round numbers that enclose the data. */
function scale(values) {
  const low = Math.min(...values), high = Math.max(...values), span = Math.max(high - low, high * 0.1, 1);
  const power = 10 ** Math.floor(Math.log10(span / 2)), step = [1, 2, 2.5, 5, 10].map(m => m * power).find(m => m >= span / 2);
  let from = Math.max(0, Math.floor(low / step) * step), to = Math.ceil(high / step) * step;
  if (to === from) to += step;
  return { from, to, ticks: Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step) };
}

const shortDate = date => {
  const [, m, d] = date.split('-').map(Number);
  return digits(`${d}/${m}`);
};

/**
 * One series over time. points = [{date, value}] oldest first; format(value) -> text.
 * The heading shows the newest value, and any other point while a finger is on the chart.
 */
export function lineChart({ points: all, format, label, height = 180 }) {
  const points = thin(all), newest = points.at(-1), first = points[0];
  const H = height, { from, to, ticks } = scale(points.map(p => p.value)), days = Math.max(1, dayDiff(first.date, newest.date));
  const left = PAD, right = W - 40, x = p => points.length === 1 ? (left + right) / 2 : left + dayDiff(first.date, p.date) / days * (right - left);
  const y = v => H - 26 - (v - from) / (to - from) * (H - 42);
  const value = h('bdi', { class: 'chart-value' }), when = h('span', { class: 'chart-when' });
  const cursor = svg('line', { class: 'chart-cursor', y1: 8, y2: H - 26 }), dot = svg('circle', { class: 'chart-dot', r: 5.5 });
  const show = (p, held) => {
    value.textContent = format(p.value);
    when.textContent = dateText(p.date);
    dot.setAttribute('cx', x(p)); dot.setAttribute('cy', y(p.value));
    cursor.setAttribute('x1', x(p)); cursor.setAttribute('x2', x(p));
    cursor.classList.toggle('on', held);
  };
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p.value).toFixed(1)}`).join('');
  const picture = svg('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: '0', 'aria-label': `${label}. من ${format(first.value)} لـ ${format(newest.value)}` },
    ticks.map(t => [svg('line', { class: 'chart-grid', x1: left - 6, x2: right + 4, y1: y(t), y2: y(t) }), svg('text', { class: 'chart-text', x: W - 2, y: y(t) + 4, 'text-anchor': 'end', direction: 'ltr' }, num(t))]),
    svg('path', { class: 'chart-line', d: line }),
    points.length <= 24 && points.length > 1 && points.map(p => svg('circle', { class: 'chart-point', r: 2.8, cx: x(p), cy: y(p.value) })),
    points.length > 1 && [svg('text', { class: 'chart-text', x: left - 6, y: H - 6, 'text-anchor': 'start', direction: 'ltr' }, shortDate(first.date)),
      svg('text', { class: 'chart-text', x: right + 4, y: H - 6, 'text-anchor': 'end', direction: 'ltr' }, shortDate(newest.date))],
    cursor, dot);
  let at = points.length - 1;
  const pick = event => {
    const box = picture.getBoundingClientRect(), px = (event.clientX - box.left) / box.width * W;
    at = points.reduce((best, p, i) => Math.abs(x(p) - px) < Math.abs(x(points[best]) - px) ? i : best, 0);
    show(points[at], true);
  };
  const release = () => { at = points.length - 1; show(newest, false); };
  picture.addEventListener('pointerdown', pick);
  picture.addEventListener('pointermove', event => { if (event.pressure || event.pointerType === 'mouse') pick(event); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) picture.addEventListener(type, release);
  picture.addEventListener('keydown', event => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (by) { at = Math.max(0, Math.min(points.length - 1, at + by)); show(points[at], true); }
  });
  show(newest, false);
  return h('div', { class: 'chart-box' }, h('div', { class: 'chart-head' }, value, when), picture,
    points.length === 1 && h('p', { class: 'hint' }, 'دي أول نقطة. الخط هيبدأ يترسم من المرة الجاية.'));
}

/** A tiny line without axes for lists. */
export function sparkline(values) {
  const low = Math.min(...values), span = Math.max(...values) - low || 1, n = Math.max(1, values.length - 1);
  const at = (v, i) => `${(4 + i / n * 56).toFixed(1)} ${(span === 1 && values.length === 1 ? 12 : 21 - (v - low) / span * 18).toFixed(1)}`;
  return svg('svg', { class: 'spark', viewBox: '0 0 64 24', width: 64, height: 24, 'aria-hidden': true },
    values.length > 1 && svg('path', { d: values.map((v, i) => `${i ? 'L' : 'M'}${at(v, i)}`).join('') }), svg('circle', { r: 2.6, cx: at(values.at(-1), values.length - 1).split(' ')[0], cy: at(values.at(-1), values.length - 1).split(' ')[1] }));
}

/** Workouts per week as stacked blocks; the newest week is on the right. */
export function weekBlocks({ weeks, goal }) {
  const shown = [...weeks].reverse(), tallest = Math.max(goal, ...shown.map(w => w.done));
  return h('div', { class: 'weeks', dir: 'ltr', role: 'img', 'aria-label': `آخر ${num(shown.length)} أسبوع، والهدف ${num(goal)} في الأسبوع` },
    shown.map((week, i) => h('div', { class: `week ${week.met ? 'met' : ''}` },
      h('div', { class: 'week-blocks' }, Array.from({ length: tallest }, (_, k) => h('i', { class: k < week.done ? 'full' : k < goal ? 'open' : 'none' }))),
      h('span', {}, (shown.length - 1 - i) % 3 === 0 ? shortDate(week.start) : ''))));
}

/** Horizontal bars with a mark for the usual amount. items = [{name, value, usual}]. */
export const muscleBars = items => {
  const most = Math.max(...items.flatMap(i => [i.value, i.usual]), 1);
  return h('div', { class: 'bars' }, items.map(({ name, value, usual }) => h('div', { class: 'bar-row' },
    h('span', { class: 'bar-name' }, name),
    h('span', { class: 'bar-track' }, h('i', { class: 'bar-fill', vars: { '--share': value / most } }), usual > 0 && h('i', { class: 'bar-usual', vars: { '--at': `${usual / most * 100}%` } })),
    h('span', { class: 'bar-value' }, num(value)))));
};
