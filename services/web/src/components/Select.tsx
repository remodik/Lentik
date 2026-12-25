"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useExit } from "@/lib/useExit";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export type SelectOption<T extends string = string> = {
  value: T;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
};

type SelectProps<T extends string = string> = {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  buttonClassName?: string;
  ariaLabel?: string;
  /** Render trigger label for the selected value. Falls back to option label. */
  renderTrigger?: (option: SelectOption<T> | null) => React.ReactNode;
  /** Optional id for accessibility / form labelling. */
  id?: string;
  /** Width preset for the popover relative to the trigger. */
  popoverMinWidth?: number;
};

type PopoverRect = { top: number; left: number; width: number; maxHeight: number; openUp: boolean };

export default function Select<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = "Выбрать…",
  disabled,
  className,
  buttonClassName,
  ariaLabel,
  renderTrigger,
  id,
  popoverMinWidth,
}: SelectProps<T>) {
  const uid = useId();
  const buttonId = id ?? uid;
  const listId = uid + "-options";
  const [expanded, setExpanded] = useState(false);
  const open = expanded && !disabled;
  const [highlighted, setHighlighted] = useState<T | null>(null);
  const [position, setPosition] = useState<PopoverRect | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rect = useExit(open ? position : null, listRef);

  const selected = options.find((opt) => opt.value === value) ?? null;
  const active = options.findIndex(opt => opt.value === (highlighted ?? value) && !opt.disabled);
  const activeIndex = active >= 0 ? active : options.findIndex(opt => !opt.disabled);
  const closePopover = useCallback(() => {
    setExpanded(false);
    setHighlighted(null);
  }, []);

  useEffect(() => {
    if (disabled) closePopover();
  }, [disabled, closePopover]);

  const positionPopover = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const desiredHeight = Math.min(320, options.length * 44 + 16);
    const spaceBelow = window.innerHeight - r.bottom;
    const openUp = spaceBelow < desiredHeight + 16 && r.top > spaceBelow;
    const width = Math.min(window.innerWidth - 16, Math.max(r.width, popoverMinWidth ?? 0));
    const left = Math.min(r.left, window.innerWidth - width - 8);
    setPosition({
      maxHeight: Math.max(0, Math.min(320, (openUp ? r.top : spaceBelow) - 12)),
      top: openUp ? r.top - 4 : r.bottom + 4,
      left: Math.max(8, left),
      width,
      openUp,
    });
  }, [options.length, popoverMinWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    positionPopover();
  }, [open, positionPopover]);

  useEffect(() => {
    if (!open) return;
    const onReposition = (event: Event) => {
      if (event.target !== window && listRef.current?.contains(event.target as Node)) return;
      positionPopover();
    };
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, positionPopover]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!buttonRef.current?.contains(target) && !listRef.current?.contains(target)) closePopover();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, closePopover]);

  useLayoutEffect(() => {
    if (!open || !rect) return;
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({
      block: "nearest", behavior: "instant",
    });
  }, [open, rect, activeIndex]);

  function moveActive(delta: number) {
    for (let i = 1; i <= options.length; i++) {
      const next = options[(activeIndex + delta * i + options.length) % options.length];
      if (!next.disabled) {
        setHighlighted(next.value);
        return;
      }
    }
  }

  function commit(option: SelectOption<T>) {
    if (!open || option.disabled) return;
    closePopover();
    buttonRef.current?.focus({ preventScroll: true });
    onChange(option.value);
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setExpanded(true);
      }
      return;
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      closePopover();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      setHighlighted(options.find(o => !o.disabled)?.value ?? null);
    } else if (e.key === "End") {
      e.preventDefault();
      for (let i = options.length - 1; i >= 0; i--) {
        if (!options[i].disabled) {
          setHighlighted(options[i].value);
          break;
        }
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const opt = options[activeIndex];
      if (opt) commit(opt);
    } else if (e.key === "Tab") {
      closePopover();
    }
  };

  const trigger = renderTrigger
    ? renderTrigger(selected)
    : selected?.label ?? (
        <span className="text-ink-400">{placeholder}</span>
      );

  const popover =
    rect ? (
      createPortal(
        <div
          ref={listRef}
          role="listbox"
          id={listId}
          aria-labelledby={buttonId}
          inert={!open}
          className={`lentik-popover z-[300] fixed rounded-2xl border border-[color:var(--border-glass-strong)] bg-[var(--bg-page)] bg-[image:linear-gradient(var(--bg-elevated),var(--bg-elevated))] shadow-[var(--shadow-float)] overflow-y-auto overscroll-contain py-1.5 ${!open ? "is-closing" : ""}`}
          style={{
            top: rect.openUp ? "auto" : rect.top,
            bottom: rect.openUp ? window.innerHeight - rect.top : "auto",
            left: rect.left,
            width: rect.width,
            maxHeight: rect.maxHeight,
            transformOrigin: rect.openUp ? "bottom center" : "top center",
          }}
        >
          {options.length === 0 && <div role="option" aria-disabled="true" aria-selected="false" className="px-3 py-2 text-sm text-ink-500">Нет вариантов</div>}
          {options.map((opt, i) => {
            const isSelected = opt.value === value;
            const isActive = i === activeIndex;
            return (
              <button
                key={String(opt.value)}
                type="button"
                id={listId + "-" + i}
                role="option"
                tabIndex={-1}
                data-active={isActive}
                onMouseDown={event => event.preventDefault()}
                aria-selected={isSelected}
                disabled={opt.disabled}
                onMouseMove={() => !opt.disabled && !isActive && setHighlighted(opt.value)}
                onClick={() => commit(opt)}
                className={`w-full min-h-11 text-left px-3 py-2 text-sm flex items-center gap-2 transition-colors duration-[var(--dur-fast)] ${
                  opt.disabled
                    ? "opacity-40 cursor-not-allowed"
                    : isActive
                      ? "bg-[var(--accent-soft)] text-ink-900 outline outline-2 -outline-offset-2 outline-[color:var(--text-secondary)]"
                      : "text-ink-700 hover:bg-[color:var(--bg-elevated)]"
                }`}
              >
                <span
                  className={`mt-0.5 w-4 h-4 shrink-0 ${
                    isSelected ? "text-ink-900" : "text-transparent"
                  }`}
                  aria-hidden
                >
                  <Check className="w-4 h-4" strokeWidth={2.4} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block font-medium leading-snug [overflow-wrap:anywhere]">
                    {opt.label}
                  </span>
                  {opt.description && (
                    <span className="block text-sm text-ink-400 font-body mt-0.5 [overflow-wrap:anywhere]">
                      {opt.description}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>,
        document.body,
      )
    ) : null;

  return (
    <div className={className}>
      <button
        ref={buttonRef}
        id={buttonId}
        role="combobox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? listId + "-" + activeIndex : undefined}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => {
          if (disabled) return;
          if (open) {
            closePopover();
          } else {
            setExpanded(true);
          }
        }}
        onKeyDown={onKeyDown}
        className={
          buttonClassName ??
          `input-field w-full inline-flex items-center justify-between gap-2 text-left ${
            disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
          }`
        }
      >
        <span className="min-w-0 truncate flex-1">{trigger}</span>
        <ChevronDown
          className={`w-4 h-4 text-ink-400 shrink-0 transition-transform ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={2.2}
        />
      </button>
      {popover}
    </div>
  );
}
