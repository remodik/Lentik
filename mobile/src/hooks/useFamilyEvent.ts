import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { getWsTicket } from "../api/auth";
import { callTimeout } from "../calls/callTimeout";
import { API_BASE_URL } from "../config";
import { useAuth } from "../context/AuthContext";
import { useFamily } from "../context/FamilyContext";

type Handler = (event: any) => void;
const SocketContext = createContext<{
  connected: boolean;
  send: (event: object) => boolean;
  handlers: Set<Handler>;
} | null>(null);

export function useFamilySocket() {
  const socket = useContext(SocketContext);
  if (!socket) throw new Error("Семья не выбрана");
  return socket;
}

export function useFamilyEvent(handler: Handler) {
  const { handlers } = useFamilySocket();
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const listener: Handler = event => latest.current(event);
    handlers.add(listener);
    return () => { handlers.delete(listener); };
  }, [handlers]);
}

export function FamilySocketProvider({ children }: { children: React.ReactNode }) {
  const { currentFamily, clearFamily } = useFamily();
  const { user, logout } = useAuth();
  return React.createElement(LiveFamilySocket, {
    familyId: currentFamily?.family_id, userId: user?.id, clearFamily, logout, children,
  });
}

// Экран звонка подключается отдельно и не меняет выбранную в приложении семью.
export function LiveFamilySocket({ familyId, userId, clearFamily, logout, children }: {
  familyId?: string;
  userId?: string;
  clearFamily: () => void;
  logout: () => void;
  children: React.ReactNode;
}) {
  const actions = useRef({ clearFamily, logout });
  actions.current = { clearFamily, logout };
  const [connected, setConnected] = useState(false);
  const [handlers] = useState(() => new Set<Handler>());
  const active = useRef<WebSocket>();
  const send = useCallback((event: object) => {
    const ws = active.current;
    if (ws?.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(event));
      return true;
    } catch { return false; }
  }, []);

  useEffect(() => {
    if (!familyId || !userId) return;
    let stopped = false;
    let cancelHeartbeat: (() => void) | undefined;
    let cancelRetry: (() => void) | undefined;
    let delay = 1000;
    function emit(event: any) {
      handlers.forEach(handle => handle(event));
    }
    function reconnect(code?: number) {
      if (stopped || cancelRetry) return;
      cancelHeartbeat?.();
      setConnected(false);
      emit({ type: "call:offline", code });
      if (code === 4003 || code === 4403) {
        stopped = true;
        void actions.current.clearFamily();
        return;
      }
      cancelRetry = callTimeout(connect, delay);
      delay = Math.min(delay * 2, 30000);
    }
    async function connect() {
      cancelRetry = undefined;
      try {
        const ticket = await getWsTicket();
        if (stopped) return;
        if (!ticket) return reconnect();
        const base = API_BASE_URL.replace(/^http/, "ws");
        const ws = new WebSocket(base + "/families/" + familyId + "/ws?ticket=" + encodeURIComponent(ticket));
        active.current = ws;
        let waiting = false;
        ws.onopen = () => {
          if (stopped || active.current !== ws) return ws.close();
          delay = 1000;
          setConnected(true);
          function ping() {
            if (stopped || active.current !== ws) return;
            if (!waiting && ws.readyState === WebSocket.OPEN) {
              waiting = true;
              try {
                ws.send("ping");
                cancelHeartbeat = callTimeout(ping, 25000);
                return;
              } catch { /* Сокет закрылся между проверкой и отправкой. */ }
            }
            active.current = undefined;
            ws.close();
            reconnect();
          }
          cancelHeartbeat = callTimeout(ping, 25000);
        };
        ws.onmessage = ({ data }) => {
          if (stopped || active.current !== ws) return;
          if (data === "pong") { waiting = false; return; }
          let event;
          try { event = JSON.parse(data); } catch { return; }
          if (!event?.type) return;
          emit(event);
          if (event.type === "force_logout") void actions.current.logout();
          if (event.type === "family_deleted" || (event.type === "member_kicked" && event.user_id === userId)) {
            void actions.current.clearFamily();
          }
        };
        ws.onclose = ({ code }) => {
          if (active.current !== ws) return;
          active.current = undefined;
          reconnect(code);
        };
      } catch { reconnect(); }
    }
    void connect();
    const listener = AppState.addEventListener("change", state => {
      if (state === "active" && !stopped && cancelRetry) {
        cancelRetry();
        void connect();
      }
    });
    return () => {
      stopped = true;
      listener.remove();
      cancelRetry?.();
      cancelHeartbeat?.();
      active.current?.close();
      active.current = undefined;
    };
  }, [handlers, familyId, userId]);

  const value = useMemo(() => ({ send, connected, handlers }), [send, connected, handlers]);
  return React.createElement(SocketContext.Provider, { value }, children);
}
