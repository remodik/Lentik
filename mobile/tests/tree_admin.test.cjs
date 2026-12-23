const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");
const treeApi = load("api/tree.ts", {});

function dataSet() {
  const tree = {
    persons: [
      { id: "p1", display_name: "Анна", gender: "female", birth_date: "1960-05-01" },
      { id: "p2", display_name: "Елена", gender: "female", birth_date: "1980-03-02" },
      { id: "p3", display_name: "Андрей", gender: "male" },
    ],
    relations: [{ id: "link", person_a_id: "p1", person_b_id: "p2", relation_type: "parent" }],
  };
  const member = {
    username: "test", display_name: "Тест", is_banned: false, is_developer: false, id: "u", user_id: "u",
    created_at: "2023-02-01", family_count: 1, role: "owner",
  };
  const family = { id: "f", name: "Наша семья", created_at: "2023-01-01", member_count: 1 };
  return {
    "/families/f/tree": tree,
    "/families/f/gallery?limit=12&offset=0": [{ id: "portrait", caption: "Портрет", media_type: "image", url: "/portrait" }],
    "/families/f": { members: [member] },
    "/admin/stats": { users: 1, families: 1, uploads_bytes: 4096 },
    "/admin/users?limit=50&offset=0": [member],
    "/admin/families?limit=50&offset=0": [family],
    "/admin/families/f": { ...family, members: [member] },
    "/admin/users/u": { ...member, families: [{ family_id: "f", family_name: family.name, role: "owner" }] },
  };
}

async function render(t, name, { developer = false, manage = false } = {}) {
  const alerts = [];
  const reads = [];
  const writes = [];
  const data = dataSet();
  const modules = {
    react: React,
    "react-native": {
      View: "View", Text: "Text", TextInput: "TextInput", TouchableOpacity: "Button",
      ScrollView: "ScrollView", KeyboardAvoidingView: "KeyboardAvoidingView", Platform: { OS: "android" },
      Alert: { alert: (...args) => alerts.push(args) }, useWindowDimensions: () => ({ width: 320, fontScale: 1.8 }),
      RefreshControl: "RefreshControl", ActivityIndicator: "ActivityIndicator", StyleSheet: { create: obj => obj },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "./AccessibleModal": "Modal",
    "../theme": load("theme.ts", {}),
    "../api/tree": treeApi,
    "../api/attachments": { attachmentUrl: value => value },
    "../api/errors": { apiErrorMessage: (_, text) => text },
    "../api/client": {
      async get(path) { reads.push(path); return { data: data[path] }; },
      async post(path, body) { writes.push({ path, body }); return { data: { id: "p3" } }; },
      async patch(path, body) { writes.push({ path, body }); return { data: { id: "p1" } }; },
    },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily: { family_id: "f" } }) },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "me", is_developer: developer } }) },
    "../hooks/useFamilyManagement": { useFamilyManagement: section => section === "tree" && manage },
    "../components/UserAvatar": "Avatar",
  };
  const controls = load("components/FamilyScreenControls.tsx", modules);
  const diagram = load("components/TreeDiagram.tsx", {
    ...modules, "./FamilyScreenControls": controls, "./UserAvatar": "Avatar",
  }).default;
  const { default: Screen } = load("screens/" + name + "Screen.tsx", {
    ...modules,
    "../hooks/useFamilyResource": load("hooks/useFamilyResource.ts", modules),
    "../components/FamilyScreenControls": controls,
    "../components/TreeDiagram": diagram,
    "../components/FamilyResourceStatus": load("components/FamilyResourceStatus.tsx", {
      ...modules, "./FamilyScreenControls": controls,
    }).default,
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Screen, { navigation: { goBack() {} } })); });
  t.after(() => act(() => tree.unmount()));
  const button = name => tree.root.findAllByType("Button").find(node =>
    node.findAllByType("Text").some(text => text.children.join("").startsWith(name)));
  return {
    alerts, reads, writes, button, tree,
    press: name => act(async () => {
      const target = button(name);
      assert.ok(target, name);
      assert.ok(!target.props.disabled, name);
      target.props.onPress();
    }),
    type: (label, text) => act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onChangeText(text)),
  };
}

