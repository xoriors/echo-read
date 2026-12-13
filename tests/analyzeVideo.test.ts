/**
 * The video use case with the cache in front of it: the model is asked once
 * per video, and a broken cache never costs the reader their analysis.
 */
import type {
  AnalysisRequest,
  AnalysisResult,
  ContentAnalyzer,
} from '../src/server/application/ports/contentAnalyzer';
import { VIDEO_PROMPT_VERSION } from '../src/server/domain/prompts';
import type { Logger } from '../src/server/application/ports/logger';
import type {
  CachedVideoAnalysis,
  SaveVideoAnalysisCommand,
  VideoAnalysisCache,
} from '../src/server/application/ports/videoAnalysisCache';
import type { VideoDurationFetcher } from '../src/server/application/ports/videoDurationFetcher';
import type { VideoTitleFetcher } from '../src/server/application/ports/videoTitleFetcher';
import { AnalyzeVideoUseCase } from '../src/server/application/usecases/analyzeVideo';
import { ContentUnavailableError, RateLimitedError, UpstreamError, ValidationError } from '../src/shared/domain/errors';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (!ok) {
    failures.push(label);
  }
};

const VIDEO_ID = 'dQw4w9WgXcQ';
const LINK = `https://www.youtube.com/watch?v=${VIDEO_ID}`;
const SHORT_LINK = `https://youtu.be/${VIDEO_ID}`;
/** How long SlowAnalyzer takes; long enough for two requests to overlap. */
const ANSWER_DELAY_MS = 20;

/**
 * A reply in the shape the video prompt asks for. The times are written as
 * minutes and seconds, and the last section goes past the end of a video of
 * 1000 seconds on purpose.
 */
const REPLY = JSON.stringify({
  title: 'A title from the model',
  tldr: ['**one** point'],
  sections: [
    { start: '10:00', end: '83:20', title: 'Later', points: [{ t: '11:40', text: 'late point' }] },
    { start: '0:00', end: '10:00', title: 'First', points: [{ t: '0:30', text: 'early point' }] },
  ],
  resources: [],
});

/** Answers every request the same way, and counts how often it was asked. */
class CountingAnalyzer implements ContentAnalyzer {
  calls = 0;
  async analyze(_request: AnalysisRequest): Promise<AnalysisResult> {
    this.calls += 1;
    return { text: REPLY, sources: [], model: 'gemini-test' };
  }
}

/** Takes a moment to answer, like a real model, so requests can overlap. */
class SlowAnalyzer extends CountingAnalyzer {
  async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
    await new Promise((resolve) => setTimeout(resolve, ANSWER_DELAY_MS));
    return super.analyze(request);
  }
}

/** Fails the first time it is asked, then answers normally. */
class FailsOnceAnalyzer extends CountingAnalyzer {
  async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
    const result = await super.analyze(request);
    if (this.calls === 1) {
      throw new Error('model is down');
    }
    return result;
  }
}

/** Gives every video the same title, like YouTube's oEmbed would. */
class FixedTitles implements VideoTitleFetcher {
  asked: string[] = [];
  constructor(private readonly title: string | null) {}
  async fetchTitle(url: string): Promise<string | null> {
    this.asked.push(url);
    return this.title;
  }
}
const TITLES = new FixedTitles('Async Rust Without the Pain');

/** Gives every video the same length, and remembers which videos were asked about. */
class FixedDuration implements VideoDurationFetcher {
  asked: string[] = [];
  constructor(private readonly seconds: number | null) {}
  async fetchDurationSeconds(videoId: string): Promise<number | null> {
    this.asked.push(videoId);
    return this.seconds;
  }
}
const NO_DURATION = new FixedDuration(null);

/** The cache port backed by a plain Map, so no database is needed. */
class InMemoryCache implements VideoAnalysisCache {
  saved = new Map<string, CachedVideoAnalysis>();
  async get(videoId: string, promptVersion: number): Promise<CachedVideoAnalysis | null> {
    const entry = this.saved.get(`${videoId}:${promptVersion}`);
    if (entry === undefined) {
      return null;
    }
    return entry;
  }
  async put(entry: SaveVideoAnalysisCommand): Promise<void> {
    const createdAt = new Date().toISOString();
    this.saved.set(`${entry.videoId}:${entry.promptVersion}`, { ...entry, createdAt });
  }
}

