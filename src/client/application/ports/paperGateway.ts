import type { PaperBrief, PaperFigure } from '../../../shared/domain/paperBrief';
import type { AskPaperRequest } from '../../../shared/contracts/api';
import type { PaperChatTurn } from '../../../shared/domain/paperChat';
import type { PaperDeck } from '../../../shared/domain/paperSlides';
import type { DiscoveryRequest, DiscoveryResult, ReadingListItem } from '../../../shared/domain/paperDiscovery';

/** Driven port: discovery and the reader's paper reading list. */
export interface PaperGateway {
  discover(request: DiscoveryRequest): Promise<DiscoveryResult>;
  readingList(): Promise<ReadingListItem[]>;
  add(papers: ReadonlyArray<{ arxivId: string; title: string }>): Promise<ReadingListItem[]>;
  remove(arxivId: string): Promise<ReadingListItem[]>;
  /** A finished brief from the list. Opening it marks it seen. */
  brief(arxivId: string): Promise<PaperBrief>;
  /** Asks a question of one paper (`2512.24601v3`), with the conversation so far. */
  ask(request: AskPaperRequest): Promise<PaperChatTurn>;
  /** The figures, tables and algorithms of one paper version (`2512.24601v3`). */
  figures(paper: string): Promise<PaperFigure[]>;
  /** Makes a narrated deck of one paper version, with a plain-English note per figure. */
  slides(paper: string): Promise<PaperDeck>;
  /** The Google client id for "Open in Google Slides", or null when it is not set up. */
  googleClientId(): Promise<string | null>;
}
