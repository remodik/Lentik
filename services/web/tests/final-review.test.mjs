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

async function inviteForm(t, api, requests) {
  const { default: Onboarding } = load("app/onboarding/page.tsx", {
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
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { setItem: (key, value) => requests.push([key, value]) },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Onboarding)); });
  t.after(() => act(() => tree.unmount()));
  const submit = () => act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  const change = (id, value) => act(() => tree.root.findAllByType("input").find(field => field.props.id === id).props.onChange({ target: { value } }));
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
  const { default: Login } = load("app/login/page.tsx", {
    "next/navigation": { useRouter: () => ({ push: path => requests.push(path) }) },
    "next/link": "a",
    "@/lib/api": api,
    "@/components/PinInput": "pin-field",
    "@/components/SecondFactorInput": load("components/SecondFactorInput.tsx"),
    "@/app/login/useAuthError": load("app/login/useAuthError.ts"),
    "@/app/login/usePinLogin": load("app/login/usePinLogin.ts", { "@/lib/api": api, "@/lib/pin": pin }),
  });
  let tree;
  await act(async () => { tree = create(React.createElement(Login)); });
  t.after(() => act(() => tree.unmount()));
  const submit = () => act(async () => tree.root.findByType("form").props.onSubmit({ preventDefault() {} }));
  act(() => {
    tree.root.findByProps({ id: "username" }).props.onChange({ target: { value: " tester " } });
    tree.root.findByType("pin-field").props.onChange("0123");
  });
  await submit();
  assert.deepEqual(requests, [["tester", "0123"]]);
  act(() => tree.root.findByType("input").props.onChange({ target: { value: "012345" } }));
  await submit();
  assert.deepEqual(requests, [["tester", "0123"], ["request", "012345"], "/onboarding"]);
});
