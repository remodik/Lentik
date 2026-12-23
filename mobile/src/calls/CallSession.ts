import { CallMedia, type IceServer, type Signal } from "./CallMedia";
import { callTimeout } from "./callTimeout";

export type Room = {
  call_id: string;
  chat_id: string;
  chat_name: string;
  started_at: number;
  answered: boolean;
  participants: { user_id: string; muted: boolean }[];
};
type Incoming = Room & { from_user_id: string };
type CallEvent =
  | (Room & { type: "call:participant_joined" | "call:participant_left" | "call:participant_muted"; user_id: string })
  | (Room & { type: "call:joined"; ice_servers: IceServer[] })
  | (Incoming & { type: "call:incoming" })
  | { type: "call:signal"; call_id: string; from_user_id: string; data: Signal }
  | { type: "call:active_list"; calls: Room[] }
  | { type: "call:ended" | "call:declined"; call_id: string }
  | { type: "call:error"; message: string }
  | { type: "call:offline"; code: number }
  | { type: "force_logout" };

export type CallState = {
  rooms: Room[];
  incoming?: Incoming;
  active?: Room;
  joining?: { chatId: string; name: string; id?: string };
  muted: boolean;
  speaker: boolean;
  audioConnected: boolean;
  reconnecting: boolean;
  error?: string;
};

export const initialCallState: CallState = {
  rooms: [], muted: false, speaker: false, audioConnected: false, reconnecting: false,
};
export const noConnection = "Нет связи. Проверьте подключение к интернету и попробуйте ещё раз.";

export class CallSession {
  private state = initialCallState;
  private media?: CallMedia;
  private pendingRing?: Incoming;
  private cancelTimeout?: () => void;

  constructor(
    private self: string,
    private send: (event: object) => boolean,
    private update: (state: CallState) => void,
  ) {}

  private patch(changes: Partial<CallState>) {
    this.state = { ...this.state, ...changes };
    this.update(this.state);
  }

  private finish(error?: string) {
    this.pendingRing = undefined;
    this.cancelTimeout?.();
    this.media?.close();
    this.media = undefined;
    this.state = { ...initialCallState, rooms: this.state.rooms, error };
    this.update(this.state);
  }

  leave(error?: string) {
    if (this.state.active) this.send({ type: "call:leave", call_id: this.state.active.call_id });
    this.finish(error);
  }

  decline() {
    const call_id = this.state.incoming?.call_id;
    if (call_id) {
      const sent = this.send({ type: "call:decline", call_id });
      this.patch({ incoming: undefined, error: sent ? undefined : noConnection });
    }
  }

  async enter(chatId: string, name: string, id?: string, requireInvitation = false) {
    if (this.media || (this.state.incoming && this.state.incoming.call_id !== id)) return;
    const media: CallMedia = new CallMedia(
      (target_user_id, data) => {
        const call_id = this.state.active?.call_id;
        if (this.media === media && call_id && !this.send({ type: "call:signal", call_id, target_user_id, data })) {
          this.offline();
        }
      },
      error => { if (this.media === media) this.patch({ error }); },
      () => this.leave("Микрофон отключился. Проверьте его и позвоните снова."),
      audioConnected => {
        if (this.media === media && this.state.audioConnected !== audioConnected) this.patch({ audioConnected });
      },
    );
    this.media = media;
    this.patch({ incoming: undefined, joining: { chatId, name, id }, error: undefined });
    try {
      await media.open();
    } catch (error) {
      if (this.media === media) this.finish((error as Error).message);
      return;
    }
    // Пока система запрашивала разрешение, пользователь мог отменить звонок.
    if (this.media !== media) return;
    const sent = this.send(id ? { type: "call:join", call_id: id, ...(requireInvitation && { require_invitation: true }) } : { type: "call:start", chat_id: chatId });
    if (!sent) return this.finish(noConnection);
    this.cancelTimeout = callTimeout(() => this.finish("Нет ответа от сервера. Попробуйте ещё раз."), 12000);
  }

  mute() {
    const { active, reconnecting } = this.state;
    if (!active || reconnecting) return;
    const muted = !this.state.muted;
    this.media?.mute(muted);
    this.patch({ muted });
    if (!this.send({ type: "call:mute", call_id: active.call_id, muted })) this.offline();
  }

  async speakers() {
    return this.media?.speakers(this.self) ?? new Set<string>();
  }

