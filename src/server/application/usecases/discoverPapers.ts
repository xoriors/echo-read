import { UpstreamError } from '../../../shared/domain/errors';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_INTERESTS,
  isArxivCategory,
  type DiscoveryResult,
  type PaperFeedName,
} from '../../../shared/domain/paperDiscovery';
import {
  MAX_RANKED_CANDIDATES,
  PAPER_RANKING_RESPONSE_SCHEMA,
  applyRanking,
  byPopularity,
  mergeCandidates,
  paperRankingPrompt,
  type RawRanking,
} from '../../domain/paperFeeds';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { PaperFeed } from '../ports/paperFeed';

export interface DiscoverPapersCommand {
  interests?: string;
  categories?: readonly string[];
}

const MAX_INTERESTS_CHARACTERS = 500;
const MAX_CATEGORIES = 8;

/**
 * Finds the recent papers most worth this reader's attention.
 *
 * Feeds are read in parallel and any of them may fail: a list from one source
 * is more useful than an error. The model then ranks a popularity-ordered
 * shortlist against the reader's interests; if ranking fails, the shortlist
 * is returned in popularity order and says so, rather than failing the run.
 */
export class DiscoverPapersUseCase {
  constructor(
    private readonly feeds: readonly PaperFeed[],
    private readonly analyzer: ContentAnalyzer,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute({ interests, categories }: DiscoverPapersCommand): Promise<DiscoveryResult> {
    const focus = (interests ?? '').trim().slice(0, MAX_INTERESTS_CHARACTERS) || DEFAULT_INTERESTS;
    const wanted = (categories?.length ? categories : DEFAULT_CATEGORIES)
      .map((category) => category.trim())
      .filter(isArxivCategory)
      .slice(0, MAX_CATEGORIES);

    const settled = await Promise.allSettled(this.feeds.map((feed) => feed.recent({ categories: wanted })));
    const unavailableFeeds: PaperFeedName[] = [];
    const lists = settled.flatMap((outcome, index) => {
      if (outcome.status === 'fulfilled') return [outcome.value];
      unavailableFeeds.push(this.feeds[index].name);
      this.logger.warn('Paper feed unavailable', { feed: this.feeds[index].name, reason: String(outcome.reason) });
      return [];
    });

    if (lists.length === 0) {
      throw new UpstreamError('No paper feed could be reached just now. Please try again in a minute.', 502);
    }

    const shortlist = mergeCandidates(lists).sort(byPopularity).slice(0, MAX_RANKED_CANDIDATES);
    let ranking: RawRanking | null = null;

    if (shortlist.length > 0) {
      try {
        const result = await this.analyzer.analyze({
          prompt: paperRankingPrompt(focus, shortlist),
          responseSchema: PAPER_RANKING_RESPONSE_SCHEMA,
        });
        ranking = result.incomplete ? null : (JSON.parse(result.text) as RawRanking);
      } catch (error) {
        this.logger.warn('Ranking papers failed; falling back to popularity', { reason: (error as Error).message });
      }
    }

    const papers = applyRanking(shortlist, ranking);
    return {
      papers,
      unavailableFeeds,
      ranked: papers.some((paper) => paper.score !== null),
      generatedAt: this.now().toISOString(),
    };
  }
}
