import React from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { colors } from "../theme";
import { ActionButton, familyScreenStyles as ui } from "./FamilyScreenControls";

export default function FamilyResourceStatus({ error, loading, data, reload }: {
  error?: string; loading: boolean; data?: unknown; reload: () => void;
}) {
  if (error) return (
    <View style={ui.field}>
      <Text accessibilityRole="alert" style={ui.error}>{error}</Text>
      <ActionButton label="Повторить" secondary onPress={reload} />
    </View>
  );
  return loading && !data ? <ActivityIndicator accessibilityLabel="Загрузка" color={colors.primary} /> : null;
}
