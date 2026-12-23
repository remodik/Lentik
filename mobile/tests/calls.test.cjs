const test = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-source.cjs");

const other = { user_id: "other", muted: false };
const self = { user_id: "self", muted: false };
const room = { chat_id: "chat", chat_name: "Родные", call_id: "call", participants: [other], answered: false };
const incoming = { ...room, type: "call:incoming", from_user_id: "other" };
const joined = { ...room, type: "call:joined", ice_servers: [], answered: true, participants: [self, other] };
const wait = () => new Promise(resolve => setImmediate(resolve));

test("Длительность разговора включает часы с 60-й минуты и не сбрасывает их через сутки", () => {
  const { formatCallDuration } = load("calls/CallTimer.tsx", {
    react: require("react"), "react-native": { StyleSheet: { create: obj => obj } },
    "../theme": load("theme.ts", {}),
  });
  for (const [seconds, expected] of [
    [-1, "00:00"], [0, "00:00"], [9.9, "00:09"], [65, "01:05"],
    [3599.99, "59:59"], [3600, "01:00:00"], [3665, "01:01:05"],
    [86400, "24:00:00"], [360061, "100:01:01"],
  ]) assert.equal(formatCallDuration(seconds), expected);
});

function setup(t, open, platform = "android") {
  const peers = [];
  const sent = [];
  const track = {
    enabled: true,
    addEventListener(name, callback) { this[name] = callback; },
    stop() { this.stopped = true; },
  };
  const stream = {
    getAudioTracks: () => [track], getTracks: () => [track],
    release() { this.released = true; },
  };
  let requests = 0;
  const mediaDevices = { async getUserMedia(options) {
    assert.deepEqual(options, { audio: true, video: false });
    ++requests;
    if (open) await open();
    return stream;
  } };
  class RTCPeerConnection {
    events = [];
    connectionState = "new";
    transition(state) { this.connectionState = state; this.connectionstatechange(); }
    constructor() { peers.push(this); }
    addEventListener(name, callback) { this[name] = callback; }
    addTrack(input) { assert.equal(input, track); }
    close() { this.closed = true; }
    async createOffer() { return { sdp: "offer-sdp" }; }
    async createAnswer() { return { sdp: "answer-sdp" }; }
    async setLocalDescription(local) { this.localDescription = local; }
    async setRemoteDescription(remote) { this.events.push(remote.type); this.remoteDescription = remote; }
    async addIceCandidate(data) { this.events.push(data.candidate); }
    async getStats() {
      return new Map([
        ["local", { kind: "audio", type: "media-source", audioLevel: 0.01 }],
        ["remote", { kind: "audio", type: "inbound-rtp", audioLevel: 0.4 }],
      ]);
    }
  }
  const modes = [];
  const media = load("calls/CallMedia.ts", {
    "react-native": { NativeModules: { WebRTCModule: {} }, Platform: { OS: platform } },
    "react-native-webrtc": { mediaDevices, RTCPeerConnection },
    "expo-av": { Audio: { setAudioModeAsync: async mode => { modes.push(mode); } } },
  });
  const sessionModule = load("calls/CallSession.ts", {
    "./CallMedia": media, "./callTimeout": load("calls/callTimeout.ts", { "react-native": {} }),
  });
  const { CallSession, initialCallState } = sessionModule;
  let state = initialCallState;
  const session = new CallSession("self", event => { sent.push(event); return true; }, next => { state = next; });
  t.after(() => session.leave());
  return { sessionModule, session, track, stream, sent, peers, modes, requests: () => requests, state: () => state };
}

test("резервный экран Android не звонит повторно после отбоя или ответа на другом устройстве", t => {
  const { session, state } = setup(t);
  for (const event of [
    { type: "call:ended", call_id: "call" }, { type: "call:declined", call_id: "call" },
    { ...joined, type: "call:participant_joined", user_id: "self" }, { type: "call:offline" },
  ]) {
    session.receive(incoming, true);
    assert.equal(state().incoming, undefined);
    session.receive(event);
    session.showIncoming(incoming);
    assert.equal(state().incoming, undefined);
  }
  session.receive(incoming, true);
  session.showIncoming(incoming);
  assert.equal(state().incoming, incoming);
});

test("Входящий звонок и его отклонение не запрашивают микрофон", t => {
  const { session, sent, requests, state } = setup(t);
  session.receive(incoming);
  assert.equal(state().incoming.from_user_id, "other");
  session.decline();
  assert.deepEqual(sent, [{ type: "call:decline", call_id: "call" }]);
  assert.equal(state().incoming, undefined);
  session.receive(incoming);
  session.receive({ ...joined, type: "call:participant_joined", user_id: "self" });
  assert.equal(state().incoming, undefined);
  assert.equal(requests(), 0);
});

