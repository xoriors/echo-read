import type { Logger } from '../../../application/ports/logger';
import type { VideoTitleFetcher } from '../../../application/ports/videoTitleFetcher';

// youtube gives the title of a video here, no api key needed
const OEMBED_URL = 'https://www.youtube.com/oembed';

export class YoutubeTitleFetcher implements VideoTitleFetcher {
  constructor(private readonly logger: Logger) {}

  async fetchTitle(url: string): Promise<string | null> {
    try {
      // stop waiting after 5 seconds, a missing title is not important
      const response = await fetch(`${OEMBED_URL}?url=${encodeURIComponent(url)}&format=json`, {
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) {
        this.logger.warn('YouTube oEmbed rejected the request', { url, status: response.status });
        return null;
      }

      const data = await response.json();
      if (typeof data.title === 'string' && data.title.trim() !== '') {
        return data.title.trim();
      }
      return null;
    } catch (error) {
      // the analysis must go on without a title
      this.logger.warn('YouTube oEmbed failed', { url, reason: (error as Error).message });
      return null;
    }
  }
}
