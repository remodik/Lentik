const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

const message = { id: "m", author_id: "me", author_display_name: "Анна", text: "Уже дома", created_at: "2026-01-03T11:24:00Z" };

function menu(t, props = {}, api = {}) {
  const events = [];
  const alerts = [];
  const modules = {
    react: React, "../theme": load("theme.ts", {}), "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      View: "View", Pressable: "Backdrop", ScrollView: "ScrollView", Text: "Text", TextInput: "Input",
      TouchableOpacity: "Button", KeyboardAvoidingView: "KeyboardAvoidingView",
      Alert: { alert: (...args) => alerts.push(args) }, Keyboard: { dismiss: () => events.push("dismiss") },
      Platform: { OS: "android" }, StyleSheet: { create: obj => obj, absoluteFill: { position: "absolute" } },
    },
  };
  const popup = load("components/ChatPopup.tsx", {
    ...modules, "./AccessibleModal": "Modal", "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
  });
  const actions = load("components/ChatActions.tsx", {
    ...modules, "./ChatPopup": popup, "./MessageBubble": { messagePreview: m => m.text },
    "./FamilyScreenControls": { ActionButton: "Action", familyScreenStyles: {} },
    "../context/AuthContext": { useAuth: () => ({ user: { ui_mode: "simple" } }) },
    "./ChatExport": "Export", "./RoomEditor": "RoomEditor", "../api/client": api,
    "../api/errors": { apiErrorMessage: (_, message) => message }, "expo-clipboard": {},
  });
  let tree;
  act(() => { tree = create(React.createElement(actions.default, {
    path: "/chat", permissions: 2 | 4 | 32 | 256, userId: "me", chat: { name: "Семья" },
    close: () => events.push("close"), reply: msg => events.push(msg), jump: id => events.push(id),
    change: event => events.push(event), ...props,
  })); });
  t.after(() => act(() => tree.unmount()));
  const button = label => tree.root.findByProps({ accessibilityLabel: label });
  return { tree, button, events, alerts };
}

test("Настройки комнаты и управление правами семьи проверяются раздельно", t => {
  const local = menu(t, { permissions: 1 | 1024, canManageAccess: false });
  assert.equal(local.tree.root.findAllByType("Export").length, 0);
  assert.equal(local.tree.root.findAllByType("Input").length, 0);
  act(() => local.button("Настроить чат").props.onPress());
  assert.equal(local.tree.root.findByType("RoomEditor").props.canManageAccess, false);
  const family = menu(t, { permissions: 1, canManageAccess: true });
  act(() => family.button("Настроить доступ").props.onPress());
  assert.equal(family.tree.root.findByType("RoomEditor").props.accessOnly, true);
});

test("Меню закрывается по фону, «Назад», крестиком или жестом, команды не закрывают его случайно", t => {
  const { tree, button, events } = menu(t, { message });
  const modal = tree.root.findByType("Modal");
  const backdrop = tree.root.findByType("Backdrop");
  assert.ok(modal.props.transparent);
  assert.equal(backdrop.findAllByType("Button").length, 0);
  assert.equal(tree.root.findByType("ScrollView").props.keyboardShouldPersistTaps, "handled");
  assert.equal(button("Ответить").props.style[0].minHeight, 48);
  act(() => backdrop.props.onPress());
  act(() => modal.props.onRequestClose());
  act(() => button("Закрыть").props.onPress());
  act(() => tree.root.findByProps({ accessibilityViewIsModal: true }).props.onAccessibilityEscape());
  assert.deepEqual(events, ["close", "close", "close", "close"]);
  act(() => button("Ответить").props.onPress());
  assert.deepEqual(events.slice(4), [message, "close"]);
});

test("Нажатие на фон во время правки запрашивает подтверждение перед сбросом текста", t => {
  const { tree, button, events, alerts } = menu(t, { message });
  act(() => button("Изменить").props.onPress());
  act(() => tree.root.findByType("Input").props.onChangeText("Уже в пути"));
  act(() => tree.root.findByType("Backdrop").props.onPress());
  assert.equal(events.length, 0);
  assert.equal(tree.root.findByType("Input").props.value, "Уже в пути");
  assert.equal(alerts[0][2][0].style, "cancel");
  act(() => alerts[0][2][1].onPress());
  assert.deepEqual(events, ["close"]);
});

test("Поиск по клавиатуре и кнопке показывает результаты в том же окне и переходит к сообщению", async t => {
  const { tree, button, events } = menu(t, {}, {
    async get(path, options) {
      assert.equal(path, "/chat/messages/search");
      assert.deepEqual(options.params, { q: "дома" });
      return { data: [{ ...message, snippet: message.text }] };
    },
  });
  const input = tree.root.findByType("Input");
  assert.equal(button("Найти сообщение").props.disabled, true);
  act(() => input.props.onChangeText("  дома "));
  await act(async () => input.props.onSubmitEditing());
  assert.equal(tree.root.findAllByType("Modal").length, 1);
  act(() => button("Очистить поиск").props.onPress());
  assert.equal(tree.root.findAllByProps({ children: message.text }).length, 0);
  act(() => input.props.onChangeText("дома"));
  await act(async () => button("Найти сообщение").props.onPress());
  act(() => tree.root.findByProps({ children: message.text }).parent.props.onPress());
  assert.deepEqual(events, ["dismiss", "dismiss", "m"]);
});

test("Меню учитывает права на историю и редактирование чужих сообщений", t => {
  const chat = menu(t, { permissions: 1 });
  assert.equal(chat.tree.root.findAllByType("Input").length, 0);
  assert.equal(chat.tree.root.findAllByType("Export").length, 0);
  const { tree } = menu(t, { message: { ...message, author_id: "other" } });
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: "Изменить" }).length, 0);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: "Удалить" }).length, 0);
});
