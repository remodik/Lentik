import React, { useState } from "react";
import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import client from "../api/client";
import { shareJson } from "../api/exportJson";
import { allowed, familyPermission } from "../api/familySettings";
import type { FamilyDetail, FamilyMember } from "../api/types";
import { useFamilyDetails } from "../hooks/useFamilyDetails";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import { ActionButton, EditModal, ScreenHeader, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import { CalendarFeed, InviteEditor, ModerationEditor } from "../components/FamilyOptions";
import { FamilyRoles, MemberRoles } from "../components/FamilyRoles";
import { AuditLog } from "../components/FamilyAudit";
import { CopyButton, Field, confirmChange, useSave } from "../components/SettingsFields";
import UserAvatar from "../components/UserAvatar";
import { colors, spacing } from "../theme";

type Form = "invite" | "rename" | "delete" | "rules" | "calendar" | "audit" | "roles" | "member" | "memberRoles";

export default function FamilySettingsScreen() {
  const navigation = useNavigation();
  const { currentFamily, selectFamily, clearFamily } = useFamily();
  const { user } = useAuth();
  const { detail, rights, loading, reload } = useFamilyDetails(currentFamily?.family_id);
  const { busy, save } = useSave();
  const [form, setForm] = useState<Form>();
  const [advanced, setAdvanced] = useState(user?.ui_mode === "advanced" || user?.ui_mode === "expert");
  const [name, setName] = useState("");
  const [selectedId, setSelectedId] = useState<string>();
  if (!currentFamily) return null;
  const familyId = currentFamily.family_id;
  const path = "/families/" + familyId;
  const member = detail?.members.find(m => m.user_id === selectedId);
  const can = (bit: number) => !!rights && allowed(rights, bit);
  const canManage = can(familyPermission.manage);
  const canSetRoles = can(familyPermission.roles);
  const canKick = can(familyPermission.kick);
  const owner = rights?.is_owner;
  const close = () => setForm(undefined);
  const finish = () => {
    close();
    void reload();
  };

  function rename() {
    if (!currentFamily) return;
    void save(async () => {
      const { data } = await client.patch<{ name: string }>(path, { name: name.trim() });
      await selectFamily({ ...currentFamily, family_name: data.name });
      finish();
    });
  }

  function exportFamily() {
    if (!detail) return;
    confirmChange("Сохранить список участников?", "В файле будут имена, логины, роли и даты рождения. Храните его в надёжном месте.",
      "Продолжить", () => save(async () => {
        await shareJson("family", {
          family: { id: detail.id, name: detail.name, created_at: detail.created_at },
          members: detail.members.map(({ user_id, username, display_name, role, joined_at, birthday }) =>
            ({ user_id, username, display_name, role, joined_at, birthday })),
          exported_at: new Date().toISOString(),
          exported_by: user?.username,
        });
      }, "Не удалось сохранить файл."));
  }

  function removeFamily() {
    if (!owner || !detail || name !== detail.name) return;
    confirmChange("Удалить семью «" + detail.name + "»?", "Все участники потеряют доступ к данным этой семьи. Отменить удаление нельзя.",
      "Удалить", () => save(async () => {
        await client.delete(path);
        await clearFamily();
      }));
  }

  function leave() {
    confirmChange("Покинуть семью «" + detail?.name + "»?", "Чтобы вернуться, понадобится новое приглашение.", "Покинуть", () => save(async () => {
      await client.delete("/me/families/" + familyId);
      await clearFamily();
    }));
  }

  function kick(target: FamilyMember) {
    confirmChange("Исключить из семьи?", target.display_name + " потеряет доступ к чатам и другим данным семьи. Для возвращения понадобится приглашение.",
      "Исключить", () => save(async () => {
        await client.delete(path + "/members/" + target.user_id);
        finish();
      }));
  }

  function transfer(target: FamilyMember) {
    if (!currentFamily) return;
    confirmChange("Передать семью?", "Новым владельцем станет " + target.display_name + " (@" + target.username + "). Вы останетесь участником и потеряете права владельца.",
      "Передать", () => save(async () => {
        const { data } = await client.post<FamilyDetail>(path + "/transfer-ownership", { user_id: target.user_id });
        await selectFamily({ ...currentFamily, family_name: data.name, role: "member" });
        finish();
      }));
  }

  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Настройки семьи" onClose={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={[ui.list, { gap: spacing.md }]}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} colors={[colors.primary]} />}>
        <Text style={ui.title} accessibilityRole="header">{detail?.name ?? currentFamily.family_name}</Text>
        {!detail || !rights ? !loading && (
          <View style={ui.row}>
            <Text style={ui.error} accessibilityRole="alert">Не удалось загрузить настройки семьи</Text>
            <ActionButton label="Повторить" onPress={reload} />
          </View>
        ) : (
          <>
            {can(familyPermission.invite) && <ActionButton label="Пригласить в семью" onPress={() => setForm("invite")} />}
            {canManage && <ActionButton secondary label="Изменить название" onPress={() => { setName(detail.name); setForm("rename"); }} />}
            <ActionButton secondary label="Дополнительные настройки" expanded={advanced} onPress={() => setAdvanced(!advanced)} />
            {advanced && (
              <View style={ui.field}>
                {canManage && <ActionButton secondary label="Правила общения" onPress={() => setForm("rules")} />}
                {canSetRoles && <ActionButton secondary label="Роли и права" onPress={() => setForm("roles")} />}
                {owner && <ActionButton secondary label="Подписка на календарь" onPress={() => setForm("calendar")} />}
                {can(familyPermission.audit) && <ActionButton secondary label="Журнал действий" onPress={() => setForm("audit")} />}
                <ActionButton secondary label="Сохранить список участников (JSON)" disabled={busy} onPress={exportFamily} />
                {user?.ui_mode === "expert" && <CopyButton label="Скопировать ID семьи" value={familyId} />}
              </View>
            )}
            {(canSetRoles || canKick || owner) && (
              <View style={ui.field}>
                <Text accessibilityRole="header" style={ui.title}>Участники</Text>
                {owner && <Text style={ui.text}>Чтобы передать семью, выберите нового владельца.</Text>}
                {detail.members.filter(m => !m.is_bot).map(m => {
                  const active = canSetRoles || (m.user_id !== user?.id && m.role !== "owner" && canKick);
                  return (
                    <TouchableOpacity key={m.user_id} disabled={!active} accessibilityRole={active ? "button" : "text"}
                      style={[ui.row, { flexDirection: "row", alignItems: "center", gap: spacing.sm }]}
                      onPress={() => { setSelectedId(m.user_id); setForm("member"); }}>
                      <UserAvatar name={m.display_name} url={m.avatar_url} size={42} />
                      <View style={{ flex: 1 }}>
                        <Text style={ui.label}>{m.display_name}{m.user_id === user?.id ? " · Вы" : ""}</Text>
                        <Text style={ui.text}>@{m.username}</Text>
                      </View>
                      {active && <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
            <View style={[ui.row, { gap: spacing.sm }]}>
              <Text style={ui.text}>Чтобы открыть другую семью или вступить по приглашению, достаточно сменить семью.</Text>
              <ActionButton label="Выбрать семью" secondary disabled={busy} onPress={() => void clearFamily()} />
            </View>
            {owner
              ? <ActionButton label="Удалить семью" danger onPress={() => { setName(""); setForm("delete"); }} />
              : <ActionButton label="Покинуть семью" danger disabled={busy} onPress={leave} />}
          </>
        )}
      </ScrollView>

      {form === "invite" && can(familyPermission.invite) && <InviteEditor familyId={familyId} close={close} />}
      {form === "rules" && canManage && <ModerationEditor path={path} close={close} />}
      {form === "calendar" && owner && <CalendarFeed path={path} close={close} />}
      {form === "audit" && can(familyPermission.audit) && <AuditLog path={path} close={close} expert={user?.ui_mode === "expert"} />}
      {form === "roles" && rights && canSetRoles && <FamilyRoles path={path} rights={rights} close={finish} />}
      {form === "rename" && canManage && detail && (
        <EditModal title="Новое название" onClose={close} busy={busy} dirty={name !== detail.name}>
          <Field label="Название семьи" value={name} onChangeText={setName} maxLength={32} />
          <ActionButton label="Сохранить" onPress={rename} disabled={busy || !name.trim() || name.trim() === detail.name} />
        </EditModal>
      )}
      {form === "delete" && owner && detail && (
        <EditModal title="Удалить семью" onClose={close} busy={busy}>
          <Text style={ui.error}>Все чаты, фотографии и записи этой семьи будут удалены для всех участников.</Text>
          <Field label={"Для подтверждения введите «" + detail.name + "»"} value={name}
            onChangeText={setName} maxLength={32} autoCorrect={false} autoCapitalize="none" />
          <ActionButton label="Удалить семью" danger onPress={removeFamily} disabled={busy || name !== detail.name} />
        </EditModal>
      )}
      {form === "member" && member && (
        <EditModal title="Участник" onClose={close} busy={busy}>
          <View style={[ui.row, { alignItems: "center" }]}>
            <UserAvatar name={member.display_name} url={member.avatar_url} size={64} />
            <Text style={ui.title}>{member.display_name}</Text>
            <Text style={ui.text}>@{member.username}</Text>
          </View>
          {canSetRoles && <ActionButton label="Назначить роли" disabled={busy} onPress={() => setForm("memberRoles")} />}
          {member.user_id !== user?.id && member.role !== "owner" && (
            <>
              {owner && !member.is_banned && <ActionButton label="Передать семью" secondary disabled={busy} onPress={() => transfer(member)} />}
              {canKick && <ActionButton label="Исключить из семьи" danger disabled={busy} onPress={() => kick(member)} />}
            </>
          )}
        </EditModal>
      )}
      {form === "memberRoles" && rights && canSetRoles && member &&
        <MemberRoles path={path} rights={rights} close={finish} member={member} />}
    </SafeAreaView>
  );
}
