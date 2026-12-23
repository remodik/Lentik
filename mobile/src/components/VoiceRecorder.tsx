import React, { useEffect, useRef, useState } from "react";
import { Alert, AppState, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Audio } from "expo-av";
import * as FileSystem from "expo-file-system";
import { disposeUpload, type UploadFile } from "../api/attachments";
import { themedStyles, colors, fontSize, spacing } from "../theme";
import { ActionButton, familyScreenStyles as ui } from "./FamilyScreenControls";
import { useCallBusy } from "./CallProvider";

type Props = {
  onRecorded: (file: Required<UploadFile>) => void;
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
  compact?: boolean;
};

async function release(recording: Audio.Recording, save: boolean) {
  const uri = recording.getURI();
  try {
    await recording.stopAndUnloadAsync();
    if (!save || !uri) return;
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || !info.size) throw new Error();
    if (info.size > 10 * 1024 * 1024) {
      Alert.alert("Запись больше 10 МБ", "Пожалуйста, запишите более короткое сообщение.");
      return;
    }
    return { uri, name: "voice.m4a", type: "audio/mp4", size: info.size };
  } catch {
    if (save) Alert.alert("Не удалось сохранить запись", "Попробуйте записать сообщение ещё раз.");
  } finally {
    await Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
  }
}

export default function VoiceRecorder({ onRecorded, onBusyChange, disabled, compact }: Props) {
  const callBusy = useCallBusy();
  const [phase, setPhase] = useState<"idle" | "busy" | "recording">("idle");
  const [seconds, setSeconds] = useState(0);
  const current = useRef<Audio.Recording | null>(null);
  const active = useRef(false);
  const cancelled = useRef(false);
  const mounted = useRef(false);
  const report = useRef(onBusyChange);
  report.current = onBusyChange;

  function done() {
    active.current = false;
    if (mounted.current) {
      setPhase("idle");
      report.current?.(false);
    }
  }

  async function finish(save: boolean) {
    const recording = current.current;
    if (!recording) return;
    current.current = null;
    if (mounted.current) setPhase("busy");
    const file = await release(recording, save);
    const uri = recording.getURI();
    done();
    if (file && mounted.current && !cancelled.current) onRecorded(file);
    else if (uri) await disposeUpload({ uri });
  }

  useEffect(() => {
    mounted.current = true;
    const cancel = () => {
      cancelled.current = true;
      void finish(false);
    };
    const listener = AppState.addEventListener("change", state => {
      if (state === "background") cancel();
    });
    return () => {
      mounted.current = false;
      listener.remove();
      if (active.current) report.current?.(false);
      cancel();
    };
  }, []);

  useEffect(() => {
    if (callBusy && active.current) {
      cancelled.current = true;
      void finish(false);
    }
  }, [callBusy]);

  async function start() {
    if (active.current || disabled || callBusy) return;
    active.current = true;
    cancelled.current = false;
    setPhase("busy");
    report.current?.(true);
    setSeconds(0);
    try {
      const { granted } = await Audio.requestPermissionsAsync();
      if (cancelled.current) return done();
      if (!granted) {
        Alert.alert("Нет доступа к микрофону", "Разрешите Lentik использовать микрофон в настройках телефона.");
        return done();
      }
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY,
        status => {
          if (mounted.current && status.isRecording) setSeconds(Math.floor(status.durationMillis / 1000));
        },
      );
      current.current = recording;
      if (cancelled.current) return finish(false);
      setPhase("recording");
    } catch {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
      if (mounted.current) Alert.alert("Не удалось начать запись", "Проверьте доступ к микрофону и попробуйте ещё раз.");
      done();
    }
  }

  const recording = phase === "recording";
  const label = recording ? "Завершить запись" : phase === "busy" ? "Подождите…" : "Записать голос";
  const unavailable = callBusy || phase === "busy" || (!recording && disabled);
  const press = recording ? () => finish(true) : start;
  const cancel = () => finish(false);
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  if (!compact) {
    return (
      <View style={ui.field}>
        {recording && <Text style={ui.label}>Идёт запись · {duration}</Text>}
        <ActionButton label={label} secondary={!recording} disabled={unavailable} onPress={press} />
        {recording && <ActionButton label="Отменить запись" danger onPress={cancel} />}
      </View>
    );
  }
  return (
    <View style={styles.row}>
      {recording && (
        <TouchableOpacity style={styles.button} accessibilityLabel="Отменить запись" accessibilityRole="button" onPress={cancel}>
          <Ionicons name="trash-outline" size={23} color={colors.error} />
        </TouchableOpacity>
      )}
      {recording && <Text style={styles.time}>{duration}</Text>}
      <TouchableOpacity style={styles.button} accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ disabled: unavailable }} disabled={unavailable} onPress={press}>
        <Ionicons name={recording ? "stop-circle" : "mic-outline"} size={recording ? 30 : 24}
          color={recording ? colors.error : unavailable ? colors.textMuted : colors.primaryDark} />
      </TouchableOpacity>
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center" },
  time: { color: colors.error, fontSize: fontSize.sm, paddingHorizontal: spacing.xs, fontVariant: ["tabular-nums"] },
  button: { minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center" },
}));
