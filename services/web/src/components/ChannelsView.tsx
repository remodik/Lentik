"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Eye, Hash, Loader2, Pencil, Plus, SendHorizontal, Settings as SettingsIcon, Timer, Trash2 } from "lucide-react";
import { useContextMenu } from "@/lib/useContextMenu";
import type { ContextMenuEntry } from "@/components/ContextMenu";
import {
  createChannel,
  createPost,
  deleteChannel,
  getChannels,
  getPosts,
  type Channel,
  type FamilyMember,
  type Post,
} from "@/lib/api";
import Modal from "@/components/Modal";
import ChatSettingsModal from "@/components/ChatSettingsModal";
import { useConfirm } from "@/components/ConfirmDialog";
import { ExpertIdRow } from "@/components/CopyIdButton";
import Age18Gate, { useAge18Gate } from "@/components/Age18Gate";
import { useCtrlResize } from "@/lib/useCtrlResize";
import {
  hasBit,
  PERM,
  useChannelPermissions,
  usePermissions,
} from "@/lib/usePermissions";

const POSTS_PAGE_SIZE = 20;

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("ru", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);

  return parts
    .filter((part) => part.length > 0)
    .map((part, idx) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return <strong key={idx}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
        return <em key={idx}>{part.slice(1, -1)}</em>;
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
}

function renderPostText(text: string) {
  const lines = text.split("\n");
  return lines.map((line, idx) => (
    <React.Fragment key={idx}>
      {renderInlineMarkdown(line)}
      {idx < lines.length - 1 && <br />}
    </React.Fragment>
  ));
}

function PostSkeleton() {
  return (
    <div
      className="rounded-2xl border p-4 animate-pulse"
      style={{
        background: "var(--bg-surface-subtle)",
        borderColor: "var(--border-glass)",
      }}
    >
      <div className="h-3 w-32 rounded" style={{ background: "rgb(var(--ink-100))" }} />
      <div className="mt-3 h-3 w-full rounded" style={{ background: "rgb(var(--ink-100))" }} />
      <div className="mt-2 h-3 w-4/5 rounded" style={{ background: "rgb(var(--ink-100))" }} />
      <div className="mt-2 h-3 w-2/3 rounded" style={{ background: "rgb(var(--ink-100))" }} />
    </div>
  );
}

