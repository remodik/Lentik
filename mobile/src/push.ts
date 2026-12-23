import { NativeModules, Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { subscribeExpoPush, unsubscribeExpoPush } from "./api/push";

const PUSH_TOKEN_KEY = "lentik_expo_push_token";
const CHANNEL_ID = "lentik";
let pendingSubscription: Promise<void> | undefined;
let registration: AbortController | undefined;

export const supportsPush = Device.isDevice && (Platform.OS === "android" || Platform.OS === "ios");

if (supportsPush) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

const androidCalls = Platform.OS === "android" && NativeModules?.LentikCalls;

export function startPushRegistration(userId: string) {
  if (androidCalls) androidCalls.setUser(userId);
  registration?.abort();
  const controller = new AbortController();
  registration = controller;
  void register(controller.signal).catch(() => {
    if (!controller.signal.aborted) console.warn("Не удалось зарегистрировать push-уведомления");
  });
  return () => controller.abort();
}

async function register(signal: AbortSignal) {
  if (!supportsPush) return;
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== "string" || !projectId) return;

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: "Уведомления Лентик", importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let permission = await Notifications.getPermissionsAsync();
  // Android 13+ может вернуть denied до первого системного запроса.
  const shouldRequest = Platform.OS === "android"
    ? !permission.granted && permission.canAskAgain
    : permission.status === "undetermined";
  if (shouldRequest && !signal.aborted) {
    permission = await Notifications.requestPermissionsAsync();
  }
  if (signal.aborted) return;
  if (!permission.granted && permission.ios?.status !== Notifications.IosAuthorizationStatus.PROVISIONAL) {
    await removeRegisteredToken();
    return;
  }

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  const previous = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
  if (signal.aborted) return;
  const operation = (async () => {
    if (previous && previous !== token) await unsubscribeExpoPush(previous);
    if (signal.aborted) return;
    await SecureStore.setItemAsync(PUSH_TOKEN_KEY, token);
    if (signal.aborted) return;
    await subscribeExpoPush(token, !!androidCalls);
  })();
  pendingSubscription = operation;
  try {
    await operation;
  } finally {
    if (pendingSubscription === operation) pendingSubscription = undefined;
  }
}

async function removeRegisteredToken() {
  const token = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
  if (!token) return;
  await unsubscribeExpoPush(token);
  await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY);
}

export async function stopPushRegistration() {
  if (androidCalls) androidCalls.setUser(null);
  registration?.abort();
  await pendingSubscription?.catch(() => {});
  await removeRegisteredToken();
}
