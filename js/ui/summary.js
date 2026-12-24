// What a finished workout looks like: right after finishing, and later from the history.
import { button, h, icon } from './dom.js';
import { openPage } from './view.js';
import { openSheet, toast } from './sheet.js';
import { fieldsFor, notice, row, section, stat, stepper, thousands } from './parts.js';
import { editNote, editSet, TAG_NAMES } from './editors.js';
import { openPicker } from './picker.js';
import { changeChip, changeText } from './tools.js';
import { app } from './app-state.js';
import { WORDS, clock, count, dateText, duration, num, setText, toUnit, unitName } from '../format.js';
import { normalizeSet, uid } from '../model.js';

/** Medals of a workout, one per exercise with its strongest record first. */
function recordList(records) {
  const byEx = Map.groupBy(records, r => r.exId);
  return [...byEx].map(([exId, list]) => h('div', { class: 'medal-row' }, h('span', { class: 'medal' }, icon('medal', 24)),
    h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, app.store.exercise(exId).ar), h('span', { class: 'row-detail' }, list[0].text))));
}

const totals = sum => h('div', { class: 'stats' },
  stat(clock(sum.durationSec), 'المدة'), stat(num(sum.sets), 'جولة'),
  sum.volume ? stat(thousands(Math.round(toUnit(sum.volume, app.store.settings.unit))), 'الحجم', unitName(app.store.settings.unit))
    : sum.reps ? stat(num(sum.reps), 'تكرار') : stat(duration(sum.cardioSec || sum.holdSec, sum.cardioSec ? 'cardio' : 'time'), 'وقت التمرين'));

/** The page shown once, right after "إنهاء". */
export function openSummary(session) {
  const id = session.id;
  const page = openPage({
    title: 'ملخص التمرين', className: 'summary', keys: ['sessions'],
    body() {
      const s = app.store.session(id), sum = app.store.summary(s), next = app.store.next();
      return [
        h('div', { class: 'praise' }, h('span', { class: 'done-mark large' }, icon('check', 44)), h('h2', {}, sum.records.length ? 'عاش! كسرت أرقامك' : 'عاش! خلّصت'), h('p', {}, `${s.dayName} · ${dateText(s.date)}`)),
        totals(sum),
        sum.records.length ? section('أرقام جديدة', h('div', { class: 'card medals' }, recordList(sum.records))) : null,
        sum.changes.length ? section('مقارنة بآخر مرة', h('div', { class: 'card' }, sum.changes.map(change => {
          const ex = app.store.exercise(change.exId);
          return h('div', { class: 'row' }, h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, ex.ar)), changeChip(changeText(ex, change)));
        }))) : h('p', { class: 'hint' }, 'دي أول مرة للتمارين دي. من المرة الجاية هتشوف الفرق هنا.'),
        noteRow(s, app.store.saveSession.bind(app.store)),
        next.next && h('p', { class: 'hint' }, `التمرين الجاي: ${next.next.name}، ${whenText(next.nextIn)}.`),
        h('p', { class: 'hint saved' }, icon('check', 16), app.sync.status.pc ? app.sync.status.text : 'محفوظ على الموبايل'),
      ];
    },
    footer: () => button({ class: 'huge accent', text: 'تمام', onclick: () => page.close() }),
  });
}

export const whenText = days => days === 0 ? 'النهارده' : days === 1 ? 'بكرة' : days === 2 ? 'بعد بكرة' : `بعد ${count(days, WORDS.day)}`;

const noteRow = (s, save) => row({
  icon: 'note', class: 'card', title: s.note || 'أضف ملاحظة على التمرينة', onclick: () => editNote({
    title: 'ملاحظة على التمرينة', value: s.note, placeholder: 'نمت كويس؟ حاسس بإيه؟', wait: 500, onsave: note => save({ ...(app.store.session(s.id) ?? s), note }),
  }),
});

// ---------- one workout from the history, with editing ----------

