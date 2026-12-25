"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot as BotIcon,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  createBot,
  deleteBot,
  getBots,
  getChats,
  getPresets,
  regenerateBotToken,
  updatePreset,
  type Bot,
  type Chat,
  type Preset,
} from "@/lib/api";
import Modal from "@/components/Modal";
import { API_BASE } from "@/lib/api-base";
import { useConfirm } from "@/components/ConfirmDialog";
import { hasBit, PERM, usePermissions } from "@/lib/usePermissions";

function CopyButton({ value, label = "Скопировать" }: { value: string; label?: string }) {
  const { notify } = useConfirm();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timeout);
  }, [copied, value]);
  return (
    <button
      type="button"
      className="ui-btn ui-btn-subtle inline-flex items-center gap-1.5"
      aria-live="polite"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          setCopied(false);
          void notify({ title: "Не удалось скопировать", description: "Выделите токен и скопируйте вручную." });
        }
      }}
    >
      {copied ? <Check className="w-3.5 h-3.5" strokeWidth={2.4} /> : <Copy className="w-3.5 h-3.5" strokeWidth={2.2} />}
      {copied ? "Скопировано" : label}
    </button>
  );
}

export default function BotsView({ familyId }: { familyId: string }) {
  const { confirm, notify } = useConfirm();
  const { perms, loading: permsLoading } = usePermissions();
  const canManage =
    !!perms &&
    (perms.is_owner ||
      perms.is_administrator ||
      hasBit(perms.base, PERM.MANAGE_FAMILY));

  const [bots, setBots] = useState<Bot[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [presetKey, setPresetKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  // Сырой токен показывается один раз — после создания/перевыпуска. Ключ = bot id.
  const [freshToken, setFreshToken] = useState<{ botId: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const selected = useMemo(
    () => bots.find((b) => b.id === selectedId) ?? null,
    [bots, selectedId],
  );

  const load = useCallback(async () => {
    if (!canManage) {
      setLoading(false);
      return;
    }
    setLoadError("");
    setLoading(true);
    try {
      const [next, presetList, chatList] = await Promise.all([
        getBots(familyId),
        getPresets(familyId).catch(() => null),
        getChats(familyId).catch(() => null),
      ]);
      setBots(next);
      if (!presetList || !chatList) setLoadError("Не удалось загрузить готовых ботов или список чатов.");
      setPresets(presetList ?? []);
      setChats(chatList ?? []);
      setSelectedId((prev) => (prev && next.some((b) => b.id === prev) ? prev : next[0]?.id ?? null));
    } catch {
      setLoadError("Не удалось обновить список ботов.");
    } finally {
      setLoading(false);
    }
  }, [familyId, canManage]);

  const activePreset = useMemo(
    () => presets.find((p) => p.key === presetKey) ?? null,
    [presets, presetKey],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate() {
    const display_name = newName.trim();
    const username = newUsername.trim();
    if (!display_name || username.length < 2 || creating) return;
    setCreating(true);
    setCreateError("");
    try {
      const created = await createBot(familyId, {
        display_name,
        username,
        description: newDesc.trim() || null,
      });
      setBots((prev) => [...prev, created]);
      setSelectedId(created.id);
      setFreshToken({ botId: created.id, token: created.token });
      setCreateOpen(false);
      setNewName("");
      setNewUsername("");
      setNewDesc("");
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : "Не удалось создать бота");
    } finally {
      setCreating(false);
    }
  }

  async function handleRegenerate(bot: Bot) {
    const ok = await confirm({
      title: "Перевыпустить токен?",
      description: "Старый токен сразу перестанет работать — бота нужно будет переподключить с новым.",
      confirmLabel: "Перевыпустить",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const updated = await regenerateBotToken(familyId, bot.id);
      setBots((prev) => prev.map((b) => (b.id === bot.id ? updated : b)));
      setFreshToken({ botId: bot.id, token: updated.token });
    } catch (e) {
      void notify({ title: "Не удалось перевыпустить токен", description: e instanceof Error ? e.message : undefined, tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePreset(
    key: string,
    data: { enabled: boolean; target_chat_id: string | null; hour: number },
  ) {
    const updated = await updatePreset(familyId, key, data);
    setPresets((prev) => prev.map((p) => (p.key === key ? updated : p)));
    return updated;
  }

  async function handleDelete(bot: Bot) {
    const ok = await confirm({
      title: "Удалить бота?",
      description: `Бот @${bot.username} будет удалён, его токен перестанет работать. Прошлые сообщения останутся в чатах.`,
      confirmLabel: "Удалить",
      tone: "danger",
    });
    if (!ok) return;
    setBusy(true);
    try {
      await deleteBot(familyId, bot.id);
      const next = bots.filter((b) => b.id !== bot.id);
      setBots(next);
      setSelectedId((cur) => (cur === bot.id ? next[0]?.id ?? null : cur));
      if (freshToken?.botId === bot.id) setFreshToken(null);
    } catch (e) {
      void notify({ title: "Не удалось удалить бота", description: e instanceof Error ? e.message : undefined, tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  if (permsLoading) {
    return (
      <div className="h-full grid place-items-center">
        <Loader2 className="w-6 h-6 text-ink-300 animate-spin" strokeWidth={2.2} />
      </div>
    );
  }

  if (!canManage) {
    return (
      <div className="h-full grid place-items-center px-6 text-center">
        <div className="max-w-sm">
          <ShieldAlert className="w-9 h-9 text-ink-300 mx-auto mb-3" strokeWidth={1.8} />
          <p className="font-display text-lg text-ink-800">Доступ ограничен</p>
          <p className="text-sm text-ink-400 font-body mt-1.5">
            Создавать и настраивать ботов может владелец семьи или участник с правом «Настройки семьи».
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 flex flex-col md:flex-row overflow-auto [overflow-wrap:anywhere]">
      <aside
        className="relative w-full shrink-0 max-h-[45%] md:max-h-full overflow-auto md:w-[min(42%,18rem)] border-b md:border-b-0 md:border-r p-3 md:p-4"
        style={{ borderColor: "var(--border-warm-dim)", background: "var(--bg-surface-subtle)" }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] uppercase tracking-[0.14em] text-ink-400 font-body">Боты</p>
            <p className="text-sm text-ink-600 font-body mt-0.5">Автоматизация в семье</p>
          </div>
          <button
            type="button"
            className="ui-btn ui-btn-subtle !px-2.5 !py-1.5 inline-flex items-center gap-1.5 shrink-0"
            aria-label="Создать бота" disabled={loading}
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2.2} />
            <span className="hidden sm:inline">Создать</span>
          </button>
        </div>

        {loadError && (
          <div className="my-2 space-y-2 text-sm">
            <p role="alert">{loadError}</p>
            <button type="button" className="ui-btn ui-btn-subtle" onClick={() => void load()}>Повторить</button>
          </div>
        )}
        {presets.length > 0 && (
          <div className="mt-3 md:mt-4">
            <p className="text-[11px] uppercase tracking-[0.12em] text-ink-400 font-body flex items-center gap-1.5 mb-1.5">
              <Sparkles className="w-3.5 h-3.5" strokeWidth={2.2} /> Готовые боты
            </p>
            <div className="space-y-1.5">
              {presets.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  disabled={loading || !!loadError}
                  onClick={() => setPresetKey(p.key)}
                  className="w-full text-left rounded-xl border px-3 py-2.5 transition flex items-center gap-2.5 hover:bg-[var(--bg-surface-strong)]"
                  style={{ borderColor: "var(--border-glass)", background: "var(--bg-surface)" }}
                >
                  <span className="w-8 h-8 shrink-0 rounded-lg grid place-items-center text-base bg-[var(--bg-surface-subtle)]">
                    {p.emoji}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink-800 truncate">{p.title}</span>
                    <span className="block text-xs text-ink-400 font-body truncate">{p.description}</span>
                  </span>
                  <span
                    className="shrink-0 text-xs text-[color:var(--text-secondary)]"
                  >{p.enabled ? "Вкл." : "Выкл."}</span>
                </button>
              ))}
            </div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-ink-400 font-body mt-4 mb-1.5">
              Свои боты
            </p>
          </div>
        )}

        <div className="mt-3 md:mt-4 space-y-1.5 max-h-[220px] md:max-h-none overflow-y-auto sidebar-scroll pr-1">
          {loading && bots.length === 0 ? (
            <div role="status" className="text-sm text-ink-400 font-body px-1">Загрузка…</div>
          ) : (
            bots.map((bot) => {
              const active = bot.id === selectedId;
              return (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => setSelectedId(bot.id)}
                  className={`w-full text-left rounded-xl border px-3 py-2.5 transition flex items-center gap-2.5 ${
                    active ? "shadow-sm" : "hover:bg-[var(--bg-surface-strong)]"
                  }`}
                  style={{
                    borderColor: active ? "var(--accent-border)" : "var(--border-glass)",
                    background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                  }}
                >
                  <span className="w-8 h-8 shrink-0 rounded-lg grid place-items-center bg-[var(--accent-soft)] text-[color:var(--text-secondary)]">
                    <BotIcon className="w-4 h-4" strokeWidth={2.1} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-ink-800 truncate">{bot.display_name}</span>
                      <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-md border border-[color:var(--accent-border)] bg-[var(--accent-soft)] text-[color:var(--text-primary)]">
                        Бот
                      </span>
                    </span>
                    <span className="block text-xs text-ink-400 font-body truncate">@{bot.username}</span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className="flex-1 min-h-48 md:min-h-0 min-w-0 overflow-y-auto sidebar-scroll">
        {!selected && (loading || loadError) ? null : !selected ? (
          <div className="h-full grid place-items-center px-6 text-center">
            <div>
              <BotIcon className="w-9 h-9 text-ink-300 mx-auto mb-3" strokeWidth={1.7} />
              <p className="text-base font-semibold text-ink-800">Создайте первого бота</p>
              <p className="text-sm text-ink-400 font-body mt-1">Получите токен и подключите свою автоматизацию.</p>
              <button type="button" className="ui-btn ui-btn-primary mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm rounded-xl" onClick={() => setCreateOpen(true)}>
                <Plus className="w-4 h-4" strokeWidth={2.2} /> Создать бота
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-2xl mx-auto p-4 md:p-6 space-y-5">
            <header className="flex items-start gap-3">
              <span className="w-12 h-12 shrink-0 rounded-2xl grid place-items-center bg-[var(--accent-soft)] text-[color:var(--text-secondary)]">
                <BotIcon className="w-6 h-6" strokeWidth={2} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-xl text-ink-900 truncate">{selected.display_name}</h2>
                  <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-md border border-[color:var(--accent-border)] bg-[var(--accent-soft)] text-[color:var(--text-primary)]">
                    Бот
                  </span>
                </div>
                <p className="text-[13px] text-ink-400 font-body">@{selected.username}</p>
                {selected.description && (
                  <p className="text-sm text-ink-600 font-body mt-2 leading-relaxed">{selected.description}</p>
                )}
              </div>
            </header>

            {/* Токен */}
            <div className="rounded-2xl border p-4" style={{ borderColor: "var(--border-glass)", background: "var(--bg-surface)" }}>
              <div className="flex items-center gap-2 mb-2">
                <KeyRound className="w-4 h-4 text-ink-500" strokeWidth={2.1} />
                <p className="text-sm font-semibold text-ink-800 font-body">Токен доступа</p>
              </div>

              {freshToken?.botId === selected.id ? (
                <div
                  className="rounded-xl border p-3"
                  style={{ borderColor: "var(--accent-border)", background: "var(--accent-soft)" }}
                >
                  <p className="text-[12px] text-[color:var(--text-primary)] font-body mb-2">
                    Новый токен — сохраните его сейчас, повторно мы его не покажем.
                  </p>
                  <code className="block text-[12.5px] font-mono text-ink-900 break-all bg-[var(--bg-surface)] border border-[color:var(--border-glass)] rounded-lg px-3 py-2">
                    {freshToken.token}
                  </code>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <CopyButton value={freshToken.token} />
                    <button
                      type="button"
                      className="ui-btn ui-btn-subtle inline-flex items-center gap-1.5"
                      onClick={() => setFreshToken(null)}
                    >
                      <Check className="w-3.5 h-3.5" strokeWidth={2.3} /> Токен сохранён
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  <code className="flex-1 min-w-[180px] text-[12.5px] font-mono text-ink-500 bg-[var(--bg-surface-subtle)] border border-[color:var(--border-glass)] rounded-lg px-3 py-2">
                    {selected.token_prefix}••••••••••••
                  </code>
                  <button
                    type="button"
                    className="ui-btn ui-btn-subtle inline-flex items-center gap-1.5"
                    onClick={() => handleRegenerate(selected)}
                    disabled={busy}
                  >
                    <RefreshCw className="w-3.5 h-3.5" strokeWidth={2.2} /> Перевыпустить
                  </button>
                </div>
              )}
              <p className="text-[11px] text-ink-400 font-body mt-2">
                Токен виден один раз при создании или перевыпуске. Храните его в секрете — он действует от имени бота в семье.
              </p>
            </div>

            {/* Подключение */}
            <div className="rounded-2xl border p-4" style={{ borderColor: "var(--border-glass)", background: "var(--bg-surface)" }}>
              <p className="text-sm font-semibold text-ink-800 font-body mb-2">Подключение</p>
              <pre className="text-[12px] font-mono text-ink-600 bg-[var(--bg-surface-subtle)] border border-[color:var(--border-glass)] rounded-xl p-3 overflow-x-auto leading-relaxed">{`curl -X POST ${API_BASE}/bot/families/${familyId}/chats/{chat_id}/messages \\
  -H "Authorization: Bearer ${selected.token_prefix}…" \\
  -H "Content-Type: application/json" \\
  -d '{"text":"Доброе утро, семья!"}'`}</pre>
              <p className="text-[11px] text-ink-400 font-body mt-2">
                Боту нужно право «Отправлять сообщения» в чате — назначьте ему роль в разделе «Участники».
              </p>
            </div>

            <div className="flex justify-end border-t pt-4" style={{ borderColor: "var(--border-glass)" }}>
              <button
                type="button"
                className="ui-btn ui-btn-danger inline-flex items-center gap-1.5"
                onClick={() => handleDelete(selected)}
                disabled={busy}
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={2.2} /> Удалить бота
              </button>
            </div>
          </div>
        )}
      </section>

      {activePreset && (
        <PresetConfigModal
          preset={activePreset}
          chats={chats}
          onClose={() => setPresetKey(null)}
          onSave={handleSavePreset}
          notify={notify}
        />
      )}

      {createOpen && (
        <Modal title="Создать бота" busy={creating} onClose={() => setCreateOpen(false)}>
          <div className="space-y-3">
            <div>
              <label htmlFor="bot-name" className="text-sm font-semibold text-ink-700 mb-1.5 block">
                Имя
              </label>
              <input id="bot-name"
                data-autofocus
                className="input-field"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Например: Семейный помощник"
                maxLength={64}
              />
            </div>
            <div>
              <label htmlFor="bot-username" className="text-sm font-semibold text-ink-700 mb-1.5 block">
                Имя пользователя
              </label>
              <input id="bot-username"
                className="input-field"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value.replace(/\s+/g, ""))}
                placeholder="helper"
                maxLength={64}
              />
            </div>
            <div>
              <label htmlFor="bot-description" className="text-sm font-semibold text-ink-700 mb-1.5 block">
                Описание <span className="text-ink-300 normal-case font-normal">(необязательно)</span>
              </label>
              <textarea id="bot-description"
                className="input-field resize-none"
                rows={2}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Что делает бот"
                maxLength={500}
              />
            </div>
            {createError && <p role="alert" className="text-[color:var(--danger-fg-bold)] text-sm font-body">{createError}</p>}
          </div>
          <div className="flex flex-wrap gap-3 pt-5">
            <button
              type="button"
              className="flex-1 ui-btn ui-btn-primary py-2.5 text-sm rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-50"
              onClick={() => void handleCreate()}
              disabled={creating || !newName.trim() || newUsername.trim().length < 2}
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.2} /> : null}
              {creating ? "Создание…" : "Создать"}
            </button>
            <button
              type="button"
              className="flex-1 ui-btn ui-btn-subtle py-2.5"
              onClick={() => setCreateOpen(false)}
              disabled={creating}
            >
              Отмена
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function PresetConfigModal({
  preset,
  chats,
  onClose,
  onSave,
  notify,
}: {
  preset: Preset;
  chats: Chat[];
  onClose: () => void;
  onSave: (
    key: string,
    data: { enabled: boolean; target_chat_id: string | null; hour: number },
  ) => Promise<Preset>;
  notify: ReturnType<typeof useConfirm>["notify"];
}) {
  const [enabled, setEnabled] = useState(preset.enabled);
  const [targetChatId, setTargetChatId] = useState<string | null>(preset.target_chat_id);
  const [hour, setHour] = useState(preset.hour);
  const offset = Math.abs(preset.tz_offset_minutes);
  const zone = preset.tz_offset_minutes === 180
    ? "по Москве"
    : `UTC${preset.tz_offset_minutes < 0 ? "−" : "+"}${Math.floor(offset / 60)}:${String(offset % 60).padStart(2, "0")}`;
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (saving) return;
    if (enabled && !targetChatId) {
      void notify({ title: "Выберите чат", description: "Куда бот будет присылать сообщения.", tone: "danger" });
      return;
    }
    setSaving(true);
    try {
      await onSave(preset.key, { enabled, target_chat_id: targetChatId, hour });
      onClose();
    } catch (e) {
      void notify({ title: "Не удалось сохранить", description: e instanceof Error ? e.message : undefined, tone: "danger" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={preset.title} busy={saving} onClose={onClose}>
      <p className="mb-4 text-sm text-[color:var(--text-secondary)]">{preset.description}</p>
      <div className="space-y-4">
        {/* Вкл/выкл */}
        <label className="flex items-center justify-between gap-3 rounded-2xl border p-3.5 cursor-pointer"
          style={{ borderColor: "var(--border-glass)", background: "var(--bg-surface)" }}>
          <span>
            <span className="block text-sm font-semibold text-ink-800 font-body">Включить бота</span>
            <span className="block text-xs text-ink-400 font-body mt-0.5">Будет работать автоматически</span>
          </span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="w-5 h-5 accent-[color:var(--accent)]"
          />
        </label>
        {/* Целевой чат */}
        <div>
          <label htmlFor="bot-chat" className="text-sm font-semibold text-ink-700 mb-1.5 block">
            Чат для сообщений
          </label>
          <select id="bot-chat"
            className="input-field"
            value={targetChatId ?? ""}
            onChange={(e) => setTargetChatId(e.target.value || null)}
          >
            <option value="">— выберите чат —</option>
            {chats.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        {/* Час отправки */}
        <div>
          <label htmlFor="bot-hour" className="text-sm font-semibold text-ink-700 mb-1.5 block">
            Час отправки {zone} (0–23)
          </label>
          <input id="bot-hour"
            type="number"
            min={0}
            max={23}
            className="input-field"
            value={hour}
            onChange={(e) => setHour(Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
          />
          <p className="text-[11px] text-ink-400 font-body mt-1.5">
            Бот отправляет сообщения раз в день. Время отправки может немного отличаться.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3 pt-5">
        <button
          type="button"
          className="flex-1 ui-btn ui-btn-primary py-2.5 text-sm rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-50"
          onClick={() => void handleSave()}
          disabled={saving}
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.2} /> : null}
          {saving ? "Сохранение…" : "Сохранить"}
        </button>
        <button
          type="button"
          className="flex-1 ui-btn ui-btn-subtle py-2.5"
          onClick={onClose}
          disabled={saving}
        >
          Отмена
        </button>
      </div>
    </Modal>
  );
}
