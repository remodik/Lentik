import React, { useState } from "react";
import { Alert, Text, View } from "react-native";
import client from "../api/client";
import type { Chat } from "../api/types";
import { apiErrorMessage } from "../api/errors";
import type { FamilyRole } from "../api/familySettings";
import { useFamily } from "../context/FamilyContext";
import { useFamilyResource } from "../hooks/useFamilyResource";
import { useFamilyDetails } from "../hooks/useFamilyDetails";
import { ActionButton, Choice, EditModal, familyScreenStyles as ui } from "./FamilyScreenControls";
import FamilyResourceStatus from "./FamilyResourceStatus";
import { Field, Check } from "./SettingsFields";

export type Room = Omit<Chat, "pinned_message" | "pinned_message_id">;
type Rule = { allow: number; deny: number; user_id?: string; role_id?: string };
type Catalog = { groups: { name: string; perms: { bit: number; label: string }[] }[] };

function Access({ path, familyId, onClose }: { path: string; familyId: string; onClose: () => void }) {
  const base = "/families/" + familyId;
  const catalog = useFamilyResource<Catalog>(base + "/permissions/catalog");
  const rules = useFamilyResource<Rule[]>(path + "/permissions");
  const roles = useFamilyResource<FamilyRole[]>(base + "/roles");
  const { detail, failed, reload } = useFamilyDetails(familyId);
  const [members, setMembers] = useState(false);
  const [person, setPerson] = useState<{ id: string; name: string }>();
  const [rule, setRule] = useState<Rule>({ allow: 0, deny: 0 });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = members ? detail?.members.map(m => ({ id: m.user_id, name: m.display_name })) : roles.data;
  const key = members ? "user_id" : "role_id";
  const back = () => { setPerson(undefined); setDirty(false); };
  async function save() {
    if (!person || busy) return;
    setBusy(true);
    const url = path + "/permissions/" + (members ? "members/" : "roles/") + person.id;
    try {
      if (rule.allow || rule.deny) await client.put(url, { allow: rule.allow, deny: rule.deny });
      else if (rules.data?.some(r => r[key] === person.id)) await client.delete(url);
      rules.reload();
      back();
    } catch (e) { Alert.alert("Не удалось изменить доступ", apiErrorMessage(e, "Проверьте права и повторите попытку.")); }
    finally { setBusy(false); }
  }
  return <EditModal title={person?.name || "Доступ"} dirty={dirty} busy={busy} onClose={person ? back : onClose}>
    {!person ? <>
      <View style={ui.choices}>
        <Choice label="Роли" selected={!members} onPress={() => setMembers(false)} />
        <Choice label="Люди" selected={members} onPress={() => setMembers(true)} />
      </View>
      <FamilyResourceStatus {...rules} />
      {members ? failed && <ActionButton label="Загрузить участников" onPress={reload} /> : <FamilyResourceStatus {...roles} />}
      {list?.map(item => {
        const current = rules.data?.find(r => r[key] === item.id);
        return <ActionButton key={item.id} label={item.name + (current ? " · Особые права" : "")}
          disabled={!rules.data || rules.loading || !!rules.error} secondary onPress={() => {
            setPerson(item);
            setRule(current || { allow: 0, deny: 0 });
          }} />;
      })}
    </> : <>
      <Text style={ui.text}>«Как в семье» оставляет общие правила. Изменения действуют только здесь.</Text>
      <Text style={ui.text}>Доступ к разделам 18+ задаётся в ролях семьи. Чтобы скрыть этот раздел, запретите «Видеть канал».</Text>
      <FamilyResourceStatus {...catalog} />
      {catalog.data?.groups.flatMap(group => group.perms).filter(p => p.bit <= 2 ** 10)
        .map(({ bit, label }) => <View style={ui.row} key={bit}>
          <Text style={ui.label}>{label}</Text>
          <View style={ui.choices}>
            {(["Как в семье", "Разрешить", "Запретить"] as const).map((option, i) =>
              <Choice key={option} label={option} disabled={busy}
                selected={i === (rule.allow & bit ? 1 : rule.deny & bit ? 2 : 0)}
                onPress={() => {
                  setDirty(true);
                  setRule({ allow: (rule.allow & ~bit) | (i === 1 ? bit : 0), deny: (rule.deny & ~bit) | (i === 2 ? bit : 0) });
                }} />)}
          </View>
        </View>)}
      <ActionButton label="Вернуть общие правила" secondary disabled={busy}
        onPress={() => { setRule({ allow: 0, deny: 0 }); setDirty(true); }} />
      <ActionButton label="Сохранить права" disabled={!dirty || busy} onPress={() => void save()} />
    </>}
  </EditModal>;
}

