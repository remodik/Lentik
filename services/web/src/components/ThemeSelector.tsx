"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { THEMES, useTheme } from "@/components/ThemeProvider";

export function ThemeSelector() {
  const { theme, setTheme } = useTheme();
  const [large, setLarge] = useState(() => typeof document !== "undefined" &&
    document.documentElement.hasAttribute("data-large-text"));

  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-xl text-ink-900 leading-tight">Оформление</h2>
        <p className="text-sm text-ink-400 font-body mt-1">Выберите тему интерфейса приложения</p>
      </div>

      <label className="flex items-center gap-3 min-h-12 cursor-pointer">
        <input type="checkbox" className="h-6 w-6" checked={large} onChange={(event) => {
          const enabled = event.target.checked;
          setLarge(enabled);
          document.documentElement.toggleAttribute("data-large-text", enabled);
          try { localStorage.setItem("lentik-large-text", String(enabled)); } catch {}
        }} />
        Крупный текст
      </label>
      <div className="theme-grid" role="group" aria-label="Тема интерфейса">
        {THEMES.map((item) => {
          const active = item.id === theme;

          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => setTheme(item.id)}
              className={`theme-option ${active ? "active" : ""}`}
              title={item.label}
            >
              <span className="theme-option-preview" style={{ backgroundColor: item.preview }} aria-hidden />
              <span className="theme-option-label">{item.label}</span>
              {active && (
                <span className="theme-option-check" aria-hidden>
                  <Check className="w-3.5 h-3.5" strokeWidth={2.7} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
