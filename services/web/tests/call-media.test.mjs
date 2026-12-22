import test from "node:test";
import assert from "node:assert/strict";
import { CallMedia } from "../src/lib/call-media.ts";

test("Отзыв доступа закрывает соединение и останавливает отложенную отправку сигнала", async t => {
  const peers = [];
  const sent = [];
  const browser = {
    AudioContext: class {
      resume() {}
      close() {}
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createAnalyser() { return {}; }
    },
    RTCPeerConnection: class {
      constructor() { peers.push(this); }
      addTrack() {}
      close() { this.closed = true; }
      async createOffer() { return { type: "offer", sdp: "test" }; }
      async setLocalDescription(description) { this.localDescription = description; }
    },
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
  };
  const track = { getSettings: () => ({}), stop() { this.stopped = true; } };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  for (const [key, value] of Object.entries(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  const media = new CallMedia("self", id => sent.push(id), assert.fail);
  await media.microphone();
  media.join([], ["self", "revoked", "allowed"]);
  media.remove("revoked");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(peers[0].closed, true);
  assert.deepEqual(sent, ["allowed"]);
  media.close();
  assert.equal(peers[1].closed, true);
  assert.equal(track.stopped, true);
});
