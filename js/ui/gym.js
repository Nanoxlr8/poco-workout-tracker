// Gym mode: one exercise on screen, one big button per set, then the rest.
import { animate, button, fill, h, icon } from './dom.js';
import { closeLayer, pushLayer } from './nav.js';
import { ask, hideToast, openSheet, toast } from './sheet.js';
import { empty, fieldsFor, grip, holdable, notice, row, sortable, stepper } from './parts.js';
import { openKeypad } from './keypad.js';
import { openPicker } from './picker.js';
import { TAG_NAMES, editExercise, editNote, editSet, effortChips, tagChips } from './editors.js';
import { createRing, openPlates } from './tools.js';
import { storageNotice } from './data.js';
import { openSummary } from './summary.js';
import { openExercise } from './progress.js';
import { app } from './app-state.js';
import * as W from '../workout.js';
import { WORDS, clock, count, nextStep, num, plainText, setText, sets as setsText, signed } from '../format.js';
import { detectRecords, recordText, workingSets } from '../progress.js';
import { alertStatus, requestAlerts } from '../timer.js';

const HOLD_LEAD = 5; // seconds to grab the bar or get into position
const GUARD = 450; // a second tap in the same spot must not press the button that just appeared

let gym = null; // the open screen; there is only ever one

/** Start (or resume) a workout and open the screen. */
export function startGym(dayId) {
  app.store.start(dayId);
  openGym();
}

