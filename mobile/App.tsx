import React from "react";
import { NavigationContainer } from "@react-navigation/native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { AuthProvider } from "./src/context/AuthContext";
import { FamilyProvider } from "./src/context/FamilyContext";
import RootNavigator from "./src/navigation/RootNavigator";
import { colors } from "./src/theme";

export default function App() {
  return (
    <SafeAreaProvider style={{ backgroundColor: colors.background }}>
      <StatusBar style="dark" />
      <AuthProvider>
        <FamilyProvider>
          <NavigationContainer>
            <RootNavigator />
          </NavigationContainer>
        </FamilyProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
