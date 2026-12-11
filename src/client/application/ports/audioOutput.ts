/**
 * A decoded, playable piece of audio. Deliberately opaque: only the adapter
 * that produced it knows what is inside.
 */
export interface AudioClip {
  readonly durationSeconds: number;
}

/**
 * Driven port: the speaker.
 *
 * `positionSeconds` is authoritative — the adapter owns the clock, because
 * only it knows how the playback rate warps wall time.
 */
export interface AudioOutput {
  decode(samples: Uint8Array): Promise<AudioClip>;
  /**
   * Starts `clip` from `offsetSeconds`. `onEnded` runs once if the clip plays
   * through to its end, and never if it is stopped first.
   *
   * The speaker reports the end itself because nothing else can be relied on
   * to notice it: a background tab gets no animation frames and throttled
   * timers, but audio keeps playing and its end is still delivered.
   */
  play(clip: AudioClip, offsetSeconds: number, onEnded?: () => void): void;
  stop(): void;
  positionSeconds(): number;
  setPlaybackRate(rate: number): void;
  /** Gain, 0–1. Applies to what is playing now and everything played after. */
  setVolume(volume: number): void;
}
