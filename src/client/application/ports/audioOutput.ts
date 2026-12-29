/**
 * A decoded, playable piece of audio. Deliberately opaque: only the adapter
 * that produced it knows what is inside.
 */
export interface AudioClip {
  readonly durationSeconds: number;
}

/**
 * Hears what the app did not ask for: the phone pausing the sound for a call
 * and resuming it after, or, as `'refused'`, the browser not letting it start
 * because nobody has tapped the page yet.
 */
export type PlayingChange = (playing: boolean, why?: 'refused') => void;

/**
 * Driven port: the speaker.
 *
 * `positionSeconds` is authoritative — the adapter owns the clock, because
 * only it knows how the playback rate warps wall time.
 */
export interface AudioOutput {
  decode(samples: Uint8Array): AudioClip;
  /**
   * Starts `clip` from `offsetSeconds`. `onEnded` runs once if the clip plays
   * through to its end, and never if it is stopped first.
   *
   * The speaker reports the end itself because nothing else can be relied on
   * to notice it: a background tab gets no animation frames and throttled
   * timers, but audio keeps playing and its end is still delivered.
   *
   * `stop` and the end itself are not reported through `onPlayingChange`.
   */
  play(clip: AudioClip, offsetSeconds: number, onEnded?: () => void, onPlayingChange?: PlayingChange): void;
  /**
   * Keeps the speaker running, silently, until the next `play` or `stop`.
   *
   * For while the next thing to say is still being made. A phone lets a page
   * run in the background only as long as it is playing, so a page that falls
   * silent to wait may never be woken for what it was waiting for.
   */
  hold(onPlayingChange?: PlayingChange): void;
  /** A clip with nothing to hear, for a pause that is timed by the speaker itself. */
  silence(seconds: number): AudioClip;
  stop(): void;
  positionSeconds(): number;
  setPlaybackRate(rate: number): void;
  /** Gain, 0–1. Applies to what is playing now and everything played after. */
  setVolume(volume: number): void;
}
