import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React, { act } from "react";
import { create } from "react-test-renderer";
import * as jsxRuntime from "react/jsx-runtime";
import * as icons from "lucide-react";
import ts from "typescript";
import * as pin from "../src/lib/pin.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Монтируем клиентские компоненты без Next.js и реального микрофона.
function load(file, dependencies = {}) {
  const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    },
  });
  const modules = { react: React, "react/jsx-runtime": jsxRuntime, "lucide-react": icons, ...dependencies };
  const exports = {};
  new Function("require", "exports", outputText)(name => {
    assert.ok(name in modules, name);
    return modules[name];
  }, exports);
  return exports;
}

for (const [view, kind, label] of [
  ["NotesView", "note", "заметка"],
  ["RemindersView", "reminder", "напоминание"],
]) {
  test(`После сбоя загрузки видна новая запись (${label}), повтор восстанавливает список`, async t => {
    let available = false;
    let created;
    const list = async () => {
      if (!available) throw Error("Нет связи");
      return [created, { ...created, id: "previous", title: "Ранее сохранено" }];
    };
    const save = async (familyId, entry) => {
      created = {
        ...entry, family_id: familyId, id: "new", author_id: "me",
        updated_at: new Date().toISOString(), is_done: false,
      };
      return created;
    };
    const { default: View } = load(`components/${view}.tsx`, {
      "@/components/Modal": "modal",
      "@/components/ConfirmDialog": { useConfirm: () => ({}) },
      "@/lib/usePermissions": { usePermissions: () => ({ perms: null }) },
      "@/lib/markdown": { stripMarkdown: text => text },
      "@/lib/api": { getNotes: list, createNote: save, getReminders: list, createReminder: save },
    });
    let tree;
    await act(async () => { tree = create(React.createElement(View, { familyId: "family", meId: "me" })); });
    t.after(() => act(() => tree.unmount()));
    const byId = suffix => tree.root.findByProps({ "data-testid": kind + "-" + suffix });
    const retry = () => tree.root.findByProps({ role: "alert" }).parent.findByType("button").props.onClick();
    assert.ok(tree.root.findByProps({ role: "alert" }));
    assert.equal(byId("create-btn").props.disabled, false);
    act(() => byId("create-btn").props.onClick());
    act(() => byId("form-title").props.onChange({ target: { value: "Позвонить" } }));
    await act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
    assert.equal(created.title, "Позвонить");
    assert.equal(created.is_personal, true);
    assert.ok(byId("card-new"));
    await act(async () => retry());
    assert.ok(byId("card-new"));
    available = true;
    await act(async () => retry());
    assert.equal(tree.root.findAllByProps({ role: "alert" }).length, 0);
    assert.ok(byId("card-new"));
    assert.ok(byId("card-previous"));
  });
}

test("Сбой обновления списка не отменяет отметку о выполнении напоминания", async t => {
  let done = false;
  const { default: View } = load("components/RemindersView.tsx", {
    "@/components/Modal": "modal",
    "@/components/ConfirmDialog": { useConfirm: () => ({}) },
    "@/lib/usePermissions": { usePermissions: () => ({ perms: null }) },
    "@/lib/api": {
      async getReminders() {
        if (done) throw Error("Нет связи");
        return [{
          id: "one", title: "Звонок", author_id: "me", is_personal: true,
          is_done: false, remind_at: "2030-01-01T10:00:00Z", repeat_rule: "none",
        }];
      },
      async toggleReminderDone(id) {
        done = true;
        return { id, is_done: done, next_remind_at: null };
      },
    },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(View, { familyId: "family", meId: "me" })); });
  t.after(() => act(() => tree.unmount()));
  await act(async () => tree.root.findByProps({ "aria-label": "Отметить выполненным" }).props.onClick());
  assert.ok(tree.root.findByProps({ role: "alert" }));
  assert.equal(tree.root.findAllByProps({ "data-testid": "reminder-card-one" }).length, 0);
  act(() => tree.root.findByProps({ "data-testid": "reminders-tab-done" }).props.onClick());
  assert.ok(tree.root.findByProps({ "aria-label": "Снять отметку" }));
});

