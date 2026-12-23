import React, { useEffect, useSyncExternalStore } from "react";
import { AppRegistry, Platform } from "react-native";
import LockCallScreen from "./src/calls/LockCallScreen";
import { declineCall } from "./src/calls/invitation";
import * as SecureStore from "expo-secure-store";
import { NavigationContainer, DefaultTheme, DarkTheme } from "@react-navigation/native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { AuthProvider } from "./src/context/AuthContext";
import { FamilyProvider } from "./src/context/FamilyContext";
import RootNavigator from "./src/navigation/RootNavigator";
import { colors, appearanceKey, applyAppearance, watchAppearance, readAppearance } from "./src/theme";

if (Platform.OS === "android") {
  AppRegistry.registerComponent("LentikLockCall", () => LockCallScreen);
  AppRegistry.registerHeadlessTask("LentikDecline", () => declineCall);
}

export default function App() {
  const appearance = useSyncExternalStore(watchAppearance, readAppearance);
  useEffect(() => {
    const initial = readAppearance();
    void SecureStore.getItemAsync(appearanceKey).then(value => {
      if (value && initial === readAppearance()) applyAppearance(JSON.parse(value));
    }).catch(() => {});
  }, []);
  const dark = appearance.theme === "dark" || appearance.theme === "cyberpunk";
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = { ...base, colors: { ...base.colors, background: colors.background, card: colors.surface, text: colors.text } };
  return (
    <SafeAreaProvider style={{ backgroundColor: colors.background }}>
      <StatusBar style={dark ? "light" : "dark"} backgroundColor={colors.background} />
      <AuthProvider>
        <FamilyProvider>
          <NavigationContainer theme={theme}>
            <RootNavigator />
          </NavigationContainer>
        </FamilyProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
