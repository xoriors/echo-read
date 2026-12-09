/**
 * The shape a paper brief is demanded in.
 *
 * Structured rather than prose because the brief is rendered in layers, each
 * claim carries citations the server checks, and a malformed layer would
 * otherwise have nowhere to be caught. Citations are section ids from the
 * outline the model is shown; the use case discards any it cannot find.
 */
const point = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    sectionIds: { type: 'array', items: { type: 'string' } },
  },
  required: ['text', 'sectionIds'],
} as const;

export const PAPER_BRIEF_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    tldr: { type: 'string' },
    summary: { type: 'string' },
    sectionNotes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sectionId: { type: 'string' },
          heading: { type: 'string' },
          points: { type: 'array', items: { type: 'string' } },
        },
        required: ['sectionId', 'heading', 'points'],
      },
    },
    lessons: { type: 'array', items: point },
    practical: { type: 'array', items: point },
    limitations: { type: 'array', items: point },
    openQuestions: { type: 'array', items: point },
    keyTerms: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          term: { type: 'string' },
          definition: { type: 'string' },
          sectionId: { type: 'string' },
        },
        required: ['term', 'definition'],
      },
    },
  },
  required: ['tldr', 'summary', 'sectionNotes', 'lessons', 'practical', 'limitations', 'openQuestions', 'keyTerms'],
} as const;

/** What the model returns, before verification. */
export interface RawPaperBrief {
  tldr: string;
  summary: string;
  sectionNotes: Array<{ sectionId: string; heading: string; points: string[] }>;
  lessons: RawPoint[];
  practical: RawPoint[];
  limitations: RawPoint[];
  openQuestions: RawPoint[];
  keyTerms: Array<{ term: string; definition: string; sectionId?: string }>;
}

export interface RawPoint {
  text: string;
  sectionIds: string[];
}
