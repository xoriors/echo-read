import React, { Component, Suspense, lazy, type ReactNode } from 'react';

import type { PaperDiagram } from '../../../../../../shared/domain/paperChat';
import { DiagramSource } from './DiagramSource';

// Excalidraw is over a megabyte; it is fetched the first time a diagram is shown.
// One retry covers a dropped connection; a chunk that is gone for good (an
// old tab after a deploy) falls to the boundary below and shows the source.
const DiagramView = lazy(() => import('./DiagramView').catch(() => import('./DiagramView')));

/** Shows a diagram's source when the drawing code cannot load, instead of taking the page down. */
class DiagramBoundary extends Component<{ diagram: PaperDiagram; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <DiagramSource diagram={this.props.diagram} note="The diagram view could not load; reload the page to try again. Its source:" />
    );
  }
}

/** A diagram drawn as an editable sketch, loading the drawing code on first use. */
export function LazyDiagram({ diagram }: { diagram: PaperDiagram }): React.JSX.Element {
  return (
    <DiagramBoundary diagram={diagram}>
      <Suspense
        fallback={
          <p className="text-muted text-sm" role="status">
            Loading the diagram…
          </p>
        }
      >
        <DiagramView diagram={diagram} />
      </Suspense>
    </DiagramBoundary>
  );
}
