import React from 'react';
import { timelineBlocks, verdictSummary } from '../../../../../domain/skipMap';
import type { SegmentKind, VideoSegment, VideoVerdict } from '../../../../../../shared/domain/videoSegments';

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
}: {
  verdict: VideoVerdict;
  segments: readonly VideoSegment[];
  durationSeconds: number;
}): React.JSX.Element {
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
        {blocks.map((block) => (
          <div
            key={block.startSeconds}
            data-kind={block.kind}
            title={KIND_STYLES[block.kind].label}
            className={`absolute top-0 h-full ${KIND_STYLES[block.kind].color}`}
            style={{ left: `${block.leftPercent}%`, width: `${block.widthPercent}%` }}
          />
        ))}
      </div>

      <ul className="flex flex-wrap gap-4 mt-2 text-sm text-muted">
        {kindsShown.map((kind) => (
          <li key={kind} className="flex items-center gap-1">
            <span className={`inline-block w-3 h-3 rounded-sm ${KIND_STYLES[kind].color}`} />
            {KIND_STYLES[kind].label}
          </li>
        ))}
      </ul>
    </section>
  );
}
