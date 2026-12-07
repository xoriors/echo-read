/**
 * "Full text" reads the whole article, however long.
 *
 * Long articles used to stop partway: the scraped page was clipped to 50,000
 * characters before the model saw it, and the model was asked to write the
 * whole article back in a single reply. Now a long page is cleaned in parts,
 * in order, and nothing past any length is dropped.
 */
import { ReadArticleUseCase } from '../src/server/application/usecases/readArticle';
import type { ArticleFetcher } from '../src/server/application/ports/articleFetcher';
import type { AnalysisRequest, AnalysisResult, ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import type { Logger } from '../src/server/application/ports/logger';
import { MAX_ARTICLE_PART_CHARACTERS, splitArticleIntoParts } from '../src/server/domain/articleParts';
import type { RawArticle } from '../src/server/domain/rawArticle';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const silent: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

/** Paragraphs numbered so the end of the article is recognisable. */
function articleOf(paragraphs: number): string {
  return Array.from(
    { length: paragraphs },
    (_, i) => `Paragraph ${i + 1}. Spaced practice distributes study across sessions rather than massing it, and it works.`,
  ).join('\n\n');
}

// --- Splitting ---------------------------------------------------------------
const long = articleOf(2_000);
const parts = splitArticleIntoParts(long);

check(long.length > 150_000, `the test article is long (${long.length} chars)`);
check(parts.length > 1, `it is split (${parts.length} parts)`);
check(parts.join('') === long, 'joining the parts gives back the article exactly');
check(parts.every((part) => part.length <= MAX_ARTICLE_PART_CHARACTERS), 'no part is over the limit');
check(
  parts.slice(0, -1).every((part) => part.endsWith('\n\n')),
  'every cut falls on a paragraph break',
);
check(splitArticleIntoParts('short text').length === 1, 'a short article is one part');
check(splitArticleIntoParts('').length === 0, 'an empty one is no parts');

const unbroken = 'x'.repeat(45_000);
const hardCut = splitArticleIntoParts(unbroken);
check(hardCut.join('') === unbroken && hardCut.every((p) => p.length <= MAX_ARTICLE_PART_CHARACTERS), 'text with no seams is still cut, without loss');

const emoji = '文'.repeat(19_999) + '😀' + '末';
const emojiParts = splitArticleIntoParts(emoji);
check(
  emojiParts.join('') === emoji && emojiParts[1]?.startsWith('😀'),
  'a hard cut never splits a surrogate pair',
);

// --- Reading -----------------------------------------------------------------
class StaticFetcher implements ArticleFetcher {
  readonly name = 'static';
  readonly minimumLength = 1;
  constructor(private readonly text: string) {}
  isAvailable(): boolean {
    return true;
  }
  async fetch(url: string): Promise<RawArticle> {
    return { url, text: this.text, retrievedBy: this.name };
  }
}

/** Echoes back the text it was given, as a faithful cleanup would. */
class EchoAnalyzer implements ContentAnalyzer {
  readonly prompts: string[] = [];
  inFlight = 0;
  maxInFlight = 0;

  async analyze({ prompt }: AnalysisRequest): Promise<AnalysisResult> {
    this.prompts.push(prompt.userPrompt);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    this.inFlight--;
    const text = prompt.userPrompt.slice(prompt.userPrompt.indexOf('Text:\n') + 'Text:\n'.length);
    return { text, sources: [] };
  }
}

const analyzer = new EchoAnalyzer();
const reader = new ReadArticleUseCase(new StaticFetcher(long), analyzer, silent);
const full = await reader.execute({ url: 'https://example.com/long', readMode: 'full' });

check(analyzer.prompts.length === parts.length, `full text cleans every part (${analyzer.prompts.length} calls)`);
check(full.text.includes('Paragraph 2000.'), 'and reads to the very last paragraph');
check(full.text.indexOf('Paragraph 1.') < full.text.indexOf('Paragraph 1000.') && full.text.indexOf('Paragraph 1000.') < full.text.indexOf('Paragraph 2000.'), 'in order');
check(analyzer.maxInFlight <= 3, `a few parts at a time (${analyzer.maxInFlight} at once)`);
check(analyzer.prompts[0].includes(`part 1 of ${parts.length}`), 'each call is told which part it holds');

const shortAnalyzer = new EchoAnalyzer();
await new ReadArticleUseCase(new StaticFetcher(articleOf(5)), shortAnalyzer, silent).execute({
  url: 'https://example.com/short',
  readMode: 'full',
});
check(shortAnalyzer.prompts.length === 1, 'a short article is still one call');

const summaryAnalyzer = new EchoAnalyzer();
await new ReadArticleUseCase(new StaticFetcher(long), summaryAnalyzer, silent).execute({
  url: 'https://example.com/long',
  readMode: 'short',
});
check(summaryAnalyzer.prompts.length === 1, 'a summary is one call');
check(summaryAnalyzer.prompts[0].includes('Paragraph 2000.'), 'and sees the end of the article too');

/** Blocks one part, the way Gemini reports a block: no text, not finished. */
class BlockingAnalyzer extends EchoAnalyzer {
  async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
    const result = await super.analyze(request);
    return request.prompt.userPrompt.includes('part 2 of') ? { text: '', sources: [], incomplete: true } : result;
  }
}

let blockedError: unknown = null;
try {
  await new ReadArticleUseCase(new StaticFetcher(long), new BlockingAnalyzer(), silent).execute({
    url: 'https://example.com/long',
    readMode: 'full',
  });
} catch (error) {
  blockedError = error;
}
check(blockedError instanceof Error && /part 2 of/.test(blockedError.message), 'a blocked part fails the read instead of leaving a hole');

/** A part that was all page chrome comes back empty, and finished. */
class ChromeAnalyzer extends EchoAnalyzer {
  async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
    const result = await super.analyze(request);
    return request.prompt.userPrompt.includes('part 2 of') ? { text: '', sources: [] } : result;
  }
}
const withChrome = await new ReadArticleUseCase(new StaticFetcher(long), new ChromeAnalyzer(), silent).execute({
  url: 'https://example.com/long',
  readMode: 'full',
});
check(withChrome.text.includes('Paragraph 2000.'), 'a part that was only page chrome is simply left out');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
