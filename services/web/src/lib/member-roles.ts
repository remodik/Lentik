import type { FamilyRole } from "./api";

const ADMINISTRATOR_BIT = 1 << 31;

export function isRoleLocked(role: Pick<FamilyRole, "slug" | "permissions">, canAssignOwner: boolean) {
  return !canAssignOwner && (role.slug === "owner" || (role.permissions & ADMINISTRATOR_BIT) !== 0);
}

type Assignments = Record<string, string[]>;

// Открытое меню сохраняет обработчики до закрытия. Для каждого участника
// следующий PUT собирается только после подтверждения предыдущего.
export function createRoleEditor(
  save: (userId: string, ids: string[]) => Promise<string[]>,
  changed: (assignments: Assignments, before: string[], after: string[]) => void,
) {
  let assignments: Assignments = {};
  const pending = new Map<string, Promise<void>>();

  function replace(userId: string, ids: string[]) {
    const before = assignments[userId] ?? [];
    assignments = { ...assignments, [userId]: ids };
    changed(assignments, before, ids);
  }

  async function toggle(userId: string, roleId: string, next: boolean) {
    const previous = pending.get(userId) ?? Promise.resolve();
    const update = previous.catch(() => {
      // Ошибку покажет исходный обработчик. Продолжаем с сохранённым набором.
    }).then(async () => {
      const ids = new Set(assignments[userId]);
      if (next) ids.add(roleId);
      else ids.delete(roleId);
      replace(userId, await save(userId, [...ids]));
    });
    pending.set(userId, update);
    try {
      await update;
    } finally {
      if (pending.get(userId) === update) pending.delete(userId);
    }
  }

  return {
    load(initial: Assignments) { assignments = initial; },
    replace,
    toggle,
  };
}
