import React, { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { getReminder } from "../api/reminders";
import { apiErrorMessage } from "../api/errors";
import type { Reminder } from "../api/types";
import { ActionButton, ScreenHeader, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import type { RootStackParamList } from "../navigation/types";
import { colors } from "../theme";

type Props = NativeStackScreenProps<RootStackParamList, "PushReminder">;
const when = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeStyle: "short" });

export default function PushReminderScreen({ navigation, route }: Props) {
  const { reminderId, pushKey } = route.params;
  const [reminder, setReminder] = useState<Reminder | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setReminder(null);
    setError("");
    void getReminder(reminderId, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) setReminder(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(apiErrorMessage(err, "Не удалось открыть напоминание"));
      });
    return () => controller.abort();
  }, [reminderId, pushKey, attempt]);

  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Напоминание" onClose={navigation.goBack} />
      <ScrollView contentContainerStyle={ui.list}>
        {reminder ? (
          <View style={ui.row}>
            <Text accessibilityRole="header" style={ui.title}>{reminder.title}</Text>
            <Text style={ui.text}>
              {reminder.repeat_rule !== "none" && !reminder.is_done && Date.parse(reminder.remind_at) > Date.now()
                ? "Следующее напоминание · " : ""}
              {when.format(new Date(reminder.remind_at))}
            </Text>
            {reminder.notes ? <Text style={ui.text}>{reminder.notes}</Text> : null}
            {reminder.is_done ? <Text style={ui.text}>Выполнено</Text> : null}
          </View>
        ) : error ? (
          <>
            <Text accessibilityRole="alert" style={ui.error}>{error}</Text>
            <ActionButton label="Повторить" onPress={() => setAttempt(value => value + 1)} />
          </>
        ) : <ActivityIndicator color={colors.primary} />}
      </ScrollView>
    </SafeAreaView>
  );
}
