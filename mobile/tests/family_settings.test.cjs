const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");
const settings = load("api/familySettings.ts", {});
const { familyPermission: perm } = settings;
const member = { base: 0, is_administrator: false, is_owner: false };
const owner = { ...member, is_owner: true };

function harness(t, client = {}) {
  const alerts = [];
  const controls = { ActionButton: "Action", EditModal: "Modal", ScreenHeader: "Header", Choice: "Choice", familyScreenStyles: {} };
  const modules = {
    react: React,
    "react-native": {
      View: "View", Text: "Text", TextInput: "Input", ScrollView: "Scroll", TouchableOpacity: "Button",
      ActivityIndicator: "Activity", RefreshControl: "Refresh", Alert: { alert: (...args) => alerts.push(args) },
      StyleSheet: { create: obj => obj }, Platform: { OS: "android" },
    },
    "@react-navigation/native": { useNavigation: () => ({}), useFocusEffect: callback => React.useEffect(callback, [callback]) },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native-safe-area-context": { SafeAreaView: "Safe" },
    "expo-clipboard": {},
    "expo-secure-store": {},
    "react-native-qrcode-svg": "QR",
    "expo-image-picker": {},
    "../api/authFields": load("api/authFields.ts", {}),
    "../api/client": client,
    "../api/familySettings": settings,
    "../api/errors": { apiErrorMessage: (_, message) => message },
    "../components/UserAvatar": "Avatar",
    "../components/FamilyScreenControls": controls,
    "./FamilyScreenControls": controls,
    "../theme": load("theme.ts", {}),
    "../push": { startPushRegistration() {} },
    "../config": { API_BASE_URL: "https://api.example" },
  };
  const fields = load("components/SettingsFields.tsx", modules);
  modules["./SettingsFields"] = fields;
  modules["../components/SettingsFields"] = fields;
  let tree;
  t.after(() => act(() => tree?.unmount()));

  return {
    alerts, modules,
    async mount(component, props = {}) {
      await act(async () => { tree = create(React.createElement(component, props)); });
    },
    root: () => tree.root,
    async press(label) {
      const button = tree.root.findAllByType("Action").find(action => action.props.label === label);
      assert.ok(button, label);
      assert.ok(!button.props.disabled, label);
      await act(async () => { await button.props.onPress(); });
    },
    input(label, value) {
      const node = tree.root.findByProps({ accessibilityLabel: label });
      act(() => node.props.onChangeText(value));
    },
  };
}

test("Приглашение принимается из кода, адресов веба и API, посторонняя строка отклоняется", () => {
  const token = "abcd1234_ZYX-12345";
  assert.equal(settings.inviteToken(token), token);
  assert.equal(settings.inviteToken(" https://test.example/onboarding?token=" + token + "#end "), token);
  assert.equal(settings.inviteToken("http://localhost:8000/join?token=" + token + "&x=1"), token);
  for (const invalid of ["", "hello world", "https://test.example/?token=" + token, token + "/a"]) {
    assert.equal(settings.inviteToken(invalid), null);
  }
});

test("После вступления приложение выбирает именно новую семью", async t => {
  const token = "abcd1234_ZYX-12345";
  const requests = [];
  const h = harness(t, { post: async (...args) => { requests.push(args); return { data: { family_id: "B" } }; } });
  let selected;
  const { default: Screen } = load("screens/FamilySelectScreen.tsx", {
    ...h.modules,
    "../api/me": { getMyFamilies: async () => ({ data: requests.length ? [{ family_id: "A" }, { family_id: "B" }] : [] }) },
    "../api/families": {},
    "../context/FamilyContext": { useFamily: () => ({ selectFamily: value => { selected = value; } }) },
    "../context/AuthContext": { useAuth: () => ({}) },
  });
  await h.mount(Screen);
  await h.press("Вступить по приглашению");
  h.input("Ссылка или код приглашения", "https://web.example/onboarding?token=" + token);
  await h.press("Вступить в семью");
  assert.deepEqual(requests, [["/families/join", { token }]]);
  assert.equal(selected.family_id, "B");
});

