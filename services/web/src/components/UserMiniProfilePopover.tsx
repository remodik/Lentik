"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Bot, Crown } from "lucide-react";
import { getRecentAchievements, type RecentAchievementBadge } from "@/lib/api";
import { toAbsoluteApiUrl } from "@/lib/api-base";
import { getPresenceLabel } from "@/lib/presence";

export type UserMiniProfile = {
  user_id: string | null;
  display_name: string;
  username: string;
  avatar_url?: string | null;
  role?: "owner" | "member" | null;
  bio?: string | null;
  birthday?: string | null;
  joined_at?: string | null;
  is_online?: boolean | null;
  last_seen_at?: string | null;
  is_bot?: boolean | null;
};

function formatBirthday(iso?: string | null) {
  if (!iso) return null;

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  return date.toLocaleDateString("ru", {
    day: "numeric",
    month: "long",
  });
}

function formatJoinedAt(iso?: string | null) {
  if (!iso) return null;

  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;

  return date.toLocaleDateString("ru", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function ProfileAvatar({
  avatarUrl,
  displayName,
}: {
  avatarUrl?: string | null;
  displayName: string;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const initial = displayName.trim().charAt(0).toUpperCase() || "?";
  const resolvedAvatarUrl = avatarUrl ? toAbsoluteApiUrl(avatarUrl) : null;
  const showImage = Boolean(resolvedAvatarUrl) && !imageFailed;

  useEffect(() => {
    setImageFailed(false);
  }, [resolvedAvatarUrl]);

  return (
    <div className="user-mini-avatar" aria-hidden>
      {showImage ? (
        <img
          src={resolvedAvatarUrl ?? ""}
          alt=""
          className="w-full h-full object-cover"
          onError={() => setImageFailed(true)}
        />
      ) : (
        initial
      )}
    </div>
  );
}

function RecentBadges({ familyId, userId }: { familyId: string; userId: string }) {
  const [badges, setBadges] = useState<RecentAchievementBadge[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    getRecentAchievements(familyId, userId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setBadges(result);
    }).catch(() => {
      if (!controller.signal.aborted) setBadges([]);
    });
    return () => controller.abort();
  }, [familyId, userId]);

  if (!badges.length) return null;

  return (
    <ul aria-label="Последние достижения" className="flex flex-wrap gap-1.5 px-3 pb-3 pt-2">
      {badges.map((badge) => (
        <li key={badge.achievement_id} className="ui-chip">
          <span aria-hidden="true">{badge.icon}</span>
          {badge.name}
        </li>
      ))}
    </ul>
  );
}

export default function UserMiniProfilePopover({
  familyId,
  user,
  anchorRect,
  popoverRef,
}: {
  familyId: string;
  user: UserMiniProfile | null;
  anchorRect: DOMRect | null;
  popoverRef: RefObject<HTMLDivElement | null>;
}) {
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);
  // Снимок последних данных, чтобы успеть проиграть анимацию закрытия после
  // того, как родитель обнулит user/anchorRect.
  const [snapshot, setSnapshot] = useState<{
    user: UserMiniProfile;
    familyId: string;
    anchorRect: DOMRect;
  } | null>(null);
  const [closing, setClosing] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const isMounted = Boolean(portalRoot && snapshot);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownRef = useRef(false);

  useEffect(() => {
    setPortalRoot(document.body);
  }, []);

  useEffect(() => {
    if (user && anchorRect) {
      if (closeTimer.current) {
        clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
      shownRef.current = true;
      setClosing(false);
      setSnapshot({ user, familyId, anchorRect });
      return;
    }

    // Закрытие: запускаем обратную анимацию и снимаем с дерева после неё.
    if (!shownRef.current || closeTimer.current) return;
    setClosing(true);
    closeTimer.current = setTimeout(() => {
      shownRef.current = false;
      setClosing(false);
      setSnapshot(null);
      closeTimer.current = null;
    }, 150);
  }, [user, familyId, anchorRect]);

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!isMounted || !content) return;

    const measure = () => setContentHeight(content.offsetHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    measure();
    return () => observer.disconnect();
  }, [isMounted]);

  if (!portalRoot || !snapshot) return null;

  const { user: shownUser, familyId: shownFamilyId, anchorRect: shownRect } = snapshot;

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const margin = 12;
  const maxWidth = 320;
  const width = Math.min(maxWidth, viewportWidth - margin * 2);
  const maxHeight = Math.max(0, viewportHeight - margin * 2);
  const height = Math.min(contentHeight + 2, maxHeight);
  const anchorGap = 10;
  const bottomAnchor = shownRect.bottom + anchorGap;
  const topAnchor = shownRect.top - anchorGap;
  const spaceBelow = viewportHeight - bottomAnchor - margin;
  const spaceAbove = topAnchor - margin;
  const placement = spaceBelow < height && spaceAbove > spaceBelow ? "top" : "bottom";
  const centeredLeft = shownRect.left + shownRect.width / 2 - width / 2;
  const left = Math.max(margin, Math.min(centeredLeft, viewportWidth - width - margin));
  // Если рядом с аватаром тесно, сдвигаем поповер внутрь экрана.
  const top = placement === "bottom"
    ? Math.max(margin, Math.min(bottomAnchor, viewportHeight - margin - height))
    : Math.min(viewportHeight - margin, Math.max(topAnchor, margin + height));
  const visibleHeight = placement === "bottom" ? viewportHeight - top - margin : top - margin;
  const role = shownUser.role === "owner" ? "owner" : "member";
  const roleLabel = role === "owner" ? "Создатель" : "Участник";
  const isOnline = shownUser.is_online === true;
  const presenceLabel = getPresenceLabel(shownUser, {
    onlineLabel: "Сейчас в сети",
    offlineLabel: "Не в сети",
  });
  const birthdayLabel = formatBirthday(shownUser.birthday);
  const joinedLabel = formatJoinedAt(shownUser.joined_at);

  return createPortal(
    <div className="user-mini-popover-layer">
      <div
        className="user-mini-popover-positioner"
        style={{
          width: `${width}px`,
          left: `${left}px`,
          top: `${top}px`,
          transform: placement === "top" ? "translateY(-100%)" : undefined,
        }}
      >
        <div
          ref={popoverRef}
          className={`user-mini-popover glass-dropdown glossy ${placement === "top" ? "is-top" : "is-bottom"} ${closing ? "is-closing" : ""}`}
          style={{ maxHeight: Math.max(0, visibleHeight), overflowY: "auto" }}
          role="dialog"
          aria-label={`Мини-профиль ${shownUser.display_name}`}
        >
          <div ref={contentRef}>
            <div className="user-mini-popover__head">
              <ProfileAvatar avatarUrl={shownUser.avatar_url} displayName={shownUser.display_name} />

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="user-mini-popover__name">{shownUser.display_name}</p>
                  {shownUser.is_bot ? (
                    <span className="user-mini-role owner">
                      <Bot className="w-3 h-3" strokeWidth={2.4} />
                      Бот
                    </span>
                  ) : (
                    <span className={`user-mini-role ${role}`}>
                      {role === "owner" && <Crown className="w-3 h-3" strokeWidth={2.4} />}
                      {roleLabel}
                    </span>
                  )}
                </div>

                <p className="user-mini-popover__username">
                  @{shownUser.username || "unknown"}
                </p>

                <p className={`profile-presence ${isOnline ? "online" : ""}`} title={presenceLabel}>
                  <span className={`profile-presence-dot ${isOnline ? "online" : "offline"}`} aria-hidden />
                  <span className="truncate">{presenceLabel}</span>
                </p>
              </div>
            </div>

            {shownUser.bio && (
              <p className="user-mini-popover__bio">{shownUser.bio}</p>
            )}

            {(birthdayLabel || joinedLabel) && (
              <div className="user-mini-popover__meta">
                {birthdayLabel && (
                  <p className="user-mini-meta-row">
                    <span className="user-mini-meta-row__label">День рождения</span>
                    <span className="user-mini-meta-row__value">{birthdayLabel}</span>
                  </p>
                )}
                {joinedLabel && (
                  <p className="user-mini-meta-row compact">
                    <span className="user-mini-meta-row__label">В семье с</span>
                    <span className="user-mini-meta-row__value">{joinedLabel}</span>
                  </p>
                )}
              </div>
            )}
            {shownUser.user_id && !shownUser.is_bot && (
              <RecentBadges
                key={`${shownFamilyId}:${shownUser.user_id}`}
                familyId={shownFamilyId}
                userId={shownUser.user_id}
              />
            )}
          </div>
        </div>
      </div>
    </div>,
    portalRoot,
  );
}