test("Повторное нажатие до ответа сервера не меняет напоминание дважды", async t => {
  let complete;
  let calls = 0;
  const reminder = {
    id: "one", title: "Звонок", author_id: "me", is_personal: true,
    is_done: false, remind_at: "2030-01-01T10:00:00Z", repeat_rule: "none",
  };
  const { default: View } = load("components/RemindersView.tsx", {
    "@/components/Modal": "modal",
    "@/components/ConfirmDialog": { useConfirm: () => ({}) },
    "@/lib/usePermissions": { usePermissions: () => ({ perms: null }) },
    "@/lib/api": {
      getReminders: async () => [reminder],
      toggleReminderDone() {
        calls++;
        return new Promise(resolve => { complete = resolve; });
      },
    },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(View, { familyId: "family", meId: "me" })); });
  t.after(() => act(() => tree.unmount()));
  const toggle = tree.root.findByProps({ "aria-label": "Отметить выполненным" }).props.onClick;
  act(() => { toggle(); toggle(); });
  assert.equal(calls, 1);
  assert.equal(tree.root.findByProps({ "data-testid": "reminder-delete-one" }).props.disabled, true);
  await act(async () => { complete({ is_done: true, next_remind_at: null }); });
});

test("Галерея загружает продолжение и после массового удаления сверяет пропущенные файлы", async t => {
  let entries = Array.from({ length: 51 }, (_, i) => ({ id: String(i) }));
  const offsets = [], messages = [];
  let gallery;
  const { useGalleryItems } = load("components/useGalleryItems.tsx", {
    "@/components/ConfirmDialog": { useConfirm: () => ({
      confirm: async () => true,
      notify: async ({ title }) => messages.push(title),
    }) },
    "@/lib/api": { async getGallery(_, limit, offset) {
      offsets.push(offset);
      return entries.slice(offset, offset + limit);
    } },
    "@/lib/api-base": { async apiFetch() {
      entries = entries.filter(item => item.id !== "0");
      return { ok: true };
    } },
  });
  function View() {
    gallery = useGalleryItems("family", item => item.id);
    return gallery.footer;
  }
  let tree;
  await act(async () => { tree = create(React.createElement(View)); });
  t.after(() => act(() => tree.unmount()));
  assert.equal(gallery.items.length, 50);
  await act(async () => { tree.root.findByType("button").props.onClick(); });
  assert.equal(gallery.items.length, 51);
  await act(async () => { await gallery.deleteItems(["0", "50"]); });
  assert.deepEqual(offsets, [0, 50, 0, 50]);
  assert.equal(gallery.items.length, 50);
  assert.deepEqual([...gallery.selected], ["50"]);
  assert.deepEqual(messages, ["Некоторые файлы остались"]);
});

const { menuPlacement, default: ContextMenu } = load("components/ContextMenu.tsx", {
  "react-dom": { createPortal: element => element },
});
const menuSize = { width: 256, height: 190, margin: 8, rowTop: 140, submenuHeight: 300 };

test("На узком экране роли занимают место основного меню и остаются в пределах окна", () => {
  for (const viewportWidth of [320, 390, 480]) {
    for (const x of [0, viewportWidth / 2, viewportWidth]) {
      const { side, left, top } = menuPlacement({
        ...menuSize, x, y: 318, viewportWidth, viewportHeight: 320,
      });
      assert.equal(side, "inside");
      assert.ok(left >= 8 && left + menuSize.width <= viewportWidth - 8);
      assert.ok(top >= 8 && top + menuSize.height <= 312);
    }
  }
});

test("На широком экране меню ролей раскрывается со свободной стороны и сдвигается вверх у нижнего края", () => {
  for (const [x, expected] of [[0, "right"], [1010, "left"]]) {
    const { side, top, submenuTop } = menuPlacement({
      ...menuSize, x, y: 730, viewportWidth: 1024, viewportHeight: 768,
    });
    assert.equal(side, expected);
    assert.ok(top + submenuTop >= 8 && top + submenuTop + menuSize.submenuHeight <= 760);
  }
});

function menuEnvironment(t) {
  const frames = new Set();
  globalThis.document = new EventTarget();
  globalThis.window = new EventTarget();
  globalThis.HTMLElement = class {};
  globalThis.requestAnimationFrame = callback => {
    frames.add(callback);
    return callback;
  };
  globalThis.cancelAnimationFrame = callback => frames.delete(callback);
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.HTMLElement;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  return () => {
    for (const callback of frames) callback();
    frames.clear();
  };
}

