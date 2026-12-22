import type { ApiError, Message } from "./api";

const PAGE_SIZE = 50;
const RETRY_DELAYS = [500, 1500];

function waitForRetry(delay: number, signal?: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(finish, delay);
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    }
    signal?.addEventListener("abort", finish, { once: true });
  });
}

// API возвращает каждую страницу от старых сообщений к новым.
// Граница фиксируется при разрыве, чтобы живые события не прервали догрузку.
export async function catchUpHistory(
  existing: Message[],
  load: (options: { limit: number; beforeId?: string }) => Promise<Message[]>,
  onPage: (page: Message[]) => void,
  signal?: AbortSignal,
) {
  const known = new Set(existing.map(message => message.id));
  const cursors = new Set<string>();
  let beforeId: string | undefined;
  let retries = 0;
  while (!signal?.aborted) {
    let page: Message[];
    try {
      page = await load({ limit: PAGE_SIZE, beforeId });
    } catch (error) {
      if (signal?.aborted) return;
      const status = (error as ApiError)?.status;
      const transient = status === 408 || (status !== undefined && status >= 500)
        || (error instanceof Error && error.cause instanceof TypeError);
      if (!transient || retries >= RETRY_DELAYS.length) throw error;
      await waitForRetry(RETRY_DELAYS[retries++], signal);
      continue;
    }
    if (signal?.aborted) return;
    retries = 0;
    const overlap = page.findLastIndex(message => known.has(message.id));
    if (page.length && cursors.has(page[0].id)) throw new Error("Повторился курсор истории чата");
    if (overlap + 1 < page.length) onPage(page.slice(overlap + 1));
    if (overlap >= 0 || page.length < PAGE_SIZE) return;
    beforeId = page[0].id;
    cursors.add(beforeId);
  }
}

// Date.parse сохраняет только миллисекунды. Для порядка PostgreSQL по
// (created_at, id) сравниваем ещё три знака дробной части перед UUID.
function submillisecond(timestamp: string) {
  return (timestamp.match(/\.(\d+)/)?.[1] ?? "").slice(3, 6).padEnd(3, "0");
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
    const micros = Number(submillisecond(a.created_at)) - Number(submillisecond(b.created_at));
    if (micros) return micros;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}
