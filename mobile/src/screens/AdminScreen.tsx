import React, { useEffect, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import client from "../api/client";
import {
  ActionButton, Choice, EditModal, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import FamilyResourceStatus from "../components/FamilyResourceStatus";
import { useAuth } from "../context/AuthContext";
import { useFamilyAction, useFamilyResource } from "../hooks/useFamilyResource";
import type { RootStackParamList } from "../navigation/types";
import { colors } from "../theme";

type Stats = {
  users: number; families: number; messages: number; banned_users: number; uploads_bytes: number;
  users_delta_7d: number; families_delta_7d: number; messages_delta_7d: number;
};
type Row = { id: string; created_at: string };
type Profile = { username: string; display_name: string; is_developer: boolean; is_banned: boolean; is_online: boolean };
type User = Row & Profile & {
  family_count: number; ban_reason: string | null; ban_expires_at: string | null;
};
type UserDetail = User & {
  last_seen_at: string | null;
  banned_at: string | null;
  families: { family_id: string; family_name: string; role: string }[];
};
type Family = Row & { name: string; member_count: number };
type FamilyDetail = Family & { members: (Profile & { user_id: string; role: string })[] };
type Audit = Row & {
  actor_display_name: string | null; actor_username: string | null; action: string;
  target_type: string | null; target_id: string | null; metadata: Record<string, unknown> | null;
};
type Detail = { tab: "users" | "families"; id: string };
const tabs = { stats: "Статистика", users: "Пользователи", families: "Семьи", audit: "Журнал действий" };
const durations = [[1, "1 час"], [24, "1 день"], [168, "7 дней"], [720, "30 дней"], [0, "Бессрочно"]] as const;
const roles: Record<string, string> = { owner: "Владелец", admin: "Администратор", member: "Участник" };
const categories: Record<string, string> = { user: "Пользователи", family: "Семьи", moderation: "Модерация",
  chat: "Чаты", role: "Роли", tree: "Древо", note: "Заметки", reminder: "Напоминания" };
const labels: Record<string, string> = {
  reason: "Причина", expires_at: "До", name: "Название", display_name: "Имя", title: "Заголовок",
  from: "Было", to: "Стало", author_name: "Автор", chat_name: "Чат", new_owner_name: "Новый владелец",
};
const pageSize = 50;

function date(value: string) {
  return new Date(value).toLocaleString("ru-RU");
}

function size(bytes: number) {
  if (bytes < 0) return "нет данных";
  if (bytes < 1024) return bytes + " Б";
  const power = Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024)));
  return (bytes / (1024 ** power)).toFixed(1) + " " + ["Б", "КБ", "МБ", "ГБ", "ТБ"][power];
}

function Summary({ stats }: { stats: Stats }) {
  return (
    <>
      {(["users", "families", "messages"] as const).map(key => (
        <View key={key} style={ui.row}>
          <Text style={ui.title}>{key === "messages" ? "Сообщения" : tabs[key]} · {stats[key]}</Text>
          <Text style={ui.text}>За неделю добавлено · {stats[`${key}_delta_7d`]}</Text>
        </View>
      ))}
      <View style={ui.row}>
        <Text style={ui.label}>Заблокировано · {stats.banned_users}</Text>
        <Text style={ui.label}>Файлы · {size(stats.uploads_bytes)}</Text>
      </View>
    </>
  );
}

function ProfileInfo({ person }: { person: Profile }) {
  return (
    <>
      <Text style={ui.title}>{person.display_name}</Text>
      <Text style={ui.text}>@{person.username} · {person.is_online ? "В сети" : "Не в сети"}</Text>
      {person.is_banned && <Text style={ui.error}>Заблокирован</Text>}
      {person.is_developer && <Text style={ui.label}>Разработчик</Text>}
    </>
  );
}

