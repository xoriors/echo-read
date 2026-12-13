import { ContentUnavailableError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import { groundingSourceOf } from '../../../shared/domain/groundingSource';
import { isSummaryMode, type ReadMode } from '../../../shared/domain/readMode';
import { splitArticleIntoParts } from '../../domain/articleParts';
import { contentDocument, hasReadableText, type ContentDocument } from '../../domain/contentDocument';
import { articleCleanupPrompt, articlePrompt } from '../../domain/prompts';
import type { ArticleFetcher } from '../ports/articleFetcher';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { ProcessedContentCache } from '../ports/processedContentCache';
import { cachedResult } from '../processedCache';

/** Bump when the article prompts change, so old results are not served. */
export const ARTICLE_CACHE_VERSION = 1;

/** Pages change, so a stored article is read again after a week. */
export const ARTICLE_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Parts of a long article cleaned at once.
 *
 * Same reasoning as the study pack's batches: enough to keep a long read
 * moving, few enough not to trip the provider's rate limits.
 */
export const CLEANUP_CONCURRENCY = 3;

export interface ReadArticleCommand {
  url: string;
  readMode: ReadMode;
}

/**
 * Scrape a page, then have the model turn it into listenable prose.
 *
 * The two halves are deliberately separate ports: swapping the scraper (or the
 * model) is a wiring change in the composition root, not a change here.
 */
export class ReadArticleUseCase {
  constructor(
    private readonly fetcher: ArticleFetcher,
    private readonly analyzer: ContentAnalyzer,
    private readonly logger: Logger,
    private readonly cache?: ProcessedContentCache,
  ) {}

  async execute({ url, readMode }: ReadArticleCommand): Promise<ContentDocument> {
    if (!url?.trim()) throw new ValidationError('URL is required');

    return cachedResult(
      this.cache,
      this.logger,
      { kind: 'article', key: `v${ARTICLE_CACHE_VERSION}|${readMode}|${url.trim()}`, maxAgeMs: ARTICLE_CACHE_MAX_AGE_MS },
      () => this.read(url, readMode),
    );
  }

  private async read(url: string, readMode: ReadMode): Promise<ContentDocument> {

    const article = await this.fetcher.fetch(url);
    if (!article) {
      throw new ContentUnavailableError(
        'Could not extract sufficient content from the URL. It might be behind a hard paywall or bot protection.',
      );
    }

    this.logger.info('Article retrieved', {
      url,
      characters: article.text.length,
      retrievedBy: article.retrievedBy,
    });

    const text = isSummaryMode(readMode)
      ? (await this.analyzer.analyze({ prompt: articlePrompt(article.text, readMode) })).text
      : await this.cleanUp(url, article.text);
    const document = contentDocument(text, [groundingSourceOf(url)]);

    if (!hasReadableText(document)) {
      throw new ContentUnavailableError(
        'The AI could not extract content from the URL. It might be behind a paywall, require a login, or be inaccessible.',
      );
    }

    return document;
  }

  /**
   * The whole article back, without the page around it.
   *
   * Cleaned in parts and joined in order, so no length of article is cut off:
   * neither by a cap on what is sent nor by how much one reply can hold. A
   * part that fails fails the read, because a narration with a silent hole in
   * the middle is worse than an error the reader can retry.
   */
  private async cleanUp(url: string, rawText: string): Promise<string> {
    const parts = splitArticleIntoParts(rawText);
    if (parts.length > 1) this.logger.info('Cleaning article in parts', { url, parts: parts.length });

    const cleaned: string[] = [];
    for (let start = 0; start < parts.length; start += CLEANUP_CONCURRENCY) {
      const window = parts.slice(start, start + CLEANUP_CONCURRENCY);
      const results = await Promise.all(
        window.map((part, offset) =>
          this.analyzer.analyze({
            prompt: articleCleanupPrompt(part, { part: start + offset + 1, total: parts.length }),
          }),
        ),
      );
      const cut = results.findIndex((result) => result.incomplete);
      if (cut !== -1) {
        // An empty part is fine when the model finished: that part was page
        // chrome. An empty or partial part it did not finish is lost text,
        // and dropping it would narrate an article with a hole in it.
        throw new UpstreamError(
          `The AI stopped partway through part ${start + cut + 1} of ${parts.length} of the article. Please try again.`,
          502,
        );
      }
      cleaned.push(...results.map((result) => result.text.trim()));
    }

    return cleaned.filter((text) => text.length > 0).join('\n\n');
  }
}
