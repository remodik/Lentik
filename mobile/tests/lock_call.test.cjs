const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { act, create } = require("react-test-renderer");
const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const load = require("./load-source.cjs");

function harness(t, opts = {}) {
  const events = [];
  let listener, onConnectionChange;
  const timers = [];
  const api = load("calls/invitation.ts", {
    "../api/client": {
      get: async url => {
        events.push(url);
        return { data: opts.wrongAccount ? { ...invite, userId: randomUUID() } : invite };
      },
      post: async url => events.push(url),
    },
  });
  const emitter = new EventEmitter();
  const native = {
    PermissionsAndroid: {
      PERMISSIONS: { RECORD_AUDIO: "microphone" }, RESULTS: { GRANTED: "granted" },
      check: async () => !opts.firstRequest,
      request: async () => { events.push("ask"); return opts.firstRequest; },
    },
    AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
    NativeModules: { LentikCalls: {
      waitForCallTimer: ms => new Promise(resolve => timers.push({ ms, resolve })),
      answered: async () => !!opts.alreadyAnswered,
      answer: async () => true,
      closeScreen: () => events.push("close"),
      dismiss: () => events.push("dismiss"),
      startTalk: async (id, locked, since) => { events.push(["start", id, locked, since]); return true; },
      stopTalk: id => events.push(["stop", id]),
    } },
    DeviceEventEmitter: {
      addListener(name, fn) { emitter.on(name, fn); return { remove() { emitter.off(name, fn); } }; },
    },
    StyleSheet: { create: value => value }, ScrollView: "Scroll", Text: "Text", View: "View",
  };
  const timing = { "./callTimeout": load("calls/callTimeout.ts", { "react-native": native }) };
  const sessionModule = load("calls/CallSession.ts", {
    ...timing,
    "./CallMedia": { CallMedia: class {
      constructor(send, report, micLost, onChange) { onConnectionChange = onChange; }
      async open() { events.push("mic"); }
      close() { events.push("release"); }
      mute() {}
      disconnect() {}
      remove() {}
      join() { events.push("connected"); }
    } },
  });
  const socket = { send: event => { events.push(event); return true; } };
  const theme = load("theme.ts", {});
  const { default: Screen } = load("calls/LockCallScreen.tsx", {
    ...timing,
    react: React, "react-native": native,
    "react-native-safe-area-context": { SafeAreaProvider: "Safe", SafeAreaView: "Area" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../components/FamilyScreenControls": { ActionButton: "Button", familyScreenStyles: {} },
    "../hooks/useFamilyEvent": {
      LiveFamilySocket: "Socket", useFamilyEvent: handler => { listener = handler; }, useFamilySocket: () => socket,
    },
    "../theme": theme, "./CallSession": sessionModule, "./invitation": api,
    "./CallTimer": load("calls/CallTimer.tsx", { react: React, "react-native": native, "../theme": theme }),
    "./useTalk": load("calls/useTalk.ts", { react: React, "react-native": native }),
  });
  // Время загрузки и компиляции модулей не входит в 45 секунд на ответ.
  const invite = {
    type: "incoming_call", familyId: randomUUID(), callId: randomUUID(), userId: randomUUID(),
    expiresAt: Date.now() + 45000, chatId: randomUUID(), callerId: randomUUID(),
    callerName: "Елена", chatName: "Семья",
  };
  const path = "/families/" + invite.familyId + "/calls/" + invite.callId;
  const room = {
    call_id: invite.callId, chat_id: invite.chatId, chat_name: invite.chatName,
    participants: [{ user_id: invite.callerId }], started_at: 1,
  };
  const props = { invitation: JSON.stringify(invite), answer: !!opts.answer };
  let tree;
  t.after(() => act(() => { tree?.unmount(); }));
  return {
    api, events, invite, path, room,
    background: () => { native.AppState.currentState = "background"; },
    expire: ms => act(async () => {
      const due = timers.filter(timer => timer.ms === ms);
      assert.ok(due.length, "Ожидается системный таймер на " + ms + " мс");
      due.forEach(timer => timer.resolve(true));
    }),
    mount: () => act(async () => { tree = create(React.createElement(Screen, props)); }),
    press: label => act(async () => { tree.root.findByProps({ label }).props.onPress(); }),
    emit: name => act(async () => { emitter.emit(name, invite.callId); }),
    ws: event => act(async () => { listener(event); }),
    audio: connected => act(() => onConnectionChange(connected)),
    texts: () => tree.root.findAllByType("Text").map(node => node.children.join("")),
    sockets: () => tree.root.findAllByType("Socket").length,
  };
}

test("таймер на экране блокировки появляется после соединения и показывает часы с 01:00:00", async t => {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 1_800_000_000_000 });
  const h = harness(t, { answer: true });
  await h.mount();
  await h.ws({ type: "call:active_list", calls: [h.room] });
  const room = {
    ...h.room, answered: true, started_at: Date.now() / 1000 - 3599,
    participants: [...h.room.participants, { user_id: h.invite.userId }],
  };
  await h.ws({ ...room, type: "call:joined", ice_servers: [] });
  assert.ok(h.texts().includes("Соединяем звук…"));
  assert.ok(!h.texts().includes("59:59"));
  h.audio(true);
  assert.ok(h.texts().includes("59:59"));
  act(() => t.mock.timers.tick(1000));
  assert.ok(h.texts().includes("01:00:00"));
  const third = { user_id: randomUUID() };
  await h.ws({ ...room, type: "call:participant_joined", user_id: third.user_id, participants: [...room.participants, third] });
  assert.ok(h.texts().includes("Всего участников — 3"));
  assert.ok(h.texts().includes("01:00:00"));
});

