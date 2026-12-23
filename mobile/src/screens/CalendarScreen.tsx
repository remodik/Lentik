import React, { useCallback, useEffect, useRef, useState } from "react";
import { useFamilyList } from "../hooks/useFamilyList";
import { useFamilyManagement } from "../hooks/useFamilyManagement";
import {
  ActivityIndicator, Alert, SectionList, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { dateLabel, FamilyDateTimeField, nextHour, timeLabel } from "../components/FamilyDateTimeField";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  createEvent, deleteEvent, listEvents, updateEvent, type CalendarEvent, type CalendarEventInput,
} from "../api/calendar";
import { apiErrorMessage } from "../api/errors";
import {
  ActionButton, Choice, EditModal, IconButton, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import { useFamily } from "../context/FamilyContext";
import { useAuth } from "../context/AuthContext";
import type { RootStackParamList } from "../navigation/types";
import { themedStyles, colors, fontSize, spacing } from "../theme";

const monthLabel = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" });
const dayLabel = new Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long" });
const monthStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const shiftMonth = (date: Date, amount: number) =>
  new Date(date.getFullYear(), date.getMonth() + amount, 1);

const reminderOptions = [
  [null, "Не напоминать"], [10, "За 10 минут"], [30, "За 30 минут"],
  [60, "За час"], [1440, "За день"], ["custom", "Другое время"],
] as const;
const reminderUnits = [[1, "Минуты"], [60, "Часы"], [1440, "Дни"]] as const;
const maxReminder = 30 * 1440;

function reminderLabel(minutes: number) {
  const preset = reminderOptions.find(([value]) => value === minutes);
  if (preset) return preset[1].toLowerCase();
  if (minutes % 1440 === 0) return `за ${minutes / 1440} дн.`;
  if (minutes % 60 === 0) return `за ${minutes / 60} ч`;
  return `за ${minutes} мин`;
}

function eventTime(event: CalendarEvent) {
  const start = new Date(event.starts_at);
  const time = timeLabel.format(start);
  if (!event.ends_at) return time;
  const end = new Date(event.ends_at);
  const date = start.toDateString() === end.toDateString() ? "" : `${dateLabel.format(end)}, `;
  return `${time} — ${date}${timeLabel.format(end)}`;
}

function defaultStart(month: Date) {
  if (monthStart(new Date()).getTime() === month.getTime()) return nextHour();
  const start = new Date(month);
  start.setHours(12, 0, 0, 0);
  return start;
}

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

type EditorState = {
  initialDate: Date;
  item?: CalendarEvent;
};

function EventEditor({ familyId, initialDate, item, onClose, onSaved }: EditorState & {
  familyId: string;
  onClose: () => void;
  onSaved: (event: CalendarEvent) => void;
}) {
  const initialEnd = item?.ends_at ? Date.parse(item.ends_at) : null;
  const initialMinutes = item?.reminder_minutes ?? null;
  const initialUnit = initialMinutes && initialMinutes % 1440 === 0 ? 1440
    : initialMinutes && initialMinutes % 60 === 0 ? 60 : 1;
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState(item?.title ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [startsAt, setStartsAt] = useState(initialDate);
  const [hasEnd, setHasEnd] = useState(initialEnd !== null);
  const [endsAt, setEndsAt] = useState(() => new Date(initialEnd ?? initialDate.getTime() + 3_600_000));
  const [reminder, setReminder] = useState<number | null | "custom">(
    reminderOptions.some(([value]) => value === initialMinutes) ? initialMinutes : "custom",
  );
  const [choosingReminder, setChoosingReminder] = useState(false);
  const [amount, setAmount] = useState(initialMinutes ? String(initialMinutes / initialUnit) : "");
  const [unit, setUnit] = useState<number>(initialUnit);
  const minutes = reminder === "custom" ? Number(amount) * unit : reminder;
  const invalid = minutes !== null && (minutes < 1 || minutes > maxReminder);
  const reminderSummary = minutes === null ? "нет" : invalid ? "своё время" : reminderLabel(minutes);

  // Отправляем только правки, чтобы не перезаписать другие изменения семьи
  // и не сбросить уже отправленное напоминание при правке текста.
  const changes: Partial<CalendarEventInput> = {};
  if (title !== (item?.title ?? "")) changes.title = title.trim();
  if (description !== (item?.description ?? "")) changes.description = description.trim() || null;
  if (startsAt.getTime() !== initialDate.getTime()) changes.starts_at = startsAt.toISOString();
  if ((hasEnd ? endsAt.getTime() : null) !== initialEnd) changes.ends_at = hasEnd ? endsAt.toISOString() : null;
  if (minutes !== initialMinutes) changes.reminder_minutes = minutes;
  const dirty = Object.keys(changes).length > 0;
  const invalidEnd = hasEnd && endsAt <= startsAt &&
    (!item || changes.starts_at !== undefined || changes.ends_at !== undefined);
  const canSave = dirty && !saving && !!title.trim() && !invalid && !invalidEnd;

  const moveStart = (next: Date) => {
    const duration = endsAt.getTime() - startsAt.getTime();
    if (duration > 0) setEndsAt(new Date(next.getTime() + duration));
    setStartsAt(next);
  };

  const save = async () => {
    if (!canSave) return;
    const reschedule = !item || changes.starts_at !== undefined || changes.reminder_minutes !== undefined;
    if (reschedule && minutes !== null && startsAt.getTime() - minutes * 60_000 <= Date.now()) {
      Alert.alert("Время напоминания уже прошло", "Выберите другое время события или сохраните его без напоминания.");
      return;
    }
    setSaving(true);
    try {
      const { data } = item
        ? await updateEvent(familyId, item.id, changes)
        : await createEvent(familyId, {
            title: title.trim(), description: description.trim() || null, starts_at: startsAt.toISOString(),
            ends_at: hasEnd ? endsAt.toISOString() : null, reminder_minutes: minutes,
          });
      onSaved(data);
    } catch (err) {
      Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось сохранить событие"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <EditModal title={item ? "Изменить событие" : "Новое событие"} onClose={onClose} dirty={dirty} busy={saving}>
      <View style={ui.field}>
        <Text style={ui.label}>Название</Text>
        <TextInput
          accessibilityLabel="Название" style={ui.input} value={title}
          onChangeText={setTitle} maxLength={200} editable={!saving}
        />
      </View>
      <FamilyDateTimeField label="Когда начнётся событие?" date={startsAt} onChange={moveStart} disabled={saving} />
      <View style={ui.field}>
        {hasEnd && (
          <FamilyDateTimeField label="Когда закончится событие?" date={endsAt} onChange={setEndsAt} disabled={saving} />
        )}
        {invalidEnd && <Text accessibilityRole="alert" style={ui.error}>Окончание должно быть позже начала.</Text>}
        <ActionButton
          secondary disabled={saving} label={hasEnd ? "Убрать время окончания" : "Указать время окончания"}
          onPress={() => setHasEnd(value => !value)}
        />
      </View>
      <View style={ui.field}>
        <ActionButton
          secondary expanded={choosingReminder} disabled={saving}
          label={`Напоминание семье · ${reminderSummary}`}
          onPress={() => setChoosingReminder(value => !value)}
        />
        {choosingReminder && (
          <View accessibilityRole="radiogroup" style={ui.choices}>
            {reminderOptions.map(([value, label]) => (
              <Choice key={label} label={label} selected={reminder === value}
                onPress={() => { setReminder(value); setChoosingReminder(value === "custom"); }} disabled={saving} />
            ))}
          </View>
        )}
        {reminder === "custom" && (choosingReminder || invalid) && (
          <>
            <Text style={ui.label}>За сколько до начала?</Text>
            <TextInput
              accessibilityLabel="За сколько до начала" value={amount} style={ui.input}
              keyboardType="number-pad" onChangeText={text => setAmount(text.replace(/\D/g, ""))}
              maxLength={5} editable={!saving}
            />
            <View accessibilityRole="radiogroup" style={ui.choices}>
              {reminderUnits.map(([value, label]) => (
                <Choice key={label} label={label} selected={unit === value}
                  onPress={() => setUnit(value)} disabled={saving} />
              ))}
            </View>
            <Text style={amount && invalid ? ui.error : ui.text}>От 1 минуты до 30 дней</Text>
          </>
        )}
      </View>
      <View style={ui.field}>
        <Text style={ui.label}>Описание (необязательно)</Text>
        <TextInput
          accessibilityLabel="Описание" style={[ui.input, ui.multiline]} multiline
          value={description} onChangeText={setDescription} maxLength={1000} editable={!saving}
        />
      </View>
      <ActionButton label={saving ? "Сохранение…" : "Сохранить"} onPress={save} disabled={!canSave} />
    </EditModal>
  );
}

type Props = NativeStackScreenProps<RootStackParamList, "Calendar">;

export default function CalendarScreen({ navigation, route }: Props) {
  const familyId = useFamily().currentFamily?.family_id;
  const { user } = useAuth();
  const canManageOthers = useFamilyManagement("calendar");
  const { width, fontScale } = useWindowDimensions();
  const compact = width <= 370 * fontScale;
  const targetDate = route.params?.startsAt;
  const lastParams = useRef(route.params);
  const [month, setMonth] = useState(() => monthStart(new Date(targetDate ?? Date.now())));
  const loadMonth = useCallback(
    (id: string, signal: AbortSignal) => eventsInLocalMonth(id, month, signal), [month],
  );
  const { items: events, setItems: setEvents, loading, error, reload } = useFamilyList(
    familyId, loadMonth, "Не удалось загрузить события",
  );
  const [editor, setEditor] = useState<EditorState | null>(null);

  useEffect(() => {
    // Новое уведомление может вести в уже открытый месяц с устаревшей выдачей.
    if (!targetDate || route.params === lastParams.current) return;
    lastParams.current = route.params;
    setEvents([]);
    setMonth(monthStart(new Date(targetDate)));
  }, [targetDate, route.params, setEvents]);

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
            reload();
          } catch (err) {
            Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось удалить событие"));
          }
        },
      },
    ]);
  };

  const showMonth = (next: Date) => {
    setEvents([]);
    setMonth(next);
  };
  const saved = (event: CalendarEvent) => {
    const next = monthStart(new Date(event.starts_at));
    const sameMonth = month.getTime() === next.getTime();
    setEditor(null);
    setEvents((items) => sameMonth
      ? [event, ...items.filter(item => item.id !== event.id)].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
      : [event]);
    setMonth(next);
  };
  const today = monthStart(new Date());
  const monthHeading = (
    <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.monthLabel}>
      {monthLabel.format(month)}
    </Text>
  );

  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader
        title="Календарь"
        onClose={navigation.goBack}
        action={<IconButton icon="add" caption="Добавить" label="Добавить событие"
          onPress={() => setEditor({ initialDate: defaultStart(month) })} />}
      />
      <SectionList
        key={month.getTime()}
        sections={eventSections(events)}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={ui.list}
        refreshing={loading && events.length > 0}
        onRefresh={reload}
        ListHeaderComponent={(
          <View style={ui.field}>
            {compact && monthHeading}
            <View style={styles.month}>
              <IconButton icon="chevron-back" caption="Раньше" label="Предыдущий месяц" onPress={() => showMonth(shiftMonth(month, -1))} />
              {!compact && monthHeading}
              <IconButton icon="chevron-forward" caption="Позже" label="Следующий месяц" onPress={() => showMonth(shiftMonth(month, 1))} />
            </View>
            {today.getTime() !== month.getTime() && (
              <ActionButton secondary label="К текущему месяцу" onPress={() => showMonth(today)} />
            )}
            {error ? (
              <>
                <Text accessibilityRole="alert" style={ui.error}>{error}</Text>
                <ActionButton label="Повторить" onPress={reload} />
              </>
            ) : null}
          </View>
        )}
        ListEmptyComponent={loading ? <ActivityIndicator accessibilityLabel="Загрузка событий" color={colors.primary} /> : error ? null : (
          <View style={ui.row}>
            <Text style={ui.title}>В этом месяце событий нет</Text>
            <Text style={ui.text}>Нажмите «Добавить», чтобы запланировать семейное событие.</Text>
          </View>
        )}
        renderSectionHeader={({ section }) => <Text accessibilityRole="header" style={ui.label}>{section.title}</Text>}
        renderItem={({ item }) => (
          <View style={ui.row}>
            <Text style={styles.time}>{eventTime(item)}</Text>
            <Text style={ui.title}>{item.title}</Text>
            {item.description ? <Text style={ui.text}>{item.description}</Text> : null}
            {item.reminder_minutes != null && (
              <Text style={ui.text}>Напоминание {reminderLabel(item.reminder_minutes)}</Text>
            )}
            {item.creator_name ? <Text style={ui.text}>{item.creator_name}</Text> : null}
            {(canManageOthers || item.created_by === user?.id) && (
              <View style={styles.footer}>
                <IconButton icon="pencil-outline" caption="Изменить" label={`Изменить событие «${item.title}»`}
                  onPress={() => setEditor({ item, initialDate: new Date(item.starts_at) })} />
                <IconButton danger icon="trash-outline" caption="Удалить"
                  label={`Удалить событие «${item.title}»`} onPress={() => remove(item)} />
              </View>
            )}
          </View>
        )}
      />
      {editor && familyId && (
        <EventEditor familyId={familyId} {...editor} onClose={() => setEditor(null)} onSaved={saved} />
      )}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  month: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  monthLabel: { textAlign: "center", fontSize: fontSize.lg, fontWeight: "700", color: colors.text, flexShrink: 1 },
  time: { fontSize: fontSize.lg, fontWeight: "700", color: colors.primaryDark },
  footer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
}));
