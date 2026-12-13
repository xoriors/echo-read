import React from 'react';

import { formatTimestamp, youtubeTimeLink } from '../../../../../../shared/domain/videoNotes';
import { analyzedLabel } from '../../../../../domain/videoDocument';

export interface VideoHeaderInfo {
  title: string;
  channel: string | null;
  durationSeconds: number | null;
  /** True when the notes came from the cache, without a new analysis. */
  cached: boolean;
  analyzedAt: string;
  busy: boolean;
  onReanalyze?: () => void;
}

/** The title of the notes, where the video is from, and whether they were made just now. */
export function VideoHeader({ videoId, info }: { videoId: string; info: VideoHeaderInfo }): React.JSX.Element {
  const when = analyzedLabel(info.analyzedAt);
  const length = info.durationSeconds && info.durationSeconds > 0 ? info.durationSeconds : null;
  return (
    <header className="space-y-1.5">
      <p className="text-xs font-semibold uppercase tracking-wider text-subtle">Video notes</p>
      <h2 className="text-2xl font-bold text-fg break-words">{info.title || 'Untitled video'}</h2>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-muted">
        {info.channel && <span>{info.channel}</span>}
        {info.channel && length && <span aria-hidden="true">·</span>}
        {length && <span className="font-mono">{formatTimestamp(length, length >= 3600)}</span>}
        <a
          href={youtubeTimeLink(videoId, 0)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-400 hover:text-blue-300 hover:underline"
        >
          ▶ Open on YouTube
        </a>
        <span
          data-testid="analysis-origin"
          title={info.cached ? 'These notes were saved earlier; no new analysis was paid for.' : undefined}
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-xs ${
            info.cached ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400' : 'border-blue-500/40 bg-blue-500/10 text-blue-400'
          }`}
        >
          {info.cached ? '⚡ Cached' : '✓ Fresh analysis'}
          {when && <span>· {when}</span>}
          {info.onReanalyze && (
            <>
              <span aria-hidden="true">·</span>
              <button type="button" onClick={info.onReanalyze} disabled={info.busy} className="hover:underline disabled:opacity-50">
                ↻ Re-analyze
              </button>
            </>
          )}
        </span>
      </div>
    </header>
  );
}
