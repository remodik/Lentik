"use client";

import AvatarImage from "@/components/AvatarImage";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Crown, LogOut, Settings } from "lucide-react";
import { type Me } from "@/lib/api";
import SettingsModal from "@/components/SettingsModal";
import { getPresenceLabel } from "@/lib/presence";

type Props = {
  me: Me;
  isOwner: boolean;
  onLogout: () => void;
  onUpdate: (updated: Me) => void;
};

export default function ProfileMenu({
  me,
  isOwner,
  onLogout,
  onUpdate,
}: Props) {
  const [open, setOpen] = useState(false);
  const [showSettings, setSettings] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const isOnline = me.is_online === true;
  const presenceLabel = getPresenceLabel(me, {
    onlineLabel: "Сейчас в сети",
    offlineLabel: "Не в сети",
  });

  function closeMenu() {
    setOpen(false);
    ref.current?.querySelector<HTMLButtonElement>(".profile-trigger")?.focus();
  }

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    ref.current?.querySelector<HTMLButtonElement>(".profile-row")?.focus();

    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  return (
    <>
      <div className="profile-menu" ref={ref}
        onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}
        onKeyDown={event => {
          if (open && event.key === "Escape") {
            event.stopPropagation();
            closeMenu();
          }
        }}>
        <button
          onClick={() => setOpen((v) => !v)}
          className={`profile-trigger ${open ? "is-open" : ""}`}
          aria-expanded={open}
          aria-controls={open ? "profile-actions" : undefined}
          type="button"
        >
          <Avatar me={me} size={36} ring={open} />

          <div className="profile-trigger__text">
            <p className="profile-name">{me.display_name}</p>
            <p className="profile-sub flex items-center gap-1.5">
              {isOwner && <Crown className="w-3 h-3 text-warm-500" strokeWidth={2.3} />}
              <span>{isOwner ? "Создатель" : "Участник"}</span>
            </p>
          </div>

          <ChevronDown
            className={`profile-chevron ${open ? "open" : ""}`}
            strokeWidth={2.5}
            aria-hidden
          />
        </button>

        {open && <div className="profile-backdrop" aria-hidden onClick={closeMenu} />}

        {open && (
          <div
            className="profile-popover glass-dropdown glossy"
            role="group"
            id="profile-actions"
            aria-label="Меню профиля"
          >
            <div className="profile-popover__head">
              <Avatar me={me} size={40} ring />
              <div className="min-w-0">
                <p className="profile-popover__name">{me.display_name}</p>
                <p className="profile-popover__user">@{me.username}</p>
                <p className={`profile-presence ${isOnline ? "online" : ""}`} title={presenceLabel}>
                  <span className={`profile-presence-dot ${isOnline ? "online" : "offline"}`} aria-hidden />
                  <span className="truncate">{presenceLabel}</span>
                </p>
              </div>
            </div>

            <div className="profile-popover__group">
              <MenuRow
                icon={<Settings className="w-4 h-4" strokeWidth={2.1} />}
                label="Настройки профиля"
                onClick={() => {
                  closeMenu();
                  setSettings(true);
                }}
              />
            </div>

            <div className="profile-sep" />

            <div className="profile-popover__group">
              <MenuRow
                icon={<LogOut className="w-4 h-4" strokeWidth={2.1} />}
                label="Выйти"
                danger
                onClick={() => {
                  closeMenu();
                  onLogout();
                }}
              />
            </div>
          </div>
        )}
      </div>

      {showSettings && (
        <SettingsModal
          me={me}
          onClose={() => setSettings(false)}
          onUpdate={(m) => onUpdate(m)}
        />
      )}
    </>
  );
}

function Avatar({ me, size, ring }: { me: Me; size: number; ring?: boolean }) {

  return (
    <div
      className={`profile-avatar ${ring ? "ring" : ""}`}
      style={{ width: `${size}px`, height: `${size}px` }}
      aria-hidden
    >
      <AvatarImage url={me.avatar_url} name={me.display_name} />
    </div>
  );
}

function MenuRow({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`profile-row ${danger ? "danger" : ""}`}
      type="button"
    >
      <span className={`profile-row__ic ${danger ? "danger" : ""}`} aria-hidden>
        {icon}
      </span>
      <span className="profile-row__label">{label}</span>
    </button>
  );
}
