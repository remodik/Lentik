const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

function harness() {
  const auth = { user: null, loading: true };
  const family = {
    currentFamily: { family_id: "A" }, familyLoaded: true,
    clearCalls: 0, clearFamily: async () => { family.clearCalls++; },
  };
  // Как в React Navigation, изменение navigationKey размонтирует всю группу.
  const navigator = () => ({
    Navigator: ({ children }) => children,
    Group: ({ navigationKey, children }) => React.createElement(React.Fragment, { key: navigationKey }, children),
    Screen: ({ name, component, children }) => {
      if (name === "Main" || name === "Chats") return React.createElement(component);
      if (name !== "Chat") return null;
      return children({ route: { params: { chatId: "chat", familyId: family.currentFamily.family_id } } });
    },
  });
  const screens = ["Login", "Register", "FamilySelect", "ChatsList", "Chat", "Gallery",
    "Budget", "Reminders", "Profile", "Calendar", "Notes", "PushReminder"];
  const { default: Root } = load("navigation/RootNavigator.tsx", {
    react: React,
    "react-native": { View: "View", ActivityIndicator: "ActivityIndicator" },
    "@react-navigation/native-stack": { createNativeStackNavigator: navigator },
    "@react-navigation/bottom-tabs": { createBottomTabNavigator: navigator },
    "@expo/vector-icons": {},
    "./usePushNavigation": { usePushNavigation() {} },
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
    auth, family,
    render() { act(() => tree.update(React.createElement(Root))); },
    draft() { return tree.root.findByType("Chat").props.draft; },
    close() { act(() => tree.unmount()); },
  };
}

test("не очищает сохранённую семью до завершения проверки авторизации", () => {
  const app = harness();
  assert.equal(app.family.clearCalls, 0);
  app.auth.loading = false;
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
