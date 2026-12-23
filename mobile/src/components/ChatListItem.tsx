import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { themedStyles, colors, fontSize, radius, spacing, touchMin } from "../theme";
import type { Chat } from "../api/types";

interface Props {
  chat: Chat;
  canReadHistory: boolean;
  onPress: () => void;
}

export default function ChatListItem({ chat, canReadHistory, onPress }: Props) {
  const pinned = canReadHistory && chat.pinned_message;

  return (
    <TouchableOpacity accessibilityRole="button" style={styles.container} onPress={onPress} activeOpacity={0.75}>
      <View style={styles.icon}>
        <Ionicons name="chatbubble-ellipses" size={28} color={colors.primary} />
      </View>
      <View style={styles.content}>
        <Text style={styles.name} numberOfLines={2}>
          {chat.name}{chat.is_18plus ? " · 18+" : ""}
        </Text>
        {chat.is_18plus || chat.encryption_protocol ? null : pinned ? (
          <Text style={styles.preview} numberOfLines={2}>
            Закреплено · {pinned.preview_text}
          </Text>
        ) : (
          chat.description ? <Text style={styles.preview} numberOfLines={2}>{chat.description}</Text> : null
        )}
      </View>
      <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
    </TouchableOpacity>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: touchMin,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.md,
  },
  icon: {
    width: 50,
    height: 50,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceWarm,
    alignItems: "center",
    justifyContent: "center",
  },
  content: { flex: 1 },
  name: { fontSize: fontSize.base, fontWeight: "700", color: colors.text, marginBottom: 2 },
  preview: { fontSize: fontSize.sm, color: colors.textSecondary },
}));
