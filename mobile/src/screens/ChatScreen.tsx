import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  View,
  Text,
  FlatList,
  Alert, type ViewToken,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { markRead } from "../api/chats";
import { useChatHistory } from "../hooks/useChatHistory";
import type { ChatDraft } from "../context/chatDrafts";
import { useAuth } from "../context/AuthContext";
import MessageBubble from "../components/MessageBubble";
import { useIsFocused } from "@react-navigation/native";
import { useFamilyDetails } from "../hooks/useFamilyDetails";
import { useFamilyEvent } from "../hooks/useFamilyEvent";
import { CallButton } from "../components/CallProvider";
import ChatActions, { reactTo } from "../components/ChatActions";
import ChatComposer from "../components/ChatComposer";
import { BotDialog } from "../components/BotActions";
import { MemberProfile } from "./ProfileScreen";
import { themedStyles, colors, fontSize, spacing, touchMin } from "../theme";
import RoomAccess from "../components/RoomAccess";
import type { Chat, Message } from "../api/types";
import type { ChatStackParamList } from "../navigation/types";

type Props = NativeStackScreenProps<ChatStackParamList, "Chat"> & { draft: ChatDraft };

export default function ChatScreen(props: Props) {
  const { route, navigation } = props;
  const { chatId } = route.params;
  const { detail, rights, loading, reload } = useFamilyDetails(route.params.familyId);
  const admin = rights?.is_owner || rights?.is_administrator;
  const permissions = admin ? 0x7fffffff : rights?.chats?.[chatId] ?? rights?.base ?? 0;
  const canManageAccess = !!admin || !!((rights?.base ?? 0) & (1024 | 2048));
  const [chat, setChat] = useState(route.params.chat);
  useEffect(() => { setChat(route.params.chat); }, [route.params.chat]);
  useFamilyEvent(event => {
    if (event.type === "chat_settings_updated" && event.chat_id === chatId) {
      setChat(old => old && { ...old, ...event });
    }
  });
  if (!rights || !(permissions & 1)) return <SafeAreaView style={styles.safe}>
    <TouchableOpacity style={styles.back} accessibilityRole="button" accessibilityLabel="К списку чатов" onPress={() => navigation.goBack()}>
      <Ionicons name="arrow-back" size={26} color={colors.primary} />
    </TouchableOpacity>
    <View style={styles.empty}>
      {rights ? <Text style={styles.emptyText}>Чат недоступен. Вернитесь к списку чатов.</Text> :
        loading ? <ActivityIndicator size="large" color={colors.primary} /> :
        <TouchableOpacity style={styles.notice} accessibilityRole="button" onPress={reload}>
          <Text style={styles.link}>Не удалось проверить права. Повторить</Text>
        </TouchableOpacity>}
    </View>
  </SafeAreaView>;
  // При смене режима сбрасываем старые сообщения и открытые результаты поиска.
  return <RoomAccess room={chat} back={() => navigation.goBack()}>
    <Conversation key={chatId + ":" + (permissions & 2)} {...props} chat={chat} setChat={setChat}
      detail={detail} permissions={permissions} canManageAccess={canManageAccess} reloadAccess={reload} />
  </RoomAccess>;
}

