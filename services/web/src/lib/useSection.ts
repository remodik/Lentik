"use client";

import { useEffect, useState } from "react";
import type { AppSection } from "@/components/AppLayout";

const sections = new Set<AppSection>([
  "chat", "channels", "gallery", "files", "calendar", "notes", "budget",
  "reminders", "time-capsules", "members", "tree", "bots", "achievements", "wishlists",
]);

function readSection(): AppSection {
  let value = location.hash.slice(1).split("/")[0];
  if (!value) {
    try { value = localStorage.getItem("lentik_section") || ""; } catch {}
  }
  return sections.has(value as AppSection) ? value as AppSection : "chat";
}

// Разделы лежат внутри статического /app. Фрагмент работает и после перезагрузки.
export function useSection() {
  const [section, setCurrent] = useState<AppSection>("chat");

  useEffect(() => {
    function restore() {
      const current = readSection();
      if (!location.hash) history.replaceState(null, "", "#" + current);
      setCurrent(current);
    }
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  useEffect(() => {
    if (!location.hash.startsWith("#" + section)) return;
    try { localStorage.setItem("lentik_section", section); } catch {}
  }, [section]);

  function navigate(next: AppSection, replace = false) {
    if (location.hash !== "#" + next) {
      if (replace) history.replaceState(null, "", "#" + next);
      else history.pushState(null, "", "#" + next);
    }
    setCurrent(next);
  }
  return [section, navigate] as const;
}
