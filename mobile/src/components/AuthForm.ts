import { useEffect } from "react";
import { BackHandler, StyleSheet } from "react-native";
import { buttonH, colors, fontSize, radius, spacing, themedStyles } from "../theme";

// У регистрации и подтверждения входа есть второй шаг внутри одного маршрута.
export function useStepBack(active: boolean, busy: boolean, back: () => void) {
  useEffect(() => {
    if (!active && !busy) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!busy) back();
      return true;
    });
    return () => subscription.remove();
  }, [active, busy, back]);
}

export const authForm = themedStyles(() => StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: {
    flexGrow: 1, width: "100%", maxWidth: 520, alignSelf: "center",
    paddingHorizontal: spacing.lg, paddingBottom: spacing.xl,
  },
  label: {
    fontSize: fontSize.base, fontWeight: "600", color: colors.text,
    marginBottom: spacing.sm, marginTop: spacing.md,
  },
  hint: { fontSize: fontSize.sm, color: colors.textSecondary, marginVertical: spacing.xs },
  input: {
    backgroundColor: colors.inputBg, borderWidth: 1, borderColor: colors.inputBorder,
    borderRadius: radius.md, paddingHorizontal: spacing.md, minHeight: buttonH,
    fontSize: fontSize.base, color: colors.text,
  },
  button: {
    backgroundColor: colors.primary, minHeight: buttonH, borderRadius: radius.md,
    alignItems: "center", justifyContent: "center", marginTop: spacing.lg,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
  },
  buttonText: { fontSize: fontSize.lg, fontWeight: "600", color: colors.onPrimary, textAlign: "center" },
  disabled: { opacity: 0.6 },
  link: { marginTop: spacing.sm, alignItems: "center", paddingVertical: spacing.md },
  linkText: { fontSize: fontSize.base, color: colors.primary, fontWeight: "500", textAlign: "center" },
}));
