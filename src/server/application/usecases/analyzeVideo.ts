import { createHash } from 'node:crypto';

import { ContentUnavailableError, RateLimitedError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import { groundingSourceOf } from '../../../shared/domain/groundingSource';
import type { VideoChunkProgress, VideoDetailChoice, VideoProgress } from '../../../shared/domain/videoJobs';
import { formatTimestamp, type VideoNotes } from '../../../shared/domain/videoNotes';
import { notesToPlainText } from '../../../shared/domain/videoNotesText';
import { mergeSegments } from '../../../shared/domain/videoSegments';
import type { VideoAnalysis } from '../../domain/contentDocument';
import { VIDEO_PROMPT_VERSION, videoContentPrompt, videoReducePrompt } from '../../domain/prompts';
import { cleanSegments, cleanVerdict } from '../../domain/skipMapValidation';
import { parseChapters } from '../../domain/videoChapters';
import { clipToChunk, mergeChunkNotes, toAbsoluteTimes } from '../../domain/videoChunkNotes';
import { planChunks, type VideoChunk } from '../../domain/videoChunks';
import {
  VIDEO_NOTES_RESPONSE_SCHEMA,
  VIDEO_NOTES_WITH_FOCUS_SCHEMA,
  parseVideoNotes,
} from '../../domain/videoNotesSchema';
import { cleanVideoNotes, cleanVideoText } from '../../domain/videoNotesValidation';
import { normalizeYoutubeUrl } from '../../domain/youtubeUrl';
import { youtubeVideoId } from '../../domain/youtubeVideoId';
import type { AnalysisResult, ContentAnalyzer, VideoDetail } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { SponsorSegmentSource } from '../ports/sponsorSegmentSource';
import type { CachedVideoAnalysis, VideoAnalysisCache } from '../ports/videoAnalysisCache';
import type { VideoChunkCache } from '../ports/videoChunkCache';
import type { VideoDetails, VideoDurationFetcher } from '../ports/videoDurationFetcher';
import type { VideoTitleFetcher } from '../ports/videoTitleFetcher';
import { VideoRequestBudget } from '../videoRequestBudget';

const UNAVAILABLE_MESSAGE =
  'This video cannot be analyzed. Check that the video is public and the configured model has access.';

/** The longest goal worth putting in a prompt. */
export const MAX_GOAL_LENGTH = 300;
/** Parts of a long video analysed at the same time. */
const CHUNK_CONCURRENCY = 3;
/** Each part gets this many tries before the analysis gives up. */
const CHUNK_ATTEMPTS = 2;

export interface AnalyzeVideoCommand {
  url: string;
  /** Skip the cached notes and analyse again. */
  refresh?: boolean;
  /** What the reader wants from the video. Notes made with a goal are cached apart. */
  goal?: string | null;
  /** `high` looks closer at slides and code in a long video, at three times the tokens. */
  detail?: VideoDetailChoice;
  /** Told about each finished part of a long video, so the reader sees them arrive. */
  onProgress?: (progress: VideoProgress) => void;
}

/** Optional collaborators: each one adds something, none is needed for notes. */
export interface AnalyzeVideoExtras {
  /** Crowd-sourced sponsor and intro segments, preferred over the model's guesses. */
  sponsorSegments?: SponsorSegmentSource;
  /** Finished parts of long videos. */
  chunkCache?: VideoChunkCache;
  /** Writes the summary of a long video from its parts' notes; text only. */
  reducer?: ContentAnalyzer;
}

/** The goal as it is compared: case, spacing and trailing punctuation do not make a new goal. */
export function normalizeGoal(goal: string | null | undefined): string | null {
  const cleaned = (goal ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (cleaned.length > MAX_GOAL_LENGTH) throw new ValidationError(`Keep the goal under ${MAX_GOAL_LENGTH} characters.`);
  return cleaned;
}

/**
 * Where notes for this video, goal and detail are cached. Without a goal it
 * is the video id, so generic notes are shared by everyone; with one, a hash
 * of the goal is added, so a goal never changes what others get. Notes made
 * at high detail are kept apart too, so asking for them is never answered
 * with low-detail notes.
 */
export function videoCacheKey(videoId: string, goal: string | null, detail: VideoDetailChoice = 'auto'): string {
  const hash = goal
    ? `~${createHash('sha256').update(goal.toLowerCase().replace(/[.?!\s]+$/, '')).digest('hex').slice(0, 16)}`
    : '';
  return `${videoId}${hash}${detail === 'high' ? '~hi' : ''}`;
}

/** The video id of a link, or a validation error. */
export function videoIdOf(url: string): { videoId: string; videoUrl: string } {
  if (!url?.trim()) throw new ValidationError('URL is required');
  const videoUrl = normalizeYoutubeUrl(url);
  const videoId = youtubeVideoId(videoUrl);
  if (videoId === null) throw new ValidationError('This is not a link to a YouTube video');
  return { videoId, videoUrl };
}

/** SQLite writes `2026-12-12 16:21:19` in UTC; the wire wants ISO 8601. */
function isoFromSqlite(value: string): string {
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(' ', 'T')}Z` : value;
}

interface Analysed {
  notes: VideoNotes;
  model: string;
}

/** A known duration makes a cache hit free of both YouTube and Gemini requests. */
export class AnalyzeVideoUseCase {
  private readonly refreshBudget = new VideoRequestBudget();
  private readonly inFlight = new Map<string, { promise: Promise<VideoAnalysis>; repairing: boolean }>();
  /**
   * Single-request analyses running now, by their plain key. Auto and high
   * detail look the same at one request, so two that overlap share one call.
   */
  private readonly wholeRuns = new Map<string, Promise<VideoAnalysis>>();

  constructor(
    private readonly analyzer: ContentAnalyzer,
    private readonly cache: VideoAnalysisCache,
    private readonly titleFetcher: VideoTitleFetcher,
    private readonly durationFetcher: VideoDurationFetcher,
    private readonly logger: Logger,
    private readonly extras: AnalyzeVideoExtras = {},
  ) {}

  async execute(command: AnalyzeVideoCommand): Promise<VideoAnalysis> {
    const { url, refresh = false } = command;
    const { videoId, videoUrl } = videoIdOf(url);
    const goal = normalizeGoal(command.goal);
    let key = videoCacheKey(videoId, goal, command.detail);
    let cached = await this.readCache(key);
    if (!cached && command.detail === 'high') {
      // High detail only changes how the parts of a long video are looked at;
      // a video short enough for one request has the same notes either way.
      const plainKey = videoCacheKey(videoId, goal);
      const plain = await this.readCache(plainKey);
      if (plain?.durationSeconds != null && planChunks(plain.durationSeconds).length === 1) {
        key = plainKey;
        cached = plain;
      }
    }
    if (!refresh && cached) {
      this.logger.info('Video analysis served from cache', { videoId, analyzedAt: cached.createdAt });
      if (cached.durationSeconds !== null) return this.fromCache(cached);
    }

    // A repair and an explicit refresh must never race to overwrite the same row.
    const running = this.inFlight.get(key);
    if (running) {
      if (refresh && running.repairing) {
        await running.promise.catch(() => undefined);
        return this.execute(command);
      }
      this.logger.info('Video analysis already running; waiting for it', { videoId });
      return running.promise;
    }

    if (refresh) {
      const wait = this.refreshBudget.take();
      if (wait) throw new RateLimitedError('Too many video refreshes. Please try again later.', 429, wait);
    }

    const repairing = !refresh && cached !== null;
    const promise = this.load({ videoId, videoUrl, key, goal, cached, refresh, command });
    this.inFlight.set(key, { promise, repairing });
    try {
      return await promise;
    } finally {
      this.inFlight.delete(key);
    }
  }

  private fromCache(cached: CachedVideoAnalysis): VideoAnalysis {
    return {
      ...cached.analysis,
      durationSeconds: cached.analysis.durationSeconds ?? cached.durationSeconds,
      channel: cached.analysis.channel ?? null,
      // A repair rewrites the row without a new analysis; the analysis keeps its own date.
      analyzedAt: cached.analysis.analyzedAt || isoFromSqlite(cached.createdAt),
      cached: true,
    };
  }

  private async load(job: {
    videoId: string;
    videoUrl: string;
    key: string;
    goal: string | null;
    cached: CachedVideoAnalysis | null;
    refresh: boolean;
    command: AnalyzeVideoCommand;
  }): Promise<VideoAnalysis> {
    const { videoId, videoUrl, key, goal, cached, refresh, command } = job;
    const details = await this.fetchDetails(videoId);
    // A failed refresh should never throw away a previously verified length.
    const duration = details?.durationSeconds ?? cached?.durationSeconds ?? null;
    const channel = details?.channel ?? cached?.analysis.channel ?? null;
    const meta = { videoId, videoUrl, duration, channel };

    if (cached && !refresh) {
      if (duration === null) return this.fromCache(cached);
      const notes = cleanVideoNotes(cached.analysis.notes, duration);
      if (notes.sections.length || notes.tldr.length) {
        // Only the times were checked again; nothing new was analysed.
        const repaired: VideoAnalysis = {
          ...this.analysisOf(meta, notes),
          analyzedAt: this.fromCache(cached).analyzedAt,
          cached: true,
        };
        await this.writeCache(key, { ...repaired, cached: false }, cached.model, duration);
        return repaired;
      }
      // Every cached section was beyond the end. Ask again with the real length.
    }

    const chunks = planChunks(duration, parseChapters(details?.description ?? '', duration));
    if (chunks.length > 1) {
      const sponsor = this.sponsorSegments(videoId);
      const analysed = await this.analyzeLong({ ...meta, key, goal, chunks, refresh, detail: command.detail, onProgress: command.onProgress });
      return this.finish(meta, analysed, sponsor, key);
    }

    // One request means no detail choice was made, so the notes are shared
    // with plain requests: a high-detail request looks for them once the
    // length is known, and overlapping ones share one call until it is saved.
    const plainKey = videoCacheKey(videoId, goal);
    if (!refresh && plainKey !== key) {
      const plain = await this.readCache(plainKey);
      if (plain) return this.fromCache(plain);
    }
    return this.shareWhole(plainKey, async () => {
      const sponsor = this.sponsorSegments(videoId);
      const analysed = await this.analyzeWhole({ ...meta, goal, onProgress: command.onProgress, detail: command.detail });
      return this.finish(meta, analysed, sponsor, plainKey);
    });
  }

  /** Adds the viewers' skip marks and the real title, then saves the notes. */
  private async finish(
    meta: { videoId: string; videoUrl: string; duration: number | null; channel: string | null },
    { notes, model }: Analysed,
    sponsor: ReturnType<AnalyzeVideoUseCase['sponsorSegments']>,
    saveKey: string,
  ): Promise<VideoAnalysis> {
    const { duration } = meta;
    // Viewers marked these by hand; they beat the model's guess where both exist.
    const fromViewers = await sponsor;
    const limit = duration ?? notes.segments?.reduce((end, segment) => Math.max(end, segment.end), 0) ?? 0;
    notes.segments = cleanSegments(mergeSegments(notes.segments ?? [], cleanSegments(fromViewers, limit || Infinity)), limit || Infinity);

    const title = await this.titleFetcher.fetchTitle(meta.videoUrl);
    if (title) notes.title = cleanVideoText(title) || notes.title;
    const analysis = this.analysisOf(meta, notes);
    await this.writeCache(saveKey, analysis, model, duration);
    return analysis;
  }

  private analysisOf(
    meta: { videoId: string; videoUrl: string; duration: number | null; channel: string | null },
    notes: VideoNotes,
  ): VideoAnalysis {
    return {
      text: notesToPlainText(notes),
      sources: [],
      videoSource: groundingSourceOf(meta.videoUrl, notes.title),
      notes,
      videoId: meta.videoId,
      durationSeconds: meta.duration,
      channel: meta.channel,
      analyzedAt: new Date().toISOString(),
      cached: false,
    };
  }

  /** Runs until the notes are saved, so a request that comes later finds them in the cache. */
  private async shareWhole(plainKey: string, run: () => Promise<VideoAnalysis>): Promise<VideoAnalysis> {
    const running = this.wholeRuns.get(plainKey);
    if (running) return running;
    const promise = run();
    this.wholeRuns.set(plainKey, promise);
    try {
      return await promise;
    } finally {
      this.wholeRuns.delete(plainKey);
    }
  }

  /** One request for the whole video. */
  private async analyzeWhole(job: {
    videoId: string;
    videoUrl: string;
    duration: number | null;
    goal: string | null;
    detail?: VideoDetailChoice;
    onProgress?: (progress: VideoProgress) => void;
  }): Promise<Analysed> {
    const whole = { start: 0, end: job.duration ?? 0, state: 'running' as const };
    job.onProgress?.({ videoId: job.videoId, durationSeconds: job.duration, chunks: [whole], partial: null });
    const result = await this.ask(job.videoUrl, job.duration, job.goal, null, 'default');
    const notes = cleanVideoNotes(result.notes, job.duration);
    if (notes.sections.length === 0 && notes.tldr.length === 0) {
      throw new UpstreamError('The AI returned empty video notes. Please try again.', 502);
    }
    return { notes, model: result.model };
  }

  /**
   * A long video in parts: each part is a request clipped to its window,
   * looked at in low detail unless the reader asked for more, a few at a
   * time. Finished parts are cached, so a retry only sends the missing ones.
   * Then a text-only request writes the summary and verdict from their notes.
   */
  private async analyzeLong(job: {
    videoId: string;
    videoUrl: string;
    key: string;
    duration: number | null;
    goal: string | null;
    chunks: VideoChunk[];
    /** Re-analysis: saved parts are not reused, only replaced. */
    refresh: boolean;
    detail?: VideoDetailChoice;
    onProgress?: (progress: VideoProgress) => void;
  }): Promise<Analysed> {
    const { videoId, duration, chunks } = job;
    const detail: VideoDetail = job.detail === 'high' ? 'default' : 'low';
    const states: VideoChunkProgress[] = chunks.map((chunk) => ({ ...chunk, state: 'pending' }));
    const done: Array<VideoNotes | null> = chunks.map(() => null);
    const models = new Set<string>();
    const report = (): void => {
      const finished = done.filter((notes): notes is VideoNotes => notes !== null);
      job.onProgress?.({
        videoId,
        durationSeconds: duration,
        chunks: states.map((state) => ({ ...state })),
        partial: finished.length ? cleanVideoNotes(mergeChunkNotes(finished), duration) : null,
      });
    };
    this.logger.info('Analysing a long video in parts', { videoId, parts: chunks.length, detail });
    report();

    const runChunk = async (index: number): Promise<void> => {
      const chunk = chunks[index];
      const saved = job.refresh ? null : await this.readChunk(job.key, chunk);
      if (saved) {
        done[index] = saved.notes;
        models.add(saved.model);
        states[index].state = 'done';
        report();
        return;
      }
      states[index].state = 'running';
      report();
      let lastError: unknown;
      for (let attempt = 0; attempt < CHUNK_ATTEMPTS; attempt++) {
        try {
          const result = await this.ask(job.videoUrl, duration, job.goal, chunk, detail);
          const notes = clipToChunk(toAbsoluteTimes(result.notes, chunk), chunk);
          // A part with no sections is a part missing from the notes; ask again rather than keep it.
          if (cleanVideoNotes(notes, duration).sections.length === 0) {
            throw new UpstreamError('The AI returned empty notes for a part of the video.', 502);
          }
          done[index] = notes;
          models.add(result.model);
          states[index].state = 'done';
          await this.writeChunk(job.key, { ...chunk, model: result.model, notes });
          report();
          return;
        } catch (error) {
          lastError = error;
          // Nothing to gain from asking again for a video nobody may see.
          if (error instanceof ContentUnavailableError) break;
          this.logger.warn('A part of the video failed', { videoId, start: chunk.start, attempt: attempt + 1 });
        }
      }
      states[index].state = 'failed';
      report();
      throw lastError;
    };

    await runPool(chunks.length, CHUNK_CONCURRENCY, runChunk);

    const merged = mergeChunkNotes(done.filter((notes): notes is VideoNotes => notes !== null));
    if (job.goal && merged.focus) merged.focus.goal = job.goal;
    const summary = await this.summarize(merged, job.goal, duration, done);
    merged.tldr = summary.tldr;
    merged.verdict = summary.verdict;
    const notes = cleanVideoNotes(merged, duration);
    if (notes.sections.length === 0) {
      throw new UpstreamError('The AI returned empty video notes. Please try again.', 502);
    }
    return { notes, model: [...models].join(', ') || 'unknown' };
  }

  /** The summary of the whole video from the parts' notes. A failure costs the summary, not the notes. */
  private async summarize(
    merged: VideoNotes,
    goal: string | null,
    duration: number | null,
    parts: ReadonlyArray<VideoNotes | null>,
  ): Promise<Pick<VideoNotes, 'tldr' | 'verdict'>> {
    const fallback = {
      tldr: parts.flatMap((part) => part?.tldr.slice(0, 1) ?? []).slice(0, 3),
      verdict: null,
    };
    const reducer = this.extras.reducer ?? this.analyzer;
    const withHours = (duration ?? 0) >= 3600;
    try {
      const result = await reducer.analyze({
        prompt: videoReducePrompt(notesAsText(merged, withHours), goal),
        responseSchema: REDUCE_SCHEMA,
      });
      const answer = parseVideoNotes(result.text);
      if (result.incomplete || !answer) return fallback;
      const verdict = answer.verdict && duration !== null ? cleanVerdict(answer.verdict, duration) : answer.verdict;
      return { tldr: answer.tldr.length ? answer.tldr : fallback.tldr, verdict: verdict ?? null };
    } catch (error) {
      this.logger.warn('Could not summarise the parts of a long video', { reason: (error as Error).message });
      return fallback;
    }
  }

  /** One request to the model with the video, or a part of it. */
  private async ask(
    videoUrl: string,
    duration: number | null,
    goal: string | null,
    chunk: VideoChunk | null,
    detail: VideoDetail,
  ): Promise<Analysed> {
    let result: AnalysisResult;
    try {
      result = await this.analyzer.analyze({
        prompt: videoContentPrompt(duration, { goal, chunk }),
        videoUrl,
        ...(chunk ? { videoClip: chunk } : {}),
        ...(detail === 'low' ? { videoDetail: detail } : {}),
        responseSchema: goal ? VIDEO_NOTES_WITH_FOCUS_SCHEMA : VIDEO_NOTES_RESPONSE_SCHEMA,
      });
    } catch (error) {
      if (error instanceof UpstreamError && error.status === 403) {
        throw new ContentUnavailableError(UNAVAILABLE_MESSAGE);
      }
      throw error;
    }

    if (result.incomplete) {
      throw new UpstreamError('The AI stopped before finishing the video notes. Please try again.', 502);
    }
    const answer = parseVideoNotes(result.text);
    if (!answer) {
      throw new UpstreamError('The AI returned unreadable video notes. Please try again.', 502);
    }
    answer.focus = goal ? { goal, points: answer.focus?.points ?? [] } : null;
    return { notes: answer, model: result.model ?? 'unknown' };
  }

  private async fetchDetails(videoId: string): Promise<VideoDetails | null> {
    if (this.durationFetcher.fetchDetails) return this.durationFetcher.fetchDetails(videoId);
    const durationSeconds = await this.durationFetcher.fetchDurationSeconds(videoId);
    return durationSeconds === null ? null : { durationSeconds, description: '', channel: null };
  }

  private async sponsorSegments(videoId: string) {
    if (!this.extras.sponsorSegments) return [];
    try {
      return await this.extras.sponsorSegments.segmentsFor(videoId);
    } catch {
      return [];
    }
  }

  private async readChunk(key: string, chunk: VideoChunk) {
    try {
      return (await this.extras.chunkCache?.get(key, VIDEO_PROMPT_VERSION, chunk.start, chunk.end)) ?? null;
    } catch {
      return null;
    }
  }

  private async writeChunk(key: string, chunk: { start: number; end: number; model: string; notes: VideoNotes }) {
    try {
      await this.extras.chunkCache?.put(key, VIDEO_PROMPT_VERSION, chunk);
    } catch (error) {
      this.logger.warn('Could not save a part of a video analysis', { reason: (error as Error).message });
    }
  }

  /** A storage failure counts as a miss, so the reader can still get notes. */
  private async readCache(key: string): Promise<CachedVideoAnalysis | null> {
    try {
      return await this.cache.get(key, VIDEO_PROMPT_VERSION);
    } catch (error) {
      this.logger.warn('Video cache unavailable; analysing again', {
        videoId: key,
        reason: (error as Error).message,
      });
      return null;
    }
  }

  private async writeCache(
    key: string,
    analysis: VideoAnalysis,
    model: string,
    duration: number | null,
  ): Promise<void> {
    try {
      await this.cache.put({
        videoId: key,
        promptVersion: VIDEO_PROMPT_VERSION,
        model,
        durationSeconds: duration,
        analysis,
      });
    } catch (error) {
      this.logger.warn('Could not save video analysis to cache', {
        videoId: key,
        reason: (error as Error).message,
      });
    }
  }
}

/** Just the summary and verdict. */
const REDUCE_SCHEMA = {
  type: 'object',
  properties: {
    tldr: VIDEO_NOTES_RESPONSE_SCHEMA.properties.tldr,
    verdict: VIDEO_NOTES_RESPONSE_SCHEMA.properties.verdict,
  },
  required: ['tldr', 'verdict'],
};

/** The notes as compact text with times, for a text-only request. */
export function notesAsText(notes: VideoNotes, withHours: boolean): string {
  const clock = (seconds: number): string => formatTimestamp(seconds, withHours);
  const lines: string[] = [];
  if (notes.title) lines.push(`Title: ${notes.title}`);
  if (notes.tldr.length) lines.push('Summary:', ...notes.tldr.map((line) => `- ${line}`));
  if (notes.focus?.points.length) {
    lines.push(`For the goal "${notes.focus.goal}":`, ...notes.focus.points.map((p) => `- [${clock(p.t)}] ${p.text}`));
  }
  for (const section of notes.sections) {
    lines.push(`[${clock(section.start)}–${clock(section.end)}] ${section.title}`);
    for (const point of section.points) lines.push(`- [${clock(point.t)}] ${point.text}`);
  }
  if (notes.resources.length) {
    lines.push('Resources:', ...notes.resources.map((r) => `- [${clock(r.t)}] ${r.label}${r.url ? ` (${r.url})` : ''}`));
  }
  return lines.join('\n');
}

/** Runs `count` tasks, at most `limit` at once; the first failure is thrown once all have settled. */
async function runPool(count: number, limit: number, task: (index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const errors: unknown[] = [];
  const worker = async (): Promise<void> => {
    while (next < count) {
      const index = next++;
      try {
        await task(index);
      } catch (error) {
        errors.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, count) }, worker));
  if (errors.length) throw errors[0];
}
