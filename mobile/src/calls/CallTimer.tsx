import React, { useEffect, useState } from "react";
import { AppState, StyleSheet, Text } from "react-native";
import { colors, fontSize, themedStyles } from "../theme";

const digits = (value: number) => String(value).padStart(2, "0");

export function formatCallDuration(elapsed: number) {
  const seconds = Math.max(0, Math.floor(elapsed));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return (hours ? digits(hours) + ":" : "") + digits(minutes) + ":" + digits(seconds % 60);
}

export default function CallTimer({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const interval = setInterval(update, 1000);
    const listener = AppState.addEventListener("change", state => {
      if (state === "active") update();
    });
    return () => {
      clearInterval(interval);
      listener.remove();
    };
  }, []);

  return (
    <Text accessibilityRole="timer" style={styles.timer} numberOfLines={1} adjustsFontSizeToFit>
      {formatCallDuration(now / 1000 - startedAt)}
    </Text>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  timer: { color: colors.success, fontSize: fontSize.xl, textAlign: "center", fontVariant: ["tabular-nums"] },
}));
