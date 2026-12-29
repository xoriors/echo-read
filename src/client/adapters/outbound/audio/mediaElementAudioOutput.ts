import type { AudioClip, AudioOutput } from '../../../application/ports/audioOutput';
import { BYTES_PER_SAMPLE, NARRATION_SAMPLE_RATE, wavHeader } from './pcm';

interface WavClip extends AudioClip {
  file: Blob;
  /** Not to be heard at all, whatever the volume. */
  silent: boolean;
}

function wavClip(samples: Uint8Array, silent = false): WavClip {
  const frames = Math.floor(samples.byteLength / BYTES_PER_SAMPLE);
  const pcm = samples.subarray(0, frames * BYTES_PER_SAMPLE) as Uint8Array<ArrayBuffer>;
  return {
    durationSeconds: frames / NARRATION_SAMPLE_RATE,
    file: new Blob([wavHeader(pcm.byteLength, NARRATION_SAMPLE_RATE), pcm], { type: 'audio/wav' }),
    silent,
  };
}

/** Some 65 dB below full scale: far too quiet to hear. */
const FAINT = 15;

/**
 * Silence to a listener, but not to a browser, which goes by the level of the
 * signal: a page playing pure zeros counts as one that has stopped playing, and
 * is throttled like any other.
 */
function silentClip(seconds: number): WavClip {
  const noise = Int16Array.from({ length: Math.round(seconds * NARRATION_SAMPLE_RATE) }, () => (Math.random() < 0.5 ? FAINT : -FAINT));
  return wavClip(new Uint8Array(noise.buffer), true);
}

/**
 * Looped while holding, and made once, when first wanted. Android gives sound
 * its media player only from five seconds up.
 */
let holdClip: WavClip | null = null;

/**
 * The speaker port over an `<audio>` element.
 *
 * It is a media element, rather than Web Audio, for the sake of a phone in a
 * pocket. Android lets a page go on in the background while it plays *media*:
 * it takes audio focus, and shows the player on the lock screen. Sound made
 * with an `AudioContext` does neither, so the page is put to sleep after a
 * while, and the narration with it.
 *
 * One element plays everything for as long as the output lives. The phone then
 * sees one player that never stops, and the tap that started it keeps counting
 * as permission to play for every clip after it.
 */
export class MediaElementAudioOutput implements AudioOutput {
  /** The clip in the element, and the address to release once it is replaced. */
  private loaded: { clip: WavClip; address: string } | null = null;
  private volume = 1;

  /** The clip whose position is reported; a hold leaves the last one's standing. */
  private current: AudioClip | null = null;
  private restingPositionSeconds = 0;

  /** True from `play` or `hold` until the end, or `stop`. */
  private active = false;
  /** Whether an outside pause has been reported and not yet its end. */
  private interrupted = false;
  /** Bumped by every play, hold and stop, to tell late news about an old one. */
  private turn = 0;
  private onEnded: (() => void) | undefined;
  private onPlayingChange: ((playing: boolean) => void) | undefined;

  constructor(private readonly element: HTMLAudioElement = new Audio()) {
    element.addEventListener('ended', () => {
      // The news arrives a moment later, by when another clip may be playing.
      if (this.active && element.ended) this.finish();
    });
    element.addEventListener('pause', () => {
      // `stop` and a clip's own end pause too. What is left is the phone: a
      // call, another app, headphones pulled out.
      if (this.active && element.paused && !element.ended) this.reportPlaying(false);
    });
    element.addEventListener('play', () => {
      // Stopped by the app means stopped, whoever presses play on the element.
      if (this.active) this.reportPlaying(true);
      else element.pause();
    });
    element.addEventListener('error', () => {
      // An element in error plays nothing until it is given a source again.
      this.unload();
      if (this.active) this.reportPlaying(false);
    });
  }

  decode(samples: Uint8Array): AudioClip {
    return wavClip(samples);
  }

  silence(seconds: number): AudioClip {
    return silentClip(seconds);
  }

  play(
    clip: AudioClip,
    offsetSeconds: number,
    onEnded?: () => void,
    onPlayingChange?: (playing: boolean) => void,
  ): void {
    // Nothing left to play. An element would play a clip from its end over
    // again from the start, and calls one with no samples an error.
    const over = offsetSeconds >= clip.durationSeconds;
    if (over) this.stop();

    this.begin(onEnded, onPlayingChange);
    this.restingPositionSeconds = offsetSeconds;

    if (over) {
      const { turn } = this;
      queueMicrotask(() => {
        if (turn === this.turn) this.finish();
      });
      return;
    }

    this.current = clip;
    this.start(clip as WavClip, offsetSeconds, false);
  }

  hold(onPlayingChange?: (playing: boolean) => void): void {
    this.begin(undefined, onPlayingChange);
    this.start((holdClip ??= silentClip(10)), 0, true);
  }

  stop(): void {
    this.settlePosition();
    this.turn++;
    this.active = false;
    this.element.pause();
  }

  positionSeconds(): number {
    if (!this.current) return this.restingPositionSeconds;
    return Math.min(this.element.currentTime, this.current.durationSeconds);
  }

  setPlaybackRate(rate: number): void {
    // The default too: a new source puts the element back to it.
    this.element.defaultPlaybackRate = rate;
    this.element.playbackRate = rate;
  }

  setVolume(volume: number): void {
    this.volume = volume;
    this.applyVolume();
  }

  // --- internals -----------------------------------------------------------

  private begin(onEnded?: () => void, onPlayingChange?: (playing: boolean) => void): void {
    this.settlePosition();
    this.turn++;
    this.active = true;
    this.interrupted = false;
    this.onEnded = onEnded;
    this.onPlayingChange = onPlayingChange;
  }

  /** Freezes the position where it is; the element's clock no longer counts. */
  private settlePosition(): void {
    this.restingPositionSeconds = this.positionSeconds();
    this.current = null;
  }

  private start(clip: WavClip, offsetSeconds: number, loop: boolean): void {
    // Moving within a clip already in the element is a seek, not a new load:
    // a dragged slider asks for dozens a second.
    if (this.loaded?.clip !== clip) {
      this.unload();
      const address = URL.createObjectURL(clip.file);
      this.element.src = address;
      this.loaded = { clip, address };
      this.applyVolume();
    }
    this.element.loop = loop;
    this.element.currentTime = offsetSeconds;

    const { turn } = this;
    this.element.play().catch((error: unknown) => {
      // Being replaced by the next clip is not a failure, only a refusal is.
      if (turn !== this.turn || (error as Error)?.name === 'AbortError') return;
      this.reportPlaying(false);
    });
  }

  private applyVolume(): void {
    // Silence is as quiet as it may be already: turned down with the rest, it
    // would be the pure silence that a browser takes for not playing.
    this.element.volume = this.loaded?.clip.silent ? 1 : this.volume;
    // An iPhone ignores the volume a page sets, but not the mute.
    this.element.muted = this.volume === 0;
  }

  private unload(): void {
    if (this.loaded) URL.revokeObjectURL(this.loaded.address);
    this.loaded = null;
  }

  private finish(): void {
    this.settlePosition();
    this.active = false;
    this.onEnded?.();
  }

  private reportPlaying(playing: boolean): void {
    if (this.interrupted === !playing) return;
    this.interrupted = !playing;
    this.onPlayingChange?.(playing);
  }
}
