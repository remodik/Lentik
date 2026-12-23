const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");
const native = {
  Text: "Text", View: "View", TouchableOpacity: "Button", Image: "Image", TextInput: "Input",
  Platform: { OS: "android" }, StyleSheet: { create: obj => obj }, Keyboard: { dismiss() {} },
};
const modules = {
  react: React, "react-native": native, "@expo/vector-icons": { Ionicons: "Icon" },
  "../theme": load("theme.ts", {}),
  "../context/AuthContext": { useAuth: () => ({ token: "app_token", user: { id: "me", username: "maya" } }) },
  "../api/attachments": load("api/attachments.ts", {
    "../config": { API_BASE_URL: "https://local.test" },
    "expo-document-picker": {}, "expo-image-picker": {}, "expo-file-system": {},
  }),
};

test("Аватар использует авторизацию только для загрузок Lentik, при ошибке остаются инициалы", t => {
  const { default: Avatar } = load("components/UserAvatar.tsx", modules);
  const avatar = url => React.createElement(Avatar, { url, name: "Анна Петровна" });
  let tree;
  act(() => { tree = create(avatar("https://elsewhere.test/photo.jpg")); });
  t.after(() => act(() => tree.unmount()));
  assert.equal(tree.root.findAllByType("Image").length, 0);
  assert.equal(tree.root.findByType("Text").children[0], "АП");
  act(() => tree.update(avatar("/static/uploads/avatars/anna.jpg")));
  const image = tree.root.findByType("Image");
  assert.deepEqual(image.props.source, {
    uri: "https://local.test/static/uploads/avatars/anna.jpg",
    headers: { Authorization: "Bearer app_token" },
  });
  act(() => image.props.onError());
  assert.equal(tree.root.findByType("Text").children[0], "АП");
  act(() => tree.update(avatar("/static/uploads/avatars/new.jpg")));
  assert.ok(tree.root.findByType("Image"));
});

test("Аватар открывает профиль только у входящих сообщений и скрывается у записей о звонке", t => {
  const { default: Bubble } = load("components/MessageBubble.tsx", {
    ...modules, "./UserAvatar": "Avatar", "./AttachmentView": "Attachment", "./BotActions": {},
  });
  const render = (own, system) => React.createElement(Bubble, {
    message: { created_at: new Date().toISOString(), author_display_name: "Анна",
      author_avatar_url: "/static/uploads/avatars/anna.jpg", system_event: system, text: "Привет" },
    isOwn: own, onProfile: () => { opened++; },
  });
  let tree, opened = 0;
  act(() => { tree = create(render(false)); });
  t.after(() => act(() => tree.unmount()));
  const image = tree.root.findByType("Avatar");
  assert.equal(image.props.url, "/static/uploads/avatars/anna.jpg");
  act(() => image.parent.props.onPress());
  assert.equal(opened, 1);
  act(() => tree.update(render(true)));
  assert.equal(tree.root.findAllByType("Avatar").length, 0);
  act(() => tree.update(render(false, "call_missed")));
  assert.equal(tree.root.findAllByType("Avatar").length, 0);
});

function composer(t, api, reply) {
  const { default: Composer } = load("components/ChatComposer.tsx", {
    ...modules, "../api/chats": api, "../api/client": api,
    "../api/errors": { apiErrorMessage: (_, message) => message },
    "./VoiceRecorder": "VoiceRecorder", "./AttachmentView": { AudioButton: "Listen" },
    "./FamilyScreenControls": { familyScreenStyles: {} },
    "./ChatPopup": { __esModule: true, default: "Modal", ChatMenuItem: "Action" },
  });
  const draft = new (load("context/chatDrafts.ts", {}).ChatDraft)();
  const received = [];
  let tree;
  act(() => { tree = create(React.createElement(Composer, {
    chatId: "chat", familyId: "family", draft, reply, canWrite: true, canAttach: true, canRecord: true,
    cancelReply() {}, receive: msg => received.push(msg),
  })); });
  t.after(() => act(() => tree.unmount()));
  return {
    received, draft, tree, send: () => tree.root.findByProps({ accessibilityLabel: "Отправить сообщение" }),
  };
}

test("Компактный ввод сохраняет размер области нажатия и повторяет ответ после ошибки", async t => {
  let count = 0;
  const { draft, tree, send, received } = composer(t, {
    async sendMessage(...args) {
      assert.deepEqual(args, ["family", "chat", "Буду", "original"]);
      if (!count++) throw Error();
      return { data: { id: "sent" } };
    },
  }, { id: "original", text: "Ждём?" });
  const input = tree.root.findByType("Input");
  assert.equal(input.props.style.minHeight, 40);
  assert.ok(send().props.style.minHeight >= 48);
  assert.equal(send().props.disabled, true);
  act(() => input.props.onChangeText("Буду"));
  await act(async () => send().props.onPress());
  assert.equal(draft.read().text, "Буду");
  assert.equal(draft.read().error, true);
  await act(async () => send().props.onPress());
  assert.equal(draft.read().text, "");
  assert.deepEqual(received, [{ id: "sent" }]);
});

