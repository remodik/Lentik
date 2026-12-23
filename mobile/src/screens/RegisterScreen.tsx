import React, { useRef, useState } from "react";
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
import { useFamily } from "../context/FamilyContext";
import { getMyFamilies } from "../api/me";
import { inviteToken } from "../api/familySettings";
import { apiErrorMessage } from "../api/errors";
import { themedStyles, colors, fontSize, spacing, radius, buttonH, touchMin } from "../theme";
import { birthdayToISO, isValidPin } from "../api/authFields";
import type { RootStackParamList } from "../navigation/types";

type Props = NativeStackScreenProps<RootStackParamList, "Register">;

export default function RegisterScreen({ navigation }: Props) {
  const { register, registerByInvite } = useAuth();
  const { selectFamily } = useFamily();
  const [byInvite, setByInvite] = useState(false);
  const [invitation, setInvitation] = useState("");
  const submitting = useRef(false);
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
    if (byInvite && !inviteToken(invitation)) {
      Alert.alert("Не удалось распознать приглашение", "Вставьте всю ссылку или код приглашения.");
      return;
    }
    if (!byInvite && username.trim().length < 2) {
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
    const token = byInvite ? inviteToken(invitation) : null;
    if (!isoDate || submitting.current || (byInvite && !token)) return;
    if (!isValidPin(pin)) {
      Alert.alert("Ошибка", "Введите PIN-код из 4–8 цифр");
      return;
    }
    if (pin !== pinConfirm) {
      Alert.alert("Ошибка", "PIN-коды не совпадают. Повторите PIN-код.");
      setPinConfirm("");
      return;
    }
    submitting.current = true;
    setLoading(true);
    try {
      if (token) {
        const account = await registerByInvite(token, displayName.trim(), pin, isoDate);
        Alert.alert("Вы в семье", "Ваш логин — " + account.username + ". Запомните его. При следующем входе понадобятся этот логин и PIN-код.");
        // Регистрация уже завершилась. При сбое обновления останется экран выбора семьи с повторной загрузкой.
        const families = await getMyFamilies().catch(() => undefined);
        const joined = families?.data.find(family => family.family_id === account.familyId);
        if (joined) await selectFamily(joined).catch(() => {});
      } else {
        await register(username.trim(), displayName.trim(), pin, isoDate);
      }
    } catch (err) {
      Alert.alert("Ошибка", apiErrorMessage(err, "Ошибка регистрации"));
      setPin("");
      setPinConfirm("");
      setShowPin(false);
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
          <TouchableOpacity
            style={styles.back} accessibilityLabel="Назад"
            accessibilityRole="button"
            disabled={loading}
            onPress={() => (showPin ? setShowPin(false) : navigation.goBack())}
          >
            <Ionicons name="arrow-back" size={28} color={colors.primary} />
          </TouchableOpacity>

          <Text style={styles.title}>Регистрация</Text>

          {!showPin && (
            <View>
              <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: byInvite }}
                onPress={() => setByInvite(!byInvite)}
                style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: touchMin }}>
                <Ionicons name={byInvite ? "checkbox" : "square-outline"} size={28} color={colors.primary} />
                <Text style={[styles.backText, { flex: 1 }]}>У меня есть приглашение</Text>
              </TouchableOpacity>
              {byInvite && (
                <>
                  <Text style={styles.label}>Ссылка или код приглашения</Text>
                  <TextInput accessibilityLabel="Ссылка или код приглашения" value={invitation} onChangeText={setInvitation}
                    style={styles.input} autoCapitalize="none" autoCorrect={false} multiline maxLength={1024} />
                  <Text style={styles.pinHint}>После регистрации вы сразу вступите в семью. Логин подберёт Lentik.</Text>
                </>
              )}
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

              {!byInvite && <View>
                <Text style={styles.label}>Придумайте логин</Text>
                <TextInput
                  style={styles.input}
                  accessibilityLabel="Логин"
                  value={username}
                  onChangeText={setUsername}
                  placeholder="Не менее двух символов"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={64}
                />
                <Text style={styles.pinHint}>При входе важны заглавные буквы.</Text>
              </View>}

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
                {displayName.trim()} · {byInvite ? "По приглашению" : username.trim()}{"\n"}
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
                <Text style={[styles.btnText, { textAlign: "center" }]}>{loading ? "Создаём…" : byInvite ? "Создать аккаунт и вступить" : "Создать аккаунт"}</Text>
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

const styles = themedStyles(() => StyleSheet.create({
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
  btnText: { fontSize: fontSize.lg, fontWeight: "700", color: colors.onPrimary },
  pinHint: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    textAlign: "center",
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  loginLink: { marginTop: spacing.xl, alignItems: "center", paddingVertical: spacing.md },
  loginText: { fontSize: fontSize.base, color: colors.primary, fontWeight: "500" },
}));
