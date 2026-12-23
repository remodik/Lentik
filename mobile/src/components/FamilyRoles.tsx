import React, { useState } from "react";
import { Text, View } from "react-native";
import client from "../api/client";
import {
  allowed, canAssign, familyPermission, togglePermission, type FamilyRights, type FamilyRole,
} from "../api/familySettings";
import type { FamilyMember } from "../api/types";
import { ActionButton, EditModal, familyScreenStyles as ui } from "./FamilyScreenControls";
import { Check, Field, confirmChange, useSave, useSetting } from "./SettingsFields";
import { colors, spacing } from "../theme";

type Props = { path: string; rights: FamilyRights; close: () => void };
type Catalog = { groups: { name: string; perms: { bit: number; label: string; description: string }[] }[] };

function adminRole(role: FamilyRole) {
  return role.slug === "owner" || (role.permissions & familyPermission.admin) !== 0;
}

export function MemberRoles({ path, rights, close, member }: Props & { member: FamilyMember }) {
  const url = path + "/members/" + member.user_id + "/roles";
  const all = useSetting<FamilyRole[]>(path + "/roles");
  const current = useSetting<FamilyRole[]>(url);
  const [draft, setDraft] = useState<string[]>();
  const { busy, save } = useSave();
  const original = current.data?.filter(role => !role.is_everyone).map(role => role.id) || [];
  const selected = draft ?? original;
  const changed = (role: FamilyRole) => original.includes(role.id) !== selected.includes(role.id);
  const dirty = all.data?.some(changed);
  const locked = !rights.is_owner && current.data?.some(adminRole);

  function submit() {
    const update = () => save(async () => {
      await client.put(url, { role_ids: selected });
      close();
    });
    if (all.data?.some(role => adminRole(role) && changed(role))) {
      confirmChange("Изменить права администратора?", "Для " + member.display_name + " изменится полный доступ к управлению семьёй. Передача семьи выполняется отдельно.", "Изменить", update);
    } else {
      void update();
    }
  }

  return (
    <EditModal title="Назначить роли" onClose={close} busy={busy} dirty={dirty}>
      <Text style={ui.title}>{member.display_name}</Text>
      {!all.data ? all.status : !current.data ? current.status : (
        <>
          <Text style={ui.text}>{locked ? "Только владелец может изменить этот набор ролей." : "Все участники имеют общие права. Выберите дополнительные роли."}</Text>
          <View style={[ui.row, { gap: spacing.sm }]}>
            {all.data.filter(role => !role.is_everyone).map(role => {
              const checked = selected.includes(role.id);
              const disabled = locked || !canAssign(rights, role) || (role.slug === "owner" && member.role === "owner");
              return <Check key={role.id} checked={checked} disabled={disabled || busy} label={role.name}
                hint={adminRole(role) ? "Полный доступ к управлению" : undefined}
                onPress={() => setDraft(checked ? selected.filter(id => id !== role.id) : [...selected, role.id])} />;
            })}
          </View>
          {!locked && <ActionButton label="Сохранить роли" onPress={submit} disabled={!dirty || busy} />}
        </>
      )}
    </EditModal>
  );
}

export function FamilyRoles({ path, rights, close }: Props) {
  const { data, setData, status } = useSetting<FamilyRole[]>(path + "/roles");
  const [editing, setEditing] = useState<FamilyRole | "new">();
  const [order, setOrder] = useState<FamilyRole[]>();
  const { busy, save } = useSave();
  const movable = data?.filter(role => !role.is_everyone && role.slug !== "owner") ?? [];

  function move(index: number, diff: number) {
    if (!order) return;
    const updated = [...order];
    const [item] = updated.splice(index, 1);
    updated.splice(index + diff, 0, item);
    setOrder(updated);
  }

  function reorder() {
    if (!order) return;
    void save(async () => {
      const result = await client.put<FamilyRole[]>(path + "/roles/reorder", { ordered_ids: order.map(role => role.id) });
      setData(result.data);
      setOrder(undefined);
    });
  }

  if (editing) {
    return <RoleEditor path={path} rights={rights} close={() => setEditing(undefined)}
      role={editing === "new" ? undefined : editing}
      onSaved={saved => {
        setData(previous => {
          const rest = previous?.filter(role => role.id !== saved.id) ?? [];
          return [...rest, saved].sort((a, b) => a.priority - b.priority);
        });
        setEditing(undefined);
      }}
      onDeleted={id => {
        setData(previous => previous?.filter(role => role.id !== id));
        setEditing(undefined);
      }} />;
  }

  if (order) {
    const dirty = order.some((role, index) => role.id !== movable[index]?.id);
    return (
      <EditModal title="Порядок ролей" onClose={() => setOrder(undefined)} dirty={dirty} busy={busy}>
        {order.map((role, index) => (
          <View key={role.id} style={ui.row}>
            <Text style={ui.label}>{index + 1}. {role.name}</Text>
            <View style={ui.choices}>
              <ActionButton secondary label="Выше" accessibilityLabel={"Поднять роль " + role.name}
                onPress={() => move(index, -1)} disabled={busy || index === 0} />
              <ActionButton secondary label="Ниже" accessibilityLabel={"Опустить роль " + role.name}
                onPress={() => move(index, 1)} disabled={busy || index === order.length - 1} />
            </View>
          </View>
        ))}
        <ActionButton label="Сохранить порядок" onPress={reorder} disabled={!dirty || busy} />
      </EditModal>
    );
  }

  return (
    <EditModal title="Роли и права" onClose={close}>
      {!data ? status : (
        <>
          <Text style={ui.text}>Права роли действуют для всех, кому она назначена. Назначить роль можно в списке участников.</Text>
          <ActionButton label="Создать роль" onPress={() => setEditing("new")} />
          {movable.length > 1 && <ActionButton secondary label="Изменить порядок" onPress={() => setOrder(movable)} />}
          {data.map(role => (
            <View key={role.id} style={ui.row}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: role.color, borderWidth: 1, borderColor: colors.border }} />
                <Text style={[ui.title, { flex: 1 }]}>{role.is_everyone ? "Все участники" : role.name}</Text>
              </View>
              <Text style={ui.text}>Участников · {role.member_count}</Text>
              {!rights.is_owner && adminRole(role)
                ? <Text style={ui.text}>Изменить может только владелец</Text>
                : <ActionButton secondary label="Изменить роль" accessibilityLabel={"Изменить роль " + role.name} onPress={() => setEditing(role)} />}
            </View>
          ))}
        </>
      )}
    </EditModal>
  );
}

