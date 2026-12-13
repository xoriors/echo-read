import { ContentUnavailableError, ValidationError } from '../../../shared/domain/errors';
import type { SummaryMode } from '../../../shared/domain/readMode';
import { contentDocument, hasReadableText, type ContentDocument } from '../../domain/contentDocument';
import { pastedTextPrompt } from '../../domain/prompts';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { ProcessedContentCache } from '../ports/processedContentCache';
import { cachedResult, contentHash } from '../processedCache';

/** Bump when the pasted-text prompt changes, so old results are not served. */
export const TEXT_CACHE_VERSION = 1;

export interface SummarizeTextCommand {
  text: string;
  readMode: SummaryMode;
}

/** Condense text the user supplied directly. */
export class SummarizeTextUseCase {
  constructor(
    private readonly analyzer: ContentAnalyzer,
    private readonly cache?: ProcessedContentCache,
    private readonly logger?: Logger,
  ) {}

  async execute({ text, readMode }: SummarizeTextCommand): Promise<ContentDocument> {
    if (!text?.trim()) throw new ValidationError('Text is required');

    return cachedResult(
      this.cache,
      this.logger,
      { kind: 'text', key: `v${TEXT_CACHE_VERSION}|${readMode}|${contentHash(text.trim())}` },
      () => this.summarize(text, readMode),
    );
  }

  private async summarize(text: string, readMode: SummaryMode): Promise<ContentDocument> {

    const result = await this.analyzer.analyze({ prompt: pastedTextPrompt(text, readMode) });
    const document = contentDocument(result.text);

    if (!hasReadableText(document)) {
      throw new ContentUnavailableError('The AI could not generate a summary from the provided text.');
    }

    return document;
  }
}