/** A cache whose storage is gone, like a missing data directory. */
class BrokenCache implements VideoAnalysisCache {
  async get(): Promise<CachedVideoAnalysis | null> {
    throw new Error('disk is gone');
  }
  async put(): Promise<void> {
    throw new Error('disk is gone');
  }
}

/** Keeps every log message, so the test can see what was reported. */
class RecordingLogger implements Logger {
  messages: string[] = [];
  debug(message: string): void {
    this.messages.push(message);
  }
  info(message: string): void {
    this.messages.push(message);
  }
  warn(message: string): void {
    this.messages.push(message);
  }
  error(message: string): void {
    this.messages.push(message);
  }
}

// The second request for a video is served from the cache.
{
  const analyzer = new CountingAnalyzer();
  const cache = new InMemoryCache();
  const logger = new RecordingLogger();
  const useCase = new AnalyzeVideoUseCase(analyzer, cache, TITLES, NO_DURATION, logger);
  const first = await useCase.execute({ url: LINK });
  check(analyzer.calls === 1, 'the first request asks the model');
  check(cache.saved.size === 1, 'and saves the analysis');
  check(cache.saved.get(`${VIDEO_ID}:${VIDEO_PROMPT_VERSION}`)?.model === 'gemini-test', 'together with the model that wrote it');
  const second = await useCase.execute({ url: LINK });
  check(analyzer.calls === 1, 'the second request does not ask the model again');
  check(JSON.stringify(second.notes) === JSON.stringify(first.notes) && second.text === first.text, 'and returns the same analysis');
  check(first.cached === false && second.cached === true, 'and says it came from the cache');
  check(logger.messages.includes('Video analysis served from cache'), 'and says in the log that it was a cache hit');
  await useCase.execute({ url: SHORT_LINK });
  check(analyzer.calls === 1, 'a different link to the same video is a hit too');
}

// Links that are not a YouTube video are refused before the model is asked.
{
  const analyzer = new CountingAnalyzer();
  const cache = new InMemoryCache();
  const useCase = new AnalyzeVideoUseCase(analyzer, cache, TITLES, NO_DURATION, new RecordingLogger());
  let error: unknown = null;
  try {
    await useCase.execute({ url: 'https://vimeo.com/123456' });
  } catch (caught) {
    error = caught;
  }
  check(error instanceof ValidationError, 'a non-YouTube link is a validation error');
  check(analyzer.calls === 0 && cache.saved.size === 0, 'and neither the model nor the cache is touched');
}

// A broken cache does not break the analysis.
{
  const analyzer = new CountingAnalyzer();
  const logger = new RecordingLogger();
  const useCase = new AnalyzeVideoUseCase(analyzer, new BrokenCache(), TITLES, NO_DURATION, logger);
  let analysis = null;
  try {
    analysis = await useCase.execute({ url: LINK });
  } catch {
    analysis = null;
  }
  check(analysis !== null, 'the analysis still comes back when the cache is down');
  check(analyzer.calls === 1, 'by asking the model');
  check(logger.messages.includes('Video cache unavailable; analysing again'), 'the failed read is logged, not hidden');
  check(logger.messages.includes('Could not save video analysis to cache'), 'and so is the failed save');
}

// ?refresh=1 skips the cache and replaces what was saved.
{
  const analyzer = new CountingAnalyzer();
  const cache = new InMemoryCache();
  const useCase = new AnalyzeVideoUseCase(analyzer, cache, TITLES, NO_DURATION, new RecordingLogger());
  await useCase.execute({ url: LINK });
  const savedBefore = cache.saved.get(`${VIDEO_ID}:${VIDEO_PROMPT_VERSION}`)?.createdAt;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await useCase.execute({ url: LINK, refresh: true });
  check(analyzer.calls === 2, 'a refresh asks the model even though the video is cached');
  check(cache.saved.get(`${VIDEO_ID}:${VIDEO_PROMPT_VERSION}`)?.createdAt !== savedBefore, 'and saves the new analysis over the old one');
  await useCase.execute({ url: LINK });
  check(analyzer.calls === 2, 'after a refresh, the next normal request is a cache hit again');
}

