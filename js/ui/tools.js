// Plate calculator, warm-up sets and the countdown ring.
import { button, fill, h, icon, svg } from './dom.js';
import { openSheet } from './sheet.js';
import { holdable } from './parts.js';
import { isolate, num, unitName, weightValue, fromUnit, setText } from '../format.js';
import { platesFor, warmupRamp } from '../progress.js';
import { app } from './app-state.js';

const TICKS = 60;
/**
 * A ring of 60 marks around big numbers. Marks only switch on and off, so a long rest costs no
 * continuous drawing. show(share, text, caption, done).
 */
export function createRing() {
  const marks = Array.from({ length: TICKS }, (_, i) => svg('line', {
    x1: 100, y1: 4.5, x2: 100, y2: 17, transform: `rotate(${-i * 360 / TICKS} 100 100)`,
  }));
  const number = h('span', { class: 'ring-number' }), caption = h('span', { class: 'ring-caption' });
  const el = h('div', { class: 'ring' }, svg('svg', { viewBox: '0 0 200 200', 'aria-hidden': true }, marks), h('div', { class: 'ring-text' }, number, caption));
  let lit = -1;
  return {
    el,
    show(share, text, below, done = false) {
      const now = Math.ceil(Math.max(0, Math.min(1, share)) * TICKS);
      if (now !== lit) marks.forEach((mark, i) => mark.classList.toggle('on', i < now));
      lit = now;
      number.textContent = text;
      number.classList.toggle('long', text.length > 5);
      caption.textContent = below;
      el.classList.toggle('done', done);
    },
  };
}

/** Bar and plates for a weight in kg, plus warm-up sets. onwarm(set) logs one of them. */
export function openPlates({ ex, kg, onwarm }) {
  const unit = ex.unit, setup = app.store.settings.plates[unit];
  let value = kg ? weightValue(kg, unit) : setup.bar;
  const step = Math.min(...setup.list) * 2;
  openSheet({
    title: ex.equip === 'barbell' ? 'الأقراص والإحماء' : 'جولات الإحماء',
    body() {
      const barbell = ex.equip === 'barbell', shown = platesFor(value, setup), by = barbell ? step : ex.step;
      const ramp = warmupRamp(ex, fromUnit(value, unit), app.store.settings.plates);
      const move = change => { value = Math.max(barbell ? setup.bar : by, value + change); redraw(); };
      const redraw = () => {
        const next = platesFor(value, setup);
        total.firstChild.textContent = num(value);
        if (barbell) fill(bar, picture(next));
        fill(warm, warmups(warmupRamp(ex, fromUnit(value, unit), app.store.settings.plates)));
      };
      const picture = plates => [barPicture(plates, unit), h('p', { class: 'plates-text' }, sideText(plates),
        !plates.exact && h('span', { class: 'plates-near' }, `أقرب وزن بأقراصك: ${isolate(`${num(plates.total)} ${unitName(unit)}`)}`))];
      const warmups = sets => sets.length ? [h('h3', { class: 'section-title' }, 'جولات إحماء مقترحة'), sets.map(set => h('div', { class: 'row' },
        h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, setText(ex, set)),
          barbell && h('span', { class: 'row-detail' }, sideText(platesFor(weightValue(set.kg, unit), setup)))),
        onwarm && button({ class: 'small', icon: 'check', text: 'عملتها', onclick: event => logged(event.currentTarget, set) })))] : [];
      const logged = (el, set) => { onwarm(set); el.disabled = true; el.querySelector('.btn-text').textContent = 'اتسجلت'; };
      const total = h('bdi', { class: 'plates-total' }, num(value), h('small', {}, unitName(unit)));
      const bar = h('div', {}, barbell && picture(shown)), warm = h('div', {}, warmups(ramp));
      return [
        h('div', { class: 'plates-head' },
          holdable(button({ class: 'icon-btn tone large', icon: 'minus', label: 'قلّل الوزن' }), () => move(-by)), total,
          holdable(button({ class: 'icon-btn tone large', icon: 'plus', label: 'زوّد الوزن' }), () => move(by))),
        bar, warm,
        barbell && h('p', { class: 'hint' }, `البار ${isolate(`${num(setup.bar)} ${unitName(unit)}`)}. تقدر تغيّره وتختار أقراص الجيم بتاعك من الإعدادات.`),
      ];
    },
  });
}

const sideText = ({ perSide }) => perSide.length
  ? `كل ناحية: ${perSide.map(({ plate, n }) => isolate(n > 1 ? `${num(n)} × ${num(plate)}` : num(plate))).join(' + ')}` : 'البار لوحده';

function barPicture({ perSide }, unit) {
  const stack = perSide.flatMap(({ plate, n }) => Array.from({ length: Math.min(n, 8) }, () => plate));
  return h('div', { class: 'barbell', role: 'img', 'aria-label': 'شكل البار من ناحية واحدة', dir: 'ltr' },
    h('span', { class: 'bar-grip' }), h('span', { class: 'bar-collar' }),
    stack.map(plate => h('span', { class: `plate p${unit}-${String(plate).replace('.', '_')}` }, num(plate))), h('span', { class: 'bar-end' }));
}

/** The line under a finished workout and in lists: weight change or amount change. */
export function changeText(ex, change) {
  const { kg, amount, measure } = change, delta = (kg.to ?? 0) - (kg.from ?? 0);
  if (Math.abs(delta) > 0.01) {
    const better = ex.kind === 'assist' ? delta < 0 : delta > 0;
    return { better, text: `${isolate(`${delta > 0 ? '+' : '-'}${num(Math.abs(weightValue(delta, ex.unit)))} ${unitName(ex.unit)}`)}` };
  }
  const more = amount.to - amount.from;
  if (!more) return { better: null, text: 'زي المرة اللي فاتت' };
  const shown = measure === 'sec' ? (ex.kind === 'cardio' ? `${num(Math.round(Math.abs(more) / 6) / 10)} دقيقة` : `${num(Math.abs(more))} ثانية`) : `${num(Math.abs(more))} تكرار`;
  return { better: more > 0, text: isolate(`${more > 0 ? '+' : '-'}${shown}`) };
}

export const changeChip = ({ better, text }) => h('span', { class: `delta ${better ? 'up' : ''}` }, better !== null && icon(better ? 'arrowUp' : 'arrowDown', 16), text);