test("после отбоя и сворачивания экрана завершается Activity даже при остановленных JS-таймерах", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(t, { answer: true });
  await h.mount();
  await h.ws({ type: "call:active_list", calls: [h.room] });
  await h.ws({ ...h.room, type: "call:joined", ice_servers: [] });
  await h.emit("LentikHangup");
  h.background();
  await h.expire(3500);
  assert.equal(h.events.at(-1), "close");
});

test("при обрыве связи в фоне системный таймер освобождает микрофон и экран", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(t, { answer: true });
  await h.mount();
  await h.ws({ type: "call:active_list", calls: [h.room] });
  await h.ws({ ...h.room, type: "call:joined", ice_servers: [] });
  h.background();
  await h.ws({ type: "call:offline", code: 1006 });
  assert.ok(!h.events.includes("release"));
  await h.expire(12000);
  assert.ok(h.events.includes("release"));
  assert.ok(h.events.includes("close"));
  assert.ok(h.events.some(item => item[0] === "stop"));
});

test("после переподключения опоздавшие системные таймеры не прерывают разговор", async t => {
  const h = harness(t, { answer: true });
  const room = { ...h.room, answered: true, participants: [...h.room.participants, { user_id: h.invite.userId }] };
  const joined = { ...room, type: "call:joined", ice_servers: [] };
  await h.mount();
  await h.ws({ type: "call:active_list", calls: [h.room] });
  await h.ws(joined);
  h.background();
  await h.ws({ type: "call:offline", code: 1006 });
  await h.ws({ type: "call:active_list", calls: [room] });
  await h.ws(joined);
  await h.expire(12000);
  await h.expire(15000);
  assert.ok(!h.events.includes("release") && !h.events.includes("close"));
  assert.ok(h.events.includes("connected"));
});

test("в фоне пропущенный pong запускает переподключение без JS-таймеров", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sockets = [], timers = [], events = [];
  const previous = global.WebSocket;
  global.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor() { sockets.push(this); }
    send(data) { events.push(data); }
    close() { this.readyState = 3; this.onclose({ code: 1006 }); }
  };
  t.after(() => { global.WebSocket = previous; });
  const native = {
    AppState: { currentState: "background", addEventListener: () => ({ remove() {} }) },
    NativeModules: { LentikCalls: { waitForCallTimer: ms => new Promise(resolve => timers.push({ ms, resolve })) } },
  };
  const { LiveFamilySocket, useFamilyEvent } = load("hooks/useFamilyEvent.ts", {
    react: React, "react-native": native,
    "../calls/callTimeout": load("calls/callTimeout.ts", { "react-native": native }),
    "../api/auth": { getWsTicket: async () => "ticket" },
    "../config": { API_BASE_URL: "https://example.test" },
    "../context/AuthContext": {}, "../context/FamilyContext": {},
  });
  function Listener() {
    useFamilyEvent(event => events.push(event.type));
    return null;
  }
  let tree;
  await act(async () => {
    tree = create(React.createElement(LiveFamilySocket, { userId: "me", familyId: "family" }, React.createElement(Listener)));
  });
  t.after(() => act(() => tree.unmount()));
  const tick = ms => act(async () => {
    const timer = timers.shift();
    assert.equal(timer?.ms, ms);
    timer.resolve(true);
  });
  await act(async () => sockets[0].onopen());
  await tick(25000);
  await tick(25000);
  assert.deepEqual(events, ["ping", "call:offline"]);
  await tick(1000);
  assert.equal(sockets.length, 2);
});