function Details({ selected, open, close, changed }: {
  selected: Detail; open: (detail: Detail) => void; close: () => void; changed: () => void;
}) {
  const path = "/admin/" + selected.tab + "/" + selected.id;
  const resource = useFamilyResource<UserDetail | FamilyDetail>(path);
  const { busy, run } = useFamilyAction(resource.reload);
  const [blocking, setBlocking] = useState(false);
  const [reason, setReason] = useState("");
  const [hours, setHours] = useState<number>(24);
  const { user } = useAuth();
  const item = resource.data;
  function confirm(person: UserDetail) {
    if (busy || person.is_developer || person.id === user?.id || (!person.is_banned && !reason.trim())) return;
    const unban = person.is_banned;
    const description = unban ? "Доступ будет восстановлен." :
      "Пользователь выйдет из приложения. Срок — " + durations.find(([value]) => value === hours)?.[1].toLowerCase() + ".";
    Alert.alert((unban ? "Разблокировать @" : "Заблокировать @") + person.username + "?", description, [
      { text: "Отмена", style: "cancel" },
      { text: unban ? "Разблокировать" : "Заблокировать", style: unban ? "default" : "destructive",
        onPress: () => void run(
          () => unban ? client.post(path + "/unban") : client.post(path + "/ban", {
            reason: reason.trim(), expires_at: hours ? new Date(Date.now() + hours * 3600000).toISOString() : null,
          }),
          () => { setBlocking(false); setReason(""); changed(); },
        ) },
    ]);
  }
  return (
    <EditModal title={blocking ? "Блокировка" : selected.tab === "users" ? "Пользователь" : "Семья"}
      busy={busy} dirty={blocking && !!reason} onClose={() => {
        if (blocking) { setBlocking(false); setReason(""); }
        else close();
      }}>
      <FamilyResourceStatus {...resource} />
      {item && ("members" in item ? (
        <>
          <Text style={ui.title}>{item.name}</Text>
          <Text style={ui.text}>Создана · {date(item.created_at)}</Text>
          <Text style={ui.title}>Участники · {item.member_count}</Text>
          {item.members.map(member => (
            <TouchableOpacity key={member.user_id} style={ui.row} accessibilityRole="button"
              onPress={() => open({ tab: "users", id: member.user_id })}>
              <ProfileInfo person={member} />
              <Text style={ui.text}>{roles[member.role] ?? member.role}</Text>
            </TouchableOpacity>
          ))}
        </>
      ) : (
        <>
          <ProfileInfo person={item} />
          {blocking ? (
            <>
              <Text style={ui.label}>Причина блокировки</Text>
              <TextInput value={reason} onChangeText={setReason} accessibilityLabel="Причина блокировки"
                maxLength={500} multiline textAlignVertical="top" editable={!busy} style={[ui.input, ui.multiline]} />
              <Text style={ui.label}>Срок</Text>
              <View style={ui.choices}>
                {durations.map(([value, name]) => <Choice key={value} label={name} selected={value === hours}
                  disabled={busy} onPress={() => setHours(value)} />)}
              </View>
              <ActionButton danger label="Заблокировать" disabled={busy || !reason.trim()} onPress={() => confirm(item)} />
            </>
          ) : (
            <>
              <Text style={ui.text}>Регистрация · {date(item.created_at)}</Text>
              {!!item.last_seen_at && <Text style={ui.text}>Последний визит · {date(item.last_seen_at)}</Text>}
              {item.is_banned && (
                <View style={ui.row}>
                  {!!item.banned_at && <Text style={ui.text}>Начало · {date(item.banned_at)}</Text>}
                  <Text style={ui.text}>{item.ban_expires_at ? "До " + date(item.ban_expires_at) : "Бессрочно"}</Text>
                  <Text style={ui.text}>{item.ban_reason}</Text>
                </View>
              )}
              <Text style={ui.label}>Семьи · {item.family_count}</Text>
              {item.families.map(family => (
                <ActionButton key={family.family_id} secondary label={family.family_name + " · " + (roles[family.role] ?? family.role)}
                  onPress={() => open({ tab: "families", id: family.family_id })} />
              ))}
              {!item.is_developer && item.id !== user?.id && (
                <ActionButton danger={!item.is_banned} disabled={busy || resource.loading}
                  label={item.is_banned ? "Разблокировать" : "Заблокировать"}
                  onPress={() => item.is_banned ? confirm(item) : setBlocking(true)} />
              )}
            </>
          )}
        </>
      ))}
    </EditModal>
  );
}

function AuditEntry({ entry }: { entry: Audit }) {
  return (
    <View style={ui.row}>
      <Text style={ui.title}>{entry.action}</Text>
      <Text style={ui.text}>{date(entry.created_at)}</Text>
      {!!entry.actor_username && <Text style={ui.text}>{entry.actor_display_name} · @{entry.actor_username}</Text>}
      {!!entry.target_type && <Text selectable style={ui.text}>{entry.target_type} {entry.target_id}</Text>}
      {Object.entries(entry.metadata ?? {}).map(([key, value]) => (
        <Text key={key} selectable style={ui.text}>
          {labels[key] ?? key} · {value == null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value)}
        </Text>
      ))}
    </View>
  );
}

