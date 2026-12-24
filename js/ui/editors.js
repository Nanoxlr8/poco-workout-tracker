// Small editors used in several screens: one finished set, a note, the unit of an exercise.
import { button, h } from './dom.js';
import { openKeypad } from './keypad.js';
import { openSheet } from './sheet.js';
import { chips, fieldsFor, stepper, textField } from './parts.js';
import { usualStep } from '../library.js';
import { num, signed, unitName } from '../format.js';
import { app } from './app-state.js';

export const TAG_NAMES = { warm: 'إحماء', drop: 'دروب', fail: 'لآخر نفس' };
const TAG_OPTIONS = [[null, 'عادية'], ...Object.entries(TAG_NAMES)];

/** Reps he still had in him. */
export const effortChips = (value, onpick) => chips({
  label: 'كان فاضل كام تكرار؟', class: 'even', value, options: [[0, num(0)], [1, num(1)], [2, num(2)], [3, signed(3)]],
  onpick: v => { onpick(v); },
});

/** Pick what kind the set is: normal, warm-up, drop, to failure. */
export const tagChips = (value, onpick) => chips({ label: 'نوع الجولة', class: 'even', value, options: TAG_OPTIONS, onpick });

/** Change or delete one finished set. onsave(values) runs at the end, not on every key. */
export function editSet({ title, ex, set, onsave, ondelete }) {
  const strength = ex.kind !== 'cardio' && ex.kind !== 'time';
  const sheet = openKeypad({
    title, fields: fieldsFor(ex), values: { kg: set.kg, reps: set.reps, sec: set.sec, rir: set.rir, tag: set.tag },
    start: fieldsFor(ex).length - 1, doneText: 'احفظ التعديل', ondone: onsave,
    extra: (values, change) => h('div', { class: 'set-extra' },
      ex.fixed ? null : tagChips(values.tag, tag => change({ tag })),
      strength && !ex.fixed ? h('div', { class: 'labelled' }, h('span', {}, 'كان فاضل كام تكرار؟'), effortChips(values.rir, rir => change({ rir }))) : null,
      ondelete && button({ class: 'text-btn danger', icon: 'trash', text: 'امسح الجولة', onclick: () => { sheet.close(); ondelete(); } })),
  });
  return sheet;
}

/**
 * Saves while he types, so closing the sheet or locking the phone loses nothing. `wait` ms between
 * saves is for places where one save rewrites the whole history.
 */
export function editNote({ title, value, placeholder, onsave, wait = 0 }) {
  let timer = null, text = value;
  const flush = () => { if (timer !== null) { clearTimeout(timer); timer = null; onsave(text); } };
  return openSheet({
    title, onClose: flush,
    body: () => textField({
      label: title, hideLabel: true, value, placeholder, multiline: true, max: 500,
      oninput(next) { text = next; clearTimeout(timer); timer = setTimeout(flush, wait); },
    }),
    footer: sheet => button({ class: 'big accent', text: 'تمام', onclick: () => sheet.close() }),
  });
}

/** Unit, step and a standing note of one exercise. They apply everywhere, not only today. */
export const editExercise = ex => openSheet({
  title: ex.ar,
  body(sheet) {
    const now = app.store.exercise(ex.id), save = fields => { app.store.saveExercise({ id: ex.id, ...fields }); };
    const steps = now.unit === 'lb' ? 45 : 20;
    return [
      now.kind !== 'cardio' && now.load && [
        h('div', { class: 'labelled' }, h('span', {}, 'وحدة الوزن'), chips({
          label: 'وحدة الوزن', class: 'even', value: now.unit, options: [['kg', 'كيلو'], ['lb', 'رطل']],
          onpick: unit => { save({ unit, step: usualStep(ex.id, unit) }); sheet.refresh(); },
        })),
        stepper({ label: 'مقدار الزيادة', detail: 'أصغر زيادة موجودة في الجيم للتمرين ده', value: now.step, min: 0.5, max: steps, step: 0.5, format: v => `${num(v)} ${unitName(now.unit)}`, onchange: step => save({ step }) }),
      ],
      textField({ label: 'ملاحظة ثابتة تظهر كل مرة', value: now.note ?? '', placeholder: 'مثلاً: الكرسي على رقم 4', multiline: true, max: 300, oninput: note => save({ note }) }),
      now.custom && textField({ label: 'اسم التمرين', value: now.ar, oninput: ar => { if (ar.trim()) save({ ar }); } }),
    ];
  },
  footer: sheet => button({ class: 'big accent', text: 'تمام', onclick: () => sheet.close() }),
});
