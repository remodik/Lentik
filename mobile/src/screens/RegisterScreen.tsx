import React, { useState } from "react";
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
import { Ionicons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useAuth } from "../context/AuthContext";
import { apiErrorMessage } from "../api/errors";
import { colors, fontSize, spacing, radius, buttonH } from "../theme";
import { birthdayToISO, isValidPin } from "../api/authFields";
import type { RootStackParamList } from "../navigation/types";

type Props = NativeStackScreenProps<RootStackParamList, "Register">;

export default function RegisterScreen({ navigation }: Props) {
  const { register } = useAuth();
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [birthday, setBirthday] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleNext = () => {
    if (!displayName.trim()) {
      Alert.alert("Ошибка", "Введите ваше имя");
      return;
    }
    if (!username.trim() || username.trim().length < 2) {
      Alert.alert("Ошибка", "Логин должен быть не менее 2 символов");
      return;
    }
    if (!birthdayToISO(birthday)) {
      Alert.alert("Дата рождения", "Введите существующую дату с 1900 года по сегодняшний день, например 03051960.");
      return;
    }
    setShowPin(true);
  };

  const handleRegister = async () => {
    const isoDate = birthdayToISO(birthday);
    if (!isoDate || loading) return;
    if (!isValidPin(pin)) {
      Alert.alert("Ошибка", "Введите PIN-код из 4–8 цифр");
      return;
    }
    if (pin !== pinConfirm) {
      Alert.alert("Ошибка", "PIN-коды не совпадают. Повторите PIN-код.");
      setPinConfirm("");
      return;
    }
    setLoading(true);
    try {
      await register(username.trim().toLowerCase(), displayName.trim(), pin, isoDate);
    } catch (err) {
      Alert.alert("Ошибка", apiErrorMessage(err, "Ошибка регистрации"));
      setPin("");
      setPinConfirm("");
      setShowPin(false);
    } finally {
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
          <TouchableOpacity
            style={styles.back}
            accessibilityRole="button"
            disabled={loading}
            onPress={() => (showPin ? setShowPin(false) : navigation.goBack())}
          >
            <Ionicons name="arrow-back" size={28} color={colors.primary} />
            <Text style={styles.backText}>Назад</Text>
          </TouchableOpacity>

          <Text style={styles.title}>Регистрация</Text>

          {!showPin && (
            <View>
              <Text style={styles.label}>Ваше имя</Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="Ваше имя"
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Например: Бабушка Маша"
                placeholderTextColor={colors.textMuted}
                maxLength={64}
              />

              <Text style={styles.label}>Придумайте логин</Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="Логин"
                value={username}
                onChangeText={setUsername}
                placeholder="Только буквы, цифры, _"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={64}
              />

              <Text style={styles.label}>Дата рождения</Text>
              <Text style={styles.pinHint}>Введите день, месяц и год, например 03051960. После регистрации изменить дату нельзя.</Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="Дата рождения, день, месяц и год, восемь цифр"
                value={birthday}
                onChangeText={setBirthday}
                placeholder="ДДММГГГГ"
                placeholderTextColor={colors.textMuted}
                keyboardType="number-pad"
              />

              <TouchableOpacity accessibilityRole="button" style={styles.btn} onPress={handleNext} activeOpacity={0.8}>
                <Text style={styles.btnText}>Далее</Text>
              </TouchableOpacity>
            </View>
          )}

          {showPin && (
            <View>
              <Text style={styles.pinHint}>
                {displayName.trim()} · {username.trim().toLowerCase()}{"\n"}
                Дата рождения {birthdayToISO(birthday)?.split("-").reverse().join(".")}
              </Text>
              <Text style={styles.label}>Придумайте PIN-код (4–8 цифр)</Text>
              <TextInput
                accessibilityLabel="Новый PIN-код, от четырёх до восьми цифр"
                style={styles.input}
                value={pin}
                onChangeText={setPin}
                secureTextEntry
                keyboardType="number-pad"
                autoComplete="new-password"
              />
              <Text style={styles.label}>Повторите PIN-код</Text>
              <TextInput
                accessibilityLabel="Повторите PIN-код"
                style={styles.input}
                value={pinConfirm}
                onChangeText={setPinConfirm}
                secureTextEntry
                keyboardType="number-pad"
                autoComplete="new-password"
              />
              <Text style={styles.pinHint}>Для входа понадобятся логин и PIN-код.</Text>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={loading}
                style={styles.btn}
                onPress={handleRegister}
              >
                <Text style={styles.btnText}>{loading ? "Создаём…" : "Создать аккаунт"}</Text>
              </TouchableOpacity>
            </View>
          )}

          {!showPin && (
            <TouchableOpacity style={styles.loginLink} onPress={() => navigation.goBack()}>
              <Text style={styles.loginText}>Уже есть аккаунт? Войти</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  back: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    marginTop: spacing.md,
    marginBottom: spacing.lg,
    gap: spacing.xs,
  },
  backText: { fontSize: fontSize.base, color: colors.primary },
  title: { fontSize: fontSize["2xl"], fontWeight: "800", color: colors.text, marginBottom: spacing.lg },
  label: {
    fontSize: fontSize.base,
    fontWeight: "600",
    color: colors.text,
    marginBottom: spacing.sm,
    marginTop: spacing.md,
  },
  input: {
    backgroundColor: colors.inputBg,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: buttonH,
    fontSize: fontSize.base,
    color: colors.text,
  },
  btn: {
    backgroundColor: colors.primary,
    minHeight: buttonH,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    marginTop: spacing.xl,
    elevation: 3,
    shadowColor: colors.primaryDark,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
  },
  btnText: { fontSize: fontSize.lg, fontWeight: "700", color: colors.white },
  pinHint: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    textAlign: "center",
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  loginLink: { marginTop: spacing.xl, alignItems: "center", paddingVertical: spacing.md },
  loginText: { fontSize: fontSize.base, color: colors.primary, fontWeight: "500" },
});
