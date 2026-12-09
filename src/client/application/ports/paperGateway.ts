import type { PaperBrief } from '../../../shared/domain/paperBrief';
import type { DiscoveryRequest, DiscoveryResult, ReadingListItem } from '../../../shared/domain/paperDiscovery';

/** Driven port: discovery and the reader's paper reading list. */
export interface PaperGateway {
  discover(request: DiscoveryRequest): Promise<DiscoveryResult>;
  readingList(): Promise<ReadingListItem[]>;
  add(papers: ReadonlyArray<{ arxivId: string; title: string }>): Promise<ReadingListItem[]>;
  remove(arxivId: string): Promise<ReadingListItem[]>;
  /** A finished brief from the list. Opening it marks it seen. */
  brief(arxivId: string): Promise<PaperBrief>;
}
