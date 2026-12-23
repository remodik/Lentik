import React, { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import { useAuth } from "../context/AuthContext";
import { ActionButton, familyScreenStyles as ui } from "./FamilyScreenControls";
import { colors } from "../theme";

export function isAdult(birthday?: string | null, now = new Date()) {
  if (!birthday || !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return false;
  const born = new Date(birthday + "T00:00:00Z");
  if (!Number.isFinite(born.getTime()) || !born.toISOString().startsWith(birthday)) return false;
  const year = now.getUTCFullYear() - born.getUTCFullYear();
  return year > 18 || (year === 18 && now.toISOString().slice(5, 10) >= birthday.slice(5));
}

// До подтверждения не монтируем список сообщений, плееры и подписки чата.
// Сервер независимо проверяет возраст и права участника.
export default function RoomAccess({ room, children, back, inline }: {
  room?: { is_18plus: boolean; id: string; name: string };
  children: React.ReactNode; back: () => void; inline?: boolean;
}) {
  const { user } = useAuth();
  const key = room?.is_18plus && user ? "age_ack_" + user.id + "_" + room.id : "";
  const eligible = isAdult(user?.birthday);
  const [checked, setChecked] = useState<{ key: string; accepted: boolean }>();
  useEffect(() => {
    if (!key || !eligible) return;
    let cancelled = false;
    void SecureStore.getItemAsync(key).catch(() => null).then(value => {
      if (!cancelled) setChecked({ key, accepted: value === "yes" });
    });
    return () => { cancelled = true; };
  }, [key, eligible]);
  if (!room?.is_18plus || (eligible && checked?.key === key && checked.accepted)) return <>{children}</>;
  const notice = <View style={ui.row}>
    <Text style={ui.title}>{room.name} · 18+</Text>
    {!eligible ? <Text style={ui.text}>{user?.birthday ? "Раздел доступен с 18 лет." :
      "Чтобы подтвердить возраст, укажите дату рождения в своём профиле на вкладке «Семья»."}</Text>
      : checked?.key !== key ? <ActivityIndicator color={colors.primary} /> : <>
        <Text style={ui.text}>В этом разделе могут быть материалы для взрослых. Открыть его?</Text>
        <ActionButton label="Открыть" onPress={() => {
          setChecked({ key, accepted: true });
          void SecureStore.setItemAsync(key, "yes").catch(() => {});
        }} />
      </>}
    <ActionButton secondary label="Вернуться" onPress={back} />
  </View>;
  return inline ? notice : <SafeAreaView style={ui.safe}><ScrollView contentContainerStyle={ui.list}>{notice}</ScrollView></SafeAreaView>;
}