function RoleEditor({ path, rights, close, role, onSaved, onDeleted }: Props & {
  role?: FamilyRole; onSaved: (role: FamilyRole) => void; onDeleted: (id: string) => void;
}) {
  const { data, status } = useSetting<Catalog>(path + "/permissions/catalog");
  const [name, setName] = useState(role?.name ?? "");
  const [color, setColor] = useState(role?.color ?? colors.primary);
  const [mask, setMask] = useState(role?.permissions ?? 0);
  const [colorOpen, setColorOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const { busy, save } = useSave();
  const dirty = name !== (role?.name ?? "") || color !== (role?.color ?? colors.primary) || mask !== (role?.permissions ?? 0);
  const validColor = /^#[0-9A-Fa-f]{6}$/.test(color);
  const url = path + "/roles";

  function submit() {
    const update = () => save(async () => {
      const body = { ...(!role?.is_system && { name: name.trim() }), color, permissions: mask };
      const result = role ? await client.patch<FamilyRole>(url + "/" + role.id, body) : await client.post<FamilyRole>(url, body);
      onSaved(result.data);
    });
    const adminChanged = ((mask ^ (role?.permissions ?? 0)) & familyPermission.admin) !== 0;
    if (role?.is_everyone || adminChanged) {
      confirmChange("Сохранить новые права?", adminChanged
        ? "Изменятся права администратора для всех, кому назначена эта роль."
        : "Изменения затронут всех участников семьи.", "Сохранить", update);
    } else {
      void update();
    }
  }

  function remove() {
    if (!role || role.is_system) return;
    confirmChange("Удалить роль «" + role.name + "»?", "Все участники с этой ролью потеряют её права.", "Удалить", () => save(async () => {
      await client.delete(url + "/" + role.id);
      onDeleted(role.id);
    }));
  }

  return (
    <EditModal title={role ? "Изменить роль" : "Новая роль"} onClose={close} busy={busy} dirty={dirty}>
      {role?.is_system ? <Text style={ui.title}>{role.is_everyone ? "Все участники" : role.name}</Text> :
        <Field label="Название роли" value={name} onChangeText={setName} maxLength={64} />}
      <ActionButton secondary label="Цвет роли" expanded={colorOpen} onPress={() => setColorOpen(!colorOpen)} />
      {colorOpen && <View style={ui.row}>
        {validColor && <View style={{ backgroundColor: color, height: 24 }} />}
        <Field label="Код цвета" hint="Например, #845437" autoCapitalize="none" autoCorrect={false} value={color}
          onChangeText={setColor} maxLength={7} />
      </View>}
      {!validColor && <Text style={ui.error}>В поле цвета укажите # и шесть цифр или букв от A до F.</Text>}
      {!data ? status : (
        <>
          <Text style={ui.title} accessibilityRole="header">Права роли</Text>
          {data.groups.map(group => {
            const open = expanded[group.name] ?? data.groups.length === 1;
            const count = group.perms.filter(perm => (mask & perm.bit) !== 0).length;
            return (
              <View key={group.name} style={ui.field}>
                <ActionButton secondary expanded={open} label={group.name + " · " + count + " из " + group.perms.length}
                  onPress={() => setExpanded(current => ({ ...current, [group.name]: !open }))} />
                {open && <View style={[ui.row, { gap: spacing.md }]}>
                  {group.perms.map(({ bit, label, description }) => {
                    const disabled = bit === familyPermission.admin ? !rights.is_owner : !allowed(rights, bit);
                    const hint = bit === familyPermission.admin ? "Полный доступ к управлению семьёй." :
                      bit === familyPermission.manage ? "Изменение названия и правил общения." : description;
                    return <Check key={bit} label={label} hint={hint} checked={(mask & bit) !== 0}
                      onPress={() => setMask(value => togglePermission(value, bit))} disabled={busy || disabled} />;
                  })}
                </View>}
              </View>
            );
          })}
          <ActionButton label="Сохранить роль" onPress={submit} disabled={busy || !dirty || !name.trim() || !validColor} />
          {role && !role.is_system && <ActionButton label="Удалить роль" danger onPress={remove} disabled={busy} />}
        </>
      )}
    </EditModal>
  );
}
