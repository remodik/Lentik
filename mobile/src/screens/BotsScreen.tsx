import React, { useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import * as Clipboard from "expo-clipboard";
import client from "../api/client";
import type { Chat } from "../api/types";
import { API_BASE_URL } from "../config";
import {
  ActionButton, Choice, EditModal, ScreenHeader, familyScreenStyles as ui,
} from "../components/FamilyScreenControls";
import FamilyResourceStatus from "../components/FamilyResourceStatus";
import { useFamily } from "../context/FamilyContext";
import { useFamilyManagement } from "../hooks/useFamilyManagement";
import { useFamilyAction, useFamilyResource } from "../hooks/useFamilyResource";
import { colors, spacing } from "../theme";

type Preset = {
  key: string; emoji: string; title: string; description: string; enabled: boolean;
  target_chat_id: string | null; hour: number; tz_offset_minutes: number;
};
type Bot = {
  id: string; display_name: string; username: string; description: string | null;
  token_prefix: string; created_at: string;
};

function zone(minutes: number) {
  if (minutes === 180) return "по Москве";
  const offset = Math.abs(minutes);
  return `UTC${minutes < 0 ? "−" : "+"}${Math.floor(offset / 60)}:${String(offset % 60).padStart(2, "0")}`;
}

function PresetSettings({ preset, path, close, refresh }: {
  preset: Preset; path: string; close: () => void; refresh: () => void;
}) {
  const chats = useFamilyResource<Chat[]>(path + "/chats");
  const [enabled, setEnabled] = useState(preset.enabled);
  const [target, setTarget] = useState(preset.target_chat_id);
  const [hour, setHour] = useState(String(preset.hour));
  const { busy, run } = useFamilyAction(refresh);
  const available = chats.data?.filter(chat => !chat.encryption_protocol);
  const selected = available?.find(chat => chat.id === target);
  const dirty = enabled !== preset.enabled || target !== preset.target_chat_id || Number(hour) !== preset.hour;
  function save() {
    if (enabled && !selected) return Alert.alert("Выберите чат для сообщений");
    if (!/^\d{1,2}$/.test(hour) || Number(hour) > 23) return Alert.alert("Введите час от 0 до 23");
    void run(() => client.put(`${path}/presets/${encodeURIComponent(preset.key)}`, {
      enabled, target_chat_id: selected?.id ?? null, hour: Number(hour),
    }), close);
  }
  return (
    <EditModal title="Настройки бота" onClose={close} busy={busy} dirty={dirty}>
      <Text style={ui.title}>{preset.emoji} {preset.title}</Text>
      <Text style={ui.text}>{preset.description}</Text>
      <View style={ui.choices}>
        <Choice label="Включён" selected={enabled} disabled={busy} onPress={() => setEnabled(true)} />
        <Choice label="Выключен" selected={!enabled} disabled={busy} onPress={() => setEnabled(false)} />
      </View>
      <Text style={ui.label}>В какой чат отправлять сообщения?</Text>
      <FamilyResourceStatus {...chats} />
      {available?.length === 0 && <Text style={ui.text}>Нет доступных чатов. Для бота нужен чат без сквозного шифрования.</Text>}
      <View style={ui.choices}>
        {available?.map(chat => (
          <Choice key={chat.id} label={chat.name} selected={chat.id === target} disabled={busy} onPress={() => setTarget(chat.id)} />
        ))}
      </View>
      <View style={ui.field}>
        <Text style={ui.label}>Час отправки {zone(preset.tz_offset_minutes)}</Text>
        <TextInput value={hour} onChangeText={setHour} keyboardType="number-pad" accessibilityLabel="Час отправки"
          editable={!busy} maxLength={2} style={ui.input} />
        <Text style={ui.text}>Введите число от 0 до 23. Например, 18 означает шесть вечера.</Text>
      </View>
      <ActionButton label="Сохранить" onPress={save} disabled={!dirty || busy} />
    </EditModal>
  );
}

function Presets({ path }: { path: string }) {
  const state = useFamilyResource<Preset[]>(path + "/presets");
  const [selected, setSelected] = useState<Preset>();
  return (
    <ScrollView contentContainerStyle={ui.list}
      refreshControl={<RefreshControl refreshing={!!state.data && state.loading} onRefresh={state.reload} />}>
      <Text style={ui.text}>Выберите помощника для семьи и укажите чат, куда он будет писать.</Text>
      <FamilyResourceStatus {...state} />
      {!state.loading && state.data?.length === 0 && <Text style={ui.text}>Пока нет готовых ботов.</Text>}
      {state.data?.map(item => (
        <View key={item.key} style={[ui.row, { gap: spacing.sm }]}>
          <Text style={ui.title}>{item.emoji} {item.title}</Text>
          <Text style={ui.text}>{item.description}</Text>
          <Text style={[ui.label, item.enabled && { color: colors.success }]}>
            {item.enabled ? `Включён · ${item.hour}:00 ${zone(item.tz_offset_minutes)}` : "Выключен"}
          </Text>
          <ActionButton secondary label="Настроить" accessibilityLabel={`Настроить бота ${item.title}`} onPress={() => setSelected(item)} />
        </View>
      ))}
      {selected && <PresetSettings path={path} preset={selected} close={() => setSelected(undefined)} refresh={state.reload} />}
    </ScrollView>
  );
}

function CustomBot({ bot, path, close, refresh }: {
  bot?: Bot; path: string; close: () => void; refresh: () => void;
}) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [description, setDescription] = useState("");
  const [fresh, setFresh] = useState<string>();
  const [copied, setCopied] = useState(false);
  const { busy, run } = useFamilyAction(refresh);
  const url = path + "/bots";
  const create = () => run(async () => {
    const { data } = await client.post<{ token: string }>(url, {
      display_name: name.trim(), username: username.trim(), description: description.trim() || null,
    });
    setFresh(data.token);
  });

  function regenerate(item: Bot) {
    Alert.alert("Заменить токен?", "Старый токен сразу перестанет работать. Чтобы бот продолжил писать, укажите новый токен в программе.", [
      { text: "Отмена", style: "cancel" },
      { text: "Заменить", onPress: () => run(async () => {
        const { data } = await client.post<{ token: string }>(`${url}/${item.id}/token`);
        setFresh(data.token);
      }) },
    ]);
  }

  function remove(item: Bot) {
    Alert.alert(`Удалить бота «${item.display_name}»?`, "Бот перестанет работать. Прежние сообщения останутся в чатах.", [
      { text: "Отмена", style: "cancel" },
      { text: "Удалить", style: "destructive", onPress: () => run(() => client.delete(`${url}/${item.id}`), close) },
    ]);
  }

  if (fresh) {
    const confirmClose = () => copied ? close() : Alert.alert("Закрыть окно с токеном?", "Увидеть этот токен снова не получится.", [
      { text: "Вернуться", style: "cancel" }, { text: "Закрыть", onPress: close },
    ]);
    return (
      <EditModal title="Токен бота" onClose={confirmClose}>
        <Text style={ui.label}>Сохраните токен сейчас. Он показывается один раз.</Text>
        <Text style={ui.text}>Тот, у кого есть токен, может писать в семью от имени бота. Храните его в секрете.</Text>
        <Text selectable style={ui.input}>{fresh}</Text>
        <ActionButton label={copied ? "Скопировано" : "Скопировать токен"} onPress={async () => {
          try {
            if (!await Clipboard.setStringAsync(fresh)) throw new Error();
            setCopied(true);
          } catch { Alert.alert("Не удалось скопировать", "Выделите токен и скопируйте его вручную."); }
        }} />
        <ActionButton secondary label="Готово" onPress={confirmClose} />
      </EditModal>
    );
  }

  if (bot) return (
    <EditModal title={bot.display_name} onClose={close} busy={busy}>
      <Text style={ui.label}>@{bot.username}</Text>
      {!!bot.description && <Text style={ui.text}>{bot.description}</Text>}
      <Text style={ui.text}>Токен · {bot.token_prefix}••••••••</Text>
      <Text style={ui.text}>Прежний токен скрыт. Если потеряли его, можно получить новый.</Text>
      <ActionButton secondary label="Заменить токен" disabled={busy} onPress={() => regenerate(bot)} />
      <Text style={ui.label}>Подключение для разработчиков</Text>
      <Text style={ui.text}>Назначьте боту роль с правом отправки сообщений. Замените chat_id на идентификатор чата.</Text>
      <Text selectable style={ui.text}>{`POST ${API_BASE_URL}/bot${path}/chats/{chat_id}/messages\nAuthorization: Bearer <токен>\nContent-Type: application/json\n\n{"text":"Доброе утро!"}`}</Text>
      <ActionButton danger label="Удалить бота" disabled={busy} onPress={() => remove(bot)} />
    </EditModal>
  );

  return (
    <EditModal title="Новый бот" onClose={close} dirty={!!(name || username || description)} busy={busy}>
      <View style={ui.field}>
        <Text style={ui.label}>Имя в чатах</Text>
        <TextInput style={ui.input} editable={!busy} value={name} onChangeText={setName} maxLength={64} accessibilityLabel="Имя в чатах" />
      </View>
      <View style={ui.field}>
        <Text style={ui.label}>Уникальное имя без @</Text>
        <TextInput style={ui.input} value={username} editable={!busy} onChangeText={value => setUsername(value.replace(/^@/, ""))}
          autoCapitalize="none" autoCorrect={false} maxLength={64} accessibilityLabel="Уникальное имя" />
        <Text style={ui.text}>Не меньше двух символов.</Text>
      </View>
      <View style={ui.field}>
        <Text style={ui.label}>Описание, если нужно</Text>
        <TextInput style={[ui.input, ui.multiline]} editable={!busy} value={description} onChangeText={setDescription}
          multiline maxLength={500} accessibilityLabel="Описание" />
      </View>
      <ActionButton label="Создать бота" onPress={create} disabled={busy || !name.trim() || username.trim().length < 2} />
    </EditModal>
  );
}

