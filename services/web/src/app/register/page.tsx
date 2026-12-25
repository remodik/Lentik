"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Check, House } from "lucide-react";
import { register } from "@/lib/api";
import PinInput from "@/components/PinInput";
import { useUsernameCheck } from "@/lib/useUsernameCheck";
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

  const [edited, setEdited] = useState(false);
  const { status, suggestions } = useUsernameCheck(username);
  const nameTaken = status === "taken";

  function handleDisplayNameChange(value: string) {
    setDisplayName(value);
    if (!edited) setUsername(value.trim().toLowerCase().replace(/\s+/g, "_"));
  }

  function handleUsernameChange(value: string) {
    setEdited(true);
    setUsername(value);
    setError("");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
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
    <main className="auth-page">
      <div>
        <div className="text-center">
          <Link href="/" className="brand" aria-label="Lentik, на главную"><House aria-hidden />Lentik</Link>
        </div>
        <div className="glass-page-card p-5 sm:p-8">
          <h1 className="font-display text-2xl text-ink-900 mb-1">
            Создать аккаунт
          </h1>
          <p className="text-ink-600 text-sm mb-7 font-body">
            Затем вы сможете создать семью или присоединиться по приглашению.
          </p>

          <form onSubmit={handleSubmit} onInput={() => error && setError("")} className="space-y-5">
            <div>
              <label htmlFor="displayName" className="field-label">Ваше имя</label>
              <input
                type="text"
                {...fieldProps("displayName")}
                maxLength={64} autoComplete="name" readOnly={loading}
                value={displayName}
                onChange={(e) => handleDisplayNameChange(e.target.value)}
                placeholder="Например, Никита"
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
                  maxLength={64} autoComplete="username" autoCapitalize="none" spellCheck={false} readOnly={loading}
                  aria-describedby={fieldProps("username")["aria-describedby"] ?? "login-status"}
                  aria-invalid={nameTaken || fieldProps("username")["aria-invalid"]}
                  value={username}
                  onChange={(e) => handleUsernameChange(e.target.value)}
                  placeholder="nikita_325"
                  className={`glass-input pr-10 ${nameTaken ? "!border-[color:var(--danger-border)] focus:!border-[color:var(--danger-fg)]" : ""}`}
                />
                {status === "checking" && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2">
                    <div className="w-4 h-4 border-2 border-warm-300 border-t-warm-500 rounded-full animate-spin" />
                  </div>
                )}
                {status === "available" && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[color:var(--success-fg-bold)]">
                    <Check className="w-4 h-4" aria-hidden />
                  </div>
                )}
              </div>
              <p id="login-status" role="status" className="text-sm text-ink-600 mt-1.5">
                {nameTaken ? "Логин занят. Выберите другой." :
                  status === "failed" ? "Не удалось проверить логин. Проверим при создании аккаунта." :
                  status === "checking" ? "Проверяем логин…" :
                  status === "available" ? "Логин свободен" : "Логин понадобится для входа"}
              </p>

              {nameTaken && (
                <div className="mt-2">
                  <div className="flex flex-wrap gap-2">
                    {suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        disabled={loading}
                        onClick={() => handleUsernameChange(s)}
                        className="ui-btn ui-btn-subtle"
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
                readOnly={loading} autoComplete="bday" value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
                max={new Date().toISOString().slice(0, 10)}
                min="1900-01-01"
                className="glass-input mt-1.5"
              />
              <p className="text-sm text-ink-600 mt-1.5 font-body">
                После регистрации изменить дату нельзя
              </p>
            </div>

            <PinInput readOnly={loading} {...fieldProps("pin")} label="Придумайте PIN-код" value={pin} onChange={setPin} />

            <PinInput readOnly={loading} {...fieldProps("confirm")} label="Повторите PIN-код" value={confirm} onChange={setConfirm} />

            {error && (
              <p id={errorId} role="alert" className="text-[color:var(--danger-fg-strong)] text-sm text-center animate-fade-in font-body">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading || nameTaken}
              className="ui-btn ui-btn-primary w-full"
            >
              {loading ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  Создаём…
                </span>
              ) : (
                "Создать аккаунт"
              )}
            </button>
          </form>
        </div>

        <p className="text-center mt-5 text-base text-ink-600 font-body">
          Уже есть аккаунт?{" "}
          <Link
            href="/login"
            className="text-ink-800 underline hover:text-ink-900 font-medium transition-colors"
          >
            Войти
          </Link>
        </p>
      </div>

    </main>
  );
}
