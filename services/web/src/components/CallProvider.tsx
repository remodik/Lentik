"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  SlidersHorizontal,
  Volume2,
  X,
} from "lucide-react";
import type { FamilyMember } from "@/lib/api";
import {
  CallMedia,
  microphoneError,
  ringtone,
  type Signal,
} from "@/lib/call-media";
import Modal from "./Modal";

type Call = {
  call_id: string;
  chat_id: string;
  chat_name: string;
  started_at: number;
  answered: boolean;
  participants: { user_id: string; muted: boolean }[];
};
type Incoming = Call & { from_user_id: string };
type Event =
  | (Call & {
      type:
        | "call:participant_joined"
        | "call:participant_muted"
        | "call:participant_left";
      user_id: string;
    })
  | (Call & { type: "call:joined"; ice_servers: RTCIceServer[] })
  | (Incoming & { type: "call:incoming" })
  | { type: "call:signal"; call_id: string; from_user_id: string; data: Signal }
  | { type: "call:active_list"; calls: Call[] }
  | { type: "call:ended" | "call:declined"; call_id: string }
  | { type: "call:error"; message: string }
  | { type: "call:offline"; code: number };

const Calls = createContext<{
  list: Call[];
  busy: boolean;
  current?: string;
  minimized: ReactNode;
  enter: (chat: string, id?: string) => void;
  expand: () => void;
} | null>(null);

// В узком окне панель занимает собственную строку над содержимым.
export function MinimizedCall() {
  return useContext(Calls)?.minimized ?? null;
}

export function CallButton({
  chatId,
  banner = false,
}: {
  chatId: string;
  banner?: boolean;
}) {
  const calls = useContext(Calls);
  if (!calls) return null;
  const call = calls.list.find((c) => c.chat_id === chatId);
  if (banner !== !!call) return null;
  const mine = !!call && call.call_id === calls.current;
  if (mine && calls.minimized) return null;
  const full = !!call && call.participants.length >= 6;
  return (
    <button
      type="button"
      className={
        banner
          ? "ui-btn ui-btn-subtle flex max-w-full flex-wrap text-xs"
          : "ui-btn ui-btn-icon"
      }
      title={banner ? undefined : "Позвонить"}
      aria-label={banner ? undefined : "Позвонить"}
      disabled={!mine && (calls.busy || full)}
      onClick={() =>
        mine ? calls.expand() : calls.enter(chatId, call?.call_id)
      }
    >
      <Phone size={16} />
      {call &&
        `Идёт звонок (${call.participants.length}) — ${mine ? "Развернуть" : full ? "Нет мест" : "Присоединиться"}`}
    </button>
  );
}

function Timer({ call }: { call: Call }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const secs = Math.max(0, Math.floor(now / 1000 - call.started_at));
  const hours = Math.floor(secs / 3600);
  return (
    <span className="tabular-nums">
      {!call.answered && "Ожидание · "}
      {hours > 0 && String(hours).padStart(2, "0") + ":"}
      {String(Math.floor(secs / 60) % 60).padStart(2, "0")}:
      {String(secs % 60).padStart(2, "0")}
    </span>
  );
}

type Props = {
  self: string;
  members: FamilyMember[];
  children: ReactNode;
  socket: RefObject<WebSocket | null>;
  handler: RefObject<((data: Record<string, unknown>) => void) | null>;
};

