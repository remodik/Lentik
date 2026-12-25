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
import { authForm as form, useStepBack } from "../components/AuthForm";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import { getMyFamilies } from "../api/me";
import { inviteToken } from "../api/familySettings";
import { apiErrorMessage } from "../api/errors";
import { themedStyles, colors, fontSize, spacing, touchMin } from "../theme";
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

  const confirmInput = useRef<TextInput>(null);
  const loginInput = useRef<TextInput>(null);
  const birthdayInput = useRef<TextInput>(null);
  const back = React.useCallback(() => {
    if (!showPin) return navigation.goBack();
    setPin("");
    setPinConfirm("");
    setShowPin(false);
  }, [navigation, showPin]);
  useStepBack(showPin, loading, back);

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
        await registerByInvite(token, displayName.trim(), pin, isoDate, async account => {
          // Приглашение уже использовано. Ошибка списка не отменяет регистрацию.
          const result = await getMyFamilies().catch(() => null);
          const joined = Array.isArray(result?.data)
            ? result.data.find(family => family.family_id === account.familyId)
            : undefined;
          let hint = "";
          if (joined) {
            await selectFamily(joined).catch(() => {
              hint = " При следующем входе выберите семью снова.";
            });
          } else {
            hint = " Выберите семью в списке. Если её нет, обновите список.";
          }
          Alert.alert("Вы в семье", "Ваш логин — " + account.username + ". Запомните его. При следующем входе понадобятся этот логин и PIN-код." + hint);
        });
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
            <TouchableOpacity style={styles.back} accessibilityLabel="Назад"
              accessibilityRole="button" disabled={loading} onPress={back}>
              <Ionicons name="arrow-back" size={26} color={colors.primary} />
            </TouchableOpacity>
            <Text accessibilityRole="header" style={styles.title}>
              {showPin ? "PIN-код" : "Регистрация"}
            </Text>
          </View>

          {!showPin && (
            <View>
              <TouchableOpacity accessibilityRole="checkbox" accessibilityLabel="У меня есть приглашение" accessibilityState={{ checked: byInvite }}
                onPress={() => setByInvite(!byInvite)}
                style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: touchMin }}>
                <Ionicons name={byInvite ? "checkbox" : "square-outline"} size={28} color={colors.primary} />
                <Text style={[styles.backText, { flex: 1 }]}>У меня есть приглашение</Text>
              </TouchableOpacity>
              {byInvite && (
                <>
                  <Text style={form.label}>Ссылка или код приглашения</Text>
                  <TextInput accessibilityLabel="Ссылка или код приглашения" value={invitation} onChangeText={setInvitation} editable={!loading}
                    style={form.input} autoCapitalize="none" autoCorrect={false} multiline maxLength={1024} />
                  <Text style={form.hint}>После регистрации вы сразу вступите в семью. Логин подберёт Lentik.</Text>
                </>
              )}
              <Text style={[form.label, styles.firstLabel]}>Ваше имя</Text>
              <TextInput
                style={form.input}
                accessibilityLabel="Ваше имя"
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => (byInvite ? birthdayInput : loginInput).current?.focus()}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Например: Бабушка Маша"
                placeholderTextColor={colors.textMuted}
                maxLength={64}
              />

              {!byInvite && <View>
                <Text style={form.label}>Придумайте логин</Text>
                <TextInput
                  style={form.input}
                  accessibilityLabel="Логин"
                  ref={loginInput}
                  returnKeyType="next"
                  blurOnSubmit={false}
                  onSubmitEditing={() => birthdayInput.current?.focus()}
                  value={username}
                  onChangeText={setUsername}
                  placeholder="Не менее двух символов"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={64}
                />
                <Text style={form.hint}>При входе важны заглавные буквы.</Text>
              </View>}

              <Text style={form.label}>Дата рождения</Text>
              <Text style={form.hint}>Например, 03051960. После регистрации дату нельзя изменить.</Text>
              <TextInput
                style={form.input}
                accessibilityLabel="Дата рождения, день, месяц и год, восемь цифр"
                ref={birthdayInput}
                returnKeyType="next"
                onSubmitEditing={handleNext}
                value={birthday}
                onChangeText={setBirthday}
                placeholder="ДДММГГГГ"
                placeholderTextColor={colors.textMuted}
                keyboardType="number-pad"
              />

              <TouchableOpacity accessibilityRole="button" style={[form.button, styles.next]} onPress={handleNext} activeOpacity={0.8}>
                <Text style={form.buttonText}>Далее</Text>
              </TouchableOpacity>
            </View>
          )}

          {showPin && (
            <View>
              <Text style={form.hint}>
                {displayName.trim()} · {byInvite ? "По приглашению" : username.trim()}{"\n"}
                Дата рождения {birthdayToISO(birthday)?.split("-").reverse().join(".")}
              </Text>
              <Text style={form.label}>Придумайте PIN-код (4–8 цифр)</Text>
              <TextInput
                accessibilityLabel="Новый PIN-код, от четырёх до восьми цифр"
                style={form.input}
                editable={!loading}
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => confirmInput.current?.focus()}
                value={pin}
                onChangeText={setPin}
                secureTextEntry
                keyboardType="number-pad"
                autoComplete="new-password"
              />
              <Text style={form.label}>Повторите PIN-код</Text>
              <TextInput
                accessibilityLabel="Повторите PIN-код"
                style={form.input}
                ref={confirmInput}
                editable={!loading}
                returnKeyType="done"
                onSubmitEditing={handleRegister}
                value={pinConfirm}
                onChangeText={setPinConfirm}
                secureTextEntry
                keyboardType="number-pad"
                autoComplete="new-password"
              />
              <Text style={form.hint}>Для входа понадобятся логин и PIN-код.</Text>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={loading}
                accessibilityState={{ busy: loading, disabled: loading }}
                style={form.button}
                onPress={handleRegister}
              >
                <Text style={form.buttonText}>{loading ? "Создаём…" : byInvite ? "Создать аккаунт и вступить" : "Создать аккаунт"}</Text>
              </TouchableOpacity>
            </View>
          )}

          {!showPin && (
            <TouchableOpacity accessibilityRole="button" style={form.link} disabled={loading} onPress={() => navigation.goBack()}>
              <Text style={form.linkText}>Уже есть аккаунт? Войти</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themedStyles(() => StyleSheet.create({
  header: {
    flexDirection: "row", alignItems: "center", gap: spacing.sm,
    marginLeft: -spacing.md,
  },
  next: { marginTop: spacing.md },
  firstLabel: { marginTop: spacing.sm },
  back: { minHeight: touchMin, minWidth: touchMin, alignItems: "center", justifyContent: "center" },
  backText: { fontSize: fontSize.base, color: colors.primary },
  title: { flex: 1, fontSize: fontSize.xl, fontWeight: "700", color: colors.text },
}));
