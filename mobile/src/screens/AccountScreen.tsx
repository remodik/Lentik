import React, { useEffect, useRef, useState } from "react";
import { Alert, AppState, Linking, NativeModules, PermissionsAndroid, Platform, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { useNavigation } from "@react-navigation/native";
import client from "../api/client";
import { updateProfile } from "../api/me";
import { birthdayToISO, isValidPin } from "../api/authFields";
import type { Me } from "../api/types";
import { useAuth } from "../context/AuthContext";
import { startPushRegistration } from "../push";
import UserAvatar from "../components/UserAvatar";
import { ActionButton, Choice, EditModal, ScreenHeader, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import { CodeImage, CopyButton, Field, confirmChange, useSave } from "../components/SettingsFields";
import * as SecureStore from "expo-secure-store";
import { applyAppearance, appearanceKey, readAppearance, spacing, themeNames, type ThemeId } from "../theme";

type EditorProps = { user: Me; close: () => void };
type Setup = { secret: string; otpauth_uri: string };
type CallPermissions = { notifications: boolean; microphone: boolean; fullScreen: boolean };
type CallSettings = {
  status(): Promise<CallPermissions>;
  openSettings(type: keyof CallPermissions): Promise<void>;
};
const callSettings: CallSettings | undefined = Platform.OS === "android" ? NativeModules?.LentikCalls : undefined;

export default function AccountScreen() {
  const navigation = useNavigation();
  const { user, setUser } = useAuth();
  const [form, setForm] = useState<"profile" | "display" | "pin" | "factor">();
  const [callsOpen, setCallsOpen] = useState(false);
  const { busy, save } = useSave();
  if (!user) return null;
  const close = () => setForm(undefined);

  function choosePhoto() {
    void save(async () => {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.85, allowsEditing: true, aspect: [1, 1],
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if ((asset.fileSize ?? 0) > 5 * 1024 * 1024) return Alert.alert("Выберите фото до 5 МБ");
      const ext = asset.uri.split(".").pop()?.toLowerCase();
      const type = ext === "jpg" || ext === "jpeg" ? "image/jpeg" :
        ext === "png" || ext === "webp" ? "image/" + ext : asset.mimeType || "image/jpeg";
      if (!["image/png", "image/jpeg", "image/webp"].includes(type)) {
        return Alert.alert("Выберите фото в формате JPG, PNG или WebP");
      }
      const body = new FormData();
      body.append("file", { uri: asset.uri, name: "avatar." + type.slice(6), type } as unknown as Blob);
      const { data } = await client.post<Me>("/me/avatar", body, { headers: { "Content-Type": "multipart/form-data" } });
      setUser(current => current?.id === data.id ? data : current);
    }, "Не удалось загрузить фото. Выберите JPG, PNG или WebP до 5 МБ.");
  }

  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Мой профиль" onClose={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={[ui.list, { gap: spacing.md }]}>
        <View style={[ui.row, { alignItems: "center", gap: spacing.sm }]}>
          <UserAvatar name={user.display_name} url={user.avatar_url} size={88} />
          <Text style={ui.title}>{user.display_name}</Text>
          <Text style={ui.text}>@{user.username}</Text>
          {!!user.bio && <Text style={ui.text}>{user.bio}</Text>}
          <ActionButton label={busy ? "Подождите…" : "Выбрать фото"} onPress={choosePhoto} secondary disabled={busy} />
        </View>
        <ActionButton label="Изменить профиль" onPress={() => setForm("profile")} disabled={busy} />
        <ActionButton label="Вид приложения и размер текста" secondary onPress={() => setForm("display")} disabled={busy} />
        {callSettings && <View style={ui.field}>
          <ActionButton label="Входящие звонки" secondary expanded={callsOpen} disabled={busy}
            onPress={() => setCallsOpen(!callsOpen)} />
          {callsOpen && <IncomingCalls key={user.id} userId={user.id} settings={callSettings} />}
        </View>}
        {user.ui_mode === "expert" && <CopyButton label="Скопировать мой ID" value={user.id} />}
        <Text style={ui.title} accessibilityRole="header">Безопасность</Text>
        <ActionButton secondary label="Сменить PIN-код" onPress={() => setForm("pin")} disabled={busy} />
        <View style={[ui.row, { gap: spacing.sm }]}>
          <Text style={ui.label}>Вход с дополнительным кодом</Text>
          <Text style={ui.text}>{user.two_factor_enabled
            ? "Защита включена. При входе нужен PIN-код и одноразовый код."
            : "После PIN-кода понадобится ещё и код из приложения для подтверждения входа."}</Text>
          <ActionButton secondary label={user.two_factor_enabled ? "Отключить защиту" : "Настроить защиту"}
            onPress={() => setForm("factor")} disabled={busy} />
        </View>
      </ScrollView>
      {form === "profile" && <ProfileEditor user={user} close={close} />}
      {form === "display" && <DisplayEditor user={user} close={close} />}
      {form === "pin" && <PinEditor close={close} />}
      {form === "factor" && <SecondFactor user={user} close={close} />}
    </SafeAreaView>
  );
}

function IncomingCalls({ userId, settings }: { userId: string; settings: CallSettings }) {
  const [status, setStatus] = useState<CallPermissions>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [manualMic, setManualMic] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const notifications = useRef<boolean>();
  useEffect(() => {
    let active = true;
    let latest = 0;
    async function check() {
      const request = ++latest;
      try {
        const next = await settings.status();
        if (!active || latest !== request) return;
        if (notifications.current === false && next.notifications) startPushRegistration(userId);
        notifications.current = next.notifications;
        setStatus(next);
        setFailed(false);
      } catch {
        if (active && latest === request) setFailed(true);
      }
    }
    void check();
    const listener = AppState.addEventListener("change", state => {
      if (state === "active") void check();
    });
    return () => { active = false; listener.remove(); };
  }, [userId, settings, refresh]);

  async function allow(type: keyof CallPermissions) {
    if (busy) return;
    setBusy(true);
    try {
      if (type === "microphone" && !manualMic) {
        const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
        setManualMic(result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);
        setRefresh(value => value + 1);
      } else {
        await settings.openSettings(type);
      }
    } catch {
      Alert.alert("Не удалось открыть настройки", "В настройках телефона выберите «Приложения», затем Lentik.");
    } finally { setBusy(false); }
  }

  if (failed) return <View style={ui.row}>
    <Text style={ui.error} accessibilityRole="alert">Не удалось проверить разрешения телефона.</Text>
    <ActionButton label="Проверить ещё раз" secondary onPress={() => setRefresh(value => value + 1)} />
  </View>;
  if (!status) return <Text style={ui.text}>Проверяем разрешения…</Text>;
  const next = !status.notifications ? "notifications" : !status.microphone ? "microphone" : !status.fullScreen ? "fullScreen" : null;
  const steps = {
    notifications: ["Включить уведомления", "Чтобы видеть звонки при закрытом приложении, включите уведомления Lentik."],
    microphone: manualMic
      ? ["Открыть настройки", "В разделе «Разрешения» выберите «Микрофон» и разрешите доступ во время использования."]
      : ["Разрешить микрофон", "Микрофон нужен, чтобы собеседник слышал вас после ответа."],
    fullScreen: ["Настроить экран звонка", "Разрешите Lentik показывать звонок на весь экран, чтобы ответить без разблокировки телефона."],
  };
  return <View style={[ui.row, { gap: spacing.sm }]}>
    <Text style={ui.text} accessibilityLiveRegion="polite">
      {next ? steps[next][1] : "Все разрешения для звонков включены. На экране блокировки можно нажать «Ответить»."}
    </Text>
    {next && <ActionButton label={steps[next][0]} disabled={busy} onPress={() => allow(next)} />}
  </View>;
}

function ProfileEditor({ user, close }: EditorProps) {
  const { setUser } = useAuth();
  const { save, busy } = useSave();
  const [name, setName] = useState(user.display_name);
  const [username, setUsername] = useState(user.username);
  const [bio, setBio] = useState(user.bio ?? "");
  const [taken, setTaken] = useState<string[]>();
  const login = username.trim();
  useEffect(() => {
    setTaken(undefined);
    if (login === user.username || login.length < 2) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      void client.get<{ available: boolean; suggestions: string[] }>("/auth/check-username", { params: { username: login }, signal })
        .then(({ data }) => { if (!signal.aborted && !data.available) setTaken(data.suggestions || []); })
        .catch(() => { /* При сохранении сервер проверит логин повторно. */ });
    }, 500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [login, user.username]);
  const [birthday, setBirthday] = useState("");
  const dirty = name !== user.display_name || username !== user.username || bio !== (user.bio ?? "") ||
    !!birthday;

  function submit() {
    const date = birthdayToISO(birthday);
    if (birthday && !date) return Alert.alert("Проверьте дату рождения", "Введите день, месяц и год, например 25041960.");
    const update = () => save(async () => {
      const { data } = await updateProfile({
        display_name: name.trim(), username: login, bio: bio.trim(),
        ...(date ? { birthday: date } : {}),
      });
      setUser(current => current?.id === user.id ? data : current);
      close();
    });
    if (date) {
      confirmChange("Сохранить дату рождения?", date.split("-").reverse().join(".") + ". Изменить дату позже нельзя.", "Сохранить", update);
    } else {
      void update();
    }
  }

  return (
    <EditModal title="Изменить профиль" onClose={close} dirty={dirty} busy={busy}>
      <Field label="Как вас видят родные" value={name} onChangeText={setName} maxLength={64} />
      <Field label="Логин для входа" hint="Не менее двух символов. При входе важны заглавные буквы." value={username}
        onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} maxLength={64} />
      {taken && (
        <View style={ui.field}>
          <Text style={ui.error} accessibilityRole="alert">Этот логин уже занят. Выберите другой.</Text>
          {taken.map(suggestion => <ActionButton key={suggestion} label={suggestion} secondary onPress={() => setUsername(suggestion)} />)}
        </View>
      )}
      <Field label="О себе" value={bio} onChangeText={setBio} multiline maxLength={300} />
      {user.birthday ? <Text style={ui.text}>Дата рождения · {user.birthday.split("-").reverse().join(".")}</Text> :
        <Field label="Дата рождения" hint="Указать дату можно один раз" value={birthday} onChangeText={setBirthday}
          placeholder="ДДММГГГГ" keyboardType="number-pad" maxLength={10} />}
      <ActionButton label="Сохранить" onPress={submit} disabled={busy || !dirty || !name.trim() || !!taken || login.length < 2} />
    </EditModal>
  );
}

