import React from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { ActionButton, ScreenHeader, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import { useNotifications } from "../context/Notifications";
import { useFamily } from "../context/FamilyContext";
import { listChats } from "../api/chats";

export default function NotificationsScreen({ navigation }: NativeStackScreenProps<RootStackParamList, "Notifications">) {
  const { items, read, clear } = useNotifications();
  const { currentFamily } = useFamily();
  const familyId = currentFamily!.family_id;

  async function open(item: typeof items[number]) {
    read(item.id);
    const pushKey = "notice-" + item.id;
    if (item.chat) {
      try {
        const { data } = await listChats(familyId);
        const chat = data.find(c => c.id === item.chat);
        if (!chat) throw Error();
        navigation.navigate("Main", { screen: "Chats", params: { screen: "Chat",
          params: { familyId, chat, chatId: chat.id, chatName: chat.name, pushKey }, initial: false } });
      } catch { Alert.alert("Чат недоступен", "Проверьте соединение и доступ к чату."); }
    } else if (item.capsule) navigation.navigate("TimeCapsules");
    else if (item.reminder) navigation.navigate("PushReminder", { reminderId: item.reminder, pushKey });
    else if (item.startsAt) navigation.navigate("Calendar", { startsAt: item.startsAt });
  }
  return <SafeAreaView style={ui.safe}>
    <ScreenHeader title="Уведомления" onClose={() => navigation.goBack()} />
    <ScrollView contentContainerStyle={ui.list}>
      {items.some(item => !item.read) && <ActionButton label="Отметить все прочитанными" secondary onPress={() => read()} />}
      {!items.length && <Text style={ui.text}>Пока ничего нового. Здесь появятся упоминания, напоминания и новости семьи за время работы приложения.</Text>}
      {items.map(item => <View key={item.id} style={ui.row}>
        <Text style={ui.title}>{item.title}</Text>
        <Text style={ui.text}>{item.body}</Text>
        <Text style={ui.text}>{item.at.toLocaleString("ru-RU")}</Text>
        {item.chat || item.capsule || item.reminder || item.startsAt
          ? <ActionButton secondary={item.read} label={item.chat ? "Перейти в чат" : "Открыть"} onPress={() => void open(item)} />
          : !item.read && <ActionButton label="Прочитано" secondary onPress={() => read(item.id)} />}
      </View>)}
      {!!items.length && <ActionButton label="Очистить список" secondary onPress={() =>
        Alert.alert("Очистить уведомления?", "События и сообщения в чатах сохранятся.", [
          { text: "Отмена", style: "cancel" }, { text: "Очистить", onPress: clear },
        ])} />}
    </ScrollView>
  </SafeAreaView>;
}
