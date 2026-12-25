"use client";

import { CalendarDays, Hourglass, Info, MessageCircle, UserMinus, UserPlus, X } from "lucide-react";
import type { Notification } from "@/components/NotificationSystem";

const icons = {
  mention: MessageCircle,
  member_joined: UserPlus,
  member_kicked: UserMinus,
  calendar_event: CalendarDays,
  capsule_opened: Hourglass,
  info: Info,
};

export default function NotificationItem({
  item, onChatOpen, onDismiss,
}: {
  item: Notification;
  onChatOpen: (chatId: string) => void;
  onDismiss: (id: string) => void;
}) {
  const Icon = icons[item.type];
  const time = new Date(item.timestamp);
  const title = item.title || "Уведомление";

  return (
    <article className={`notif-item ${item.type}`}>
      <span className="notif-item-icon" aria-hidden>
        <Icon className="w-5 h-5" />
      </span>
      <div className="min-w-0 flex-1">
        {!item.read && <p className="text-sm text-[color:var(--text-secondary)]">Новое</p>}
        <h3 className="text-base font-semibold leading-snug">
          {item.chat_id ? (
            <button type="button" className="notif-chat-link" onClick={() => item.chat_id && onChatOpen(item.chat_id)}>
              {title}
            </button>
          ) : title}
        </h3>
        <p className="notif-item-body">{item.body}</p>
        {Number.isFinite(time.getTime()) && (
          <time dateTime={item.timestamp} className="text-sm text-[color:var(--text-muted)] tabular-nums">
            {time.toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
          </time>
        )}
      </div>
      <button
        type="button"
        className="notif-x"
        aria-label={`Удалить уведомление «${title}»`}
        onClick={(event) => {
          const article = event.currentTarget.closest("article");
          const adjacent = article?.nextElementSibling ?? article?.previousElementSibling;
          const target = adjacent?.querySelector<HTMLElement>(".notif-x")
            ?? article?.parentElement?.closest('[role="dialog"]')?.querySelector<HTMLElement>("[data-close]");
          target?.focus({ preventScroll: true });
          onDismiss(item.id);
        }}
      >
        <X className="w-4 h-4" aria-hidden />
      </button>
    </article>
  );
}
