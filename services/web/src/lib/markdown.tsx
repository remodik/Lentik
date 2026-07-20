"use client";

import React from "react";

/**
 * Минимальный безопасный Markdown-рендерер.
 *
 * БЕЗОПАСНОСТЬ: рендерим в React-элементы и НИГДЕ не используем
 * dangerouslySetInnerHTML — исходный текст никогда не интерпретируется как HTML,
 * поэтому внедрение разметки/скриптов структурно невозможно. Единственное место,
 * где пользовательская строка попадает в атрибут — href ссылки, и он пропускается
 * только с безопасной схемой (см. safeHref), так что `javascript:` не пройдёт.
 *
 * Поддерживается: заголовки (#, ##, ###), жирный и курсив, инлайн-код,
 * блоки кода тройными кавычками, маркированные и нумерованные списки,
 * цитаты, горизонтальный разделитель, ссылки вида [текст](https://…).
 * Вложенное форматирование внутри одного токена намеренно не поддерживается —
 * это осознанное упрощение.
 */

const SAFE_URL = /^(https?:\/\/|mailto:)/i;

export function safeHref(raw: string): string | null {
  const url = raw.trim();
  return SAFE_URL.test(url) ? url : null;
}

const INLINE_RE =
  /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|_([^_\n]+)_|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

function renderInline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;

  INLINE_RE.lastIndex = 0;
  while ((m = INLINE_RE.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));

    if (m[1] !== undefined) {
      out.push(<code key={key++} className="md-code">{m[1]}</code>);
    } else if (m[2] !== undefined) {
      out.push(<strong key={key++}>{m[2]}</strong>);
    } else if (m[3] !== undefined) {
      out.push(<em key={key++}>{m[3]}</em>);
    } else if (m[4] !== undefined) {
      out.push(<em key={key++}>{m[4]}</em>);
    } else if (m[5] !== undefined && m[6] !== undefined) {
      const href = safeHref(m[6]);
      out.push(
        href ? (
          <a
            key={key++}
            href={href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="md-link"
          >
            {m[5]}
          </a>
        ) : (
          // Небезопасная схема (javascript:, data: …) — показываем только текст.
          <span key={key++}>{m[5]}</span>
        ),
      );
    }
    last = INLINE_RE.lastIndex;
  }

  if (last < text.length) out.push(text.slice(last));
  return out;
}

const RE_FENCE = /^\s*```/;
const RE_HR = /^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/;
const RE_HEADING = /^\s{0,3}(#{1,3})\s+(.*)$/;
const RE_QUOTE = /^\s*>\s?/;
const RE_UL = /^\s*[-*+]\s+/;
const RE_OL = /^\s*\d+[.)]\s+/;

function startsBlock(line: string): boolean {
  return (
    RE_FENCE.test(line) ||
    RE_HR.test(line) ||
    RE_HEADING.test(line) ||
    RE_QUOTE.test(line) ||
    RE_UL.test(line) ||
    RE_OL.test(line)
  );
}

export function renderMarkdown(source: string): React.ReactNode {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (RE_FENCE.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !RE_FENCE.test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++; // закрывающий забор (или конец текста)
      blocks.push(
        <pre key={key++} className="md-pre">
          <code>{body.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Разделитель проверяем до списков: "---" иначе съест правило списка.
    if (RE_HR.test(line)) {
      blocks.push(<hr key={key++} className="md-hr" />);
      i++;
      continue;
    }

    const heading = RE_HEADING.exec(line);
    if (heading) {
      const level = heading[1].length;
      const Tag = (level === 1 ? "h3" : level === 2 ? "h4" : "h5") as "h3" | "h4" | "h5";
      blocks.push(
        <Tag key={key++} className={`md-h md-h${level}`}>
          {renderInline(heading[2])}
        </Tag>,
      );
      i++;
      continue;
    }

    if (RE_QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && RE_QUOTE.test(lines[i])) {
        body.push(lines[i].replace(RE_QUOTE, ""));
        i++;
      }
      blocks.push(
        <blockquote key={key++} className="md-quote">
          {renderInline(body.join("\n"))}
        </blockquote>,
      );
      continue;
    }

    if (RE_UL.test(line)) {
      const items: string[] = [];
      while (i < lines.length && RE_UL.test(lines[i])) {
        items.push(lines[i].replace(RE_UL, ""));
        i++;
      }
      blocks.push(
        <ul key={key++} className="md-ul">
          {items.map((it, n) => (
            <li key={n}>{renderInline(it)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (RE_OL.test(line)) {
      const items: string[] = [];
      while (i < lines.length && RE_OL.test(lines[i])) {
        items.push(lines[i].replace(RE_OL, ""));
        i++;
      }
      blocks.push(
        <ol key={key++} className="md-ol">
          {items.map((it, n) => (
            <li key={n}>{renderInline(it)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={key++} className="md-p">
        {renderInline(para.join("\n"))}
      </p>,
    );
  }

  return blocks;
}

/** Текст без Markdown-разметки — для превью в карточках и уведомлениях. */
export function stripMarkdown(source: string): string {
  return source
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/gm, " ")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
