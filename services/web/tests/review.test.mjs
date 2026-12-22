import test from "node:test";
import assert from "node:assert/strict";
import { settingsPatch } from "../src/lib/chat-settings.ts";
import { applyPurchase } from "../src/lib/shopping.ts";
import { isSection, navigation, sections } from "../src/lib/sections.ts";

test("Старое длинное название не отправляется при правке другого поля", () => {
  const name = "я".repeat(120);
  const target = { name, description: "Было", slow_mode_seconds: 10, is_18plus: true };
  assert.deepEqual(settingsPatch(target, { ...target, description: " " }), { description: null });
  assert.deepEqual(settingsPatch(target, { ...target, is_18plus: false }), { is_18plus: false });
  assert.deepEqual(settingsPatch(target, { ...target, name: " Новое " }), { name: "Новое" });
  assert.deepEqual(settingsPatch(target, target), {});
});

test("Ответ о покупке не перезаписывает повторное изменение или удаление через WebSocket", () => {
  const original = { id: "milk", is_purchased: false };
  const bought = { ...original, is_purchased: true };
  const other = { id: "eggs", is_purchased: true };
  const current = [{ ...original }, other];
  assert.deepEqual(applyPurchase([original, other], original, bought), [bought, other]);
  assert.deepEqual(applyPurchase(current, original, bought), current);
  assert.deepEqual(applyPurchase([other], original, bought), [other]);
});

test("Все разделы имеют ровно один пункт меню и доступны по фрагменту URL", () => {
  const ids = navigation.flatMap(group => group.sections.map(item => item.id));
  assert.deepEqual(ids.sort(), Object.keys(sections).sort());
  assert.equal(isSection("wishlists"), true);
  assert.equal(isSection("achievements"), true);
  assert.equal(isSection("constructor"), false);
  assert.equal(isSection(""), false);
});
