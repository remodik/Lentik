import React, { useState } from "react";
import { Text, View } from "react-native";
import client from "../api/client";
import { ActionButton, Choice, EditModal, familyScreenStyles as ui } from "./FamilyScreenControls";
import { Field, useSave, useSetting } from "./SettingsFields";

type Entry = {
  id: string;
  target_id: string | null;
  actor_display_name: string | null;
  actor_username: string | null;
  action: string;
  created_at: string;
  metadata: Record<string, unknown> | null;
};

const labels: Record<string, string> = {
  "family.renamed": "Семья переименована",
  "family.member_joined": "Новый участник",
  "family.member_kicked": "Участник исключён",
  "family.ownership_transferred": "Новый владелец",
  "family.invite_created": "Создано приглашение",
  "chat.created": "Создан чат",
  "chat.deleted": "Удалён чат",
  "chat.updated": "Изменены настройки чата",
  "chat.pinned": "Закреплено сообщение",
  "chat.unpinned": "Откреплено сообщение",
  "channel.created": "Создан канал",
  "channel.updated": "Изменены настройки канала",
  "channel.deleted": "Удалён канал",
  "message.deleted_by_moderator": "Модератор удалил сообщение",
  "message.edited_by_moderator": "Модератор изменил сообщение",
  "role.created": "Создана роль",
  "role.updated": "Изменена роль",
  "role.deleted": "Удалена роль",
  "role.assigned": "Назначены роли",
  "role.reordered": "Изменён порядок ролей",
  "override.changed": "Изменены права",
  "override.removed": "Сброшены права",
  "moderation.updated": "Изменены правила общения",
  "note.deleted_by_moderator": "Модератор удалил заметку",
  "note.edited_by_moderator": "Модератор изменил заметку",
  "reminder.deleted_by_moderator": "Модератор удалил напоминание",
  "reminder.edited_by_moderator": "Модератор изменил напоминание",
  "tree.person_deleted": "Человек удалён из древа",
  "tree.person_edited_by_moderator": "Карточка в древе изменена",
  "tree.relation_deleted": "Удалена связь в древе",
};
const categories = [
  ["", "Все"], ["family.", "Семья"], ["chat.", "Чаты"], ["channel.", "Каналы"], ["message.", "Сообщения"],
  ["role.", "Роли"], ["override.", "Права"], ["moderation.", "Правила"], ["note.", "Заметки"],
  ["reminder.", "Напоминания"], ["tree.", "Древо"],
];
const limit = 30;

function details(entry: Entry) {
  const meta = entry.metadata ?? {};
  const values = [meta.name, meta.from, meta.to, meta.display_name, meta.member_name, meta.new_owner_name,
    meta.role_name, meta.target_name, meta.author_name, meta.chat_name, meta.text];
  if (Array.isArray(meta.role_names)) values.push(meta.role_names.join(", ") || "Только общие права");
  if (Array.isArray(meta.order)) values.push(meta.order.join(", "));
  if (typeof meta.max_uses === "number") values.push("Число входов — " + meta.max_uses);
  return values.filter(value => typeof value === "string" && value).join(" · ");
}

export function AuditLog({ path, close, expert }: { path: string; close: () => void; expert: boolean }) {
  const url = path + "/audit-log?limit=" + limit;
  const { data, setData, status } = useSetting<Entry[]>(url);
  const { save, busy } = useSave();
  const [end, setEnd] = useState(false);
  const [search, setSearch] = useState("");
  const [prefix, setPrefix] = useState("");
  const [filters, setFilters] = useState(false);
  const query = search.trim().toLowerCase();
  const filtered = data?.filter(entry => entry.action.startsWith(prefix) &&
    [entry.actor_display_name, entry.actor_username].some(name => !query || name?.toLowerCase().includes(query)));

  function nextPage() {
    if (!data?.length) return;
    const before = data[data.length - 1].created_at;
    void save(async () => {
      const result = await client.get<Entry[]>(url, { params: { before } });
      setEnd(result.data.length < limit);
      setData([...data, ...result.data]);
    });
  }

  return (
    <EditModal title="Журнал действий" onClose={close}>
      <ActionButton secondary label={query || prefix ? "Фильтры включены" : "Поиск и фильтры"}
        expanded={filters} onPress={() => setFilters(!filters)} />
      {filters && (
        <>
          <Field label="Кто выполнил действие" placeholder="Имя или логин" value={search} onChangeText={setSearch} />
          <View style={ui.choices}>
            {categories.map(([id, label]) => <Choice key={id} label={label} selected={id === prefix} onPress={() => setPrefix(id)} />)}
          </View>
          <ActionButton label="Сбросить фильтры" secondary onPress={() => { setPrefix(""); setSearch(""); }} />
        </>
      )}
      {!filtered ? status : filtered.length === 0 ? <Text style={ui.text}>В загруженных записях ничего не найдено</Text> :
        filtered.map(entry => {
          const info = details(entry);
          return (
            <View style={ui.row} key={entry.id}>
              <Text style={ui.label}>{labels[entry.action] ?? entry.action}</Text>
              {!!info && <Text style={ui.text}>{info}</Text>}
              {expert && <Text selectable style={ui.text}>{entry.action}{entry.target_id ? " · " + entry.target_id : ""}</Text>}
              <Text style={ui.text}>{entry.actor_display_name || entry.actor_username || "Система"} · {new Date(entry.created_at).toLocaleString("ru-RU")}</Text>
            </View>
          );
        })}
      {!!data && data.length >= limit && !end && <ActionButton label="Показать более ранние записи" disabled={busy} onPress={nextPage} />}
    </EditModal>
  );
}
