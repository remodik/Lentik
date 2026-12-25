"use client";

import { useRef, useState } from "react";
import { Bell, X } from "lucide-react";
import { focusDialog } from "@/lib/focusDialog";
import { useExit } from "@/lib/useExit";
import NotificationItem from "@/components/NotificationItem";
import type { Notification } from "@/components/NotificationSystem";
import { useConfirm } from "@/components/ConfirmDialog";

type Props = {
  open: boolean;
  notifications: Notification[];
  unread: number;
  countsByType: Record<Notification["type"], number>;
  onClose: () => void;
  onDismiss: (id: string) => void;
  onClearUnread: () => void;
  onClearAll: () => void;
  onChatOpen?: (chatId: string, notificationId: string) => void;
};

type FilterKey = "all" | "unread" | "members" | Exclude<Notification["type"], "member_joined" | "member_kicked">;

export default function NotificationCenter({
  open,
  notifications,
  unread,
  countsByType,
  onClose,
  onDismiss,
  onClearUnread,
  onClearAll,
  onChatOpen,
}: Props) {
  const [filter, setFilter] = useState<FilterKey>("all");
  const drawer = useRef<HTMLDivElement>(null);
  const present = useExit(open ? true : null, drawer);
  const { confirm } = useConfirm();
  if (!present) return null;

  const tabs: [FilterKey, string, number][] = [
    ["all", "Все", notifications.length],
    ["unread", "Непрочитанные", unread],
    ["mention", "Упоминания", countsByType.mention],
    ["calendar_event", "Календарь", countsByType.calendar_event],
    ["members", "Участники", countsByType.member_joined + countsByType.member_kicked],
    ["capsule_opened", "Капсулы", countsByType.capsule_opened],
    ["info", "Системные", countsByType.info],
  ];
  const active = tabs.some(([key, , count]) => key === filter && count) ? filter : "all";
  const filtered = notifications.filter(item => {
    if (active === "all") return true;
    if (active === "unread") return !item.read;
    if (active === "members") return item.type === "member_joined" || item.type === "member_kicked";
    return item.type === active;
  });

  async function clearAll() {
    if (await confirm({ title: "Удалить все уведомления?", confirmLabel: "Удалить", tone: "danger" })) {
      drawer.current?.querySelector<HTMLElement>("[data-close]")?.focus();
      setFilter("all");
      onClearAll();
    }
  }

  return (
    <div
      ref={open ? focusDialog : undefined}
      className={`notif-center-overlay lentik-overlay-anim ${open ? "" : "is-closing"}`}
      inert={!open}
      onClick={event => { if (event.currentTarget === event.target) onClose(); }}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={drawer}
        className={`notif-center-drawer ${open ? "" : "is-closing"}`}
        role="dialog"
        aria-label="Центр уведомлений"
        aria-modal="true"
      >
        <div className="notif-center-head">
          <div className="min-w-0">
            <h2 className="font-display text-xl leading-snug">Центр уведомлений</h2>
            {notifications.length > 0 && (
              <p className="text-sm text-[color:var(--text-secondary)]" role="status">
                Всего {notifications.length} · Непрочитанных {unread}
              </p>
            )}
          </div>
          <button onClick={onClose} data-close className="ui-btn ui-btn-icon shrink-0" type="button" aria-label="Закрыть центр уведомлений">
            <X className="w-5 h-5" aria-hidden />
          </button>
        </div>

        {notifications.length > 0 && (
          <>
            <div className="notif-center-tabs sidebar-scroll" role="group" aria-label="Фильтры">
              {tabs.map(([key, label, count]) => count > 0 && (
                <button
                  key={key}
                  className="notif-center-tab"
                  onClick={() => setFilter(key)}
                  type="button"
                  aria-pressed={active === key}
                >
                  {label} <span className="tabular-nums">{count}</span>
                </button>
              ))}
            </div>

            <div className="notif-center-actions">
              <button
                onClick={() => {
                  setFilter("all");
                  onClearUnread();
                  drawer.current?.querySelector<HTMLElement>(".notif-center-tab")?.focus();
                }}
                className="ui-btn ui-btn-subtle"
                type="button"
                disabled={!unread}
              >
                Прочитать все
              </button>
              <button onClick={clearAll} className="ui-btn ui-btn-danger" type="button">
                Удалить все
              </button>
            </div>
          </>
        )}

        <div className="notif-center-list sidebar-scroll">
          {filtered.length === 0 ? (
            <div className="notif-center-empty">
              <Bell className="w-6 h-6 text-ink-500" aria-hidden />
              <p className="text-base font-semibold">Пока всё тихо</p>
              <p className="text-sm text-ink-500 leading-relaxed">
                Здесь появятся напоминания, упоминания в чате и новости семьи.
              </p>
            </div>
          ) : (
            filtered.map(item => (
              <NotificationItem key={item.id} item={item} onDismiss={onDismiss} onChatOpen={id => {
                onChatOpen?.(id, item.id);
                onClose();
              }} />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
