import React, { useEffect, useRef, useState } from "react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { useFamilyDetails } from "../hooks/useFamilyDetails";
import { useFamilyEvent } from "../hooks/useFamilyEvent";
import { useUnread } from "../context/Notifications";
import RoomEditor from "../components/RoomEditor";
import { View, Text, FlatList, TouchableOpacity, StyleSheet, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { listChats } from "../api/chats";
import { useFamily } from "../context/FamilyContext";
import { useFamilyList } from "../hooks/useFamilyList";
import { ActionButton } from "../components/FamilyScreenControls";
import ChatListItem from "../components/ChatListItem";
import { themedStyles, colors, fontSize, spacing, touchMin } from "../theme";
import type { ChatStackParamList } from "../navigation/types";

type Props = NativeStackScreenProps<ChatStackParamList, "ChatsList">;

async function loadChats(familyId: string, signal: AbortSignal) {
  return (await listChats(familyId, signal)).data;
}

export default function ChatsListScreen({ navigation }: Props) {
  const { currentFamily, clearFamily } = useFamily();
  const familyId = currentFamily?.family_id;
  const { items, setItems, loading, error, reload } = useFamilyList(familyId, loadChats, "Не удалось загрузить чаты");
  const root = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { rights, reload: reloadAccess } = useFamilyDetails(familyId);
  const admin = rights?.is_owner || rights?.is_administrator;
  const canCreate = admin || !!((rights?.base ?? 0) & 1024);
  const refresh = () => { reload(); void reloadAccess(); };
  const [creating, setCreating] = useState(false);
  const unread = useUnread();
  const focused = useIsFocused();
  const last = useRef(focused);
  useEffect(() => {
    if (focused && !last.current) reload();
    last.current = focused;
  }, [focused, reload]);
  useFamilyEvent(event => {
    if (["chat_settings_updated", "permissions_changed", "chat_deleted"].includes(event.type)) {
      // После изменения доступов не показываем прежние закреплённые сообщения.
      setItems([]);
      reload();
    } else if (event.type === "chat_created") reload();
  });
  if (!familyId) return null;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <FlatList
        data={items}
        onRefresh={refresh}
        refreshing={loading && items.length > 0}
        contentContainerStyle={styles.list}
        keyExtractor={(chat) => chat.id}
        ListHeaderComponent={
          <>
          <View style={styles.header}>
            <View style={styles.heading}>
              <Text accessibilityRole="header" style={styles.title}>Чаты</Text>
              <Text style={styles.subtitle} numberOfLines={2}>{currentFamily.family_name}</Text>
            </View>
            <TouchableOpacity style={styles.switchBtn} onPress={() => void clearFamily()}
              accessibilityRole="button" accessibilityLabel="Сменить семью">
              <Ionicons name="swap-horizontal-outline" size={26} color={colors.primary} />
              <Text style={styles.switchText}>Сменить семью</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.actions}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Каналы" onPress={() => root.navigate("Channels")} style={styles.option}>
              <Ionicons name="megaphone-outline" color={colors.primary} size={22} />
              <Text style={styles.switchText}>Каналы</Text>
            </TouchableOpacity>
            {canCreate && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Создать чат" onPress={() => setCreating(true)} style={styles.option}>
              <Ionicons name="add" color={colors.primary} size={23} />
              <Text style={styles.switchText}>Создать чат</Text>
            </TouchableOpacity>}
            {!!unread && <TouchableOpacity accessibilityRole="button" onPress={() => root.navigate("Notifications")}
              style={styles.option} accessibilityLabel={"Новых уведомлений · " + unread}>
              <Ionicons name="notifications" color={colors.primary} size={22} />
              <Text style={styles.switchText}>{unread}</Text>
            </TouchableOpacity>}
          </View>
          {!!error && items.length > 0 && (
            <View style={styles.refreshError}>
              <Text accessibilityRole="alert" style={styles.emptyText}>{error}</Text>
              <ActionButton label="Повторить" secondary onPress={refresh} />
            </View>
          )}
          </>
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            {loading ? <ActivityIndicator size="large" color={colors.primary} /> : error ? (
              <>
                <Text accessibilityRole="alert" style={styles.emptyText}>{error}</Text>
                <ActionButton label="Повторить" onPress={refresh} />
              </>
            ) : (
              <>
                <Ionicons name="chatbubbles-outline" size={56} color={colors.primary} />
                <Text style={styles.title}>Пока нет чатов</Text>
                <Text style={styles.emptyText}>
                  {canCreate
                    ? "Нажмите «Создать чат», чтобы начать разговор."
                    : "Попросите владельца семьи создать чат или открыть вам доступ."}
                </Text>
                <ActionButton label="Обновить список" onPress={refresh} />
              </>
            )}
          </View>
        }
        renderItem={({ item }) => (
          <ChatListItem chat={item} canReadHistory={!!admin || ((rights?.chats?.[item.id] ?? rights?.base ?? 0) & 3) === 3}
            onPress={() =>
            navigation.navigate("Chat", { chat: item, chatId: item.id, chatName: item.name, familyId })}
          />
        )}
      />
      {creating && <RoomEditor kind="chats" onClose={() => setCreating(false)} saved={chat => {
        setCreating(false);
        reload();
        if (chat) navigation.navigate("Chat", { chat: chat as import("../api/types").Chat, chatId: chat.id, chatName: chat.name, familyId });
      }} />}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  refreshError: { padding: spacing.md, gap: spacing.sm },
  list: { flexGrow: 1, paddingBottom: spacing.lg },
  header: {
    flexDirection: "row", alignItems: "center", gap: spacing.sm,
    padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-around", padding: spacing.xs },
  option: { minHeight: 48, flexDirection: "row", gap: spacing.xs, alignItems: "center", paddingHorizontal: spacing.sm },
  heading: { flex: 1 },
  title: { fontSize: fontSize.xl, fontWeight: "800", color: colors.text },
  subtitle: { fontSize: fontSize.base, color: colors.textSecondary, marginTop: spacing.xs },
  switchBtn: { minHeight: touchMin, alignItems: "center", justifyContent: "center", maxWidth: "42%" },
  switchText: { flexShrink: 1, fontSize: fontSize.base, color: colors.primary, textAlign: "center" },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.lg, gap: spacing.md },
  emptyText: { fontSize: fontSize.base, color: colors.textSecondary, textAlign: "center" },
}));
