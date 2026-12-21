"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { House } from "lucide-react";
import {
  loginByPin,
  twoFactorApi,
  getMyFamilies,
  parseBanDetail,
  formatBanMessage,
  type ApiError,
} from "@/lib/api";
import PinInput from "@/components/PinInput";
import { isValidPin, PIN_ERROR } from "@/lib/pin";
import { useAuthError } from "@/app/login/useAuthError";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const { error, setError, errorId, fieldProps } = useAuthError();
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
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
    if (challenge) {
      if (!code.trim()) return setError("Введите код подтверждения", "second-factor-code");
    } else {
      if (!username.trim()) return setError("Введите логин", "username");
      if (!isValidPin(pin)) return setError(PIN_ERROR, "pin");
    }

    setError("");
    setLoading(true);
    try {
      if (challenge) {
        await twoFactorApi.verify(challenge, code.trim());
        setChallenge("");
        setCode("");
      } else {
        const result = await loginByPin(username.trim(), pin);
        if (result.requires_2fa) {
          setChallenge(result.challenge_token);
          setPin("");
          return;
        }
      }
      const families = await getMyFamilies();
      if (families.length === 0) {
        router.push("/onboarding");
      } else {
        localStorage.setItem("familyId", families[0].family_id);
        router.push("/app");
      }
    } catch (err: unknown) {
      const ban = parseBanDetail((err as ApiError)?.detail);
      if (ban) {
        setError(formatBanMessage(ban));
      } else {
        setError(err instanceof Error ? err.message : "Неверные данные", challenge ? "second-factor-code" : "pin");
      }
      if ((err as ApiError)?.status === 410) setChallenge("");
      setCode("");
      setPin("");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 overflow-hidden">
      <Blobs />

      <div className="relative w-full max-w-sm animate-fade-up z-10">
        <div className="text-center mb-8">
          <Link href="/" className="inline-block group">
            <div
              className="inline-flex items-center justify-center w-14 h-14 rounded-[20px] mb-4 glossy"
              style={{
                background: "rgb(var(--ink-900))",
                boxShadow:
                  "0 12px 36px var(--scrim-4), inset 0 1px 0 var(--highlight-1)",
              }}
            >
              <House className="w-5 h-5 text-cream-50" strokeWidth={2.1} />
            </div>
            <h1 className="font-display text-4xl text-ink-900 tracking-tight leading-none group-hover:text-ink-700 transition-colors">
              Lentik
            </h1>
          </Link>
          <p className="text-ink-600 mt-2 text-sm font-body">
            семейный мессенджер
          </p>
        </div>

        <div className="glass-page-card glossy p-5 sm:p-8">
          <h2 className="font-display text-[1.625rem] text-ink-900 mb-1 leading-tight">
            {challenge ? "Подтверди вход" : "Добро пожаловать"}
          </h2>
          <p className="text-ink-600 text-sm mb-7 font-body">
            {challenge ? "Введите код из приложения или резервный код" : "Введите логин и PIN-код"}
          </p>

          <form onSubmit={handleSubmit} onInput={() => error && setError("")} className="space-y-6">
            {challenge ? (
              <div>
                <label htmlFor="second-factor-code" className="field-label">Код подтверждения</label>
                <input
                  {...fieldProps("second-factor-code")}
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="glass-input mt-1.5"
                  autoFocus
                  autoComplete="one-time-code"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={64}
                  required
                />
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="username" className="field-label">Имя пользователя</label>
                  <input
                    type="text"
                    {...fieldProps("username")}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Введите логин"
                    className="glass-input mt-1.5"
                    autoFocus
                    autoComplete="username"
                  />
                </div>

                <PinInput {...fieldProps("pin")} label="PIN-код" current value={pin} onChange={setPin} />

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
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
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
                  setChallenge("");
                  setCode("");
                  setError("");
                }}
              >
                Назад к вводу PIN
              </button>
            )}
          </form>
        </div>

        <p className="text-center mt-5 text-sm text-ink-600 font-body">
          Нет аккаунта?{" "}
          <Link
            href="/register"
            className="text-ink-800 underline hover:text-ink-900 font-medium transition-colors"
          >
            Создать
          </Link>
        </p>
      </div>

      <style jsx global>{`
        .field-label {
          display: block;
          font-size: 1rem;
          font-weight: 600;
          color: var(--text-primary);
          font-family: "DM Sans", sans-serif;
        }
      `}</style>
    </main>
  );
}

function Blobs() {
  return (
    <div
      className="absolute inset-0 overflow-hidden pointer-events-none"
      aria-hidden
    >
      <div
        className="absolute -top-48 -right-48 w-[560px] h-[560px] rounded-full opacity-55 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgb(var(--warm-200) / 0.85) 0%, rgb(var(--cream-300) / 0.45) 55%, transparent 100%)",
        }}
      />
      <div
        className="absolute -bottom-32 -left-32 w-[420px] h-[420px] rounded-full opacity-60 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgb(var(--warm-100) / 0.80) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute top-[32%] left-[58%] w-64 h-64 rounded-full opacity-35 blur-2xl"
        style={{
          background:
            "radial-gradient(circle, rgb(var(--warm-400) / 0.55) 0%, transparent 70%)",
        }}
      />
    </div>
  );
}
