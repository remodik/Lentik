import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, Alert, ActivityIndicator, TextInput, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ActionButton, EditModal, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import client from "../api/client";
import { getMyFamilies } from "../api/me";
import { createFamily } from "../api/families";
import { inviteToken } from "../api/familySettings";
import { apiErrorMessage } from "../api/errors";
import { useFamily } from "../context/FamilyContext";
import { useAuth } from "../context/AuthContext";
import { themedStyles, colors, fontSize, spacing, touchMin } from "../theme";
import type { MyFamily } from "../api/types";

export default function FamilySelectScreen() {
  const { selectFamily } = useFamily();
  const { logout, user } = useAuth();
  const [families, setFamilies] = useState<MyFamily[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = React.useRef(false);
  const [form, setForm] = useState<"join" | "create" | null>(null);
  const [value, setValue] = useState("");
  const joining = form === "join";
  const label = joining ? "Ссылка или код приглашения" : "Название семьи";

  const loadFamilies = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await getMyFamilies();
      setFamilies(data);
      setFailed(false);
      return data;
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadFamilies(); }, [loadFamilies]);

  function close() {
    setForm(null);
    setValue("");
  }

  async function submit() {
    if (submitting.current || !value.trim()) return;
    const token = inviteToken(value);
    if (joining && !token) {
      Alert.alert("Не удалось распознать приглашение", "Вставьте весь код или ссылку, которую вам прислали.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      let joinedId: string;
      if (joining) {
        const { data } = await client.post<{ family_id: string }>("/families/join", { token });
        joinedId = data.family_id;
      } else {
        const { data } = await createFamily(value.trim());
        joinedId = data.id;
      }
      const updated = await loadFamilies();
      const joined = updated?.find(family => family.family_id === joinedId);
      close();
      if (joined) {
        await selectFamily(joined).catch(() => {
          Alert.alert("Семья открыта", "В следующий раз нужно будет выбрать её снова.");
        });
      } else {
        setFailed(true);
        Alert.alert(joining ? "Вы вступили в семью" : "Семья создана", "Обновите список семей, чтобы открыть её.");
      }
    } catch (error) {
      Alert.alert(joining ? "Не удалось вступить в семью" : "Не удалось создать семью",
        apiErrorMessage(error, "Проверьте соединение и попробуйте ещё раз."));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={ui.safe}>
      <ScrollView contentContainerStyle={styles.list}>
        <View style={styles.row}>
          <View style={styles.copy}>
            <Text accessibilityRole="header" style={styles.title}>Выберите семью</Text>
            <Text style={ui.text}>Привет, {user?.display_name}!</Text>
          </View>
          <TouchableOpacity disabled={busy} style={styles.logout} accessibilityRole="button" accessibilityLabel="Выйти из аккаунта"
            onPress={() => Alert.alert("Выйти из аккаунта?", undefined, [
              { text: "Отмена", style: "cancel" },
              { text: "Выйти", style: "destructive", onPress: () => void logout() },
            ])}>
            <Ionicons name="log-out-outline" size={26} color={colors.textSecondary} />
            <Text style={ui.text}>Выйти</Text>
          </TouchableOpacity>
        </View>

        {loading ? <ActivityIndicator accessibilityLabel="Загрузка семей" size="large" color={colors.primary} /> : failed ? (
          <View style={ui.row}>
            <Text accessibilityRole="alert" style={ui.error}>Не удалось загрузить список семей</Text>
            <ActionButton label="Повторить" onPress={() => void loadFamilies()} />
          </View>
        ) : families.length === 0 ? (
          <View style={ui.row}>
            <Text style={ui.title}>Пока нет семьи</Text>
            <Text style={ui.text}>Если родные уже пользуются Lentik, попросите у них приглашение. Можно также создать свою семью.</Text>
          </View>
        ) : families.map(item => (
          <TouchableOpacity disabled={busy} key={item.family_id} accessibilityRole="button"
            accessibilityLabel={item.family_name + " · " + (item.role === "owner" ? "Владелец" : "Участник")}
            style={[ui.row, styles.row]}
            onPress={() => void selectFamily(item)}>
            <Ionicons name="home" size={26} color={colors.primary} />
            <View style={styles.copy}>
              <Text style={ui.title}>{item.family_name}</Text>
              <Text style={ui.text}>{item.role === "owner" ? "Владелец" : "Участник"}</Text>
            </View>
            <Ionicons name="chevron-forward" size={24} color={colors.textMuted} />
          </TouchableOpacity>
        ))}

        <ActionButton label="Вступить по приглашению" disabled={busy || loading} onPress={() => setForm("join")} />
        <ActionButton label="Создать семью" disabled={busy || loading} secondary onPress={() => setForm("create")} />
      </ScrollView>

      {form && (
        <EditModal title={joining ? "Приглашение" : "Новая семья"} onClose={close} busy={busy} dirty={!!value}>
          <Text style={ui.label}>{label}</Text>
          <Text style={ui.text}>{joining ? "Скопируйте приглашение, нажмите и удерживайте поле, затем выберите «Вставить»." : "До 32 символов"}</Text>
          <TextInput
            style={[ui.input, joining && ui.multiline]}
            accessibilityLabel={label}
            value={value}
            onChangeText={setValue}
            placeholder={joining ? "" : "Например, семья Ивановых"}
            placeholderTextColor={colors.textMuted}
            maxLength={joining ? 1024 : 32}
            autoFocus
            autoCapitalize={joining ? "none" : "sentences"}
            autoCorrect={false}
            multiline={joining}
            editable={!busy}
          />
          <ActionButton label={busy ? "Подождите…" : joining ? "Вступить в семью" : "Создать"}
            onPress={submit} disabled={busy || !value.trim()} />
        </EditModal>
      )}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  list: { padding: spacing.md, gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  copy: { flex: 1, gap: spacing.xs },
  title: { fontSize: fontSize["2xl"], fontWeight: "800", color: colors.text },
  logout: { minHeight: touchMin, minWidth: touchMin, justifyContent: "center", alignItems: "center" },
}));
