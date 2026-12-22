"use client";

import { useEffect, useRef, useState } from "react";
import { focusDialog } from "@/lib/focusDialog";
import PinInput from "@/components/PinInput";
import { isValidPin, PIN_ERROR } from "@/lib/pin";
import { useAuthError } from "@/app/login/useAuthError";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { Check, Download, Loader2, Palette, Shield, Sparkles, Terminal, User, X } from "lucide-react";
import { getFamily, type Me, type UiMode } from "@/lib/api";
import { apiFetch, normalizeApiPayload } from "@/lib/api-base";
import TwoFactorSettings from "@/components/TwoFactorSettings";
import { ThemeSelector } from "@/components/ThemeSelector";
import { useUserMode } from "@/lib/useUserMode";
import { useConfirm } from "@/components/ConfirmDialog";

type Props = {
  me: Me;
  onClose: () => void;
  onUpdate: (updated: Me) => void;
};

type Category = "profile" | "security" | "appearance" | "advanced";

const CATEGORIES: { id: Category; icon: LucideIcon; label: string }[] = [
  { id: "profile", icon: User, label: "Профиль" },
  { id: "security", icon: Shield, label: "Безопасность" },
  { id: "appearance", icon: Palette, label: "Оформление" },
  { id: "advanced", icon: Sparkles, label: "Расширенное" },
];

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <label htmlFor={id} className="settings-field-label">
          {label}
        </label>
        {hint && (
          <span className="settings-field-hint">{hint}</span>
        )}
      </div>
      {children}
    </div>
  );
}

