"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmDialog";
import { getMe, isAccountBannedError, sessionCheckMessage, type ApiError } from "@/lib/api";

/**
 * CTA «Войти» для лендинга. Cookie httpOnly из JS не прочитать, поэтому
 * проверяем сессию запросом getMe(): если авторизован — ведём сразу в /app,
 * иначе на /login.
 */
export default function EnterAppButton({
  className,
  children,
}: {
  className?: string;
  children?: React.ReactNode;
}) {
  const { notify } = useConfirm();
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleClick() {
    setLoading(true);
    try {
      await getMe();
      router.push("/app");
    } catch (error) {
      if (isAccountBannedError(error)) {
        router.push("/login?reason=banned");
        return;
      }
      if ((error as ApiError)?.status === 401) {
        router.push("/login");
        return;
      }
      setLoading(false);
      void notify({
        title: "Не удалось открыть Lentik",
        description: sessionCheckMessage(error),
      });
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={loading}
      aria-busy={loading}
      className={`relative ${className ?? ""}`}
      data-testid="enter-app-btn"
    >
      <span className={loading ? "opacity-0" : undefined}>{children ?? "Войти"}</span>
      {loading && (
        <span aria-hidden className="absolute w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin" />
      )}
    </button>
  );
}
