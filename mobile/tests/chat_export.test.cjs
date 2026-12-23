const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { act, create } = require("react-test-renderer");
const load = require("./load-source.cjs");

const chat = { family_id: "family", id: "chat", name: "Родные", is_18plus: false, slow_mode_seconds: 0 };
const history = length => Array.from({ length }, (_, index) => ({
  chat_id: chat.id, id: String(index), author_display_name: "Анна", readers: [{ user_id: "private" }],
  text: "Сообщение " + index, created_at: "2026-03-01T10:00:00Z",
}));

function setup(getMessages, mode = "simple") {
  const alerts = [];
  const files = [];
  const source = load("components/ChatExport.tsx", {
    react: React,
    "react-native": { Alert: { alert: (...args) => alerts.push(args) }, Text: "Text" },
    "../api/chats": { getMessages },
    "../api/exportJson": {
      shareJson: (name, data) => files.push({ name, data }),
      shareText: (name, text) => files.push({ name, text }),
    },
    "../context/AuthContext": { useAuth: () => ({ user: { ui_mode: mode } }) },
    "./FamilyScreenControls": { familyScreenStyles: {} },
    "./ChatPopup": { ChatMenuItem: "Button" },
  });
  return { ...source, files, alerts };
}

for (const length of [0, 100, 243]) {
  test("Сохранение всей истории в порядке сообщений · " + length, async () => {
    const rows = history(length);
    const calls = [];
    const { collectHistory } = setup(async (family, id, limit, before) => {
      assert.equal(family, "family");
      assert.equal(id, "chat");
      assert.equal(limit, 100);
      calls.push(before);
      const end = before === null ? rows.length : rows.findIndex(row => row.id === before);
      return { data: rows.slice(Math.max(0, end - limit), end) };
    });
    const exported = await collectHistory(chat);
    assert.deepEqual(exported.map(item => item.id), rows.map(item => item.id));
    assert.ok(exported.every(item => !("readers" in item)));
    assert.equal(calls.length, 1 + Math.floor(length / 100));
  });
}

test("Пересечение страниц не дублирует сообщения, повтор курсора прерывает загрузку", async () => {
  const rows = history(120);
  const { collectHistory } = setup(async (_, id, limit, before) =>
    ({ data: before ? rows.slice(0, 21) : rows.slice(20) }));
  assert.equal((await collectHistory(chat)).length, 120);
  let requests = 0;
  const repeated = setup(async () => {
    assert.ok(++requests <= 2);
    return { data: rows.slice(20) };
  });
  await assert.rejects(repeated.collectHistory(chat), /заново/);
  assert.equal(requests, 2);
  await assert.rejects(collectHistory({ ...chat, id: "other" }), /заново/);
});

test("Копия готовится после подтверждения, TXT содержит имена файлов, JSON доступен в режиме эксперта", async () => {
  const data = history(2);
  data[0].attachments = [{ file_name: "фото.jpg", url: "/private/path" }];
  data[1].system_event = "call_ended";
  for (const mode of ["simple", "expert"]) {
    const { default: ChatExport, alerts, files } = setup(async () => ({ data }), mode);
    let tree;
    await act(async () => { tree = create(React.createElement(ChatExport, { chat })); });
    const buttons = tree.root.findAllByType("Button");
    assert.equal(buttons.length, mode === "expert" ? 2 : 1);
    act(() => buttons.at(-1).props.onPress());
    assert.equal(files.length, 0);
    await act(async () => alerts[0][2][1].onPress());
    assert.equal(files.length, 1);
    if (mode === "expert") {
      assert.equal(files[0].data.message_count, 2);
      assert.equal(files[0].data.chat.id, chat.id);
      assert.equal(files[0].data.messages[0].attachments[0].file_name, "фото.jpg");
    } else {
      assert.match(files[0].text, /Анна.+\nСообщение 0\nВложения · фото.jpg/);
      assert.match(files[0].text, /Система/);
      assert.doesNotMatch(files[0].text, /private/);
    }
    act(() => tree.unmount());
  }
});

test("Закрытие меню во время загрузки отменяет выгрузку", async () => {
  let resolve;
  const { default: ChatExport, alerts, files } = setup(() => new Promise(done => { resolve = done; }));
  let tree;
  await act(async () => { tree = create(React.createElement(ChatExport, { chat })); });
  act(() => tree.root.findByType("Button").props.onPress());
  act(() => alerts[0][2][1].onPress());
  act(() => tree.unmount());
  await act(async () => resolve({ data: history(1) }));
  assert.equal(files.length, 0);
});