type Props = {
  kind: "chats" | "channels"; room?: Room; onClose: () => void;
  saved: (room?: Room) => void; accessOnly?: boolean; canManageAccess?: boolean;
};

export default function RoomEditor({ room, kind, onClose, saved, accessOnly, canManageAccess = true }: Props) {
  const { currentFamily } = useFamily();
  const familyId = currentFamily!.family_id;
  const [name, setName] = useState(room?.name || "");
  const [description, setDescription] = useState(room?.description || "");
  const [seconds, setSeconds] = useState(String(room?.slow_mode_seconds || 0));
  const [adult, setAdult] = useState(!!room?.is_18plus);
  const [access, setAccess] = useState(false);
  const [extra, setExtra] = useState(!!room?.slow_mode_seconds || adult);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = "/families/" + familyId + "/" + kind + (room ? "/" + room.id : "");
  const noun = kind === "chats" ? "чат" : "канал";
  const dirty = name !== (room?.name || "") || description !== (room?.description || "") ||
    adult !== !!room?.is_18plus || seconds !== String(room?.slow_mode_seconds || 0);
  async function submit(remove = false) {
    if (busy) return;
    if (!remove && (!/^\d+$/.test(seconds) || Number(seconds) > 21600)) {
      return setError("Укажите задержку от 0 до 21600 секунд.");
    }
    const body = { name: name.trim(), description: description.trim(), slow_mode_seconds: Number(seconds), is_18plus: adult };
    setBusy(true);
    try {
      if (remove) {
        await client.delete(path);
        saved();
      } else {
        const { data } = room ? await client.patch<Room>(path, body) : await client.post<Room>(path, body);
        saved(data);
      }
    } catch (e) { setError(apiErrorMessage(e, "Не удалось сохранить. Проверьте подключение и права.")); }
    finally { setBusy(false); }
  }

  if (room && canManageAccess && (access || accessOnly)) return <Access path={path} familyId={familyId}
    onClose={accessOnly ? onClose : () => setAccess(false)} />;
  return <EditModal title={(room ? "Настроить " : "Создать ") + noun} onClose={onClose} dirty={dirty} busy={busy}>
    <Field label="Название" maxLength={32} value={name} onChangeText={setName} />
    <Field label="Описание, если нужно" multiline maxLength={kind === "chats" ? 2000 : 500}
      value={description} onChangeText={setDescription} />
    <ActionButton label="Дополнительно" expanded={extra} secondary onPress={() => setExtra(!extra)} />
    {extra && <>
      <Field label="Пауза между сообщениями" keyboardType="number-pad" maxLength={5} value={seconds}
        hint="В секундах. 0 — без паузы." onChangeText={setSeconds} />
      <Check label="Только для взрослых (18+)" checked={adult} onPress={() => setAdult(!adult)} />
    </>}
    {!!error && <Text style={ui.error} accessibilityRole="alert">{error}</Text>}
    <ActionButton label={room ? "Сохранить" : "Создать " + noun} disabled={busy || !name.trim()} onPress={() => void submit()} />
    {room && <>
      {canManageAccess && <ActionButton label="Кто может читать и писать" disabled={busy} secondary onPress={() => setAccess(true)} />}
      <ActionButton label={"Удалить " + noun} disabled={busy} danger onPress={() => Alert.alert(
        "Удалить «" + room.name + "»?", "Вся история будет удалена для всех участников семьи.", [
          { text: "Отмена", style: "cancel" }, { text: "Удалить", style: "destructive", onPress: () => void submit(true) },
        ])} />
    </>}
  </EditModal>;
}
