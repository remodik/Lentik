import React, { useEffect, useRef, useState } from "react";
import { Alert, Text, TextInput, TouchableOpacity, View, type TextInputProps } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import QRCode from "react-native-qrcode-svg";
import { colors, spacing, touchMin } from "../theme";
import { apiErrorMessage } from "../api/errors";
import client from "../api/client";
import { ActionButton, familyScreenStyles as ui } from "./FamilyScreenControls";

// В Hermes на React Native 0.74 генератор QR не всегда находит TextEncoder.
if (typeof globalThis.TextEncoder === "undefined") {
  globalThis.TextEncoder = require("text-encoding").TextEncoder;
}

export function Field({ label, hint, ...props }: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={ui.field}>
      <Text style={ui.label}>{label}</Text>
      {hint && <Text style={ui.text}>{hint}</Text>}
      <TextInput
        style={[ui.input, props.multiline && ui.multiline]}
        accessibilityLabel={label}
        accessibilityHint={hint}
        placeholderTextColor={colors.textMuted}
        {...props}
      />
    </View>
  );
}

export function Check({ label, hint, checked, onPress, disabled }: {
  label: string; hint?: string; checked: boolean; onPress: () => void; disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="checkbox" accessibilityState={{ checked, disabled }}
      disabled={disabled} onPress={onPress}
      style={{ minHeight: touchMin, flexDirection: "row", alignItems: "center", gap: spacing.sm }}
    >
      <Ionicons name={checked ? "checkbox" : "square-outline"} size={28}
        color={disabled ? colors.textMuted : colors.primaryDark} />
      <View style={{ flex: 1 }}>
        <Text style={ui.label}>{label}</Text>
        {hint && <Text style={ui.text}>{hint}</Text>}
      </View>
    </TouchableOpacity>
  );
}

export function CodeImage({ value }: { value: string }) {
  const [size, setSize] = useState(0);
  return (
    <View style={{ backgroundColor: colors.white, alignItems: "center", padding: spacing.md }}
      onLayout={({ nativeEvent }) => setSize(Math.min(240, nativeEvent.layout.width - spacing.xl))}>
      {size > 0 && <QRCode value={value} size={size} />}
    </View>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  async function copy() {
    try {
      if (!await Clipboard.setStringAsync(value)) throw new Error();
      Alert.alert("Скопировано");
    } catch {
      Alert.alert("Не удалось скопировать", "Выделите текст и скопируйте его вручную.");
    }
  }
  return <ActionButton label={label} secondary onPress={copy} />;
}

export function confirmChange(title: string, message: string, action: string, onPress: () => void) {
  Alert.alert(title, message, [
    { text: "Отмена", style: "cancel" },
    { text: action, style: "destructive", onPress },
  ]);
}

export function useSave() {
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  async function save(task: () => Promise<void>, fallback = "Проверьте соединение и попробуйте ещё раз.") {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    try {
      await task();
    } catch (error) {
      Alert.alert("Не удалось выполнить действие", apiErrorMessage(error, fallback));
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  return { busy, save };
}

export function useSetting<T>(path: string) {
  const [data, setData] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    void client.get<T>(path, { signal })
      .then(result => { if (!signal.aborted) setData(result.data); })
      .catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [path, attempt]);

  const status = failed ? (
    <View style={ui.field}>
      <Text style={ui.error} accessibilityRole="alert">Не удалось загрузить данные</Text>
      <ActionButton label="Повторить" onPress={() => setAttempt(n => n + 1)} />
    </View>
  ) : <Text style={ui.text}>Загружаем…</Text>;
  return { data, setData, status };
}
