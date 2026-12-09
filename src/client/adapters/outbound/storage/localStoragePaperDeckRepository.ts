import type { PaperDeckRepository } from '../../../application/ports/paperDeckRepository';
import { EMPTY_PAPER_DECKS, parsePaperDecks, type PaperDecks } from '../../../domain/paperDecks';
import { LocalStorageRecord } from './localStorageRecord';
import { safeStorage } from './safeStorage';

export const PAPER_DECKS_STORAGE_KEY = 'echoread.paperDecks.v1';

/** Decks made for papers that survive a refresh. */
export class LocalStoragePaperDeckRepository extends LocalStorageRecord<PaperDecks> implements PaperDeckRepository {
  constructor(storage: Storage | null = safeStorage(), key: string = PAPER_DECKS_STORAGE_KEY) {
    super(key, parsePaperDecks, EMPTY_PAPER_DECKS, storage);
  }
}
