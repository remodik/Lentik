import test from "node:test";
import assert from "node:assert/strict";
import { CallMedia } from "../src/lib/call-media.ts";

function setup(t) {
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
      addTrack(track) {
        this.sender = { track, async replaceTrack(next) { this.track = next; } };
      }
      getSenders() { return [this.sender]; }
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
  return { media, peers, sent, track, browser };
}

function prepareSwitch(track, browser) {
  const next = { ...track };
  browser.navigator.mediaDevices.getUserMedia = async () => ({
    getAudioTracks: () => [next], getTracks: () => [next],
  });
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  return { next, started, finish };
}

test("Отзыв доступа закрывает соединение и останавливает отложенную отправку сигнала", async t => {
  const { media, peers, sent, track } = setup(t);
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

test("Выключение звука во время смены микрофона действует и на новый трек", async t => {
  const { media, peers, track, browser } = setup(t);
  t.after(() => media.close());
  await media.microphone();
  media.join([], ["peer"]);
  const { next, started, finish } = prepareSwitch(track, browser);
  peers[0].getSenders = () => [{
    replaceTrack(input) {
      started.resolve(input);
      return finish.promise;
    },
  }];
  const switching = media.microphone("second");
  assert.equal(await started.promise, next);
  media.mute(true);
  assert.equal(track.enabled, false);
  assert.equal(next.enabled, false);
  finish.resolve();
  await switching;
  assert.equal(media.muted, true);
  assert.equal(next.enabled, false);
  media.mute(false);
  assert.equal(next.enabled, true);
});

for (const fail of [false, true]) {
  test("Новый участник получает работающий микрофон при " + (fail ? "откате" : "смене устройства"), async t => {
    const { media, peers, track, browser } = setup(t);
    t.after(() => media.close());
    await media.microphone();
    media.join([], ["first"]);
    const { next, started, finish } = prepareSwitch(track, browser);
    peers[0].sender.replaceTrack = async function (input) {
      if (input === next) {
        started.resolve();
        await finish.promise;
        if (fail) throw Error("Нет устройства");
      }
      this.track = input;
    };
    const switching = media.microphone("second");
    await started.promise;
    media.mute(true);
    media.negotiate("joining", { type: "ice_candidate", candidate: { candidate: "test" } });
    assert.equal(peers[1].sender.track.enabled, false);
    finish.resolve();
    if (fail) await assert.rejects(switching, /Нет устройства/);
    else await switching;
    media.mute(false);
    for (const { sender } of peers) {
      assert.equal(sender.track, fail ? track : next);
      assert.equal(sender.track.enabled, true);
      assert.ok(!sender.track.stopped);
    }
    assert.equal((fail ? next : track).stopped, true);
  });
}

for (const duringRollback of [false, true]) {
  test("Выход участника не блокирует " + (duringRollback ? "откат микрофона" : "смену микрофона"),
    { timeout: 1500 }, async t => {
      const { media, peers, track, browser } = setup(t);
      t.after(() => media.close());
      await media.microphone();
      media.join([], ["leaving", "failure", "remaining"]);
      const { next, started, finish } = prepareSwitch(track, browser);
      peers[0].sender.replaceTrack = async input => {
        if (input === (duringRollback ? track : next)) {
          started.resolve();
          await new Promise(() => {}); // Закрытое соединение не завершает replaceTrack.
        }
      };
      peers[1].sender.replaceTrack = async input => {
        if (input === next) {
          await finish.promise;
          throw Error("Ошибка замены");
        }
      };
      const switching = media.microphone("second");
      await new Promise(resolve => setImmediate(resolve));
      media.negotiate("joining");
      if (duringRollback) finish.resolve();
      await started.promise;
      media.remove("leaving");
      finish.resolve();
      await assert.rejects(switching, /Ошибка замены/);
      assert.equal(next.stopped, true);
      assert.equal(peers[2].sender.track, track);
      assert.equal(peers[3].sender.track, track);
    });
}
