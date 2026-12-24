// The program editor: the order of days, and the exercises of each day. Every change is saved at
// once; "ارجع زي ما كان" brings back the program as it was when the editor opened.
import { button, h, icon } from './dom.js';
import { openPage } from './view.js';
import { openSheet, toast } from './sheet.js';
import { chips, empty, grip, row, section, sortable, stepper, textField } from './parts.js';
import { editExercise, editNote } from './editors.js';
import { openPicker } from './picker.js';
import { openExercise } from './progress.js';
import { app } from './app-state.js';
import { WORDS, clock, count, isolate, num, plainText, sets } from '../format.js';
import { uid } from '../model.js';
import { defaultGoal } from '../workout.js';

const KINDS = { train: 'تمرين', light: 'خفيف', recovery: 'استشفاء', rest: 'راحة' };
const program = () => app.store.program;
const dayOf = id => program().days.find(day => day.id === id);

/** "6-10", "30-45 ث" or "25 دقيقة". */
function rangeText(ex, { min, max }) {
  if (ex.kind === 'cardio') return isolate(count(Math.round(max / 6) / 10, WORDS.minute));
  const range = min === max ? num(max) : `${num(min)}-${num(max)}`;
  return isolate(ex.kind === 'time' ? `${range} ث` : range);
}
export const goalText = (ex, item) => item.sets === 1 ? rangeText(ex, item) : `${sets(item.sets)} × ${rangeText(ex, item)}`;

/** Save a change with an undo message when something was removed. */
function change(next, removed) {
  const before = program();
  app.store.saveProgram({ ...before, ...next });
  if (removed) toast(removed, { undo: () => app.store.saveProgram(before) });
}
const patchDay = (id, fields, removed) => change({ days: program().days.map(day => day.id === id ? { ...day, ...fields } : day) }, removed);
const patchItem = (dayId, itemId, fields) => patchDay(dayId, { items: dayOf(dayId).items.map(it => it.id === itemId ? { ...it, ...fields } : it) });
const moved = (list, from, to) => { const next = [...list]; next.splice(to, 0, ...next.splice(from, 1)); return next; };
/** A superset needs two exercises; a group left with one is an ordinary exercise again. */
const tidy = items => items.map(it => it.group && items.filter(other => other.group === it.group).length < 2 ? { ...it, group: null } : it);

// ---------- the order of days ----------

export function openProgram() {
  const before = program(), content = p => JSON.stringify({ ...p, u: 0 });
  openPage({
    title: 'البرنامج', className: 'program', keys: ['program', 'exercises', 'settings'],
    actions: () => content(program()) !== content(before) && button({ class: 'text-btn', icon: 'undo', text: 'ارجع زي ما كان', onclick: () => app.store.saveProgram(before) }),
    body() {
      const { rotation } = program(), list = h('div', { class: 'sort-list' }, rotation.map((id, i) => dayRow(dayOf(id), i)));
      return [
        h('p', { class: 'hint' }, 'الأيام بتمشي بالترتيب ده وبعدين تبدأ من الأول. لو فاتك يوم، البرنامج بيستناك ومش بيعدّي التمرين.'),
        sortable(list, (from, to) => change({ rotation: moved(rotation, from, to) })),
        button({ class: 'big quiet', icon: 'plus', text: 'أضف يوم', onclick: addDay }),
        h('div', { class: 'pair' }, button({ class: 'text-btn', text: 'ابدأ برنامج فاضي', onclick: startEmpty }),
          button({ class: 'text-btn', text: 'رجّع البرنامج الأصلي', onclick: () => { const mine = program(); app.store.resetProgram(); toast('رجع البرنامج الأصلي', { undo: () => app.store.saveProgram(mine) }); } })),
      ];
    },
  });
}

const dayRow = (day, slot) => h('div', { class: `sort-item kind-${day.kind}` },
  h('button', { type: 'button', class: 'sort-main', onclick: () => openDay(day.id, slot) },
    h('span', { class: 'tick' }, num(slot + 1)),
    h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, day.name),
      h('span', { class: 'row-detail' }, day.items.length ? count(day.items.length, WORDS.exercise) : KINDS[day.kind], day.focus && ` · ${day.focus}`))),
  grip(day.name));

