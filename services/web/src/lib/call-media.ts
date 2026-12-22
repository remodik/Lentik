export type Signal =
  | { type: "offer" | "answer"; sdp: string }
  | { type: "ice_candidate"; candidate: RTCIceCandidateInit };

type Peer = {
  pc: RTCPeerConnection;
  lifetime: AbortController;
  pending: RTCIceCandidateInit[];
  queue: Promise<void>;
};

export function microphoneError(error: unknown) {
  if (!navigator.mediaDevices?.getUserMedia)
    return "Для звонков откройте сайт по HTTPS в браузере с поддержкой микрофона.";
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError")
      return "Доступ к микрофону запрещён. Разрешите его в настройках сайта и попробуйте снова.";
    if (["NotFoundError", "OverconstrainedError"].includes(error.name))
      return "Микрофон не найден. Подключите устройство и попробуйте снова.";
  }
  return "Не удалось включить микрофон. Проверьте, не занят ли он другим приложением.";
}

export class CallMedia {
  private context = new AudioContext();
  private peers = new Map<string, Peer>();
  private meters = new Map<
    string,
    { source: MediaStreamAudioSourceNode; meter: AnalyserNode }
  >();
  private stream?: MediaStream;
  private pendingStream?: MediaStream;
  private servers: RTCIceServer[] = [];
  private closed = false;
  muted = false;

  private readonly self: string;
  private readonly send: (id: string, data: Signal) => void;
  private readonly report: (text: string) => void;

  constructor(
    self: string,
    send: (id: string, data: Signal) => void,
    report: (text: string) => void,
  ) {
    this.self = self;
    this.send = send;
    this.report = report;
    void this.context.resume();
  }

  private watch(id: string, stream: MediaStream) {
    this.unwatch(id);
    const source = this.context.createMediaStreamSource(stream);
    const meter = this.context.createAnalyser();
    meter.fftSize = 512;
    source.connect(meter);
    if (id !== this.self) source.connect(this.context.destination);
    this.meters.set(id, { source, meter });
  }

  private unwatch(id: string) {
    this.meters.get(id)?.source.disconnect();
    this.meters.delete(id);
  }

  speakers() {
    const samples = new Float32Array(512);
    const ids: string[] = [];
    this.meters.forEach(({ meter }, id) => {
      meter.getFloatTimeDomainData(samples);
      if (samples.reduce((sum, x) => sum + x * x, 0) / samples.length > 0.0004)
        ids.push(id);
    });
    return ids;
  }

  private replaceTrackForAll(track: MediaStreamTrack) {
    return Promise.allSettled(Array.from(this.peers.values(), async ({ pc, lifetime }) => {
      // После close() браузер может оставить replaceTrack незавершённым.
      // Ждём только до удаления именно этого соединения, даже при повторном входе.
      const { signal } = lifetime;
      let onLeave: () => void;
      const left = new Promise<void>(resolve => {
        onLeave = resolve;
        signal.addEventListener("abort", onLeave, { once: true });
      });
      try {
        await Promise.race([left, Promise.all(pc.getSenders().map(s => s.replaceTrack(track)))]);
      } finally {
        signal.removeEventListener("abort", onLeave!);
      }
    }));
  }

