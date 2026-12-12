/**
 * The video use cases end to end with fakes: a long video in parts that
 * resumes after a failure, notes for a goal, the skip map with SponsorBlock,
 * analysis jobs, and questions answered from the notes before the video.
 */
import type { AnalysisRequest, AnalysisResult, ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import type { Logger } from '../src/server/application/ports/logger';
import type { SponsorSegmentSource } from '../src/server/application/ports/sponsorSegmentSource';
import type {
  CachedVideoAnalysis,
  SaveVideoAnalysisCommand,
  VideoAnalysisCache,
} from '../src/server/application/ports/videoAnalysisCache';
import type { CachedVideoChunk, VideoChunkCache } from '../src/server/application/ports/videoChunkCache';
import type { VideoDetails, VideoDurationFetcher } from '../src/server/application/ports/videoDurationFetcher';
import { AnalyzeVideoUseCase, videoCacheKey } from '../src/server/application/usecases/analyzeVideo';
import { AskVideoUseCase } from '../src/server/application/usecases/askVideo';
import { VideoJobs } from '../src/server/application/videoJobs';
import { formatTimestamp } from '../src/shared/domain/videoNotes';
import type { VideoProgress } from '../src/shared/domain/videoJobs';
import { RateLimitedError, ValidationError } from '../src/shared/domain/errors';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const VIDEO_ID = 'dQw4w9WgXcQ';
const LINK = `https://youtu.be/${VIDEO_ID}`;
const TWO_HOURS = 2 * 3600;
const clock = (s: number): string => formatTimestamp(s, true);

const logger: Logger & { lines: string[] } = {
  lines: [],
  debug() {},
  info(message) {
    this.lines.push(message);
  },
  warn(message) {
    this.lines.push(message);
  },
  error() {},
};

/** Answers each part with one section; can be told to fail a part, and to count from the clip start. */
class PartAnalyzer implements ContentAnalyzer {
  requests: AnalysisRequest[] = [];
  failStarts = new Set<number>();
  relative = false;
  async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
    this.requests.push(request);
    if (!request.videoUrl) {
      // The summary of the parts.
      return {
        text: JSON.stringify({ tldr: ['the whole thing'], verdict: { call: 'skim', reason: 'Long.', watchOnly: [{ start: '0:10:00', end: '0:20:00', why: 'core' }] } }),
        sources: [],
        model: 'reducer',
      };
    }
    const clip = request.videoClip ?? { start: 0, end: 600 };
    if (this.failStarts.has(clip.start)) throw new Error('model down');
    const offset = this.relative ? 0 : clip.start;
    const span = clip.end - clip.start;
    return {
      text: JSON.stringify({
        title: 'model title',
        tldr: [`part at ${clip.start}`],
        sections: [{ start: clock(offset), end: clock(offset + span), title: `Part ${clip.start}`, points: [{ t: clock(offset + 60), text: `said at ${clip.start + 60}` }] }],
        resources: [],
        segments: [{ start: clock(offset), end: clock(offset + span), kind: 'content' }],
        verdict: { call: 'watch', reason: 'part', watchOnly: [] },
        ...(request.prompt.userPrompt.includes('The reader wants') ? { focus: { points: [{ t: clock(offset + 30), text: 'goal point' }] } } : {}),
      }),
      sources: [],
      model: 'video-model',
    };
  }
}

class MemoryCache implements VideoAnalysisCache {
  rows = new Map<string, CachedVideoAnalysis>();
  async get(videoId: string, version: number) {
    return this.rows.get(`${videoId}:${version}`) ?? null;
  }
  async put(entry: SaveVideoAnalysisCommand) {
    this.rows.set(`${entry.videoId}:${entry.promptVersion}`, { ...entry, createdAt: '2026-12-12 10:00:00' });
  }
}