const newDay = (name, kind) => ({ id: uid(), name, focus: '', kind, warmup: [], items: [] });

function addDay() {
  const append = (day, isNew) => {
    sheet.close();
    const { days, rotation } = program();
    change({ days: isNew ? [...days, day] : days, rotation: [...rotation, day.id] });
    if (isNew) openDay(day.id, rotation.length);
    else toast(`${day.name} اتكرر في الآخر`);
  };
  const sheet = openSheet({
    title: 'أضف يوم',
    body: () => [
      row({ icon: 'dumbbell', title: 'يوم تمرين جديد', onclick: () => append(newDay('تمرين جديد', 'train'), true) }),
      row({ icon: 'moon', title: 'يوم راحة', onclick: () => append(newDay('راحة', 'rest'), true) }),
      h('h3', { class: 'section-title' }, 'أو كرّر يوم موجود'),
      program().days.filter(day => day.items.length).map(day => row({ title: day.name, detail: day.focus, end: icon('plus', 20), onclick: () => append(day, false) })),
    ],
  });
}

function startEmpty() {
  const day = newDay('تمرين أ', 'train');
  change({ name: 'برنامجي', days: [day], rotation: [day.id] }, 'بدأنا برنامج فاضي');
  openDay(day.id, 0);
}

// ---------- one day ----------

function openDay(id, slot) {
  const page = openPage({
    title: () => dayOf(id)?.name ?? '', className: 'day-editor', nested: true, keys: ['program', 'exercises', 'settings'],
    actions: () => button({ class: 'icon-btn', icon: 'more', label: 'خيارات اليوم', onclick: more }),
    body() {
      const day = dayOf(id);
      if (!day) return h('p', { class: 'hint' }, 'اليوم ده اتشال من البرنامج.');
      const list = h('div', { class: 'sort-list' }, day.items.map((item, i) => itemRow(day, item, i)));
      return [
        row({ class: 'card', icon: 'edit', title: day.focus || 'الاسم ونوع اليوم', detail: `يوم ${KINDS[day.kind]}`, onclick: () => editDay(id) }),
        section('التمارين', day.items.length ? sortable(list, (from, to) => patchDay(id, { items: moved(dayOf(id).items, from, to) }))
          : empty(day.kind === 'rest' ? 'moon' : 'dumbbell', day.kind === 'rest' ? 'يوم راحة' : 'اليوم ده لسه فاضي', day.kind === 'rest' ? 'مش محتاج تمارين. لو حابب، أضف مشي أو إطالات.' : 'أضف أول تمرين، وهنقترح لك الجولات والتكرارات.'),
        button({ class: 'big quiet', icon: 'plus', text: 'أضف تمرين', onclick: () => addItem(id) })),
        day.items.length > 0 && section('الإحماء', day.warmup.length > 0 && h('div', { class: 'card list' }, day.warmup.map(drill => row({
          title: app.store.exercise(drill.exId).ar, detail: plainText(drill.text), value: drill.sec ? clock(drill.sec) : null, onclick: () => editDrill(id, drill),
        }))), button({ class: 'text-btn', icon: 'plus', text: 'أضف حركة إحماء', onclick: () => addDrill(id) })),
      ];
    },
  });

  function more() {
    const { days, rotation } = program(), day = dayOf(id), last = rotation.filter(d => d === id).length === 1;
    const act = run => () => { sheet.close(); run(); };
    const sheet = openSheet({
      title: day.name,
      body: () => [
        row({ icon: 'edit', title: 'الاسم ونوع اليوم', onclick: act(() => editDay(id)) }),
        row({ icon: 'copy', title: 'اعمل نسخة من اليوم', detail: 'يوم جديد تقدر تغيّره لوحده', onclick: act(() => {
          const copy = { ...structuredClone(day), id: uid(), name: `${day.name} (نسخة)` };
          change({ days: [...days, copy], rotation: rotation.toSpliced(slot + 1, 0, copy.id) });
          page.close();
          openDay(copy.id, slot + 1);
        }) }),
        rotation.length > 1 && row({ icon: 'trash', class: 'danger', title: last ? 'امسح اليوم' : 'شيل المرة دي من الترتيب', onclick: act(() => {
          page.close();
          change({ days: last ? days.filter(d => d.id !== id) : days, rotation: rotation.toSpliced(rotation[slot] === id ? slot : rotation.lastIndexOf(id), 1) }, `اتمسح: ${day.name}`);
        }) }),
      ],
    });
  }
}

