// Puts the interface on the screen: the four tabs, whatever the app was opened with, and updates.
import { button, h } from './dom.js';
import { isWide, openPages, topLayer, watchLayers } from './nav.js';
import { dataChanged, refreshShown, setPagesHost } from './view.js';
import { ask, setOverlayHosts } from './sheet.js';
import { app } from './app-state.js';
import { homeView, lastTouch, watchInstall } from './home.js';
import { historyView } from './history.js';
import { progressView } from './progress.js';
import { settingsView } from './settings.js';
import { welcomeView } from './welcome.js';
import { confirmImport, confirmPairing } from './data.js';
import { openGym } from './gym.js';
import { ready } from '../main.js';
import { readLaunch } from '../sync.js';

const RESUME_WITHIN = 4 * 36e5; // an older unfinished workout waits on the home screen
const TABS = [
  ['home', 'dumbbell', 'التمرين', homeView], ['history', 'calendar', 'السجل', historyView],
  ['progress', 'chart', 'التقدم', progressView], ['settings', 'gear', 'الإعدادات', settingsView],
];

function mount() {
  const { store } = app, views = new Map(), tabs = h('div', { class: 'tabs' }), pages = h('div', { class: 'pages' });
  const sheets = h('div', { class: 'sheets' }), toasts = h('div', { class: 'toasts', role: 'status' });
  let shown = null;

  const show = name => {
    if (shown === name) { views.get(name).scroll.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    shown = name;
    if (!views.has(name)) {
      views.set(name, TABS.find(([id]) => id === name)[3]());
      tabs.append(views.get(name).el);
    }
    for (const [id, view] of views) view.el.hidden = id !== name;
    for (const el of bar.children) el.setAttribute('aria-current', el.dataset.tab === name ? 'page' : 'false');
    refreshShown();
  };
  const bar = h('nav', { class: 'tabbar', 'aria-label': 'الصفحات' }, TABS.map(([id, name, text]) =>
    button({ class: 'tab', icon: name, text, 'data-tab': id, onclick: () => show(id) })));
  setPagesHost(pages);
  setOverlayHosts(sheets, toasts);
  document.getElementById('app').replaceChildren(tabs, bar, pages, sheets, toasts);

  // Only the top layer takes taps and keyboard focus; on a wide screen pages sit beside the tabs.
  const arrange = () => {
    const open = openPages(), sheet = topLayer()?.sheet ?? false;
    tabs.inert = bar.inert = sheet || (open.length > 0 && !isWide());
    pages.inert = sheet;
    open.forEach((layer, i) => { layer.el.inert = i < open.length - 1; });
    for (const el of sheets.children) el.inert = el !== topLayer()?.el;
    document.body.classList.toggle('covered', open.length > 0);
  };
  watchLayers(arrange);
  matchMedia('(min-width: 900px)').addEventListener('change', () => { arrange(); refreshShown(); });

  store.subscribe(dataChanged);
  app.updater.onChange(() => dataChanged(new Set(['meta'])));
  app.sync.onChange(() => dataChanged(new Set(['sync'])));
  watchInstall(() => dataChanged(new Set(['meta'])));
  // A new day may start while the app is open.
  let { today } = store;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && today !== store.today) { today = store.today; dataChanged(new Set(['sessions'])); }
  });

  show('home');
  if (!store.settings.welcomed) document.getElementById('app').append(welcomeView());
  if (store.active && Date.now() - lastTouch(store.active) < RESUME_WITHIN) openGym();
}

/** A pairing code or old data in the address: always asks before doing anything. */
function handleLaunch(launch) {
  if (launch.type === 'pair') confirmPairing(launch.pairing);
  if (launch.type === 'import') confirmImport(launch.backup);
  if (launch.type === 'bad') ask({ title: 'الرابط ده مش شغال', text: launch.error, choices: [{ text: 'تمام', class: 'accent' }] });
}

// Scanning the PC's code while the app is open only changes the address.
addEventListener('hashchange', async () => {
  const { hash } = location;
  if (hash.length < 2) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  handleLaunch(await readLaunch(hash));
});

ready.then(parts => {
  Object.assign(app, parts);
  mount();
  handleLaunch(app.launch);
}).catch(error => {
  document.getElementById('app').replaceChildren(h('div', { class: 'boot-error' }, h('h1', {}, 'التطبيق ما فتحش'),
    h('p', {}, 'بياناتك زي ما هي على الموبايل. جرّب تفتحه تاني، ولو اتكررت ابعت السطر ده:'), h('code', { dir: 'ltr' }, String(error?.stack ?? error)),
    button({ class: 'big accent', text: 'افتحه تاني', onclick: () => location.reload() })));
});