test("Древо отличает родителя от ребёнка и позволяет перейти к супругу с любой стороны", () => {
  const tree = dataSet()["/families/f/tree"];
  tree.relations.push({ id: "spouses", ...treeApi.relationBody("p1", "p3", "spouse") });
  const relatives = id => treeApi.relativesOf(tree, id).map(row => [row.kind, row.person.id]);
  assert.deepEqual(relatives("p1"), [["child", "p2"], ["spouse", "p3"]]);
  assert.deepEqual(relatives("p2"), [["parent", "p1"]]);
  assert.deepEqual(relatives("p3"), [["spouse", "p1"]]);
  const positions = treeApi.treePositions(tree);
  assert.equal(positions.get("p1").y, positions.get("p3").y);
  assert.ok(positions.get("p2").y > positions.get("p1").y);
  tree.persons[0].pos_x = 0;
  assert.equal(treeApi.treePositions(tree).get("p1").x, 0);
});

test("Проверка дат рождения не изменяет календарный день и допускает пустое значение", () => {
  assert.equal(treeApi.parseDate("29.2.1920"), "1920-02-29");
  assert.equal(treeApi.parseDate("29.02.1900"), undefined);
  assert.equal(treeApi.parseDate("12.13.2001"), undefined);
  assert.equal(treeApi.parseDate(""), null);
});

test("Чтение древа доступно без прав на изменение карточек и связей", async t => {
  const ui = await render(t, "Tree");
  assert.equal(ui.button("Добавить человека"), undefined);
  await ui.press("Анна");
  assert.equal(ui.button("Добавить родство"), undefined);
  assert.equal(ui.button("Изменить карточку"), undefined);
  await ui.press("Ребёнок");
  assert.ok(ui.button("Родитель"));
  await ui.press("Переместить на схеме");
  await ui.press("Вправо");
  await ui.press("Сохранить положение");
  assert.deepEqual(ui.writes, [{ path: "/tree/persons/p2", body: { pos_x: 192, pos_y: 196 } }]);
});

test("Редактор древа снимает дату явно и записывает выбранного родителя первым", async t => {
  const ui = await render(t, "Tree", { manage: true });
  await ui.press("Анна");
  await ui.press("Изменить карточку");
  ui.type("Дата рождения", "");
  await ui.press("Фотография");
  await ui.press("Выбрать из семейной галереи");
  act(() => ui.tree.root.findByProps({ accessibilityLabel: "Портрет" }).props.onPress());
  await ui.press("Сохранить");
  assert.equal(ui.writes[0].path, "/tree/persons/p1");
  assert.equal(ui.writes[0].body.clear_birth_date, true);
  assert.equal(ui.writes[0].body.avatar_url, "/portrait");
  await ui.press("Добавить родство");
  await ui.press("Андрей");
  await ui.press("Сохранить родство");
  assert.deepEqual(ui.writes[1], { path: "/families/f/tree/relations",
    body: { person_a_id: "p3", person_b_id: "p1", relation_type: "parent" } });
});

test("Обычный участник не запрашивает статистику панели разработчика", async t => {
  const ui = await render(t, "Admin");
  assert.deepEqual(ui.reads, []);
  assert.equal(ui.button("Пользователи"), undefined);
});

test("Панель открывает участника из семьи и подтверждает блокировку до записи", async t => {
  const ui = await render(t, "Admin", { developer: true });
  await ui.press("Семьи");
  await ui.press("Наша семья");
  await ui.press("Тест");
  await ui.press("Заблокировать");
  assert.equal(ui.button("Заблокировать").props.disabled, true);
  ui.type("Причина блокировки", " Проверка ");
  await ui.press("Бессрочно");
  await ui.press("Заблокировать");
  assert.equal(ui.writes.length, 0);
  await act(async () => ui.alerts[0][2][1].onPress());
  assert.deepEqual(ui.writes, [{ path: "/admin/users/u/ban", body: { reason: "Проверка", expires_at: null } }]);
});
