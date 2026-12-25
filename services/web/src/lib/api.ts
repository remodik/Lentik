import { apiFetch, normalizeApiPayload } from "@/lib/api-base";

// `detail` хранит сырой payload из поля detail ответа (может быть объектом —
// например, структурированный бан {code, reason, expires_at}).
export type ApiError = Error & { status?: number; detail?: unknown };

// Стандартные ошибки Pydantic локализуем по типу и полю. Произвольные
// сообщения валидаторов могут включать технические данные или сам ввод.
const validatorMessages = new Map([
  ["PIN должен быть от 4 до 8 цифр", "PIN должен содержать от 4 до 8 цифр"],
  ["Дата рождения не может быть в будущем", "Дата рождения не может быть в будущем"],
  ["Укажите корректную дату рождения", "Проверьте дату рождения"],
  ["Splits sum must equal amount", "Сумма долей должна совпадать с суммой расхода"],
  ["Title must not be empty", "Введите название"],
  ["Currency must not be empty", "Укажите валюту"],
  ["Duplicate user in splits", "Укажите каждого участника только один раз"],
]);

function validationMessage(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return;
  const { type, loc, msg } = error as { type?: string; loc?: unknown; msg?: unknown };
  if (typeof msg === "string") {
    const known = validatorMessages.get(msg.replace(/^Value error, /, "").trim().replace(/\.+$/, ""));
    if (known) return known;
  }
  const field = Array.isArray(loc) ? loc.at(-1) : undefined;
  switch (field) {
    case "username": return type === "string_too_long" ? "Сократите логин до 64 символов" : "Проверьте логин";
    case "display_name": return "Укажите имя длиной до 64 символов";
    case "birthday": return "Проверьте дату рождения";
    case "pin":
    case "current_pin": return "PIN должен содержать от 4 до 8 цифр";
    case "code": return "Проверьте код подтверждения";
    case "reminder_minutes": return "Укажите время напоминания от 1 минуты до 30 дней";
  }
  if (type === "missing") return "Заполните обязательные поля";
}

