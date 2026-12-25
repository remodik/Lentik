// React 19 вызывает очистку callback-ref при снятии конкретного слоя.
const tabbable = 'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"], audio[controls], video[controls]';

// Пока открыт верхний диалог, фон остаётся недоступным даже после снятия
// нижнего (например, сервер ответил на запрос, пока открыт входящий звонок).
type Layer = { panel: HTMLElement; previous: Element | null; hidden: HTMLElement[] };
const layers: Layer[] = [];
const lockedByDialog = (element: HTMLElement) => layers.some(layer => layer.hidden.includes(element));

export function focusDialog(panel: HTMLElement | null) {
  if (!panel) return;
  const previous = document.activeElement;
  const hidden: HTMLElement[] = [];
  for (let child = panel; child.parentElement && child !== document.body; child = child.parentElement) {
    for (const sibling of Array.from(child.parentElement.children)) {
      if (sibling !== child && sibling instanceof HTMLElement &&
          (!sibling.inert || lockedByDialog(sibling)) && !sibling.matches('script, style, link')) {
        sibling.inert = true;
        hidden.push(sibling);
      }
    }
  }

  const layer = { panel, previous, hidden };
  layers.push(layer);
  const targets = () => Array.from(panel.querySelectorAll<HTMLElement>(tabbable)).filter(
    el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
      el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden',
  );
  panel.tabIndex = -1;
  if (!panel.contains(previous)) {
    (panel.querySelector<HTMLElement>('[data-autofocus]:not(:disabled)') ?? targets()[0] ?? panel).focus({preventScroll:true});
  }
  function cycle(e: KeyboardEvent) {
    if (e.key !== 'Tab' || layers.at(-1) !== layer || !panel || panel.closest('[inert]')) return;
    const items = targets();
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (index < 0 || (e.shiftKey ? index === 0 : index === items.length - 1)) {
      e.preventDefault();
      (items[e.shiftKey ? items.length - 1 : 0] ?? panel).focus();
    }
  }
  panel.addEventListener('keydown', cycle);
  return () => {
    const index = layers.indexOf(layer);
    if (index < 0) return;
    panel.removeEventListener('keydown', cycle);
    layers.splice(index, 1);
    for (const element of hidden) {
      // У закрывающегося слоя свой inert до конца анимации.
      if (!lockedByDialog(element) && !element.matches('.is-closing')) element.inert = false;
    }
    const next = layers[index];
    if (next) {
      next.previous = layer.previous;
      return;
    }
    const target = layer.previous;
    if (target instanceof HTMLElement && target.isConnected && !panel.contains(target)) {
      target.focus({preventScroll:true});
    }
    // Пока было открыто подтверждение, исходную кнопку могли заблокировать или убрать.
    const parent = layers.at(-1)?.panel;
    if (parent && !parent.contains(document.activeElement)) parent.focus({preventScroll:true});
  };
}