test("Бит администратора передаётся без знака, выдача чужих прав заблокирована", () => {
  assert.equal(settings.togglePermission(perm.invite, perm.admin), perm.admin + perm.invite);
  assert.equal(settings.togglePermission(perm.admin + perm.invite, perm.admin), perm.invite);
  assert.equal(settings.canAssign(owner, { is_everyone: true }), false);
  assert.equal(settings.canAssign(member, { permissions: perm.kick }), false);
  assert.equal(settings.canAssign({ ...member, is_administrator: true }, { permissions: perm.admin }), false);
  assert.equal(settings.canAssign(owner, { permissions: perm.admin }), true);
  assert.equal(settings.allowed(member, perm.roles), false);
  assert.equal(settings.allowed({ ...member, base: perm.roles }, perm.roles), true);
});

test("Изменение ролей сохраняет уже выбранные роли и не отправляет общую роль", async t => {
  const roles = [
    { id: "all", name: "Все", is_everyone: true },
    { id: "a", name: "Родитель", permissions: perm.invite },
    { id: "b", name: "Помощник", permissions: perm.audit },
  ];
  const requests = [];
  const h = harness(t, {
    get: async path => ({ data: path.includes("/members/") ? roles.slice(0, 2) : roles }),
    put: async (...args) => requests.push(args),
  });
  const { MemberRoles } = load("components/FamilyRoles.tsx", h.modules);
  await h.mount(MemberRoles, { path: "/families/A", member: { user_id: "m" }, rights: owner, close: () => {} });
  const checks = h.root().findAllByProps({ accessibilityRole: "checkbox" });
  assert.equal(checks.length, 2);
  assert.equal(checks[0].props.accessibilityState.checked, true);
  act(() => checks[1].props.onPress());
  assert.equal(requests.length, 0);
  await h.press("Сохранить роли");
  assert.deepEqual(requests, [["/families/A/members/m/roles", { role_ids: ["a", "b"] }]]);
});

test("Системная роль сохраняется без переименования, изменение общих прав требует подтверждения", async t => {
  const requests = [];
  const role = { id: "all", name: "Все", color: "#123456", permissions: 1, is_everyone: true, is_system: true };
  const h = harness(t, {
    get: async path => ({ data: path.endsWith("roles") ? [role] :
      { groups: [{ name: "Чаты", perms: [{ bit: 65536, label: "Доступ к 18+" }] }] } }),
    patch: async (path, body) => { requests.push([path, body]); return { data: { ...role, ...body } }; },
  });
  const { FamilyRoles } = load("components/FamilyRoles.tsx", h.modules);
  await h.mount(FamilyRoles, { path: "/families/A", rights: owner, close: () => {} });
  await h.press("Изменить роль");
  act(() => h.root().findByProps({ accessibilityRole: "checkbox" }).props.onPress());
  await h.press("Сохранить роль");
  assert.equal(requests.length, 0);
  await act(async () => { await h.alerts[0][2][1].onPress(); });
  assert.deepEqual(requests, [["/families/A/roles/all", { color: "#123456", permissions: 65537 }]]);
});

test("Отмена старых приглашений подтверждается отдельно, сервер получает лимиты", async t => {
  const requests = [];
  const h = harness(t, {
    post: async (...args) => {
      requests.push(args);
      return { data: { token: "test", max_uses: 2, expires_at: "2030-01-01" } };
    },
  });
  const { InviteEditor } = load("components/FamilyOptions.tsx", h.modules);
  await h.mount(InviteEditor, { familyId: "A", close: () => {} });
  await h.press("Условия приглашения");
  h.input("Сколько человек могут вступить", "2");
  act(() => h.root().findByProps({ accessibilityRole: "checkbox" }).props.onPress());
  await h.press("Создать приглашение");
  assert.equal(requests.length, 0);
  await act(async () => { await h.alerts[0][2][1].onPress(); });
  assert.deepEqual(requests, [["/invites", { family_id: "A", max_uses: 2, expires_in_hours: 72, revoke_previous: true }]]);
});

