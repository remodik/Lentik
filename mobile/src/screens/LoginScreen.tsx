import React, { useRef, useState } from "react";
import { isAxiosError } from "axios";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useAuth } from "../context/AuthContext";
import { apiErrorMessage } from "../api/errors";
import { colors, fontSize, spacing, radius, buttonH } from "../theme";
import PinKeypad from "../components/PinKeypad";
import type { RootStackParamList } from "../navigation/types";

type Props = NativeStackScreenProps<RootStackParamList, "Login">;

export default function LoginScreen({ navigation }: Props) {
  const { login, verifyLogin } = useAuth();
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);
  const submitDisabled = loading || (challengeToken !== null && !code.trim());

  const handlePinPress = (digit: string) => {
    if (!submitting.current) setPin((p) => (p.length < 8 ? p + digit : p));
  };

  const handlePinDelete = () => {
    if (!submitting.current) setPin((p) => p.slice(0, -1));
  };

  const backToPin = () => {
    setCode("");
    setChallengeToken(null);
  };

  const handleSubmit = async () => {
    if (submitting.current) return;

    if (challengeToken) {
      if (!code.trim()) return;
    } else {
      if (!username.trim()) {
        Alert.alert("Ошибка", "Введите логин");
        return;
      }
      if (!/^\d{4,8}$/.test(pin)) {
        Alert.alert("Ошибка", "Введите PIN-код от 4 до 8 цифр");
        return;
      }
    }

    submitting.current = true;
    setLoading(true);
    try {
      if (challengeToken) {
        await verifyLogin(challengeToken, code.trim());
        backToPin();
      } else {
        const challenge = await login(username.trim().toLowerCase(), pin);
        setPin("");
        if (challenge) setChallengeToken(challenge.challenge_token);
      }
    } catch (err) {
      if (challengeToken) {
        setCode("");
        if (isAxiosError(err) && err.response?.status === 410) backToPin();
      } else {
        setPin("");
      }
      const fallback = challengeToken ? "Не удалось подтвердить вход" : "Неверный логин или PIN-код";
      Alert.alert("Ошибка входа", apiErrorMessage(err, fallback));
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <View style={styles.logoCircle}>
              <Text style={styles.logoIcon}>L</Text>
            </View>
            <Text style={styles.logoText}>Lentik</Text>
            <Text style={styles.subtitle}>Семейный мессенджер</Text>
          </View>

          {challengeToken ? (
            <>
              <Text style={styles.label}>Подтверждение входа</Text>
              <Text style={styles.codeHint}>
                Введите шестизначный код из приложения или резервный код.
              </Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="Код подтверждения"
                value={code}
                onChangeText={setCode}
                placeholder="Код подтверждения"
                placeholderTextColor={colors.textMuted}
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                textContentType="oneTimeCode"
                maxLength={64}
                editable={!loading}
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
            </>
          ) : (
            <>
              <Text style={styles.label}>Логин</Text>
              <TextInput
                style={styles.input}
                value={username}
                onChangeText={setUsername}
                placeholder="Введите логин"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!loading}
                returnKeyType="done"
              />

              <Text style={styles.label}>PIN-код</Text>
              <View style={styles.pinDots}>
                {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
                  <View key={i} style={[styles.dot, pin.length > i && styles.dotFilled]} />
                ))}
              </View>

              <PinKeypad onPress={handlePinPress} onDelete={handlePinDelete} />
            </>
          )}

          <TouchableOpacity
            style={[styles.btn, submitDisabled && styles.btnDisabled]}
            onPress={handleSubmit}
            disabled={submitDisabled}
            activeOpacity={0.8}
          >
            <Text style={styles.btnText}>
              {loading ? "Входим…" : challengeToken ? "Подтвердить" : "Войти"}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.registerLink}
            disabled={loading}
            onPress={challengeToken ? backToPin : () => navigation.navigate("Register")}
          >
            <Text style={styles.registerText}>
              {challengeToken ? "Назад к PIN-коду" : "Нет аккаунта? Зарегистрироваться"}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  header: { alignItems: "center", marginTop: spacing.xl, marginBottom: spacing.xl },
  logoCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.sm,
  },
  logoIcon: { fontSize: 44, fontWeight: "800", color: colors.white },
  logoText: { fontSize: fontSize["3xl"], fontWeight: "800", color: colors.primary },
  subtitle: { fontSize: fontSize.base, color: colors.textSecondary, marginTop: spacing.xs },
  label: {
    fontSize: fontSize.base,
    fontWeight: "600",
    color: colors.text,
    marginBottom: spacing.sm,
    marginTop: spacing.md,
  },
  codeHint: {
    fontSize: fontSize.base,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  input: {
    backgroundColor: colors.inputBg,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: buttonH,
    fontSize: fontSize.base,
    color: colors.text,
  },
  pinDots: {
    flexDirection: "row",
    justifyContent: "center",
    gap: spacing.sm,
    marginVertical: spacing.md,
  },
  dot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2.5,
    borderColor: colors.primary,
    backgroundColor: "transparent",
  },
  dotFilled: { backgroundColor: colors.primary },
  btn: {
    backgroundColor: colors.primary,
    height: buttonH,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    marginTop: spacing.sm,
    elevation: 3,
    shadowColor: colors.primaryDark,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
  },
  btnDisabled: { opacity: 0.6 },
  btnText: { fontSize: fontSize.lg, fontWeight: "700", color: colors.white, letterSpacing: 0.5 },
  registerLink: { marginTop: spacing.lg, alignItems: "center", paddingVertical: spacing.md },
  registerText: { fontSize: fontSize.base, color: colors.primary, fontWeight: "500" },
});