function DisplayEditor({ user, close }: EditorProps) {
  const { setUser } = useAuth();
  const { save, busy } = useSave();
  const [mode, setMode] = useState(user.ui_mode);
  const [appearance, setAppearance] = useState(readAppearance);
  const localChanges = appearance.theme !== readAppearance().theme || appearance.large !== readAppearance().large;
  const dirty = mode !== user.ui_mode || localChanges;
  const android = Platform.OS === "android";

  function submit() {
    void save(async () => {
      if (localChanges) {
        await SecureStore.setItemAsync(appearanceKey, JSON.stringify(appearance));
        applyAppearance(appearance);
      }
      if (mode !== user.ui_mode) {
        const { data } = await updateProfile({ ui_mode: mode });
        setUser(current => current?.id === user.id ? data : current);
      }
      close();
    });
  }

  return (
    <EditModal title="Вид приложения" onClose={close} busy={busy} dirty={dirty}>
      <Text style={ui.title}>Тема на этом телефоне</Text>
      <View style={ui.choices}>
        {(Object.keys(themeNames) as ThemeId[]).map(id => <Choice key={id} label={themeNames[id]}
          selected={id === appearance.theme} disabled={busy} onPress={() => setAppearance({ ...appearance, theme: id })} />)}
      </View>
      <Text style={ui.title}>Размер текста</Text>
      <View style={ui.choices}>
        <Choice label="Обычный" selected={!appearance.large} disabled={busy}
          onPress={() => setAppearance({ ...appearance, large: false })} />
        <Choice label="Крупный" selected={appearance.large} disabled={busy}
          onPress={() => setAppearance({ ...appearance, large: true })} />
      </View>
      <Text style={ui.text}>{android
        ? "Текст в Lentik меняется вместе с размером шрифта в настройках экрана телефона."
        : "Чтобы увеличить текст, откройте настройки устройства, затем «Экран и яркость» и «Размер текста»."}</Text>
      {android && <ActionButton secondary label="Настройки экрана телефона"
        onPress={() => void Linking.sendIntent("android.settings.DISPLAY_SETTINGS").catch(() =>
          Alert.alert("Откройте настройки телефона", "В разделе «Экран» выберите «Размер шрифта»."))} />}
      <Text style={ui.title}>Режим Lentik</Text>
      <Text style={ui.text}>Выбор действует в приложении и на сайте. Права участников останутся прежними.</Text>
      {([
        ["simple", "Обычный", "Сложные настройки семьи свёрнуты."],
        ["advanced", "Продвинутый", "Сразу видны дополнительные настройки семьи и роли в карточках участников."],
        ["expert", "Эксперт", "Добавляются идентификаторы участников, семьи и действий в журнале."],
      ] as const).map(([id, label, description]) => (
        <View key={id} style={ui.field}>
          <Choice label={label} selected={mode === id} onPress={() => setMode(id)} disabled={busy} />
          <Text style={ui.text}>{description}</Text>
        </View>
      ))}
      <ActionButton label="Сохранить" onPress={submit} disabled={!dirty || busy} />
    </EditModal>
  );
}