class MemoryChunks implements VideoChunkCache {
  rows = new Map<string, CachedVideoChunk>();
  async get(key: string, version: number, start: number, end: number) {
    return this.rows.get(`${key}:${version}:${start}:${end}`) ?? null;
  }
  async put(key: string, version: number, chunk: CachedVideoChunk) {
    this.rows.set(`${key}:${version}:${chunk.start}:${chunk.end}`, chunk);
  }
}

const details = (durationSeconds: number, description = ''): VideoDurationFetcher => ({
  async fetchDurationSeconds() {
    return durationSeconds;
  },
  async fetchDetails(): Promise<VideoDetails> {
    return { durationSeconds, description, channel: 'The Channel' };
  },
});
const titles = { async fetchTitle() { return 'Real Title'; } };
const noSponsors: SponsorSegmentSource = { async segmentsFor() { return []; } };

// ── a long video in parts, resumed after a failure ──────────────────────
{
  const analyzer = new PartAnalyzer();
  const chunkCache = new MemoryChunks();
  const cache = new MemoryCache();
  const useCase = new AnalyzeVideoUseCase(analyzer, cache, titles, details(TWO_HOURS), logger, { chunkCache, sponsorSegments: noSponsors });
  analyzer.failStarts.add(5970);
  const progress: VideoProgress[] = [];
  let failed = false;
  try {
    await useCase.execute({ url: LINK, onProgress: (p) => progress.push(p) });
  } catch {
    failed = true;
  }
  const videoCalls = analyzer.requests.filter((r) => r.videoUrl);
  check(failed, 'a part that keeps failing fails the analysis');
  check(chunkCache.rows.size === 4, `the parts that finished are kept (${chunkCache.rows.size} of 5)`);
  check(videoCalls.every((r) => r.videoClip && r.videoDetail === 'low'), 'every part is clipped and looked at in low detail');
  check(progress.some((p) => p.partial !== null && p.chunks.some((c) => c.state === 'pending' || c.state === 'running')), 'progress shows finished parts while others run');
  check(progress[progress.length - 1].chunks.some((c) => c.state === 'failed'), 'and the failed part is marked');

  analyzer.failStarts.clear();
  analyzer.requests = [];
  const progressAgain: VideoProgress[] = [];
  const analysis = await useCase.execute({ url: LINK, onProgress: (p) => progressAgain.push(p) });
  const retried = analyzer.requests.filter((r) => r.videoUrl);
  check(retried.length === 1 && retried[0].videoClip?.start === 5970, 'a retry only sends the missing part');
  check(analysis.notes.sections.length === 5, `the notes cover every part (${analysis.notes.sections.length} sections)`);
  check(analysis.notes.sections[analysis.notes.sections.length - 1].end === TWO_HOURS, 'up to the end of the video');
  check(analysis.notes.tldr[0] === 'the whole thing', 'the summary comes from the text-only step');
  check(analysis.notes.verdict?.call === 'skim' && analysis.notes.verdict.watchOnly[0].start === 600, 'and the verdict too');
  check(analyzer.requests.some((r) => !r.videoUrl), 'which does not send the video');
  check(analysis.notes.title === 'Real Title' && analysis.channel === 'The Channel', 'the title and channel come from YouTube');
  check(analysis.durationSeconds === TWO_HOURS && analysis.cached === false, 'the length is reported, and it is not from the cache');
}

// ── a part that comes back empty is asked again, and a refresh does not reuse saved parts ──
{
  class EmptyOnce extends PartAnalyzer {
    empties = 0;
    async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
      if (request.videoUrl && request.videoClip?.start === 1470 && this.empties === 0) {
        this.empties += 1;
        this.requests.push(request);
        return { text: JSON.stringify({ title: '', tldr: [], sections: [], resources: [], segments: [] }), sources: [], model: 'm' };
      }
      return super.analyze(request);
    }
  }
  const analyzer = new EmptyOnce();
  const chunkCache = new MemoryChunks();
  const useCase = new AnalyzeVideoUseCase(analyzer, new MemoryCache(), titles, details(TWO_HOURS), logger, { chunkCache });
  const analysis = await useCase.execute({ url: LINK });
  check(analysis.notes.sections.length === 5 && analyzer.requests.filter((r) => r.videoClip?.start === 1470).length === 2, 'an empty part is asked again instead of leaving a gap');
  analyzer.requests = [];
  await useCase.execute({ url: LINK, refresh: true });
  check(analyzer.requests.filter((r) => r.videoUrl).length === 5, 'Re-analyze sends every part again');
}

