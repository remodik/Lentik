import React, { useState } from "react";
import { Alert, Share, Text, View } from "react-native";
import { API_BASE_URL } from "../config";
import client from "../api/client";
import { inRange } from "../api/familySettings";
import { ActionButton, EditModal, familyScreenStyles as ui } from "./FamilyScreenControls";
import { Check, CodeImage, CopyButton, Field, confirmChange, useSave, useSetting } from "./SettingsFields";

type Props = { path: string; close: () => void };
type Invitation = { token: string; expires_at: string; max_uses: number };

export function InviteEditor({ familyId, close }: { familyId: string; close: () => void }) {
  const [advanced, setAdvanced] = useState(false);
  const [hours, setHours] = useState("72");
  const [uses, setUses] = useState("1");
  const [revoke, setRevoke] = useState(false);
  const [invite, setInvite] = useState<Invitation>();
  const { busy, save } = useSave();
  const valid = inRange(hours, 1, 720) && inRange(uses, 1, 1000);

  function create() {
    const submit = () => save(async () => {
      const { data } = await client.post<Invitation>("/invites", {
        family_id: familyId, expires_in_hours: Number(hours), max_uses: Number(uses), revoke_previous: revoke,
      });
      setInvite(data);
    });
    if (revoke) {
      confirmChange("Заменить приглашения?", "Все предыдущие приглашения в эту семью перестанут работать.", "Заменить", submit);
    } else {
      void submit();
    }
  }

  // API возвращает /join на хосте API. Веб-клиент принимает код на странице /onboarding.
  const web = process.env.EXPO_PUBLIC_WEB_URL?.trim().replace(/\/+$/, "");
  const link = invite && web ? web + "/onboarding?token=" + encodeURIComponent(invite.token) : undefined;
  const message = link || invite?.token || "";
  return (
    <EditModal title={invite ? "Приглашение готово" : "Пригласить в семью"} onClose={close} busy={busy}>
      {invite ? (
        <>
          <Text style={ui.label}>{link ? "Ссылка для вступления" : "Код приглашения"}</Text>
          <Text selectable style={ui.text}>{message}</Text>
          <Text style={ui.text}>Действует до {new Date(invite.expires_at).toLocaleString("ru-RU")}. Число входов — {invite.max_uses}.</Text>
          <Text style={ui.text}>Отправьте только родным. В приложении нужно выбрать «Вступить по приглашению» и вставить {link ? "ссылку" : "код"}.</Text>
          <ActionButton label="Поделиться" onPress={() => void save(async () => { await Share.share({ message }); })} disabled={busy} />
          <CopyButton label={link ? "Скопировать ссылку" : "Скопировать код"} value={message} />
          {link && <CodeImage value={link} />}
          <ActionButton label="Готово" secondary onPress={close} disabled={busy} />
        </>
      ) : (
        <>
          <Text style={ui.text}>{hours === "72" && uses === "1"
            ? "Приглашение для одного человека будет действовать три дня."
            : "Число входов — " + uses + ". Срок в часах — " + hours + "."}</Text>
          <ActionButton label="Условия приглашения" secondary expanded={advanced} onPress={() => setAdvanced(!advanced)} />
          {advanced && (
            <>
              <Field label="Сколько человек могут вступить" hint="От 1 до 1000" keyboardType="number-pad"
                value={uses} onChangeText={setUses} maxLength={4} />
              <Field label="Срок действия в часах" hint="От 1 до 720" keyboardType="number-pad"
                value={hours} onChangeText={setHours} maxLength={3} />
              <Check label="Отменить предыдущие приглашения" checked={revoke} onPress={() => setRevoke(!revoke)} />
            </>
          )}
          {!advanced && revoke && <Text style={ui.error}>Предыдущие приглашения будут отменены</Text>}
          <ActionButton label="Создать приглашение" onPress={create} disabled={!valid || busy} />
        </>
      )}
    </EditModal>
  );
}

type Calendar = { calendar_feed_token: string | null };

