import React, { useMemo } from 'react';

import { parseInline } from '../../../../domain/markdown';

/**
 * One model-written line with its inline Markdown drawn: bold, italic, code
 * and http(s) links. Models told to write plain text still slip in `**`, and
 * this keeps the stars off the screen. Built from React elements, never HTML,
 * so the text cannot inject markup.
 *
 * `tokens` are elements to place inside the text, such as citation links: the
 * text holds {@link inlineToken}(i, base) where the i-th one goes, so emphasis
 * can run across them.
 */
export function InlineMarkdown({
  text,
  tokens = [],
  tokenBase = TOKEN_BASE,
}: {
  text: string;
  tokens?: React.ReactNode[];
  /** From {@link freeTokenBase}: where the placeholders start. */
  tokenBase?: number;
}): React.JSX.Element {
  const { plain, spans } = useMemo(() => parseInline(text), [text]);
  return (
    <>
      {spans.map((span) => {
        let body: React.ReactNode = withTokens(plain.slice(span.start, span.end), tokens, tokenBase);
        if (span.code) body = <code className="font-mono text-[0.9em] bg-raised/70 rounded px-1">{body}</code>;
        if (span.italic) body = <em>{body}</em>;
        if (span.bold) body = <strong className="font-semibold text-fg">{body}</strong>;
        if (span.href) {
          body = (
            <a href={span.href} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">
              {body}
            </a>
          );
        }
        return <React.Fragment key={span.start}>{body}</React.Fragment>;
      })}
    </>
  );
}

const TOKEN_BASE = 0xe000;
const TOKEN_END = 0xf8ff;

/**
 * Where `count` placeholders can start without meeting a character that
 * `source` already holds, so a private-use character the model wrote stays
 * itself and never turns into a citation. Null when the private-use area
 * has no free run that long: the caller then must not use placeholders.
 */
export function freeTokenBase(source: string, count: number): number | null {
  const used = new Set<number>();
  for (const character of source) {
    const code = character.charCodeAt(0);
    if (code >= TOKEN_BASE && code <= TOKEN_END) used.add(code);
  }
  let base = TOKEN_BASE;
  for (let code = base; code < base + count; code++) {
    if (base + count - 1 > TOKEN_END) return null;
    if (used.has(code)) base = code + 1;
  }
  return base + count - 1 <= TOKEN_END ? base : null;
}

/** The private-use character that stands for `tokens[index]` in the text. */
export function inlineToken(index: number, base: number = TOKEN_BASE): string {
  return String.fromCharCode(base + index);
}

function withTokens(text: string, tokens: React.ReactNode[], base: number): React.ReactNode {
  if (tokens.length === 0) return text;
  const isToken = (code: number): boolean => code >= base && code < base + tokens.length;
  if (![...text].some((character) => isToken(character.charCodeAt(0)))) return text;
  return [...text].map((character, index) => {
    const code = character.charCodeAt(0);
    return isToken(code) ? <React.Fragment key={index}>{tokens[code - base]}</React.Fragment> : character;
  });
}
