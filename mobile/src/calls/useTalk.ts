import { useEffect, useState } from "react";
import { DeviceEventEmitter, NativeModules } from "react-native";
import type { CallSession, Room } from "./CallSession";

export function useTalk(session: CallSession, room: Room | undefined, locked: boolean) {
  const id = room?.call_id;
  const answeredAt = room?.answered ? Math.floor(room.started_at * 1000) : 0;
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const bridge = NativeModules?.LentikCalls;
    if (!bridge || !id) return;
    setUnavailable(false);
    const stop = DeviceEventEmitter.addListener("LentikHangup", callId => {
      if (id === callId) session.leave();
    });
    const warn = DeviceEventEmitter.addListener("LentikTalkUnavailable", callId => {
      if (id === callId) setUnavailable(true);
    });
    return () => {
      stop.remove();
      warn.remove();
      bridge.stopTalk(id);
    };
  }, [session, id]);
  // При ответе обновляем только уведомление. Служба микрофона уже работает.
  useEffect(() => {
    const bridge = NativeModules?.LentikCalls;
    if (!bridge || !id) return;
    let live = true;
    void bridge.startTalk(id, locked, answeredAt).then((started: boolean) => {
      if (live && !started) setUnavailable(true);
    });
    return () => { live = false; };
  }, [session, id, locked, answeredAt]);
  return id && unavailable ? "Оставьте экран звонка открытым, чтобы вас было слышно." : undefined;
}