function PinField({ label, value, set }: { label: string; value: string; set: (value: string) => void }) {
  return <Field label={label} keyboardType="number-pad" secureTextEntry autoCorrect={false} maxLength={8}
    value={value} onChangeText={set} />;
}

function PinEditor({ close }: Pick<EditorProps, "close">) {
  const { logout } = useAuth();
  const { save, busy } = useSave();
  const [current, setCurrent] = useState("");
  const [pin, setPin] = useState("");
  const [repeat, setRepeat] = useState("");
  const submit = () => save(async () => {
    await client.patch("/me/pin", { current_pin: current, new_pin: pin });
    // API обновляет только cookie. Старый мобильный токен после смены PIN уже отозван.
    await logout();
    Alert.alert("PIN-код изменён", "Войдите с новым PIN-кодом.");
  });
  return (
    <EditModal title="Сменить PIN-код" onClose={close} busy={busy}>
      <Text style={ui.text}>После смены PIN-кода нужно будет снова войти на всех устройствах.</Text>
      <PinField label="Текущий PIN-код" value={current} set={setCurrent} />
      <PinField label="Новый PIN-код от 4 до 8 цифр" value={pin} set={setPin} />
      <PinField label="Повторите новый PIN-код" value={repeat} set={setRepeat} />
      {repeat.length >= pin.length && !!repeat && repeat !== pin && <Text style={ui.error}>PIN-коды не совпадают</Text>}
      <ActionButton label="Сменить PIN-код и выйти" onPress={submit}
        disabled={busy || !isValidPin(current) || !isValidPin(pin) || repeat !== pin} />
    </EditModal>
  );
}

