import client from "./client";

export const subscribeExpoPush = (expoPushToken: string, androidCalls = false) =>
  client.post<void>("/me/push/expo/subscribe", { expo_push_token: expoPushToken, android_calls: androidCalls });

export const unsubscribeExpoPush = (expoPushToken: string) =>
  client.post<void>("/me/push/expo/unsubscribe", { expo_push_token: expoPushToken }, { timeout: 5000 });
