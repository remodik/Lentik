import React from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { useFamily } from "../context/FamilyContext";
import { themedStyles, colors, fontSize, radius, spacing, touchMin } from "../theme";

const sections = [
  ["Calendar", "Календарь", "События семьи", "calendar-outline"],
  ["Reminders", "Напоминания", "Что и когда сделать", "alarm-outline"],
  ["Notes", "Заметки", "Личные и общие записи", "document-text-outline"],
  ["Budget", "Бюджет", "Доходы и расходы", "wallet-outline"],
  ["Wishlists", "Подарки и покупки", "Желания и общие списки", "gift-outline"],
  ["TimeCapsules", "Капсулы времени", "Послания в будущее", "hourglass-outline"],
] as const;

export default function PlansScreen() {
  const { currentFamily } = useFamily();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 310 * fontScale;
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.list}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>Планы</Text>
          <Text style={styles.subtitle}>{currentFamily?.family_name}</Text>
        </View>
        {sections.map(([route, label, description, icon]) => (
          <TouchableOpacity
            key={route}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={description}
            onPress={() => navigation.navigate(route)}
            style={styles.row}
          >
            {!compact && <View style={styles.symbol}>
              <Ionicons name={icon} size={28} color={colors.primary} />
            </View>}
            <View style={styles.copy}>
              <Text style={styles.label}>{label}</Text>
              <Text style={styles.subtitle}>{description}</Text>
            </View>
            <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
          </TouchableOpacity>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { padding: spacing.md, gap: spacing.md },
  header: { paddingVertical: spacing.sm },
  title: { fontSize: fontSize["2xl"], fontWeight: "800", color: colors.text },
  subtitle: { marginTop: spacing.xs, fontSize: fontSize.base, color: colors.textSecondary },
  row: {
    minHeight: touchMin, flexDirection: "row", alignItems: "center", gap: spacing.sm,
    padding: spacing.md, borderRadius: radius.lg, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surface,
  },
  symbol: {
    width: 48, height: 48, alignItems: "center", justifyContent: "center",
    backgroundColor: colors.surfaceWarm, borderRadius: radius.md,
  },
  copy: { flex: 1 },
  label: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text },
}));
