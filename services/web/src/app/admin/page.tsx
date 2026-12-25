"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Ban,
  ShieldOff,
  Users,
  Home as HomeIcon,
  BarChart3,
  ScrollText,
  ArrowLeft,
  Search,
  ChevronDown,
  RefreshCw,
} from "lucide-react";
import {
  adminGetUsers,
  adminGetUser,
  adminGetFamilies,
  adminGetFamily,
  adminGetStats,
  adminGetAudit,
  adminUnbanUser,
  type AdminUserRow,
  type AdminStats,
  type ApiError,
} from "@/lib/api";
import BanUserModal from "@/components/BanUserModal";
import { useConfirm } from "@/components/ConfirmDialog";

type Tab = "stats" | "users" | "families" | "audit";
type FamilyDeepLink = { id: string; name: string };
const PAGE = 50;

const TABS: { id: Tab; label: string; icon: typeof Users }[] = [
  { id: "stats", label: "Статистика", icon: BarChart3 },
  { id: "users", label: "Пользователи", icon: Users },
  { id: "families", label: "Семьи", icon: HomeIcon },
  { id: "audit", label: "Аудит", icon: ScrollText },
];

function fmtBytes(n: number): string {
  if (n < 0) return "—";
  if (n < 1024) return `${n} Б`;
  const units = ["КБ", "МБ", "ГБ", "ТБ"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("ru-RU");
}

export default function AdminPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("stats");
  const [authorized, setAuthorized] = useState<boolean | null>(null);

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [statsError, setStatsError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const refreshStats = () => setAttempt(n => n + 1);
  const [userDeepLink, setUserDeepLink] = useState<string | null>(null);
  const [familyDeepLink, setFamilyDeepLink] = useState<FamilyDeepLink | null>(null);

  const openFamily = useCallback((id: string, name: string) => {
    setFamilyDeepLink({ id, name });
    setTab("families");
  }, []);

  // Гард: stats → 403 ⇒ не разработчик ⇒ в /app.
  useEffect(() => {
    let alive = true;
    setStatsError(false);
    adminGetStats()
      .then((s) => {
        if (!alive) return;
        setAuthorized(true);
        setStats(s);
      })
      .catch((e: ApiError) => {
        if (!alive) return;
        if (e?.status === 403 || e?.status === 401) {
          setAuthorized(false);
          router.replace("/app");
        } else {
          setStatsError(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [router, attempt]);

  // Ссылка ?user=<id> открывает вкладку пользователей.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const user = new URLSearchParams(window.location.search).get("user");
    if (!user) return;
    if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(user)) {
      setUserDeepLink(user.toLowerCase());
    }
    setTab("users");
  }, []);

  if (authorized === null) {
    return (
      <main className="min-h-screen grid place-items-center p-4">
        {statsError ? (
          <div className="text-center">
            <Retry message="Не удалось проверить доступ. Проверьте соединение." onClick={refreshStats} />
            <Link href="/app" className="ui-btn ui-btn-subtle">В приложение</Link>
          </div>
        ) : <p role="status">Проверяем доступ…</p>}
      </main>
    );
  }
  if (authorized === false) return null;

  return (
    <main className="min-h-screen [overflow-wrap:anywhere] max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <header className="mb-8">
        <Link
          href="/app"
          className="inline-flex items-center gap-1.5 text-sm text-ink-400 hover:text-ink-700 font-body mb-2 transition"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={2.1} />В приложение
        </Link>
        <h1 className="font-display text-3xl text-ink-900 tracking-tight">Админ-панель</h1>
      </header>

      <div className="flex flex-wrap gap-2 mb-6">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
            className={`inline-flex min-h-11 items-center gap-2 px-3 py-2 rounded-xl text-sm font-body border transition-transform ${
              tab === id
                ? "bg-[var(--accent)] text-[color:var(--text-on-dark)] border-[color:var(--accent)] underline underline-offset-4"
                : "bg-[var(--bg-surface)] text-ink-600 border-[color:var(--border-glass)] hover:bg-[var(--bg-surface)]"
            }`}
          >
            <Icon className="w-4 h-4" strokeWidth={2.1} />
            {label}
          </button>
        ))}
      </div>

      {tab === "stats" && statsError && <Retry message="Не удалось обновить статистику." onClick={refreshStats} />}
      {tab === "stats" && <StatsTab stats={stats} />}
      {tab === "users" && (
        <UsersTab
          userId={userDeepLink}
          onChange={refreshStats}
          onOpenFamily={openFamily}
        />
      )}
      {tab === "families" && (
        <FamiliesTab
          key={familyDeepLink?.id}
          onChange={refreshStats}
          deepLink={familyDeepLink}
        />
      )}
      {tab === "audit" && <AuditTab />}
    </main>
  );
}