function ProfileSection({
  me,
  onUpdate,
}: {
  me: Me;
  onUpdate: (m: Me) => void;
}) {
  const [displayName, setDisplayName] = useState(me.display_name);
  const [username, setUsername] = useState(me.username);
  const [bio, setBio] = useState(me.bio ?? "");
  const [birthday, setBirthday] = useState(me.birthday ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const [avatarLoading, setAvatarLoading] = useState(false);

  const [checkingUsername, setChecking] = useState(false);
  const [usernameTaken, setTaken] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const checkTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (checkTimeout.current) clearTimeout(checkTimeout.current);
    };
  }, []);

  function handleUsernameChange(value: string) {
    setUsername(value);
    setTaken(false);
    setSuggestions([]);

    if (value === me.username) return;
    if (checkTimeout.current) clearTimeout(checkTimeout.current);
    if (!value.trim()) return;

    checkTimeout.current = setTimeout(async () => {
      setChecking(true);
      try {
        const res = await apiFetch(
          `/auth/check-username?username=${encodeURIComponent(value.trim())}`,
        );
        const data = await res.json().catch(() => ({}) as any);
        if (!data.available) {
          setTaken(true);
          setSuggestions(data.suggestions ?? []);
        }
      } finally {
        setChecking(false);
      }
    }, 500);
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setAvatarLoading(true);
    setError("");

    try {
      const form = new FormData();
      form.append("file", file);

      const res = await apiFetch("/me/avatar", {
        method: "POST",
        body: form,
      });

      if (!res.ok) throw new Error("Ошибка загрузки");
      onUpdate(normalizeApiPayload<Me>(await res.json()));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setAvatarLoading(false);
      e.target.value = "";
    }
  }

  async function handleSave() {
    if (usernameTaken) return;

    setSaving(true);
    setError("");
    setSaved(false);

    try {
      const res = await apiFetch("/me", {
        method: "PATCH",
        body: JSON.stringify({
          display_name: displayName.trim() || undefined,
          username: username !== me.username ? username.trim() : undefined,
          bio: bio.trim() || null,
          birthday: birthday || null,
        }),
      });

      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error((e as any).detail ?? "Ошибка");
      }

      onUpdate(normalizeApiPayload<Me>(await res.json()));
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setSaving(false);
    }
  }

  const initial = me.display_name[0]?.toUpperCase() ?? "?";

  return (
    <div className="p-6 overflow-y-auto h-full sidebar-scroll">
      <h2 className="font-display text-xl text-ink-900 mb-6 leading-tight">
        Профиль
      </h2>

      <div className="flex items-center gap-4 flex-wrap sm:flex-nowrap mb-7 pb-7 border-b border-white/35">
        <div className="relative shrink-0">
          <div
            className="settings-avatar-lg"
          >
            {me.avatar_url ? (
              <img
                src={me.avatar_url}
                alt=""
                className="w-full h-full object-cover"
              />
            ) : (
              initial
            )}
          </div>

          {avatarLoading && (
            <div className="absolute inset-0 rounded-full flex items-center justify-center bg-black/40 backdrop-blur-sm">
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            </div>
          )}
        </div>

        <div className="min-w-[180px]">
          <button
            onClick={() => fileRef.current?.click()}
            disabled={avatarLoading}
            className="ui-btn ui-btn-primary disabled:opacity-50"
            type="button"
          >
            Сменить фото
          </button>
          <p className="text-[11px] text-ink-400 mt-2 font-body">
            JPG, PNG, WebP · до 5 МБ
          </p>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleAvatarUpload}
        />
      </div>

      <div className="space-y-5">
        <Field id="profile-displayName" label="Имя" hint="Видно всем в семье">
          <input
            id="profile-displayName" value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="input-field"
            placeholder="Никита"
          />
        </Field>

        <Field id="profile-username" label="Логин" hint="Только для входа">
          <div className="relative">
            <input
              id="profile-username" value={username}
              onChange={(e) => handleUsernameChange(e.target.value)}
              className={`input-field pr-10 ${usernameTaken ? "!border-[color:var(--danger-border)]" : ""}`}
              placeholder="nikita_325"
            />
            {checkingUsername && (
              <div className="absolute right-3 top-1/2 -translate-y-1/2">
                <div className="w-4 h-4 border-2 border-warm-300 border-t-warm-500 rounded-full animate-spin" />
              </div>
            )}
            {!checkingUsername &&
              username &&
              !usernameTaken &&
              username !== me.username && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[color:var(--success-fg-bold)] text-sm font-bold">
                  ✓
                </span>
              )}
          </div>

          {usernameTaken && (
            <div className="mt-2">
              <p className="text-xs text-[color:var(--danger-fg-strong)] mb-1.5 font-body">
                Логин занят. Попробуйте другой логин
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setUsername(s);
                      setTaken(false);
                      setSuggestions([]);
                    }}
                    className="ui-chip ui-chip-action"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Field>

        <Field id="profile-bio" label="О себе" hint="до 300 символов">
          <textarea
            id="profile-bio" value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={300}
            rows={3}
            placeholder="Расскажите о себе…"
            className="input-field resize-none"
          />
          <p className="text-[11px] text-ink-300 text-right mt-1 font-body">
            {bio.length}/300
          </p>
        </Field>

        <Field id="profile-birthday" label="День рождения">
          <input
            type="date"
            id="profile-birthday" value={birthday}
            onChange={(e) => setBirthday(e.target.value)}
            max={new Date().toISOString().slice(0, 10)}
            min="1900-01-01"
            disabled={!!me.birthday}
            className="input-field disabled:opacity-60 disabled:cursor-not-allowed"
          />
          <p className="text-[11px] text-ink-300 mt-1 font-body">
            {me.birthday
              ? "Дату рождения изменить нельзя"
              : "Указывается один раз — потом изменить нельзя"}
          </p>
        </Field>
      </div>

      {error && (
        <p className="text-[color:var(--danger-fg-strong)] text-sm mt-4 font-body animate-fade-in">
          {error}
        </p>
      )}

      <div className="mt-6 flex items-center gap-3">
        <button
          onClick={handleSave}
          disabled={saving || usernameTaken || checkingUsername}
          className="ui-btn ui-btn-primary"
          type="button"
        >
          {saving ? (
            <span className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              Сохранение…
            </span>
          ) : (
            "Сохранить"
          )}
        </button>

        {saved && (
          <span className="text-sm text-[color:var(--success-fg-bold)] font-body animate-fade-in flex items-center gap-1.5">
            <Check className="w-4 h-4" strokeWidth={2.5} />
            Сохранено
          </span>
        )}
      </div>
    </div>
  );
}

