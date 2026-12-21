// React 19 вызывает очистку callback-ref при снятии конкретного слоя.
const tabbable = 'button, a[href], input, select, textarea, [tabindex], [contenteditable="true"], audio[controls], video[controls]';

export function focusDialog(panel: HTMLElement | null) {
  if (!panel) return;
  const previous = document.activeElement;
  const hidden: HTMLElement[] = [];
  for (let child = panel; child.parentElement && child !== document.body; child = child.parentElement) {
    for (const sibling of Array.from(child.parentElement.children)) {
      if (sibling !== child && sibling instanceof HTMLElement && !sibling.inert &&
          !sibling.matches('script, style, link')) {
        sibling.inert = true;
        hidden.push(sibling);
      }
    }
  }

  const targets = () => Array.from(panel.querySelectorAll<HTMLElement>(tabbable)).filter(
    el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') &&
      el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden',
  );
  panel.tabIndex = -1;
  if (!panel.contains(previous)) {
    (panel.querySelector<HTMLElement>('[data-autofocus]') ?? targets()[0] ?? panel).focus({preventScroll:true});
  }
  function cycle(e: KeyboardEvent) {
    if (e.key !== 'Tab' || !panel || panel.closest('[inert]')) return;
    const items = targets();
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (index < 0 || (e.shiftKey ? index === 0 : index === items.length - 1)) {
      e.preventDefault();
      (items[e.shiftKey ? items.length - 1 : 0] ?? panel).focus();
    }
  }
  panel.addEventListener('keydown', cycle);
  return () => {
    panel.removeEventListener('keydown', cycle);
    hidden.forEach(el => { el.inert = false; });
    if (previous instanceof HTMLElement && previous.isConnected && !panel.contains(previous)) {
      previous.focus({preventScroll:true});
    }
  };
}
