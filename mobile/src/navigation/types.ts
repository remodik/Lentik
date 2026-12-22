import type { NavigatorScreenParams } from "@react-navigation/native";

// Param-списки навигации (React Navigation). Держим маршруты типизированными.

export type RootStackParamList = {
  Login: undefined;
  Register: undefined;
  FamilySelect: undefined;
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  Calendar: { startsAt?: string } | undefined;
  Notes: undefined;
  PushReminder: { reminderId: string };
};

export type ChatStackParamList = {
  ChatsList: undefined;
  Chat: { chatId: string; chatName: string; familyId: string; pushKey?: string };
};

export type MainTabParamList = {
  Chats: NavigatorScreenParams<ChatStackParamList> | undefined;
  Gallery: undefined;
  Reminders: undefined;
  Budget: undefined;
  Profile: undefined;
};
