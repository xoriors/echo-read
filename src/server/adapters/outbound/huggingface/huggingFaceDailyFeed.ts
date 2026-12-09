import { UpstreamError } from '../../../../shared/domain/errors';
import type { PaperCandidate } from '../../../../shared/domain/paperDiscovery';
import type { PaperFeed } from '../../../application/ports/paperFeed';
import { parseHuggingFaceDaily } from '../../../domain/paperFeeds';

const DAILY_PAPERS = 'https://huggingface.co/api/daily_papers?limit=100';

/**
 * Hugging Face's daily papers: AI papers people submitted and upvoted.
 * Not filtered by category — the community already did the filtering.
 */
export class HuggingFaceDailyFeed implements PaperFeed {
  readonly name = 'huggingface' as const;

  async recent(): Promise<PaperCandidate[]> {
    const response = await fetch(DAILY_PAPERS, {
      headers: { Accept: 'application/json', 'User-Agent': 'EchoRead/1.0 (paper discovery)' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new UpstreamError(`Hugging Face papers answered ${response.status}.`, 502);
    return parseHuggingFaceDaily(await response.json());
  }
}
