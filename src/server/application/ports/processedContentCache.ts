/** What kind of result a cached entry holds; each kind has its own keys. */
export type ProcessedKind = 'article' | 'pdf' | 'text' | 'paper';

export interface CachedProcessed<T> {
  value: T;
  /** ISO 8601, set by the store. */
  createdAt: string;
}

/**
 * Driven port: finished model output for articles, PDFs, pasted text and
 * papers, shared by every reader. The same source asked for the same way gets
 * the stored result, so a shared link opens without another model call.
 *
 * Keys are built by the use cases and carry a version, so a changed prompt
 * simply stops finding the old rows.
 */
export interface ProcessedContentCache {
  get<T>(kind: ProcessedKind, key: string): Promise<CachedProcessed<T> | null>;
  put<T>(kind: ProcessedKind, key: string, value: T): Promise<void>;
}
