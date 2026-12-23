import React from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import AccessibleModal from "./AccessibleModal";
import { colors, fontSize, radius, spacing, themedStyles } from "../theme";

type Props = {
  title: string;
  subtitle?: string;
  placement?: "top" | "center" | "bottom";
  onClose: () => void;
  busy?: boolean;
  dirty?: boolean;
  children: React.ReactNode;
};

export default function ChatPopup({ title, subtitle, placement = "center", onClose, busy, dirty, children }: Props) {
  function close() {
    if (busy) return;
    if (!dirty) return onClose();
    Alert.alert("Закрыть без сохранения?", "Изменения будут потеряны.", [
      { text: "Продолжить", style: "cancel" },
      { text: "Не сохранять", style: "destructive", onPress: onClose },
    ]);
  }
  return <AccessibleModal transparent animationType="fade" onRequestClose={close}>
    {/* Фон и карточка — соседние элементы. Касание внутри не закрывает меню и не попадает в чат. */}
    <Pressable style={[StyleSheet.absoluteFill, styles.shade]} onPress={close} accessible={false} importantForAccessibility="no" />
    <KeyboardAvoidingView style={styles.flex} pointerEvents="box-none" behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <SafeAreaView pointerEvents="box-none" style={[styles.area, styles[placement]]}>
        <View style={styles.card} collapsable={false} accessibilityViewIsModal onAccessibilityEscape={close}>
          <View style={styles.header}>
            <View style={styles.flex}>
              <Text accessibilityRole="header" style={styles.title} numberOfLines={2}>{title}</Text>
              {!!subtitle && <Text style={styles.subtitle} numberOfLines={2}>{subtitle}</Text>}
            </View>
            <TouchableOpacity style={styles.close} accessibilityRole="button" accessibilityLabel="Закрыть"
              disabled={busy} onPress={close}>
              <Ionicons name="close" size={24} color={colors.primary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {children}
          </ScrollView>
        </View>
      </SafeAreaView>
    </KeyboardAvoidingView>
  </AccessibleModal>;
}

type MenuItemProps = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  expanded?: boolean;
};

export function ChatMenuItem({ label, icon, onPress, disabled, danger, expanded }: MenuItemProps) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, expanded }}
    disabled={disabled} onPress={onPress} style={[styles.action, disabled && styles.disabled]}>
    <Ionicons name={icon} size={22} color={danger ? colors.error : colors.primary} />
    <Text style={[styles.label, danger && styles.danger]}>{label}</Text>
    {expanded !== undefined && <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={20} color={colors.primary} />}
  </TouchableOpacity>;
}

const styles = themedStyles(() => StyleSheet.create({
  shade: { backgroundColor: "rgba(0,0,0,0.42)" },
  flex: { flex: 1 },
  area: { flex: 1, padding: 12 },
  top: { justifyContent: "flex-start", alignItems: "flex-end", paddingTop: 52 },
  center: { justifyContent: "center", alignItems: "center" },
  bottom: { justifyContent: "flex-end", alignItems: "flex-start", paddingBottom: spacing.md },
  card: {
    width: "100%", maxWidth: 336, maxHeight: "85%", borderWidth: 1, borderColor: colors.border,
    borderRadius: radius.lg, backgroundColor: colors.surface, overflow: "hidden",
  },
  header: {
    flexDirection: "row", alignItems: "center", paddingLeft: spacing.md, paddingRight: spacing.xs,
    paddingVertical: spacing.xs, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  title: { fontSize: fontSize.base, fontWeight: "700", color: colors.text },
  subtitle: { fontSize: fontSize.xs, color: colors.textSecondary, marginVertical: spacing.xs },
  close: { width: 48, minHeight: 48, justifyContent: "center", alignItems: "center" },
  content: { flexGrow: 0, flexShrink: 1, paddingHorizontal: spacing.sm },
  action: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, padding: spacing.sm },
  label: { flex: 1, fontSize: fontSize.base, color: colors.text },
  danger: { color: colors.error },
  disabled: { opacity: 0.55 },
}));
