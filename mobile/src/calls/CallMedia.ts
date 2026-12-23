import { NativeModules, Platform } from "react-native";
import { Audio } from "expo-av";
import type { MediaStream, RTCPeerConnection } from "react-native-webrtc";

type IceCandidate = { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null };
export type IceServer = { urls: string | string[]; username?: string; credential?: string };
export type Signal =
  | { type: "offer" | "answer"; sdp: string }
  | { type: "ice_candidate"; candidate: IceCandidate };

type Peer = {
  pc: RTCPeerConnection;
  pending: IceCandidate[];
  queue: Promise<void>;
};

function release(stream: MediaStream) {
  stream.getTracks().forEach(track => track.stop());
  stream.release();
}

// В Expo Go нативный модуль отсутствует. Импорт при запуске помешал бы открыть даже ленту.
function rtc(): typeof import("react-native-webrtc") {
  return require("react-native-webrtc");
}

export class CallMedia {
  private stream?: MediaStream;
  private peers = new Map<string, Peer>();
  private servers: IceServer[] = [];
  private closed = false;
  private reserved = false;

  constructor(
    private send: (id: string, data: Signal) => void,
    private report: (text: string) => void,
    private micLost: () => void,
    private onConnectionChange: (connected: boolean) => void,
  ) {}

  async open() {
    if (!NativeModules.WebRTCModule) {
      throw new Error("Для звонков установите полную версию приложения Lentik.");
    }
    const bridge = NativeModules.LentikCalls;
    if (bridge) {
      if (!await bridge.claimAudio()) throw new Error("Сначала завершите текущий разговор.");
      if (this.closed) { bridge.releaseAudio(); return; }
      this.reserved = true;
    }
    let stream: MediaStream;
    try {
      // WebRTC запрашивает доступ только к микрофону при явном ответе или звонке.
      stream = await rtc().mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (error) {
      if (["SecurityError", "NotAllowedError"].includes((error as Error)?.name)) {
        throw new Error("Разрешите Lentik доступ к микрофону в настройках телефона и попробуйте снова.");
      }
      throw new Error("Не удалось включить микрофон. Проверьте, не занят ли он другим приложением.");
    }
    if (this.closed) return release(stream);
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error("Телефон не нашёл микрофон.");
    track.addEventListener("ended", () => { if (!this.closed) this.micLost(); });
    await this.route(false);
  }

  async route(speaker: boolean) {
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true, playsInSilentModeIOS: true, playThroughEarpieceAndroid: !speaker,
        // Иначе expo-av при уходе в фон переключает разговор на громкую связь.
        staysActiveInBackground: Platform.OS === "android",
      });
    } catch {
      throw new Error("Не удалось переключить звук. Проверьте настройки телефона.");
    }
  }

  mute(muted: boolean) {
    this.stream?.getAudioTracks().forEach(track => { track.enabled = !muted; });
  }

  async speakers(self: string) {
    const speaking = new Set<string>();
    await Promise.allSettled(Array.from(this.peers, async ([id, peer]) => {
      const reports = await peer.pc.getStats();
      if (this.peers.get(id) !== peer) return;
      for (const report of reports.values()) {
        if (report.kind !== "audio" || !(report.audioLevel > 0.02)) continue;
        if (report.type === "inbound-rtp") speaking.add(id);
        if (report.type === "media-source") speaking.add(self);
      }
    }));
    return speaking;
  }

  join(servers: IceServer[], others: string[]) {
    this.disconnect();
    this.servers = servers;
    others.forEach(id => this.negotiate(id));
  }

  private updateConnection() {
    if (!this.closed) {
      this.onConnectionChange([...this.peers.values()].some(peer => peer.pc.connectionState === "connected"));
    }
  }

  private createPeer(id: string) {
    const { RTCPeerConnection } = rtc();
    const peer: Peer = {
      pc: new RTCPeerConnection({ iceServers: this.servers.map(server => ({ ...server })) }),
      pending: [],
      queue: Promise.resolve(),
    };
    const { pc } = peer;
    this.peers.set(id, peer);
    pc.addEventListener("icecandidate", ({ candidate }) => {
      if (candidate && this.peers.get(id) === peer) {
        this.send(id, { type: "ice_candidate", candidate: candidate.toJSON() });
      }
    });
    pc.addEventListener("connectionstatechange", () => {
      if (this.peers.get(id) !== peer) return;
      this.updateConnection();
      if (pc.connectionState === "failed") {
        this.report("Пропал звук у одного из участников. Попробуйте войти в звонок заново.");
      }
    });
    pc.addTrack(this.stream!.getAudioTracks()[0], this.stream!);
    return peer;
  }

  // Сообщения ICE могут прийти раньше описания аудиопотока. У каждого собеседника своя очередь.
  negotiate(id: string, data?: Signal) {
    if (!this.stream || this.closed) return;
    const message = "Не удалось настроить звук с собеседником. Попробуйте войти в звонок заново.";
    let peer: Peer;
    try {
      peer = this.peers.get(id) ?? this.createPeer(id);
    } catch {
      this.remove(id);
      this.report(message);
      return;
    }
    const current = () => this.peers.get(id) === peer;
    const { pc, pending } = peer;
    peer.queue = peer.queue.then(async () => {
      if (!current()) return;
      if (data?.type === "ice_candidate") {
        if (!data.candidate?.candidate) return;
        if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
        else if (pending.length < 128) pending.push(data.candidate);
        return;
      }
      if (data) {
        if (!/^m=audio /m.test(data.sdp) || /^m=(?!audio )/m.test(data.sdp)) {
          this.report("В этом звонке поддерживается только голос.");
          return;
        }
        await pc.setRemoteDescription({ type: data.type, sdp: data.sdp });
        while (current() && pending.length) await pc.addIceCandidate(pending.shift());
        if (data.type === "answer" || !current()) return;
      }
      const description = data ? await pc.createAnswer() : await pc.createOffer();
      if (!current()) return;
      await pc.setLocalDescription(description);
      if (current()) this.send(id, { type: data ? "answer" : "offer", sdp: pc.localDescription!.sdp });
    }).catch(() => { if (current()) this.report(message); });
  }

  remove(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.pc.close();
    this.updateConnection();
  }

  disconnect() {
    for (const id of this.peers.keys()) this.remove(id);
  }

  close() {
    this.closed = true;
    if (this.reserved) {
      NativeModules.LentikCalls.releaseAudio();
      this.reserved = false;
    }
    this.disconnect();
    if (this.stream) {
      release(this.stream);
      this.stream = undefined;
      void Audio.setAudioModeAsync({
        allowsRecordingIOS: false, playsInSilentModeIOS: false, playThroughEarpieceAndroid: false,
        staysActiveInBackground: false,
      }).catch(() => this.report("Проверьте настройки воспроизведения звука на телефоне."));
    }
  }
}