test("Запись не уходит автоматически и отправляется вместе с ID ответа", async t => {
  const real = global.FormData;
  global.FormData = class extends Map { append(key, value) { this.set(key, value); } };
  t.after(() => { global.FormData = real; });
  let request;
  const { tree, send } = composer(t, { post: async (path, form) => {
    request = { path, form };
    return { data: { id: "recording" } };
  } }, { id: "question" });
  act(() => tree.root.findByProps({ accessibilityLabel: "Добавить к сообщению" }).props.onPress());
  const file = { uri: "file:///test.m4a", type: "audio/mp4", name: "test.m4a", size: 400 };
  act(() => tree.root.findByType("VoiceRecorder").props.onRecorded(file));
  assert.equal(request, undefined);
  assert.equal(send().props.disabled, false);
  assert.ok(tree.root.findByType("Listen"));
  await act(async () => send().props.onPress());
  assert.equal(request.path, "/families/family/chats/chat/messages/voice");
  assert.equal(request.form.get("reply_to_id"), "question");
  assert.deepEqual(request.form.get("file"), file);
  assert.equal(send().props.disabled, true);
});

test("Размер текста и палитра обновляются без накопления масштаба", () => {
  const theme = load("theme.ts", {});
  const styles = theme.themedStyles(() => ({ text: { size: theme.fontSize.base, color: theme.colors.text } }));
  const initial = styles.text;
  for (const id of Object.keys(theme.themeNames)) {
    theme.applyAppearance({ theme: id, large: true });
    assert.equal(styles.text.size, 21);
    assert.equal(styles.text.color, theme.colors.text);
    assert.notEqual(theme.colors.background, theme.colors.text);
  }
  theme.applyAppearance({ theme: "warm", large: false });
  assert.deepEqual(styles.text, initial);
});

test("Упоминания других участников не попадают в мои уведомления", () => {
  const { noticeFor } = load("context/Notifications.tsx", {
    react: React, "./AuthContext": {}, "./FamilyContext": {}, "../hooks/useFamilyEvent": {},
  });
  const event = { type: "mention", chat_id: "chat", text: "Привет", mentions: ["maya"] };
  assert.equal(noticeFor(event, "ivan"), undefined);
  assert.equal(noticeFor(event, "maya").chat, "chat");
  assert.ok(!noticeFor(event, "maya").body.includes(event.text));
});

test("Содержимое 18+ монтируется только после проверки даты рождения и согласия для этого раздела", async t => {
  let birthday = "2016-01-01";
  const accepted = new Map();
  const { default: Gate, isAdult } = load("components/RoomAccess.tsx", {
    ...modules,
    "react-native": { ...native, ScrollView: "Scroll", ActivityIndicator: "Spinner" },
    "react-native-safe-area-context": { SafeAreaView: "Safe" },
    "expo-secure-store": {
      getItemAsync: async key => accepted.get(key), setItemAsync: async (key, value) => accepted.set(key, value),
    },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me", birthday } }) },
    "./FamilyScreenControls": { ActionButton: "Action", familyScreenStyles: {} },
  });
  assert.equal(isAdult("2008-07-12", new Date("2026-07-11T23:59:00Z")), false);
  assert.equal(isAdult("2008-07-12", new Date("2026-07-12T00:00:00Z")), true);
  assert.equal(isAdult("2000-02-31"), false);
  const render = id => React.createElement(Gate, { room: { id, is_18plus: true }, back() {} }, React.createElement("Messages"));
  let tree;
  await act(async () => { tree = create(render("room")); });
  t.after(() => act(() => tree.unmount()));
  assert.equal(tree.root.findAllByType("Messages").length, 0);
  assert.equal(tree.root.findAllByProps({ label: "Открыть" }).length, 0);
  birthday = "1975-07-12";
  await act(async () => tree.update(render("room")));
  assert.equal(tree.root.findAllByType("Messages").length, 0);
  await act(async () => tree.root.findByProps({ label: "Открыть" }).props.onPress());
  assert.equal(tree.root.findAllByType("Messages").length, 1);
  await act(async () => tree.update(render("other")));
  assert.equal(tree.root.findAllByType("Messages").length, 0);
  await act(async () => tree.update(render("room")));
  assert.equal(tree.root.findAllByType("Messages").length, 1);
});
