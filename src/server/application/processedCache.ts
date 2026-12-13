import { createHash } from 'node:crypto';

import type { Logger } from './ports/logger';
import type { ProcessedContentCache, ProcessedKind } from './ports/processedContentCache';

export interface CacheLookup {
  kind: ProcessedKind;
  key: string;
  /** Older entries are treated as missing and written again. Omit to keep forever. */
  maxAgeMs?: number;
}

/**
 * The stored result when there is a fresh one, otherwise `compute` and store it.
 *
 * The cache is a saving, never a dependency: a store that fails to read or
 * write is logged and the request goes on as if there were no cache.
 */
export async function cachedResult<T>(
  cache: ProcessedContentCache | undefined,
  logger: Logger | undefined,
  lookup: CacheLookup,
  compute: () => Promise<T>,
  now: () => number = Date.now,
): Promise<T> {
  if (!cache) return compute();

  try {
    const hit = await cache.get<T>(lookup.kind, lookup.key);
    if (hit && isFresh(hit.createdAt, lookup.maxAgeMs, now())) {
      logger?.info('Serving processed content from cache', { kind: lookup.kind });
      return hit.value;
    }
  } catch (error) {
    logger?.warn('Processed content cache read failed', { kind: lookup.kind, error: String(error) });
  }

  const value = await compute();

  try {
    await cache.put(lookup.kind, lookup.key, value);
  } catch (error) {
    logger?.warn('Processed content cache write failed', { kind: lookup.kind, error: String(error) });
  }

  return value;
}

function isFresh(createdAt: string, maxAgeMs: number | undefined, now: number): boolean {
  if (maxAgeMs === undefined) return true;
  // SQLite's datetime('now') is UTC without a zone marker.
  const stamp = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(createdAt) ? createdAt : `${createdAt.replace(' ', 'T')}Z`);
  return Number.isFinite(stamp) && now - stamp <= maxAgeMs;
}

/** A short, stable fingerprint of content too large to be a key itself. */
export function contentHash(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}
