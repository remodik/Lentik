"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type ContextMenuItem = {
  type?: "item";
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
};

export type ContextMenuSeparator = { type: "separator" };
export type ContextMenuLabel = { type: "label"; label: string };

/** Переключаемый пункт (галочка). Клик НЕ закрывает меню: состояние
 * меняется оптимистично, а если onToggle отклонился — откатывается. */
export type ContextMenuCheck = {
  type: "check";
  label: string;
  checked: boolean;
  onToggle: (next: boolean) => void | Promise<void>;
  /** Цветная точка слева (например, цвет роли). */
  color?: string;
  disabled?: boolean;
  /** Подпись-пояснение (например, «только владелец»). */
  hint?: string;
};

/** Вложенное подменю (flyout), раскрывается по наведению/клику. */
export type ContextMenuSubmenu = {
  type: "submenu";
  label: string;
  icon?: LucideIcon;
  entries: (ContextMenuItem | ContextMenuCheck | ContextMenuSeparator | ContextMenuLabel)[];
};

export type ContextMenuEntry =
  | ContextMenuItem
  | ContextMenuSeparator
  | ContextMenuLabel
  | ContextMenuCheck
  | ContextMenuSubmenu;

type MenuSize = {
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
  width: number;
  height: number;
  margin: number;
  rowTop: number;
  submenuHeight: number;
};

export function menuPlacement({
  x, y, viewportWidth, viewportHeight, width, height, margin, rowTop, submenuHeight,
}: MenuSize) {
  const left = Math.max(margin, Math.min(x, viewportWidth - margin - width));
  const top = Math.max(margin, Math.min(y, viewportHeight - margin - height));
  const side = left + 2 * width <= viewportWidth - margin ? "right"
    : left - width >= margin ? "left" : "inside";
  const submenuTop = Math.max(margin - top, Math.min(rowTop, viewportHeight - top - margin - submenuHeight));
  return { left, top, side, submenuTop };
}

const SUBMENU_CLOSE_DELAY = 160;
const panelClass = [
  "w-64 max-w-[calc(100vw-var(--space-8))] max-h-[calc(100dvh-var(--space-8))]",
  "overflow-y-auto overscroll-contain sidebar-scroll rounded-[var(--radius-lg)]",
  "border border-[color:var(--border-glass-strong)] bg-[var(--bg-page)] bg-[image:linear-gradient(var(--bg-elevated),var(--bg-elevated))]",
  "p-[var(--space-4)] shadow-[var(--shadow-float)]",
].join(" ");
const rowClass = [
  "w-full flex items-center min-h-11 gap-[var(--space-5)] px-[var(--space-6)] py-[var(--space-4)]",
  "rounded-[var(--radius-md)] text-base sm:text-sm font-body text-left",
  "transition duration-[var(--dur-fast)] ease-[var(--ease-smooth)] disabled:opacity-60 disabled:cursor-not-allowed",
].join(" ");
const regularRow = `${rowClass} text-ink-700 hover:bg-[var(--bg-surface-strong)]`;
const labelClass = "min-w-0 flex-1 [overflow-wrap:anywhere]";

function focusFirst(panel: HTMLElement | null) {
  if (!panel) return;
  (panel.querySelector<HTMLElement>("button:enabled:not([data-back])") ?? panel).focus();
}

function moveFocus(panel: HTMLElement, key: string) {
  const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>("button:enabled"));
  if (!buttons.length) return;
  const index = buttons.findIndex((button) => button === document.activeElement);
  const last = buttons.length - 1;
  const next = key === "Home" ? 0 : key === "End" ? last
    : key === "ArrowUp" ? (index <= 0 ? last : index - 1)
    : (index + 1) % buttons.length;
  buttons[next].focus();
}

type MenuProps = {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
};

export default function ContextMenu(props: MenuProps) {
  // Провайдер создаёт новый список при каждом открытии. Даже при повторном
  // ПКМ до конца анимации старые галочки и таймеры относятся к прежнему меню.
  const [menu, setMenu] = useState({ entries: props.entries, id: 0 });
  if (menu.entries !== props.entries) setMenu({ entries: props.entries, id: menu.id + 1 });
  return <MenuPanel key={menu.id} {...props} />;
}