  async speaker() {
    const media = this.media;
    if (!media || !this.state.active) return;
    const speaker = !this.state.speaker;
    try {
      await media.route(speaker);
      if (media === this.media) this.patch({ speaker });
    } catch (error) {
      if (media === this.media) this.patch({ error: (error as Error).message });
    }
  }

  offline(code?: number) {
    this.patch({ rooms: [], incoming: undefined });
    if (!this.media) return;
    if (!this.state.active || code === 4001 || code === 4003 || code === 4403) return this.finish(noConnection);
    if (this.state.reconnecting) return;
    // Сервер ждёт участника 12 секунд. Пока доступ не подтверждён заново, звук не передаём.
    this.media.mute(true);
    this.media.disconnect();
    this.patch({ reconnecting: true });
    this.cancelTimeout = callTimeout(() => this.leave(noConnection), 12000);
  }

  showIncoming(event: Incoming) {
    if (event !== this.pendingRing) return;
    this.pendingRing = undefined;
    if (!this.media && !this.state.incoming) {
      this.patch({ incoming: event });
    }
  }

  receive(event: CallEvent, systemRing = false) {
    const { active, incoming, joining, rooms, muted, reconnecting } = this.state;
    if (this.pendingRing && (event.type === "call:offline" || event.type === "force_logout" ||
        ((event.type === "call:declined" || event.type === "call:ended" ||
          (event.type === "call:participant_joined" && event.user_id === this.self)) &&
          event.call_id === this.pendingRing.call_id))) this.pendingRing = undefined;
    switch (event.type) {
      case "force_logout":
        return this.offline(4001);
      case "call:offline":
        return this.offline(event.code);
      case "call:active_list":
        this.patch({ rooms: event.calls });
        if (active && reconnecting) {
          const current = event.calls.find(room => room.call_id === active.call_id);
          if (!current?.participants.some(p => p.user_id === this.self)) return this.finish("Звонок завершён.");
          if (!this.send({ type: "call:join", call_id: active.call_id, muted })) this.finish(noConnection);
        }
        return;
      case "call:error":
        if (joining || reconnecting) return this.finish(event.message);
        return this.patch({ error: event.message });
      case "call:signal":
        if (active?.call_id === event.call_id && !reconnecting && event.from_user_id !== this.self
            && active.participants.some(p => p.user_id === event.from_user_id)) {
          this.media?.negotiate(event.from_user_id, event.data);
        }
        return;
      case "call:declined":
        if (event.call_id === incoming?.call_id) this.patch({ incoming: undefined });
        return;
      case "call:ended":
        this.patch({
          rooms: rooms.filter(room => room.call_id !== event.call_id),
          incoming: event.call_id === incoming?.call_id ? undefined : incoming,
        });
        if (event.call_id === active?.call_id || event.call_id === joining?.id) this.finish("Звонок завершён.");
        return;
      case "call:incoming":
      case "call:participant_left":
      case "call:participant_joined":
      case "call:participant_muted":
      case "call:joined":
        break;
      default:
        return;
    }

    const { call_id, chat_id, chat_name, participants, started_at, answered } = event;
    const room = { call_id, chat_id, chat_name, participants, started_at, answered };
    this.patch({ rooms: [...rooms.filter(item => item.chat_id !== chat_id), room] });
    if (event.type === "call:incoming") {
      this.pendingRing = event;
      if (!systemRing) this.showIncoming(event);
      return;
    }
    if (event.type === "call:joined") {
      const expected = joining?.chatId === chat_id && (!joining.id || joining.id === call_id);
      if (!this.media || !(expected || (reconnecting && active?.call_id === call_id))) {
        // Запоздалое подтверждение после нажатия «Отменить».
        this.send({ type: "call:leave", call_id });
        return;
      }
      this.cancelTimeout?.();
      this.patch({ active: room, reconnecting: false, joining: undefined, error: undefined });
      this.media.mute(muted);
      this.media.join(event.ice_servers, participants.map(p => p.user_id).filter(id => id !== this.self));
      return;
    }
    if (event.user_id === this.self && event.type === "call:participant_joined") {
      if (joining?.id === call_id) return this.finish("Вы ответили на другом устройстве.");
      if (incoming?.call_id === call_id) this.patch({ incoming: undefined });
    }
    if (active?.call_id !== call_id) return;
    if (event.type !== "call:participant_muted") {
      if (event.user_id === this.self) return this.finish("Вы вышли из звонка.");
      this.media?.remove(event.user_id);
    }
    this.patch({ active: room });
  }
}
