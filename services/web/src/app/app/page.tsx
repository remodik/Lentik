"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Lock, MessageCircle, Pencil, Plus, RefreshCw, Timer, Trash2 } from "lucide-react";
import {
  createFamily,
  deleteChat,
  getMe,
  getFamily,
  getChats,
  getMyFamilies,
  isAccountBannedError,
  joinFamilyByToken,
  kickMember,
  logout,
  renameFamily,
  sessionCheckMessage,
  type Chat,
  type Family,
  type Me,
  type MyFamily,
} from "@/lib/api";

import { initPushNotifications, disablePushNotifications } from "@/lib/push";

import { useSection } from "@/lib/useSection";
import Modal from "@/components/Modal";
import dynamic from "next/dynamic";
import AppLayout from "@/components/AppLayout";
import { useConfirm } from "@/components/ConfirmDialog";
import FamilySettingsModal from "@/components/FamilySettingsModal";
import { UserModeProvider } from "@/lib/useUserMode";
import { PermissionsProvider } from "@/lib/usePermissions";
import { useContextMenu } from "@/lib/useContextMenu";
import type { ContextMenuEntry } from "@/components/ContextMenu";
import FamilyContextMenuRoot from "@/components/FamilyContextMenuRoot";
import { Copy as CopyIcon, Settings as SettingsIcon, Hash as HashIcon, Trash2 as TrashIcon2 } from "lucide-react";
import { ExpertIdRow } from "@/components/CopyIdButton";
import { useCtrlResize } from "@/lib/useCtrlResize";
import ChatView, { type ChatDraft } from "@/components/ChatView";
import ChatSettingsModal from "@/components/ChatSettingsModal";
import SubscriptionModal from "@/components/SubscriptionModal";
import { FREE_FAMILY_LIMIT, isFamilyLimitError } from "@/lib/families";
import { apiFetch } from "@/lib/api-base";
import type { PresenceUpdateEvent } from "@/components/NotificationSystem";

function SectionLoading() {
  return <p role="status" className="p-5 text-ink-500">Загружаем раздел…</p>;
}

const GalleryView = dynamic(() => import("@/components/GalleryView"), { loading: SectionLoading });
const FilesView = dynamic(() => import("@/components/FilesView"), { loading: SectionLoading });
const AchievementsView = dynamic(() => import("@/components/AchievementsView"), { loading: SectionLoading });
const MembersList = dynamic(() => import("@/components/MembersList"), { loading: SectionLoading });
const CalendarView = dynamic(() => import("@/components/CalendarView"), { loading: SectionLoading });
const ChannelsView = dynamic(() => import("@/components/ChannelsView"), { loading: SectionLoading });
const NotesView = dynamic(() => import("@/components/NotesView"), { loading: SectionLoading });
const WishlistsView = dynamic(() => import("@/components/WishlistsView"), { loading: SectionLoading });
const BudgetView = dynamic(() => import("@/components/BudgetView"), { loading: SectionLoading });
const RemindersView = dynamic(() => import("@/components/RemindersView"), { loading: SectionLoading });
const FamilyTreeView = dynamic(() => import("@/components/FamilyTreeView"), { loading: SectionLoading });
const TimeCapsulesView = dynamic(() => import("@/components/TimeCapsulesView"), { loading: SectionLoading });
const BotsView = dynamic(() => import("@/components/BotsView"), { loading: SectionLoading });


