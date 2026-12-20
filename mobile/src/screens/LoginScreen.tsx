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
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useAuth } from "../context/AuthContext";
import { apiErrorMessage } from "../api/errors";
import { colors, fontSize, spacing, radius, buttonH } from "../theme";
import { isValidPin } from "../api/authFields";
import type { RootStackParamList } from "../navigation/types";

type Props = NativeStackScreenProps<RootStackParamList, "Login">;

export default function LoginScreen({ navigation }: Props) {
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!username.trim()) {
      Alert.alert("Ошибка", "Введите логин");
      return;
    }
    if (!isValidPin(pin)) {
      Alert.alert("Ошибка", "Введите PIN-код из 4–8 цифр");
      return;
    }
    setLoading(true);
    try {
      await login(username.trim(), pin);
    } catch (err) {
      Alert.alert("Ошибка входа", apiErrorMessage(err, "Неверный логин или PIN-код"));
      setPin("");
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
          <View style={styles.header}>
            <View style={styles.logoCircle}>
              <Text style={styles.logoIcon}>L</Text>
            </View>
            <Text style={styles.logoText}>Lentik</Text>
            <Text style={styles.subtitle}>Семейный мессенджер</Text>
          </View>

          <Text style={styles.label}>Логин</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel="Логин"
            value={username}
            onChangeText={setUsername}
            placeholder="Введите логин"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
          />

          <Text style={styles.label}>PIN-код (4–8 цифр)</Text>
          <TextInput
            accessibilityLabel="PIN-код, от четырёх до восьми цифр"
            style={styles.input}
            value={pin}
            onChangeText={setPin}
            secureTextEntry
            keyboardType="number-pad"
            autoComplete="current-password"
          />

          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.btn, loading && styles.btnDisabled]}
            onPress={handleLogin}
            disabled={loading}
            activeOpacity={0.8}
          >
            <Text style={styles.btnText}>{loading ? "Вхожу..." : "Войти"}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            accessibilityRole="button"
            style={styles.registerLink}
            onPress={() => navigation.navigate("Register")}
          >
            <Text style={styles.registerText}>Нет аккаунта? Зарегистрироваться</Text>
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
