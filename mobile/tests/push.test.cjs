const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

test("регистрация заменяет старый токен, выход дожидается подписки и снимает её", async () => {
  const calls = [];
  let token = "old";
  let start, finish;
  const started = new Promise((resolve) => { start = resolve; });
  const finished = new Promise((resolve) => { finish = resolve; });
  const push = load("push.ts", {
    "react-native": { Platform: { OS: "android" }, NativeModules: {
      LentikCalls: { setUser: userId => calls.push(userId) },
    } },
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
      subscribeExpoPush: async (value, androidCalls) => {
        assert.equal(androidCalls, true);
        start();
        await finished;
        calls.push("add " + value);
      },
    },
  });
  push.startPushRegistration("user");
  await started;
  const logout = push.stopPushRegistration();
  finish();
  await logout;
  assert.deepEqual(calls, ["user", "lentik", "remove old", null, "add new", "remove new"]);
  assert.equal(token, null);
});

test("холодный старт, смена семьи, фильтрация чужих и повторных уведомлений", async () => {
  const familyId = "00000000-0000-4000-8000-000000000001";
  const chatId = "00000000-0000-4000-8000-000000000002";
  const reminderId = "00000000-0000-4000-8000-000000000003";
  const otherFamilyId = "00000000-0000-4000-8000-000000000004";
  const startsAt = "2027-01-01T10:00:00Z";
  const routes = [];
  const call = { current: undefined };
  const prompts = [];
  let listener;
  const response = (identifier, data) => ({
    actionIdentifier: "open",
    notification: { date: 1, request: { identifier, content: { data: { userId: "me", ...data } } } },
  });
  const initial = response("1", { type: "chat", familyId, chatId });
  const navigation = { navigate: (...args) => routes.push(args) };
  const { usePushNavigation } = load("navigation/usePushNavigation.ts", {
    react: React,
    "react-native": { Alert: { alert: (_, __, buttons) => prompts.push(buttons) } },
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
    "../api/me": { getMyFamilies: async () => ({ data: [{ family_id: familyId }, { family_id: otherFamilyId }] }) },
  });
  function Screen() {
    usePushNavigation(call);
    return null;
  }
  let root;
  await act(async () => { root = create(React.createElement(Screen)); });
  assert.equal(routes[0][0], "Main");
  assert.deepEqual(routes[0][1].params.params, { familyId, chatId, chatName: "Чат", pushKey: "1:1", chat: { id: chatId, name: "Чат" } });
  await act(async () => listener(initial));
  call.current = "call-a";
  await act(async () => listener(response("2", { userId: "other", type: "reminder", reminderId })));
  await act(async () => listener(response("3", { type: "calendar", familyId, startsAt })));
  await act(async () => listener(response("4", { type: "reminder", reminderId })));
  await act(async () => listener(response("5", { type: "reminder", reminderId })));
  assert.deepEqual(routes.slice(1), [
    ["Calendar", { startsAt }],
    ["PushReminder", { reminderId, pushKey: "4:1" }],
    ["PushReminder", { reminderId, pushKey: "5:1" }],
  ]);
  assert.equal(prompts.length, 0);
  const otherFamily = { type: "calendar", familyId: otherFamilyId, startsAt };
  await act(async () => listener(response("6", otherFamily)));
  assert.equal(routes.length, 4);
  await act(async () => prompts.shift().find(button => button.style === "cancel").onPress());
  assert.equal(routes.length, 4);
  await act(async () => listener(response("7", otherFamily)));
  call.current = "call-b";
  await act(async () => prompts.shift().find(button => button.style === "destructive").onPress());
  assert.equal(routes.length, 4);
  await act(async () => listener(response("8", otherFamily)));
  await act(async () => prompts.shift().find(button => button.style === "destructive").onPress());
  assert.deepEqual(routes.slice(4), [["Calendar", { startsAt }]]);
  await act(async () => root.unmount());
  assert.equal(listener, null);
});

function message(id, text = String(id)) {
  return { id: String(id), chat_id: "chat", text, created_at: new Date(id * 1000).toISOString() };
}

function rows(count) {
  return Array.from({ length: count }, (_, i) => message(i));
}

