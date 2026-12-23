const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

const native = {
  View: "View", Text: "Text", TextInput: "TextInput", TouchableOpacity: "Button",
  useWindowDimensions: () => ({ width: 320, fontScale: 1.4 }),
  FlatList: "FlatList", ScrollView: "ScrollView", ActivityIndicator: "ActivityIndicator", StyleSheet: { create: obj => obj },
};
const modules = {
  react: React,
  "react-native": native,
  "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "./AccessibleModal": "Modal",
  "../theme": load("theme.ts", {}),
};

async function familyScreen(t, name, { members = [], summary } = {}) {
  const currentFamily = { family_id: "A", role: "owner" };
  const { default: Screen } = load(`screens/${name}Screen.tsx`, {
    ...modules,
    "react-native": { ...native, RefreshControl: "Refresh", Switch: "Switch",
      FlatList: ({ ListHeaderComponent }) => ListHeaderComponent() },
    "@react-navigation/native": { useNavigation: () => ({}) },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily }) },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me" } }) },
    "../api/families": { getFamily: async () => ({ data: { members } }) },
    "../api/client": {},
    "../api/familySettings": load("api/familySettings.ts", {}),
    "../hooks/useFamilyDetails": { useFamilyDetails: () => ({ detail: { members } }) },
    "../components/UserAvatar": "UserAvatar",
    "../components/SettingsFields": { CopyButton: "Copy" },
    "../components/FamilyScreenControls": { ScreenHeader: "Header", ActionButton: "ActionButton", familyScreenStyles: {} },
    "../components/AccessibleModal": () => null,
    "../api/errors": {},
    "../api/budget": {
      listTransactions: async () => ({ data: [] }), getMonthSummary: async () => ({ data: summary }),
      getCategories: async () => ({ data: { income: [], expense: [] } }), getBalances: async () => ({ data: [] }),
    },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen, { navigation: {} })); });
  t.after(() => act(() => tree.unmount()));
  return { root: tree.root, labels: tree.root.findAllByType("Text").map(node => node.children.join("")) };
}

test("Для себя видны роль и отметка «Вы», индикатор сети остаётся только у других", async t => {
  const { root, labels } = await familyScreen(t, "Profile", { members: [
    { user_id: "me", display_name: "Анна", role: "owner", is_online: false },
    { user_id: "other", display_name: "Ольга", role: "member", is_online: false },
  ] });
  assert.ok(labels.includes("Владелец · Вы"));
  assert.ok(labels.includes("Участник · Не в сети"));
  const dots = root.findAllByType("View").filter(node => node.props.style?.[1]?.backgroundColor === modules["../theme"].colors.offline);
  assert.equal(dots.length, 1);
});

test("В сводке бюджета нули без знака, у остальных сумм сохраняются плюс и минус", async t => {
  for (const [income, expense, balance, expected] of [
    ["0.00", 0, "-0.00", ["0,00 ₽", "0,00 ₽", "0,00 ₽"]],
    [1, "2.50", -1.5, ["+1,00 ₽", "−2,50 ₽", "−1,50 ₽"]],
  ]) {
    const summary = { total_income: income, total_expense: expense, balance };
    const { labels } = await familyScreen(t, "Budget", { summary });
    assert.deepEqual(labels.filter(label => label.endsWith("₽")), expected);
  }
});