test("холодный старт не открывает микрофон до ответа и проверки состава звонка", async t => {
  const h = harness(t);
  await h.mount();
  assert.equal(h.sockets(), 0);
  assert.deepEqual(h.events, [h.path + "/invitation"]);
  await h.emit("LentikAnswer");
  assert.equal(h.sockets(), 1);
  assert.equal(h.events.includes("mic"), false);
  await h.ws({ type: "call:active_list", calls: [h.room] });
  await h.ws({ type: "call:active_list", calls: [h.room] });
  assert.deepEqual(h.events.slice(1), ["mic", { type: "call:join", call_id: h.invite.callId, require_invitation: true }]);
  await h.ws({ ...h.room, type: "call:joined", ice_servers: [] });
  assert.deepEqual(h.events.at(-1), ["start", h.invite.callId, true, 0]);
  await h.emit("LentikHangup");
  assert.ok(h.events.includes("release"));
  assert.ok(h.events.some(item => item.type === "call:leave"));
  assert.ok(h.events.some(item => item[0] === "stop"));
});

test("уведомление начинает отсчёт с ответа сервера без остановки службы микрофона", async t => {
  const updates = [];
  const bridge = {
    startTalk: async (...args) => { updates.push(args); return true; },
    stopTalk: id => updates.push(["stop", id]),
  };
  const { useTalk } = load("calls/useTalk.ts", {
    react: React, "react-native": {
      NativeModules: { LentikCalls: bridge },
      DeviceEventEmitter: { addListener: () => ({ remove() {} }) },
    },
  });
  const session = {};
  function Screen({ room }) {
    useTalk(session, room, false);
    return null;
  }
  const render = room => React.createElement(Screen, { room });
  let tree;
  const waiting = { call_id: "call", started_at: 1700000000, answered: false };
  const active = { ...waiting, started_at: 1700000030.25, answered: true };
  await act(async () => { tree = create(render(waiting)); });
  await act(async () => tree.update(render(active)));
  await act(async () => tree.update(render({ ...active, muted: true })));
  await act(async () => tree.unmount());
  assert.deepEqual(updates, [["call", false, 0], ["call", false, 1700000030250], ["stop", "call"]]);
});

test("кнопка ответа при запуске не создаёт звонок заново, если абонент уже положил трубку", async t => {
  for (const opts of [{ answer: true }, { alreadyAnswered: true }]) {
    const h = harness(t, opts);
    await h.mount();
    assert.equal(h.sockets(), 1);
    await h.ws({ type: "call:active_list", calls: [] });
    assert.equal(h.sockets(), 0);
    assert.deepEqual(h.events, [h.path + "/invitation", "dismiss"]);
  }
});

test("первый запрос микрофона появляется только после ответа, отказ не открывает соединение", async t => {
  const h = harness(t, { firstRequest: "denied" });
  await h.mount();
  assert.ok(!h.events.includes("ask"));
  await h.press("Ответить");
  assert.ok(h.events.includes("ask"));
  assert.equal(h.sockets(), 0);
  assert.ok(!h.events.includes("mic"));
  const granted = harness(t, { answer: true, firstRequest: "granted" });
  await granted.mount();
  assert.equal(granted.sockets(), 1);
});

test("при ответе с другого устройства и смене пользователя микрофон остаётся выключенным", async t => {
  const h = harness(t);
  await h.mount();
  await h.press("Ответить");
  await h.ws({ type: "call:active_list", calls: [{ ...h.room, participants: [
    ...h.room.participants, { user_id: h.invite.userId },
  ] }] });
  assert.equal(h.events.includes("mic"), false);
  const other = harness(t, { answer: true, wrongAccount: true });
  await other.mount();
  assert.equal(other.sockets(), 0);
  await other.api.declineCall({ invitation: JSON.stringify(other.invite) });
  assert.ok(!other.events.includes(other.path + "/decline"));
});

test("отказ с заблокированного экрана работает без микрофона и подключения к семейному сокету", async t => {
  const h = harness(t);
  await h.mount();
  await h.press("Отклонить");
  assert.equal(h.sockets(), 0);
  assert.equal(h.events.at(-1), h.path + "/decline");
  assert.ok(!h.events.includes("mic"));
  const count = h.events.length;
  for (const raw of ["{", JSON.stringify({ ...h.invite, familyId: "../bad" }), JSON.stringify({ ...h.invite, expiresAt: 1 })]) {
    await h.api.declineCall({ invitation: raw });
  }
  assert.equal(h.events.length, count);
});
