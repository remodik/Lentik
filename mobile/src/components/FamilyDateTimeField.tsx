import React, { useState } from "react";
import { Platform, Text, View } from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { ActionButton, familyScreenStyles as ui } from "./FamilyScreenControls";

export const dateLabel = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long" });
export const timeLabel = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });

export function nextHour() {
  const date = new Date();
  date.setHours(date.getHours() + 1, 0, 0, 0);
  return date;
}

export function FamilyDateTimeField({ label, date, onChange, disabled }: {
  label: string;
  date: Date;
  onChange: (date: Date) => void;
  disabled?: boolean;
}) {
  const [picker, setPicker] = useState<"date" | "time" | null>(null);
  return (
    <View style={ui.field}>
      <Text style={ui.label}>{label}</Text>
      <ActionButton secondary label={`Дата · ${dateLabel.format(date)}`} onPress={() => setPicker("date")} disabled={disabled} />
      <ActionButton secondary label={`Время · ${timeLabel.format(date)}`} onPress={() => setPicker("time")} disabled={disabled} />
      {picker && (
        <DateTimePicker
          key={picker}
          value={date}
          mode={picker}
          is24Hour
          disabled={disabled}
          onChange={(event, value) => {
            if (Platform.OS === "android") setPicker(null);
            if (event.type !== "set" || !value) return;
            const next = new Date(date);
            if (picker === "date") next.setFullYear(value.getFullYear(), value.getMonth(), value.getDate());
            else next.setHours(value.getHours(), value.getMinutes(), 0, 0);
            onChange(next);
          }}
        />
      )}
    </View>
  );
}
