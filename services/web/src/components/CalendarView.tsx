"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  CalendarRange,
  Cake,
  ChevronLeft,
  ChevronRight,
  PencilLine,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  getLocalCalendarEvents,
  createCalendarEvent,
  deleteCalendarEvent,
  updateCalendarEvent,
  type CalendarEvent,
  type CalendarEventCreate,
  type FamilyMember,
} from "@/lib/api";
import { useConfirm } from "@/components/ConfirmDialog";
import Modal from "@/components/Modal";
import { hasBit, PERM, usePermissions } from "@/lib/usePermissions";

const MONTHS = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];
const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const COLOR_LABELS: { value: CalendarEvent["color"]; label: string }[] = [
  { value: "blue", label: "Синий" },
  { value: "green", label: "Зелёный" },
  { value: "red", label: "Красный" },
  { value: "yellow", label: "Жёлтый" },
  { value: "purple", label: "Фиолетовый" },
  { value: "orange", label: "Оранжевый" },
];

const REMINDER_PRESETS: { value: number | null; label: string }[] = [
  { value: null, label: "Нет" },
  { value: 10, label: "За 10 минут" },
  { value: 30, label: "За 30 минут" },
  { value: 60, label: "За 1 час" },
  { value: 1440, label: "За 1 день" },
];

const REMINDER_UNITS: { value: "minutes" | "hours" | "days"; label: string; multiplier: number; max: number }[] = [
  { value: "minutes", label: "мин", multiplier: 1, max: 60 * 24 * 30 },
  { value: "hours", label: "ч", multiplier: 60, max: 24 * 30 },
  { value: "days", label: "дн", multiplier: 1440, max: 30 },
];

const MAX_REMINDER_MINUTES = 60 * 24 * 30;

function splitReminderToUnits(minutes: number): {
  amount: number;
  unit: "minutes" | "hours" | "days";
} {
  if (minutes > 0 && minutes % 1440 === 0) {
    return { amount: minutes / 1440, unit: "days" };
  }
  if (minutes > 0 && minutes % 60 === 0) {
    return { amount: minutes / 60, unit: "hours" };
  }
  return { amount: Math.max(1, minutes), unit: "minutes" };
}

function formatReminderLabel(minutes: number | null | undefined): string {
  if (!minutes) return "Нет";
  const preset = REMINDER_PRESETS.find((item) => item.value === minutes);
  if (preset) return preset.label;
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return `За ${days} дн.`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `За ${hours} ч`;
  }
  return `За ${minutes} мин`;
}

