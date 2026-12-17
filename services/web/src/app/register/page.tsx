"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check, House } from "lucide-react";
import { register } from "@/lib/api";
import PinInput from "@/components/PinInput";
import { apiFetch } from "@/lib/api-base";
import { isValidPin, PIN_ERROR } from "@/lib/pin";
import { useAuthError } from "@/app/login/useAuthError";

export default function RegisterPage() {
  const router = useRouter();

  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [birthday, setBirthday] = useState("");
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const { error, setError, errorId, fieldProps } = useAuthError();
  const [loading, setLoading] = useState(false);

  const [checking, setChecking] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [nameTaken, setNameTaken] = useState(false);
  const checkTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleDisplayNameChange(value: string) {
    setDisplayName(value);
    const suggested = value.trim().toLowerCase().replace(/\s+/g, "_");
    if (suggested) setUsername(suggested);
  }

  function handleUsernameChange(value: string) {
    setUsername(value);
    setNameTaken(false);
    setSuggestions([]);
    setError("");

    if (checkTimeout.current) clearTimeout(checkTimeout.current);
    if (!value.trim()) return;

    checkTimeout.current = setTimeout(async () => {
      setChecking(true);
      try {
        const res = await apiFetch(
          `/auth/check-username?username=${encodeURIComponent(value.trim())}`,
        );
        const data = await res.json();
        if (!data.available) {
          setNameTaken(true);
          setSuggestions(data.suggestions ?? []);
        }
      } finally {
        setChecking(false);
      }
    }, 500);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) return setError("Введите ваше имя", "displayName");
    if (username.trim().length < 2) return setError("Введите логин из двух или более символов", "username");
    if (nameTaken) return setError("Этот логин занят. Выберите другой", "username");
    if (!birthday) return setError("Укажите дату рождения", "birthday");
    if (!isValidPin(pin)) return setError(PIN_ERROR, "pin");
    if (pin !== confirm)
      return setError("PIN-коды не совпадают", "confirm");

    setError("");
    setLoading(true);
    try {
      await register(displayName.trim(), username.trim(), pin, birthday);
      router.push("/onboarding");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4 overflow-hidden">
      <Blobs />

      <div className="relative w-full max-w-sm animate-fade-up z-10 py-8">
        <div className="text-center mb-8">
          <Link href="/" className="inline-block">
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
            <h1 className="font-display text-4xl text-ink-900 tracking-tight leading-none">
              Lentik
            </h1>
          </Link>
          <p className="text-ink-600 mt-2 text-sm font-body">
            семейный мессенджер
          </p>
        </div>

        <div className="glass-page-card glossy p-5 sm:p-8">
          <h2 className="font-display text-2xl text-ink-900 mb-1">
            Создать аккаунт
          </h2>
          <p className="text-ink-600 text-sm mb-7 font-body">
            Займёт меньше минуты
          </p>

          <form onSubmit={handleSubmit} onInput={() => error && setError("")} className="space-y-5">
            <div>
              <label htmlFor="displayName" className="field-label">Ваше имя</label>
              <input
                type="text"
                {...fieldProps("displayName")}
                value={displayName}
                onChange={(e) => handleDisplayNameChange(e.target.value)}
                placeholder="Например: Никита"
                className="glass-input mt-1.5"
                autoFocus
              />
              <p className="text-sm text-ink-600 mt-1.5 font-body">
                Будет видно всем в семье
              </p>
            </div>

            <div>
              <label htmlFor="username" className="field-label">Логин</label>
              <div className="relative mt-1.5">
                <input
                  type="text"
                  {...fieldProps("username")}
                  value={username}
                  onChange={(e) => handleUsernameChange(e.target.value)}
                  placeholder="nikita_325"
                  className={`glass-input pr-9 ${nameTaken ? "!border-[color:var(--danger-border)] focus:!border-[color:var(--danger-fg)]" : ""}`}
                />
                {checking && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2">
                    <div className="w-4 h-4 border-2 border-warm-300 border-t-warm-500 rounded-full animate-spin" />
                  </div>
                )}
                {!checking && username && !nameTaken && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[color:var(--success-fg-bold)]">
                    <Check className="w-4 h-4" strokeWidth={2.8} />
                  </div>
                )}
              </div>
              <p className="text-sm text-ink-600 mt-1.5 font-body">
                Запомните логин, он понадобится для входа
              </p>

              {nameTaken && (
                <div className="mt-2">
                  <p className="text-sm text-[color:var(--danger-fg-strong)] mb-2 font-body">
                    Логин занят. Попробуйте другой логин
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setUsername(s);
                          setNameTaken(false);
                          setSuggestions([]);
                          setError("");
                        }}
                        className="glass-button px-3 py-1.5 text-sm rounded-xl font-body"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="birthday" className="field-label">Дата рождения</label>
              <input
                type="date"
                {...fieldProps("birthday")}
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
                max={new Date().toISOString().slice(0, 10)}
                min="1900-01-01"
                className="glass-input mt-1.5"
              />
              <p className="text-sm text-ink-600 mt-1.5 font-body">
                Семья поздравит вас в этот день. Изменить потом нельзя
              </p>
            </div>

            <PinInput {...fieldProps("pin")} label="Придумайте PIN-код" value={pin} onChange={setPin} />

            <PinInput {...fieldProps("confirm")} label="Повторите PIN-код" value={confirm} onChange={setConfirm} />

            {error && (
              <p id={errorId} role="alert" className="text-[color:var(--danger-fg-strong)] text-sm text-center animate-fade-in font-body">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading || nameTaken || checking}
              className="btn-primary w-full py-[14px] rounded-2xl text-[0.9375rem]"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  Создаём…
                </span>
              ) : (
                "Создать аккаунт"
              )}
            </button>
          </form>
        </div>

        <p className="text-center mt-5 text-sm text-ink-600 font-body">
          Уже есть аккаунт?{" "}
          <Link
            href="/login"
            className="text-ink-800 underline hover:text-ink-900 font-medium transition-colors"
          >
            Войти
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
        className="absolute -top-32 -right-32 w-[480px] h-[480px] rounded-full opacity-50 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgb(var(--warm-200) / 0.85) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute -bottom-24 -left-24 w-80 h-80 rounded-full opacity-55 blur-3xl"
        style={{
          background:
            "radial-gradient(circle, rgb(var(--warm-100) / 0.85) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute top-[40%] left-[60%] w-56 h-56 rounded-full opacity-30 blur-2xl"
        style={{
          background:
            "radial-gradient(circle, rgb(var(--warm-400) / 0.5) 0%, transparent 70%)",
        }}
      />
    </div>
  );
}
