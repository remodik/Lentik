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
    const missed = [];
    await catchUpHistory(known, async ({ limit, beforeId }) => {
      calls.push(beforeId);
      const end = beforeId ? rows.findIndex(m => m.id === beforeId) : rows.length;
      return rows.slice(Math.max(0, end - limit), end);
    }, page => missed.unshift(...page));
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
  }, () => {}), /курсор/i);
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
  const restored = [];
  await catchUpHistory([], async ({ beforeId }) =>
    beforeId ? rows.slice(0, 10) : rows.slice(10), page => restored.unshift(...page));
  assert.deepEqual(restored, rows);
});

test("Ошибка второй страницы сохраняет первые 50 сообщений и повторяет тот же запрос", async () => {
  const rows = history(126);
  let current = [rows[0]];
  const requests = [];
  await catchUpHistory(current, async ({ limit, beforeId }) => {
    requests.push(beforeId);
    if (requests.length === 2) {
      assert.deepEqual(current.slice(1), rows.slice(-50));
      throw Object.assign(Error("Сервис временно недоступен"), { status: 503 });
    }
    const end = beforeId ? rows.findIndex(m => m.id === beforeId) : rows.length;
    return rows.slice(Math.max(0, end - limit), end);
  }, page => { current = mergeHistory(current, page, new Set()); });
  assert.deepEqual(requests, [undefined, "076", "076", "026"]);
  assert.deepEqual(current, rows);
});

test("Правка из WebSocket на второй странице сохраняется у сообщения с первой", async () => {
  const rows = history(76);
  let current = [rows[0]];
  const edited = { ...rows.at(-1), text: "Исправлено", edited: true, reactions: [{ emoji: "👍" }] };
  await catchUpHistory(current, async ({ beforeId }) => {
    if (!beforeId) return rows.slice(-50);
    current = current.map(message => message.id === edited.id ? edited : message);
    return rows.slice(0, 26);
  }, page => { current = mergeHistory(current, page, new Set()); });
  assert.deepEqual(current.at(-1), edited);
  assert.equal(current.length, rows.length);
});

test("Внутри миллисекунды порядок задают микросекунды и только затем UUID", () => {
  const earlier = { id: "ffff", created_at: "2026-01-01T10:00:00.1231Z" };
  const later = { id: "aaaa", created_at: "2026-01-01T10:00:00.123900+00:00" };
  const same = { id: "bbbb", created_at: "2026-01-01T10:00:00.123100Z" };
  assert.deepEqual(mergeHistory([earlier], [later, same], new Set()), [same, earlier, later]);
});

test("Ошибка доступа не вызывает автоматических повторов и не стирает первую страницу", async () => {
  const rows = history(76);
  const pages = [];
  let calls = 0;
  await assert.rejects(catchUpHistory([rows[0]], async ({ beforeId }) => {
    calls++;
    if (beforeId) throw Object.assign(Error("Нет доступа"), { status: 403 });
    return rows.slice(-50);
  }, page => pages.push(page)), { status: 403 });
  assert.equal(calls, 2);
  assert.deepEqual(pages, [rows.slice(-50)]);
});

test("После отключения сокета повторный запрос не запускается", async () => {
  const controller = new AbortController();
  let calls = 0;
  const loading = catchUpHistory([], async () => {
    calls++;
    throw Object.assign(Error("Сервис временно недоступен"), { status: 503 });
  }, assert.fail, controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await loading;
  assert.equal(calls, 1);
});
