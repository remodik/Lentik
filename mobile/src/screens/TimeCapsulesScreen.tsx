import React, { useEffect, useRef, useState } from "react";
import { Alert, Animated, Easing, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import { Ionicons } from "@expo/vector-icons";
import client from "../api/client";
import { disposeUpload, pickDocuments, pickPhotos, type UploadFile } from "../api/attachments";
import type { MessageAttachment } from "../api/types";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import { useFamilyManagement } from "../hooks/useFamilyManagement";
import { useFamilyAction, useFamilyResource } from "../hooks/useFamilyResource";
import { ActionButton, EditModal, ScreenHeader, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import { dateLabel, FamilyDateTimeField, nextHour, timeLabel } from "../components/FamilyDateTimeField";
import { useReducedMotion } from "../components/AccessibleModal";
import AttachmentView from "../components/AttachmentView";
import FamilyResourceStatus from "../components/FamilyResourceStatus";
import VoiceRecorder from "../components/VoiceRecorder";
import { colors, motion, spacing } from "../theme";

type Capsule = {
  id: string; created_by: string | null; title: string; unlock_at: string; opened: boolean;
  total_entries: number; your_entries: number; contributors: number;
};
type Sealed = { id: string; created_at: string };
type Detail = Capsule & {
  your_sealed_entries: Sealed[];
  entries: (Sealed & { author_display_name: string | null; text: string; attachments: MessageAttachment[] })[];
};

function formatDate(value: string) {
  const date = new Date(value);
  return `${dateLabel.format(date)} в ${timeLabel.format(date)}`;
}

function useClock(until: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!until) return;
    setNow(Date.now());
    if (Date.now() >= until) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return now;
}

function ready(capsule: Capsule, now: number) {
  return capsule.opened || Date.parse(capsule.unlock_at) <= now;
}

function Summary({ capsule, now }: { capsule: Capsule; now: number }) {
  const seconds = Math.max(0, Math.ceil((Date.parse(capsule.unlock_at) - now) / 1000));
  const digits = (value: number) => String(Math.floor(value)).padStart(2, "0");
  const timer = `${digits(seconds / 3600 % 24)}:${digits(seconds / 60 % 60)}:${digits(seconds % 60)}`;
  return (
    <>
      <Text style={ui.text}>Открытие · {formatDate(capsule.unlock_at)}</Text>
      {!ready(capsule, now) && (
        <Text style={ui.label} accessibilityRole="timer">
          Осталось · {seconds >= 86400 && `${Math.floor(seconds / 86400)} дн. `}{timer}
        </Text>
      )}
      <Text style={ui.text}>Участники · {capsule.contributors}   Записи · {capsule.total_entries}</Text>
      {capsule.your_entries > 0 && <Text style={ui.text}>Из них ваших · {capsule.your_entries}</Text>}
    </>
  );
}

function NewCapsule({ path, close, reload }: { path: string; close: () => void; reload: () => void }) {
  const [title, setTitle] = useState("");
  const [unlock, setUnlock] = useState(nextHour);
  const [changed, setChanged] = useState(false);
  const { busy, run } = useFamilyAction(reload);
  function save() {
    if (unlock.getTime() <= Date.now()) return Alert.alert("Выберите дату и время в будущем");
    void run(() => client.post(path, { title: title.trim(), unlock_at: unlock.toISOString() }), close);
  }
  return (
    <EditModal title="Новая капсула" onClose={close} dirty={!!title.trim() || changed} busy={busy}>
      <View style={ui.field}>
        <Text style={ui.label}>Название</Text>
        <TextInput accessibilityLabel="Название капсулы" value={title} onChangeText={setTitle}
          editable={!busy} maxLength={200} style={ui.input} placeholder="Например, к юбилею" placeholderTextColor={colors.textMuted} />
      </View>
      <FamilyDateTimeField label="Когда открыть?" date={unlock} disabled={busy}
        onChange={date => { setUnlock(date); setChanged(true); }} />
      <Text style={ui.text}>До этого дня никто не сможет прочитать записи, даже их авторы.</Text>
      <ActionButton label="Создать капсулу" onPress={save} disabled={!title.trim() || busy} />
    </EditModal>
  );
}

function OpenedEntries({ capsule, animate }: { capsule: Detail; animate: boolean }) {
  const reduced = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(animate && !reduced ? 0.88 : 1));
  useEffect(() => {
    if (!animate || reduced) return;
    const animation = Animated.timing(scale, {
      toValue: 1, duration: motion.reveal, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    animation.start();
    return () => { animation.stop(); scale.setValue(1); };
  }, [animate, reduced, scale]);

  return (
    <>
      <Animated.View style={{ alignSelf: "center", transform: [{ scale }] }}>
        <Ionicons name="lock-open-outline" color={colors.success} size={40} />
      </Animated.View>
      <Text style={ui.title}>Капсула открыта</Text>
      {capsule.entries.length === 0 && <Text style={ui.text}>В капсуле нет записей.</Text>}
      {capsule.entries.map(entry => (
        <View key={entry.id} style={[ui.row, { gap: spacing.sm }]}>
          <Text style={ui.title}>{entry.author_display_name || "Участник семьи"}</Text>
          <Text style={ui.text}>{formatDate(entry.created_at)}</Text>
          {!!entry.text && <Text selectable style={ui.text}>{entry.text}</Text>}
          {entry.attachments.map(file => <AttachmentView key={file.url} attachment={file} />)}
        </View>
      ))}
    </>
  );
}

function confirmDelete(title: string, remove: () => void) {
  Alert.alert(title, "Восстановить записи и вложения не получится.", [
    { text: "Отмена", style: "cancel" }, { text: "Удалить", style: "destructive", onPress: remove },
  ]);
}

function CapsuleDetail({ path, revealInitially, viewed, markViewed, manage, close, refresh }: {
  path: string; revealInitially: boolean; viewed: boolean; markViewed: () => void;
  manage: boolean; close: () => void; refresh: () => void;
}) {
  const [reveal, setReveal] = useState(revealInitially);
  const animate = useRef(!viewed);
  const detail = useFamilyResource<Detail>(`${path}?include_entries=${reveal}`);
  const capsule = detail.data;
  const now = useClock(capsule && !capsule.opened ? Date.parse(capsule.unlock_at) : 0);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<UploadFile[]>([]);
  const uploads = useRef(files);
  uploads.current = files;
  const [recording, setRecording] = useState(false);
  const [picking, setPicking] = useState(false);
  const { busy, run } = useFamilyAction(() => { refresh(); detail.reload(); });
  const blocked = busy || recording || picking;
  const dirty = !!text.trim() || !!files.length || recording;
  const opened = reveal && capsule?.opened;
  const canReveal = !!capsule && ready(capsule, now);

  useEffect(() => {
    if (opened && !viewed) markViewed();
  }, [opened, viewed, markViewed]);
  useEffect(() => () => { uploads.current.forEach(file => void disposeUpload(file)); }, []);

  function add(filesToAdd: UploadFile[]) {
    if (files.length + filesToAdd.length > 8 || filesToAdd.some(file => (file.size ?? 0) > 50 * 1024 * 1024)) {
      filesToAdd.forEach(file => void disposeUpload(file));
      return Alert.alert("Проверьте вложения", "Можно добавить до 8 файлов, каждый до 50 МБ.");
    }
    setFiles(previous => previous.concat(filesToAdd));
  }

  async function pick(chooser: () => Promise<UploadFile[]>) {
    setPicking(true);
    try { add(await chooser()); }
    catch { Alert.alert("Не удалось выбрать вложение"); }
    finally { setPicking(false); }
  }

  function seal() {
    const body = new FormData();
    if (text.trim()) body.append("text", text.trim());
    files.forEach(({ uri, name, type }) => body.append("files", { uri, name, type } as unknown as Blob));
    void run(() => client.post(path + "/entries", body, {
      headers: { "Content-Type": "multipart/form-data" }, timeout: 120000,
    }), () => {
      files.forEach(file => void disposeUpload(file));
      setText("");
      setFiles([]);
      Alert.alert("Запись запечатана", "Семья увидит её только в день открытия капсулы.");
    });
  }

  return (
    <EditModal title="Капсула времени" onClose={close} dirty={dirty} busy={busy || picking}>
      <FamilyResourceStatus {...detail} />
      {capsule && (
        <>
          <Text style={ui.title}>{capsule.title}</Text>
          <Summary capsule={capsule} now={now} />
          {canReveal && dirty && (
            <View style={ui.row}>
              <Text style={ui.label}>Время для отправки прошло</Text>
              <Text style={ui.text}>Черновик остался на телефоне до закрытия окна. Вы можете скопировать текст.</Text>
              {!!text.trim() && <Text selectable style={ui.text}>{text}</Text>}
            </View>
          )}
          {opened ? <OpenedEntries capsule={capsule} animate={animate.current} /> : canReveal ? (
            <>
              {reveal && <Text style={ui.text}>Сервер пока не открыл капсулу. Попробуйте ещё раз через минуту.</Text>}
              <ActionButton label="Открыть капсулу" disabled={detail.loading}
                onPress={() => reveal ? detail.reload() : setReveal(true)} />
            </>
          ) : (
            <>
              <Text style={ui.text}>До открытия никто не увидит содержимое. После отправки запись можно только удалить.</Text>
              <View style={ui.field}>
                <Text style={ui.label}>Послание для семьи</Text>
                <TextInput style={[ui.input, ui.multiline]} accessibilityLabel="Послание для семьи" editable={!busy}
                  value={text} onChangeText={setText} maxLength={4000} multiline />
              </View>
              <View style={ui.choices}>
                <ActionButton secondary label="Добавить фото" onPress={() => pick(pickPhotos)} disabled={blocked || files.length >= 8} />
                <ActionButton secondary label="Выбрать файл" onPress={() => pick(pickDocuments)} disabled={blocked || files.length >= 8} />
              </View>
              <VoiceRecorder disabled={busy || picking || files.length >= 8} onRecorded={file => add([file])} onBusyChange={setRecording} />
              {files.map((file, index) => (
                <View key={index} style={ui.row}>
                  <Text style={ui.text}>{index + 1}. {file.name === "voice.m4a" ? "Голосовая запись" : file.name}</Text>
                  <ActionButton secondary label="Убрать" accessibilityLabel={`Убрать вложение ${index + 1}`} disabled={blocked}
                    onPress={() => { void disposeUpload(file); setFiles(files.filter((_, n) => n !== index)); }} />
                </View>
              ))}
              <ActionButton label={busy ? "Подождите…" : "Запечатать запись"} onPress={seal} disabled={blocked || !dirty} />
              {capsule.your_sealed_entries.length > 0 && <Text style={ui.title}>Ваши запечатанные записи</Text>}
              {capsule.your_sealed_entries.map(entry => (
                <View key={entry.id} style={ui.row}>
                  <Text style={ui.text}>{formatDate(entry.created_at)}</Text>
                  <ActionButton danger label="Удалить запись" disabled={blocked}
                    onPress={() => confirmDelete("Удалить запись?", () => run(() => client.delete(`${path}/entries/${entry.id}`)))} />
                </View>
              ))}
            </>
          )}
          {manage && <ActionButton danger label="Удалить капсулу" disabled={blocked}
            onPress={() => confirmDelete("Удалить капсулу со всеми записями?", () => run(() => client.delete(path), close))} />}
        </>
      )}
    </EditModal>
  );
}

function CapsuleList({ id, me }: { id: string; me: string }) {
  const path = `/families/${id}/capsules`;
  const state = useFamilyResource<Capsule[]>(path);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<{ row: Capsule; reveal: boolean }>();
  const [viewed, setViewed] = useState<string[]>([]);
  const canManage = useFamilyManagement("family");
  const now = useClock(state.data?.reduce((latest, item) =>
    item.opened ? latest : Math.max(latest, Date.parse(item.unlock_at)), 0) ?? 0);
  const key = `capsules.${id}.${me}`;

  useEffect(() => {
    void SecureStore.getItemAsync(key).then(raw => {
      const ids: unknown = raw && JSON.parse(raw);
      if (Array.isArray(ids)) setViewed(current => Array.from(new Set([...current, ...ids])));
    }).catch(() => {});
  }, [key]);

  function markViewed(capsuleId: string) {
    // Здесь только отметки о просмотре. Содержимое открытых капсул не сохраняем.
    const next = viewed.concat(capsuleId).slice(-45);
    setViewed(next);
    void SecureStore.setItemAsync(key, JSON.stringify(next)).catch(() => {});
  }

  return (
    <ScrollView contentContainerStyle={ui.list}
      refreshControl={<RefreshControl refreshing={!!state.data && state.loading} onRefresh={state.reload} />}>
      <Text style={ui.text}>Оставьте семье письмо, фото или голосовую запись. Все смогут открыть их в выбранный день.</Text>
      <ActionButton label="Создать капсулу" onPress={() => setCreating(true)} />
      <FamilyResourceStatus {...state} />
      {state.data?.map(row => {
        const reveal = ready(row, now);
        const seen = row.opened && viewed.includes(row.id);
        return (
          <View key={row.id} style={[ui.row, { gap: spacing.sm }]}>
            <Text style={ui.title}>{row.title}</Text>
            <Summary capsule={row} now={now} />
            <ActionButton label={seen ? "Посмотреть записи" : reveal ? "Открыть капсулу" : "Записи и вложения"}
              secondary={!reveal || seen} onPress={() => setSelected({ row, reveal })} />
          </View>
        );
      })}
      {creating && <NewCapsule path={path} close={() => setCreating(false)} reload={state.reload} />}
      {selected && (
        <CapsuleDetail path={`${path}/${selected.row.id}`} revealInitially={selected.reveal}
          viewed={viewed.includes(selected.row.id)} markViewed={() => markViewed(selected.row.id)}
          manage={canManage || selected.row.created_by === me} refresh={state.reload}
          close={() => { setSelected(undefined); state.reload(); }} />
      )}
    </ScrollView>
  );
}

export default function TimeCapsulesScreen() {
  const navigation = useNavigation();
  const { currentFamily } = useFamily();
  const { user } = useAuth();
  const id = currentFamily?.family_id;
  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Капсулы времени" onClose={navigation.goBack} />
      {id && user && <CapsuleList key={id + user.id} id={id} me={user.id} />}
    </SafeAreaView>
  );
}