/* ─── Статистика ─────────────────────────────────────────────────────────── */

function StatsTab({ stats }: { stats: AdminStats | null }) {
  if (!stats) return <p className="text-sm text-ink-400 font-body">Загрузка…</p>;
  const cards: { label: string; value: number | string; delta?: number }[] = [
    { label: "Пользователи", value: stats.users, delta: stats.users_delta_7d },
    { label: "Семьи", value: stats.families, delta: stats.families_delta_7d },
    { label: "Сообщения", value: stats.messages, delta: stats.messages_delta_7d },
    { label: "Блокировки", value: stats.banned_users },
    { label: "Загрузки", value: fmtBytes(stats.uploads_bytes) },
  ];
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {cards.map((c) => (
        <div key={c.label} className="rounded-2xl border border-[color:var(--border-glass)] bg-[var(--bg-surface)] p-4 backdrop-blur">
          <p className="text-xs uppercase tracking-wider text-ink-400 font-body">{c.label}</p>
          <p className="font-display text-2xl text-ink-900 mt-1">{c.value}</p>
          {c.delta !== undefined &&
            (c.delta > 0 ? (
              <p className="text-xs font-body text-[color:var(--success-fg-bold)] mt-1">
                +{c.delta} за неделю
              </p>
            ) : (
              <p className="text-xs font-body text-ink-400 mt-1">без изменений</p>
            ))}
        </div>
      ))}
    </div>
  );
}

/* ─── Поиск (debounce) ───────────────────────────────────────────────────── */

function useDebounced(value: string, delay = 350): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (s: string) => void; placeholder: string }) {
  return (
    <div className="relative mb-4 max-w-sm">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-400" strokeWidth={2.1} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
        placeholder={placeholder}
        className="w-full min-h-11 pl-9 pr-3 py-2 rounded-xl border border-[color:var(--border-glass)] bg-[var(--bg-surface)] text-sm text-ink-700 font-body"
      />
    </div>
  );
}

/* ─── Пользователи ───────────────────────────────────────────────────────── */

function Retry({ message, onClick }: { message: string; onClick: () => void }) {
  return (
    <div className="flex flex-wrap gap-3 justify-center items-center p-3 text-sm text-center">
      <p role="alert" className="text-[color:var(--danger-fg-bold)]">{message}</p>
      <button type="button" className="ui-btn ui-btn-subtle" onClick={onClick}>Повторить</button>
    </div>
  );
}

// Учитываем изменения, подтверждённые после начала чтения. Новый запрос
// получает отдельный список и видит решения других модераторов.
function useAdminRead<A, T>(fetchData: (args: A) => Promise<T>) {
  const pending = useRef<((value: T) => T)[] | null>(null);
  const read = useCallback(async (args: A) => {
    const changes: ((value: T) => T)[] = [];
    pending.current = changes;
    try {
      const data = await fetchData(args);
      return changes.reduce<T>((value, change) => change(value), data);
    } finally {
      if (pending.current === changes) pending.current = null;
    }
  }, [fetchData]);
  const record = useCallback((change: (value: T) => T) => pending.current?.push(change), []);
  return { read, record };
}

