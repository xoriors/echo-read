import type { VideoNotes } from '../../shared/domain/videoNotes';

/**
 * The shape the model must answer with.
 *
 * Every time is a whole number of seconds, easier and safer to read than a text like 12:22.
 */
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
          start: { type: 'integer' },
          end: { type: 'integer' },
          title: { type: 'string' },
          points: {
            type: 'array',
            items: {
              type: 'object',
              properties: { t: { type: 'integer' }, text: { type: 'string' } },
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
        properties: { t: { type: 'integer' }, label: { type: 'string' }, url: { type: 'string' } },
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
    start?: number;
    end?: number;
    title?: string;
    points?: Array<{ t?: number; text?: string }>;
  }>;
  resources?: Array<{ t?: number; label?: string; url?: string }>;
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
      start: Number(section.start),
      end: Number(section.end),
      title: section.title ?? '',
      points: (section.points ?? []).map((point) => ({ t: Number(point.t), text: point.text ?? '' })),
    })),
    resources: (data.resources ?? []).map((resource) => ({
      t: Number(resource.t),
      label: resource.label ?? '',
      url: resource.url,
    })),
  };
}
