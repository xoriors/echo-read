import React from 'react';
import { timelineBlocks, verdictSummary } from '../../../../../domain/skipMap';
import type { SegmentKind, VideoSegment, VideoVerdict } from '../../../../../../shared/domain/videoSegments';
import { formatTimestamp } from '../../../../../../shared/domain/videoNotes';

/** The colour and the name of each kind of segment, used by the bar and the legend. */
const KIND_STYLES: Record<SegmentKind, { color: string; label: string }> = {
  content: { color: 'bg-emerald-500', label: 'Content' },
  intro: { color: 'bg-gray-500', label: 'Intro' },
  outro: { color: 'bg-gray-500', label: 'Outro' },
  sponsor: { color: 'bg-red-500', label: 'Sponsor' },
  self_promo: { color: 'bg-orange-500', label: 'Self-promo' },
  filler: { color: 'bg-yellow-500', label: 'Filler' },
  tangent: { color: 'bg-sky-500', label: 'Tangent' },
};

/** How a whole video splits up: the verdict, then a bar of what is worth watching. */
export function SkipMap({
  verdict,
  segments,
  durationSeconds,
  onSeek,
  autoSkip,
  onAutoSkipChange,
}: {
  verdict: VideoVerdict;
  segments: readonly VideoSegment[];
  durationSeconds: number;
  /** Plays from a second; makes the bar and the watch list clickable. */
  onSeek?: (seconds: number) => void;
  /** Whether the player jumps over skippable parts; the toggle shows only with a handler. */
  autoSkip?: boolean;
  onAutoSkipChange?: (on: boolean) => void;
}): React.JSX.Element {
  const withHours = durationSeconds >= 3600;
  const blocks = timelineBlocks(segments, durationSeconds);

  // Only the kinds that really appear go in the legend, each one once.
  const kindsShown: SegmentKind[] = [];
  for (const block of blocks) {
    if (!kindsShown.includes(block.kind)) {
      kindsShown.push(block.kind);
    }
  }

  return (
    <section aria-label="Skip map" className="mb-6 p-4 bg-raised/50 rounded-lg border border-line-strong">
      <p className="text-lg font-semibold text-fg">{verdictSummary(verdict.call, segments, durationSeconds)}</p>
      {verdict.reason && <p className="text-sm text-muted mt-1">{verdict.reason}</p>}

      <div className="relative h-4 mt-3 rounded bg-surface overflow-hidden">
        {blocks.map((block) => {
          const label = `${KIND_STYLES[block.kind].label} from ${formatTimestamp(block.startSeconds, withHours)}`;
          const style = { left: `${block.leftPercent}%`, width: `${block.widthPercent}%` };
          const className = `absolute top-0 h-full ${KIND_STYLES[block.kind].color}`;
          return onSeek ? (
            <button
              key={block.startSeconds}
              type="button"
              data-kind={block.kind}
              title={label}
              aria-label={`Play ${label}`}
              onClick={() => onSeek(block.startSeconds)}
              className={`${className} hover:brightness-125 focus:outline-none focus:ring-2 focus:ring-white`}
              style={style}
            />
          ) : (
            <div key={block.startSeconds} data-kind={block.kind} title={label} className={className} style={style} />
          );
        })}
      </div>

      <ul className="flex flex-wrap gap-4 mt-2 text-sm text-muted">
        {kindsShown.map((kind) => (
          <li key={kind} className="flex items-center gap-1">
            <span className={`inline-block w-3 h-3 rounded-sm ${KIND_STYLES[kind].color}`} />
            {KIND_STYLES[kind].label}
          </li>
        ))}
      </ul>

      {verdict.watchOnly.length > 0 && (
        <div className="mt-3">
          <p className="text-sm font-semibold text-fg">Watch only these parts</p>
          <ol className="mt-1 space-y-1 text-sm">
            {verdict.watchOnly.map((range) => (
              <li key={range.start} className="flex gap-2 items-baseline">
                <button
                  type="button"
                  disabled={!onSeek}
                  onClick={() => onSeek?.(range.start)}
                  className="font-mono px-2 py-0.5 rounded bg-raised text-blue-400 enabled:hover:text-blue-300"
                >
                  {formatTimestamp(range.start, withHours)}–{formatTimestamp(range.end, withHours)}
                </button>
                <span className="text-muted">{range.why}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {onAutoSkipChange && (
        <label className="mt-3 flex items-center gap-2 text-sm text-muted cursor-pointer">
          <input type="checkbox" checked={!!autoSkip} onChange={(event) => onAutoSkipChange(event.target.checked)} />
          Skip intros, sponsors and filler while the video plays
        </label>
      )}
    </section>
  );
}
