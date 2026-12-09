import type { PaperFigure } from '../../shared/domain/paperBrief';
import { figureName } from '../../shared/domain/paperBrief';
import { keepKnownCitations } from '../../shared/domain/paperChat';
import { MAX_POINTS_PER_SLIDE, MAX_SLIDES, type PaperSlide } from '../../shared/domain/paperSlides';
import { diagramFrom } from './paperChat';
import type { Prompt } from './prompts';

/**
 * The shape a deck is demanded in. Every field is required, with empty values
 * for "none", because optional fields are where models drift.
 */
export const PAPER_SLIDES_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    slides: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          points: { type: 'array', items: { type: 'string' } },
          narration: { type: 'string' },
          sectionIds: { type: 'array', items: { type: 'string' } },
          figureId: { type: 'string' },
          diagramTitle: { type: 'string' },
          diagramMermaid: { type: 'string' },
        },
        required: ['title', 'points', 'narration', 'sectionIds', 'figureId', 'diagramTitle', 'diagramMermaid'],
      },
    },
    figureNotes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { figureId: { type: 'string' }, note: { type: 'string' } },
        required: ['figureId', 'note'],
      },
    },
  },
  required: ['slides', 'figureNotes'],
} as const;

export interface RawPaperDeck {
  slides?: unknown;
  figureNotes?: unknown;
}

export interface PaperSlidesContext {
  title: string;
  authors: string[];
  abstract: string;
  /** Section-marked text; absent when the paper is attached as a PDF. */
  sectionedText?: string;
  figures: readonly PaperFigure[];
}

/** Longest caption sent per figure: enough to know what it shows. */
const CAPTION_CHARACTERS = 400;

export function paperSlidesPrompt({ title, authors, abstract, sectionedText, figures }: PaperSlidesContext): Prompt {
  const figureList = figures.length
    ? `The paper's figures, tables and algorithms, by id:\n${figures
        .map((figure) => `- ${figure.id} (${figureName(figure)}): ${figure.caption.slice(0, CAPTION_CHARACTERS)}`)
        .join('\n')}`
    : 'The paper has no figures you can show: leave every "figureId" empty and return no figure notes.';
  const sections = sectionedText
    ? `Each section of the text above starts with a marker in square brackets holding its id, e.g. "[S3.SS2] 3.2 Methods". Put the ids of the sections each card rests on in its "sectionIds", exactly as in the markers. Never invent an id.`
    : 'The paper is attached as a PDF and has no section ids: leave every "sectionIds" empty.';

  return {
    systemInstruction: [
      'You turn one research paper into a short narrated slide deck for a busy engineer.',
      'Each card shows a few short points while a voice explains it, like a good conference talk.',
      'You are concrete: name the method, baselines, datasets and the key numbers. You never invent results.',
    ].join(' '),
    userPrompt: `${sectionedText ? `Paper text:\n${sectionedText}\n\n` : ''}Make a deck for this paper as JSON matching the supplied schema.

Title: ${title}
Authors: ${authors.join(', ') || 'unknown'}
Abstract: ${abstract || 'not available'}

${figureList}

The deck has 6 to 8 cards, in this order: the problem and why it matters; the key idea; how the method works (one or two cards); the results; limitations and open questions; what to take away.

Fields of each card:
- "title": 2 to 7 words.
- "points": 2 to ${MAX_POINTS_PER_SLIDE} short points, each under 15 words. No Markdown, no citations.
- "narration": what the voice says while the card is shown, 50 to 110 words of natural spoken English that explains the points rather than reading them. Mathematics in words. No citations, no lists, no "on this slide". The first card's narration opens by naming the paper.
- "sectionIds": as below.
- "figureId": the id of one figure, table or algorithm from the list that this card is about, when one truly shows it (for example the main results table or the architecture figure); otherwise empty. Use each one at most once.
- "diagramTitle" and "diagramMermaid": only on a method card with no figure, a diagram of how the method works; otherwise empty. A Mermaid flowchart: the first line is "flowchart LR" or "flowchart TD"; at most 12 nodes; short node ids; every label in double quotes inside brackets, e.g. A["Encoder"] --> B["Decoder"]; edge labels as -- "label" -->; no styling, classes or comments. Every box must be something the paper describes.

"figureNotes": for each figure, table and algorithm in the list, one plain-English sentence of under 30 words on what it shows and why it matters, as you would say it to a colleague. Skip any you cannot explain from the paper.

${sections}`.trim(),
  };
}

/** The deck the model returned, kept to what can be shown and checked. */
export function deckFrom(
  raw: RawPaperDeck,
  figures: readonly PaperFigure[],
  knownSections: ReadonlySet<string>,
): { slides: PaperSlide[]; figureNotes: Record<string, string> } {
  const byId = new Map(figures.map((figure) => [figure.id, figure]));
  const used = new Set<string>();

  const slides = (Array.isArray(raw.slides) ? raw.slides : []).flatMap((item): PaperSlide[] => {
    const card = (item ?? {}) as Record<string, unknown>;
    const narration = spoken(card.narration);
    const title = text(card.title);
    if (!title || !narration) return [];

    const figureId = text(card.figureId);
    const figure = figureId && !used.has(figureId) ? (byId.get(figureId) ?? null) : null;
    if (figure) used.add(figure.id);
    return [
      {
        title,
        points: strings(card.points)
          .map((point) => keepKnownCitations(point, new Set()).text.trim())
          .filter(Boolean)
          .slice(0, MAX_POINTS_PER_SLIDE),
        narration,
        sectionIds: [...new Set(strings(card.sectionIds).filter((id) => knownSections.has(id)))],
        figure,
        // A card shows one picture: the paper's own beats a drawn one.
        diagram: figure ? null : diagramFrom(card.diagramTitle, card.diagramMermaid),
      },
    ];
  });

  const figureNotes: Record<string, string> = {};
  for (const item of Array.isArray(raw.figureNotes) ? raw.figureNotes : []) {
    const entry = (item ?? {}) as Record<string, unknown>;
    const id = text(entry.figureId);
    const note = spoken(entry.note);
    if (id && note && byId.has(id)) figureNotes[id] = note;
  }

  return { slides: slides.slice(0, MAX_SLIDES), figureNotes };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()) : [];
}

/** Spoken text carries no citation markers, whatever the model wrote. */
function spoken(value: unknown): string {
  return keepKnownCitations(text(value), new Set())
    .text.replace(/[ \t]{2,}/g, ' ')
    .trim();
}
