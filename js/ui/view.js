// Tabs and pages. A view rebuilds its content when the data it names changes, but only while it is
// on screen; hidden views catch up when they are shown again.
import { animate, button, fill, h, keepFocus } from './dom.js';
import { closeLayer, goBack, isWide, openPages, pushLayer } from './nav.js';

const views = new Set();
let pagesHost = null;
export function setPagesHost(el) { pagesHost = el; }

/**
 * spec = {title, keys, body(), actions?(), footer?(), className, back}. `title` may be a function;
 * `keys` are the store keys it shows.
 * Returns {el, scroll, refresh(), dirty}.
 */
export function createView(spec) {
  const heading = h('h1', { class: 'view-title', tabindex: '-1' }), actions = h('div', { class: 'view-actions' });
  const content = h('div', { class: 'view-content' }), scroll = h('div', { class: 'scroll' }, content), footer = h('footer', { class: 'view-footer' });
  const el = h('section', { class: `view ${spec.className ?? ''}` },
    h('header', { class: 'view-head' }, spec.back && button({ class: 'icon-btn', icon: 'back', label: 'رجوع', onclick: goBack }), heading, actions),
    scroll, footer);
  const view = {
    el, scroll, keys: spec.keys ?? [], dirty: false,
    refresh: () => keepFocus(el, () => {
      const top = scroll.scrollTop;
      view.dirty = false;
      heading.textContent = typeof spec.title === 'function' ? spec.title() : spec.title;
      fill(actions, spec.actions?.());
      fill(content, spec.body());
      const foot = [spec.footer?.()].flat().filter(Boolean);
      footer.hidden = !foot.length;
      fill(footer, foot);
      scroll.scrollTop = top;
    }),
  };
  scroll.addEventListener('scroll', () => el.classList.toggle('scrolled', scroll.scrollTop > 4), { passive: true });
  views.add(view);
  view.refresh();
  return view;
}

const showing = view => {
  const top = openPages().at(-1);
  return view.el.isConnected && !view.el.hidden && (isWide() || !top || top.view === view);
};
export function refreshShown() { for (const view of views) if (view.dirty && showing(view)) view.refresh(); }

/** Mark every view that shows one of the changed store keys. */
export function dataChanged(changed) {
  for (const view of views) if (view.keys.some(key => changed.has(key))) view.dirty = true;
  refreshShown();
}

/** Open a page on top of the current tab. `spec` as in createView, plus `nested` (keep the page under it) and onClose. */
export function openPage(spec) {
  if (isWide()) for (const page of openPages().slice(0, 1)) if (!spec.nested) closeLayer(page);
  const view = createView({ ...spec, back: true, className: `page ${spec.className ?? ''}` });
  pagesHost.append(view.el);
  animate(view.el, [{ transform: 'translateX(-28px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 220);
  const layer = pushLayer({
    el: view.el, view, sheet: false,
    onClose() {
      views.delete(view);
      spec.onClose?.();
      view.el.inert = true;
      animate(view.el, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-28px)', opacity: 0 }], 160).then(() => view.el.remove());
      refreshShown();
    },
  });
  view.el.querySelector('.view-title').focus({ preventScroll: true });
  return { ...view, close: () => closeLayer(layer) };
}
