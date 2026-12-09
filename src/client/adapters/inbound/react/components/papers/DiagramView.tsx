import '@excalidraw/excalidraw/index.css';

import { Excalidraw, convertToExcalidrawElements, exportToBlob, exportToSvg } from '@excalidraw/excalidraw';
import { parseMermaidToExcalidraw } from '@excalidraw/mermaid-to-excalidraw';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { PaperDiagram } from '../../../../../../shared/domain/paperChat';
import { downloadBlob } from '../../../../outbound/browser/browserApis';
import { parseTheme } from '../../../../../domain/theme';
import { DownloadIcon } from '../icons';
import { DiagramSource } from './DiagramSource';

type ExcalidrawApi = Parameters<NonNullable<React.ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];
type Scene = { elements: ReturnType<typeof convertToExcalidrawElements>; files: Record<string, unknown> };

/**
 * A diagram from an answer, drawn as an editable Excalidraw sketch.
 *
 * The model writes a Mermaid flowchart; it is converted to Excalidraw shapes
 * here, in the browser. If it will not parse, the source is shown instead, so
 * the reader still gets something to read.
 */
function DiagramView({ diagram }: { diagram: PaperDiagram }): React.JSX.Element {
  const [scene, setScene] = useState<Scene | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const api = useRef<ExcalidrawApi | null>(null);
  const theme = parseTheme(document.documentElement.dataset.theme);

  useEffect(() => {
    let cancelled = false;
    setScene(null);
    setFailed(false);
    parseMermaidToExcalidraw(diagram.mermaid, { themeVariables: { fontSize: '16px' } })
      .then(({ elements, files }) => {
        if (cancelled) return;
        setScene({ elements: convertToExcalidrawElements(elements, { regenerateIds: false }), files: files ?? {} });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [diagram.mermaid]);

  const download = async (format: 'png' | 'svg'): Promise<void> => {
    const current = api.current;
    if (!current) return;
    const input = {
      elements: current.getSceneElements(),
      appState: { ...current.getAppState(), exportBackground: true, exportWithDarkMode: theme === 'dark' },
      files: current.getFiles(),
    };
    const blob =
      format === 'png'
        ? await exportToBlob({ ...input, mimeType: 'image/png' })
        : new Blob([(await exportToSvg(input)).outerHTML], { type: 'image/svg+xml' });
    downloadBlob(`${diagram.title.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'diagram'}.${format}`, blob);
  };

  // Stable, so a parent re-render does not re-render the whole canvas.
  const keepApi = useCallback((instance: ExcalidrawApi) => {
    api.current = instance;
  }, []);
  const initialData = useMemo(
    () =>
      scene && { elements: scene.elements, files: scene.files as never, scrollToContent: true, appState: { viewBackgroundColor: 'transparent' } },
    [scene],
  );

  if (failed) return <DiagramSource diagram={diagram} note="This diagram could not be drawn; here is its source." />;

  return (
    <figure aria-label={`Diagram: ${diagram.title}`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <figcaption className="text-sm font-semibold text-fg">{diagram.title}</figcaption>
        <div className="flex gap-2">
          <SmallButton onClick={() => setExpanded((open) => !open)}>{expanded ? 'Smaller' : 'Bigger'}</SmallButton>
          <SmallButton onClick={() => void download('png')} disabled={!scene}>
            <DownloadIcon /> PNG
          </SmallButton>
          <SmallButton onClick={() => void download('svg')} disabled={!scene}>
            <DownloadIcon /> SVG
          </SmallButton>
        </div>
      </div>
      <div
        className="relative w-full rounded-lg overflow-hidden border border-line"
        // Excalidraw fills its parent, so the parent's height must be real
        // even before any stylesheet arrives.
        style={{ height: expanded ? '75vh' : 'min(24rem, 60vh)' }}
        data-testid="diagram-canvas"
      >
        {initialData ? (
          // Excalidraw follows its container's size, so Bigger keeps the reader's edits.
          <Excalidraw
            initialData={initialData}
            excalidrawAPI={keepApi}
            theme={theme}
            zenModeEnabled
            UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }}
          />
        ) : (
          <p className="p-4 text-sm text-muted" role="status">
            Drawing…
          </p>
        )}
      </div>
      <p className="text-xs text-subtle">Drag to move boxes, scroll or pinch to zoom. Edits stay on this page.</p>
    </figure>
  );
}

export default memo(DiagramView);

function SmallButton({
  onClick,
  disabled = false,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold border border-line-strong bg-raised hover:bg-raised-hover text-fg disabled:opacity-50 [&>svg]:w-3.5 [&>svg]:h-3.5"
    >
      {children}
    </button>
  );
}
