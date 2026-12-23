import React, { useState } from "react";
import {
  ActivityIndicator, Alert, FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { dateLabel, FamilyDateTimeField, nextHour, timeLabel } from "../components/FamilyDateTimeField";
import {
  ActionButton, Choice, EditModal, IconButton, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import { createReminder, deleteReminder, listReminders, toggleReminderDone, updateReminder } from "../api/reminders";
import { apiErrorMessage } from "../api/errors";
import type { Reminder, RepeatRule } from "../api/types";
import { useFamily } from "../context/FamilyContext";
import { useAuth } from "../context/AuthContext";
import { useFamilyList } from "../hooks/useFamilyList";
import { useFamilyManagement } from "../hooks/useFamilyManagement";
import { themedStyles, colors, fontSize, radius, spacing, touchMin } from "../theme";

const filters = [["upcoming", "Активные"], ["done", "Готовые"], ["all", "Все"]] as const;
type FilterKey = typeof filters[number][0];
const repeatLabels: Record<RepeatRule, string> = {
  none: "Не повторять",
  daily: "Каждый день",
  weekly: "Каждую неделю",
  monthly: "Каждый месяц",
};

async function loadReminders(familyId: string, signal: AbortSignal) {
  return (await listReminders(familyId, { signal })).data;
}

function formatWhen(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const day = date.toDateString() === today.toDateString() ? "Сегодня"
    : date.toDateString() === tomorrow.toDateString() ? "Завтра" : dateLabel.format(date);
  return `${day} в ${timeLabel.format(date)}`;
}

function ordered(items: Reminder[]) {
  return items.sort((a, b) => Date.parse(a.remind_at) - Date.parse(b.remind_at));
}

function ReminderEditor({ familyId, item, onSaved, onDeleted, onClose }: {
  familyId: string;
  item?: Reminder;
  onSaved: (item: Reminder) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const canChangeVisibility = !item || item.author_id === user?.id;
  const [initialDate] = useState(() => item ? new Date(item.remind_at) : nextHour());
  const [date, setDate] = useState(initialDate);
  const [title, setTitle] = useState(item?.title ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [repeat, setRepeat] = useState<RepeatRule>(item?.repeat_rule ?? "none");
  const [choosingRepeat, setChoosingRepeat] = useState(false);
  const [personal, setPersonal] = useState(item?.is_personal ?? true);
  const [busy, setBusy] = useState(false);
  const dateChanged = date.getTime() !== initialDate.getTime();
  const dirty = dateChanged || title !== (item?.title ?? "") || notes !== (item?.notes ?? "") ||
    repeat !== (item?.repeat_rule ?? "none") || personal !== (item?.is_personal ?? true);

  const save = async () => {
    if (!title.trim() || busy) return;
    const payload = {
      title: title.trim(), notes: notes.trim() || null, repeat_rule: repeat,
      ...(dateChanged ? { remind_at: date.toISOString() } : {}),
      ...(item?.is_done && dateChanged ? { is_done: false } : {}),
    };
    setBusy(true);
    try {
      const { data } = item
        ? await updateReminder(item.id, canChangeVisibility ? { ...payload, is_personal: personal } : payload)
        : await createReminder(familyId, { ...payload, remind_at: date.toISOString(), is_personal: personal });
      onSaved(data);
    } catch (err) {
      Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось сохранить напоминание"));
    } finally {
      setBusy(false);
    }
  };

  const confirmTime = () => {
    if ((!item || dateChanged) && date.getTime() <= Date.now()) {
      Alert.alert("Это время уже прошло", "Уведомление может прийти сразу. Сохранить напоминание?", [
        { text: "Изменить время", style: "cancel" },
        { text: "Сохранить", onPress: save },
      ]);
    } else {
      void save();
    }
  };

  const remove = () => {
    if (!item || busy) return;
    Alert.alert("Удалить напоминание?", item.title, [
      { text: "Отмена", style: "cancel" },
      {
        text: "Удалить", style: "destructive",
        onPress: async () => {
          setBusy(true);
          try {
            await deleteReminder(item.id);
            onDeleted(item.id);
          } catch (err) {
            Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось удалить напоминание"));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  return (
    <EditModal title={item ? "Напоминание" : "Новое напоминание"} onClose={onClose} dirty={dirty} busy={busy}>
      <View style={ui.field}>
        <Text style={ui.label}>Что напомнить?</Text>
        <TextInput
          accessibilityLabel="Что напомнить" style={ui.input} value={title}
          onChangeText={setTitle} maxLength={200} editable={!busy}
        />
      </View>
      <FamilyDateTimeField label="Когда напомнить?" date={date} onChange={setDate} disabled={busy} />
      {item?.is_done && dateChanged && (
        <Text style={ui.text}>С новым временем напоминание снова станет активным.</Text>
      )}
      <View style={ui.field}>
        <ActionButton
          secondary label={repeatLabels[repeat]} disabled={busy} expanded={choosingRepeat}
          onPress={() => setChoosingRepeat(value => !value)}
        />
        {choosingRepeat && (
          <View accessibilityRole="radiogroup" style={ui.choices}>
            {(Object.keys(repeatLabels) as RepeatRule[]).map(key => (
              <Choice
                key={key} label={repeatLabels[key]} selected={key === repeat} disabled={busy}
                onPress={() => { setRepeat(key); setChoosingRepeat(false); }}
              />
            ))}
          </View>
        )}
      </View>
      <View style={ui.field}>
        <Text style={ui.label}>Заметка (необязательно)</Text>
        <TextInput
          accessibilityLabel="Заметка" style={[ui.input, ui.multiline]} multiline
          value={notes} onChangeText={setNotes} maxLength={2000} editable={!busy}
        />
      </View>
      {canChangeVisibility ? (
        <View style={ui.field}>
          <Text style={ui.label}>Кому напомнить?</Text>
          <View accessibilityRole="radiogroup" style={ui.choices}>
            <Choice label="Только мне" selected={personal} onPress={() => setPersonal(true)} disabled={busy} />
            <Choice label="Всей семье" selected={!personal} onPress={() => setPersonal(false)} disabled={busy} />
          </View>
        </View>
      ) : <Text style={ui.text}>Видно всей семье</Text>}
      <ActionButton
        label={busy ? "Подождите…" : personal ? "Сохранить для себя" : "Сохранить для семьи"}
        onPress={confirmTime} disabled={busy || !title.trim() || !dirty}
      />
      {item && <ActionButton label="Удалить напоминание" danger onPress={remove} disabled={busy} />}
    </EditModal>
  );
}

export default function RemindersScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "Reminders">) {
  const familyId = useFamily().currentFamily?.family_id;
  const { user } = useAuth();
  const canManageOthers = useFamilyManagement("reminders");
  const { items, setItems, loading, error, reload } = useFamilyList(
    familyId, loadReminders, "Не удалось загрузить напоминания",
  );
  const [filter, setFilter] = useState<FilterKey>("upcoming");
  const [editor, setEditor] = useState<"new" | Reminder | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const visible = items.filter(item => filter === "all" || item.is_done === (filter === "done"));

  const toggle = async (item: Reminder) => {
    if (pendingId) return;
    setPendingId(item.id);
    try {
      const { data } = await toggleReminderDone(item.id);
      setItems(previous => ordered(previous.map(row => row.id !== item.id ? row : {
        ...row, is_done: data.is_done, remind_at: data.next_remind_at ?? row.remind_at,
      })));
      reload();
    } catch (err) {
      Alert.alert("Ошибка", apiErrorMessage(err, "Не удалось обновить напоминание"));
    } finally {
      setPendingId(null);
    }
  };

  const requestToggle = (item: Reminder) => {
    if (item.is_done || item.repeat_rule === "none") return void toggle(item);
    Alert.alert("Пропустить один раз?", `«${item.title}» на ${formatWhen(item.remind_at).toLowerCase()}. Остальные повторы сохранятся.`, [
      { text: "Отмена", style: "cancel" },
      { text: "Пропустить", onPress: () => void toggle(item) },
    ]);
  };

  const renderItem = ({ item }: { item: Reminder }) => {
    const canChange = item.author_id === user?.id || (!item.is_personal && canManageOthers);
    const overdue = !item.is_done && Date.parse(item.remind_at) < Date.now();
    const when = formatWhen(item.remind_at);
    const action = item.is_done ? "Вернуть в активные"
      : item.repeat_rule !== "none" ? "Пропустить раз" : "Готово";
    return (
      <View style={ui.row}>
        <Text style={[ui.label, item.is_done ? styles.done : overdue ? ui.error : styles.active]}>
          {item.is_done ? "Выполнено" : `${overdue ? "Срок прошёл" : "Запланировано"} · ${when}`}
        </Text>
        <Text style={ui.title}>{item.title}</Text>
        {item.is_done && <Text style={ui.text}>Было запланировано на {when.toLowerCase()}</Text>}
        {item.notes ? <Text style={ui.text}>{item.notes}</Text> : null}
        {item.repeat_rule !== "none" && <Text style={ui.text}>{repeatLabels[item.repeat_rule]}</Text>}
        <Text style={ui.text}>
          {item.is_personal ? "Только для меня" : `Для всей семьи${item.author_name ? " · " + item.author_name : ""}`}
        </Text>
        {canChange && (
          <View style={styles.actions}>
            <ActionButton secondary label={pendingId === item.id ? "Подождите…" : action}
              accessibilityLabel={`${action}. ${item.title}`}
              onPress={() => requestToggle(item)} disabled={pendingId !== null} />
            <IconButton icon="pencil-outline" caption="Изменить" label={`Изменить напоминание «${item.title}»`}
              onPress={() => setEditor(item)} disabled={pendingId !== null} />
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Напоминания" onClose={navigation.goBack}
        action={<IconButton icon="add-circle-outline" label="Новое напоминание" caption="Добавить" onPress={() => setEditor("new")} />}
      />
      <FlatList
        data={visible} keyExtractor={item => item.id} renderItem={renderItem}
        contentContainerStyle={ui.list} onRefresh={reload} refreshing={loading && visible.length > 0}
        ListHeaderComponent={(
          <View style={ui.field}>
            <View style={ui.choices}>
              {filters.map(([key, label]) => (
                <TouchableOpacity
                  key={key} accessibilityRole="button" accessibilityState={{ selected: filter === key }}
                  onPress={() => setFilter(key)} style={[styles.filter, filter === key && styles.selected]}
                >
                  <Text style={[styles.filterText, filter === key && styles.selectedText]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {error ? (
              <>
                <Text accessibilityRole="alert" style={ui.error}>{error}</Text>
                <ActionButton label="Повторить" onPress={reload} />
              </>
            ) : null}
          </View>
        )}
        ListEmptyComponent={loading ? <ActivityIndicator accessibilityLabel="Загрузка напоминаний" color={colors.primary} /> : error ? null : (
          <View style={ui.row}>
            <Text style={ui.title}>{filter === "done" ? "Пока ничего не выполнено" : "Напоминаний пока нет"}</Text>
            <Text style={ui.text}>{filter === "done"
              ? "Здесь появятся выполненные напоминания."
              : "Нажмите «Добавить», чтобы создать напоминание."}</Text>
          </View>
        )}
      />
      {editor && familyId && (
        <ReminderEditor familyId={familyId} item={editor === "new" ? undefined : editor}
          onClose={() => setEditor(null)}
          onSaved={saved => {
            setItems(previous => ordered([saved, ...previous.filter(item => item.id !== saved.id)]));
            if (!saved.is_done && filter === "done") setFilter("upcoming");
            setEditor(null);
            reload();
          }}
          onDeleted={id => {
            setItems(previous => previous.filter(item => item.id !== id));
            setEditor(null);
            reload();
          }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  done: { color: colors.success },
  active: { color: colors.primaryDark },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  filter: {
    flexGrow: 1, minHeight: touchMin, minWidth: touchMin, maxWidth: "100%",
    padding: spacing.sm, alignItems: "center", justifyContent: "center",
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface,
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterText: { color: colors.text, fontSize: fontSize.base, fontWeight: "600", textAlign: "center" },
  selectedText: { color: colors.onPrimary },
}));
