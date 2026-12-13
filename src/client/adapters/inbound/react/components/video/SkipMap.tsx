import React from 'react';
import { contentDensity, timelineBlocks, verdictSummary } from '../../../../../domain/skipMap';
import type { SegmentKind, VerdictCall, VideoSegment, VideoVerdict } from '../../../../../../shared/domain/videoSegments';
import { formatTimestamp } from '../../../../../../shared/domain/videoNotes';

/** Kinds that look alike share a colour and a name on the bar and in the legend. */
const KIND_GROUP: Record<SegmentKind, { color: string; label: string }> = {
  content: { color: 'bg-blue-500', label: 'content' },
  filler: { color: 'bg-slate-400', label: 'filler / tangent' },
  tangent: { color: 'bg-slate-400', label: 'filler / tangent' },
  sponsor: { color: 'bg-red-500', label: 'sponsor / self-promo' },
  self_promo: { color: 'bg-red-500', label: 'sponsor / self-promo' },
  intro: { color: 'bg-slate-600', label: 'intro / outro' },
  outro: { color: 'bg-slate-600', label: 'intro / outro' },
};

const VERDICT_STYLE: Record<VerdictCall, { dot: string; chip: string }> = {
  watch: { dot: 'bg-emerald-400', chip: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' },
  skim: { dot: 'bg-amber-400', chip: 'border-amber-500/40 bg-amber-500/15 text-amber-300' },
  skip: { dot: 'bg-red-400', chip: 'border-red-500/40 bg-red-500/15 text-red-300' },
};

/** How a whole video splits up: the verdict, then a bar of what is worth watching. */
export function SkipMap({
  verdict,
  segments,
  durationSeconds,
  onSeek,
  playheadSeconds = null,
  autoSkip,
  onAutoSkipChange,
}: {
  verdict: VideoVerdict;
  segments: readonly VideoSegment[];
  durationSeconds: number;
  /** Plays from a second; makes the bar and the watch list clickable. */
  onSeek?: (seconds: number) => void;
  /** Where the player is now, marked on the bar. */
  playheadSeconds?: number | null;
  /** Whether the player jumps over skippable parts; the toggle shows only with a handler. */
  autoSkip?: boolean;
  onAutoSkipChange?: (on: boolean) => void;
}): React.JSX.Element {
  const withHours = durationSeconds >= 3600;
  const blocks = timelineBlocks(segments, durationSeconds);
  const density = contentDensity(segments, durationSeconds);
  const style = VERDICT_STYLE[verdict.call];

  // Only the groups that really appear go in the legend, each one once.
  const groupsShown: string[] = [];
  for (const block of blocks) {
    const { label } = KIND_GROUP[block.kind];
    if (!groupsShown.includes(label)) groupsShown.push(label);
  }
  const colorOf = (label: string): string =>
    Object.values(KIND_GROUP).find((group) => group.label === label)?.color ?? 'bg-slate-500';
  const playhead =
    playheadSeconds !== null && durationSeconds > 0 ? Math.min(100, Math.max(0, (playheadSeconds / durationSeconds) * 100)) : null;

  return (
    <section aria-label="Skip map" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-sm font-semibold ${style.chip}`}>
          <span className={`w-2.5 h-2.5 rounded-full ${style.dot}`} />
          {verdictSummary(verdict.call, segments, durationSeconds)}
        </span>
        {density !== null && (
          <span className="px-2.5 py-1 rounded-lg border border-line-strong text-sm text-secondary">Content density {density}%</span>
        )}
      </div>
      {verdict.reason && <p className="text-sm text-muted">{verdict.reason}</p>}

      {blocks.length > 0 && (
        <div>
          <div className="relative h-2.5 mt-3 rounded-full bg-raised overflow-hidden">
            {blocks.map((block) => {
              const label = `${KIND_GROUP[block.kind].label} from ${formatTimestamp(block.startSeconds, withHours)}`;
              const position = { left: `${block.leftPercent}%`, width: `${block.widthPercent}%` };
              const className = `absolute top-0 h-full ${KIND_GROUP[block.kind].color}`;
              return onSeek ? (
                <button
                  key={block.startSeconds}
                  type="button"
                  data-kind={block.kind}
                  title={label}
                  aria-label={`Play ${label}`}
                  onClick={() => onSeek(block.startSeconds)}
                  className={`${className} hover:brightness-125 focus:outline-none focus:ring-2 focus:ring-white`}
                  style={position}
                />
              ) : (
                <div key={block.startSeconds} data-kind={block.kind} title={label} className={className} style={position} />
              );
            })}
            {playhead !== null && (
              <div
                data-testid="playhead"
                className="er-playhead absolute top-0 h-full shadow pointer-events-none"
                style={{ left: `${playhead}%`, width: '2px' }}
              />
            )}
          </div>
          <div className="flex justify-between mt-1 text-xs text-subtle font-mono">
            <span>{formatTimestamp(0, withHours)}</span>
            <span>{formatTimestamp(durationSeconds, withHours)}</span>
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-xs text-muted">
            {groupsShown.map((label) => (
              <li key={label} className="flex items-center gap-1.5">
                <span className={`inline-block w-2.5 h-2.5 rounded-sm ${colorOf(label)}`} />
                {label}
              </li>
            ))}
          </ul>
        </div>
      )}

      {verdict.watchOnly.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="text-muted">Watch only:</span>
          <ol className="contents">
            {verdict.watchOnly.map((range) => (
              <li key={range.start} className="inline-flex items-center gap-1.5 mr-2">
                <button
                  type="button"
                  disabled={!onSeek}
                  onClick={() => onSeek?.(range.start)}
                  className="font-mono text-xs px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 enabled:hover:bg-blue-500/25"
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
        <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
          <input type="checkbox" checked={!!autoSkip} onChange={(event) => onAutoSkipChange(event.target.checked)} />
          Skip intros, sponsors and filler while the video plays
        </label>
      )}
    </section>
  );
}