function SecondFactor({ user, close }: EditorProps) {
  const { setUser } = useAuth();
  const { save, busy } = useSave();
  const [setup, setSetup] = useState<Setup>();
  const [backup, setBackup] = useState<string[]>([]);
  const [current, setCurrent] = useState("");
  const [code, setCode] = useState("");
  const enabled = !!user.two_factor_enabled;

  function start() {
    void save(async () => {
      const { data } = await client.post<Setup>("/auth/2fa/setup");
      setSetup(data);
    });
  }

  function submit() {
    const update = () => save(async () => {
      const body = { current_pin: current, code: code.trim() };
      if (enabled) {
        await client.post("/auth/2fa/disable", body);
        close();
      } else {
        const { data } = await client.post<{ backup_codes: string[] }>("/auth/2fa/confirm", body);
        setBackup(data.backup_codes);
        setSetup(undefined);
        setCurrent("");
        setCode("");
      }
      setUser(previous => previous?.id === user.id ? { ...previous, two_factor_enabled: !enabled } : previous);
    });
    if (enabled) {
      confirmChange("Отключить защиту?", "Для входа останется только PIN-код. Резервные коды перестанут работать.", "Отключить", update);
    } else {
      void update();
    }
  }

  if (backup.length) {
    return (
      <EditModal title="Резервные коды" onClose={() => confirmChange("Коды сохранены?", "После закрытия повторно посмотреть коды нельзя.", "Закрыть", close)}>
        <Text style={ui.title}>Защита включена</Text>
        <Text style={ui.text}>Сохраните коды в надёжном месте. Если приложение с кодами недоступно, войдите с одним из этих кодов. Каждый действует один раз.</Text>
        <Text selectable style={[ui.title, { textAlign: "center" }]}>{backup.join("\n")}</Text>
        <CopyButton label="Скопировать коды" value={backup.join("\n")} />
        <ActionButton label="Коды сохранены" onPress={close} />
      </EditModal>
    );
  }
  return (
    <EditModal title="Защита входа" onClose={close} busy={busy}>
      {!enabled && !setup ? (
        <>
          <Text style={ui.text}>Понадобится приложение для одноразовых кодов, например Google Authenticator. Если оно уже есть, начните настройку.</Text>
          <ActionButton label="Начать настройку" disabled={busy} onPress={start} />
        </>
      ) : (
        <>
          {setup && (
            <>
              <Text style={ui.label}>1. Добавьте Lentik в приложение для кодов</Text>
              <Text style={ui.text}>Выберите ввод ключа вручную и вставьте ключ ниже. Если приложение на другом устройстве, отсканируйте QR-код.</Text>
              <Text selectable style={ui.title}>{setup.secret}</Text>
              <CopyButton label="Скопировать ключ" value={setup.secret} />
              <CodeImage value={setup.otpauth_uri} />
              <Text style={ui.text}>Не передавайте ключ другим людям. На настройку есть 10 минут.</Text>
              <Text style={ui.label}>2. Подтвердите подключение</Text>
            </>
          )}
          <PinField label="Текущий PIN-код Lentik" value={current} set={setCurrent} />
          <Field label={enabled ? "Код из приложения или резервный код" : "6 цифр из приложения для кодов"}
            value={code} onChangeText={setCode} keyboardType={enabled ? "default" : "number-pad"}
            autoCorrect={false} autoCapitalize="none" maxLength={enabled ? 64 : 6} />
          <ActionButton label={enabled ? "Отключить защиту" : "Включить защиту"} danger={enabled} onPress={submit}
            disabled={busy || !isValidPin(current) || (enabled ? !code.trim() : !/^\d{6}$/.test(code))} />
        </>
      )}
    </EditModal>
  );
}
