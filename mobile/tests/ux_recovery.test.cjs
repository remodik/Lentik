const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const axios = require("axios");
const load = require("./load-source.cjs");
const errors = load("api/errors.ts", { axios });

test("При потере сети вход не обвиняет пользователя в неверном PIN-коде", () => {
  const message = errors.apiErrorMessage({ isAxiosError: true, code: "ERR_NETWORK" }, "Неверный PIN-код");
  assert.match(message, /интернет/);
  const failure = { isAxiosError: true, response: { status: 503, data: { detail: "Bad Gateway" } } };
  assert.doesNotMatch(errors.apiErrorMessage(failure, "Ошибка"), /Gateway/);
});

test("Ошибки API используют известные коды и сообщения, не раскрывая технические подробности", () => {
  const message = (status, detail) => errors.apiErrorMessage({ isAxiosError: true, response: {
    status, data: { detail },
  } }, "Повторите попытку.");
  assert.match(message(403, { code: "account_banned" }), /заблокирован/);
  assert.match(message(400, "Splits sum must equal amount"), /долей/);
  assert.match(message(409, "Логин уже занят"), /занят/);
  assert.match(message(400, "Инвайт истёк"), /приглашени/);
  assert.equal(message(400, "DBException: ошибка на private.host"), "Повторите попытку.");
  assert.equal(message(400, { code: "unknown", message: "Технические данные" }), "Повторите попытку.");
  assert.equal(message(400, "__proto__"), "Повторите попытку.");
});

async function restore(t, getMe) {
  const removed = [];
  let state;
  const auth = load("context/AuthContext.tsx", {
    react: React, axios, "../api/errors": errors,
    "expo-secure-store": { getItemAsync: async () => "stored", deleteItemAsync: async key => removed.push(key) },
    "../api/client": { TOKEN_KEY: "token" },
    "../api/me": { getMe },
    "../api/auth": {},
    "../push": { startPushRegistration() {}, async stopPushRegistration() {} },
  });
  function Screen() { state = auth.useAuth(); return null; }
  let tree;
  await act(async () => { tree = create(React.createElement(auth.AuthProvider, null, React.createElement(Screen))); });
  t.after(() => act(() => tree.unmount()));
  return { removed, get state() { return state; } };
}

test("После отказа сервера недействительный сеанс удаляется", async t => {
  const { removed, state } = await restore(t, async () => { throw { isAxiosError: true, response: { status: 401 } }; });
  assert.deepEqual(removed, ["token"]);
  assert.equal(state.user, null);
  assert.equal(state.token, null);
  assert.equal(state.restoreFailed, false);
});

test("Только подтверждённая блокировка аккаунта сбрасывает сеанс при 403", async t => {
  const forbidden = detail => ({ isAxiosError: true, response: { status: 403, data: { detail } } });
  let blocked = true;
  const session = await restore(t, async () => {
    if (blocked) throw forbidden("Forbidden");
    return { data: { id: "me" } };
  });
  assert.deepEqual(session.removed, []);
  assert.equal(session.state.user, null);
  assert.equal(session.state.restoreFailed, true);
  blocked = false;
  await act(async () => session.state.retryRestore());
  assert.equal(session.state.user.id, "me");
  assert.equal(session.state.token, "stored");
  const banned = await restore(t, async () => { throw forbidden({ code: "account_banned" }); });
  assert.deepEqual(banned.removed, ["token"]);
  assert.equal(banned.state.user, null);
  assert.equal(banned.state.restoreFailed, false);
});

test("Проверка сессии сохраняет вход при сбое сети и повторяется только по запросу", async t => {
  let attempts = 0;
  const session = await restore(t, async () => {
    if (++attempts === 1) throw { isAxiosError: true, code: "ERR_NETWORK" };
    return { data: { id: "me" } };
  });
  const { state, removed } = session;
  assert.deepEqual(removed, []);
  assert.equal(state.user, null);
  assert.equal(state.token, null);
  assert.equal(state.restoreFailed, true);
  await act(async () => { await Promise.all([state.retryRestore(), state.retryRestore()]); });
  assert.equal(attempts, 2);
  assert.equal(session.state.user.id, "me");
  assert.equal(session.state.restoreFailed, false);
});

test("При обновлении списка сохраняются данные до отзыва доступа или смены семьи", async t => {
  const { useFamilyList } = load("hooks/useFamilyList.ts", { react: React, "../api/errors": errors });
  let state, code, tree;
  const request = async id => {
    if (code) throw { isAxiosError: true, response: { status: code } };
    return [id];
  };
  function List({ id }) { state = useFamilyList(id, request, "Ошибка"); return null; }
  await act(async () => { tree = create(React.createElement(List, { id: "A" })); });
  t.after(() => act(() => tree.unmount()));
  code = 503;
  await act(async () => state.reload());
  assert.deepEqual(state.items, ["A"]);
  assert.ok(state.error);
  await act(async () => tree.update(React.createElement(List, { id: "B" })));
  assert.deepEqual(state.items, []);
  code = 0;
  await act(async () => state.reload());
  assert.deepEqual(state.items, ["B"]);
  code = 403;
  await act(async () => state.reload());
  assert.deepEqual(state.items, []);
});

