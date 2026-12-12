import type { VideoNotes, VideoPoint, VideoResource, VideoSection } from '../../shared/domain/videoNotes';
import type { VideoSegment } from '../../shared/domain/videoSegments';
import type { VideoChunk } from './videoChunks';

/** How far outside its chunk a time may fall and still count as inside. */
const SLACK_SECONDS = 60;

function allTimes(notes: VideoNotes): number[] {
  const times: number[] = [];
  for (const section of notes.sections) {
    times.push(section.start, section.end, ...section.points.map((point) => point.t));
  }
  times.push(...notes.resources.map((resource) => resource.t));
  for (const segment of notes.segments ?? []) times.push(segment.start, segment.end);
  times.push(...(notes.focus?.points ?? []).map((point) => point.t));
  return times.filter(Number.isFinite);
}

function shifted(notes: VideoNotes, by: number): VideoNotes {
  const point = (p: VideoPoint): VideoPoint => ({ ...p, t: p.t + by });
  return {
    ...notes,
    sections: notes.sections.map((section) => ({
      ...section,
      start: section.start + by,
      end: section.end + by,
      points: section.points.map(point),
    })),
    resources: notes.resources.map((resource) => ({ ...resource, t: resource.t + by })),
    segments: (notes.segments ?? []).map((segment) => ({ ...segment, start: segment.start + by, end: segment.end + by })),
    focus: notes.focus ? { ...notes.focus, points: notes.focus.points.map(point) } : notes.focus,
    verdict: notes.verdict
      ? {
          ...notes.verdict,
          watchOnly: notes.verdict.watchOnly.map((range) => ({ ...range, start: range.start + by, end: range.end + by })),
        }
      : notes.verdict,
  };
}

/**
 * The model was asked for times from the start of the whole video, but
 * sometimes counts from the start of the clip it was shown. Whichever reading
 * puts more of the times inside the chunk wins.
 */
export function toAbsoluteTimes(notes: VideoNotes, chunk: VideoChunk): VideoNotes {
  if (chunk.start <= 0) return notes;
  const times = allTimes(notes);
  if (times.length === 0) return notes;

  const near = (t: number): boolean => t >= chunk.start - SLACK_SECONDS && t <= chunk.end + SLACK_SECONDS;
  const exact = (t: number): boolean => t >= chunk.start && t <= chunk.end;
  // Loosely first, then strictly; a tie means a chunk start inside the slack,
  // where times before the chunk can only be relative ones.
  const score = (fits: (t: number) => boolean, offset: number): number => times.filter((t) => fits(t + offset)).length;
  const loose = score(near, chunk.start) - score(near, 0);
  const strict = score(exact, chunk.start) - score(exact, 0);
  const relative = loose !== 0 ? loose > 0 : strict !== 0 ? strict > 0 : Math.min(...times) < chunk.start;
  return relative ? shifted(notes, chunk.start) : notes;
}

/** Keeps only what lies inside the chunk, with sections cut at its edges. */
export function clipToChunk(notes: VideoNotes, chunk: VideoChunk): VideoNotes {
  const within = (t: number): boolean => t >= chunk.start && t <= chunk.end;
  const sections: VideoSection[] = [];
  for (const section of notes.sections) {
    const start = Math.max(section.start, chunk.start);
    const end = Math.min(section.end, chunk.end);
    if (!(start < end)) continue;
    sections.push({ ...section, start, end, points: section.points.filter((point) => point.t >= start && point.t <= end) });
  }
  const segments: VideoSegment[] = [];
  for (const segment of notes.segments ?? []) {
    const start = Math.max(segment.start, chunk.start);
    const end = Math.min(segment.end, chunk.end);
    if (start < end) segments.push({ ...segment, start, end });
  }
  return {
    ...notes,
    sections,
    resources: notes.resources.filter((resource) => within(resource.t)),
    segments,
    focus: notes.focus ? { ...notes.focus, points: notes.focus.points.filter((point) => within(point.t)) } : notes.focus,
  };
}

/** Case, spacing and closing punctuation do not make a new point; `C++` and `C` stay different. */
function normalized(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s.,;:!?…]+$/u, '');
}

/** Scheme and host are case-blind; path and query are not. */
function urlKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/$/, '')}${parsed.search}`;
  } catch {
    return url;
  }
}

function uniquePoints(points: readonly VideoPoint[]): VideoPoint[] {
  const seen = new Set<string>();
  const kept: VideoPoint[] = [];
  for (const point of [...points].sort((a, b) => a.t - b.t)) {
    const key = normalized(point.text);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(point);
  }
  return kept;
}

/**
 * Joins sections from neighbouring chunks. Where two overlap, they are the
 * same section split at the cut when their titles match or most of the
 * shorter one is shared; otherwise the earlier one ends where the later starts.
 */
export function mergeSections(sections: readonly VideoSection[]): VideoSection[] {
  const sorted = [...sections].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: VideoSection[] = [];
  for (const section of sorted) {
    const previous = merged[merged.length - 1];
    if (!previous || section.start >= previous.end) {
      merged.push({ ...section, points: [...section.points] });
      continue;
    }
    const overlap = Math.min(previous.end, section.end) - section.start;
    const shorter = Math.min(previous.end - previous.start, section.end - section.start);
    const sameTitle = normalized(previous.title) !== '' && normalized(previous.title) === normalized(section.title);
    if (sameTitle || overlap >= shorter / 2) {
      previous.end = Math.max(previous.end, section.end);
      previous.title ||= section.title;
      previous.points = uniquePoints([...previous.points, ...section.points]);
    } else {
      previous.end = section.start;
      // Points past the cut belong to the later section now, unless it has them already.
      const moved = previous.points.filter((point) => point.t > previous.end);
      previous.points = previous.points.filter((point) => point.t <= previous.end);
      merged.push({ ...section, points: uniquePoints([...section.points, ...moved]) });
    }
  }
  return merged.filter((section) => section.start < section.end);
}

function uniqueResources(resources: readonly VideoResource[]): VideoResource[] {
  const seen = new Set<string>();
  const kept: VideoResource[] = [];
  for (const resource of [...resources].sort((a, b) => a.t - b.t)) {
    const key = resource.url ? urlKey(resource.url) : normalized(resource.label);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(resource);
  }
  return kept;
}

/**
 * Puts the notes of each chunk together. The summary and verdict of the whole
 * video come from a separate step, so here they are left empty.
 */
export function mergeChunkNotes(parts: readonly VideoNotes[], title = ''): VideoNotes {
  const goal = parts.find((part) => part.focus)?.focus?.goal;
  return {
    title: title || parts.find((part) => part.title)?.title || '',
    tldr: [],
    sections: mergeSections(parts.flatMap((part) => part.sections)),
    resources: uniqueResources(parts.flatMap((part) => part.resources)),
    segments: parts.flatMap((part) => part.segments ?? []).sort((a, b) => a.start - b.start),
    focus: goal ? { goal, points: uniquePoints(parts.flatMap((part) => part.focus?.points ?? [])) } : null,
    verdict: null,
  };
}
