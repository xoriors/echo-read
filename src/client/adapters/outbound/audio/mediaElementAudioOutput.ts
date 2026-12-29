import type { AudioClip, AudioOutput } from '../../../application/ports/audioOutput';
import { BYTES_PER_SAMPLE, NARRATION_SAMPLE_RATE, wavHeader } from './pcm';

interface PcmClip extends AudioClip {
  /** The raw samples. A blob, so starting partway is a slice and not a copy. */
  pcm: Blob;
}

/** Android counts sound as media only from five seconds up; the hold loops. */
const HOLD_SECONDS = 10;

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
  private element: HTMLAudioElement | null = null;
  /** The address of the clip in the element, to release once it is replaced. */
  private clipAddress: string | null = null;
  private silenceAddress: string | null = null;

  /** Where in the clip the element's own clock starts; null when no clip is loaded. */
  private startSeconds: number | null = null;
  private restingPositionSeconds = 0;
  private clipDurationSeconds = 0;
  private rate = 1;
  private volume = 1;

  /** True from `play` or `hold` until the end, or `stop`. */
  private active = false;
  /** Whether an outside pause has been reported and not yet its end. */
  private interrupted = false;
  /** Bumped by every play, hold and stop, to tell late news about an old one. */
  private turn = 0;
  private onEnded: (() => void) | undefined;
  private onPlayingChange: ((playing: boolean) => void) | undefined;

  constructor(
    private readonly sampleRate: number = NARRATION_SAMPLE_RATE,
    private readonly createElement: () => HTMLAudioElement = () => new Audio(),
  ) {}

  async decode(samples: Uint8Array): Promise<AudioClip> {
    return this.clipOf(samples);
  }

  silence(seconds: number): AudioClip {
    return this.clipOf(new Uint8Array(Math.round(seconds * this.sampleRate) * BYTES_PER_SAMPLE));
  }

  play(
    clip: AudioClip,
    offsetSeconds: number,
    onEnded?: () => void,
    onPlayingChange?: (playing: boolean) => void,
  ): void {
    const turn = this.begin(onEnded, onPlayingChange);
    const { pcm } = clip as PcmClip;
    const startByte = Math.min(Math.round(offsetSeconds * this.sampleRate) * BYTES_PER_SAMPLE, pcm.size);

    this.clipDurationSeconds = clip.durationSeconds;
    this.restingPositionSeconds = offsetSeconds;

    // An element given no samples reports an error, not an end.
    if (startByte === pcm.size) {
      queueMicrotask(() => {
        if (turn === this.turn) this.finish();
      });
      return;
    }

    this.startSeconds = offsetSeconds;
    const address = URL.createObjectURL(
      new Blob([wavHeader(pcm.size - startByte, this.sampleRate), pcm.slice(startByte)], { type: 'audio/wav' }),
    );
    this.start(address, { loop: false });
    this.clipAddress = address;
  }

  hold(onPlayingChange?: (playing: boolean) => void): void {
    this.begin(undefined, onPlayingChange);
    if (!this.silenceAddress) {
      const { pcm } = this.silence(HOLD_SECONDS) as PcmClip;
      this.silenceAddress = URL.createObjectURL(new Blob([wavHeader(pcm.size, this.sampleRate), pcm], { type: 'audio/wav' }));
    }
    this.start(this.silenceAddress, { loop: true });
  }

  stop(): void {
    this.settlePosition();
    this.turn++;
    this.active = false;
    this.element?.pause();
  }

  positionSeconds(): number {
    if (this.startSeconds === null || !this.element) return this.restingPositionSeconds;
    return Math.min(this.startSeconds + this.element.currentTime, this.clipDurationSeconds);
  }

  setPlaybackRate(rate: number): void {
    this.rate = rate;
    if (this.element) this.applyRate(this.element);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.element) this.applyVolume(this.element);
  }

  // --- internals -----------------------------------------------------------

  private clipOf(samples: Uint8Array): PcmClip {
    const frames = Math.floor(samples.byteLength / BYTES_PER_SAMPLE);
    const whole = samples.subarray(0, frames * BYTES_PER_SAMPLE) as Uint8Array<ArrayBuffer>;
    return { durationSeconds: frames / this.sampleRate, pcm: new Blob([whole]) };
  }

  private begin(onEnded?: () => void, onPlayingChange?: (playing: boolean) => void): number {
    this.settlePosition();
    this.active = true;
    this.interrupted = false;
    this.onEnded = onEnded;
    this.onPlayingChange = onPlayingChange;
    return ++this.turn;
  }

  /** Freezes the position where it is; the element's clock no longer counts. */
  private settlePosition(): void {
    this.restingPositionSeconds = this.positionSeconds();
    this.startSeconds = null;
  }

  private start(address: string, { loop }: { loop: boolean }): void {
    const element = this.ensureElement();
    const turn = this.turn;
    const previous = this.clipAddress;

    element.loop = loop;
    element.src = address;
    this.clipAddress = null;
    if (previous) URL.revokeObjectURL(previous);
    // A new source puts the element back to its default rate.
    this.applyRate(element);

    element.play().catch((error: unknown) => {
      // Being replaced by the next clip is not a failure, only a refusal is.
      if (turn !== this.turn || (error as Error)?.name === 'AbortError') return;
      this.reportPlaying(false);
    });
  }

  private finish(): void {
    this.startSeconds = null;
    this.restingPositionSeconds = this.clipDurationSeconds;
    this.active = false;
    this.onEnded?.();
  }

  private reportPlaying(playing: boolean): void {
    if (this.interrupted === !playing) return;
    this.interrupted = !playing;
    this.onPlayingChange?.(playing);
  }

  private ensureElement(): HTMLAudioElement {
    if (this.element) return this.element;

    const element = this.createElement();
    this.applyVolume(element);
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
      if (!this.active) element.pause();
      else if (this.interrupted) this.reportPlaying(true);
    });
    element.addEventListener('error', () => {
      if (this.active) this.reportPlaying(false);
    });

    this.element = element;
    return element;
  }

  private applyRate(element: HTMLAudioElement): void {
    element.defaultPlaybackRate = this.rate;
    element.playbackRate = this.rate;
  }

  private applyVolume(element: HTMLAudioElement): void {
    element.volume = this.volume;
    // An iPhone ignores the volume a page sets, but not the mute.
    element.muted = this.volume === 0;
  }
}
