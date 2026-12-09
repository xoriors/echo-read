import React from 'react';

import type { PaperDiagram } from '../../../../../../shared/domain/paperChat';

/** The class every code block in an answer uses. */
export const CODE_BLOCK_CLASS = 'overflow-x-auto rounded-lg bg-black/40 border border-line p-3 text-sm';

/**
 * A diagram shown as its Mermaid source, with a note on why. Lives outside
 * the lazily loaded drawing code, so it can stand in when that fails to load.
 */
export function DiagramSource({ diagram, note }: { diagram: PaperDiagram; note: string }): React.JSX.Element {
  return (
    <figure aria-label={`Diagram: ${diagram.title}`} className="space-y-2">
      <figcaption className="text-sm font-semibold text-fg">{diagram.title}</figcaption>
      <p className="text-sm text-muted">{note}</p>
      <pre className={CODE_BLOCK_CLASS}>
        <code>{diagram.mermaid}</code>
      </pre>
    </figure>
  );
}
