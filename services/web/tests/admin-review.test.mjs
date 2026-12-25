import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React, { act } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { create } from "react-test-renderer";
import * as icons from "lucide-react";
import ts from "typescript";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { outputText } = ts.transpileModule(
  readFileSync(new URL("../src/app/admin/page.tsx", import.meta.url), "utf8"),
  {
    fileName: "page.tsx",
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    },
  },
);

const anna = { id: "00000000-0000-0000-0000-000000000001", display_name: "Анна", is_banned: true };
const lev = { ...anna, id: "00000000-0000-0000-0000-000000000002", display_name: "Лев" };

async function mount(t, api, search = "") {
  const router = {};
  const modules = {
    react: React, "react/jsx-runtime": jsxRuntime, "lucide-react": icons,
    "next/navigation": { useRouter: () => router }, "next/link": "a",
    "@/lib/api": { adminGetStats: async () => ({ uploads_bytes: 0 }), ...api },
    "@/components/BanUserModal": "ban-form",
    "@/components/ConfirmDialog": { useConfirm: () => ({ confirm: async () => true }) },
  };
  const exports = {};
  const browser = search ? { location: { search } } : undefined;
  new Function("require", "exports", "window", outputText)(name => {
    assert.ok(name in modules, name);
    return modules[name];
  }, exports, browser);

  let tree;
  await act(async () => { tree = create(React.createElement(exports.default)); });
  t.after(() => act(() => tree.unmount()));
  const button = name => tree.root.findAllByType("button").find(b =>
    b.props["aria-label"] === name || b.children.includes(name) || b.findAllByType("span").some(s => s.children.includes(name)),
  );
  return {
    button,
    click: name => act(async () => button(name).props.onClick()),
    input: () => tree.root.findByType("input"),
    async search(value) {
      act(() => tree.root.findByType("input").props.onChange({ target: { value } }));
      await act(async () => { t.mock.timers.tick(350); });
    },
    text: () => JSON.stringify(tree.toJSON()),
  };
}

test("Админка без window позволяет выбрать пользователей и снять блокировки независимо", async t => {
  const pending = new Map();
  const view = await mount(t, {
    adminGetUsers: async () => [anna, lev],
    adminUnbanUser: id => new Promise(resolve => pending.set(id, resolve)),
  });
  await view.click("Пользователи");
  await view.click("Разблокировать: Анна");
  assert.equal(view.button("Разблокировать: Анна").props.disabled, true);
  assert.equal(view.button("Разблокировать: Лев").props.disabled, false);
  await view.click("Разблокировать: Лев");
  await act(async () => pending.get(lev.id)());
  assert.ok(view.button("Заблокировать: Лев"));
  assert.equal(view.button("Разблокировать: Анна").props.disabled, true);
  await act(async () => pending.get(anna.id)());
  assert.ok(view.button("Заблокировать: Анна"));
});

test("Повторная загрузка пользователей показывает новую блокировку от другого модератора", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const requests = [];
  const view = await mount(t, {
    adminGetUsers: async ({ q }) => {
      requests.push(q);
      return [{ ...anna }];
    },
    adminUnbanUser: async () => {},
  }, "?user=invalid");
  await view.click("Разблокировать: Анна");
  assert.ok(view.button("Заблокировать: Анна"));
  await view.search("Анна");
  assert.deepEqual(requests, [undefined, "Анна"]);
  assert.ok(view.button("Разблокировать: Анна"));
});

test("Ссылка на пользователя вне списка открывает семью, повторное открытие сверяет блокировки", async t => {
  const family = { id: "home", name: "Озеро" };
  const view = await mount(t, {
    adminGetUsers: async () => [],
    adminGetUser: async id => ({
      ...anna, id, families: [{ family_id: family.id, family_name: family.name }],
    }),
    adminGetFamilies: async () => [family],
    adminGetFamily: async id => ({ ...family, id, members: [{ ...anna, user_id: anna.id }] }),
    adminUnbanUser: async () => {},
  }, "?user=" + anna.id);
  await view.click("Разблокировать: Анна");
  assert.ok(view.button("Заблокировать: Анна"));
  await view.click("Открыть семью");
  assert.equal(view.input().props.value, family.name);
  await view.click("Разблокировать: Анна");
  assert.ok(view.button("Заблокировать: Анна"));
  await view.click("Озеро");
  await view.click("Озеро");
  assert.ok(view.button("Разблокировать: Анна"));
});

test("Аудит ищет по отображаемому типу объекта и по исходному коду", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = await mount(t, {
    adminGetAudit: async () => [{
      id: "event", action: "user.unbanned", target_type: "user", created_at: "2026-01-01",
    }],
  });
  await view.click("Аудит");
  await view.search("пользователь");
  assert.match(view.text(), /Блокировка снята/);
  await view.search("user");
  assert.match(view.text(), /Блокировка снята/);
});

test("Медленный запрос списка не отменяет снятие блокировки из карточки", async t => {
  let complete;
  const view = await mount(t, {
    adminGetUsers: () => new Promise(resolve => { complete = resolve; }),
    adminGetUser: async () => ({ ...anna, families: [] }),
    adminUnbanUser: async () => {},
  }, "?user=" + anna.id);
  await view.click("Разблокировать: Анна");
  assert.ok(view.button("Заблокировать: Анна"));
  await act(async () => complete([anna]));
  assert.ok(view.button("Заблокировать: Анна"));
});

test("Актуальная карточка обновляет статус загруженной строки", async t => {
  const view = await mount(t, {
    adminGetUsers: async () => [anna],
    adminGetUser: async () => ({ ...anna, is_banned: false, families: [] }),
  }, "?user=" + anna.id);
  assert.ok(view.button("Заблокировать: Анна"));
  await view.click("Анна");
  assert.ok(view.button("Заблокировать: Анна"));
});

test("Медленный запрос карточки не отменяет снятие блокировки из списка", async t => {
  let complete;
  const view = await mount(t, {
    adminGetUsers: async () => [anna],
    adminGetUser: () => new Promise(resolve => { complete = resolve; }),
    adminUnbanUser: async () => {},
  }, "?user=" + anna.id);
  await view.click("Разблокировать: Анна");
  assert.ok(view.button("Заблокировать: Анна"));
  await act(async () => complete({ ...anna, families: [] }));
  assert.ok(view.button("Заблокировать: Анна"));
  assert.match(view.text(), /Не состоит в семьях/);
});