// ── a model that counts from the clip start ─────────────────────────────
{
  const analyzer = new PartAnalyzer();
  analyzer.relative = true;
  const useCase = new AnalyzeVideoUseCase(analyzer, new MemoryCache(), titles, details(TWO_HOURS), logger, { chunkCache: new MemoryChunks() });
  const analysis = await useCase.execute({ url: LINK });
  const starts = analysis.notes.sections.map((s) => s.start);
  check(starts[1] === 1470 && starts[4] === 5970, `relative times are moved onto the whole video (${starts})`);
}

// ── slides and code: the reader asks for more detail ────────────────────
{
  const analyzer = new PartAnalyzer();
  const useCase = new AnalyzeVideoUseCase(analyzer, new MemoryCache(), titles, details(TWO_HOURS), logger);
  await useCase.execute({ url: LINK, detail: 'high' });
  check(analyzer.requests.filter((r) => r.videoUrl).every((r) => r.videoDetail === undefined), 'high detail sends parts at full resolution');
}

// ── high detail on a short video shares the plain notes ─────────────────
{
  const analyzer = new PartAnalyzer();
  const cache = new MemoryCache();
  const useCase = new AnalyzeVideoUseCase(analyzer, cache, titles, details(600), logger);
  await useCase.execute({ url: LINK });
  const asked = analyzer.requests.length;
  const high = await useCase.execute({ url: LINK, detail: 'high' });
  check(analyzer.requests.length === asked && high.cached, 'a short video asked for at high detail reuses the plain notes');

  const highFirst = new PartAnalyzer();
  const cacheFirst = new MemoryCache();
  const first = new AnalyzeVideoUseCase(highFirst, cacheFirst, titles, details(600), logger);
  await first.execute({ url: LINK, detail: 'high' });
  const before = highFirst.requests.length;
  const plain = await first.execute({ url: LINK });
  check(highFirst.requests.length === before && plain.cached, 'and plain requests reuse notes first made at high detail');
}

// ── plain and high detail at once on a short video share one call ───────
{
  const analyzer = new PartAnalyzer();
  const useCase = new AnalyzeVideoUseCase(analyzer, new MemoryCache(), titles, details(600), logger);
  const [plain, high] = await Promise.all([useCase.execute({ url: LINK }), useCase.execute({ url: LINK, detail: 'high' })]);
  check(analyzer.requests.filter((r) => r.videoUrl).length === 1, 'overlapping plain and high requests on a short video make one video call');
  check(plain.notes.tldr.join() === high.notes.tldr.join(), 'and get the same notes');

  const longAnalyzer = new PartAnalyzer();
  const long = new AnalyzeVideoUseCase(longAnalyzer, new MemoryCache(), titles, details(TWO_HOURS), logger, { chunkCache: new MemoryChunks() });
  await Promise.all([long.execute({ url: LINK }), long.execute({ url: LINK, detail: 'high' })]);
  const lows = longAnalyzer.requests.filter((r) => r.videoUrl && r.videoDetail === 'low').length;
  const fulls = longAnalyzer.requests.filter((r) => r.videoUrl && r.videoDetail === undefined).length;
  check(lows > 0 && lows === fulls, `a long video keeps the two detail levels apart (${lows} low, ${fulls} full)`);
}

