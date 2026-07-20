"use client";

import {
  AtSign,
  Ban,
  ExternalLink,
  Hash,
  Shield,
  ShieldOff,
  User as UserIcon,
  UserMinus,
} from "lucide-react";
import type { ContextMenuCheck, ContextMenuEntry, ContextMenuSubmenu } from "@/components/ContextMenu";
import { hasBit, PERM } from "@/lib/usePermissions";
import type { FamilyRole, MyEffectivePermissions } from "@/lib/api";

// Тот же бит, что в MemberRolesModal: в int32-арифметике JS сравнение работает
// и для значения 1<<31, приходящего с бэкенда как 2147483648.
const ADMINISTRATOR_BIT = 1 << 31;

/** Данные для быстрой выдачи ролей прямо из контекстного меню (как в Discord). */
export type UserMenuRolesData = {
  /** Все роли семьи (включая пресеты). */
  all: FamilyRole[];
  /** Текущие роли участника (ids). */
  memberRoleIds: string[];
  /** true — зритель может выдавать owner/ADMINISTRATOR-роли (только владелец). */
  canAssignOwner: boolean;
  /** Переключение одной роли. Reject → галочка в меню откатится. */
  onToggle: (role: FamilyRole, next: boolean) => void | Promise<void>;
};

export type UserMenuTarget = {
  user_id: string;
  display_name: string;
  username: string;
  role?: "owner" | "member";
  is_developer?: boolean;
  is_banned?: boolean;
};

export type UserMenuActions = {
  openProfile?: () => void;
  mention?: () => void;
  manageRoles?: () => void;
  openInAdmin?: () => void;
  kick?: () => void;
  ban?: () => void;
  unban?: () => void;
};

/**
 * Строит пункты контекстного меню пользователя, рендеря каждый
 * по правам зрителя. Переиспользуется в списке участников и в чате (аватар/автор).
 */
export function buildUserMenuEntries({
  target,
  meId,
  perms,
  actions,
  roles,
}: {
  target: UserMenuTarget;
  meId: string;
  perms: MyEffectivePermissions | null;
  actions: UserMenuActions;
  /** Если передано — вместо пункта «Управлять ролями» появится подменю
   * «Роли» с быстрым переключением (сам пункт-редактор уедет внутрь). */
  roles?: UserMenuRolesData;
}): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [];
  const isSelf = target.user_id === meId;
  const isDeveloperViewer = !!perms?.is_developer;
  const ownerOrAdmin = !!perms && (perms.is_owner || perms.is_administrator);
  const baseBits = perms?.base ?? 0;
  const canKick = ownerOrAdmin || hasBit(baseBits, PERM.KICK_MEMBERS);
  const canManageRoles = ownerOrAdmin || hasBit(baseBits, PERM.MANAGE_ROLES);

  if (actions.openProfile) {
    entries.push({ label: "Профиль", icon: UserIcon, onClick: actions.openProfile });
  }
  if (actions.mention && !isSelf) {
    entries.push({ label: "Упомянуть", icon: AtSign, onClick: actions.mention });
  }
  if (canManageRoles && !isSelf && roles && roles.all.length > 0) {
    // Быстрая выдача ролей прямо из меню (как в Discord). Правила зеркалят
    // серверные (см. set_member_roles): @everyone не переключается, owner- и
    // ADMINISTRATOR-роли — только текущему владельцу.
    const memberRoleIds = new Set(roles.memberRoleIds);
    const checks: ContextMenuCheck[] = roles.all
      .filter((r) => !r.is_everyone)
      .sort((a, b) => a.priority - b.priority)
      .map((r) => {
        const lockedByOwnerRule =
          (r.slug === "owner" || (r.permissions & ADMINISTRATOR_BIT) !== 0) &&
          !roles.canAssignOwner;
        return {
          type: "check",
          label: r.name,
          color: r.color,
          checked: memberRoleIds.has(r.id),
          disabled: lockedByOwnerRule,
          hint: lockedByOwnerRule ? "только владелец" : undefined,
          onToggle: (next) => roles.onToggle(r, next),
        };
      });

    const submenu: ContextMenuSubmenu = {
      type: "submenu",
      label: "Роли",
      icon: Shield,
      entries: actions.manageRoles
        ? [
            ...checks,
            { type: "separator" },
            { label: "Управлять ролями…", icon: Shield, onClick: actions.manageRoles },
          ]
        : checks,
    };
    entries.push(submenu);
  } else if (canManageRoles && actions.manageRoles && !isSelf) {
    entries.push({ label: "Управлять ролями", icon: Shield, onClick: actions.manageRoles });
  }
  if (isDeveloperViewer) {
    entries.push({
      label: "Копировать ID",
      icon: Hash,
      onClick: () => void navigator.clipboard?.writeText(target.user_id),
    });
    if (actions.openInAdmin) {
      entries.push({
        label: "Открыть в админке",
        icon: ExternalLink,
        onClick: actions.openInAdmin,
      });
    }
  }

  const danger: ContextMenuEntry[] = [];
  if (canKick && actions.kick && !isSelf && target.role !== "owner") {
    danger.push({
      label: "Исключить из семьи",
      icon: UserMinus,
      danger: true,
      onClick: actions.kick,
    });
  }
  if (isDeveloperViewer && !isSelf && !target.is_developer) {
    if (target.is_banned && actions.unban) {
      danger.push({ label: "Разбанить", icon: ShieldOff, onClick: actions.unban });
    }
    if (!target.is_banned && actions.ban) {
      danger.push({
        label: "Забанить в приложении",
        icon: Ban,
        danger: true,
        onClick: actions.ban,
      });
    }
  }

  if (danger.length > 0) {
    if (entries.length > 0) entries.push({ type: "separator" });
    entries.push(...danger);
  }
  return entries;
}
