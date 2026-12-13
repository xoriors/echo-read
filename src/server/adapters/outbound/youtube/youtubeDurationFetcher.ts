import type { Logger } from '../../../application/ports/logger';
import type { VideoDetails, VideoDurationFetcher } from '../../../application/ports/videoDurationFetcher';
import { VideoRequestBudget } from '../../../application/videoRequestBudget';
import { parseIsoDuration } from '../../../domain/isoDuration';

const VIDEOS_URL = 'https://www.googleapis.com/youtube/v3/videos';
const RETRY_DELAY_MS = 5 * 60_000;

export class YoutubeDurationFetcher implements VideoDurationFetcher {
  private readonly budget = new VideoRequestBudget();
  private readonly retryAfter = new Map<string, number>();

  constructor(
    private readonly apiKey: string | undefined,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  async fetchDurationSeconds(videoId: string): Promise<number | null> {
    return (await this.fetchDetails(videoId))?.durationSeconds ?? null;
  }

  /** One request gives the length, the description and the channel: the same quota cost as the length alone. */
  async fetchDetails(videoId: string): Promise<VideoDetails | null> {
    if (!this.apiKey) return null;

    // Only failed requests occupy this map. The rolling budget bounds its size.
    const now = this.now();
    for (const [id, until] of this.retryAfter) {
      if (until <= now) this.retryAfter.delete(id);
    }
    if (this.retryAfter.has(videoId) || this.budget.take(now)) return null;

    const details = await this.request(videoId, this.apiKey);
    if (details?.durationSeconds == null) this.retryAfter.set(videoId, this.now() + RETRY_DELAY_MS);
    return details;
  }

  private async request(videoId: string, apiKey: string): Promise<VideoDetails | null> {
    try {
      const query = new URLSearchParams({ part: 'contentDetails,snippet', id: videoId });
      const response = await fetch(`${VIDEOS_URL}?${query}`, {
        headers: { 'X-Goog-Api-Key': apiKey },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) {
        this.logger.warn('YouTube Data API rejected the request', { videoId, status: response.status });
        return null;
      }

      const data = await response.json();
      const item = data.items?.[0];
      const duration = item?.contentDetails?.duration;
      const durationSeconds = typeof duration === 'string' ? parseIsoDuration(duration) : null;
      if (durationSeconds === null) return null;
      return {
        durationSeconds,
        description: typeof item?.snippet?.description === 'string' ? item.snippet.description : '',
        channel: typeof item?.snippet?.channelTitle === 'string' ? item.snippet.channelTitle : null,
      };
    } catch {
      // Transport errors can include request details. Never log the exception.
      this.logger.warn('YouTube Data API failed', { videoId });
      return null;
    }
  }
}