function Records({ tab, refreshStats }: { tab: Exclude<keyof typeof tabs, "stats">; refreshStats: () => void }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [stack, setStack] = useState<Detail[]>([]);
  const [previous, setPrevious] = useState<(User | Family | Audit)[]>([]);
  const detail = stack[stack.length - 1];
  const open = (item: Detail) => setStack(items => [...items, item]);
  const path = `/admin/${tab}?limit=${pageSize}&offset=${previous.length}` +
    (tab !== "audit" && query ? "&q=" + encodeURIComponent(query) : "");
  const resource = useFamilyResource<(User | Family | Audit)[]>(path);
  const all = [...previous, ...(resource.data ?? [])];
  const filters = new Set(all.flatMap(row => "action" in row ? [row.action.split(".")[0]] : []));
  const rows = all.filter(row => !("action" in row) || (
    (!category || row.action.split(".")[0] === category) &&
    [row.action, row.actor_display_name, row.actor_username, row.target_id, row.target_type]
      .join(" ").toLowerCase().includes(search.toLowerCase().trim())
  ));
  useEffect(() => {
    if (tab === "audit") return;
    const timer = setTimeout(() => {
      if (search.trim() !== query) { setPrevious([]); setQuery(search.trim()); }
    }, 350);
    return () => clearTimeout(timer);
  }, [tab, search, query]);
  function reload() {
    setPrevious([]);
    setCategory("");
    resource.reload();
  }
  const hint = tab === "audit" ? "Поиск в загруженных записях" : tab === "users" ? "Имя или логин" : "Название семьи";
  return (
    <>
      <TextInput style={ui.input} value={search} onChangeText={setSearch} autoCapitalize="none"
        placeholder={hint} placeholderTextColor={colors.textMuted} accessibilityLabel={hint} clearButtonMode="while-editing" />
      {!!filters.size && <View style={ui.choices}>
        {["", ...filters].map(key => <Choice key={key} label={key ? categories[key] ?? key : "Все"}
          selected={category === key} onPress={() => setCategory(key)} />)}
      </View>}
      <ActionButton label="Обновить" secondary disabled={resource.loading} onPress={reload} />
      {!rows.length && resource.data && <Text style={ui.text}>Ничего не найдено.</Text>}
      {rows.map(item => "action" in item ? <AuditEntry key={item.id} entry={item} /> : (
        <TouchableOpacity key={item.id} style={ui.row} accessibilityRole="button" onPress={() =>
          open({ id: item.id, tab: "username" in item ? "users" : "families" })}>
          {"username" in item ? (
            <>
              <ProfileInfo person={item} />
              <Text style={ui.text}>Семей · {item.family_count}</Text>
            </>
          ) : (
            <>
              <Text style={ui.title}>{item.name}</Text>
              <Text style={ui.text}>Участников · {item.member_count}</Text>
            </>
          )}
          <Text style={ui.text}>{date(item.created_at)}</Text>
        </TouchableOpacity>
      ))}
      <FamilyResourceStatus {...resource} />
      {resource.data?.length === pageSize &&
        <ActionButton secondary label="Загрузить ещё" disabled={resource.loading} onPress={() => setPrevious(all)} />}
      {detail && <Details selected={detail} open={open} close={() => setStack(stack.slice(0, -1))}
        changed={() => { refreshStats(); reload(); }} />}
    </>
  );
}

function Panel() {
  const [tab, setTab] = useState<keyof typeof tabs>("stats");
  const stats = useFamilyResource<Stats>("/admin/stats");
  return (
    <ScrollView key={tab} contentContainerStyle={ui.list} keyboardShouldPersistTaps="handled"
      refreshControl={tab === "stats" ? <RefreshControl refreshing={stats.loading && !!stats.data} onRefresh={stats.reload} /> : undefined}>
      <FamilyResourceStatus {...stats} />
      {!!stats.data && (
        <>
          <View style={ui.choices}>
            {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key =>
              <Choice key={key} label={tabs[key]} selected={key === tab} onPress={() => setTab(key)} />)}
          </View>
          {tab === "stats" ? <Summary stats={stats.data} /> : <Records tab={tab} refreshStats={stats.reload} />}
        </>
      )}
    </ScrollView>
  );
}

export default function AdminScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "Admin">) {
  const { user } = useAuth();
  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Панель разработчика" onClose={() => navigation.goBack()} />
      {user?.is_developer ? <Panel /> : <Text style={ui.error}>У вас нет доступа к панели.</Text>}
    </SafeAreaView>
  );
}
