import test from "node:test";
import assert from "node:assert/strict";
import { ChatDraft, draftKey } from "../src/lib/chat-draft.ts";

test("Текст, ответ и вложения относятся к одному аккаунту, семье и чату", () => {
  const drafts = new Map();
  const key = draftKey("u1", "f1", "a");
  const chat = new ChatDraft();
  const file = new File(["a"], "photo.jpg");
  drafts.set(key, chat);
  chat.edit({ text: "Ответ", selectedFiles: [file], replyTo: { id: "m1" } });
  for (const other of [["u2", "f1", "a"], ["u1", "f2", "a"], ["u1", "f1", "b"]]) {
    assert.equal(drafts.has(draftKey(...other)), false);
  }
  const restored = drafts.get(draftKey("u1", "f1", "a")).read();
  assert.equal(restored.text, "Ответ");
  assert.equal(restored.selectedFiles[0], file);
  assert.equal(restored.replyTo.id, "m1");
});

test("Поздняя отправка очищает только исходный черновик, повторный Enter не дублирует запрос", async () => {
  const a = new ChatDraft(), b = new ChatDraft();
  const request = Promise.withResolvers();
  let calls = 0;
  a.edit({ text: "Первое" });
  const send = () => { calls++; return request.promise; };
  const sending = a.send(send);
  await a.send(send);
  assert.equal(calls, 1);
  b.edit({ text: "Второе" });
  request.resolve({ id: "1" });
  await sending;
  assert.equal(a.read().text, "");
  assert.equal(b.read().text, "Второе");
});

test("При ошибке файлы и текст остаются для повтора", async () => {
  const chat = new ChatDraft();
  const file = new File(["a"], "a.txt");
  chat.edit({ text: "Документ", selectedFiles: [file] });
  await chat.send(async () => { throw new Error("Сбой сети"); });
  assert.equal(chat.read().sending, false);
  assert.equal(chat.read().text, "Документ");
  assert.equal(chat.read().selectedFiles[0], file);
  assert.match(chat.read().error, /Сбой сети/);
});
