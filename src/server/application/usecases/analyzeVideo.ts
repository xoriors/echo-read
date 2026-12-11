import { ContentUnavailableError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import { groundingSourceOf } from '../../../shared/domain/groundingSource';
import { notesToPlainText } from '../../../shared/domain/videoNotesText';
import type { VideoAnalysis } from '../../domain/contentDocument';
import { VIDEO_PROMPT_VERSION, videoContentPrompt } from '../../domain/prompts';
import { VIDEO_NOTES_RESPONSE_SCHEMA, parseVideoNotes } from '../../domain/videoNotesSchema';
import { cleanVideoNotes } from '../../domain/videoNotesValidation';
import { normalizeYoutubeUrl } from '../../domain/youtubeUrl';
import { youtubeVideoId } from '../../domain/youtubeVideoId';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { VideoAnalysisCache } from '../ports/videoAnalysisCache';
import type { VideoDurationFetcher } from '../ports/videoDurationFetcher';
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
 * Writes notes with times from a YouTube video. The model gets the video
 * itself, not what the web says about it. A video that was already analysed
 * with the current prompt is served from the cache instead, so it costs
 * neither time nor video quota again.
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
    private readonly durationFetcher: VideoDurationFetcher,
    private readonly logger: Logger,
  ) {}

  async execute({ url, refresh = false }: AnalyzeVideoCommand): Promise<VideoAnalysis> {
    if (!url?.trim()) throw new ValidationError('URL is required');

    // Throws a validation error when the link is not a YouTube video.
    const videoUrl = normalizeYoutubeUrl(url);
    const videoId = youtubeVideoId(videoUrl);
    if (videoId === null) {
      // the notes link to moments of the video, so they need its id
      throw new ValidationError('This is not a link to a YouTube video');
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
    const fresh = await this.analyze(videoUrl, videoId);
    await this.writeCache(videoId, fresh.analysis, fresh.model, fresh.duration);
    return fresh.analysis;
  }

  /** Shows the model the video, and turns its notes into an analysis. */
  private async analyze(
    videoUrl: string,
    videoId: string,
  ): Promise<{ analysis: VideoAnalysis; model: string; duration: number | null }> {
    // the real length of the video, the model is told it and the times are checked against it
    const duration = await this.durationFetcher.fetchDurationSeconds(videoId);

    let text: string;
    let model: string | undefined;
    try {
      ({ text, model } = await this.analyzer.analyze({
        prompt: videoContentPrompt(duration),
        videoUrl,
        responseSchema: VIDEO_NOTES_RESPONSE_SCHEMA,
      }));
    } catch (error) {
      // Gemini answers 403 when it cannot open the video, for example a private one.
      if (error instanceof UpstreamError && error.status === 403) {
        throw new ContentUnavailableError(UNAVAILABLE_MESSAGE);
      }
      throw error;
    }

    const answer = parseVideoNotes(text);
    if (!answer) {
      throw new ContentUnavailableError(UNAVAILABLE_MESSAGE);
    }

    const notes = cleanVideoNotes(answer, duration);
    if (notes.sections.length === 0 && notes.tldr.length === 0) {
      throw new ContentUnavailableError(UNAVAILABLE_MESSAGE);
    }

    // The title comes from YouTube; the model does not know it.
    const title = await this.titleFetcher.fetchTitle(videoUrl);
    if (title) {
      notes.title = title;
    }

    const analysis: VideoAnalysis = {
      text: notesToPlainText(notes),
      sources: [],
      videoSource: groundingSourceOf(videoUrl, notes.title),
      notes,
      videoId,
    };
    return { analysis, model: model ?? UNKNOWN_MODEL, duration };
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
