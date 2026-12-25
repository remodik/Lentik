import React, { type ReactNode } from "react";
import {
  Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TouchableOpacity,
  useWindowDimensions, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { themedStyles, colors, fontSize, radius, spacing, touchMin } from "../theme";
import AccessibleModal from "./AccessibleModal";

type Icon = keyof typeof Ionicons.glyphMap;

export function IconButton({ icon, label, caption = label, onPress, disabled, danger }: {
  icon: Icon;
  caption?: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      onPress={onPress}
      disabled={disabled}
      style={[styles.iconButton, danger && styles.deleteButton, disabled && styles.disabled]}
    >
      <Ionicons name={icon} size={24} color={danger ? colors.error : colors.primaryDark} />
      {!!caption && <Text style={[styles.caption, danger && styles.dangerText]}>{caption}</Text>}
    </TouchableOpacity>
  );
}

export function ScreenHeader({ title, onClose, action }: {
  title: string;
  onClose: () => void;
  action?: ReactNode;
}) {
  const { width, fontScale } = useWindowDimensions();
  const compact = !!action && width <= 360 * fontScale;
  const heading = <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>;
  return (
    <View style={styles.header}>
      <View style={styles.headerRow}>
        <IconButton icon="arrow-back" label="Назад" caption="" onPress={onClose} />
        {!compact && heading}
        {action}
      </View>
      {compact && <View style={styles.compactHeading}>{heading}</View>}
    </View>
  );
}

export function EditModal({ title, onClose, children, dirty, busy }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  dirty?: boolean;
  busy?: boolean;
}) {
  const close = () => {
    if (busy) return;
    if (!dirty) return onClose();
    Alert.alert("Закрыть без сохранения?", "Изменения будут потеряны.", [
      { text: "Продолжить ввод", style: "cancel" },
      { text: "Не сохранять", style: "destructive", onPress: onClose },
    ]);
  };
  return (
    <AccessibleModal animationType="slide" onRequestClose={close}>
      <SafeAreaView style={familyScreenStyles.safe} accessibilityViewIsModal onAccessibilityEscape={close}>
        <ScreenHeader title={title} onClose={close} />
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView key={title} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </AccessibleModal>
  );
}

export function ActionButton({ label, accessibilityLabel, onPress, disabled, danger, secondary, expanded }: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  secondary?: boolean;
  expanded?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled, expanded }}
      onPress={onPress}
      disabled={disabled}
      style={[styles.action, secondary && styles.secondary, danger && styles.danger, disabled && styles.disabled]}
    >
      <Text style={[styles.actionText, secondary && styles.secondaryText, danger && styles.dangerText]}>{label}</Text>
      {expanded !== undefined && (
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={22} color={colors.primaryDark} />
      )}
    </TouchableOpacity>
  );
}

export function Choice({ label, selected, onPress, disabled }: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      onPress={onPress}
      disabled={disabled}
      style={[styles.choice, selected && styles.selected, disabled && styles.disabled]}
    >
      <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={22} color={colors.primaryDark} />
      <Text style={styles.choiceText}>{label}</Text>
    </TouchableOpacity>
  );
}

export const familyScreenStyles = themedStyles(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { padding: spacing.md, gap: spacing.sm },
  row: {
    backgroundColor: colors.surface, borderRadius: radius.md,
    borderColor: colors.border, borderWidth: 1, padding: spacing.md, gap: spacing.xs,
  },
  title: { color: colors.text, fontSize: fontSize.lg, fontWeight: "600" },
  text: { color: colors.textSecondary, fontSize: fontSize.base },
  label: { color: colors.text, fontSize: fontSize.base, fontWeight: "600" },
  field: { gap: spacing.sm },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  error: { color: colors.error, fontSize: fontSize.base },
  input: {
    backgroundColor: colors.inputBg, borderColor: colors.inputBorder, borderWidth: 1,
    borderRadius: radius.md, minHeight: touchMin, padding: spacing.md,
    color: colors.text, fontSize: fontSize.base,
  },
  multiline: { minHeight: 125, textAlignVertical: "top" },
}));

const styles = themedStyles(() => StyleSheet.create({
  flex: { flex: 1 },
  header: {
    borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface,
    paddingHorizontal: spacing.md, paddingVertical: spacing.xs,
  },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  headerTitle: {
    flexGrow: 1, flexShrink: 1, color: colors.text, fontSize: fontSize.xl, fontWeight: "700",
    textAlign: "left", paddingVertical: spacing.xs,
  },
  compactHeading: { paddingHorizontal: spacing.sm },
  iconButton: {
    minWidth: touchMin, minHeight: touchMin, alignItems: "center", justifyContent: "center",
    paddingVertical: spacing.xs, flexShrink: 1,
  },
  caption: { color: colors.primaryDark, fontSize: fontSize.base, textAlign: "center", flexShrink: 1 },
  deleteButton: { flexDirection: "row", gap: spacing.xs },
  form: { padding: spacing.md, gap: spacing.md },
  action: {
    minHeight: touchMin, maxWidth: "100%", justifyContent: "center", alignItems: "center",
    flexDirection: "row", gap: spacing.sm,
    borderRadius: radius.md, backgroundColor: colors.primaryDark, padding: spacing.sm,
  },
  actionText: { color: colors.onPrimary, fontSize: fontSize.base, fontWeight: "600", textAlign: "center", flexShrink: 1 },
  secondary: { backgroundColor: colors.surface, borderColor: colors.primary, borderWidth: 1 },
  secondaryText: { color: colors.primaryDark },
  choice: {
    flexDirection: "row", flexGrow: 1, maxWidth: "100%", alignItems: "center", justifyContent: "center",
    gap: spacing.sm, minHeight: touchMin, padding: spacing.sm, borderWidth: 1,
    borderRadius: radius.md, borderColor: colors.border, backgroundColor: colors.surface,
  },
  selected: { backgroundColor: colors.surfaceWarm, borderColor: colors.primary },
  choiceText: { color: colors.text, fontSize: fontSize.base, flexShrink: 1 },
  danger: { backgroundColor: colors.surface, borderColor: colors.error, borderWidth: 1 },
  dangerText: { color: colors.error },
  disabled: { opacity: 0.55 },
}));
