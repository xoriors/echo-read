import type { PaperFigure } from '../../shared/domain/paperBrief';
import type { PaperDiagram } from '../../shared/domain/paperChat';
import type { PaperDeck, PaperSlide } from '../../shared/domain/paperSlides';

/**
 * Decks made for papers, kept per paper version (keyed like conversations,
 * by `chatKey`). A deck is a model call worth a few cents, so it is made once
 * and kept, not made again every time the brief is opened.
 */
export interface PaperDecks {
  byPaper: Record<string, PaperDeck>;
}

export const EMPTY_PAPER_DECKS: PaperDecks = { byPaper: {} };

/** Decks kept, most recently made first. */
export const PAPER_DECKS_LIMIT = 30;

/** Adds or replaces one paper's deck, keeping only the most recent ones overall. */
export function withDeck(decks: PaperDecks, key: string, deck: PaperDeck): PaperDecks {
  const kept = Object.entries({ ...decks.byPaper, [key]: deck })
    .sort(([, a], [, b]) => b.madeAt.localeCompare(a.madeAt))
    .slice(0, PAPER_DECKS_LIMIT);
  return { byPaper: Object.fromEntries(kept) };
}

/** Reads stored decks defensively: anything malformed is dropped, not thrown. */
export function parsePaperDecks(raw: unknown): PaperDecks {
  const byPaper = (raw as { byPaper?: unknown } | null)?.byPaper;
  if (!byPaper || typeof byPaper !== 'object') return EMPTY_PAPER_DECKS;

  const entries = Object.entries(byPaper as Record<string, unknown>).flatMap(([key, value]) => {
    const deck = deckOf(value);
    return deck ? [[key, deck] as const] : [];
  });
  return { byPaper: Object.fromEntries(entries) };
}

function deckOf(raw: unknown): PaperDeck | null {
  const deck = raw as Partial<Record<keyof PaperDeck, unknown>> | null;
  if (!deck || typeof deck !== 'object' || !Array.isArray(deck.slides) || typeof deck.madeAt !== 'string') return null;
  const slides = deck.slides.flatMap((slide): PaperSlide[] => {
    const clean = slideOf(slide);
    return clean ? [clean] : [];
  });
  if (slides.length === 0) return null;

  const notes = deck.figureNotes && typeof deck.figureNotes === 'object' ? (deck.figureNotes as Record<string, unknown>) : {};
  const figureNotes = Object.fromEntries(Object.entries(notes).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  return { slides, figureNotes, madeAt: deck.madeAt };
}

/** One stored card, with every field the page dereferences checked. */
function slideOf(raw: unknown): PaperSlide | null {
  const slide = raw as Partial<Record<keyof PaperSlide, unknown>> | null;
  if (!slide || typeof slide !== 'object' || typeof slide.title !== 'string' || typeof slide.narration !== 'string') return null;
  const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

  const figure = slide.figure as Partial<PaperFigure> | null | undefined;
  const diagram = slide.diagram as Partial<PaperDiagram> | null | undefined;
  return {
    title: slide.title,
    points: strings(slide.points),
    narration: slide.narration,
    sectionIds: strings(slide.sectionIds),
    figure:
      figure && typeof figure.id === 'string' && typeof figure.url === 'string' && onArxiv(figure.url) && Array.isArray(figure.images)
        ? {
            id: figure.id,
            kind: figure.kind === 'table' || figure.kind === 'algorithm' ? figure.kind : 'figure',
            label: typeof figure.label === 'string' ? figure.label : '',
            caption: typeof figure.caption === 'string' ? figure.caption : '',
            sectionId: typeof figure.sectionId === 'string' ? figure.sectionId : null,
            url: figure.url,
            images: strings(figure.images).filter(onArxiv),
            rows: Array.isArray(figure.rows) ? figure.rows.filter(Array.isArray).map(strings) : [],
            lines: strings(figure.lines),
          }
        : null,
    diagram: diagram && typeof diagram.title === 'string' && typeof diagram.mermaid === 'string' ? { title: diagram.title, mermaid: diagram.mermaid } : null,
  };
}

/** Links and images a stored deck may carry: only arXiv's own, as the server sends them. */
function onArxiv(url: string): boolean {
  return url.startsWith('https://arxiv.org/');
}
