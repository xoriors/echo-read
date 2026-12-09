import type { PaperBrief } from '../../../shared/domain/paperBrief';
import type { PaperChatAction, PaperChatTurn } from '../../../shared/domain/paperChat';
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
  ask(request: {
    paper: string;
    question: string;
    action?: PaperChatAction;
    history: ReadonlyArray<Pick<PaperChatTurn, 'role' | 'text'>>;
    deep?: boolean;
  }): Promise<PaperChatTurn>;
}
