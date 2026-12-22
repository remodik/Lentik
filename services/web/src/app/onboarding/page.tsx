"use client";

import React, { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { House } from "lucide-react";
import {
  buildFamilyInviteLink,
  createFamily,
  createInvite,
  getMyFamilies,
  getMe,
  joinFamilyByToken,
  joinByInvite,
} from "@/lib/api";
import SubscriptionModal from "@/components/SubscriptionModal";
import { FREE_FAMILY_LIMIT, isFamilyLimitError } from "@/lib/families";
import PinInput from "@/components/PinInput";
import { isValidPin, PIN_ERROR } from "@/lib/pin";
import { usePinLogin } from "@/app/login/usePinLogin";
import { useAuthError } from "@/app/login/useAuthError";
import { PartyPopper, ArrowLeft, Link2, HousePlus, ArrowRight } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";

function Blobs() {
  return (
    <div
      className="absolute inset-0 overflow-hidden pointer-events-none"
      aria-hidden
    >
      <div
        className="absolute -top-32 -right-32 w-96 h-96 rounded-full opacity-50 blur-3xl"
        style={{ background: "radial-gradient(circle, rgb(var(--warm-200) / 0.85) 0%, transparent 70%)" }}
      />
      <div
        className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full opacity-55 blur-3xl"
        style={{ background: "radial-gradient(circle, rgb(var(--warm-100) / 0.85) 0%, transparent 70%)" }}
      />
    </div>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="glass-button px-4 py-2 rounded-xl text-base mb-6 font-body flex items-center gap-2"
      data-testid="onboarding-back-btn"
    >
      <ArrowLeft className="w-4 h-4" strokeWidth={2.5} />
      Назад
    </button>
  );
}

type Step = "choice" | "create" | "join";

function OnboardingContent() {
  const router = useRouter();
  const params = useSearchParams();
  const inviteToken = params.get("token");
  const { notify } = useConfirm();

  const directJoin = Boolean(inviteToken) || params.get("step") === "join";
  const [step, setStep] = useState<Step>(directJoin ? "join" : "choice");
  const [checkingSession, setCheckingSession] = useState(true);
  const [signedInAs, setSignedInAs] = useState("");
  const [existing, setExisting] = useState(false);
  const [username, setUsername] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [token, setToken] = useState(inviteToken ?? "");
  const [displayName, setDisplayName] = useState("");
  const [birthday, setBirthday] = useState("");
  const [pin, setPin] = useState("");
  const { challenge, code, setCode, reset, authenticate } = usePinLogin();
  const [inviteLink, setInviteLink] = useState("");
  const { error, setError, errorId, fieldProps } = useAuthError();
  const [loading, setLoading] = useState(false);
  const [familyCount, setFamilyCount] = useState(0);
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMe().then((me) => {
      if (cancelled) return;
      setSignedInAs(me.username);
      void loadFamiliesCount();
    }).catch(() => {
      // Гостю доступны регистрация или вход до вступления в семью.
    }).finally(() => {
      if (!cancelled) setCheckingSession(false);
    });
    return () => { cancelled = true; };
  }, []);

  async function loadFamiliesCount() {
    try {
      const families = await getMyFamilies();
      setFamilyCount(families.length);
    } catch {}
  }

  // ── Create family ────────────────────────────────────────────────
  async function handleCreateFamily(e: React.FormEvent) {
    e.preventDefault();
    if (!familyName.trim()) return setError("Введите название семьи", "familyName");
    if (familyCount >= FREE_FAMILY_LIMIT) {
      setShowSubscriptionModal(true);
      return;
    }

    setError("");
    setLoading(true);
    try {
      const family = await createFamily(familyName.trim());
      localStorage.setItem("familyId", family.id);
      setFamilyCount((prev) => prev + 1);
      const invite = await createInvite(family.id);
      setInviteLink(buildFamilyInviteLink(invite.token));
    } catch (err: unknown) {
      if (isFamilyLimitError(err)) {
        setShowSubscriptionModal(true);
        return;
      }
      setError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  }

  // ── Join by invite (with name + PIN) ─────────────────────────────
  async function handleJoinByInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!token.trim()) return setError("Вставьте ссылку или код приглашения", "token");
    if (checkingSession || loading) return;
    if (existing && !signedInAs && !username.trim()) return setError("Введите логин", "username");
    if (!signedInAs && !existing && !displayName.trim()) return setError("Введите ваше имя", "displayName");
    if (!signedInAs && !existing && !birthday) return setError("Укажите дату рождения", "birthday");
    if (challenge && !code.trim()) return setError("Введите код подтверждения", "second-factor-code");
    if (!signedInAs && !challenge && !isValidPin(pin)) return setError(PIN_ERROR, "pin");

    setError("");
    setLoading(true);

    try {
      let t = token.trim();
      // Extract token from URL if full link was pasted
      try {
        const url = new URL(t);
        t = url.searchParams.get("token") ?? t;
      } catch {}

      if (signedInAs || existing) {
        if (!signedInAs) {
          const ready = await authenticate(username, pin);
          setPin("");
          if (!ready) return;
          setSignedInAs(username.trim());
        }
        const result = await joinFamilyByToken(t);
        localStorage.setItem("familyId", result.family_id);
      } else {
        const result = await joinByInvite(t, displayName.trim(), pin, birthday);
        localStorage.setItem("familyId", result.family_id);
        localStorage.setItem("userId", result.user_id);
        const account = await getMe().catch(() => null);
        await notify({
          title: "Вы в семье",
          description: account
            ? `Ваш логин — ${account.username}. В следующий раз введите этот логин и свой PIN-код.`
            : "Ваш логин указан в профиле. Для следующего входа запомните его и свой PIN-код.",
        });
      }
      router.push("/app");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Ошибка. Проверьте код приглашения");
      setPin("");
    } finally {
      setLoading(false);
    }
  }

  // ── Family created success screen ────────────────────────────────
  if (inviteLink) {
    return (
      <>
        <div className="glass-page-card glossy p-5 sm:p-8 text-center">
          <div className="w-16 h-16 rounded-[22px] mx-auto mb-4 flex items-center justify-center glossy"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border-glass-strong)",
              boxShadow: "0 8px 24px var(--scrim-1), inset 0 1px 0 var(--highlight-6)",
            }}
          >
            <PartyPopper className="w-8 h-8 text-warm-500" strokeWidth={1.9} />
          </div>
          <h2 className="font-display text-2xl text-ink-900 mb-2">Семья создана!</h2>
          <p className="text-ink-600 text-base mb-6 font-body">
            Отправьте эту ссылку членам семьи
          </p>
          <button
            onClick={() => {
              navigator.clipboard.writeText(inviteLink);
              void notify({ title: "Ссылка скопирована" });
            }}
            className="w-full text-left p-4 rounded-2xl text-sm font-body text-ink-700 break-all transition-all active:scale-[0.99]"
            style={{
              background: "var(--bg-surface-subtle)",
              border: "1px solid var(--border-glass)",
              backdropFilter: "blur(12px)",
            }}
            data-testid="copy-invite-link-btn"
          >
            {inviteLink}
          </button>
          <p className="text-sm text-ink-600 mt-2 mb-6 font-body">Нажмите, чтобы скопировать</p>
          <button
            onClick={() => router.push("/app")}
            className="btn-primary w-full py-4 rounded-2xl text-base inline-flex items-center justify-center gap-2"
            data-testid="go-to-app-btn"
          >
            Открыть приложение
            <ArrowRight className="w-4 h-4" strokeWidth={2.2} />
          </button>
        </div>
        <SubscriptionModal open={showSubscriptionModal} onClose={() => setShowSubscriptionModal(false)} />
      </>
    );
  }

  // ── Choice step ──────────────────────────────────────────────────
  if (step === "choice") {
    return (
      <>
        <div className="glass-page-card glossy p-5 sm:p-8">
          <h2 className="font-display text-2xl text-ink-900 mb-2 mobile-elderly-title">
            Добро пожаловать!
          </h2>
          <p className="text-ink-600 text-base mb-8 font-body">
            Создайте семью или войдите по приглашению
          </p>

          <div className="space-y-4">
            <button
              onClick={() => setStep("join")}
              className="w-full py-5 px-5 text-left rounded-2xl transition-all active:scale-[0.98]"
              style={{
                background: "rgb(var(--ink-900))",
                boxShadow: "0 6px 20px var(--scrim-4), inset 0 1px 0 var(--highlight-1)",
              }}
              data-testid="choice-join-btn"
            >
              <div className="font-medium text-cream-50 font-body inline-flex items-center gap-2 text-base">
                <Link2 className="w-5 h-5" strokeWidth={2.1} />
                Войти по приглашению
              </div>
              <div className="text-sm text-cream-200/70 mt-1 font-body">
                Есть ссылка от члена семьи
              </div>
            </button>

            <button
              onClick={() => setStep("create")}
              className="w-full py-5 px-5 text-left rounded-2xl transition-all active:scale-[0.98] glass-button"
              style={{ borderRadius: "1rem" }}
              data-testid="choice-create-btn"
            >
              <div className="font-medium text-ink-800 font-body inline-flex items-center gap-2 text-base">
                <HousePlus className="w-5 h-5" strokeWidth={2.1} />
                Создать семью
              </div>
              <div className="text-sm text-ink-600 mt-1 font-body">
                Стать администратором
              </div>
            </button>
          </div>
        </div>
        <SubscriptionModal open={showSubscriptionModal} onClose={() => setShowSubscriptionModal(false)} />
      </>
    );
  }

  // ── Create family step ───────────────────────────────────────────
  if (step === "create") {
    return (
      <>
        <div className="glass-page-card glossy p-5 sm:p-8">
          <BackButton onClick={() => { setError(""); setStep("choice"); }} />
          <h2 className="font-display text-2xl text-ink-900 mb-2 mobile-elderly-title">Создать семью</h2>
          <p className="text-ink-600 text-base mb-6 font-body">Как называется ваша семья?</p>

          <form onInput={() => error && setError("")} onSubmit={handleCreateFamily} className="space-y-5">
            <input
              type="text"
              aria-label="Название семьи"
              {...fieldProps("familyName")}
              value={familyName}
              onChange={(e) => setFamilyName(e.target.value)}
              placeholder="Например: Семья Ивановых"
              className="glass-input"
              autoFocus
              maxLength={32}
              data-testid="family-name-input"
            />
            {error && (
              <p id={errorId} role="alert" className="text-[color:var(--danger-fg-strong)] text-base text-center font-body">{error}</p>
            )}
            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full py-4 rounded-2xl text-base"
              data-testid="create-family-submit-btn"
            >
              {loading ? "Создаём…" : "Создать семью"}
            </button>
          </form>
        </div>
        <SubscriptionModal open={showSubscriptionModal} onClose={() => setShowSubscriptionModal(false)} />
      </>
    );
  }

  // ── Join by invite step ──────────────────────────────────────────
  return (
    <>
      <div className="glass-page-card glossy p-5 sm:p-8">
        <BackButton onClick={() => {
          if (loading) return;
          setError("");
          if (challenge) return reset();
          if (directJoin) router.push(signedInAs ? "/app" : "/");
          else setStep("choice");
        }} />

        <h2 className="font-display text-2xl text-ink-900 mb-2 mobile-elderly-title">
          Войти в семью
        </h2>
        <p className="text-ink-600 text-base mb-7 font-body">
          Вставьте код или ссылку, которую вам прислали.
        </p>

        <form onInput={() => error && setError("")} onSubmit={handleJoinByInvite} className="space-y-6">
          {/* Token field */}
          <div>
            <label htmlFor="token" className="mobile-elderly-label block text-sm font-semibold text-ink-500 mb-2 font-body">
              Код приглашения
            </label>
            <input
              type="text"
              {...fieldProps("token")}
              value={token}
              readOnly={!!challenge || loading}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Вставьте ссылку или код"
              className="glass-input"
              autoFocus={!inviteToken}
              data-testid="invite-token-input"
            />
            {inviteToken && inviteToken === token && (
              <p className="text-sm text-ink-600 mt-1.5 font-body">
                Код приглашения получен
              </p>
            )}
          </div>

          {checkingSession ? (
            <p role="status">Проверяем вход…</p>
          ) : challenge ? (
            <div>
              <label htmlFor="second-factor-code" className="block font-semibold mb-2">
                Код из приложения или резервный код для {username.trim()}
              </label>
              <input
                {...fieldProps("second-factor-code")}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
                maxLength={64}
                className="glass-input"
              />
              <button type="button" className="ui-btn ui-btn-subtle mt-2" disabled={loading}
                onClick={() => { reset(); setError(""); }}>
                Назад к вводу PIN
              </button>
            </div>
          ) : signedInAs ? (
            <p className="text-ink-800 break-words">Вы войдёте в семью с логином {signedInAs}.</p>
          ) : (
            <>
              <fieldset disabled={loading} className="grid gap-2 min-w-0">
                <legend className="font-semibold mb-2">Ваш аккаунт</legend>
                {[false, true].map((known) => (
                  <label key={String(known)} className="flex items-center min-h-11 gap-2 cursor-pointer">
                    <input type="radio" name="account" checked={existing === known}
                      onChange={() => { setExisting(known); setPin(""); setError(""); }} />
                    {known ? "У меня есть аккаунт" : "Я здесь впервые"}
                  </label>
                ))}
              </fieldset>
              {existing ? (
                <div>
                  <label htmlFor="username" className="block font-semibold mb-2">Логин</label>
                  <input {...fieldProps("username")} value={username} autoComplete="username"
                    onChange={(e) => setUsername(e.target.value)} className="glass-input" />
                </div>
              ) : (
                <>
                  {/* Display name field */}
                  <div>
                    <label htmlFor="displayName" className="mobile-elderly-label block text-sm font-semibold text-ink-500 mb-2 font-body">
                      Ваше имя
                    </label>
                    <input
                      type="text"
                      {...fieldProps("displayName")}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Например: Бабушка Люда"
                      className="glass-input"
                      autoComplete="name"
                      data-testid="display-name-input"
                    />
                    <p className="text-sm text-ink-600 mt-1.5 font-body">
                      Так вас увидят другие члены семьи
                    </p>
                  </div>

                  {/* Birthday field */}
                  <div>
                    <label htmlFor="birthday" className="mobile-elderly-label block text-sm font-semibold text-ink-500 mb-2 font-body">
                      Дата рождения
                    </label>
                    <input
                      type="date"
                      {...fieldProps("birthday")}
                      value={birthday}
                      onChange={(e) => setBirthday(e.target.value)}
                      max={new Date().toISOString().slice(0, 10)}
                      min="1900-01-01"
                      className="glass-input"
                    />
                    <p className="text-sm text-ink-600 mt-1.5 font-body">
                      Семья поздравит вас в этот день. Изменить потом нельзя
                    </p>
                  </div>
                </>
              )}
              <PinInput {...fieldProps("pin")} label={existing ? "PIN-код" : "Придумайте PIN-код"}
                value={pin} onChange={setPin} current={existing} />
            </>
          )}

          {error && (
            <p id={errorId} role="alert" className="text-[color:var(--danger-fg-strong)] text-base text-center animate-fade-in font-body" data-testid="join-error">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || checkingSession}
            className="ui-btn ui-btn-primary w-full"
            data-testid="join-submit-btn"
          >
            {loading ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Входим…
              </span>
            ) : (
              challenge ? "Подтвердить и вступить в семью" : "Присоединиться к семье"
            )}
          </button>
        </form>
      </div>
      <SubscriptionModal open={showSubscriptionModal} onClose={() => setShowSubscriptionModal(false)} />
    </>
  );
}

export default function OnboardingPage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-4 overflow-hidden">
      <Blobs />

      <div className="relative w-full max-w-sm animate-fade-up z-10">
        <div className="text-center mb-8">
          <div
            className="inline-flex items-center justify-center w-16 h-16 rounded-[22px] mb-5 glossy"
            style={{
              background: "rgb(var(--ink-900))",
              boxShadow: "0 12px 36px var(--scrim-4), inset 0 1px 0 var(--highlight-1)",
            }}
          >
            <House className="w-7 h-7 text-cream-50" strokeWidth={2.1} />
          </div>
          <h1 className="font-display text-5xl text-ink-900 tracking-tight leading-none mb-2">
            Lentik
          </h1>
          <p className="text-ink-600 text-base font-body">семейный альбом</p>
        </div>

        <Suspense>
          <OnboardingContent />
        </Suspense>
      </div>
    </main>
  );
}
