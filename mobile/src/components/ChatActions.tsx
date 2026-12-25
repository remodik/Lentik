import React, { useState } from "react";
import { Alert, Keyboard, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import type { Chat, Message } from "../api/types";
import { apiErrorMessage } from "../api/errors";
import client from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { Change } from "../hooks/useChatHistory";
import { ActionButton, familyScreenStyles as ui } from "./FamilyScreenControls";
import ChatPopup, { ChatMenuItem } from "./ChatPopup";
import { messagePreview } from "./MessageBubble";
import ChatExport from "./ChatExport";
import RoomEditor from "./RoomEditor";
import { colors, fontSize, radius, spacing, themedStyles } from "../theme";

type SearchItem = { id: string; snippet: string; author_display_name: string; created_at: string };
type Props = {
  permissions: number; canManageAccess: boolean; path: string; chat?: Chat; message?: Message; userId?: string;
  close: () => void; onDelete: () => void; update: (chat: Chat) => void; change: (event: Change) => void;
  reply: (message: Message) => void; jump: (id: string) => void;
};

export async function reactTo(path: string, message: Message, emoji: string, userId: string, change: Props["change"]) {
  const remove = message.reactions?.some(entry => entry.emoji === emoji && entry.user_ids.includes(userId));
  const url = path + "/messages/" + message.id + "/reactions";
  try {
    if (remove) await client.delete(url + "/" + encodeURIComponent(emoji));
    else await client.post(url, { emoji });
    change({ type: remove ? "reaction_removed" : "reaction_added", message_id: message.id, emoji, user_id: userId });
    return true;
  } catch (e) {
    Alert.alert("Не удалось изменить реакцию", apiErrorMessage(e, "Попробуйте ещё раз."));
    return false;
  }
}

export default function ChatActions({ permissions, canManageAccess, path, chat, message, userId, close, onDelete, update, change, reply, jump }: Props) {
  const { user } = useAuth();
  const manage = !!(permissions & 512);
  const settings = !!(permissions & 1024);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(message?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<SearchItem[]>();
  const [error, setError] = useState("");
  const messagePath = path + "/messages/" + message?.id;
  const pinned = !!message && chat?.pinned_message_id === message.id;
  const canEdit = message?.author_id === userId ? !!(permissions & 256) : manage;
  async function run(action: () => Promise<unknown>, done = true) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      if (done) close();
    } catch (e) { setError(apiErrorMessage(e, "Не удалось выполнить действие. Повторите попытку.")); }
    finally { setBusy(false); }
  }
  function search() {
    if (!text.trim() || busy) return;
    Keyboard.dismiss();
    void run(async () => {
      const { data } = await client.get<SearchItem[]>(path + "/messages/search", { params: { q: text.trim() } });
      setResults(data);
    }, false);
  }
  const problem = !!error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>;
  if (!message) {
    if (editing && chat && (settings || canManageAccess)) return <RoomEditor accessOnly={!settings} canManageAccess={canManageAccess} room={chat} kind="chats" onClose={close}
      saved={room => { if (room) update(room as Chat); else onDelete(); close(); }} />;
    const resetQuery = (value: string) => { setText(value); setResults(undefined); setError(""); };
    return <ChatPopup title={chat?.name || "Чат"} placement="top" onClose={close}>
      {!!(permissions & 2) && <View style={styles.search}>
        <TextInput style={styles.query} accessibilityLabel="Слова для поиска" placeholder="Поиск в чате"
          placeholderTextColor={colors.textMuted} value={text} onChangeText={resetQuery}
          maxLength={120} editable={!busy} returnKeyType="search" onSubmitEditing={search} />
        {!!text && <TouchableOpacity style={styles.hit} accessibilityRole="button"
          accessibilityLabel="Очистить поиск" disabled={busy} onPress={() => resetQuery("")}>
          <Ionicons name="close-circle" size={21} color={colors.textMuted} />
        </TouchableOpacity>}
        <TouchableOpacity style={styles.hit} accessibilityRole="button" disabled={!text.trim() || busy}
          accessibilityLabel="Найти сообщение" onPress={search}>
          <Ionicons name="search" size={24} color={text.trim() ? colors.primary : colors.textMuted} />
        </TouchableOpacity>
      </View>}
      {problem}
      {busy && !!text && <Text style={styles.detail} accessibilityLiveRegion="polite">Ищем…</Text>}
      {results?.length === 0 && <Text style={styles.detail} accessibilityLiveRegion="polite">Ничего не найдено</Text>}
      {results?.map(result => <TouchableOpacity key={result.id} style={styles.result} accessibilityRole="button"
        onPress={() => jump(result.id)}>
        <Text style={ui.label}>{result.author_display_name} · {new Date(result.created_at).toLocaleDateString("ru-RU")}</Text>
        <Text style={ui.text}>{result.snippet}</Text>
      </TouchableOpacity>)}
      <View style={!!text.trim() && styles.hidden}>
        {!!chat?.description && <Text style={styles.detail}>{chat.description}</Text>}
        {!!chat?.slow_mode_seconds && <Text style={styles.detail}>Пауза между сообщениями · {chat.slow_mode_seconds} с</Text>}
        {!!(permissions & 2) && chat && <ChatExport chat={chat} />}
        {user?.ui_mode === "expert" && chat && <ChatMenuItem icon="copy-outline" label="Скопировать ID чата"
          onPress={() => void run(() => Clipboard.setStringAsync(chat.id))} />}
        {(settings || canManageAccess) && chat && <ChatMenuItem icon="settings-outline" label={settings ? "Настроить чат" : "Настроить доступ"}
          onPress={() => setEditing(true)} />}
      </View>
    </ChatPopup>;
  }
  if (editing) return <ChatPopup title="Изменить сообщение" busy={busy} dirty={text !== message.text} onClose={close}>
    <View style={styles.edit}>
      <TextInput style={[ui.input, ui.multiline]} accessibilityLabel="Текст сообщения" multiline value={text}
        onChangeText={setText} maxLength={4000} editable={!busy} />
      {problem}
      <ActionButton label="Сохранить" disabled={busy || !text.trim()} onPress={() => void run(async () => {
        const { data } = await client.patch<Message>(messagePath, { text: text.trim() });
        change({ type: "message_edited", message: data });
      })} />
    </View>
  </ChatPopup>;

  const readers = message.readers?.filter(reader => reader.user_id !== message.author_id);
  return <ChatPopup title={message.author_display_name || "Участник"} subtitle={messagePreview(message)} busy={busy} onClose={close}>
    {!!(permissions & 32) && <View style={styles.reactions}>
      {["👍", "❤️", "😂", "🙏", "😢", "🎉"].map(emoji => {
        const mine = message.reactions?.some(r => r.emoji === emoji && r.user_ids.includes(userId!));
        return <TouchableOpacity key={emoji} accessibilityRole="button" disabled={busy}
          accessibilityLabel={(mine ? "Убрать реакцию " : "Поставить реакцию ") + emoji}
          accessibilityState={{ selected: mine, disabled: busy }} style={[styles.emoji, mine && styles.selected]}
          onPress={() => void run(async () => {
            if (userId && await reactTo(path, message, emoji, userId, change)) close();
          }, false)}>
          <Text style={{ fontSize: 24 }}>{emoji}</Text>
        </TouchableOpacity>;
      })}
    </View>}
    {problem}
    {!!(permissions & 4) && <ChatMenuItem icon="arrow-undo-outline" label="Ответить" disabled={busy} onPress={() => { reply(message); close(); }} />}
    {!!message.text && <ChatMenuItem icon="copy-outline" label="Скопировать" disabled={busy} onPress={() =>
      void run(() => Clipboard.setStringAsync(message.text))} />}
    {user?.ui_mode === "expert" && <ChatMenuItem icon="code-outline" label="Скопировать ID сообщения" disabled={busy}
      onPress={() => void run(() => Clipboard.setStringAsync(message.id))} />}
    {canEdit && <ChatMenuItem icon="pencil-outline" disabled={busy} label="Изменить" onPress={() => setEditing(true)} />}
    {manage && <ChatMenuItem icon={pinned ? "pin" : "pin-outline"} disabled={busy} label={pinned ? "Открепить" : "Закрепить"} onPress={() =>
      void run(async () => {
        const url = path + "/pin";
        const { data } = pinned ? await client.delete<Chat>(url) : await client.post<Chat>(url, { message_id: message.id });
        update(data);
      })} />}
    {canEdit && <ChatMenuItem icon="trash-outline" danger disabled={busy} label="Удалить" onPress={() =>
      Alert.alert("Удалить сообщение у всех?", "Отменить это действие нельзя.", [
        { text: "Отмена", style: "cancel" },
        { text: "Удалить", style: "destructive", onPress: () => void run(async () => {
          await client.delete(messagePath);
          change({ type: "message_deleted", message_id: message.id });
        }) },
      ])} />}
    <Text style={styles.detail}>{new Date(message.created_at).toLocaleString("ru-RU")}</Text>
    {!!readers?.length && <Text style={styles.detail}>Прочитали · {readers.map(reader => reader.display_name).join(", ")}</Text>}
  </ChatPopup>;
}

const styles = themedStyles(() => StyleSheet.create({
  search: {
    flexDirection: "row", alignItems: "center", marginVertical: spacing.sm, backgroundColor: colors.inputBg,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.inputBorder,
  },
  query: { flex: 1, minHeight: 48, paddingVertical: spacing.sm, paddingLeft: 12, color: colors.text, fontSize: fontSize.sm },
  hit: { minHeight: 48, width: 48, alignItems: "center", justifyContent: "center" },
  result: { padding: spacing.sm, gap: spacing.xs, borderTopColor: colors.border, borderTopWidth: 1 },
  detail: { padding: spacing.sm, fontSize: fontSize.sm, color: colors.textSecondary },
  hidden: { display: "none" },
  edit: { gap: spacing.sm, paddingVertical: spacing.sm },
  reactions: {
    flexDirection: "row", flexWrap: "wrap", justifyContent: "center", marginHorizontal: -spacing.sm,
    paddingVertical: spacing.xs, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  emoji: { flexGrow: 1, minWidth: 48, maxWidth: "33%", minHeight: 48, alignItems: "center", justifyContent: "center" },
  selected: { backgroundColor: colors.surfaceWarm, borderRadius: radius.md, borderColor: colors.primary, borderWidth: 1 },
}));
