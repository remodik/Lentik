import React, { createContext, useContext, useEffect, useState } from "react";
import { View, Text, Pressable, ScrollView, ActivityIndicator, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";

import { usePushNavigation } from "./usePushNavigation";
import { ChatDrafts } from "../context/chatDrafts";
import { ActionButton, familyScreenStyles as ui } from "../components/FamilyScreenControls";
import { useReducedMotion } from "../components/AccessibleModal";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import { colors, fontSize, radius, spacing } from "../theme";
import type {
  RootStackParamList,
  ChatStackParamList,
  MainTabParamList,
} from "./types";

import LoginScreen from "../screens/LoginScreen";
import RegisterScreen from "../screens/RegisterScreen";
import FamilySelectScreen from "../screens/FamilySelectScreen";
import ChatsListScreen from "../screens/ChatsListScreen";
import ChatScreen from "../screens/ChatScreen";
import PlansScreen from "../screens/PlansScreen";
import GalleryScreen from "../screens/GalleryScreen";
import BudgetScreen from "../screens/BudgetScreen";
import RemindersScreen from "../screens/RemindersScreen";
import ProfileScreen from "../screens/ProfileScreen";
import CalendarScreen from "../screens/CalendarScreen";
import NotesScreen from "../screens/NotesScreen";
import PushReminderScreen from "../screens/PushReminderScreen";

import { FamilySocketProvider } from "../hooks/useFamilyEvent";
import { NotificationsProvider } from "../context/Notifications";
import CallProvider from "../components/CallProvider";
import WishlistsScreen from "../screens/WishlistsScreen";
import TimeCapsulesScreen from "../screens/TimeCapsulesScreen";
import AchievementsScreen from "../screens/AchievementsScreen";
import FamilySettingsScreen from "../screens/FamilySettingsScreen";
import AccountScreen from "../screens/AccountScreen";
import TreeScreen from "../screens/TreeScreen";
import BotsScreen from "../screens/BotsScreen";
import AdminScreen from "../screens/AdminScreen";
import ChannelsScreen from "../screens/ChannelsScreen";
import NotificationsScreen from "../screens/NotificationsScreen";

function FamilySession({ children, currentCall }: React.ComponentProps<typeof CallProvider>) {
  const { currentFamily } = useFamily();
  const { user } = useAuth();
  if (!user || !currentFamily) return <>{children}</>;
  return (
    <FamilySocketProvider key={currentFamily.family_id}>
      <CallProvider currentCall={currentCall}><NotificationsProvider>{children}</NotificationsProvider></CallProvider>
    </FamilySocketProvider>
  );
}

type IconName = keyof typeof Ionicons.glyphMap;

const RootStack = createNativeStackNavigator<RootStackParamList>();
const ChatStack = createNativeStackNavigator<ChatStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

const DraftsContext = createContext<ChatDrafts | null>(null);

// Черновики живут до выхода из аккаунта, включая переход по push в другую семью.
function SessionDrafts({ children }: { children: React.ReactNode }) {
  const [drafts] = useState(() => new ChatDrafts());
  return <DraftsContext.Provider value={drafts}>{children}</DraftsContext.Provider>;
}

function ChatsStack() {
  const drafts = useContext(DraftsContext);
  if (!drafts) throw new Error("Нет хранилища черновиков");
  const reduceMotion = useReducedMotion();
  const { user } = useAuth();
  return (
    <ChatStack.Navigator screenOptions={{ headerShown: false, animation: reduceMotion ? "none" : "default" }}>
      <ChatStack.Screen name="ChatsList" component={ChatsListScreen} />
      <ChatStack.Screen name="Chat" getId={({ params }) => params.chatId}>
        {props => {
          const { familyId, chatId } = props.route.params;
          const owner = user?.id ?? "";
          return <ChatScreen {...props} key={JSON.stringify([owner, familyId, chatId])}
            draft={drafts.get(owner, familyId, chatId)} />;
        }}
      </ChatStack.Screen>
    </ChatStack.Navigator>
  );
}

const tabs: Record<keyof MainTabParamList, { label: string; icon: IconName; selected: IconName }> = {
  Chats: { label: "Чаты", icon: "chatbubbles-outline", selected: "chatbubbles" },
  Plans: { label: "Планы", icon: "calendar-outline", selected: "calendar" },
  Gallery: { label: "Фото", icon: "images-outline", selected: "images" },
  Profile: { label: "Семья", icon: "people-outline", selected: "people" },
};

function MainTabs() {
  const { bottom, left, right } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  // Фон охватывает значок и подпись вместе. Высота учитывает размер строки и системную панель.
  const labelSize = Math.min(fontSize.sm * fontScale, (width - 2 * Math.max(left, right)) / 18, 24);
  const lineHeight = Math.ceil(labelSize * 1.35);
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        title: tabs[route.name].label,
        tabBarHideOnKeyboard: true,
        tabBarStyle: {
          backgroundColor: colors.surface, borderTopColor: colors.border,
          height: 50 + lineHeight + bottom, paddingBottom: 4 + bottom, paddingTop: 4,
        },
        tabBarButton: ({ accessibilityState, accessibilityRole, onPress, onLongPress, testID }) => {
          const tab = tabs[route.name];
          const selected = !!accessibilityState?.selected;
          const color = selected ? colors.primaryDark : colors.textSecondary;
          return (
            <Pressable onPress={onPress} onLongPress={onLongPress} testID={testID}
              accessibilityLabel={tab.label} accessibilityState={accessibilityState} accessibilityRole={accessibilityRole}
              style={({ pressed }) => ({
                flex: 1, marginHorizontal: 3, borderRadius: radius.md, justifyContent: "center", alignItems: "center",
                backgroundColor: selected || pressed ? colors.surfaceWarm : colors.surface,
              })}>
              <Ionicons name={selected ? tab.selected : tab.icon} size={26} color={color} allowFontScaling={false} />
              <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit
                style={{ color, lineHeight, fontSize: labelSize, fontWeight: selected ? "700" : "500" }}>
                {tab.label}
              </Text>
            </Pressable>
          );
        },
      })}
    >
      <Tab.Screen name="Chats" component={ChatsStack} />
      <Tab.Screen name="Plans" component={PlansScreen} />
      <Tab.Screen name="Gallery" component={GalleryScreen} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

