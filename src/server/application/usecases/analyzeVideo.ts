import { ContentUnavailableError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import type { VideoAnalysis } from '../../domain/contentDocument';
import { isRefusal, videoContentPrompt } from '../../domain/prompts';
import { parseVideoAnalysis } from '../../domain/videoAnalysisParser';
import { normalizeYoutubeUrl } from '../../domain/youtubeUrl';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { VideoTitleFetcher } from '../ports/videoTitleFetcher';

const UNAVAILABLE_MESSAGE =
  'This video cannot be analyzed. Only public YouTube videos can be analyzed, not private, unlisted or removed ones.';

export interface AnalyzeVideoCommand {
  url: string;
}

/**
 * write notes from a youtube video.
 * the model gets the video itself, not what the web says about it.
 */
export class AnalyzeVideoUseCase {
  constructor(
    private readonly analyzer: ContentAnalyzer,
    private readonly titleFetcher: VideoTitleFetcher,
  ) {}

  async execute({ url }: AnalyzeVideoCommand): Promise<VideoAnalysis> {
    if (!url?.trim()) throw new ValidationError('URL is required');

    // throws a validation error when the link is not a youtube video
    const videoUrl = normalizeYoutubeUrl(url);

    let text: string;
    try {
      ({ text } = await this.analyzer.analyze({
        prompt: videoContentPrompt(),
        videoUrl,
      }));
    } catch (error) {
      // gemini answers 403 when it cannot open the video, for example a private one
      if (error instanceof UpstreamError && error.status === 403) {
        throw new ContentUnavailableError(UNAVAILABLE_MESSAGE);
      }
      throw error;
    }

    if (!text.trim() || isRefusal(text)) {
      throw new ContentUnavailableError(UNAVAILABLE_MESSAGE);
    }

    const { analysis, videoSource } = parseVideoAnalysis(text, videoUrl);

    // the title comes from youtube, the model does not know it
    const title = await this.titleFetcher.fetchTitle(videoUrl);
    if (title) {
      videoSource.title = title;
    }

    return { text: analysis, sources: [], videoSource };
  }
}