function CustomBots({ path }: { path: string }) {
  const state = useFamilyResource<Bot[]>(path + "/bots");
  const [editor, setEditor] = useState<{ bot?: Bot }>();
  return (
    <ScrollView contentContainerStyle={ui.list}
      refreshControl={<RefreshControl refreshing={!!state.data && state.loading} onRefresh={state.reload} />}>
      <Text style={ui.text}>Здесь можно подключить бота из другой программы. Для этого понадобится токен.</Text>
      <ActionButton label="Создать бота" onPress={() => setEditor({})} />
      <FamilyResourceStatus {...state} />
      {state.data?.map(bot => (
        <View key={bot.id} style={ui.row}>
          <Text style={ui.title}>{bot.display_name}</Text>
          <Text style={ui.text}>@{bot.username}</Text>
          <ActionButton label="Настроить" secondary accessibilityLabel={`Настроить бота ${bot.display_name}`}
            onPress={() => setEditor({ bot })} />
        </View>
      ))}
      {editor && <CustomBot path={path} bot={editor.bot} close={() => setEditor(undefined)} refresh={state.reload} />}
    </ScrollView>
  );
}

export default function BotsScreen() {
  const navigation = useNavigation();
  const id = useFamily().currentFamily?.family_id;
  const manage = useFamilyManagement("family");
  const [custom, setCustom] = useState(false);
  return (
    <SafeAreaView style={ui.safe}>
      <ScreenHeader title="Семейные боты" onClose={navigation.goBack} />
      {id && manage ? (
        <>
          <View style={[ui.choices, { padding: spacing.md }]}>
            <Choice label="Готовые" selected={!custom} onPress={() => setCustom(false)} />
            <Choice label="Свои боты" selected={custom} onPress={() => setCustom(true)} />
          </View>
          {custom ? <CustomBots key={id} path={`/families/${id}`} /> : <Presets key={id} path={`/families/${id}`} />}
        </>
      ) : <Text style={[ui.text, ui.list]}>Ботов может настраивать участник с правом управления семьёй.</Text>}
    </SafeAreaView>
  );
}
