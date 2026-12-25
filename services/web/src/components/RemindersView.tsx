"use client";

import Modal from "@/components/Modal";
import { useConfirm } from "@/components/ConfirmDialog";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlarmClock,
  CalendarClock,
  Check,
  Lock,
  Loader2,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  Users,
} from "lucide-react";
import {
  createReminder,
  deleteReminder,
  getReminders,
  toggleReminderDone,
  updateReminder,
  type Reminder,
  type ReminderRepeatRule,
} from "@/lib/api";
import { hasBit, PERM, usePermissions } from "@/lib/usePermissions";

const REPEAT_LABELS: Record<ReminderRepeatRule, string> = {
  none: "Не повторять",
  daily: "Каждый день",
  weekly: "Каждую неделю",
  monthly: "Каждый месяц",
};

const REPEAT_SHORT: Record<ReminderRepeatRule, string> = {
  none: "",
  daily: "каждый день",
  weekly: "каждую неделю",
  monthly: "каждый месяц",
};

type Filter = "upcoming" | "all" | "done";

const FILTER_LABELS: Record<Filter, string> = {
  upcoming: "Активные",
  all: "Все",
  done: "Готовые",
};

// ---------- helpers ----------

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function formatLocalDateTime(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (sameDay) return `Сегодня в ${time}`;
  if (isTomorrow) return `Завтра в ${time}`;
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} в ${time}`;
}

function isOverdue(iso: string, isDone: boolean) {
  if (isDone) return false;
  return new Date(iso).getTime() < Date.now();
}

function isToday(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function toLocalInputValue(d: Date): string {
  // datetime-local format: YYYY-MM-DDTHH:MM (in local TZ)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function localInputToIso(value: string): string {
  // datetime-local has no TZ; treat as local and emit ISO with offset
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const oh = pad2(Math.floor(Math.abs(offsetMin) / 60));
  const om = pad2(Math.abs(offsetMin) % 60);
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:00${sign}${oh}:${om}`
  );
}

function defaultRemindAt(): Date {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return d;
}

function byReminderTime(a: Reminder, b: Reminder) {
  return new Date(a.remind_at).getTime() - new Date(b.remind_at).getTime();
}

// ---------- card ----------