/** `draft` is a workout that is not saved yet; it is stored with its first set. */
export function openSession(id, draft = null) {
  const read = () => app.store.session(id) ?? draft;
  const save = s => { if (app.store.session(id) || s.items.some(it => it.sets.length)) app.store.saveSession(s); else { draft = s; page.refresh(); } };
  const patchItem = (itemId, change) => { const s = read(); save({ ...s, items: s.items.map(it => it.id === itemId ? { ...it, ...change(it) } : it) }); };

  const addSet = (item, ex) => {
    const last = item.sets.at(-1) ?? app.store.history(ex.id)[0]?.sets[0];
    editSet({
      title: `جولة جديدة: ${ex.ar}`, ex, set: { kg: last?.kg ?? null, reps: last?.reps ?? null, sec: last?.sec ?? null, rir: null, tag: null },
      onsave(values) {
        const set = normalizeSet({ ...values, id: uid(), at: read().start });
        const key = fieldsFor(ex).at(-1).key;
        if (set?.[key] > 0) patchItem(item.id, it => ({ sets: [...it.sets, set] }));
      },
    });
  };
  const changeSet = (item, ex, set) => editSet({
    title: `تعديل: ${ex.ar}`, ex, set, onsave: values => patchItem(item.id, it => ({ sets: it.sets.map(x => x.id === set.id ? normalizeSet({ ...x, ...values }) ?? x : x) })),
    ondelete() {
      const before = read();
      patchItem(item.id, it => ({ sets: it.sets.filter(x => x.id !== set.id) }));
      toast('اتمسحت الجولة', { undo: () => save(before) });
    },
  });
  const removeItem = (item, ex) => {
    const before = read();
    save({ ...before, items: before.items.filter(it => it.id !== item.id) });
    toast(`اتمسح: ${ex.ar}`, { undo: () => save(before) });
  };
  const remove = () => {
    page.close();
    if (!app.store.session(id)) return;
    app.store.deleteSession(id);
    toast('اتمسحت التمرينة', { undo: () => app.store.restoreSession(id) });
  };
  const more = () => {
    const act = run => () => { sheet.close(); run(); };
    const sheet = openSheet({
      title: 'التمرينة',
      body: () => [
        row({ icon: 'calendar', title: 'غيّر التاريخ أو المدة', onclick: act(() => editTime(read(), save)) }),
        row({ icon: 'trash', class: 'danger', title: 'امسح التمرينة', detail: 'تقدر ترجّعها على طول', onclick: act(remove) }),
      ],
    });
  };

  const page = openPage({
    title: () => read()?.dayName || 'تمرينة', keys: ['sessions', 'exercises', 'settings'], className: 'session',
    actions: () => button({ class: 'icon-btn', icon: 'more', label: 'خيارات التمرينة', onclick: more }),
    body() {
      const s = read();
      if (!s || s.del) return h('p', { class: 'hint' }, 'التمرينة دي اتمسحت.');
      const sum = app.store.summary(s);
      return [
        h('p', { class: 'session-date' }, dateText(s.date)),
        totals(sum),
        s.dupOf && notice({
          icon: 'copy', title: 'التمرينة دي متسجلة مرتين', text: 'نسخة مكررة من التطبيق القديم، ومش محسوبة في أرقامك.',
          actions: [button({ class: 'small', text: 'امسحها', onclick: remove }), button({ class: 'small', text: 'دي تمرينة حقيقية', onclick: () => save({ ...read(), dupOf: null }) })],
        }),
        sum.records.length ? section('أرقام جديدة', h('div', { class: 'card medals' }, recordList(sum.records))) : null,
        s.items.map(item => {
          const ex = app.store.exercise(item.exId);
          let n = 0;
          return h('section', { class: 'card item-card' },
            h('header', {}, h('h2', {}, ex.ar), button({ class: 'icon-btn', icon: 'trash', label: `امسح ${ex.ar} من التمرينة`, onclick: () => removeItem(item, ex) })),
            item.note && h('p', { class: 'item-note' }, item.note),
            item.sets.map(set => h('button', { type: 'button', class: 'set set-done', onclick: () => changeSet(item, ex, set) },
              h('span', { class: `set-no ${set.tag ?? ''}` }, set.tag === 'warm' ? icon('flame', 16) : num(++n)),
              h('span', { class: 'set-value' }, setText(ex, set), set.tag && h('small', {}, TAG_NAMES[set.tag])),
              h('span', { class: 'set-past' }, set.rir !== null ? `فاضل ${num(set.rir)}` : ''), icon('edit', 16))),
            button({ class: 'text-btn', icon: 'plus', text: 'أضف جولة', onclick: () => addSet(item, ex) }));
        }),
        button({
          class: 'big quiet', icon: 'plus', text: 'أضف تمرين', onclick: () => openPicker({
            title: 'أضف تمرين', onpick(exId) {
              const item = { id: uid(), exId, note: '', group: null, goal: null, sets: [] }, s = read();
              save({ ...s, items: [...s.items, item] });
              addSet(item, app.store.exercise(exId));
            },
          }),
        }),
        noteRow(s, save),
      ];
    },
  });
  return page;
}

function editTime(session, save) {
  let { date } = session, length = Math.max(1, Math.round((session.end - session.start) / 60000));
  openSheet({
    title: 'التاريخ والمدة',
    body: () => [
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'التاريخ'), h('input', { class: 'field-input', type: 'date', value: date, max: app.store.today, oninput: e => { date = e.target.value || date; } })),
      stepper({ label: 'المدة', value: length, min: 1, max: 360, step: 5, format: minutesOnly, onchange: v => { length = v; } }),
    ],
    footer: sheet => button({
      class: 'big accent', text: 'احفظ', onclick() {
        const time = new Date(session.start), [y, m, d] = date.split('-').map(Number);
        const start = new Date(y, m - 1, d, time.getHours(), time.getMinutes()).getTime();
        sheet.close();
        save({ ...session, date, start, end: start + length * 60000 });
      },
    }),
  });
}
const minutesOnly = n => `${num(n)} د`;
