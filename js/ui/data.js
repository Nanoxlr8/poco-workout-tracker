// Backups, old data and the home PC: everything that brings workouts in or takes them out.
import { button, h, icon } from './dom.js';
import { ask, openSheet, toast } from './sheet.js';
import { empty, notice, row, textField } from './parts.js';
import { app } from './app-state.js';
import { WORDS, count, dateParts, dateText } from '../format.js';
import { localDate } from '../model.js';
import { backupFile, csvFile, download, parsePairing, readBackupFile, shareFile } from '../sync.js';

const welcomed = () => { if (!app.store.settings.welcomed) app.store.saveSettings({ welcomed: true }); };

// ---------- out ----------

export async function shareBackup() {
  const result = await shareFile(backupFile(app.store));
  if (result === 'downloaded') toast('النسخة نزلت في التنزيلات');
  if (result === 'shared') toast('النسخة اتبعتت');
}
export function saveBackup() { download(backupFile(app.store)); toast('النسخة نزلت في التنزيلات'); }
export function saveCsv() { download(csvFile(app.store)); toast('ملف الجدول نزل في التنزيلات'); }

/** Shown at home and during the workout while something could not be written; null when all is well. */
export const storageNotice = () => app.store.health.saved ? null : notice({
  icon: 'info', class: 'alarm', title: 'آخر تغيير لسه ما اتحفظش', text: 'مساحة التخزين مليانة. خد نسخة من بياناتك دلوقتي وفضّي مساحة على الموبايل.',
  actions: [button({ class: 'small accent', text: 'خد نسخة', onclick: shareBackup })],
});

// ---------- in ----------

/** Ask for a file and show what is in it before anything is added. */
export function chooseBackup() {
  const input = h('input', { type: 'file', accept: '.txt,.json,text/plain,application/json' });
  input.addEventListener('change', async () => {
    const parsed = await readBackupFile(input.files[0]);
    if (parsed.ok) confirmImport(parsed);
    else ask({ title: 'الملف ما اتفتحش', text: `${parsed.error}. بياناتك زي ما هي.`, choices: [{ text: 'اختار ملف تاني', class: 'accent', run: chooseBackup }] });
  });
  input.click();
}

export function confirmImport(parsed) {
  const { sessions, from, to, customExercises, program, skipped } = parsed.summary;
  const facts = [
    ['calendar', count(sessions, WORDS.workout), sessions ? from === to ? dateText(from) : `من ${dateText(from)} لحد ${dateText(to)}` : null],
    customExercises && ['dumbbell', `${count(customExercises, WORDS.exercise)} من إضافتك`],
    program && ['list', 'برنامج التمرين'],
    parsed.active && ['timer', 'تمرينة لسه ما خلصتش'],
    skipped && ['info', `${count(skipped, ['سجل تالف', 'سجلين تالفين', 'سجلات تالفة', 'سجل واحد تالف'])}، مش هتتضاف`],
  ].filter(Boolean);
  openSheet({
    title: 'تضيف البيانات دي؟',
    body: () => [facts.map(([name, title, detail]) => row({ icon: name, title, detail })),
      h('p', { class: 'hint' }, 'هتتضاف على اللي عندك، ومش هتمسح أي حاجة. وبناخد نسخة من بياناتك الأول.')],
    footer: sheet => button({
      class: 'big accent', text: 'أضفها', async onclick() {
        sheet.close();
        const { added, updated } = await app.store.importBackup(parsed);
        welcomed();
        toast(added ? `اتضافت ${count(added, WORDS.workout)}` : updated ? `اتحدثت ${count(updated, WORDS.workout)}` : 'كل اللي في الملف موجود عندك');
      },
    }),
  });
}

const REASONS = { migration: 'قبل نقل البيانات القديمة', import: 'قبل إضافة نسخة', sync: 'قبل مزامنة', clear: 'قبل مسح السجل', restore: 'قبل الرجوع لنسخة' };

export async function openSnapshots() {
  const list = await app.store.listSnapshots();
  const when = id => `${dateText(localDate(id))}، ${dateParts(id, { hour: 'numeric', minute: '2-digit' })}`;
  const sheet = openSheet({
    title: 'نسخ التطبيق التلقائية',
    body: () => list.length ? [
      h('p', { class: 'hint' }, 'التطبيق بياخد نسخة لوحده قبل أي خطوة كبيرة. الرجوع لنسخة بيبدّل اللي عندك باللي فيها، وتقدر ترجع فيه.'),
      list.map(s => row({ icon: 'undo', title: when(s.id), detail: `${REASONS[s.reason] ?? s.reason} · ${count(s.sessions, WORDS.workout)}`, onclick: () => { sheet.close(); confirmRestore(s, when(s.id)); } })),
    ] : empty('copy', 'لسه مفيش نسخ', 'أول نسخة هتتاخد لوحدها قبل أي استيراد أو مزامنة أو مسح.'),
  });
}
const confirmRestore = (snapshot, when) => ask({
  title: 'ترجع للنسخة دي؟', text: `${when}، فيها ${count(snapshot.sessions, WORDS.workout)}. اللي عندك دلوقتي هيتحفظ كنسخة هو كمان.`,
  choices: [{ text: 'ارجع لها', class: 'accent', icon: 'undo', run: async () => toast(await app.store.restoreSnapshot(snapshot.id) ? 'رجعنا للنسخة' : 'النسخة ما اتقرتش، ومفيش حاجة اتغيرت') }, { text: 'خليني زي ما أنا' }],
});

