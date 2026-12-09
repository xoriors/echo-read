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

    return this.put(key, load());
  }

  /** Remembers a value under a key, as a load would. */
  put(key: string, value: Promise<T>): Promise<T> {
    this.entries.delete(key);
    this.entries.set(key, { value, at: this.now() });
    // Only a real answer is remembered. A failure is not, and neither is a
    // null: the arXiv API answers null for a refused record request as well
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
    // The record is the paper's latest whatever version was asked for.
    return this.records.get(paper.id, () => this.inner.record(paper));
  }

  html(paper: ArxivId): Promise<PaperHtml | null> {
    const key = versionedId(paper);
    const value = this.htmls.get(key, () => this.inner.html(paper));
    if (paper.version == null) {
      // A brief asked by bare id is then asked about, and its figures read, by
      // the version it was served: the same page, so it is kept under both.
      value.then(
        (html) => {
          if (html?.version != null) {
            const pinned = versionedId({ id: paper.id, version: html.version });
            if (pinned !== key) void this.htmls.put(pinned, Promise.resolve(html));
          }
        },
        () => undefined,
      );
    }
    return value;
  }

  pdf(paper: ArxivId): Promise<string | null> {
    return this.pdfs.get(versionedId(paper), () => this.inner.pdf(paper));
  }
}
