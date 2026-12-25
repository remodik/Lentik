"use client";

import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { focusDialog } from "@/lib/focusDialog";
import { X } from "lucide-react";

const SIZES = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-2xl",
} as const;

// При гидратации начинаем с серверного снимка без портала.
// Последующие окна могут открываться сразу при первом рендере.
const subscribe = () => () => {};
const portalTarget = () => document.body;
const serverTarget = () => null;

/**
 * Базовый модальный примитив: затемнение + центрирование + закрытие по клику на
 * фон и Esc. Заменяет ручную сборку `fixed inset-0 bg-black/.. backdrop-blur`,
 * которая копировалась по компонентам. Все цвета — из токенов.
 */
export default function Modal({
  onClose,
  title,
  eyebrow,
  size = "md",
  closeOnBackdrop = true,
  busy = false,
  children,
  footer,
  ariaLabel,
}: {
  onClose: () => void;
  /** Заголовок в шапке. Если не задан — шапка не рендерится. */
  title?: string;
  /** Мелкая надпись над заголовком (uppercase). */
  eyebrow?: string;
  size?: keyof typeof SIZES;
  /** Блокировать закрытие по клику на фон (например, во время загрузки). */
  closeOnBackdrop?: boolean;
  /** На время сохранения запрещаем закрывать окно любым способом. */
  busy?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  ariaLabel?: string;
}) {
  const target = useSyncExternalStore(subscribe, portalTarget, serverTarget);
  const overlay = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => focusDialog(overlay.current), [target]);
  useLayoutEffect(() => {
    const dialog = overlay.current;
    if (!busy || !dialog || dialog.closest("[inert]")) return;
    // Браузер сбрасывает фокус при блокировке активного поля или кнопки.
    const active = document.activeElement;
    if (active === document.body || (dialog.contains(active) && active?.matches(":disabled"))) {
      dialog.focus({ preventScroll: true });
    }
  }, [busy, target]);

  if (!target) return null;
  return createPortal(
    <div
      ref={overlay}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.stopPropagation();
          event.preventDefault();
          if (!busy) onClose();
        }
      }}
      className="lentik-overlay-anim glass-modal-overlay fixed inset-0 z-[90] p-2 sm:p-4 flex items-center justify-center"
      onClick={(e) => { if (!busy && closeOnBackdrop && e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-busy={busy}
      aria-label={ariaLabel ?? title}
    >
      <div
        className={`lentik-dialog-anim glass-modal-panel w-full ${SIZES[size]} flex flex-col max-h-full p-4 sm:p-6`}
        onClick={(e) => e.stopPropagation()}
      >
        {title && (
          <div className="flex items-start justify-between gap-3 mb-2 shrink-0">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              {eyebrow && (
                <p className="text-sm leading-snug text-ink-400 font-body">
                  {eyebrow}
                </p>
              )}
              <h3 className="font-display text-xl text-ink-900 mt-0.5">{title}</h3>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="w-11 h-11 rounded-lg grid place-items-center text-ink-400 hover:text-ink-700 hover:bg-[var(--bg-surface)] transition shrink-0"
              aria-label="Закрыть"
            >
              <X className="w-5 h-5" aria-hidden />
            </button>
          </div>
        )}
        <div className="overflow-y-auto overscroll-contain sidebar-scroll min-h-[3rem] -mr-2 pr-2">
          {children}
        </div>
        {footer && <div className="flex flex-wrap gap-2 justify-end shrink-0 pt-3">{footer}</div>}
      </div>
    </div>,
    target,
  );
}
