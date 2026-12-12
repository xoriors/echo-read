/**
 * Driven port: a video player embedded in the page. The notes only need to
 * jump to a moment, play a range, pause, and know where playback is.
 */
export interface VideoPlayer {
  /** Jumps to a second and plays from there. */
  seek(seconds: number): void;
  /** Plays from `start` and stops at `end`. */
  playRange(start: number, end: number): void;
  pause(): void;
  /** Seconds from the start of the video. */
  currentTime(): number;
  /** Told whenever playback starts (`true`) or stops (`false`). */
  onStateChange(listener: (playing: boolean) => void): void;
  destroy(): void;
}

/** Makes a player for a video inside `host`, resolving once it can be controlled. */
export type VideoPlayerFactory = (host: HTMLElement, videoId: string) => Promise<VideoPlayer>;