// Two requests at once share one model call.
{
  const analyzer = new SlowAnalyzer();
  const cache = new InMemoryCache();
  const logger = new RecordingLogger();
  const useCase = new AnalyzeVideoUseCase(analyzer, cache, TITLES, NO_DURATION, logger);
  const [first, second] = await Promise.all([
    useCase.execute({ url: LINK }),
    useCase.execute({ url: SHORT_LINK }),
  ]);
  check(analyzer.calls === 1, 'two requests for the same video at once ask the model only once');
  check(JSON.stringify(first) === JSON.stringify(second), 'and both get the same analysis');
  check(
    logger.messages.includes('Video analysis already running; waiting for it'),
    'and the log says the second one waited',
  );
}

// A failed analysis is not remembered as running.
{
  const analyzer = new FailsOnceAnalyzer();
  const useCase = new AnalyzeVideoUseCase(analyzer, new InMemoryCache(), TITLES, NO_DURATION, new RecordingLogger());
  let firstFailed = false;
  try {
    await useCase.execute({ url: LINK });
  } catch {
    firstFailed = true;
  }
  check(firstFailed, 'when the model fails, the request fails');
  const retry = await useCase.execute({ url: LINK });
  check(analyzer.calls === 2, 'and trying again asks the model again instead of waiting forever');
  check(retry.text.length > 0, 'and this time gets an analysis');
}

// What the use case sends to the model and what it returns.
const link = 'https://www.youtube.com/watch?v=o4I_hOz_MLw';

// a fake analyzer, it remembers the requests and always gives the same reply
function fakeAnalyzer(text: string) {
  const requests: AnalysisRequest[] = [];
  const analyzer: ContentAnalyzer = {
    analyze: async (request) => {
      requests.push(request);
      return { text, sources: [], model: 'gemini-test' };
    },
  };
  return { analyzer, requests };
}

// runs the call and gives back the error it threw, or null
async function getError(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
    return null;
  } catch (error) {
    return error;
  }
}

// builds the use case with a fresh cache
function build(analyzer: ContentAnalyzer, titles: VideoTitleFetcher, durations: VideoDurationFetcher, cache = new InMemoryCache()) {
  return new AnalyzeVideoUseCase(analyzer, cache, titles, durations, new RecordingLogger());
}

// a short youtu.be link with a time in it, and a video of 1000 seconds
const good = fakeAnalyzer(REPLY);
const durations = new FixedDuration(1000);
const goodCache = new InMemoryCache();
const result = await build(good.analyzer, new FixedTitles('The real title'), durations, goodCache).execute({
  url: 'https://youtu.be/o4I_hOz_MLw?t=30',
});
check(good.requests.length === 1, 'the model is asked once');
check(good.requests[0].videoUrl === link, 'the video is sent as the normal youtube link');
check(good.requests[0].responseSchema !== undefined, 'the model is asked for json');
check(good.requests[0].useWebSearch !== true, 'web search is not used');
check(good.requests[0].prompt.userPrompt.includes('The video is 16:40 long'), 'the model is told how long the video is');
check(good.requests[0].prompt.userPrompt.includes('like 12:22'), 'the model is asked for minutes and seconds');
check(result.videoId === 'o4I_hOz_MLw', 'the video id is returned');
check(durations.asked[0] === 'o4I_hOz_MLw', 'the length is asked for this video');
check(goodCache.saved.get(`o4I_hOz_MLw:${VIDEO_PROMPT_VERSION}`)?.durationSeconds === 1000, 'the length is saved in the cache');
check(result.notes.title === 'The real title', 'the title comes from youtube');
check(result.videoSource.uri === link && result.videoSource.title === 'The real title', 'the source is the video');
check(result.notes.sections[0].title === 'First', 'the sections are in order');
check(result.notes.sections[1].end === 1000, 'a section end past the video is cut to the real length');
check(result.notes.tldr[0] === 'one point', 'the asterisks are removed');
check(!result.text.includes('*') && !result.text.includes('30'), 'the plain text has no markdown and no times');
check(result.text.includes('early point'), 'the plain text has the points');
check(result.sources.length === 0, 'there are no web sources');

