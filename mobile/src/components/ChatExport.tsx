import React, { useEffect, useRef, useState } from "react";
import { Alert, Text } from "react-native";
import { getMessages } from "../api/chats";
import { shareJson, shareText } from "../api/exportJson";
import type { Chat, Message } from "../api/types";
import { useAuth } from "../context/AuthContext";
import { familyScreenStyles as ui } from "./FamilyScreenControls";
import { ChatMenuItem } from "./ChatPopup";

// В выгрузку не попадают списки прочитавших, аватары и служебные поля ответа API.
function exportMessage(message: Message) {
  const { id, author_id, text, edited, reply_to_id, created_at, mentions, attachments } = message;
  const author = message.system_event ? "Система" : message.author_display_name || message.author_username || "Участник";
  return {
    id, author_id, author_display_name: author, text, edited, reply_to_id,
    mentions: mentions ?? [], attachments: attachments ?? [], created_at,
  };
}
type ExportMessage = ReturnType<typeof exportMessage>;

export async function collectHistory(chat: Chat, signal?: AbortSignal, progress?: (count: number) => void) {
  const limit = 100;
  const seen = new Set<string>();
  const pages: ExportMessage[][] = [];
  let before: string | null = null;
  while (!signal?.aborted) {
    const { data: page } = await getMessages(chat.family_id, chat.id, limit, before);
    if (signal?.aborted) return;
    if (!page.length) break;
    // Удалённая граница иногда возвращает первую страницу заново. Неполную копию не выдаём.
    before = page[0].id;
    if (!before || seen.has(before) || page.some(item => item.chat_id !== chat.id)) {
      throw new Error("Список сообщений изменился. Попробуйте сохранить историю заново.");
    }
    const messages: ExportMessage[] = [];
    for (const item of page) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      messages.push(exportMessage(item));
    }
    pages.push(messages);
    progress?.(seen.size);
    if (page.length < limit) break;
  }
  if (!signal?.aborted) return pages.reverse().flat();
}

export function historyText(name: string, messages: ExportMessage[]) {
  const day = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
  const time = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const lines = ["Чат «" + name + "»", "Сохранено " + new Date().toLocaleString("ru-RU"), ""];
  let previous = "";
  for (const row of messages) {
    const date = new Date(row.created_at);
    const heading = day.format(date);
    if (heading !== previous) {
      lines.push(heading, "");
      previous = heading;
    }
    lines.push(row.author_display_name + " · " + time.format(date));
    if (row.text?.trim()) lines.push(row.text);
    if (row.attachments.length) lines.push("Вложения · " + row.attachments.map(item => item.file_name).join(", "));
    lines.push("");
  }
  return lines.join("\n");
}

export default function ChatExport({ chat }: { chat: Chat }) {
  const { user } = useAuth();
  const [count, setCount] = useState<number>();
  const current = useRef<string>();
  const pending = useRef<AbortController>();
  useEffect(() => {
    current.current = chat.id;
    setCount(undefined);
    return () => {
      current.current = undefined;
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [chat.id]);

  function cancel() {
    pending.current?.abort();
    pending.current = undefined;
    setCount(undefined);
  }

  async function save(json: boolean) {
    if (current.current !== chat.id || pending.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setCount(0);
    try {
      const messages = await collectHistory(chat, signal, setCount);
      if (!messages || signal.aborted) return;
      if (!messages.length) return Alert.alert("Чат пока пуст", "Сохранить историю можно после первого сообщения.");
      const { id, name, family_id, is_18plus, slow_mode_seconds } = chat;
      if (json) {
        await shareJson(name, {
          chat: { id, name, family_id, is_18plus, slow_mode_seconds },
          exported_at: new Date().toISOString(), message_count: messages.length, messages,
        }, signal);
      } else {
        await shareText(name, historyText(name, messages), signal);
      }
    } catch (error) {
      if (!signal.aborted) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        const denied = status === 401 || status === 403 || status === 404;
        Alert.alert("Не удалось сохранить историю", denied ? "Чат или его история больше недоступны." :
          "Проверьте интернет и свободное место на телефоне. Попробуйте ещё раз.");
      }
    } finally {
      if (pending.current === controller) { pending.current = undefined; setCount(undefined); }
    }
  }

  function confirm(json: boolean) {
    Alert.alert(json ? "Сохранить историю в JSON?" : "Сохранить историю чата?",
      "В файл войдут сообщения и имена участников чата «" + chat.name + "». " +
      (json ? "Также сохранятся идентификаторы и ссылки на вложения. " : "Для вложений сохранятся названия. ") +
      "Выберите надёжное место для копии.",
      [{ text: "Отмена", style: "cancel" }, { text: "Продолжить", onPress: () => void save(json) }]);
  }

  if (!user || chat.encryption_protocol) return null;
  if (count !== undefined) return (
    <>
      <Text style={ui.text}>Загружено сообщений · {count}</Text>
      <ChatMenuItem icon="close-circle-outline" label="Отменить сохранение" onPress={cancel} />
    </>
  );
  return (
    <>
      <ChatMenuItem icon="download-outline" label="Сохранить историю" onPress={() => confirm(false)} />
      {user.ui_mode === "expert" &&
        <ChatMenuItem icon="code-slash-outline" label="Сохранить историю в JSON" onPress={() => confirm(true)} />}
    </>
  );
}
