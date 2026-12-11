import type {
  SegmentKind,
  VerdictCall,
  VideoSegment,
  VideoVerdict,
  WatchRange,
} from '../../shared/domain/videoSegments';

const SEGMENT_KINDS: readonly SegmentKind[] = ['content', 'intro', 'outro', 'sponsor', 'self_promo', 'filler', 'tangent',];
const VERDICT_CALLS: readonly VerdictCall[] = ['watch', 'skim', 'skip'];

function clampTime(value: number, limit: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(Math.max(value, 0), limit);
}

/**
 * Makes the model's segments safe to draw, because it gets times wrong.
 * Times are kept inside the video, unknown kinds and empty segments are
 * dropped, and where two segments overlap the later one cuts the earlier one
 * short, so the bar never shows two things at the same moment.
 */
export function cleanSegments(segments: readonly VideoSegment[], duration: number): VideoSegment[] {
  const kept: VideoSegment[] = [];
  for (const segment of segments) {
    if (!SEGMENT_KINDS.includes(segment.kind)) {
      continue;
    }
    kept.push({kind: segment.kind, start: clampTime(segment.start, duration), end: clampTime(segment.end, duration),});
  }
  kept.sort((a, b) => a.start - b.start);
  for (let i = 1; i < kept.length; i++) {
    if (kept[i].start < kept[i - 1].end) {
      kept[i - 1].end = kept[i].start;
    }
  }
  return kept.filter((segment) => segment.start < segment.end);
}

/**
 * Makes the model's verdict safe to show.
 * An unknown call can't be shown honestly, so the whole verdict is dropped
 * rather than guessed. Watch ranges get the same treatment as segments.
 */
export function cleanVerdict(verdict: VideoVerdict, duration: number): VideoVerdict | null {
  if (!VERDICT_CALLS.includes(verdict.call)) {
    return null;
  }

  const watchOnly: WatchRange[] = [];
  for (const range of verdict.watchOnly) {
    const start = clampTime(range.start, duration);
    const end = clampTime(range.end, duration);
    if (start < end) {
      watchOnly.push({ start, end, why: range.why.trim() });
    }
  }
  watchOnly.sort((a, b) => a.start - b.start);
  return { call: verdict.call, reason: verdict.reason.trim(), watchOnly, };
}