test("Резервные коды видны после подтверждения защиты и исчезают при закрытии", async t => {
  const requests = [];
  const h = harness(t, {
    post: async (path, body) => {
      requests.push([path, body]);
      return { data: path.endsWith("setup") ? { secret: "demo-key", otpauth_uri: "otpauth://example" } : { backup_codes: ["demo-backup"] } };
    },
  });
  const { default: Account } = load("screens/AccountScreen.tsx", {
    ...h.modules,
    "../api/me": {},
    "../context/AuthContext": { useAuth: () => {
      const [user, setUser] = React.useState({ id: "m", two_factor_enabled: false });
      return { user, setUser };
    } },
  });
  await h.mount(Account);
  await h.press("Настроить защиту");
  await h.press("Начать настройку");
  h.input("Текущий PIN-код Lentik", "1234");
  h.input("6 цифр из приложения для кодов", "012345");
  await h.press("Включить защиту");
  assert.deepEqual(requests, [
    ["/auth/2fa/setup", undefined],
    ["/auth/2fa/confirm", { current_pin: "1234", code: "012345" }],
  ]);
  assert.equal(h.root().findAllByType("QR").length, 0);
  const codes = () => h.root().findAllByType("Text").filter(node => node.children.includes("demo-backup"));
  assert.equal(codes().length, 1);
  await h.press("Коды сохранены");
  assert.equal(codes().length, 0);
});

async function registerWithInvite(t, offline) {
  const calls = [];
  const saved = [];
  const token = "new_member_demo_123";
  const client = {
    post: async (...args) => {
      calls.push(args);
      return { data: { user_id: "m", family_id: "B", access_token: "session" } };
    },
  };
  const h = harness(t, client);
  const api = load("api/auth.ts", { "./client": client, "./authFields": h.modules["../api/authFields"] });
  const auth = load("context/AuthContext.tsx", {
    axios: require("axios"),
    react: React,
    "expo-secure-store": {
      getItemAsync: async () => null,
      setItemAsync: async (...args) => saved.push(args),
    },
    "../api/client": { TOKEN_KEY: "token" },
    "../api/me": { getMe: async () => ({ data: { id: "m", username: "family_member" } }) },
    "../api/auth": api,
    "../push": { startPushRegistration() {} },
  });
  let selected, releaseFamilies, session;
  function Session() {
    session = auth.useAuth();
    return React.createElement(Register);
  }
  const { default: Register } = load("screens/RegisterScreen.tsx", {
    ...h.modules,
    "react-native": { ...h.modules["react-native"], KeyboardAvoidingView: "Keyboard", Platform: { OS: "android" } },
    "../api/me": { getMyFamilies: () => new Promise((resolve, reject) => {
      releaseFamilies = () => offline ? reject(Error("Offline")) : resolve({ data: [{ family_id: "A" }, { family_id: "B" }] });
    }) },
    "../context/FamilyContext": { useFamily: () => ({ selectFamily: async value => { selected = value; } }) },
    "../context/AuthContext": auth,
    "../components/AuthForm": { authForm: {}, useStepBack() {} },
  });
  await h.mount(auth.AuthProvider, { children: React.createElement(Session) });
  const button = label => h.root().findAllByType("Button").find(button =>
    button.findAllByType("Text").some(node => node.children.join("") === label));
  const press = label => act(async () => button(label).props.onPress());
  await press("У меня есть приглашение");
  h.input("Ссылка или код приглашения", "https://web.example/onboarding?token=" + token);
  h.input("Ваше имя", "Анна");
  h.input("Дата рождения, день, месяц и год, восемь цифр", "03051960");
  await press("Далее");
  h.input("Новый PIN-код, от четырёх до восьми цифр", "0123");
  h.input("Повторите PIN-код", "0123");
  let registration;
  await act(async () => { registration = button("Создать аккаунт и вступить").props.onPress(); });
  assert.equal(button("Создаём…").props.disabled, true);
  assert.equal(selected, undefined);
  assert.equal(session.user, null);
  await act(async () => {
    releaseFamilies();
    await registration;
  });
  assert.equal(session.user.id, "m");
  assert.equal(session.restoreFailed, false);
  assert.deepEqual(calls, [["/auth/invite", { token, display_name: "Анна", pin: "0123", birthday: "1960-05-03" }]]);
  assert.deepEqual(saved, [["token", "session"]]);
  assert.match(h.alerts[0][1], /family_member/);
  return { selected, alerts: h.alerts };
}

test("Регистрация по приглашению выдаёт логин, сохраняет сессию и открывает семью", async t => {
  const { selected } = await registerWithInvite(t, false);
  assert.equal(selected.family_id, "B");
});

