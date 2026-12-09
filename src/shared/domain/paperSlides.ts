import type { PaperFigure } from './paperBrief';
import type { PaperDiagram } from './paperChat';

/**
 * One card of a paper's narrated deck.
 *
 * A card shows a few short points and at most one picture: one of the paper's
 * own figures, or a diagram drawn for it. Its narration is what is said while
 * it is on screen, so the points stay short and the voice carries the detail.
 */
export interface PaperSlide {
  title: string;
  points: string[];
  narration: string;
  /** Sections of the paper the card rests on, checked against its outline. */
  sectionIds: string[];
  figure: PaperFigure | null;
  diagram: PaperDiagram | null;
}

/** A paper's deck, and a plain-English line for each figure it could read. */
export interface PaperDeck {
  slides: PaperSlide[];
  /** "What this shows", keyed by figure id. */
  figureNotes: Record<string, string>;
  madeAt: string;
}

/** Cards in a deck: enough for problem to takeaways, short enough to swipe through. */
export const MAX_SLIDES = 10;
export const MAX_POINTS_PER_SLIDE = 4;

/**
 * The deck as one script for the player, and where each card's narration
 * starts in it, so the deck can follow the voice and Listen can start from
 * any card.
 */
export function deckScript(deck: Pick<PaperDeck, 'slides'>): { script: string; offsets: number[] } {
  const offsets: number[] = [];
  let script = '';
  for (const slide of deck.slides) {
    if (script) script += '\n\n';
    offsets.push(script.length);
    script += slide.narration.trim();
  }
  return { script, offsets };
}

/** The card being narrated at a point of the script, given as a 0–1 progress. */
export function slideAt(offsets: readonly number[], scriptLength: number, progress: number): number {
  const character = progress * scriptLength;
  let current = 0;
  for (let index = 0; index < offsets.length; index++) {
    if (offsets[index] <= character) current = index;
    else break;
  }
  return current;
}