test("Запрет микрофона не создаёт звонок", async t => {
  const { session, sent, state } = setup(t, async () => { throw { name: "SecurityError" }; });
  await session.enter("chat", "Родные");
  assert.match(state().error, /микрофону/);
  assert.equal(state().joining, undefined);
  assert.deepEqual(sent, []);
});

test("Отозванный до разрешения микрофона вызов не оставляет открытый поток", async t => {
  let allow;
  const { session, stream, track, sent } = setup(t, () => new Promise(resolve => { allow = resolve; }));
  session.receive(incoming);
  const pending = session.enter("chat", "Родные", "call");
  session.receive({ type: "call:ended", call_id: "call" });
  allow();
  await pending;
  assert.equal(track.stopped, true);
  assert.equal(stream.released, true);
  assert.deepEqual(sent, []);
});

test("Позднее подтверждение отменённого звонка закрывает участие на сервере", async t => {
  const { session, sent, track, peers } = setup(t);
  await session.enter("chat", "Родные");
  session.leave();
  session.receive(joined);
  assert.deepEqual(sent, [{ type: "call:start", chat_id: "chat" }, { type: "call:leave", call_id: "call" }]);
  assert.equal(peers.length, 0);
  assert.equal(track.stopped, true);
});

test("На Android разговор остаётся в выбранном режиме в фоне до завершения звонка", async t => {
  const { session, modes } = setup(t);
  await session.enter("chat", "Родные");
  session.receive(joined);
  await session.speaker();
  await session.speaker();
  session.leave();
  assert.deepEqual(modes.map(mode => [mode.playThroughEarpieceAndroid, mode.staysActiveInBackground]), [
    [true, true], [false, true], [true, true], [false, false],
  ]);
});

test("Android-настройка звука в фоне не включается на iOS", async t => {
  const { session, modes } = setup(t, undefined, "ios");
  await session.enter("chat", "Родные");
  assert.equal(modes[0].staysActiveInBackground, false);
});

test("Статус разговора требует соединения WebRTC хотя бы с одним текущим собеседником", async t => {
  const { session, state, peers } = setup(t);
  const guest = { user_id: "guest", muted: false };
  await session.enter("chat", "Родные", "call");
  session.receive({ ...joined, participants: [self, other, guest] });
  assert.equal(state().audioConnected, false);
  peers[0].transition("connecting");
  assert.equal(state().audioConnected, false);
  peers[0].transition("connected");
  assert.equal(state().audioConnected, true);
  peers[1].transition("connected");
  peers[0].transition("disconnected");
  assert.equal(state().audioConnected, true);
  session.receive({ ...joined, type: "call:participant_left", user_id: "guest" });
  assert.equal(state().audioConnected, false);
  peers[1].transition("connected");
  assert.equal(state().audioConnected, false);
  peers[0].transition("connected");
  assert.equal(state().audioConnected, true);
  session.receive({ type: "call:offline", code: 1006 });
  assert.equal(state().audioConnected, false);
  session.receive({ type: "call:active_list", calls: [joined] });
  session.receive(joined);
  peers[0].transition("connected");
  assert.equal(state().audioConnected, false);
  peers[2].transition("connected");
  assert.equal(state().audioConnected, true);
  session.leave();
  assert.equal(state().audioConnected, false);
});

test("При ответе отправляется предложение. После обрыва сохраняется отключённый микрофон", async t => {
  const { session, sent, track, peers, state, modes } = setup(t);
  session.receive(incoming);
  await session.enter("chat", "Родные", "call");
  session.receive(joined);
  await wait();
  assert.deepEqual(sent[0], { type: "call:join", call_id: "call" });
  assert.deepEqual(sent[1], { type: "call:signal", call_id: "call", target_user_id: "other",
    data: { type: "offer", sdp: "offer-sdp" } });
  assert.deepEqual([...await session.speakers()], ["other"]);
  await session.speaker();
  assert.equal(modes.at(-1).playThroughEarpieceAndroid, false);
  session.mute();
  assert.equal(track.enabled, false);
  assert.deepEqual(sent.at(-1), { type: "call:mute", call_id: "call", muted: true });
  session.receive({ type: "call:offline", code: 1006 });
  assert.equal(peers[0].closed, true);
  assert.equal(state().reconnecting, true);
  session.receive({ type: "call:active_list", calls: [joined] });
  assert.deepEqual(sent.at(-1), { type: "call:join", call_id: "call", muted: true });
  session.receive(joined);
  assert.equal(track.enabled, false);
  assert.equal(state().reconnecting, false);
  session.receive({ type: "call:offline", code: 4003 });
  assert.equal(track.stopped, true);
  assert.equal(state().active, undefined);
});