test("Форма создания семьи ограничивает название 32 символами и отправляет граничную длину", async t => {
  const names = [];
  const { default: Screen } = load("screens/FamilySelectScreen.tsx", {
    ...modules,
    "../components/AccessibleModal": "Modal",
    "../components/FamilyScreenControls": { ...load("components/FamilyScreenControls.tsx", modules), EditModal: "Modal" },
    "../api/client": {},
    "../api/familySettings": load("api/familySettings.ts", {}),
    "../api/me": { getMyFamilies: async () => ({ data: [] }) },
    "../api/families": { createFamily: async name => names.push(name) },
    "../api/errors": {},
    "../context/FamilyContext": { useFamily: () => ({}) },
    "../context/AuthContext": { useAuth: () => ({}) },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(() => act(() => tree.unmount()));
  const press = label => tree.root.findAllByType("Button")
    .find(button => button.findAllByType("Text").some(text => text.children.join("") === label))
    .props.onPress();
  act(() => press("Создать семью"));
  const input = tree.root.findByType("TextInput");
  assert.equal(input.props.maxLength, 32);
  const title = "я".repeat(32);
  act(() => input.props.onChangeText(title));
  await act(async () => press("Создать"));
  assert.deepEqual(names, [title]);
});

test("У кнопки есть видимая подпись и полное описание для скринридера", () => {
  const { IconButton } = load("components/FamilyScreenControls.tsx", modules);
  let tree;
  act(() => { tree = create(React.createElement(IconButton, {
    icon: "trash-outline", label: "Удалить событие «Встреча»", caption: "Удалить",
  })); });
  assert.equal(tree.root.findByType("Button").props.accessibilityLabel, "Удалить событие «Встреча»");
  assert.deepEqual(tree.root.findByType("Text").children, ["Удалить"]);
  act(() => tree.unmount());
});

test("В планах доступны все шесть разделов выбранной семьи даже при крупном шрифте", () => {
  const opened = [];
  const { default: Plans } = load("screens/PlansScreen.tsx", {
    ...modules,
    "@react-navigation/native": { useNavigation: () => ({ navigate: route => opened.push(route) }) },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily: { family_name: "Ивановы" } }) },
  });
  let tree;
  act(() => { tree = create(React.createElement(Plans)); });
  const actions = tree.root.findAllByType("Button");
  assert.deepEqual(actions.map(action => action.props.accessibilityLabel), [
    "Календарь", "Напоминания", "Заметки", "Бюджет", "Подарки и покупки", "Капсулы времени",
  ]);
  for (const action of actions) act(() => action.props.onPress());
  assert.deepEqual(opened, ["Calendar", "Reminders", "Notes", "Budget", "Wishlists", "TimeCapsules"]);
  act(() => tree.unmount());
});

test("Ошибка загрузки чатов отличается от пустого списка, обе кнопки действительно повторяют запрос", async t => {
  let calls = 0;
  const { default: Screen } = load("screens/ChatsListScreen.tsx", {
    ...modules,
    "react-native": { ...native, FlatList: ({ ListEmptyComponent, data }) => data.length ? null : ListEmptyComponent },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily: { family_id: "A", role: "owner" } }) },
    "../components/FamilyScreenControls": { ActionButton: "ActionButton" },
    "../components/ChatListItem": "ChatListItem",
    "../components/RoomEditor": "RoomEditor",
    "../context/Notifications": { useUnread: () => 0 },
    "@react-navigation/native": { useNavigation: () => ({}), useIsFocused: () => true },
    "../hooks/useFamilyEvent": { useFamilyEvent() {} },
    "../hooks/useFamilyDetails": { useFamilyDetails: () => ({ rights: { is_owner: true }, reload() {} }) },
    "../hooks/useFamilyList": load("hooks/useFamilyList.ts", {
      react: React, "../api/errors": { apiErrorMessage: (_, message) => message },
    }),
    "../api/chats": { listChats: async familyId => {
      assert.equal(familyId, "A");
      if (++calls === 1) throw Error();
      return { data: calls === 2 ? [] : [{ id: "1", name: "Чат" }] };
    } },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  t.after(() => act(() => tree.unmount()));
  for (const label of ["Повторить", "Обновить список"]) {
    const button = tree.root.findByType("ActionButton");
    assert.equal(button.props.label, label);
    await act(async () => button.props.onPress());
  }
  assert.equal(calls, 3);
  assert.equal(tree.root.findAllByType("ActionButton").length, 0);
});

test("Карточка чата не объявляет историю пустой при отсутствии закреплённого сообщения", () => {
  const { default: Row } = load("components/ChatListItem.tsx", modules);
  let tree;
  act(() => {
    tree = create(React.createElement(Row, { chat: { name: "Семейный чат", pinned_message: null } }));
  });
  assert.deepEqual(tree.root.findAllByType("Text").map(node => node.children.join("")), ["Семейный чат"]);
  const chat = { name: "Семейный чат", pinned_message: { preview_text: "Текст закрепления" } };
  act(() => tree.update(React.createElement(Row, { chat, canReadHistory: false })));
  assert.deepEqual(tree.root.findAllByType("Text").map(node => node.children.join("")), ["Семейный чат"]);
  act(() => tree.update(React.createElement(Row, { chat, canReadHistory: true })));
  assert.equal(tree.root.findAllByType("Text")[1].children.join(""), "Закреплено · Текст закрепления");
  act(() => tree.unmount());
});
