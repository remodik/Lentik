import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, DeviceEventEmitter, NativeModules, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, Vibration, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Audio } from "expo-av";
import { getFamily } from "../api/families";
import type { FamilyMember } from "../api/types";
import { CallSession, initialCallState, noConnection, type CallState, type Room } from "../calls/CallSession";
import CallTimer from "../calls/CallTimer";
import { useTalk } from "../calls/useTalk";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import { useFamilyEvent, useFamilySocket } from "../hooks/useFamilyEvent";
import { themedStyles, colors, fontSize, spacing } from "../theme";
import AccessibleModal from "./AccessibleModal";
import { ActionButton, familyScreenStyles as ui } from "./FamilyScreenControls";
import UserAvatar from "./UserAvatar";

const CallContext = createContext<{
  state: CallState;
  lockedCall: boolean;
  start: (id: string, name: string, room?: Room) => void;
} | null>(null);

export function useCallBusy() {
  const context = useContext(CallContext);
  const state = context?.state;
  return !!(context?.lockedCall || state?.active || state?.joining || state?.incoming);
}

export function CallButton({ chatId, chatName }: { chatId: string; chatName: string }) {
  const context = useContext(CallContext);
  if (!context) return null;
  const room = context.state.rooms.find(r => r.chat_id === chatId);
  const current = context.lockedCall || context.state.active?.chat_id === chatId;
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={current ? "Вернуться к звонку" : room ? "Войти в звонок" : "Позвонить в чат " + chatName}
      style={styles.button} onPress={() => context.start(chatId, chatName, room)}
    >
      <Ionicons name="call" color={colors.success} size={22} />
    </TouchableOpacity>
  );
}

function useSpeakers(session: CallSession, enabled: boolean) {
  const [speaking, setSpeaking] = useState(new Set<string>());
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      const next = await session.speakers();
      if (stopped) return;
      setSpeaking(previous => previous.size === next.size && [...next].every(id => previous.has(id)) ? previous : next);
      timer = setTimeout(check, 500);
    }
    if (enabled) void check();
    else setSpeaking(new Set());
    return () => { stopped = true; clearTimeout(timer); };
  }, [session, enabled]);
  return speaking;
}

function useRing(incomingId?: string) {
  useEffect(() => {
    if (!incomingId) return;
    let stopped = false;
    const sound = new Audio.Sound();
    Vibration.vibrate([0, 400, 250, 400, 1800], true);
    // Такой же короткий двухтональный сигнал, как на сайте. В беззвучном режиме остаётся вибрация.
    void sound.loadAsync(require("../calls/ring.wav"), { isLooping: true })
      .then(() => stopped ? sound.unloadAsync() : sound.playAsync())
      .catch(() => { /* Экран вызова и вибрация работают и при недоступном динамике. */ });
    return () => {
      stopped = true;
      Vibration.cancel();
      void sound.unloadAsync().catch(() => {});
    };
  }, [incomingId]);
}

