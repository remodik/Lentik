import type { Message } from "./api";

const PAGE_SIZE = 50;

// API возвращает каждую страницу от старых сообщений к новым.
// Граница фиксируется при разрыве, чтобы живые события не прервали догрузку.
export async function catchUpHistory(
  existing: Message[],
  load: (options: { limit: number; beforeId?: string }) => Promise<Message[]>,
): Promise<Message[]> {
  const known = new Set(existing.map(message => message.id));
  const cursors = new Set<string>();
  const pages: Message[][] = [];
  let beforeId: string | undefined;
  while (true) {
    const page = await load({ limit: PAGE_SIZE, beforeId });
    const overlap = page.findLastIndex(message => known.has(message.id));
    pages.push(page.slice(overlap + 1));
    if (overlap >= 0 || page.length < PAGE_SIZE) break;
    beforeId = page[0].id;
    if (cursors.has(beforeId)) throw new Error("Повторился курсор истории чата");
    cursors.add(beforeId);
  }
  return pages.reverse().flat();
}

export function mergeHistory(current: Message[], missed: Message[], deleted: Set<string>) {
  const known = new Set(current.map(message => message.id));
  const added = missed.filter(message => {
    if (known.has(message.id) || deleted.has(message.id)) return false;
    known.add(message.id);
    return true;
  });
  if (!added.length) return current;
  return [...current, ...added].sort((a, b) => {
    const diff = Date.parse(a.created_at) - Date.parse(b.created_at);
    if (diff) return diff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
