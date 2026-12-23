const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const axios = require("axios");
const load = require("./load-source.cjs");

test("Вход на Android сохраняет сессию только после второго фактора и сбрасывает истёкший запрос", async (t) => {
  const requests = [];
  const saved = [];
  const alerts = [];
  const fields = load("api/authFields.ts", {});
  const auth = load("api/auth.ts", {
    "./authFields": fields,
    "./client": {
      async post(path, body) {
        requests.push([path, body]);
        if (path === "/auth/pin") {
          return { data: { requires_2fa: true, challenge_token: "request-" + requests.length } };
        }
        if (body.challenge_token === "request-1") {
          throw { isAxiosError: true, response: { status: 410, data: { detail: "Срок истёк" } } };
        }
        return { data: { access_token: "session" } };
      },
    },
  });
  const context = load("context/AuthContext.tsx", {
    react: React,
    "expo-secure-store": {
      getItemAsync: async () => null,
      setItemAsync: async (...args) => saved.push(args),
    },
    "../api/client": { TOKEN_KEY: "token" },
    "../api/me": { getMe: async () => ({ data: { id: "me" } }) },
    "../api/auth": auth,
    "../push": { startPushRegistration() {} },
  });
  const { default: Login } = load("screens/LoginScreen.tsx", {
    react: React, axios,
    "react-native": {
      View: "View", Text: "Text", TextInput: "TextInput", TouchableOpacity: "Button",
      ScrollView: "ScrollView", KeyboardAvoidingView: "KeyboardAvoidingView",
      Alert: { alert: (_, message) => alerts.push(message) },
      Platform: { OS: "android" }, StyleSheet: { create: obj => obj },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../context/AuthContext": context,
    "../api/authFields": fields,
    "../api/errors": load("api/errors.ts", { axios }),
    "../theme": load("theme.ts", {}),
  });
  function Screen() {
    return context.useAuth().user ? React.createElement("SignedIn") : React.createElement(Login);
  }

  let tree;
  await act(async () => {
    tree = create(React.createElement(context.AuthProvider, null, React.createElement(Screen)));
  });
  t.after(() => act(() => tree.unmount()));
  const inputs = () => tree.root.findAllByType("TextInput");
  const submit = () => act(async () => tree.root.findAllByType("Button")[0].props.onPress());
  for (const attempt of [1, 2]) {
    assert.equal(inputs().length, 2);
    assert.equal(inputs()[1].props.value, "");
    act(() => {
      inputs()[0].props.onChangeText(" Test ");
      inputs()[1].props.onChangeText("0123");
    });
    await submit();
    const registered = fields.registrationBody(" Test ", "Тест", "0123", "1990-01-01");
    assert.equal(registered.username, "Test");
    assert.deepEqual(requests.at(-1), ["/auth/pin", { username: registered.username, pin: registered.pin }]);
    assert.deepEqual(saved, []);
    assert.equal(inputs().length, 1);
    assert.equal(inputs()[0].props.value, "");
    act(() => inputs()[0].props.onChangeText("012345"));
    await submit();
    assert.deepEqual(requests.at(-1), ["/auth/2fa/verify", {
      challenge_token: attempt === 1 ? "request-1" : "request-3", code: "012345",
    }]);
  }
  assert.deepEqual(alerts, ["Срок истёк"]);
  assert.deepEqual(saved, [["token", "session"]]);
  assert.equal(tree.root.findAllByType("SignedIn").length, 1);
});
