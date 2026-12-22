import {
  AlarmClock, Bot, CalendarDays, Files, Gift, Hourglass, Images, MessageCircle,
  Network, Rss, StickyNote, Trophy, Users, Wallet,
} from "lucide-react";

export const categories = [
  { id: "chat", label: "Чаты", mobile: "Чат", icon: MessageCircle },
  { id: "plans", label: "Планирование", mobile: "Планы", icon: CalendarDays },
  { id: "media", label: "Медиа", mobile: "Медиа", icon: Images },
  { id: "family", label: "Семья", mobile: "Семья", icon: Users },
] as const;

export type NavCategory = typeof categories[number]["id"];

// Порядок внутри категории одинаковый в боковом и нижнем меню.
export const sections = {
  chat: { category: "chat", icon: MessageCircle, label: "Чат", desc: "Общение семьи" },
  channels: { category: "chat", icon: Rss, label: "Каналы", desc: "Объявления семьи" },
  calendar: { category: "plans", icon: CalendarDays, label: "Календарь", desc: "События и дни рождения" },
  reminders: { category: "plans", icon: AlarmClock, label: "Напоминания", desc: "Дела и события семьи" },
  notes: { category: "plans", icon: StickyNote, label: "Заметки", desc: "Личные и семейные заметки" },
  budget: { category: "plans", icon: Wallet, label: "Бюджет", desc: "Семейные расходы" },
  wishlists: { category: "plans", icon: Gift, label: "Вишлисты и покупки", desc: "Подарки и общие списки покупок" },
  "time-capsules": { category: "plans", icon: Hourglass, label: "Капсулы времени", desc: "Послания в будущее" },
  gallery: { category: "media", icon: Images, label: "Галерея", desc: "Фото и видео" },
  files: { category: "media", icon: Files, label: "Файлы", desc: "Семейные файлы" },
  members: { category: "family", icon: Users, label: "Участники", desc: "Члены семьи" },
  tree: { category: "family", icon: Network, label: "Древо", desc: "Семейное древо" },
  bots: { category: "family", icon: Bot, label: "Боты", desc: "Свои боты и токены" },
  achievements: { category: "family", icon: Trophy, label: "Достижения", desc: "Личный прогресс и награды семьи" },
} as const satisfies Record<string, { category: NavCategory; icon: typeof Users; label: string; desc: string }>;

export type AppSection = keyof typeof sections;

export function isSection(value: string): value is AppSection {
  return Object.prototype.hasOwnProperty.call(sections, value);
}

export const navigation = categories.map(category => ({
  ...category,
  sections: Object.keys(sections).filter(isSection)
    .filter(id => sections[id].category === category.id)
    .map(id => ({ id, label: id === "chat" ? "Чаты" : sections[id].label })),
}));