test("Прокрутка к кнопке не закрывает меню, следующая прокрутка страницы закрывает", t => {
  const frame = menuEnvironment(t);
  let tree;
  try {
    act(() => { tree = create(React.createElement(ContextMenu, { x: 10, y: 10, entries: [], onClose() {} })); });
    const scroll = () => act(() => { window.dispatchEvent(new Event("scroll")); });
    scroll();
    assert.match(tree.root.findByProps({ role: "menu" }).parent.props.className, /context-menu-enter/);
    frame();
    scroll();
    assert.match(tree.root.findByProps({ role: "menu" }).parent.props.className, /context-menu-closing/);
  } finally {
    act(() => tree?.unmount());
  }
});

test("Стрелка вправо открывает роли, возврат сохраняет выбор только для текущего участника", async t => {
  let tree;
  t.after(() => act(() => tree?.unmount()));
  menuEnvironment(t);
  const updates = [];
  function member(id) {
    return React.createElement(ContextMenu, {
      x: 10, y: 10, onClose() {},
      entries: [{
        type: "submenu", label: "Роли", entries: [
          { type: "check", label: "Владелец", disabled: true, checked: false },
          { type: "check", label: "Семья", checked: false, onToggle: value => updates.push([id, value]) },
        ],
      }],
    });
  }
  act(() => { tree = create(member("one")); });
  const roles = () => tree.root.findAllByProps({ role: "menuitemcheckbox" });
  function open() {
    const trigger = tree.root.findByProps({ "aria-haspopup": "menu" });
    const target = { closest: () => ({}), getAttribute: name => trigger.props[name], click: trigger.props.onClick };
    act(() => tree.root.find(node => node.props.onKeyDown).props.onKeyDown({
      key: "ArrowRight", target, preventDefault() {}, stopPropagation() {},
    }));
    assert.equal(roles()[0].props.disabled, true);
  }
  open();
  await act(async () => roles()[1].props.onClick());
  assert.deepEqual(updates, [["one", true]]);
  act(() => tree.root.findByProps({ "data-back": true }).props.onClick());
  assert.equal(roles().length, 0);
  open();
  assert.equal(roles()[1].props["aria-checked"], true);
  act(() => tree.update(member("two")));
  assert.equal(roles().length, 0);
  open();
  assert.equal(roles()[1].props["aria-checked"], false);
});

const sessionApi = load("lib/api.ts", { "@/lib/api-base": {} });

async function authForm(t, page, api, requests, query = "token=family-invite") {
  const navigate = path => requests.push(path);
  const router = { push: navigate, replace: navigate };
  const { default: Form } = load(page, {
    "next/link": "a",
    "next/navigation": {
      useSearchParams: () => new URLSearchParams(query),
      useRouter: () => router,
    },
    "@/components/PinInput": "pin-field",
    "@/components/SecondFactorInput": load("components/SecondFactorInput.tsx"),
    "@/components/SubscriptionModal": "subscription",
    "@/components/ConfirmDialog": { useConfirm: () => ({ notify: message => requests.push(message) }) },
    "@/app/login/useAuthError": load("app/login/useAuthError.ts"),
    "@/lib/pin": pin,
    "@/lib/families": { FREE_FAMILY_LIMIT: 2 },
    "@/lib/api": { ...sessionApi, ...api },
    "@/app/login/usePinLogin": load("app/login/usePinLogin.ts", { "@/lib/api": api, "@/lib/pin": pin }),
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Form)); });
  t.after(() => act(() => tree.unmount()));
  const submit = () => act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  const change = (id, value) => act(() => tree.root.find(node => node.type === "input" && node.props.id === id).props.onChange({ target: { value } }));
  return { tree, submit, change };
}

