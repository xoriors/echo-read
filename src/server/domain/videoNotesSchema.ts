import { parseTimestamp, type VideoNotes, type VideoPoint } from '../../shared/domain/videoNotes';
import type { SegmentKind, VerdictCall, VideoSegment, VideoVerdict } from '../../shared/domain/videoSegments';

/**
 * The shape the model must answer with.
 *
 * Every time is written as minutes and seconds, like 12:22, because that is
 * how the model reads the clock of a video. We turn it into seconds.
 */
const TIME = { type: 'string', description: 'minutes and seconds, like 12:22' };

const POINT = {
  type: 'object',
  properties: {
    t: TIME,
    text: { type: 'string' },
    code: { type: 'string', description: 'code or a command shown on screen, verbatim; only when the point is about it' },
  },
  required: ['t', 'text'],
};

const SEGMENT_KINDS: readonly SegmentKind[] = ['content', 'intro', 'outro', 'sponsor', 'self_promo', 'filler', 'tangent'];
const VERDICT_CALLS: readonly VerdictCall[] = ['watch', 'skim', 'skip'];

const SEGMENTS = {
  type: 'array',
  items: {
    type: 'object',
    properties: { start: TIME, end: TIME, kind: { type: 'string', enum: [...SEGMENT_KINDS] } },
    required: ['start', 'end', 'kind'],
  },
};

const VERDICT = {
  type: 'object',
  properties: {
    call: { type: 'string', enum: [...VERDICT_CALLS] },
    reason: { type: 'string' },
    watchOnly: {
      type: 'array',
      items: {
        type: 'object',
        properties: { start: TIME, end: TIME, why: { type: 'string' } },
        required: ['start', 'end', 'why'],
      },
    },
  },
  required: ['call', 'reason', 'watchOnly'],
};

/** Only asked for when the reader gave a goal. */
const FOCUS = {
  type: 'object',
  properties: { points: { type: 'array', items: POINT } },
  required: ['points'],
};

export const VIDEO_NOTES_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    tldr: { type: 'array', items: { type: 'string' } },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          start: TIME,
          end: TIME,
          title: { type: 'string' },
          points: { type: 'array', items: POINT },
        },
        required: ['start', 'end', 'title', 'points'],
      },
    },
    resources: {
      type: 'array',
      items: {
        type: 'object',
        properties: { t: TIME, label: { type: 'string' }, url: { type: 'string' } },
        required: ['t', 'label'],
      },
    },
    segments: SEGMENTS,
    verdict: VERDICT,
  },
  required: ['title', 'tldr', 'sections', 'resources', 'segments', 'verdict'],
};

/** The same, with the block that answers the reader's goal first. */
export const VIDEO_NOTES_WITH_FOCUS_SCHEMA = {
  ...VIDEO_NOTES_RESPONSE_SCHEMA,
  properties: { focus: FOCUS, ...VIDEO_NOTES_RESPONSE_SCHEMA.properties },
  required: ['focus', ...VIDEO_NOTES_RESPONSE_SCHEMA.required],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parsePoints(value: unknown): VideoPoint[] {
  return asArray(value)
    .filter(isRecord)
    .filter((point) => typeof point.text === 'string')
    .map((point) => {
      const code = asText(point.code);
      return { t: parseTimestamp(point.t), text: asText(point.text), ...(code.trim() ? { code } : {}) };
    });
}

function parseSegments(value: unknown): VideoSegment[] {
  return asArray(value)
    .filter(isRecord)
    .filter((segment) => SEGMENT_KINDS.includes(segment.kind as SegmentKind))
    .map((segment) => ({
      start: parseTimestamp(segment.start),
      end: parseTimestamp(segment.end),
      kind: segment.kind as SegmentKind,
    }));
}

function parseVerdict(value: unknown): VideoVerdict | null {
  if (!isRecord(value) || !VERDICT_CALLS.includes(value.call as VerdictCall)) return null;
  return {
    call: value.call as VerdictCall,
    reason: asText(value.reason),
    watchOnly: asArray(value.watchOnly)
      .filter(isRecord)
      .map((range) => ({ start: parseTimestamp(range.start), end: parseTimestamp(range.end), why: asText(range.why) })),
  };
}

// The response schema guides the model; it does not validate its output.
// Keep usable entries when only part of the response has the right shape.
export function parseVideoNotes(text: string): VideoNotes | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;

  return {
    title: asText(data.title),
    tldr: asArray(data.tldr).filter((line): line is string => typeof line === 'string'),
    sections: asArray(data.sections).filter(isRecord).map((section) => ({
      start: parseTimestamp(section.start),
      end: parseTimestamp(section.end),
      title: asText(section.title),
      points: parsePoints(section.points),
    })),
    resources: asArray(data.resources)
      .filter(isRecord)
      .filter((resource) => typeof resource.label === 'string')
      .map((resource) => ({
        t: parseTimestamp(resource.t),
        label: asText(resource.label),
        url: typeof resource.url === 'string' ? resource.url : undefined,
      })),
    segments: parseSegments(data.segments),
    verdict: parseVerdict(data.verdict),
    // The goal is the reader's, not the model's; the caller fills it in.
    focus: isRecord(data.focus) ? { goal: '', points: parsePoints(data.focus.points) } : null,
  };
}
