import type { VideoNotes } from '../../shared/domain/videoNotes';
import { isSkippable, type VideoSegment } from '../../shared/domain/videoSegments';

/** Which section and point of the notes the video is at. */
export interface ActiveNote {
  section: number;
  /** -1 before the first point of the section. */
  point: number;
}

/**
 * The section that contains `seconds`, and the last point at or before it.
 * Between sections, or before the first one, nothing is active.
 */
export function activeNoteAt(notes: VideoNotes, seconds: number): ActiveNote | null {
  const section = notes.sections.findIndex((s) => seconds >= s.start && seconds < s.end);
  if (section === -1) return null;
  let point = -1;
  notes.sections[section].points.forEach((p, index) => {
    if (p.t <= seconds) point = index;
  });
  return { section, point };
}

/**
 * Where to jump to skip what is playing, or null to keep going. Only a
 * skippable stretch that is not already ending is skipped.
 */
export function skipTarget(segments: readonly VideoSegment[], seconds: number): number | null {
  const segment = segments.find((s) => isSkippable(s.kind) && seconds >= s.start && seconds < s.end - 1);
  return segment ? segment.end : null;
}

/** How long after the reader scrolls the notes stop following the video. */
export const FOLLOW_PAUSE_AFTER_SCROLL_MS = 4_000;
