// The app's own number pad, so the system keyboard never covers a set.
import { button, fill, h, icon } from './dom.js';
import { openSheet } from './sheet.js';
import { digits, num } from '../format.js';
import { parseNumber } from '../model.js';
import { app } from './app-state.js';

/**
 * fields: see parts.fieldsFor; values: stored values by key. Every key press calls
 * onchange(values), so nothing typed can be lost. ondone(values) runs on the main button.
 * extra(values, change) adds content under the keys.
 */
export function openKeypad({ title, fields, values, start = 0, onchange, ondone, doneText = 'تمام', extra }) {
  let current = { ...values }, at = Math.min(start, fields.length - 1), typed = null;
  const cells = h('div', { class: 'pad-cells' }), keys = h('div', { class: 'pad-keys', dir: 'ltr' });
  const done = button({ class: 'big accent' });

  const text = i => {
    if (i === at && typed !== null) return typed === '' ? '0' : digits(typed);
    const shown = fields[i].show(current[fields[i].key]);
    return shown === null ? '-' : num(shown);
  };
  const draw = () => {
    fill(cells, fields.map((field, i) => button({
      class: 'pad-cell', 'aria-pressed': i === at, onclick: () => { at = i; typed = null; draw(); },
    }, h('span', { class: 'pad-label' }, field.label), h('bdi', { class: 'pad-number' }, text(i)), h('span', { class: 'pad-unit' }, field.unit))));
    keys.querySelector('.pad-dot').disabled = !fields[at].decimals;
    done.querySelector('.btn-text').textContent = at < fields.length - 1 ? `التالي: ${fields[at + 1].label}` : doneText;
  };
  const press = key => {
    const field = fields[at];
    if (key === 'back') typed = (typed ?? String(field.show(current[field.key]) ?? '')).slice(0, -1);
    else if (key === '.') { if (!field.decimals || typed?.includes('.')) return; typed = `${typed || '0'}.`; }
    else {
      const next = typed === null || typed === '0' ? key : typed + key;
      if (Number(next) > field.max || /\.\d{3}/.test(next)) return;
      typed = next;
    }
    app.feedback.play('tap');
    const number = parseNumber(typed.replace(/\.$/, ''));
    current = { ...current, [field.key]: number === null ? null : field.store(number) };
    onchange?.({ ...current });
    draw();
  };
  const finish = () => {
    if (at < fields.length - 1) { at++; typed = null; draw(); return; }
    sheet.close();
    ondone?.(current);
  };

  fill(keys, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'].map(key => button({
    class: `pad-key ${key === '.' ? 'pad-dot' : ''}`, label: key === 'back' ? 'امسح رقم' : key === '.' ? 'علامة عشرية' : null, onclick: () => press(key),
  }, key === 'back' ? icon('backspace', 28) : digits(key === '.' ? '.' : key))));
  fill(done, h('span', { class: 'btn-text' }));
  done.addEventListener('click', finish);
  const change = patch => { current = { ...current, ...patch }; onchange?.({ ...current }); };
  const sheet = openSheet({ title, className: 'keypad', body: () => [cells, keys, extra?.(current, change)], footer: () => done });
  sheet.panel.addEventListener('keydown', event => {
    const key = event.key === 'Backspace' ? 'back' : event.key === ',' ? '.' : event.key;
    if (/^[0-9.]$|^back$/.test(key)) { event.preventDefault(); press(key); }
    if (event.key === 'Enter' && !event.target.closest('button')) { event.preventDefault(); finish(); }
  });
  draw();
  return sheet;
}