test("Во всех темах поля различимы на фоне и основные кнопки читаемы", () => {
  const { colors, themeNames, applyAppearance } = load("theme.ts", {});
  const luminance = hex => hex.slice(1).match(/../g).reduce((sum, channel, index) => {
    const n = parseInt(channel, 16) / 255;
    return sum + [0.2126, 0.7152, 0.0722][index] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
  }, 0);
  const contrast = (a, b) => {
    const [light, dark] = [a, b].map(luminance).sort((a, b) => b - a);
    return (light + 0.05) / (dark + 0.05);
  };
  for (const theme of Object.keys(themeNames)) {
    applyAppearance({ theme, large: false });
    for (const surface of [colors.inputBg, colors.surface, colors.background]) {
      assert.ok(contrast(colors.inputBorder ?? colors.border, surface) >= 3, theme);
      assert.ok(contrast(colors.textMuted, surface) >= 4.5, theme);
    }
    for (const bg of [colors.primary, colors.primaryDark, colors.error, colors.success]) {
      assert.ok(contrast(colors.onPrimary, bg) >= 4.5, theme);
    }
  }
});

test("Новый диалог сразу учитывает общую настройку движения и освобождает подписку", async () => {
  let change;
  let subscriptions = 0;
  let removed = 0;
  const { default: Modal, useReducedMotion } = load("components/AccessibleModal.tsx", {
    react: React, "react-native": {
      Modal: "NativeModal", AccessibilityInfo: {
        addEventListener(_name, listener) { subscriptions++; change = listener; return { remove() { removed++; } }; },
        isReduceMotionEnabled: async () => false,
      },
    },
  });
  const firstRender = [];
  function Dialog() {
    firstRender.push(useReducedMotion());
    return React.createElement(Modal, { animationType: "slide" });
  }
  function Screen({ open }) {
    useReducedMotion();
    return open ? React.createElement(Dialog) : null;
  }
  let tree;
  await act(async () => { tree = create(React.createElement(Screen)); });
  act(() => tree.update(React.createElement(Screen, { open: true })));
  assert.equal(firstRender[0], false);
  assert.equal(subscriptions, 1);
  assert.equal(tree.root.findByType("NativeModal").props.animationType, "slide");
  act(() => change(true));
  assert.equal(tree.root.findByType("NativeModal").props.animationType, "none");
  act(() => tree.unmount());
  assert.equal(removed, 1);
});

test("На втором шаге «Назад» возвращает к форме, при отправке не прерывает запрос", () => {
  let handler;
  let calls = 0;
  const back = () => { calls++; };
  const { useStepBack } = load("components/AuthForm.ts", {
    react: React, "../theme": load("theme.ts", {}),
    "react-native": {
      StyleSheet: { create: obj => obj },
      BackHandler: { addEventListener(event, callback) {
        assert.equal(event, "hardwareBackPress");
        handler = callback;
        return { remove() { handler = undefined; } };
      } },
    },
  });
  function Screen({ active, busy }) { useStepBack(active, busy, back); return null; }
  let tree;
  act(() => { tree = create(React.createElement(Screen, { active: true })); });
  assert.equal(handler(), true);
  assert.equal(calls, 1);
  act(() => tree.update(React.createElement(Screen, { busy: true })));
  assert.equal(handler(), true);
  assert.equal(calls, 1);
  act(() => tree.update(React.createElement(Screen)));
  assert.equal(handler, undefined);
  act(() => tree.unmount());
});

for (const [path, submit] of [
  ["/auth/invite", (state, joined) => state.registerByInvite("invite", "Имя", "0123", "1990-01-01", joined)],
  ["/auth/register", state => state.register("new", "Имя", "0123", "1990-01-01")],
  ["/auth/2fa/verify", state => state.verifyLogin("challenge", "123456")],
  ["/auth/pin", state => state.login("test", "0123")],
]) {
  test("Повтор после сбоя проверки профиля не отправляет заново " + path, async t => {
    const posted = [], joined = [];
    let state, stored, requests = 0;
    const api = load("api/auth.ts", {
      "./authFields": load("api/authFields.ts", {}),
      "./client": { async post(url) {
        posted.push(url);
        return { data: { access_token: "new", family_id: "family", user_id: "me" } };
      } },
    });
    const auth = load("context/AuthContext.tsx", {
      react: React, axios, "../api/auth": api, "../api/client": { TOKEN_KEY: "token" },
      "expo-secure-store": {
        getItemAsync: async () => stored,
        setItemAsync: async (_key, value) => { stored = value; },
      },
      "../api/me": { getMe: async () => {
        if (++requests === 1) throw { isAxiosError: true, code: "ERR_NETWORK" };
        return { data: { id: "me", username: "assigned" } };
      } },
      "../push": { startPushRegistration() {} },
    });
    function Screen() { state = auth.useAuth(); return null; }
    let tree;
    await act(async () => { tree = create(React.createElement(auth.AuthProvider, null, React.createElement(Screen))); });
    t.after(() => act(() => tree.unmount()));
    await act(async () => { await submit(state, async account => { joined.push(account); }); });
    assert.equal(stored, "new");
    assert.equal(state.user, null);
    assert.equal(state.restoreFailed, true);
    assert.deepEqual(joined, []);
    await act(async () => { await state.retryRestore(); });
    assert.equal(state.restoreFailed, false);
    assert.equal(state.user.id, "me");
    assert.equal(state.token, "new");
    assert.deepEqual(posted, [path]);
    assert.equal(requests, 2);
    assert.deepEqual(joined, path === "/auth/invite" ? [{ username: "assigned", familyId: "family" }] : []);
  });
}
