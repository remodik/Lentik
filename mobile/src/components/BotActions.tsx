import React, { useRef, useState } from "react";
import { Alert, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import client from "../api/client";
import { useFamilyEvent } from "../hooks/useFamilyEvent";
import { colors, spacing } from "../theme";
import { ActionButton, Choice, EditModal, familyScreenStyles as ui } from "./FamilyScreenControls";

type Option = { label: string; value: string };
type Select = {
  type: "select"; custom_id: string; placeholder?: string; disabled?: boolean;
  options: Option[]; min_values?: number; max_values?: number;
};
type Button = {
  type: "button"; custom_id: string; label: string; disabled?: boolean; style?: "primary" | "secondary" | "danger";
};
type Field = {
  custom_id: string; label: string; style?: "short" | "paragraph"; value?: string; placeholder?: string;
  max_length?: number; required?: boolean;
};
type Form = {
  type: "modal_open"; message_id: string; interaction_id: string; modal: { title: string; inputs: Field[] };
};
type Notice = { type: "ephemeral_message"; author_display_name?: string; text: string };

function useBotRequest() {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function send(path: string, body: object, close?: () => void) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await client.post(path, body);
      close?.();
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      Alert.alert("Не удалось отправить ответ", status === 404 || status === 409
        ? "Этот запрос уже недоступен. Откройте сообщение бота заново."
        : "Проверьте интернет и повторите попытку.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { busy, send };
}

function SelectMenu({ item, submit, close, busy }: {
  item: Select; submit: (values: string[]) => void; close: () => void; busy: boolean;
}) {
  const [values, setValues] = useState<string[]>([]);
  const min = item.min_values ?? 1;
  const max = item.max_values ?? 1;
  function toggle(value: string) {
    if (values.includes(value)) setValues(values.filter(entry => entry !== value));
    else if (max === 1) setValues([value]);
    else if (values.length < max) setValues([...values, value]);
  }
  return (
    <EditModal title="Ответ боту" onClose={close} busy={busy}>
      <Text style={ui.title}>{item.placeholder || "Выберите ответ"}</Text>
      {max > 1 && <Text style={ui.text}>Можно выбрать от {min} до {max}. Выбрано · {values.length}</Text>}
      {item.options.map((option, index) => {
        const checked = values.includes(option.value);
        const disabled = busy || (!checked && max > 1 && values.length >= max);
        return max === 1 ? (
          <Choice key={index} label={option.label} selected={checked} disabled={disabled} onPress={() => toggle(option.value)} />
        ) : (
          <TouchableOpacity key={index} accessibilityLabel={option.label} accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled }} disabled={disabled} onPress={() => toggle(option.value)}
            style={[ui.row, { flexDirection: "row", alignItems: "center", gap: spacing.sm }]}>
            <Ionicons name={checked ? "checkbox" : "square-outline"} size={26} color={colors.primaryDark} />
            <Text style={[ui.text, { flex: 1 }]}>{option.label}</Text>
          </TouchableOpacity>
        );
      })}
      <ActionButton label="Отправить ответ" disabled={busy || values.length < min || values.length > max}
        onPress={() => submit(values)} />
    </EditModal>
  );
}

function isComponent(value: unknown): value is Button | Select {
  const item = value as Partial<Button | Select> | null;
  if (!item || typeof item.custom_id !== "string") return false;
  if (item.type === "button") return typeof item.label === "string";
  return item.type === "select" && Array.isArray(item.options)
    && item.options.every(option => typeof option?.label === "string" && typeof option?.value === "string");
}

