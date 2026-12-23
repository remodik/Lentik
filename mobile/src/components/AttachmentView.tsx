import React, { useEffect, useRef, useState } from "react";
import { Alert, Image, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Audio, ResizeMode, Video } from "expo-av";
import * as FileSystem from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { MessageAttachment } from "../api/types";
import { attachmentUrl } from "../api/attachments";
import { useAuth } from "../context/AuthContext";
import { themedStyles, colors, fontSize, radius, spacing } from "../theme";
import AccessibleModal from "./AccessibleModal";
import { ActionButton, ScreenHeader, familyScreenStyles as ui } from "./FamilyScreenControls";

type Source = { uri: string; headers?: { Authorization: string } };

export function AudioButton({ source }: { source: Source }) {
  const sound = useRef<Audio.Sound>();
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [seconds, setSeconds] = useState(0);

  useEffect(() => () => {
    const player = sound.current;
    sound.current = undefined;
    if (player) void player.unloadAsync().catch(() => {});
  }, []);

  async function toggle() {
    const player = sound.current ?? new Audio.Sound();
    try {
      if (!sound.current) {
        setLoading(true);
        sound.current = player;
        player.setOnPlaybackStatusUpdate(status => {
          if (sound.current !== player || !status.isLoaded) return;
          setPlaying(status.isPlaying);
          setSeconds(status.didJustFinish ? 0 : Math.floor(status.positionMillis / 1000));
        });
        await player.loadAsync(source);
        if (sound.current !== player) return void player.unloadAsync().catch(() => {});
      }
      if (playing) await player.pauseAsync();
      else if (seconds === 0) await player.replayAsync();
      else await player.playAsync();
    } catch {
      if (sound.current !== player) return;
      sound.current = undefined;
      void player.unloadAsync().catch(() => {});
      setPlaying(false);
      Alert.alert("Не удалось воспроизвести", "Попробуйте сохранить запись и открыть её в другом приложении.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <TouchableOpacity style={styles.link} onPress={toggle} disabled={loading} accessibilityRole="button">
      <Ionicons name={playing ? "pause-circle" : "play-circle"} color={colors.primaryDark} size={30} />
      <Text style={styles.text}>
        {loading ? "Загрузка…" : playing ? "Пауза" : seconds ? "Продолжить" : "Слушать"}
        {seconds > 0 && ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}
      </Text>
    </TouchableOpacity>
  );
}

export default function AttachmentView({ attachment, full }: { attachment: MessageAttachment; full?: boolean }) {
  const { token } = useAuth();
  const uri = attachmentUrl(attachment.url);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { kind, file_name: name, content_type: mime } = attachment;
  const audio = kind === "voice" || mime?.startsWith("audio/");
  if (!uri || !token) return <Text style={ui.error}>Вложение недоступно</Text>;
  const source = { uri, headers: { Authorization: "Bearer " + token } };

  async function share() {
    if (busy) return;
    setBusy(true);
    let directory = "";
    try {
      if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) throw new Error();
      const safeName = name.replace(/[^a-zA-Zа-яА-ЯёЁ0-9_. -]/g, "_").slice(-96).replace(/^\.+/, "") || "file";
      directory = FileSystem.cacheDirectory + "lentik-" + Date.now() + "/";
      await FileSystem.makeDirectoryAsync(directory);
      const file = await FileSystem.downloadAsync(source.uri, directory + safeName, { headers: source.headers });
      if (file.status !== 200) throw new Error();
      await Sharing.shareAsync(file.uri, { mimeType: mime || undefined, dialogTitle: "Сохранить или открыть файл" });
      // Android возвращает управление сразу после выбора приложения, ещё до чтения файла.
      const saved = directory;
      setTimeout(() => { void FileSystem.deleteAsync(saved, { idempotent: true }).catch(() => {}); }, 300000);
    } catch {
      if (directory) void FileSystem.deleteAsync(directory, { idempotent: true }).catch(() => {});
      Alert.alert("Не удалось открыть файл", "Проверьте интернет и повторите попытку.");
    } finally {
      setBusy(false);
    }
  }

  const shareLabel = busy ? "Загрузка…" : "Сохранить или открыть";
  const media = kind === "image" || kind === "video";
  const viewer = (
    <>
      {failed ? <Text style={ui.error}>Не удалось показать файл</Text> : kind === "image" ? (
        <Image source={source} accessibilityLabel={name} resizeMode="contain" style={styles.media} onError={() => setFailed(true)} />
      ) : (
        <Video source={source} resizeMode={ResizeMode.CONTAIN} style={styles.media}
          useNativeControls shouldPlay onError={() => setFailed(true)} />
      )}
      <ActionButton label={shareLabel} onPress={share} disabled={busy} />
    </>
  );
  if (full && media) return viewer;
  return (
    <View style={styles.card}>
      {media && !failed ? (
        <TouchableOpacity accessibilityRole="button" onPress={() => setPreview(true)}
          accessibilityLabel={kind === "image" ? "Увеличить фото" : "Смотреть видео"}>
          {kind === "image" ? (
            <Image source={source} resizeMode="cover" style={styles.thumbnail} onError={() => setFailed(true)} />
          ) : (
            <View style={styles.link}>
              <Ionicons name="videocam-outline" size={24} color={colors.primaryDark} />
              <Text style={styles.text}>Смотреть видео</Text>
            </View>
          )}
        </TouchableOpacity>
      ) : audio ? <AudioButton key={uri} source={source} /> : !full && <Text style={styles.text}>{name}</Text>}
      <TouchableOpacity style={styles.link} accessibilityLabel={shareLabel + " · " + name}
        accessibilityRole="button" disabled={busy} onPress={share}>
        <Ionicons name="share-outline" size={22} color={colors.primaryDark} />
        <Text style={styles.text}>{shareLabel}</Text>
      </TouchableOpacity>
      {preview && (
        <AccessibleModal animationType="fade" onRequestClose={() => setPreview(false)}>
          <SafeAreaView style={ui.safe}>
            <ScreenHeader title={kind === "image" ? "Фотография" : "Видео"} onClose={() => setPreview(false)} />
            {viewer}
          </SafeAreaView>
        </AccessibleModal>
      )}
    </View>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  card: { borderRadius: radius.md, backgroundColor: colors.surface, overflow: "hidden", maxWidth: "100%" },
  media: { flex: 1 },
  thumbnail: { width: 220, maxWidth: "100%", height: 154 },
  link: { minHeight: 44, padding: spacing.sm, alignItems: "center", flexDirection: "row", gap: spacing.sm },
  text: { fontSize: fontSize.sm, color: colors.primaryDark, flexShrink: 1 },
}));