function getDaysInMonth(y: number, m: number) {
  return new Date(y, m + 1, 0).getDate();
}
function getFirstDayOfMonth(y: number, m: number) {
  const d = new Date(y, m, 1).getDay();
  return d === 0 ? 6 : d - 1;
}
function isSameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("ru", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
function formatDT(iso: string) {
  return new Date(iso).toLocaleString("ru", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type BirthdayEvent = { day: number; month: number; display_name: string };

function birthdayEventsForMonth(
  members: FamilyMember[],
  month: number,
): BirthdayEvent[] {
  return members
    .filter((m) => m.birthday)
    .map((m) => {
      const d = new Date(m.birthday!);
      return {
        day: d.getUTCDate(),
        month: d.getUTCMonth(),
        display_name: m.display_name,
      };
    })
    .filter((b) => b.month === month);
}

function EventModal({
  initial,
  onSave,
  onClose,
}: {
  initial?: { date: Date; event?: CalendarEvent };
  onSave: (data: CalendarEventCreate, id?: string) => Promise<void>;
  onClose: () => void;
}) {
  const editing = initial?.event;

  const [title, setTitle] = useState(editing?.title ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [color, setColor] = useState<CalendarEvent["color"]>(
    editing?.color ?? "blue",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const defaultDate = initial?.date ?? new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const defaultDateStr = `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(defaultDate.getDate())}`;

  const toInputValue = (iso: string | null | undefined, fallback: string) => {
    if (!iso) return `${fallback}T12:00`;
    const d = new Date(iso);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const [startsAt, setStartsAt] = useState(
    toInputValue(editing?.starts_at, defaultDateStr),
  );
  const [endsAt, setEndsAt] = useState(
    toInputValue(editing?.ends_at, defaultDateStr),
  );
  const [hasEnd, setHasEnd] = useState(!!editing?.ends_at);
  const [reminderMinutes, setReminderMinutes] = useState<number | null>(
    editing?.reminder_minutes ?? null,
  );
  const isPresetReminder =
    reminderMinutes === null ||
    REMINDER_PRESETS.some((option) => option.value === reminderMinutes);
  const initialCustomSplit = splitReminderToUnits(reminderMinutes ?? 15);
  const [customMode, setCustomMode] = useState(!isPresetReminder);
  const [customAmount, setCustomAmount] = useState<number>(initialCustomSplit.amount);
  const [customUnit, setCustomUnit] = useState<"minutes" | "hours" | "days">(
    initialCustomSplit.unit,
  );

  function recomputeCustomMinutes(amount: number, unit: "minutes" | "hours" | "days") {
    const def = REMINDER_UNITS.find((u) => u.value === unit);
    if (!def) return;
    const safeAmount = Math.min(def.max, Math.max(1, Math.round(amount || 0)));
    setCustomAmount(safeAmount);
    setReminderMinutes(safeAmount * def.multiplier);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!title.trim()) return setError("Введите название");
    if (hasEnd && endsAt <= startsAt) return setError("Конец события должен быть позже начала");

    setSaving(true);
    setError("");
    try {
      await onSave(
        {
          title: title.trim(),
          description: description.trim() || null,
          starts_at: new Date(startsAt).toISOString(),
          ends_at: hasEnd ? new Date(endsAt).toISOString() : null,
          color,
          reminder_minutes: reminderMinutes,
        },
        editing?.id,
      );
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={editing ? "Редактировать событие" : "Новое событие"}
      size="lg"
      busy={saving} onClose={onClose}
      footer={
        <>
          {error && <p role="alert" className="w-full text-sm text-[color:var(--danger-fg-strong)]">{error}</p>}
          <button type="button" className="ui-btn ui-btn-subtle" onClick={onClose} disabled={saving}>
            Отмена
          </button>
          <button type="submit" form="event-form" disabled={saving} className="ui-btn ui-btn-primary">
            {saving ? "Сохранение…" : editing ? "Сохранить" : "Создать"}
          </button>
        </>
      }
    >
      <form id="event-form" onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="event-title" className="text-sm font-semibold text-ink-700 mb-1.5 block">
            Название
          </label>
          <input
            id="event-title"
            maxLength={200}
            required
            data-autofocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="День рождения, встреча…"
            className="input-field"
          />
        </div>

        <div>
          <label htmlFor="event-description" className="text-sm font-semibold text-ink-700 mb-1.5 block">
            Описание{" "}
            <span className="text-ink-600 font-normal">
              (необязательно)
            </span>
          </label>
          <textarea
            id="event-description"
            maxLength={1000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="Подробности…"
            className="input-field resize-none"
          />
        </div>

        <div>
          <label htmlFor="event-starts" className="text-sm font-semibold text-ink-700 mb-1.5 block">
            Начало
          </label>
          <input
            type="datetime-local"
            id="event-starts"
            required
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
            className="input-field"
          />
        </div>

        <div>
          <label className="flex items-center gap-2 cursor-pointer min-h-11 mb-1.5">
            <input
              type="checkbox"
              checked={hasEnd}
              onChange={(e) => setHasEnd(e.target.checked)}
              className="accent-ink-900 w-5 h-5 rounded"
            />
            <span className="text-sm font-semibold text-ink-700">
              Указать конец события
            </span>
          </label>
          {hasEnd && (
            <input
              type="datetime-local"
              aria-label="Конец события"
              required
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
              className="input-field"
            />
          )}
        </div>

        <div>
          <p className="text-sm font-semibold text-ink-700 mb-2">
            Цвет — {COLOR_LABELS.find((item) => item.value === color)?.label}
          </p>
          <div className="flex gap-2.5 flex-wrap">
            {COLOR_LABELS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                onClick={() => setColor(value)}
                title={label}
                aria-label={label}
                aria-pressed={color === value}
                data-event-color={value}
                className={`cal-color w-11 h-11 rounded-full transition-opacity
                  ${
                    color === value
                      ? "ring-2 ring-offset-2 ring-ink-900 shadow-sm"
                      : "hover:opacity-90"
                  }`}
              />
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="event-reminder" className="text-sm font-semibold text-ink-700 mb-1.5 block">
            Напоминание
          </label>
          <select id="event-reminder" className="input-field"
            value={
              customMode
                ? "custom"
                : reminderMinutes === null
                  ? ""
                  : String(reminderMinutes)
            }
            onChange={(event) => {
              const raw = event.target.value;
              if (raw === "custom") {
                setCustomMode(true);
                const split = splitReminderToUnits(reminderMinutes ?? 15);
                setCustomAmount(split.amount);
                setCustomUnit(split.unit);
                recomputeCustomMinutes(split.amount, split.unit);
              } else {
                setCustomMode(false);
                setReminderMinutes(raw ? Number(raw) : null);
              }
            }}
          >
            {REMINDER_PRESETS.map((option) => (
              <option key={option.label} value={option.value ?? ""}>{option.label}</option>
            ))}
            <option value="custom">Своё значение…</option>
          </select>
          {customMode && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={1}
                max={
                  REMINDER_UNITS.find((u) => u.value === customUnit)?.max ?? 60
                }
                step={1}
                value={customAmount}
                onChange={(event) => {
                  const next = Number.parseInt(event.target.value, 10);
                  if (Number.isNaN(next)) return;
                  recomputeCustomMinutes(next, customUnit);
                }}
                className="input-field !w-24"
                aria-label="Количество"
              />
              <select
                className="input-field flex-1 min-w-24"
                aria-label="Единица времени"
                value={customUnit}
                onChange={(event) => {
                  const nextUnit = event.target.value as typeof customUnit;
                  setCustomUnit(nextUnit);
                  recomputeCustomMinutes(customAmount, nextUnit);
                }}
              >
                <option value="minutes">минут</option>
                <option value="hours">часов</option>
                <option value="days">дней</option>
              </select>
              <p className="text-sm text-ink-600">
                до начала
              </p>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}

function DayPanel({
  date,
  events,
  birthdays,
  meId,
  canManageOthers,
  onEdit,
  onDelete,
  onAdd,
  onClose,
}: {
  date: Date;
  events: CalendarEvent[];
  birthdays: BirthdayEvent[];
  meId: string;
  canManageOthers?: boolean;
  onEdit: (e: CalendarEvent) => void;
  onDelete: (id: string) => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  const { confirm, notify } = useConfirm();
  const [deleting, setDeleting] = useState<string | null>(null);
  const isToday = isSameDay(date, new Date());

  const dateLabel = date.toLocaleDateString("ru", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="flex flex-col min-h-0 h-full glass-surface glossy cal-event-panel relative">
      <div
        className="cal-day-panel-head px-5 py-4 flex items-start justify-between shrink-0"
      >
        <div>
          <p
            className={`font-display text-2xl leading-none ${isToday ? "text-[color:var(--text-primary)]" : "text-ink-900"}`}
          >
            {date.getDate()}
          </p>
          <p className="text-sm text-ink-400 font-body capitalize mt-0.5">
            {dateLabel.replace(/^\d+\s/, "")}
          </p>
          {isToday && (
            <p className="text-[11px] text-[color:var(--text-secondary)] font-body font-medium mt-0.5">
              Сегодня
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={onAdd}
            className="ui-btn ui-btn-icon cal-daypanel-add"
            title="Добавить"
            aria-label="Добавить событие"
          >
            <Plus className="w-[14px] h-[14px]" strokeWidth={2.3} />
          </button>

          <button
            onClick={onClose}
            className="ui-btn ui-btn-icon cal-daypanel-close text-xl leading-none"
            aria-label="Закрыть"
            title="Закрыть"
          >
            <X className="w-[14px] h-[14px]" strokeWidth={2.3} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
        {birthdays.map((b, i) => (
          <div
            key={`bday-${i}`}
            className="cal-birthday-card flex items-center gap-3 p-3 rounded-2xl"
          >
            <Cake className="w-5 h-5 shrink-0 text-[color:var(--text-primary)]" strokeWidth={2.1} />
            <div>
              <p className="text-sm font-semibold text-ink-900 font-body">
                {b.display_name}
              </p>
              <p className="text-xs text-[color:var(--text-primary)] font-body">День рождения</p>
            </div>
          </div>
        ))}

        {events.length === 0 && birthdays.length === 0 && (
          <div className="text-center py-8">
            <CalendarDays className="w-8 h-8 mx-auto mb-2 text-ink-300" strokeWidth={1.9} />
            <p className="text-ink-400 text-sm font-body">Нет событий</p>
            <button
              onClick={onAdd}
              className="mt-3 text-sm text-[color:var(--text-primary)] hover:underline font-body"
            >
              Добавить событие
            </button>
          </div>
        )}

        {events.map((ev) => {
          const canEdit = ev.created_by === meId || !!canManageOthers;

          return (
            <div
              key={ev.id} data-event-color={ev.color}
              className="cal-event-card rounded-2xl p-4 glossy"
            >
              <div className="flex flex-wrap items-start gap-2.5">
                <div
                  className="w-2.5 h-2.5 rounded-full shrink-0 mt-1 cal-color"
                />
                <div className="flex-1 basis-32 min-w-0">
                  <p className="text-sm font-semibold text-ink-900 font-body">
                    {ev.title}
                  </p>
                  {ev.description && (
                    <p className="text-xs text-ink-500 font-body mt-1 leading-relaxed">
                      {ev.description}
                    </p>
                  )}
                  <p className="text-xs text-ink-400 font-body mt-2">
                    {formatTime(ev.starts_at)}
                    {ev.ends_at && ` — ${formatTime(ev.ends_at)}`}
                    {ev.creator_name && ` · ${ev.creator_name}`}
                  </p>
                  {ev.reminder_minutes !== null && (
                    <p className="text-[11px] text-ink-400 font-body mt-1">
                      Напоминание: {formatReminderLabel(ev.reminder_minutes)}
                    </p>
                  )}
                </div>

                {canEdit && (
                  <div className="flex gap-1 shrink-0 ml-auto">
                    <button
                      onClick={() => onEdit(ev)}
                      className="ui-btn ui-btn-icon"
                      aria-label="Редактировать"
                      title="Редактировать"
                    >
                      <PencilLine className="w-3.5 h-3.5" strokeWidth={2.2} />
                    </button>

                    <button
                      onClick={async () => {
                        const ok = await confirm({
                          title: "Удалить событие?",
                          confirmLabel: "Удалить",
                          tone: "danger",
                        });
                        if (!ok) return;
                        setDeleting(ev.id);
                        try {
                          await onDelete(ev.id);
                        } catch {
                          void notify({ title: "Не удалось удалить событие", description: "Проверьте соединение и права доступа.", tone: "danger" });
                        } finally {
                          setDeleting(null);
                        }
                      }}
                      disabled={deleting === ev.id}
                      className="ui-btn ui-btn-icon ui-btn-danger"
                      aria-label="Удалить"
                      title="Удалить"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={2.1} />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function CalendarView({
  familyId,
  meId,
  members = [],
}: {
  familyId: string;
  meId: string;
  members?: FamilyMember[];
}) {
  const { perms } = usePermissions();
  const canManageOthers =
    !!perms &&
    (perms.is_owner ||
      perms.is_administrator ||
      hasBit(perms.base, PERM.MANAGE_CALENDAR));
  const today = useMemo(() => new Date(), []);
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1023px)");
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [modal, setModal] = useState<{
    date: Date;
    event?: CalendarEvent;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    setEvents([]);
    getLocalCalendarEvents(familyId, year, month, controller.signal)
      .then(data => { if (!controller.signal.aborted) setEvents(data); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [familyId, year, month, attempt]);

  // При смене ширины экрана кнопка, открывшая редактор, может исчезнуть.
  const dayGrid = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !modal && !compact && document.activeElement === document.body) {
      dayGrid.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    wasEditing.current = Boolean(modal);
  }, [modal, compact]);

  function prevMonth() {
    if (month === 0) {
      setYear((y) => y - 1);
      setMonth(11);
    } else {
      setMonth((m) => m - 1);
    }
    setSelectedDay(null);
  }

  function nextMonth() {
    if (month === 11) {
      setYear((y) => y + 1);
      setMonth(0);
    } else {
      setMonth((m) => m + 1);
    }
    setSelectedDay(null);
  }

  async function handleSave(data: CalendarEventCreate, id?: string) {
    if (id) {
      const updated = await updateCalendarEvent(familyId, id, data);
      setEvents((p) => p.map((e) => (e.id === id ? updated : e)));
    } else {
      const created = await createCalendarEvent(familyId, data);
      setEvents((p) => [...p, created]);
    }
    const savedDate = new Date(data.starts_at);
    setYear(savedDate.getFullYear());
    setMonth(savedDate.getMonth());
    setSelectedDay(savedDate);
  }

  async function handleDelete(id: string) {
    await deleteCalendarEvent(familyId, id);
    setEvents((p) => p.filter((e) => e.id !== id));
  }

  const daysInMonth = getDaysInMonth(year, month);
  const firstDay = getFirstDayOfMonth(year, month);
  const totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;

  const birthdays = useMemo(
    () => birthdayEventsForMonth(members, month),
    [members, month],
  );

  const eventsByDay = useMemo(() => {
    const map = new Map<number, CalendarEvent[]>();
    for (const ev of events) {
      const d = new Date(ev.starts_at);
      if (d.getFullYear() !== year || d.getMonth() !== month) continue;
      const day = d.getDate();
      const arr = map.get(day) ?? [];
      arr.push(ev);
      map.set(day, arr);
    }
    for (const [day, arr] of map.entries()) {
      arr.sort(
        (a, b) =>
          new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
      );
      map.set(day, arr);
    }
    return map;
  }, [events, year, month]);

  const birthdaysByDay = useMemo(() => {
    const map = new Map<number, BirthdayEvent[]>();
    for (const b of birthdays) {
      const arr = map.get(b.day) ?? [];
      arr.push(b);
      map.set(b.day, arr);
    }
    return map;
  }, [birthdays]);

  const upcomingEvents = useMemo(() => {
    return events
      .filter((ev) => new Date(ev.starts_at) >= today)
      .sort(
        (a, b) =>
          new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
      )
      .slice(0, 6);
  }, [events, today]);

  const dayPanelEvents = selectedDay
    ? (eventsByDay.get(selectedDay.getDate()) ?? [])
    : [];
  const dayPanelBirthdays = selectedDay
    ? (birthdaysByDay.get(selectedDay.getDate()) ?? [])
    : [];

  const glassButton = "ui-btn ui-btn-icon cal-nav-btn";

  return (
    <div className="calendar-layout flex h-full overflow-hidden">
      <div className="flex flex-col flex-1 min-w-0">
        <header className="shrink-0 glass-topbar glossy px-3 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-2 md:gap-4">
          <div className="calendar-nav flex items-center gap-1.5 md:gap-2.5 mr-auto">
            <button
              onClick={prevMonth}
              className={glassButton}
              aria-label="Предыдущий месяц"
              title="Предыдущий месяц"
            >
              <ChevronLeft className="w-4 h-4 text-ink-600" strokeWidth={2.2} />
            </button>

            <h2 className="font-display text-lg md:text-xl text-ink-900 text-center" aria-live="polite">
              {MONTHS[month]} {year}
            </h2>

            <button
              onClick={nextMonth}
              className={glassButton}
              aria-label="Следующий месяц"
              title="Следующий месяц"
            >
              <ChevronRight className="w-4 h-4 text-ink-600" strokeWidth={2.2} />
            </button>
          </div>

          <button
            onClick={() => {
              setYear(today.getFullYear());
              setMonth(today.getMonth());
              setSelectedDay(new Date(today));
              if (failed) setAttempt(n => n + 1);
            }}
            className="ui-btn ui-btn-subtle"
          >
            Сегодня
          </button>

          <button
            disabled={loading || failed}
            onClick={() => setModal({ date: selectedDay ?? (
              year === today.getFullYear() && month === today.getMonth() ? today : new Date(year, month, 1)
            ) })}
            className="ui-btn ui-btn-primary flex items-center gap-2"
            aria-label="Новое событие"
          >
            <Plus className="w-4 h-4" strokeWidth={2.2} />{" "}
            Событие
          </button>
        </header>

        <div className="flex-1 overflow-auto">
          <div className="calendar-weekdays grid grid-cols-7 sticky top-0 z-10 glass-surface glossy">
            {WEEKDAYS.map((d) => (
              <div
                key={d}
                className="py-2.5 text-center text-[11px] font-semibold text-ink-400 uppercase tracking-widest font-body"
              >
                {d}
              </div>
            ))}
          </div>

          {loading ? (
            <div role="status" className="flex items-center justify-center h-64">
              <span className="sr-only">Загрузка событий…</span>
              <div className="w-8 h-8 border-2 border-cream-300 border-t-warm-400 rounded-full animate-spin" />
            </div>
          ) : failed ? (
            <div className="flex flex-wrap items-center justify-center gap-3 p-4 text-sm">
              <p role="alert">Не удалось загрузить события за месяц.</p>
              <button type="button" className="ui-btn ui-btn-subtle" onClick={() => setAttempt(n => n + 1)}>Повторить</button>
            </div>
          ) : (
            <div ref={dayGrid} className="calendar-grid grid grid-cols-7 border-l border-t">
              {Array.from({ length: totalCells }).map((_, idx) => {
                const dayNum = idx - firstDay + 1;
                const inMonth = dayNum >= 1 && dayNum <= daysInMonth;

                const dayDate = inMonth ? new Date(year, month, dayNum) : null;
                const isToday2 = dayDate
                  ? isSameDay(dayDate, new Date(today))
                  : false;
                const isSelected =
                  dayDate && selectedDay
                    ? isSameDay(dayDate, selectedDay)
                    : false;

                const dayEvents = inMonth
                  ? (eventsByDay.get(dayNum) ?? [])
                  : [];
                const dayBdays = inMonth
                  ? (birthdaysByDay.get(dayNum) ?? [])
                  : [];

                const count = dayEvents.length + dayBdays.length;
                const hiddenCount = count - Math.min(dayEvents.length, 2) - Math.min(dayBdays.length, 1);

                return (
                  <div
                    key={idx}
                    onClick={() => {
                      if (!inMonth || !dayDate) return;
                      setSelectedDay(isSelected ? null : dayDate);
                    }}
                    className={`cal-day border-b border-r
                      ${isToday2 ? "cal-day-today" : ""}
                      ${count > 0 ? "has-events" : ""}
                      ${!inMonth ? "cal-day-out" : ""}
                      ${isSelected ? "cal-day-selected" : ""}
                    `}
                    role={inMonth ? "button" : undefined}
                    aria-current={isToday2 ? "date" : undefined}
                    aria-pressed={inMonth ? isSelected : undefined}
                    aria-label={dayDate ? `${dayDate.toLocaleDateString("ru-RU", { dateStyle: "long" })}, событий — ${count}` : undefined}
                    tabIndex={inMonth ? 0 : -1}
                    onKeyDown={(e) => {
                      if (!inMonth || !dayDate) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedDay(isSelected ? null : dayDate);
                      }
                    }}
                  >
                    {inMonth && (
                      <>
                        <div className="cal-day-heading flex flex-wrap items-center justify-between mb-1.5">
                          <span
                            className={`cal-day-num w-6 h-6 flex items-center justify-center rounded-full
                              text-base font-semibold font-body
                              ${
                                isToday2
                                  ? "cal-day-num-today"
                                  : isSelected
                                    ? "cal-day-num-selected"
                                    : "text-ink-700 hover:bg-white/40"
                              }`}
                          >
                            {dayNum}
                          </span>

                          {count > 0 && (
                            <span className="cal-count text-sm font-semibold text-ink-700">
                              {count}
                            </span>
                          )}
                        </div>

                        <div className="hidden lg:block space-y-0.5">
                          {dayBdays.slice(0, 1).map((b, i) => (
                            <div
                              key={`b-${i}`}
                              className="cal-day-birthday-chip flex items-center gap-1 px-1.5 py-0.5 rounded-md"
                            >
                              <Cake className="w-[10px] h-[10px] text-[color:var(--text-primary)] shrink-0" strokeWidth={2.2} />
                              <span className="text-xs font-body text-[color:var(--text-primary)] truncate">
                                {b.display_name}
                              </span>
                            </div>
                          ))}

                          {dayEvents.slice(0, 2).map((ev) => {
                            return (
                              <div
                                key={ev.id} data-event-color={ev.color}
                                className="cal-day-event-chip flex items-center gap-1 px-1.5 py-0.5 rounded-md border"
                              >
                                <div
                                  className="w-1.5 h-1.5 rounded-full shrink-0 cal-color"
                                />
                                <span
                                  className="text-xs font-body truncate text-[color:var(--text-primary)]"
                                >
                                  {ev.title}
                                </span>
                              </div>
                            );
                          })}

                          {hiddenCount > 0 && (
                            <p className="text-[10px] text-ink-400 font-body px-1.5">
                              +{hiddenCount}
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {selectedDay && !loading && !failed ? (
        <div className="calendar-side-panel w-72 shrink-0 hidden lg:flex flex-col overflow-hidden">
          <DayPanel
            date={selectedDay}
            events={dayPanelEvents}
            birthdays={dayPanelBirthdays}
            meId={meId}
            canManageOthers={canManageOthers}
            onEdit={(ev) => setModal({ date: selectedDay, event: ev })}
            onDelete={handleDelete}
            onAdd={() => setModal({ date: selectedDay })}
            onClose={() => setSelectedDay(null)}
          />
        </div>
      ) : (
        <div className="calendar-side-panel w-72 shrink-0 hidden lg:flex flex-col overflow-hidden glass-sidebar glossy">
          <div
            className="calendar-side-head px-5 py-4 shrink-0"
          >
            <p className="font-display text-base text-ink-900">
              Ближайшие события
            </p>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
            {upcomingEvents.length === 0 && !loading && !failed && (
              <div className="text-center py-8">
                <CalendarRange className="w-8 h-8 mx-auto mb-2 text-ink-300" strokeWidth={1.9} />
                <p className="text-ink-400 text-sm font-body">
                  Нет предстоящих событий
                </p>
              </div>
            )}

            {upcomingEvents.map((ev) => {
              return (
                <button type="button"
                  key={ev.id} data-event-color={ev.color}
                  onClick={() => {
                    const d = new Date(ev.starts_at);
                    setYear(d.getFullYear());
                    setMonth(d.getMonth());
                    setSelectedDay(d);
                  }}
                  className="w-full text-left [overflow-wrap:anywhere] glass-card glossy p-3.5 cursor-pointer"
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    <div className="w-2 h-2 rounded-full cal-color" />
                    <p
                      className="text-xs font-semibold font-body text-[color:var(--text-primary)]"
                    >
                      {formatDT(ev.starts_at)}
                    </p>
                  </div>
                  <p className="text-sm font-semibold text-ink-900 font-body leading-tight">
                    {ev.title}
                  </p>
                  {ev.description && (
                    <p className="text-xs text-ink-500 font-body mt-1 line-clamp-2 leading-relaxed">
                      {ev.description}
                    </p>
                  )}
                </button>
              );
            })}

            {birthdays.length > 0 && (
              <>
                <div
                  className="calendar-side-divider pt-3"
                >
                  <p className="text-[11px] font-semibold text-ink-300 uppercase tracking-widest font-body mb-2 px-1">
                    Дни рождения за месяц
                  </p>
                </div>

                {birthdays
                  .slice()
                  .sort((a, b) => a.day - b.day)
                  .map((b, i) => (
                    <button type="button"
                      key={`sb-${i}`}
                      onClick={() =>
                        setSelectedDay(new Date(year, month, b.day))
                      }
                      className="w-full text-left [overflow-wrap:anywhere] glass-card glossy p-3 cursor-pointer flex items-center gap-3 active:scale-[0.99]"
                    >
                      <Cake className="w-5 h-5 shrink-0 text-[color:var(--text-primary)]" strokeWidth={2.1} />
                      <div>
                        <p className="text-sm font-semibold text-ink-900 font-body">
                          {b.display_name}
                        </p>
                        <p className="text-xs text-[color:var(--text-primary)] font-body">
                          {new Date(year, month, b.day).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}
                        </p>
                      </div>
                    </button>
                  ))}
              </>
            )}
          </div>
        </div>
      )}

      {selectedDay && compact && !modal && !loading && !failed && (
        <Modal ariaLabel="События дня" onClose={() => setSelectedDay(null)}>
          <DayPanel
            date={selectedDay}
            events={dayPanelEvents}
            birthdays={dayPanelBirthdays}
            meId={meId}
            canManageOthers={canManageOthers}
            onEdit={(ev) => setModal({ date: selectedDay, event: ev })}
            onDelete={handleDelete}
            onAdd={() => setModal({ date: selectedDay })}
            onClose={() => setSelectedDay(null)}
          />
        </Modal>
      )}

      {modal && (
        <EventModal
          initial={modal}
          onSave={handleSave}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
