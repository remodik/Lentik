const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

function harness() {
  let tabOptions;
  const auth = { user: null, loading: true };
  const family = {
    currentFamily: { family_id: "A" }, familyLoaded: true,
    clearCalls: 0, clearFamily: async () => { family.clearCalls++; },
  };
  // Как в React Navigation, изменение navigationKey размонтирует всю группу.
  const navigator = () => ({
    Navigator: ({ children, screenOptions }) => {
      if (typeof screenOptions === "function") tabOptions = screenOptions;
      return children;
    },
    Group: ({ navigationKey, children }) => React.createElement(React.Fragment, { key: navigationKey }, children),
    Screen: ({ name, component, children }) => {
      if (name === "Main" || name === "Chats") return React.createElement(component);
      if (name !== "Chat") return null;
      return children({ route: { params: { chatId: "chat", familyId: family.currentFamily.family_id } } });
    },
  });
  const screens = ["Login", "Register", "FamilySelect", "ChatsList", "Chat", "Gallery",
    "Plans", "Budget", "Reminders", "Profile", "Calendar", "Notes", "PushReminder", "Wishlists", "TimeCapsules", "Achievements", "FamilySettings", "Account", "Tree", "Bots", "Admin", "Channels", "Notifications"];
  const { default: Root } = load("navigation/RootNavigator.tsx", {
    react: React,
    "react-native": { Text: "Text", ScrollView: "ScrollView", Pressable: "Pressable", View: "View", ActivityIndicator: "ActivityIndicator", useWindowDimensions: () => ({width: 320, fontScale: 1.5}) },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView", useSafeAreaInsets: () => ({bottom: 24, left: 0, right: 0}) },
    "@react-navigation/native-stack": { createNativeStackNavigator: navigator },
    "@react-navigation/bottom-tabs": { createBottomTabNavigator: navigator },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "./usePushNavigation": { usePushNavigation() {} },
    "../hooks/useFamilyEvent": { FamilySocketProvider: React.Fragment },
    "../components/CallProvider": ({ children }) => children,
    "../context/Notifications": { NotificationsProvider: React.Fragment },
    "../components/FamilyScreenControls": { ActionButton: "ActionButton", familyScreenStyles: {} },
    "../components/AccessibleModal": { useReducedMotion: () => false },
    "../context/AuthContext": { useAuth: () => auth },
    "../context/FamilyContext": { useFamily: () => family },
    "../context/chatDrafts": load("context/chatDrafts.ts", {}),
    "../theme": load("theme.ts", {}),
    ...Object.fromEntries(screens.map(name => ["../screens/" + name + "Screen", name])),
  });
  let tree;
  act(() => { tree = create(React.createElement(Root)); });
  return {
    auth, family, tab: name => tabOptions({ route: { name } }),
    render() { act(() => tree.update(React.createElement(Root))); },
    draft() { return tree.root.findByType("Chat").props.draft; },
    close() { act(() => tree.unmount()); },
  };
}

test("на узком экране выделение вкладки охватывает значок и всю строку подписи", () => {
  const app = harness();
  app.auth.loading = false;
  app.auth.user = { id: "me" };
  app.render();
  for (const [route, label] of Object.entries({ Chats: "Чаты", Plans: "Планы", Gallery: "Фото", Profile: "Семья" })) {
    const { tabBarButton, tabBarStyle } = app.tab(route);
    const button = tabBarButton({ accessibilityState: { selected: true } });
    const [icon, caption] = React.Children.toArray(button.props.children);
    assert.equal(button.props.accessibilityLabel, label);
    assert.equal(caption.props.children, label);
    assert.equal(caption.props.allowFontScaling, false);
    assert.ok(caption.props.style.fontSize >= 16);
    const height = tabBarStyle.height - tabBarStyle.paddingTop - tabBarStyle.paddingBottom;
    assert.ok(icon.props.size + caption.props.style.lineHeight + 8 <= height);
    assert.notEqual(button.props.style({}).backgroundColor, tabBarStyle.backgroundColor);
  }
  app.close();
});

test("не очищает сохранённую семью до завершения проверки авторизации", () => {
  const app = harness();
  assert.equal(app.family.clearCalls, 0);
  app.auth.loading = false;
  app.auth.restoreFailed = true;
  app.render();
  assert.equal(app.family.clearCalls, 0);
  app.auth.restoreFailed = false;
  app.render();
  assert.equal(app.family.clearCalls, 1);
  app.close();
});

test("черновик переживает смену семьи, но очищается при выходе", () => {
  const app = harness();
  app.auth.loading = false;
  app.auth.user = { id: "me" };
  app.render();
  app.draft().edit("Не отправлено");
  app.family.currentFamily = { family_id: "B" };
  app.render();
  assert.equal(app.draft().read().text, "");
  app.family.currentFamily = { family_id: "A" };
  app.render();
  assert.equal(app.draft().read().text, "Не отправлено");
  app.auth.user = null;
  app.render();
  app.auth.user = { id: "me" };
  app.render();
  assert.equal(app.draft().read().text, "");
  app.close();
});

test("список игнорирует запоздалый ответ предыдущей семьи", async () => {
  const { useFamilyList } = load("hooks/useFamilyList.ts", {
    react: React, "../api/errors": { apiErrorMessage: () => "Ошибка" },
  });
  const requests = {};
  const request = (id, signal) => new Promise(resolve => { requests[id] = { signal, resolve }; });
  let state, tree;
  function List({ id }) {
    state = useFamilyList(id, request, "Ошибка");
    return null;
  }
  act(() => { tree = create(React.createElement(List, { id: "A" })); });
  act(() => tree.update(React.createElement(List, { id: "B" })));
  assert.equal(requests.A.signal.aborted, true);
  await act(async () => requests.B.resolve(["Новое"]));
  await act(async () => requests.A.resolve(["Старое"]));
  assert.deepEqual(state.items, ["Новое"]);
  assert.equal(state.loading, false);
  act(() => tree.unmount());
});