export default function RootNavigator() {
  const { user, loading, restoreFailed, retryRestore } = useAuth();
  const currentCall = React.useRef<string>();
  usePushNavigation(currentCall);
  const reduceMotion = useReducedMotion();
  const { currentFamily, familyLoaded, clearFamily } = useFamily();

  // Сохранённая семья нужна при открытии пуша после холодного старта.
  useEffect(() => {
    if (!loading && !restoreFailed && familyLoaded && !user && currentFamily) void clearFamily();
  }, [loading, restoreFailed, familyLoaded, user, currentFamily, clearFamily]);

  if (restoreFailed) {
    return (
      <SafeAreaView style={ui.safe}>
        <ScrollView contentContainerStyle={{
          flexGrow: 1, justifyContent: "center", gap: spacing.md, padding: spacing.lg,
        }}>
          <Text accessibilityRole="alert" style={ui.title}>Не удалось проверить вход</Text>
          <Text style={ui.text}>Проверьте подключение к интернету и попробуйте ещё раз.</Text>
          <ActionButton label={loading ? "Проверяем…" : "Повторить"} disabled={loading} onPress={retryRestore} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (loading || !familyLoaded) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: colors.background,
        }}
      >
        <ActivityIndicator accessibilityLabel="Проверяем вход" size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <SessionDrafts key={user?.id}>
      <FamilySession currentCall={currentCall}>
      <RootStack.Navigator
        screenOptions={{ headerShown: false, animation: reduceMotion ? "none" : "slide_from_right" }}
      >
        {!user ? (
          <>
            <RootStack.Screen name="Login" component={LoginScreen} />
            <RootStack.Screen name="Register" component={RegisterScreen} />
          </>
        ) : (
          <>
            {currentFamily ? (
              <RootStack.Group navigationKey={currentFamily.family_id}>
                <RootStack.Screen name="Main" component={MainTabs} />
                <RootStack.Screen name="Calendar" component={CalendarScreen} />
                <RootStack.Screen name="Reminders" component={RemindersScreen} />
                <RootStack.Screen name="Budget" component={BudgetScreen} />
                <RootStack.Screen name="Notes" component={NotesScreen} />
                <RootStack.Screen name="Wishlists" component={WishlistsScreen} />
                <RootStack.Screen name="TimeCapsules" component={TimeCapsulesScreen} />
                <RootStack.Screen name="Achievements" component={AchievementsScreen} />
                <RootStack.Screen name="FamilySettings" component={FamilySettingsScreen} />
                <RootStack.Screen name="Account" component={AccountScreen} />
                <RootStack.Screen name="Tree" component={TreeScreen} />
                <RootStack.Screen name="Bots" component={BotsScreen} />
                {user.is_developer && <RootStack.Screen name="Admin" component={AdminScreen} />}
                <RootStack.Screen name="Channels" component={ChannelsScreen} />
                <RootStack.Screen name="Notifications" component={NotificationsScreen} />
              </RootStack.Group>
            ) : (
              <RootStack.Screen name="FamilySelect" component={FamilySelectScreen} />
            )}
            <RootStack.Screen
              name="PushReminder"
              component={PushReminderScreen}
              getId={({ params }) => params.reminderId}
            />
          </>
        )}
      </RootStack.Navigator>
      </FamilySession>
    </SessionDrafts>
  );
}
