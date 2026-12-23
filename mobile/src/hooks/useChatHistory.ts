import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { isAxiosError } from "axios";
import { getWsTicket } from "../api/auth";
import { getMessages } from "../api/chats";
import type { Message } from "../api/types";
import { API_BASE_URL } from "../config";

const PAGE_SIZE = 50;
type Connection = "connecting" | "online" | "offline" | "denied";
export type Change =
  | { type: "reaction_added" | "reaction_removed"; message_id: string; emoji: string; user_id: string }
  | { type: "messages_read"; user_id: string; user_display_name: string; message_ids: string[] }
  | { type: "new_message"; message: Message }
  | { type: "message_deleted"; message_id: string }
  | { type: "message_edited"; message: Pick<Message, "id" | "text" | "components"> };

// Один порядок с PostgreSQL, включая микросекунды и сообщения с одинаковым временем.
function micros(value: string) {
  return Number((value.match(/\.(\d+)/)?.[1] ?? "").slice(3, 6).padEnd(3, "0"));
}

function newestFirst(a: Message, b: Message) {
  const ms = Date.parse(b.created_at) - Date.parse(a.created_at);
  if (ms) return ms;
  return micros(b.created_at) - micros(a.created_at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

function applyChange(rows: Map<string, Message>, change: Change) {
  if (change.type === "message_deleted") {
    rows.delete(change.message_id);
  } else if (change.type === "message_edited") {
    const { id, text } = change.message;
    const row = rows.get(id);
    if (row) rows.set(id, { ...row, ...change.message, text, edited: true });
  } else if (change.type === "messages_read") {
    for (const id of change.message_ids) {
      const row = rows.get(id);
      if (!row || row.readers?.some(reader => reader.user_id === change.user_id)) continue;
      const reader = { user_id: change.user_id, display_name: change.user_display_name, avatar_url: null };
      rows.set(id, { ...row, readers: [...(row.readers ?? []), reader] });
    }
  } else if (change.type === "reaction_added" || change.type === "reaction_removed") {
    const row = rows.get(change.message_id);
    if (!row) return;
    const reactions = [...(row.reactions ?? [])];
    const index = reactions.findIndex(item => item.emoji === change.emoji);
    const ids = new Set(reactions[index]?.user_ids);
    if (change.type === "reaction_added") ids.add(change.user_id);
    else ids.delete(change.user_id);
    if (ids.size) reactions[index < 0 ? reactions.length : index] = {
      emoji: change.emoji, count: ids.size, user_ids: [...ids],
    };
    else if (index >= 0) reactions.splice(index, 1);
    rows.set(row.id, { ...row, reactions });
  } else if (change.type === "new_message" && !rows.has(change.message.id)) {
    rows.set(change.message.id, change.message);
  }
}

export function useChatHistory(familyId: string, chatId: string, pushKey: string | undefined, onNew: () => void,
  canReadHistory: boolean,
  onPin?: (event: Pick<import("../api/types").Chat, "pinned_message" | "pinned_message_id">) => void,
) {
  const pin = useRef(onPin);
  pin.current = onPin;
  const [messages, setMessages] = useState<Message[]>([]);
  const [connection, setConnection] = useState<Connection>("connecting");
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(canReadHistory);
  const [loadError, setLoadError] = useState<"reload" | "older" | null>(null);
  const actions = useRef<{ load: (older?: boolean) => void; receive: (change: Change) => void }>();

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    let rows = new Map<string, Message>();
    let oldest: Message | undefined;
    let pending: Change[] | undefined;

    function stop() {
      stopped = true;
      pending = undefined;
      clearTimeout(retry);
      clearInterval(heartbeat);
      socket?.close();
    }

    function deny() {
      stop();
      rows.clear();
      setMessages([]);
      setLoading(false);
      setLoadError(null);
      setConnection("denied");
    }

    function display() {
      const sorted = [...rows.values()].sort(newestFirst);
      oldest = sorted[sorted.length - 1];
      setMessages(sorted);
    }

    function receive(change: Change) {
      if (stopped) return;
      if (change.type === "new_message") {
        if (change.message.chat_id !== chatId || rows.has(change.message.id)) return;
        onNew();
      }
      pending?.push(change);
      applyChange(rows, change);
      display();
    }

    // Перечитываем показанный диапазон до прежней границы, даже если её удалили.
    // Более свежий запрос заменяет предыдущий. События поверх снимка применяем по порядку.
    async function load(older = false) {
      if (!canReadHistory || stopped || (older && pending)) return;
      const changes: Change[] = [];
      pending = changes;
      const boundary = oldest;
      const snapshot = older ? new Map(rows) : new Map<string, Message>();
      let before = older ? boundary : undefined;
      setLoading(true);
      setLoadError(null);
      try {
        while (true) {
          const { data } = await getMessages(familyId, chatId, PAGE_SIZE, before?.id);
          if (pending !== changes) return;
          const page = data.filter(row => row.chat_id === chatId);
          const first = page[0];
          if (first && before && newestFirst(page[page.length - 1], before) <= 0) {
            throw new Error("Сервер повторил страницу истории");
          }
          // Первую страницу берём целиком, даже если до неё уже пришло событие.
          // При восстановлении следующих страниц останавливаемся на прежней границе.
          const reached = boundary && first && newestFirst(first, boundary) >= 0;
          const keep = !older && reached && snapshot.size
            ? page.filter(row => newestFirst(row, boundary) <= 0)
            : page;
          for (const row of keep) snapshot.set(row.id, row);
          if (older || page.length < PAGE_SIZE || !boundary || reached) {
            setMore(page.length === PAGE_SIZE || keep.length < page.length);
            break;
          }
          before = first;
        }
        for (const change of changes) applyChange(snapshot, change);
        rows = snapshot;
        display();
      } catch (error) {
        if (pending !== changes) return;
        if (isAxiosError(error) && [401, 403, 404].includes(error.response?.status ?? 0)) {
          deny();
        } else {
          setLoadError(older ? "older" : "reload");
        }
      } finally {
        if (pending === changes) {
          pending = undefined;
          setLoading(false);
        }
      }
    }

    function reconnect() {
      if (stopped || retry !== undefined) return;
      clearInterval(heartbeat);
      setConnection("offline");
      retry = setTimeout(() => {
        retry = undefined;
        void connect();
      }, delay);
      delay = Math.min(delay * 2, 30000);
    }

    async function connect() {
      try {
        const ticket = await getWsTicket();
        if (stopped) return;
        if (!ticket) {
          if (!pending) void load();
          reconnect();
          return;
        }
        const base = API_BASE_URL.replace(/^http/, "ws");
        const ws = new WebSocket(`${base}/families/${familyId}/chats/${chatId}/ws?ticket=${encodeURIComponent(ticket)}`);
        socket = ws;
        let opened = false;
        let waiting = false;
        ws.onopen = () => {
          if (stopped || socket !== ws) return ws.close();
          opened = true;
          delay = 1000;
          setConnection("online");
          void load();
          heartbeat = setInterval(() => {
            if (waiting) {
              socket = undefined;
              ws.close();
              reconnect();
            } else if (ws.readyState === WebSocket.OPEN) {
              waiting = true;
              ws.send("ping");
            }
          }, 25000);
        };
        ws.onmessage = ({ data }) => {
          if (stopped || socket !== ws) return;
          if (data === "pong") { waiting = false; return; }
          try {
            const event = JSON.parse(data);
            if (event.type === "force_logout") deny();
            else if (canReadHistory && event.type === "chat_pin_updated" && event.chat_id === chatId) pin.current?.(event);
            else if (["new_message", "message_edited", "message_deleted", "messages_read",
              "reaction_added", "reaction_removed"].includes(event.type)) receive(event);
          } catch {}
        };
        ws.onclose = ({ code }) => {
          if (stopped || socket !== ws) return;
          socket = undefined;
          if ([4001, 4003, 4401, 4403].includes(code)) {
            deny();
            return;
          }
          // Если сервер не принял соединение, Android может вернуть общий 1006.
          // Запрос истории отличит сбой сети от потери доступа.
          if (!opened && !pending) void load();
          reconnect();
        };
      } catch {
        reconnect();
      }
    }

    actions.current = { load, receive };
    void connect();
    const subscription = AppState.addEventListener("change", state => {
      if (state !== "active" || stopped) return;
      if (retry !== undefined) {
        clearTimeout(retry);
        retry = undefined;
        void connect();
      }
      void load();
    });
    return () => {
      actions.current = undefined;
      subscription.remove();
      stop();
    };
  }, [familyId, chatId, onNew, canReadHistory]);

  // Первый запрос не зависит от доступности сокета. Повторный push не пересоздаёт соединение.
  useEffect(() => { actions.current?.load(); }, [familyId, chatId, pushKey]);

  return {
    messages, connection, more, loading, loadError,
    reload: () => actions.current?.load(loadError === "older"),
    loadOlder: () => actions.current?.load(true),
    change: (event: Change) => actions.current?.receive(event),
    receive: (message: Message) => actions.current?.receive({ type: "new_message", message }),
  };
}
