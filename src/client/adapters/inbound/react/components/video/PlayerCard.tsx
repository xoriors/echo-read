import React, { type RefObject } from 'react';

interface PlayerCardProps {
  videoId: string;
  hostRef: RefObject<HTMLDivElement | null>;
  /** True once the player was asked for; until then a thumbnail stands in. */
  open: boolean;
  error: string | null;
  onStart: () => void;
}

/**
 * The video beside the notes. No player is made until it is wanted: the
 * thumbnail starts it, and so does any time in the notes.
 */
export function PlayerCard({ videoId, hostRef, open, error, onStart }: PlayerCardProps): React.JSX.Element {
  return (
    <section aria-label="Video player" className="rounded-xl overflow-hidden border border-line bg-black shadow-lg">
      <div className="relative aspect-video">
        <div ref={hostRef} className="absolute inset-0" />
        {!open && (
          <button
            type="button"
            onClick={onStart}
            aria-label="Play the video here"
            className="group absolute inset-0 w-full h-full"
          >
            <img
              src={`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`}
              alt=""
              loading="lazy"
              className="w-full h-full object-cover opacity-70 group-hover:opacity-90 transition-opacity"
            />
            <span className="absolute inset-0 m-auto w-14 h-10 rounded-xl bg-red-600 text-white flex items-center justify-center text-lg shadow-lg group-hover:bg-red-500">
              ▶
            </span>
          </button>
        )}
      </div>
      {error && <p className="px-3 py-2 text-sm text-red-400 bg-surface">{error}</p>}
    </section>
  );
}