const itemRow = (day, item, i) => {
  const ex = app.store.exercise(item.exId), linked = item.group && day.items[i + 1]?.group === item.group;
  return h('div', { class: `sort-item ${linked ? 'linked' : ''}` },
    h('button', { type: 'button', class: 'sort-main', onclick: () => editItem(day.id, item.id) },
      h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, ex.ar),
        h('span', { class: 'row-detail' }, item.group && icon('link', 14), goalText(ex, item), item.rest > 0 && ` · راحة ${isolate(clock(item.rest))}`))),
    grip(ex.ar));
};

function editDay(id) {
  const day = dayOf(id);
  let { name, focus } = day;
  openSheet({
    title: 'اليوم', onClose: () => { if (name.trim() !== day.name || focus !== day.focus) patchDay(id, { name, focus }); },
    body: () => [
      textField({ label: 'الاسم', value: name, oninput: v => { name = v; } }),
      textField({ label: 'هدف اليوم (اختياري)', value: focus, placeholder: 'مثلاً: ظهر وباي', oninput: v => { focus = v; } }),
      h('div', { class: 'labelled' }, h('span', {}, 'نوع اليوم'), chips({ label: 'نوع اليوم', class: 'even', value: day.kind, options: Object.entries(KINDS), onpick: kind => patchDay(id, { kind }) })),
      h('p', { class: 'hint' }, 'أيام التمرين والخفيف بتتحسب في التزامك الأسبوعي. الاستشفاء والراحة لأ.'),
    ],
    footer: sheet => button({ class: 'big accent', text: 'تمام', onclick: () => sheet.close() }),
  });
}

function addItem(dayId) {
  openPicker({
    title: 'أضف تمرين', hide: dayOf(dayId).items.map(it => it.exId),
    onpick(exId) {
      const item = { id: uid(), exId, ...defaultGoal(app.store.exercise(exId)), group: null, note: '' };
      patchDay(dayId, { items: [...dayOf(dayId).items, item] });
      editItem(dayId, item.id);
    },
  });
}

// ---------- one exercise of a day ----------

const timed = ex => ex.kind === 'time' || ex.kind === 'cardio' ? ex.kind : 'reps';

