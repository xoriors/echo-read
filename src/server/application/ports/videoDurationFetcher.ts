// finds the length of a video in seconds, gives null when it cannot
export interface VideoDurationFetcher {
  fetchDurationSeconds(videoId: string): Promise<number | null>;
}
