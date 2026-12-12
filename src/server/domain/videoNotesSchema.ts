import { parseTimestamp, type VideoNotes } from '../../shared/domain/videoNotes';

/**
 * The shape the model must answer with.
 *
 * Every time is written as minutes and seconds, like 12:22, because that is
 * how the model reads the clock of a video. We turn it into seconds.
 */
const TIME = { type: 'string', description: 'minutes and seconds, like 12:22' };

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
          points: {
            type: 'array',
            items: {
              type: 'object',
              properties: { t: TIME, text: { type: 'string' } },
              required: ['t', 'text'],
            },
          },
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
  },
  required: ['title', 'tldr', 'sections', 'resources'],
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
      points: asArray(section.points)
        .filter(isRecord)
        .filter((point) => typeof point.text === 'string')
        .map((point) => ({ t: parseTimestamp(point.t), text: asText(point.text) })),
    })),
    resources: asArray(data.resources)
      .filter(isRecord)
      .filter((resource) => typeof resource.label === 'string')
      .map((resource) => ({
        t: parseTimestamp(resource.t),
        label: asText(resource.label),
        url: typeof resource.url === 'string' ? resource.url : undefined,
      })),
  };
}
