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

// the answer as it can arrive, with parts missing
interface RawNotes {
  title?: string;
  tldr?: string[];
  sections?: Array<{
    start?: string | number;
    end?: string | number;
    title?: string;
    points?: Array<{ t?: string | number; text?: string }>;
  }>;
  resources?: Array<{ t?: string | number; label?: string; url?: string }>;
}

// reads the answer of the model, gives null when it is not json
export function parseVideoNotes(text: string): VideoNotes | null {
  let data: RawNotes | null;
  try {
    data = JSON.parse(text) as RawNotes | null;
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;

  return {
    title: data.title ?? '',
    tldr: data.tldr ?? [],
    sections: (data.sections ?? []).map((section) => ({
      start: parseTimestamp(section.start),
      end: parseTimestamp(section.end),
      title: section.title ?? '',
      points: (section.points ?? []).map((point) => ({ t: parseTimestamp(point.t), text: point.text ?? '' })),
    })),
    resources: (data.resources ?? []).map((resource) => ({
      t: parseTimestamp(resource.t),
      label: resource.label ?? '',
      url: resource.url,
    })),
  };
}
