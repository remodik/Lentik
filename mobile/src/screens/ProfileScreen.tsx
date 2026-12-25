import React, { useEffect, useState } from "react";
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert, RefreshControl, ActivityIndicator, useWindowDimensions,
} from "react-native";
import { ActionButton, EditModal, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import UserAvatar from "../components/UserAvatar";
import { CopyButton } from "../components/SettingsFields";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { Ionicons } from "@expo/vector-icons";
import client from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import { useFamilyDetails } from "../hooks/useFamilyDetails";
import { allowed, familyPermission } from "../api/familySettings";
import { themedStyles, colors, spacing, radius, touchMin } from "../theme";
import type { FamilyMember } from "../api/types";

function roleLabel(member: FamilyMember) {
  if (member.is_bot) return "Бот";
  return member.role === "owner" ? "Владелец" : "Участник";
}

type Badge = { achievement_id: string; name: string; unlocked_at: string };

export function MemberProfile({ familyId, member, onClose }: {
  familyId: string; member: FamilyMember; onClose: () => void;
}) {
  const { user } = useAuth();
  const [badges, setBadges] = useState<Badge[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  useEffect(() => {
    if (member.is_bot) return;
    const controller = new AbortController();
    const url = "/families/" + familyId + "/achievements/members/" + member.user_id + "/recent";
    void client.get<Badge[]>(url, { signal: controller.signal })
      .then(({ data }) => setBadges(data)).catch(() => setBadges([]));
    if (user?.ui_mode === "advanced" || user?.ui_mode === "expert") {
      const roleUrl = "/families/" + familyId + "/members/" + member.user_id + "/roles";
      void client.get<{ name: string; is_everyone: boolean }[]>(roleUrl, { signal: controller.signal })
        .then(({ data }) => setRoles(data.filter(role => !role.is_everyone).map(role => role.name)))
        .catch(() => setRoles([]));
    }
    return () => controller.abort();
  }, [familyId, member.user_id, member.is_bot, user?.ui_mode]);

  return (
    <EditModal title="Профиль" onClose={onClose}>
      <View style={[ui.row, styles.center]}>
        <UserAvatar name={member.display_name} url={member.avatar_url} size={88} />
        <Text style={ui.title}>{member.display_name}</Text>
        <Text style={ui.text}>@{member.username}</Text>
        <Text style={ui.label}>{roleLabel(member)}</Text>
      </View>
      {roles.length > 0 && <Text style={ui.label}>{roles.join(" · ")}</Text>}
      {user?.ui_mode === "expert" && <CopyButton label="Скопировать ID участника" value={member.user_id} />}
      {!!member.bio && <Text style={ui.text}>{member.bio}</Text>}
      {!!member.birthday && <Text style={ui.text}>День рождения · {member.birthday.split("-").reverse().join(".")}</Text>}
      {badges.length > 0 && (
        <View style={ui.field}>
          <Text style={ui.title}>Последние достижения</Text>
          {badges.map(badge => (
            <View style={ui.row} key={badge.achievement_id}>
              <Text style={ui.label}>{badge.name}</Text>
              <Text style={ui.text}>{new Date(badge.unlocked_at).toLocaleDateString("ru-RU")}</Text>
            </View>
          ))}
        </View>
      )}
    </EditModal>
  );
}

function MenuItem({ label, icon, onPress }: {
  label: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void;
}) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} style={styles.item} onPress={onPress}>
      <Ionicons name={icon} size={24} color={colors.primary} />
      <Text style={[ui.label, styles.copy]}>{label}</Text>
      <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
    </TouchableOpacity>
  );
}

