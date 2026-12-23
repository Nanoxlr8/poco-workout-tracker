// Pages and sheets as a stack that mirrors the browser history, so Android's back gesture always
// closes the top one. The stack is the truth; the history is brought in line after each change.
const layers = [];
let position = history.state?.layer ?? 0, travelling = false, due = false;
let onChange = () => {};

export const isWide = () => matchMedia('(min-width: 900px)').matches;
export const topLayer = () => layers.at(-1) ?? null;
export const openPages = () => layers.filter(l => !l.sheet);

/** Called with no arguments whenever the stack changes. */
export function watchLayers(fn) { onChange = fn; }

function align() {
  due = false;
  if (travelling) return;
  while (position < layers.length) history.pushState({ layer: ++position }, '');
  if (position > layers.length) {
    travelling = true;
    history.go(layers.length - position);
  }
}
// Waiting for the end of the tap lets "close one sheet, open another" cancel out.
const alignSoon = () => { if (!due) { due = true; queueMicrotask(align); } };

/** layer = {el, sheet, onClose(), beforeBack()?}. beforeBack returns true to stay open. */
export function pushLayer(layer) {
  layers.push(layer);
  onChange();
  alignSoon();
  return layer;
}

/** Close a layer together with everything above it. */
export function closeLayer(layer) {
  const from = layers.indexOf(layer);
  if (from === -1) return;
  const closed = layers.splice(from);
  onChange();
  for (const each of closed.reverse()) each.onClose();
  alignSoon();
}

/** What the back button does. */
export function goBack() {
  const layer = topLayer();
  if (layer && !layer.beforeBack?.()) closeLayer(layer);
}

addEventListener('popstate', event => {
  position = event.state?.layer ?? 0;
  if (travelling) travelling = false;
  else while (layers.length > position) {
    const before = layers.length;
    goBack();
    if (layers.length === before) break; // it asked to stay
  }
  alignSoon();
});
addEventListener('keydown', event => { if (event.key === 'Escape' && topLayer()) goBack(); });
alignSoon();
