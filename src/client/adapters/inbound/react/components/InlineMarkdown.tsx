import React, { useMemo } from 'react';

import { parseInline } from '../../../../domain/markdown';

/**
 * One model-written line with its inline Markdown drawn: bold, italic, code
 * and http(s) links. Models told to write plain text still slip in `**`, and
 * this keeps the stars off the screen. Built from React elements, never HTML,
 * so the text cannot inject markup.
 *
 * `tokens` are elements to place inside the text, such as citation links: the
 * text holds {@link inlineToken}(i) where the i-th one goes, so emphasis can
 * run across them.
 */
export function InlineMarkdown({ text, tokens = [] }: { text: string; tokens?: React.ReactNode[] }): React.JSX.Element {
  const { plain, spans } = useMemo(() => parseInline(text), [text]);
  return (
    <>
      {spans.map((span) => {
        let body: React.ReactNode = withTokens(plain.slice(span.start, span.end), tokens);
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
const TOKEN = /[\ue000-\uf8ff]/;

/** A private-use character that stands for `tokens[index]` in the text. */
export function inlineToken(index: number): string {
  return String.fromCharCode(TOKEN_BASE + index);
}

function withTokens(text: string, tokens: React.ReactNode[]): React.ReactNode {
  if (tokens.length === 0 || !TOKEN.test(text)) return text;
  return [...text].map((character, index) => {
    const code = character.charCodeAt(0) - TOKEN_BASE;
    return code >= 0 && code < tokens.length ? <React.Fragment key={index}>{tokens[code]}</React.Fragment> : character;
  });
}
