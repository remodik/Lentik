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
import { authForm as form, useStepBack } from "../components/AuthForm";
import { useAuth } from "../context/AuthContext";
import { apiErrorMessage } from "../api/errors";
import { themedStyles, colors, fontSize, spacing } from "../theme";
import { isValidPin } from "../api/authFields";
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
  const pinInput = useRef<TextInput>(null);
  const submitDisabled = loading || (challengeToken !== null && !code.trim());

  const backToPin = React.useCallback(() => {
    setCode("");
    setChallengeToken(null);
  }, []);
  useStepBack(!!challengeToken, loading, backToPin);

  const handleSubmit = async () => {
    if (submitting.current) return;

    if (challengeToken) {
      if (!code.trim()) return;
    } else {
      if (!username.trim()) {
        Alert.alert("Ошибка", "Введите логин");
        return;
      }
      if (!isValidPin(pin)) {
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
        const challenge = await login(username.trim(), pin);
        setPin("");
        if (challenge) setChallengeToken(challenge.challenge_token);
      }
    } catch (err) {
      const status = isAxiosError(err) && err.config?.url !== "/me" ? err.response?.status : undefined;
      if (challengeToken) {
        setCode("");
        if (status === 410) backToPin();
      } else {
        setPin("");
      }
      let message = apiErrorMessage(err, "Не удалось войти. Попробуйте ещё раз.");
      if (status === 401) {
        message = challengeToken ? "Неверный или использованный код. Введите новый код." : "Проверьте логин и PIN-код.";
      } else if (challengeToken && status === 410) {
        message = "Срок подтверждения истёк. Войдите заново.";
      }
      Alert.alert("Ошибка входа", message);
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={form.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={form.scroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <View style={styles.logoCircle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Text style={styles.logoIcon} allowFontScaling={false}>L</Text>
            </View>
            <Text style={styles.logoText} accessibilityRole="header">Lentik</Text>
            <Text style={styles.subtitle}>Семейный мессенджер</Text>
          </View>

          {challengeToken ? (
            <>
              <Text style={form.label}>Подтверждение входа</Text>
              <Text style={form.hint}>
                Введите шестизначный код из приложения или резервный код.
              </Text>
              <TextInput
                style={form.input}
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
              <Text style={form.label}>Логин</Text>
              <TextInput
                style={form.input}
                accessibilityLabel="Логин"
                editable={!loading}
                value={username}
                onChangeText={setUsername}
                placeholder="Введите логин"
                accessibilityHint="Введите логин с теми же заглавными буквами, что и при регистрации"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => pinInput.current?.focus()}
              />

              <Text style={form.label}>PIN-код (4–8 цифр)</Text>
              <TextInput
                accessibilityLabel="PIN-код, от четырёх до восьми цифр"
                style={form.input}
                editable={!loading}
                value={pin}
                onChangeText={setPin}
                secureTextEntry
                keyboardType="number-pad"
                ref={pinInput}
                autoComplete="current-password"
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />

            </>
          )}

          <TouchableOpacity
            accessibilityRole="button"
            style={[form.button, submitDisabled && form.disabled]}
            onPress={handleSubmit}
            disabled={submitDisabled}
            accessibilityState={{ busy: loading, disabled: submitDisabled }}
            activeOpacity={0.8}
          >
            <Text style={form.buttonText}>
              {loading ? "Входим…" : challengeToken ? "Подтвердить" : "Войти"}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            style={form.link}
            disabled={loading}
            onPress={challengeToken ? backToPin : () => navigation.navigate("Register")}
          >
            <Text style={form.linkText}>
              {challengeToken ? "Назад к PIN-коду" : "Нет аккаунта? Зарегистрироваться"}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  header: { alignItems: "center", marginTop: spacing.xl, marginBottom: spacing.md },
  logoCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.sm,
  },
  logoIcon: { fontSize: 40, fontWeight: "700", color: colors.onPrimary },
  logoText: { fontSize: fontSize["3xl"], fontWeight: "700", color: colors.primary },
  subtitle: { textAlign: "center", fontSize: fontSize.base, color: colors.textSecondary, marginTop: spacing.xs },
}));
