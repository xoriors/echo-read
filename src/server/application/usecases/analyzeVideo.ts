import { ContentUnavailableError, RateLimitedError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import { groundingSourceOf } from '../../../shared/domain/groundingSource';
import type { VideoNotes } from '../../../shared/domain/videoNotes';
import { notesToPlainText } from '../../../shared/domain/videoNotesText';
import type { VideoAnalysis } from '../../domain/contentDocument';
import { VIDEO_PROMPT_VERSION, videoContentPrompt } from '../../domain/prompts';
import { VIDEO_NOTES_RESPONSE_SCHEMA, parseVideoNotes } from '../../domain/videoNotesSchema';
import { cleanVideoNotes, cleanVideoText } from '../../domain/videoNotesValidation';
import { normalizeYoutubeUrl } from '../../domain/youtubeUrl';
import { youtubeVideoId } from '../../domain/youtubeVideoId';
import type { AnalysisResult, ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { CachedVideoAnalysis, VideoAnalysisCache } from '../ports/videoAnalysisCache';
import type { VideoDurationFetcher } from '../ports/videoDurationFetcher';
import type { VideoTitleFetcher } from '../ports/videoTitleFetcher';
import { VideoRequestBudget } from '../videoRequestBudget';

const UNAVAILABLE_MESSAGE =
  'This video cannot be analyzed. Check that the video is public and the configured model has access.';

export interface AnalyzeVideoCommand {
  url: string;
  /** Skip the cached notes and analyse again. */
  refresh?: boolean;
}

function analysisOf(videoId: string, videoUrl: string, notes: VideoNotes): VideoAnalysis {
  return {
    text: notesToPlainText(notes),
    sources: [],
    videoSource: groundingSourceOf(videoUrl, notes.title),
    notes,
    videoId,
  };
}

/** A known duration makes a cache hit free of both YouTube and Gemini requests. */
export class AnalyzeVideoUseCase {
  private readonly refreshBudget = new VideoRequestBudget();
  private readonly inFlight = new Map<string, { promise: Promise<VideoAnalysis>; repairing: boolean }>();

  constructor(
    private readonly analyzer: ContentAnalyzer,
    private readonly cache: VideoAnalysisCache,
    private readonly titleFetcher: VideoTitleFetcher,
    private readonly durationFetcher: VideoDurationFetcher,
    private readonly logger: Logger,
  ) {}

  async execute({ url, refresh = false }: AnalyzeVideoCommand): Promise<VideoAnalysis> {
    if (!url?.trim()) throw new ValidationError('URL is required');
    const videoUrl = normalizeYoutubeUrl(url);
    const videoId = youtubeVideoId(videoUrl);
    if (videoId === null) throw new ValidationError('This is not a link to a YouTube video');
    const cached = await this.readCache(videoId);
    if (!refresh && cached) {
      this.logger.info('Video analysis served from cache', { videoId, analyzedAt: cached.createdAt });
      if (cached.durationSeconds !== null) return cached.analysis;
    }

    // A repair and an explicit refresh must never race to overwrite the same row.
    const running = this.inFlight.get(videoId);
    if (running) {
      if (refresh && running.repairing) {
        await running.promise.catch(() => undefined);
        return this.execute({ url, refresh });
      }
      this.logger.info('Video analysis already running; waiting for it', { videoId });
      return running.promise;
    }

    if (refresh) {
      const wait = this.refreshBudget.take();
      if (wait) throw new RateLimitedError('Too many video refreshes. Please try again later.', 429, wait);
    }

    const repairing = !refresh && cached !== null;
    const promise = this.load(videoId, videoUrl, cached, refresh);
    this.inFlight.set(videoId, { promise, repairing });
    try {
      return await promise;
    } finally {
      this.inFlight.delete(videoId);
    }
  }

  private async load(
    videoId: string,
    videoUrl: string,
    cached: CachedVideoAnalysis | null,
    refresh: boolean,
  ): Promise<VideoAnalysis> {
    // A failed refresh should never throw away a previously verified length.
    const duration = (await this.durationFetcher.fetchDurationSeconds(videoId)) ?? cached?.durationSeconds ?? null;
    if (cached && !refresh) {
      if (duration === null) return cached.analysis;
      const notes = cleanVideoNotes(cached.analysis.notes, duration);
      if (notes.sections.length || notes.tldr.length) {
        const repaired = analysisOf(videoId, videoUrl, notes);
        await this.writeCache(videoId, repaired, cached.model, duration);
        return repaired;
      }
      // Every cached section was beyond the end. Ask again with the real length.
    }

    const { notes, model } = await this.analyze(videoUrl, duration);
    const analysis = analysisOf(videoId, videoUrl, notes);
    await this.writeCache(videoId, analysis, model, duration);
    return analysis;
  }

  private async analyze(videoUrl: string, duration: number | null): Promise<{ notes: VideoNotes; model: string }> {
    let result: AnalysisResult;
    try {
      result = await this.analyzer.analyze({
        prompt: videoContentPrompt(duration),
        videoUrl,
        responseSchema: VIDEO_NOTES_RESPONSE_SCHEMA,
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
    const notes = cleanVideoNotes(answer, duration);
    if (notes.sections.length === 0 && notes.tldr.length === 0) {
      throw new UpstreamError('The AI returned empty video notes. Please try again.', 502);
    }

    const title = await this.titleFetcher.fetchTitle(videoUrl);
    if (title) notes.title = cleanVideoText(title) || notes.title;
    return { notes, model: result.model ?? 'unknown' };
  }

  /** A storage failure counts as a miss, so the reader can still get notes. */
  private async readCache(videoId: string): Promise<CachedVideoAnalysis | null> {
    try {
      return await this.cache.get(videoId, VIDEO_PROMPT_VERSION);
    } catch (error) {
      this.logger.warn('Video cache unavailable; analysing again', {
        videoId,
        reason: (error as Error).message,
      });
      return null;
    }
  }

  private async writeCache(
    videoId: string,
    analysis: VideoAnalysis,
    model: string,
    duration: number | null,
  ): Promise<void> {
    try {
      await this.cache.put({
        videoId,
        promptVersion: VIDEO_PROMPT_VERSION,
        model,
        durationSeconds: duration,
        analysis,
      });
    } catch (error) {
      this.logger.warn('Could not save video analysis to cache', {
        videoId,
        reason: (error as Error).message,
      });
    }
  }
}
