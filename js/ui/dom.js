// The only place that creates elements. Text always goes in as text, so data can never become markup.
import { ICONS } from './icons.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function build(el, props, children) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'vars') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else if (key === 'value') el.value = value;
    else if (key.startsWith('aria-')) el.setAttribute(key, String(value));
    else if (value !== false) el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...nodes(children));
  return el;
}
const nodes = children => children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false);

export const h = (tag, props, ...children) => build(document.createElement(tag), props, children);
export const svg = (tag, props, ...children) => build(document.createElementNS(SVG_NS, tag), props, children);

/** Replace everything inside an element. */
export const fill = (el, ...children) => { el.replaceChildren(...nodes(children)); return el; };

/** Run `redraw` and put the keyboard focus back on the control that had it. */
export function keepFocus(el, redraw) {
  const controls = () => [...el.querySelectorAll('button, input, textarea, [tabindex="0"]')];
  const at = el.contains(document.activeElement) ? controls().indexOf(document.activeElement) : -1;
  redraw();
  if (at >= 0 && !el.contains(document.activeElement)) controls()[at]?.focus({ preventScroll: true });
}

export const icon = (name, size = 24) => svg('svg', {
  class: `icon icon-${name}`, viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true,
}, ICONS[name].map(d => svg('path', { d })));

/** A real button. `label` is spoken when there is only an icon; `text` is visible. */
export const button = ({ class: cls = '', icon: name, text, label, onclick, ...rest }, ...children) =>
  h('button', { type: 'button', class: `btn ${cls}`, 'aria-label': label, onclick, ...rest },
    name && icon(name), text !== undefined && h('span', { class: 'btn-text' }, text), children);

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Animate transform and opacity only; resolves when finished or cut short. */
export function animate(el, frames, duration = 240, options = {}) {
  if (calm()) return Promise.resolve();
  return el.animate(frames, { duration, easing: 'cubic-bezier(.2,.8,.2,1)', ...options }).finished.catch(() => {});
}