export default function ChannelsView({
  familyId,
  isOwner,
  externalChannelId,
  meBirthday,
  members,
}: {
  familyId: string;
  isOwner: boolean;
  externalChannelId?: string | null;
  members: FamilyMember[];
  meBirthday?: string | null;
}) {
  const channelsSidebarResize = useCtrlResize({
    storageKey: "lentik:channels-sidebar-w",
    initial: 288,
    min: 220,
    max: 520,
    side: "right",
  });
  const [channelsFailed, setChannelsFailed] = useState(false);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);

  const [showCreateChannel, setShowCreateChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelDescription, setNewChannelDescription] = useState("");
  const [creatingChannel, setCreatingChannel] = useState(false);

  useEffect(() => {
    if (externalChannelId) {
      setSelectedChannelId(externalChannelId);
    }
  }, [externalChannelId]);

  const [posts, setPosts] = useState<Post[]>([]);
  const [postsOffset, setPostsOffset] = useState(0);
  const [postsLoading, setPostsLoading] = useState(false);
  // Скелетоны показываем только если загрузка затянулась — иначе при быстром
  // ответе они «промелькивали» белыми полосами при каждом открытии канала.
  const [showSkeleton, setShowSkeleton] = useState(false);
  const skeletonTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [postsLoadingMore, setPostsLoadingMore] = useState(false);
  const [postsHasMore, setPostsHasMore] = useState(true);

  // Черновики живут только в открытом разделе данной семьи.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const newPostText = selectedChannelId ? drafts[selectedChannelId] ?? "" : "";
  const [postsFailed, setPostsFailed] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [sendingFailed, setSendingFailed] = useState<string | null>(null);
  const [creationError, setCreationError] = useState("");
  const [creatingPost, setCreatingPost] = useState(false);

  const [channelSettingsTarget, setChannelSettingsTarget] = useState<Channel | null>(null);

  const postsViewportRef = useRef<HTMLDivElement>(null);
  const suppressAutoScrollRef = useRef(false);
  const postsRequestIdRef = useRef(0);

  const selectedChannel = useMemo(
    () => channels.find((channel) => channel.id === selectedChannelId) ?? null,
    [channels, selectedChannelId],
  );

  const channelPerms = useChannelPermissions(selectedChannelId ?? null);
  const canPostToChannel = hasBit(channelPerms, PERM.SEND_MESSAGES);
  const { perms: familyPerms } = usePermissions();
  const { openContextMenu } = useContextMenu();
  const { confirm, notify } = useConfirm();
  const canManageChannels =
    !!familyPerms &&
    (familyPerms.is_owner ||
      familyPerms.is_administrator ||
      (familyPerms.base & PERM.MANAGE_CHANNELS) !== 0);

  const ageGate = useAge18Gate(
    selectedChannelId ?? "",
    !!selectedChannel?.is_18plus,
    meBirthday ?? null,
  );

  const memberById = useMemo(
    () => new Map(members.map((member) => [member.user_id, member])),
    [members],
  );

  const resolveAuthorName = useCallback(
    (post: Post) => {
      if (!post.author_id) return "Участник";
      return memberById.get(post.author_id)?.display_name ?? "Участник";
    },
    [memberById],
  );

  const loadChannels = useCallback(async () => {
    setChannelsLoading(true);
    setChannelsFailed(false);
    try {
      const nextChannels = await getChannels(familyId);
      setChannels(nextChannels);
      setSelectedChannelId((prev) => {
        if (prev && nextChannels.some((channel) => channel.id === prev)) {
          return prev;
        }
        return nextChannels[0]?.id ?? null;
      });
    } catch {
      setChannelsFailed(true);
    } finally {
      setChannelsLoading(false);
    }
  }, [familyId]);

  const loadPosts = useCallback(
    async (channelId: string) => {
      const requestId = postsRequestIdRef.current + 1;
      postsRequestIdRef.current = requestId;

      setPostsFailed(false);
      setMoreFailed(false);
      setPostsLoading(true);
      setPostsLoadingMore(false);
      setPosts([]);
      setPostsOffset(0);
      setPostsHasMore(true);

      // Скелетон — только если загрузка длится дольше порога.
      if (skeletonTimerRef.current) clearTimeout(skeletonTimerRef.current);
      setShowSkeleton(false);
      skeletonTimerRef.current = setTimeout(() => {
        if (postsRequestIdRef.current === requestId) setShowSkeleton(true);
      }, 180);

      try {
        const chunk = await getPosts(familyId, channelId, POSTS_PAGE_SIZE, 0);
        if (postsRequestIdRef.current !== requestId) return;

        setPosts([...chunk].reverse());
        setPostsOffset(chunk.length);
        setPostsHasMore(chunk.length === POSTS_PAGE_SIZE);
      } catch (e) {
        if (postsRequestIdRef.current !== requestId) return;
        setPostsFailed(true);
        setPosts([]);
        setPostsOffset(0);
        setPostsHasMore(false);
      } finally {
        if (postsRequestIdRef.current === requestId) {
          if (skeletonTimerRef.current) {
            clearTimeout(skeletonTimerRef.current);
            skeletonTimerRef.current = null;
          }
          setShowSkeleton(false);
          setPostsLoading(false);
        }
      }
    },
    [familyId],
  );

  useEffect(
    () => () => {
      if (skeletonTimerRef.current) clearTimeout(skeletonTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    setShowCreateChannel(false);
    setNewChannelName("");
    setNewChannelDescription("");
    setDrafts({});
    void loadChannels();
  }, [loadChannels]);

  const readableChannelId = ageGate.status === "ok" ? selectedChannel?.id : null;
  useLayoutEffect(() => {
    if (!readableChannelId) {
      setPosts([]);
      setPostsHasMore(false);
      setPostsLoading(false);
      return;
    }
    void loadPosts(readableChannelId);
    return () => { postsRequestIdRef.current++; };
  }, [readableChannelId, loadPosts]);

  useEffect(() => {
    if (suppressAutoScrollRef.current) {
      suppressAutoScrollRef.current = false;
      return;
    }

    const viewport = postsViewportRef.current;
    if (!viewport) return;
    viewport.scrollTop = viewport.scrollHeight;
  }, [posts, selectedChannelId]);

  const loadMorePosts = useCallback(async () => {
    if (!readableChannelId || postsLoading || postsLoadingMore || !postsHasMore) return;
    const requestId = postsRequestIdRef.current;
    setMoreFailed(false);

    const viewport = postsViewportRef.current;
    const prevHeight = viewport?.scrollHeight ?? 0;
    const prevTop = viewport?.scrollTop ?? 0;

    setPostsLoadingMore(true);
    try {
      const chunk = await getPosts(
        familyId,
        readableChannelId,
        POSTS_PAGE_SIZE,
        postsOffset,
      );
      if (requestId !== postsRequestIdRef.current) return;
      const older = [...chunk].reverse();

      suppressAutoScrollRef.current = older.length > 0;

      setPosts((prev) => {
        if (older.length === 0) return prev;
        const knownIds = new Set(prev.map((post) => post.id));
        const uniqueOlder = older.filter((post) => !knownIds.has(post.id));
        return [...uniqueOlder, ...prev];
      });

      setPostsOffset((prev) => prev + chunk.length);
      if (chunk.length < POSTS_PAGE_SIZE) {
        setPostsHasMore(false);
      }

      requestAnimationFrame(() => {
        const node = postsViewportRef.current;
        if (requestId !== postsRequestIdRef.current || !node || older.length === 0) return;
        const nextHeight = node.scrollHeight;
        node.scrollTop = Math.max(0, prevTop + (nextHeight - prevHeight));
      });
    } catch {
      if (requestId === postsRequestIdRef.current) setMoreFailed(true);
    } finally {
      if (requestId === postsRequestIdRef.current) setPostsLoadingMore(false);
    }
  }, [familyId, postsLoading, postsHasMore, postsLoadingMore, postsOffset, readableChannelId]);

  useEffect(() => {
    const viewport = postsViewportRef.current;
    if (!viewport) return;

    const onScroll = () => {
      if (!moreFailed && viewport.scrollTop < 120 && postsHasMore && !postsLoadingMore && !postsLoading) {
        void loadMorePosts();
      }
    };

    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      viewport.removeEventListener("scroll", onScroll);
    };
  }, [moreFailed, loadMorePosts, postsHasMore, postsLoading, postsLoadingMore]);

  async function handleCreateChannel() {
    const name = newChannelName.trim();
    if (!name || creatingChannel) return;

    setCreationError("");
    setCreatingChannel(true);
    try {
      const created = await createChannel(
        familyId,
        name,
        newChannelDescription.trim() || undefined,
      );

      setChannels((prev) => [...prev, created]);
      setSelectedChannelId(created.id);
      setShowCreateChannel(false);
      setNewChannelName("");
      setNewChannelDescription("");
    } catch {
      setCreationError("Не удалось создать канал. Проверьте название и соединение.");
    } finally {
      setCreatingChannel(false);
    }
  }

  async function handleDeleteChannel(channel: Channel) {
    const ok = await confirm({
      title: "Удалить канал",
      description: `Вы уверены, что хотите удалить #${channel.name}? Все посты канала будут удалены.`,
      confirmLabel: "Удалить",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteChannel(familyId, channel.id);
      setChannels((prev) => prev.filter((c) => c.id !== channel.id));
      setSelectedChannelId((current) => {
        if (current !== channel.id) return current;
        const remaining = channels.filter((c) => c.id !== channel.id);
        return remaining[0]?.id ?? null;
      });
    } catch {
      void notify({ title: "Не удалось удалить канал", description: "Проверьте соединение и права доступа.", tone: "danger" });
    }
  }

  async function handleCreatePost() {
    const value = newPostText.trim();
    if (!readableChannelId || !value || creatingPost || postsLoading || postsFailed) return;

    setSendingFailed(null);
    setCreatingPost(true);
    const requestId = postsRequestIdRef.current;
    try {
      const created = await createPost(familyId, readableChannelId, value);
      if (requestId === postsRequestIdRef.current) {
        setPosts((prev) => [...prev, created]);
        setPostsOffset((prev) => prev + 1);
      }
      setDrafts(previous => previous[readableChannelId] === newPostText
        ? { ...previous, [readableChannelId]: "" }
        : previous);
    } catch {
      setSendingFailed(readableChannelId);
    } finally {
      setCreatingPost(false);
    }
  }

  return (
    <div className="h-full min-h-0 flex flex-col md:flex-row overflow-y-auto">
      <aside
        className="relative flex flex-col w-full shrink-0 max-h-[42%] min-h-36 md:max-h-full md:min-h-0 md:overflow-y-auto md:w-[min(42%,var(--lentik-channels-w))] md:min-w-0 border-b md:border-b-0 md:border-r p-3 md:p-4"
        style={{
          borderColor: "var(--border-warm-dim)",
          background: "var(--bg-surface-subtle)",
          ["--lentik-channels-w" as never]: `${channelsSidebarResize.width}px`,
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="hidden sm:block">
            <p className="text-[11px] uppercase tracking-[0.14em] text-ink-400 font-body">Каналы</p>
            <p className="text-sm text-ink-600 font-body mt-0.5">Объявления семьи</p>
          </div>

          {canManageChannels && (
            <button
              type="button"
              className="ui-btn ui-btn-subtle !px-2.5 !py-1.5 inline-flex items-center gap-1.5"
              disabled={channelsLoading || channelsFailed}
              onClick={() => { setCreationError(""); setShowCreateChannel(true); }}
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2.2} />
              Создать канал
            </button>
          )}
        </div>

        {canManageChannels && showCreateChannel && (
          <Modal title="Создать канал" busy={creatingChannel} onClose={() => setShowCreateChannel(false)}>
            <form className="space-y-3" onSubmit={(event) => {
              event.preventDefault();
              void handleCreateChannel();
            }}>
              <input
                className="glass-input"
                data-autofocus aria-label="Название канала" disabled={creatingChannel}
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                placeholder="Название канала"
                maxLength={32}
              />

              <textarea
                className="glass-input min-h-[70px] resize-none"
                aria-label="Описание канала" disabled={creatingChannel}
                value={newChannelDescription}
                onChange={(e) => setNewChannelDescription(e.target.value)}
                placeholder="Описание (необязательно)"
                maxLength={500}
              />

              {creationError && <p role="alert" className="text-sm text-[color:var(--danger-fg-bold)]">{creationError}</p>}
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  className="ui-btn ui-btn-subtle"
                  onClick={() => {
                    setShowCreateChannel(false);
                    setNewChannelName("");
                    setNewChannelDescription("");
                  }}
                  disabled={creatingChannel}
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  className="ui-btn ui-btn-primary"
                  disabled={creatingChannel || !newChannelName.trim()}
                >
                  {creatingChannel ? "Создание…" : "Создать"}
                </button>
              </div>
            </form>
          </Modal>
        )}

        <div className="mt-2 md:mt-4 min-h-0 flex-1 space-y-1.5 overflow-y-auto sidebar-scroll pr-1">
          {channelsLoading ? (
            <div role="status" className="text-sm text-ink-400 font-body px-1">Загрузка каналов…</div>
          ) : channelsFailed ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <p role="alert">Не удалось загрузить каналы.</p>
              <button type="button" className="ui-btn ui-btn-subtle" onClick={() => void loadChannels()}>Повторить</button>
            </div>
          ) : (
            channels.map((channel) => {
              const active = channel.id === selectedChannelId;
              return (
                <div
                  key={channel.id}
                  onContextMenu={(e) => {
                    const entries: ContextMenuEntry[] = [
                      { label: "Открыть", icon: Eye, onClick: () => setSelectedChannelId(channel.id) },
                    ];
                    if (isOwner) {
                      entries.push({
                        label: "Настройки канала",
                        icon: SettingsIcon,
                        onClick: () => setChannelSettingsTarget(channel),
                      });
                    }
                    if (familyPerms?.is_developer) {
                      entries.push({
                        label: "Копировать ID",
                        icon: Hash,
                        onClick: () => void navigator.clipboard?.writeText(channel.id),
                      });
                    }
                    if (isOwner) {
                      entries.push({ type: "separator" });
                      entries.push({
                        label: "Удалить канал",
                        icon: Trash2,
                        danger: true,
                        onClick: () => void handleDeleteChannel(channel),
                      });
                    }
                    openContextMenu(e, entries);
                  }}
                  className={`group relative w-full min-h-11 text-left rounded-xl border px-3 py-2.5 transition-colors ${
                    isOwner ? "pr-24" : ""
                  } ${active ? "shadow-sm" : ""}`}
                  style={{
                    borderColor: active ? "var(--accent-border)" : "var(--border-glass)",
                    background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                  }}
                >
                  <button
                    type="button"
                    className="absolute inset-0 w-full rounded-[inherit]"
                    aria-label={`# ${channel.name}${channel.is_18plus ? ", 18+" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setSelectedChannelId(channel.id)}
                  />
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p className="pointer-events-none text-sm font-semibold text-ink-800 truncate flex-1"># {channel.name}</p>
                    {channel.is_18plus && (
                      <span
                        className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold border border-[color:var(--danger-border)] bg-[var(--danger-bg-soft)] text-[color:var(--danger-fg-bold)]"
                        title="Только для 18+"
                      >
                        18+
                      </span>
                    )}
                    {!!channel.slow_mode_seconds && channel.slow_mode_seconds > 0 && (
                      <Timer
                        className="w-3.5 h-3.5 text-[color:var(--warning-fg-bold)] shrink-0"
                        strokeWidth={2.4}
                        aria-label="Включён медленный режим"
                      />
                    )}
                  </div>
                  {channel.description && (
                    <p className="text-xs text-ink-400 font-body mt-1 line-clamp-2 [overflow-wrap:anywhere]">
                      {channel.description}
                    </p>
                  )}

                  <div className="relative">
                    <ExpertIdRow
                      value={channel.id}
                      label={`канал # ${channel.name}`}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </div>

                  {isOwner && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setChannelSettingsTarget(channel);
                        }}
                        className="absolute top-0 right-11 w-11 h-11 rounded-lg grid place-items-center text-ink-400 hover:text-ink-700 hover:bg-[var(--bg-surface)] transition opacity-0 group-hover:opacity-100 max-md:opacity-100 focus:opacity-100"
                        title="Настройки канала"
                        aria-label="Настройки канала"
                        data-testid={`channel-settings-${channel.id}`}
                      >
                        <Pencil className="w-3.5 h-3.5" strokeWidth={2.2} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteChannel(channel);
                        }}
                        className="absolute top-0 right-0 w-11 h-11 rounded-lg grid place-items-center text-ink-400 hover:text-[color:var(--danger-fg-bold)] hover:bg-[var(--danger-bg-soft)] transition opacity-0 group-hover:opacity-100 max-md:opacity-100 focus:opacity-100"
                        title="Удалить канал"
                        aria-label="Удалить канал"
                        data-testid={`channel-delete-${channel.id}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={2.2} />
                      </button>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div
          {...channelsSidebarResize.handleProps}
          className={`hidden md:block absolute top-0 right-0 h-full w-1.5 z-10 transition ${
            channelsSidebarResize.ctrlReady || channelsSidebarResize.dragging
              ? "cursor-col-resize bg-warm-400/55"
              : "cursor-default"
          }`}
          aria-label="Изменить ширину сайдбара каналов (Ctrl + перетащить)"
        />
      </aside>

      <section className="flex-1 min-h-56 md:min-h-0 min-w-0 flex flex-col [overflow-wrap:anywhere]">
        {channelsFailed || channelsLoading ? null : !selectedChannel ? (
          <div className="h-full grid place-items-center px-6 text-center">
            <p>{channels.length ? "Выберите канал" : canManageChannels ? "Создайте первый канал для семейных объявлений." : "Попросите владельца создать канал."}</p>
          </div>
        ) : ageGate.status !== "ok" ? (
          <>
            <div className="px-4 py-3 border-b" style={{ borderColor: "var(--border-warm-dim)" }}>
              <h2 className="text-[1rem] font-semibold text-ink-900 inline-flex items-center gap-2">
                <span className="truncate"># {selectedChannel.name}</span>
                {selectedChannel.is_18plus && (
                  <span
                    className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold border border-[color:var(--danger-border)] bg-[var(--danger-bg-soft)] text-[color:var(--danger-fg-bold)]"
                    title="Только для 18+"
                  >
                    18+
                  </span>
                )}
              </h2>
              {selectedChannel.description && (
                <p className="text-[11px] text-ink-400 font-body mt-0.5 line-clamp-1">
                  {selectedChannel.description}
                </p>
              )}
            </div>
            <Age18Gate
              status={ageGate.status}
              reason={ageGate.reason}
              targetId={selectedChannel.id}
              targetName={selectedChannel.name}
              onAccept={ageGate.accept}
              onCancel={() => setSelectedChannelId(null)}
            />
          </>
        ) : (
          <>
            <div className="px-4 py-3 border-b" style={{ borderColor: "var(--border-warm-dim)" }}>
              <h2 className="text-[1rem] font-semibold text-ink-900 truncate"># {selectedChannel.name}</h2>
              <p className="text-sm text-ink-400 font-body mt-0.5 line-clamp-2">
                {selectedChannel.description || "Канал объявлений"}
              </p>
            </div>

            <div ref={postsViewportRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-4 sidebar-scroll">
              {moreFailed && (
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  <p role="alert">Не удалось загрузить предыдущие посты.</p>
                  <button type="button" className="ui-btn ui-btn-subtle" onClick={() => void loadMorePosts()}>Повторить</button>
                </div>
              )}
              {postsLoadingMore && (
                <div className="flex justify-center py-2">
                  <Loader2 className="w-5 h-5 animate-spin text-ink-400" strokeWidth={2.2} />
                </div>
              )}

              {postsFailed ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <p role="alert">Не удалось загрузить посты.</p>
                  <button type="button" className="ui-btn ui-btn-subtle" onClick={() => void loadPosts(selectedChannel.id)}>Повторить</button>
                </div>
              ) : postsLoading ? (
                showSkeleton ? (
                  <div className="space-y-3">
                    <PostSkeleton />
                    <PostSkeleton />
                    <PostSkeleton />
                  </div>
                ) : null
              ) : posts.length === 0 ? (
                <div className="text-sm text-ink-400 font-body px-1">Постов пока нет</div>
              ) : (
                <div className="space-y-3">
                  {posts.map((post) => (
                    <article
                      key={post.id}
                      className="rounded-2xl border p-4"
                      style={{
                        background: "var(--bg-surface)",
                        borderColor: "var(--border-glass)",
                        boxShadow: "var(--shadow-sm)",
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <p className="text-[13px] font-semibold text-ink-700">
                          {resolveAuthorName(post)}
                        </p>
                        <p className="text-[11px] text-ink-400 font-body whitespace-nowrap">
                          {formatDateTime(post.created_at)}
                        </p>
                      </div>

                      <div className="text-[14px] leading-relaxed text-ink-800 whitespace-pre-wrap break-words">
                        {renderPostText(post.text)}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>

            {canPostToChannel && (
              <div className="border-t px-4 py-3" style={{ borderColor: "var(--border-warm-dim)" }}>
                {sendingFailed === selectedChannel.id && (
                  <p role="alert" className="mb-2 text-sm text-[color:var(--danger-fg-bold)]">
                    Публикация не подтверждена. Проверьте канал перед повторной отправкой.
                  </p>
                )}
                <div
                  className="flex items-end gap-2 rounded-xl border px-2.5 py-2"
                  style={{ background: "var(--bg-surface)", borderColor: "var(--border-glass)" }}
                >
                  <textarea
                    aria-label={`Написать пост в #${selectedChannel.name}`}
                    maxLength={10000}
                    value={newPostText}
                    onChange={(e) => {
                      setSendingFailed(null);
                      setDrafts({ ...drafts, [selectedChannel.id]: e.target.value });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleCreatePost();
                      }
                    }}
                    className="flex-1 min-w-0 min-h-11 max-h-[150px] resize-none bg-transparent text-sm text-ink-900 placeholder:text-ink-300"
                    placeholder={`Написать пост в #${selectedChannel.name}`}
                    rows={1}
                  />

                  <button
                    type="button"
                    className="ui-btn ui-btn-icon"
                    onClick={() => void handleCreatePost()}
                    disabled={postsLoading || postsFailed || creatingPost || !newPostText.trim()}
                    aria-label="Опубликовать пост"
                  >
                    {creatingPost ? (
                      <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.2} />
                    ) : (
                      <SendHorizontal className="w-4 h-4" strokeWidth={2.2} />
                    )}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {channelSettingsTarget && (
        <ChatSettingsModal
          open={!!channelSettingsTarget}
          kind="channel"
          familyId={familyId}
          target={channelSettingsTarget}
          canEdit={isOwner}
          onClose={() => setChannelSettingsTarget(null)}
          onUpdated={(updated) => {
            setChannels((prev) =>
              prev.map((c) => (c.id === updated.id ? (updated as Channel) : c)),
            );
          }}
        />
      )}
    </div>
  );
}