export function BotActions({ path, rows }: { path: string; rows: unknown[] }) {
  const { busy, send } = useBotRequest();
  const [menu, setMenu] = useState<Select>();
  const components = (Array.isArray(rows) ? rows : []).flatMap(row => {
    const children = (row as { components?: unknown } | null)?.components;
    return Array.isArray(children) ? children.filter(isComponent) : [];
  });
  const url = path + "/interactions";
  return (
    <View style={[ui.field, { marginTop: spacing.xs }]}>
      {components.map((item, index) => {
        const disabled = busy || item.disabled;
        if (item.type === "select") return (
          <ActionButton key={index} label={item.placeholder || "Выбрать ответ"} disabled={disabled}
            secondary onPress={() => setMenu(item)} />
        );
        const sendButton = () => send(url, { custom_id: item.custom_id, type: "button" });
        return (
          <ActionButton key={index} label={item.label} disabled={disabled}
            secondary={item.style !== "primary"} danger={item.style === "danger"}
            onPress={() => item.style === "danger" ? Alert.alert("Подтвердите действие", item.label, [
              { text: "Отмена", style: "cancel" }, { text: "Подтвердить", style: "destructive", onPress: sendButton },
            ]) : sendButton()} />
        );
      })}
      {menu && (
        <SelectMenu item={menu} busy={busy} close={() => setMenu(undefined)}
          submit={values => send(url, { custom_id: menu.custom_id, type: "select", values }, () => setMenu(undefined))} />
      )}
    </View>
  );
}

function BotForm({ form, path, close }: { form: Form; path: string; close: () => void }) {
  const inputs = form.modal.inputs;
  const [values, setValues] = useState(() => inputs.map(input => (input.value || "").slice(0, input.max_length || 4000)));
  const { busy, send } = useBotRequest();
  const dirty = values.some((value, i) => value !== (inputs[i].value || ""));
  function submit() {
    const missing = inputs.find((field, i) => field.required !== false && !values[i].trim());
    if (missing) return Alert.alert("Заполните поле", missing.label);
    const url = `${path}/messages/${encodeURIComponent(form.message_id)}/interactions/${encodeURIComponent(form.interaction_id)}/submit`;
    void send(url, { values: Object.fromEntries(inputs.map((field, i) => [field.custom_id, values[i]])) }, close);
  }
  return (
    <EditModal title="Форма от бота" onClose={close} busy={busy} dirty={dirty}>
      <Text style={ui.title}>{form.modal.title}</Text>
      <Text style={ui.text}>Ответы получит бот. Не вводите пароли и коды подтверждения.</Text>
      {inputs.map((input, i) => (
        <View key={input.custom_id} style={ui.field}>
          <Text style={ui.label}>{input.label}{input.required === false && " (необязательно)"}</Text>
          <TextInput accessibilityLabel={input.label} value={values[i]} editable={!busy} maxLength={input.max_length ?? 4000}
            placeholder={input.placeholder} placeholderTextColor={colors.textMuted} multiline={input.style === "paragraph"}
            style={[ui.input, input.style === "paragraph" && ui.multiline]}
            onChangeText={text => setValues(previous => previous.map((value, j) => i === j ? text : value))} />
        </View>
      ))}
      <ActionButton label="Отправить боту" onPress={submit} disabled={busy} />
    </EditModal>
  );
}

// Личные ответы не попадают в историю чата и пропадают при выходе из него.
function DialogQueue({ path, chatId }: { path: string; chatId: string }) {
  const [queue, setQueue] = useState<(Notice | Form)[]>([]);
  useFamilyEvent(event => {
    if (event.chat_id !== chatId) return;
    if (event.type === "ephemeral_message" && typeof event.text === "string") {
      setQueue(previous => [...previous, event]);
    }
    if (event.type === "modal_open" && typeof event.message_id === "string" && typeof event.interaction_id === "string"
      && Array.isArray(event.modal?.inputs) && event.modal.inputs.length && event.modal.inputs.every((input: Field) =>
        typeof input?.custom_id === "string" && typeof input.label === "string")) {
      setQueue(previous => previous.some(item => item.type === "modal_open" && item.interaction_id === event.interaction_id)
        ? previous : [...previous, event]);
    }
  });
  const item = queue[0];
  const close = () => setQueue(previous => previous.slice(1));
  if (!item) return null;
  if (item.type === "modal_open") {
    return <BotForm key={item.interaction_id} form={item} path={path} close={close} />;
  }
  return (
    <EditModal title="Только для вас" onClose={close}>
      <Text style={ui.label}>{item.author_display_name || "Бот"}</Text>
      <Text selectable style={ui.text}>{item.text}</Text>
      <ActionButton label="Закрыть" onPress={close} />
    </EditModal>
  );
}

export function BotDialog({ path, chatId }: { path: string; chatId: string }) {
  return <DialogQueue key={path} path={path} chatId={chatId} />;
}