function SecuritySection({ me, onUpdate }: Pick<Props, "me" | "onUpdate">) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const { error, setError, errorId, fieldProps } = useAuthError();

  async function handleSave() {
    if (!isValidPin(current)) return setError(PIN_ERROR, "current");
    if (!isValidPin(next)) return setError(PIN_ERROR, "next");
    if (next !== confirm) return setError("PIN-коды не совпадают", "confirm");

    setSaving(true);
    setError("");
    setSaved(false);

    try {
      const res = await apiFetch("/me/pin", {
        method: "PATCH",
        body: JSON.stringify({ current_pin: current, new_pin: next }),
      });

      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        throw new Error((e as any).detail ?? "Ошибка");
      }

      setSaved(true);
      setCurrent("");
      setNext("");
      setConfirm("");
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setSaving(false);
    }
  }

  const fields = [
    { id: "current", label: "Текущий PIN", value: current, set: setCurrent },
    { id: "next", label: "Новый PIN", value: next, set: setNext },
    { id: "confirm", label: "Повторить PIN", value: confirm, set: setConfirm },
  ] as const;

  return (
    <div className="p-6 overflow-y-auto h-full sidebar-scroll">
      <h2 className="font-display text-xl text-ink-900 mb-2 leading-tight">
        Безопасность
      </h2>
      <p className="text-sm text-ink-400 font-body mb-6">
        Смена PIN-кода для входа
      </p>

      <form onSubmit={(event) => { event.preventDefault(); void handleSave(); }} onInput={() => error && setError("")}>
        <div className="space-y-4 max-w-xs">
          {fields.map(({ id, label, value, set }) => (
            <PinInput key={id} {...fieldProps(id)} label={label} value={value}
              onChange={set} current={id === "current"} />
          ))}
        </div>

        {error && (
          <p role="alert" id={errorId} className="text-[color:var(--danger-fg-strong)] text-sm mt-4 font-body">
            {error}
          </p>
        )}

        <div className="mt-6 flex items-center gap-3">
          <button disabled={saving} className="ui-btn ui-btn-primary" type="submit">
            {saving ? (
              <span className="flex items-center gap-2">
                <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Смена…
              </span>
            ) : (
              "Сменить PIN"
            )}
          </button>

          {saved && (
            <span className="text-sm text-[color:var(--success-fg-bold)] font-body animate-fade-in flex items-center gap-1.5">
              <Check className="w-4 h-4" strokeWidth={2.5} />
              PIN изменён
            </span>
          )}
        </div>
      </form>

      <TwoFactorSettings
        enabled={me.two_factor_enabled ?? false}
        onChange={(enabled) => onUpdate({ ...me, two_factor_enabled: enabled })}
      />
    </div>
  );
}

function AppearanceSection() {
  return (
    <div className="p-6 overflow-y-auto h-full sidebar-scroll">
      <ThemeSelector />
    </div>
  );
}

