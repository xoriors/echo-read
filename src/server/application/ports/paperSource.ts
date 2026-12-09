import type { ArxivId } from '../../../shared/domain/arxiv';
import type { ArxivRecord } from '../../domain/arxivAtom';

export interface PaperHtml {
  html: string;
  /** The version arXiv served, read from where the request ended up. */
  version: number | null;
  /** Where the page was served from, after redirects: what its relative links resolve against. */
  url?: string;
}

/**
 * Driven port: where papers come from.
 *
 * Each method answers `null` for "arXiv has no such thing" — a paper with no
 * HTML rendering is ordinary, not an error — and throws when arXiv could not
 * be reached or refused for a passing reason (a rate limit, a 5xx).
 */
export interface PaperSource {
  record(paper: ArxivId): Promise<ArxivRecord | null>;
  html(paper: ArxivId): Promise<PaperHtml | null>;
  /** The PDF, base64-encoded. */
  pdf(paper: ArxivId): Promise<string | null>;
}
