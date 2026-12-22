import React, { createContext, useContext, useEffect, useState } from "react";
import { View, ActivityIndicator } from "react-native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";

import { usePushNavigation } from "./usePushNavigation";
import { ChatDrafts } from "../context/chatDrafts";
import { useReducedMotion } from "../components/AccessibleModal";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";
import { colors, fontSize } from "../theme";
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
import GalleryScreen from "../screens/GalleryScreen";
import BudgetScreen from "../screens/BudgetScreen";
import RemindersScreen from "../screens/RemindersScreen";
import ProfileScreen from "../screens/ProfileScreen";
import CalendarScreen from "../screens/CalendarScreen";
import NotesScreen from "../screens/NotesScreen";
import PushReminderScreen from "../screens/PushReminderScreen";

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

function MainTabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: {
          backgroundColor: colors.white,
          borderTopColor: colors.border,
          height: 70,
          paddingBottom: 10,
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontSize: fontSize.sm,
          fontWeight: "600",
        },
        tabBarIcon: ({ focused, color }) => {
          const icons: Record<string, IconName> = {
            Chats: focused ? "chatbubbles" : "chatbubbles-outline",
            Gallery: focused ? "images" : "images-outline",
            Reminders: focused ? "alarm" : "alarm-outline",
            Budget: focused ? "wallet" : "wallet-outline",
            Profile: focused ? "person" : "person-outline",
          };
          const name: IconName = icons[route.name] ?? "ellipse-outline";
          return <Ionicons name={name} size={28} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Chats" component={ChatsStack} options={{ title: "Чаты" }} />
      <Tab.Screen name="Gallery" component={GalleryScreen} options={{ title: "Галерея" }} />
      <Tab.Screen name="Reminders" component={RemindersScreen} options={{ title: "Напоминания" }} />
      <Tab.Screen name="Budget" component={BudgetScreen} options={{ title: "Бюджет" }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: "Профиль" }} />
    </Tab.Navigator>
  );
}

export default function RootNavigator() {
  const { user, loading } = useAuth();
  usePushNavigation();
  const reduceMotion = useReducedMotion();
  const { currentFamily, familyLoaded, clearFamily } = useFamily();

  // Сохранённая семья нужна при открытии пуша после холодного старта.
  useEffect(() => {
    if (!loading && familyLoaded && !user && currentFamily) void clearFamily();
  }, [loading, familyLoaded, user, currentFamily, clearFamily]);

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
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <SessionDrafts key={user?.id}>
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
                <RootStack.Screen name="Notes" component={NotesScreen} />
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
    </SessionDrafts>
  );
}
