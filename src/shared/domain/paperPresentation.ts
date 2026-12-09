import { authorLine, type PaperBrief, type PaperFigure } from './paperBrief';
import type { PaperDeck, PaperSlide } from './paperSlides';

/**
 * A paper's deck laid out as a presentation: a title page, the narrated
 * cards, and a closing page that points to the paper. The full-screen view
 * and the PowerPoint export both walk this list, so they show the same pages.
 */
export type PresentationPage =
  | { kind: 'title' }
  | { kind: 'slide'; slide: PaperSlide; /** Its index in the deck, which is what the voice follows. */ deckIndex: number }
  | { kind: 'end' };

export function presentationPages(deck: Pick<PaperDeck, 'slides'>): PresentationPage[] {
  return [{ kind: 'title' }, ...deck.slides.map((slide, deckIndex) => ({ kind: 'slide' as const, slide, deckIndex })), { kind: 'end' }];
}

/** The page that shows a deck card. */
export function pageOfSlide(deckIndex: number): number {
  return deckIndex + 1;
}

/** What the title page says under the paper's title. */
export function presentationByline(brief: Pick<PaperBrief, 'paper'>): string {
  const { paper } = brief;
  const year = paper.published?.slice(0, 4);
  return [authorLine(paper.authors), year, `arXiv:${paper.arxivId}${paper.version ? `v${paper.version}` : ''}`].filter(Boolean).join(' · ');
}

/** Rows and columns a slide can hold before a table stops being readable. */
export const SLIDE_TABLE_MAX_ROWS = 10;
export const SLIDE_TABLE_MAX_COLUMNS = 7;

/**
 * A table cut down to what fits on a slide, with every row as wide as the
 * widest kept one; `cut` says whether anything was left out, so the slide can
 * point to the full table.
 */
export function slideTable(figure: Pick<PaperFigure, 'rows'>): { rows: string[][]; cut: boolean } {
  const kept = figure.rows.slice(0, SLIDE_TABLE_MAX_ROWS).map((row) => row.slice(0, SLIDE_TABLE_MAX_COLUMNS));
  const width = Math.max(0, ...kept.map((row) => row.length));
  const rows = kept.map((row) => [...row, ...Array<string>(width - row.length).fill('')]);
  const cut = figure.rows.length > SLIDE_TABLE_MAX_ROWS || figure.rows.some((row) => row.length > SLIDE_TABLE_MAX_COLUMNS);
  return { rows, cut };
}

/** Lines of an algorithm a slide can hold. */
export const SLIDE_ALGORITHM_MAX_LINES = 18;

/** A file name for the exported deck: the arXiv id and a short form of the title. */
export function presentationFileName(brief: Pick<PaperBrief, 'paper'>, extension: string): string {
  const title = brief.paper.title
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .slice(0, 8)
    .join(' ');
  return `${brief.paper.arxivId}${title ? ` ${title}` : ''}.${extension}`;
}

/** Fits a picture of the given size inside a box, centred, keeping its shape. */
export function fitInside(
  size: { width: number; height: number },
  box: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number } {
  if (size.width <= 0 || size.height <= 0) return box;
  const scale = Math.min(box.w / size.width, box.h / size.height);
  const w = size.width * scale;
  const h = size.height * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}
