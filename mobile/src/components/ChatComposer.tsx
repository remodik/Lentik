import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, Keyboard, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { sendMessage } from "../api/chats";
import client from "../api/client";
import { apiErrorMessage } from "../api/errors";
import { disposeUpload, pickDocuments, pickPhotos, type UploadFile } from "../api/attachments";
import type { FamilyMember, Message } from "../api/types";
import type { ChatDraft } from "../context/chatDrafts";
import { themedStyles, colors, fontSize, spacing } from "../theme";
import { familyScreenStyles as ui } from "./FamilyScreenControls";
import ChatPopup, { ChatMenuItem } from "./ChatPopup";
import { AudioButton } from "./AttachmentView";
import VoiceRecorder from "./VoiceRecorder";

export default function ChatComposer({ familyId, chatId, draft, reply, cancelReply, receive, canWrite, canAttach, canRecord, members }: {
  members?: FamilyMember[]; canWrite: boolean; canAttach: boolean; canRecord: boolean;
  familyId: string; chatId: string; draft: ChatDraft; reply?: Message;
  cancelReply: () => void; receive: (message: Message) => void;
}) {
  const { text, sending, error } = useSyncExternalStore(draft.subscribe, draft.read);
  const [detail, setDetail] = useState("");
  const [menu, setMenu] = useState(false);
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [voice, setVoice] = useState<UploadFile>();
  const [mention, setMention] = useState(false);
  const [recording, setRecording] = useState(false);
  const input = useRef<TextInput>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout>>();
  const resumeTyping = useCallback(() => {
    // На Android клавиатура остаётся скрытой, если запросить фокус до закрытия окна действий.
    clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => input.current?.focus(), 350);
  }, []);
  useEffect(() => {
    if (reply?.id) resumeTyping();
    return () => clearTimeout(focusTimer.current);
  }, [reply?.id, resumeTyping]);
  useEffect(() => () => { if (voice) void disposeUpload(voice); }, [voice]);

  async function pick(chooser: () => Promise<UploadFile[]>) {
    setMenu(false);
    try {
      const selection = await chooser();
      if (!selection.length) return;
      if (selection.length > 8 || selection.some(file => (file.size ?? 0) > 50 * 1024 * 1024)) {
        return Alert.alert("Выберите до 8 файлов", "Размер каждого файла — до 50 МБ.");
      }
      setFiles(selection);
    } catch { Alert.alert("Не удалось открыть файлы", "Проверьте доступ и повторите выбор."); }
  }

  const disabled = sending || (voice ? !canRecord : (!canWrite || (!!files.length && !canAttach))) || (!text.trim() && !files.length && !voice);
  const submit = () => draft.send(async value => {
    try {
      let result;
      if (files.length || voice) {
        const form = new FormData();
        if (reply) form.append("reply_to_id", reply.id);
        if (voice) form.append("file", voice as unknown as Blob);
        else {
          for (const file of files) form.append("files", file as unknown as Blob);
          if (value) form.append("text", value);
        }
        const path = "/families/" + familyId + "/chats/" + chatId + "/messages/";
        result = await client.post<Message>(path + (voice ? "voice" : "attachments"), form, {
          headers: { "Content-Type": "multipart/form-data" }, timeout: 120000,
        });
      } else result = await sendMessage(familyId, chatId, value, reply?.id);
      receive(result.data);
      cancelReply();
      setVoice(undefined);
      setFiles([]);
    } catch (e) {
      setDetail(apiErrorMessage(e, "Не удалось отправить. Попробуйте ещё раз."));
      throw e;
    }
  }, !!voice || !!files.length);

  const preview = reply ? "Ответ · " + (reply.author_display_name || "Участник") + " — " + (reply.text || "Вложение")
    : "";
  function append(value: string) {
    if (text.length + value.length > 4000) return Alert.alert("Сообщение слишком длинное");
    draft.edit(text + value);
    resumeTyping();
    setMenu(false);
    setMention(false);
  }
  const query = canWrite ? text.match(/(?:^|\s)@([a-zA-Zа-яА-ЯёЁ0-9_]*)$/)?.[1]?.toLowerCase() : undefined;
  const matches = query === undefined ? [] : members?.filter(m => !m.is_banned &&
    (m.display_name.toLowerCase().includes(query) || m.username.toLowerCase().startsWith(query))).slice(0, 3);
  return <View style={styles.bar}>
    {error && <Text accessibilityRole="alert" style={ui.error}>{detail || "Не удалось отправить. Попробуйте ещё раз."}</Text>}
    {matches?.map(member => <TouchableOpacity accessibilityRole="button" key={member.user_id} style={styles.preview}
      onPress={() => draft.edit((text.slice(0, text.length - (query?.length ?? 0)) + member.username + " ").slice(0, 4000))}>
      <Text style={ui.label}>{member.display_name}</Text>
      <Text style={ui.text}> @{member.username}</Text>
    </TouchableOpacity>)}
    {!!preview && <View style={styles.preview}>
      <Text numberOfLines={2} style={[ui.text, { flex: 1 }]}>{preview}</Text>
      <TouchableOpacity style={styles.hit} accessibilityRole="button" disabled={sending}
        accessibilityLabel="Отменить ответ" onPress={cancelReply}>
        <Ionicons name="close" size={24} color={colors.primary} />
      </TouchableOpacity>
    </View>}
    {(voice || !!files.length) && <View style={styles.preview}>
      {voice && <AudioButton source={{ uri: voice.uri }} />}
      <Text style={[ui.text, { flex: 1 }]} numberOfLines={2}>{voice ? "Голосовое сообщение" : files.map(f => f.name).join(", ")}</Text>
      <TouchableOpacity accessibilityLabel="Убрать вложения" accessibilityRole="button" disabled={sending}
        style={styles.hit} onPress={() => { setFiles([]); setVoice(undefined); }}>
        <Ionicons name="close" size={24} color={colors.primary} />
      </TouchableOpacity>
    </View>}
    <View style={styles.row}>
      {(canWrite || canRecord) && !voice && !files.length && <TouchableOpacity style={styles.hit} accessibilityRole="button"
        accessibilityLabel="Добавить к сообщению" disabled={sending}
        onPress={() => { clearTimeout(focusTimer.current); Keyboard.dismiss(); setMention(false); setMenu(true); }}>
        <Ionicons name="add-circle-outline" size={28} color={colors.primary} />
      </TouchableOpacity>}
      {!voice && !canWrite ? <Text style={[ui.text, { flex: 1 }]}>Только голосовые</Text> : voice ? <Text style={[ui.label, { flex: 1, alignSelf: "center" }]}>Отправить запись?</Text> :
        <TextInput ref={input} style={styles.input} accessibilityLabel="Сообщение" value={text}
          onChangeText={draft.edit} editable={!sending} placeholder={files.length ? "Подпись" : "Сообщение"}
          placeholderTextColor={colors.textMuted} multiline maxLength={4000} returnKeyType="default" />}
      <TouchableOpacity accessibilityLabel="Отправить сообщение" accessibilityRole="button"
        accessibilityState={{ disabled, busy: sending }} disabled={disabled} onPress={submit} style={styles.hit}>
        <View style={[styles.send, disabled && { backgroundColor: colors.surfaceWarm }]}>
          <Ionicons name={sending ? "hourglass-outline" : "send"} size={19} color={disabled ? colors.textMuted : colors.onPrimary} />
        </View>
      </TouchableOpacity>
    </View>
    {menu && <ChatPopup title="Добавить" placement="bottom" onClose={() => setMenu(false)} dirty={recording}>
      {canAttach && <><ChatMenuItem icon="images-outline" label="Фото и видео" disabled={recording} onPress={() => void pick(() => pickPhotos(true))} />
      <ChatMenuItem icon="document-outline" label="Файлы" disabled={recording} onPress={() => void pick(pickDocuments)} /></>}
      {canRecord && (!text.trim() ? <VoiceRecorder onBusyChange={setRecording}
        onRecorded={file => { setVoice(file); setMenu(false); }} /> :
        <Text style={ui.text}>Отправьте текст, чтобы записать отдельное голосовое сообщение.</Text>)}
      {canWrite && !recording && <>
        {!!members?.length && <ChatMenuItem icon="at-outline" expanded={mention} label="Упомянуть человека" onPress={() => setMention(!mention)} />}
        {mention && members?.filter(m => !m.is_banned).map(m => <ChatMenuItem key={m.user_id} icon="person-outline"
          label={m.display_name + " · @" + m.username} onPress={() => append((text && !/\s$/.test(text) ? " " : "") + "@" + m.username + " ")} />)}
        <View style={styles.emojis}>
          {["😊", "❤️", "👍", "🌷", "🙏", "🥰", "😂", "🎉", "🤗", "👏"].map(emoji =>
            <TouchableOpacity key={emoji} accessibilityRole="button" accessibilityLabel={"Добавить " + emoji}
              style={styles.emoji} onPress={() => append(emoji)}><Text style={{ fontSize: 26 }}>{emoji}</Text></TouchableOpacity>)}
        </View>
      </>}
    </ChatPopup>}
  </View>;
}

const styles = themedStyles(() => StyleSheet.create({
  bar: { paddingHorizontal: spacing.xs, paddingVertical: 2, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 2 },
  preview: { flexDirection: "row", alignItems: "center", minHeight: 46, flexWrap: "wrap", paddingLeft: spacing.sm },
  hit: { width: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  emojis: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", paddingVertical: spacing.xs },
  emoji: { width: "20%", minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  input: {
    flex: 1, backgroundColor: colors.inputBg, borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 20,
    paddingHorizontal: 13, paddingTop: Platform.OS === "ios" ? 9 : 7, paddingBottom: 7, marginVertical: 4,
    fontSize: fontSize.sm, color: colors.text, minHeight: 40, maxHeight: 114, textAlignVertical: "center",
  },
  send: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
}));