function editItem(dayId, itemId) {
  const read = () => dayOf(dayId).items.find(it => it.id === itemId);
  const ex = app.store.exercise(read().exId), act = run => () => { sheet.close(); run(); };
  const patch = fields => patchItem(dayId, itemId, fields);
  const unit = ex.kind === 'cardio' ? 60 : 1, step = ex.kind === 'time' ? 5 : 1;
  const text = ex.kind === 'cardio' ? v => `${num(v)} د` : ex.kind === 'time' ? v => `${num(v)} ث` : num;
  // Raising the lower bound past the upper one moves both, and the other way round.
  const bound = (label, key) => stepper({
    label, value: read()[key] / unit, min: 1, max: timed(ex) === 'reps' ? 100 : 600, step, format: text,
    onchange(value) {
      const { min, max } = read(), next = value * unit, pushes = key === 'min' ? next > max : next < min;
      patch(pushes || ex.kind === 'cardio' ? { min: next, max: next } : { [key]: next });
      if (pushes) sheet.refresh();
    },
  });
  const sheet = openSheet({
    title: ex.ar,
    body() {
      const item = read(), { items } = dayOf(dayId), partner = items[items.findIndex(it => it.id === itemId) + 1];
      return [
        stepper({ label: 'الجولات', value: item.sets, min: 1, max: 30, onchange: n => patch({ sets: n }) }),
        ex.kind === 'cardio' ? bound('المدة', 'max') : [bound(ex.kind === 'time' ? 'أقل مدة' : 'أقل تكرارات', 'min'), bound(ex.kind === 'time' ? 'أعلى مدة' : 'أعلى تكرارات', 'max')],
        stepper({ label: 'الراحة', value: item.rest, max: 300, step: 15, format: v => v ? clock(v) : 'من غير', onchange: rest => patch({ rest }) }),
        row({ icon: 'note', title: item.note || 'أضف ملاحظة', onclick: act(() => editNote({ title: 'ملاحظة التمرين', value: item.note, placeholder: 'مثلاً: انزل ببطء', wait: 400, onsave: note => patch({ note }) })) }),
        item.group ? row({ icon: 'link', title: 'فك السوبر سيت', onclick: act(() => patchDay(dayId, { items: tidy(items.map(it => it.id === itemId ? { ...it, group: null } : it)) })) })
          : partner && row({ icon: 'link', title: 'سوبر سيت مع اللي بعده', detail: app.store.exercise(partner.exId).ar, onclick: act(() => {
            const group = partner.group ?? uid();
            patchDay(dayId, { items: items.map(it => it.id === itemId || it.id === partner.id ? { ...it, group } : it) });
          }) }),
        row({ icon: 'swap', title: 'بدّل التمرين', onclick: act(() => openPicker({
          title: 'بدّل التمرين', like: ex.id, hide: items.map(it => it.exId),
          onpick(exId) {
            const other = app.store.exercise(exId);
            patch({ exId, ...(timed(other) !== timed(ex) && defaultGoal(other)) });
          },
        })) }),
        row({ icon: 'chart', title: 'تاريخ التمرين وأرقامه', onclick: act(() => openExercise(ex.id)) }),
        row({ icon: 'sliders', title: ex.load ? 'الوحدة ومقدار الزيادة' : 'ملاحظة ثابتة', onclick: act(() => editExercise(ex)) }),
        row({ icon: 'trash', class: 'danger', title: 'شيله من اليوم', onclick: act(() => patchDay(dayId, { items: tidy(items.filter(it => it.id !== itemId)) }, `اتشال: ${ex.ar}`)) }),
      ];
    },
  });
}

// ---------- warm-up drills ----------

function addDrill(dayId) {
  openPicker({
    title: 'حركة إحماء', hide: dayOf(dayId).warmup.map(w => w.exId),
    onpick(exId) {
      const drill = { id: uid(), exId, text: '', sec: app.store.exercise(exId).kind === 'time' ? 30 : 0 };
      patchDay(dayId, { warmup: [...dayOf(dayId).warmup, drill] });
      editDrill(dayId, drill);
    },
  });
}
function editDrill(dayId, drill) {
  let { text, sec } = drill, removed = false;
  const others = () => dayOf(dayId).warmup;
  const sheet = openSheet({
    title: app.store.exercise(drill.exId).ar,
    onClose: () => { if (!removed && (text !== drill.text || sec !== drill.sec)) patchDay(dayId, { warmup: others().map(w => w.id === drill.id ? { ...w, text, sec } : w) }); },
    body: () => [
      textField({ label: 'هتعمل قد إيه؟', value: text, placeholder: 'مثلاً: جولتين، 10 تكرارات', oninput: v => { text = v; } }),
      stepper({ label: 'مؤقت', value: sec, max: 900, step: 15, format: v => v ? clock(v) : 'من غير', onchange: v => { sec = v; } }),
      row({ icon: 'trash', class: 'danger', title: 'شيلها من الإحماء', onclick() { removed = true; sheet.close(); patchDay(dayId, { warmup: others().filter(w => w.id !== drill.id) }, 'اتشالت من الإحماء'); } }),
    ],
    footer: self => button({ class: 'big accent', text: 'تمام', onclick: () => self.close() }),
  });
}
