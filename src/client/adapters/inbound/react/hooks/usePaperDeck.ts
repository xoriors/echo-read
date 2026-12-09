import { useCallback, useSyncExternalStore } from 'react';

import { messageOf } from '../../../../../shared/domain/errors';
import type { PaperBrief } from '../../../../../shared/domain/paperBrief';
import type { PaperDeck } from '../../../../../shared/domain/paperSlides';
import { chatKey } from '../../../../domain/paperChats';
import { withDeck } from '../../../../domain/paperDecks';
import { useContainer } from '../ContainerContext';

export interface PaperDeckState {
  deck: PaperDeck | null;
  making: boolean;
  error: string | null;
  /** Makes the deck, or makes it again. Ignored while one is being made. */
  make: () => void;
}

/**
 * What is being made and what failed, by paper. Shared by every view of a
 * paper (the slides and the figure notes both come from one deck), and kept
 * across remounts so leaving a paper and coming back still shows it waiting.
 */
const making = new Set<string>();
const failures = new Map<string, string>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version++;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One paper's deck: read from storage, made on request, shared by the slides and the figure gallery. */
export function usePaperDeck(brief: PaperBrief): PaperDeckState {
  const { papers, paperDecks } = useContainer();
  const key = chatKey(brief);

  // The version makes a change seen; storage is read afresh so another tab's deck shows too.
  useSyncExternalStore(subscribe, () => version);
  const deck = paperDecks.read().byPaper[key] ?? null;

  const make = useCallback(() => {
    if (making.has(key)) return;
    making.add(key);
    failures.delete(key);
    changed();
    papers
      .slides(key)
      .then((made) => paperDecks.write(withDeck(paperDecks.read(), key, made)))
      .catch((failure: unknown) => failures.set(key, messageOf(failure, 'The slides could not be made.')))
      .finally(() => {
        making.delete(key);
        changed();
      });
  }, [key, paperDecks, papers]);

  return { deck, making: making.has(key), error: failures.get(key) ?? null, make };
}