// no title and no length from youtube, the notes still come back
const noHelpAnalyzer = fakeAnalyzer(REPLY);
const noHelpResult = await build(noHelpAnalyzer.analyzer, new FixedTitles(null), NO_DURATION).execute({ url: link });
check(!noHelpAnalyzer.requests[0].prompt.userPrompt.includes('The video is'), 'without a length the model is not told one');
check(noHelpResult.notes.title === 'A title from the model', 'without a youtube title the title of the model stays');
check(noHelpResult.notes.sections[1].end === 5000, 'without a length the biggest time is the limit');

// Keep useful notes when no duration is available and the provider mixes valid and invalid data.
const mixed = fakeAnalyzer(JSON.stringify({
  title: 'Mixed response',
  tldr: ['usable summary', 42],
  sections: [
    null,
    { start: 0, end: 100, title: 'Whole section', points: [{ t: 'bad', text: 'drop' }, { t: 60, text: 'keep' }] },
    { start: 40, end: 35, title: 'Backward section' },
  ],
  resources: [
    { t: 25, label: 'No link', url: '//example.com/book' },
    { t: 27, label: 'Web link', url: 'https://example.com/paper' },
  ],
}));
const mixedResult = await build(mixed.analyzer, TITLES, NO_DURATION).execute({ url: link });
check(mixedResult.notes.sections.length === 1 && mixedResult.notes.sections[0].end === 100, 'mixed response keeps the full valid section');
check(mixedResult.notes.sections[0].points.length === 1 && mixedResult.text.includes('keep'), 'the valid point survives into plain text');
check(mixedResult.notes.resources[0].url === undefined && mixedResult.notes.resources[1].url === 'https://example.com/paper', 'only safe web URL reaches the caller');

// the model writes the times as minutes and seconds, they become seconds
const clockAnswer = JSON.stringify({
  title: 'x',
  tldr: ['one'],
  sections: [{ start: '0:00', end: '15:19', title: 'All', points: [{ t: '12:22', text: 'a point' }] }],
  resources: [{ t: '5:32', label: 'A radio show' }],
});
const clockResult = await build(fakeAnalyzer(clockAnswer).analyzer, new FixedTitles(null), new FixedDuration(919)).execute({ url: link });
check(clockResult.notes.sections[0].end === 919, 'a time written as 15:19 is 919 seconds');
check(clockResult.notes.sections[0].points[0].t === 742, 'a time written as 12:22 is 742 seconds');
check(clockResult.notes.resources[0].t === 332, 'the time of a resource is read too');

// a link that is not youtube must not reach the model
const other = fakeAnalyzer(REPLY);
const notYoutube = await getError(() => build(other.analyzer, TITLES, NO_DURATION).execute({ url: 'https://example.com/video' }));
check(notYoutube instanceof ValidationError, 'a link that is not youtube is a validation error');
check(other.requests.length === 0, 'and the model is not asked');

const empty = await getError(() => build(other.analyzer, TITLES, NO_DURATION).execute({ url: '  ' }));
check(empty instanceof ValidationError, 'an empty url is a validation error');

// answers with nothing useful
const notJson = await getError(() => build(fakeAnalyzer('sorry').analyzer, TITLES, NO_DURATION).execute({ url: link }));
check(notJson instanceof UpstreamError && notJson.status === 502, 'malformed JSON is an upstream failure');

const nothing = JSON.stringify({ title: 'x', tldr: [], sections: [], resources: [] });
const noNotes = await getError(() => build(fakeAnalyzer(nothing).analyzer, TITLES, NO_DURATION).execute({ url: link }));
check(noNotes instanceof UpstreamError && noNotes.status === 502, 'empty notes are an upstream failure');

// Incomplete output can still be valid JSON. Neither form should be cached.
for (const text of [REPLY, '{"title":']) {
  const cache = new InMemoryCache();
  const partial: ContentAnalyzer = { analyze: async () => ({ text, sources: [], incomplete: true }) };
  const error = await getError(() => build(partial, TITLES, NO_DURATION, cache).execute({ url: link }));
  check(error instanceof UpstreamError && error.status === 502, 'an unfinished reply is an upstream failure');
  check(cache.saved.size === 0, 'unfinished notes are never cached');
}