function ReminderCard({
  reminder,
  meId,
  canManageOthers,
  pending,
  onToggle,
  onEdit,
  onDelete,
}: {
  reminder: Reminder;
  meId: string;
  canManageOthers: boolean;
  pending: boolean;
  onToggle: (r: Reminder) => void;
  onEdit: (r: Reminder) => void;
  onDelete: (id: string) => void;
}) {
  const overdue = isOverdue(reminder.remind_at, reminder.is_done);
  const today = isToday(reminder.remind_at) && !reminder.is_done && !overdue;
  const isAuthor = reminder.author_id === meId;
  const canModify = isAuthor || (!reminder.is_personal && canManageOthers);
  const repeatShort = REPEAT_SHORT[reminder.repeat_rule];

  let leftBorder = "var(--border-warm-dim)";
  if (overdue) leftBorder = "var(--danger-fg-bold)";
  else if (today) leftBorder = "var(--accent)";
  else if (reminder.is_done) leftBorder = "var(--success-fg-bold)";

  return (
    <div
      className="rounded-2xl border p-4 [overflow-wrap:anywhere]"
      aria-busy={pending}
      style={{
        background: "var(--bg-surface)",
        borderColor: "var(--border-glass)",
        borderLeft: `4px solid ${leftBorder}`,
      }}
      data-testid={`reminder-card-${reminder.id}`}
    >
      <div className="flex items-start gap-3">
        {canModify && <button
          type="button"
          disabled={pending}
          onClick={() => onToggle(reminder)}
          className={`shrink-0 w-11 h-11 rounded-full grid place-items-center border-2 transition ${
            reminder.is_done
              ? "bg-[var(--success-solid)] border-[color:var(--success-solid)] text-white"
              : "border-ink-300 hover:border-ink-500"
          }`}
          aria-label={reminder.is_done ? "Снять отметку" : repeatShort ? "Перенести на следующий период" : "Отметить выполненным"}
          title={
            reminder.is_done
              ? "Снять отметку"
              : reminder.repeat_rule !== "none"
              ? "Перенести на следующий период"
              : "Отметить выполненным"
          }
        >
          {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : reminder.is_done && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
        </button>}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3
              className={`font-semibold text-ink-900 text-[0.97rem] leading-snug break-words min-w-0 grow basis-36 ${
                reminder.is_done ? "line-through text-ink-400" : ""
              }`}
            >
              {reminder.title}
            </h3>
            {canModify && (
              <div className="flex items-center gap-1 shrink-0 transition">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => onEdit(reminder)}
                  className="w-11 h-11 rounded-lg grid place-items-center text-ink-400 hover:text-ink-700 hover:bg-[var(--bg-surface-strong)] transition"
                  title="Редактировать"
                  data-testid={`reminder-edit-${reminder.id}`}
                >
                  <Pencil className="w-3.5 h-3.5" strokeWidth={2.2} />
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => onDelete(reminder.id)}
                  className="w-11 h-11 rounded-lg grid place-items-center text-ink-400 hover:text-[color:var(--danger-fg-strong)] hover:bg-[var(--danger-bg-soft)] transition"
                  title="Удалить"
                  data-testid={`reminder-delete-${reminder.id}`}
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={2.2} />
                </button>
              </div>
            )}
          </div>

          {reminder.notes && (
            <p className="mt-1.5 text-sm text-ink-600 font-body leading-relaxed whitespace-pre-wrap break-words line-clamp-3">
              {reminder.notes}
            </p>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-body">
            <span
              className={`inline-flex items-center gap-1 ${
                overdue ? "text-[color:var(--danger-fg-bold)] font-semibold" : "text-ink-500"
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" strokeWidth={2.2} />
              {overdue && "Просрочено · "}{formatLocalDateTime(reminder.remind_at)}
            </span>

            {repeatShort && (
              <span className="inline-flex items-center gap-1 text-ink-500">
                <Repeat className="w-3.5 h-3.5" strokeWidth={2.2} />
                {repeatShort}
              </span>
            )}

            {reminder.is_personal ? (
              <span className="inline-flex items-center gap-1 text-ink-400">
                <Lock className="w-3 h-3" strokeWidth={2.4} />
                личное
              </span>
            ) : reminder.author_name ? (
              <span className="inline-flex items-center gap-1 text-ink-400">
                <Users className="w-3 h-3" strokeWidth={2.4} />
                от {reminder.author_name}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- view ----------

type ModalMode = "create" | "edit";

export default function RemindersView({
  familyId,
  meId,
}: {
  familyId: string;
  meId: string;
}) {
  const { confirm, notify } = useConfirm();
  const { perms } = usePermissions();
  const canManageOthers =
    !!perms &&
    (perms.is_owner ||
      perms.is_administrator ||
      hasBit(perms.base, PERM.MANAGE_REMINDERS));
  const pending = useRef(new Set<string>());
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const loadId = useRef(0);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>("upcoming");

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<ModalMode>("create");
  const [editingId, setEditingId] = useState<string | null>(null);
  const canChangeVisibility = !editingId || reminders.find((r) => r.id === editingId)?.author_id === meId;
  const [formTitle, setFormTitle] = useState("");
  const [formNotes, setFormNotes] = useState("");
  const [formWhen, setFormWhen] = useState<string>(toLocalInputValue(defaultRemindAt()));
  const [formRepeat, setFormRepeat] = useState<ReminderRepeatRule>("none");
  const [formPersonal, setFormPersonal] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const load = useCallback(async () => {
    const requestId = ++loadId.current;
    setLoading(true);
    try {
      const data = await getReminders(familyId);
      if (requestId !== loadId.current) return;
      setReminders(data);
      setFailed(false);
    } catch {
      if (requestId === loadId.current) setFailed(true);
    } finally {
      if (requestId === loadId.current) setLoading(false);
    }
  }, [familyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const displayed = useMemo(() => {
    if (filter === "all") return reminders;
    if (filter === "done") return reminders.filter((r) => r.is_done);
    return reminders.filter((r) => !r.is_done);
  }, [reminders, filter]);

  function openCreate() {
    setModalMode("create");
    setEditingId(null);
    setFormTitle("");
    setFormNotes("");
    setFormWhen(toLocalInputValue(defaultRemindAt()));
    setFormRepeat("none");
    setFormPersonal(true);
    setFormError("");
    setModalOpen(true);
  }

  function openEdit(r: Reminder) {
    setModalMode("edit");
    setEditingId(r.id);
    setFormTitle(r.title);
    setFormNotes(r.notes ?? "");
    setFormWhen(toLocalInputValue(new Date(r.remind_at)));
    setFormRepeat(r.repeat_rule);
    setFormPersonal(r.is_personal);
    setFormError("");
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setEditingId(null);
  }

  async function handleSave() {
    if (!formTitle.trim()) {
      setFormError("Введите название напоминания");
      return;
    }
    if (!formWhen) {
      setFormError("Укажите дату и время");
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const isoWhen = localInputToIso(formWhen);
      if (modalMode === "create") {
        const created = await createReminder(familyId, {
          title: formTitle.trim(),
          notes: formNotes.trim() || null,
          remind_at: isoWhen,
          is_personal: formPersonal,
          repeat_rule: formRepeat,
        });
        setReminders((prev) => [...prev, created].sort(byReminderTime));
      } else if (editingId) {
        const updated = await updateReminder(editingId, {
          title: formTitle.trim(),
          notes: formNotes.trim() || null,
          remind_at: isoWhen,
          is_personal: formPersonal,
          repeat_rule: formRepeat,
        });
        setReminders((prev) =>
          prev.map((r) => (r.id === updated.id ? updated : r)).sort(byReminderTime),
        );
      }
      if (modalMode === "create" && filter === "done") setFilter("upcoming");
      closeModal();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Ошибка сохранения");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(r: Reminder) {
    if (!r.is_done && r.repeat_rule !== "none" && !await confirm({
      title: "Пропустить одно напоминание?",
      description: `«${r.title}» на ${formatLocalDateTime(r.remind_at)}. Остальные повторы сохранятся.`,
      confirmLabel: "Пропустить",
    })) return;
    if (pending.current.has(r.id)) return;
    pending.current.add(r.id);
    setPendingIds(new Set(pending.current));
    try {
      const { is_done, next_remind_at } = await toggleReminderDone(r.id);
      setReminders((prev) =>
        prev.map((item) => item.id === r.id
          ? { ...item, is_done, remind_at: next_remind_at ?? item.remind_at }
          : item
        ).sort(byReminderTime),
      );
      await load();
    } catch {
      void notify({ title: "Не удалось изменить напоминание", tone: "danger" });
    } finally {
      pending.current.delete(r.id);
      setPendingIds(new Set(pending.current));
    }
  }

  async function handleDelete(id: string) {
    const ok = await confirm({
      title: "Удалить напоминание?",
      description: reminders.find((item) => item.id === id)?.title,
      confirmLabel: "Удалить",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteReminder(id);
      setReminders((prev) => prev.filter((r) => r.id !== id));
    } catch {
      void notify({ title: "Не удалось удалить напоминание", tone: "danger" });
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="shrink-0 px-5 pt-5 pb-3 flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex items-center gap-1 p-1 rounded-xl border max-w-full flex-wrap"
          style={{ background: "var(--bg-surface-subtle)", borderColor: "var(--border-warm-dim)" }}
        >
          {(Object.keys(FILTER_LABELS) as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={`px-2.5 min-h-11 rounded-lg text-sm font-semibold font-body transition ${
                filter === f
                  ? "bg-[var(--bg-elevated)] text-ink-900 shadow-sm underline underline-offset-4"
                  : "text-ink-500 hover:text-ink-700"
              }`}
              data-testid={`reminders-tab-${f}`}
            >
              {FILTER_LABELS[f]}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={openCreate}
          disabled={loading}
          className="ui-btn ui-btn-primary inline-flex items-center gap-1.5 shrink-0"
          data-testid="reminder-create-btn"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2.4} />
          Напомнить
        </button>
      </div>

      <div className="px-5 pb-5">
        {!loading && failed && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-[color:var(--danger-fg-bold)]">Не удалось загрузить все напоминания.</p>
            <button type="button" className="ui-btn ui-btn-subtle" onClick={() => void load()}>Повторить</button>
          </div>
        )}
        {loading && <div role="status" className={reminders.length ? "sr-only" : "text-sm text-ink-400 font-body py-6 text-center"}>Загрузка…</div>}
        {!loading && !failed && displayed.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
            <AlarmClock className="w-10 h-10 text-ink-300" strokeWidth={1.6} />
            <p className="text-ink-800 font-semibold font-display text-base">
              {filter === "done"
                ? "Нет выполненных напоминаний"
                : filter === "all"
                ? "Напоминаний пока нет"
                : "Активных напоминаний нет"}
            </p>
            <p className="text-ink-400 text-sm font-body">
              {filter === "done"
                ? "Здесь появятся выполненные пункты"
                : "Нажмите «Напомнить», чтобы выбрать дату и время"}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 mt-1">
            {displayed.map((r) => (
              <ReminderCard
                key={r.id}
                reminder={r}
                pending={pendingIds.has(r.id)}
                meId={meId}
                canManageOthers={canManageOthers}
                onToggle={handleToggle}
                onEdit={openEdit}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}
      </div>

      {modalOpen && (
        <Modal
          size="lg"
          title={modalMode === "create" ? "Новое напоминание" : "Редактировать напоминание"}
          busy={saving} onClose={closeModal}
          footer={
            <>
              {formError && (
                <p role="alert" className="w-full text-sm text-[color:var(--danger-fg-strong)]" data-testid="reminder-form-error">
                  {formError}
                </p>
              )}
              <button type="button" className="ui-btn ui-btn-subtle" onClick={closeModal} disabled={saving}>
                Отмена
              </button>
              <button
                type="submit"
                form="reminder-form"
                className="ui-btn ui-btn-primary"
                disabled={saving}
                data-testid="reminder-form-save"
              >
                {saving ? "Сохраняем…" : modalMode === "create" ? "Создать" : "Сохранить"}
              </button>
            </>
          }
        >
          <form
            id="reminder-form"
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!saving) void handleSave();
            }}
          >
            <label className="block text-sm font-semibold" htmlFor="reminder-title">Что напомнить</label>
            <input
              id="reminder-title"
              required
              className="glass-input w-full min-w-0"
              placeholder="Например, позвонить маме"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              maxLength={200}
              data-autofocus
              data-testid="reminder-form-title"
            />

            <label className="block text-sm font-semibold" htmlFor="reminder-content">Заметка (необязательно)</label>
            <textarea
              id="reminder-content"
              className="glass-input w-full min-w-0 min-h-[88px] resize-none"
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
              maxLength={2000}
              data-testid="reminder-form-notes"
            />

            <div>
              <label htmlFor="reminder-when" className="block text-sm font-semibold mb-1">
                Дата и время
              </label>
              <input
                type="datetime-local"
                id="reminder-when"
                required
                className="glass-input w-full min-w-0"
                value={formWhen}
                onChange={(e) => setFormWhen(e.target.value)}
                data-testid="reminder-form-when"
              />
            </div>

            <div>
              <p className="text-sm font-semibold mb-1">Повторение</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Повторение">
                {(Object.keys(REPEAT_LABELS) as ReminderRepeatRule[]).map((rule) => (
                  <button
                    key={rule}
                    type="button"
                    aria-pressed={formRepeat === rule}
                    onClick={() => setFormRepeat(rule)}
                    className={`px-3 min-h-11 rounded-lg text-sm font-semibold font-body border transition ${
                      formRepeat === rule
                        ? "bg-[var(--accent)] text-[color:var(--text-on-dark)] border-[color:var(--accent)] underline"
                        : "bg-[var(--bg-surface)] text-ink-700 border-ink-200 hover:border-ink-400"
                    }`}
                  >
                    {REPEAT_LABELS[rule]}
                  </button>
                ))}
              </div>
            </div>

            {canChangeVisibility && <fieldset>
              <legend className="text-sm font-semibold">Кому видно</legend>
              <div className="flex flex-wrap gap-x-4">
                {[true, false].map((personal) => (
                  <label className="flex items-center gap-2 min-h-11 cursor-pointer" key={String(personal)}>
                    <input
                      type="radio"
                      name="visibility"
                      checked={formPersonal === personal}
                      onChange={() => setFormPersonal(personal)}
                      className="h-5 w-5 accent-ink-900"
                    />
                    {personal ? "Только мне" : "Всей семье"}
                  </label>
                ))}
              </div>
            </fieldset>}
          </form>
        </Modal>
      )}
    </div>
  );
}
