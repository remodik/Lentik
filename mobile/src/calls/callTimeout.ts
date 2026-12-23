import { NativeModules } from "react-native";

export function callTimeout(action: () => void, ms: number) {
  const bridge = NativeModules?.LentikCalls;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (bridge) {
    void bridge.waitForCallTimer(ms).then((run: boolean) => {
      if (cancelled) return;
      if (run) action();
      // Без звонка обычный семейный сокет может подождать возврата на экран.
      else timer = setTimeout(action, 1);
    });
  } else {
    timer = setTimeout(action, ms);
  }
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}