// ── a high request that lands while plain notes are being saved ─────────
{
  const analyzer = new PartAnalyzer();
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let saving: () => void = () => undefined;
  const saveStarted = new Promise<void>((resolve) => { saving = resolve; });
  class SlowCache extends MemoryCache {
    override async put(entry: SaveVideoAnalysisCommand) {
      saving();
      await gate;
      return super.put(entry);
    }
  }
  const useCase = new AnalyzeVideoUseCase(analyzer, new SlowCache(), titles, details(600), logger);
  const plain = useCase.execute({ url: LINK });
  await saveStarted;
  const high = useCase.execute({ url: LINK, detail: 'high' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  release();
  await Promise.all([plain, high]);
  check(analyzer.requests.filter((r) => r.videoUrl).length === 1, 'a high request during the save of plain notes waits for them');
}

// ── a high request whose length lookup ends after plain notes are saved ─
{
  const analyzer = new PartAnalyzer();
  const cache = new MemoryCache();
  let lookups = 0;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const slowSecond: VideoDurationFetcher = {
    async fetchDurationSeconds() { return 600; },
    async fetchDetails(): Promise<VideoDetails> {
      lookups += 1;
      if (lookups === 2) await gate;
      return { durationSeconds: 600, description: '', channel: 'c' };
    },
  };
  const useCase = new AnalyzeVideoUseCase(analyzer, cache, titles, slowSecond, logger);
  const plain = useCase.execute({ url: LINK });
  const high = useCase.execute({ url: LINK, detail: 'high' });
  await plain;
  release();
  const answer = await high;
  check(analyzer.requests.filter((r) => r.videoUrl).length === 1 && answer.cached, 'and one that learns the length late finds them in the cache');
}

// ── chapters decide the cut ─────────────────────────────────────────────
{
  const analyzer = new PartAnalyzer();
  const description = '0:00 Intro\n20:00 Middle\n50:00 End';
  const useCase = new AnalyzeVideoUseCase(analyzer, new MemoryCache(), titles, details(3600, description), logger);
  await useCase.execute({ url: LINK });
  const clips = analyzer.requests.filter((r) => r.videoUrl).map((r) => `${r.videoClip?.start}-${r.videoClip?.end}`);
  check(clips.join(',') === '0-1200,1200-3000,3000-3600' || clips.join(',') === '0-1200,1200-3600', `chapters are the cut points (${clips})`);
}

// ── a goal, the skip map and SponsorBlock on a short video ──────────────
{
  const analyzer = new PartAnalyzer();
  const cache = new MemoryCache();
  const sponsors: SponsorSegmentSource = { async segmentsFor() { return [{ start: 100, end: 160, kind: 'sponsor' }]; } };
  const useCase = new AnalyzeVideoUseCase(analyzer, cache, titles, details(600), logger, { sponsorSegments: sponsors });
  const generic = await useCase.execute({ url: LINK });
  check(generic.notes.verdict?.call === 'watch', 'a short video gets a verdict');
  const kinds = (generic.notes.segments ?? []).map((s) => `${s.kind}:${s.start}-${s.end}`).join(',');
  check(kinds === 'content:0-100,sponsor:100-160,content:160-600', `SponsorBlock's sponsor cuts into the model's segments (${kinds})`);
  check(generic.notes.focus === null, 'no goal means no focus block');

  const focused = await useCase.execute({ url: LINK, goal: '  Just the   pricing ' });
  check(focused.notes.focus?.goal === 'Just the pricing' && focused.notes.focus.points[0].text === 'goal point', 'a goal gets a focus block with its points');
  check(analyzer.requests[1].prompt.userPrompt.includes('"Just the pricing"'), 'the goal is in the prompt');
  check(cache.rows.has(`${VIDEO_ID}:4`) && cache.rows.has(`${videoCacheKey(VIDEO_ID, 'Just the pricing')}:4`), 'goal notes are cached apart from generic ones');
  check(videoCacheKey(VIDEO_ID, null, 'high') !== videoCacheKey(VIDEO_ID, null), 'high-detail notes are cached apart from the usual ones');
  check(videoCacheKey(VIDEO_ID, 'just the pricing?') === videoCacheKey(VIDEO_ID, 'Just the pricing'), 'the same goal in other words of case and punctuation shares a cache row');

  const again = await useCase.execute({ url: LINK, goal: 'just the pricing' });
  check(again.cached && analyzer.requests.length === 2, 'asking the same goal again is served from the cache');

  let refused = false;
  try {
    await useCase.execute({ url: LINK, goal: 'x'.repeat(301) });
  } catch (error) {
    refused = error instanceof ValidationError;
  }
  check(refused, 'a very long goal is refused');
}

// ── SponsorBlock down ───────────────────────────────────────────────────
{
  const down: SponsorSegmentSource = { async segmentsFor() { throw new Error('down'); } };
  const useCase = new AnalyzeVideoUseCase(new PartAnalyzer(), new MemoryCache(), titles, details(600), logger, { sponsorSegments: down });
  const analysis = await useCase.execute({ url: LINK });
  check(analysis.notes.sections.length === 1 && (analysis.notes.segments ?? []).length === 1, 'the analysis works when SponsorBlock is down');
}

// ── jobs ────────────────────────────────────────────────────────────────
{
  const analyzer = new PartAnalyzer();
  const useCase = new AnalyzeVideoUseCase(analyzer, new MemoryCache(), titles, details(600), logger);
  const jobs = new VideoJobs(useCase, logger);
  const first = jobs.start({ url: LINK });
  const second = jobs.start({ url: `https://www.youtube.com/watch?v=${VIDEO_ID}&t=42s` });
  check(first.jobId === second.jobId, 'the same video while a job runs joins that job');
  await first.settled;
  const done = jobs.get(first.jobId);
  check(done?.status === 'done' && done.result?.notes.sections.length === 1, 'a finished job holds the notes');
  check(analyzer.requests.length === 1, 'and the video was analysed once');
  const third = jobs.start({ url: LINK });
  await third.settled;
  check(third.jobId !== first.jobId && jobs.get(third.jobId)?.result?.cached === true, 'a later job is served from the cache');
  let invalid = false;
  try {
    jobs.start({ url: 'https://vimeo.com/1' });
  } catch (error) {
    invalid = error instanceof ValidationError;
  }
  check(invalid, 'a link that is not YouTube is refused before a job starts');
}

// ── asking a video ──────────────────────────────────────────────────────
{
  class Scripted implements ContentAnalyzer {
    requests: AnalysisRequest[] = [];
    constructor(private readonly answer: (r: AnalysisRequest) => object) {}
    async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
      this.requests.push(request);
      return { text: JSON.stringify(this.answer(request)), sources: [], model: 'm' };
    }
  }
  const cache = new MemoryCache();
  await cache.put({
    videoId: VIDEO_ID,
    promptVersion: 4,
    model: 'm',
    durationSeconds: 3600,
    analysis: {
      text: '', sources: [], videoSource: { uri: LINK, title: 't' }, videoId: VIDEO_ID, durationSeconds: 3600, channel: null, analyzedAt: '', cached: false,
      notes: { title: 't', tldr: [], resources: [], sections: [{ start: 600, end: 900, title: 'Pricing', points: [{ t: 610, text: '$10 a month' }] }] },
    },
  });

  const notesModel = new Scripted(() => ({ covered: true, answer: 'It costs $10 a month.', citations: [{ t: '10:10', quote: '$10 a month' }] }));
  const videoModel = new Scripted(() => ({ covered: true, answer: 'x', citations: [{ t: '1:00', quote: 'x' }] }));
  const ask = new AskVideoUseCase(notesModel, videoModel, cache, logger);
  const fromNotes = await ask.execute({ videoId: VIDEO_ID, question: 'How much is it?' });
  check(fromNotes.from === 'notes' && fromNotes.citations[0].t === 610, 'a question the notes answer is answered from them, with a cited time');
  check(videoModel.requests.length === 0 && !notesModel.requests[0].videoUrl, 'and the video is not sent');
  check(notesModel.requests[0].prompt.userPrompt.includes('$10 a month'), 'the notes are in the prompt');

  const notCovered = new Scripted(() => ({ covered: false, answer: 'NOT_IN_NOTES', citations: [], lookAt: { start: '10:00', end: '15:00' } }));
  const watcher = new Scripted(() => ({ covered: true, answer: 'Annual is $100.', citations: [{ t: '12:00', quote: 'annual plan' }] }));
  const fromVideo = await new AskVideoUseCase(notCovered, watcher, cache, logger).execute({ videoId: VIDEO_ID, question: 'Is there an annual plan?' });
  check(fromVideo.from === 'video' && fromVideo.citations[0].t === 720, 'a question the notes miss goes to the video');
  check(watcher.requests[0].videoClip?.start === 570 && watcher.requests[0].videoClip?.end === 930, 'clipped to the part the notes point to, with some margin');

  let asks = 0;
  const missesClip = new Scripted((r) =>
    ++asks && r.videoClip ? { covered: false, answer: 'Not here.', citations: [] } : { covered: true, answer: 'At 30:00.', citations: [{ t: '30:00', quote: 'there' }] },
  );
  const wider = await new AskVideoUseCase(notCovered, missesClip, cache, logger).execute({ videoId: VIDEO_ID, question: 'Where is it?' });
  check(wider.covered && wider.citations[0].t === 1800 && missesClip.requests.length === 2 && !missesClip.requests[1].videoClip, 'a miss in the clip the notes guessed asks the whole video before saying it is not covered');

  const nothing = new Scripted(() => ({ covered: false, answer: '', citations: [] }));
  const none = await new AskVideoUseCase(nothing, nothing, cache, logger).execute({ videoId: VIDEO_ID, question: 'Who won the 1998 World Cup?' });
  check(!none.covered && none.answer === "The video doesn't cover this." && none.citations.length === 0, 'an uncovered question says so plainly');

  const uncited = new Scripted(() => ({ covered: true, answer: 'Yes.', citations: [] }));
  const unsure = await new AskVideoUseCase(nothing, uncited, cache, logger).execute({ videoId: VIDEO_ID, question: 'Anything?' });
  check(!unsure.covered, 'an answer without a cited moment is not passed off as covered');

  const noNotes = new Scripted(() => ({ covered: true, answer: 'ok', citations: [{ t: '0:05', quote: 'q' }] }));
  const direct = await new AskVideoUseCase(noNotes, noNotes, new MemoryCache(), logger).execute({ videoId: VIDEO_ID, question: 'What?' });
  check(direct.from === 'video' && noNotes.requests.length === 1 && !!noNotes.requests[0].videoUrl, 'without notes the video is asked directly');

  let invalid = 0;
  for (const bad of [{ videoId: 'nope', question: 'q' }, { videoId: VIDEO_ID, question: '  ' }, { videoId: VIDEO_ID, question: 'q'.repeat(501) }]) {
    try {
      await ask.execute(bad);
    } catch (error) {
      if (error instanceof ValidationError) invalid++;
    }
  }
  check(invalid === 3, 'a bad id, an empty and a very long question are refused');

  const budgeted = new AskVideoUseCase(nothing, noNotes, new MemoryCache(), logger);
  let limited = false;
  try {
    for (let i = 0; i < 10; i++) await budgeted.execute({ videoId: VIDEO_ID, question: `q${i}` });
  } catch (error) {
    limited = error instanceof RateLimitedError;
  }
  check(limited, 'questions that need the video are rate limited');
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
