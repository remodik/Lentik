// Карта принадлежит навигатору авторизованного пользователя и не попадает на диск.
export class ChatDraft {
  private state = { text: "", sending: false, error: false };
  private listeners = new Set<() => void>();

  read = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(next: typeof this.state) {
    this.state = next;
    this.listeners.forEach(listener => listener());
  }

  edit = (text: string) => {
    if (!this.state.sending) this.update({ text, sending: false, error: false });
  };

  async send(submit: (text: string) => Promise<void>, allowEmpty = false) {
    const { text, sending } = this.state;
    if (sending || (!allowEmpty && !text.trim())) return;
    this.update({ text, sending: true, error: false });
    try {
      await submit(text.trim());
      this.update({ text: "", sending: false, error: false });
    } catch {
      this.update({ text, sending: false, error: true });
    }
  }
}

export class ChatDrafts {
  private items = new Map<string, ChatDraft>();
  get(userId: string, familyId: string, chatId: string) {
    const key = JSON.stringify([userId, familyId, chatId]);
    let draft = this.items.get(key);
    if (!draft) {
      draft = new ChatDraft();
      this.items.set(key, draft);
    }
    return draft;
  }
}
