import '@excalidraw/excalidraw/index.css';

import { Excalidraw, exportToBlob, exportToSvg } from '@excalidraw/excalidraw';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { PaperDiagram } from '../../../../../../shared/domain/paperChat';
import { downloadBlob } from '../../../../outbound/browser/browserApis';
import { parseTheme } from '../../../../../domain/theme';
import { CollapseIcon, DownloadIcon, ExpandIcon } from '../icons';
import { DiagramSource } from './DiagramSource';
import { diagramScene, type DiagramScene } from '../../../../outbound/browser/diagramImage';

type ExcalidrawApi = Parameters<NonNullable<React.ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];

/**
 * How the diagram fills the screen: not at all, through the browser's Fullscreen
 * API, or as a fixed layer over the page where that API is missing (iPhone Safari).
 */
type FullScreen = 'off' | 'native' | 'overlay';

/**
 * A diagram from an answer, drawn as an editable Excalidraw sketch.
 *
 * The model writes a Mermaid flowchart; it is converted to Excalidraw shapes
 * here, in the browser. If it will not parse, the source is shown instead, so
 * the reader still gets something to read.
 */
function DiagramView({ diagram }: { diagram: PaperDiagram }): React.JSX.Element {
  const [scene, setScene] = useState<DiagramScene | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [fullScreen, setFullScreen] = useState<FullScreen>('off');
  const api = useRef<ExcalidrawApi | null>(null);
  const root = useRef<HTMLElement>(null);
  const theme = parseTheme(document.documentElement.dataset.theme);

  useEffect(() => {
    let cancelled = false;
    setScene(null);
    setFailed(false);
    diagramScene(diagram.mermaid)
      .then((made) => {
        if (!cancelled) setScene(made);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [diagram.mermaid]);

  // Follow the browser: Escape or its own controls can leave full screen too.
  useEffect(() => {
    const onChange = (): void => {
      const mine = document.fullscreenElement !== null && document.fullscreenElement === root.current;
      setFullScreen((now) => (mine ? 'native' : now === 'native' ? 'off' : now));
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      if (document.fullscreenElement && document.fullscreenElement === root.current) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  // The fallback layer has no browser Escape, and the page must not scroll under it.
  useEffect(() => {
    if (fullScreen !== 'overlay') return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent): void => {
      // Escape inside a text box being edited belongs to Excalidraw.
      if (event.key !== 'Escape' || (event.target as HTMLElement | null)?.closest('textarea, input')) return;
      setFullScreen('off');
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [fullScreen]);

  // Fit the drawing to its new size once the layout has settled.
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => api.current?.scrollToContent(undefined, { fitToContent: true, animate: false })),
    );
    return () => cancelAnimationFrame(frame);
  }, [fullScreen]);

  const toggleFullScreen = (): void => {
    if (fullScreen === 'overlay') return setFullScreen('off');
    if (fullScreen === 'native') return void document.exitFullscreen().catch(() => setFullScreen('off'));
    const node = root.current;
    if (node && document.fullscreenEnabled && typeof node.requestFullscreen === 'function') {
      void node.requestFullscreen().catch(() => setFullScreen('overlay'));
    } else {
      setFullScreen('overlay');
    }
  };
  const full = fullScreen !== 'off';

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
    <figure
      ref={root}
      aria-label={`Diagram: ${diagram.title}`}
      className={full ? 'fixed inset-0 z-50 gap-2 bg-page p-3 sm:p-4' : 'space-y-2'}
      // Inline, like the canvas height below: the canvas can only fill the screen
      // if this column layout holds even before any stylesheet arrives.
      style={full ? { position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column' } : undefined}
      data-fullscreen={full ? fullScreen : undefined}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <figcaption className="text-sm font-semibold text-fg">{diagram.title}</figcaption>
        <div className="flex gap-2">
          {!full && <SmallButton onClick={() => setExpanded((open) => !open)}>{expanded ? 'Smaller' : 'Bigger'}</SmallButton>}
          <SmallButton onClick={toggleFullScreen} pressed={full}>
            {full ? <CollapseIcon /> : <ExpandIcon />} {full ? 'Exit full screen' : 'Full screen'}
          </SmallButton>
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
        style={full ? { flex: '1 1 0%', minHeight: 0 } : { height: expanded ? '75vh' : 'min(24rem, 60vh)' }}
        data-testid="diagram-canvas"
      >
        {initialData ? (
          // Excalidraw follows its container's size, so Bigger and full screen keep the reader's edits.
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
      <p className="text-xs text-subtle">
        Drag to move boxes, scroll or pinch to zoom. Edits stay on this page.{full && ' Press Esc to leave full screen.'}
      </p>
    </figure>
  );
}

export default memo(DiagramView);

function SmallButton({
  onClick,
  disabled = false,
  pressed,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className="flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold border border-line-strong bg-raised hover:bg-raised-hover text-fg disabled:opacity-50 [&>svg]:w-3.5 [&>svg]:h-3.5"
    >
      {children}
    </button>
  );
}
