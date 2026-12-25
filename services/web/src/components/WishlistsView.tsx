"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { applyPurchase, mergeShoppingList } from "@/lib/shopping";
import Modal from "@/components/Modal";
import {
  shoppingApi, wishlistApi, type FamilyMember, type GiftPriority,
  type ShoppingItem, type ShoppingList, type ShoppingTitle, type Wish, type WishInput,
} from "@/lib/api";

const card = "glass min-w-0 [overflow-wrap:anywhere] rounded-[var(--radius-xl)] p-4";
const field = "glass-input min-w-0 w-full";
const muted = "text-sm text-[color:var(--text-secondary)]";
const priorities: Record<GiftPriority, string> = {
  low: "Низкий", normal: "Обычный", high: "Высокий",
};

type Props = {
  familyId: string;
  meId: string;
  members: FamilyMember[];
  shoppingRevision: number;
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Не удалось выполнить запрос";
}

function useResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  revision: number,
  merge?: (current: T | undefined, incoming: T) => T,
) {
  const [data, setData] = useState<T>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    load(controller.signal).then((value) => {
      if (controller.signal.aborted) return;
      setData(current => merge ? merge(current, value) : value);
      setError("");
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [load, revision, merge, attempt]);
  return { data, setData, error, retry: () => setAttempt(n => n + 1) };
}

function useActions() {
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(
    action: () => Promise<unknown>,
    { onSuccess, skipReload }: { onSuccess?: () => void; skipReload?: boolean } = {},
  ) {
    setBusy(true);
    setError("");
    try {
      await action();
      if (!skipReload) setRevision((value) => value + 1);
      onSuccess?.();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return { revision, busy, error, setError, run };
}

function Choice({ selected, children, onClick }: {
  selected: boolean; children: ReactNode; onClick: () => void;
}) {
  return (
    <button type="button" className={`ui-btn max-w-full [overflow-wrap:anywhere] ${selected ? "ui-btn-primary" : "ui-btn-subtle"}`}
      aria-pressed={selected} onClick={onClick}>{children}</button>
  );
}

function Feedback({ error, loading, retry }: { error: string; loading?: boolean; retry?: () => void }) {
  if (error) return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-[color:var(--danger-fg-bold)]">{error}</p>
      {retry && <button type="button" className="ui-btn ui-btn-subtle" onClick={retry}>Повторить</button>}
    </div>
  );
  return loading ? <p role="status" className={muted}>Загрузка…</p> : null;
}

function Editor({ title, actions, onClose, onSubmit, children, onDelete }: {
  title: string;
  actions: ReturnType<typeof useActions>;
  onClose: () => void;
  onSubmit: (data: FormData) => Promise<unknown>;
  children: ReactNode;
  onDelete?: () => Promise<unknown>;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Modal title={title} onClose={onClose} busy={actions.busy}>
      <form className="grid min-w-0 grid-cols-1 gap-3" onSubmit={(event) => {
        event.preventDefault();
        if (actions.busy || confirming) return;
        const data = new FormData(event.currentTarget);
        void actions.run(() => onSubmit(data), { onSuccess: onClose });
      }}>
        {children}
        <Feedback error={actions.error} />
        {confirming && <p className={muted}>Подтвердите удаление.</p>}
        <div className="flex flex-wrap gap-2">
          {confirming ? (
            <button type="button" className="ui-btn ui-btn-danger" disabled={actions.busy}
              onClick={() => { if (onDelete) void actions.run(onDelete, { onSuccess: onClose }); }}>Подтвердить удаление</button>
          ) : (
            <button className="ui-btn ui-btn-primary" disabled={actions.busy}>{actions.busy ? "Сохраняем…" : "Сохранить"}</button>
          )}
          <button type="button" className="ui-btn ui-btn-subtle" disabled={actions.busy}
            onClick={confirming ? () => setConfirming(false) : onClose}>Отмена</button>
          {onDelete && !confirming && (
            <button type="button" className="ui-btn ui-btn-danger" disabled={actions.busy}
              onClick={() => setConfirming(true)}>Удалить</button>
          )}
        </div>
      </form>
    </Modal>
  );
}

function TitleField({ value }: { value?: string }) {
  return <label className="grid min-w-0 grid-cols-1 gap-1">
    Название
    <input className={field} name="title" defaultValue={value} required pattern={String.raw`.*\S.*`} maxLength={200} />
  </label>;
}

function readWish(data: FormData): WishInput {
  return {
    title: String(data.get("title")).trim(),
    url: String(data.get("url")).trim() || null,
    price_estimate: String(data.get("price_estimate")) || null,
    comment: String(data.get("comment")).trim() || null,
    priority: data.get("priority") as GiftPriority,
    is_received: data.has("is_received"),
  };
}

function Gifts({ familyId, meId, memberId, memberName }: {
  familyId: string; meId: string; memberId: string; memberName: (id: string | null) => string;
}) {
  const own = memberId === meId;
  const actions = useActions();
  const [editor, setEditor] = useState<{ wish?: Wish }>();
  const load = useCallback((signal: AbortSignal) =>
    wishlistApi.list(familyId, memberId, signal), [familyId, memberId]);
  const { data: wishes, error, retry } = useResource(load, actions.revision);
  const edited = editor?.wish;

  function openEditor(wish?: Wish) {
    actions.setError("");
    setEditor({ wish });
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" aria-label="Подарки">
      {own ? (
        <div><button className="ui-btn ui-btn-primary" onClick={() => openEditor()}>Добавить желание</button></div>
      ) : (
        <p className={muted}>Забронируйте подарок, чтобы другие не купили такой же. Получатель не увидит бронь.</p>
      )}
      <Feedback retry={error ? retry : undefined} error={error || (!editor ? actions.error : "")} loading={!wishes} />
      {wishes?.length === 0 && <p className={muted}>В списке желаний пока пусто.</p>}
      {wishes?.map((wish) => {
        const reservedByMe = wish.reserved_by_user_id === meId;
        return (
          <article key={wish.id} className={card}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                <h3 className="font-semibold">{wish.title}</h3>
                <p className={muted}>
                  Приоритет · {priorities[wish.priority]}
                  {wish.price_estimate !== null && ` · Примерно ${Number(wish.price_estimate).toLocaleString("ru-RU")}`}
                </p>
              </div>
              {own && <button className="ui-btn ui-btn-subtle" onClick={() => openEditor(wish)}>Изменить</button>}
            </div>
            {wish.comment && <p className="mt-2 whitespace-pre-wrap break-words">{wish.comment}</p>}
            {wish.url && /^https?:\/\//i.test(wish.url) && (
              <a className="mt-2 inline-block underline" href={wish.url} target="_blank" rel="noopener noreferrer">
                Ссылка на подарок
              </a>
            )}
            {(wish.is_received || wish.is_reserved || !own) && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {wish.is_received && <span className="ui-chip">Получен</span>}
                {wish.is_reserved && <span className="text-sm font-semibold">Забронировано · {memberName(wish.reserved_by_user_id)}</span>}
                {!own && (reservedByMe || (!wish.is_received && !wish.is_reserved)) && (
                  <button className="ui-btn ui-btn-subtle" disabled={actions.busy}
                    onClick={() => void actions.run(() => wishlistApi.reserve(familyId, wish.id, !reservedByMe))}>
                    {reservedByMe ? "Снять бронь" : "Забронировать"}
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
      {editor && (
        <Editor title={edited ? "Изменить желание" : "Добавить желание"} actions={actions}
          onClose={() => setEditor(undefined)}
          onSubmit={(data) => wishlistApi.save(familyId, edited?.id, readWish(data))}
          onDelete={edited && (() => wishlistApi.remove(familyId, edited.id))}>
          <TitleField value={edited?.title} />
          <label className="grid min-w-0 grid-cols-1 gap-1">Ссылка
            <input className={field} type="url" name="url" maxLength={2083} defaultValue={edited?.url ?? ""} />
          </label>
          <label className="grid min-w-0 grid-cols-1 gap-1">Примерная цена
            <input className={field} type="number" name="price_estimate" min="0" max="9999999999.99"
              step="0.01" defaultValue={edited?.price_estimate ?? ""} />
          </label>
          <label className="grid min-w-0 grid-cols-1 gap-1">Комментарий
            <textarea className={field} name="comment" rows={3} maxLength={2000}
              defaultValue={edited?.comment ?? ""} />
          </label>
          <label className="grid min-w-0 grid-cols-1 gap-1">Приоритет
            <select className={field} name="priority" defaultValue={edited?.priority ?? "normal"}>
              {Object.entries(priorities).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input className="h-6 w-6 shrink-0 accent-[var(--accent)]" type="checkbox" name="is_received"
              defaultChecked={edited?.is_received} /> Подарок получен
          </label>
        </Editor>
      )}
    </section>
  );
}

function ShoppingTitleEditor({ entry, title, actions, onClose, onSave, onDelete }: {
  entry?: ShoppingTitle; title: string; actions: ReturnType<typeof useActions>; onClose: () => void;
  onSave: (title: string) => Promise<unknown>; onDelete?: () => Promise<unknown>;
}) {
  return (
    <Editor title={title} actions={actions} onClose={onClose} onDelete={onDelete}
      onSubmit={(data) => onSave(String(data.get("title")).trim())}>
      <TitleField value={entry?.title} />
    </Editor>
  );
}

function useShoppingEditor<T extends ShoppingTitle>() {
  const actions = useActions();
  const [editor, setEditor] = useState<{ entry?: T }>();

  function openEditor(entry?: T) {
    actions.setError("");
    setEditor({ entry });
  }

  return { actions, editor, openEditor, closeEditor: () => setEditor(undefined) };
}

function ShoppingItems({ familyId, listId, revision, memberName }: {
  familyId: string; listId: string; revision: number; memberName: (id: string | null) => string;
}) {
  const { actions, editor, openEditor, closeEditor } = useShoppingEditor<ShoppingItem>();
  const [pendingPurchase, setPendingPurchase] = useState<{ id: string; checked: boolean }>();
  const load = useCallback((signal: AbortSignal) =>
    shoppingApi.items(familyId, listId, signal), [familyId, listId]);
  const { data: items, setData: setItems, error, retry } = useResource(load, revision + actions.revision, mergeShoppingList);
  const edited = editor?.entry;

  async function changePurchase(id: string, checked: boolean) {
    setPendingPurchase({ id, checked });
    await actions.run(async () => {
      const updated = await shoppingApi.purchase(familyId, listId, id, checked);
      setItems((current) => applyPurchase(current, updated));
    }, { skipReload: true });
    setPendingPurchase(undefined);
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-3" aria-label="Пункты списка">
      <div><button className="ui-btn ui-btn-primary" disabled={actions.busy} onClick={() => openEditor()}>Добавить пункт</button></div>
      <Feedback retry={error ? retry : undefined} error={error || (!editor ? actions.error : "")} loading={!items} />
      {items?.length === 0 && <p className={muted}>В списке пока нет покупок.</p>}
      {items && items.length > 0 && (
        <ul className="grid min-w-0 grid-cols-1 gap-2">
          {items.map((item) => {
            const checked = pendingPurchase?.id === item.id ? pendingPurchase.checked : item.is_purchased;
            return (
              <li key={item.id} className={`${card} flex flex-wrap items-center justify-between gap-2`}>
                <div className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <input type="checkbox" className="h-6 w-6 shrink-0 accent-[var(--accent)]" checked={checked}
                      disabled={actions.busy} onChange={(event) => {
                        void changePurchase(item.id, event.currentTarget.checked);
                      }} />
                    <span className={`min-w-0 [overflow-wrap:anywhere] ${checked ? "line-through" : ""}`}>{item.title}</span>
                  </label>
                  <p className={muted}>Добавлено · {memberName(item.added_by_user_id)}
                    {checked && item.is_purchased && ` · Куплено · ${memberName(item.purchased_by_user_id)}`}
                  </p>
                </div>
                <button className="ui-btn ui-btn-subtle" disabled={actions.busy} onClick={() => openEditor(item)}>Изменить</button>
              </li>
            );
          })}
        </ul>
      )}
      {editor && (
        <ShoppingTitleEditor entry={editor.entry} title={editor.entry ? "Изменить пункт" : "Добавить пункт"}
          actions={actions} onClose={closeEditor}
          onSave={(title) => shoppingApi.saveItem(familyId, listId, editor.entry?.id, title)}
          onDelete={edited && (() => shoppingApi.removeItem(familyId, listId, edited.id))} />
      )}
    </section>
  );
}

function Shopping({ familyId, revision, memberName }: {
  familyId: string; revision: number; memberName: (id: string | null) => string;
}) {
  const { actions, editor, openEditor, closeEditor } = useShoppingEditor<ShoppingList>();
  const [selectedId, setSelectedId] = useState<string>();
  const load = useCallback((signal: AbortSignal) => shoppingApi.lists(familyId, signal), [familyId]);
  const { data: lists, error, retry } = useResource(load, revision + actions.revision);
  const selected = lists?.find((list) => list.id === selectedId) ?? lists?.[0];
  const edited = editor?.entry;

  return (
    <section className="grid min-w-0 grid-cols-1 gap-4" aria-label="Общие списки покупок">
      <div className="flex flex-wrap items-end gap-2">
        {selected && lists?.length === 1 ? (
          <h2 className="w-full font-semibold [overflow-wrap:anywhere]">{selected.title}</h2>
        ) : selected && (
          <label className="grid min-w-0 max-w-full grid-cols-1 gap-1">
            Список покупок
            <select className={field} value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
              {lists?.map((list) => <option key={list.id} value={list.id}>{list.title}</option>)}
            </select>
          </label>
        )}
        <button className="ui-btn ui-btn-subtle" onClick={() => openEditor()}>Новый список</button>
        {selected && <button className="ui-btn ui-btn-subtle" onClick={() => openEditor(selected)}>Изменить список</button>}
      </div>
      <Feedback retry={error ? retry : undefined} error={error || (!editor ? actions.error : "")} loading={!lists} />
      {lists?.length === 0 && <p className={muted}>Общих списков покупок пока нет.</p>}
      {selected && <ShoppingItems key={selected.id} familyId={familyId} listId={selected.id}
        revision={revision} memberName={memberName} />}
      {editor && (
        <ShoppingTitleEditor entry={editor.entry} title={editor.entry ? "Настройки списка" : "Новый список"}
          actions={actions} onClose={closeEditor}
          onSave={async (title) => {
            const saved = await shoppingApi.saveList(familyId, editor.entry?.id, title);
            setSelectedId(saved.id);
          }}
          onDelete={edited && (() => shoppingApi.removeList(familyId, edited.id))} />
      )}
    </section>
  );
}

export default function WishlistsView({ familyId, meId, members, shoppingRevision }: Props) {
  const [tab, setTab] = useState<"wishes" | "shopping">("wishes");
  const [selectedId, setSelectedId] = useState(meId);
  const memberId = members.some((member) => member.user_id === selectedId) ? selectedId : meId;
  const memberName = (id: string | null) => id === meId ? "Вы" :
    members.find((member) => member.user_id === id)?.display_name ?? "Бывший участник";

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto grid grid-cols-1 max-w-3xl gap-4 text-[color:var(--text-primary)]">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Раздел">
          <Choice selected={tab === "wishes"} onClick={() => setTab("wishes")}>Подарки</Choice>
          <Choice selected={tab === "shopping"} onClick={() => setTab("shopping")}>Списки покупок</Choice>
        </div>
        {tab === "wishes" ? (
          <>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Списки желаний">
              <Choice selected={memberId === meId} onClick={() => setSelectedId(meId)}>Мои желания</Choice>
              {members.filter((member) => member.user_id !== meId).map((member) => (
                <Choice key={member.user_id} selected={memberId === member.user_id}
                  onClick={() => setSelectedId(member.user_id)}>{member.display_name}</Choice>
              ))}
            </div>
            <Gifts key={memberId} familyId={familyId} meId={meId} memberId={memberId} memberName={memberName} />
          </>
        ) : <Shopping familyId={familyId} revision={shoppingRevision} memberName={memberName} />}
      </div>
    </div>
  );
}
