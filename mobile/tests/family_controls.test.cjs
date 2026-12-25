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
  react: React, axios: require("axios"),
  "react-native": native,
  "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "./AccessibleModal": "Modal",
  "../theme": load("theme.ts", {}),
};

async function familyScreen(t, name, { members = [], summary, budget, alert } = {}) {
  const currentFamily = { family_id: "A", role: "owner" };
  const { default: Screen } = load(`screens/${name}Screen.tsx`, {
    ...modules,
    "react-native": { ...native, RefreshControl: "Refresh", Switch: "Switch", Alert: { alert },
      FlatList: ({ ListHeaderComponent }) => typeof ListHeaderComponent === "function" ? ListHeaderComponent() : ListHeaderComponent },
    "@react-navigation/native": { useNavigation: () => ({}) },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily }) },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me" } }) },
    "../api/families": { getFamily: async () => ({ data: { members } }) },
    "../api/client": {},
    "../api/familySettings": load("api/familySettings.ts", {}),
    "../hooks/useFamilyDetails": { useFamilyDetails: () => ({ detail: { members } }) },
    "../components/UserAvatar": "UserAvatar",
    "../components/SettingsFields": { CopyButton: "Copy" },
    "../components/FamilyScreenControls": { ScreenHeader: "Header", EditModal: "EditModal", ActionButton: "ActionButton", familyScreenStyles: {} },
    "../components/AccessibleModal": () => null,
    "../api/errors": {},
    "../api/budget": {
      listTransactions: async () => ({ data: [] }), getMonthSummary: async () => ({ data: summary }),
      getCategories: async () => ({ data: { income: [], expense: [] } }), getBalances: async () => ({ data: [] }),
      ...budget,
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
  let selected;
  const { default: Screen } = load("screens/FamilySelectScreen.tsx", {
    ...modules,
    "../components/AccessibleModal": "Modal",
    "../components/FamilyScreenControls": { ...load("components/FamilyScreenControls.tsx", modules), EditModal: "Modal" },
    "../api/client": {},
    "../api/familySettings": load("api/familySettings.ts", {}),
    "../api/me": { getMyFamilies: async () => ({ data: names.length ? [{ family_id: "new" }] : [] }) },
    "../api/families": { createFamily: async name => { names.push(name); return { data: { id: "new" } }; } },
    "../api/errors": {},
    "../context/FamilyContext": { useFamily: () => ({ selectFamily: async family => { selected = family; } }) },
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
  await act(async () => { await Promise.all([press("Создать"), press("Создать")]); });
  assert.equal(selected.family_id, "new");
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

test("Бюджет меняет фильтры без сети и отправляет правильную сумму только один раз", async t => {
  let requests = 0;
  const saved = [], alerts = [];
  const { root } = await familyScreen(t, "Budget", {
    summary: { total_income: 0, total_expense: 0, balance: 0 },
    alert: title => alerts.push(title),
    budget: {
      listTransactions: async () => { requests++; return { data: [] }; },
      createTransaction: async (id, payload) => saved.push([id, payload.amount]),
    },
  });
  const button = label => root.findAllByType("Button").find(node =>
    node.findAllByType("Text").some(text => text.children.join("") === label));
  for (const label of ["Доходы", "Расходы", "Все"]) {
    await act(async () => button(label).props.onPress());
    assert.equal(button(label).props.accessibilityState.selected, true);
  }
  assert.equal(requests, 1);
  act(() => button("Расход").props.onPress());
  const amount = root.findByProps({ accessibilityLabel: "Сумма в рублях" });
  const submit = () => root.findByProps({ label: "Сохранить" }).props.onPress();
  const header = () => root.find(node => !!node.props.refreshControl).props.ListHeaderComponent;
  const initialHeader = header();
  const invalid = ["1,234", "1.200,50", "-1", "−1", "1000000000000", "99999999999999,99"];
  for (const value of invalid) {
    act(() => amount.props.onChangeText(value));
    await act(submit);
  }
  assert.deepEqual(alerts, invalid.map(() => "Проверьте сумму"));
  assert.deepEqual(saved, []);
  assert.ok(header() === initialHeader, "Ввод в редакторе пересоздал заголовок списка");
  act(() => amount.props.onChangeText("1 200,50"));
  await act(async () => { await Promise.all([submit(), submit()]); });
  assert.deepEqual(saved, [["A", "1200.50"]]);
  assert.equal(requests, 2);
});

test("Бюджет принимает неразрывные пробелы и максимальную сумму с точностью до копейки", async t => {
  const saved = [];
  const { root } = await familyScreen(t, "Budget", {
    members: [{ user_id: "me", display_name: "Анна" }, { user_id: "other", display_name: "Ольга" }],
    budget: { createTransaction: async (_id, payload) => saved.push(payload) },
  });
  for (const value of ["1\u00a0234,56", "1\u202f234.56", "999 999 999 999,99"]) {
    act(() => root.findByProps({ accessibilityLabel: "Добавить расход" }).props.onPress());
    act(() => root.findByProps({ accessibilityLabel: "Сумма в рублях" }).props.onChangeText(value));
    act(() => root.findByProps({ accessibilityLabel: "Разделить между участниками" }).props.onValueChange(true));
    await act(async () => root.findByProps({ label: "Сохранить" }).props.onPress());
  }
  assert.deepEqual(saved.map(item => item.amount), ["1234.56", "1234.56", "999999999999.99"]);
  assert.deepEqual(saved.at(-1).splits, [
    { user_id: "me", share: "500000000000.00" },
    { user_id: "other", share: "499999999999.99" },
  ]);
});

test("Бюджет сохраняет прежнюю сводку при сбое сети и убирает её при потере доступа", async t => {
  let status = 200;
  const { root } = await familyScreen(t, "Budget", {
    budget: {
      getMonthSummary: async () => {
        if (status !== 200) throw { isAxiosError: true, response: { status } };
        return { data: { total_income: 50, total_expense: 20, balance: 30 } };
      },
    },
  });
  const text = () => root.findAllByType("Text").map(node => node.children.join("")).join(" ");
  const refresh = () => root.find(node => !!node.props.refreshControl).props.refreshControl.props.onRefresh();
  assert.match(text(), /30,00 ₽/);
  status = 503;
  await act(async () => refresh());
  assert.match(text(), /предыдущие данные/i);
  assert.match(text(), /30,00 ₽/);
  status = 403;
  await act(async () => refresh());
  assert.doesNotMatch(text(), /30,00 ₽/);
  assert.match(text(), /Не удалось загрузить бюджет/);
  status = 200;
  await act(async () => root.findByProps({ label: "Повторить" }).props.onPress());
  assert.match(text(), /30,00 ₽/);
});

test("Поздний ответ обновления бюджета не подменяет выбранный месяц", async t => {
  let finish;
  let call = 0;
  const summary = amount => ({ data: { total_income: amount, total_expense: 0, balance: amount } });
  const { root } = await familyScreen(t, "Budget", {
    budget: {
      getMonthSummary: async () => {
        if (++call === 2) return new Promise(resolve => { finish = resolve; });
        return summary(call);
      },
    },
  });
  act(() => root.find(node => !!node.props.refreshControl).props.refreshControl.props.onRefresh());
  await act(async () => root.findByProps({ accessibilityLabel: "Следующий месяц" }).props.onPress());
  await act(async () => finish(summary(2)));
  const text = root.findAllByType("Text").map(node => node.children.join("")).join(" ");
  assert.match(text, /3,00 ₽/);
  assert.doesNotMatch(text, /2,00 ₽/);
});

test("После сохранения дохода или расхода виден месяц операции с совместимым фильтром", async t => {
  const saved = [], periods = [];
  const { root } = await familyScreen(t, "Budget", {
    summary: { total_income: 0, total_expense: 0, balance: 0 },
    budget: {
      listTransactions: async (_id, period) => {
        periods.push(period);
        return { data: saved };
      },
      createTransaction: async (_id, payload) => {
        saved.push(payload);
        return { data: payload };
      },
    },
  });
  const button = label => root.findAllByType("Button").find(node => node.props.accessibilityLabel === label ||
    node.findAllByType("Text").some(text => text.children.join("") === label));
  const select = label => act(async () => button(label).props.onPress());
  const save = async type => {
    await select(type);
    act(() => root.findByProps({ accessibilityLabel: "Сумма в рублях" }).props.onChangeText("50"));
    await act(async () => root.findByProps({ label: "Сохранить" }).props.onPress());
  };
  await select("Предыдущий месяц");
  const { year, month } = periods.at(-1);
  await select("Доходы");
  await save("Добавить расход");
  assert.equal(saved[0].occurred_on, year + "-" + String(month).padStart(2, "0") + "-01");
  assert.equal(button("Все").props.accessibilityState.selected, true);
  assert.match(root.findByProps({ accessibilityLiveRegion: "polite" }).children.join(""), /Расход.*50,00/);
  await select("Расходы");
  await select("Добавить доход");
  await select("Предыдущий день");
  act(() => root.findByProps({ accessibilityLabel: "Сумма в рублях" }).props.onChangeText("60"));
  await act(async () => root.findByProps({ label: "Сохранить" }).props.onPress());
  assert.deepEqual(periods.at(-1), month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 });
  assert.equal(button("Все").props.accessibilityState.selected, true);
  assert.match(root.findByProps({ accessibilityLiveRegion: "polite" }).children.join(""), /Доход.*60,00/);
});
