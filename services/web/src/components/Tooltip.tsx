"use client";

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useExit } from "@/lib/useExit";
import { createPortal } from "react-dom";

interface TooltipProps {
  /** Текст подсказки */
  content: string;
  children: React.ReactElement;
  /** Положение относительно триггера */
  placement?: "top" | "bottom";
  /** Дополнительный класс на обёртку */
  className?: string;
}


export default function Tooltip({ content, children, placement = "top", className }: TooltipProps) {
  const trigger = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const text = useExit(open ? content : null, bubble);

  useLayoutEffect(() => {
    if (!open || !trigger.current || !bubble.current) return;
    const rect = trigger.current.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height, style } = bubble.current;
    const above = rect.top;
    const below = window.innerHeight - rect.bottom;
    const preferTop = placement === "top" ? above >= height : below < height;
    const top = preferTop ? rect.top - height : rect.bottom;
    const left = rect.left + (rect.width - width) / 2;
    style.top = `${Math.max(0, Math.min(top, window.innerHeight - height))}px`;
    style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
  }, [open, placement, content]);

  useEffect(() => {
    if (!open) return;
    const hide = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [open]);

  const child = children as React.ReactElement<React.AriaAttributes>;
  const label = child.props["aria-label"];
  const description = child.props["aria-describedby"];
  return (
    <span
      ref={trigger}
      className={`inline-block align-middle ${className ?? ""}`}
      onPointerEnter={e => { if (e.pointerType === "mouse") setOpen(true); }}
      onPointerLeave={() => setOpen(false)}
      onFocus={e => { if (e.target.matches(":focus-visible")) setOpen(true); }}
      onBlur={() => setOpen(false)}
      onClick={() => setOpen(false)}
    >
      {React.cloneElement(child, {
        "aria-label": label ?? content,
        "aria-describedby": open && label && label !== content
          ? [description, id].filter(Boolean).join(" ") : description,
      })}
      {/* Внутренний отступ соединяет подсказку с кнопкой для наведения мышью. */}
      {text && createPortal(
        <span
          ref={bubble}
          role="tooltip"
          id={id}
          inert={!open}
          className={`lentik-popover ${open ? "" : "is-closing"} fixed z-[10000] w-max max-w-[min(20rem,calc(100vw-1rem))] py-2`}
        >
          <span className="block rounded-[var(--radius-sm)] shadow-[var(--shadow-float)] bg-[var(--text-primary)] text-[color:var(--bg-page)] font-body text-sm leading-snug px-3 py-1.5 [overflow-wrap:anywhere]">
            {text}
          </span>
        </span>,
        document.body,
      )}
    </span>
  );
}
