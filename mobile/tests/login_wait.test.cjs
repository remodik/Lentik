const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const axios = require("axios");
const load = require("./load-source.cjs");
const errors = load("api/errors.ts", { axios });

const limited = headers => ({ isAxiosError: true, response: { status: 429, headers } });

test("Клиент использует релизный адрес и сохраняет отдельные таймауты запросов", async () => {
  const previous = process.env.EXPO_PUBLIC_API_BASE_URL;
  const dev = globalThis.__DEV__;
  let config;
  try {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    globalThis.__DEV__ = false;
    config = load("config.ts", {});
  } finally {
    if (previous !== undefined) process.env.EXPO_PUBLIC_API_BASE_URL = previous;
    if (dev === undefined) delete globalThis.__DEV__;
    else globalThis.__DEV__ = dev;
  }
  const { default: client } = load("api/client.ts", {
    axios, "../config": config,
    "expo-secure-store": { getItemAsync: async () => null },
  });
  assert.equal(client.defaults.baseURL, "https://lentik.remod3.ru");
  const adapter = async config => ({ data: config.timeout, status: 200, config, headers: {} });
  assert.equal((await client.post("/auth/pin", {}, { adapter })).data, 90000);
  assert.equal((await client.get("/me", { adapter, timeout: 5000 })).data, 5000);
});

test("Retry-After поддерживает секунды, дату сервера и некорректный заголовок", () => {
  const delay = headers => errors.retryAfterSeconds(limited(headers));
  assert.equal(delay({ "retry-after": " 900 " }), 900);
  assert.equal(delay({ "Retry-After": "3600" }), 3600);
  assert.equal(delay({ "Retry-After": "Sun, 27 Dec 2026 10:10:05 GMT", Date: "Sun, 27 Dec 2026 10:09:00 GMT" }), 65);
  for (const value of ["", null, "-1", "?", "12.5", "1e10"]) assert.equal(delay({ "retry-after": value }), null);
  assert.equal(delay(undefined), null);
  assert.equal(errors.retryAfterSeconds(new Error()), null);
});

test("Вход показывает ожидание и отсчёт 429, не отправляет PIN повторно и учитывает фон", async t => {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 10000 });
  let resume;
  const pending = Promise.withResolvers();
  let calls = 0;
  const login = async () => {
    calls++;
    if (calls === 1) return pending.promise;
    throw limited({});
  };
  const { default: Login } = load("screens/LoginScreen.tsx", {
    react: React, axios,
    "react-native": {
      View: "View", Text: "Text", TextInput: "TextInput", TouchableOpacity: "Button",
      ScrollView: "ScrollView", KeyboardAvoidingView: "KeyboardAvoidingView",
      AppState: { addEventListener(_, fn) { resume = fn; return { remove() { resume = null; } }; } },
      Alert: { alert: () => assert.fail("Не нужен диалог поверх таймера") },
      Platform: { OS: "android" }, StyleSheet: { create: obj => obj },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../context/AuthContext": { useAuth: () => ({ login }) },
    "../components/AuthForm": { authForm: {}, useStepBack() {} },
    "../api/authFields": load("api/authFields.ts", {}),
    "../api/errors": errors,
    "../theme": load("theme.ts", {}),
  });
  let tree;
  act(() => { tree = create(React.createElement(Login)); });
  t.after(() => act(() => tree.unmount()));
  const button = () => tree.root.findAllByType("Button")[0];
  const pin = () => tree.root.findAllByType("TextInput")[1];
  const label = () => button().findByType("Text").children.join("");
  act(() => {
    tree.root.findAllByType("TextInput")[0].props.onChangeText("tester");
    pin().props.onChangeText("1234");
  });
  let submit;
  act(() => { submit = button().props.onPress(); });
  act(() => t.mock.timers.tick(16000));
  assert.match(JSON.stringify(tree.toJSON()), /Ждём ответа сервера/);
  await act(async () => { pending.reject(limited({ "retry-after": "905" })); await submit; });
  assert.equal(label(), "Повторить через 15:05");
  assert.equal(pin().props.value, "");
  act(() => t.mock.timers.tick(1000));
  assert.equal(label(), "Повторить через 15:04");
  assert.equal(button().props.disabled, true);
  act(() => pin().props.onChangeText("1234"));
  await act(async () => pin().props.onSubmitEditing());
  assert.equal(calls, 1);
  act(() => { t.mock.timers.setTime(Date.now() + 904000); resume("active"); });
  assert.equal(resume, null);
  assert.equal(button().props.disabled, false);
  assert.equal(calls, 1);
  await act(async () => button().props.onPress());
  assert.equal(label(), "Повторить через 01:00");
  act(() => t.mock.timers.tick(60000));
  assert.equal(label(), "Войти");
  assert.equal(calls, 2);
});
