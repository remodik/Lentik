import test from "node:test";
import assert from "node:assert/strict";
import { catchUpHistory, mergeHistory } from "../src/lib/chat-history.ts";

function history(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i).padStart(3, "0"), chat_id: "chat", created_at: "2026-01-01T10:00:00Z",
  }));
}

for (const gap of [51, 125]) {
  test("После переподключения восстановлены все сообщения, пропущено " + gap, async () => {
    const rows = history(200 + gap);
    const known = rows.slice(150, 200);
    const calls = [];
    const missed = await catchUpHistory(known, async ({ limit, beforeId }) => {
      calls.push(beforeId);
      const end = beforeId ? rows.findIndex(m => m.id === beforeId) : rows.length;
      return rows.slice(Math.max(0, end - limit), end);
    });
    assert.deepEqual(missed.map(m => m.id), rows.slice(200).map(m => m.id));
    assert.equal(calls.length, Math.ceil((gap + 1) / 50));
  });
}

test("Удалённый курсор не приводит к бесконечной загрузке одной страницы", async () => {
  const rows = history(55);
  let requests = 0;
  await assert.rejects(catchUpHistory([rows[0]], async () => {
    assert.ok(++requests < 3);
    return rows.slice(-50);
  }), /курсор/i);
  assert.equal(requests, 2);
});

test("Обновления, реакции и удаления из WebSocket имеют приоритет над историей", () => {
  const rows = history(6);
  const live = { ...rows[4], reactions: [{ emoji: "👍" }] };
  const merged = mergeHistory([rows[0], live, rows[5]], [...rows, rows[1]], new Set([rows[2].id]));
  assert.deepEqual(merged, [rows[0], rows[1], rows[3], live, rows[5]]);
});

test("Пустой до разрыва чат загружается до начала истории", async () => {
  const rows = history(60);
  const restored = await catchUpHistory([], async ({ beforeId }) =>
    beforeId ? rows.slice(0, 10) : rows.slice(10));
  assert.deepEqual(restored, rows);
});
