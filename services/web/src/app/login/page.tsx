"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { House } from "lucide-react";
import {
  getMyFamilies,
  parseBanDetail,
  formatBanMessage,
  type ApiError,
} from "@/lib/api";
import SecondFactorInput from "@/components/SecondFactorInput";
import PinInput from "@/components/PinInput";
import { usePinLogin } from "@/app/login/usePinLogin";
import { useAuthError } from "@/app/login/useAuthError";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const { error, setError, errorId, fieldProps } = useAuthError();
  const { challenge, code, setCode, reset, validationError, authenticate } = usePinLogin();
  const [loading, setLoading] = useState(false);

  // Если нас сюда привёл force_logout (бан) — сразу показываем подсказку.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("reason") === "banned") {
      setError("Ваш аккаунт заблокирован. Войдите для подробностей.");
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    const error = validationError(username, pin);
    if (error) return setError(error.message, error.field);

    setError("");
    setLoading(true);
    try {
      if (!(await authenticate(username, pin))) {
        setPin("");
        return;
      }
      // После успешного входа сбой загрузки семей не должен требовать PIN повторно.
      const families = await getMyFamilies().catch(() => null);
      if (!families) {
        router.push("/app");
        return;
      }
      if (families.length === 0) {
        router.push("/onboarding");
      } else {
        router.push("/app");
      }
    } catch (err: unknown) {
      const ban = parseBanDetail((err as ApiError)?.detail);
      if (ban) {
        setError(formatBanMessage(ban));
      } else {
        setError(err instanceof Error ? err.message : "Неверные данные", challenge ? "second-factor-code" : "pin");
      }
      setPin("");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-page">
      <div>
        <div className="text-center">
          <Link href="/" className="brand" aria-label="Lentik, на главную"><House aria-hidden />Lentik</Link>
        </div>
        <div className="glass-page-card p-5 sm:p-8">
          <h1 className="font-display text-[1.625rem] text-ink-900 mb-1 leading-tight">
            {challenge ? "Подтвердите вход" : "Вход в Lentik"}
          </h1>
          <p className="text-ink-600 text-sm mb-7 font-body">
            {challenge ? "Введите код из приложения или резервный код" : "Введите логин и PIN-код"}
          </p>

          <form onSubmit={handleSubmit} onInput={() => error && setError("")} className="space-y-6">
            {challenge ? (
              <SecondFactorInput
                {...fieldProps("second-factor-code")}
                label={`Код подтверждения для ${challenge.username}`}
                value={code}
                onChange={setCode}
                readOnly={loading}
              />
            ) : (
              <>
                <div>
                  <label htmlFor="username" className="field-label">Логин</label>
                  <input
                    type="text"
                    {...fieldProps("username")}
                    value={username}
                    readOnly={loading}
                    onChange={(e) => setUsername(e.target.value)}
                    autoCapitalize="none" spellCheck={false}
                    className="glass-input mt-1.5"
                    autoFocus
                    autoComplete="username"
                  />
                </div>

                <PinInput {...fieldProps("pin")} label="PIN-код" current readOnly={loading} value={pin} onChange={setPin} />

              </>
            )}

            {error && (
              <p id={errorId} role="alert" className="text-[color:var(--danger-fg-strong)] text-sm text-center animate-fade-in font-body">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="ui-btn ui-btn-primary w-full"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  Входим…
                </span>
              ) : (
                challenge ? "Подтвердить" : "Войти"
              )}
            </button>
            {challenge && (
              <button
                type="button"
                disabled={loading}
                className="ui-btn ui-btn-subtle w-full"
                onClick={() => {
                  reset();
                  setError("");
                }}
              >
                Назад к вводу PIN
              </button>
            )}
          </form>
        </div>

        <p className="text-center mt-5 text-base text-ink-600 font-body">
          Нет аккаунта?{" "}
          <Link
            href="/register"
            className="text-ink-800 underline hover:text-ink-900 font-medium transition-colors"
          >
            Создать
          </Link>
        </p>
      </div>

    </main>
  );
}