for (const [label, component] of [
  ["Вход с главной", "components/EnterAppButton.tsx"],
  ["Вход по приглашению", "app/onboarding/page.tsx"],
]) {
  test(label + " отличает отказ в доступе от блокировки аккаунта", async t => {
    let detail = "Нет доступа";
    const navigation = [];
    const { tree } = await authForm(t, component, {
      getMe: async () => { throw Object.assign(Error(), { status: 403, detail }); },
    }, navigation);
    const click = () => act(async () => tree.root.findByType("button").props.onClick());
    if (component.startsWith("components/")) {
      await click();
      assert.match(navigation.shift().description, /подтвердить доступ/);
      assert.equal(tree.root.findByType("button").props.disabled, false);
    } else {
      assert.match(tree.root.findByProps({ role: "alert" }).children.join(""), /подтвердить доступ/);
      assert.equal(tree.root.findAllByType("form").length, 0);
    }
    assert.deepEqual(navigation, []);
    detail = { code: "account_banned", reason: null, expires_at: null };
    await click();
    assert.deepEqual(navigation, ["/login?reason=banned"]);
  });
}

test("При потере доступа к семье повтор предлагает доступные семьи до загрузки переписки", async t => {
  const calls = [];
  let families = [
    { family_id: "a", family_name: "Дома" },
    { family_id: "b", family_name: "На даче" },
  ];
  const { default: App } = load("app/app/page.tsx", {
    "next/navigation": { useRouter: () => ({}) },
    "next/dynamic": () => "section",
    "@/lib/api": {
      ...sessionApi,
      getMe: async () => ({ id: "me" }),
      getMyFamilies: async () => families,
      getFamily: async id => { calls.push(id); return { id, members: [] }; },
      getChats: async id => {
        calls.push("chats-" + id);
        if (id === "b") throw Object.assign(Error("Нет доступа"), { status: 403 });
        return [];
      },
    },
    "@/lib/api-base": {},
    "@/lib/families": {},
    "@/lib/push": { initPushNotifications() {} },
    "@/lib/useSection": { useSection: () => ["chat", () => {}] },
    "@/lib/useContextMenu": { useContextMenu: () => ({}) },
    "@/lib/useCtrlResize": { useCtrlResize: () => ({ width: 288 }) },
    "@/lib/usePermissions": { PermissionsProvider: "permissions" },
    "@/lib/useUserMode": { UserModeProvider: "user-mode" },
    "@/components/ConfirmDialog": { useConfirm: () => ({}) },
    "@/components/CopyIdButton": { ExpertIdRow: "copy-id" },
    "@/components/FamilyContextMenuRoot": "context-menu",
    "@/components/FamilySettingsModal": "family-settings",
    "@/components/SubscriptionModal": "subscription",
    "@/components/ChatSettingsModal": "chat-settings",
    "@/components/ChatView": "chat",
    "@/components/Modal": "modal",
    "@/components/AppLayout": "app-layout",
  });
  let tree;
  await act(async () => { tree = create(React.createElement(App)); });
  t.after(() => act(() => tree.unmount()));
  const layout = () => tree.root.findByType("app-layout").props;
  const click = label => act(async () => tree.root.findAllByType("button")
    .find(button => button.children.includes(label)).props.onClick());
  await act(async () => layout().onFamilySwitch("b"));
  families = families.slice(0, 1);
  await click("Повторить");
  assert.deepEqual(calls, ["a", "chats-a", "b", "chats-b"]);
  assert.equal(tree.root.findAllByType("app-layout").length, 0);
  await click("Дома");
  assert.equal(layout().family.id, "a");
  assert.deepEqual(calls.slice(4), ["a", "chats-a"]);
});

async function inviteForm(t, api, requests) {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { setItem: (key, value) => requests.push([key, value]) },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  const { tree, submit, change } = await authForm(t, "app/onboarding/page.tsx", api, requests);
  act(() => tree.root.findAllByProps({ name: "account" })[1].props.onChange());
  change("username", "tester");
  return { tree, submit, change };
}

