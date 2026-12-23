import React, { createContext, useContext, useRef, useState } from "react";
import { useAuth } from "./AuthContext";
import { useFamilyEvent } from "../hooks/useFamilyEvent";
import { useFamily } from "./FamilyContext";

type Notice = {
  title: string; body: string; chat?: string; startsAt?: string; capsule?: boolean; reminder?: string;
};
type Item = Notice & { id: number; read: boolean; at: Date };
const Context = createContext<{ items: Item[]; read: (id?: number) => void; clear: () => void } | null>(null);

export function noticeFor(event: any, username?: string): Notice | undefined {
  switch (event.type) {
    case "mention":
      if (!username || !event.mentions?.includes(username)) return;
      // В событии нет признака 18+. Текст открываем только в самом чате после проверки доступа.
      return { title: (event.from || "Участник") + " упоминает вас", body: "Откройте чат, чтобы прочитать сообщение.", chat: event.chat_id };
    case "member_joined": return { title: "Новый участник семьи", body: event.display_name };
    case "member_kicked": return { title: "Больше не в семье", body: event.display_name };
    case "ownership_transferred": return { title: "Новый владелец семьи", body: event.new_owner_name };
    case "info": return { title: event.title || "Сообщение", body: event.body };
    case "reminder": return { title: "Напоминание", body: event.title, reminder: event.reminder_id };
    case "capsule_opened": return { title: "Открылась капсула времени", body: event.title, capsule: true };
    case "calendar_event":
    case "calendar_event_created":
    case "calendar_reminder": return {
      title: event.type === "calendar_reminder" ? "Скоро событие" : "Новое событие",
      body: [event.title, event.starts_at && new Date(event.starts_at).toLocaleString("ru-RU")].filter(Boolean).join(" · "),
      startsAt: event.starts_at,
    };
  }
}

// Уведомления остаются только в текущем сеансе семьи.
export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const { currentFamily } = useFamily();
  const { user } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const serial = useRef(0);
  useFamilyEvent(event => {
    if (event.family_id && event.family_id !== currentFamily?.family_id) return;
    if (event.type === "permissions_changed") {
      setItems(previous => previous.filter(item => !item.chat));
      return;
    }
    const notice = noticeFor(event, user?.username);
    if (!notice) return;
    const item = { ...notice, id: ++serial.current, read: false, at: new Date() };
    setItems(previous => [item, ...previous].slice(0, 100));
  });
  const read = (id?: number) => setItems(previous => previous.map(item =>
    id === undefined || item.id === id ? { ...item, read: true } : item));
  return <Context.Provider value={{ items, read, clear: () => setItems([]) }}>{children}</Context.Provider>;
}

export function useNotifications() {
  const context = useContext(Context);
  if (!context) throw new Error("Семья не выбрана");
  return context;
}

export function useUnread() {
  return useNotifications().items.filter(item => !item.read).length;
}
