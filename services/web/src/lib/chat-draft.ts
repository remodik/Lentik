import type { Message } from "./api";

export function draftKey(accountId: string, familyId: string, chatId: string) {
  return JSON.stringify([accountId, familyId, chatId]);
}

type Content = {
  text: string;
  selectedFiles: File[];
  replyTo: Message | null;
};

const empty = { text: "", selectedFiles: [], replyTo: null, sending: false, error: "" };

// Один черновик живёт в памяти страницы дольше отдельного экземпляра ChatView.
// При возврате до завершения отправки новый экран видит тот же запрос.
export class ChatDraft {
  private state: Content & { sending: boolean; error: string } = empty;
  private listeners = new Set<() => void>();
  onDelivered?: (message: Message) => void;

  read = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(next: typeof this.state) {
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  edit(change: Partial<Content>) {
    if (!this.state.sending) this.update({ ...this.state, ...change, error: "" });
  }

  async send(submit: () => Promise<Message>) {
    if (this.state.sending) return;
    this.update({ ...this.state, sending: true, error: "" });
    let sent: Message;
    try {
      sent = await submit();
    } catch (e) {
      const detail = e instanceof Error ? e.message : "Проверьте соединение и повторите попытку.";
      this.update({ ...this.state, sending: false, error: "Не удалось отправить. " + detail });
      return;
    }
    this.update(empty);
    this.onDelivered?.(sent);
  }
}
