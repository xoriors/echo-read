import React, { useMemo } from 'react';

import { parseInline } from '../../../../domain/markdown';

/**
 * One model-written line with its inline Markdown drawn: bold, italic, code
 * and http(s) links. Models told to write plain text still slip in `**`, and
 * this keeps the stars off the screen. Built from React elements, never HTML,
 * so the text cannot inject markup.
 */
export function InlineMarkdown({ text }: { text: string }): React.JSX.Element {
  const { plain, spans } = useMemo(() => parseInline(text), [text]);
  return (
    <>
      {spans.map((span) => {
        let body: React.ReactNode = plain.slice(span.start, span.end);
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