async function chat(t, history, { getMessages, getWsTicket, rights = { base: 7 }, room, reload = () => {} } = {}) {
  const sockets = [];
  const original = global.WebSocket;
  global.WebSocket = class {
    static OPEN = 1;
    constructor(url) { this.url = url; sockets.push(this); }
    open() { this.readyState = 1; this.onopen(); }
    event(data) { this.onmessage({ data: JSON.stringify(data) }); }
    close(code = 1000) { this.readyState = 3; this.onclose?.({ code }); }
  };
  t.after(() => { global.WebSocket = original; });
  const draft = new (load("context/chatDrafts.ts", {}).ChatDraft)();
  const api = {
    getMessages: getMessages ?? (async (_, __, limit = 50, beforeId) => {
      const end = beforeId ? history.findIndex(item => item.id === beforeId) : history.length;
      return { data: history.slice(Math.max(0, end - limit), end) };
    }),
  };
  const auth = { getWsTicket: getWsTicket ?? (async () => "ticket-" + sockets.length) };
  const config = { API_BASE_URL: "https://example.test" };
  let resume;
  const native = {
    AppState: { addEventListener(_, listener) {
      resume = () => listener("active");
      return { remove() { resume = null; } };
    } },
    View: "View", Text: "Text", FlatList: "FlatList", TextInput: "TextInput",
    TouchableOpacity: "TouchableOpacity", ActivityIndicator: "ActivityIndicator",
    Keyboard: { dismiss() {} }, KeyboardAvoidingView: "KeyboardAvoidingView", Platform: { OS: "android" },
    StyleSheet: { create: (styles) => styles },
  };
  const modules = {
    react: React, "react-native": native, axios: require("axios"),
    "../api/chats": api, "../api/auth": auth, "../config": config,
  };
  const { default: Chat } = load("screens/ChatScreen.tsx", {
    ...modules,
    "../hooks/useChatHistory": load("hooks/useChatHistory.ts", modules),
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me" } }) },
    "../components/MessageBubble": "MessageBubble",
    "@react-navigation/native": { useIsFocused: () => true },
    "../hooks/useFamilyDetails": { useFamilyDetails: () => {
      const [, refresh] = React.useReducer(n => n + 1, 0);
      return { rights, reload: React.useCallback(() => { reload(); refresh(); }, []) };
    } },
    "../hooks/useFamilyEvent": { useFamilyEvent() {} },
    "../components/CallProvider": { CallButton: "CallButton" },
    "../components/ChatActions": "ChatActions",
    "../components/RoomAccess": ({ children }) => children,
    "../components/ChatComposer": "ChatComposer",
    "../components/BotActions": { BotDialog: "BotDialog" },
    "./ProfileScreen": { MemberProfile: "MemberProfile" },
    "../theme": load("theme.ts", {}),
  });
  const screen = (pushKey) => React.createElement(Chat, {
    draft, route: { params: { chatId: "chat", familyId: "family", chatName: "Чат", pushKey, chat: room } },
  });
  let root;
  await act(async () => { root = create(screen("first")); });
  t.after(() => act(async () => root.unmount()));
  if (sockets.length) await act(async () => sockets[0].open());
  return {
    root, sockets,
    resume: () => act(async () => resume()),
    push: (key) => act(async () => root.update(screen(key))),
    list: () => root.root.findByType("FlatList"),
  };
}

test("У стрелки назад осталось доступное имя, меню открывается и закрывается поверх чата", async t => {
  const { root } = await chat(t, rows(1));
  const back = root.root.findByProps({ accessibilityLabel: "К списку чатов" });
  assert.equal(back.findAllByType("Text").length, 0);
  act(() => root.root.findByProps({ accessibilityLabel: "Поиск и настройки чата" }).props.onPress());
  act(() => root.root.findByType("ChatActions").props.close());
  assert.equal(root.root.findAllByType("ChatActions").length, 0);
});

test("длинный чат сразу показывает последнюю строку и обновляется при повторном push", async t => {
  const history = rows(50);
  const { list, push, sockets } = await chat(t, history);
  const first = list();
  assert.equal(first.props.inverted, true);
  assert.deepEqual(first.props.data, history.slice().reverse());
  history.push(message(50, "Новое сообщение"));
  await push("second");
  assert.notEqual(list(), first);
  assert.equal(list().props.data[0].id, "50");
  const event = { type: "new_message", message: message(51, "Онлайн") };
  await act(async () => {
    sockets[0].event(event);
    sockets[0].event(event);
  });
  assert.deepEqual(list().props.data.slice(0, 3).map(item => item.id), ["51", "50", "49"]);
});

