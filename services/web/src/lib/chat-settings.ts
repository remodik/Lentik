import type { ChatSettingsUpdate } from "./api";

export function settingsPatch(
  target: ChatSettingsUpdate & { name: string },
  form: Required<ChatSettingsUpdate>,
): ChatSettingsUpdate {
  const patch: ChatSettingsUpdate = {};
  // Старые названия могут быть длиннее нового лимита. Проверяем его только при переименовании.
  const name = form.name.trim();
  if (name !== target.name.trim()) patch.name = name;
  const description = form.description?.trim() || null;
  if (description !== (target.description ?? null)) patch.description = description;
  if (form.slow_mode_seconds !== (target.slow_mode_seconds ?? 0)) patch.slow_mode_seconds = form.slow_mode_seconds;
  if (form.is_18plus !== !!target.is_18plus) patch.is_18plus = form.is_18plus;
  return patch;
}