test("Ошибка получения семей после регистрации не отменяет вход и не повторяет приглашение", async t => {
  const { selected, alerts } = await registerWithInvite(t, true);
  assert.equal(selected, undefined);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0][1], /Выберите семью/);
});

test("Настройки семьи скрывают управление от участника, владелец подтверждает удаление по имени", async t => {
  for (const rights of [member, owner]) {
    const deleted = [];
    let left = false;
    const h = harness(t, { delete: async path => deleted.push(path) });
    const { default: FamilySettings } = load("screens/FamilySettingsScreen.tsx", {
      ...h.modules,
      "../api/exportJson": {},
      "../components/FamilyAudit": {},
      "../components/FamilyRoles": {},
      "../components/FamilyOptions": {},
      "../hooks/useFamilyDetails": { useFamilyDetails: () => ({ rights, detail: { name: "Родные", members: [] } }) },
      "../context/AuthContext": { useAuth: () => ({ user: { ui_mode: "simple" } }) },
      "../context/FamilyContext": { useFamily: () => ({
        currentFamily: { family_id: "A" }, clearFamily: async () => { left = true; },
      }) },
    });
    await h.mount(FamilySettings);
    const actions = () => h.root().findAllByType("Action").map(button => button.props.label);
    assert.ok(!actions().includes("Роли и права"));
    await h.press("Дополнительные настройки");
    assert.equal(actions().includes("Роли и права"), rights.is_owner);
    assert.equal(actions().includes("Пригласить в семью"), rights.is_owner);
    assert.equal(actions().includes("Удалить семью"), rights.is_owner);
    if (!rights.is_owner) continue;
    await h.press("Удалить семью");
    const submit = () => h.root().findByType("Modal").findByType("Action");
    assert.ok(submit().props.disabled);
    h.input("Для подтверждения введите «Родные»", "Родные");
    assert.ok(!submit().props.disabled);
    act(() => submit().props.onPress());
    assert.equal(deleted.length, 0);
    await act(async () => { await h.alerts[0][2][1].onPress(); });
    assert.deepEqual(deleted, ["/families/A"]);
    assert.equal(left, true);
  }
});

test("Настройки оформления хранятся на телефоне, а режим интерфейса сохраняется в аккаунте", async t => {
  const h = harness(t);
  const local = [];
  const server = [];
  const user = { id: "m", display_name: "Анна", username: "Anna", ui_mode: "simple" };
  const theme = h.modules["../theme"];
  const before = theme.fontSize.base;
  const { default: Account } = load("screens/AccountScreen.tsx", {
    ...h.modules,
    "react-native": { ...h.modules["react-native"], Platform: { OS: "android" } },
    "expo-secure-store": { setItemAsync: async (key, value) => local.push([key, JSON.parse(value)]) },
    "../api/me": { updateProfile: async input => { server.push(input); return { data: { ...user, ...input } }; } },
    "../context/AuthContext": { useAuth: () => ({ user, setUser() {} }) },
  });
  await h.mount(Account);
  await h.press("Вид приложения и размер текста");
  for (const label of ["Тёмный", "Крупный", "Продвинутый"]) {
    act(() => h.root().findByProps({ label }).props.onPress());
  }
  await h.press("Сохранить");
  assert.deepEqual(local, [[theme.appearanceKey, { theme: "dark", large: true }]]);
  assert.ok(theme.fontSize.base > before);
  assert.deepEqual(server, [{ ui_mode: "advanced" }]);
});

test("Изменение логина сохраняет регистр и не перезаписывает уже указанную дату рождения", async t => {
  const h = harness(t);
  const requests = [];
  const user = { id: "m", display_name: "Анна", username: "Anna", ui_mode: "simple", birthday: "1960-05-03" };
  const { default: Account } = load("screens/AccountScreen.tsx", {
    ...h.modules,
    "../api/me": { updateProfile: async input => { requests.push(input); return { data: { ...user, ...input } }; } },
    "../context/AuthContext": { useAuth: () => ({ user, setUser() {} }) },
  });
  await h.mount(Account);
  await h.press("Изменить профиль");
  h.input("Логин для входа", " AnNa_01 ");
  await h.press("Сохранить");
  assert.deepEqual(requests, [{ username: "AnNa_01", display_name: "Анна", bio: "" }]);
});