export function CallProvider({
  self,
  members,
  children,
  socket,
  handler,
}: Props) {
  const [list, setList] = useState<Call[]>([]);
  const [incoming, setIncoming] = useState<Incoming>();
  const [active, setActive] = useState<Call>();
  const [busy, setBusy] = useState(false);
  const [mini, setMini] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState("");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [device, setDevice] = useState("");
  const [requestingMic, setRequestingMic] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [speakers, setSpeakers] = useState<string[]>([]);
  const media = useRef<CallMedia | null>(null);
  const current = useRef<string | undefined>(undefined);
  const pending = useRef<string | undefined>(undefined);
  const deadline = useRef<number | undefined>(undefined);
  const member = (id: string) => members.find((m) => m.user_id === id);

  function send(data: Record<string, unknown>) {
    const ws = socket.current;
    if (ws?.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(data));
    return true;
  }
  function reset() {
    clearTimeout(deadline.current);
    deadline.current = undefined;
    media.current?.close();
    media.current = null;
    current.current = undefined;
    pending.current = undefined;
    setActive(undefined);
    setBusy(false);
    setRequestingMic(false);
    setMini(false);
    setSelecting(false);
    setSwitching(false);
    setSpeakers([]);
  }
  function leave() {
    if (current.current) send({ type: "call:leave", call_id: current.current });
    reset();
  }
  async function enter(chat: string, id?: string) {
    if (media.current) return;
    if (!window.RTCPeerConnection || !window.AudioContext) {
      setError("Браузер не поддерживает голосовые звонки.");
      return;
    }
    setIncoming(undefined);
    setBusy(true);
    setRequestingMic(true);
    setError("");
    pending.current = id;
    let audio: CallMedia | undefined;
    try {
      audio = new CallMedia(
        self,
        (target_user_id, data) => {
          if (current.current)
            send({
              type: "call:signal",
              call_id: current.current,
              target_user_id,
              data,
            });
        },
        setError,
      );
      media.current = audio;
      const input = await audio.microphone();
      if (media.current !== audio) return;
      setRequestingMic(false);
      setDevice(input ?? "");
      if (
        !send(
          id
            ? { type: "call:join", call_id: id }
            : { type: "call:start", chat_id: chat },
        )
      ) {
        reset();
        setError("Нет связи с сервером. Попробуйте ещё раз.");
        return;
      }
      deadline.current = window.setTimeout(() => {
        reset();
        setError("Сервер не подтвердил вход в звонок.");
      }, 12000);
    } catch (e) {
      if (audio && media.current !== audio) return;
      reset();
      setError(microphoneError(e));
    }
  }

  useEffect(() => {
    function dismissIncoming(callId: string) {
      setIncoming((old) => old?.call_id === callId ? undefined : old);
    }

    function receive(event: Event) {
      switch (event.type) {
        case "call:offline":
          setIncoming(undefined);
          setOffline(true);
          if (!current.current || event.code === 4003 || event.code === 4001)
            reset();
          else {
            clearTimeout(deadline.current);
            deadline.current = window.setTimeout(() => {
              reset();
              setError("Связь со звонком потеряна.");
            }, 12000);
          }
          return;
        case "call:active_list":
          setOffline(false);
          setList(event.calls);
          if (current.current) {
            const room = event.calls.find((c) => c.call_id === current.current);
            if (!room?.participants.some((p) => p.user_id === self)) reset();
            else
              send({
                type: "call:join",
                call_id: current.current,
                muted: media.current?.muted,
              });
          }
          return;
        case "call:error":
          if (!current.current || deadline.current !== undefined) reset();
          setError(event.message);
          return;
        case "call:signal":
          if (event.call_id === current.current)
            media.current?.negotiate(event.from_user_id, event.data);
          return;
        case "call:declined":
          dismissIncoming(event.call_id);
          return;
        case "call:ended":
          setList((old) => old.filter((c) => c.call_id !== event.call_id));
          dismissIncoming(event.call_id);
          if (
            current.current === event.call_id ||
            pending.current === event.call_id
          )
            reset();
          return;
        case "call:incoming":
          if (!media.current) setIncoming((old) => old ?? event);
          break;
        case "call:joined":
          if (!media.current) {
            send({ type: "call:leave", call_id: event.call_id });
            return;
          }
          clearTimeout(deadline.current);
          deadline.current = undefined;
          pending.current = undefined;
          current.current = event.call_id;
          media.current.join(
            event.ice_servers,
            event.participants.map((p) => p.user_id),
          );
          break;
        case "call:participant_left":
        case "call:participant_joined":
          if (event.type === "call:participant_joined" && event.user_id === self) {
            dismissIncoming(event.call_id);
            if (pending.current === event.call_id) reset();
          } else if (current.current === event.call_id) {
            media.current?.remove(event.user_id);
          }
          if (
            event.user_id === self &&
            event.type === "call:participant_left" &&
            current.current === event.call_id
          )
            reset();
          break;
      }
      if (!("participants" in event)) return;
      setList((old) => [
        ...old.filter((c) => c.call_id !== event.call_id),
        event,
      ]);
      if (event.call_id === current.current) setActive(event);
    }
    handler.current = (data) => receive(data as Event);
    return () => {
      handler.current = null;
      clearTimeout(deadline.current);
      media.current?.close();
      media.current = null;
    };
  }, [handler, socket, self]);

  useEffect(() => (incoming ? ringtone() : undefined), [incoming]);
  useEffect(() => {
    if (!active || mini) return;
    const timer = setInterval(() => {
      const ids = media.current?.speakers() ?? [];
      setSpeakers((old) => (old.join() === ids.join() ? old : ids));
    }, 130);
    return () => clearInterval(timer);
  }, [active?.call_id, mini]);

  function decline() {
    if (incoming) send({ type: "call:decline", call_id: incoming.call_id });
    setIncoming(undefined);
  }
  async function showDevices() {
    try {
      setDevices(
        (await navigator.mediaDevices.enumerateDevices()).filter(
          (d) => d.kind === "audioinput",
        ),
      );
      setSelecting(true);
    } catch (e) {
      setError(microphoneError(e));
    }
  }
  async function switchDevice(id: string) {
    const audio = media.current;
    if (!audio || switching) return;
    setSelecting(false);
    setSwitching(true);
    try {
      const deviceId = await audio.microphone(id);
      if (media.current === audio) setDevice(deviceId ?? "");
    } catch (e) {
      if (media.current === audio) setError(microphoneError(e));
    } finally {
      if (media.current === audio) setSwitching(false);
    }
  }
  const muted = media.current?.muted ?? false;
  const alone = active?.answered && active.participants.length === 1;
  const leaveLabel = active && active.participants.length > 1 ? "Выйти из звонка" : "Завершить";
  const controls = (
    <>
      <button
        className="ui-btn ui-btn-subtle"
        aria-label={mini ? "Микрофон" : undefined}
        title={muted ? "Включить микрофон" : "Выключить микрофон"}
        aria-pressed={!muted}
        disabled={offline}
        onClick={() => {
          media.current?.mute(!muted);
          send({ type: "call:mute", call_id: active?.call_id, muted: !muted });
          setActive((old) => old && { ...old });
        }}
      >
        {muted ? <MicOff size={18} /> : <Mic size={18} />}
        {!mini && (muted ? "Микрофон выключен" : "Микрофон включён")}
      </button>
      <button
        className="ui-btn ui-btn-danger"
        aria-label={leaveLabel}
        title={leaveLabel}
        onClick={leave}
      >
        <PhoneOff size={18} />
        {!mini && leaveLabel}
      </button>
    </>
  );
  const errorMessage = error && (
    <div
      role="alert"
      className={`flex gap-2 items-center p-3 rounded-[var(--radius-lg)] bg-[var(--bg-elevated)] text-[color:var(--danger-fg-bold)] ${
        active && !mini ? "" : "fixed z-[100] top-[var(--space-8)] right-[var(--space-8)] max-w-[90vw] shadow-[var(--shadow-glass-float)]"
      }`}
    >
      {error}
      <button
        className="ui-btn ui-btn-icon"
        aria-label="Закрыть сообщение об ошибке"
        onClick={() => setError("")}
      >
        <X size={16} />
      </button>
    </div>
  );
  const caller = incoming && member(incoming.from_user_id);
  return (
    <Calls.Provider
      value={{
        list,
        busy,
        current: active?.call_id,
        minimized: active && mini ? (
          <div className="flex shrink-0 flex-wrap items-center justify-center md:fixed md:z-[80] md:bottom-[var(--space-48)] md:right-[var(--space-6)] md:max-w-[94vw] gap-2 p-2 rounded-[var(--radius-xl)] bg-[var(--bg-elevated)] shadow-[var(--shadow-glass-float)]">
            <button
              className="ui-btn ui-btn-subtle min-w-0 [overflow-wrap:anywhere]"
              onClick={() => setMini(false)}
              aria-label="Развернуть звонок"
            >
              <Phone size={16} />
              {offline ? "Восстановление…" : alone ? "Вы одни в звонке" : <Timer call={active} />}
            </button>
            {controls}
          </div>
        ) : null,
        enter,
        expand: () => setMini(false),
      }}
    >
      {children}
      {incoming && (
        <Modal
          title={caller?.display_name ?? "Участник семьи"}
          eyebrow={`Входящий звонок · #${incoming.chat_name}`}
          onClose={decline}
          size="sm"
        >
          <div className="flex flex-wrap gap-3 justify-center">
            <button
              className="ui-btn ui-btn-primary"
              onClick={() => void enter(incoming.chat_id, incoming.call_id)}
            >
              <Phone size={18} />
              Принять
            </button>
            <button className="ui-btn ui-btn-danger" onClick={decline}>
              <PhoneOff size={18} />
              Отклонить
            </button>
          </div>
        </Modal>
      )}
      {busy && !active && (
        <Modal
          size="sm"
          title="Подключаем звонок"
          busy={!requestingMic}
          onClose={() => {
            if (deadline.current === undefined && !current.current) reset();
          }}
        >
          <p role="status">{requestingMic
            ? "Если браузер запросит доступ к микрофону, разрешите его для звонка."
            : "Ждём подтверждения от сервера…"}</p>
        </Modal>
      )}
      {active && !mini && (
        <Modal
          title={`# ${active.chat_name}`}
          eyebrow="Голосовой звонок"
          onClose={() => setMini(true)}
        >
          <div className="flex flex-col gap-4 text-center overflow-y-auto">
            {errorMessage}
            {offline ? <p role="status">Восстанавливаем связь…</p> : <Timer call={active} />}
            {!offline && alone && (
              <p role="status">Вы остались в звонке одни. Другие участники могут вернуться.</p>
            )}
            <div className="flex flex-wrap gap-4 justify-center py-2">
              {active.participants.map((p) => {
                const m = member(p.user_id);
                const name = m?.display_name ?? "Участник";
                const talking = !p.muted && speakers.includes(p.user_id);
                return (
                  <div
                    key={p.user_id}
                    className="w-24 flex flex-col gap-2 items-center"
                  >
                    <div
                      className={`relative w-16 h-16 flex items-center justify-center rounded-[var(--radius-full)] border-2 bg-[var(--accent-soft)] overflow-hidden text-xl ${talking ? "border-[color:var(--success-solid)] ring-4 ring-[var(--success-border)]" : "border-[color:var(--border-glass)]"}`}
                    >
                      <span aria-hidden>{name[0]}</span>
                      {m?.avatar_url && (
                        <img
                          key={m.avatar_url}
                          src={m.avatar_url}
                          alt=""
                          className="absolute inset-0 w-full h-full object-cover"
                          onError={e => { e.currentTarget.hidden = true; }}
                        />
                      )}
                    </div>
                    <span className="flex items-center gap-1 max-w-full text-sm">
                      {talking && <Volume2 className="shrink-0" size={15} aria-label="Говорит" />}
                      {p.muted && (
                        <MicOff
                          aria-label="Микрофон выключен"
                          size={15}
                          className="shrink-0 text-[color:var(--danger-fg-bold)]"
                        />
                      )}
                      <span className="truncate">
                        {p.user_id === self ? "Вы" : name}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
            {selecting && (
              <select
                className="glass-input"
                aria-label="Микрофон для звонка"
                value={device}
                onChange={(e) => void switchDevice(e.target.value)}
              >
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Микрофон ${i + 1}`}
                  </option>
                ))}
              </select>
            )}
            <div className="flex flex-wrap gap-2 justify-center">
              {controls}
              <button
                className="ui-btn ui-btn-subtle"
                disabled={switching}
                onClick={() =>
                  selecting ? setSelecting(false) : void showDevices()
                }
              >
                <SlidersHorizontal size={16} />
                {switching ? "Переключаем микрофон…" : "Выбор устройства"}
              </button>
              <button
                className="ui-btn ui-btn-subtle"
                onClick={() => setMini(true)}
              >
                <Minimize2 size={16} />
                Свернуть
              </button>
            </div>
          </div>
        </Modal>
      )}
      {(!active || mini) && errorMessage}
    </Calls.Provider>
  );
}