export default function AppPage() {
  const router = useRouter();
  const [logoutState, setLogoutState] = useState<"pending" | "failed" | null>(null);
  const drafts = useRef(new Map<string, ChatDraft>());
  const { confirm, notify } = useConfirm();
  const { openContextMenu } = useContextMenu();
  const chatSidebarResize = useCtrlResize({
    storageKey: "lentik:chat-sidebar-w",
    initial: 288,
    min: 220,
    max: 520,
    side: "right",
  });

  const [me, setMe] = useState<Me | null>(null);
  const [myFamilies, setMyFamilies] = useState<MyFamily[]>([]);
  const [family, setFamily] = useState<Family | null>(null);
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [section, setSection] = useSection();
  const [showChats, setShowChats] = useState(false);

  function chooseChat(id: string) {
    setActiveChatId(id);
    setShowChats(false);
  }

  const [shoppingRevision, setShoppingRevision] = useState(0);
  const refreshShopping = useCallback(() => setShoppingRevision((value) => value + 1), []);
  const [loading, setLoading] = useState(true);
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);
  const [showCreateFamily, setShowCreateFamily] = useState(false);
  const [newFamilyName, setNewFamilyName] = useState("");
  const [creatingFamily, setCreatingFamily] = useState(false);
  const [createFamilyError, setCreateFamilyError] = useState("");
  const [loadError, setLoadError] = useState<{
    message: string;
    retryFamilyId?: string;
    choices?: MyFamily[];
  } | null>(null);
  const [chatSettingsTarget, setChatSettingsTarget] = useState<Chat | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState("");
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinValue, setJoinValue] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");
  const [familySettingsOpen, setFamilySettingsOpen] = useState(false);

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) ?? null,
    [chats, activeChatId],
  );

  const loadVersion = useRef(0);

  useEffect(() => {
    void loadApp();
    return () => { loadVersion.current++; };
  }, []);

  async function loadApp(familyId?: string) {
    const version = ++loadVersion.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [meData, families] = await Promise.all([getMe(), getMyFamilies()]);
      if (version !== loadVersion.current) return;
      if (families.length === 0) {
        setFamily(null);
        try { localStorage.removeItem("familyId"); } catch {}
        router.replace("/onboarding");
        return;
      }
      if (familyId && !families.some(f => f.family_id === familyId)) {
        setLoadError({ message: "Семья, которую вы хотели открыть, больше недоступна.", choices: families });
        return;
      }

      let stored: string | null = null;
      try { stored = localStorage.getItem("familyId"); } catch {}
      const targetId = familyId ?? families.find(f => f.family_id === stored)?.family_id ?? families[0].family_id;

      // Ошибка сети не должна незаметно открывать переписку другой семьи.
      const [familyData, chatsData] = await Promise.all([getFamily(targetId), getChats(targetId)]);
      if (version !== loadVersion.current) return;
      try { localStorage.setItem("familyId", targetId); } catch {}
      void initPushNotifications();
      setMe(meData);
      setMyFamilies(families);
      setFamily(familyData);
      setChats(chatsData);

      const nextChatId =
        (activeChatId && chatsData.find((c) => c.id === activeChatId)?.id) ??
        chatsData[0]?.id ??
        null;
      setActiveChatId(nextChatId);
      setShowChats(false);
    } catch (err: unknown) {
      if (version !== loadVersion.current) return;
      const status = (err as { status?: number })?.status;
      const banned = isAccountBannedError(err);
      if (status === 401 || banned) {
        setMe(null);
        try { localStorage.removeItem("familyId"); } catch {}
        router.replace(banned ? "/login?reason=banned" : "/login");
        return;
      }
      console.error("loadApp failed", err);
      setLoadError({
        message: status === 403 ? sessionCheckMessage(err)
          : err instanceof Error ? err.message : "Ошибка загрузки данных",
        retryFamilyId: familyId,
      });
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  async function switchFamily(familyId: string) {
    setSection("chat");
    setActiveChatId(null);
    await loadApp(familyId);
  }

  // Сброс активной семьи и перезагрузка списка (используется при выходе и
  // при полном удалении семьи). loadApp сам уведёт на /onboarding, если семей
  // не осталось.
  function resetActiveFamily() {
    setFamilySettingsOpen(false);
    setSection("chat");
    setActiveChatId(null);
    try { localStorage.removeItem("familyId"); } catch {}
    void loadApp();
  }

  // WS-событие "family_deleted": если удалили текущую семью — сбрасываем и
  // перезагружаем. Чужие семьи нас здесь не касаются (ws привязан к family.id).
  const handleFamilyDeleted = useCallback(
    (deletedFamilyId: string) => {
      setFamily((prev) => {
        if (prev && prev.id === deletedFamilyId) {
          resetActiveFamily();
        }
        return prev;
      });
    },
    // resetActiveFamily стабильна по составу (использует сеттеры/loadApp).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  async function handleLogout() {
    if (logoutState === "pending") return;
    setLogoutState("pending");
    await disablePushNotifications();
    try {
      await logout();
    } catch (error) {
      // Cookie httpOnly может остаться действительной, пока сервер не подтвердил выход.
      if ((error as { status?: number }).status !== 401) {
        setLogoutState("failed");
        return;
      }
    }
    try { localStorage.removeItem("familyId"); } catch {}
    router.replace("/login");
  }

  function cancelLogout() {
    setLogoutState(null);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      void initPushNotifications();
    }
  }

  function handleOpenLogin() {
    try { localStorage.removeItem("familyId"); } catch {}
    router.push("/login");
  }

  const familyId = family?.id ?? "";
  const myRole = myFamilies.find((f) => f.family_id === familyId)?.role;
  const isOwner = myRole === "owner";

  const handlePresenceUpdate = useCallback((event: PresenceUpdateEvent) => {
    setFamily((prev) => {
      if (!prev || prev.id !== event.family_id) return prev;

      let changed = false;
      const nextMembers = prev.members.map((member) => {
        if (member.user_id !== event.user_id) return member;

        const nextLastSeen = event.last_seen_at ?? null;
        if (
          member.is_online === event.is_online &&
          (member.last_seen_at ?? null) === nextLastSeen
        ) {
          return member;
        }

        changed = true;
        return {
          ...member,
          is_online: event.is_online,
          last_seen_at: nextLastSeen,
        };
      });

      return changed ? { ...prev, members: nextMembers } : prev;
    });

    setMe((prev) => {
      if (!prev || prev.id !== event.user_id) return prev;

      const nextLastSeen = event.last_seen_at ?? null;
      if (
        prev.is_online === event.is_online &&
        (prev.last_seen_at ?? null) === nextLastSeen
      ) {
        return prev;
      }

      return {
        ...prev,
        is_online: event.is_online,
        last_seen_at: nextLastSeen,
      };
    });
  }, []);

  async function refreshFamily() {
    if (!familyId) return;
    const updated = await getFamily(familyId);
    setFamily(prev => prev?.id === updated.id ? updated : prev);
  }

  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatName, setNewChatName] = useState("");
  const [chatError, setChatError] = useState("");
  const [creatingChat, setCreatingChat] = useState(false);

  async function handleCreateChat(e: React.FormEvent) {
    e.preventDefault();
    if (creatingChat || !newChatName.trim() || !family) return;
    setChatError("");
    setCreatingChat(true);
    try {
      const res = await apiFetch(`/families/${family.id}/chats`, {
        method: "POST",
        body: JSON.stringify({ name: newChatName.trim() }),
      });
      if (!res.ok) throw new Error("create_chat_failed");
      const chat: Chat = await res.json();
      setChats((p) => [...p, chat]);
      chooseChat(chat.id);
      setSection("chat");
      setNewChatName("");
      setShowNewChat(false);
    } catch {
      setChatError("Не удалось создать чат. Проверьте соединение и попробуйте ещё раз.");
    } finally {
      setCreatingChat(false);
    }
  }

  async function handleDeleteChat(chat: Chat) {
    if (!familyId) return;
    const ok = await confirm({
      title: "Удалить чат",
      description: `Вы уверены, что хотите удалить #${chat.name}?`,
      confirmLabel: "Удалить",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteChat(familyId, chat.id);
      setChats((prev) => prev.filter((c) => c.id !== chat.id));
      setActiveChatId((current) => (current === chat.id ? null : current));
    } catch (e) {
      console.error("deleteChat failed", e);
      void notify({ title: "Не удалось удалить чат", tone: "danger" });
    }
  }

  async function handleKick(userId: string) {
    if (!familyId) return;
    await kickMember(familyId, userId);
    await refreshFamily();
  }

  function openCreateFamily() {
    if (myFamilies.length >= FREE_FAMILY_LIMIT) {
      setShowSubscriptionModal(true);
      return;
    }
    setCreateFamilyError("");
    setNewFamilyName("");
    setShowCreateFamily(true);
  }

  function openRenameFamily(id: string, name: string) {
    setRenameTarget({ id, name });
    setRenameValue(name);
    setRenameError("");
  }

  async function submitRenameFamily(e: React.FormEvent) {
    e.preventDefault();
    if (renaming || !renameTarget) return;
    const next = renameValue.trim();
    if (!next || next === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setRenaming(true);
    setRenameError("");
    try {
      const updated = await renameFamily(renameTarget.id, next);
      setMyFamilies((prev) =>
        prev.map((f) =>
          f.family_id === renameTarget.id ? { ...f, family_name: updated.name } : f,
        ),
      );
      setFamily((prev) =>
        prev && prev.id === renameTarget.id ? { ...prev, name: updated.name } : prev,
      );
      setRenameTarget(null);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : "Не удалось переименовать");
    } finally {
      setRenaming(false);
    }
  }

  function openJoinFamily() {
    setJoinValue("");
    setJoinError("");
    setJoinOpen(true);
  }

  function extractInviteToken(input: string): string {
    const trimmed = input.trim();
    if (!trimmed) return "";
    try {
      const url = new URL(trimmed);
      const fromQuery = url.searchParams.get("token");
      if (fromQuery) return fromQuery;
    } catch {}
    return trimmed;
  }

  async function submitJoinFamily(e: React.FormEvent) {
    e.preventDefault();
    if (joining) return;
    const token = extractInviteToken(joinValue);
    if (!token) {
      setJoinError("Вставьте ссылку или код приглашения");
      return;
    }
    setJoining(true);
    setJoinError("");
    try {
      const { family_id } = await joinFamilyByToken(token);
      setJoinOpen(false);
      await switchFamily(family_id);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : "Не удалось вступить");
    } finally {
      setJoining(false);
    }
  }

  async function handleCreateFamily(e: React.FormEvent) {
    e.preventDefault();
    if (creatingFamily) return;
    if (!newFamilyName.trim()) {
      setCreateFamilyError("Введите название семьи");
      return;
    }

    setCreatingFamily(true);
    setCreateFamilyError("");
    try {
      const created = await createFamily(newFamilyName.trim());
      setShowCreateFamily(false);
      setNewFamilyName("");
      await loadApp(created.id);
    } catch (err: unknown) {
      if (isFamilyLimitError(err)) {
        setShowCreateFamily(false);
        setShowSubscriptionModal(true);
        return;
      }
      setCreateFamilyError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setCreatingFamily(false);
    }
  }

  if (loadError && !loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="glass-page-card glossy p-8 w-full max-w-md text-center">
          <AlertTriangle className="w-10 h-10 text-[color:var(--danger-fg)] mx-auto mb-3" strokeWidth={1.9} />
          <h1 role="alert" className="font-display text-2xl text-ink-900">
            {loadError.choices ? "Выберите семью" : "Не удалось открыть приложение"}
          </h1>
          <p className="text-sm text-ink-500 mt-2 font-body">{loadError.message}</p>
          <div className="mt-5 flex flex-wrap gap-2 justify-center">
            {loadError.choices ? loadError.choices.map(item => (
              <button
                key={item.family_id}
                type="button"
                className="ui-btn ui-btn-primary w-full"
                onClick={() => void switchFamily(item.family_id)}
              >
                {item.family_name}
              </button>
            )) : (
              <button
                type="button"
                className="ui-btn ui-btn-primary"
                onClick={() => void loadApp(loadError.retryFamilyId)}
              >
                <RefreshCw className="w-4 h-4" strokeWidth={2.1} />
                Повторить
              </button>
            )}
            <button type="button" className="ui-btn ui-btn-subtle" onClick={handleOpenLogin}>
              Ко входу
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !me || !family) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div role="status" className="font-display text-2xl text-ink-300">
          Загружаем Lentik…
        </div>
      </div>
    );
  }

  const initialMode = me.ui_mode ?? "simple";

  return (
    <UserModeProvider initialMode={initialMode}>
    <PermissionsProvider familyId={family?.id ?? null}>
    <FamilyContextMenuRoot isDeveloper={!!me.is_developer}>
    <AppLayout
      me={me}
      family={family}
      myFamilies={myFamilies}
      isOwner={isOwner}
      section={section}
      onSection={setSection}
      onFamilySwitch={(nextFamilyId) => {
        void switchFamily(nextFamilyId);
      }}
      onCreateFamily={openCreateFamily}
      onJoinFamily={openJoinFamily}
      onRenameFamily={openRenameFamily}
      onOpenFamilySettings={() => setFamilySettingsOpen(true)}
      onLogout={handleLogout}
      onMeUpdate={(m) => setMe(m)}
      onPresenceUpdate={handlePresenceUpdate}
      onFamilyDeleted={handleFamilyDeleted}
      onShoppingRefresh={refreshShopping}
      onChatOpen={(chatId) => {
        setSection("chat");
        chooseChat(chatId);
      }}
    >
      {section === "chat" && (
        <div className="chat-viewport h-full min-h-0">
        <div className="chat-workspace h-full min-h-0 flex"
          data-list={showChats || !activeChat}>
          <button type="button" className="chat-list-toggle ui-btn ui-btn-subtle"
            aria-expanded={showChats || !activeChat}
            disabled={!activeChat}
            onClick={() => setShowChats(value => !value)}>
            {showChats && activeChat ? "Вернуться в чат" : "Все чаты"}
          </button>
          <aside
            className="relative flex flex-col min-h-0 md:shrink-0 border-b md:border-b-0 md:border-r p-3 md:p-4"
            style={{
              borderColor: "var(--border-warm-dim)",
              background: "var(--bg-surface-subtle)",
              ["--lentik-sidebar-w" as never]: `${chatSidebarResize.width}px`,
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl">Беседы</h2>

              {isOwner && (
                <button
                  type="button"
                  className="ui-btn ui-btn-subtle !px-2.5 !py-1.5 inline-flex items-center gap-1.5"
                  onClick={() => { setChatError(""); setShowNewChat(true); }}
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={2.2} />
                  Создать чат
                </button>
              )}
            </div>

            <div className="mt-3 md:mt-4 space-y-1.5 flex-1 min-h-0 overflow-y-auto sidebar-scroll pr-1">
              {chats.length === 0 ? (
                <div
                  className="rounded-2xl border p-4 text-sm text-ink-400 font-body"
                  style={{ borderColor: "var(--border-glass)", background: "var(--bg-surface)" }}
                >
                  <p>Чатов пока нет</p>
                  {isOwner && (
                    <button
                      type="button"
                      className="ui-btn ui-btn-subtle mt-3"
                      onClick={() => { setChatError(""); setShowNewChat(true); }}
                    >
                      Создать чат
                    </button>
                  )}
                </div>
              ) : (
                chats.map((chat) => {
                  const active = chat.id === activeChatId;
                  const subtitle = chat.description?.trim() || "Семейная беседа";
                  return (
                    <div
                      key={chat.id}
                      onContextMenu={(e) => {
                        const entries: ContextMenuEntry[] = [
                          { label: "Открыть", icon: MessageCircle, onClick: () => chooseChat(chat.id) },
                        ];
                        if (isOwner) {
                          entries.push({
                            label: "Настройки чата",
                            icon: SettingsIcon,
                            onClick: () => setChatSettingsTarget(chat),
                          });
                        }
                        if (me.is_developer) {
                          entries.push({
                            label: "Копировать ID",
                            icon: HashIcon,
                            onClick: () => void navigator.clipboard?.writeText(chat.id),
                          });
                        }
                        if (isOwner) {
                          entries.push({ type: "separator" });
                          entries.push({
                            label: "Удалить чат",
                            icon: TrashIcon2,
                            danger: true,
                            onClick: () => void handleDeleteChat(chat),
                          });
                        }
                        openContextMenu(e, entries);
                      }}
                      className={`group relative w-full text-left rounded-xl border px-3 py-2.5 transition cursor-pointer ${
                        isOwner ? "pr-[108px]" : ""
                      } ${active ? "shadow-sm" : "hover:translate-y-[-1px]"}`}
                      style={{
                        borderColor: active ? "var(--accent-border)" : "var(--border-glass)",
                        background: active ? "var(--accent-soft)" : "var(--bg-surface)",
                      }}
                    >
                      <button type="button" className={`absolute inset-y-0 left-0 rounded-xl ${isOwner ? "right-[104px]" : "right-0"}`}
                        aria-label={`Открыть чат «${chat.name}»`}
                        aria-current={active ? "page" : undefined}
                        onClick={() => chooseChat(chat.id)} />
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-base font-semibold text-ink-800 break-words min-w-0 flex-1">{chat.name}</p>
                        {chat.is_18plus && (
                          <span
                            className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold border border-[color:var(--danger-border)] bg-[var(--danger-bg-soft)] text-[color:var(--danger-fg-bold)]"
                            title="Только для 18+"
                          >
                            18+
                          </span>
                        )}
                        {!!chat.slow_mode_seconds && chat.slow_mode_seconds > 0 && (
                          <Timer
                            className="w-3.5 h-3.5 text-[color:var(--warning-fg-bold)] shrink-0"
                            strokeWidth={2.4}
                            aria-label="Включён медленный режим"
                          />
                        )}
                      </div>
                      <p className="text-sm text-ink-400 font-body mt-1 line-clamp-2">
                        {subtitle}
                      </p>

                      <ExpertIdRow
                        value={chat.id}
                        label={`чат # ${chat.name}`}
                        onClick={(e) => e.stopPropagation()}
                      />

                      {isOwner && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setChatSettingsTarget(chat);
                            }}
                            className="absolute top-2 right-[56px] w-[44px] h-[44px] rounded-lg grid place-items-center text-ink-400 hover:text-ink-700 hover:bg-white/70 transition"
                            title="Настройки чата"
                            aria-label="Настройки чата"
                            data-testid={`chat-settings-${chat.id}`}
                          >
                            <Pencil className="w-3.5 h-3.5" strokeWidth={2.2} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDeleteChat(chat);
                            }}
                            className="absolute top-2 right-2 w-[44px] h-[44px] rounded-lg grid place-items-center text-ink-400 hover:text-[color:var(--danger-fg-bold)] hover:bg-[var(--danger-bg-soft)] transition"
                            title="Удалить чат"
                            aria-label="Удалить чат"
                            data-testid={`chat-delete-${chat.id}`}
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
              {...chatSidebarResize.handleProps}
              className={`hidden md:block absolute top-0 right-0 h-full w-1.5 z-10 transition ${
                chatSidebarResize.ctrlReady || chatSidebarResize.dragging
                  ? "cursor-col-resize bg-warm-400/55"
                  : "cursor-default hover:bg-white/0"
              }`}
              aria-label="Изменить ширину сайдбара (Ctrl + перетащить)"
            />
          </aside>

          <section className="flex-1 min-h-0 min-w-0">
            {activeChat ? (
              <ChatView
                key={`${me.id}:${familyId}:${activeChat.id}`}
                drafts={drafts.current}
                familyId={familyId}
                chat={activeChat}
                me={me}
                family={family}
                onLeave={() => setActiveChatId(null)}
              />
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 gap-4">
                <div className="chat-empty-badge">
                  <MessageCircle className="w-6 h-6 text-ink-500" strokeWidth={2.1} />
                </div>
                <div>
                  <p className="text-ink-900 font-semibold font-display text-lg">
                    Выберите чат
                  </p>
                  <p className="text-ink-400 text-sm font-body mt-1">
                    {isOwner
                      ? "Или создайте новый чат кнопкой «Создать чат»"
                      : "Чаты появятся здесь"}
                  </p>
                </div>
              </div>
            )}
          </section>
        </div>
        </div>
      )}

      {section === "gallery" && (
        <GalleryView key={familyId} familyId={familyId} meId={me.id} />
      )}
      {section === "files" && (
        <FilesView key={familyId} familyId={familyId} meId={me.id} />
      )}
      {section === "calendar" && (
        <CalendarView key={familyId}
          familyId={familyId}
          meId={me.id}
          members={family.members ?? []}
        />
      )}
      {section === "channels" && (
        <ChannelsView key={familyId}
          members={family.members}
          familyId={familyId}
          isOwner={isOwner}
          meBirthday={me.birthday}
        />
      )}
      {section === "notes" && (
        <NotesView key={familyId} familyId={familyId} meId={me.id} />
      )}
      {section === "budget" && (
        <BudgetView key={familyId}
          familyId={familyId}
          meId={me.id}
          members={family.members ?? []}
        />
      )}
      {section === "wishlists" && (
        <WishlistsView key={familyId} familyId={familyId} meId={me.id} members={family.members}
          shoppingRevision={shoppingRevision} />
      )}
      {section === "reminders" && (
        <RemindersView key={familyId} familyId={familyId} meId={me.id} />
      )}
      {section === "achievements" && (
        <AchievementsView key={familyId} familyId={familyId} />
      )}
      {section === "members" && (
        <MembersList key={familyId} family={family} me={me} onKick={handleKick} onRefresh={refreshFamily} />
      )}
      {section === "time-capsules" && (
        <TimeCapsulesView key={familyId} familyId={familyId} meId={me.id} />
      )}
      {section === "tree" && (
        <FamilyTreeView key={familyId} familyId={familyId} family={family} meId={me.id} />
      )}
      {section === "bots" && <BotsView key={familyId} familyId={familyId} />}

      {logoutState && (
        <Modal title="Выход из аккаунта" busy={logoutState === "pending"} onClose={cancelLogout}>
          {logoutState === "pending" ? <p role="status">Завершаем сеанс…</p> : (
            <>
              <p role="alert">Не удалось подтвердить выход. Сеанс может оставаться активным. Проверьте подключение и повторите попытку.</p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button className="ui-btn ui-btn-subtle" onClick={cancelLogout}>Остаться</button>
                <button className="ui-btn ui-btn-primary" onClick={handleLogout}>Повторить</button>
              </div>
            </>
          )}
        </Modal>
      )}

      {/* Создание чата */}
      {showNewChat && (
        <Modal title="Создать чат" size="sm" busy={creatingChat} onClose={() => setShowNewChat(false)}>
          <form
            onSubmit={(e) => void handleCreateChat(e)}
            className="space-y-4"
          >
            <input
              className="input-field"
              aria-label="Название чата"
              readOnly={creatingChat}
              value={newChatName}
              onChange={(e) => setNewChatName(e.target.value)}
              placeholder="Название чата"
              data-autofocus
              maxLength={32}
              data-testid="new-chat-name-input"
            />

            {chatError && <p role="alert" className="text-sm text-[color:var(--danger-fg-strong)]">{chatError}</p>}
            <div className="flex flex-wrap gap-2 justify-end pt-1">
              <button
                type="button"
                className="ui-btn ui-btn-subtle"
                onClick={() => {
                  setShowNewChat(false);
                  setNewChatName("");
                }}
                disabled={creatingChat}
              >
                Отмена
              </button>
              <button
                type="submit"
                className="ui-btn ui-btn-primary"
                disabled={creatingChat || !newChatName.trim()}
                data-testid="create-chat-submit"
              >
                {creatingChat ? "Создание…" : "Создать"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Create family modal */}
      {showCreateFamily && (
        <Modal title="Создать семью" size="sm" busy={creatingFamily} onClose={() => setShowCreateFamily(false)}>
          <p className="mb-4 text-ink-600">Семей на бесплатном плане — {myFamilies.length} из {FREE_FAMILY_LIMIT}</p>
          <form onSubmit={(e) => void handleCreateFamily(e)} className="space-y-4">
            <input
              className="input-field"
              aria-label="Название семьи"
              readOnly={creatingFamily}
              value={newFamilyName}
              onChange={(e) => setNewFamilyName(e.target.value)}
              placeholder="Например, Дом у озера"
              data-autofocus
              maxLength={32}
            />

            {createFamilyError && (
              <p role="alert" className="text-sm text-[color:var(--danger-fg-strong)] font-body">{createFamilyError}</p>
            )}

            <div className="flex flex-wrap gap-2 justify-end pt-1">
              <button
                type="button"
                className="ui-btn ui-btn-subtle"
                onClick={() => setShowCreateFamily(false)}
                disabled={creatingFamily}
              >
                Отмена
              </button>
              <button
                type="submit"
                className="ui-btn ui-btn-primary"
                disabled={creatingFamily || !newFamilyName.trim()}
              >
                {creatingFamily ? "Создание…" : "Создать"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <SubscriptionModal
        open={showSubscriptionModal}
        onClose={() => setShowSubscriptionModal(false)}
      />

      {chatSettingsTarget && (
        <ChatSettingsModal
          open={!!chatSettingsTarget}
          kind="chat"
          familyId={familyId}
          target={chatSettingsTarget}
          canEdit={isOwner}
          onClose={() => setChatSettingsTarget(null)}
          onUpdated={(updated) => {
            setChats((prev) => prev.map((c) => (c.id === updated.id ? (updated as Chat) : c)));
          }}
        />
      )}

      {renameTarget && (
        <Modal title="Переименовать семью" size="sm" busy={renaming} onClose={() => setRenameTarget(null)}>
          <form onSubmit={(e) => void submitRenameFamily(e)} className="space-y-4">
            <input
              className="input-field"
              aria-label="Новое название"
              readOnly={renaming}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="Новое название"
              data-autofocus
              maxLength={32}
            />
            {renameError && (
              <p role="alert" className="text-sm text-[color:var(--danger-fg-strong)] font-body">{renameError}</p>
            )}
            <div className="flex flex-wrap gap-2 justify-end pt-1">
              <button
                type="button"
                className="ui-btn ui-btn-subtle"
                onClick={() => setRenameTarget(null)}
                disabled={renaming}
              >
                Отмена
              </button>
              <button
                type="submit"
                className="ui-btn ui-btn-primary"
                disabled={renaming || !renameValue.trim()}
              >
                {renaming ? "Сохранение…" : "Сохранить"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {joinOpen && (
        <Modal title="Вступить в семью" size="sm" busy={joining} onClose={() => setJoinOpen(false)}>
          <form onSubmit={(e) => void submitJoinFamily(e)} className="space-y-4">
            <input
              className="input-field"
              aria-label="Ссылка или код приглашения"
              readOnly={joining}
              value={joinValue}
              onChange={(e) => setJoinValue(e.target.value)}
              placeholder="Ссылка или код приглашения"
              data-autofocus
            />
            {joinError && (
              <p role="alert" className="text-sm text-[color:var(--danger-fg-strong)] font-body">{joinError}</p>
            )}
            <div className="flex flex-wrap gap-2 justify-end pt-1">
              <button
                type="button"
                className="ui-btn ui-btn-subtle"
                onClick={() => setJoinOpen(false)}
                disabled={joining}
              >
                Отмена
              </button>
              <button
                type="submit"
                className="ui-btn ui-btn-primary"
                disabled={joining || !joinValue.trim()}
              >
                {joining ? "Вступление…" : "Вступить"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <FamilySettingsModal
        open={familySettingsOpen}
        family={family}
        me={me}
        isOwner={isOwner}
        chats={chats}
        onClose={() => setFamilySettingsOpen(false)}
        onRenamed={(updated) => {
          setMyFamilies((prev) =>
            prev.map((f) =>
              f.family_id === updated.id ? { ...f, family_name: updated.name } : f,
            ),
          );
          setFamily((prev) =>
            prev && prev.id === updated.id ? { ...prev, name: updated.name } : prev,
          );
        }}
        onLeft={() => {
          setFamilySettingsOpen(false);
          try { localStorage.removeItem("familyId"); } catch {}
          void loadApp();
        }}
        onDeleted={() => {
          resetActiveFamily();
        }}
      />
    </AppLayout>
    </FamilyContextMenuRoot>
    </PermissionsProvider>
    </UserModeProvider>
  );
}