export const confirmClear = () => ask({
  title: 'تمسح كل التمارين؟', text: `${count(app.store.workouts.length, WORDS.workout)} هتتمسح من الموبايل، ومن الكمبيوتر لو مربوط. هناخد نسخة الأول وتقدر ترجعها من "نسخ التطبيق التلقائية".`,
  choices: [{ text: 'لأ، سيبها', class: 'accent' }, { text: 'امسح السجل', class: 'danger', icon: 'trash', run: async () => { await app.store.clearHistory(); toast('اتمسح السجل'); } }],
});

// ---------- the home PC ----------

/** `pairing` came from the PC's code. */
export const confirmPairing = pairing => ask({
  title: 'تربط الموبايل بالكمبيوتر ده؟', text: `عنوانه ${pairing.pc.split(':')[0]}. التمارين هتتجمع في الاتنين كل ما تكونوا على نفس الواي فاي. لو كروم سأل عن أجهزة الشبكة، دوس سماح.`,
  choices: [{ text: 'اربطهم', class: 'accent', icon: 'link', run: () => pair(pairing) }, { text: 'مش دلوقتي' }],
});

async function pair(pairing) {
  toast('بيتوصل بالكمبيوتر', { icon: 'sync' });
  const status = await app.sync.pair(pairing);
  if (status.state === 'ok') { welcomed(); toast(app.store.workouts.length ? `اتربطوا، وعندك ${count(app.store.workouts.length, WORDS.workout)}` : 'اتربطوا'); }
  else ask({ title: 'لسه ما اتوصلناش', text: `${status.text}. اتأكد إن ${'start_app.bat'} مفتوح على الكمبيوتر وإنكم على نفس الواي فاي.`, choices: [{ text: 'جرّب تاني', class: 'accent', icon: 'sync', run: () => syncNow() }, { text: 'بعدين' }] });
}
export async function syncNow() {
  toast('بيزامن', { icon: 'sync' });
  const status = await app.sync.syncNow({ interactive: true });
  toast(status.text, { icon: status.state === 'ok' ? 'check' : 'info' });
}

export function openPairing() {
  if (app.store.sync.pc) { openPaired(); return; }
  let text = '';
  const save = button({
    class: 'big accent', text: 'اربط', onclick() {
      const pairing = parsePairing(text);
      if (!pairing) { toast('الكود ناقص. اكتب العنوان وبعده مسافة وبعدها الكود', { icon: 'info' }); return; }
      sheet.close();
      pair(pairing);
    },
  });
  const step = (n, words) => h('li', {}, words);
  const sheet = openSheet({
    title: 'اربط الكمبيوتر',
    body: () => [
      h('ol', { class: 'steps' }, step(1, ['افتح ', h('bdi', { class: 'code' }, 'start_app.bat'), ' على الكمبيوتر.']),
        step(2, 'صوّر المربع اللي هيظهر بكاميرا الموبايل، والتطبيق هيفتح لوحده.'), step(3, 'دوس "اربطهم"، ولو كروم سأل عن أجهزة الشبكة دوس سماح.')),
      textField({ label: 'أو اكتب العنوان والكود بإيدك', dir: 'ltr', placeholder: '192.168.1.5:8080 ABCD1234', oninput: value => { text = value; } }),
    ],
    footer: () => save,
  });
}

function openPaired() {
  const { status } = app.sync, away = !['ok', 'syncing'].includes(status.state);
  const act = run => () => { sheet.close(); run(); };
  const sheet = openSheet({
    title: 'الكمبيوتر',
    body: () => [
      notice({ icon: away ? 'info' : 'check', class: away ? '' : 'good', title: status.text, text: status.pending ? `${count(status.pending, ['تغيير', 'تغييرين', 'تغييرات', 'تغيير واحد'])} مستنية تروح للكمبيوتر.` : null }),
      row({ icon: 'laptop', title: 'العنوان', value: h('bdi', {}, status.pc) }),
      row({ icon: 'close', class: 'danger', title: 'فك الربط', detail: 'التمارين هتفضل على الاتنين', onclick: act(() => { app.sync.unpair(); toast('اتفك الربط'); }) }),
    ],
    footer: () => button({ class: 'big accent', icon: 'sync', text: 'زامن دلوقتي', onclick: act(syncNow) }),
  });
}

export const savedLine = () => {
  const { store, sync } = app, bad = !store.health.saved;
  return h('span', { class: `saved-line ${bad ? 'bad' : ''}` }, icon(bad ? 'info' : 'check', 16), bad ? 'آخر تغيير لسه ما اتحفظش' : sync.status.text);
};
