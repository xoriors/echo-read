import { versionedId, type ArxivId } from '../../shared/domain/arxiv';
import type { ArxivRecord } from '../domain/arxivAtom';
import type { PaperHtml, PaperSource } from './ports/paperSource';

interface Entry<T> {
  value: Promise<T>;
  at: number;
}

/** A small least-recently-used map whose entries expire. */
class ExpiringCache<T> {
  private readonly entries = new Map<string, Entry<T>>();

  constructor(
    private readonly size: number,
    private readonly ttlMs: number,
    private readonly now: () => number,
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    this.entries.delete(key);
    if (hit && this.now() - hit.at < this.ttlMs) {
      // Re-inserted so the map's order stays least-recently-used first.
      this.entries.set(key, hit);
      return hit.value;
    }

    const value = load();
    this.entries.set(key, { value, at: this.now() });
    // Only a real answer is remembered. A failure is not, and neither is a
    // null: the arXiv adapter answers null for a 5xx or a rate limit as well
    // as for "no such thing", so a passing refusal must not stick for an hour.
    const forget = (): void => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
    };
    value.then((result) => {
      if (result === null) forget();
    }, forget);
    while (this.entries.size > this.size) this.entries.delete(this.entries.keys().next().value as string);
    return value;
  }
}

export interface PaperCacheLimits {
  /** Papers whose record and HTML are kept: the brief, then every question about it. */
  papers: number;
  /** PDFs are tens of megabytes, so only the last few are kept. */
  pdfs: number;
  ttlMs: number;
}

const DEFAULT_LIMITS: PaperCacheLimits = { papers: 16, pdfs: 2, ttlMs: 60 * 60 * 1_000 };

/**
 * A {@link PaperSource} that remembers what arXiv answered for a while.
 *
 * Reading a paper's brief and then asking about it, or opening its figures,
 * all need the same record and HTML; one fetch serves them all. Concurrent
 * asks for one paper share a single request.
 */
export class CachingPaperSource implements PaperSource {
  private readonly records: ExpiringCache<ArxivRecord | null>;
  private readonly htmls: ExpiringCache<PaperHtml | null>;
  private readonly pdfs: ExpiringCache<string | null>;

  constructor(
    private readonly inner: PaperSource,
    limits: PaperCacheLimits = DEFAULT_LIMITS,
    now: () => number = Date.now,
  ) {
    this.records = new ExpiringCache(limits.papers, limits.ttlMs, now);
    this.htmls = new ExpiringCache(limits.papers, limits.ttlMs, now);
    this.pdfs = new ExpiringCache(limits.pdfs, limits.ttlMs, now);
  }

  record(paper: ArxivId): Promise<ArxivRecord | null> {
    return this.records.get(versionedId(paper), () => this.inner.record(paper));
  }

  html(paper: ArxivId): Promise<PaperHtml | null> {
    return this.htmls.get(versionedId(paper), () => this.inner.html(paper));
  }

  pdf(paper: ArxivId): Promise<string | null> {
    return this.pdfs.get(versionedId(paper), () => this.inner.pdf(paper));
  }
}