function useAdminPage<T extends { id: string }>(
  fetchPage: (opts: { q?: string; limit: number; offset: number }) => Promise<T[]>,
  q = "",
) {
  const [results, setResults] = useState<{ query: string; rows: T[] }>({ query: q, rows: [] });
  const [loading, setLoading] = useState(true);
  const [failedAt, setFailedAt] = useState<number | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const request = useRef(0);
  const { read, record } = useAdminRead(fetchPage);

  const load = useCallback(async (offset: number) => {
    const id = ++request.current;
    setLoading(true);
    setFailedAt(null);
    try {
      const data = await read({ q: q || undefined, offset, limit: PAGE });
      if (request.current !== id) return;
      setResults(previous => {
        if (!offset) return { query: q, rows: data };
        const merged = new Map(previous.rows.map(row => [row.id, row]));
        for (const row of data) merged.set(row.id, row);
        return { query: q, rows: [...merged.values()] };
      });
      setNextOffset(data.length === PAGE ? offset + data.length : null);
    } catch {
      if (request.current === id) setFailedAt(offset);
    } finally {
      if (request.current === id) setLoading(false);
    }
  }, [read, q]);

  useEffect(() => {
    void load(0);
    return () => { request.current++; };
  }, [load]);

  const failed = failedAt !== null;
  const footer = failed ? (
    <Retry message="Не удалось загрузить список. Проверьте соединение." onClick={() => void load(failedAt)} />
  ) : (
    <LoadMore loading={loading} hasMore={nextOffset !== null}
      onClick={() => { if (nextOffset !== null) void load(nextOffset); }} />
  );
  const updateRow = useCallback((id: string, patch: Partial<T>) => {
    const update = (rows: T[]) => rows.map(row => row.id === id ? { ...row, ...patch } : row);
    record(update);
    setResults(previous => ({ ...previous, rows: update(previous.rows) }));
  }, [record]);
  return { rows: results.query === q ? results.rows : [], loading, failed, footer, updateRow, refresh: () => void load(0) };
}

