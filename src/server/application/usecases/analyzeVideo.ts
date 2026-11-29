import { ContentUnavailableError, ValidationError } from '../../../shared/domain/errors';
import type { VideoAnalysis } from '../../domain/contentDocument';
import { parseVideoAnalysis } from '../../domain/videoAnalysisParser';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import { isRefusal, videoContentPrompt } from '../../domain/prompts';
import { normalizeYoutubeUrl } from '../../domain/youtubeUrl';

export interface AnalyzeVideoCommand {
  url: string;
}

/**
  * write notes from a youtube video.
  * the model gets the video itself, not what the web says about it.
 */
export class AnalyzeVideoUseCase {
  constructor(private readonly analyzer: ContentAnalyzer) {}

  async execute({ url }: AnalyzeVideoCommand): Promise<VideoAnalysis> {
    if (!url?.trim()) throw new ValidationError('URL is required');

    // throws a validation error when the link is not a youtube video
    const videoUrl = normalizeYoutubeUrl(url);

    const { text } = await this.analyzer.analyze({
      prompt: videoContentPrompt(),
      videoUrl,
    });

    if (!text.trim() || isRefusal(text)) {
      throw new ContentUnavailableError(
        'The AI could not analyze this video. Only public YouTube videos can be analyzed, not private, unlisted or removed ones.',
      );
    }

    const { analysis, videoSource } = parseVideoAnalysis(text, videoUrl);
    return { text: analysis,sources: [], videoSource };
  }
}
