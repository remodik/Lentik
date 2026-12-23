import test from "node:test";
import assert from "node:assert/strict";
import { catchUpHistory, collectChatHistory, createHistoryRecovery, mergeHistory } from "../src/lib/chat-history.ts";

function history(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i).padStart(3, "0"), chat_id: "chat", created_at: "2026-01-01T10:00:00Z",
  }));
}

function pageOf(rows, { limit, beforeId }) {
  const end = beforeId ? rows.findIndex(m => m.id === beforeId) : rows.length;
  return rows.slice(Math.max(0, end - limit), end);
}

test("Экспорт чата запрашивает не больше 100 записей и сохраняет всю историю по порядку", async () => {
  const rows = history(305);
  const cursors = [];
  const result = await collectChatHistory("chat", async options => {
    assert.equal(options.limit, 100);
    cursors.push(options.beforeId);
    return pageOf(rows, options);
  });
  assert.deepEqual(cursors, [undefined, "205", "105", "005"]);
  assert.deepEqual(result, rows);
});

test("Экспорт исключает дубли и не выдаёт неполный файл при повторе страницы или чужом чате", async () => {
  const rows = history(105);
  const result = await collectChatHistory("chat", async ({ beforeId }) =>
    beforeId ? rows.slice(0, 6) : rows.slice(5));
  assert.deepEqual(result, rows);
  await assert.rejects(collectChatHistory("chat", async () => rows.slice(5)), /заново/);
  await assert.rejects(collectChatHistory("другой", async () => rows), /заново/);
});

for (const gap of [51, 125]) {
  test("После переподключения восстановлены все сообщения, пропущено " + gap, async () => {
    const rows = history(200 + gap);
    const known = rows.slice(150, 200);
    const calls = [];
    const missed = [];
    await catchUpHistory(known, async ({ limit, beforeId }) => {
      calls.push(beforeId);
      return pageOf(rows, { limit, beforeId });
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

function historyView(messages) {
  const view = {
    messages,
    applyPage(page, replace) {
      view.messages = mergeHistory(view.messages, page, new Set(), replace);
    },
  };
  return view;
}

test("Ошибка второй страницы сохраняет первые 50 сообщений и повторяет тот же запрос", async () => {
  const rows = history(126);
  const view = historyView([rows[0]]);
  const requests = [];
  await catchUpHistory(view.messages, async ({ limit, beforeId }) => {
    requests.push(beforeId);
    if (requests.length === 2) {
      assert.deepEqual(view.messages.slice(1), rows.slice(-50));
      throw Object.assign(Error("Сервис временно недоступен"), { status: 503 });
    }
    return pageOf(rows, { limit, beforeId });
  }, view.applyPage);
  assert.deepEqual(requests, [undefined, "076", "076", "026"]);
  assert.deepEqual(view.messages, rows);
});

test("Правка из WebSocket на второй странице сохраняется у сообщения с первой", async () => {
  const rows = history(76);
  const view = historyView([rows[0]]);
  const edited = { ...rows.at(-1), text: "Исправлено", edited: true, reactions: [{ emoji: "👍" }] };
  await catchUpHistory(view.messages, async ({ beforeId }) => {
    if (!beforeId) return rows.slice(-50);
    view.messages = view.messages.map(message => message.id === edited.id ? edited : message);
    return rows.slice(0, 26);
  }, view.applyPage);
  assert.deepEqual(view.messages.at(-1), edited);
  assert.equal(view.messages.length, rows.length);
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

test("Второй обрыв связи — сверяем частичную историю с сервером и сохраняем живые события", async () => {
  const rows = history(126);
  const snapshot = [rows[0]];
  const partialMessageIds = new Set();
  const controller = new AbortController();
  const view = historyView(snapshot);
  await catchUpHistory(snapshot, async options => {
    if (options.beforeId) controller.abort();
    return pageOf(rows, options);
  }, view.applyPage, controller.signal, partialMessageIds);
  assert.equal(view.messages.length, 51);

  const server = rows.filter(m => m.id !== "120").map(m =>
    m.id === "121" ? { ...m, text: "Исправлено" } : m);
  const live = { ...rows[125], id: "126", text: "Новое" };
  view.messages = [...view.messages, live];
  await catchUpHistory(snapshot, async options => {
    if (options.beforeId) view.messages = view.messages.map(m =>
      m.id === "121" ? { ...m, text: "Правка из WebSocket" } : m);
    return pageOf(server, options);
  }, (page, replace) => {
    view.applyPage(page, replace);
    if (page.some(m => m.id === "121"))
      assert.equal(view.messages.find(m => m.id === "121").text, "Исправлено");
  }, undefined, partialMessageIds);
  assert.equal(view.messages.length, server.length + 1);
  assert.equal(view.messages.some(m => m.id === "120"), false);
  assert.equal(view.messages.find(m => m.id === "121").text, "Правка из WebSocket");
  assert.equal(view.messages.at(-1), live);
  assert.equal(partialMessageIds.size, 0);
});

for (const deleted of [true, false]) {
  test("Сообщение WebSocket между двумя обрывами — " + (deleted ? "удаление" : "редактирование"), async () => {
    const server = history(126);
    const view = historyView([server[0]]);
    const recovery = createHistoryRecovery(view.messages);
    function receive(message) {
      recovery.received(message);
      view.messages = [...view.messages, message];
    }

    const live = { ...server[125], id: "126", text: "Исходный текст" };
    const controller = new AbortController();
    await recovery.restore(async options => {
      if (options.beforeId) {
        assert.equal(view.messages.length, 51);
        receive(live);
        controller.abort();
      }
      return pageOf(server, options);
    }, view.applyPage, controller.signal);
    assert.equal(view.messages.at(-1), live);

    if (!deleted) server.push({ ...live, text: "Исправлено", edited: true });
    const newest = { ...live, id: "127", text: "После второго подключения" };
    await recovery.restore(async options => {
      const page = pageOf(server, options);
      if (!options.beforeId) receive(newest);
      return page;
    }, view.applyPage);
    assert.deepEqual(view.messages, [...server, newest]);
  });
}

test("Повторная доставка через WebSocket сохраняет сообщение на границе истории", async () => {
  const snapshot = history(2);
  const recovery = createHistoryRecovery(snapshot);
  const view = historyView(snapshot);
  recovery.received(snapshot[1]);
  await recovery.restore(async () => snapshot, view.applyPage);
  assert.deepEqual(view.messages, snapshot);
});