export default function ProfileScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user, logout } = useAuth();
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 280 * fontScale;
  const { currentFamily, clearFamily } = useFamily();
  const { detail, rights, failed, loading, reload } = useFamilyDetails(currentFamily?.family_id);
  const [selectedId, setSelectedId] = useState<string>();
  const selected = detail?.members.find(m => m.user_id === selectedId);

  return (
    <SafeAreaView style={ui.safe} edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} colors={[colors.primary]} />}>
        <View style={styles.group}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Мой профиль и безопасность"
            style={styles.item} onPress={() => navigation.navigate("Account")}>
            <UserAvatar name={user?.display_name || ""} url={user?.avatar_url} size={compact ? 42 : 60} />
            <View style={styles.copy}>
              <Text style={ui.title}>{user?.display_name}</Text>
              <Text style={ui.text}>Профиль и безопасность</Text>
            </View>
            {!compact && <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />}
          </TouchableOpacity>
          <MenuItem label="Уведомления" icon="notifications-outline" onPress={() => navigation.navigate("Notifications")} />
        </View>

        <View style={ui.field}>
          <Text accessibilityRole="header" style={ui.title}>{detail?.name ?? currentFamily?.family_name}</Text>
          <View style={styles.group}>
            <MenuItem label="Семейное древо" icon="git-network-outline" onPress={() => navigation.navigate("Tree")} />
            <MenuItem label="Достижения" icon="trophy-outline" onPress={() => navigation.navigate("Achievements")} />
            <MenuItem label="Настройки семьи" icon="settings-outline" onPress={() => navigation.navigate("FamilySettings")} />
            {!!rights && allowed(rights, familyPermission.manage) &&
              <MenuItem label="Боты семьи" icon="extension-puzzle-outline" onPress={() => navigation.navigate("Bots")} />}
            <MenuItem label="Выбрать семью" icon="swap-horizontal-outline" onPress={() => void clearFamily()} />
          </View>
        </View>

        {failed ? (
          <View style={ui.row}>
            <Text accessibilityRole="alert" style={ui.error}>Не удалось загрузить участников</Text>
            <ActionButton label="Повторить" onPress={reload} />
          </View>
        ) : detail ? (
          <View style={ui.field}>
            <Text accessibilityRole="header" style={ui.title}>Участники ({detail.members.length})</Text>
            <View style={styles.group}>
              {detail.members.map(m => (
                <TouchableOpacity key={m.user_id} accessibilityRole="button" style={styles.item}
                  onPress={() => m.user_id === user?.id ? navigation.navigate("Account") : setSelectedId(m.user_id)}>
                  <UserAvatar name={m.display_name} url={m.avatar_url} size={42} />
                  <View style={styles.copy}>
                    <Text style={ui.label}>{m.display_name}</Text>
                    <Text style={ui.text}>
                      {roleLabel(m)} · {m.user_id === user?.id ? "Вы" : m.is_online ? "В сети" : "Не в сети"}
                    </Text>
                  </View>
                  {m.user_id !== user?.id && (
                    <View style={[styles.onlineDot, { backgroundColor: m.is_online ? colors.online : colors.offline }]} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : <ActivityIndicator color={colors.primary} />}

        {user?.is_developer && <MenuItem label="Администрирование" icon="construct-outline" onPress={() => navigation.navigate("Admin")} />}
        <ActionButton danger label="Выйти из аккаунта"
          onPress={() => Alert.alert("Выйти из аккаунта?", "Для возвращения понадобится PIN-код.", [
            { text: "Отмена", style: "cancel" },
            { text: "Выйти", style: "destructive", onPress: () => void logout() },
          ])} />
      </ScrollView>
      {selected && currentFamily && <MemberProfile familyId={currentFamily.family_id} member={selected} onClose={() => setSelectedId(undefined)} />}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  list: { padding: spacing.md, gap: spacing.lg },
  group: { backgroundColor: colors.border, gap: 1, borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: colors.border },
  item: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: colors.surface, padding: 12, minHeight: touchMin },
  copy: { flex: 1 },
  center: { alignItems: "center", gap: spacing.sm },
  onlineDot: { width: 10, height: 10, borderRadius: 5 },
}));
