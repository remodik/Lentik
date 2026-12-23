"use client";

import { useEffect, useId, useState } from "react";
import { Check, Lock } from "lucide-react";
import { getAchievements, type AchievementProgress, type FamilyAchievements } from "@/lib/api";

const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long" });
const secondary = "text-[color:var(--text-secondary)]";
const progressStyle = [
  "block h-2 w-full appearance-none overflow-hidden rounded-[var(--radius-3xl)] bg-[var(--accent-soft)]",
  "[&::-webkit-progress-bar]:bg-[var(--accent-soft)]",
  "[&::-webkit-progress-value]:bg-[var(--accent)] [&::-moz-progress-bar]:bg-[var(--accent)]",
].join(" ");
const tabs = [
  { id: "personal", label: "Мои достижения" },
  { id: "family", label: "Достижения семьи" },
] as const;

function AchievementCard({ achievement }: { achievement: AchievementProgress }) {
  const { name, icon, description, unlocked_at, current, target } = achievement;
  return (
    <li className={`flex min-w-0 flex-col gap-3 rounded-[var(--radius-xl)] border p-4 ${
      unlocked_at
        ? "border-[color:var(--accent-border)] bg-[var(--bg-surface-strong)] shadow-[var(--shadow-xs)]"
        : "border-[color:var(--border-glass-dim)] bg-[var(--bg-surface-subtle)]"
    }`}>
      <div className="flex items-start justify-between gap-3">
        <span aria-hidden="true" className={`grid h-12 w-12 place-items-center rounded-[var(--radius-lg)] text-2xl ${
          unlocked_at ? "bg-[var(--accent-soft)]" : "bg-[var(--bg-surface)] grayscale"
        }`}>{icon}</span>
        {unlocked_at
          ? <Check aria-hidden="true" size={18} className="text-[color:var(--success-fg-bold)]" />
          : <Lock aria-hidden="true" size={16} className={secondary} />}
      </div>
      <div className="flex-1">
        <h3 className="font-semibold">{name}</h3>
        <p className={`mt-1 text-sm ${secondary}`}>{description}</p>
      </div>
      {unlocked_at ? (
        <p className="text-sm font-medium text-[color:var(--success-fg-bold)]">
          Получено <time dateTime={unlocked_at}>{dateFormat.format(new Date(unlocked_at))}</time>
        </p>
      ) : (
        <div className="space-y-1">
          <p aria-hidden="true" className={`text-sm tabular-nums ${secondary}`}>{current} / {target}</p>
          <progress aria-label={`Прогресс «${name}»`} value={current} max={target} className={progressStyle} />
        </div>
      )}
    </li>
  );
}

function FamilyLeaderboard({ data }: { data: FamilyAchievements }) {
  const catalog = new Map(data.catalog.map((item) => [item.id, item]));
  return (
    <ol className="grid grid-cols-1 gap-3">
      {data.leaderboard.map((member) => (
        <li key={member.user_id} className="glass grid gap-3 rounded-[var(--radius-xl)] p-4 sm:grid-cols-[minmax(0,1fr)_2fr] sm:items-center">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[var(--radius-3xl)] bg-[var(--accent-soft)] font-semibold">
              {member.avatar_url
                ? <img alt="" src={member.avatar_url} className="h-full w-full object-cover" />
                : member.display_name.trim().charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <h3 className="break-words font-semibold">{member.display_name}</h3>
              <p className={`text-sm tabular-nums ${secondary}`}>Открыто {member.badges.length} из {data.catalog.length}</p>
            </div>
          </div>
          {member.badges.length ? (
            <ul aria-label="Полученные награды" className="flex flex-wrap gap-2">
              {member.badges.map((badge) => {
                const item = catalog.get(badge.achievement_id);
                if (!item) return null;
                return (
                  <li key={item.id} title={dateFormat.format(new Date(badge.unlocked_at))} className="inline-flex items-center gap-1.5 rounded-[var(--radius-3xl)] bg-[var(--accent-soft)] px-2.5 py-1 text-sm font-medium">
                    <span aria-hidden="true">{item.icon}</span>
                    {item.name}
                  </li>
                );
              })}
            </ul>
          ) : <p className={`text-sm ${secondary}`}>Пока без наград</p>}
        </li>
      ))}
    </ol>
  );
}

export default function AchievementsView({ familyId }: { familyId: string }) {
  const id = useId();
  const [active, setActive] = useState<(typeof tabs)[number]["id"]>("personal");
  const [data, setData] = useState<FamilyAchievements>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getAchievements(familyId, controller.signal).then((value) => {
      if (!controller.signal.aborted) setData(value);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [familyId, attempt]);

  const opened = data?.catalog.filter((item) => item.unlocked_at).length ?? 0;
  return (
    <section aria-label="Достижения" className="h-full min-h-0 flex-1 overflow-y-auto p-4 text-[color:var(--text-primary)] sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        {failed ? (
          <div className="glass flex flex-wrap items-center gap-3 rounded-[var(--radius-xl)] p-4">
            <p role="alert" className="text-sm text-[color:var(--danger-fg-bold)]">Не удалось загрузить достижения.</p>
            <button type="button" className="ui-btn ui-btn-subtle" onClick={() => {
              setFailed(false);
              setAttempt((value) => value + 1);
            }}>Повторить</button>
          </div>
        ) : !data ? (
          <p role="status" className={`text-sm ${secondary}`}>Загрузка достижений…</p>
        ) : (
          <>
            <div role="tablist" aria-label="Достижения" className="flex flex-wrap gap-2">
              {tabs.map((tab) => (
                <button key={tab.id} id={`${id}-${tab.id}`} type="button" role="tab"
                  aria-selected={active === tab.id} aria-controls={`${id}-panel-${tab.id}`}
                  tabIndex={active === tab.id ? 0 : -1}
                  onClick={() => setActive(tab.id)}
                  onKeyDown={(event) => {
                    let next: typeof active;
                    switch (event.key) {
                      case "Home": next = "personal"; break;
                      case "End": next = "family"; break;
                      case "ArrowLeft":
                      case "ArrowRight": next = tab.id === "personal" ? "family" : "personal"; break;
                      default: return;
                    }
                    event.preventDefault();
                    setActive(next);
                    document.getElementById(`${id}-${next}`)?.focus();
                  }}
                  className={`ui-btn ${active === tab.id ? "ui-btn-primary" : "ui-btn-subtle"}`}>
                  {tab.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" id={`${id}-panel-personal`} aria-labelledby={`${id}-personal`}
              hidden={active !== "personal"} tabIndex={0} className="space-y-4">
              <div className="glass space-y-2 rounded-[var(--radius-xl)] p-4">
                <p id={`${id}-progress`} className="font-semibold tabular-nums">Открыто {opened} из {data.catalog.length}</p>
                <progress aria-labelledby={`${id}-progress`} value={opened} max={data.catalog.length} className={progressStyle} />
              </div>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {data.catalog.map((item) => <AchievementCard key={item.id} achievement={item} />)}
              </ul>
            </div>
            <div role="tabpanel" id={`${id}-panel-family`} aria-labelledby={`${id}-family`}
              hidden={active !== "family"} tabIndex={0}>
              <FamilyLeaderboard data={data} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
