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

async function authForm(t, page, api, requests) {
  const { default: Form } = load(page, {
    "next/link": "a",
    "next/navigation": {
      useSearchParams: () => new URLSearchParams("token=family-invite"),
      useRouter: () => ({ push: path => requests.push(path) }),
    },
    "@/components/PinInput": "pin-field",
    "@/components/SecondFactorInput": load("components/SecondFactorInput.tsx"),
    "@/components/SubscriptionModal": "subscription",
    "@/components/ConfirmDialog": { useConfirm: () => ({}) },
    "@/app/login/useAuthError": load("app/login/useAuthError.ts"),
    "@/lib/pin": pin,
    "@/lib/families": {},
    "@/lib/api": api,
    "@/app/login/usePinLogin": load("app/login/usePinLogin.ts", { "@/lib/api": api, "@/lib/pin": pin }),
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Form)); });
  t.after(() => act(() => tree.unmount()));
  const submit = () => act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  const change = (id, value) => act(() => tree.root.find(node => node.type === "input" && node.props.id === id).props.onChange({ target: { value } }));
  return { tree, submit, change };
}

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
    getMe: async () => { throw Error("Нет сессии"); },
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
    getMe: async () => { throw Error("Нет сессии"); },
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