export function openGym() {
  if (gym || !app.store.active) return;
  gym = createGym();
  document.querySelector('.pages').append(gym.el);
  animate(gym.el, [{ transform: 'translateY(40px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 260);
  gym.layer = pushLayer({
    el: gym.el, sheet: false,
    onClose() {
      const { el, dispose } = gym;
      gym = null;
      dispose();
      el.inert = true;
      animate(el, [{ transform: 'none', opacity: 1 }, { transform: 'translateY(40px)', opacity: 0 }], 170).then(() => el.remove());
    },
  });
  gym.render();
}
const leave = () => gym && closeLayer(gym.layer);

const save = active => app.store.setActive(active);
const now = () => app.store.active;

/** The newest finished set of this workout, with the records it broke. */
function lastSet(active) {
  let found = null;
  for (const item of active.items) for (const set of item.sets) if (!found || (set.at ?? 0) >= (found.set.at ?? 0)) found = { item, set };
  if (!found) return null;
  const ex = app.store.exercise(found.item.exId);
  const done = active.items.filter(it => it.exId === ex.id).flatMap(it => it.sets).filter(s => s !== found.set && (s.at ?? 0) <= (found.set.at ?? 0));
  const records = detectRecords({ ex, set: found.set, history: app.store.history(ex.id), done: workingSets(done), bw: active.bw });
  return { ...found, ex, records };
}

function createGym() {
  let tag = null, drawn = null, quiet = false, guard = 0, mode = '', shownItem = null, celebrated = null;
  const ring = createRing(), cells = new Map();
  const elapsed = h('span', { class: 'gym-clock' }), place = h('span', { class: 'gym-place' }), track = h('span', { class: 'gym-track', 'aria-hidden': true });
  const finishButton = button({ class: 'gym-finish', text: 'إنهاء', onclick: () => finish() });
  const stage = h('div', { class: 'stage' }), panel = h('div', { class: 'panel' }), live = h('div', { class: 'sr', 'aria-live': 'assertive' });
  const el = h('section', { class: 'gym', 'aria-label': 'التمرين الحالي' },
    h('header', { class: 'gym-head' },
      button({ class: 'icon-btn', icon: 'down', label: 'ارجع للرئيسية، التمرين هيفضل شغال', onclick: leave }),
      h('button', { type: 'button', class: 'gym-list', onclick: () => openList() }, h('span', { class: 'gym-line' }, place, elapsed), track),
      finishButton),
    stage, panel, live);

  const free = () => performance.now() >= guard;
  const hold = () => { guard = performance.now() + GUARD; };
  const ringText = state => state.mode === 'work'
    ? state.lead ? [1, num(state.lead), 'استعد'] : [state.goal ? Math.max(0, 1 - state.elapsed / state.goal) : 1, clock(state.elapsed), state.goal && state.elapsed >= state.goal ? 'وصلت للهدف، كمّل أو خلّص' : `الهدف ${clock(state.goal)}`, state.goal > 0 && state.elapsed >= state.goal]
    : [state.left / (state.total || 1), clock(state.left), 'راحة'];

  // ---------- one set ----------

  /** Store a value without rebuilding the screen, so a held button keeps repeating. */
  function draft(itemId, patch) {
    quiet = true;
    save(W.setDraft(now(), itemId, patch));
    quiet = false;
    showValues();
  }
  function showValues() {
    const here = W.current(now());
    if (!here) return;
    for (const { field, number, unit } of cells.values()) {
      const value = field.show(here.values[field.key]);
      number.textContent = value === null ? '-' : num(value);
      number.classList.toggle('unset', value === null);
      unit.textContent = field.unit;
    }
    const line = stage.querySelector('.set-now .set-value');
    if (line) line.textContent = setText(app.store.exercise(here.item.exId), here.values) || '-';
  }

  /** The main button. The very first time with a weight, it asks for the number. */
  function complete() {
    const here = free() && W.current(now());
    if (!here) return;
    const { item, values } = here, ex = app.store.exercise(item.exId);
    if (ex.kind !== 'weight' || !ex.load || values.kg !== null) { record(item, values); return; }
    openKeypad({
      title: `هتشيل كام في ${ex.ar}؟`, fields: fieldsFor(ex).slice(0, 1), values, doneText: 'سجّل الجولة',
      onchange: ({ kg }) => draft(item.id, { kg }), ondone: ({ kg }) => record(item, { ...values, kg }),
    });
  }
  function record(item, values) {
    const ex = app.store.exercise(item.exId);
    const result = W.completeSet(now(), item.id, { ...values, tag });
    if (!result.set) { toast(ex.kind === 'time' || ex.kind === 'cardio' ? 'اكتب المدة الأول' : 'اكتب عدد التكرارات الأول', { icon: 'info' }); return; }
    tag = null;
    hold();
    save(result.active);
    const { records } = lastSet(now()) ?? { records: [] };
    app.feedback.play(records.length ? 'record' : 'set');
    if (!result.rest) toast(records.length ? recordText(ex, records[0]) : `اتسجلت: ${setText(ex, result.set)}`, { undo: () => undo(item.id, result.set.id) });
    else hideToast(); // the rest view has its own undo
  }
  const undo = (itemId, setId) => { if (now()) { hold(); save(W.undoSet(now(), itemId, setId)); } };

  function startWork(item, sec, kind) {
    if (!free()) return;
    hold();
    app.feedback.play('tap');
    save(W.startWork(now(), item.id, sec ?? 0, { lead: kind === 'time' ? HOLD_LEAD : 0 }));
  }
  function endWork(keep) {
    if (!free()) return;
    if (keep && W.workSeconds(now())) recordWork();
    else { hold(); save({ ...now(), work: null }); }
  }
  function recordWork() {
    const item = W.itemOf(now(), now().work.itemId);
    record(item, { ...W.prefill(now(), item.id), sec: W.workSeconds(now()) });
  }

  // ---------- drawing ----------

  function render() {
    const active = now();
    if (!active) { leave(); return; }
    drawn = active;
    const here = W.current(active), state = app.timer.state();
    const next = !here ? 'empty' : state.mode === 'work' ? 'work' : state.mode === 'rest' && state.left > 0 ? 'rest' : W.remaining(active).exercises ? 'set' : 'done';
    const changed = next !== mode || here?.item.id !== shownItem;
    if (changed && mode) hold();
    const direction = changed && next === mode ? 1 : 0;
    mode = next;
    shownItem = here?.item.id ?? null;
    el.dataset.mode = mode;
    place.textContent = active.items.length ? `تمرين ${num(active.itemIdx + 1)} من ${num(active.items.length)}` : active.dayName;
    fill(track, active.items.map((item, i) => h('i', { class: `${i === active.itemIdx ? 'now' : ''} ${item.skipped ? 'skipped' : ''}` },
      h('b', { vars: { '--done': Math.min(1, W.doneSets(item) / item.goal.sets) } }))));
    const top = stage.scrollTop;
    cells.clear();
    ({ empty: drawEmpty, set: drawSet, done: drawSet, rest: drawRest, work: drawWork })[mode](active, here);
    if (changed) {
      stage.scrollTop = 0;
      animate(stage, [{ transform: direction ? 'translateX(-24px)' : 'none', opacity: 0 }, { transform: 'none', opacity: 1 }], 200);
      animate(panel, [{ transform: 'translateY(14px)', opacity: 0.2 }, { transform: 'none', opacity: 1 }], 200);
    } else stage.scrollTop = top;
    const line = stage.querySelector('.set-now');
    if (line && line.offsetTop + line.offsetHeight > stage.clientHeight) stage.scrollTop = line.offsetTop - stage.clientHeight / 2;
    showValues();
    tick(state);
  }

  function drawEmpty() {
    fill(stage, empty('dumbbell', 'تمرين حر', 'أضف أي تمرين وابدأ، وكل جولة هتتسجل زي العادي.'));
    fill(panel, button({ class: 'huge accent', icon: 'plus', text: 'أضف أول تمرين', onclick: addExercise }));
  }

  function drawSet(active, here) {
    const { item, values, done } = here, ex = app.store.exercise(item.exId);
    const day = app.store.program.days.find(d => d.id === active.dayId);
    const hint = [ex.note, day?.items.find(it => it.exId === item.exId)?.note].filter(Boolean).join('، ');
    const partners = item.group ? active.items.filter(it => it.group === item.group && it !== item) : [];
    const warm = active.itemIdx === 0 && !W.totalDone(active) && day?.warmup.length ? day.warmup : null;
    fill(stage,
      storageNotice(),
      warm && row({
        icon: 'flame', class: 'warm-card', title: 'الإحماء الأول', value: `${num(warm.filter(w => active.warm[w.id]).length)} من ${num(warm.length)}`, onclick: () => openWarmup(warm),
      }),
      h('div', { class: 'ex-head' }, h('h1', { class: 'ex-name' }, ex.ar), ex.en && h('span', { class: 'ex-en', lang: 'en', dir: 'ltr' }, ex.en)),
      partners.length ? h('p', { class: 'ex-tag' }, icon('link', 18), `سوبر سيت مع ${partners.map(it => app.store.exercise(it.exId).ar).join(' و')}`) : null,
      item.reason && h('p', { class: 'ex-reason' }, icon('target', 18), item.reason),
      hint && h('p', { class: 'ex-hint' }, plainText(hint)),
      item.note && button({ class: 'note-line', icon: 'note', text: item.note, onclick: () => noteFor(item) }),
      setTable(item, ex, done));

    if (mode === 'done') {
      fill(panel, h('div', { class: 'all-done' }, h('span', { class: 'done-mark' }, icon('check', 32)), h('h2', {}, 'خلّصت كل التمارين')),
        button({ class: 'huge accent', text: 'احفظ وانهي التمرين', onclick: () => finish() }),
        h('div', { class: 'pair' }, button({ class: 'big quiet', icon: 'plus', text: 'أضف جولة', onclick: () => save(W.planSets(now(), item.id, item.goal.sets + 1)) }),
          button({ class: 'big quiet', icon: 'dumbbell', text: 'تمرين تاني', onclick: addExercise })));
      return;
    }
    const timed = ex.kind === 'time' || ex.kind === 'cardio', state = app.timer.state();
    const tool = (name, text, onclick) => button({ class: 'tool', icon: name, text, onclick });
    fill(panel,
      state.mode === 'rest' && state.over < 900 && h('p', { class: 'rest-over' }, icon('bell', 18), h('span')),
      done && h('p', { class: 'rest-over' }, icon('check', 18), 'التمرين ده خلص، أي جولة جديدة هتبقى زيادة'),
      fieldsFor(ex).map(field => valueRow(item, field)),
      timed
        ? [button({ class: 'huge accent', icon: 'play', text: 'ابدأ المؤقت', onclick: () => startWork(item, values.sec, ex.kind) }),
          button({ class: 'big quiet slim', icon: 'check', text: 'سجّلها من غير مؤقت', onclick: () => complete() })]
        : button({ class: 'huge accent complete', icon: 'check', text: tag === 'warm' ? 'تمت جولة الإحماء' : 'تمت الجولة', onclick: () => complete() }),
      h('div', { class: 'tools' }, tool('swap', 'بدّل', swap),
        ex.kind === 'weight' ? tool('plates', ex.equip === 'barbell' ? 'الأقراص' : 'إحماء', plates) : tool('skip', 'تخطّي', skip),
        tool('note', 'ملاحظة', () => noteFor(item)), tool('more', 'المزيد', openMore)));
  }

  function valueRow(item, field) {
    const read = () => field.show(W.prefill(now(), item.id)[field.key]);
    const move = by => {
      const before = read() ?? 0, next = Math.min(field.max, nextStep(before, by));
      if (next === before && read() !== null) return;
      app.feedback.play('tap');
      draft(item.id, { [field.key]: field.store(next) });
    };
    const number = h('bdi', { class: 'value-number' }), unit = h('span', { class: 'value-unit' });
    cells.set(field.key, { field, number, unit });
    return h('div', { class: 'value-row' },
      holdable(button({ class: 'value-btn', icon: 'minus', label: `قلّل ${field.label}` }), () => move(-field.step)),
      h('button', { type: 'button', class: 'value', 'aria-label': `اكتب ${field.label}`, onclick: () => typeValue(item, field) },
        h('span', { class: 'value-label' }, field.label), h('span', { class: 'value-line' }, number, unit)),
      holdable(button({ class: 'value-btn', icon: 'plus', label: `زوّد ${field.label}` }), () => move(field.step)));
  }
  function typeValue(item, field) {
    const ex = app.store.exercise(item.exId), fields = fieldsFor(ex);
    openKeypad({
      title: ex.ar, fields, start: fields.findIndex(f => f.key === field.key), values: W.prefill(now(), item.id),
      onchange: values => draft(item.id, Object.fromEntries(fields.map(f => [f.key, values[f.key]]))),
    });
  }

  function setTable(item, ex, done) {
    const before = app.store.history(ex.id)[0]?.sets ?? [];
    let n = 0;
    const past = i => h('span', { class: 'set-past' }, before[i] ? setText(ex, before[i]) : '');
    const finished = item.sets.map(set => {
      const i = set.tag === 'warm' ? null : n++;
      return h('button', { type: 'button', class: 'set set-done', onclick: () => changeSet(item, set) },
        h('span', { class: `set-no ${set.tag ?? ''}` }, i === null ? icon('flame', 16) : num(i + 1)), i === null ? h('span', { class: 'set-past' }, TAG_NAMES.warm) : past(i),
        h('span', { class: 'set-value' }, setText(ex, set), set.tag && set.tag !== 'warm' && h('small', {}, TAG_NAMES[set.tag])), icon('check', 20));
    });
    const open = Array.from({ length: Math.max(0, item.goal.sets - n) }, (_, k) => {
      const i = n + k, target = item.targets[Math.min(i, item.targets.length - 1)];
      return h('div', { class: `set ${k ? '' : 'set-now'}` }, h('span', { class: 'set-no' }, num(i + 1)), past(i),
        h('span', { class: 'set-value' }, target ? setText(ex, target) : ''));
    });
    return h('div', { class: 'sets' },
      h('div', { class: 'sets-head' }, h('span', {}, 'جولة'), h('span', {}, before.length ? 'المرة اللي فاتت' : ''), h('span', {}, 'النهارده')),
      finished, open);
  }
  function changeSet(item, set) {
    const ex = app.store.exercise(item.exId);
    editSet({
      title: `تعديل: ${ex.ar}`, ex, set,
      onsave: values => save(W.editSet(now(), item.id, set.id, values)),
      ondelete: () => {
        const before = now();
        save(W.removeSet(before, item.id, set.id));
        toast('اتمسحت الجولة', { undo: () => { const live = now(); if (live) save({ ...live, items: live.items.map(it => it.id === item.id ? { ...it, sets: before.items.find(b => b.id === item.id).sets } : it) }); } });
      },
    });
  }

  function drawRest(active, here) {
    const last = lastSet(active), { item, setIndex, values } = here, ex = app.store.exercise(item.exId);
    const record = last?.records[0], strength = last && !['time', 'cardio'].includes(last.ex.kind) && !last.ex.fixed;
    const medal = record && h('div', { class: 'record' }, h('span', { class: 'record-medal' }, icon('medal', 34), h('i'), h('i'), h('i'), h('i'), h('i'), h('i')),
      h('span', { class: 'record-text' }, h('strong', {}, recordText(last.ex, record)), h('span', {}, last.ex.ar)));
    fill(stage,
      medal,
      last && h('div', { class: 'just-done' }, icon('check', 20), h('span', {}, h('b', {}, setText(last.ex, last.set)), last.ex.id !== ex.id && h('small', {}, last.ex.ar)),
        button({ class: 'text-btn', icon: 'undo', text: 'تراجع', onclick: () => { if (free()) undo(last.item.id, last.set.id); } })),
      ring.el,
      alertOffer() ?? (strength && h('div', { class: 'effort' }, h('span', { class: 'effort-label' }, 'كان فاضل كام تكرار؟'),
        effortChips(last.set.rir, rir => { quiet = true; save(W.editSet(now(), last.item.id, last.set.id, { rir })); quiet = false; }))));
    if (medal && celebrated !== last.set.id) {
      celebrated = last.set.id;
      animate(medal.querySelector('.icon'), [{ transform: 'scale(.3) rotate(-25deg)', opacity: 0 }, { transform: 'scale(1.18) rotate(6deg)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], 620);
      medal.querySelectorAll('i').forEach((ray, i) => animate(ray, [
        { transform: `rotate(${i * 60}deg) translateY(-14px) scaleY(.2)`, opacity: 0 }, { transform: `rotate(${i * 60}deg) translateY(-25px) scaleY(1)`, opacity: 1, offset: 0.5 }, { transform: `rotate(${i * 60}deg) translateY(-34px) scaleY(.2)`, opacity: 0 }], 800, { delay: 180 }));
    }
    fill(panel,
      h('button', { type: 'button', class: 'next-card', onclick: () => openList() },
        h('span', { class: 'next-label' }, setIndex ? `الجولة ${num(setIndex + 1)} من ${num(item.goal.sets)}` : 'التمرين الجاي'),
        h('span', { class: 'next-name' }, ex.ar), h('span', { class: 'next-value' }, setText(ex, values))),
      h('div', { class: 'pair' },
        button({ class: 'big quiet', text: `${signed(-15)} ث`, label: `قلّل ${num(15)} ثانية`, onclick: () => app.timer.extend(-15) }),
        button({ class: 'big quiet', text: `${signed(30)} ث`, label: `زوّد ${num(30)} ثانية`, onclick: () => app.timer.extend(30) })),
      button({ class: 'huge accent', icon: 'skip', text: 'ابدأ دلوقتي', onclick: () => { if (free()) { hold(); app.timer.skip(); } } }));
  }

  /** Asked once, during a rest, when it is clear what the permission is for. */
  function alertOffer() {
    const { supported, permission } = alertStatus();
    if (!supported || permission !== 'default' || !app.store.settings.offerAlerts) return null;
    const answer = async yes => { if (yes) await requestAlerts(); app.store.saveSettings({ offerAlerts: false }); if (gym) render(); };
    return notice({
      icon: 'bell', class: 'offer', title: 'أرنّ لك والشاشة مقفولة؟', actions: [
        button({ class: 'small accent', text: 'فعّل التنبيه', onclick: () => answer(true) }), button({ class: 'small', text: 'لأ', onclick: () => answer(false) })],
    });
  }

  function drawWork(active) {
    const item = W.itemOf(active, active.work.itemId), ex = app.store.exercise(item.exId), { kg } = W.prefill(active, item.id);
    fill(stage, h('div', { class: 'ex-head center' }, h('h1', { class: 'ex-name' }, ex.ar), h('span', { class: 'ex-en' }, `الجولة ${num(W.doneSets(item) + 1)} من ${num(Math.max(item.goal.sets, W.doneSets(item) + 1))}${kg ? ` · ${setText(ex, { kg })}` : ''}`)), ring.el);
    fill(panel, button({ class: 'huge accent', icon: 'check', text: 'خلّصت', onclick: () => endWork(true) }),
      button({ class: 'big quiet', text: 'الغي المؤقت', onclick: () => endWork(false) }));
  }

  function tick(state) {
    if (!now()) return;
    elapsed.textContent = clock((Date.now() - now().start) / 1000);
    if ((mode === 'rest' && !(state.mode === 'rest' && state.left > 0)) || (mode === 'set' && state.mode === 'rest' && state.left > 0) || (mode === 'work') !== (state.mode === 'work')) {
      if (mode === 'rest' && state.over >= 0 && state.over < 3) live.textContent = 'الراحة خلصت';
      render();
      return;
    }
    if (mode === 'rest' || mode === 'work') ring.show(...ringText(state));
    const over = panel.querySelector('.rest-over span');
    if (over && state.mode === 'rest') over.textContent = state.over < 3 ? 'الراحة خلصت، يلا' : `الراحة خلصت من ${clock(state.over)}`;
  }

  // ---------- sheets ----------

  const here = () => W.current(now());
  const addExercise = () => openPicker({ title: 'أضف تمرين للنهارده', onpick: exId => save(W.addExercise(now(), exId, app.store.context())) });
  const swap = () => {
    const { item } = here();
    openPicker({
      title: 'بدّل للنهارده بس', like: item.exId, hide: [item.exId],
      onpick: exId => {
        const before = now();
        save(W.swapExercise(before, item.id, exId, app.store.context()));
        toast(`بدّلنا لـ ${app.store.exercise(exId).ar}، البرنامج زي ما هو`, { undo: () => now() && save({ ...before, items: before.items }) });
      },
    });
  };
  const skip = () => {
    const { item } = here(), before = now();
    save(W.skipExercise(before, item.id));
    toast(`اتخطّى: ${app.store.exercise(item.exId).ar}`, { undo: () => now() && save(W.skipExercise(now(), item.id, false)) });
  };
  const noteFor = item => editNote({
    title: 'ملاحظة على التمرين', value: W.itemOf(now(), item.id).note, placeholder: 'مثلاً: المسكة أوسع شوية',
    onsave: text => save(W.setNote(now(), item.id, text)),
  });
  const plates = () => {
    const { item, values } = here();
    openPlates({
      ex: app.store.exercise(item.exId), kg: values.kg,
      onwarm: set => { const result = W.completeSet(now(), item.id, set); save({ ...result.active, draft: now().draft }); hideToast(); app.feedback.play('set'); },
    });
  };

  function openMore() {
    const { item } = here(), ex = app.store.exercise(item.exId);
    const act = run => () => { sheet.close(); run(); };
    const sheet = openSheet({
      title: ex.ar,
      body: () => {
        const live = W.itemOf(now(), item.id);
        return [
          stepper({ label: 'جولات النهارده', value: live.goal.sets, min: Math.max(1, W.doneSets(live)), max: 30, onchange: n => save(W.planSets(now(), item.id, n)) }),
          stepper({ label: 'الراحة', detail: 'للنهارده بس', value: live.goal.rest, max: 300, step: 15, format: clock, onchange: rest => save({ ...now(), items: now().items.map(it => it.id === item.id ? { ...it, goal: { ...it.goal, rest } } : it) }) }),
          !ex.fixed && h('div', { class: 'labelled' }, h('span', {}, 'نوع الجولة الجاية'), tagChips(tag, value => { tag = value; render(); })),
          row({ icon: 'plus', title: 'أضف تمرين', onclick: act(addExercise) }),
          item.group
            ? row({ icon: 'link', title: 'فك السوبر سيت', onclick: act(() => save(ungroup(item.group))) })
            : now().items.length > 1 && row({ icon: 'link', title: 'اعمله سوبر سيت', detail: 'تمرينين ورا بعض والراحة بعدهم', onclick: act(() => pickPartner(item)) }),
          row({ icon: 'chart', title: 'تاريخ التمرين وأرقامه', onclick: act(() => openExercise(ex.id)) }),
          row({ icon: 'sliders', title: 'الوحدة ومقدار الزيادة', onclick: act(() => editExercise(ex)) }),
          row({ icon: 'skip', title: 'تخطّي التمرين النهارده', onclick: act(skip) }),
          row({ icon: 'note', title: 'ملاحظة على التمرينة كلها', onclick: act(() => editNote({ title: 'ملاحظة على التمرينة', value: now().note, placeholder: 'نمت كويس؟ حاسس بإيه؟', onsave: text => save(W.setNote(now(), null, text)) })) }),
          row({ icon: 'trash', class: 'danger', title: 'الغي التمرينة كلها', onclick: act(discard) }),
        ];
      },
    });
  }
  const ungroup = group => ({ ...now(), items: now().items.map(it => it.group === group ? { ...it, group: null } : it) });

  function pickPartner(item) {
    const others = now().items.filter(it => it.id !== item.id && !W.isItemDone(it));
    const sheet = openSheet({
      title: 'سوبر سيت مع مين؟',
      body: () => others.length ? others.map(it => row({ title: app.store.exercise(it.exId).ar, detail: setsText(it.goal.sets), onclick: () => { sheet.close(); save(W.groupExercises(now(), [item.id, it.id])); } }))
        : empty('link', 'مفيش تمرين تاني لسه مخلصش', 'أضف تمرين الأول وبعدين اربطهم.'),
    });
  }

  function openWarmup(drills) {
    let running = null, timer = null;
    const stop = () => { clearInterval(timer); running = null; };
    const sheet = openSheet({
      title: 'الإحماء', onClose: stop,
      body: () => drills.map(drill => {
        const done = !!now()?.warm[drill.id], left = running?.id === drill.id ? Math.max(0, Math.ceil((running.end - Date.now()) / 1000)) : null;
        return h('div', { class: `drill ${done ? 'done' : ''}` },
          h('button', { type: 'button', class: 'drill-main', role: 'checkbox', 'aria-checked': done, onclick: () => { app.feedback.play('tap'); save(W.toggleWarmup(now(), drill.id)); sheet.refresh(); } },
            h('span', { class: 'tick' }, icon('check', 20)), h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, app.store.exercise(drill.exId).ar), h('span', { class: 'row-detail' }, plainText(drill.text)))),
          drill.sec > 0 && button({
            class: 'small', icon: left === null ? 'timer' : 'stop', text: clock(left ?? drill.sec),
            onclick: () => {
              if (left !== null) { stop(); sheet.refresh(); return; }
              stop();
              running = { id: drill.id, end: Date.now() + drill.sec * 1000 };
              timer = setInterval(() => {
                if (running && Date.now() >= running.end) { stop(); app.feedback.play('work'); if (now() && !now().warm[drill.id]) save(W.toggleWarmup(now(), drill.id)); }
                sheet.refresh();
              }, 500);
              sheet.refresh();
            },
          }));
      }),
      footer: () => button({ class: 'big accent', text: 'يلا نبدأ', onclick: () => sheet.close() }),
    });
  }

  function openList() {
    const sheet = openSheet({
      title: now().dayName, className: 'tall',
      body: () => {
        const active = now(), list = h('div', { class: 'sort-list' }, active.items.map((item, i) => {
          const ex = app.store.exercise(item.exId), n = W.doneSets(item);
          const state = item.skipped ? 'متخطّي' : `${num(n)} من ${setsText(item.goal.sets)}`;
          return h('div', { class: `sort-item ${i === active.itemIdx ? 'current' : ''} ${W.isItemDone(item) ? 'finished' : ''}` },
            h('button', { type: 'button', class: 'sort-main', onclick: () => { sheet.close(); goTo(i); } },
              h('span', { class: 'tick' }, W.isItemDone(item) && !item.skipped ? icon('check', 18) : num(i + 1)),
              h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, ex.ar), h('span', { class: 'row-detail' }, item.group && icon('link', 14), state))),
            active.items.length > 1 && grip(ex.ar));
        }));
        return [sortable(list, (from, to) => { save(W.moveExercise(now(), from, to)); sheet.refresh(); }),
          button({ class: 'big quiet', icon: 'plus', text: 'أضف تمرين', onclick: () => { sheet.close(); addExercise(); } })];
      },
    });
  }
  const goTo = index => {
    const active = now(), item = active.items[index];
    save(W.goTo(item?.skipped ? W.skipExercise(active, item.id, false) : active, index));
  };

  // ---------- the end ----------

  function finish() {
    if (!free() || !now()) return;
    if (W.workSeconds(now())) recordWork(); // he walked and pressed this instead of "خلّصت"
    if (!W.totalDone(now())) {
      ask({ title: 'لسه مسجلتش أي جولة', text: 'تكمّل التمرين ولا تلغيه؟', choices: [{ text: 'كمّل التمرين', class: 'accent' }, { text: 'الغي التمرينة', icon: 'trash', run: throwAway }] });
      return;
    }
    const open = W.remaining(now()).sets;
    if (open) {
      ask({
        title: `${open === 1 ? 'جولة واحدة لسه ما اتعملتش' : `${setsText(open)} لسه ما اتعملتش`}`, text: 'اللي سجّلته محفوظ في الحالتين.',
        choices: [{ text: 'كمّل التمرين', class: 'accent' }, { text: 'خلّص واحفظ كده', icon: 'check', run: close }],
      });
      return;
    }
    close();
  }
  function close() {
    const session = app.store.finish();
    if (!session) return;
    hideToast();
    leave();
    openSummary(session);
  }
  const discard = () => ask({
    title: 'تلغي التمرينة كلها؟', text: W.totalDone(now()) ? `هتخسر ${count(W.totalDone(now()), WORDS.set)} سجّلتها النهارده.` : 'لسه مفيش جولات متسجلة.',
    choices: [{ text: 'لأ، كمّل', class: 'accent' }, { text: 'أيوه، الغيها', icon: 'trash', class: 'danger', run: throwAway }],
  });
  function throwAway() { hideToast(); app.store.discard(); }

  swipe(stage, by => {
    const to = now().itemIdx + by;
    if (to >= 0 && to < now().items.length && mode !== 'work') { save(W.goTo(now(), to)); return true; }
    return false;
  });
  const stopTimer = app.timer.onTick(state => { if (gym && mode) tick(state); });
  const seconds = setInterval(() => { if (now() && !document.hidden) elapsed.textContent = clock((Date.now() - now().start) / 1000); }, 1000);
  const stopStore = app.store.subscribe(changed => {
    // The timer hears of a change first and may have drawn it already.
    const mine = changed.has('settings') || changed.has('exercises') || (changed.has('active') && now() !== drawn);
    if (gym && !quiet && mine) render();
  });
  return { el, render, dispose() { stopTimer(); stopStore(); clearInterval(seconds); } };
}

/** Horizontal swipe that follows the finger. In Arabic the next exercise comes from the left. */
function swipe(el, go) {
  let start = null, dx = 0;
  el.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') { start = { x: e.clientX, y: e.clientY, sideways: false }; dx = 0; } });
  el.addEventListener('pointermove', e => {
    if (!start) return;
    dx = e.clientX - start.x;
    if (!start.sideways && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(e.clientY - start.y) * 1.6) { start.sideways = true; el.setPointerCapture(e.pointerId); }
    if (start.sideways) { el.style.transform = `translateX(${dx * 0.6}px)`; el.style.opacity = String(1 - Math.min(0.6, Math.abs(dx) / 400)); }
  });
  const end = () => {
    if (!start) return;
    const { sideways } = start;
    start = null;
    el.style.transform = el.style.opacity = '';
    if (!sideways) return;
    if (Math.abs(dx) < 60 || !go(dx > 0 ? 1 : -1)) animate(el, [{ transform: `translateX(${dx * 0.6}px)` }, { transform: 'none' }], 220);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
