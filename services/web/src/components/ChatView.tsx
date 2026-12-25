"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { collectChatHistory, createHistoryRecovery, mergeHistory } from "@/lib/chat-history";
import { ChatDraft, draftKey } from "@/lib/chat-draft";
export type { ChatDraft } from "@/lib/chat-draft";
import ChatVoiceRecorder from "@/components/ChatVoiceRecorder";
import { CallButton } from "./CallProvider";
import Modal from "@/components/Modal";
import Tooltip from "@/components/Tooltip";
import {
  Clock as ClockIcon,
  Download,
  Eye,
  SmilePlus,
  CornerUpLeft,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Pause,
  Pencil,
  Pin,
  Play,
  Search,
  SendHorizontal,
  Smile,
  Trash2,
  X,
} from "lucide-react";

function formatChatSlowMode(sec: number): string {
  if (sec < 60) return `${sec} с`;
  if (sec < 3600) return `${Math.round(sec / 60)} мин`;
  return `${Math.round(sec / 3600)} ч`;
}

// ── Expert: debug-панель WebSocket ──────────────────────────────────────────
type WsDebugEntry = { raw: string; type: string; at: number };
const WS_DEBUG_LIMIT = 40;

function setWsDebugEntry(
  entry: WsDebugEntry,
  setter: React.Dispatch<React.SetStateAction<WsDebugEntry[]>>,
) {
  setter((prev) => {
    const next = [entry, ...prev];
    return next.length > WS_DEBUG_LIMIT ? next.slice(0, WS_DEBUG_LIMIT) : next;
  });
}

function formatWsTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${ms}`;
}
import {
  addReaction,
  deleteMessage,
  editMessage,
  getMessages,
  markMessagesRead,
  pinChatMessage,
  removeReaction,
  searchChatMessages,
  sendInteraction,
  sendMessage,
  sendMessageWithFiles,
  submitModal,
  unpinChatMessage,
  type Chat,
  type Family,
  type Me,
  type Message,
  type MessageAttachment,
  type MsgActionRow,
  type MessageSearchResult,
  type ModalSpec,
} from "@/lib/api";
import { fetchWsTicket, resolveUploadedAvatarUrl, toAbsoluteApiUrl, wsUrl } from "@/lib/api-base";
import UserMiniProfilePopover, {
  type UserMiniProfile,
} from "@/components/UserMiniProfilePopover";
import { useConfirm } from "@/components/ConfirmDialog";
import { EmojiPickerPopover } from "@/components/EmojiPicker";
import { useUserMode } from "@/lib/useUserMode";
import {
  hasBit,
  PERM,
  useChatPermissions,
  usePermissions,
} from "@/lib/usePermissions";
import { useContextMenu } from "@/lib/useContextMenu";
import { buildUserMenuEntries } from "@/lib/userMenuItems";
import type { ContextMenuEntry } from "@/components/ContextMenu";
import BanUserModal from "@/components/BanUserModal";
import { adminUnbanUser } from "@/lib/api";
import { useRouter } from "next/navigation";
import { CornerUpLeft as ReplyIcon, Copy as CopyIcon, Pin as PinIcon, Pencil as PencilIcon, Trash2 as TrashIcon, Hash as HashIcon } from "lucide-react";
import MediaLightbox, {
  CustomVideoPlayer,
  type LightboxMedia,
} from "@/components/MediaLightbox";
import { useUserPopover } from "@/lib/useUserPopover";
import Age18Gate, { useAge18Gate } from "@/components/Age18Gate";

type ToolbarPlacement = "above" | "below";

const MAX_ATTACHMENTS_PER_MESSAGE = 8;
// Должно совпадать с MAX_ATTACHMENT_SIZE в services/api/app/routers/chats.py.
const MAX_CHAT_FILE_SIZE = 50 * 1024 * 1024;
const MAX_CHAT_FILE_LABEL = "50 МБ";
const TOOLBAR_MIN_SPACE = 72;
const TOOLBAR_HIDE_DELAY_MS = 120;
const MIN_SEARCH_QUERY_LENGTH = 2;
const SEARCH_DEBOUNCE_MS = 260;

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("ru", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  if (d.toDateString() === today.toDateString()) return "Сегодня";
  if (d.toDateString() === yesterday.toDateString()) return "Вчера";

  return d.toLocaleDateString("ru", { day: "numeric", month: "long" });
}

function formatFullDate(iso: string) {
  return new Date(iso).toLocaleDateString("ru", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function formatSearchTimestamp(iso: string) {
  return `${formatDate(iso)} · ${formatTime(iso)}`;
}

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function summarizeMessagePreview(text: string | null | undefined, max = 100) {
  const compact = (text ?? "").replace(/\s+/g, " ").trim();
  if (!compact) return "Без текста";
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max)}…`;
}

function parsePinnedPreviewPayload(value: unknown): Chat["pinned_message"] | null {
  if (!value || typeof value !== "object") return null;

  const preview = value as {
    preview_text?: unknown;
    author_display_name?: unknown;
    created_at?: unknown;
  };

  if (typeof preview.preview_text !== "string") return null;
  if (typeof preview.created_at !== "string") return null;

  return {
    preview_text: preview.preview_text,
    author_display_name:
      typeof preview.author_display_name === "string"
        ? preview.author_display_name
        : null,
    created_at: preview.created_at,
  };
}

