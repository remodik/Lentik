import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useNavigation, type NavigationContainerRef } from "@react-navigation/native";
import * as Notifications from "expo-notifications";
import { listChats } from "../api/chats";
import { getMyFamilies } from "../api/me";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import { supportsPush } from "../push";
import type { RootStackParamList } from "./types";

type Destination =
  | { type: "chat"; chat: import("../api/types").Chat; familyId: string; chatId: string; chatName: string; pushKey: string }
  | { type: "calendar"; familyId: string; startsAt: string }
  | { type: "reminder"; reminderId: string; pushKey: string };

const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);

export function usePushNavigation(currentCall: React.RefObject<string | undefined>) {
  const navigation = useNavigation<NavigationContainerRef<RootStackParamList>>();
  const userId = useAuth().user?.id;
  const { currentFamily, familyLoaded, selectFamily } = useFamily();
  const familyId = currentFamily?.family_id;
  const familyAccess = useRef({ familyId, selectFamily });
  familyAccess.current = { familyId, selectFamily };
  const lastResponse = useRef("");
  const [pending, setPending] = useState<{ userId: string; destination: Destination } | null>(null);

  useEffect(() => {
    if (!supportsPush || !userId || !familyLoaded) return;
    let active = true;
    let latest = "";
    const open = async (response: Notifications.NotificationResponse) => {
      if (!active || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const { request, date } = response.notification;
      const key = `${request.identifier}:${date}`;
      if (lastResponse.current === key) return;
      lastResponse.current = key;
      latest = key;
      void Notifications.clearLastNotificationResponseAsync().catch(() => {});

      const data = request.content.data;
      if (!data || data.userId !== userId) return;
      const stillCurrent = () => active && latest === key;
      if (data.type === "reminder" && isId(data.reminderId)) {
        setPending({ userId, destination: { type: "reminder", reminderId: data.reminderId, pushKey: key } });
        return;
      }
      if (!isId(data.familyId)) return;
      const targetFamily = data.familyId;
      try {
        let destination: Destination;
        if (data.type === "chat" && isId(data.chatId)) {
          const chatId = data.chatId;
          const { data: chats } = await listChats(targetFamily);
          const chat = chats.find((item) => item.id === chatId);
          if (!chat) throw new Error();
          destination = { type: "chat", chat, familyId: targetFamily, chatId, chatName: chat.name, pushKey: key };
        } else if (data.type === "calendar" && typeof data.startsAt === "string" &&
                   Number.isFinite(Date.parse(data.startsAt))) {
          destination = { type: "calendar", familyId: targetFamily, startsAt: data.startsAt };
        } else {
          return;
        }
        if (!stillCurrent()) return;
        if (familyAccess.current.familyId !== targetFamily) {
          const { data: families } = await getMyFamilies();
          const family = families.find((item) => item.family_id === targetFamily);
          if (!family) throw new Error();
          if (!stillCurrent()) return;
          // При смене семьи закрывается её сокет и завершается текущий разговор.
          const call = currentCall.current;
          if (call && familyAccess.current.familyId !== targetFamily) {
            const confirmed = await new Promise<boolean>(resolve => Alert.alert(
              "Перейти в другую семью?", "При переходе текущий звонок завершится.", [
                { text: "Отмена", style: "cancel", onPress: () => resolve(false) },
                { text: "Завершить и перейти", style: "destructive", onPress: () => resolve(true) },
              ], { cancelable: true, onDismiss: () => resolve(false) },
            ));
            if (!confirmed || !stillCurrent() || (currentCall.current && currentCall.current !== call)) return;
          }
          await familyAccess.current.selectFamily(family);
        }
        if (stillCurrent()) setPending({ userId, destination });
      } catch {
        if (stillCurrent()) Alert.alert("Уведомление", "Не удалось открыть: проверьте доступ и подключение");
      }
    };
    const listener = Notifications.addNotificationResponseReceivedListener((response) => void open(response));
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => { if (!latest && response) void open(response); })
      .catch(() => {});
    return () => {
      active = false;
      listener.remove();
    };
  }, [familyLoaded, userId, currentCall]);

  useEffect(() => {
    if (!pending) return;
    if (pending.userId !== userId) {
      setPending(null);
      return;
    }
    const { destination } = pending;
    if ("familyId" in destination && destination.familyId !== familyId) return;
    if (destination.type === "chat") {
      const { chatId, chatName, pushKey, familyId: chatFamilyId } = destination;
      navigation.navigate("Main", {
        screen: "Chats",
        params: { screen: "Chat", params: { chatId, chatName, pushKey, familyId: chatFamilyId, chat: destination.chat }, initial: false },
      });
    } else if (destination.type === "calendar") {
      navigation.navigate("Calendar", { startsAt: destination.startsAt });
    } else {
      navigation.navigate("PushReminder", { reminderId: destination.reminderId, pushKey: destination.pushKey });
    }
    setPending(null);
  }, [familyId, navigation, pending, userId]);
}
