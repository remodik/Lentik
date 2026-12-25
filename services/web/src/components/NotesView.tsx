"use client";

import Modal from "@/components/Modal";
import { useConfirm } from "@/components/ConfirmDialog";
import React, { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import {
  createNote,
  deleteNote,
  getNotes,
  updateNote,
  type Note,
} from "@/lib/api";
import { hasBit, PERM, usePermissions } from "@/lib/usePermissions";
import { renderMarkdown, stripMarkdown } from "@/lib/markdown";

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("ru", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function NoteCard({
  note,
  meId,
  canManageOthers,
  onOpen,
  onEdit,
  onDelete,
}: {
  note: Note;
  meId: string;
  canManageOthers: boolean;
  onOpen: (note: Note) => void;
  onEdit: (note: Note) => void;
  onDelete: (id: string) => void;
}) {
  const isAuthor = note.author_id === meId;
  const canModify = isAuthor || canManageOthers;
  // В превью показываем текст БЕЗ разметки — иначе в карточке торчали бы
  // «**», «#» и прочий синтаксис, а обрезка ломала бы его ещё сильнее.
  const plain = stripMarkdown(note.content);
  const preview = plain.length > 160 ? `${plain.slice(0, 160)}…` : plain;

  return (
    <article
      className="flex min-w-0 flex-col rounded-[var(--radius-lg)] border border-[color:var(--border-glass)] bg-[var(--bg-surface)] p-4"
    >
      <button
        type="button"
        className="flex-1 text-left [overflow-wrap:anywhere]"
        data-testid={`note-card-${note.id}`}
        onClick={() => onOpen(note)}
        aria-label={`Открыть заметку «${note.title}»`}
      >
        <span className="block font-semibold text-ink-900">{note.title}</span>
        {preview && <span className="mt-2 line-clamp-4 text-ink-700">{preview}</span>}
        <span className="mt-3 block text-sm text-[color:var(--text-secondary)]">{formatDate(note.updated_at)}</span>
      </button>
      {canModify && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="ui-btn ui-btn-subtle" onClick={() => onEdit(note)}
            data-testid={`note-edit-${note.id}`}>
            <Pencil size={16} aria-hidden /> Изменить
          </button>
          <button type="button" className="ui-btn ui-btn-danger" onClick={() => onDelete(note.id)}
            data-testid={`note-delete-${note.id}`}>
            <Trash2 size={16} aria-hidden /> Удалить
          </button>
        </div>
      )}
    </article>
  );
}

type ModalMode = "create" | "edit";

export default function NotesView({
  familyId,
  meId,
}: {
  familyId: string;
  meId: string;
}) {
  const { confirm, notify } = useConfirm();
  const { perms } = usePermissions();
  const canManageOthers =
    !!perms &&
    (perms.is_owner ||
      perms.is_administrator ||
      hasBit(perms.base, PERM.MANAGE_NOTES));
  const [tab, setTab] = useState<"personal" | "family">("personal");
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<ModalMode>("create");
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  // Просмотр заметки целиком (с рендером Markdown) — в карточке видно
  // только обрезанное превью.
  const [viewingNote, setViewingNote] = useState<Note | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formContent, setFormContent] = useState("");
  const [formIsPersonal, setFormIsPersonal] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getNotes(familyId);
      setNotes(data);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [familyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const personalNotes = notes.filter((n) => n.is_personal && n.author_id === meId);
  const familyNotes = notes.filter((n) => !n.is_personal);
  const displayed = tab === "personal" ? personalNotes : familyNotes;

  function openCreate() {
    setModalMode("create");
    setEditingNote(null);
    setFormTitle("");
    setFormContent("");
    setFormIsPersonal(tab === "personal");
    setFormError("");
    setModalOpen(true);
  }

  function openEdit(note: Note) {
    setViewingNote(null);
    setModalMode("edit");
    setEditingNote(note);
    setFormTitle(note.title);
    setFormContent(note.content);
    setFormIsPersonal(note.is_personal);
    setFormError("");
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setEditingNote(null);
  }

  async function handleSave() {
    if (!formTitle.trim()) {
      setFormError("Введите заголовок");
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      if (modalMode === "create") {
        const created = await createNote(familyId, {
          title: formTitle.trim(),
          content: formContent.trim(),
          is_personal: formIsPersonal,
        });
        setNotes((prev) => [created, ...prev]);
      } else if (editingNote) {
        const updated = await updateNote(editingNote.id, {
          title: formTitle.trim(),
          content: formContent.trim(),
          is_personal: formIsPersonal,
        });
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      }
      setTab(formIsPersonal ? "personal" : "family");
      closeModal();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Ошибка сохранения");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    const ok = await confirm({
      title: "Удалить заметку?",
      description: notes.find((item) => item.id === id)?.title,
      confirmLabel: "Удалить",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteNote(id);
      setNotes((prev) => prev.filter((n) => n.id !== id));
    } catch {
      void notify({ title: "Не удалось удалить заметку", tone: "danger" });
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="shrink-0 px-5 pt-5 pb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 rounded-xl border max-w-full flex-wrap"
          style={{ background: "var(--bg-surface-subtle)", borderColor: "var(--border-warm-dim)" }}>
          <button
            type="button"
            aria-pressed={tab === "personal"}
            onClick={() => setTab("personal")}
            className={`px-2.5 min-h-11 rounded-lg text-sm font-semibold font-body transition ${
              tab === "personal"
                ? "bg-[var(--bg-elevated)] text-ink-900 shadow-sm underline underline-offset-4"
                : "text-ink-500 hover:text-ink-700"
            }`}
            data-testid="notes-tab-personal"
          >
            Личные
          </button>
          <button
            type="button"
            aria-pressed={tab === "family"}
            onClick={() => setTab("family")}
            className={`px-2.5 min-h-11 rounded-lg text-sm font-semibold font-body transition ${
              tab === "family"
                ? "bg-[var(--bg-elevated)] text-ink-900 shadow-sm underline underline-offset-4"
                : "text-ink-500 hover:text-ink-700"
            }`}
            data-testid="notes-tab-family"
          >
            Семейные
          </button>
        </div>

        <button
          type="button"
          onClick={openCreate}
          disabled={loading}
          className="ui-btn ui-btn-primary inline-flex items-center gap-1.5 shrink-0"
          data-testid="note-create-btn"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2.4} />
          Новая заметка
        </button>
      </div>

      <div className="px-5 pb-5">
        {!loading && failed && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-[color:var(--danger-fg-bold)]">Не удалось загрузить все заметки.</p>
            <button type="button" className="ui-btn ui-btn-subtle" onClick={() => void load()}>Повторить</button>
          </div>
        )}
        {loading && <div role="status" className="text-sm text-ink-400 font-body py-6 text-center">Загрузка…</div>}
        {!loading && !failed && displayed.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
            <p className="text-ink-800 font-semibold font-display text-base">
              {tab === "personal" ? "Личных заметок нет" : "Семейных заметок нет"}
            </p>
            <p className="text-ink-400 text-sm font-body">
              Нажмите «Новая заметка», чтобы сделать запись
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-1">
            {displayed.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                meId={meId}
                canManageOthers={canManageOthers}
                onOpen={setViewingNote}
                onEdit={openEdit}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}
      </div>

      {viewingNote && (
        <Modal size="lg" title={viewingNote.title} onClose={() => setViewingNote(null)}>
          <div data-testid="note-view">
            {viewingNote.content.trim() ? (
              <div className="md-body" data-testid="note-view-content">
                {renderMarkdown(viewingNote.content)}
              </div>
            ) : (
              <p className="text-sm text-ink-400 font-body">Заметка пустая</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 mt-5 pt-4 border-t"
              style={{ borderColor: "var(--border-warm-dim)" }}>
              <p className="text-sm text-ink-600 font-body">
                {formatDate(viewingNote.updated_at)}
              </p>
              {(viewingNote.author_id === meId || canManageOthers) && (
                <button
                  type="button"
                  className="ui-btn ui-btn-subtle"
                  onClick={() => openEdit(viewingNote)}
                  data-testid="note-view-edit"
                >
                  Редактировать
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}

      {modalOpen && (
        <Modal
          size="lg"
          title={modalMode === "create" ? "Новая заметка" : "Редактировать заметку"}
          busy={saving} onClose={closeModal}
          footer={
            <>
              {formError && (
                <p role="alert" className="w-full text-sm text-[color:var(--danger-fg-strong)]" data-testid="note-form-error">
                  {formError}
                </p>
              )}
              <button type="button" className="ui-btn ui-btn-subtle" onClick={closeModal} disabled={saving}>
                Отмена
              </button>
              <button
                type="submit"
                form="note-form"
                className="ui-btn ui-btn-primary"
                disabled={saving}
                data-testid="note-form-save"
              >
                {saving ? "Сохраняем…" : "Сохранить"}
              </button>
            </>
          }
        >
          <form
            id="note-form"
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!saving) void handleSave();
            }}
          >
            <label className="block text-sm font-semibold" htmlFor="note-title">Заголовок</label>
            <input
              id="note-title"
              required
              className="glass-input w-full min-w-0"
              placeholder="Например, «Планы на выходные»"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              maxLength={200}
              data-autofocus
              data-testid="note-form-title"
            />

            <label className="block text-sm font-semibold" htmlFor="note-content">Содержание (необязательно)</label>
            <textarea
              id="note-content"
              className="glass-input w-full min-w-0 min-h-[160px] resize-none"
              value={formContent}
              onChange={(e) => setFormContent(e.target.value)}
              maxLength={50000}
              data-testid="note-form-content"
            />

            {(!editingNote || editingNote.author_id === meId) && <fieldset>
              <legend className="text-sm font-semibold">Кому видно</legend>
              <div className="flex flex-wrap gap-x-4">
                {[true, false].map((personal) => (
                  <label className="flex items-center gap-2 min-h-11 cursor-pointer" key={String(personal)}>
                    <input
                      type="radio"
                      name="visibility"
                      checked={formIsPersonal === personal}
                      onChange={() => setFormIsPersonal(personal)}
                      className="h-5 w-5 accent-ink-900"
                    />
                    {personal ? "Только мне" : "Всей семье"}
                  </label>
                ))}
              </div>
            </fieldset>}
          </form>
        </Modal>
      )}
    </div>
  );
}