function sanitizeAttachmentUrl(url: string): string {
  try {
    const parsed = new URL(url, typeof window !== "undefined" ? window.location.origin : "http://localhost");
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}

function normalizeMessage(message: Message): Message {
  return {
    ...message,
    attachments: (message.attachments ?? []).map((a) => ({
      ...a,
      url: sanitizeAttachmentUrl(toAbsoluteApiUrl(a.url)),
    })),
    reactions: (message.reactions ?? []).map((reaction) => ({
      emoji: reaction.emoji,
      count: reaction.count ?? reaction.user_ids?.length ?? 0,
      user_ids: reaction.user_ids ?? [],
    })),
    readers: (message.readers ?? []).map((reader) => ({
      ...reader,
      avatar_url: reader.avatar_url ? toAbsoluteApiUrl(reader.avatar_url) : null,
    })),
  };
}

function renderText(text: string, meUsername: string) {
  const parts = text.split(/(@[\w_]+)/g);
  return parts.map((part, i) => {
    if (part.startsWith("@")) {
      const uname = part.slice(1);
      const isMe = uname === meUsername;
      return (
        <span
          key={i}
          className={`inline-flex rounded px-1.5 py-0.5 text-[13px] font-medium ${
            isMe
              ? "bg-[var(--accent-soft)] text-[color:var(--text-primary)] border border-[color:var(--accent-border)]"
              : "bg-[var(--bg-surface-strong)] text-ink-700 border border-[color:var(--border-glass)]"
          }`}
          title={isMe ? "Это вы" : `Упоминание: ${uname}`}
        >
          {part}
        </span>
      );
    }
    return part;
  });
}

// Phase 3 — рендер интерактивных компонентов сообщения (кнопки/select).
function MessageComponents({
  rows,
  onInteract,
}: {
  rows: MsgActionRow[];
  onInteract: (
    customId: string,
    type: "button" | "select",
    values?: string[],
  ) => Promise<void>;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const rowsKey = useMemo(() => JSON.stringify(rows), [rows]);
  // Бот обновил сообщение (новые компоненты) → снимаем «загрузку».
  useEffect(() => {
    setPending(null);
  }, [rowsKey]);

  async function run(
    customId: string,
    type: "button" | "select",
    values?: string[],
  ) {
    if (pending) return;
    setPending(customId);
    // Фолбэк-таймаут: если бот не ответил за 15с — компонент снова активен.
    window.setTimeout(
      () => setPending((p) => (p === customId ? null : p)),
      15000,
    );
    try {
      await onInteract(customId, type, values);
    } catch {
      setPending((p) => (p === customId ? null : p));
    }
  }

  const btnStyle = (style: "primary" | "secondary" | "danger") =>
    style === "primary"
      ? "bg-[var(--accent)] text-[color:var(--text-on-dark)] border-[color:var(--accent-border)]"
      : style === "danger"
        ? "bg-[var(--danger-bg-soft)] text-[color:var(--danger-fg-bold)] border-[color:var(--danger-border)]"
        : "bg-[var(--bg-surface)] text-ink-700 border-[color:var(--border-glass)]";

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {rows.map((row, ri) => (
        <div key={ri} className="flex flex-wrap items-center gap-1.5">
          {row.components.map((c) =>
            c.type === "button" ? (
              <button
                key={c.custom_id}
                type="button"
                disabled={c.disabled || pending !== null}
                onClick={() => void run(c.custom_id, "button")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-semibold border transition disabled:opacity-50 active:scale-[0.98] ${btnStyle(c.style)}`}
              >
                {pending === c.custom_id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2.2} />
                )}
                {c.label}
              </button>
            ) : (
              <select
                key={c.custom_id}
                disabled={c.disabled || pending !== null}
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) void run(c.custom_id, "select", [e.target.value]);
                }}
                className="rounded-lg border border-[color:var(--border-glass)] bg-[var(--bg-surface)] px-3 py-1.5 text-[13px] text-ink-700 outline-none disabled:opacity-50 min-w-[160px]"
              >
                <option value="" disabled>
                  {c.placeholder || "Выбрать…"}
                </option>
                {c.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function BotModalDialog({
  spec,
  onClose,
  onSubmit,
}: {
  spec: ModalSpec;
  onClose: () => void;
  onSubmit: (values: Record<string, string>) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const input of spec.inputs) initial[input.custom_id] = input.value ?? "";
    return initial;
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    for (const input of spec.inputs) {
      if (input.required !== false && !values[input.custom_id]?.trim()) {
        setError(`Заполните: ${input.label}`);
        return;
      }
    }
    setError("");
    setSubmitting(true);
    try {
      await onSubmit(values);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось отправить форму");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal title={spec.title} busy={submitting} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        {spec.inputs.map((input, index) => (
          <div key={input.custom_id}>
            <label htmlFor={`bot-input-${index}`} className="text-sm font-semibold text-ink-700 mb-1.5 block">
              {input.label}
              {input.required === false && (
                <span className="text-ink-300 normal-case font-normal"> (необязательно)</span>
              )}
            </label>
            {input.style === "paragraph" ? (
              <textarea
                className="input-field resize-none"
                rows={3}
                id={`bot-input-${index}`}
                value={values[input.custom_id] ?? ""}
                onChange={(e) =>
                  setValues((p) => ({ ...p, [input.custom_id]: e.target.value }))
                }
                placeholder={input.placeholder ?? ""}
                maxLength={input.max_length ?? 4000}
              />
            ) : (
              <input
                type="text"
                className="input-field"
                id={`bot-input-${index}`}
                value={values[input.custom_id] ?? ""}
                onChange={(e) =>
                  setValues((p) => ({ ...p, [input.custom_id]: e.target.value }))
                }
                placeholder={input.placeholder ?? ""}
                maxLength={input.max_length ?? 4000}
              />
            )}
          </div>
        ))}
        {error && <p role="alert" className="text-[color:var(--danger-fg-bold)] text-sm font-body">{error}</p>}
        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="submit"
            className="flex-1 ui-btn ui-btn-primary py-2.5 text-sm rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-50"
            disabled={submitting}
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.2} /> : null}
            {submitting ? "Отправка…" : "Отправить"}
          </button>
          <button
            type="button"
            className="flex-1 ui-btn ui-btn-subtle py-2.5"
            onClick={onClose}
            disabled={submitting}
          >
            Отмена
          </button>
        </div>
      </form>
    </Modal>
  );
}

function MessageAvatar({
  avatarUrl,
  fallback,
  label,
  active,
  onClick,
  onContextMenu,
}: {
  avatarUrl: string | null;
  fallback: string;
  label: string;
  active?: boolean;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onContextMenu?: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const showImage = Boolean(avatarUrl) && !imageFailed;

  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      className={`w-10 h-10 rounded-full overflow-hidden grid place-items-center font-semibold shrink-0 border border-[color:var(--border-glass-strong)] shadow-[0_8px_20px_var(--scrim-2)] bg-gradient-to-br from-warm-300 via-warm-400 to-warm-500 text-[color:var(--text-on-dark)] transition ${
        active ? "ring-2 ring-[color:var(--border-glass-strong)]" : "hover:scale-[1.03]"
      }`}
      aria-label={label}
      title={label}
    >
      {showImage ? (
        <img
          src={avatarUrl ?? ""}
          alt=""
          className="w-full h-full object-cover"
          onError={() => setImageFailed(true)}
        />
      ) : (
        fallback
      )}
    </button>
  );
}


function VoiceAttachmentPlayer({ attachment }: { attachment: MessageAttachment }) {
  const audioRef = React.useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState<number | null>(null);
  const safeAudioSrc = sanitizeAttachmentUrl(attachment.url);

  const bars = React.useMemo(() => {
    let hash = 0;
    for (let i = 0; i < attachment.url.length; i++) {
      hash = (hash * 31 + attachment.url.charCodeAt(i)) & 0xffffffff;
    }
    return Array.from({ length: 28 }, (_, i) => {
      const h = (((hash >> (i % 8)) & 0xf) / 15) * 18 + 4;
      return Math.round(h);
    });
  }, [attachment.url]);

  const fmt = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, "0")}`;
  };

  const toggle = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      void el.play();
    }
  };

  return (
    <div className="flex items-center gap-2.5 py-2 px-3 rounded-xl border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] max-w-[260px]">
      <audio
        ref={audioRef}
        src={safeAudioSrc || undefined}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCurrentTime(0); }}
        onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime ?? 0)}
        onLoadedMetadata={() => setDuration(audioRef.current?.duration ?? null)}
        preload="metadata"
      />
      <button
        type="button"
        onClick={toggle}
        className="w-8 h-8 rounded-full bg-ink-900 text-[color:var(--text-on-dark)] grid place-items-center shrink-0 hover:bg-ink-700 transition"
        aria-label={playing ? "Пауза" : "Воспроизвести"}
      >
        {playing ? (
          <Pause className="w-3.5 h-3.5" strokeWidth={2.2} />
        ) : (
          <Play className="w-3.5 h-3.5 ml-0.5" strokeWidth={2.2} />
        )}
      </button>
      <div className="flex items-center gap-px flex-1">
        {bars.map((h, i) => (
          <div
            key={i}
            className="rounded-full bg-ink-400 w-[2px] shrink-0"
            style={{ height: `${h}px`, opacity: playing ? 0.8 : 0.4 }}
          />
        ))}
      </div>
      <span className="text-[11px] text-ink-400 font-body shrink-0">
        {fmt(currentTime)}{duration ? ` / ${fmt(duration)}` : ""}
      </span>
    </div>
  );
}

function AttachmentView({
  attachment,
  onOpenMedia,
}: {
  attachment: MessageAttachment;
  onOpenMedia?: (media: LightboxMedia) => void;
}) {
  const size = attachment.file_size ? formatBytes(attachment.file_size) : null;
  const safeAttachmentUrl = (() => {
    try {
      const parsed = new URL(attachment.url, window.location.origin);
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : "about:blank";
    } catch {
      return "about:blank";
    }
  })();

  if (attachment.kind === "voice") {
    return <VoiceAttachmentPlayer attachment={attachment} />;
  }

  if (attachment.kind === "image") {
    const safeImageSrc = sanitizeAttachmentUrl(attachment.url);
    if (!safeImageSrc) return null;
    return (
      <button
        type="button"
        onClick={() =>
          onOpenMedia?.({
            kind: "image",
            url: safeImageSrc,
            fileName: attachment.file_name,
          })
        }
        className="inline-block group/img w-fit max-w-[min(362px,100%)] relative rounded-lg overflow-hidden border border-[color:var(--border-glass)] shadow-sm transition hover:brightness-95"
        aria-label={`Открыть ${attachment.file_name}`}
      >
        <img
          src={safeImageSrc}
          alt={attachment.file_name}
          className="max-w-full max-h-[320px] block object-cover"
        />
      </button>
    );
  }

  if (attachment.kind === "video") {
    return (
      <div className="max-w-[min(420px,100%)] w-full">
        <CustomVideoPlayer
          src={attachment.url}
          className="max-h-[320px] border border-[color:var(--border-glass)] shadow-sm"
        />
      </div>
    );
  }

  const safeHref = (() => {
    try {
      const parsed = new URL(attachment.url, window.location.origin);
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "#";
    } catch {
      return "#";
    }
  })();

  return (
    <a
      href={safeHref}
      download={attachment.file_name}
      className="inline-flex items-center gap-2 rounded-lg border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] px-3 py-2 text-ink-700 hover:bg-[var(--bg-surface-strong)] transition"
    >
      <FileText className="w-4 h-4 text-ink-500" />
      <span className="text-[13px] font-medium">{attachment.file_name}</span>
      {size && <span className="text-[11px] text-ink-400">{size}</span>}
    </a>
  );
}

export default function ChatView({
  familyId,
  chat,
  me,
  family,
  onLeave,
  drafts,
}: {
  drafts: Map<string, ChatDraft>;
  familyId: string;
  chat: Chat;
  me: Me;
  family?: Family;
  onLeave?: () => void;
}) {
  const ageGate = useAge18Gate(chat.id, !!chat.is_18plus, me.birthday);
  const { confirm, notify } = useConfirm();
  const { isExpert } = useUserMode();
  const chatPerms = useChatPermissions(chat.id);
  const canSendMessages = hasBit(chatPerms, PERM.SEND_MESSAGES);
  const canAttachFiles = hasBit(chatPerms, PERM.ATTACH_FILES);
  const canSendVoice = hasBit(chatPerms, PERM.SEND_VOICE);
  const canAddReactions = hasBit(chatPerms, PERM.ADD_REACTIONS);
  const canManageMessages = hasBit(chatPerms, PERM.MANAGE_MESSAGES);
  const canManageOwn = hasBit(chatPerms, PERM.MANAGE_OWN_MESSAGES);
  const { perms: familyPerms } = usePermissions();
  const { openContextMenu } = useContextMenu();
  const router = useRouter();
  const [banTarget, setBanTarget] = useState<{ user_id: string; display_name: string } | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const historyRef = useRef(messages);
  useLayoutEffect(() => { historyRef.current = messages; }, [messages]);
  const [openModal, setOpenModal] = useState<{
    interactionId: string;
    messageId: string;
    spec: ModalSpec;
  } | null>(null);
  const [ephemeralMessages, setEphemeralMessages] = useState<
    {
      id: string;
      text: string;
      components: MsgActionRow[];
      authorDisplayName: string | null;
    }[]
  >([]);
  const key = draftKey(me.id, familyId, chat.id);
  const draft = useMemo(() => drafts.get(key) ?? new ChatDraft(), [drafts, key]);
  const { text, selectedFiles, replyTo, sending, error: sendError } =
    useSyncExternalStore(draft.subscribe, draft.read, draft.read);
  const setText = (value: string) => draft.edit({ text: value });
  const setReplyTo = (value: Message | null) => draft.edit({ replyTo: value });
  const [historyError, setHistoryError] = useState(false);
  const [retryCatchUp, setRetryCatchUp] = useState<() => void>();
  const [attempt, setAttempt] = useState(0);
  const [newMessages, setNewMessages] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [emojiPickerForId, setEmojiPickerForId] = useState<string | null>(null);
  const [emojiPickerAnchorRect, setEmojiPickerAnchorRect] = useState<DOMRect | null>(null);
  // Вставка эмодзи в текст сообщения.
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const [composerEmojiAnchor, setComposerEmojiAnchor] = useState<DOMRect | null>(null);
  const [toolbarPlacement, setToolbarPlacement] = useState<Record<string, ToolbarPlacement>>({});
  const [pinnedMessageId, setPinnedMessageId] = useState<string | null>(
    chat.pinned_message_id ?? null,
  );
  const [pinnedMessagePreview, setPinnedMessagePreview] = useState<Chat["pinned_message"] | null>(
    chat.pinned_message ?? null,
  );
  const [pinUpdatingForId, setPinUpdatingForId] = useState<string | null>(null);

  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);

  // Expert: буфер последних сырых ws-сообщений для debug-панели.
  const [wsDebugLog, setWsDebugLog] = useState<WsDebugEntry[]>([]);
  const [wsDebugOpen, setWsDebugOpen] = useState(false);
  const isExpertRef = useRef(isExpert);
  useEffect(() => {
    isExpertRef.current = isExpert;
    if (!isExpert) setWsDebugOpen(false);
  }, [isExpert]);
  const pushWsDebug = useCallback((raw: string) => {
    if (!isExpertRef.current) return;
    let type = "—";
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.type === "string") type = parsed.type;
    } catch {
      type = "(не JSON)";
    }
    setWsDebugEntry({ raw, type, at: Date.now() }, setWsDebugLog);
  }, []);

  const [mentionStart, setMentionStart] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [lightboxMedia, setLightboxMedia] = useState<LightboxMedia | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<MessageSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchHint, setSearchHint] = useState<string | null>(null);

  const messagesViewportRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const highlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toolbarHideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Trigger elements excluded from the emoji popover's outside-click so that
  // clicking the trigger again toggles (rather than close-then-reopen).
  const emojiBtnRef = useRef<HTMLButtonElement>(null);
  const reactionTriggerRef = useRef<HTMLElement | null>(null);
  const [reactionStatus, setReactionStatus] = useState<Record<string, "pending" | "failed">>({});
  const reactionRequests = useRef(new Map<string, { emoji: string; added: boolean }>());
  const confirmReaction = useCallback((messageId: string) => {
    reactionRequests.current.delete(messageId);
    setReactionStatus((current) => {
      const next = { ...current };
      delete next[messageId];
      return next;
    });
  }, []);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const followLatest = useRef(true);
  const lastMessageId = useRef<string | undefined>(undefined);
  const readMarkedIdsRef = useRef<Set<string>>(new Set());
  const {
    popoverUser,
    popoverAnchorRect,
    popoverOpenKey,
    popoverRef,
    openPopover,
    closePopover,
  } = useUserPopover<UserMiniProfile>();

  const receiveMessage = useCallback((message: Message) => {
    if (message.chat_id !== chat.id) return false;
    const normalized = normalizeMessage(message);
    setMessages((prev) => prev.some((m) => m.id === message.id) ? prev : [...prev, normalized]);
    return true;
  }, [chat.id]);

  useLayoutEffect(() => {
    drafts.set(key, draft);
    draft.onDelivered = receiveMessage;
    return () => {
      draft.onDelivered = undefined;
      const saved = draft.read();
      if (!saved.sending && !saved.text && !saved.selectedFiles.length && !saved.replyTo) {
        drafts.delete(key);
      }
    };
  }, [drafts, key, draft, receiveMessage]);

  useLayoutEffect(() => {
    if (textareaRef.current) adjustTextareaHeight(textareaRef.current);
  }, [text, canSendMessages, ageGate.status]);

  const members = family?.members ?? [];
  const onlineMembersCount = useMemo(
    () => members.filter((member) => member.is_online === true).length,
    [members],
  );
  const headerPresence = useMemo(() => {
    return {
      isOnline: onlineMembersCount > 0,
      label: `В сети: ${onlineMembersCount}`,
    };
  }, [onlineMembersCount]);
  const memberById = useMemo(
    () => new Map(members.map((member) => [member.user_id, member])),
    [members],
  );
  const memberByUsername = useMemo(
    () =>
      new Map(
        members.map((member) => [member.username.toLowerCase(), member]),
      ),
    [members],
  );
  const myRole = memberById.get(me.id)?.role ?? "member";
  const messageMap = useMemo(
    () => new Map(messages.map((message) => [message.id, message])),
    [messages],
  );
  const oldestMessageId = messages[0]?.id ?? null;
  const pinnedMessageFromList = pinnedMessageId
    ? messageMap.get(pinnedMessageId) ?? null
    : null;
  const canPinMessages = canManageMessages;

  const resolveAuthorDisplayName = useCallback(
    (message: Message) => {
      if (message.system_event) return "Система";
      const isMine = message.author_id === me.id;
      const authorMember = message.author_id
        ? memberById.get(message.author_id)
        : undefined;
      return (
        authorMember?.display_name ??
        (isMine ? me.display_name : null) ??
        message.author_display_name ??
        message.author_username ??
        "Участник"
      );
    },
    [memberById, me.display_name, me.id],
  );

  const resolveAuthorAvatarUrl = useCallback(
    (message: Message) => {
      const isMine = message.author_id === me.id;
      const authorMemberById = message.author_id
        ? memberById.get(message.author_id)
        : undefined;
      const authorMemberByUsername = message.author_username
        ? memberByUsername.get(message.author_username.toLowerCase())
        : undefined;
      const messageAvatarUrl =
        (message as Message & { author_avatar_url?: string | null }).author_avatar_url ??
        null;

      const rawAvatarUrl =
        messageAvatarUrl ??
        authorMemberById?.avatar_url ??
        authorMemberByUsername?.avatar_url ??
        (isMine ? me.avatar_url : null) ??
        null;

      return resolveUploadedAvatarUrl(rawAvatarUrl);
    },
    [memberById, memberByUsername, me.avatar_url, me.id],
  );

  const resolveAuthorMiniProfile = useCallback(
    (message: Message): UserMiniProfile => {
      const authorMemberById = message.author_id
        ? memberById.get(message.author_id)
        : undefined;
      const authorMemberByUsername = message.author_username
        ? memberByUsername.get(message.author_username.toLowerCase())
        : undefined;
      const authorMember = authorMemberById ?? authorMemberByUsername;
      const isMine =
        message.author_id === me.id ||
        message.author_username?.toLowerCase() === me.username.toLowerCase();
      const username =
        authorMember?.username ??
        message.author_username ??
        (isMine ? me.username : "unknown");

      return {
        user_id: message.author_id,
        display_name: resolveAuthorDisplayName(message),
        username,
        avatar_url: resolveAuthorAvatarUrl(message),
        role: authorMember?.role ?? "member",
        bio: authorMember?.bio ?? (isMine ? me.bio : null),
        birthday: authorMember?.birthday ?? (isMine ? me.birthday : null),
        joined_at: authorMember?.joined_at ?? null,
        is_online: authorMember?.is_online ?? (isMine ? me.is_online : null),
        last_seen_at: authorMember?.last_seen_at ?? (isMine ? me.last_seen_at : null),
        is_bot: authorMember?.is_bot ?? false,
      };
    },
    [
      memberById,
      memberByUsername,
      me.bio,
      me.birthday,
      me.id,
      me.is_online,
      me.last_seen_at,
      me.username,
      resolveAuthorAvatarUrl,
      resolveAuthorDisplayName,
    ],
  );

  const handleAuthorAvatarClick = useCallback(
    (message: Message, anchor: HTMLElement) => {
      const anchorKey = `message:${message.id}`;
      openPopover(resolveAuthorMiniProfile(message), anchor, anchorKey);
    },
    [openPopover, resolveAuthorMiniProfile],
  );

  const setRowRef = useCallback((id: string, node: HTMLDivElement | null) => {
    if (node) {
      rowRefs.current.set(id, node);
      return;
    }
    rowRefs.current.delete(id);
  }, []);

  const updateToolbarPlacement = useCallback((id: string) => {
    const row = rowRefs.current.get(id);
    const viewport = messagesViewportRef.current;
    if (!row || !viewport) return;
    const space = row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    const next = space < 64 ? "below" : "above";
    setToolbarPlacement((prev) => prev[id] === next ? prev : { ...prev, [id]: next });
  }, []);

  const clearToolbarHideTimeout = useCallback(() => {
    if (!toolbarHideTimeoutRef.current) return;
    clearTimeout(toolbarHideTimeoutRef.current);
    toolbarHideTimeoutRef.current = null;
  }, []);

  const showToolbar = useCallback(
    (id: string) => {
      clearToolbarHideTimeout();
      updateToolbarPlacement(id);
      setHoveredId(id);
    },
    [clearToolbarHideTimeout, updateToolbarPlacement],
  );

  const scheduleToolbarHide = useCallback(
    (id: string) => {
      clearToolbarHideTimeout();
      toolbarHideTimeoutRef.current = setTimeout(() => {
        setHoveredId((current) => (current === id ? null : current));
        toolbarHideTimeoutRef.current = null;
      }, TOOLBAR_HIDE_DELAY_MS);
    },
    [clearToolbarHideTimeout],
  );

  // На touch нет ховера — действия с сообщением открываем по long-press через то
  // же контекст-меню, что и ПКМ на десктопе.
  const longPressRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    x: number;
    y: number;
  }>({ timer: null, x: 0, y: 0 });

  const cancelLongPress = useCallback(() => {
    if (longPressRef.current.timer) {
      clearTimeout(longPressRef.current.timer);
      longPressRef.current.timer = null;
    }
  }, []);

  const openContextMenuAt = useCallback(
    (x: number, y: number, entries: ContextMenuEntry[]) => {
      if (!entries.length) return;
      openContextMenu(
        {
          preventDefault() {},
          stopPropagation() {},
          clientX: x,
          clientY: y,
        } as unknown as React.MouseEvent,
        entries,
      );
    },
    [openContextMenu],
  );

  const markMessagesAsRead = useCallback(
    async (messageIds: string[]) => {
      const uniqueIds = [...new Set(messageIds)];
      const pending = uniqueIds.filter((id) => !readMarkedIdsRef.current.has(id));
      if (pending.length === 0) return;

      pending.forEach((id) => readMarkedIdsRef.current.add(id));
      try {
        await markMessagesRead(familyId, chat.id, pending);
      } catch (e) {
        pending.forEach((id) => readMarkedIdsRef.current.delete(id));
        console.error("markMessagesRead failed", e);
      }
    },
    [familyId, chat.id],
  );

  useEffect(() => {
    if (ageGate.status !== "ok") return;
    let cancelled = false;
    setLoading(true);
    setHistoryError(false);
    getMessages(familyId, chat.id, { limit: 50 }).then((rows) => {
      if (cancelled) return;
      const history = rows.filter((m) => m.chat_id === chat.id).map(normalizeMessage);
      const known = new Set(history.map((m) => m.id));
      // За время загрузки уже могли прийти новые сообщения через WebSocket.
      setMessages((live) => [...history, ...live.filter((m) => !known.has(m.id))]);
      setHasMore(rows.length === 50);
    }).catch(() => {
      if (cancelled) return;
      setHistoryError(true);
      setHasMore(false);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [familyId, chat.id, ageGate.status, attempt]);

  const loadMoreMessages = useCallback(async () => {
    if (!oldestMessageId || loadingMore || loading || !hasMore) return;

    const viewport = messagesViewportRef.current;
    const prevHeight = viewport?.scrollHeight ?? 0;
    const prevTop = viewport?.scrollTop ?? 0;

    setLoadingMore(true);
    try {
      const chunk = await getMessages(familyId, chat.id, {
        limit: 50,
        beforeId: oldestMessageId,
      });
      const normalized = chunk.filter((m) => m.chat_id === chat.id).map(normalizeMessage);

      if (normalized.length > 0) {
        setMessages((prev) => {
          const known = new Set(prev.map((message) => message.id));
          const older = normalized.filter((message) => !known.has(message.id));
          return [...older, ...prev];
        });

        requestAnimationFrame(() => {
          const node = messagesViewportRef.current;
          if (!node) return;
          const nextHeight = node.scrollHeight;
          node.scrollTop = Math.max(0, prevTop + (nextHeight - prevHeight));
        });
      }

      if (chunk.length < 50) {
        setHasMore(false);
      }
    } catch (e) {
      console.error("loadMoreMessages failed", e);
    } finally {
      setLoadingMore(false);
    }
  }, [chat.id, familyId, hasMore, loading, loadingMore, oldestMessageId]);

  // Модалка/эфемерные сообщения бота привязаны к конкретному чату — при
  // переключении чата они больше не актуальны.
  useEffect(() => {
    setOpenModal(null);
    setEphemeralMessages([]);
  }, [chat.id]);

  const latest = messages[messages.length - 1];
  useLayoutEffect(() => {
    const viewport = messagesViewportRef.current;
    if (loading || !viewport || !latest) return;
    if (latest.id === lastMessageId.current) {
      if (followLatest.current) viewport.scrollTop = viewport.scrollHeight;
      return;
    }
    const previous = lastMessageId.current;
    lastMessageId.current = latest.id;
    if (!previous || followLatest.current) {
      viewport.scrollTop = viewport.scrollHeight;
    } else if (messages.some((m) => m.id === previous)) {
      setNewMessages(true);
    }
  }, [loading, latest, messages]);

  useEffect(
    () => () => {
      if (highlightTimeoutRef.current) {
        clearTimeout(highlightTimeoutRef.current);
      }
      clearToolbarHideTimeout();
      cancelLongPress();
    },
    [clearToolbarHideTimeout, cancelLongPress],
  );

  useEffect(() => {
    clearToolbarHideTimeout();
    setHoveredId(null);
    setEmojiPickerForId(null);
    setEmojiPickerAnchorRect(null);
    setHighlightedId(null);
    setToolbarPlacement({});
    setHasMore(true);
    setLoadingMore(false);
    readMarkedIdsRef.current.clear();
    setPinnedMessageId(chat.pinned_message_id ?? null);
    setPinnedMessagePreview(chat.pinned_message ?? null);
    setPinUpdatingForId(null);
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    setSearchLoading(false);
    setSearchError("");
    setSearchHint(null);
  }, [chat.id, clearToolbarHideTimeout]);

  useEffect(() => {
    closePopover();
  }, [chat.id, closePopover]);

  useEffect(() => {
    if (!searchOpen) return;

    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });

    return () => {
      cancelAnimationFrame(raf);
    };
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;

    const normalizedQuery = searchQuery.trim();
    if (normalizedQuery.length < MIN_SEARCH_QUERY_LENGTH) {
      setSearchResults([]);
      setSearchLoading(false);
      setSearchError("");
      return;
    }

    let cancelled = false;
    setSearchLoading(true);
    setSearchError("");

    const timeoutId = window.setTimeout(async () => {
      try {
        const results = await searchChatMessages(familyId, chat.id, normalizedQuery);
        if (cancelled) return;
        setSearchResults(results);
      } catch (error) {
        if (cancelled) return;
        setSearchResults([]);
        setSearchError(
          error instanceof Error ? error.message : "Не удалось выполнить поиск",
        );
      } finally {
        if (!cancelled) setSearchLoading(false);
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [chat.id, familyId, searchOpen, searchQuery]);

  // При росте поля ввода и появлении клавиатуры не теряем последнюю реплику.
  // Если пользователь читает историю, сохраняем его позицию.
  useEffect(() => {
    const viewport = messagesViewportRef.current;
    if (!viewport || loading) return;
    const keepBottom = () => {
      if (followLatest.current) viewport.scrollTop = viewport.scrollHeight;
    };
    const observer = new ResizeObserver(keepBottom);
    observer.observe(viewport);
    viewport.addEventListener("load", keepBottom, true);
    return () => {
      observer.disconnect();
      viewport.removeEventListener("load", keepBottom, true);
    };
  }, [ageGate.status, loading]);

  useEffect(() => {
    const viewport = messagesViewportRef.current;
    if (!viewport) return;

    const onScroll = () => {
      // Допускаем только округление scrollTop. Даже короткий жест вверх
      // должен снять привязку к низу до следующей смены высоты окна.
      followLatest.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1;
      if (followLatest.current) setNewMessages(false);
      if (viewport.scrollTop < 120 && hasMore && !loadingMore && !loading) {
        void loadMoreMessages();
      }
    };

    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      viewport.removeEventListener("scroll", onScroll);
    };
  }, [ageGate.status, hasMore, loadMoreMessages, loading, loadingMore]);

  useEffect(() => {
    if (loading || newMessages || messages.length === 0 || !followLatest.current) return;
    void markMessagesAsRead(messages.map((message) => message.id));
  }, [markMessagesAsRead, messages, loading, newMessages]);

  useEffect(() => {
    const activeId = hoveredId;
    if (!activeId) return;

    const handleReposition = () => {
      updateToolbarPlacement(activeId);
    };

    const raf = requestAnimationFrame(handleReposition);
    const viewport = messagesViewportRef.current;
    viewport?.addEventListener("scroll", handleReposition, { passive: true });
    window.addEventListener("resize", handleReposition);

    return () => {
      cancelAnimationFrame(raf);
      viewport?.removeEventListener("scroll", handleReposition);
      window.removeEventListener("resize", handleReposition);
    };
  }, [hoveredId, updateToolbarPlacement]);

  useEffect(() => {
    if (!emojiPickerForId) return;
    const closePickerOnScroll = () => {
      setEmojiPickerForId(null);
      setEmojiPickerAnchorRect(null);
    };
    const viewport = messagesViewportRef.current;
    viewport?.addEventListener("scroll", closePickerOnScroll, { passive: true });
    window.addEventListener("resize", closePickerOnScroll);
    return () => {
      viewport?.removeEventListener("scroll", closePickerOnScroll);
      window.removeEventListener("resize", closePickerOnScroll);
    };
  }, [emojiPickerForId]);

  // Close the composer emoji picker when switching chats.
  useEffect(() => {
    setComposerEmojiOpen(false);
    setComposerEmojiAnchor(null);
  }, [chat.id]);

  useEffect(() => {
    if (ageGate.status !== "ok") return;
    let ws: WebSocket | null = null;
    let pingInterval: ReturnType<typeof setInterval> | null = null;
    let reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
    let isMounted = true;
    let recovery: ReturnType<typeof createHistoryRecovery> | undefined;
    let catchUp: AbortController | undefined;
    const deleted = new Set<string>();
    type Update = (messages: Message[]) => Message[];
    let pageUpdates: Update[] | undefined;

    function applyLiveUpdate(update: Update) {
      // Событие может относиться к сообщению, которое ещё в пути.
      pageUpdates?.push(update);
      setMessages(update);
    }

    async function restoreHistory() {
      if (!isMounted || !recovery || catchUp) return;
      setRetryCatchUp(undefined);
      catchUp = new AbortController();
      const { signal } = catchUp;
      try {
        await recovery.restore(
          options => {
            pageUpdates = [];
            return getMessages(familyId, chat.id, { ...options, signal });
          },
          (rows, replace) => {
            let missed = rows.filter(m => m.chat_id === chat.id).map(normalizeMessage);
            for (const update of pageUpdates ?? []) missed = update(missed);
            const removed = new Set(deleted);
            setMessages(current => mergeHistory(current, missed, removed, replace));
          },
          signal,
        );
        if (signal.aborted) return;
        recovery = undefined;
        deleted.clear();
      } catch (error) {
        if (!signal.aborted) {
          console.error("Не удалось восстановить историю чата", error);
          setRetryCatchUp(() => restoreHistory);
        }
      } finally {
        if (!signal.aborted) clearCatchUp();
      }
    }

    function clearCatchUp() {
      catchUp = undefined;
      pageUpdates = undefined;
    }

    function cancelCatchUp() {
      catchUp?.abort();
      clearCatchUp();
      setRetryCatchUp(undefined);
    }

    function clearTimers() {
      if (pingInterval) {
        clearInterval(pingInterval);
        pingInterval = null;
      }
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
        reconnectTimeout = null;
      }
    }

    async function connect() {
      if (!isMounted) return;

      const ticket = await fetchWsTicket();
      if (!isMounted) return;
      const query = ticket ? `?ticket=${encodeURIComponent(ticket)}` : "";
      ws = new WebSocket(wsUrl(`/families/${familyId}/chats/${chat.id}/ws${query}`));

      ws.onopen = () => {
        if (!isMounted) return;

        if (recovery) void restoreHistory();

        pingInterval = setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send("ping");
          }
        }, 30000);
      };

      ws.onmessage = (e) => {
        if (!isMounted) return;
        try {
          if (typeof e.data === "string") pushWsDebug(e.data);
          const d = JSON.parse(e.data);

          if (d.type === "new_message") {
            const message = d.message as Message;
            if (receiveMessage(message)) recovery?.received(message);
          } else if (d.type === "message_edited") {
            applyLiveUpdate((p) =>
              p.map((m) =>
                m.id === d.message.id
                  ? {
                      ...m,
                      text: d.message.text,
                      edited: true,
                      ...(d.message.components !== undefined
                        ? { components: d.message.components }
                        : {}),
                    }
                  : m,
              ),
            );
          } else if (d.type === "message_deleted") {
            if (recovery) deleted.add(d.message_id);
            setMessages((p) => p.filter((m) => m.id !== d.message_id));
          } else if (d.type === "reaction_added" || d.type === "reaction_removed") {
            const added = d.type === "reaction_added";
            const request = reactionRequests.current.get(d.message_id);
            if (request && d.user_id === me.id && request.emoji === d.emoji && request.added === added) {
              confirmReaction(d.message_id);
            }
            const update = added ? appendReactionToMessage : removeReactionFromMessage;
            applyLiveUpdate((p) =>
              p.map((message) =>
                message.id === d.message_id
                  ? update(message, d.emoji, d.user_id)
                  : message,
              ),
            );
          } else if (d.type === "messages_read") {
            const userId = typeof d.user_id === "string" ? d.user_id : null;
            const displayName =
              typeof d.user_display_name === "string" && d.user_display_name.trim()
                ? d.user_display_name
                : "Участник";
            const messageIds = Array.isArray(d.message_ids)
              ? d.message_ids.filter((id: unknown): id is string => typeof id === "string")
              : [];

            if (!userId || messageIds.length === 0) return;

            const affected = new Set(messageIds);
            applyLiveUpdate((prev) =>
              prev.map((message) => {
                if (!affected.has(message.id)) return message;
                const readers = message.readers ?? [];
                if (readers.some((reader) => reader.user_id === userId)) return message;

                return {
                  ...message,
                  readers: [
                    ...readers,
                    { user_id: userId, display_name: displayName, avatar_url: null },
                  ],
                };
              }),
            );
          } else if (d.type === "modal_open") {
            if (typeof d.interaction_id === "string" && d.modal) {
              setOpenModal({
                interactionId: d.interaction_id,
                messageId: String(d.message_id ?? ""),
                spec: d.modal as ModalSpec,
              });
            }
          } else if (d.type === "ephemeral_message") {
            setEphemeralMessages((p) => [
              ...p,
              {
                id: `eph-${Date.now()}-${Math.random().toString(36).slice(2)}`,
                text: typeof d.text === "string" ? d.text : "",
                components: Array.isArray(d.components) ? (d.components as MsgActionRow[]) : [],
                authorDisplayName:
                  typeof d.author_display_name === "string" ? d.author_display_name : null,
              },
            ]);
          } else if (d.type === "chat_pin_updated") {
            const nextPinnedMessageId =
              typeof d.pinned_message_id === "string" ? d.pinned_message_id : null;
            setPinnedMessageId(nextPinnedMessageId);
            setPinnedMessagePreview(
              nextPinnedMessageId ? parsePinnedPreviewPayload(d.pinned_message) : null,
            );
          }
        } catch { }
      };

      ws.onclose = () => {
        if (!isMounted) return;

        // При повторном разрыве продолжаем от исходной границы.
        recovery ??= createHistoryRecovery(historyRef.current);
        cancelCatchUp();
        clearTimers();

        reconnectTimeout = setTimeout(() => {
          void connect();
        }, 3000);
      };

      ws.onerror = () => {
        try {
          ws?.close();
        } catch {}
      };
    }

    void connect();

    return () => {
      isMounted = false;
      cancelCatchUp();
      clearTimers();
      try {
        ws?.close();
      } catch {}
    };
  }, [chat.id, familyId, me.id, ageGate.status, receiveMessage, pushWsDebug, confirmReaction]);

  const mentionSuggestions =
    mentionQuery !== null
      ? members
          .filter(
            (m) =>
              m.username.toLowerCase().startsWith(mentionQuery.toLowerCase()) ||
              m.display_name
                .toLowerCase()
                .startsWith(mentionQuery.toLowerCase()),
          )
          .slice(0, 5)
      : [];

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery]);

  function adjustTextareaHeight(el: HTMLTextAreaElement) {
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 136) + "px";
  }

  function handleTextChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const val = e.target.value;
    setText(val);

    const cursor = e.target.selectionStart ?? val.length;
    const before = val.slice(0, cursor);
    const match = before.match(/@([\w_]*)$/);

    if (match) {
      setMentionQuery(match[1]);
      setMentionStart(cursor - match[0].length);
    } else {
      setMentionQuery(null);
    }
  }

  function insertMention(username: string) {
    const before = text.slice(0, mentionStart);
    const after = text.slice(mentionStart + 1 + (mentionQuery?.length ?? 0));
    const next = `${before}@${username} ${after}`;

    setText(next);
    setMentionQuery(null);

    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const pos = before.length + username.length + 2;
      el.setSelectionRange(pos, pos);
      adjustTextareaHeight(el);
    });
  }

  function insertEmojiAtCursor(emoji: string) {
    const el = textareaRef.current;
    // Fall back to appending if the textarea isn't focused/available.
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    setMentionQuery(null);

    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      const pos = start + emoji.length;
      node.setSelectionRange(pos, pos);
      adjustTextareaHeight(node);
    });
  }

  function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!picked.length) return;

    // Размер проверяем сразу при выборе — понятный отказ, а не падение отправки.
    const tooBig = picked.filter((f) => f.size > MAX_CHAT_FILE_SIZE);
    const allowed = picked.filter((f) => f.size <= MAX_CHAT_FILE_SIZE);

    if (allowed.length > 0) {
      draft.edit({ selectedFiles: [...selectedFiles, ...allowed].slice(0, MAX_ATTACHMENTS_PER_MESSAGE) });
    }

    if (tooBig.length > 0) {
      void notify({
        title: tooBig.length === 1 ? "Файл слишком большой" : "Файлы слишком большие",
        tone: "danger",
        description: (
          <div className="space-y-1 text-left">
            <p>Максимальный размер вложения — {MAX_CHAT_FILE_LABEL}. Не добавлены:</p>
            {tooBig.map((f) => (
              <p key={f.name} className="text-ink-500">
                • {f.name} — {formatBytes(f.size)}
              </p>
            ))}
          </div>
        ),
      });
    }
  }

  function removeSelectedFile(index: number) {
    draft.edit({ selectedFiles: selectedFiles.filter((_, i) => i !== index) });
  }

  function appendReactionToMessage(message: Message, emoji: string, userId: string): Message {
    const reactions = message.reactions ?? [];
    const existing = reactions.find((reaction) => reaction.emoji === emoji);

    if (!existing) {
      return {
        ...message,
        reactions: [...reactions, { emoji, count: 1, user_ids: [userId] }],
      };
    }
    if (existing.user_ids.includes(userId)) return message;

    return {
      ...message,
      reactions: reactions.map((reaction) =>
        reaction.emoji === emoji
          ? {
              ...reaction,
              count: reaction.count + 1,
              user_ids: [...reaction.user_ids, userId],
            }
          : reaction,
      ),
    };
  }

  function removeReactionFromMessage(message: Message, emoji: string, userId: string): Message {
    const reactions = message.reactions ?? [];
    const existing = reactions.find((reaction) => reaction.emoji === emoji);
    if (!existing) return message;
    if (!existing.user_ids.includes(userId)) return message;

    const nextUserIds = existing.user_ids.filter((id) => id !== userId);
    if (nextUserIds.length === 0) {
      return {
        ...message,
        reactions: reactions.filter((reaction) => reaction.emoji !== emoji),
      };
    }

    return {
      ...message,
      reactions: reactions.map((reaction) =>
        reaction.emoji === emoji
          ? {
              ...reaction,
              count: Math.max(reaction.count - 1, 0),
              user_ids: nextUserIds,
            }
          : reaction,
      ),
    };
  }

  async function handleReactionToggle(message: Message, emoji: string) {
    if (reactionStatus[message.id] === "pending") return;
    const alreadyReacted =
      message.reactions?.find((reaction) => reaction.emoji === emoji)?.user_ids.includes(me.id) ?? false;
    if (!alreadyReacted && !canAddReactions) return;

    const operation = { emoji, added: !alreadyReacted };
    reactionRequests.current.set(message.id, operation);
    setReactionStatus((current) => ({ ...current, [message.id]: "pending" }));
    try {
      const request = alreadyReacted ? removeReaction : addReaction;
      await request(familyId, chat.id, message.id, emoji);
      // Достаточно первого подтверждения. Запоздалый HTTP-ответ не должен отменять новое действие.
      if (reactionRequests.current.get(message.id) !== operation) return;
      const update = alreadyReacted ? removeReactionFromMessage : appendReactionToMessage;
      setMessages((items) => items.map((item) =>
        item.id === message.id ? update(item, emoji, me.id) : item
      ));
      confirmReaction(message.id);
    } catch {
      if (reactionRequests.current.get(message.id) !== operation) return;
      setReactionStatus((current) => ({ ...current, [message.id]: "failed" }));
    }
  }


  const handleComponentInteract = useCallback(
    async (
      messageId: string,
      customId: string,
      type: "button" | "select",
      values?: string[],
    ) => {
      try {
        await sendInteraction(familyId, chat.id, messageId, {
          custom_id: customId,
          type,
          values,
        });
      } catch (e) {
        const statusCode = (e as { status?: number })?.status;
        void notify({
          title: "Не удалось обработать",
          description:
            statusCode === 404
              ? "Бот не отвечает или интеракция устарела."
              : e instanceof Error
                ? e.message
                : undefined,
          tone: "danger",
        });
        throw e;
      }
    },
    [familyId, chat.id, notify],
  );

  const handleModalSubmit = useCallback(
    async (values: Record<string, string>) => {
      if (!openModal) return;
      try {
        await submitModal(familyId, chat.id, openModal.messageId, openModal.interactionId, values);
      } catch (e) {
        const statusCode = (e as { status?: number })?.status;
        throw new Error(
          statusCode === 404
            ? "Бот не отвечает или форма устарела."
            : e instanceof Error
              ? e.message
              : "Не удалось отправить форму",
        );
      }
    },
    [familyId, chat.id, openModal],
  );

  function handleSend() {
    if (!canSend) return;
    setMentionQuery(null);
    const value = text.trim();
    void draft.send(() => selectedFiles.length
      ? sendMessageWithFiles(familyId, chat.id, selectedFiles, value || undefined)
      : sendMessage(familyId, chat.id, value, replyTo?.id ?? null));
  }

  async function handleDelete(messageId: string) {
    const ok = await confirm({
      title: "Удалить сообщение",
      description: "Вы действительно хотите удалить это сообщение?",
      confirmLabel: "Удалить",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteMessage(familyId, chat.id, messageId);
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
    } catch (e) {
      console.error("deleteMessage failed", e);
    }
  }

  async function handlePinToggle(message: Message) {
    if (!canPinMessages || pinUpdatingForId) return;

    const isPinned = pinnedMessageId === message.id;
    setPinUpdatingForId(message.id);
    try {
      const updatedChat = isPinned
        ? await unpinChatMessage(familyId, chat.id)
        : await pinChatMessage(familyId, chat.id, message.id);

      setPinnedMessageId(updatedChat.pinned_message_id ?? null);
      setPinnedMessagePreview(updatedChat.pinned_message ?? null);
    } catch (e) {
      console.error("togglePin failed", e);
    } finally {
      setPinUpdatingForId(null);
    }
  }

  async function handleExportHistory() {
    if (exporting) return;

    setExporting(true);
    try {
      const collected = (await collectChatHistory(chat.id, options =>
        getMessages(familyId, chat.id, options))).map(normalizeMessage);

      const lines: string[] = [
        `=== Чат: ${chat.name} ===`,
        `Экспортировано: ${new Date().toLocaleString("ru")}`,
        "════════════════════════",
        "",
      ];

      let currentDay: string | null = null;
      for (const message of collected) {
        const day = formatFullDate(message.created_at);
        if (day !== currentDay) {
          currentDay = day;
          lines.push(`[${day}]`, "");
        }

        const author = resolveAuthorDisplayName(message);
        lines.push(`${author} [${formatTime(message.created_at)}]:`);
        if (message.text?.trim()) {
          lines.push(message.text);
        } else {
          lines.push("—");
        }

        if ((message.attachments ?? []).length > 0) {
          const files = (message.attachments ?? []).map((file) => file.file_name).join(", ");
          lines.push(`[Вложения: ${files}]`);
        }

        lines.push("", "---", "");
      }

      const content = lines.join("\n");
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const safeName =
        chat.name
          .trim()
          .replace(/[^\p{L}\p{N}]+/gu, "-")
          .replace(/^-+|-+$/g, "")
          .toLowerCase() || "chat";

      anchor.href = url;
      anchor.download = `lentik-${safeName}-${Date.now()}.txt`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("exportChatHistory failed", e);
      void notify({ title: "Не удалось сохранить историю чата", tone: "danger" });
    } finally {
      setExporting(false);
    }
  }

  // Expert: экспорт истории чата в JSON. Та же выгрузка, что и .txt, но
  // машиночитаемая (для разработчиков/гиков).
  async function handleExportHistoryJson() {
    if (exporting) return;

    setExporting(true);
    try {
      const collected = (await collectChatHistory(chat.id, options =>
        getMessages(familyId, chat.id, options))).map(normalizeMessage);

      const payload = {
        chat: {
          id: chat.id,
          name: chat.name,
          family_id: familyId,
          is_18plus: !!chat.is_18plus,
          slow_mode_seconds: chat.slow_mode_seconds ?? 0,
        },
        exported_at: new Date().toISOString(),
        message_count: collected.length,
        messages: collected.map((m) => ({
          id: m.id,
          author_id: m.author_id,
          author_display_name: resolveAuthorDisplayName(m),
          text: m.text,
          edited: m.edited,
          reply_to_id: m.reply_to_id,
          mentions: m.mentions ?? [],
          attachments: m.attachments ?? [],
          created_at: m.created_at,
        })),
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const safeName =
        chat.name
          .trim()
          .replace(/[^\p{L}\p{N}]+/gu, "-")
          .replace(/^-+|-+$/g, "")
          .toLowerCase() || "chat";
      anchor.href = url;
      anchor.download = `lentik-${safeName}-${Date.now()}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("exportChatHistoryJson failed", e);
      void notify({ title: "Не удалось экспортировать чат", tone: "danger" });
    } finally {
      setExporting(false);
    }
  }

  function startEdit(message: Message) {
    setEditingId(message.id);
    setEditText(message.text);
  }

  async function saveEdit(messageId: string) {
    const value = editText.trim();
    if (!value) return;

    try {
      const updated = await editMessage(familyId, chat.id, messageId, value);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, text: updated.text, edited: true }
            : m,
        ),
      );
      setEditingId(null);
      setEditText("");
    } catch (e) {
      // Раньше ошибка молча уходила в console — правка «не сохранялась» без
      // объяснения. Показываем причину и оставляем поле открытым для повтора.
      const message = e instanceof Error ? e.message : "Не удалось сохранить изменения";
      const statusCode = (e as { status?: number })?.status;
      if (statusCode === undefined || statusCode >= 500) {
        console.error("editMessage failed", e);
      }
      void notify({
        title: statusCode === 422 ? "Изменение отклонено" : "Не удалось сохранить",
        description: message,
        tone: "danger",
      });
    }
  }

  function cancelEdit() {
    setEditingId(null);
    setEditText("");
  }

  function scrollToMessage(id: string) {
    const node = document.getElementById(`msg-${id}`);
    if (!node) return false;

    node.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      block: "center",
    });
    setHighlightedId(id);
    if (highlightTimeoutRef.current) {
      clearTimeout(highlightTimeoutRef.current);
    }
    highlightTimeoutRef.current = setTimeout(() => {
      setHighlightedId((current) => (current === id ? null : current));
      highlightTimeoutRef.current = null;
    }, 1500);
    return true;
  }

  function closeSearchPanel() {
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    setSearchLoading(false);
    setSearchError("");
    setSearchHint(null);
  }

  function clearSearchResults() {
    setSearchQuery("");
    setSearchResults([]);
    setSearchLoading(false);
    setSearchError("");
    setSearchHint(null);
  }

  function handleSearchResultClick(result: MessageSearchResult) {
    const didScroll = scrollToMessage(result.id);
    if (didScroll) {
      closeSearchPanel();
      return;
    }

    setSearchHint("Сообщение пока вне загруженного диапазона истории");
  }

  const canSend = canSendMessages && !sending && (canAttachFiles || !selectedFiles.length)
    && (text.trim().length > 0 || selectedFiles.length > 0);
  const replyAuthorDisplayName = replyTo ? resolveAuthorDisplayName(replyTo) : "Участник";
  const emojiPickerMessage = useMemo(
    () => (emojiPickerForId ? messages.find((m) => m.id === emojiPickerForId) ?? null : null),
    [emojiPickerForId, messages],
  );
  const replyPreviewText =
    replyTo?.text && replyTo.text.trim()
      ? replyTo.text.length > 80
        ? `${replyTo.text.slice(0, 80)}…`
        : replyTo.text
      : "Без текста";
  const hasPinnedBanner = Boolean(
    pinnedMessageId && (pinnedMessageFromList || pinnedMessagePreview),
  );
  const pinnedBannerAuthor = pinnedMessageFromList
    ? resolveAuthorDisplayName(pinnedMessageFromList)
    : pinnedMessagePreview?.author_display_name ?? "Участник";
  const pinnedBannerPreview = pinnedMessageFromList
    ? summarizeMessagePreview(pinnedMessageFromList.text)
    : pinnedMessagePreview?.preview_text ?? "Без текста";
  const canJumpToPinned = Boolean(pinnedMessageId && pinnedMessageFromList);
  const normalizedSearchQuery = searchQuery.trim();
  const canSearchInChat = normalizedSearchQuery.length >= MIN_SEARCH_QUERY_LENGTH;

  if (ageGate.status !== "ok") {
    return (
      <div className="h-full flex flex-col min-w-0 overflow-x-hidden">
        <div className="chat-view-heading flex items-center justify-between px-4 py-3 border-b border-[color:var(--border-glass)] gap-3">
          <div className="min-w-0">
            <h2 className="font-body text-[1.02rem] font-semibold text-ink-900 truncate inline-flex items-center gap-2">
              <span className="truncate" title={chat.name}># {chat.name}</span>
              {chat.is_18plus && (
                <span
                  className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold border border-[color:var(--danger-border)] bg-[var(--danger-bg-soft)] text-[color:var(--danger-fg-bold)]"
                  title="Только для 18+"
                >
                  18+
                </span>
              )}
            </h2>
            {chat.description?.trim() ? (
              <p className="text-[14px] text-ink-600 font-body mt-0.5 line-clamp-1">
                {chat.description}
              </p>
            ) : null}
          </div>
        </div>
        <Age18Gate
          status={ageGate.status}
          reason={ageGate.reason}
          targetId={chat.id}
          targetName={chat.name}
          onAccept={ageGate.accept}
          onCancel={() => onLeave?.()}
        />
      </div>
    );
  }

  return (
    <div className="chat-view relative h-full flex flex-col min-w-0 overflow-x-hidden">
      <div className="chat-view-heading flex items-center justify-between px-4 py-3 border-b border-[color:var(--border-glass)] gap-3">
        <div className="min-w-0">
          <h2 className="font-body text-[1.02rem] font-semibold text-ink-900 truncate inline-flex items-center gap-2">
            <span className="truncate" title={chat.name}># {chat.name}</span>
            {chat.is_18plus && (
              <span
                className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold border border-[color:var(--danger-border)] bg-[var(--danger-bg-soft)] text-[color:var(--danger-fg-bold)]"
                title="Только для 18+"
              >
                18+
              </span>
            )}
            {!!chat.slow_mode_seconds && chat.slow_mode_seconds > 0 && (
              <span
                className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold border border-[color:var(--warning-border)] bg-[var(--warning-bg-soft)] text-[color:var(--warning-fg-bold)]"
                title={`Медленный режим: ${formatChatSlowMode(chat.slow_mode_seconds)}`}
              >
                <ClockIcon className="w-3 h-3" strokeWidth={2.4} />
                {formatChatSlowMode(chat.slow_mode_seconds)}
              </span>
            )}
            {!canSendMessages && (
              <span
                className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold border border-[color:var(--border-glass-strong)] bg-[color:var(--bg-surface-subtle)] text-ink-500"
                title="У вашей роли нет права писать в этом чате"
              >
                <Eye className="w-3 h-3" strokeWidth={2.4} />
                Только чтение
              </span>
            )}
          </h2>
          {chat.description?.trim() ? (
            <p className="text-[14px] text-ink-600 font-body mt-0.5 line-clamp-1" title={chat.description}>
              {chat.description}
            </p>
          ) : null}
          <p className="text-[14px] text-ink-600 font-body mt-0.5 flex items-center gap-1.5 pl-1">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                headerPresence.isOnline
                  ? "bg-[#38c57a] shadow-[0_0_0_3px_rgba(56,197,122,0.18)]"
                  : "bg-[#b8bdc8]"
              }`}
              aria-hidden
            />
            <span className="truncate">{headerPresence.label}</span>
          </p>
          <CallButton chatId={chat.id} banner />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <CallButton chatId={chat.id} />
          <button
            type="button"
            onClick={() => {
              if (searchOpen) {
                closeSearchPanel();
                return;
              }
              setSearchOpen(true);
              setSearchHint(null);
            }}
            className={`ui-btn ui-btn-subtle !px-2.5 !py-1.5 inline-flex items-center gap-1.5 ${
              searchOpen ? "bg-[color:var(--bg-elevated)] border-[color:var(--border-glass-strong)]" : ""
            }`}
            title={searchOpen ? "Закрыть поиск" : "Поиск в чате"}
            aria-label={searchOpen ? "Закрыть поиск" : "Поиск в чате"}
          >
            <Search className="w-3.5 h-3.5" strokeWidth={2.2} />
            <span className="hidden sm:inline">Поиск</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportHistory()}
            className="ui-btn ui-btn-subtle !px-2.5 !py-1.5 inline-flex items-center gap-1.5"
            disabled={exporting}
            title="Экспортировать историю"
            aria-label="Экспортировать историю"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2.2} />
            ) : (
              <Download className="w-3.5 h-3.5" strokeWidth={2.2} />
            )}
            <span className="hidden sm:inline">Экспорт</span>
          </button>
          {isExpert && (
            <button
              type="button"
              onClick={() => void handleExportHistoryJson()}
              className="ui-btn ui-btn-subtle !px-2.5 !py-1.5 inline-flex items-center gap-1.5 font-mono"
              disabled={exporting}
              title="Экспортировать историю в JSON (эксперт)"
              aria-label="Экспортировать историю в JSON"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={2.2} />
              <span className="hidden sm:inline">JSON</span>
            </button>
          )}
        </div>
      </div>

      {searchOpen && (
        <div className="chat-search-panel px-2 pt-2 pb-1">
          <div className="rounded-2xl border border-[color:var(--border-glass-strong)] bg-[color:var(--bg-surface-strong)] backdrop-blur-md shadow-[0_14px_42px_var(--scrim-2)]">
            <div className="flex items-center gap-2 p-2.5">
              <span className="w-8 h-8 rounded-xl border border-[color:var(--border-glass-strong)] bg-[color:var(--bg-surface-strong)] grid place-items-center text-ink-500 shrink-0">
                <Search className="w-4 h-4" strokeWidth={2.1} />
              </span>

              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setSearchHint(null);
                }}
                aria-label="Поиск по сообщениям"
                placeholder="Поиск…"
                className="flex-1 bg-transparent text-[16px] text-ink-900 placeholder:text-ink-500 min-w-0"
              />

              {searchQuery && (
                <button
                  type="button"
                  onClick={clearSearchResults}
                  className="w-8 h-8 rounded-lg grid place-items-center text-ink-400 hover:text-ink-700 hover:bg-[var(--bg-surface-strong)] transition"
                  aria-label="Очистить поиск"
                  title="Очистить"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2.3} />
                </button>
              )}

              <button
                type="button"
                onClick={closeSearchPanel}
                className="w-8 h-8 rounded-lg grid place-items-center text-ink-400 hover:text-ink-700 hover:bg-[var(--bg-surface-strong)] transition"
                aria-label="Закрыть поиск"
                title="Закрыть"
              >
                <X className="w-3.5 h-3.5" strokeWidth={2.3} />
              </button>
            </div>

            <div className="border-t border-[color:var(--border-glass)] px-2.5 py-2">
              {!canSearchInChat ? (
                <p className="px-1 text-[11px] text-ink-400 font-body">
                  Введи минимум {MIN_SEARCH_QUERY_LENGTH} символа
                </p>
              ) : searchLoading ? (
                <div className="flex items-center gap-2 px-1 text-[12px] text-ink-400 font-body">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2.2} />
                  Поиск…
                </div>
              ) : searchError ? (
                <p className="px-1 text-[12px] text-[color:var(--danger-fg-strong)] font-body">{searchError}</p>
              ) : searchResults.length === 0 ? (
                <p className="px-1 text-[12px] text-ink-400 font-body">Ничего не найдено</p>
              ) : (
                <div className="max-h-[260px] overflow-y-auto sidebar-scroll space-y-1 pr-1">
                  {searchResults.map((result) => (
                    <button
                      key={`search-${result.id}`}
                      type="button"
                      onClick={() => handleSearchResultClick(result)}
                      className="w-full text-left rounded-xl border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] px-2.5 py-2 hover:bg-[var(--bg-surface-strong)] transition"
                      title={result.snippet}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold text-ink-800 truncate">
                          {result.author_display_name ?? "Участник"}
                        </span>
                        <span className="text-[10px] text-ink-400 shrink-0">
                          {formatSearchTimestamp(result.created_at)}
                        </span>
                      </div>
                      <p className="mt-1 text-[12px] text-ink-600 leading-[1.35] break-words whitespace-pre-wrap">
                        {result.snippet}
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {searchHint && (
                <p className="mt-2 px-1 text-[11px] text-ink-500 font-body">{searchHint}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {hasPinnedBanner && (
        <div className="chat-search-panel px-2 pt-2 pb-1">
          <button
            type="button"
            onClick={() => {
              if (pinnedMessageId && pinnedMessageFromList) {
                scrollToMessage(pinnedMessageId);
              }
            }}
            className={`w-full rounded-xl border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] px-3 py-2 text-left transition ${
              canJumpToPinned ? "hover:bg-[var(--bg-surface-strong)]" : ""
            }`}
            title={canJumpToPinned ? "Перейти к закреплённому сообщению" : "Сообщение не загружено"}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <span className="mt-0.5 w-5 h-5 rounded-md bg-[var(--bg-surface-strong)] border border-[color:var(--border-glass)] grid place-items-center shrink-0">
                <Pin className="w-3 h-3 text-[color:var(--text-primary)]" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] text-ink-500 font-body truncate">
                  Закреплено · {pinnedBannerAuthor}
                </p>
                <p className="text-[13px] text-ink-800 font-body truncate mt-0.5">
                  {pinnedBannerPreview}
                </p>
              </div>
            </div>
          </button>
        </div>
      )}

      {retryCatchUp && (
        <div role="alert" className="flex items-center flex-wrap gap-2 px-4 py-2 text-[color:var(--warning-fg-bold)]">
          Часть сообщений не загрузилась.
          <button type="button" className="ui-btn ui-btn-subtle" onClick={retryCatchUp}>
            Повторить
          </button>
        </div>
      )}

      <div ref={messagesViewportRef} className="chat-messages min-h-0 flex-1 overflow-y-auto px-4 py-4 sidebar-scroll">
        {historyError && (
          <div role="alert" className="flex items-center flex-wrap gap-2">
            Не удалось загрузить историю.
            <button type="button" className="ui-btn" onClick={() => setAttempt((n) => n + 1)}>
              Повторить
            </button>
          </div>
        )}
        {loadingMore && (
          <div className="flex justify-center py-3">
            <Loader2 className="w-5 h-5 animate-spin text-ink-400" />
          </div>
        )}

        {!loading && !historyError && !hasMore && messages.length > 0 && (
          <div className="text-center text-[11px] text-ink-300 py-4 font-body">
            Начало переписки · {formatDate(messages[0].created_at)}
          </div>
        )}

        {loading ? (
          <div className="text-sm text-ink-400 px-2">Загрузка сообщений…</div>
        ) : messages.length === 0 ? (
          !historyError && <div className="text-base text-ink-600 px-2">Сообщений пока нет</div>
        ) : (
          messages.map((message, index) => {
            const prev = messages[index - 1];
            const next = messages[index + 1];
            const isGrouped =
              index > 0 &&
              !message.reply_to_id &&
              messages[index - 1].author_id === message.author_id &&
              new Date(message.created_at).getTime() -
                new Date(messages[index - 1].created_at).getTime() <
                5 * 60 * 1000;
            const isLastInGroup =
              !next ||
              next.author_id !== message.author_id ||
              new Date(next.created_at).getTime() -
                new Date(message.created_at).getTime() >=
                5 * 60 * 1000;
            const showDate =
              !prev ||
              new Date(prev.created_at).toDateString() !==
                new Date(message.created_at).toDateString();

            const isMine = message.author_id === me.id;
            const authorDisplayName = resolveAuthorDisplayName(message);
            const authorAvatarUrl = resolveAuthorAvatarUrl(message);
            const authorPopoverKey = `message:${message.id}`;
            const authorInitial = authorDisplayName[0]?.toUpperCase() ?? "?";
            const authorIsBot = message.author_id
              ? memberById.get(message.author_id)?.is_bot ?? false
              : false;
            const canEdit = isMine && canManageOwn;
            const canDelete = (isMine && canManageOwn) || canManageMessages;
            const isPinned = pinnedMessageId === message.id;
            const savingReaction = reactionStatus[message.id] === "pending";
            const isToolbarVisible =
              (hoveredId === message.id || emojiPickerForId === message.id) &&
              editingId !== message.id;
            const toolbarDirection = toolbarPlacement[message.id] ?? "above";
            const buildMsgEntries = (): ContextMenuEntry[] => {
              const entries: ContextMenuEntry[] = [];
              if (canAddReactions && !savingReaction)
                entries.push({
                  label: "Реакция",
                  icon: SmilePlus,
                  onClick: () => {
                    const node = rowRefs.current.get(message.id);
                    if (!node) return;
                    reactionTriggerRef.current = node;
                    setEmojiPickerAnchorRect(node.getBoundingClientRect());
                    setEmojiPickerForId(message.id);
                  },
                });
              if (canSendMessages)
                entries.push({ label: "Ответить", icon: ReplyIcon, onClick: () => setReplyTo(message) });
              if (message.text)
                entries.push({
                  label: "Копировать текст",
                  icon: CopyIcon,
                  onClick: () => void navigator.clipboard?.writeText(message.text),
                });
              if (canPinMessages)
                entries.push({
                  label: isPinned ? "Открепить" : "Закрепить",
                  icon: PinIcon,
                  onClick: () => void handlePinToggle(message),
                });
              if (canEdit)
                entries.push({ label: "Изменить", icon: PencilIcon, onClick: () => startEdit(message) });
              if (familyPerms?.is_developer)
                entries.push({
                  label: "Копировать ID",
                  icon: HashIcon,
                  onClick: () => void navigator.clipboard?.writeText(message.id),
                });
              if (canDelete) {
                entries.push({ type: "separator" });
                entries.push({
                  label: "Удалить",
                  icon: TrashIcon,
                  danger: true,
                  onClick: () => void handleDelete(message.id),
                });
              }
              return entries;
            };
            const originalMessage = message.reply_to_id
              ? messageMap.get(message.reply_to_id) ?? null
              : null;
            const originalAuthorDisplayName = originalMessage
              ? resolveAuthorDisplayName(originalMessage)
              : null;
            const originalAuthorAvatarUrl = originalMessage
              ? resolveAuthorAvatarUrl(originalMessage)
              : null;
            const originalAuthorInitial =
              originalAuthorDisplayName?.[0]?.toUpperCase() ?? "?";
            const originalHasAttachment =
              (originalMessage?.attachments?.length ?? 0) > 0;
            const originalPreviewText = originalMessage
              ? originalMessage.text && originalMessage.text.trim()
                ? originalMessage.text.length > 80
                  ? `${originalMessage.text.slice(0, 80)}…`
                  : originalMessage.text
                : originalHasAttachment
                  ? "Вложение"
                  : "Без текста"
              : "Оригинал недоступен";
            const reactions = message.reactions ?? [];
            const readers = Array.from(
              new Map(
                (message.readers ?? [])
                  .filter(
                    (reader) =>
                      reader.user_id !== message.author_id && reader.user_id !== me.id,
                  )
                  .map((reader) => [reader.user_id, reader]),
              ).values(),
            );
            const readersTooltip = readers
              .map(
                (reader) =>
                  memberById.get(reader.user_id)?.display_name ??
                  reader.display_name ??
                  "Участник",
              )
              .join(", ");
            const readersPreview = readers.slice(0, 3);

            return (
              <React.Fragment key={message.id}>
                {showDate && (
                  <div className="flex items-center gap-3 py-3">
                    <div className="flex-1 h-px bg-[var(--bg-surface-strong)]" />
                    <div className="text-xs text-[color:var(--text-secondary)] font-medium px-3 py-1 rounded-full bg-[var(--bg-surface-strong)] border border-[color:var(--border-glass)]">
                      {formatDate(message.created_at)}
                    </div>
                    <div className="flex-1 h-px bg-[var(--bg-surface-strong)]" />
                  </div>
                )}

                {message.reply_to_id && editingId !== message.id && (
                  <div className="msg-reply-context">
                    <span className="msg-reply-hook" aria-hidden />
                    {originalMessage ? (
                      <button
                        type="button"
                        onClick={() => scrollToMessage(originalMessage.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            scrollToMessage(originalMessage.id);
                          }
                        }}
                        className="msg-reply-link"
                        title={`Перейти к сообщению от ${originalAuthorDisplayName}`}
                      >
                        {originalAuthorAvatarUrl ? (
                          <img
                            src={originalAuthorAvatarUrl}
                            alt=""
                            className="msg-reply-avatar"
                          />
                        ) : (
                          <span className="msg-reply-avatar msg-reply-avatar--fallback">
                            {originalAuthorInitial}
                          </span>
                        )}
                        <span className="msg-reply-author">
                          {originalAuthorDisplayName}
                        </span>
                        {originalHasAttachment && (
                          <ImageIcon
                            className="msg-reply-attach-ic"
                            strokeWidth={2.1}
                            aria-hidden
                          />
                        )}
                        <span className="msg-reply-preview-text">
                          {originalPreviewText}
                        </span>
                      </button>
                    ) : (
                      <span className="msg-reply-link msg-reply-link--missing">
                        <CornerUpLeft className="w-3 h-3" strokeWidth={2.3} />
                        <span>Оригинал недоступен</span>
                      </span>
                    )}
                  </div>
                )}

                <div
                  id={`msg-${message.id}`}
                  ref={(node) => setRowRef(message.id, node)}
                  className={`msg-row group relative flex gap-3 px-2 py-1.5 rounded-md transition-colors ${
                    isGrouped ? "msg-row--grouped" : ""
                  } ${
                    highlightedId === message.id ? "msg-row--highlighted" : ""
                  } ${
                    hoveredId === message.id ? "bg-[var(--bg-surface-subtle)]" : "hover:bg-[var(--bg-surface-subtle)]"
                  }`}
                  tabIndex={0}
                  onFocusCapture={() => showToolbar(message.id)}
                  onBlurCapture={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) scheduleToolbarHide(message.id);
                  }}
                  onMouseEnter={() => showToolbar(message.id)}
                  onMouseLeave={() => scheduleToolbarHide(message.id)}
                  onContextMenu={(e) => {
                    const entries = buildMsgEntries();
                    if (entries.length) openContextMenu(e, entries);
                  }}
                  onPointerDown={(e) => {
                    if (e.pointerType === "mouse") return;
                    const el = e.target as Element;
                    if (
                      el.closest(
                        "button, a, input, textarea, [role='button'], .msg-actions-panel",
                      )
                    )
                      return;
                    cancelLongPress();
                    const x = e.clientX;
                    const y = e.clientY;
                    longPressRef.current.x = x;
                    longPressRef.current.y = y;
                    longPressRef.current.timer = setTimeout(() => {
                      longPressRef.current.timer = null;
                      const entries = buildMsgEntries();
                      if (entries.length) {
                        navigator.vibrate?.(12);
                        openContextMenuAt(x, y, entries);
                      }
                    }, 450);
                  }}
                  onPointerMove={(e) => {
                    if (
                      longPressRef.current.timer &&
                      Math.hypot(
                        e.clientX - longPressRef.current.x,
                        e.clientY - longPressRef.current.y,
                      ) > 12
                    )
                      cancelLongPress();
                  }}
                  onPointerUp={cancelLongPress}
                  onPointerCancel={cancelLongPress}
                >
                  {isGrouped ? (
                    <div className="w-10 h-10 shrink-0" aria-hidden />
                  ) : (
                    <MessageAvatar
                      avatarUrl={authorAvatarUrl}
                      fallback={authorInitial}
                      label={`Профиль ${authorDisplayName}`}
                      active={popoverOpenKey === authorPopoverKey}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleAuthorAvatarClick(message, event.currentTarget);
                      }}
                      onContextMenu={(event) => {
                        if (!message.author_id) return;
                        const member = memberById.get(message.author_id);
                        const username = member?.username ?? message.author_username ?? "";
                        const anchor = event.currentTarget;
                        const authorId = message.author_id;
                        openContextMenu(
                          event,
                          buildUserMenuEntries({
                            target: {
                              user_id: authorId,
                              display_name: authorDisplayName,
                              username,
                              role: member?.role,
                              is_developer: member?.is_developer,
                              is_banned: member?.is_banned,
                            },
                            meId: me.id,
                            perms: familyPerms,
                            actions: {
                              openProfile: () => handleAuthorAvatarClick(message, anchor),
                              mention: username
                                ? () => setText(text ? `${text} @${username} ` : `@${username} `)
                                : undefined,
                              openInAdmin: () => router.push(`/admin?user=${authorId}`),
                              ban: () => setBanTarget({ user_id: authorId, display_name: authorDisplayName }),
                              unban: () => void adminUnbanUser(authorId).catch(() => {}),
                            },
                          }),
                        );
                      }}
                    />
                  )}

                  <div className="relative flex-1 min-w-0">
                    {isGrouped ? (
                      <div className={`pointer-events-none absolute right-0 top-0 text-[11px] text-ink-300 transition-opacity ${isToolbarVisible ? "opacity-0" : "opacity-0 group-hover:opacity-100"}`}>
                        {formatTime(message.created_at)}
                        {message.edited && (
                          <span className="ml-1 text-[10px] text-ink-300">(изменено)</span>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-baseline gap-2 pr-16">
                        <span className={`text-[14px] font-semibold ${isMine ? "text-[color:var(--text-primary)]" : "text-ink-900"}`}>
                          {authorDisplayName}
                        </span>
                        {authorIsBot && (
                          <span className="text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-md border border-[color:var(--accent-border)] bg-[var(--accent-soft)] text-[color:var(--warm-700)] self-center">
                            Бот
                          </span>
                        )}
                        <span className="text-[11px] text-ink-300">
                          {formatTime(message.created_at)}
                        </span>
                        {message.edited && (
                          <span className="text-[10px] text-ink-300">(изменено)</span>
                        )}
                      </div>
                    )}

                    <div
                      className={`msg-actions msg-actions-panel msg-actions-panel--${toolbarDirection} absolute z-20 ${
                        isToolbarVisible ? "is-visible" : ""
                      }`}
                      onMouseEnter={() => showToolbar(message.id)}
                      onMouseLeave={() => scheduleToolbarHide(message.id)}
                    >
                      {canAddReactions && (
                        <Tooltip content="Реакция">
                          <button
                            aria-label="Реакция"
                            disabled={savingReaction}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (emojiPickerForId === message.id) {
                                setEmojiPickerForId(null);
                                setEmojiPickerAnchorRect(null);
                              } else {
                                reactionTriggerRef.current = e.currentTarget;
                                setEmojiPickerAnchorRect(e.currentTarget.getBoundingClientRect());
                                setEmojiPickerForId(message.id);
                              }
                            }}
                            className="msg-actions-btn"
                          >
                            <SmilePlus className="w-4 h-4" strokeWidth={2.2} />
                          </button>
                        </Tooltip>
                      )}
                      {canSendMessages && (
                      <Tooltip content="Ответить">
                        <button
                          aria-label="Ответить"
                          type="button"
                          onClick={() => setReplyTo(message)}
                          className="msg-actions-btn"
                        >
                          <CornerUpLeft className="w-4 h-4" strokeWidth={2.2} />
                        </button>
                      </Tooltip>
                      )}
                      {canPinMessages && (
                        <Tooltip content={isPinned ? "Открепить" : "Закрепить"}>
                          <button
                            aria-label={isPinned ? "Открепить" : "Закрепить"}
                            type="button"
                            onClick={() => void handlePinToggle(message)}
                            className={`msg-actions-btn ${isPinned ? "text-[color:var(--text-primary)]" : ""}`}
                            disabled={pinUpdatingForId === message.id}
                          >
                            <Pin className="w-4 h-4" strokeWidth={2.2} />
                          </button>
                        </Tooltip>
                      )}
                      {canEdit && (
                        <Tooltip content="Изменить">
                        <button
                          aria-label="Изменить"
                          type="button"
                          onClick={() => startEdit(message)}
                          className="msg-actions-btn"
                        >
                          <Pencil className="w-4 h-4" strokeWidth={2.2} />
                        </button>
                      </Tooltip>
                      )}
                      {canDelete && (
                        <Tooltip content="Удалить">
                        <button
                          aria-label="Удалить"
                          type="button"
                          onClick={() => void handleDelete(message.id)}
                          className="msg-actions-btn danger"
                        >
                          <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                        </button>
                      </Tooltip>
                      )}

                    </div>

                    {editingId === message.id ? (
                      <div className="mt-2 space-y-2 max-w-[720px]">
                        <textarea
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          className="w-full min-h-[84px] rounded-lg border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] px-3 py-2 text-ink-800 outline-none resize-none"
                        />
                        <div className="flex gap-2 justify-end">
                          <button
                            type="button"
                            onClick={cancelEdit}
                            className="px-3 py-1.5 rounded-md border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] text-ink-600"
                          >
                            Отмена
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEdit(message.id)}
                            className="px-3 py-1.5 rounded-md border border-ink-900 bg-ink-900 text-[color:var(--text-on-dark)]"
                          >
                            Сохранить
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>

                        {message.attachments?.length > 0 && (
                          <div className={`mt-1.5 flex flex-col items-start gap-2 ${message.text ? "mb-1.5" : ""}`}>
                            {message.attachments.map((attachment, idx) => (
                              <AttachmentView
                                key={`${message.id}-att-${idx}`}
                                attachment={attachment}
                                onOpenMedia={setLightboxMedia}
                              />
                            ))}
                          </div>
                        )}

                        {message.text && (
                          <div className="text-[1.0625rem] text-ink-800 whitespace-pre-wrap break-words leading-relaxed">
                            {renderText(message.text, me.username)}
                          </div>
                        )}

                        {message.components && message.components.length > 0 && (
                          <MessageComponents
                            rows={message.components}
                            onInteract={(customId, type, values) =>
                              handleComponentInteract(message.id, customId, type, values)
                            }
                          />
                        )}

                        {reactionStatus[message.id] === "failed" && (
                          <p role="alert" className="text-sm text-[color:var(--danger-fg-bold)]">
                            Не удалось изменить реакцию. Попробуйте ещё раз.
                          </p>
                        )}
                        {(reactions.length > 0 || savingReaction) && (
                          <div className="reactions-row">
                            {reactions.map((reaction) => {
                              const reacted = reaction.user_ids.includes(me.id);
                              const names = reaction.user_ids
                                .slice(0, 3)
                                .map((uid) => memberById.get(uid)?.display_name ?? "Участник");
                              const tooltip =
                                reaction.count > 3
                                  ? `${names.join(", ")} и ещё ${reaction.count - 3}`
                                  : names.join(", ");
                              return (
                                <button
                                  key={`${message.id}-${reaction.emoji}`}
                                  type="button"
                                  aria-pressed={reacted}
                                  disabled={savingReaction || (!reacted && !canAddReactions)}
                                  onClick={() => void handleReactionToggle(message, reaction.emoji)}
                                  className={`reaction-chip ${reacted ? "reacted" : ""}`}
                                  title={tooltip}
                                  aria-label={`${reaction.emoji} ${reaction.count}, ${tooltip}`}
                                >
                                  <span className="reaction-chip__emoji">{reaction.emoji}</span>
                                  <span className="reaction-chip__count">{reaction.count}</span>
                                </button>
                              );
                            })}
                            {savingReaction ? (
                              <span className="reaction-chip text-ink-500" role="status">
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
                                <span className="sr-only">Сохраняем реакцию…</span>
                              </span>
                            ) : canAddReactions && <button
                              type="button"
                              className="reaction-add-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (emojiPickerForId === message.id) {
                                  setEmojiPickerForId(null);
                                  setEmojiPickerAnchorRect(null);
                                } else {
                                  reactionTriggerRef.current = e.currentTarget;
                                  setEmojiPickerAnchorRect(e.currentTarget.getBoundingClientRect());
                                  setEmojiPickerForId(message.id);
                                }
                              }}
                              aria-label="Добавить реакцию"
                              title="Добавить реакцию"
                            >
                              <SmilePlus className="w-3 h-3" strokeWidth={2.3} />
                            </button>}
                          </div>
                        )}

                        {isLastInGroup && readers.length > 0 && (
                          <div className="mt-1.5 flex justify-end">
                            <div
                              className="inline-flex items-center -space-x-1.5 opacity-60"
                              title={`Прочитали: ${readersTooltip}`}
                            >
                              {readersPreview.map((reader) => {
                                const fallback = (
                                  memberById.get(reader.user_id)?.display_name ??
                                  reader.display_name ??
                                  "Участник"
                                )
                                  .trim()
                                  .charAt(0)
                                  .toUpperCase();
                                const avatar =
                                  resolveUploadedAvatarUrl(reader.avatar_url) ??
                                  resolveUploadedAvatarUrl(memberById.get(reader.user_id)?.avatar_url);

                                return (
                                  <span
                                    key={`${message.id}-reader-${reader.user_id}`}
                                    className="w-4 h-4 rounded-full overflow-hidden border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] text-[9px] font-semibold text-ink-600 grid place-items-center"
                                  >
                                    {avatar ? (
                                      <img
                                        src={avatar}
                                        alt=""
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      fallback || "?"
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}

        {ephemeralMessages.map((em) => (
          <div key={em.id} className="flex justify-start mb-2">
            <div
              className="max-w-[75%] rounded-2xl border px-3 py-2"
              style={{ borderColor: "var(--border-glass)", background: "var(--bg-surface-subtle)" }}
            >
              <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400 font-body mb-1">
                <Eye className="w-3 h-3" strokeWidth={2.2} /> Только вам
                {em.authorDisplayName ? ` · ${em.authorDisplayName}` : ""}
              </p>
              <p className="text-sm text-ink-800 font-body whitespace-pre-wrap break-words">
                {em.text}
              </p>
            </div>
          </div>
        ))}

      </div>

      {newMessages && (
        <button type="button" className="ui-btn ui-btn-primary self-center shrink-0"
          onClick={() => {
            const viewport = messagesViewportRef.current;
            if (viewport) viewport.scrollTop = viewport.scrollHeight;
            followLatest.current = true;
            setNewMessages(false);
          }}>
          Новые сообщения ↓
        </button>
      )}

      <div className="chat-compose-area">
        <div className="chat-compose-extras">
        {sendError && <p className="mb-2 text-[color:var(--danger-fg-bold)]" role="alert">{sendError}</p>}
        {selectedFiles.length > 0 && !canAttachFiles && (
          <p role="alert">Вложения недоступны. Уберите файлы, чтобы отправить текст.</p>
        )}
        {mentionQuery !== null && mentionSuggestions.length > 0 && (
          <div className="mb-3 rounded-lg border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] shadow-lg p-2 max-h-[min(200px,24dvh)] overflow-y-auto">
            {mentionSuggestions.map((member, idx) => (
              <button
                key={member.username}
                type="button"
                onClick={() => insertMention(member.username)}
                className={`w-full text-left px-3 py-2 rounded-md transition ${
                  idx === mentionIndex ? "bg-[var(--accent-medium)]" : "hover:bg-[var(--bg-surface-strong)]"
                }`}
              >
                <div className="text-[13px] text-ink-900 font-semibold">
                  {member.display_name}
                </div>
                <div className="text-[14px] text-ink-600 shrink-0">@{member.username}</div>
              </button>
            ))}
          </div>
        )}

        {replyTo && (
          <div className="reply-bar glass-compose">
            <CornerUpLeft className="w-3.5 h-3.5 text-[color:var(--text-primary)] shrink-0" strokeWidth={2.4} />
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-semibold text-ink-700 truncate">
                {replyAuthorDisplayName}
              </div>
              <div className="text-[14px] text-ink-500 truncate">{replyPreviewText}</div>
            </div>
            <button
              type="button"
              disabled={sending}
              onClick={() => setReplyTo(null)}
              className="w-11 h-11 shrink-0 rounded grid place-items-center text-ink-400 hover:text-ink-900 hover:bg-[var(--bg-surface-strong)] transition shrink-0"
              aria-label="Отменить ответ"
            >
              <X className="w-3.5 h-3.5" strokeWidth={2.3} />
            </button>
          </div>
        )}

        {selectedFiles.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2 max-h-[max(64px,18dvh)] overflow-auto">
            {selectedFiles.map((file, idx) => (
              <div
                key={`${file.name}-${idx}`}
                className="max-w-full inline-flex items-center gap-2 rounded-md border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] px-2 py-1.5 text-ink-700"
              >
                <FileText className="w-3.5 h-3.5 text-ink-500" />
                <span className="text-[14px] max-w-[220px] truncate">{file.name}</span>
                <span className="text-[14px] text-ink-600 shrink-0">{formatBytes(file.size)}</span>
                <button
                  type="button"
                  onClick={() => removeSelectedFile(idx)}
                  className="w-11 h-11 shrink-0 rounded grid place-items-center text-ink-400 hover:text-ink-900 hover:bg-[var(--bg-surface-strong)]"
                  disabled={sending}
                  aria-label={`Убрать файл ${file.name}`}
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2.4} />
                </button>
              </div>
            ))}
          </div>
        )}

        </div>
        {!canSendMessages ? (
          <div className="rounded-xl border border-[color:var(--border-glass)] bg-[var(--bg-surface-strong)] px-3.5 py-3 text-[13px] text-ink-500 font-body">
            У вас нет права писать в этом чате
          </div>
        ) : (
        <div className="chat-compose-field">
          {canAttachFiles && (
            <Tooltip content="Прикрепить файл">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-11 h-11 shrink-0 rounded-md grid place-items-center text-ink-500 hover:text-ink-900 hover:bg-[var(--bg-surface-strong)] transition shrink-0"
                disabled={sending}
                aria-label="Прикрепить файл"
              >
                <Paperclip className="w-5 h-5" strokeWidth={2.2} />
              </button>
            </Tooltip>
          )}

          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            multiple
            onChange={handleFilePick}
          />

          <textarea
            ref={textareaRef}
            value={text}
            readOnly={sending}
            onChange={handleTextChange}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || sending) return;
              if (mentionQuery !== null && mentionSuggestions.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMentionIndex((i) => (i + 1) % mentionSuggestions.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionIndex((i) =>
                    i === 0 ? mentionSuggestions.length - 1 : i - 1,
                  );
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  const selected = mentionSuggestions[mentionIndex];
                  if (selected) insertMention(selected.username);
                  return;
                }
                if (e.key === "Escape") {
                  setMentionQuery(null);
                  return;
                }
              }

              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            aria-label={`Написать в #${chat.name}`}
            placeholder="Сообщение"
            className="flex-1 min-w-0 bg-transparent resize-none text-[17px] leading-[1.42] text-ink-900 placeholder:text-ink-500 max-h-[136px] min-h-[44px] py-[9px] border-0 appearance-none"
            rows={1}
          />

          <Tooltip content="Эмодзи">
            <button
              ref={emojiBtnRef}
              type="button"
              onClick={(e) => {
                if (composerEmojiOpen) {
                  setComposerEmojiOpen(false);
                  setComposerEmojiAnchor(null);
                } else {
                  setComposerEmojiAnchor(e.currentTarget.getBoundingClientRect());
                  setComposerEmojiOpen(true);
                }
              }}
              className={`w-11 h-11 shrink-0 rounded-md grid place-items-center shrink-0 transition ${
                composerEmojiOpen
                  ? "text-[var(--accent)] bg-[var(--accent-soft)]"
                  : "text-ink-500 hover:text-ink-900 hover:bg-[var(--bg-surface-strong)]"
              }`}
              disabled={sending}
              aria-label="Эмодзи"
              aria-expanded={composerEmojiOpen}
            >
              <Smile className="w-5 h-5" strokeWidth={2.2} />
            </button>
          </Tooltip>

          {canSendVoice && !text.trim() && !selectedFiles.length && !replyTo ? (
            <button
              type="button"
              onClick={() => setVoiceOpen(true)}
              className="w-11 h-11 rounded-md grid place-items-center shrink-0 text-ink-700 hover:bg-[var(--bg-surface-strong)]"
              aria-label="Записать голосовое"
              title="Записать голосовое"
              data-testid="voice-record-btn"
            >
              <Mic className="w-5 h-5" strokeWidth={2.2} />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSend}
              disabled={!canSend}
              className="w-11 h-11 rounded-md text-ink-900 grid place-items-center shrink-0 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[var(--bg-surface-strong)]"
              aria-label={sending ? "Отправляем…" : "Отправить"}
              title="Отправить"
            >
              {sending ? (
                <Loader2 className="w-5 h-5 animate-spin" strokeWidth={2.2} />
              ) : (
                <SendHorizontal className="w-5 h-5" strokeWidth={2.2} />
              )}
            </button>
          )}
        </div>
        )}
      </div>

      {voiceOpen && canSendMessages && canSendVoice && (
        <ChatVoiceRecorder
          familyId={familyId}
          chatId={chat.id}
          chatName={chat.name}
          onDelivered={receiveMessage}
          onClose={() => setVoiceOpen(false)}
        />
      )}

      {emojiPickerMessage && (
        <EmojiPickerPopover
          anchorRect={emojiPickerAnchorRect}
          triggerRef={reactionTriggerRef}
          closeOnPick
          onPick={(emoji) => void handleReactionToggle(emojiPickerMessage, emoji)}
          onClose={() => {
            setEmojiPickerForId(null);
            setEmojiPickerAnchorRect(null);
          }}
        />
      )}

      {composerEmojiOpen && (
        <EmojiPickerPopover
          anchorRect={composerEmojiAnchor}
          triggerRef={emojiBtnRef}
          onPick={insertEmojiAtCursor}
          onClose={() => {
            setComposerEmojiOpen(false);
            setComposerEmojiAnchor(null);
          }}
        />
      )}

      <UserMiniProfilePopover
        familyId={familyId}
        user={popoverUser}
        anchorRect={popoverAnchorRect}
        popoverRef={popoverRef}
      />

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />

      {banTarget && (
        <BanUserModal
          userId={banTarget.user_id}
          displayName={banTarget.display_name}
          onClose={() => setBanTarget(null)}
          onBanned={() => void notify({ title: "Пользователь забанен" })}
        />
      )}

      {openModal && (
        <BotModalDialog
          spec={openModal.spec}
          onClose={() => setOpenModal(null)}
          onSubmit={handleModalSubmit}
        />
      )}

      {isExpert && (
        <WsDebugPanel
          entries={wsDebugLog}
          open={wsDebugOpen}
          onToggle={() => setWsDebugOpen((v) => !v)}
          onClear={() => setWsDebugLog([])}
        />
      )}
    </div>
  );
}

function WsDebugPanel({
  entries,
  open,
  onToggle,
  onClear,
}: {
  entries: WsDebugEntry[];
  open: boolean;
  onToggle: () => void;
  onClear: () => void;
}) {
  return (
    <div className="absolute bottom-2 right-2 z-[60] w-[min(420px,calc(100%-1rem))] font-mono pointer-events-none">
      <div className="pointer-events-auto rounded-xl border border-[color:var(--border-glass-strong)] bg-[color:var(--bg-surface-strong)] backdrop-blur-md shadow-[0_14px_42px_var(--scrim-2)] overflow-hidden">
        <button
          type="button"
          onClick={onToggle}
          className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] text-ink-600 hover:bg-[var(--bg-surface-strong)] transition"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--success-fg)]" aria-hidden />
            WS debug · {entries.length}
          </span>
          <span className="text-ink-400">{open ? "▼" : "▲"}</span>
        </button>

        {open && (
          <div className="border-t border-[color:var(--border-warm-dim)]">
            <div className="flex items-center justify-between px-3 py-1 text-[10px] text-ink-400">
              <span>последние {WS_DEBUG_LIMIT} сообщений</span>
              <button
                type="button"
                onClick={onClear}
                className="hover:text-ink-700 transition"
              >
                очистить
              </button>
            </div>
            <ul className="max-h-[220px] overflow-y-auto sidebar-scroll px-2 pb-2 space-y-1 text-[10.5px]">
              {entries.length === 0 ? (
                <li className="text-ink-400 px-1 py-2">Пока нет событий…</li>
              ) : (
                entries.map((entry, i) => (
                  <li
                    key={`${entry.at}-${i}`}
                    className="rounded-md border border-[color:var(--border-glass)] bg-[color:var(--bg-surface-subtle)] px-2 py-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-ink-500">
                      <span className="font-semibold text-ink-700 truncate">{entry.type}</span>
                      <span className="text-ink-400 shrink-0">{formatWsTime(entry.at)}</span>
                    </div>
                    <pre className="mt-0.5 whitespace-pre-wrap break-all text-ink-500 leading-snug">
                      {entry.raw}
                    </pre>
                  </li>
                ))
              )}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
