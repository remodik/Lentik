import React, { type ReactNode } from "react";
import {
  KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { colors, fontSize, radius, spacing, touchMin } from "../theme";

type Icon = keyof typeof Ionicons.glyphMap;

export function IconButton({ icon, label, caption = label, onPress, disabled }: {
  icon: Icon;
  caption?: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      style={styles.iconButton}
    >
      <Ionicons name={icon} size={26} color={colors.primaryDark} />
      <Text style={styles.caption}>{caption}</Text>
    </TouchableOpacity>
  );
}

export function ScreenHeader({ title, onClose, action }: {
  title: string;
  onClose: () => void;
  action?: ReactNode;
}) {
  return (
    <View style={styles.header}>
      <IconButton icon="arrow-back" label="Назад" onPress={onClose} />
      <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>
      {action}
    </View>
  );
}

export function EditModal({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={familyScreenStyles.safe}>
        <ScreenHeader title={title} onClose={onClose} />
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

export function ActionButton({ label, onPress, disabled, danger }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={[styles.action, danger && styles.danger, disabled && styles.disabled]}
    >
      <Text style={[styles.actionText, danger && styles.dangerText]}>{label}</Text>
    </TouchableOpacity>
  );
}

export const familyScreenStyles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { padding: spacing.md, gap: spacing.sm },
  row: {
    backgroundColor: colors.surface, borderRadius: radius.md,
    borderColor: colors.border, borderWidth: 1, padding: spacing.md, gap: spacing.xs,
  },
  title: { color: colors.text, fontSize: fontSize.lg, fontWeight: "600" },
  text: { color: colors.textSecondary, fontSize: fontSize.base },
  label: { color: colors.text, fontSize: fontSize.base, fontWeight: "600" },
  input: {
    backgroundColor: colors.inputBg, borderColor: colors.border, borderWidth: 1,
    borderRadius: radius.md, minHeight: touchMin, padding: spacing.md,
    color: colors.text, fontSize: fontSize.base,
  },
  multiline: { minHeight: 125, textAlignVertical: "top" },
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: {
    flexDirection: "row", alignItems: "center", borderBottomWidth: 1,
    borderBottomColor: colors.border, paddingHorizontal: spacing.sm, gap: spacing.sm, flexWrap: "wrap",
  },
  headerTitle: { flexGrow: 1, flexShrink: 1, color: colors.text, fontSize: fontSize.xl, fontWeight: "700" },
  iconButton: {
    minWidth: touchMin, minHeight: touchMin, alignItems: "center", justifyContent: "center",
    paddingVertical: spacing.xs, flexShrink: 1,
  },
  caption: { color: colors.primaryDark, fontSize: fontSize.base, textAlign: "center" },
  form: { padding: spacing.md, gap: spacing.md },
  action: {
    minHeight: touchMin, justifyContent: "center", alignItems: "center",
    borderRadius: radius.md, backgroundColor: colors.primaryDark, padding: spacing.sm,
  },
  actionText: { color: colors.white, fontSize: fontSize.base, fontWeight: "600" },
  danger: { backgroundColor: colors.surface, borderColor: colors.error, borderWidth: 1 },
  dangerText: { color: colors.error },
  disabled: { opacity: 0.55 },
});
