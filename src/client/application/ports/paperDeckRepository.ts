import type { PaperDecks } from '../../domain/paperDecks';

/** Driven port: where decks made for papers are kept between visits. */
export interface PaperDeckRepository {
  read(): PaperDecks;
  write(decks: PaperDecks): void;
}
