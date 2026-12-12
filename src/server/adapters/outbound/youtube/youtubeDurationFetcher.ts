import type { Logger } from '../../../application/ports/logger';
import type { VideoDurationFetcher } from '../../../application/ports/videoDurationFetcher';
import { parseIsoDuration } from '../../../domain/isoDuration';

// the youtube data api, it needs a key
const VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';

export class YoutubeDurationFetcher implements VideoDurationFetcher {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly logger: Logger,
  ) {}

  async fetchDurationSeconds(videoId: string): Promise<number | null> {
    // without a key we cannot ask, the notes use the biggest time instead
    if (!this.apiKey) return null;

    try {
      const query = new URLSearchParams({ part: 'contentDetails', id: videoId, key: this.apiKey });
      const response = await fetch(`${VIDEOS_URL}?${query.toString()}`, {
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) {
        // the address is not logged, it has the key in it
        this.logger.warn('YouTube Data API rejected the request', { videoId, status: response.status });
        return null;
      }

      const data = await response.json();
      const duration = data.items?.[0]?.contentDetails?.duration;
      return typeof duration === 'string' ? parseIsoDuration(duration) : null;
    } catch (error) {
      this.logger.warn('YouTube Data API failed', { videoId, reason: (error as Error).message });
      return null;
    }
  }
}