function useAdminDetail<T extends { id: string }>(
  fetchDetail: (id: string) => Promise<T>,
  initialId: string | null,
  updateRow?: (id: string, detail: T) => void,
) {
  const [expanded, setExpanded] = useState(initialId);
  const [result, setResult] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { read, record } = useAdminRead(fetchDetail);

  useEffect(() => {
    if (!expanded) return;
    let alive = true;
    read(expanded)
      .then(data => {
        if (!alive) return;
        if (data.id !== expanded) {
          setFailed(true);
          return;
        }
        setResult(data);
        updateRow?.(data.id, data);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [expanded, read, attempt, updateRow]);

  function updateDetail(change: (value: T) => T) {
    record(change);
    setResult(current => current && change(current));
  }

  function select(id: string | null) {
    setExpanded(id === expanded ? null : id);
    setResult(null);
    setFailed(false);
  }

  const status = failed ? (
    <Retry message="Не удалось открыть карточку." onClick={() => { setFailed(false); setAttempt(n => n + 1); }} />
  ) : <p role="status" className="text-sm text-ink-500 py-2">Загрузка карточки…</p>;
  return { expanded, select, detail: result?.id === expanded ? result : null, updateDetail, status };
}

type BanInfo = Pick<AdminUserRow, "is_banned" | "ban_reason" | "ban_expires_at">;

function useModeration(update: (id: string, value: BanInfo) => void) {
  const { confirm, notify } = useConfirm();
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const [unbanning, setUnbanning] = useState<string[]>([]);

  async function unblock(id: string, name: string) {
    if (unbanning.includes(id)) return;
    const ok = await confirm({
      title: "Снять блокировку?",
      description: `${name} снова сможет войти в приложение.`,
      confirmLabel: "Разблокировать",
    });
    if (!ok) return;
    setUnbanning(current => [...current, id]);
    try {
      await adminUnbanUser(id);
      update(id, { is_banned: false, ban_reason: null, ban_expires_at: null });
    } catch {
      void notify({ title: "Не удалось снять блокировку", description: "Проверьте соединение и попробуйте ещё раз.", tone: "danger" });
    } finally {
      setUnbanning(current => current.filter(userId => userId !== id));
    }
  }

  function action(id: string, name: string, banned: boolean) {
    const pending = unbanning.includes(id);
    return banned ? (
      <button type="button" disabled={pending} onClick={() => void unblock(id, name)}
        className="ui-btn ui-btn-subtle" aria-label={`Разблокировать: ${name}`}>
        <ShieldOff className="w-4 h-4" />
        {pending ? "Снимаем блокировку…" : "Разблокировать"}
      </button>
    ) : (
      <button type="button" onClick={() => setTarget({ id, name })} disabled={pending}
        className="ui-btn ui-btn-subtle text-[color:var(--danger-fg-bold)]" aria-label={`Заблокировать: ${name}`}>
        <Ban className="w-4 h-4" />
        Заблокировать
      </button>
    );
  }
  const modal = target && (
    <BanUserModal
      userId={target.id} displayName={target.name}
      onClose={() => setTarget(null)}
      onBanned={({ reason, expires_at }) => update(target.id, {
        is_banned: true, ban_reason: reason, ban_expires_at: expires_at,
      })}
    />
  );
  return { action, modal };
}

function roleLabel(role: string) {
  return role === "owner" ? "Создатель" : role === "member" ? "Участник" : role;
}

function UsersTab({
  userId,
  onChange,
  onOpenFamily,
}: {
  userId: string | null;
  onChange: () => void;
  onOpenFamily: (id: string, name: string) => void;
}) {
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const page = useAdminPage(adminGetUsers, q);
  const { updateRow } = page;
  const syncStatus = useCallback((id: string, { is_banned, ban_reason, ban_expires_at }: BanInfo) => {
    updateRow(id, { is_banned, ban_reason, ban_expires_at });
  }, [updateRow]);
  const { expanded, select, detail, updateDetail, status } = useAdminDetail(adminGetUser, userId, syncStatus);
  const moderation = useModeration((id, value) => {
    // Меняем только загруженные данные. Следующий ответ сервера заменит статус.
    updateRow(id, value);
    updateDetail(current => current.id === id ? { ...current, ...value } : current);
    onChange();
  });
  // Ссылка из приложения может вести на пользователя за пределами первой страницы.
  const outsidePage = expanded && !page.rows.some(row => row.id === expanded);
  const rows = outsidePage && detail ? [detail, ...page.rows] : page.rows;

  return (
    <div>
      {moderation.modal}
      <SearchBox value={search} onChange={value => { setSearch(value); select(null); }} placeholder="Поиск по логину или имени…" />
      {outsidePage && !detail && status}
      <div className="rounded-2xl border border-[color:var(--border-glass)] bg-[var(--bg-surface-subtle)] divide-y divide-[color:var(--border-glass)]">
        {rows.length === 0 && !page.loading && !page.failed && !expanded && (
          <div className="px-4 py-8 text-center text-sm text-ink-400 font-body">
            {q ? `Ничего не найдено по запросу «${q}»` : "Пользователей нет"}
          </div>
        )}
        {rows.map(u => {
          return (
            <div key={u.id}>
              <div className="flex flex-wrap items-center justify-end gap-3 px-4 py-3 text-sm font-body">
                <button
                  type="button"
                  aria-expanded={expanded === u.id}
                  onClick={() => select(u.id)}
                  className="flex items-center gap-2 grow basis-56 min-w-0 min-h-11 text-left"
                >
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 text-ink-400 transition-transform ${expanded === u.id ? "rotate-180" : ""}`}
                    strokeWidth={2.1}
                  />
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${u.is_online ? "bg-[var(--success-fg)]" : "bg-ink-300"}`}
                    title={u.is_online ? "Онлайн" : "Офлайн"}
                  />
                  <span className="min-w-0">
                    <span className="block text-ink-800">{u.display_name}</span>
                    <span className="block text-ink-400">@{u.username} · {u.is_online ? "В сети" : "Не в сети"}</span>
                  </span>
                  {u.is_developer && <span className="text-[color:var(--special-fg)] text-xs">Разработчик</span>}
                </button>
                <span className="text-ink-400 hidden sm:block">{fmtDate(u.created_at)}</span>
                {!u.is_developer && moderation.action(u.id, u.display_name, u.is_banned)}
              </div>

              {expanded === u.id && (
                <div className="px-4 pb-4 pt-1 bg-[var(--bg-surface-subtle)]">
                  <p className="text-xs font-mono text-ink-400 mb-2 break-all">ID: {u.id}</p>
                  {u.is_banned && (
                    <p className="text-xs text-[color:var(--danger-fg-bold)] mb-2">
                      Причина блокировки: {u.ban_reason ?? "—"}
                      {u.ban_expires_at ? ` (до ${fmtDate(u.ban_expires_at)})` : " (навсегда)"}
                    </p>
                  )}
                  <p className="text-xs uppercase tracking-wider text-ink-400 mb-1.5">Семьи</p>
                  {!detail ? status : detail.families.length === 0 ? (
                    <p className="text-xs text-ink-400">Не состоит в семьях</p>
                  ) : (
                    <ul className="space-y-1">
                      {detail.families.map((f) => (
                        <li key={f.family_id} className="text-sm text-ink-700 flex flex-wrap items-center gap-2">
                          <span className="min-w-0">{f.family_name}</span>
                          <span className="text-xs text-ink-400 shrink-0">{roleLabel(f.role)}</span>
                          <span className="text-[10px] font-mono text-ink-300 truncate hidden sm:block">{f.family_id}</span>
                          <button
                            type="button"
                            onClick={() => onOpenFamily(f.family_id, f.family_name)}
                            className="ml-auto min-h-11 text-sm text-ink-500 hover:text-ink-700 shrink-0 transition"
                          >
                            Открыть семью
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {page.footer}
    </div>
  );
}

/* ─── Семьи ──────────────────────────────────────────────────────────────── */

function FamiliesTab({
  onChange,
  deepLink,
}: {
  onChange: () => void;
  deepLink: FamilyDeepLink | null;
}) {
  const [search, setSearch] = useState(deepLink?.name ?? "");
  const q = useDebounced(search);
  const page = useAdminPage(adminGetFamilies, q);
  const { expanded, select, detail, updateDetail, status } = useAdminDetail(adminGetFamily, deepLink?.id ?? null);
  const moderation = useModeration((id, value) => {
    updateDetail(current => ({
      ...current,
      members: current.members.map(m => m.user_id === id ? { ...m, is_banned: value.is_banned } : m),
    }));
    onChange();
  });
  const outsidePage = expanded && !page.rows.some(row => row.id === expanded);
  const rows = outsidePage && detail ? [detail, ...page.rows] : page.rows;

  return (
    <div>
      {moderation.modal}
      <SearchBox value={search} onChange={value => { setSearch(value); select(null); }} placeholder="Поиск по названию семьи…" />
      {outsidePage && !detail && status}
      <div className="rounded-2xl border border-[color:var(--border-glass)] bg-[var(--bg-surface-subtle)] divide-y divide-[color:var(--border-glass)]">
        {rows.length === 0 && !page.loading && !page.failed && !expanded && (
          <div className="px-4 py-8 text-center text-sm text-ink-400 font-body">
            {q ? `Ничего не найдено по запросу «${q}»` : "Семей нет"}
          </div>
        )}
        {rows.map((f) => (
          <div key={f.id}>
            <button
              type="button"
              aria-expanded={expanded === f.id}
              onClick={() => select(f.id)}
              className="w-full flex items-center gap-3 px-4 py-3 text-sm font-body text-left"
            >
              <ChevronDown
                className={`w-4 h-4 shrink-0 text-ink-400 transition-transform ${expanded === f.id ? "rotate-180" : ""}`}
                strokeWidth={2.1}
              />
              <span className="text-ink-800 flex-1 min-w-0">{f.name}</span>
              <span className="text-ink-500">Участников: {f.member_count}</span>
              <span className="text-ink-400 hidden sm:block">{fmtDate(f.created_at)}</span>
            </button>

            {expanded === f.id && (
              <div className="px-4 pb-4 pt-1 bg-[var(--bg-surface-subtle)]">
                <p className="text-xs font-mono text-ink-400 mb-2 break-all">ID: {f.id}</p>
                <p className="text-xs uppercase tracking-wider text-ink-400 mb-1.5">Участники</p>
                {!detail ? status : (
                  <ul className="space-y-1.5">
                    {detail.members.map((m) => (
                      <li key={m.user_id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${m.is_online ? "bg-[var(--success-fg)]" : "bg-ink-300"}`}
                        />
                        <span className="sr-only">{m.is_online ? "В сети" : "Не в сети"}</span>
                        <span className="text-ink-800">{m.display_name}</span>
                        <span className="text-ink-400">@{m.username}</span>
                        <span className="text-xs text-ink-400">{roleLabel(m.role)}</span>
                        {m.is_developer && <span className="text-[color:var(--special-fg)] text-xs">Разработчик</span>}
                        <span className="flex-1" />
                        {!m.is_developer && moderation.action(m.user_id, m.display_name, m.is_banned)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {page.footer}
    </div>
  );
}

/* ─── Аудит ──────────────────────────────────────────────────────────────── */

// Категории = первый сегмент action (user.banned → "user"). Человекочитаемые
// подписи; неизвестные ключи показываем как есть.
const AUDIT_CATEGORY_LABELS: Record<string, string> = {
  user: "Пользователи",
  family: "Семьи",
  chat: "Чаты",
  channel: "Каналы",
  message: "Сообщения",
  role: "Роли",
  override: "Разрешения",
  moderation: "Модерация",
  note: "Заметки",
  reminder: "Напоминания",
  tree: "Древо",
};

// Подписи для частых ключей metadata — вместо сырого JSON.
const AUDIT_META_LABELS: Record<string, string> = {
  reason: "Причина",
  expires_at: "До",
  name: "Название",
  from: "Было",
  to: "Стало",
  display_name: "Имя",
  title: "Заголовок",
  author_name: "Автор",
  chat_name: "Чат",
  max_uses: "Лимит",
  new_owner_name: "Новый владелец",
};

function auditActionLabel(action: string): string {
  if (action === "user.banned") return "Пользователь заблокирован";
  if (action === "user.unbanned") return "Блокировка снята";
  return action;
}

function auditTargetLabel(type: string | null) {
  return type === "user" ? "Пользователь" : type;
}

function auditCategory(action: string): string {
  return action.split(".")[0] ?? "";
}

function fmtRelative(iso: string): string {
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (Number.isNaN(diff)) return iso;
  if (diff < 60) return "только что";
  if (diff < 3600) return `${Math.floor(diff / 60)} мин назад`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} ч назад`;
  return d.toLocaleString("ru-RU");
}

function fmtMetaValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "да" : "нет";
  if (Array.isArray(v)) return v.map((x) => fmtMetaValue(x)).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function AuditTab() {
  const page = useAdminPage(adminGetAudit);
  const { rows, loading } = page;
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const [category, setCategory] = useState<string>("all");

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      const c = auditCategory(r.action);
      if (c) set.add(c);
    }
    return Array.from(set).sort();
  }, [rows]);

  // Фильтрация клиентская — по загруженным страницам (как в семейном журнале).
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((a) => {
      if (category !== "all" && auditCategory(a.action) !== category) return false;
      if (needle) {
        const hay = [
          a.action, auditActionLabel(a.action), a.actor_display_name, a.actor_username,
          a.target_type, auditTargetLabel(a.target_type), a.target_id,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [rows, category, q]);

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 mb-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-400" strokeWidth={2.1} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Поиск по действию, автору или объекту в загруженных записях"
            placeholder="Поиск по загруженным записям…"
            className="w-full min-h-11 pl-9 pr-3 py-2 rounded-xl border border-[color:var(--border-glass)] bg-[var(--bg-surface)] text-sm text-ink-700 font-body"
          />
        </div>
        <button
          type="button"
          onClick={page.refresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-body border border-[color:var(--border-glass)] bg-[var(--bg-surface)] text-ink-600 hover:bg-[var(--bg-surface)] transition shrink-0 sm:ml-auto disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} strokeWidth={2.1} />
          <span>Обновить</span>
        </button>
      </div>

      {categories.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {["all", ...categories].map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={`min-h-11 px-2.5 py-1 rounded-full text-sm font-body border transition-transform ${
                category === c
                  ? "bg-[var(--accent)] text-[color:var(--text-on-dark)] border-[color:var(--accent)] underline underline-offset-4"
                  : "bg-[var(--bg-surface-subtle)] text-ink-600 border-[color:var(--border-glass)] hover:border-[color:var(--border-glass-strong)]"
              }`}
            >
              {c === "all" ? "Все" : AUDIT_CATEGORY_LABELS[c] ?? c}
            </button>
          ))}
        </div>
      )}

      <div className="space-y-2">
        {filtered.map((a) => {
          const metaEntries = a.metadata ? Object.entries(a.metadata) : [];
          return (
            <div key={a.id} className="rounded-xl border border-[color:var(--border-glass)] bg-[var(--bg-surface-subtle)] px-4 py-3 text-sm font-body">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-ink-800 font-medium" title={a.action}>{auditActionLabel(a.action)}</span>
                <span className="text-ink-400 text-xs shrink-0" title={fmtDate(a.created_at)}>
                  {fmtRelative(a.created_at)}
                </span>
              </div>
              <p className="text-ink-500 text-xs mt-1">
                {a.actor_display_name ? (
                  <>
                    <span className="text-ink-600">{a.actor_display_name}</span>
                    {a.actor_username ? ` (@${a.actor_username})` : ""} ·{" "}
                  </>
                ) : null}
                <span className="font-mono break-all">
                  {auditTargetLabel(a.target_type)}
                  {a.target_id ? `:${a.target_id}` : ""}
                </span>
              </p>
              {metaEntries.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5">
                  {metaEntries.map(([k, v]) => (
                    <span key={k} className="text-xs text-ink-500">
                      <span className="text-ink-400">{AUDIT_META_LABELS[k] ?? k}:</span>{" "}
                      <span className="text-ink-700">{k === "expires_at" ? (typeof v === "string" ? fmtDate(v) : "Бессрочно") : fmtMetaValue(v)}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && !loading && !page.failed && (
          <p className="text-ink-400 text-sm font-body px-1 py-6 text-center">
            {rows.length === 0 ? "Записей пока нет" : "Ничего не найдено по фильтру"}
          </p>
        )}
        {page.footer}
      </div>
    </div>
  );
}

/* ─── Кнопка «Загрузить ещё» ─────────────────────────────────────────────── */

function LoadMore({ loading, hasMore, onClick }: { loading: boolean; hasMore: boolean; onClick: () => void }) {
  if (loading) return <p role="status" className="text-sm text-ink-400 font-body mt-4 text-center">Загрузка…</p>;
  if (!hasMore) return null;
  return (
    <div className="mt-4 text-center">
      <button
        type="button"
        onClick={onClick}
        className="ui-btn ui-btn-subtle"
      >
        Загрузить ещё
      </button>
    </div>
  );
}