test("пустая история после push очищает удалённые записи, сохраняя новые события", async t => {
  let answer;
  let request = Promise.resolve({ data: rows(3) });
  const { root, list, push, sockets } = await chat(t, [], { getMessages: () => request });
  request = new Promise(resolve => { answer = resolve; });
  await push("second");
  await act(async () => {
    sockets[0].event({ type: "new_message", message: message(4) });
    answer({ data: [] });
  });
  assert.deepEqual(list().props.data, [message(4)]);
  await push("third");
  assert.equal(root.root.findAllByType("FlatList").length, 0);
});

test("за время запроса не теряются правки и удаления, чужой чат пропускается", async t => {
  let answer;
  const { sockets, list } = await chat(t, [], {
    getMessages: () => new Promise(resolve => { answer = resolve; }),
  });
  await act(async () => {
    sockets[0].event({ type: "message_deleted", message_id: "1" });
    sockets[0].event({ type: "message_edited", message: { id: "2", text: "Правка" } });
    sockets[0].event({ type: "new_message", message: { ...message(4), chat_id: "other" } });
    answer({ data: rows(3) });
  });
  assert.deepEqual(list().props.data.map(m => m.text), ["Правка", "0"]);
});

test("сообщение до первой загрузки не обрезает историю при повторном push", async t => {
  let answer;
  const { sockets, list, push } = await chat(t, [], {
    getMessages: () => new Promise(resolve => { answer = resolve; }),
  });
  await act(async () => sockets[0].event({ type: "new_message", message: message(4) }));
  const previous = answer;
  await push("second");
  await act(async () => {
    answer({ data: rows(5) });
    previous({ data: [] });
  });
  assert.deepEqual(list().props.data, rows(5).reverse());
});

test("после разрыва новый тикет и все страницы пропуска, старые сообщения доступны по кнопке", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const history = rows(87);
  const { list, sockets } = await chat(t, history);
  assert.equal(list().props.data.length, 50);
  await act(async () => { sockets[0].close(1006); });
  history.splice(0, history.length, ...rows(209));
  history.splice(49, 1);
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(sockets.length, 2);
  assert.match(sockets[1].url, /ticket=ticket-1$/);
  await act(async () => { sockets[1].open(); });
  const loaded = list().props.data;
  assert.equal(loaded.length, 171);
  assert.deepEqual(loaded, history.slice(-loaded.length).reverse());
  await act(async () => list().props.ListFooterComponent.props.onPress());
  assert.deepEqual(list().props.data, history.slice().reverse());
});

test("при отказе в доступе закрывает чат и игнорирует запоздалый ответ", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let answer;
  let request = Promise.resolve({ data: rows(2) });
  const { root, sockets, push } = await chat(t, [], { getMessages: () => request });
  request = new Promise(resolve => { answer = resolve; });
  await push("latest");
  await act(async () => {
    sockets[0].close(4003);
    answer({ data: rows(10) });
    t.mock.timers.tick(30000);
  });
  assert.equal(sockets.length, 1);
  assert.equal(root.root.findAllByType("FlatList").length, 0);
  assert.equal(root.root.findAllByType("TextInput").length, 0);
});

test("Без права на историю доступны только новые сообщения и разрешённая отправка", async t => {
  let requests = 0;
  const rights = { base: 7, chats: { chat: 5 } };
  const room = { id: "chat", pinned_message_id: "old", pinned_message: { preview_text: "Старый текст" } };
  const { root, sockets, list, push, resume } = await chat(t, [], {
    rights, room, getMessages: async () => { requests++; return { data: rows(1) }; },
  });
  await resume();
  await push("second");
  assert.equal(requests, 0);
  assert.ok(!JSON.stringify(root.toJSON()).includes("Старый текст"));
  act(() => sockets[0].event({ type: "new_message", message: message(2) }));
  act(() => root.root.findByType("ChatComposer").props.receive(message(3)));
  assert.deepEqual(list().props.data.map(row => row.id), ["3", "2"]);
  rights.chats.chat = 0;
  await push("third");
  assert.equal(sockets[0].readyState, 3);
  assert.equal(root.root.findAllByType("ChatComposer").length, 0);
  assert.equal(root.root.findAllByType("FlatList").length, 0);
});

