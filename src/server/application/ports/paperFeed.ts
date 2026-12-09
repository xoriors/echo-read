import type { PaperCandidate, PaperFeedName } from '../../../shared/domain/paperDiscovery';

/**
 * Driven port: somewhere new papers are listed.
 *
 * Each feed is asked independently and may fail independently — discovery
 * shows what the others found rather than nothing.
 */
export interface PaperFeed {
  readonly name: PaperFeedName;
  recent(options: { categories: readonly string[] }): Promise<PaperCandidate[]>;
}
