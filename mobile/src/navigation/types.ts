import type { NavigatorScreenParams } from "@react-navigation/native";

// Param-списки навигации (React Navigation). Держим маршруты типизированными.

export type RootStackParamList = {
  Login: undefined;
  Register: undefined;
  FamilySelect: undefined;
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  Calendar: { startsAt?: string } | undefined;
  Notes: undefined;
  Reminders: undefined;
  Budget: undefined;
  Wishlists: undefined;
  TimeCapsules: undefined;
  Achievements: undefined;
  FamilySettings: undefined;
  Account: undefined;
  Tree: undefined;
  Bots: undefined;
  Admin: undefined;
  Channels: undefined;
  Notifications: undefined;
  PushReminder: { reminderId: string; pushKey: string };
};

export type ChatStackParamList = {
  ChatsList: undefined;
  Chat: { chat?: import("../api/types").Chat; chatId: string; chatName: string; familyId: string; pushKey?: string };
};

export type MainTabParamList = {
  Chats: NavigatorScreenParams<ChatStackParamList> | undefined;
  Gallery: undefined;
  Reminders: undefined;
  Budget: undefined;
  Profile: undefined;
};
