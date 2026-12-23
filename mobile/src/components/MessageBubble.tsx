import React from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { themedStyles, colors, fontSize, radius, spacing } from "../theme";
import type { FamilyMember, Message } from "../api/types";
import UserAvatar from "./UserAvatar";
import AttachmentView from "./AttachmentView";
import { BotActions } from "./BotActions";

type Props = {
  message: Message; isOwn: boolean; member?: FamilyMember; original?: Message;
  path: string; userId?: string; onPress: () => void; onProfile: () => void;
  onReact: (emoji: string) => void; onJump: (id: string) => void;
};

export function messagePreview(message: Message) {
  return message.text || message.attachments?.map(file => file.kind === "voice" ? "Голосовое сообщение" : file.file_name).join(", ") || "Сообщение";
}

export default function MessageBubble({ message, isOwn, member, original, path, userId, onPress, onProfile, onReact, onJump }: Props) {
  const date = new Date(message.created_at);
  const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  if (message.system_event) return <Text style={styles.call}>{message.text} · {time}</Text>;
  const name = member?.display_name || message.author_display_name || "Участник";
  const tint = { color: isOwn ? colors.onPrimary : colors.text };
  return <View style={[styles.row, isOwn && { justifyContent: "flex-end" }]}>
    {!isOwn && <TouchableOpacity onPress={onProfile} accessibilityRole="button"
      accessibilityLabel={"Открыть профиль · " + name} style={styles.avatar}>
      <UserAvatar name={name} url={member ? member.avatar_url : message.author_avatar_url} />
    </TouchableOpacity>}
    <View style={{ maxWidth: isOwn ? "88%" : "80%", flexShrink: 1 }}>
      {!isOwn && <Text style={styles.author}>{name}</Text>}
      {!!message.reply_to_id && <TouchableOpacity accessibilityRole="button" onPress={() => onJump(message.reply_to_id!)}
        style={styles.quote}>
        <Text style={styles.author}>{original?.author_display_name || "Ответ на сообщение"}</Text>
        <Text style={{ color: colors.textSecondary }} numberOfLines={2}>{original ? messagePreview(original) : "Показать сообщение"}</Text>
      </TouchableOpacity>}
      {message.attachments?.map(file => <View key={file.url} style={styles.media}>
        <AttachmentView attachment={file} />
      </View>)}
      <TouchableOpacity accessibilityRole="button" accessibilityHint="Ответить и другие действия"
        onPress={onPress} onLongPress={onPress} style={[styles.bubble, isOwn ? styles.mine : styles.theirs]}>
        {!!message.text && <Text style={[styles.text, tint]}>{message.text}</Text>}
        <Text style={[styles.time, tint]}>{message.edited ? "Изменено · " : ""}{time}
          {isOwn && message.readers?.some(reader => reader.user_id !== userId) ? "  ✓✓" : ""}</Text>
      </TouchableOpacity>
      {!!message.components?.length && <BotActions path={path + "/messages/" + message.id} rows={message.components} />}
      {!!message.reactions?.length && <View style={styles.reactions}>
        {message.reactions.map(r => <TouchableOpacity key={r.emoji} accessibilityRole="button"
          accessibilityState={{ selected: !!userId && r.user_ids.includes(userId) }} onPress={() => onReact(r.emoji)}
          style={[styles.reaction, !!userId && r.user_ids.includes(userId) && { borderColor: colors.primaryDark }]}>
          <Text style={styles.reactionText}>{r.emoji} {r.count}</Text>
        </TouchableOpacity>)}
      </View>}
    </View>
  </View>;
}

const styles = themedStyles(() => StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", marginHorizontal: spacing.sm, marginVertical: spacing.xs, gap: 5 },
  avatar: { minHeight: 46, width: 44, alignItems: "center", justifyContent: "center" },
  author: { fontSize: fontSize.sm, color: colors.primaryDark, fontWeight: "700", marginBottom: 3, marginLeft: 3 },
  bubble: { paddingHorizontal: 12, paddingVertical: 7, minHeight: 42, justifyContent: "center", borderRadius: radius.lg },
  mine: { backgroundColor: colors.bubbleMine, borderBottomRightRadius: 4 },
  theirs: { backgroundColor: colors.bubbleTheirs, borderBottomLeftRadius: 4 },
  text: { fontSize: fontSize.base, lineHeight: Math.ceil(fontSize.base * 1.4) },
  time: { fontSize: fontSize.xs, alignSelf: "flex-end" },
  call: { textAlign: "center", fontSize: fontSize.sm, color: colors.textSecondary, margin: spacing.sm },
  quote: { backgroundColor: colors.surface, borderLeftWidth: 3, borderColor: colors.primary, padding: 8, minHeight: 46 },
  media: { backgroundColor: colors.surface, padding: 6, borderRadius: radius.md, marginVertical: 2 },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: 4, paddingTop: 3 },
  reaction: { minHeight: 44, justifyContent: "center", borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 10, backgroundColor: colors.surface },
  reactionText: { fontSize: fontSize.sm, color: colors.text },
}));
