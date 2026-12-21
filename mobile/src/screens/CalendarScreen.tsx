import React, { useEffect, useState } from "react";
import {
  ActivityIndicator, Alert, Platform, SectionList, StyleSheet, Text, TextInput, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import DateTimePicker from "@react-native-community/datetimepicker";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { createEvent, deleteEvent, listEvents, type CalendarEvent } from "../api/calendar";
import { apiErrorMessage } from "../api/errors";
import {
  ActionButton, EditModal, IconButton, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import { useFamily } from "../context/FamilyContext";
import type { RootStackParamList } from "../navigation/types";
import { colors, spacing } from "../theme";

const monthLabel = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" });
const dayLabel = new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long" });
const dateLabel = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long" });
const timeLabel = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });

const monthStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const shiftMonth = (date: Date, amount: number) =>
  new Date(date.getFullYear(), date.getMonth() + amount, 1);

function eventSections(events: CalendarEvent[]) {
  const days = new Map<string, { key: string; title: string; data: CalendarEvent[] }>();
  for (const event of events) {
    const date = new Date(event.starts_at);
    const key = date.toDateString();
    const day = days.get(key) ?? { key, title: dayLabel.format(date), data: [] };
    day.data.push(event);
    days.set(key, day);
  }
  return [...days.values()];
}

async function eventsInLocalMonth(familyId: string, start: Date, signal: AbortSignal) {
  const end = shiftMonth(start, 1);
  // API фильтрует по месяцам UTC. Запрашиваем все месяцы, пересекающие локальный.
  const requests = [];
  const first = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  for (const cursor = first; cursor < end; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
    requests.push(listEvents(familyId, cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, signal));
  }
  const responses = await Promise.all(requests);
  return responses
    .flatMap(({ data }) => data)
    .filter((event) => {
      const starts = new Date(event.starts_at);
      return starts >= start && starts < end;
    })
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
}

type Props = NativeStackScreenProps<RootStackParamList, "Calendar">;

export default function CalendarScreen({ navigation, route }: Props) {
  const familyId = useFamily().currentFamily?.family_id;
  const targetDate = route.params?.startsAt;
  const [month, setMonth] = useState(() => monthStart(new Date(targetDate ?? Date.now())));
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startsAt, setStartsAt] = useState(() => new Date());
  const [picker, setPicker] = useState<"date" | "time" | null>(null);

  useEffect(() => {
    if (!targetDate) return;
    setMonth((current) => {
      const target = monthStart(new Date(targetDate));
      return target.getTime() === current.getTime() ? current : target;
    });
  }, [targetDate]);

  useEffect(() => {
    if (!familyId) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void eventsInLocalMonth(familyId, month, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setEvents(items);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(apiErrorMessage(err, "Не удалось загрузить события"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [familyId, month, revision]);

  const openAdd = () => {
    const now = new Date();
    const start = monthStart(now).getTime() === month.getTime() ? now : new Date(month);
    start.setHours(12, 0, 0, 0);
    setStartsAt(start);
    setTitle("");
    setDescription("");
    setPicker(null);
    setAdding(true);
  };

  const save = async () => {
    if (!familyId || !title.trim() || saving) return;
    setSaving(true);
    try {
      await createEvent(familyId, {
        title: title.trim(), description: description.trim() || null, starts_at: startsAt.toISOString(),
      });
      setAdding(false);
      setEvents([]);
      setLoading(true);
      setMonth(monthStart(startsAt));
    } catch (err) {
      Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось создать событие"));
    } finally {
      setSaving(false);
    }
  };

  const remove = (event: CalendarEvent) => {
    if (!familyId) return;
    Alert.alert("Удалить событие?", event.title, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить", style: "destructive",
        onPress: async () => {
          try {
            await deleteEvent(familyId, event.id);
            setEvents((items) => items.filter((item) => item.id !== event.id));
            setRevision((value) => value + 1);
          } catch (err) {
            Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось удалить событие"));
          }
        },
      },
    ]);
  };

  const changeMonth = (amount: number) => {
    setEvents([]);
    setLoading(true);
    setMonth((value) => shiftMonth(value, amount));
  };

  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader
        title="Календарь"
        onClose={navigation.goBack}
        action={<IconButton icon="add" label="Добавить событие" onPress={openAdd} />}
      />
      <View style={styles.month}>
        <IconButton icon="chevron-back" label="Предыдущий месяц" onPress={() => changeMonth(-1)} />
        <Text style={[ui.title, styles.monthLabel]}>{monthLabel.format(month)}</Text>
        <IconButton icon="chevron-forward" label="Следующий месяц" onPress={() => changeMonth(1)} />
      </View>
      <SectionList
        sections={eventSections(events)}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={ui.list}
        refreshing={loading}
        onRefresh={() => setRevision((value) => value + 1)}
        ListHeaderComponent={error ? (
          <View style={styles.empty}>
            <Text style={ui.text}>{error}</Text>
            <ActionButton label="Повторить" onPress={() => setRevision((value) => value + 1)} />
          </View>
        ) : null}
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.primary} /> : error ? null : (
          <Text style={ui.text}>В этом месяце событий нет</Text>
        )}
        renderSectionHeader={({ section }) => <Text style={ui.label}>{section.title}</Text>}
        renderItem={({ item }) => (
          <View style={[ui.row, styles.event]}>
            <View style={styles.eventBody}>
              <Text style={ui.title}>{item.title}</Text>
              <Text style={ui.text}>
                {timeLabel.format(new Date(item.starts_at))}
                {item.ends_at ? ` — ${dateLabel.format(new Date(item.ends_at))}, ${timeLabel.format(new Date(item.ends_at))}` : ""}
              </Text>
              {item.description ? <Text style={ui.text}>{item.description}</Text> : null}
            </View>
            <IconButton icon="trash-outline" label={`Удалить событие «${item.title}»`} onPress={() => remove(item)} />
          </View>
        )}
      />
      {adding ? (
        <EditModal title="Новое событие" onClose={() => { if (!saving) setAdding(false); }}>
          <Text style={ui.label}>Название</Text>
          <TextInput accessibilityLabel="Название" style={ui.input} value={title} onChangeText={setTitle} maxLength={200} />
          <Text style={ui.label}>Описание</Text>
          <TextInput
            accessibilityLabel="Описание" style={[ui.input, ui.multiline]} multiline
            value={description} onChangeText={setDescription} maxLength={1000}
          />
          <ActionButton label={`Дата · ${dateLabel.format(startsAt)}`} onPress={() => setPicker("date")} disabled={saving} />
          <ActionButton label={`Время · ${timeLabel.format(startsAt)}`} onPress={() => setPicker("time")} disabled={saving} />
          {picker ? (
            <DateTimePicker
              key={picker}
              value={startsAt}
              mode={picker}
              onChange={(event, value) => {
                if (Platform.OS === "android") setPicker(null);
                if (event.type !== "set" || !value) return;
                const next = new Date(startsAt);
                if (picker === "date") next.setFullYear(value.getFullYear(), value.getMonth(), value.getDate());
                else next.setHours(value.getHours(), value.getMinutes(), 0, 0);
                setStartsAt(next);
              }}
            />
          ) : null}
          <ActionButton label={saving ? "Сохранение…" : "Сохранить"} onPress={save} disabled={saving || !title.trim()} />
        </EditModal>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  month: { flexDirection: "row", alignItems: "center" },
  monthLabel: { flex: 1, textAlign: "center" },
  event: { flexDirection: "row", alignItems: "center" },
  eventBody: { flex: 1, gap: spacing.xs },
  empty: { gap: spacing.sm },
});