function AdvancedSection() {
  const { mode, isExpert, setMode } = useUserMode();
  const [saving, setSaving] = useState(false);

  async function toggle(next: UiMode) {
    if (next === mode || saving) return;
    setSaving(true);
    try {
      await setMode(next);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="p-6 overflow-y-auto h-full sidebar-scroll">
      <div className="max-w-[680px] space-y-6">
        <header>
          <h3 className="font-display text-xl text-ink-900">
            Режим интерфейса
          </h3>
          <p className="text-sm text-ink-500 font-body mt-1.5 leading-relaxed">
            В обычном режиме скрыты гик-настройки, чтобы интерфейс оставался
            простым. Включите продвинутый режим, чтобы получить доступ к ролям,
            журналам аудита, интеграциям и другим возможностям. В любой момент
            можно вернуться обратно.
          </p>
        </header>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <ModeCard
            title="Обычный"
            description="Минимум настроек. Подходит для семьи из нескольких человек, которой не нужны роли и тонкая модерация."
            active={mode === "simple"}
            onClick={() => void toggle("simple")}
            saving={saving}
            items={[
              "Только базовые настройки",
              "Простая модель прав (владелец / участник)",
              "Без debug-инструментов",
            ]}
          />
          <ModeCard
            title="Продвинутый"
            badge="БЕТА"
            description="Полный контроль над семейным пространством. Появятся новые вкладки в настройках семьи."
            active={mode === "advanced"}
            onClick={() => void toggle("advanced")}
            saving={saving}
            items={[
              "Роли и кастомные права на канал/чат",
              "Журнал аудита и модерация",
              "Интеграции и webhook'и (скоро)",
            ]}
          />
          <ModeCard
            title="Эксперт"
            badge="GEEK"
            description="Всё из «Продвинутого» плюс диагностические инструменты для разработчиков и гиков."
            active={mode === "expert"}
            onClick={() => void toggle("expert")}
            saving={saving}
            items={[
              "Кнопки «копировать UUID» у объектов",
              "Raw target_id и action в журнале",
              "Debug-панель WebSocket в чате",
              "Быстрый экспорт семьи и чата в JSON",
            ]}
          />
        </div>

        <p className="text-xs text-ink-400 font-body">
          Настройка сохраняется в вашем аккаунте и работает во всех браузерах.
        </p>

        {isExpert && <ExpertTools />}
      </div>
    </div>
  );
}

function ExpertTools() {
  const { notify } = useConfirm();
  const [exporting, setExporting] = useState(false);

  async function handleExportFamily() {
    if (exporting) return;
    let familyId: string | null = null;
    try {
      familyId = window.localStorage.getItem("familyId");
    } catch {}
    if (!familyId) {
      void notify({ title: "Активная семья не выбрана", tone: "danger" });
      return;
    }

    setExporting(true);
    try {
      const family = await getFamily(familyId);
      const payload = {
        family: {
          id: family.id,
          name: family.name,
          created_at: family.created_at,
        },
        members: family.members.map((m) => ({
          user_id: m.user_id,
          username: m.username,
          display_name: m.display_name,
          role: m.role,
          joined_at: m.joined_at,
          birthday: m.birthday,
        })),
        exported_at: new Date().toISOString(),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safe =
        family.name
          .trim()
          .replace(/[^\p{L}\p{N}]+/gu, "-")
          .replace(/^-+|-+$/g, "")
          .toLowerCase() || "family";
      a.href = url;
      a.download = `lentik-${safe}-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      void notify({
        title: "Не удалось экспортировать семью",
        description: e instanceof Error ? e.message : undefined,
        tone: "danger",
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="rounded-2xl border border-[color:var(--border-glass)] bg-[color:var(--bg-surface-subtle)] p-4">
      <div className="flex items-center gap-2 mb-2">
        <span className="w-7 h-7 rounded-lg grid place-items-center bg-ink-900 text-[color:var(--text-on-dark)] shrink-0">
          <Terminal className="w-3.5 h-3.5" strokeWidth={2.2} />
        </span>
        <h4 className="font-display text-base text-ink-900">Инструменты эксперта</h4>
      </div>
      <p className="text-xs text-ink-500 font-body mb-3 leading-relaxed">
        Быстрый доступ к диагностике. Экспорт семьи дублирует кнопку из «Опасной
        зоны» настроек семьи.
      </p>
      <button
        type="button"
        onClick={() => void handleExportFamily()}
        disabled={exporting}
        className="ui-btn ui-btn-subtle inline-flex items-center gap-1.5"
      >
        {exporting ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2.2} />
        ) : (
          <Download className="w-3.5 h-3.5" strokeWidth={2.2} />
        )}
        Экспорт семьи (JSON)
      </button>
    </section>
  );
}

function ModeCard({
  title,
  description,
  active,
  onClick,
  saving,
  items,
  badge,
}: {
  title: string;
  description: string;
  active: boolean;
  onClick: () => void;
  saving: boolean;
  items: string[];
  badge?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={saving}
      className={`relative text-left rounded-2xl border p-4 transition group ${
        active
          ? "border-warm-400 bg-warm-50/60 shadow-sm"
          : "border-[color:var(--border-glass)] bg-[color:var(--bg-surface-subtle)] hover:border-[color:var(--border-glass-strong)]"
      } ${saving ? "opacity-60 cursor-not-allowed" : "cursor-pointer"}`}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <span className="font-display text-lg text-ink-900">{title}</span>
          {badge && (
            <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-warm-100 text-warm-700 font-semibold">
              {badge}
            </span>
          )}
        </div>
        <span
          className={`w-5 h-5 rounded-full grid place-items-center transition ${
            active
              ? "bg-warm-500 text-white"
              : "border border-[color:var(--border-glass-strong)] bg-white"
          }`}
          aria-hidden
        >
          {active && <Check className="w-3 h-3" strokeWidth={3} />}
        </span>
      </div>
      <p className="text-sm text-ink-600 font-body leading-relaxed">
        {description}
      </p>
      <ul className="mt-3 space-y-1">
        {items.map((it) => (
          <li
            key={it}
            className="text-xs text-ink-500 font-body flex items-start gap-1.5"
          >
            <span className="text-warm-400 mt-0.5">•</span>
            <span>{it}</span>
          </li>
        ))}
      </ul>
    </button>
  );
}

export default function SettingsModal({ me, onClose, onUpdate }: Props) {
  const [category, setCategory] = useState<Category>("profile");
  const [mounted, setMounted] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mounted, onClose]);

  if (!mounted) return null;

  const content = (
    <div
      ref={overlayRef}
      className="settings-modal-overlay"
      onClick={(e) => e.target === overlayRef.current && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label="Настройки"
    >
      <div ref={focusDialog} className="settings-modal-panel">
        <header className="settings-modal-head">
          <div className="min-w-0">
            <p className="font-display text-lg text-ink-900 leading-tight">
              Настройки
            </p>
            <p className="text-sm text-ink-400 font-body mt-0.5">
              Семейный профиль
            </p>
          </div>

          <button
            onClick={onClose}
            className="ui-btn ui-btn-icon"
            type="button"
            aria-label="Закрыть"
            title="Закрыть"
          >
            <X className="w-4 h-4" strokeWidth={2.3} />
          </button>
        </header>

        <div className="settings-modal-body">
          <aside className="settings-modal-sidebar">
            <nav className="p-2.5 space-y-0.5 flex-1">
            {CATEGORIES.map(({ id, icon, label }) => {
              const active = category === id;
              const Icon = icon;
              return (
                <button
                  key={id}
                  onClick={() => setCategory(id)}
                  className={`settings-nav-item ${active ? "active" : ""}`}
                  type="button"
                >
                  <span
                    className={`settings-nav-icon ${active ? "active" : ""}`}
                    aria-hidden
                  >
                    <Icon className="w-4 h-4" strokeWidth={2.2} />
                  </span>
                  {label}
                </button>
              );
            })}
            </nav>

            <div className="p-4 flex items-center gap-3 border-t border-white/35">
              <div className="settings-avatar-sm" aria-hidden>
                {me.avatar_url ? (
                  <img
                    src={me.avatar_url}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  (me.display_name[0]?.toUpperCase() ?? "?")
                )}
              </div>

              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink-700 font-body truncate leading-tight">
                  {me.display_name}
                </p>
                <p className="text-[11px] text-ink-400 font-body">
                  @{me.username}
                </p>
              </div>
            </div>
          </aside>

          <main className="flex-1 overflow-hidden">
            {category === "profile" && (
              <ProfileSection me={me} onUpdate={onUpdate} />
            )}
            <div className={category === "security" ? "h-full" : "hidden"}>
              <SecuritySection me={me} onUpdate={onUpdate} />
            </div>
            {category === "appearance" && <AppearanceSection />}
            {category === "advanced" && <AdvancedSection />}
          </main>
        </div>

        <footer className="settings-modal-foot">
          <button
            onClick={onClose}
            className="ui-btn ui-btn-subtle"
            type="button"
          >
            Закрыть
          </button>
        </footer>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
