import { ContentUnavailableError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import type { VideoAnalysis } from '../../domain/contentDocument';
import { isRefusal, VIDEO_PROMPT_VERSION, videoContentPrompt } from '../../domain/prompts';
import { parseVideoAnalysis } from '../../domain/videoAnalysisParser';
import { normalizeYoutubeUrl } from '../../domain/youtubeUrl';
import { youtubeVideoId } from '../../domain/youtubeVideoId';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { VideoAnalysisCache } from '../ports/videoAnalysisCache';
import type { VideoTitleFetcher } from '../ports/videoTitleFetcher';

const UNAVAILABLE_MESSAGE =
  'This video cannot be analyzed. Only public YouTube videos can be analyzed, not private, unlisted or removed ones.';

export interface AnalyzeVideoCommand {
  url: string;
  /** Skip the cache and analyse again. */
  refresh?: boolean;
}

/** Saved when the analyzer doesn't say which model answered. */
const UNKNOWN_MODEL = 'unknown';

/**
 * Writes notes from a YouTube video. The model gets the video itself, not
 * what the web says about it. A video that was already analysed with the
 * current prompt is served from the cache instead, so it costs neither time
 * nor video quota again.
 */
export class AnalyzeVideoUseCase {
  /**
   * Analyses that have started but not finished, by video id. Only lives in
   * memory: it is there to merge requests that arrive at the same moment, and
   * the cache takes over once the first one is done.
   */
  private readonly inFlight = new Map<string, Promise<VideoAnalysis>>();
  constructor(
    private readonly analyzer: ContentAnalyzer,
    private readonly cache: VideoAnalysisCache,
    private readonly titleFetcher: VideoTitleFetcher,
    private readonly logger: Logger,
  ) {}

  async execute({ url, refresh = false }: AnalyzeVideoCommand): Promise<VideoAnalysis> {
    if (!url?.trim()) throw new ValidationError('URL is required');

    // Throws a validation error when the link is not a YouTube video.
    const videoUrl = normalizeYoutubeUrl(url);
    const videoId = youtubeVideoId(videoUrl);
    if (videoId === null) {
      return (await this.analyze(videoUrl)).analysis;
    }
    if (!refresh) {
      const cached = await this.readCache(videoId);
      if (cached !== null) {
        return cached;
      }
    }
    // Two clicks on the same video share one model call instead of paying twice.
    const running = this.inFlight.get(videoId);
    if (running !== undefined) {
      this.logger.info('Video analysis already running; waiting for it', { videoId });
      return running;
    }

    const analysis = this.analyzeAndSave(videoUrl, videoId);
    this.inFlight.set(videoId, analysis);
    try {
      return await analysis;
    } finally {
      this.inFlight.delete(videoId);
    }
  }

  /** Analyses a video and keeps the result for next time. */
  private async analyzeAndSave(videoUrl: string, videoId: string): Promise<VideoAnalysis> {
    const fresh = await this.analyze(videoUrl);
    await this.writeCache(videoId, fresh.analysis, fresh.model);
    return fresh.analysis;
  }

  /** Shows the model the video, and turns its notes into an analysis. */
  private async analyze(videoUrl: string): Promise<{ analysis: VideoAnalysis; model: string }> {
    let text: string;
    let model: string | undefined;
    try {
      ({ text, model } = await this.analyzer.analyze({
        prompt: videoContentPrompt(),
        videoUrl,
      }));
    } catch (error) {
      // Gemini answers 403 when it cannot open the video, for example a private one.
      if (error instanceof UpstreamError && error.status === 403) {
        throw new ContentUnavailableError(UNAVAILABLE_MESSAGE);
      }
      throw error;
    }

    if (!text.trim() || isRefusal(text)) {
      throw new ContentUnavailableError(UNAVAILABLE_MESSAGE);
    }

    const { analysis, videoSource } = parseVideoAnalysis(text, videoUrl);

    // The title comes from YouTube; the model does not know it.
    const title = await this.titleFetcher.fetchTitle(videoUrl);
    if (title) {
      videoSource.title = title;
    }

    return { analysis: { text: analysis, sources: [], videoSource }, model: model ?? UNKNOWN_MODEL };
  }

  /**
   * The cached analysis, or null when there is none.
   * Storage can be unavailable while the rest of the app works, so a broken
   * cache counts as a miss rather than failing the request.
   */
  private async readCache(videoId: string): Promise<VideoAnalysis | null> {
    try {
      const cached = await this.cache.get(videoId, VIDEO_PROMPT_VERSION);
      if (cached === null) {
        return null;
      }
      this.logger.info('Video analysis served from cache', { videoId, analyzedAt: cached.createdAt });
      return cached.analysis;
    } catch (error) {
      this.logger.warn('Video cache unavailable; analysing again', {
        videoId,
        reason: (error as Error).message,
      });
      return null;
    }
  }

  /** Saves a fresh analysis. Failing to save only loses the cache, not the answer. */
  private async writeCache(videoId: string, analysis: VideoAnalysis, model: string): Promise<void> {
    try {
      await this.cache.put({
        videoId,
        promptVersion: VIDEO_PROMPT_VERSION,
        model,
        durationSeconds: null,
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