function MenuPanel({ x, y, entries, onClose }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const returnTarget = useRef<HTMLElement | null>(null);
  const [placement, setPlacement] = useState({ left: x, top: y, side: "inside", submenuTop: 0 });
  const [closing, setClosing] = useState(false);
  const [openSub, setOpenSub] = useState<{ index: number; hover: boolean } | null>(null);
  const subCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeEntry = openSub && entries[openSub.index];
  const submenu = activeEntry?.type === "submenu" ? activeEntry : null;
  const inside = placement.side === "inside";

  // Повторный клик блокируем до завершения запроса.
  const [checkOverrides, setCheckOverrides] = useState<Record<string, boolean>>({});
  const pendingChecks = useRef<Set<string>>(new Set());

  // Обе панели одной ширины. Если по сторонам нет места, показываем
  // подменю на месте основной панели, сохраняя её прокрутку для возврата.
  useLayoutEffect(() => {
    const root = ref.current;
    const main = mainRef.current;
    const sub = subRef.current;
    if (!root || !main) return;

    const measure = () => {
      const trigger = main.querySelector<HTMLElement>('[aria-expanded="true"]');
      setPlacement(menuPlacement({
        x, y, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
        width: root.offsetWidth, height: root.offsetHeight,
        margin: parseFloat(getComputedStyle(main).paddingLeft),
        rowTop: (trigger?.offsetTop ?? 0) - main.scrollTop,
        submenuHeight: sub?.offsetHeight ?? 0,
      }));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (sub) observer.observe(sub);
    window.addEventListener("resize", measure);
    main.addEventListener("scroll", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      main.removeEventListener("scroll", measure);
    };
  }, [x, y, openSub, inside]);

  useLayoutEffect(() => {
    if (document.activeElement instanceof HTMLElement && !ref.current?.contains(document.activeElement)) {
      previous.current = document.activeElement;
    }
    focusFirst(mainRef.current);
  }, [entries]);

  useLayoutEffect(() => {
    if (openSub && (!openSub.hover || inside)) focusFirst(subRef.current);
    if (!openSub && returnTarget.current) {
      returnTarget.current.focus();
      returnTarget.current = null;
    }
  }, [openSub, inside]);

  const handleClose = useCallback(() => {
    if (ref.current?.contains(document.activeElement)) previous.current?.focus({ preventScroll: true });
    setClosing(true);
  }, []);

  useLayoutEffect(() => {
    if (!closing) return;
    const transitions = ref.current?.getAnimations() ?? [];
    if (!transitions.length) {
      onClose();
      return;
    }
    let cancelled = false;
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (!cancelled) onClose();
    });
    return () => { cancelled = true; };
  }, [closing, onClose]);

  const cancelSubClose = useCallback(() => {
    if (subCloseTimer.current) {
      clearTimeout(subCloseTimer.current);
      subCloseTimer.current = null;
    }
  }, []);

  function scheduleSubClose() {
    if (!openSub?.hover) return;
    cancelSubClose();
    subCloseTimer.current = setTimeout(() => {
      if (subRef.current?.contains(document.activeElement)) backToMain();
      else setOpenSub(null);
    }, SUBMENU_CLOSE_DELAY);
  }

  useEffect(() => () => cancelSubClose(), [cancelSubClose]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) handleClose();
    };
    const onScroll = (e: Event) => {
      // Скролл внутри самого меню (например, длинный список ролей во
      // flyout) закрывать меню не должен — только скролл страницы за ним.
      if (ref.current?.contains(e.target as Node)) return;
      handleClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    // При открытии у края экрана браузер может ещё прокручивать список
    // к кнопке «Действия». Это событие относится к открытию самого меню.
    const frame = requestAnimationFrame(() => window.addEventListener("scroll", onScroll, true));
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [handleClose]);

  function backToMain() {
    cancelSubClose();
    returnTarget.current = mainRef.current?.querySelector<HTMLElement>('[aria-expanded="true"]') ?? null;
    setOpenSub(null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const { key } = event;
    const target = event.target as HTMLElement;
    const panel = target.closest<HTMLElement>('[role="menu"]');
    if (!panel) return;
    if (key === "Tab") {
      handleClose();
      return;
    }
    if (key === "Escape" || (key === "ArrowLeft" && submenu)) {
      if (submenu) backToMain();
      else handleClose();
    } else if (key === "ArrowRight" && target.getAttribute("aria-haspopup") === "menu") {
      target.click();
    } else if (["Home", "End", "ArrowUp", "ArrowDown"].includes(key)) {
      if (panel === mainRef.current) setOpenSub(null);
      moveFocus(panel, key);
    } else {
      // Enter и пробел активируют сфокусированную кнопку штатно.
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function toggleCheck(key: string, entry: ContextMenuCheck) {
    if (entry.disabled || pendingChecks.current.has(key)) return;
    const current = checkOverrides[key] ?? entry.checked;
    const next = !current;
    setCheckOverrides((p) => ({ ...p, [key]: next }));
    pendingChecks.current.add(key);
    Promise.resolve()
      .then(() => entry.onToggle(next))
      .catch(() => {
        // Ошибка — откатываем галочку; уведомление показывает вызывающий код.
        setCheckOverrides((p) => ({ ...p, [key]: current }));
      })
      .finally(() => {
        pendingChecks.current.delete(key);
      });
  }

  function renderCheck(entry: ContextMenuCheck, key: string) {
    const checked = checkOverrides[key] ?? entry.checked;
    return (
      <button
        key={key}
        type="button"
        role="menuitemcheckbox"
        aria-checked={checked}
        disabled={entry.disabled}
        onClick={() => toggleCheck(key, entry)}
        tabIndex={-1}
        className={regularRow}
      >
        {entry.color && (
          <span
            className="w-2.5 h-2.5 rounded-[var(--radius-full)] shrink-0"
            style={{ background: entry.color }}
            aria-hidden
          />
        )}
        <span className={labelClass}>
          {entry.label}
          {entry.hint && (
            <span className="block text-sm text-ink-400 leading-tight">{entry.hint}</span>
          )}
        </span>
        <span
          className={`w-4 h-4 shrink-0 rounded-[var(--radius-xs)] border grid place-items-center transition duration-[var(--dur-fast)] ease-[var(--ease-smooth)] ${
            checked
              ? "bg-ink-900 border-ink-900 text-ink-100"
              : "border-[color:var(--text-secondary)] text-transparent"
          }`}
          aria-hidden
        >
          <Check className="w-3 h-3" strokeWidth={3} />
        </span>
      </button>
    );
  }

  function renderLeaf(
    entry: ContextMenuItem | ContextMenuCheck | ContextMenuSeparator | ContextMenuLabel,
    key: string,
  ) {
    if (entry.type === "separator") {
      return <div key={key} className="my-1 h-px bg-[color:var(--border-glass)]" />;
    }
    if (entry.type === "label") {
      return (
        <p key={key} className="px-3 py-1 text-sm uppercase tracking-wider text-ink-400 font-body">
          {entry.label}
        </p>
      );
    }
    if (entry.type === "check") {
      return renderCheck(entry, key);
    }
    const Icon = entry.icon;
    return (
      <button
        key={key}
        type="button"
        role="menuitem"
        disabled={entry.disabled}
        tabIndex={-1}
        onClick={() => {
          if (entry.disabled) return;
          handleClose();
          entry.onClick();
        }}
        className={entry.danger
          ? `${rowClass} text-[color:var(--danger-fg-bold)] hover:bg-[var(--danger-bg-soft)]`
          : regularRow}
      >
        {Icon && <Icon className="w-4 h-4 shrink-0" strokeWidth={2.1} />}
        <span className={labelClass}>{entry.label}</span>
      </button>
    );
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={ref}
      inert={closing}
      className={`fixed z-[600] ${closing ? "context-menu-closing pointer-events-none" : "context-menu-enter"}`}
      style={{ left: placement.left, top: placement.top }}
      onKeyDown={onKeyDown}
    >
      <div ref={mainRef} role="menu" aria-label="Действия" tabIndex={-1} hidden={inside && !!submenu} className={panelClass}>
        {entries.map((entry, i) => {
          if (entry.type !== "submenu") return renderLeaf(entry, `leaf-${i}`);
          const Icon = entry.icon;
          const isOpen = openSub?.index === i;
          return (
            <button
              key={`sub-${i}`}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-haspopup="menu"
              aria-expanded={isOpen}
              onPointerEnter={(event) => {
                if (inside || event.pointerType !== "mouse") return;
                cancelSubClose();
                if (!isOpen) setOpenSub({ index: i, hover: true });
              }}
              onPointerLeave={scheduleSubClose}
              onClick={() => {
                cancelSubClose();
                if (isOpen && !openSub.hover) backToMain();
                else setOpenSub({ index: i, hover: false });
              }}
              className={`${regularRow} ${isOpen ? "bg-[var(--bg-surface-strong)]" : ""}`}
            >
              {Icon && <Icon className="w-4 h-4 shrink-0" strokeWidth={2.1} />}
              <span className={labelClass}>{entry.label}</span>
              <ChevronRight className="w-4 h-4 shrink-0 text-ink-400" strokeWidth={2.2} />
            </button>
          );
        })}
      </div>
      {submenu && (
        <div
          ref={subRef}
          role="menu"
          tabIndex={-1}
          aria-label={submenu.label}
          onPointerEnter={cancelSubClose}
          onPointerLeave={scheduleSubClose}
          className={`${panelClass} context-menu-enter ${inside ? "" : "absolute"}`}
          style={inside ? undefined : {
            top: placement.submenuTop,
            ...(placement.side === "left" ? { right: "100%" } : { left: "100%" }),
          }}
        >
          {inside && (
            <button data-back type="button" role="menuitem" tabIndex={-1} className={regularRow} onClick={backToMain}>
              <ChevronRight className="w-4 h-4 shrink-0 rotate-180" />
              Назад
              <span aria-hidden="true" className="ml-auto font-semibold [overflow-wrap:anywhere]">{submenu.label}</span>
            </button>
          )}
          {submenu.entries.map((entry, i) => renderLeaf(entry, `sub-${openSub?.index}-${i}`))}
        </div>
      )}
    </div>,
    document.body,
  );
}
