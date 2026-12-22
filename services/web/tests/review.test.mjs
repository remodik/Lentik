import test from "node:test";
import assert from "node:assert/strict";
import { settingsPatch } from "../src/lib/chat-settings.ts";
import { createRoleEditor, isRoleLocked } from "../src/lib/member-roles.ts";
import { applyPurchase, mergeShoppingList } from "../src/lib/shopping.ts";
import { isSection, navigation, sections } from "../src/lib/sections.ts";

test("Старое длинное название не отправляется при правке другого поля", () => {
  const name = "я".repeat(120);
  const target = { name, description: "Было", slow_mode_seconds: 10, is_18plus: true };
  assert.deepEqual(settingsPatch(target, { ...target, description: " " }), { description: null });
  assert.deepEqual(settingsPatch(target, { ...target, is_18plus: false }), { is_18plus: false });
  assert.deepEqual(settingsPatch(target, { ...target, name: " Новое " }), { name: "Новое" });
  assert.deepEqual(settingsPatch(target, target), {});
});

test("Подтверждённая покупка переживает запоздалый GET до и после PUT", () => {
  const original = { id: "milk", is_purchased: false, version: 1 };
  const bought = { ...original, is_purchased: true, version: 2 };
  const reloaded = mergeShoppingList([original], [{ ...original }]);
  assert.deepEqual(applyPurchase(reloaded, bought), [bought]);
  assert.deepEqual(mergeShoppingList([bought], [{ ...original }]), [bought]);
});

test("Ответ о покупке не перезаписывает повторное изменение или удаление через WebSocket", () => {
  const bought = { id: "milk", is_purchased: true, version: 2 };
  const other = { id: "eggs", is_purchased: true, version: 1 };
  const current = [{ ...bought, is_purchased: false, version: 3 }, other];
  assert.deepEqual(applyPurchase(current, bought), current);
  assert.deepEqual(applyPurchase([other], bought), [other]);
  assert.deepEqual(mergeShoppingList(current, [other]), [other]);
});

test("Две галочки в одном меню сохраняют обе роли, включая быстрые клики", async () => {
  const writes = [];
  const editor = createRoleEditor(async (_, ids) => {
    writes.push(ids);
    return ids;
  }, () => {});
  const { toggle } = editor;
  await toggle("member", "A", true);
  await toggle("member", "B", true);
  await Promise.all([toggle("member", "A", false), toggle("member", "C", true)]);
  assert.deepEqual(writes, [["A"], ["A", "B"], ["B"], ["B", "C"]]);
});

test("Ошибка выдачи роли не портит следующий выбор и данные другого участника", async () => {
  let current;
  const editor = createRoleEditor(async (_, ids) => {
    if (ids.includes("bad")) throw new Error("Запрещено");
    return ids;
  }, assignments => { current = assignments; });
  editor.load({ one: ["A"], two: ["C"] });
  await Promise.all([
    assert.rejects(editor.toggle("one", "bad", true), /Запрещено/),
    editor.toggle("one", "B", true),
  ]);
  assert.deepEqual(current, { one: ["A", "B"], two: ["C"] });
});

test("Все разделы имеют ровно один пункт меню и доступны по фрагменту URL", () => {
  const ids = navigation.flatMap(group => group.sections.map(item => item.id));
  assert.deepEqual(ids.sort(), Object.keys(sections).sort());
  assert.equal(isSection("wishlists"), true);
  assert.equal(isSection("achievements"), true);
  assert.equal(isSection("constructor"), false);
  assert.equal(isSection(""), false);
});

test("Только владелец назначает роли владельца и администратора", () => {
  for (const role of [{ slug: "owner", permissions: 0 }, { slug: null, permissions: 2147483648 }]) {
    assert.equal(isRoleLocked(role, false), true);
    assert.equal(isRoleLocked(role, true), false);
  }
  assert.equal(isRoleLocked({ slug: "member", permissions: 7 }, false), false);
});
