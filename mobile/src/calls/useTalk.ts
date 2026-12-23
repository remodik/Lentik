import { useEffect, useState } from "react";
import { DeviceEventEmitter, NativeModules } from "react-native";
import type { CallSession } from "./CallSession";

export function useTalk(session: CallSession, id: string | undefined, locked: boolean) {
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const bridge = NativeModules?.LentikCalls;
    if (!bridge || !id) return;
    let live = true;
    setUnavailable(false);
    const stop = DeviceEventEmitter.addListener("LentikHangup", callId => {
      if (id === callId) session.leave();
    });
    const warn = DeviceEventEmitter.addListener("LentikTalkUnavailable", callId => {
      if (id === callId) setUnavailable(true);
    });
    void bridge.startTalk(id, locked).then((started: boolean) => {
      if (live && !started) setUnavailable(true);
    });
    return () => {
      live = false;
      stop.remove();
      warn.remove();
      bridge.stopTalk(id);
    };
  }, [session, id, locked]);
  return id && unavailable ? "Оставьте экран звонка открытым, чтобы вас было слышно." : undefined;
}