  async microphone(deviceId?: string) {
    const next = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        deviceId: deviceId ? { exact: deviceId } : undefined,
      },
      video: false,
    });
    const track = next.getAudioTracks()[0];
    if (this.closed) {
      track.stop();
      return;
    }
    // Пока replaceTrack выполняется, разные участники могут слышать разные треки.
    this.pendingStream = next;
    track.enabled = !this.muted;
    const previous = this.stream;
    try {
      // Дожидаемся всех отправителей, чтобы поздняя замена не отменила откат.
      const results = await this.replaceTrackForAll(track);
      const failed = results.find(result => result.status === "rejected");
      if (failed) throw failed.reason;
      if (this.closed) {
        track.stop();
        return;
      }
      this.watch(this.self, next);
      this.stream = next;
      previous?.getTracks().forEach((t) => t.stop());
      track.onended = () =>
        this.report("Микрофон отключён. Выберите другое устройство.");
      return track.getSettings().deviceId;
    } catch (e) {
      // За время замены могли подключиться новые собеседники. Откатываем и их.
      this.pendingStream = undefined;
      track.stop();
      if (previous && !this.closed) {
        const original = previous.getAudioTracks()[0];
        await this.replaceTrackForAll(original);
      }
      throw e;
    } finally {
      this.pendingStream = undefined;
    }
  }

  mute(muted: boolean) {
    this.muted = muted;
    for (const stream of [this.stream, this.pendingStream]) {
      stream?.getAudioTracks().forEach(track => { track.enabled = !muted; });
    }
  }

  remove(id: string) {
    const peer = this.peers.get(id);
    peer?.lifetime.abort();
    peer?.pc.close();
    this.peers.delete(id);
    this.unwatch(id);
  }

  private peer(id: string) {
    const existing = this.peers.get(id);
    if (existing) return existing;
    const pc = new RTCPeerConnection({ iceServers: this.servers });
    const peer: Peer = { pc, lifetime: new AbortController(), pending: [], queue: Promise.resolve() };
    this.peers.set(id, peer);
    const current = () => this.peers.get(id) === peer;
    pc.onicecandidate = ({ candidate }) => {
      if (current() && candidate)
        this.send(id, { type: "ice_candidate", candidate: candidate.toJSON() });
    };
    pc.ontrack = ({ track }) => {
      if (current() && track.kind === "audio")
        this.watch(id, new MediaStream([track]));
    };
    pc.onconnectionstatechange = () => {
      if (current() && pc.connectionState === "failed")
        this.report(
          "Не удалось установить голосовую связь. Проверьте сеть и подключитесь заново.",
        );
    };
    // Подключение может прийти между вызовом replaceTrack и его завершением.
    const stream = this.pendingStream ?? this.stream!;
    pc.addTrack(stream.getAudioTracks()[0], stream);
    return peer;
  }

  // Новичок предлагает соединение каждому уже вошедшему. Остальные только отвечают.
  join(servers: RTCIceServer[], ids: string[]) {
    this.peers.forEach((_, id) => this.remove(id));
    this.servers = servers;
    ids.filter((id) => id !== this.self).forEach((id) => this.negotiate(id));
  }

  negotiate(id: string, data?: Signal) {
    if (this.closed || id === this.self) return;
    const peer = this.peer(id);
    const { pc, pending } = peer;
    peer.queue = peer.queue
      .then(async () => {
        if (this.peers.get(id) !== peer) return;
        if (data?.type === "ice_candidate") {
          if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
          else if (pending.length < 128) pending.push(data.candidate);
          return;
        }
        if (data) {
          if (data.type !== "offer" && data.type !== "answer") return;
          if (typeof data.sdp !== "string" || /^m=(?!audio )/m.test(data.sdp))
            return;
          await pc.setRemoteDescription({ type: data.type, sdp: data.sdp });
          for (const candidate of pending.splice(0))
            await pc.addIceCandidate(candidate);
          if (data.type === "answer") return;
        }
        await pc.setLocalDescription(
          data ? await pc.createAnswer() : await pc.createOffer(),
        );
        if (this.peers.get(id) === peer)
          this.send(id, {
            type: data ? "answer" : "offer",
            sdp: pc.localDescription!.sdp,
          });
      })
      .catch(() => {
        if (this.peers.get(id) === peer)
          this.report(
            "Ошибка согласования голосовой связи. Подключитесь заново.",
          );
      });
  }

  close() {
    this.closed = true;
    this.peers.forEach((_, id) => this.remove(id));
    this.unwatch(this.self);
    this.pendingStream?.getTracks().forEach((t) => t.stop());
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.context.close();
  }
}

export function ringtone() {
  if (!window.AudioContext) return;
  const ctx = new AudioContext();
  const play = () => {
    if (ctx.state !== "running") return;
    [440, 554].forEach((frequency, index) => {
      const start = ctx.currentTime + index * 0.24;
      const tone = ctx.createOscillator();
      tone.frequency.value = frequency;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.055, start + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
      tone.connect(gain).connect(ctx.destination);
      tone.start(start);
      tone.stop(start + 0.7);
    });
  };
  void ctx
    .resume()
    .then(play)
    .catch(() => {});
  const timer = window.setInterval(play, 2800);
  return () => {
    clearInterval(timer);
    void ctx.close();
  };
}
