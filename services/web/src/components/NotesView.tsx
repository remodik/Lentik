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
    <div
      className="group rounded-[var(--radius-lg)] border p-4 transition duration-[var(--dur-fast)] ease-[var(--ease-smooth)] hover:shadow-[var(--shadow-md)] cursor-pointer text-left"
      style={{ background: "var(--bg-surface)", borderColor: "var(--border-glass)" }}
      data-testid={`note-card-${note.id}`}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(note)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(note);
        }
      }}
      aria-label={`Открыть заметку «${note.title}»`}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold text-ink-900 text-[0.97rem] leading-snug break-words min-w-0 flex-1">
          {note.title}
        </h3>
        {canModify && (
          <div className="flex items-center gap-1 shrink-0 transition">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(note);
              }}
              className="w-11 h-11 rounded-lg grid place-items-center text-ink-400 hover:text-ink-700 hover:bg-white/60 transition"
              title="Редактировать"
              data-testid={`note-edit-${note.id}`}
            >
              <Pencil className="w-3.5 h-3.5" strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(note.id);
              }}
              className="w-11 h-11 rounded-lg grid place-items-center text-ink-400 hover:text-[color:var(--danger-fg-strong)] hover:bg-[var(--danger-bg-soft)] transition"
              title="Удалить"
              data-testid={`note-delete-${note.id}`}
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={2.2} />
            </button>
          </div>
        )}
      </div>

      {preview && (
        <p className="mt-2 text-sm text-ink-600 font-body leading-relaxed break-words line-clamp-4">
          {preview}
        </p>
      )}

      <p className="mt-3 text-[11px] text-ink-400 font-body">
        {formatDate(note.updated_at)}
      </p>
    </div>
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
    } catch (e) {
      console.error("getNotes failed", e);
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
          className="ui-btn ui-btn-primary inline-flex items-center gap-1.5 shrink-0"
          data-testid="note-create-btn"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2.4} />
          Новая заметка
        </button>
      </div>

      <div className="px-5 pb-5">
        {loading ? (
          <div className="text-sm text-ink-400 font-body py-6 text-center">Загрузка…</div>
        ) : displayed.length === 0 ? (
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

            <div className="flex items-center justify-between gap-3 mt-5 pt-4 border-t"
              style={{ borderColor: "var(--border-warm-dim)" }}>
              <p className="text-[11px] text-ink-400 font-body">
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
          onClose={() => !saving && closeModal()}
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
              className="input-field"
              placeholder="Например, Список покупок"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              maxLength={200}
              data-autofocus
              data-testid="note-form-title"
            />

            <label className="block text-sm font-semibold" htmlFor="note-content">Содержание (необязательно)</label>
            <textarea
              id="note-content"
              className="input-field min-h-[160px] resize-none"
              value={formContent}
              onChange={(e) => setFormContent(e.target.value)}
              maxLength={50000}
              data-testid="note-form-content"
            />

            <fieldset>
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
            </fieldset>
          </form>
        </Modal>
      )}
    </div>
  );
}
