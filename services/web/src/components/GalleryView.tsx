"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Grid3X3,
  Image as ImageIcon,
  List,
  Play,
  Search,
  SearchX,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { focusDialog } from "@/lib/focusDialog";
import { createPortal } from "react-dom";
import { getGallery, type GalleryItem } from "@/lib/api";
import { apiFetch, normalizeApiPayload } from "@/lib/api-base";
import { useConfirm } from "@/components/ConfirmDialog";
import Select from "@/components/Select";
import { hasBit, PERM, usePermissions } from "@/lib/usePermissions";
import { useContextMenu } from "@/lib/useContextMenu";
import type { ContextMenuEntry } from "@/components/ContextMenu";
import { Eye, Hash } from "lucide-react";

type ViewMode = "grid" | "list";
type SortMode = "newest" | "oldest" | "name" | "size";

// Должно совпадать с MAX_FILE_SIZE в services/api/app/routers/gallery.py.
const MAX_UPLOAD_SIZE = 50 * 1024 * 1024;
const MAX_UPLOAD_LABEL = "50 МБ";

function fileLabel(item: GalleryItem) {
  return `${item.caption || item.file_name || "Медиа"} · ${item.file_name && item.caption ? item.file_name + " · " : ""}${formatDate(item.created_at)}`;
}

