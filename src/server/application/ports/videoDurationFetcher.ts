/** What the YouTube Data API says about a video, from one lookup. */
export interface VideoDetails {
  durationSeconds: number | null;
  /** The uploader's description, where chapters are written. */
  description: string;
  channel: string | null;
}

// finds the length of a video in seconds, gives null when it cannot
export interface VideoDurationFetcher {
  fetchDurationSeconds(videoId: string): Promise<number | null>;
  /** The length with the description and channel. Optional: without it there are no chapters. */
  fetchDetails?(videoId: string): Promise<VideoDetails | null>;
}