function Conversation({ route, navigation, draft, chat, setChat, permissions, canManageAccess, detail, reloadAccess }: Props & {
  chat?: Chat; setChat: React.Dispatch<React.SetStateAction<Chat | undefined>>;
  permissions: number; canManageAccess: boolean; detail: ReturnType<typeof useFamilyDetails>["detail"];
  reloadAccess: () => void;
}) {
  const { chatId, chatName, familyId, pushKey } = route.params;
  const { user } = useAuth();
  const [menu, setMenu] = useState<string>();
  const [profile, setProfile] = useState<string>();
  const [reply, setReply] = useState<string>();
  const [target, setTarget] = useState<string>();
  const [highlight, setHighlight] = useState<string>();
  const attempts = useRef(0);
  const retryScroll = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(retryScroll.current), []);
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(undefined), 2500);
    return () => clearTimeout(timer);
  }, [highlight]);
  const [visible, setVisible] = useState<string[]>([]);
  const seen = useRef(new Set<string>());
  const focused = useIsFocused();
  const canReadHistory = !!(permissions & 2);
  const canWrite = !!(permissions & 4);
  const canRecord = !!(permissions & 128);
  const members = useMemo(() => new Map(detail?.members.map(m => [m.user_id, m])), [detail]);
  const member = profile && members.get(profile);
  const path = "/families/" + familyId + "/chats/" + chatId;
  const followLatest = useRef(true);
  const [hasNew, setHasNew] = useState(false);
  const flatListRef = useRef<FlatList<Message>>(null);
  const onNew = useCallback(() => {
    if (!followLatest.current) setHasNew(true);
  }, []);
  const { messages, connection, more, loading, loadError, reload, loadOlder, receive, change } =
    useChatHistory(familyId, chatId, pushKey, onNew, canReadHistory, pin => setChat(old => old && { ...old, ...pin }));
  // После отказа API заново проверяем права. Могло пропасть только чтение истории.
  useEffect(() => {
    if (connection === "denied") reloadAccess();
  }, [connection, reloadAccess]);
  const byId = useMemo(() => new Map(messages.map(m => [m.id, m])), [messages]);
  function openMenu(item: string) {
    Keyboard.dismiss();
    setMenu(item);
  }
  useEffect(() => {
    if (menu && menu !== "chat" && !byId.has(menu)) setMenu(undefined);
  }, [menu, byId]);
  const onVisible = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    setVisible(viewableItems.map(token => token.item.id));
  }, []);
  const viewConfig = useRef({ minimumViewTime: 450, itemVisiblePercentThreshold: 40 });
  useEffect(() => {
    if (!canReadHistory || !focused || menu || profile || chat?.encryption_protocol || connection === "denied") return;
    const ids = visible.filter(id => {
      const row = byId.get(id);
      return row && !seen.current.has(id) && row.author_id !== user?.id &&
        !row.readers?.some(reader => reader.user_id === user?.id);
    });
    if (!ids.length) return;
    ids.forEach(id => seen.current.add(id));
    void markRead(familyId, chatId, ids).catch(() => ids.forEach(id => seen.current.delete(id)));
  }, [canReadHistory, visible, focused, menu, profile, byId, chatId, familyId, user?.id, chat?.encryption_protocol, connection]);
  const status = {
    online: "На связи", connecting: "Подключаемся…",
    offline: "Восстанавливаем связь…", denied: "Нет доступа",
  }[connection];

  useEffect(() => {
    followLatest.current = true;
    setHasNew(false);
    setTarget(undefined);
  }, [pushKey]);

  function jump(id: string) {
    clearTimeout(retryScroll.current);
    attempts.current = 0;
    setMenu(undefined);
    followLatest.current = false;
    setTarget(id);
  }

  useEffect(() => {
    if (!target || loading || loadError) return;
    const index = messages.findIndex(m => m.id === target);
    if (index >= 0) {
      flatListRef.current?.scrollToIndex({ index, viewPosition: 0.5 });
      setHighlight(target);
      setTarget(undefined);
    } else if (more) loadOlder();
    else {
      Alert.alert("Сообщение недоступно", "Возможно, оно было удалено.");
      setTarget(undefined);
    }
  }, [target, loading, loadError, more, messages, loadOlder]);

  function scrollIfFollowing() {
    if (followLatest.current) flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.back} accessibilityRole="button" accessibilityLabel="К списку чатов" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={26} color={colors.primary} />
        </TouchableOpacity>
        <View style={styles.headerMid}>
          <Text style={styles.chatName} numberOfLines={1}>
            {connection === "denied" ? "Чат" : chat?.name || chatName}
          </Text>
          <View style={styles.wsStatus}>
            <View
              style={[
                styles.wsDot,
                { backgroundColor: connection === "online" ? colors.online : colors.offline },
              ]}
            />
            <Text style={styles.wsText}>{status}</Text>
          </View>
        </View>
        {connection !== "denied" && !chat?.encryption_protocol && <>
          <CallButton chatId={chatId} chatName={chat?.name || chatName} />
          <TouchableOpacity style={styles.back} accessibilityRole="button" accessibilityLabel="Поиск и настройки чата" onPress={() => openMenu("chat")}>
            <Ionicons name="ellipsis-horizontal" size={24} color={colors.primary} />
          </TouchableOpacity>
        </>}
      </View>

      {chat?.encryption_protocol ? <View style={styles.empty}>
        <Text style={styles.emptyText}>Для этого чата нужно устройство с настроенным шифрованием.</Text>
      </View> : connection === "denied" ? (
        <View style={styles.empty}>
          <Text accessibilityRole="alert" style={styles.emptyText}>
            Чат недоступен. Вернитесь к списку чатов.
          </Text>
        </View>
      ) : (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={0}
        >
          {canReadHistory && !!chat?.pinned_message_id && chat.pinned_message && (
            <TouchableOpacity style={styles.notice} accessibilityRole="button" onPress={() => jump(chat.pinned_message_id!)}>
              <Text style={styles.link} numberOfLines={2}>Закреплено · {chat.pinned_message.preview_text}</Text>
            </TouchableOpacity>
          )}
          {target && <TouchableOpacity style={styles.notice} accessibilityRole="button" onPress={() => setTarget(undefined)}>
            <Text style={styles.link}>Ищем в истории… Отменить</Text>
          </TouchableOpacity>}
          {loadError && (
            <TouchableOpacity accessibilityRole="button" onPress={reload} style={styles.notice}>
              <Text style={{ color: colors.error }}>Не удалось загрузить историю. Повторить</Text>
            </TouchableOpacity>
          )}
          {loading && !messages.length ? (
            <ActivityIndicator size="large" color={colors.primary} style={{ flex: 1 }} />
          ) : loadError && !messages.length ? <View style={styles.empty} /> : messages.length === 0 ? (
            <View style={styles.empty}>
              <Ionicons name="chatbubble-outline" size={56} color={colors.primaryLight} />
              <Text style={styles.emptyText}>{!canReadHistory ? "Здесь будут видны только новые сообщения." :
                canWrite ? "Нет сообщений. Напишите первым!" : "В этом чате пока нет сообщений."}</Text>
            </View>
          ) : (
            <FlatList
              ref={flatListRef}
              key={pushKey}
              inverted
              keyboardShouldPersistTaps="handled"
              data={messages}
              keyExtractor={(m) => m.id}
              viewabilityConfig={viewConfig.current}
              onViewableItemsChanged={onVisible}
              onScrollToIndexFailed={({ index, averageItemLength }) => {
                flatListRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
                if (attempts.current++ < 3) {
                  const id = messages[index]?.id;
                  retryScroll.current = setTimeout(() => setTarget(id), 280);
                }
              }}
              renderItem={({ item, index }) => {
                const day = new Date(item.created_at);
                const previous = messages[index + 1];
                return <View collapsable={false} style={highlight === item.id && { backgroundColor: colors.primaryLight }}>
                  {(!previous || new Date(previous.created_at).toDateString() !== day.toDateString()) &&
                    <Text style={[styles.link, { marginVertical: spacing.sm }]}>{day.toLocaleDateString("ru-RU")}</Text>}
                  <MessageBubble message={item} isOwn={item.author_id === user?.id} path={path} userId={user?.id}
                    member={members.get(item.author_id ?? "")} original={byId.get(item.reply_to_id ?? "")}
                    onJump={jump} onPress={() => openMenu(item.id)}
                    onProfile={() => item.author_id && members.has(item.author_id) ? setProfile(item.author_id) : openMenu(item.id)}
                    onReact={emoji => { if (user && (permissions & 32)) void reactTo(path, item, emoji, user.id, change); }} />
                </View>;
              }}
              contentContainerStyle={styles.messageList}
              ListFooterComponent={more && !loadError ? (
                <TouchableOpacity accessibilityRole="button" onPress={loadOlder} disabled={loading} style={styles.notice}>
                  <Text style={styles.link}>{loading ? "Загрузка…" : "Показать предыдущие сообщения"}</Text>
                </TouchableOpacity>
              ) : null}
              onScroll={({ nativeEvent: e }) => {
                followLatest.current = e.contentOffset.y < 48;
                if (followLatest.current) setHasNew(false);
              }}
              scrollEventThrottle={32}
              showsVerticalScrollIndicator={false}
            />
          )}

          {hasNew && (
            <TouchableOpacity accessibilityRole="button" style={styles.notice} onPress={() => {
              followLatest.current = true;
              setHasNew(false);
              scrollIfFollowing();
            }}>
              <Text style={{ color: colors.primary }}>Новые сообщения ↓</Text>
            </TouchableOpacity>
          )}
          {canWrite || canRecord ? <ChatComposer canWrite={canWrite} canRecord={canRecord}
            members={detail?.members} canAttach={canWrite && !!(permissions & 8)} draft={draft} familyId={familyId} chatId={chatId}
            reply={byId.get(reply ?? "")} cancelReply={() => setReply(undefined)}
            receive={message => { followLatest.current = true; setHasNew(false); receive(message); scrollIfFollowing(); }} /> :
            <Text style={styles.callout}>Можно только читать</Text>}
          {menu && (menu === "chat" || byId.has(menu)) && <ChatActions path={path} message={byId.get(menu)}
            canManageAccess={canManageAccess}
            userId={user?.id} chat={chat} update={setChat} permissions={permissions} onDelete={() => navigation.goBack()}
            change={change} close={() => setMenu(undefined)} jump={jump} reply={message => setReply(message.id)} />}
          {member && <MemberProfile familyId={familyId} member={member} onClose={() => setProfile(undefined)} />}
          {focused && <BotDialog path={path} chatId={chatId} />}
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
    gap: spacing.xs,
  },
  link: { fontSize: fontSize.sm, color: colors.primary, fontWeight: "600", textAlign: "center" },
  back: { minWidth: 48, minHeight: 50, alignItems: "center", justifyContent: "center" },
  headerMid: { flex: 1 },
  chatName: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text },
  wsStatus: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  wsDot: { width: 8, height: 8, borderRadius: 4 },
  wsText: { flexShrink: 1, fontSize: fontSize.sm, color: colors.textSecondary },
  messageList: { paddingVertical: spacing.sm, paddingBottom: spacing.md },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md },
  emptyText: {
    fontSize: fontSize.base,
    color: colors.textSecondary,
    textAlign: "center",
    paddingHorizontal: spacing.xl,
  },
  callout: { padding: spacing.md, color: colors.textSecondary, textAlign: "center", fontSize: fontSize.sm },
  notice: { minHeight: touchMin, justifyContent: "center", alignItems: "center" },
}));
