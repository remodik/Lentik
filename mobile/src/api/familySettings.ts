export type FamilyRights = {
  chats?: Record<string, number>;
  channels?: Record<string, number>;
  base: number;
  is_owner: boolean;
  is_administrator: boolean;
};

export const familyPermission = {
  roles: 2 ** 11,
  kick: 2 ** 12,
  invite: 2 ** 13,
  manage: 2 ** 14,
  audit: 2 ** 15,
  admin: 2 ** 31,
};

export function allowed(rights: FamilyRights, bit: number) {
  return rights.is_owner || rights.is_administrator || (rights.base & bit) !== 0;
}

export type FamilyRole = {
  id: string;
  slug: string | null;
  name: string;
  color: string;
  priority: number;
  permissions: number;
  is_everyone: boolean;
  is_system: boolean;
  member_count: number;
};

export function canAssign(rights: FamilyRights, role: FamilyRole) {
  if (role.is_everyone) return false;
  if (role.slug === "owner") return rights.is_owner;
  if (role.permissions & familyPermission.admin) return rights.is_owner;
  return rights.is_owner || rights.is_administrator || (role.permissions & ~rights.base) === 0;
}

// В JS побитовые операции дают знаковый int32. Сервер принимает только неотрицательные маски.
export function togglePermission(mask: number, bit: number) {
  return (mask ^ bit) >>> 0;
}

export function inviteToken(value: string) {
  const input = value.trim();
  const token = /^https?:\/\/[^\s/?#]+\/(?:onboarding|join)\/?\?/i.test(input)
    ? input.split("#")[0].split("?")[1].split("&").find(item => item.startsWith("token="))?.slice(6)
    : input;
  return token && /^[A-Za-z0-9_-]{16,128}$/.test(token) ? token : null;
}

export function inRange(value: string, min: number, max: number) {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}
