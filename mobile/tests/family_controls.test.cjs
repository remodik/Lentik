const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

const native = {
  View: "View", Text: "Text", TextInput: "TextInput", TouchableOpacity: "Button",
  FlatList: "FlatList", ActivityIndicator: "ActivityIndicator", StyleSheet: { create: obj => obj },
};
const modules = {
  react: React,
  "react-native": native,
  "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "../theme": load("theme.ts", {}),
};

test("Форма создания семьи ограничивает название 32 символами и отправляет граничную длину", async t => {
  const names = [];
  const { default: Screen } = load("screens/FamilySelectScreen.tsx", {
    ...modules,
    "../components/AccessibleModal": "Modal",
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
  act(() => press("Создать новую семью"));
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