test("Во время входа по приглашению логин заблокирован, а код относится к отправленному имени", async t => {
  const result = Promise.withResolvers();
  const requests = [];
  const api = {
    getMe: async () => { throw Object.assign(Error("Нет сессии"), { status: 401 }); },
    loginByPin: async username => { requests.push(username); return result.promise; },
    twoFactorApi: { verify: async (token, code) => requests.push([token, code]) },
    joinFamilyByToken: async token => { requests.push(token); return { family_id: "family" }; },
  };
  const { tree, submit, change } = await inviteForm(t, api, requests);
  act(() => tree.root.findByType("pin-field").props.onChange("0123"));
  let pending;
  act(() => { pending = tree.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
  const input = tree.root.findByProps({ id: "username" });
  assert.ok(input.props.readOnly || input.props.disabled);
  // Имитируем запоздалое событие, уже отправленное до блокировки поля.
  change("username", "");
  await act(async () => {
    result.resolve({ requires_2fa: true, challenge_token: "request" });
    await pending;
  });
  assert.match(tree.root.findByProps({ htmlFor: "second-factor-code" }).children.join(""), /tester/);
  change("second-factor-code", "012345");
  await submit();
  assert.deepEqual(requests, ["tester", ["request", "012345"], "family-invite", ["familyId", "family"], "/app"]);
});

test("Приглашение сохраняется до подтверждения 2FA, в том числе после истечения запроса", async t => {
  const requests = [];
  let attempt = 0;
  const api = {
    getMe: async () => { throw Object.assign(Error("Нет сессии"), { status: 401 }); },
    async loginByPin() {
      requests.push("pin");
      return { requires_2fa: true, challenge_token: "request-" + ++attempt };
    },
    twoFactorApi: {
      async verify(token, code) {
        requests.push([token, code]);
        if (attempt === 1) throw Object.assign(Error("Истёк срок"), { status: 410 });
        if (code === "000000") throw Object.assign(Error("Неверный код"), { status: 401 });
        return { user_id: "member" };
      },
    },
    async joinFamilyByToken(token) {
      requests.push(["join", token]);
      return { family_id: "family" };
    },
  };
  const { tree, submit, change } = await inviteForm(t, api, requests);
  for (const code of ["012345", "000000"]) {
    act(() => tree.root.findByType("pin-field").props.onChange("0123"));
    await submit();
    assert.equal(requests.at(-1), "pin");
    change("second-factor-code", code);
    await submit();
    assert.equal(tree.root.findByProps({ id: "token" }).props.value, "family-invite");
  }
  change("second-factor-code", "backup-code");
  await submit();
  assert.deepEqual(requests, [
    "pin", ["request-1", "012345"], "pin", ["request-2", "000000"], ["request-2", "backup-code"],
    ["join", "family-invite"], ["familyId", "family"], "/app",
  ]);
});

test("Ответ в другой вкладке гасит только соответствующий входящий звонок", () => {
  let ringing = false;
  const { CallProvider } = load("components/CallProvider.tsx", {
    "./Modal": "modal",
    "@/lib/call-media": { ringtone() { ringing = true; return () => { ringing = false; }; } },
  });
  const handler = { current: null };
  let tree;
  act(() => { tree = create(React.createElement(CallProvider, {
    self: "me", handler, members: [], socket: { current: null },
  })); });
  const send = (type, user_id, call_id = "one") => act(() => handler.current({
    type: "call:" + type, call_id, user_id, participants: [],
  }));
  send("incoming", "owner");
  send("participant_joined", "other");
  send("participant_joined", "me", "two");
  assert.equal(ringing, true);
  send("participant_joined", "me");
  assert.equal(ringing, false);
  assert.equal(tree.root.findAllByType("modal").length, 0);
  act(() => tree.unmount());
});

test("Обычный вход использует тот же второй фактор и принимает PIN с ведущим нулём", async t => {
  const requests = [];
  const api = {
    async loginByPin(username, pin) {
      requests.push([username, pin]);
      return { requires_2fa: true, challenge_token: "request" };
    },
    twoFactorApi: { verify: async (token, code) => requests.push([token, code]) },
    getMyFamilies: async () => [],
  };
  const { tree, submit, change } = await authForm(t, "app/login/page.tsx", api, requests);
  change("username", " tester ");
  act(() => {
    tree.root.findByType("pin-field").props.onChange("0123");
  });
  await submit();
  assert.deepEqual(requests, [["tester", "0123"]]);
  change("second-factor-code", "012345");
  await submit();
  assert.deepEqual(requests, [["tester", "0123"], ["request", "012345"], "/onboarding"]);
});

const exitHook = load("lib/useExit.ts");

test("Повторное открытие до конца перехода отменяет очистку предыдущего слоя", async t => {
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });
  const panel = { current: { getAnimations: () => [{ finished }] } };
  let value;
  function Probe({ visible }) {
    value = exitHook.useExit(visible, panel);
    return null;
  }
  let tree;
  t.after(() => act(() => tree.unmount()));
  const show = visible => React.createElement(Probe, { visible });
  act(() => { tree = create(show("Фото")); });
  act(() => tree.update(show(null)));
  assert.equal(value, "Фото");
  act(() => tree.update(show("Видео")));
  await act(async () => finish());
  assert.equal(value, "Видео");
  panel.current = { getAnimations: () => [] };
  act(() => tree.update(show(null)));
  assert.equal(value, null);
});