async function accountCalls(t, { bridge, os = "android", mic = "granted" }) {
  const h = harness(t);
  const registrations = [];
  const requests = [];
  const listeners = new Set();
  const { default: Account } = load("screens/AccountScreen.tsx", {
    ...h.modules, "../api/me": {},
    "react-native": {
      ...h.modules["react-native"], Platform: { OS: os }, NativeModules: { LentikCalls: bridge },
      AppState: { addEventListener(event, callback) {
        assert.equal(event, "change");
        listeners.add(callback);
        return { remove() { listeners.delete(callback); } };
      } },
      PermissionsAndroid: {
        PERMISSIONS: { RECORD_AUDIO: "record_audio" }, RESULTS: { NEVER_ASK_AGAIN: "blocked" },
        request: async type => { requests.push(type); return mic; },
      },
    },
    "../push": { startPushRegistration: id => registrations.push(id) },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "anna" } }) },
  });
  await h.mount(Account);
  return {
    ...h, registrations, requests, listeners,
    resume: () => act(async () => { for (const fn of listeners) fn("active"); }),
  };
}

test("Настройки звонков предлагаются только в Android-сборке с поддержкой входящих", async t => {
  for (const options of [{}, { os: "ios", bridge: {} }]) {
    const h = await accountCalls(t, options);
    assert.equal(h.root().findAllByProps({ label: "Входящие звонки" }).length, 0);
    assert.equal(h.listeners.size, 0);
  }
});

test("Настройка звонков по шагам повторно регистрирует уведомления и запрашивает микрофон только по кнопке", async t => {
  const state = { notifications: false, microphone: false, fullScreen: false };
  const settings = [];
  const h = await accountCalls(t, {
    bridge: { status: async () => ({ ...state }), openSettings: async name => settings.push(name) },
  });
  assert.equal(h.listeners.size, 0);
  await h.press("Входящие звонки");
  await h.press("Включить уведомления");
  assert.deepEqual(settings, ["notifications"]);
  assert.deepEqual(h.registrations, []);
  state.notifications = true;
  await h.resume();
  await h.resume();
  assert.deepEqual(h.registrations, ["anna"]);
  assert.deepEqual(h.requests, []);
  state.microphone = true;
  await h.press("Разрешить микрофон");
  assert.deepEqual(h.requests, ["record_audio"]);
  await h.press("Настроить экран звонка");
  assert.deepEqual(settings, ["notifications", "fullScreen"]);
  state.fullScreen = true;
  await h.resume();
  assert.equal(h.root().findAllByProps({ label: "Настроить экран звонка" }).length, 0);
  assert.ok(h.root().findAllByType("Text").some(node => node.children.join("").includes("Все разрешения для звонков включены")));
  await h.press("Входящие звонки");
  assert.equal(h.listeners.size, 0);
});

test("После отказа навсегда приложение предлагает открыть настройки микрофона по кнопке", async t => {
  const settings = [];
  const h = await accountCalls(t, {
    mic: "blocked",
    bridge: {
      status: async () => ({ notifications: true, microphone: false, fullScreen: true }),
      openSettings: async name => settings.push(name),
    },
  });
  await h.press("Входящие звонки");
  await h.press("Разрешить микрофон");
  assert.deepEqual(settings, []);
  await h.press("Открыть настройки");
  assert.deepEqual(settings, ["microphone"]);
  assert.deepEqual(h.registrations, []);
});

test("После ошибки проверку звонков можно повторить, запоздалый результат не меняет закрытый экран", async t => {
  let reply;
  let attempt = 0;
  const h = await accountCalls(t, {
    bridge: { status: async () => {
      if (++attempt === 1) throw Error();
      if (attempt === 2) return { notifications: false, microphone: true, fullScreen: true };
      return new Promise(resolve => { reply = resolve; });
    } },
  });
  await h.press("Входящие звонки");
  await h.press("Проверить ещё раз");
  await h.press("Включить уведомления");
  assert.equal(h.alerts.length, 1);
  await h.resume();
  await h.press("Входящие звонки");
  await act(async () => reply({ notifications: true, microphone: true, fullScreen: true }));
  assert.deepEqual(h.registrations, []);
});