{
  const cache = new InMemoryCache();
  const blank = JSON.stringify({ sections: [{ start: '0:00', end: '0:10', title: '**', points: [] }] });
  const error = await getError(() => build(fakeAnalyzer(blank).analyzer, TITLES, NO_DURATION, cache).execute({ url: link }));
  check(error instanceof UpstreamError && cache.saved.size === 0, 'empty sections cannot produce a title-only cache hit');

  const titles = new FixedTitles('**Clean heading** [t=30]');
  const clean = await build(fakeAnalyzer(REPLY).analyzer, titles, NO_DURATION).execute({ url: link });
  check(clean.notes.title === 'Clean heading' && clean.videoSource.title === clean.notes.title, 'oEmbed titles are cleaned too');
  check(clean.text.startsWith('Clean heading\n'), 'narration receives the cleaned title');
}

// A cached analysis without a duration gets a metadata-only repair on recovery.
{
  const analyzer = new CountingAnalyzer();
  const cache = new InMemoryCache();
  await build(analyzer, TITLES, NO_DURATION, cache).execute({ url: LINK });
  const recovered = new FixedDuration(100);
  const useCase = build(analyzer, TITLES, recovered, cache);
  const [a, b] = await Promise.all([useCase.execute({ url: LINK }), useCase.execute({ url: SHORT_LINK })]);
  check(a.notes.sections.length === 1 && a.notes.sections[0].end === 100, 'recovery bounds cached sections');
  check(b.text.includes('early point') && !b.text.includes('late point'), 'the repaired text follows the repaired notes');
  const stored = cache.saved.get(`${VIDEO_ID}:${VIDEO_PROMPT_VERSION}`);
  check(stored?.durationSeconds === 100 && stored.analysis.text === b.text, 'the corrected row is saved');
  check(stored?.model === 'gemini-test', 'the original model is preserved');
  await useCase.execute({ url: LINK });
  check(analyzer.calls === 1 && recovered.asked.length === 1, 'concurrent repairs coalesce and later hits need no network');

  const refresh = build(analyzer, TITLES, NO_DURATION, cache);
  const refreshed = await refresh.execute({ url: LINK, refresh: true });
  check(refreshed.notes.sections[0].end === 100, 'a failed duration lookup on refresh preserves the known bound');
}

{
  const cache = new InMemoryCache();
  const analyzer = new CountingAnalyzer();
  const duration = new FixedDuration(1000);
  const useCase = build(analyzer, TITLES, duration, cache);
  for (let i = 0; i < 6; i++) await useCase.execute({ url: LINK, refresh: true });
  const error = await getError(() => useCase.execute({ url: SHORT_LINK, refresh: true }));
  check(error instanceof RateLimitedError && !!error.retryAfterSeconds, 'refresh bursts get a retry delay');
  await useCase.execute({ url: LINK });
  check(analyzer.calls === 6 && duration.asked.length === 6, 'limits protect both providers and leave cached reads available');
}

// gemini answers 403 for a video it cannot open, the user gets a clear message
const forbidden: ContentAnalyzer = {
  analyze: async () => {
    throw new UpstreamError('The caller does not have permission', 403);
  },
};
const noAccess = await getError(() => build(forbidden, TITLES, NO_DURATION).execute({ url: link }));
check(noAccess instanceof ContentUnavailableError, 'a 403 from gemini is content unavailable');
check(noAccess instanceof Error && noAccess.message.startsWith('This video cannot be analyzed'), 'the message says the video cannot be analyzed');

// any other upstream error is not hidden
const broken: ContentAnalyzer = {
  analyze: async () => {
    throw new UpstreamError('server error', 500);
  },
};
const serverError = await getError(() => build(broken, TITLES, NO_DURATION).execute({ url: link }));
check(serverError instanceof UpstreamError, 'other upstream errors are not changed');

console.log(failures.length === 0 ? '\nAll passed' : `\n${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
