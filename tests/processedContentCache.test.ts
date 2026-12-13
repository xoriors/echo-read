/**
 * Articles, PDFs, pasted texts and papers are kept once processed, shared by
 * every reader, so a shared link opens without another model call.
 */
import { rmSync } from 'node:fs';
import path from 'node:path';
import { migrate } from '../src/server/adapters/outbound/sqlite/migrations';
import { SqliteDatabaseProvider } from '../src/server/adapters/outbound/sqlite/sqliteDatabase';
import { SqliteProcessedContentCache } from '../src/server/adapters/outbound/sqlite/sqliteProcessedContentCache';
import type { ArticleFetcher } from '../src/server/application/ports/articleFetcher';
import type { AnalysisRequest, AnalysisResult, ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import type { Logger } from '../src/server/application/ports/logger';
import type { ProcessedContentCache } from '../src/server/application/ports/processedContentCache';
import { cachedResult } from '../src/server/application/processedCache';
import { ARTICLE_CACHE_MAX_AGE_MS, ReadArticleUseCase } from '../src/server/application/usecases/readArticle';
import { ReadPdfUseCase } from '../src/server/application/usecases/readPdf';
import { SummarizeTextUseCase } from '../src/server/application/usecases/summarizeText';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const silent: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

const DIR = path.join(process.cwd(), '.test-data', 'processed-cache');
rmSync(DIR, { recursive: true, force: true });
const provider = new SqliteDatabaseProvider(DIR);
migrate(provider.get());
const cache = new SqliteProcessedContentCache(provider);

/** Counts model calls and answers each with a numbered reply. */
function countingAnalyzer(): ContentAnalyzer & { calls: number } {
  const analyzer = {
    calls: 0,
    async analyze(_request: AnalysisRequest): Promise<AnalysisResult> {
      analyzer.calls += 1;
      return { text: `Reply ${analyzer.calls}`, sources: [] } as AnalysisResult;
    },
  };
  return analyzer;
}

// --- The store ---------------------------------------------------------------
await cache.put('article', 'k', { text: 'hello', sources: [] });
const stored = await cache.get<{ text: string }>('article', 'k');
check(stored?.value.text === 'hello', 'what goes in comes back out');
check((await cache.get('pdf', 'k')) === null, 'kinds do not share keys');
await cache.put('article', 'k', { text: 'again', sources: [] });
check((await cache.get<{ text: string }>('article', 'k'))?.value.text === 'again', 'writing a key again replaces it');

// --- Articles ----------------------------------------------------------------
{
  const analyzer = countingAnalyzer();
  let fetches = 0;
  const fetcher = {
    async fetch() {
      fetches += 1;
      return { text: 'A short article about spacing.', retrievedBy: 'test' } as never;
    },
  } as unknown as ArticleFetcher;
  const read = new ReadArticleUseCase(fetcher, analyzer, silent, cache);
  const first = await read.execute({ url: 'https://example.com/spacing', readMode: 'short' });
  const second = await read.execute({ url: 'https://example.com/spacing', readMode: 'short' });
  check(first.text === second.text && analyzer.calls === 1 && fetches === 1, 'the same article and mode is read once');
  await read.execute({ url: 'https://example.com/spacing', readMode: 'long' });
  check(analyzer.calls === 2, 'another mode is its own entry');
}

// --- PDFs --------------------------------------------------------------------
{
  const analyzer = countingAnalyzer();
  const read = new ReadPdfUseCase(analyzer, cache, silent);
  await read.execute({ fileData: 'UERGIGJ5dGVz', readMode: 'full' });
  await read.execute({ fileData: 'UERGIGJ5dGVz', readMode: 'full' });
  check(analyzer.calls === 1, 'the same PDF bytes are read once');
  await read.execute({ fileData: 'UERGIGJ5dGVz', readMode: 'full', selection: { mode: 'pages', start: 1, end: 2 } });
  check(analyzer.calls === 2, 'a page range is its own entry');
  await read.execute({ fileData: 'b3RoZXIgYnl0ZXM=', readMode: 'full' });
  check(analyzer.calls === 3, 'different bytes are a different PDF');
}

// --- Pasted text -------------------------------------------------------------
{
  const analyzer = countingAnalyzer();
  const summarize = new SummarizeTextUseCase(analyzer, cache, silent);
  await summarize.execute({ text: 'Some notes.', readMode: 'short' });
  await summarize.execute({ text: '  Some notes.  ', readMode: 'short' });
  check(analyzer.calls === 1, 'the same text is summarised once');
}

// --- Freshness and failure ---------------------------------------------------
{
  const now = Date.now();
  let computed = 0;
  const compute = async () => `value ${++computed}`;
  const lookup = { kind: 'article' as const, key: 'aging', maxAgeMs: ARTICLE_CACHE_MAX_AGE_MS };
  await cachedResult(cache, silent, lookup, compute, () => now);
  await cachedResult(cache, silent, lookup, compute, () => now + ARTICLE_CACHE_MAX_AGE_MS - 60_000);
  check(computed === 1, 'a fresh entry is served');
  await cachedResult(cache, silent, lookup, compute, () => now + ARTICLE_CACHE_MAX_AGE_MS + 60_000);
  check(computed === 2, 'an entry past its age is made again');

  const broken: ProcessedContentCache = {
    get: async () => {
      throw new Error('disk gone');
    },
    put: async () => {
      throw new Error('disk gone');
    },
  };
  const value = await cachedResult(broken, silent, { kind: 'text', key: 'x' }, async () => 'still works');
  check(value === 'still works', 'a failing store does not fail the request');
}

rmSync(DIR, { recursive: true, force: true });

if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