export function CalendarFeed({ path, close }: Props) {
  const { data, setData, status } = useSetting<Calendar>(path + "/integrations");
  const { busy, save } = useSave();
  const url = path + "/integrations/calendar-feed";
  const token = data?.calendar_feed_token;
  const link = API_BASE_URL + "/calendar-feed/" + token + ".ics";

  function change(disable: boolean) {
    const submit = () => save(async () => {
      if (disable) {
        await client.delete(url);
        setData({ calendar_feed_token: null });
      } else {
        setData((await client.post<Calendar>(url)).data);
      }
    });
    if (token) {
      confirmChange(disable ? "Отключить подписку?" : "Создать новую ссылку?",
        "Подписки со старой ссылкой перестанут обновляться.", disable ? "Отключить" : "Заменить", submit);
    } else {
      void submit();
    }
  }

  return (
    <EditModal title="Подписка на календарь" onClose={close} busy={busy}>
      <Text style={ui.text}>Ссылку можно добавить в другое приложение календаря как подписку iCal. Любой, у кого есть ссылка, сможет видеть события семьи.</Text>
      {!data ? status : token ? (
        <>
          <Text selectable style={ui.text}>{link}</Text>
          <CopyButton label="Скопировать ссылку" value={link} />
          <ActionButton label="Заменить ссылку" secondary disabled={busy} onPress={() => change(false)} />
          <ActionButton label="Отключить подписку" danger disabled={busy} onPress={() => change(true)} />
        </>
      ) : <ActionButton label="Создать ссылку" disabled={busy} onPress={() => change(false)} />}
    </EditModal>
  );
}

type Moderation = {
  invite_max_active: number;
  slowmode_default_seconds: number;
  max_message_length: number;
  banned_words: string[];
};
const limits = [
  ["invite_max_active", "Действующих приглашений", 1000],
  ["slowmode_default_seconds", "Пауза между сообщениями в секундах", 21600],
  ["max_message_length", "Символов в сообщении", 4000],
] as const;

export function ModerationEditor({ path, close }: Props) {
  const url = path + "/moderation";
  const { data, status } = useSetting<Moderation>(url);
  const { busy, save } = useSave();
  const [draft, setDraft] = useState<Partial<Record<keyof Moderation, string>>>({});
  const value = (key: keyof Moderation) =>
    draft[key] ?? (key === "banned_words" ? data?.banned_words.join("\n") : String(data?.[key])) ?? "";
  const set = (key: keyof Moderation) => (text: string) => setDraft(previous => ({ ...previous, [key]: text }));

  function submit() {
    const words = value("banned_words").split("\n").map(word => word.trim()).filter(Boolean);
    if (words.length > 200 || words.some(word => word.length > 60)) {
      return Alert.alert("Проверьте список", "Можно указать до 200 слов или фраз, каждую длиной до 60 символов.");
    }
    const invalid = limits.find(([key, , max]) => !inRange(value(key), 0, max));
    if (invalid) return Alert.alert(invalid[1], "Введите число от 0 до " + invalid[2]);
    void save(async () => {
      await client.put(url, {
        ...Object.fromEntries(limits.map(([key]) => [key, Number(value(key))])),
        banned_words: words,
      });
      close();
    });
  }

  const dirty = Object.keys(draft).length > 0;
  return (
    <EditModal title="Правила общения" onClose={close} busy={busy} dirty={dirty}>
      {data ? (
        <>
          <Text style={ui.text}>Ноль снимает дополнительное ограничение.</Text>
          {limits.map(([key, label, max]) => <Field key={key} label={label} hint={"От 0 до " + max}
            keyboardType="number-pad" value={value(key)} onChangeText={set(key)} />)}
          <Field label="Запрещённые слова и фразы" hint="Каждая фраза с новой строки"
            multiline value={value("banned_words")} onChangeText={set("banned_words")} />
          <ActionButton label="Сохранить правила" onPress={submit} disabled={busy || !dirty} />
        </>
      ) : status}
    </EditModal>
  );
}