test("Обновление слоя не повторяет layout-эффекты и ждёт перехода со следующего кадра", async t => {
  const frame = menuEnvironment(t);
  const animation = Promise.withResolvers();
  let reduced = false, started = false, commits = 0;
  window.matchMedia = () => ({ matches: reduced });
  const panel = { current: { isConnected: true, getAnimations: () => started ? [{ finished: animation.promise }] : [] } };
  function Probe({ visible }) {
    React.useLayoutEffect(() => { commits++; });
    return exitHook.useExit(visible, panel);
  }
  const show = visible => React.createElement(Probe, { visible });
  let tree;
  act(() => { tree = create(show("Фото")); });
  t.after(() => act(() => tree.unmount()));
  act(() => tree.update(show("Видео")));
  assert.equal(commits, 2);
  act(() => tree.update(show(null)));
  assert.equal(tree.toJSON(), "Видео");
  started = true;
  act(frame);
  assert.equal(tree.toJSON(), "Видео");
  await act(async () => animation.resolve());
  assert.equal(tree.toJSON(), null);
  started = false;
  reduced = true;
  act(() => tree.update(show("Фото")));
  act(() => tree.update(show(null)));
  assert.equal(tree.toJSON(), null);
});

test("Новое подтверждение отменяет старое, двойное нажатие не меняет ответ", async t => {
  const { ConfirmProvider, useConfirm } = load("components/ConfirmDialog.tsx", {
    "@/lib/useExit": exitHook,
    "@/lib/focusDialog": load("lib/focusDialog.ts"),
    "react-dom": { createPortal: element => element },
  });
  let tree, controls;
  globalThis.document = { body: {} };
  t.after(() => {
    act(() => tree?.unmount());
    delete globalThis.document;
  });
  function Consumer() {
    controls = useConfirm();
    return null;
  }
  act(() => { tree = create(React.createElement(ConfirmProvider, null, React.createElement(Consumer))); });
  let first, second;
  act(() => { first = controls.confirm({ title: "Удалить фотографию?" }); });
  act(() => { second = controls.confirm({ title: "Удалить заметку?" }); });
  assert.equal(await first, false);
  const [cancel, confirm] = tree.root.findAllByType("button");
  act(() => {
    confirm.props.onClick();
    cancel.props.onClick();
  });
  assert.equal(await second, true);
  assert.equal(tree.root.findAllByProps({ role: "dialog" }).length, 0);
});

test("Счётчик совпадает со списком, и смена семьи очищает уведомления и всплывающие сообщения", async t => {
  const { useNotifications } = load("components/NotificationSystem.tsx", {
    "@/lib/api-base": { fetchWsTicket: async () => "", wsUrl: path => path },
  });
  let tree, data, socket;
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = class {
    constructor() { socket = this; }
    close() {}
  };
  t.after(() => {
    act(() => tree?.unmount());
    globalThis.WebSocket = previous;
  });
  function Consumer({ family }) {
    data = useNotifications(family, "test");
    return null;
  }
  const render = family => React.createElement(Consumer, { family });
  await act(async () => { tree = create(render("one")); });
  const first = socket;
  function incoming(ws) { ws.onmessage({ data: JSON.stringify({ type: "calendar_event" }) }); }
  act(() => { for (let i = 0; i < 53; i++) incoming(first); });
  assert.equal(data.unread, 50);
  assert.equal(data.toasts.length, 2);
  act(() => data.dismissToast(data.toasts[0].id));
  assert.equal(data.toasts.length, 1);
  assert.equal(data.unread, 50);
  act(() => data.markRead(data.allNotifications[0].id));
  assert.equal(data.toasts.length, 0);
  assert.equal(data.unread, 49);
  act(() => data.dismiss(data.allNotifications[1].id));
  assert.equal(data.unread, 48);
  act(() => data.clearUnread());
  assert.equal(data.unread, 0);
  assert.equal(data.allNotifications.length, 49);
  await act(async () => tree.update(render("two")));
  act(() => incoming(first));
  assert.equal(data.allNotifications.length, 0);
  assert.equal(data.toasts.length, 0);
  act(() => incoming(socket));
  assert.equal(data.unread, 1);
  act(() => data.clearAll());
  assert.equal(data.unread, 0);
  assert.equal(data.toasts.length, 0);
});