test("Отзыв истории удаляет прошлые сообщения и закрывает поиск без запрета отправки", async t => {
  const rights = { base: 7 };
  const { root, sockets, push, list } = await chat(t, rows(2), { rights });
  assert.equal(list().props.data.length, 2);
  act(() => root.root.findByProps({ accessibilityLabel: "Поиск и настройки чата" }).props.onPress());
  rights.base = 5;
  await push("again");
  assert.equal(sockets[0].readyState, 3);
  assert.equal(root.root.findAllByType("FlatList").length, 0);
  assert.equal(root.root.findAllByType("ChatActions").length, 0);
  assert.ok(root.root.findByType("ChatComposer").props.canWrite);
});

test("При возврате из фона отказ в истории вызывает перепроверку прав перед возобновлением отправки", async t => {
  const rights = { base: 7 };
  let allowed = true, checks = 0;
  const { root, sockets, resume, list } = await chat(t, [], {
    rights,
    getMessages: async () => {
      if (!allowed) throw { isAxiosError: true, response: { status: 403 } };
      return { data: rows(2) };
    },
    reload: () => { checks++; rights.base = 5; },
  });
  assert.equal(list().props.data.length, 2);
  allowed = false;
  await resume();
  assert.equal(checks, 1);
  assert.equal(sockets[0].readyState, 3);
  assert.equal(root.root.findAllByType("FlatList").length, 0);
  assert.ok(root.root.findByType("ChatComposer").props.canWrite);
  act(() => sockets[1].open());
  act(() => sockets[1].event({ type: "new_message", message: message(4) }));
  assert.deepEqual(list().props.data.map(row => row.id), ["4"]);
});

test("HTTP 403 при обновлении скрывает прежние сообщения и прекращает подключение", async t => {
  let allowed = true;
  const { root, sockets, push } = await chat(t, [], { getMessages: async () => {
    if (!allowed) throw { isAxiosError: true, response: { status: 403 } };
    return { data: rows(2) };
  } });
  allowed = false;
  await push("again");
  assert.equal(sockets[0].readyState, 3);
  assert.equal(root.root.findAllByType("FlatList").length, 0);
  assert.equal(root.root.findAllByType("ChatComposer").length, 0);
});

test("после сбоя выдачи тикета приложение повторяет попытку и сверяет историю при возврате из фона", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let attempts = 0;
  const history = rows(3);
  const { root, sockets, resume, list } = await chat(t, history, {
    getWsTicket: async () => ++attempts > 1 ? "new-ticket" : null,
  });
  assert.deepEqual(list().props.data, rows(3).reverse());
  assert.equal(sockets.length, 0);
  await act(async () => t.mock.timers.tick(1000));
  assert.equal(sockets.length, 1);
  await act(async () => sockets[0].open());
  history.splice(1, 1);
  history.push(message(3));
  await resume();
  assert.deepEqual(list().props.data, history.slice().reverse());
  await act(async () => { sockets[0].close(1006); });
  await act(async () => root.unmount());
  await act(async () => t.mock.timers.tick(30000));
  assert.equal(attempts, 2);
});

test("после ошибки загрузки предыдущих сообщений повторяет запрос от той же границы", async t => {
  const history = rows(54);
  let attempt = 0;
  const { root, list } = await chat(t, history, {
    getMessages: async (_, __, limit, before) => {
      if (!before) return { data: history.slice(-limit) };
      assert.equal(before, "4");
      if (++attempt === 1) throw new Error("Сбой сети");
      return { data: history.slice(0, 4) };
    },
  });
  await act(async () => list().props.ListFooterComponent.props.onPress());
  assert.equal(list().props.data.length, 50);
  const retry = root.root.findByProps({ children: "Не удалось загрузить историю. Повторить" });
  await act(async () => retry.parent.props.onPress());
  assert.deepEqual(list().props.data, history.slice().reverse());
});

test("реакции и отметки прочтения не удваиваются при повторной доставке", async t => {
  const { sockets, list } = await chat(t, rows(1));
  const add = { type: "reaction_added", message_id: "0", emoji: "❤️", user_id: "anya" };
  const read = { type: "messages_read", message_ids: ["0"], user_id: "anya", user_display_name: "Анна" };
  await act(async () => {
    for (const event of [add, add, read, read]) sockets[0].event(event);
  });
  assert.equal(list().props.data[0].reactions[0].count, 1);
  assert.equal(list().props.data[0].readers.length, 1);
  await act(async () => sockets[0].event({ ...add, type: "reaction_removed" }));
  assert.deepEqual(list().props.data[0].reactions, []);
});
