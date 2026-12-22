import React, { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react";
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { getMessages, sendMessage } from "../api/chats";
import { getWsTicket } from "../api/auth";
import type { ChatDraft } from "../context/chatDrafts";
import { API_BASE_URL } from "../config";
import { useAuth } from "../context/AuthContext";
import MessageBubble from "../components/MessageBubble";
import { colors, fontSize, spacing, radius, buttonH } from "../theme";
import type { Message } from "../api/types";
import type { ChatStackParamList } from "../navigation/types";

type Props = NativeStackScreenProps<ChatStackParamList, "Chat"> & { draft: ChatDraft };

export default function ChatScreen({ route, navigation, draft }: Props) {
  const { chatId, chatName, familyId, pushKey } = route.params;
  const { user } = useAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const { text, sending, error } = useSyncExternalStore(draft.subscribe, draft.read);
  const followLatest = useRef(true);
  const [hasNew, setHasNew] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const flatListRef = useRef<FlatList<Message>>(null);
  const loadId = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);
  const pingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Экран размонтирован, пока летел async getWsTicket(): не открываем сокет.
  const cancelledRef = useRef(false);

  const receive = useCallback((message: Message) => {
    if (message.chat_id !== chatId || cancelledRef.current) return;
    if (!followLatest.current) setHasNew(true);
    setMessages(prev => prev.some(m => m.id === message.id) ? prev : [message, ...prev]);
  }, [chatId]);

  const loadMessages = useCallback(async () => {
    const id = ++loadId.current;
    setLoadError(false);
    setLoading(true);
    try {
      const { data } = await getMessages(familyId, chatId);
      if (id !== loadId.current) return;
      // В инвертированном списке новые сообщения идут первыми. Сохраняем
      // сообщения, полученные по WebSocket за время загрузки истории.
      const rows = data.filter(m => m.chat_id === chatId).reverse();
      const known = new Set(rows.map(m => m.id));
      setMessages(prev => [...prev.filter(m => !known.has(m.id) &&
        (!rows.length || m.created_at > rows[0].created_at)), ...rows]);
    } catch {
      if (id === loadId.current) setLoadError(true);
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  }, [familyId, chatId]);

  // Навигатор переиспользует экран того же чата. При новом нажатии обновляем историю.
  useEffect(() => {
    followLatest.current = true;
    setHasNew(false);
    void loadMessages();
    return () => { loadId.current++; };
  }, [loadMessages, pushKey]);

  // Подключение WebSocket. Бэкенд для WS принимает cookie или ?ticket= (НЕ ?token=),
  // поэтому берём одноразовый тикет по Bearer и подключаемся с ним.
  const connectWs = useCallback(async () => {
    try {
      const ticket = await getWsTicket();
      // Экран мог размонтироваться, пока летел запрос тикета — не открываем сокет.
      if (cancelledRef.current || !ticket) return;
      const wsBase = API_BASE_URL.replace(/^http/, "ws");
      const url = `${wsBase}/families/${familyId}/chats/${chatId}/ws?ticket=${encodeURIComponent(
        ticket,
      )}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;
      // Если cleanup успел отработать до присвоения wsRef — закрываем сами.
      if (cancelledRef.current) {
        ws.close();
        wsRef.current = null;
        return;
      }

      ws.onopen = () => {
        if (cancelledRef.current) {
          ws.close();
          return;
        }
        setWsConnected(true);
        pingRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send("ping");
        }, 25000);
      };

      ws.onmessage = (event) => {
        const raw = event.data as string;
        if (raw === "pong") return;
        try {
          const payload = JSON.parse(raw);
          if (payload.type === "new_message") {
            receive(payload.message as Message);
          } else if (payload.type === "message_deleted") {
            setMessages((prev) => prev.filter((m) => m.id !== payload.message_id));
          } else if (payload.type === "message_edited") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === payload.message.id
                  ? { ...m, text: payload.message.text, edited: true }
                  : m,
              ),
            );
          }
        } catch {}
      };

      ws.onerror = () => setWsConnected(false);
      ws.onclose = () => {
        setWsConnected(false);
        if (pingRef.current) clearInterval(pingRef.current);
      };
    } catch {}
  }, [familyId, chatId, receive]);

  useEffect(() => {
    cancelledRef.current = false;
    void connectWs();
    return () => {
      cancelledRef.current = true;
      if (pingRef.current) clearInterval(pingRef.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, [loadMessages, connectWs]);

  const handleSend = () => draft.send(async value => {
    const { data } = await sendMessage(familyId, chatId, value);
    receive(data);
  });

  function scrollIfFollowing() {
    if (followLatest.current) flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.back} accessibilityRole="button" accessibilityLabel="К списку чатов" onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={28} color={colors.primary} />
        </TouchableOpacity>
        <View style={styles.headerMid}>
          <Text style={styles.chatName} numberOfLines={1}>
            {chatName}
          </Text>
          <View style={styles.wsStatus}>
            <View
              style={[
                styles.wsDot,
                { backgroundColor: wsConnected ? colors.online : colors.offline },
              ]}
            />
            <Text style={styles.wsText}>{wsConnected ? "онлайн" : "оффлайн"}</Text>
          </View>
        </View>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        {loadError && (
          <TouchableOpacity accessibilityRole="button" onPress={loadMessages} style={styles.notice}>
            <Text style={{ color: colors.error }}>Не удалось загрузить историю. Повторить</Text>
          </TouchableOpacity>
        )}
        {loading ? (
          <ActivityIndicator size="large" color={colors.primary} style={{ flex: 1 }} />
        ) : loadError && !messages.length ? <View style={styles.empty} /> : messages.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="chatbubble-outline" size={56} color={colors.primaryLight} />
            <Text style={styles.emptyText}>Нет сообщений. Напишите первым!</Text>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            key={pushKey}
            inverted
            data={messages}
            keyExtractor={(m) => m.id}
            renderItem={({ item }) => (
              <MessageBubble message={item} isOwn={item.author_id === user?.id} />
            )}
            contentContainerStyle={styles.messageList}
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
        {error && <Text accessibilityRole="alert" style={{ color: colors.error, padding: spacing.sm }}>
          Не удалось отправить. Текст сохранён, попробуйте ещё раз.
        </Text>}
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            accessibilityLabel="Сообщение"
            value={text}
            onChangeText={draft.edit}
            editable={!sending}
            placeholder="Сообщение..."
            placeholderTextColor={colors.textMuted}
            multiline
            maxLength={4000}
            returnKeyType="default"
          />
          <TouchableOpacity
            style={[styles.sendBtn, (!text.trim() || sending) && styles.sendDisabled]}
            accessibilityLabel="Отправить сообщение"
            accessibilityRole="button"
            onPress={handleSend}
            disabled={!text.trim() || sending}
            activeOpacity={0.8}
          >
            <Ionicons
              name={sending ? "hourglass-outline" : "send"}
              size={26}
              color={colors.white}
            />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  back: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" },
  headerMid: { flex: 1 },
  chatName: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text },
  wsStatus: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  wsDot: { width: 8, height: 8, borderRadius: 4 },
  wsText: { fontSize: fontSize.xs, color: colors.textSecondary },
  messageList: { paddingVertical: spacing.sm, paddingBottom: spacing.md },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md },
  emptyText: {
    fontSize: fontSize.base,
    color: colors.textSecondary,
    textAlign: "center",
    paddingHorizontal: spacing.xl,
  },
  notice: { minHeight: 48, justifyContent: "center", alignItems: "center" },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    backgroundColor: colors.inputBg,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingTop: Platform.OS === "ios" ? 14 : 10,
    paddingBottom: Platform.OS === "ios" ? 14 : 10,
    fontSize: fontSize.base,
    color: colors.text,
    maxHeight: 140,
    minHeight: buttonH,
    lineHeight: 24,
  },
  sendBtn: {
    width: buttonH,
    height: buttonH,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    elevation: 2,
    shadowColor: colors.primaryDark,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.3,
    shadowRadius: 3,
  },
  sendDisabled: { backgroundColor: colors.primaryLight },
});
