"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, X } from "lucide-react";
import { useExit } from "@/lib/useExit";
import { useConfirm } from "@/components/ConfirmDialog";
import NotificationItem from "@/components/NotificationItem";
import type { Notification } from "@/components/NotificationSystem";

type Props = {
  unread: number;
  notifications: Notification[];
  onClear: () => void;
  onClearAll: () => void;
  onDismiss: (id: string) => void;
  onChatOpen?: (chatId: string, notificationId: string) => void;
  onOpenCenter?: () => void;
};

export default function NotificationBell({
  unread,
  notifications,
  onClear,
  onClearAll,
  onDismiss,
  onChatOpen,
  onOpenCenter,
}: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const present = useExit(open ? true : null, panel);
  const { confirm } = useConfirm();

  function close() {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      if (!button.current || !panel.current) return;
      const rect = button.current.getBoundingClientRect();
      panel.current.style.setProperty("--notif-top", (rect.bottom + 8) + "px");
      panel.current.style.right = Math.max(8, window.innerWidth - rect.right) + "px";
    };
    position();
    panel.current?.querySelector<HTMLElement>("[data-close]")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || button.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  async function clearAll() {
    close();
    if (await confirm({ title: "Удалить все уведомления?", confirmLabel: "Удалить", tone: "danger" })) {
      onClearAll();
    }
  }

  return (
    <div className="notif-root" onKeyDown={event => {
      if (open && event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    }}>
      <button
        ref={button}
        className="notif-bell-btn ui-btn ui-btn-icon"
        onClick={() => setOpen(!open)}
        aria-label={unread ? `Уведомления, непрочитанных ${unread}` : "Уведомления"}
        aria-haspopup="dialog"
        aria-expanded={open}
        type="button"
      >
        <Bell className="w-5 h-5" aria-hidden />
        {unread > 0 && <span className="notif-badge">{unread}</span>}
      </button>

      {present && createPortal(
        <div
          ref={panel}
          inert={!open}
          className={`notif-panel lentik-popover ${open ? "" : "is-closing"}`}
          role="dialog"
          aria-label="Уведомления"
        >
          <div className="notif-center-head">
            <h2 className="font-display text-lg">Уведомления {notifications.length || ""}</h2>
            <button type="button" className="ui-btn ui-btn-icon shrink-0" data-close onClick={close} aria-label="Закрыть уведомления">
              <X className="w-5 h-5" aria-hidden />
            </button>
          </div>

          {notifications.length > 0 && (
            <div className="notif-center-actions">
              <button
                onClick={() => {
                  onClear();
                  panel.current?.querySelector<HTMLElement>("[data-close]")?.focus();
                }}
                className="ui-btn ui-btn-subtle"
                disabled={!unread}
                type="button"
              >
                Прочитать все
              </button>
              <button onClick={clearAll} className="ui-btn ui-btn-danger" type="button">
                Удалить все
              </button>
            </div>
          )}

          <div className="notif-list sidebar-scroll">
            {!notifications.length ? (
              <p className="text-center text-sm text-ink-500 p-4">Новых уведомлений пока нет</p>
            ) : notifications.slice(0, 6).map(item => (
              <NotificationItem key={item.id} item={item} onDismiss={onDismiss} onChatOpen={id => {
                close();
                onChatOpen?.(id, item.id);
              }} />
            ))}
          </div>

          <button
            onClick={() => {
              close();
              onOpenCenter?.();
            }}
            className="ui-btn ui-btn-subtle self-end mx-3 mb-3"
            type="button"
          >
            Открыть центр
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
