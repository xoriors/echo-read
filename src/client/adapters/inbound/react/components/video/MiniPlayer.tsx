import React, { useState, type RefObject } from 'react';

interface MiniPlayerProps {
  hostRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  error: string | null;
  onClose: () => void;
}

/**
 * The embedded video, pinned to the bottom right so it stays in sight while
 * the notes scroll. The host is always in the page, hidden until wanted, so
 * the player can be created into it on the first click.
 */
export function MiniPlayer({ hostRef, open, error, onClose }: MiniPlayerProps): React.JSX.Element {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div
      aria-label="Video player"
      hidden={!open}
      className="fixed bottom-4 right-4 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl overflow-hidden shadow-2xl border border-line-strong bg-surface"
    >
      <div className="flex items-center justify-between px-3 py-1 bg-raised text-sm text-muted">
        <span>Video</span>
        <span className="flex gap-1">
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? 'Show the video' : 'Hide the video'}
            className="px-2 rounded hover:bg-surface"
          >
            {collapsed ? '▴' : '▾'}
          </button>
          <button type="button" onClick={onClose} aria-label="Close the video" className="px-2 rounded hover:bg-surface">
            ✕
          </button>
        </span>
      </div>
      {error && <p className="px-3 py-2 text-sm text-red-400">{error}</p>}
      <div className={collapsed ? 'h-0 overflow-hidden' : 'aspect-video'}>
        <div ref={hostRef} className="w-full h-full" />
      </div>
    </div>
  );
}
