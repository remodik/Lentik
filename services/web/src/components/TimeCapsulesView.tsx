"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Hourglass,
  Lock,
  LockOpen,
  Plus,
  ArrowLeft,
  Mic,
  Paperclip,
  Square,
  Trash2,
  Send,
  Users,
  X,
} from "lucide-react";
import {
  getCapsules,
  getCapsule,
  createCapsule,
  addCapsuleEntry,
  deleteCapsuleEntry,
  deleteCapsule,
  type TimeCapsule,
  type TimeCapsuleDetail,
} from "@/lib/api";
import Modal from "@/components/Modal";
import { useConfirm } from "@/components/ConfirmDialog";
import MediaLightbox, { type LightboxMedia } from "@/components/MediaLightbox";

const MAX_FILES = 8;
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const VOICE_FORMATS = [
  { mime: "audio/webm", extension: "webm" },
  { mime: "audio/ogg", extension: "ogg" },
  { mime: "audio/mp4", extension: "m4a" },
];

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("ru-RU");
}

function countdown(iso: string, now: number): string {
  const seconds = Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${days} д ${hours} ч ${minutes} мин ${seconds % 60} с`;
}

function isReady(capsule: TimeCapsule, now: number): boolean {
  return capsule.opened || now >= Date.parse(capsule.unlock_at);
}

type CapsuleViewProps = { familyId: string; meId: string };

export default function TimeCapsulesView(props: CapsuleViewProps) {
  return <FamilyCapsules key={props.familyId} {...props} />;
}

function FamilyCapsules({ familyId, meId }: CapsuleViewProps) {
  const storageKey = `lentik_opened_capsules_${familyId}`;
  const [capsules, setCapsules] = useState<TimeCapsule[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<{ id: string; reveal: boolean; animate: boolean } | null>(null);
  const [openedIds, setOpenedIds] = useState<Set<string>>(() => {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === "string"));
    } catch {
      // Хранилище недоступно или данные повреждены.
    }
    return new Set<string>();
  });
  const [showCreate, setShowCreate] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!openedIds.size) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(Array.from(openedIds)));
    } catch {
      // Без доступа к хранилищу отметки останутся в памяти.
    }
  }, [openedIds, storageKey]);

  const hasPending = capsules.some((capsule) => !isReady(capsule, now));
  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasPending]);

  const markOpened = useCallback((id: string) => {
    setOpenedIds((ids) => ids.has(id) ? ids : new Set(ids).add(id));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCapsules(await getCapsules(familyId));
      setNow(Date.now());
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

  if (selected) {
    return (
      <CapsuleDetail
        familyId={familyId}
        meId={meId}
        key={`${familyId}:${selected.id}`}
        capsuleId={selected.id}
        now={now}
        revealOnMount={selected.reveal}
        animateOnMount={selected.animate}
        onOpened={markOpened}
        onBack={() => {
          setSelected(null);
          void load();
        }}
        onDeleted={() => {
          setCapsules(previous => previous.filter(item => item.id !== selected.id));
          setSelected(null);
          void load();
        }}
      />
    );
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-3xl mx-auto">
        <div className="flex flex-wrap gap-3 items-center justify-between mb-5">
          <div className="hidden items-center gap-2.5 sm:flex">
            <Hourglass className="w-6 h-6 text-warm-500" strokeWidth={2} />
            <h2 className="font-display text-2xl text-ink-900">Капсулы времени</h2>
          </div>
          <button
            type="button"
            className="ui-btn ui-btn-primary inline-flex items-center gap-1.5"
            disabled={loading}
            onClick={() => setShowCreate(true)}
          >
            <Plus className="w-4 h-4" strokeWidth={2.2} />
            Создать капсулу
          </button>
        </div>

        {loading && <p role="status" className="text-sm text-ink-400 font-body">{capsules.length ? "Обновляем…" : "Загрузка…"}</p>}
        {!loading && failed && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-[color:var(--danger-fg-bold)]">Не удалось загрузить капсулы.</p>
            <button type="button" className="ui-btn ui-btn-subtle" onClick={() => void load()}>Повторить</button>
          </div>
        )}
        {!loading && !failed && capsules.length === 0 ? (
          <div className="text-center py-16 text-ink-400 font-body">
            <Hourglass className="w-10 h-10 mx-auto mb-3 text-ink-300" strokeWidth={1.8} />
            <p>Создайте первую капсулу. Близкие смогут добавить послания и прочитать их в назначенный день.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {capsules.map((c) => {
              const opened = openedIds.has(c.id);
              const ready = isReady(c, now);
              return (
                <article
                  key={c.id}
                  className="rounded-[var(--radius-lg)] border border-[color:var(--border-glass)] bg-[color:var(--bg-surface)] p-4"
                >
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    {opened ? (
                      <LockOpen className="w-4 h-4 text-[color:var(--success-fg-bold)]" strokeWidth={2.2} />
                    ) : (
                      <Lock className="w-4 h-4 text-warm-500" strokeWidth={2.2} />
                    )}
                    <h3 className="font-semibold text-ink-800 grow basis-40 min-w-0 break-words">{c.title}</h3>
                    <span
                      className={`pill max-w-full tabular-nums ${ready ? "text-[color:var(--success-fg-bold)]" : "pill-muted"}`}
                      role={ready ? "status" : "timer"}
                    >
                      {opened ? "Открыта" : ready ? "Готова к открытию" : countdown(c.unlock_at, now)}
                    </span>
                  </div>
                  <p className="text-xs text-ink-400 font-body flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" strokeWidth={2} />
                      Участников {c.contributors} · Записей {c.total_entries}
                    </span>
                    {!ready && (
                      <span>Вы добавили {c.your_entries}</span>
                    )}
                    <span>{ready ? "Доступна с" : "Открытие"} {fmtDate(c.unlock_at)}</span>
                  </p>
                  <button
                    type="button"
                    className={`ui-btn ${ready && !opened ? "ui-btn-primary" : "ui-btn-subtle"} mt-3`}
                    onClick={() => setSelected({ id: c.id, reveal: ready, animate: ready && !opened })}
                  >
                    {opened ? "Посмотреть записи" : ready ? "Открыть капсулу" : "К капсуле"}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {showCreate && (
        <CreateCapsuleModal
          familyId={familyId}
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            void load();
          }}
        />
      )}
    </div>
  );
}

function CreateCapsuleModal({
  familyId,
  onClose,
  onCreated,
}: {
  familyId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (loading) return;
    if (!title.trim()) return setError("Введите название");
    if (!when) return setError("Выберите дату открытия");
    const unlock = new Date(when);
    if (Number.isNaN(unlock.getTime()) || unlock.getTime() <= Date.now()) {
      return setError("Дата открытия должна быть в будущем");
    }
    setError("");
    setLoading(true);
    try {
      await createCapsule(familyId, { title: title.trim(), unlock_at: unlock.toISOString() });
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось создать");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      busy={loading} onClose={onClose}
      eyebrow="Капсула времени"
      title="Новая капсула"
      footer={
        <>
          {error && <p role="alert" className="w-full text-[color:var(--danger-fg-strong)] text-sm">{error}</p>}
          <button type="button" className="ui-btn ui-btn-subtle" onClick={onClose} disabled={loading}>
            Отмена
          </button>
          <button type="submit" form="capsule-form" className="ui-btn ui-btn-primary" disabled={loading}>
            {loading ? "Создаём…" : "Создать"}
          </button>
        </>
      }
    >
      <form id="capsule-form" onSubmit={handleCreate}>
        <label htmlFor="capsule-title" className="text-sm font-semibold text-ink-700 block mb-1.5">Название</label>
        <input
          id="capsule-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          placeholder="Например, Новый год"
          className="glass-input w-full min-w-0"
          required
          data-autofocus
        />
        <label htmlFor="capsule-date" className="text-sm font-semibold text-ink-700 block mt-4 mb-1.5">
          Дата и время открытия
        </label>
        <input
          id="capsule-date"
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
          className="glass-input w-full min-w-0"
          required
        />
        <p className="text-sm text-ink-600 mt-2">
          До открытия текст и вложения скрыты от всех, включая авторов записей.
        </p>
      </form>
    </Modal>
  );
}

function CapsuleDetail({
  familyId,
  meId,
  capsuleId,
  now,
  revealOnMount,
  animateOnMount,
  onOpened,
  onBack,
  onDeleted,
}: {
  familyId: string;
  meId: string;
  capsuleId: string;
  now: number;
  revealOnMount: boolean;
  animateOnMount: boolean;
  onOpened: (id: string) => void;
  onBack: () => void;
  onDeleted: () => void;
}) {
  const { confirm, notify } = useConfirm();
  const [capsule, setCapsule] = useState<TimeCapsuleDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [opening, setOpening] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [animate, setAnimate] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getCapsule(familyId, capsuleId, {
      includeEntries: revealOnMount,
      signal: controller.signal,
    }).then((detail) => {
      if (controller.signal.aborted) return;
      setCapsule(detail);
      if (revealOnMount && detail.opened) {
        setRevealed(true);
        setAnimate(animateOnMount);
        onOpened(capsuleId);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setLoadError(error instanceof Error ? error.message : "Не удалось загрузить капсулу");
      }
    });
    return () => controller.abort();
  }, [animateOnMount, capsuleId, familyId, onOpened, revealOnMount]);

  async function handleOpen() {
    setOpening(true);
    try {
      const detail = await getCapsule(familyId, capsuleId);
      setCapsule(detail);
      if (!detail.opened) throw new Error("Срок открытия ещё не наступил");
      setRevealed(true);
      setAnimate(true);
      onOpened(capsuleId);
    } catch (e) {
      void notify({ title: e instanceof Error ? e.message : "Не удалось открыть капсулу", tone: "danger" });
    } finally {
      setOpening(false);
    }
  }

  async function handleSend(text: string, files: File[]) {
    await addCapsuleEntry(familyId, capsuleId, { text, files });
    try {
      setCapsule(await getCapsule(familyId, capsuleId, { includeEntries: false }));
    } catch {
      void notify({ title: "Запись добавлена. Не удалось обновить список.", tone: "danger" });
    }
  }

  async function handleDeleteEntry(entryId: string) {
    const ok = await confirm({ title: "Удалить вашу запись?", confirmLabel: "Удалить", tone: "danger" });
    if (!ok) return;
    try {
      await deleteCapsuleEntry(familyId, capsuleId, entryId);
      setCapsule(await getCapsule(familyId, capsuleId, { includeEntries: false }));
    } catch (e) {
      void notify({ title: e instanceof Error ? e.message : "Ошибка", tone: "danger" });
    }
  }

  async function handleDeleteCapsule() {
    const ok = await confirm({
      title: "Удалить капсулу?",
      description: "Все записи и вложения будут удалены безвозвратно.",
      confirmLabel: "Удалить",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteCapsule(familyId, capsuleId);
      onDeleted();
    } catch (e) {
      void notify({ title: e instanceof Error ? e.message : "Не удалось удалить", tone: "danger" });
    }
  }

  const ready = capsule !== null && isReady(capsule, now);
  const opened = revealed && capsule?.opened;

  return (
    <div className="h-full min-h-0 overflow-y-auto p-4 sm:p-6">
      <div className="max-w-3xl mx-auto">
        <button
          type="button"
          onClick={onBack}
          className="ui-btn ui-btn-subtle inline-flex items-center gap-1.5 mb-3"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={2.1} />К списку
        </button>

        {!capsule ? (
          <p role={loadError ? "alert" : "status"} className="text-sm text-ink-500 font-body">
            {loadError || "Загрузка…"}
          </p>
        ) : (
          <>
            <div className="flex items-start gap-2 mb-1">
              {opened ? (
                <LockOpen className={`w-5 h-5 text-[color:var(--success-fg-bold)] mt-0.5 ${animate ? "animate-capsule-unlock" : ""}`} strokeWidth={2.1} />
              ) : (
                <Lock className="w-5 h-5 text-warm-500 mt-0.5" strokeWidth={2.1} />
              )}
              <h2 className="font-display text-2xl text-ink-900 flex-1 min-w-0 [overflow-wrap:anywhere]">{capsule.title}</h2>
              {capsule.created_by === meId && (
                <button
                  type="button"
                  onClick={() => void handleDeleteCapsule()}
                  className="ui-btn ui-btn-icon text-[color:var(--danger-fg-bold)]"
                  aria-label="Удалить капсулу"
                  title="Удалить капсулу"
                >
                  <Trash2 className="w-4 h-4" strokeWidth={2.1} />
                </button>
              )}
            </div>
            <p className="text-sm text-ink-500 font-body mb-5">
              {opened ? "Открыта" : ready ? "Готова к открытию" : "Запечатана"}
              {" · "}{fmtDate(capsule.unlock_at)}
              {!ready && <span role="timer" className="tabular-nums"> · {countdown(capsule.unlock_at, now)}</span>}
              {" · "}
              Участников {capsule.contributors} · Записей {capsule.total_entries}
            </p>

            {!ready && (
              <>
                <CapsuleComposer onSend={handleSend} />
                <h3 className="text-xs uppercase tracking-wider text-ink-500 font-body mb-2">
                  Ваши запечатанные записи
                </h3>
                {capsule.your_sealed_entries.length === 0 ? (
                  <p className="text-sm text-ink-500">Вы ещё ничего не добавили.</p>
                ) : (
                  <ul className="space-y-2">
                    {capsule.your_sealed_entries.map((entry) => (
                      <li key={entry.id} className="flex items-center justify-between gap-[var(--space-4)] rounded-[var(--radius-md)] border border-[color:var(--border-glass)] bg-[var(--bg-surface)] p-[var(--space-6)]">
                        <span className="text-sm text-ink-700">Добавлена {fmtDate(entry.created_at)}</span>
                        <button
                          type="button"
                          className="ui-btn ui-btn-icon text-[color:var(--danger-fg-bold)]"
                          onClick={() => void handleDeleteEntry(entry.id)}
                          aria-label={`Удалить запись от ${fmtDate(entry.created_at)}`}
                        >
                          <Trash2 className="w-4 h-4" strokeWidth={2.1} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}

            {ready && !opened && (
              <button
                type="button"
                className="ui-btn ui-btn-primary inline-flex items-center gap-1.5"
                onClick={() => void handleOpen()}
                disabled={opening}
              >
                <LockOpen className="w-4 h-4" strokeWidth={2.1} />
                {opening ? "Открываем…" : "Открыть капсулу"}
              </button>
            )}

            {opened && (
              <section className={animate ? "animate-capsule-reveal" : undefined} aria-labelledby="capsule-entries">
                <h3 id="capsule-entries" className="text-xs uppercase tracking-wider text-ink-500 font-body mb-2">
                  Записи семьи
                </h3>
                {capsule.entries.length === 0 ? (
                  <p className="text-sm text-ink-500">Записей нет.</p>
                ) : (
                  <div className="space-y-3">
                    {capsule.entries.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-[var(--radius-lg)] border border-[color:var(--border-glass)] bg-[var(--bg-surface)] p-4"
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-1.5">
                          <span className="text-sm font-semibold text-ink-700">
                            {entry.author_display_name ?? "Участник"}
                          </span>
                          <span className="text-xs text-ink-500">{fmtDate(entry.created_at)}</span>
                        </div>
                        {entry.text && (
                          <p className="text-[15px] text-ink-800 whitespace-pre-wrap break-words leading-relaxed">
                            {entry.text}
                          </p>
                        )}
                        {entry.attachments.length > 0 && (
                          <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2">
                            {entry.attachments.map((file) => {
                              if (file.kind === "image") {
                                return (
                                  <button
                                    key={file.url}
                                    type="button"
                                    className="ui-btn ui-btn-subtle p-0 overflow-hidden"
                                    aria-label={`Открыть фото «${file.file_name}»`}
                                    onClick={() => setLightboxMedia({ kind: "image", url: file.url, fileName: file.file_name })}
                                  >
                                    <img src={file.url} alt={file.file_name} className="w-full h-32 object-cover" loading="lazy" />
                                  </button>
                                );
                              }
                              if (file.kind === "voice") {
                                return (
                                  <div key={file.url} className="col-span-full max-w-sm min-w-0">
                                    <p className="text-xs text-ink-600 truncate mb-1">{file.file_name}</p>
                                    <audio className="w-full" src={file.url} controls preload="none" aria-label={file.file_name} />
                                  </div>
                                );
                              }
                              return (
                                <a
                                  key={file.url}
                                  href={file.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="ui-btn ui-btn-subtle text-xs flex items-center gap-2 min-w-0"
                                >
                                  <Paperclip className="w-4 h-4 shrink-0" strokeWidth={2} />
                                  <span className="truncate">{file.file_name}</span>
                                </a>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </div>
  );
}

function CapsuleComposer({ onSend }: { onSend: (text: string, files: File[]) => Promise<void> }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [recording, setRecording] = useState<"idle" | "requesting" | "recording" | "stopping">("idle");
  const fileRef = useRef<HTMLInputElement>(null);
  const captureRef = useRef<{ stream?: MediaStream; recorder?: MediaRecorder } | null>(null);
  const busy = sending || recording !== "idle";

  useEffect(() => () => {
    const capture = captureRef.current;
    captureRef.current = null;
    capture?.stream?.getTracks().forEach((track) => track.stop());
  }, []);

  function addFiles(added: File[]) {
    if (files.length + added.length > MAX_FILES) {
      setError(`К одной записи можно приложить до ${MAX_FILES} файлов.`);
    } else if (added.some((file) => file.size > MAX_FILE_SIZE)) {
      setError("Максимальный размер одного файла — 50 МБ.");
    } else {
      setError("");
      setFiles([...files, ...added]);
    }
  }

  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Запись с микрофона недоступна. Вы можете прикрепить аудиофайл.");
      return;
    }
    const format = VOICE_FORMATS.find(({ mime }) => MediaRecorder.isTypeSupported(mime));
    if (!format) {
      setError("Браузер не поддерживает запись аудио. Вы можете прикрепить аудиофайл.");
      return;
    }
    const capture: NonNullable<typeof captureRef.current> = {};
    captureRef.current = capture;
    setError("");
    setRecording("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (captureRef.current !== capture) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      capture.stream = stream;
      const recorder = new MediaRecorder(stream, { mimeType: format.mime });
      capture.recorder = recorder;
      const chunks: Blob[] = [];
      let size = 0;
      recorder.ondataavailable = ({ data }) => {
        if (captureRef.current !== capture) return;
        size += data.size;
        if (size <= MAX_FILE_SIZE) {
          chunks.push(data);
        } else if (recorder.state === "recording") {
          recorder.stop();
        }
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (captureRef.current !== capture) return;
        captureRef.current = null;
        setRecording("idle");
        if (size > MAX_FILE_SIZE) {
          setError("Запись превышает 50 МБ.");
        } else if (size > 0) {
          addFiles([new File(chunks, `Голосовая запись.${format.extension}`, { type: format.mime })]);
        }
      };
      recorder.onerror = () => {
        if (captureRef.current !== capture) return;
        captureRef.current = null;
        stream.getTracks().forEach((track) => track.stop());
        setRecording("idle");
        setError("Не удалось записать аудио.");
      };
      recorder.start(1000);
      setRecording("recording");
    } catch {
      if (captureRef.current !== capture) return;
      captureRef.current = null;
      capture.stream?.getTracks().forEach((track) => track.stop());
      setRecording("idle");
      setError("Не удалось включить микрофон. Вы можете прикрепить аудиофайл.");
    }
  }

  async function handleSend() {
    setError("");
    setSending(true);
    try {
      await onSend(text, files);
      setText("");
      setFiles([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось добавить запись.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      className="rounded-[var(--radius-lg)] border border-[color:var(--border-glass)] bg-[var(--bg-surface-subtle)] p-4 mb-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && (text.trim() || files.length > 0)) void handleSend();
      }}
    >
      <label htmlFor="capsule-entry-text" className="block text-xs uppercase tracking-wider text-ink-500 font-body mb-2">
        Добавить запись
      </label>
      <textarea
        id="capsule-entry-text"
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={3}
        maxLength={4000}
        disabled={sending}
        placeholder="Послание себе и семье в будущее…"
        className="glass-input w-full resize-y"
      />
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="image/*,audio/*,video/*,.heic,.heif,.m4a,.aac,.opus"
        hidden
        onChange={(event) => {
          addFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 mt-2">
          {files.map((file, index) => (
            <li key={index} className="ui-chip max-w-full min-w-0 gap-1">
              <span className="truncate">{file.name}</span>
              <button
                type="button"
                className="ui-btn ui-btn-icon"
                disabled={busy}
                onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                aria-label={`Убрать «${file.name}»`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <button
          type="button"
          className="ui-btn ui-btn-subtle inline-flex items-center gap-1.5"
          onClick={() => fileRef.current?.click()}
          disabled={busy || files.length >= MAX_FILES}
        >
          <Paperclip className="w-4 h-4" /> Прикрепить фото или аудио
        </button>
        {recording === "recording" ? (
          <button
            type="button"
            className="ui-btn ui-btn-subtle inline-flex items-center gap-1.5"
            onClick={() => {
              const recorder = captureRef.current?.recorder;
              if (recorder?.state !== "recording") return;
              setRecording("stopping");
              recorder.stop();
            }}
          >
            <Square className="w-4 h-4" /> Остановить запись
          </button>
        ) : (
          <button
            type="button"
            className="ui-btn ui-btn-subtle inline-flex items-center gap-1.5"
            onClick={() => void startRecording()}
            disabled={busy || files.length >= MAX_FILES}
          >
            <Mic className="w-4 h-4" />
            {recording === "requesting" ? "Включаем микрофон…" : recording === "stopping" ? "Сохраняем…" : "Записать голос"}
          </button>
        )}
        <button
          type="submit"
          className="ui-btn ui-btn-primary inline-flex items-center gap-1.5 ml-auto"
          disabled={busy || (!text.trim() && files.length === 0)}
        >
          <Send className="w-4 h-4" /> {sending ? "Добавляем…" : "Вложить"}
        </button>
      </div>
      {error && <p role="alert" className="text-[color:var(--danger-fg-bold)] text-sm mt-2">{error}</p>}
    </form>
  );
}