async function request<T>(
  path: string,
  { normalizeUrls = true, ...options }: RequestInit & { normalizeUrls?: boolean } = {},
): Promise<T> {
  const res = await apiFetch(path, {
    cache: "no-store",
    ...options,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Ошибка сервера" }));
    const apiError: ApiError = new Error("Ошибка сервера");
    apiError.status = res.status;
    apiError.detail = err.detail;

    if (res.status >= 500) {
      apiError.message = "Lentik временно недоступен. Повторите попытку чуть позже.";
      throw apiError;
    }
    if (Array.isArray(err.detail)) {
      const messages = new Set(err.detail.map(validationMessage).filter(Boolean));
      apiError.message = messages.size
        ? Array.from(messages).join(". ") + "."
        : "Проверьте заполненные поля и повторите попытку.";
      throw apiError;
    }
    if (err.detail && typeof err.detail === "object") {
      // Структурированный detail (объект) — message оставляем человекочитаемым,
      // вызывающий код разбирает err.detail сам.
      apiError.message = (err.detail as { reason?: string }).reason ?? "Ошибка сервера";
      throw apiError;
    }
    apiError.message = err.detail ?? "Ошибка сервера";
    throw apiError;
  }

  if (res.status === 204) return undefined as T;
  const payload = await res.json();
  return (normalizeUrls ? normalizeApiPayload(payload) : payload) as T;
}

export type AchievementProgress = {
  id: string;
  name: string;
  description: string;
  icon: string;
  current: number;
  target: number;
  unlocked_at: string | null;
};

export type FamilyAchievements = {
  catalog: AchievementProgress[];
  leaderboard: {
    user_id: string;
    display_name: string;
    avatar_url: string | null;
    badges: { achievement_id: string; unlocked_at: string }[];
  }[];
};

export type RecentAchievementBadge = {
  achievement_id: string;
  unlocked_at: string;
  name: string;
  icon: string;
};

export function getRecentAchievements(familyId: string, userId: string, signal?: AbortSignal) {
  return request<RecentAchievementBadge[]>(
    `/families/${familyId}/achievements/members/${userId}/recent`,
    { signal },
  );
}

export function getAchievements(familyId: string, signal?: AbortSignal) {
  return request<FamilyAchievements>(`/families/${familyId}/achievements`, { signal });
}

export function register(
  display_name: string,
  username: string,
  pin: string,
  birthday: string,
) {
  return request<{ user_id: string }>("/auth/register", {
    method: "POST",
    body: JSON.stringify({ display_name, username, pin, birthday }),
  });
}

export function loginByPin(username: string, pin: string) {
  return request<
    { user_id: string; requires_2fa?: false } | { requires_2fa: true; challenge_token: string }
  >("/auth/pin", {
    method: "POST",
    body: JSON.stringify({ username, pin }),
  });
}

export const twoFactorApi = {
  setup: () => request<{ secret: string; otpauth_uri: string }>("/auth/2fa/setup", {
    method: "POST",
    normalizeUrls: false,
  }),
  confirm: (current_pin: string, code: string) => request<{ backup_codes: string[] }>("/auth/2fa/confirm", {
    method: "POST",
    body: JSON.stringify({ current_pin, code }),
  }),
  disable: (current_pin: string, code: string) => request<void>("/auth/2fa/disable", {
    method: "POST",
    body: JSON.stringify({ current_pin, code }),
  }),
  verify: (challenge_token: string, code: string) => request<{ user_id: string }>("/auth/2fa/verify", {
    method: "POST",
    body: JSON.stringify({ challenge_token, code }),
  }),
};

export async function logout() {
  // Сервер сам сдвигает password_changed_at (logout-everywhere) и удаляет
  // httpOnly-cookie. На фронте чистить нечего — токен в localStorage не хранится.
  await request<void>("/auth/logout", { method: "POST" });
}

export function joinByInvite(
  token: string,
  display_name: string,
  pin: string,
  birthday: string,
) {
  return request<{ user_id: string; family_id: string }>("/auth/invite", {
    method: "POST",
    body: JSON.stringify({ token, display_name, pin, birthday }),
  });
}

export type UiMode = "simple" | "advanced" | "expert";

export type Me = {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  birthday: string | null;
  is_online?: boolean;
  last_seen_at?: string | null;
  created_at: string;
  ui_mode?: UiMode;
  is_developer?: boolean;
  two_factor_enabled?: boolean;
};

export function updateUiMode(mode: UiMode) {
  return request<Me>("/me", {
    method: "PATCH",
    body: JSON.stringify({ ui_mode: mode }),
  });
}

// ─── Роли и права ──────────────────────────────────────────────────────────

export type FamilyRole = {
  id: string;
  family_id: string;
  slug: string | null;
  name: string;
  color: string;
  priority: number;
  permissions: number; // битовое поле (BigInt в JS = number с ограничением,
                      // но влезает до 2^53; admin-бит 1<<62 храним как строку
                      // ниже).
  is_preset: boolean;
  is_everyone: boolean;
  is_system: boolean;
  created_at: string;
  member_count: number;
};

export type PermissionBit = {
  bit: number;
  label: string;
  description: string;
};

export type PermissionGroup = {
  name: string;
  perms: PermissionBit[];
};

export type PermissionsCatalog = {
  groups: PermissionGroup[];
};

export function getRoles(familyId: string) {
  return request<FamilyRole[]>(`/families/${familyId}/roles`);
}

export function getPermissionsCatalog(familyId: string) {
  return request<PermissionsCatalog>(`/families/${familyId}/permissions/catalog`);
}

export function createRole(
  familyId: string,
  data: { name: string; color?: string; priority?: number; permissions?: number },
) {
  return request<FamilyRole>(`/families/${familyId}/roles`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateRole(
  familyId: string,
  roleId: string,
  data: { name?: string; color?: string; priority?: number; permissions?: number },
) {
  return request<FamilyRole>(`/families/${familyId}/roles/${roleId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function reorderRoles(familyId: string, orderedIds: string[]) {
  return request<FamilyRole[]>(`/families/${familyId}/roles/reorder`, {
    method: "PUT",
    body: JSON.stringify({ ordered_ids: orderedIds }),
  });
}

export function deleteRole(familyId: string, roleId: string) {
  return request<void>(`/families/${familyId}/roles/${roleId}`, {
    method: "DELETE",
  });
}

export function setMemberRoles(familyId: string, userId: string, roleIds: string[]) {
  return request<FamilyRole[]>(
    `/families/${familyId}/members/${userId}/roles`,
    {
      method: "PUT",
      body: JSON.stringify({ role_ids: roleIds }),
    },
  );
}

export function getMemberRoles(familyId: string, userId: string) {
  return request<FamilyRole[]>(`/families/${familyId}/members/${userId}/roles`);
}

/** Map user_id → [role_id]. Один запрос вместо N. */
export function getAllMemberRoles(familyId: string) {
  return request<Record<string, string[]>>(`/families/${familyId}/members/roles`);
}

// ─── Permission overrides на каналы/чаты ───────────────────────────────────

export type PermissionOverride = {
  subject_type: "role" | "member";
  role_id: string | null;
  user_id: string | null;
  allow: number;
  deny: number;
};

export function getChannelOverrides(familyId: string, channelId: string) {
  return request<PermissionOverride[]>(
    `/families/${familyId}/channels/${channelId}/permissions`,
  );
}

export function setChannelOverride(
  familyId: string,
  channelId: string,
  roleId: string,
  data: { allow: number; deny: number },
) {
  return request<PermissionOverride>(
    `/families/${familyId}/channels/${channelId}/permissions/roles/${roleId}`,
    { method: "PUT", body: JSON.stringify(data) },
  );
}

export function deleteChannelOverride(
  familyId: string,
  channelId: string,
  roleId: string,
) {
  return request<void>(
    `/families/${familyId}/channels/${channelId}/permissions/roles/${roleId}`,
    { method: "DELETE" },
  );
}

export function setChannelMemberOverride(
  familyId: string,
  channelId: string,
  userId: string,
  data: { allow: number; deny: number },
) {
  return request<PermissionOverride>(
    `/families/${familyId}/channels/${channelId}/permissions/members/${userId}`,
    { method: "PUT", body: JSON.stringify(data) },
  );
}

export function deleteChannelMemberOverride(
  familyId: string,
  channelId: string,
  userId: string,
) {
  return request<void>(
    `/families/${familyId}/channels/${channelId}/permissions/members/${userId}`,
    { method: "DELETE" },
  );
}

export function getChatOverrides(familyId: string, chatId: string) {
  return request<PermissionOverride[]>(
    `/families/${familyId}/chats/${chatId}/permissions`,
  );
}

export function setChatOverride(
  familyId: string,
  chatId: string,
  roleId: string,
  data: { allow: number; deny: number },
) {
  return request<PermissionOverride>(
    `/families/${familyId}/chats/${chatId}/permissions/roles/${roleId}`,
    { method: "PUT", body: JSON.stringify(data) },
  );
}

export function deleteChatOverride(
  familyId: string,
  chatId: string,
  roleId: string,
) {
  return request<void>(
    `/families/${familyId}/chats/${chatId}/permissions/roles/${roleId}`,
    { method: "DELETE" },
  );
}

export function setChatMemberOverride(
  familyId: string,
  chatId: string,
  userId: string,
  data: { allow: number; deny: number },
) {
  return request<PermissionOverride>(
    `/families/${familyId}/chats/${chatId}/permissions/members/${userId}`,
    { method: "PUT", body: JSON.stringify(data) },
  );
}

export function deleteChatMemberOverride(
  familyId: string,
  chatId: string,
  userId: string,
) {
  return request<void>(
    `/families/${familyId}/chats/${chatId}/permissions/members/${userId}`,
    { method: "DELETE" },
  );
}

export type MyEffectivePermissions = {
  base: number;
  is_owner: boolean;
  is_developer?: boolean;
  is_administrator: boolean;
  chats: Record<string, number>;
  channels: Record<string, number>;
};

// ─── Бан: тип структурированного detail из 403 ──────────────────────────────

export type BanDetail = {
  code: "account_banned";
  reason: string | null;
  expires_at: string | null;
};

export function parseBanDetail(detail: unknown): BanDetail | null {
  if (
    detail &&
    typeof detail === "object" &&
    (detail as { code?: string }).code === "account_banned"
  ) {
    return detail as BanDetail;
  }
  return null;
}

export function isAccountBannedError(error: unknown): boolean {
  const response = error as ApiError | undefined;
  return response?.status === 403 && parseBanDetail(response.detail) !== null;
}

export function sessionCheckMessage(error: unknown): string {
  return (error as ApiError)?.status === 403
    ? "Не удалось подтвердить доступ. Повторите попытку позже."
    : "Проверьте подключение и повторите попытку.";
}

/** Человекочитаемое сообщение о бане для UI. */
export function formatBanMessage(ban: BanDetail): string {
  const reason = ban.reason?.trim() || "Причина не указана";
  let term: string;
  if (ban.expires_at) {
    const d = new Date(ban.expires_at);
    term = Number.isNaN(d.getTime())
      ? "до указанного срока"
      : `до ${d.toLocaleString("ru-RU")}`;
  } else {
    term = "навсегда";
  }
  return `Аккаунт заблокирован (${term}). Причина: ${reason}`;
}

export function getMyEffectivePermissions(familyId: string) {
  return request<MyEffectivePermissions>(
    `/families/${familyId}/me/permissions`,
  );
}

// ─── Журнал аудита ─────────────────────────────────────────────────────────

export type AuditLogEntry = {
  id: string;
  actor_id: string | null;
  actor_display_name: string | null;
  actor_username: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export function getAuditLog(
  familyId: string,
  opts?: { limit?: number; before?: string; action?: string },
) {
  const params = new URLSearchParams();
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.before) params.set("before", opts.before);
  if (opts?.action) params.set("action", opts.action);
  const qs = params.toString();
  return request<AuditLogEntry[]>(
    `/families/${familyId}/audit-log${qs ? `?${qs}` : ""}`,
  );
}

export type MyFamily = {
  family_id: string;
  family_name: string;
  role: "owner" | "member";
  joined_at: string;
};

export function getMe() {
  return request<Me>("/me");
}

export function getMyFamilies() {
  return request<any[]>("/me/families").then((rows) =>
    rows
      .map((row): MyFamily => {
        const role: MyFamily["role"] = row.role === "owner" ? "owner" : "member";
        return {
          family_id: row.family_id ?? row.id ?? "",
          family_name: row.family_name ?? row.name ?? "Семья",
          role,
          joined_at: row.joined_at ?? row.created_at ?? new Date().toISOString(),
        };
      })
      .filter((row) => row.family_id),
  );
}

export function leaveFamily(familyId: string) {
  return request<void>(`/me/families/${familyId}`, { method: "DELETE" });
}

export type FamilyMember = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  birthday: string | null;
  is_online?: boolean;
  last_seen_at?: string | null;
  role: "owner" | "member";
  is_developer?: boolean;
  is_banned?: boolean;
  is_bot?: boolean;
  joined_at: string;
};

export type Family = {
  id: string;
  name: string;
  created_at: string;
  members: FamilyMember[];
};

export function getFamily(familyId: string) {
  return request<Family>(`/families/${familyId}`);
}

export function createFamily(name: string) {
  return request<{ id: string; name: string; created_at: string }>("/families", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function renameFamily(familyId: string, name: string) {
  return request<{ id: string; name: string; created_at: string }>(
    `/families/${familyId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ name }),
    },
  );
}

export function kickMember(familyId: string, userId: string) {
  return request<void>(`/families/${familyId}/members/${userId}`, { method: "DELETE" });
}

export function deleteFamily(familyId: string) {
  return request<void>(`/families/${familyId}`, { method: "DELETE" });
}

// ─── Модерация ─────────────────────────────────────────────────────────────

export type ModerationSettings = {
  invite_max_active: number;
  slowmode_default_seconds: number;
  banned_words: string[];
  max_message_length: number;
};

export function getModeration(familyId: string) {
  return request<ModerationSettings>(`/families/${familyId}/moderation`);
}

export function updateModeration(familyId: string, data: ModerationSettings) {
  return request<ModerationSettings>(`/families/${familyId}/moderation`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export function transferOwnership(familyId: string, userId: string) {
  return request<Family>(`/families/${familyId}/transfer-ownership`, {
    method: "POST",
    body: JSON.stringify({ user_id: userId }),
  });
}

export function buildFamilyInviteLink(token: string) {
  const encoded = encodeURIComponent(token);
  if (typeof window === "undefined") return `/onboarding?token=${encoded}`;
  const url = new URL("/onboarding", window.location.origin);
  url.searchParams.set("token", token);
  return url.toString();
}

export function createInvite(
  familyId: string,
  expiresInHours = 72,
  revokePrevious = false,
  maxUses = 1,
) {
  return request<{
    token: string;
    expires_at: string;
    max_uses: number;
    uses_count: number;
    join_url: string;
  }>("/invites", {
    method: "POST",
    body: JSON.stringify({
      family_id: familyId,
      expires_in_hours: expiresInHours,
      max_uses: maxUses,
      revoke_previous: revokePrevious,
    }),
  });
}

export function joinFamilyByToken(token: string) {
  return request<{ family_id: string }>("/families/join", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export type ChatPinnedMessagePreview = {
  preview_text: string;
  author_display_name: string | null;
  created_at: string;
};

export type Chat = {
  id: string;
  name: string;
  family_id: string;
  description?: string | null;
  slow_mode_seconds?: number;
  is_18plus?: boolean;
  pinned_message_id?: string | null;
  pinned_message?: ChatPinnedMessagePreview | null;
  created_at: string;
};

export type ChatSettingsUpdate = {
  name?: string;
  description?: string | null;
  slow_mode_seconds?: number;
  is_18plus?: boolean;
};

export function updateChat(
  familyId: string,
  chatId: string,
  data: ChatSettingsUpdate,
) {
  return request<Chat>(`/families/${familyId}/chats/${chatId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export type ReactionSummary = {
  emoji: string;
  count: number;
  user_ids: string[];
};

export type ReaderInfo = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
};

// ── Интерактивные компоненты сообщений (Phase 3) ───────────────────────────
export type MsgButton = {
  type: "button";
  custom_id: string;
  label: string;
  style: "primary" | "secondary" | "danger";
  disabled?: boolean;
};
export type MsgSelectOption = { label: string; value: string };
export type MsgSelect = {
  type: "select";
  custom_id: string;
  placeholder?: string | null;
  options: MsgSelectOption[];
  min_values?: number;
  max_values?: number;
  disabled?: boolean;
};
export type MsgActionRow = { type: "row"; components: (MsgButton | MsgSelect)[] };

export type Message = {
  system_event?: "call_missed" | "call_ended" | null;
  id: string;
  chat_id: string;
  author_id: string | null;
  author_username: string | null;
  author_display_name: string | null;
  text: string;
  edited: boolean;
  reply_to_id: string | null;
  mentions: string[];
  attachments: MessageAttachment[];
  components?: MsgActionRow[];
  reactions?: ReactionSummary[];
  readers?: ReaderInfo[];
  created_at: string;
};

export function sendInteraction(
  familyId: string,
  chatId: string,
  messageId: string,
  data: { custom_id: string; type: "button" | "select"; values?: string[] },
) {
  return request<{ interaction_id: string }>(
    `/families/${familyId}/chats/${chatId}/messages/${messageId}/interactions`,
    { method: "POST", body: JSON.stringify(data) },
  );
}

// ── Модалки бота (Phase 3b) ──────────────────────────────────────────────

export type ModalTextInput = {
  custom_id: string;
  label: string;
  style: "short" | "paragraph";
  placeholder?: string | null;
  value?: string | null;
  required?: boolean;
  max_length?: number;
};

export type ModalSpec = {
  custom_id: string;
  title: string;
  inputs: ModalTextInput[];
};

export function submitModal(
  familyId: string,
  chatId: string,
  messageId: string,
  interactionId: string,
  values: Record<string, string>,
) {
  return request<{ interaction_id: string }>(
    `/families/${familyId}/chats/${chatId}/messages/${messageId}/interactions/${interactionId}/submit`,
    { method: "POST", body: JSON.stringify({ values }) },
  );
}

export type MessageSearchResult = {
  id: string;
  author_display_name: string | null;
  snippet: string;
  created_at: string;
  has_attachments: boolean;
  is_empty: boolean;
};

export type MessageAttachment = {
  kind: "image" | "video" | "file" | "voice";
  url: string;
  file_name: string;
  file_size: number | null;
  content_type: string | null;
};

export function getChats(familyId: string) {
  return request<Chat[]>(`/families/${familyId}/chats`);
}

export function pinChatMessage(
  familyId: string,
  chatId: string,
  messageId: string,
) {
  return request<Chat>(`/families/${familyId}/chats/${chatId}/pin`, {
    method: "POST",
    body: JSON.stringify({ message_id: messageId }),
  });
}

export function unpinChatMessage(familyId: string, chatId: string) {
  return request<Chat>(`/families/${familyId}/chats/${chatId}/pin`, {
    method: "DELETE",
  });
}

export function getMessages(
  familyId: string,
  chatId: string,
  options?: { limit?: number; beforeId?: string; signal?: AbortSignal },
) {
  const params = new URLSearchParams();
  if (options?.limit) params.set("limit", String(options.limit));
  if (options?.beforeId) params.set("before_id", options.beforeId);

  const suffix = params.size > 0 ? `?${params.toString()}` : "";
  return request<Message[]>(`/families/${familyId}/chats/${chatId}/messages${suffix}`, { signal: options?.signal });
}

export function searchChatMessages(
  familyId: string,
  chatId: string,
  query: string,
) {
  const params = new URLSearchParams({ q: query });
  return request<MessageSearchResult[]>(
    `/families/${familyId}/chats/${chatId}/messages/search?${params.toString()}`,
  );
}

export function sendMessage(
  familyId: string,
  chatId: string,
  text: string,
  replyToId?: string | null,
) {
  return request<Message>(`/families/${familyId}/chats/${chatId}/messages`, {
    method: "POST",
    body: JSON.stringify({ text, reply_to_id: replyToId ?? null }),
  });
}

export function sendMessageWithFiles(
  familyId: string,
  chatId: string,
  files: File[],
  text?: string,
) {
  const form = new FormData();
  files.forEach((file) => form.append("files", file));
  if (text && text.trim()) form.append("text", text.trim());

  return request<Message>(`/families/${familyId}/chats/${chatId}/messages/attachments`, {
    method: "POST",
    body: form,
  });
}

export function editMessage(familyId: string, chatId: string, messageId: string, text: string) {
  return request<Message>(`/families/${familyId}/chats/${chatId}/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify({ text }),
  });
}

export function deleteMessage(familyId: string, chatId: string, messageId: string) {
  return request<void>(`/families/${familyId}/chats/${chatId}/messages/${messageId}`, {
    method: "DELETE",
  });
}

export function deleteChat(familyId: string, chatId: string) {
  return request<void>(`/families/${familyId}/chats/${chatId}`, {
    method: "DELETE",
  });
}

export function addReaction(
  familyId: string,
  chatId: string,
  messageId: string,
  emoji: string,
) {
  return request<void>(
    `/families/${familyId}/chats/${chatId}/messages/${messageId}/reactions`,
    {
      method: "POST",
      body: JSON.stringify({ emoji }),
    },
  );
}

export function removeReaction(
  familyId: string,
  chatId: string,
  messageId: string,
  emoji: string,
) {
  return request<void>(
    `/families/${familyId}/chats/${chatId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`,
    {
      method: "DELETE",
    },
  );
}

export function markMessagesRead(
  familyId: string,
  chatId: string,
  messageIds: string[],
) {
  return request<void>(`/families/${familyId}/chats/${chatId}/messages/read`, {
    method: "POST",
    body: JSON.stringify({ message_ids: messageIds }),
  });
}

export type Channel = {
  id: string;
  family_id: string;
  name: string;
  description: string | null;
  slow_mode_seconds?: number;
  is_18plus?: boolean;
  created_by: string | null;
  created_at: string;
};

export type ChannelSettingsUpdate = {
  name?: string;
  description?: string | null;
  slow_mode_seconds?: number;
  is_18plus?: boolean;
};

export function updateChannel(
  familyId: string,
  channelId: string,
  data: ChannelSettingsUpdate,
) {
  return request<Channel>(`/families/${familyId}/channels/${channelId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export type Post = {
  id: string;
  channel_id: string;
  author_id: string | null;
  text: string;
  media_urls: string[] | null;
  created_at: string;
};

// ── Боты (Dev API, Фаза 1) ──────────────────────────────────────────────────
export type Bot = {
  id: string;
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  description: string | null;
  owner_id: string;
  token_prefix: string;
  created_at: string;
};

// Сырой токен приходит только при создании/перевыпуске — показать один раз.
export type BotWithToken = Bot & { token: string };

export function getBots(familyId: string) {
  return request<Bot[]>(`/families/${familyId}/bots`);
}

export function createBot(
  familyId: string,
  data: { display_name: string; username: string; description?: string | null },
) {
  return request<BotWithToken>(`/families/${familyId}/bots`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function regenerateBotToken(familyId: string, botId: string) {
  return request<BotWithToken>(`/families/${familyId}/bots/${botId}/token`, {
    method: "POST",
  });
}

export function deleteBot(familyId: string, botId: string) {
  return request<void>(`/families/${familyId}/bots/${botId}`, {
    method: "DELETE",
  });
}

// ── Готовые (пресет) боты ────────────────────────────────────────────────

export type Preset = {
  key: string;
  title: string;
  description: string;
  emoji: string;
  enabled: boolean;
  configured: boolean;
  target_chat_id: string | null;
  bot_user_id: string | null;
  bot_display_name: string | null;
  hour: number;
  tz_offset_minutes: number;
  last_run_at: string | null;
};

export function getPresets(familyId: string) {
  return request<Preset[]>(`/families/${familyId}/presets`);
}

export function updatePreset(
  familyId: string,
  key: string,
  data: {
    enabled?: boolean;
    target_chat_id?: string | null;
    hour?: number;
    tz_offset_minutes?: number;
  },
) {
  return request<Preset>(`/families/${familyId}/presets/${key}`, {
    method: "PUT",
    body: JSON.stringify(data),
  });
}

export function deleteChannel(familyId: string, channelId: string) {
  return request<void>(`/families/${familyId}/channels/${channelId}`, {
    method: "DELETE",
  });
}

export function getChannels(familyId: string) {
  return request<Channel[]>(`/families/${familyId}/channels`);
}

export function createChannel(
  familyId: string,
  name: string,
  description?: string,
) {
  return request<Channel>(`/families/${familyId}/channels`, {
    method: "POST",
    body: JSON.stringify({ name, description: description?.trim() || null }),
  });
}

export function getPosts(
  familyId: string,
  channelId: string,
  limit = 20,
  offset = 0,
) {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return request<Post[]>(
    `/families/${familyId}/channels/${channelId}/posts?${params.toString()}`,
  );
}

export function createPost(familyId: string, channelId: string, text: string) {
  return request<Post>(`/families/${familyId}/channels/${channelId}/posts`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

export type GalleryItem = {
  id: string;
  family_id: string;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  media_type: "image" | "video" | "file";
  url: string;
  file_name: string | null;
  file_size: number | null;
  caption: string | null;
  created_at: string;
};

export function getGallery(familyId: string, limit = 50, offset = 0, signal?: AbortSignal) {
  return request<GalleryItem[]>(`/families/${familyId}/gallery?limit=${limit}&offset=${offset}`, { signal });
}

export type CalendarEvent = {
  id: string;
  family_id: string;
  created_by: string | null;
  creator_name: string | null;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string | null;
  color: "red" | "green" | "blue" | "yellow" | "purple" | "orange";
  reminder_minutes: number | null;
  created_at: string;
};

export type CalendarEventCreate = {
  title: string;
  description?: string | null;
  starts_at: string;
  ends_at?: string | null;
  color?: CalendarEvent["color"];
  reminder_minutes?: number | null;
};

export function getCalendarEvents(familyId: string, year?: number, month?: number, signal?: AbortSignal) {
  const params = year && month ? `?year=${year}&month=${month}` : "";
  return request<CalendarEvent[]>(`/families/${familyId}/calendar${params}`, { signal });
}

/** API фильтрует по месяцам UTC. В интерфейсе месяц локальный, нумерация с нуля. */
export async function getLocalCalendarEvents(
  familyId: string, year: number, month: number, signal?: AbortSignal,
) {
  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 1);
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  const requests = [];
  while (cursor < end) {
    requests.push(getCalendarEvents(familyId, cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, signal));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  const pages = await Promise.all(requests);
  const events = new Map<string, CalendarEvent>();
  for (const page of pages) {
    for (const event of page) {
      const time = Date.parse(event.starts_at);
      if (time >= start.getTime() && time < end.getTime()) events.set(event.id, event);
    }
  }
  return Array.from(events.values());
}

export function createCalendarEvent(familyId: string, data: CalendarEventCreate) {
  return request<CalendarEvent>(`/families/${familyId}/calendar`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateCalendarEvent(familyId: string, eventId: string, data: Partial<CalendarEventCreate>) {
  return request<CalendarEvent>(`/families/${familyId}/calendar/${eventId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteCalendarEvent(familyId: string, eventId: string) {
  return request<void>(`/families/${familyId}/calendar/${eventId}`, { method: "DELETE" });
}

export type ExpenseSplit = {
  user_id: string;
  share: number | string;
  user_display_name: string | null;
};

export type Expense = {
  id: string;
  family_id: string;
  created_by: string;
  created_by_name: string | null;
  title: string;
  amount: number | string;
  currency: string;
  paid_by: string;
  paid_by_name: string | null;
  splits: ExpenseSplit[];
  created_at: string;
  updated_at: string;
};

export type Balance = {
  user_id: string;
  display_name: string;
  balance: number | string;
};

export type ExpenseCreateRequest = {
  title: string;
  amount: number;
  currency?: string;
  paid_by: string;
  splits: Array<{
    user_id: string;
    share: number;
  }>;
};

export function getExpenses(familyId: string) {
  return request<Expense[]>(`/families/${familyId}/expenses`);
}

export function createExpense(familyId: string, data: ExpenseCreateRequest) {
  return request<Expense>(`/families/${familyId}/expenses`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function getBalances(familyId: string) {
  return request<Balance[]>(`/families/${familyId}/expenses/balance`);
}

export type Note = {
  id: string;
  family_id: string | null;
  author_id: string | null;
  title: string;
  content: string;
  is_personal: boolean;
  created_at: string;
  updated_at: string;
};

export function getNotes(familyId: string) {
  return request<Note[]>(`/families/${familyId}/notes`);
}

export function createNote(
  familyId: string,
  data: { title: string; content: string; is_personal: boolean },
) {
  return request<Note>(`/families/${familyId}/notes`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateNote(
  noteId: string,
  data: { title?: string; content?: string; is_personal?: boolean },
) {
  return request<Note>(`/notes/${noteId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteNote(noteId: string) {
  return request<void>(`/notes/${noteId}`, { method: "DELETE" });
}

export type ReminderRepeatRule = "none" | "daily" | "weekly" | "monthly";

export type Reminder = {
  id: string;
  family_id: string | null;
  author_id: string | null;
  author_name: string | null;
  title: string;
  notes: string | null;
  remind_at: string;
  is_personal: boolean;
  repeat_rule: ReminderRepeatRule;
  is_done: boolean;
  reminder_sent_at: string | null;
  created_at: string;
  updated_at: string;
};

export function getReminders(familyId: string, opts?: { upcoming?: boolean }) {
  const qs = opts?.upcoming ? "?upcoming=true" : "";
  return request<Reminder[]>(`/families/${familyId}/reminders${qs}`);
}

export function createReminder(
  familyId: string,
  data: {
    title: string;
    notes?: string | null;
    remind_at: string;
    is_personal?: boolean;
    repeat_rule?: ReminderRepeatRule;
  },
) {
  return request<Reminder>(`/families/${familyId}/reminders`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateReminder(
  reminderId: string,
  data: {
    title?: string;
    notes?: string | null;
    remind_at?: string;
    is_personal?: boolean;
    repeat_rule?: ReminderRepeatRule;
    is_done?: boolean;
  },
) {
  return request<Reminder>(`/reminders/${reminderId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function toggleReminderDone(reminderId: string) {
  return request<{ id: string; is_done: boolean; next_remind_at: string | null }>(
    `/reminders/${reminderId}/toggle-done`,
    { method: "POST" },
  );
}

export function deleteReminder(reminderId: string) {
  return request<void>(`/reminders/${reminderId}`, { method: "DELETE" });
}

export type TreeGender = "male" | "female" | "other" | "unknown";
export type TreeRelationType = "parent" | "spouse";

export type TreePerson = {
  id: string;
  family_id: string;
  user_id: string | null;
  display_name: string;
  avatar_url: string | null;
  gender: TreeGender;
  birth_date: string | null;
  death_date: string | null;
  bio: string | null;
  pos_x: number | null;
  pos_y: number | null;
  created_at: string;
};

export type TreeRelation = {
  id: string;
  family_id: string;
  person_a_id: string;
  person_b_id: string;
  relation_type: TreeRelationType;
  created_at: string;
};

export type FamilyTree = {
  persons: TreePerson[];
  relations: TreeRelation[];
};

export type TreePersonInput = {
  display_name: string;
  user_id?: string | null;
  avatar_url?: string | null;
  gender?: TreeGender;
  birth_date?: string | null;
  death_date?: string | null;
  bio?: string | null;
  pos_x?: number | null;
  pos_y?: number | null;
};

export type TreePersonUpdateInput = Partial<TreePersonInput> & {
  clear_user_link?: boolean;
  clear_birth_date?: boolean;
  clear_death_date?: boolean;
};

export function moveTreePerson(personId: string, pos_x: number, pos_y: number) {
  return request<TreePerson>(`/tree/persons/${personId}`, {
    method: "PATCH",
    body: JSON.stringify({ pos_x, pos_y }),
  });
}

export function getFamilyTree(familyId: string) {
  return request<FamilyTree>(`/families/${familyId}/tree`);
}

export function createTreePerson(familyId: string, data: TreePersonInput) {
  return request<TreePerson>(`/families/${familyId}/tree/persons`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function updateTreePerson(personId: string, data: TreePersonUpdateInput) {
  return request<TreePerson>(`/tree/persons/${personId}`, {
    method: "PATCH",
    body: JSON.stringify(data),
  });
}

export function deleteTreePerson(personId: string) {
  return request<void>(`/tree/persons/${personId}`, { method: "DELETE" });
}

export function createTreeRelation(
  familyId: string,
  data: {
    person_a_id: string;
    person_b_id: string;
    relation_type: TreeRelationType;
  },
) {
  return request<TreeRelation>(`/families/${familyId}/tree/relations`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function deleteTreeRelation(relationId: string) {
  return request<void>(`/tree/relations/${relationId}`, { method: "DELETE" });
}

export function sendVoiceMessage(familyId: string, chatId: string, blob: Blob) {
  const form = new FormData();
  form.append("file", blob, "voice.webm");
  return request<Message>(`/families/${familyId}/chats/${chatId}/messages/voice`, {
    method: "POST",
    body: form,
  });
}

// ─── Админ-панель (только для разработчика) ─────────────────────────────────

export type AdminUserRow = {
  id: string;
  username: string;
  display_name: string;
  is_developer: boolean;
  is_banned: boolean;
  ban_reason: string | null;
  ban_expires_at: string | null;
  is_online: boolean;
  family_count: number;
  created_at: string;
};

export type AdminFamilyRow = {
  id: string;
  name: string;
  member_count: number;
  created_at: string;
};

export type AdminStats = {
  users: number;
  families: number;
  messages: number;
  banned_users: number;
  uploads_bytes: number;
  users_delta_7d?: number;
  families_delta_7d?: number;
  messages_delta_7d?: number;
};

export type AdminAuditRow = {
  id: string;
  actor_id: string | null;
  actor_username: string | null;
  actor_display_name: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export type AdminUserFamily = {
  family_id: string;
  family_name: string;
  role: string;
};

export type AdminUserDetail = AdminUserRow & {
  last_seen_at: string | null;
  banned_at: string | null;
  families: AdminUserFamily[];
};

export type AdminFamilyMember = {
  user_id: string;
  username: string;
  display_name: string;
  role: string;
  is_online: boolean;
  is_banned: boolean;
  is_developer: boolean;
};

export type AdminFamilyDetail = AdminFamilyRow & {
  members: AdminFamilyMember[];
};

export function adminGetUsers(opts?: { q?: string; limit?: number; offset?: number }) {
  const params = new URLSearchParams();
  if (opts?.q) params.set("q", opts.q);
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.offset) params.set("offset", String(opts.offset));
  const qs = params.toString();
  return request<AdminUserRow[]>(`/admin/users${qs ? `?${qs}` : ""}`);
}

export function adminGetUser(userId: string) {
  return request<AdminUserDetail>(`/admin/users/${userId}`);
}

export function adminGetFamilies(opts?: { q?: string; limit?: number; offset?: number }) {
  const params = new URLSearchParams();
  if (opts?.q) params.set("q", opts.q);
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.offset) params.set("offset", String(opts.offset));
  const qs = params.toString();
  return request<AdminFamilyRow[]>(`/admin/families${qs ? `?${qs}` : ""}`);
}

export function adminGetFamily(familyId: string) {
  return request<AdminFamilyDetail>(`/admin/families/${familyId}`);
}

export function adminGetStats() {
  return request<AdminStats>("/admin/stats");
}

export function adminGetAudit(opts?: { limit?: number; offset?: number }) {
  const params = new URLSearchParams();
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.offset) params.set("offset", String(opts.offset));
  const qs = params.toString();
  return request<AdminAuditRow[]>(`/admin/audit${qs ? `?${qs}` : ""}`);
}

export function adminBanUser(
  userId: string,
  data: { reason: string; expires_at?: string | null },
) {
  return request<void>(`/admin/users/${userId}/ban`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function adminUnbanUser(userId: string) {
  return request<void>(`/admin/users/${userId}/unban`, { method: "POST" });
}

// ─── Капсулы времени ────────────────────────────────────────────────────────

export type TimeCapsule = {
  id: string;
  title: string;
  unlock_at: string;
  opened: boolean;
  created_by: string | null;
  created_at: string;
  total_entries: number;
  contributors: number;
  your_entries: number;
};

export type TimeCapsuleEntry = {
  id: string;
  author_id: string | null;
  author_display_name: string | null;
  text: string;
  attachments: MessageAttachment[];
  created_at: string;
};

export type TimeCapsuleDetail = TimeCapsule & {
  entries: TimeCapsuleEntry[];
  your_sealed_entries: Pick<TimeCapsuleEntry, "id" | "created_at">[];
};

export function getCapsules(familyId: string) {
  return request<TimeCapsule[]>(`/families/${familyId}/capsules`);
}

export function getCapsule(
  familyId: string,
  capsuleId: string,
  { includeEntries = true, signal }: { includeEntries?: boolean; signal?: AbortSignal } = {},
) {
  const path = `/families/${familyId}/capsules/${capsuleId}`;
  return request<TimeCapsuleDetail>(includeEntries ? path : `${path}?include_entries=false`, { signal });
}

export function createCapsule(
  familyId: string,
  data: { title: string; unlock_at: string },
) {
  return request<TimeCapsule>(`/families/${familyId}/capsules`, {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function addCapsuleEntry(
  familyId: string,
  capsuleId: string,
  data: { text?: string; files?: File[] },
) {
  const form = new FormData();
  if (data.text && data.text.trim()) form.append("text", data.text.trim());
  (data.files ?? []).forEach((f) => form.append("files", f));
  return request<{ id: string }>(
    `/families/${familyId}/capsules/${capsuleId}/entries`,
    { method: "POST", body: form },
  );
}

export function deleteCapsuleEntry(familyId: string, capsuleId: string, entryId: string) {
  return request<void>(
    `/families/${familyId}/capsules/${capsuleId}/entries/${entryId}`,
    { method: "DELETE" },
  );
}

export function deleteCapsule(familyId: string, capsuleId: string) {
  return request<void>(`/families/${familyId}/capsules/${capsuleId}`, {
    method: "DELETE",
  });
}

// ─── Интеграции (iCal) ───────────────────────────────────────────────────────

export function getIntegrations(familyId: string) {
  return request<{ calendar_feed_token: string | null }>(
    `/families/${familyId}/integrations`,
  );
}

export function enableCalendarFeed(familyId: string) {
  return request<{ calendar_feed_token: string }>(
    `/families/${familyId}/integrations/calendar-feed`,
    { method: "POST" },
  );
}

export function disableCalendarFeed(familyId: string) {
  return request<void>(`/families/${familyId}/integrations/calendar-feed`, {
    method: "DELETE",
  });
}

export type GiftPriority = "low" | "normal" | "high";

export type WishInput = {
  title: string;
  url: string | null;
  price_estimate: string | null;
  comment: string | null;
  priority: GiftPriority;
  is_received: boolean;
};

export type Wish = WishInput & {
  id: string;
  owner_id: string;
  reserved_by_user_id: string | null;
  is_reserved: boolean;
};

export type ShoppingTitle = { id: string; title: string };
export type ShoppingList = ShoppingTitle;

export type ShoppingItem = ShoppingTitle & {
  version: number;
  added_by_user_id: string | null;
  purchased_by_user_id: string | null;
  is_purchased: boolean;
};

export const wishlistApi = {
  list: (familyId: string, memberId: string, signal: AbortSignal) =>
    request<Wish[]>(`/families/${familyId}/wishlists?member_id=${memberId}`, { signal, normalizeUrls: false }),
  save: (familyId: string, id: string | undefined, body: WishInput) =>
    request<Wish>(`/families/${familyId}/wishlists${id ? `/${id}` : ""}`, {
      method: id ? "PUT" : "POST",
      body: JSON.stringify(body),
      normalizeUrls: false,
    }),
  remove: (familyId: string, id: string) =>
    request<void>(`/families/${familyId}/wishlists/${id}`, { method: "DELETE" }),
  reserve: (familyId: string, id: string, reserve: boolean) =>
    request<Wish>(`/families/${familyId}/wishlists/${id}/reserve`, {
      method: reserve ? "POST" : "DELETE",
      normalizeUrls: false,
    }),
};

export const shoppingApi = {
  lists: (familyId: string, signal: AbortSignal) =>
    request<ShoppingList[]>(`/families/${familyId}/shopping-lists`, { signal }),
  items: (familyId: string, listId: string, signal: AbortSignal) =>
    request<ShoppingItem[]>(`/families/${familyId}/shopping-lists/${listId}/items`, { signal }),
  saveList: (familyId: string, id: string | undefined, title: string) =>
    request<ShoppingList>(`/families/${familyId}/shopping-lists${id ? `/${id}` : ""}`, {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify({ title }),
    }),
  removeList: (familyId: string, id: string) =>
    request<void>(`/families/${familyId}/shopping-lists/${id}`, { method: "DELETE" }),
  saveItem: (familyId: string, listId: string, id: string | undefined, title: string) =>
    request<ShoppingItem>(
      `/families/${familyId}/shopping-lists/${listId}/items${id ? `/${id}` : ""}`,
      { method: id ? "PATCH" : "POST", body: JSON.stringify({ title }) },
    ),
  removeItem: (familyId: string, listId: string, id: string) =>
    request<void>(`/families/${familyId}/shopping-lists/${listId}/items/${id}`, { method: "DELETE" }),
  purchase: (familyId: string, listId: string, id: string, isPurchased: boolean) =>
    request<ShoppingItem>(`/families/${familyId}/shopping-lists/${listId}/items/${id}/purchase`, {
      method: "PUT",
      body: JSON.stringify({ is_purchased: isPurchased }),
    }),
};