test("Сигналы чужих участников игнорируются, ранний ICE применяется после аудио SDP", async t => {
  const { session, sent, peers, track } = setup(t);
  await session.enter("chat", "Родные");
  session.receive({ ...joined, participants: [self] });
  const candidate = { type: "call:signal", call_id: "call", from_user_id: "other",
    data: { type: "ice_candidate", candidate: { candidate: "candidate" } } };
  session.receive(candidate);
  assert.equal(peers.length, 0);
  session.receive({ ...joined, type: "call:participant_joined", user_id: "other" });
  session.receive(candidate);
  session.receive({ ...candidate, data: { type: "offer", sdp: "m=audio 9 UDP/TLS/RTP/SAVPF 111" } });
  await wait();
  assert.deepEqual(peers[0].events, ["offer", "candidate"]);
  assert.deepEqual(sent.at(-1).data, { type: "answer", sdp: "answer-sdp" });
  session.receive({ ...room, participants: [self], type: "call:participant_left", user_id: "other" });
  assert.equal(peers[0].closed, true);
  session.receive({ type: "call:ended", call_id: "call" });
  assert.equal(track.stopped, true);
});

test("Нет доступа после восстановления связи — звук не возвращается", async t => {
  const { session, track, state, sent } = setup(t);
  await session.enter("chat", "Родные");
  session.receive(joined);
  session.receive({ type: "call:offline", code: 1006 });
  assert.equal(track.enabled, false);
  session.receive({ type: "call:active_list", calls: [room] });
  assert.equal(track.stopped, true);
  assert.equal(state().active, undefined);
  assert.equal(sent.some(message => message.type === "call:join"), false);
});

test("Экран входящего показывает имя и фото, прерывает сигнал после ответа и завершает свёрнутый вызов", async t => {
  const React = require("react");
  const { create, act } = require("react-test-renderer");
  const { sessionModule, sent, track, requests, peers } = setup(t);
  const send = event => { sent.push(event); return true; };
  let listener;
  let ringing = false;
  let vibrating = false;
  const modules = {
    react: React,
    "react-native": {
      Platform: { OS: "android" }, View: "View", TouchableOpacity: "Button", Text: "Text", ScrollView: "ScrollView",
      AppState: { addEventListener: () => ({ remove() {} }) },
      Vibration: { vibrate: () => { vibrating = true; }, cancel: () => { vibrating = false; } },
      StyleSheet: { create: obj => obj },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-av": { Audio: { Sound: class {
      async loadAsync() {}
      async playAsync() { ringing = true; }
      async unloadAsync() { ringing = false; }
    } } },
    "../calls/ring.wav": 1,
    "../calls/CallSession": sessionModule,
    "../calls/useTalk": { useTalk() {} },
    "../api/families": { getFamily: async () => ({ data: { members: [
      { user_id: "other", display_name: "Анна", avatar_url: "/avatar" },
    ] } }) },
    "../context/FamilyContext": { useFamily: () => ({ currentFamily: { family_id: "f" } }) },
    "../context/AuthContext": { useAuth: () => ({ user: { id: "self" } }) },
    "../hooks/useFamilyEvent": {
      useFamilySocket: () => ({ send, connected: true }),
      useFamilyEvent: handler => { listener = handler; },
    },
    "../theme": load("theme.ts", {}),
    "./UserAvatar": "Avatar",
    "./AccessibleModal": "Modal",
  };
  const { default: Provider } = load("components/CallProvider.tsx", {
    "../calls/CallTimer": load("calls/CallTimer.tsx", modules),
    ...modules, "./FamilyScreenControls": load("components/FamilyScreenControls.tsx", modules),
  });
  let tree;
  const currentCall = { current: undefined };
  await act(async () => { tree = create(React.createElement(Provider, { currentCall })); });
  t.after(() => act(() => tree.unmount()));
  const press = name => act(async () => {
    tree.root.findAllByType("Button").find(button =>
      button.findAllByType("Text").some(child => child.children.join("") === name)).props.onPress();
  });
  await act(async () => listener(incoming));
  assert.equal(requests(), 0);
  assert.ok(vibrating && ringing);
  assert.equal(tree.root.findByType("Avatar").props.name, "Анна");
  assert.equal(tree.root.findByType("Avatar").props.url, "/avatar");
  await press("Ответить");
  assert.equal(ringing || vibrating, false);
  t.mock.method(Date, "now", () => 10000000);
  await act(async () => listener({ ...joined, started_at: 10000 - 3661 }));
  assert.equal(tree.root.findAllByProps({ accessibilityRole: "timer" }).length, 0);
  await act(async () => peers[0].transition("connected"));
  assert.deepEqual(tree.root.findByProps({ accessibilityRole: "timer" }).children, ["01:01:01"]);
  await press("Выключить микрофон");
  assert.equal(track.enabled, false);
  await press("Свернуть звонок");
  assert.equal(currentCall.current, "call");
  assert.equal(tree.root.findAllByType("Modal").length, 0);
  await press("Завершить");
  assert.equal(currentCall.current, undefined);
  assert.equal(track.stopped, true);
  assert.equal(sent.at(-1).type, "call:leave");
});
