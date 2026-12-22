import client from "./client";

export const subscribeExpoPush = (expoPushToken: string) =>
  client.post<void>("/me/push/expo/subscribe", { expo_push_token: expoPushToken });

export const unsubscribeExpoPush = (expoPushToken: string) =>
  client.post<void>("/me/push/expo/unsubscribe", { expo_push_token: expoPushToken }, { timeout: 5000 });
