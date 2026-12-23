"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import Tooltip from "@/components/Tooltip";
import {
  CalendarDays,
  ChevronDown,
  Hourglass,
  House,
  HousePlus,
  Link2,
  Pencil,
  Settings,
  Info,
  LayoutGrid,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import { type Chat, type Channel, type Family, type Me, type MyFamily } from "@/lib/api";
import { useUserMode } from "@/lib/useUserMode";
import ProfileMenu from "@/components/ProfileMenu";
import { CallProvider, MinimizedCall } from "./CallProvider";
import NotificationBell from "@/components/NotificationBell";
import NotificationCenter from "@/components/NotificationCenter";
import MobileBottomNav from "@/components/MobileBottomNav";
import MobileProfileSheet from "@/components/MobileProfileSheet";
import {
  useNotifications,
  type Notification,
  type PresenceUpdateEvent,
} from "@/components/NotificationSystem";

import { navigation, sections, type AppSection, type NavCategory } from "@/lib/sections";
export type { AppSection } from "@/lib/sections";

type Props = {
  me: Me;
  family: Family;
  myFamilies: MyFamily[];
  isOwner: boolean;
  section: AppSection;
  onSection: (s: AppSection, replace?: boolean) => void;
  onFamilySwitch: (familyId: string) => void;
  onCreateFamily: () => void;
  onJoinFamily?: () => void;
  onRenameFamily?: (familyId: string, currentName: string) => void;
  onOpenFamilySettings?: () => void;
  onLogout: () => void;
  onMeUpdate: (m: Me) => void;
  onChatOpen?: (chatId: string) => void;
  onPresenceUpdate?: (event: PresenceUpdateEvent) => void;
  onFamilyDeleted?: (familyId: string) => void;
  onShoppingRefresh?: () => void;
  chats: Chat[];
  activeChatId: string | null;
  channels: Channel[];
  selectedChannelId: string | null;
  onChatSelect: (id: string) => void;
  onChannelSelect: (id: string) => void;
  onCreateChat?: () => void;
  children: React.ReactNode;
};

const TOAST_ICONS: Record<Notification["type"], LucideIcon> = {
  mention: MessageCircle,
  member_joined: UserPlus,
  member_kicked: UserMinus,
  calendar_event: CalendarDays,
  capsule_opened: Hourglass,
  info: Info,
};

export default function AppLayout({
  me,
  family,
  myFamilies,
  isOwner,
  section,
  onSection,
  onFamilySwitch,
  onCreateFamily,
  onJoinFamily,
  onRenameFamily,
  onOpenFamilySettings,
  onLogout,
  onMeUpdate,
  onChatOpen,
  onPresenceUpdate,
  onFamilyDeleted,
  onShoppingRefresh,
  chats,
  activeChatId,
  channels,
  selectedChannelId,
  onChatSelect,
  onChannelSelect,
  onCreateChat,
  children,
}: Props) {
  const {
    wsRef, callHandler,
    toasts,
    unread,
    allNotifications,
    dismiss,
    clearUnread,
    clearAll,
    countsByType,
  } = useNotifications(family.id, me.username, {
    onPresenceUpdate,
    onFamilyDeleted,
    onShoppingRefresh,
  });

  const { isAdvanced } = useUserMode();
  const visibleCategories = isAdvanced ? navigation : navigation.map(cat => ({
    ...cat, sections: cat.sections.filter(item => item.id !== "bots"),
  }));
  const mobileCategories = visibleCategories.map(cat => ({ ...cat, label: cat.mobile }));
  useEffect(() => {
    if (!isAdvanced && section === "bots") onSection("members", true);
  }, [isAdvanced, section, onSection]);

  const [isCenterOpen, setCenterOpen] = useState(false);
  const [isFamilyMenuOpen, setFamilyMenuOpen] = useState(false);
  const [isMobileProfileOpen, setMobileProfileOpen] = useState(false);
  const [isSidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("lentik_sidebar_collapsed") === "1";
    } catch {
      return false;
    }
  });
  const familyMenuRef = useRef<HTMLDivElement>(null);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem("lentik_sidebar_collapsed", next ? "1" : "0"); } catch {}
      if (next) setFamilyMenuOpen(false);
      return next;
    });
  }, []);

  const meInitial = me.display_name?.[0]?.toUpperCase() ?? "?";

  const current = sections[section];
  const CurrentIcon = current.icon;

  const [expandedCategories, setExpandedCategories] = useState<Set<NavCategory>>(() => {
    try {
      const saved = localStorage.getItem("lentik_nav_expanded");
      return saved ? new Set(JSON.parse(saved)) : new Set(["chat"]);
    } catch {
      return new Set(["chat"]);
    }
  });

  const toggleCategory = useCallback((categoryId: NavCategory) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) {
        next.delete(categoryId);
      } else {
        next.add(categoryId);
      }
      try { localStorage.setItem("lentik_nav_expanded", JSON.stringify([...next])); } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    const category = sections[section].category;
    setExpandedCategories(prev => prev.has(category) ? prev : new Set([...prev, category]));
  }, [section]);

  useEffect(() => {
    if (!isFamilyMenuOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      if (!familyMenuRef.current?.contains(event.target as Node)) {
        setFamilyMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [isFamilyMenuOpen]);

  useEffect(() => {
    setFamilyMenuOpen(false);
  }, [family.id]);

  return (
    <CallProvider key={family.id} self={me.id} members={family.members ?? []} socket={wsRef} handler={callHandler}>
    <div className="app-layout" data-section={section}>
      <aside className={`app-sidebar glass-sidebar glossy ${isSidebarCollapsed ? "collapsed" : ""}`}>
        <div className="app-sidebar-inner" inert={isSidebarCollapsed ? true : undefined}>
          <div className="app-sidebar-brand" ref={familyMenuRef}>
            <div className="app-family-menu-anchor">
              <button
                type="button"
                className={`app-brand-mark app-brand-home-btn ${isFamilyMenuOpen ? "active" : ""}`}
                onClick={() => setFamilyMenuOpen((open) => !open)}
                aria-label="Открыть список семей"
                aria-haspopup="menu"
                aria-expanded={isFamilyMenuOpen}
              >
                <House className="w-[15px] h-[15px]" strokeWidth={2.2} />
              </button>

              {isFamilyMenuOpen && (
                <div className="app-family-menu glass-dropdown" role="menu" aria-label="Список семей">
                  <div className="app-family-menu-list">
                    {myFamilies.map((item) => {
                      const isActiveFamily = item.family_id === family.id;
                      const canRename = item.role === "owner" && onRenameFamily;
                      return (
                        <div
                          key={item.family_id}
                          className={`app-family-menu-item flex items-center gap-1.5 ${isActiveFamily ? "active" : ""}`}
                        >
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={isActiveFamily}
                            className="flex-1 min-w-0 text-left truncate"
                            onClick={() => {
                              setFamilyMenuOpen(false);
                              if (!isActiveFamily) onFamilySwitch(item.family_id);
                            }}
                            title={item.family_name}
                          >
                            {item.family_name}
                          </button>
                          {canRename && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFamilyMenuOpen(false);
                                onRenameFamily?.(item.family_id, item.family_name);
                              }}
                              className="w-6 h-6 shrink-0 rounded-md grid place-items-center text-ink-400 hover:text-ink-700 hover:bg-white/60 transition"
                              aria-label={`Переименовать семью «${item.family_name}»`}
                              title="Переименовать"
                            >
                              <Pencil className="w-3 h-3" strokeWidth={2.3} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="app-family-menu-footer flex flex-col gap-1">
                    <button
                      type="button"
                      className="app-family-create"
                      onClick={() => {
                        setFamilyMenuOpen(false);
                        onCreateFamily();
                      }}
                    >
                      <HousePlus className="w-[14px] h-[14px]" strokeWidth={2.2} />
                      <span>Создать семью</span>
                    </button>
                    {onJoinFamily && (
                      <button
                        type="button"
                        className="app-family-create"
                        onClick={() => {
                          setFamilyMenuOpen(false);
                          onJoinFamily();
                        }}
                      >
                        <Link2 className="w-[14px] h-[14px]" strokeWidth={2.2} />
                        <span>Вступить по приглашению</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <button
                type="button"
                className="app-family-title-row min-w-0 w-full"
                onClick={() => setFamilyMenuOpen((open) => !open)}
                aria-label="Открыть список семей"
                aria-expanded={isFamilyMenuOpen}
              >
                <span className="font-display text-[1.06rem] text-ink-900 leading-tight tracking-tight md:truncate">
                  {family.name}
                </span>
                <ChevronDown
                  className={`app-family-chevron ${isFamilyMenuOpen ? "open" : ""}`}
                  strokeWidth={2.3}
                  aria-hidden
                />
              </button>
              <div className="flex items-center gap-1.5 mt-0.5">
                <p className="text-sm text-ink-400 font-body truncate flex-1">
                  Семейное пространство
                </p>
                {onOpenFamilySettings && (
                  <Tooltip content="Настройки семьи">
                  <button
                    type="button"
                    onClick={onOpenFamilySettings}
                    className="w-7 h-7 rounded-md grid place-items-center text-ink-400 hover:text-ink-900 hover:bg-white/60 transition shrink-0"
                    aria-label="Настройки семьи"
                    data-testid="family-settings-btn"
                  >
                    <Settings className="w-3.5 h-3.5" strokeWidth={2.2} />
                  </button>
                </Tooltip>
                )}
              </div>
            </div>
          </div>

          <div className="mx-4 mb-3">
            <hr className="divider-warm" />
          </div>

          <nav className="app-sidebar-nav sidebar-scroll" aria-label="Навигация">
            {visibleCategories.map((category) => {
              const isExpanded = expandedCategories.has(category.id);
              const Icon = category.icon;
              return (
                <div key={category.id} className="nav-accordion-group">
                  <button
                    type="button"
                    className="nav-accordion-header"
                    onClick={() => toggleCategory(category.id)}
                    aria-expanded={isExpanded}
                  >
                    <Icon className="w-[14px] h-[14px] shrink-0" strokeWidth={2.2} />
                    <span>{category.label}</span>
                    <ChevronDown
                      className={`nav-accordion-chevron ${isExpanded ? "open" : ""}`}
                      strokeWidth={2.3}
                      aria-hidden
                    />
                  </button>

                  <div inert={!isExpanded} className={`nav-accordion-items ${isExpanded ? "expanded" : ""}`}>
                    {category.sections.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        className={`nav-item ${section === item.id ? "active" : ""}`}
                        onClick={() => { if (section !== item.id) onSection(item.id); }}
                        aria-current={section === item.id ? "page" : undefined}
                      >
                        <span className="truncate">{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </nav>

          <div className="app-family-card-wrap">
            <div className="app-family-card glass-card glossy">
              <div className="flex -space-x-2">
                {(family.members ?? []).slice(0, 5).map((m) => (
                  <div
                    key={m.username}
                    className="app-mini-avatar"
                    title={m.display_name}
                    aria-label={m.display_name}
                  >
                    {m.avatar_url ? (
                      <img
                        src={m.avatar_url}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      (m.display_name?.[0] ?? "?")
                    )}
                  </div>
                ))}
              </div>

              <span className="text-sm text-ink-400 font-body whitespace-nowrap">
                {family.members?.length ?? 0} участников
              </span>
            </div>
          </div>

          <ProfileMenu
            me={me}
            isOwner={isOwner}
            onLogout={onLogout}
            onUpdate={onMeUpdate}
          />
        </div>
      </aside>

      <div className="app-column flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        <header className="app-topbar glass-topbar glossy">
          <div className="flex items-center gap-3 min-w-0">
            <Tooltip className="hidden md:block" content={isSidebarCollapsed ? "Развернуть панель" : "Свернуть панель"}>
              <button
                type="button"
                onClick={toggleSidebar}
                className="ui-btn ui-btn-icon shrink-0"
                aria-label={isSidebarCollapsed ? "Развернуть боковую панель" : "Свернуть боковую панель"}
                aria-pressed={isSidebarCollapsed}
              >
                {isSidebarCollapsed ? (
                  <PanelLeftOpen className="w-[15px] h-[15px]" strokeWidth={2.2} aria-hidden />
                ) : (
                  <PanelLeftClose className="w-[15px] h-[15px]" strokeWidth={2.2} aria-hidden />
                )}
              </button>
            </Tooltip>
            <div aria-hidden="true" className="glass-icon glossy w-[40px] h-[40px] rounded-[var(--radius-lg)] flex items-center justify-center shrink-0 max-[360px]:hidden">
              <CurrentIcon className="w-[19px] h-[19px] text-ink-700" strokeWidth={2.2} />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-[1.12rem] text-ink-900 leading-tight tracking-tight md:truncate">
                {current.label}
              </h1>
              <p className="text-sm text-ink-500 font-body mt-0.5 hidden truncate sm:block max-w-[55vw]">
                {current.desc}
              </p>
            </div>
          </div>

          <div className="app-topbar-actions shrink-0">
            <button
              onClick={() => setMobileProfileOpen(true)}
              className="md:hidden w-11 h-11 rounded-full overflow-hidden grid place-items-center shrink-0 border border-[color:var(--border-glass-strong)] bg-gradient-to-br from-warm-300 via-warm-400 to-warm-500 text-white font-display text-sm"
              type="button"
              aria-label="Профиль и семьи"
              title="Профиль и семьи"
            >
              {me.avatar_url ? (
                <img src={me.avatar_url} alt="" className="w-full h-full object-cover" />
              ) : (
                meInitial
              )}
            </button>

            <button
              onClick={() => setCenterOpen(true)}
              className="ui-btn ui-btn-icon"
              type="button"
              aria-label="Открыть центр уведомлений"
              title="Центр уведомлений"
            >
              <LayoutGrid className="w-[14px] h-[14px]" aria-hidden />
            </button>

            <NotificationBell
              unread={unread}
              notifications={allNotifications}
              onClear={clearUnread}
              onDismiss={dismiss}
              onChatOpen={onChatOpen}
              onOpenCenter={() => setCenterOpen(true)}
            />
          </div>
        </header>

        <MinimizedCall />
        <main className="app-main">{children}</main>
      </div>

      <NotificationCenter
        open={isCenterOpen}
        notifications={allNotifications}
        unread={unread}
        countsByType={countsByType}
        onDismiss={dismiss}
        onClearUnread={clearUnread}
        onClearAll={clearAll}
        onClose={() => setCenterOpen(false)}
        onChatOpen={onChatOpen}
      />

      <MobileBottomNav section={section} onSection={onSection} categories={mobileCategories} />

      {isMobileProfileOpen && (
        <MobileProfileSheet
          me={me}
          activeFamilyId={family.id}
          myFamilies={myFamilies}
          onClose={() => setMobileProfileOpen(false)}
          onFamilySwitch={onFamilySwitch}
          onCreateFamily={onCreateFamily}
          onJoinFamily={onJoinFamily}
          onRenameFamily={onRenameFamily}
          onOpenFamilySettings={onOpenFamilySettings}
          onLogout={onLogout}
          onMeUpdate={onMeUpdate}
        />
      )}

      {toasts.length > 0 && (
        <div
          className="toast-wrap fixed bottom-5 right-5 z-[70] flex flex-col gap-2.5 items-end pointer-events-none"
          aria-live="polite"
          aria-relevant="additions"
        >
          {toasts.map((t) => (
            <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
          ))}
        </div>
      )}
    </div>
    </CallProvider>
  );
}

function ToastItem({
  toast,
  onDismiss,
}: {
  toast: Notification;
  onDismiss: (id: string) => void;
}) {
  const Icon = TOAST_ICONS[toast.type];

  return (
    <div className={`toast-glass glossy pointer-events-auto ${toast.type}`}>
      <div className="toast-glass-icon" aria-hidden>
        <Icon className="w-4 h-4 text-ink-600" strokeWidth={2.1} />
      </div>

      <div className="flex-1 min-w-0 pl-0.5">
        <p className="text-sm font-semibold text-ink-900 font-body leading-tight">
          {toast.title}
        </p>
        <p className="text-xs text-ink-500 font-body mt-0.5 line-clamp-2 leading-relaxed">
          {toast.body}
        </p>
      </div>

      <button
        onClick={() => onDismiss(toast.id)}
        className="toast-glass-close"
        aria-label="Закрыть"
      >
        <X className="w-[14px] h-[14px]" strokeWidth={2.4} />
      </button>
    </div>
  );
}
