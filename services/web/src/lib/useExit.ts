import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * На время выхода оставляем только визуальный слой. Логическое состояние,
 * обработчики и фокус переключаются сразу. Повторный вход отменяет очистку.
 */
export function useExit<T>(value: T | null, ref: RefObject<HTMLElement | null>) {
  const [last, setLast] = useState(value);
  // Сохраняем новое значение до обновления DOM, без второго прохода layout-эффектов.
  if (value !== null && !Object.is(value, last)) setLast(value);

  useLayoutEffect(() => {
    if (value !== null || last === null) return;

    const panel = ref.current;
    if (!panel?.getAnimations || (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)) {
      setLast(null);
      return;
    }

    let cancelled = false;
    const finish = (transitions: Animation[]) => {
      if (!transitions.length) return setLast(null);
      void Promise.allSettled(transitions.map((animation) => animation.finished)).then(() => {
        if (!cancelled) setLast(null);
      });
    };
    const transitions = panel.getAnimations();
    // Стили выхода могли ещё не примениться. Проверяем один раз до отрисовки.
    let frame: number | undefined;
    if (panel.isConnected && !transitions.length) {
      frame = requestAnimationFrame(() => finish(panel.getAnimations()));
    } else {
      finish(transitions);
    }
    return () => {
      cancelled = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [value, last, ref]);

  return value ?? last;
}