test("Сетевой сбой при открытии приглашения не подменяет сессию гостевой формой", async t => {
  let offline = true;
  const { tree } = await authForm(t, "app/onboarding/page.tsx", {
    getMe: async () => {
      if (offline) throw Error("Нет связи");
      return { username: "guest" };
    },
    getMyFamilies: async () => [],
  }, []);
  assert.equal(tree.root.findAllByType("form").length, 0);
  assert.equal(tree.root.findByProps({ role: "alert" }).children.length, 1);
  offline = false;
  await act(async () => tree.root.findByType("button").props.onClick());
  assert.equal(tree.root.findByProps({ id: "token" }).props.value, "family-invite");
  assert.equal(tree.root.findAllByProps({ name: "account" }).length, 0);
});

test("Ошибка выдачи приглашения не возвращает форму создания семьи", async t => {
  const calls = [];
  const invites = [];
  const retry = Promise.withResolvers();
  const { tree } = await authForm(t, "app/onboarding/page.tsx", {
    getMe: async () => ({ username: "owner" }),
    getMyFamilies: async () => [],
    createFamily: async name => { calls.push(name); return { id: "created" }; },
    createInvite: async id => {
      invites.push(id);
      if (invites.length === 1) throw Error("Нет связи");
      return retry.promise;
    },
    buildFamilyInviteLink: token => "/onboarding?token=" + token,
  }, calls, "");
  const find = id => tree.root.findByProps({ "data-testid": id });
  act(() => find("choice-create-btn").props.onClick());
  act(() => find("family-name-input").props.onChange({ target: { value: "Наш дом" } }));
  await act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  assert.match(tree.root.findByProps({ role: "alert" }).children.join(""), /Участники/);
  assert.equal(tree.root.findAllByType("form").length, 0);
  const retryButtons = () => tree.root.findAllByType("button").filter(b => b.children.includes("Повторить"));
  act(() => retryButtons()[0].props.onClick());
  assert.equal(retryButtons().length, 0);
  assert.equal(tree.root.findByProps({ role: "status" }).children[0], "Готовим приглашение…");
  await act(async () => retry.resolve({ token: "new" }));
  assert.equal(tree.root.findByType("input").props.value, "/onboarding?token=new");
  assert.deepEqual(invites, ["created", "created"]);
  act(() => find("go-to-app-btn").props.onClick());
  assert.deepEqual(calls, ["Наш дом", "/app"]);
});

test("Закрытие нижнего диалога не разблокирует фон и не уводит фокус из верхнего", t => {
  const { focusDialog } = load("lib/focusDialog.ts");
  menuEnvironment(t);
  class Panel extends EventTarget {
    isConnected = true;
    inert = false;
    closing = false;
    parentElement = document.body;
    constructor() {
      super();
      this.parentElement.children.push(this);
    }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    contains(node) { return this === node; }
    matches(selector) { return selector === ".is-closing" && this.closing; }
    focus() { document.activeElement = this; }
  }
  globalThis.HTMLElement = Panel;
  document.body = { children: [] };
  const page = new Panel();
  const hidden = new Panel();
  hidden.inert = true;
  page.focus();
  const lower = new Panel();
  const closeLower = focusDialog(lower);
  const removedButton = new Panel();
  removedButton.focus();
  const closeChild = focusDialog(new Panel());
  removedButton.isConnected = false;
  closeChild();
  assert.equal(document.activeElement, lower);
  const upper = new Panel();
  const closeUpper = focusDialog(upper);
  lower.closing = true;
  closeLower();
  closeLower();
  assert.equal(page.inert, true);
  assert.equal(document.activeElement, upper);
  closeUpper();
  assert.equal(lower.inert, true);
  assert.equal(hidden.inert, true);
  assert.equal(page.inert, false);
  assert.equal(document.activeElement, page);
});