export default function CallProvider({ children, currentCall }: {
  children: React.ReactNode;
  currentCall: React.MutableRefObject<string | undefined>;
}) {
  const { currentFamily } = useFamily();
  const { user } = useAuth();
  const { connected, send } = useFamilySocket();
  const [state, setState] = useState(initialCallState);
  const [mini, setMini] = useState(false);
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [memberError, setMemberError] = useState(false);
  const familyId = currentFamily?.family_id;
  const self = user?.id ?? "";
  const session = useMemo(() => new CallSession(self, send, setState), [self, send, familyId]);
  const liveSession = useRef<CallSession>();
  const { incoming, active, joining, muted, speaker, reconnecting, error } = state;
  const visible = !!(incoming || active || joining);
  const callId = active?.call_id ?? incoming?.call_id ?? joining?.id ?? joining?.chatId;
  React.useLayoutEffect(() => {
    currentCall.current = callId;
    return () => { currentCall.current = undefined; };
  }, [currentCall, callId]);
  const speaking = useSpeakers(session, !!active && active.participants.length > 1 && !mini && !reconnecting);

  const bridge = NativeModules?.LentikCalls;
  const warning = useTalk(session, active, false);
  const [lockedCall, setLockedCall] = useState(false);
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const listen = DeviceEventEmitter.addListener("LentikLockState", id => setLockedCall(!!id));
    void bridge.screenCall().then((id: string | null) => { if (live) setLockedCall(!!id); });
    return () => { live = false; listen.remove(); };
  }, [bridge]);

  useFamilyEvent(event => {
    if (bridge && event.type === "call:incoming") {
      session.receive(event, true);
      void bridge.ring(JSON.stringify({
        type: "incoming_call", callId: event.call_id, userId: self, familyId,
        expiresAt: Math.floor((event.started_at + 45) * 1000),
      })).then((fallback: boolean) => {
        if (fallback && liveSession.current === session) session.showIncoming(event);
      });
      return;
    }
    if (bridge && (event.type === "call:ended" || event.type === "call:declined" ||
        event.type === "call:joined" || (event.type === "call:participant_joined" && event.user_id === self))) {
      bridge.dismiss(event.call_id);
    }
    session.receive(event);
  });
  useRing(incoming?.call_id);
  useEffect(() => {
    liveSession.current = session;
    return () => { liveSession.current = undefined; session.leave(); };
  }, [session]);
  useEffect(() => {
    if (!active) setMini(false);
    if (error && !visible) Alert.alert("Звонок", error);
    if (error && active) setMini(false);
  }, [active, error, visible]);
  useEffect(() => {
    if (!visible || !familyId) return;
    let cancelled = false;
    setMemberError(false);
    void getFamily(familyId)
      .then(({ data }) => { if (!cancelled) setMembers(data.members); })
      .catch(() => { if (!cancelled) setMemberError(true); });
    return () => { cancelled = true; };
  }, [visible, familyId]);

  function start(chatId: string, name: string, room?: Room) {
    if (lockedCall) return bridge.returnToCall();
    if (active) {
      setMini(false);
      if (chatId !== active.chat_id) Alert.alert("Вы уже в звонке", "Сначала завершите текущий разговор.");
      return;
    }
    if (joining || incoming) return;
    if (!connected) return Alert.alert("Звонок недоступен", noConnection);
    if (room && room.participants.length >= 6) return Alert.alert("В звонке уже 6 человек", "Попробуйте войти позже.");
    Alert.alert(room ? "Войти в звонок?" : "Позвонить в чат?", name, [
      { text: "Отмена", style: "cancel" },
      { text: room ? "Войти" : "Позвонить", onPress: () => {
        if (liveSession.current === session) void session.enter(chatId, name, room?.call_id);
      } },
    ], { cancelable: true });
  }

  const caller = members.find(member => member.user_id === incoming?.from_user_id);
  const minimize = () => setMini(true);
  const leave = () => session.leave();
  const back = () => incoming ? session.decline() : active ? minimize() : leave();
  return (
    <CallContext.Provider value={{ state, start, lockedCall }}>
      {lockedCall && (
        <SafeAreaView edges={["top", "left", "right"]} style={styles.minimized}>
          <TouchableOpacity style={styles.expand} accessibilityRole="button" onPress={() => bridge.returnToCall()}>
            <Text style={ui.label}>Вернуться к звонку</Text>
          </TouchableOpacity>
        </SafeAreaView>
      )}
      {active && mini && (
        <SafeAreaView edges={["top", "left", "right"]} style={styles.minimized}>
          <TouchableOpacity style={styles.expand} accessibilityRole="button" onPress={() => setMini(false)}>
            <Text style={ui.label}>К звонку</Text>
            <Text style={styles.notice}>{reconnecting ? "Нет связи" : muted ? "Микрофон выключен" : "Микрофон включён"}</Text>
          </TouchableOpacity>
          <ActionButton danger label="Завершить" onPress={leave} />
        </SafeAreaView>
      )}
      {children}
      {visible && !(mini && active) && (
        <AccessibleModal animationType="fade" onRequestClose={back}>
          <SafeAreaView style={ui.safe}>
            <ScrollView contentContainerStyle={styles.body}>
              <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite">
                {incoming ? "Входящий звонок" : joining ? "Подключаемся…" : "Голосовой звонок"}
              </Text>
              <Text style={styles.name}>{incoming?.chat_name ?? joining?.name ?? active?.chat_name}</Text>
              {warning && <Text style={ui.text}>{warning}</Text>}
              {memberError && <Text style={ui.error}>Не удалось загрузить имена участников.</Text>}
              {error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
              {incoming && (
                <>
                  <View style={styles.person}>
                    <UserAvatar name={caller?.display_name || ""} url={caller?.avatar_url} size={88} />
                    <Text style={styles.title}>{caller?.display_name || "Участник чата"}</Text>
                  </View>
                  <ActionButton label="Ответить"
                    onPress={() => void session.enter(incoming.chat_id, incoming.chat_name, incoming.call_id, true)} />
                  <ActionButton danger label="Отклонить" onPress={() => session.decline()} />
                </>
              )}
              {joining && <ActionButton danger label="Отменить звонок" onPress={leave} />}
              {active && (
                <>
                  {reconnecting || !active.answered || active.participants.length === 1
                    ? <Text style={styles.name} accessibilityLiveRegion="polite">{reconnecting ? "Восстанавливаем связь…" :
                      active.answered ? "Вы одни в звонке" : "Ждём ответа…"}</Text>
                    : !state.audioConnected ? <Text style={styles.name}>Соединяем звук…</Text> : <CallTimer startedAt={active.started_at} />}
                  <View style={ui.row}>
                    {active.participants.map(participant => {
                      const member = members.find(item => item.user_id === participant.user_id);
                      const mine = participant.user_id === self;
                      const quiet = mine ? muted || reconnecting : participant.muted;
                      const talking = !quiet && speaking.has(participant.user_id);
                      const name = mine ? "Вы" : member?.display_name || "Участник чата";
                      return (
                        <View key={participant.user_id} style={styles.participant}>
                          <View style={[styles.avatar, talking && styles.speaking]}>
                            <UserAvatar name={member?.display_name || name} url={member?.avatar_url} />
                          </View>
                          <Text style={[ui.label, styles.flex]}>{name}</Text>
                          <Ionicons name={quiet ? "mic-off" : talking ? "volume-high" : "mic"} color={quiet ? colors.error : colors.success}
                            size={24} accessible accessibilityLabel={quiet ? "Микрофон выключен" : talking ? "Говорит" : "Микрофон включён"} />
                        </View>
                      );
                    })}
                  </View>
                  <ActionButton secondary label={muted ? "Включить микрофон" : "Выключить микрофон"}
                    disabled={reconnecting} onPress={() => session.mute()} />
                  {Platform.OS === "android" && (
                    <ActionButton secondary label={speaker ? "Выключить громкую связь" : "Включить громкую связь"}
                      onPress={() => void session.speaker()} />
                  )}
                  <ActionButton danger label="Завершить звонок" onPress={leave} />
                  <ActionButton secondary label="Свернуть звонок" onPress={minimize} />
                </>
              )}
            </ScrollView>
          </SafeAreaView>
        </AccessibleModal>
      )}
    </CallContext.Provider>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  button: { minHeight: 48, minWidth: 48, justifyContent: "center", alignItems: "center", paddingHorizontal: spacing.xs },
  flex: { flex: 1 },
  minimized: { backgroundColor: colors.surfaceWarm, flexDirection: "row", alignItems: "center",
    paddingHorizontal: spacing.md, gap: spacing.sm, paddingBottom: spacing.xs },
  expand: { flex: 1, minHeight: 56, justifyContent: "center" },
  notice: { color: colors.textSecondary, fontSize: fontSize.sm },
  body: { padding: spacing.md, gap: spacing.md, flexGrow: 1, justifyContent: "center" },
  title: { color: colors.text, fontSize: fontSize.xl, fontWeight: "700", textAlign: "center" },
  name: { color: colors.textSecondary, fontSize: fontSize.lg, textAlign: "center" },
  person: { alignItems: "center", gap: spacing.md, marginVertical: spacing.lg },
  participant: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48 },
  avatar: { borderWidth: 3, borderColor: colors.surface, borderRadius: 22 },
  speaking: { borderColor: colors.success },
}));
