// Choose an exercise: search, muscle filter, suggested alternatives, or add a new one.
import { button, fill, h, icon } from './dom.js';
import { openSheet } from './sheet.js';
import { chips, empty, row, textField } from './parts.js';
import { EQUIPMENT, KIND_NAMES, MUSCLES, alternatives } from '../library.js';
import { fold } from '../model.js';
import { app } from './app-state.js';

const about = ex => [ex.primary.map(m => MUSCLES[m]).filter(Boolean).join(' و'), EQUIPMENT[ex.equip]].filter(Boolean).join('، ');

/** onpick(exId). `like` = an exercise whose alternatives go first; `hide` = ids to leave out. */
export function openPicker({ title, like, hide = [], onpick }) {
  let query = '', muscle = null;
  const results = h('div', { class: 'picker-list' });
  const pick = ex => { sheet.close(); onpick(ex.id); };
  const item = ex => row({ title: ex.ar, detail: [ex.en, about(ex)].filter(Boolean).join(' · '), end: icon('plus', 20), onclick: () => pick(ex) });

  const draw = () => {
    const words = fold(query).split(' ').filter(Boolean), all = app.store.catalog.filter(ex => !hide.includes(ex.id));
    const found = all.filter(ex => {
      const text = fold(`${ex.ar} ${ex.en} ${about(ex)}`);
      return words.every(w => text.includes(w)) && (!muscle || ex.primary.includes(muscle) || (muscle === 'cardio' && ex.kind === 'cardio'));
    });
    const near = like && !words.length && !muscle ? alternatives(like, app.store.catalog).filter(ex => !hide.includes(ex.id)).slice(0, 6) : [];
    fill(results,
      near.length ? [h('h3', { class: 'section-title' }, 'بدايل لنفس العضلة'), near.map(item), h('h3', { class: 'section-title' }, 'كل التمارين')] : null,
      found.length ? found.map(item) : empty('search', 'مفيش تمرين بالاسم ده', 'تقدر تضيفه بنفسك في ثواني.'),
      button({ class: 'big quiet', icon: 'plus', text: query.trim() ? `أضف "${query.trim()}"` : 'أضف تمرين جديد', onclick: () => createExercise(query.trim(), pick) }));
  };
  const search = h('input', { class: 'field-input search', type: 'search', placeholder: 'دوّر بالعربي أو English', 'aria-label': 'دوّر على تمرين', dir: 'auto', enterkeyhint: 'search', autocomplete: 'off', oninput: e => { query = e.target.value; draw(); } });
  const filter = chips({
    label: 'العضلة', class: 'scroller', value: muscle, options: [[null, 'الكل'], ...Object.entries(MUSCLES), ['cardio', 'كارديو']],
    onpick: value => { muscle = value; draw(); },
  });
  const sheet = openSheet({ title, className: 'tall', body: () => [h('div', { class: 'picker-top' }, search, filter), results] });
  draw();
  return sheet;
}

function createExercise(name, done) {
  const fields = { ar: name, en: '', kind: 'weight', equip: 'machine', primary: [], unit: app.store.settings.unit };
  const save = button({
    class: 'big accent', text: 'أضف التمرين', disabled: !name,
    onclick: () => { const ex = app.store.saveExercise({ ...fields, step: fields.unit === 'lb' ? 5 : 2.5 }); if (ex) { sheet.close(); done(ex); } },
  });
  const choice = (label, key, options) => h('div', { class: 'labelled' }, h('span', {}, label),
    chips({ label, class: 'wrap', value: key === 'primary' ? fields.primary[0] ?? null : fields[key], options, onpick: v => { fields[key] = key === 'primary' ? [v] : v; } }));
  const sheet = openSheet({
    title: 'تمرين جديد', className: 'tall',
    body: () => [
      textField({ label: 'اسم التمرين', value: name, placeholder: 'مثلاً: سحب بالحبل', oninput: v => { fields.ar = v.trim(); save.disabled = !fields.ar; } }),
      textField({ label: 'الاسم بالإنجليزي (اختياري)', oninput: v => { fields.en = v.trim(); } }),
      choice('بيتحسب إزاي؟', 'kind', Object.entries(KIND_NAMES)),
      choice('العضلة الأساسية', 'primary', Object.entries(MUSCLES)),
      choice('الأداة', 'equip', Object.entries(EQUIPMENT)),
      choice('وحدة الوزن', 'unit', [['kg', 'كيلو'], ['lb', 'رطل']]),
    ],
    footer: () => save,
  });
}
