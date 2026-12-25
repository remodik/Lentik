import React, { useSyncExternalStore } from "react";
import { AccessibilityInfo, Modal, type ModalProps } from "react-native";

// Навигация и диалоги читают одно значение. Иначе при каждом открытии
// нового диалога начальное true отменяло даже разрешённый переход.
let reduced = true;
const listeners = new Set<() => void>();
let stop: (() => void) | undefined;

function publish(enabled: boolean) {
  if (enabled === reduced) return;
  reduced = enabled;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stop) {
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", enabled => {
      pending = false;
      publish(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (pending) publish(enabled);
    }).catch(() => {});
    stop = () => {
      pending = false;
      subscription.remove();
      reduced = true;
    };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stop?.();
      stop = undefined;
    }
  };
}

const read = () => reduced;
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, read);
}

export default function AccessibleModal({ animationType, ...props }: ModalProps) {
  const reduceMotion = useReducedMotion();
  return <Modal {...props} animationType={reduceMotion ? "none" : animationType} />;
}
