"use client";

import { useState } from "react";
import Modal from "@/components/Modal";
import type { LucideIcon } from "lucide-react";
import type { AppSection } from "@/components/AppLayout";

export type MobileNavSection = { id: AppSection; label: string };
export type MobileNavCategory = {
  id: string;
  label: string;
  icon: LucideIcon;
  sections: MobileNavSection[];
};

type Props = {
  section: AppSection;
  onSection: (s: AppSection) => void;
  categories: MobileNavCategory[];
};

export default function MobileBottomNav({ section, onSection, categories }: Props) {
  const [more, setMore] = useState(false);
  const activeCategory =
    categories.find((c) => c.sections.some((s) => s.id === section)) ?? categories[0];
  const subSections = activeCategory?.sections ?? [];

  const visible = subSections.length > 3
    ? subSections.filter(s => s.id === "calendar" || s.id === "reminders")
    : subSections;
  const extra = subSections.filter(s => !visible.includes(s));
  const inExtra = extra.some(s => s.id === section);

  return (
    <div className="mobile-nav-wrap">
      {subSections.length > 1 && (
        <nav className="mobile-subnav" aria-label={`Разделы: ${activeCategory.label}`}>
          {visible.map(s => (
            <button type="button" key={s.id}
              aria-current={section === s.id ? "page" : undefined}
              className={`mobile-subnav-pill ${section === s.id ? "active" : ""}`}
              onClick={() => onSection(s.id)}
              data-testid={`mobile-subnav-${s.id}`}>
              {s.label}
            </button>
          ))}
          {extra.length > 0 && (
            <button type="button" aria-haspopup="dialog"
              className={`mobile-subnav-pill ${inExtra ? "active" : ""}`}
              onClick={() => setMore(true)}>Ещё</button>
          )}
        </nav>
      )}
      {more && (
        <Modal title="Другие планы" onClose={() => setMore(false)}>
          <div className="grid gap-3">
            {extra.map(s => (
              <button type="button" key={s.id} data-testid={`mobile-subnav-${s.id}`}
                aria-current={section === s.id ? "page" : undefined}
                className={`ui-btn ${section === s.id ? "ui-btn-primary" : "ui-btn-subtle"}`}
                onClick={() => { setMore(false); onSection(s.id); }}>{s.label}</button>
            ))}
          </div>
        </Modal>
      )}

      <nav className="mobile-bottom-nav" aria-label="Навигация приложения">
        {categories.map((cat) => {
          const Icon = cat.icon;
          const isActive = activeCategory?.id === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                // Переключение на категорию ведёт на её первый раздел; если уже
                // в этой категории — ничего не делаем (раздел выбирается выше).
                const first = cat.sections[0];
                if (!isActive && first) onSection(first.id);
              }}
              className={`mobile-nav-tab ${isActive ? "active" : ""}`}
              data-testid={`mobile-nav-${cat.id}`}
              aria-current={isActive ? "page" : undefined}
            >
              <span className="mobile-nav-icon-wrap" aria-hidden>
                <Icon style={{ width: 26, height: 26 }} strokeWidth={isActive ? 2.4 : 2} />
              </span>
              <span className="mobile-nav-label">{cat.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
