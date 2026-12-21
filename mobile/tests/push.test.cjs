const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const ts = require("typescript");

// Загружаем исходный модуль с заменой нативных зависимостей без эмулятора.
function load(file, modules) {
  const source = readFileSync(join(__dirname, "../src", file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const result = {};
  new Function("require", "exports", outputText)((name) => {
    assert.ok(name in modules, name);
    return modules[name];
  }, result);
  return result;
}

test("регистрация заменяет старый токен, выход дожидается подписки и снимает её", async () => {
  const calls = [];
  let token = "old";
  let start, finish;
  const started = new Promise((resolve) => { start = resolve; });
  const finished = new Promise((resolve) => { finish = resolve; });
  const push = load("push.ts", {
    "react-native": { Platform: { OS: "android" } },
    "expo-constants": { easConfig: { projectId: "project" } },
    "expo-device": { isDevice: true },
    "expo-notifications": {
      AndroidImportance: { HIGH: 4 },
      setNotificationHandler() {},
      setNotificationChannelAsync: async (id) => calls.push(id),
      getPermissionsAsync: async () => ({ granted: false, canAskAgain: true }),
      requestPermissionsAsync: async () => ({ granted: true }),
      getExpoPushTokenAsync: async () => ({ data: "new" }),
    },
    "expo-secure-store": {
      getItemAsync: async () => token,
      setItemAsync: async (_, value) => { token = value; },
      deleteItemAsync: async () => { token = null; },
    },
    "./api/push": {
      unsubscribeExpoPush: async (value) => calls.push("remove " + value),
      subscribeExpoPush: async (value) => {
        start();
        await finished;
        calls.push("add " + value);
      },
    },
  });
  push.startPushRegistration();
  await started;
  const logout = push.stopPushRegistration();
  finish();
  await logout;
  assert.deepEqual(calls, ["lentik", "remove old", "add new", "remove new"]);
  assert.equal(token, null);
});

test("холодный старт, смена семьи, фильтрация чужих и повторных уведомлений", async () => {
  const familyId = "00000000-0000-4000-8000-000000000001";
  const chatId = "00000000-0000-4000-8000-000000000002";
  const reminderId = "00000000-0000-4000-8000-000000000003";
  const startsAt = "2027-01-01T10:00:00Z";
  const routes = [];
  let listener;
  const response = (identifier, data) => ({
    actionIdentifier: "open",
    notification: { date: 1, request: { identifier, content: { data: { userId: "me", ...data } } } },
  });
  const initial = response("1", { type: "chat", familyId, chatId });
  const navigation = { navigate: (...args) => routes.push(args) };
  const { usePushNavigation } = load("navigation/usePushNavigation.ts", {
    react: React,
    "react-native": { Alert: { alert: assert.fail } },
    "@react-navigation/native": { useNavigation: () => navigation },
    "expo-notifications": {
      DEFAULT_ACTION_IDENTIFIER: "open",
      addNotificationResponseReceivedListener(fn) {
        listener = fn;
        return { remove() { listener = null; } };
      },
      getLastNotificationResponseAsync: async () => initial,
      clearLastNotificationResponseAsync: async () => {},
    },
    "../push": { supportsPush: true },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me" } }) },
    "../context/FamilyContext": {
      useFamily() {
        const [currentFamily, selectFamily] = React.useState(null);
        return { familyLoaded: true, currentFamily, selectFamily };
      },
    },
    "../api/chats": { listChats: async () => ({ data: [{ id: chatId, name: "Чат" }] }) },
    "../api/me": { getMyFamilies: async () => ({ data: [{ family_id: familyId }] }) },
  });
  function Screen() {
    usePushNavigation();
    return null;
  }
  let root;
  await act(async () => { root = create(React.createElement(Screen)); });
  assert.equal(routes[0][0], "Main");
  assert.deepEqual(routes[0][1].params.params, { familyId, chatId, chatName: "Чат", pushKey: "1:1" });
  await act(async () => listener(initial));
  await act(async () => listener(response("2", { userId: "other", type: "reminder", reminderId })));
  await act(async () => listener(response("3", { type: "calendar", familyId, startsAt })));
  await act(async () => listener(response("4", { type: "reminder", reminderId })));
  assert.deepEqual(routes.slice(1), [["Calendar", { startsAt }], ["PushReminder", { reminderId }]]);
  await act(async () => root.unmount());
  assert.equal(listener, null);
});

test("длинный чат сразу показывает последнюю строку и обновляется при повторном push", async (t) => {
  let socket;
  const original = global.WebSocket;
  global.WebSocket = class {
    constructor() { socket = this; }
    close() {}
  };
  t.after(() => { global.WebSocket = original; });
  const draft = new (load("context/chatDrafts.ts", {}).ChatDraft)();
  const history = Array.from({ length: 50 }, (_, i) => ({ id: String(i), chat_id: "chat", text: "строка\n".repeat(i % 5 + 1) }));
  const { default: Chat } = load("screens/ChatScreen.tsx", {
    react: React,
    "react-native": {
      View: "View", Text: "Text", FlatList: "FlatList", TextInput: "TextInput",
      TouchableOpacity: "TouchableOpacity", ActivityIndicator: "ActivityIndicator",
      KeyboardAvoidingView: "KeyboardAvoidingView", Platform: { OS: "android" },
      StyleSheet: { create: (styles) => styles },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "../api/chats": { getMessages: async () => ({ data: history.slice(-50) }) },
    "../api/auth": { getWsTicket: async () => "ticket" },
    "../api/errors": {}, "../config": { API_BASE_URL: "https://example.test" },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me" } }) },
    "../components/MessageBubble": "MessageBubble",
    "../theme": load("theme.ts", {}),
  });
  const screen = (pushKey) => React.createElement(Chat, {
    draft, route: { params: { chatId: "chat", familyId: "family", chatName: "Чат", pushKey } },
  });
  let root;
  await act(async () => { root = create(screen("first")); });
  const list = () => root.root.findByType("FlatList");
  const first = list();
  assert.equal(first.props.inverted, true);
  assert.deepEqual(first.props.data, history.slice().reverse());
  history.push({ id: "50", chat_id: "chat", text: "Новое сообщение" });
  await act(async () => { root.update(screen("second")); });
  assert.notEqual(list(), first);
  assert.equal(list().props.data[0].id, "50");
  const event = { data: JSON.stringify({ type: "new_message", message: { id: "51", chat_id: "chat", text: "Онлайн" } }) };
  await act(async () => {
    socket.onmessage(event);
    socket.onmessage(event);
  });
  assert.deepEqual(list().props.data.slice(0, 3).map((item) => item.id), ["51", "50", "49"]);
  await act(async () => root.unmount());
});
