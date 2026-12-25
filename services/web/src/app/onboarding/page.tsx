"use client";

import React, { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  buildFamilyInviteLink,
  createFamily,
  createInvite,
  getMyFamilies,
  getMe,
  isAccountBannedError,
  joinFamilyByToken,
  joinByInvite,
  sessionCheckMessage,
} from "@/lib/api";
import SubscriptionModal from "@/components/SubscriptionModal";
import { FREE_FAMILY_LIMIT, isFamilyLimitError } from "@/lib/families";
import SecondFactorInput from "@/components/SecondFactorInput";
import PinInput from "@/components/PinInput";
import { isValidPin, PIN_ERROR } from "@/lib/pin";
import { usePinLogin } from "@/app/login/usePinLogin";
import { useAuthError } from "@/app/login/useAuthError";
import { House, PartyPopper, ArrowLeft, Link2, HousePlus, ArrowRight } from "lucide-react";
import { useConfirm } from "@/components/ConfirmDialog";

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="ui-btn ui-btn-subtle mb-5"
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
  const [sessionError, setSessionError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [signedInAs, setSignedInAs] = useState("");
  const [existing, setExisting] = useState(false);
  const [username, setUsername] = useState("");
  const [familyName, setFamilyName] = useState("");
  const [token, setToken] = useState(inviteToken ?? "");
  const [displayName, setDisplayName] = useState("");
  const [birthday, setBirthday] = useState("");
  const [pin, setPin] = useState("");
  const { challenge, code, setCode, reset, validationError, authenticate } = usePinLogin();
  const [createdFamilyId, setCreatedFamilyId] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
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
      setCheckingSession(false);
      void loadFamiliesCount();
    }).catch(error => {
      if (cancelled) return;
      if (isAccountBannedError(error)) {
        router.replace("/login?reason=banned");
        return;
      }
      if (error?.status !== 401) {
        setSessionError(sessionCheckMessage(error));
      }
      setCheckingSession(false);
    });
    return () => { cancelled = true; };
  }, [attempt, router]);

  async function loadFamiliesCount() {
    try {
      const families = await getMyFamilies();
      setFamilyCount(families.length);
    } catch {}
  }

  async function prepareInvite(familyId: string) {
    setError("");
    setLoading(true);
    try {
      const invite = await createInvite(familyId);
      setInviteLink(buildFamilyInviteLink(invite.token));
    } catch {
      setError("Не удалось получить ссылку. Попробуйте ещё раз или пригласите близких позже в разделе «Участники».");
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateFamily(e: React.FormEvent) {
    e.preventDefault();
    if (loading || createdFamilyId) return;
    if (!familyName.trim()) return setError("Введите название семьи", "familyName");
    if (familyCount >= FREE_FAMILY_LIMIT) {
      setShowSubscriptionModal(true);
      return;
    }

    setError("");
    setLoading(true);
    try {
      const family = await createFamily(familyName.trim());
      setCreatedFamilyId(family.id);
      try { localStorage.setItem("familyId", family.id); } catch {}

      setFamilyCount((prev) => prev + 1);
      await prepareInvite(family.id);
    } catch (err: unknown) {
      setLoading(false);
      if (isFamilyLimitError(err)) {
        setShowSubscriptionModal(true);
        return;
      }
      setError(err instanceof Error ? err.message : "Ошибка");
    }
  }

  async function handleJoinByInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!token.trim()) return setError("Вставьте ссылку или код приглашения", "token");
    if (checkingSession || loading) return;
    if (!signedInAs && existing) {
      const error = validationError(username, pin);
      if (error) return setError(error.message, error.field);
    } else if (!signedInAs) {
      if (!displayName.trim()) return setError("Введите ваше имя", "displayName");
      if (!birthday) return setError("Укажите дату рождения", "birthday");
      if (!isValidPin(pin)) return setError(PIN_ERROR, "pin");
    }

    setError("");
    setLoading(true);

    try {
      let t = token.trim();
      // Из полной ссылки нужен только код приглашения.
      try {
        const url = new URL(t);
        t = url.searchParams.get("token") ?? t;
      } catch {}

      if (signedInAs || existing) {
        if (!signedInAs) {
          const login = await authenticate(username, pin);
          setPin("");
          if (!login) return;
          setSignedInAs(login);
        }
        const result = await joinFamilyByToken(t);
        try { localStorage.setItem("familyId", result.family_id); } catch {}
      } else {
        const result = await joinByInvite(t, displayName.trim(), pin, birthday);
        try { localStorage.setItem("familyId", result.family_id); } catch {}
        try { localStorage.setItem("userId", result.user_id); } catch {}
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

  if (sessionError) {
    return (
      <div className="glass-page-card p-5 sm:p-8">
        <h1 className="font-display text-2xl">Не удалось проверить вход</h1>
        <p role="alert" className="mt-2">{sessionError}</p>
        <button type="button" className="ui-btn ui-btn-primary mt-5" onClick={() => {
          setCheckingSession(true);
          setSessionError("");
          setAttempt(n => n + 1);
        }}>Повторить</button>
      </div>
    );
  }

  if (createdFamilyId) {
    return (
      <div className="glass-page-card p-5 sm:p-8 text-center">
        <PartyPopper className="w-8 h-8 mx-auto mb-4 text-ink-600" aria-hidden />
        <h1 className="font-display text-2xl mb-2">Семья создана</h1>
        {loading ? <p role="status">Готовим приглашение…</p> : inviteLink ? (
          <>
            <p className="text-ink-600 mb-4">Отправьте ссылку одному человеку. Она действует три дня.</p>
            <input readOnly value={inviteLink} onFocus={e => e.currentTarget.select()}
              aria-label="Ссылка для приглашения" className="glass-input" />
            <button type="button" className="ui-btn ui-btn-subtle mt-3 w-full"
              data-testid="copy-invite-link-btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(inviteLink);
                } catch {
                  setCopyFailed(true);
                  return;
                }
                setCopyFailed(false);
                void notify({ title: "Ссылка скопирована" });
              }}>
              Скопировать ссылку
            </button>
            {copyFailed && <p className="mt-3" role="alert">Выделите ссылку в поле выше и скопируйте вручную.</p>}
          </>
        ) : (
          <>
            <p role="alert">{error}</p>
            <button type="button" className="ui-btn ui-btn-subtle mt-3 w-full"
              onClick={() => void prepareInvite(createdFamilyId)}>
              Повторить
            </button>
          </>
        )}
        <button type="button" onClick={() => router.push("/app")}
          className="ui-btn ui-btn-primary mt-6 w-full" data-testid="go-to-app-btn">
          Открыть Lentik <ArrowRight size={18} aria-hidden />
        </button>
      </div>
    );
  }

  if (step === "choice") {
    return (
      <>
        <div className="glass-page-card p-5 sm:p-8">
          <h1 className="font-display text-2xl text-ink-900 mb-2 mobile-elderly-title">
            Добро пожаловать!
          </h1>
          <p className="text-ink-600 text-base mb-8 font-body">
            Создайте семью или войдите по приглашению
          </p>

          <div className="space-y-4">
            <button
              onClick={() => setStep("join")}
              className="auth-choice ui-btn ui-btn-primary w-full"
              data-testid="choice-join-btn"
            >
              <div className="font-medium font-body inline-flex items-center gap-2 text-base">
                <Link2 className="w-5 h-5" strokeWidth={2.1} />
                Войти по приглашению
              </div>
              <div className="text-sm  mt-1 font-body">
                Есть ссылка от члена семьи
              </div>
            </button>

            <button
              disabled={checkingSession}
              onClick={() => signedInAs ? setStep("create") : router.push("/register")}
              className="auth-choice ui-btn ui-btn-subtle w-full"
              data-testid="choice-create-btn"
            >
              <div className="font-medium text-ink-800 font-body inline-flex items-center gap-2 text-base">
                <HousePlus className="w-5 h-5" strokeWidth={2.1} />
                Создать семью
              </div>
              <div className="text-sm text-ink-600 mt-1 font-body">
                {signedInAs ? "Вы будете управлять семьёй" : "Сначала создайте аккаунт"}
              </div>
            </button>
          </div>
        </div>
        <SubscriptionModal open={showSubscriptionModal} onClose={() => setShowSubscriptionModal(false)} />
      </>
    );
  }

  if (step === "create") {
    return (
      <>
        <div className="glass-page-card p-5 sm:p-8">
          <BackButton onClick={() => { if (!loading) { setError(""); setStep("choice"); } }} />
          <h1 className="font-display text-2xl text-ink-900 mb-2 mobile-elderly-title">Создать семью</h1>
          <p className="text-ink-600 text-base mb-6 font-body">Как называется ваша семья?</p>

          <form onInput={() => error && setError("")} onSubmit={handleCreateFamily} className="space-y-5">
            <input
              type="text"
              aria-label="Название семьи"
              {...fieldProps("familyName")}
              readOnly={loading} value={familyName}
              onChange={(e) => setFamilyName(e.target.value)}
              placeholder="Например, Семья Ивановых"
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
              className="ui-btn ui-btn-primary w-full"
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

  return (
    <>
      <div className="glass-page-card p-5 sm:p-8">
        <BackButton onClick={() => {
          if (loading) return;
          setError("");
          if (challenge) return reset();
          if (directJoin) router.push(signedInAs ? "/app" : "/");
          else setStep("choice");
        }} />

        <h1 className="font-display text-2xl text-ink-900 mb-2 mobile-elderly-title">
          Войти в семью
        </h1>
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
              <SecondFactorInput
                {...fieldProps("second-factor-code")}
                label={`Код из приложения или резервный код для ${challenge.username}`}
                value={code}
                onChange={setCode}
                readOnly={loading}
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
                  <input {...fieldProps("username")} value={username} readOnly={loading} autoComplete="username"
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
                      maxLength={64} readOnly={loading} value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Например, Бабушка Люда"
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
                      readOnly={loading} value={birthday}
                      onChange={(e) => setBirthday(e.target.value)}
                      max={new Date().toISOString().slice(0, 10)}
                      min="1900-01-01"
                      className="glass-input"
                    />
                    <p className="text-sm text-ink-600 mt-1.5 font-body">
                      После регистрации изменить дату нельзя
                    </p>
                  </div>
                </>
              )}
              <PinInput {...fieldProps("pin")} label={existing ? "PIN-код" : "Придумайте PIN-код"}
                value={pin} readOnly={loading} onChange={setPin} current={existing} />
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
                <span className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" />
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
    <main className="auth-page">
      <div>
        <div className="text-center">
          <Link href="/" className="brand" aria-label="Lentik, на главную"><House aria-hidden />Lentik</Link>
        </div>
        <Suspense fallback={<p role="status">Загружаем…</p>}>
          <OnboardingContent />
        </Suspense>
      </div>
    </main>
  );
}
