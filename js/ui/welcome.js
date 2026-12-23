// The one screen of the first start: here is your program, keep it or change it.
import { animate, button, h, icon } from './dom.js';
import { createView } from './view.js';
import { notice } from './parts.js';
import { chooseBackup } from './data.js';
import { openProgram } from './program.js';
import { app } from './app-state.js';
import { WORDS, count, num } from '../format.js';

const KIND_TEXT = { train: 'تمرين', light: 'خفيف', recovery: 'استشفاء', rest: 'راحة' };

export function welcomeView() {
  const { store } = app;
  const leave = () => {
    unsubscribe();
    view.el.inert = true;
    animate(view.el, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.98)', opacity: 0 }], 200).then(() => view.el.remove());
  };
  const accept = () => store.saveSettings({ welcomed: true });
  const view = createView({
    title: () => store.meta.v1 ? 'كل تمارينك معاك' : 'جاهز لأول تمرين', className: 'welcome', keys: ['program', 'exercises', 'sessions'],
    body() {
      const old = store.meta.v1, { days, rotation } = store.program, byId = new Map(days.map(d => [d.id, d]));
      return [
        old ? notice({
          icon: 'check', class: 'good', title: `اتنقل ${count(old.sessions + old.recovered, WORDS.workout)} من النسخة القديمة`,
          text: [old.recovered > 0 && `منهم ${count(old.recovered, WORDS.workout)} كانت ضايعة ورجعت.`, old.duplicates > 0 && `ولقينا ${count(old.duplicates, WORDS.workout)} متسجلة مرتين، علّمنا عليها ومش محسوبة.`].filter(Boolean).join(' '),
        }) : h('p', { class: 'hero-sub' }, 'سجّل كل جولة بدوسة واحدة. بياناتك على موبايلك، وكل حاجة شغالة من غير نت.'),
        h('h2', { class: 'section-title' }, old ? 'ده برنامجك زي ما سبته' : 'ده البرنامج اللي هتمشي عليه'),
        h('ol', { class: 'welcome-plan' }, rotation.map((id, i) => {
          const day = byId.get(id);
          return h('li', { class: `kind-${day.kind}` }, h('span', { class: 'tick' }, num(i + 1)),
            h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, day.name), day.focus && h('span', { class: 'row-detail' }, day.focus)),
            h('span', { class: 'row-value' }, day.kind === 'train' || day.kind === 'light' ? count(day.items.length, WORDS.exercise) : KIND_TEXT[day.kind]));
        })),
        h('p', { class: 'hint' }, icon('info', 16), ' مش مربوط بأيام الأسبوع: لو فاتك يوم، البرنامج بيستناك.'),
      ];
    },
    footer: () => [
      button({ class: 'huge accent', text: 'امشي على البرنامج ده', onclick: accept }),
      h('div', { class: 'pair' }, button({ class: 'big quiet', text: 'عدّله الأول', onclick: () => { accept(); openProgram(); } }),
        button({ class: 'big quiet', text: 'عندي نسخة', onclick: chooseBackup })),
    ],
  });
  const unsubscribe = store.subscribe(() => { if (store.settings.welcomed) leave(); });
  return view.el;
}
