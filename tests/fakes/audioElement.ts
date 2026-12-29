import { MediaElementAudioOutput } from '../../src/client/adapters/outbound/audio/mediaElementAudioOutput';

/**
 * An `<audio>` element for Node, driven by hand.
 *
 * It follows the parts of the HTML media element's behaviour the output relies
 * on: assigning `src` abandons what was playing without a `pause` event, a
 * clip that plays out fires `pause` and then `ended`, and the browser itself
 * may pause or resume the element (a phone call, the lock screen).
 */
export class FakeAudioElement extends EventTarget {
  currentTime = 0;
  volume = 1;
  muted = false;
  loop = false;
  paused = true;
  ended = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  /** Every address given to the element, in order. */
  readonly sources: string[] = [];
  plays = 0;
  /** Set to make `play()` refuse, as a browser does before any tap. */
  refusal: Error | null = null;
  private address = '';

  get src(): string {
    return this.address;
  }

  set src(value: string) {
    this.address = value;
    this.sources.push(value);
    this.paused = true;
    this.ended = false;
    this.currentTime = 0;
    this.playbackRate = this.defaultPlaybackRate;
  }

  async play(): Promise<void> {
    if (this.refusal) throw this.refusal;
    this.plays++;
    this.ended = false;
    if (!this.paused) return;
    this.paused = false;
    this.dispatchEvent(new Event('play'));
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }

  // --- what the world does to it -------------------------------------------

  /** The clip plays through to its end. */
  finish(): void {
    if (this.paused) throw new Error('nothing is playing');
    if (this.loop) return;
    this.ended = true;
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
    this.dispatchEvent(new Event('ended'));
  }

  /** The bytes behind the current address. */
  async bytes(): Promise<Uint8Array> {
    return new Uint8Array(await (await fetch(this.address)).arrayBuffer());
  }
}

/** The production output over a fake element. */
export const outputOver = (element: FakeAudioElement): MediaElementAudioOutput =>
  new MediaElementAudioOutput(element as unknown as HTMLAudioElement);

/** From here on a timer throws: a page nobody is looking at cannot count on one. */
export function takeTimersAway(): void {
  globalThis.setTimeout = (() => {
    throw new Error('a hidden page cannot count on timers');
  }) as unknown as typeof setTimeout;
}

/** The largest sample in a WAV file, 0 to 32768. */
export function loudest(wav: Uint8Array): number {
  const samples = new Int16Array(wav.slice(44).buffer);
  return samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
}

/** Lets every pending promise chain run to its next await. */
export const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve));
};
