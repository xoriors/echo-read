import { UpstreamError } from '../../../../shared/domain/errors';
import { isArxivCategory, type PaperCandidate } from '../../../../shared/domain/paperDiscovery';
import type { PaperFeed } from '../../../application/ports/paperFeed';
import { parseArxivEntries } from '../../../domain/arxivAtom';
import { candidateFromArxiv } from '../../../domain/paperFeeds';

/** Newest submissions per request. The API is slow past a few hundred. */
const MAX_RESULTS = 60;

/** The newest submissions in the reader's arXiv categories. */
export class ArxivListingFeed implements PaperFeed {
  readonly name = 'arxiv' as const;

  async recent({ categories }: { categories: readonly string[] }): Promise<PaperCandidate[]> {
    const valid = categories.filter(isArxivCategory);
    if (valid.length === 0) return [];

    const query = valid.map((category) => `cat:${category}`).join(' OR ');
    const url =
      `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(query)}` +
      `&sortBy=submittedDate&sortOrder=descending&max_results=${MAX_RESULTS}`;

    const response = await fetch(url, {
      headers: { 'User-Agent': 'EchoRead/1.0 (paper discovery; +https://github.com/xoriors/echo-read)' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new UpstreamError(`The arXiv API answered ${response.status}.`, 502);
    return parseArxivEntries(await response.text()).map(candidateFromArxiv);
  }
}