function formatSize(bytes: number | null): string {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}
function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("ru", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function formatDateShort(iso: string): string {
  return new Date(iso).toLocaleDateString("ru", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function firstNonEmptyString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return null;
}

function parsePositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function formatVideoDuration(totalSeconds: number): string {
  const rounded = Math.max(1, Math.round(totalSeconds));
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function getVideoPoster(item: GalleryItem): string | null {
  const raw = item as GalleryItem & Record<string, unknown>;
  const metadata = isRecord(raw.metadata) ? raw.metadata : null;

  return firstNonEmptyString(
    raw.thumbnail_url,
    raw.poster_url,
    raw.preview_url,
    raw.thumb_url,
    metadata?.thumbnail_url,
    metadata?.poster_url,
    metadata?.preview_url,
    metadata?.thumb_url,
  );
}

function getVideoDuration(item: GalleryItem): string | null {
  const raw = item as GalleryItem & Record<string, unknown>;
  const metadata = isRecord(raw.metadata) ? raw.metadata : null;

  const durationText = firstNonEmptyString(raw.duration, metadata?.duration);
  if (durationText) return durationText;

  const durationSeconds =
    parsePositiveNumber(raw.duration_seconds) ??
    parsePositiveNumber(metadata?.duration_seconds);
  if (durationSeconds) return formatVideoDuration(durationSeconds);

  const durationMs =
    parsePositiveNumber(raw.duration_ms) ??
    parsePositiveNumber(metadata?.duration_ms);
  if (durationMs) return formatVideoDuration(durationMs / 1000);

  return null;
}



const IconGrid = () => <Grid3X3 className="w-[15px] h-[15px]" strokeWidth={2.1} />;
const IconList = () => <List className="w-[15px] h-[15px]" strokeWidth={2.1} />;
const IconUpload = () => <Upload className="w-4 h-4" strokeWidth={2.1} />;
const IconTrash = () => <Trash2 className="w-4 h-4" strokeWidth={2.1} />;
const IconDownload = () => <Download className="w-4 h-4" strokeWidth={2.1} />;
const IconClose = () => <X className="w-5 h-5" strokeWidth={2.3} />;
const IconChevronLeft = () => <ChevronLeft className="w-6 h-6" strokeWidth={2.1} />;
const IconChevronRight = () => <ChevronRight className="w-6 h-6" strokeWidth={2.1} />;
const IconPlay = ({ className = "w-4 h-4" }: { className?: string }) => (
  <Play className={className} strokeWidth={2.4} fill="currentColor" aria-hidden />
);
const IconSearch = () => <Search className="w-3.5 h-3.5" strokeWidth={2.1} />;
const IconCheck = () => <Check className="w-5 h-5" strokeWidth={3} />;

function triggerDownload(url: string, filename?: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename ?? "file";
  a.click();
}

const videoFrameCache = new Map<string, string | null>();
const videoFramePending = new Map<string, Promise<string | null>>();

function getVideoFirstFrame(url: string): Promise<string | null> {
  const cached = videoFrameCache.get(url);
  if (cached !== undefined) return Promise.resolve(cached);

  const pending = videoFramePending.get(url);
  if (pending) return pending;

  const task = new Promise<string | null>((resolve) => {
    const video = document.createElement("video");
    let done = false;
    let fallbackTimer: number | null = null;
    let timeoutId: number | null = null;

    function cleanup() {
      video.removeEventListener("loadeddata", onLoadedData);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      video.pause();
      video.removeAttribute("src");
      video.load();
    }

    function finish(frame: string | null) {
      if (done) return;
      done = true;
      videoFrameCache.set(url, frame);
      videoFramePending.delete(url);
      cleanup();
      resolve(frame);
    }

    function captureFrame() {
      if (done) return;
      if (!video.videoWidth || !video.videoHeight) {
        finish(null);
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        finish(null);
        return;
      }
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL("image/jpeg", 0.86));
      } catch {
        finish(null);
      }
    }

    function onLoadedData() {
      if (!Number.isFinite(video.duration) || video.duration <= 0) {
        captureFrame();
        return;
      }
      try {
        video.currentTime = Math.min(0.08, video.duration * 0.01);
        fallbackTimer = window.setTimeout(captureFrame, 180);
      } catch {
        captureFrame();
      }
    }

    function onSeeked() {
      captureFrame();
    }

    function onError() {
      finish(null);
    }

    timeoutId = window.setTimeout(() => finish(null), 6000);
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    video.addEventListener("loadeddata", onLoadedData);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    video.src = url;
  });

  videoFramePending.set(url, task);
  return task;
}

function VideoPreviewSurface({
  src,
  poster,
  duration,
  compact = false,
  showLabel = true,
}: {
  src: string;
  poster: string | null;
  duration: string | null;
  compact?: boolean;
  showLabel?: boolean;
}) {
  const [framePoster, setFramePoster] = useState<string | null>(poster);
  const playWrap = compact ? "h-7 w-7" : "h-9 w-9";
  const playIcon = compact ? "w-3.5 h-3.5" : "w-4 h-4";
  const labelSize = compact ? "text-[9px]" : "text-[11px]";
  const durationSize = compact
    ? "text-[9px] px-1 py-0.5"
    : "text-[10px] px-1.5 py-0.5";
  const effectivePoster = poster ?? framePoster;

  useEffect(() => {
    setFramePoster(poster);
  }, [poster, src]);

  useEffect(() => {
    if (poster || !src) return;
    let alive = true;
    getVideoFirstFrame(src).then((frame) => {
      if (!alive || !frame) return;
      setFramePoster(frame);
    });
    return () => {
      alive = false;
    };
  }, [src, poster]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-900">
      {effectivePoster ? (
        <>
          <img
            src={effectivePoster}
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
          />
          <div className="absolute inset-0 bg-black/30" />
        </>
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-white/10 via-transparent to-white/5" />
      )}

      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-white">
        <span
          className={`${playWrap} grid place-items-center rounded-full border border-white/35 bg-black/45 shadow-xl`}
        >
          <IconPlay className={`${playIcon} ml-[1px]`} />
        </span>
        {showLabel && (
          <span
            className={`${labelSize} font-body font-semibold uppercase tracking-[0.03em] text-white/90`}
          >
          </span>
        )}
      </div>

      {duration && (
        <span
          className={`absolute bottom-1 right-1 rounded-md bg-black/60 ${durationSize} font-body leading-none text-white`}
        >
          {duration}
        </span>
      )}
    </div>
  );
}

function Lightbox({
  item,
  items,
  onClose,
  onDelete,
  meId,
  canManageOthers,
  onPrev,
  onNext,
  onSelect,
}: {
  item: GalleryItem;
  items: GalleryItem[];
  onClose: () => void;
  onDelete: (id: string) => Promise<void>;
  meId: string;
  canManageOthers?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onSelect: (id: string) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [portalRoot, setPortalRoot] = useState<HTMLElement | null>(null);
  const idx = items.findIndex((i) => i.id === item.id);
  const canDelete = item.uploaded_by === meId || !!canManageOthers;
  const itemPoster = item.media_type === "video" ? getVideoPoster(item) : null;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector('[aria-labelledby="confirm-title"]')) return;
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") onPrev();
      if (e.key === "ArrowRight") onNext();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, onPrev, onNext]);

  useEffect(() => {
    setPortalRoot(document.body);
  }, []);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPaddingRight;
    };
  }, []);

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    try {
      await onDelete(item.id);
    } finally {
      setDeleting(false);
    }
  }

  if (!portalRoot) return null;

  return createPortal(
    <div
      ref={focusDialog}
      aria-label="Просмотр медиа"
      className="fixed inset-0 z-[150] bg-black/95 backdrop-blur-[2px] animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex h-[100dvh] w-screen flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/28 px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              onClick={onClose}
              className="lb-icon-btn !h-11 !w-11 !rounded-xl"
              aria-label="Закрыть"
            >
              <IconClose />
            </button>
            <div className="min-w-0">
              <p
                className="truncate text-sm font-semibold text-white"
                title={item.file_name ?? item.caption ?? "Файл"}
              >
                {item.file_name ?? item.caption ?? "Файл"}
              </p>
              <p className="mt-0.5 text-sm text-white/90 truncate">
                {idx + 1} из {items.length} ·{" "}
                <span className="opacity-80">
                  {formatDate(item.created_at)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() =>
                triggerDownload(item.url, item.file_name ?? "file")
              }
              className="lb-icon-btn !h-11 !w-11 !rounded-xl"
              aria-label="Скачать"
              title="Скачать"
            >
              <IconDownload />
            </button>
            {canDelete && (
              <button
                onClick={handleDelete}
                aria-disabled={deleting}
                className="lb-icon-btn danger !h-11 !w-11 !rounded-xl"
                aria-label="Удалить"
                title="Удалить"
              >
                <IconTrash />
              </button>
            )}
          </div>
        </div>

        <div className="relative flex-1 min-h-0">
          <div className="flex h-full w-full items-center justify-center px-0 py-0 sm:px-1 sm:py-1">
            {item.media_type === "image" ? (
              <img
                src={item.url}
                alt={item.caption || item.file_name || "Фото"}
                className="h-full w-full select-none object-contain rounded-xl shadow-2xl"
                draggable={false}
              />
            ) : (
              <video
                src={item.url}
                controls
                autoPlay
                className="h-full w-full object-contain rounded-xl shadow-2xl"
                poster={itemPoster ?? undefined}
                playsInline
              />
            )}
          </div>

          <button
            onClick={onPrev}
            disabled={idx === 0}
            className="absolute left-2 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/45 text-white/75 transition hover:bg-black/60 hover:text-white disabled:pointer-events-none disabled:opacity-35 sm:h-11 sm:w-11"
            aria-label="Предыдущее"
          >
            <IconChevronLeft />
          </button>

          <button
            onClick={onNext}
            disabled={idx === items.length - 1}
            className="absolute right-2 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/45 text-white/75 transition hover:bg-black/60 hover:text-white disabled:pointer-events-none disabled:opacity-35 sm:h-11 sm:w-11"
            aria-label="Следующее"
          >
            <IconChevronRight />
          </button>
        </div>

        <div className="shrink-0 border-t border-white/10 bg-black/30 px-2.5 pt-1.5 pb-2 sm:px-3">
          <div
            className="flex gap-2 overflow-x-auto overflow-y-hidden"
            aria-label="Превью"
          >
            {items.map((it) => {
              const thumbPoster =
                it.media_type === "video" ? getVideoPoster(it) : null;
              const thumbDuration =
                it.media_type === "video" ? getVideoDuration(it) : null;

              return (
                <button
                  key={it.id}
                  className={`h-14 w-14 flex-none overflow-hidden rounded-xl border-2 transition sm:h-[58px] sm:w-[58px] ${
                    it.id === item.id
                      ? "scale-105 border-white/95 opacity-100"
                      : "border-transparent opacity-65 hover:opacity-90"
                  }`}
                  onClick={() => onSelect(it.id)}
                  aria-label={`Открыть ${it.file_name ?? it.caption ?? "файл"}`}
                >
                  {it.media_type === "image" ? (
                    <img
                      src={it.url}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <VideoPreviewSurface
                      src={it.url}
                      poster={thumbPoster}
                      duration={thumbDuration}
                      compact
                      showLabel={!thumbPoster}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>,
    portalRoot,
  );
}

type MediaFilter = "all" | "image" | "video";

const FILTER_LABEL: Record<MediaFilter, string> = {
  all: "Все",
  image: "Фото",
  video: "Видео",
};

const FILTER_EMPTY_TITLE: Record<MediaFilter, string> = {
  all: "Галерея пуста",
  image: "Фото пока нет",
  video: "Видео пока нет",
};

const FILTER_EMPTY_SUB: Record<MediaFilter, string> = {
  all: "Загрузи первое фото или видео",
  image: "Загрузи первое фото",
  video: "Загрузи первое видео",
};

export default function GalleryView({
  familyId,
  meId,
}: {
  familyId: string;
  meId: string;
}) {
  const { confirm, notify } = useConfirm();
  const { perms } = usePermissions();
  const { openContextMenu } = useContextMenu();
  const canManageOthers =
    !!perms &&
    (perms.is_owner ||
      perms.is_administrator ||
      hasBit(perms.base, PERM.MANAGE_GALLERY));
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
  const [sort, setSort] = useState<SortMode>("newest");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lightbox, setPhoto] = useState<string | null>(null);
  const deletingRef = useRef(false);

  useEffect(() => {
    const restore = () => {
      const match = /^#gallery\/([a-zA-Z0-9-]+)$/.exec(location.hash);
      setPhoto(match?.[1] ?? null);
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  function setLightbox(id: string | null) {
    // Перелистывание сохраняет одну запись просмотра в истории.
    if (id && !lightbox) {
      history.pushState({ lentikPhoto: true }, "", "#gallery/" + id);
    } else if (id) {
      history.replaceState({ lentikPhoto: !!history.state?.lentikPhoto }, "", "#gallery/" + id);
    } else if (history.state?.lentikPhoto) {
      history.back();
    } else {
      history.replaceState(null, "", "#gallery");
    }
    setPhoto(id);
  }
  const [isDragging, setIsDragging] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    getGallery(familyId)
      .then(items => { if (active) setItems(items); })
      .catch(() => { if (active) setLoadError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [familyId, attempt]);

  const mediaItems = useMemo(
    () => items.filter((it) => it.media_type !== "file"),
    [items],
  );

  const counts = useMemo(
    () => ({
      all: mediaItems.length,
      image: mediaItems.filter((it) => it.media_type === "image").length,
      video: mediaItems.filter((it) => it.media_type === "video").length,
    }),
    [mediaItems],
  );

  const filtered = useMemo(() => {
    return mediaItems
      .filter((it) => {
        if (mediaFilter !== "all" && it.media_type !== mediaFilter) return false;
        if (!search) return true;
        const q = search.toLowerCase();
        return (
          (it.file_name ?? "").toLowerCase().includes(q) ||
          (it.caption ?? "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sort === "newest")
          return (
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );
        if (sort === "oldest")
          return (
            new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          );
        if (sort === "name")
          return (a.file_name ?? "").localeCompare(b.file_name ?? "");
        if (sort === "size") return (b.file_size ?? 0) - (a.file_size ?? 0);
        return 0;
      });
  }, [mediaItems, search, sort, mediaFilter]);

  async function uploadFiles(files: FileList | File[]) {
    const arr = Array.from(files);
    if (!arr.length) return;

    // Проверяем размер на клиенте — мгновенный понятный ответ, без ожидания 413.
    const tooBig = arr.filter((f) => f.size > MAX_UPLOAD_SIZE);
    const allowed = arr.filter((f) => f.size <= MAX_UPLOAD_SIZE);
    const failed: string[] = [];

    if (allowed.length > 0) {
      setUploading(true);
      setUploadProgress(0);

      const results: GalleryItem[] = [];
      for (let i = 0; i < allowed.length; i++) {
        const form = new FormData();
        form.append("file", allowed[i]);
        try {
          const res = await apiFetch(`/families/${familyId}/gallery`, {
            method: "POST",
            body: form,
          });
          if (res.ok) {
            results.push(normalizeApiPayload<GalleryItem>(await res.json()));
          } else {
            let detail = "";
            try {
              detail = (await res.json())?.detail ?? "";
            } catch {}
            failed.push(
              `${allowed[i].name} — ${detail || `ошибка ${res.status}`}`,
            );
          }
        } catch {
          failed.push(`${allowed[i].name} — нет соединения с сервером`);
        }
        setUploadProgress(Math.round(((i + 1) / allowed.length) * 100));
      }
      setItems((p) => [...results, ...p]);
      setUploading(false);
    }

    if (tooBig.length > 0 || failed.length > 0) {
      const onlySize = tooBig.length > 0 && failed.length === 0;
      await notify({
        title: onlySize
          ? tooBig.length === 1
            ? "Файл слишком большой"
            : "Файлы слишком большие"
          : "Не все файлы загружены",
        tone: "danger",
        description: (
          <div className="space-y-1 text-left">
            {tooBig.length > 0 && (
              <>
                <p>Максимальный размер — {MAX_UPLOAD_LABEL}. Не загружены:</p>
                {tooBig.map((f) => (
                  <p key={f.name} className="text-ink-500">
                    • {f.name} — {formatSize(f.size)}
                  </p>
                ))}
              </>
            )}
            {failed.map((line, i) => (
              <p key={`f-${i}`} className="text-ink-500">
                • {line}
              </p>
            ))}
          </div>
        ),
      });
    }
  }

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);
  const onDragLeave = useCallback(() => setIsDragging(false), []);
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer.files) uploadFiles(e.dataTransfer.files);
    },
    [uploadFiles],
  );

  function stopControlPropagation(e: React.SyntheticEvent) {
    e.stopPropagation();
  }

  function toggleSelect(id: string) {
    setSelected((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  function handleSelectControlClick(
    id: string,
    e: React.MouseEvent<HTMLButtonElement>,
  ) {
    e.preventDefault();
    e.stopPropagation();
    toggleSelect(id);
  }

  async function deleteItems(ids: string[]) {
    if (deletingRef.current || !ids.length) return false;
    const item = items.find(it => it.id === ids[0]);
    if (!item) return false;
    deletingRef.current = true;
    try {
      const single = ids.length === 1;
      const accepted = await confirm({
        title: single ? "Удалить файл?" : "Удалить выбранные файлы?",
        description: single ? fileLabel(item) : `Выбрано файлов: ${ids.length}. Они будут удалены из семейной галереи.`,
        confirmLabel: "Удалить",
        tone: "danger",
      });
      if (!accepted) return false;

      const path = `/families/${familyId}/gallery`;
      const response = single
        ? await apiFetch(`${path}/${ids[0]}`, { method: "DELETE" })
        : await apiFetch(`${path}/bulk-delete`, { method: "POST", body: JSON.stringify({ ids }) });
      if (!response.ok) throw new Error();
      // Массовый запрос может пропустить файлы без права на удаление.
      const remaining = single ? [] : await getGallery(familyId);
      const skipped = remaining.filter(it => ids.includes(it.id));
      setItems(prev => single ? prev.filter(it => it.id !== item.id) : remaining);
      setSelected(new Set(skipped.map(it => it.id)));
      if (skipped.length) {
        await notify({ title: "Некоторые файлы остались", description: "Проверьте права на удаление отмеченных файлов." });
      }
      return true;
    } catch {
      await notify({ title: "Удаление не подтверждено", description: "Проверьте соединение и права доступа. Обновите галерею перед повторной попыткой.", tone: "danger" });
      return false;
    } finally {
      deletingRef.current = false;
    }
  }

  function openItemMenu(item: GalleryItem, e: React.MouseEvent) {
    const canDel = item.uploaded_by === meId || canManageOthers;
    const entries: ContextMenuEntry[] = [
      { label: "Открыть", icon: Eye, onClick: () => setLightbox(item.id) },
      {
        label: "Скачать",
        icon: Download,
        onClick: () => triggerDownload(item.url, item.file_name ?? "file"),
      },
    ];
    if (perms?.is_developer) {
      entries.push({
        label: "Копировать ID",
        icon: Hash,
        onClick: () => void navigator.clipboard?.writeText(item.id),
      });
    }
    if (canDel) {
      entries.push({ type: "separator" });
      entries.push({
        label: "Удалить",
        icon: Trash2,
        danger: true,
        onClick: () => void deleteItems([item.id]),
      });
    }
    openContextMenu(e, entries);
  }

  function openButton(item: GalleryItem) {
    return (
      <button
        type="button"
        className="gallery-open"
        aria-label={`Открыть ${fileLabel(item)}`}
        onClick={e => {
          e.stopPropagation();
          setLightbox(item.id);
        }}
      />
    );
  }

  const lightboxItem = lightbox
    ? (filtered.find((i) => i.id === lightbox) ?? null)
    : null;
  const lightboxIdx = lightboxItem ? filtered.indexOf(lightboxItem) : -1;

  return (
    <div
      className={`gallery-shell ${isDragging ? "dragging" : ""}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {isDragging && (
        <div className="drag-overlay">
          <div className="drag-card">
            <div className="text-5xl mb-3" aria-hidden>
              📁
            </div>
            <p className="text-ink-700 font-semibold font-display text-lg">
              Отпусти для загрузки
            </p>
            <p className="text-ink-400 text-sm font-body mt-1">
              Можно загружать фото и видео
            </p>
          </div>
        </div>
      )}

      <header className="gallery-head glass-topbar glossy">
        <div className="head-row">
          <div className="min-w-0">
            <h2 className="head-title">Галерея</h2>
            <p className="head-sub">
              {filtered.length} файлов ·{" "}
              <span className="opacity-80">
                {sort === "newest"
                  ? "Сначала новые"
                  : sort === "oldest"
                    ? "Сначала старые"
                    : sort === "name"
                      ? "По имени"
                      : "По размеру"}
              </span>
            </p>
          </div>

          <div className="head-actions">
            <button
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="ui-btn ui-btn-primary"
              type="button"
            >
              <IconUpload />
              {uploading ? `${uploadProgress}%` : "Загрузить"}
            </button>

            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) uploadFiles(e.target.files);
                e.target.value = "";
              }}
            />

            <div className="segmented" role="group" aria-label="Вид">
              {(["grid", "list"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setViewMode(m)}
                  className={`seg-btn ${viewMode === m ? "active" : ""}`}
                  type="button"
                  aria-label={m === "grid" ? "Сетка" : "Список"}
                  aria-pressed={viewMode === m}
                >
                  {m === "grid" ? <IconGrid /> : <IconList />}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="head-row secondary">
          <div
            className="media-filter"
            role="group"
            aria-label="Тип медиа"
          >
            {(["all", "image", "video"] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={mediaFilter === f}
                onClick={() => setMediaFilter(f)}
                className={`media-filter-btn ${mediaFilter === f ? "active" : ""}`}
              >
                <span>{FILTER_LABEL[f]}</span>
                <span className="media-filter-count">{counts[f]}</span>
              </button>
            ))}
          </div>

          <div className="search">
            <span className="search-ic" aria-hidden>
              <IconSearch />
            </span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск…"
              className="search-input" aria-label="Поиск по галерее"
            />
          </div>

          <Select<SortMode>
            value={sort}
            onChange={setSort}
            options={[
              { value: "newest", label: "Сначала новые" },
              { value: "oldest", label: "Сначала старые" },
              { value: "name", label: "По имени" },
              { value: "size", label: "По размеру" },
            ]}
          />

        </div>
      </header>

      {selected.size > 0 && (
        <div className="bulk">
          <span className="bulk-text">Выбрано: {selected.size}</span>
          <button
            onClick={() => void deleteItems(Array.from(selected))}
            className="ui-btn ui-btn-danger"
            type="button"
          >
            <IconTrash /> Удалить
          </button>
          <button
            onClick={() => setSelected(new Set())}
            className="ui-btn ui-btn-subtle"
            type="button"
          >
            Отмена
          </button>
        </div>
      )}
      <div className="gallery-body">
        {loading && (
          <div className="flex justify-center pt-20">
            <div className="w-8 h-8 border-2 border-cream-300 border-t-warm-400 rounded-full animate-spin" />
          </div>
        )}

        {loadError && (
          <div className="empty">
            <p role="alert">Не удалось загрузить галерею. Проверьте соединение.</p>
            <button type="button" className="ui-btn ui-btn-subtle" onClick={() => setAttempt(n => n + 1)}>
              Повторить
            </button>
          </div>
        )}
        {!loading && !loadError && filtered.length === 0 && (
          <div className="empty">
            <div className="empty-badge" aria-hidden>
              {search ? (
                <SearchX className="w-7 h-7 text-ink-300" strokeWidth={2} />
              ) : (
                <ImageIcon className="w-7 h-7 text-ink-300" strokeWidth={2} />
              )}
            </div>
            <div>
              <p className="empty-title">
                {search ? "Ничего не найдено" : FILTER_EMPTY_TITLE[mediaFilter]}
              </p>
              <p className="empty-sub">
                {search ? "Попробуй другой запрос" : FILTER_EMPTY_SUB[mediaFilter]}
              </p>
            </div>
            {!search && (
              <button
                onClick={() => fileRef.current?.click()}
                className="ui-btn ui-btn-primary"
                type="button"
              >
                Загрузить
              </button>
            )}
          </div>
        )}

        {!loading && viewMode === "grid" && filtered.length > 0 && (
          <div className="grid-wrap">
            {filtered.map((item) => {
              const isSelected = selected.has(item.id);
              const canDel = item.uploaded_by === meId || canManageOthers;
              const videoPoster =
                item.media_type === "video" ? getVideoPoster(item) : null;
              const videoDuration =
                item.media_type === "video" ? getVideoDuration(item) : null;

              return (
                <div
                  key={item.id}
                  onContextMenu={(e) => openItemMenu(item, e)}
                  className={`tile group ${isSelected ? "selected" : ""}`}
                >
                  {openButton(item)}
                  {item.media_type === "image" ? (
                    <img
                      src={item.url}
                      alt={item.caption || item.file_name || "Фото"}
                      className="tile-media"
                      loading="lazy"
                    />
                  ) : (
                    <VideoPreviewSurface
                      src={item.url}
                      poster={videoPoster}
                      duration={videoDuration}
                    />
                  )}

                  <button
                    data-gallery-control="true"
                    onPointerDown={stopControlPropagation}
                    onMouseDown={stopControlPropagation}
                    onClick={(e) => handleSelectControlClick(item.id, e)}
                    className={`tile-check ${isSelected ? "on" : ""} !opacity-100 !translate-y-0 !scale-100 z-10`}
                    aria-pressed={isSelected} aria-label={`Выбрать ${fileLabel(item)}`}
                    type="button"
                  >
                    {isSelected && <IconCheck />}
                  </button>

                  <div className="tile-overlay">
                    <div className="tile-actions">
                      <button
                        data-gallery-control="true"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerDownload(item.url, item.file_name ?? "file");
                        }}
                        className="tile-btn" aria-label={`Скачать ${fileLabel(item)}`}
                        title="Скачать"
                        type="button"
                      >
                        <IconDownload />
                      </button>

                      {canDel && (
                        <button
                          data-gallery-control="true"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteItems([item.id]);
                          }}
                          className="tile-btn danger" aria-label={`Удалить ${fileLabel(item)}`}
                          title="Удалить"
                          type="button"
                        >
                          <IconTrash />
                        </button>
                      )}
                    </div>

                    <div className="tile-meta">
                      <p className="tile-name">
                        {item.file_name ?? item.caption ?? "Файл"}
                      </p>
                      <p className="tile-sub">
                        {item.uploaded_by_name} ·{" "}
                        {formatDateShort(item.created_at)} ·{" "}
                        {formatSize(item.file_size)}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!loading && viewMode === "list" && filtered.length > 0 && (
          <div className="list-wrap">
            {filtered.map((item) => {
              const isSelected = selected.has(item.id);
              const videoPoster =
                item.media_type === "video" ? getVideoPoster(item) : null;
              const videoDuration =
                item.media_type === "video" ? getVideoDuration(item) : null;
              return (
                <div
                  key={item.id}
                  onContextMenu={(e) => openItemMenu(item, e)}
                  className={`row group ${isSelected ? "selected" : ""}`}
                >
                  {openButton(item)}
                  <div
                    data-gallery-control="true"
                    className="flex items-center self-stretch"
                    onPointerDown={stopControlPropagation}
                    onMouseDown={stopControlPropagation}
                  >
                    <button
                      data-gallery-control="true"
                      onPointerDown={stopControlPropagation}
                      onMouseDown={stopControlPropagation}
                      onClick={(e) => handleSelectControlClick(item.id, e)}
                      className={`row-check ${isSelected ? "on" : ""}`}
                      type="button"
                      aria-pressed={isSelected} aria-label={`Выбрать ${fileLabel(item)}`}
                    >
                      {isSelected && <IconCheck />}
                    </button>
                  </div>

                  <div className="row-thumb">
                    {item.media_type === "image" ? (
                      <img
                        src={item.url}
                        alt={item.caption || item.file_name || "Фото"}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <VideoPreviewSurface
                        src={item.url}
                        poster={videoPoster}
                        duration={videoDuration}
                        compact
                      />
                    )}
                  </div>

                  <div className="row-main">
                    <p
                      className="row-title"
                      title={item.file_name ?? item.caption ?? "Файл"}
                    >
                      {item.file_name ?? item.caption ?? "Файл"}
                    </p>
                    <p className="row-sub">
                      {item.uploaded_by_name} ·{" "}
                      {formatDateShort(item.created_at)}
                    </p>
                  </div>

                  <div className="row-size">{formatSize(item.file_size)}</div>

                  <div
                    className={`row-tag ${item.media_type === "image" ? "img" : "vid"}`}
                  >
                    {item.media_type === "image" ? "Фото" : "Видео"}
                  </div>

                  <button
                    data-gallery-control="true"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerDownload(item.url, item.file_name ?? "file");
                    }}
                    className="row-btn"
                    type="button"
                    aria-label={`Скачать ${fileLabel(item)}`}
                    title="Скачать"
                  >
                    <IconDownload />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {lightboxItem && (
        <Lightbox
          item={lightboxItem}
          items={filtered}
          meId={meId}
          canManageOthers={canManageOthers}
          onClose={() => setLightbox(null)}
          onDelete={async (id) => {
            if (!(await deleteItems([id])) || location.hash !== "#gallery/" + id) return;
            const next = filtered[lightboxIdx + 1] ?? filtered[lightboxIdx - 1];
            setLightbox(next?.id ?? null);
          }}
          onPrev={() =>
            lightboxIdx > 0 && setLightbox(filtered[lightboxIdx - 1].id)
          }
          onNext={() =>
            lightboxIdx < filtered.length - 1 &&
            setLightbox(filtered[lightboxIdx + 1].id)
          }
          onSelect={(id) => setLightbox(id)}
        />
      )}
    </div>
  );
}