test("Локальный месяц включает полночь на границе года и учитывает смену часового пояса", async t => {
  const previous = process.env.TZ;
  t.after(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
  const calls = [];
  let dates;
  const { getLocalCalendarEvents } = load("lib/api.ts", {
    "@/lib/api-base": {
      normalizeApiPayload: rows => rows,
      apiFetch: async (path, { signal }) => {
        const params = new URL(path, "http://localhost").searchParams;
        const key = params.get("year") + "-" + params.get("month").padStart(2, "0");
        calls.push(key);
        assert.ok(signal instanceof AbortSignal);
        // Событие могло переместиться между месяцами во время параллельной загрузки.
        const page = dates.filter(d => d.starts_at.startsWith(key));
        if (calls.length > 1) page.push({ ...dates[1] });
        return { ok: true, json: async () => page };
      },
    },
  });
  for (const [zone, month, expected] of [
    ["Europe/Moscow", 0, ["2025-12", "2026-01"]],
    ["America/New_York", 2, ["2026-03", "2026-04"]],
    ["UTC", 0, ["2026-01"]],
  ]) {
    process.env.TZ = zone;
    calls.length = 0;
    const start = new Date(2026, month, 1).getTime();
    const end = new Date(2026, month + 1, 1).getTime();
    dates = [start - 1, start, end - 1, end].map((ms, id) => ({ id: String(id), starts_at: new Date(ms).toISOString() }));
    const events = await getLocalCalendarEvents("f", 2026, month, new AbortController().signal);
    assert.deepEqual(calls, expected);
    assert.deepEqual(events, dates.slice(1, 3));
  }
});

test("Ошибки полей локализованы по контракту, внутренние строки остаются в detail", async () => {
  const detail = [
    { type: "value_error", msg: "Value error, Дата рождения не может быть в будущем." },
    { type: "value_error", msg: "Value error, Splits sum must equal amount." },
    { type: "string_pattern_mismatch", loc: ["body", "pin"], msg: "String should match pattern" },
    { type: "value_error", msg: "Ошибка SQL: test" },
    { type: "value_error", msg: 42 },
  ];
  const { getMe } = load("lib/api.ts", {
    "@/lib/api-base": { apiFetch: async () => ({ status: 422, ok: false, json: async () => ({ detail }) }) },
  });
  await assert.rejects(getMe(), err => {
    assert.equal(err.status, 422);
    assert.equal(err.detail, detail);
    assert.equal(err.message, "Дата рождения не может быть в будущем. Сумма долей должна совпадать с суммой расхода. PIN должен содержать от 4 до 8 цифр.");
    return true;
  });
});

test("Проверка логина учитывает пробелы, ожидание ввода и отмену старого запроса", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [];
  const { useUsernameCheck } = load("lib/useUsernameCheck.ts", {
    "./api-base": {
      apiFetch: (path, { signal }) => {
        const result = Promise.withResolvers();
        requests.push({ signal, result });
        return result.promise;
      },
    },
  });
  let status, tree;
  function Probe({ name }) {
    status = useUsernameCheck(name, " anna ").status;
    return null;
  }
  const show = name => React.createElement(Probe, { name });
  act(() => { tree = create(show("anna")); });
  t.after(() => act(() => tree.unmount()));
  assert.equal(status, undefined);
  act(() => tree.update(show(" lena ")));
  assert.equal(status, "checking");
  assert.equal(requests.length, 0);
  act(() => t.mock.timers.tick(500));
  act(() => tree.update(show("vera")));
  assert.equal(requests[0].signal.aborted, true);
  act(() => t.mock.timers.tick(500));
  const response = available => ({ ok: true, json: async () => ({ available }) });
  await act(async () => requests[1].result.resolve(response(true)));
  await act(async () => requests[0].result.resolve(response(false)));
  assert.equal(status, "available");
});
