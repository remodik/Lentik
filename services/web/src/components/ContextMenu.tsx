"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

function isItem(e: ContextMenuEntry): e is ContextMenuItem {
  return (!e.type || e.type === "item") && !(e as ContextMenuItem).disabled;
}

const SUBMENU_WIDTH = 230;
const SUBMENU_CLOSE_DELAY = 160;

/**
 * Генерик-рендерер контекстного меню. Позиционируется по
 * координатам курсора, закрывается по клику-вне/Esc/скроллу. Поддерживает
 * клавиатурную навигацию ↑/↓/Enter, подменю и чекбокс-пункты.
 */
export default function ContextMenu({
  x,
  y,
  entries,
  onClose,
}: {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number>(-1);
  const [closing, setClosing] = useState(false);

  // Открытое подменю: индекс записи + вертикальное смещение строки в меню.
  const [openSub, setOpenSub] = useState<{ index: number; rowTop: number } | null>(null);
  const subCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Оптимистичные значения галочек (ключ — "i" или "i-j" для подменю) и
  // защита от повторного клика, пока onToggle в полёте.
  const [checkOverrides, setCheckOverrides] = useState<Record<string, boolean>>({});
  const pendingChecks = useRef<Set<string>>(new Set());

  const actionableIdx = useMemo(
    () => entries.map((e, i) => (isItem(e) ? i : -1)).filter((i) => i >= 0),
    [entries],
  );

  const handleClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    setTimeout(() => {
      onClose();
    }, 120);
  }, [closing, onClose]);

  const cancelSubClose = useCallback(() => {
    if (subCloseTimer.current) {
      clearTimeout(subCloseTimer.current);
      subCloseTimer.current = null;
    }
  }, []);

  const scheduleSubClose = useCallback(() => {
    cancelSubClose();
    subCloseTimer.current = setTimeout(() => setOpenSub(null), SUBMENU_CLOSE_DELAY);
  }, [cancelSubClose]);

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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (openSub) {
          setOpenSub(null);
          return;
        }
        handleClose();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (actionableIdx.length === 0) return;
        const pos = actionableIdx.indexOf(active);
        const next =
          e.key === "ArrowDown"
            ? actionableIdx[(pos + 1 + actionableIdx.length) % actionableIdx.length]
            : actionableIdx[(pos - 1 + actionableIdx.length) % actionableIdx.length];
        setActive(next);
      }
      if (e.key === "Enter" && active >= 0) {
        const entry = entries[active];
        if (entry && isItem(entry)) {
          entry.onClick();
          handleClose();
        }
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [handleClose, active, actionableIdx, entries, openSub]);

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
        className="w-full flex items-center gap-[var(--space-5)] px-[var(--space-6)] py-[var(--space-4)] rounded-[var(--radius-md)] text-sm font-body transition duration-[var(--dur-fast)] ease-[var(--ease-smooth)] text-left text-ink-700 hover:bg-[var(--bg-surface-strong)] disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {entry.color && (
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ background: entry.color }}
            aria-hidden
          />
        )}
        <span className="truncate flex-1">
          {entry.label}
          {entry.hint && (
            <span className="block text-[10px] text-ink-400 leading-tight">{entry.hint}</span>
          )}
        </span>
        <span
          className={`w-4 h-4 shrink-0 rounded-[var(--radius-xs)] border grid place-items-center transition duration-[var(--dur-fast)] ease-[var(--ease-smooth)] ${
            checked
              ? "bg-ink-900 border-ink-900 text-ink-100"
              : "border-[color:var(--border-glass-strong)] text-transparent"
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
        <p key={key} className="px-3 py-1 text-[11px] uppercase tracking-wider text-ink-400 font-body">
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
        onClick={() => {
          if (entry.disabled) return;
          entry.onClick();
          handleClose();
        }}
        className={`w-full flex items-center gap-[var(--space-5)] px-[var(--space-6)] py-[var(--space-4)] rounded-[var(--radius-md)] text-sm font-body transition duration-[var(--dur-fast)] ease-[var(--ease-smooth)] text-left disabled:opacity-40 disabled:cursor-not-allowed ${
          entry.danger
            ? "text-[color:var(--danger-fg-bold)] hover:bg-[var(--danger-bg-soft)]"
            : "text-ink-700 hover:bg-[var(--bg-surface-strong)]"
        }`}
      >
        {Icon && <Icon className="w-4 h-4 shrink-0" strokeWidth={2.1} />}
        <span className="truncate">{entry.label}</span>
      </button>
    );
  }

  // Не выходим за правый/нижний край экрана.
  const left = typeof window !== "undefined" ? Math.min(x, window.innerWidth - 240) : x;
  const top =
    typeof window !== "undefined"
      ? Math.min(y, window.innerHeight - entries.length * 40 - 20)
      : y;

  // Куда раскрывать flyout: вправо, а у правого края экрана — влево.
  const subOpensLeft =
    typeof window !== "undefined" && left + 240 + SUBMENU_WIDTH > window.innerWidth;

  if (typeof document === "undefined") return null;

  // Портал в body + z-index выше модального диапазона: меню рендерилось
  // инлайново с z-[95], а модалки/лайтбокс портируются в body с z 150–400 и
  // идут позже в DOM — меню уходило под них. Портал также страхует от
  // backdrop-filter/transform у предков, которые делают их containing block
  // для position: fixed и «запирали» бы меню внутри стеклянной панели.
  return createPortal(
    <div
      ref={ref}
      className={`fixed z-[600] min-w-[210px] max-w-[280px] rounded-[var(--radius-lg)] border border-[color:var(--border-glass-strong)] bg-[color:var(--bg-elevated)] backdrop-blur-2xl p-[var(--space-3)] shadow-[var(--shadow-float)] ${closing ? "context-menu-closing" : "context-menu-enter"}`}
      style={{ left, top }}
      role="menu"
    >
      {entries.map((entry, i) => {
        if (entry.type === "submenu") {
          const Icon = entry.icon;
          const isOpen = openSub?.index === i;
          return (
            <div
              key={`sub-${i}`}
              className="relative"
              onMouseEnter={(e) => {
                cancelSubClose();
                const row = e.currentTarget as HTMLElement;
                setOpenSub({ index: i, rowTop: row.offsetTop });
                setActive(-1);
              }}
              onMouseLeave={scheduleSubClose}
            >
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={isOpen}
                onClick={(e) => {
                  // Для тач-устройств: клик открывает/закрывает flyout.
                  const row = e.currentTarget.parentElement as HTMLElement;
                  setOpenSub(isOpen ? null : { index: i, rowTop: row.offsetTop });
                }}
                className={`w-full flex items-center gap-[var(--space-5)] px-[var(--space-6)] py-[var(--space-4)] rounded-[var(--radius-md)] text-sm font-body transition duration-[var(--dur-fast)] ease-[var(--ease-smooth)] text-left text-ink-700 hover:bg-[var(--bg-surface-strong)] ${
                  isOpen ? "bg-[var(--bg-surface-strong)]" : ""
                }`}
              >
                {Icon && <Icon className="w-4 h-4 shrink-0" strokeWidth={2.1} />}
                <span className="truncate flex-1">{entry.label}</span>
                <ChevronRight className="w-3.5 h-3.5 shrink-0 text-ink-400" strokeWidth={2.2} />
              </button>

              {isOpen && (
                <div
                  role="menu"
                  // absolute относительно корня меню: он position:fixed и
                  // является containing block, а transform из анимации входа
                  // не ломает координаты (в отличие от вложенного fixed).
                  className="absolute rounded-[var(--radius-lg)] border border-[color:var(--border-glass-strong)] bg-[color:var(--bg-elevated)] backdrop-blur-2xl p-[var(--space-3)] shadow-[var(--shadow-float)] overflow-y-auto sidebar-scroll context-menu-enter"
                  style={{
                    top: -6,
                    width: SUBMENU_WIDTH,
                    maxHeight: Math.min(
                      340,
                      typeof window !== "undefined"
                        ? window.innerHeight - (top + (openSub?.rowTop ?? 0)) - 16
                        : 340,
                    ),
                    ...(subOpensLeft
                      ? { right: "calc(100% + 4px)" }
                      : { left: "calc(100% + 4px)" }),
                  }}
                  onMouseEnter={cancelSubClose}
                  onMouseLeave={scheduleSubClose}
                >
                  {entry.entries.map((sub, j) => renderLeaf(sub, `sub-${i}-${j}`))}
                </div>
              )}
            </div>
          );
        }
        if (entry.type === "separator" || entry.type === "label" || entry.type === "check") {
          return renderLeaf(entry, `leaf-${i}`);
        }
        const Icon = entry.icon;
        return (
          <button
            key={`${entry.label}-${i}`}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onMouseEnter={() => setActive(i)}
            onClick={() => {
              if (entry.disabled) return;
              entry.onClick();
              handleClose();
            }}
            className={`w-full flex items-center gap-[var(--space-5)] px-[var(--space-6)] py-[var(--space-4)] rounded-[var(--radius-md)] text-sm font-body transition duration-[var(--dur-fast)] ease-[var(--ease-smooth)] text-left disabled:opacity-40 disabled:cursor-not-allowed ${
              entry.danger
                ? "text-[color:var(--danger-fg-bold)] hover:bg-[var(--danger-bg-soft)]"
                : "text-ink-700 hover:bg-[var(--bg-surface-strong)]"
            } ${active === i && !entry.disabled ? (entry.danger ? "bg-[var(--danger-bg-soft)]" : "bg-[var(--bg-surface-strong)]") : ""}`}
          >
            {Icon && <Icon className="w-4 h-4 shrink-0" strokeWidth={2.1} />}
            <span className="truncate">{entry.label}</span>
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
