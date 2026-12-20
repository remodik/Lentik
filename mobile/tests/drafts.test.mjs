import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatDrafts } from "../src/context/chatDrafts.ts";

test("Возврат в чат восстанавливает только его черновик, даже во время отправки", async () => {
  const drafts = new ChatDrafts();
  const a = drafts.get("u", "f", "a");
  a.edit("Текст");
  for (const ids of [["u", "f", "b"], ["v", "f", "a"], ["u", "g", "a"]]) {
    assert.equal(drafts.get(...ids).read().text, "");
  }
  const task = Promise.withResolvers();
  let requests = 0;
  const submit = () => { requests++; return task.promise; };
  const sending = a.send(submit);
  const reopened = drafts.get("u", "f", "a");
  assert.equal(reopened.read().sending, true);
  await reopened.send(submit);
  assert.equal(requests, 1);
  task.reject(new Error("Нет сети"));
  await sending;
  assert.deepEqual(reopened.read(), { text: "Текст", sending: false, error: true });
  await reopened.send(async () => {});
  assert.equal(a.read().text, "");
});
