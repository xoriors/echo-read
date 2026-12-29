import type { AudioClip, AudioOutput } from './ports/audioOutput';
import type { MediaControls } from './ports/mediaControls';

/**
 * Plays an explainer video's soundtrack and reports the time, which the frames
 * follow. The sound goes on when the page is out of sight and no frame is
 * drawn; the picture catches up when it is seen again.
 *
 * It starts with `open`, before there is anything to play. Making a video
 * takes a while, and a phone keeps the page going for it in the background
 * only while the page is playing something.
 */
export class VideoPlayback {
  private clip: AudioClip | null = null;
  private active = false;
  private pausedAt = 0;
  /** Hears every change, whether the app, the phone or the end made it. */
  onPlayingChange: ((playing: boolean) => void) | null = null;

  constructor(
    private readonly audio: AudioOutput,
    private readonly mediaControls: MediaControls,
  ) {}

  /** Playing, or waiting for the soundtrack in order to play it. */
  get playing(): boolean {
    return this.active;
  }

  get time(): number {
    return this.active && this.clip ? this.audio.positionSeconds() : this.pausedAt;
  }

  open(): void {
    this.clip = null;
    this.pausedAt = 0;
    this.start();
  }

  /** The soundtrack is ready: it plays, unless it was paused while waiting. */
  load(soundtrack: Uint8Array): void {
    this.clip = this.audio.decode(soundtrack);
    if (this.active) this.start();
  }

  /** Goes on from where it was, or over again once it has ended. */
  play(): void {
    if (this.active) return;
    if (this.clip && this.pausedAt >= this.clip.durationSeconds - 0.1) this.pausedAt = 0;
    this.start();
  }

  private start(): void {
    this.mediaControls.handle(this, { play: () => this.play(), pause: () => this.pause() });
    if (this.clip) {
      this.audio.play(this.clip, this.pausedAt, () => this.settle(), this.onInterruption);
    } else {
      this.audio.hold(this.onInterruption);
    }
    this.setActive(true);
  }

  pause(): void {
    this.settle();
    this.audio.stop();
  }

  seek(to: number): void {
    this.pausedAt = Math.max(0, Math.min(to, this.clip?.durationSeconds ?? 0));
    if (this.active) this.start();
    // Interrupted, perhaps: the phone would resume it from where it was.
    else this.audio.stop();
  }

  close(): void {
    this.pause();
    this.clip = null;
    this.mediaControls.handle(this, null);
  }

  private readonly onInterruption = (playing: boolean): void => {
    // Started again rather than left to go on: the soundtrack may have come
    // while it was the wait for it that was interrupted.
    if (playing) this.start();
    else this.settle();
  };

  private settle(): void {
    this.pausedAt = this.time;
    this.setActive(false);
  }

  private setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.onPlayingChange?.(active);
  }
}
