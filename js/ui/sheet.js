// Bottom sheets, questions and the undo message.
import { animate, button, fill, h, icon, keepFocus } from './dom.js';
import { closeLayer, pushLayer } from './nav.js';

let sheetsHost = null, toastHost = null;
export function setOverlayHosts(sheets, toasts) { sheetsHost = sheets; toastHost = toasts; }

/**
 * Open a sheet. body(sheet) returns its content and runs again on sheet.refresh().
 * Returns {el, close(), refresh()}.
 */
export function openSheet({ title, body, footer, className = '', onClose }) {
  const before = document.activeElement;
  const content = h('div', { class: 'sheet-body' }), foot = h('div', { class: 'sheet-foot' });
  const handle = h('div', { class: 'sheet-handle' });
  const panel = h('div', { class: 'sheet-panel', role: 'dialog', 'aria-modal': true, 'aria-label': title, tabindex: '-1' },
    handle, h('header', { class: 'sheet-head' }, h('h2', {}, title), button({ class: 'icon-btn', icon: 'close', label: 'اقفل', onclick: () => sheet.close() })),
    content, foot);
  const scrim = h('div', { class: 'scrim', onclick: () => sheet.close() });
  const root = h('div', { class: `sheet ${className}` }, scrim, panel);
  const sheet = {
    el: root, panel,
    close: () => closeLayer(layer),
    refresh: () => keepFocus(panel, () => {
      const top = content.scrollTop;
      fill(content, body(sheet));
      const buttons = [footer?.(sheet)].flat().filter(Boolean);
      foot.hidden = !buttons.length;
      fill(foot, buttons);
      content.scrollTop = top;
    }),
  };
  const layer = pushLayer({
    el: root, sheet: true,
    onClose() {
      onClose?.();
      root.inert = true;
      placeToast();
      animate(scrim, [{ opacity: 1 }, { opacity: 0 }], 180);
      animate(panel, [{ transform: getComputedStyle(panel).transform }, { transform: 'translateY(100%)' }], 200, { fill: 'forwards' }).then(() => root.remove());
      if (before?.isConnected) before.focus({ preventScroll: true });
    },
  });
  sheet.refresh();
  sheetsHost.append(root);
  placeToast();
  animate(scrim, [{ opacity: 0 }, { opacity: 1 }], 200);
  animate(panel, [{ transform: 'translateY(60%)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], 260);
  panel.focus({ preventScroll: true });
  dragToClose(handle, panel, sheet);
  dragToClose(panel.querySelector('.sheet-head'), panel, sheet);
  return sheet;
}

function dragToClose(grip, panel, sheet) {
  let startY = null, moved = 0;
  grip.addEventListener('pointerdown', event => {
    if (event.target.closest('button')) return;
    startY = event.clientY; moved = 0;
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove', event => {
    if (startY === null) return;
    moved = Math.max(0, event.clientY - startY);
    panel.style.transform = `translateY(${moved}px)`;
  });
  const end = () => {
    if (startY === null) return;
    startY = null;
    if (moved > 90) sheet.close();
    else {
      panel.style.transform = '';
      animate(panel, [{ transform: `translateY(${moved}px)` }, { transform: 'none' }], 200);
    }
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
}

/** A question with clear buttons: choices = [{text, icon, class, run}]. Closing it does nothing. */
export function ask({ title, text, choices }) {
  return openSheet({
    title, body: () => text && h('p', { class: 'ask-text' }, text),
    footer: sheet => choices.map(({ text: label, icon: name, class: cls = 'quiet', run }) =>
      button({ class: `big ${cls}`, icon: name, text: label, onclick: () => { sheet.close(); run?.(); } })),
  });
}

let toastTimer = null;
/** Keep the message just above whatever fills the bottom of the screen, so it never covers a key or the main button. */
function placeToast() {
  if (!toastHost.firstChild) return;
  const panel = [...sheetsHost.querySelectorAll('.sheet:not([inert]) .sheet-panel')].pop();
  const above = panel?.offsetTop; // unlike its box, this ignores the slide-in
  const bars = [...document.querySelectorAll('.tabbar, .panel, .view-footer, .sheet-foot')].filter(bar => bar.offsetHeight && !bar.closest('[inert]'));
  const edge = above > 80 ? above : Math.min(innerHeight, ...bars.map(bar => bar.getBoundingClientRect().top).filter(top => top > innerHeight * 0.35));
  toastHost.style.setProperty('--toast-bottom', `${innerHeight - edge + 12}px`);
}

/** A short message; with `undo` it stays six seconds and offers to take the action back. */
export function toast(text, { undo, icon: name = undo ? null : 'check' } = {}) {
  clearTimeout(toastTimer);
  const hide = () => { clearTimeout(toastTimer); fill(toastHost); };
  const el = h('div', { class: 'toast' }, name && icon(name, 20), h('span', { class: 'toast-text' }, text),
    undo && button({ class: 'toast-btn', icon: 'undo', text: 'تراجع', onclick: () => { hide(); undo(); } }));
  fill(toastHost, el);
  placeToast();
  animate(el, [{ transform: 'translateY(16px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 200);
  toastTimer = setTimeout(hide, undo ? 6000 : 2600);
}
export function hideToast() { clearTimeout(toastTimer); fill(toastHost); }
