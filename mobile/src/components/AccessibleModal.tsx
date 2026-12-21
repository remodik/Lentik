import React, { useEffect, useState } from "react";
import { AccessibilityInfo, Modal, type ModalProps } from "react-native";

// Пока системная настройка неизвестна, не показываем движение.
export function useReducedMotion() {
  const [reduceMotion, setReduceMotion] = useState(true);

  useEffect(() => {
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
      pending = false;
      setReduceMotion(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (pending) setReduceMotion(enabled);
    }).catch(() => {});
    return () => {
      pending = false;
      subscription.remove();
    };
  }, []);

  return reduceMotion;
}

export default function AccessibleModal({ animationType, ...props }: ModalProps) {
  const reduceMotion = useReducedMotion();
  return <Modal {...props} animationType={reduceMotion ? "none" : animationType} />;
}
