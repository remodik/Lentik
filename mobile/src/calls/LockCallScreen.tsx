import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, DeviceEventEmitter, NativeModules, PermissionsAndroid, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ActionButton, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import { LiveFamilySocket, useFamilyEvent, useFamilySocket } from "../hooks/useFamilyEvent";
import { colors, fontSize, spacing, themedStyles } from "../theme";
import { CallSession, initialCallState, noConnection, type Room } from "./CallSession";
import CallTimer from "./CallTimer";
import { checkInvitation, declineCall, parseNotice, type Invitation, type Notice } from "./invitation";
import { useTalk } from "./useTalk";
import { callTimeout } from "./callTimeout";

const bridge = NativeModules.LentikCalls;
const ended = "Звонок завершён";

export default function LockCallScreen({ invitation, answer }: { invitation?: string; answer?: boolean }) {
  const notice = useMemo(() => parseNotice(invitation), [invitation]);
  const [verified, setVerified] = useState<Invitation>();
  const [callerLeft, setCallerLeft] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [micReady, setMicReady] = useState(false);
  const [accepted, setAccepted] = useState(!!answer);
  const close = useCallback(() => {
    if (notice) bridge.closeScreen(notice.callId);
  }, [notice]);

  useEffect(() => {
    if (!notice) return;
    let live = true;
    const { callId } = notice;
    const listener = DeviceEventEmitter.addListener("LentikAnswer", id => {
      if (id === callId) setAccepted(true);
    });
    // Кнопку в уведомлении могли нажать, пока запускался JavaScript.
    void bridge.answered(callId).then((value: boolean) => { if (live && value) setAccepted(true); });
    void checkInvitation(notice).then(data => {
      if (!live) return;
      if (data) setVerified(data);
      else setFailure(ended);
    }).catch(error => {
      if (live) setFailure(error.response ? ended : noConnection);
    });
    return () => { live = false; listener.remove(); };
  }, [notice]);

  useEffect(() => {
    if (!accepted || !verified) return;
    let live = true;
    // При первом запросе Android временно переводит экран в фон. Подключаем
    // разговор после системного диалога, чтобы не принять это за уход со звонка.
    const permission = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
    void PermissionsAndroid.check(permission).then(async granted => {
      if (!live) return;
      if (!granted) granted = await PermissionsAndroid.request(permission) === PermissionsAndroid.RESULTS.GRANTED;
      if (!live) return;
      if (!granted) setFailure("Для ответа разрешите микрофон в настройках Лентик.");
      else if (verified.expiresAt <= Date.now()) setFailure(ended);
      else setMicReady(true);
    }).catch(() => { if (live) setFailure("Не удалось получить доступ к микрофону."); });
    return () => { live = false; };
  }, [accepted, verified]);

  useEffect(() => {
    if (!failure || !notice) return;
    bridge.dismiss(notice.callId);
    if (AppState.currentState === "background") return close();
    return callTimeout(close, 3500);
  }, [failure, close, notice]);

  if (!notice || !invitation) return null;
  const accept = async () => {
    if (await bridge.answer(notice.callId)) setAccepted(true);
    else close();
  };
  const reject = () => {
    close();
    void declineCall({ invitation });
  };
  return (
    <SafeAreaProvider>
      <SafeAreaView style={ui.safe}>
        <ScrollView contentContainerStyle={styles.body}>
          {failure ? (
            <>
              <Text style={styles.title} accessibilityRole="alert">{failure}</Text>
              <ActionButton label="Закрыть" onPress={close} />
            </>
          ) : (
            <>
              <View style={styles.contact}>
                <Ionicons name="call" color={colors.success} size={48} />
                <Text style={styles.title} accessibilityRole="header">{callerLeft ? verified?.chatName : verified?.callerName || "Лентик"}</Text>
                {!callerLeft && !!verified?.chatName && verified.chatName !== verified.callerName &&
                  <Text style={styles.detail}>{verified.chatName}</Text>}
              </View>
              {!accepted ? (
                <>
                  <Text style={styles.detail}>Входящий звонок</Text>
                  <ActionButton label="Ответить" onPress={() => void accept()} />
                  <ActionButton danger label="Отклонить" onPress={reject} />
                </>
              ) : !verified || !micReady ? (
                <>
                  <Text style={styles.detail}>Подключаемся…</Text>
                  <ActionButton danger label="Отменить" onPress={reject} />
                </>
              ) : (
                <LiveFamilySocket familyId={verified.familyId} userId={verified.userId} logout={close} clearFamily={close}>
                  <Conversation onCallerLeft={setCallerLeft} call={verified} notice={notice} finish={setFailure} close={close} />
                </LiveFamilySocket>
              )}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Conversation({ call, notice, finish, close, onCallerLeft }: {
  onCallerLeft: (left: boolean) => void;
  call: Invitation; notice: Notice; finish: (error: string) => void; close: () => void;
}) {
  const { send } = useFamilySocket();
  const [state, setState] = useState(initialCallState);
  const session = useMemo(() => new CallSession(call.userId, send, setState), [call.userId, send]);
  const requested = useRef(false);
  const { active, joining, error, muted, speaker, reconnecting } = state;
  const warning = useTalk(session, active, true);

  useFamilyEvent(event => {
    if (event.type === "call:active_list" && !requested.current) {
      const room: Room | undefined = event.calls.find((item: Room) => item.call_id === call.callId);
      if (!room || room.chat_id !== call.chatId || !room.participants.some(p => p.user_id === call.callerId)
          || room.participants.some(p => p.user_id === call.userId)
          || Date.now() >= Math.min(call.expiresAt, notice.expiresAt)) return finish(ended);
      requested.current = true;
      // Только вход в существующий звонок. Сервер повторно проверит приглашение после разрешения микрофона.
      void session.enter(call.chatId, call.chatName, call.callId, true);
      return;
    }
    if (event.call_id && event.call_id !== call.callId) return;
    if (event.type === "call:declined" && !active) return finish(ended);
    session.receive(event);
  });

  useEffect(() => {
    if (active) onCallerLeft(!active.participants.some(person => person.user_id === call.callerId));
  }, [active, call, onCallerLeft]);
  useEffect(() => {
    if (active && !warning) return;
    const cancel = (status: string) => {
      if (status === "background") { session.leave(); close(); }
    };
    const listener = AppState.addEventListener("change", cancel);
    if (AppState.currentState) cancel(AppState.currentState);
    return () => listener.remove();
  }, [active, warning, session, close]);
  useEffect(() => () => session.leave(), [session]);
  useEffect(() => {
    if (active) return;
    if (error || (requested.current && !joining)) {
      finish(error || ended);
      return;
    }
    return callTimeout(() => finish(noConnection),
      Math.max(0, Math.min(15000, Math.min(notice.expiresAt, call.expiresAt) - Date.now())));
  }, [active, joining, error, finish, notice, call]);

  return (
    <>
      {active && !reconnecting && active.participants.length > 1 && state.audioConnected ? (
        <>
          <CallTimer startedAt={active.started_at} />
          {active.participants.length > 2 && (
            <Text style={styles.detail} accessibilityLiveRegion="polite">Всего участников — {active.participants.length}</Text>
          )}
        </>
      ) : (
        <Text style={styles.detail} accessibilityLiveRegion="polite">
          {!active ? "Подключаемся…" : reconnecting ? "Восстанавливаем связь…" :
            active.participants.length === 1 ? "Вы одни в звонке" : "Соединяем звук…"}
        </Text>
      )}
      {!!warning && <Text style={ui.text}>{warning}</Text>}
      {!!error && <Text style={ui.error}>{error}</Text>}
      {!!active && (
        <>
          <ActionButton secondary label={muted ? "Включить микрофон" : "Выключить микрофон"}
            disabled={reconnecting} onPress={() => session.mute()} />
          <ActionButton secondary label={speaker ? "Выключить громкую связь" : "Включить громкую связь"}
            onPress={() => void session.speaker()} />
        </>
      )}
      <ActionButton danger label={active ? "Завершить звонок" : "Отменить"} onPress={() => { session.leave(); close(); }} />
    </>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  body: { padding: spacing.lg, gap: spacing.md, flexGrow: 1, justifyContent: "center" },
  contact: { alignItems: "center", gap: spacing.sm, paddingBottom: spacing.lg },
  title: { color: colors.text, fontSize: fontSize["2xl"], textAlign: "center", fontWeight: "700" },
  detail: { color: colors.textSecondary, fontSize: fontSize.lg, textAlign: "center" },
}));
