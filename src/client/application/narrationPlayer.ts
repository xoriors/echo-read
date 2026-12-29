import { messageOf } from '../../shared/domain/errors';
import { Narration, type NarrationPosition } from '../domain/narration';
import { PlaybackState, REWIND_SECONDS } from '../domain/playback';
import type { AudioClip, AudioOutput } from './ports/audioOutput';
import type { MediaControls } from './ports/mediaControls';
import type { SpeechGateway } from './ports/speechGateway';
import type { StatusChannel, Unsubscribe } from './ports/statusChannel';
import type { Ticker } from './ports/ticker';

export interface NarrationSnapshot {
  state: PlaybackState;
  isLoaded: boolean;
  chunkIndex: number;
  chunkCount: number;
  positionSeconds: number;
  durationSeconds: number;
  /** Progress through the whole document, 0–1. */
  documentProgress: number;
  voice: string;
  speed: number;
  error: string | null;
}

export interface PlayTarget {
  chunkIndex: number;
  /** Absolute offset into the clip. Takes precedence over `chunkProgress`. */
  offsetSeconds?: number;
  /** Relative offset into the clip, 0–1. */
  chunkProgress?: number;
  /**
   * Speak the chunk from this character on, rather than from its start.
   *
   * Seeking by time can only ever estimate where a word falls, because speech
   * is not evenly paced. Synthesising from the character instead makes the
   * audio *begin* at that word, so landing on it is exact.
   */
  characterInChunk?: number;
}

export interface NarrationPlayerDeps {
  speech: SpeechGateway;
  audio: AudioOutput;
  ticker: Ticker;
  status: StatusChannel;
  defaultVoice: string;
  mediaControls: MediaControls;
}

/**
 * How many parts are kept ready after the one playing. Two, so that one slow
 * answer does not leave a listener in silence. They are asked for one at a
 * time: the speech service prefers it, and each request can then name the model
 * the last one was voiced by.
 */
const PARTS_AHEAD = 2;

const IDLE_SNAPSHOT: NarrationSnapshot = {
  state: PlaybackState.Idle,
  isLoaded: false,
  chunkIndex: 0,
  chunkCount: 0,
  positionSeconds: 0,
  durationSeconds: 0,
  documentProgress: 0,
  voice: '',
  speed: 1,
  error: null,
};

/**
 * Reads a document aloud.
 *
 * This is the heart of the browser hexagon: it decides *when* to synthesise,
 * what to keep, when to advance and what the transport controls should show.
 * Everything it touches — the network, the speaker, the frame clock — is a
 * port, so none of that reasoning is entangled with React or the browser's audio.
 *
 * State is exposed as an immutable snapshot plus a subscription, so the UI can
 * bind to it without the player knowing a view layer exists.
 */
export class NarrationPlayer {
  private narration = Narration.empty();
  private snapshot: NarrationSnapshot;
  private readonly listeners = new Set<() => void>();

  private readonly clips = new Map<number, AudioClip>();
  /**
   * Character offset within the current chunk that `currentClip` starts at.
   * Non-zero after a seek-to-word, and needed to keep progress honest: the
   * clip then covers only the tail of the chunk.
   */
  private clipStartCharacter = 0;
  /**
   * The one partial clip worth keeping: the current seek-to-word. Holding it
   * means pausing, resuming or scrubbing after a tap does not pay for the
   * same synthesis again.
   */
  private partialClip: { chunkIndex: number; start: number; clip: AudioClip } | null = null;
  /** Clips being made, by the chunk and the character they start at. */
  private readonly inFlight = new Map<string, Promise<AudioClip>>();
  /** Cleared when the wait for a document is paused, so it is not read out on arrival. */
  private readOnArrival = true;
  private currentClip: AudioClip | null = null;
  /** Where in its chunk the clip being waited for is to start. */
  private awaited = { startCharacter: 0, offsetSeconds: 0 };

  /** Bumped whenever cached audio stops being valid (new text or new voice). */
  private contentGeneration = 0;
  /** Bumped on every transport command, to discard superseded playbacks. */
  private playToken = 0;

  constructor(private readonly deps: NarrationPlayerDeps) {
    this.snapshot = { ...IDLE_SNAPSHOT, voice: deps.defaultVoice };
  }

  // --- observation -------------------------------------------------------

  getSnapshot = (): NarrationSnapshot => this.snapshot;

  subscribe = (listener: () => void): Unsubscribe => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The document being narrated, for text rendering and click-to-seek. */
  get document(): Narration {
    return this.narration;
  }

  // --- loading -----------------------------------------------------------

  /** Replaces the document and, unless told otherwise, starts reading it. */
  async load(text: string, { autoplay = true }: { autoplay?: boolean } = {}): Promise<void> {
    this.haltPlayback();
    this.contentGeneration++;
    this.clips.clear();
    this.inFlight.clear();
    this.currentClip = null;
    this.partialClip = null;
    this.clipStartCharacter = 0;
    this.narration = Narration.of(text);
    if (this.narration.isEmpty) this.deps.mediaControls.handle(this, null);

    this.patch({
      state: PlaybackState.Idle,
      isLoaded: !this.narration.isEmpty,
      chunkIndex: 0,
      chunkCount: this.narration.chunkCount,
      positionSeconds: 0,
      durationSeconds: 0,
      documentProgress: 0,
      error: null,
    });

    const read = autoplay && this.readOnArrival;
    this.readOnArrival = true;
    if (read && !this.narration.isEmpty) await this.playFrom({ chunkIndex: 0 });
    else this.deps.status.publish('');
  }

  /**
   * A document to read is on its way: keeps the page playing, and so awake in
   * the background, until `load` brings it or `reset` gives it up.
   */
  expect(): void {
    this.readOnArrival = true;
    this.takeMediaButtons();
    this.deps.audio.hold((playing, why) => {
      // Refused for want of a tap, there may have been one by then.
      if (why !== 'refused') this.readOnArrival = playing;
    });
  }

  /** Discards the document entirely, returning to the empty state. */
  reset(): void {
    this.haltPlayback();
    this.contentGeneration++;
    this.clips.clear();
    this.inFlight.clear();
    this.currentClip = null;
    this.partialClip = null;
    this.clipStartCharacter = 0;
    this.narration = Narration.empty();
    this.readOnArrival = true;
    this.deps.mediaControls.handle(this, null);
    this.patch({ ...IDLE_SNAPSHOT, voice: this.snapshot.voice, speed: this.snapshot.speed });
  }

  // --- transport ---------------------------------------------------------

  async playFrom({ chunkIndex, offsetSeconds, chunkProgress, characterInChunk }: PlayTarget): Promise<void> {
    if (!this.narration.hasChunk(chunkIndex)) {
      this.stop();
      return;
    }

    const token = ++this.playToken;
    const generation = this.contentGeneration;
    const startCharacter = characterInChunk ?? 0;

    this.deps.audio.stop();
    this.deps.ticker.stop();
    this.awaited = { startCharacter, offsetSeconds: offsetSeconds ?? 0 };
    this.takeMediaButtons();
    // Before anything is awaited: this may be the tap that lets the page play,
    // and in the background it is what keeps the page awake for the answer.
    if (!this.readyClip(chunkIndex, startCharacter)) this.deps.audio.hold(this.onInterruption);
    this.patch({ state: PlaybackState.Buffering, chunkIndex, error: null });
    this.deps.status.publish(`Playing part ${chunkIndex + 1} of ${this.narration.chunkCount}...`);

    const pending = this.clipFor(chunkIndex, startCharacter);
    // The next part is requested now, not once this one is playing. The first
    // parts of a document are short — that is what gets audio out quickly —
    // so the head start is what keeps the seam after them from being a stall.
    void this.readAhead(chunkIndex + 1, token);

    let clip: AudioClip;
    try {
      clip = await pending;
    } catch (error) {
      if (this.isStale(token, generation)) return;
      this.fail(`Failed to load audio for part ${chunkIndex + 1}: ${messageOf(error)}`);
      return;
    }

    if (this.isStale(token, generation)) return;

    const offset = clampSeconds(
      offsetSeconds ?? (chunkProgress ?? 0) * clip.durationSeconds,
      clip.durationSeconds,
    );

    this.clipStartCharacter = startCharacter;
    this.currentClip = clip;
    this.deps.audio.setPlaybackRate(this.snapshot.speed);
    this.deps.audio.play(clip, offset, () => this.finishClip(token), this.onInterruption);
    this.deps.ticker.start(this.onTick);

    this.patch({
      state: PlaybackState.Playing,
      chunkIndex,
      durationSeconds: clip.durationSeconds,
      positionSeconds: offset,
    });
    this.deps.status.publish('');
  }

  /** Resumes from wherever the transport currently sits. */
  async resume(): Promise<void> {
    const { isLoaded, state } = this.snapshot;
    // While buffering it is on its way already, and the position still shown
    // belongs to the part before.
    if (!isLoaded || state === PlaybackState.Playing || state === PlaybackState.Buffering) return;
    await this.playFrom({
      chunkIndex: this.snapshot.chunkIndex,
      offsetSeconds: this.snapshot.positionSeconds,
      characterInChunk: this.clipStartCharacter,
    });
  }

  pause(): void {
    if (!this.snapshot.isLoaded) {
      this.readOnArrival = false;
      this.haltPlayback();
      return;
    }
    if (this.snapshot.state === PlaybackState.Buffering) {
      this.haltPlayback();
      this.abandonWait({ state: PlaybackState.Paused });
      return;
    }
    if (this.snapshot.state === PlaybackState.Paused) {
      // Paused by the phone, perhaps, which would resume it. Not after this.
      this.haltPlayback();
      return;
    }
    if (this.snapshot.state !== PlaybackState.Playing) return;

    this.haltPlayback();
    this.showPaused();
  }

  stop(): void {
    this.haltPlayback();
    this.clipStartCharacter = 0;
    this.deps.mediaControls.handle(this, null);
    this.patch({ state: PlaybackState.Idle, positionSeconds: 0, documentProgress: this.progressAt(0) });
  }

  /** Moves within the current chunk, keeping playback going if it was. */
  seekTo(seconds: number): void {
    const positionSeconds = clampSeconds(seconds, this.snapshot.durationSeconds);

    if (this.snapshot.state === PlaybackState.Playing) {
      void this.playFrom({
        chunkIndex: this.snapshot.chunkIndex,
        offsetSeconds: positionSeconds,
        characterInChunk: this.clipStartCharacter,
      });
      return;
    }

    // The phone would resume an interrupted clip from where it was, not from here.
    if (this.snapshot.state === PlaybackState.Paused) this.haltPlayback();
    this.patch({ positionSeconds, documentProgress: this.progressAt(positionSeconds) });
  }

  rewind(seconds = REWIND_SECONDS): void {
    this.seekTo(this.snapshot.positionSeconds - seconds);
  }

  skipToNextChunk(): void {
    void this.playFrom({ chunkIndex: this.snapshot.chunkIndex + 1 });
  }

  /** Jumps to the passage containing a character of the rendered text. */
  playFromCharacter(characterIndex: number): void {
    if (this.narration.isEmpty) return;
    const position: NarrationPosition = this.narration.locate(characterIndex);
    void this.playFrom({
      chunkIndex: position.chunkIndex,
      characterInChunk: position.characterInChunk,
    });
  }

  // --- settings ----------------------------------------------------------

  /** Changing voice invalidates every cached clip, so it re-reads from here. */
  async setVoice(voice: string): Promise<void> {
    if (voice === this.snapshot.voice) return;
    if (this.snapshot.state === PlaybackState.Buffering) this.abandonWait({ state: PlaybackState.Paused });

    const wasActive = this.snapshot.state === PlaybackState.Playing || this.snapshot.state === PlaybackState.Paused;
    const resumeFrom: PlayTarget = {
      chunkIndex: this.snapshot.chunkIndex,
      offsetSeconds: this.snapshot.positionSeconds,
      characterInChunk: this.clipStartCharacter,
    };

    this.haltPlayback();
    this.contentGeneration++;
    this.clips.clear();
    this.inFlight.clear();
    this.partialClip = null;
    this.patch({ voice });

    if (!wasActive || this.narration.isEmpty) return;

    this.deps.status.publish('Changing voice...');
    this.patch({ state: PlaybackState.Buffering });
    await this.playFrom(resumeFrom);
  }

  setSpeed(speed: number): void {
    this.patch({ speed });
    this.deps.audio.setPlaybackRate(speed);
  }

  // --- internals ---------------------------------------------------------

  /**
   * Stops waiting for a clip, leaving the transport where that clip would have
   * started: the position still shown belongs to the part before it.
   */
  private abandonWait(changes: Partial<NarrationSnapshot>): void {
    const { startCharacter, offsetSeconds } = this.awaited;
    this.playToken++;
    this.currentClip = null;
    this.clipStartCharacter = startCharacter;
    this.patch({ positionSeconds: offsetSeconds, durationSeconds: 0, ...changes });
    this.patch({ documentProgress: this.progressAt(offsetSeconds) });
    this.deps.status.publish('');
  }

  private takeMediaButtons(): void {
    this.deps.mediaControls.handle(this, {
      play: () => (this.snapshot.isLoaded ? void this.resume() : this.expect()),
      pause: () => this.pause(),
    });
  }

  private showPaused(): void {
    const positionSeconds = this.deps.audio.positionSeconds();
    this.patch({ state: PlaybackState.Paused, positionSeconds, documentProgress: this.progressAt(positionSeconds) });
  }

  /** The phone paused the speaker, or resumed it, without being asked to. */
  private readonly onInterruption = (playing: boolean): void => {
    // Paused, the speaker is left as it is, so that the phone can resume it.
    if (!playing && this.snapshot.state === PlaybackState.Buffering) {
      this.abandonWait({ state: PlaybackState.Paused });
    } else if (!playing) {
      this.deps.ticker.stop();
      this.showPaused();
    } else if (this.currentClip) {
      this.deps.ticker.start(this.onTick);
      this.patch({ state: PlaybackState.Playing });
    } else {
      // It was waiting for a part when it was interrupted.
      void this.resume();
    }
  };

  private readonly onTick = (): void => {
    if (this.snapshot.state !== PlaybackState.Playing || !this.currentClip) return;

    const positionSeconds = this.deps.audio.positionSeconds();

    if (positionSeconds >= this.currentClip.durationSeconds) {
      this.finishClip(this.playToken);
      return;
    }

    this.patch({ positionSeconds, documentProgress: this.progressAt(positionSeconds) });
  };

  /**
   * The clip started under `token` has played out: move on to the next part.
   *
   * Two things report an end, and either may come first. The speaker's own
   * `ended` is what carries playback across parts in a background tab, where
   * the frame-paced ticker does not run at all; the ticker still notices in
   * the foreground. Whichever arrives second finds the token already spent by
   * the `playFrom` the first one started, and does nothing — so a part is
   * never started twice.
   */
  private finishClip(token: number): void {
    if (token !== this.playToken || this.snapshot.state !== PlaybackState.Playing) return;

    const next = this.snapshot.chunkIndex + 1;
    if (this.narration.hasChunk(next)) void this.playFrom({ chunkIndex: next });
    else this.stop();
  }

  /**
   * Audio for a chunk, optionally starting partway through it.
   *
   * Requests in flight are shared wherever they start. Of the finished clips,
   * every whole chunk is kept but only the latest partial one: caching every
   * tapped position would grow without bound and would never be reused, since
   * the next tap lands somewhere else.
   */
  private clipFor(index: number, fromCharacter = 0): Promise<AudioClip> {
    const chunk = this.narration.chunkAt(index);
    if (!chunk) return Promise.reject(new Error(`No chunk at index ${index}`));

    const ready = this.readyClip(index, fromCharacter);
    if (ready) return Promise.resolve(ready);

    const start = Math.min(Math.max(fromCharacter, 0), chunk.text.length);
    const isWholeChunk = start === 0;

    const key = `${index}:${start}`;
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const generation = this.contentGeneration;
    const voice = this.snapshot.voice;

    const request = this.deps.speech
      .synthesize(chunk.text.slice(start), voice)
      .then((samples) => this.deps.audio.decode(samples))
      .then((clip) => {
        if (generation !== this.contentGeneration) return clip;
        if (isWholeChunk) this.clips.set(index, clip);
        else this.partialClip = { chunkIndex: index, start, clip };
        return clip;
      })
      .finally(() => {
        // A new voice may have asked for the same part again since.
        if (this.inFlight.get(key) === request) this.inFlight.delete(key);
      });

    this.inFlight.set(key, request);
    return request;
  }

  /** The audio for a chunk from a character on, if it has already been made. */
  private readyClip(index: number, fromCharacter: number): AudioClip | undefined {
    if (fromCharacter <= 0) return this.clips.get(index);
    const { partialClip } = this;
    return partialClip?.chunkIndex === index && partialClip.start === fromCharacter ? partialClip.clip : undefined;
  }

  /**
   * Warms the chunks from `index` on, so playback does not stall at the seams.
   * Gives up once the listener has moved on: the next `playFrom` reads ahead
   * from where they went.
   */
  private async readAhead(index: number, token: number): Promise<void> {
    for (let next = index; next < index + PARTS_AHEAD && this.narration.hasChunk(next); next++) {
      if (token !== this.playToken) return;
      try {
        await this.clipFor(next);
      } catch {
        // A failed prefetch is retried (and reported) when playback reaches it.
        return;
      }
    }
  }

  private isStale(token: number, generation: number): boolean {
    return token !== this.playToken || generation !== this.contentGeneration;
  }

  private haltPlayback(): void {
    this.playToken++;
    this.deps.ticker.stop();
    this.deps.audio.stop();
  }

  private fail(message: string): void {
    this.haltPlayback();
    this.abandonWait({ state: PlaybackState.Error, error: message });
  }

  private progressAt(positionSeconds: number): number {
    const duration = this.snapshot.durationSeconds;
    const throughClip = duration > 0 ? positionSeconds / duration : 0;

    // After a seek-to-word the clip is only the tail of the chunk, so progress
    // through the clip has to be rebased onto the whole chunk.
    const chunk = this.narration.chunkAt(this.snapshot.chunkIndex);
    const spokenLength = chunk ? chunk.text.length - this.clipStartCharacter : 0;
    const chunkProgress =
      chunk && chunk.text.length > 0
        ? (this.clipStartCharacter + throughClip * spokenLength) / chunk.text.length
        : throughClip;

    return this.narration.progressAt({ chunkIndex: this.snapshot.chunkIndex, chunkProgress });
  }

  private patch(changes: Partial<NarrationSnapshot>): void {
    const next = { ...this.snapshot, ...changes };
    if (shallowEqual(next, this.snapshot)) return;

    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }
}

function clampSeconds(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  return duration > 0 ? Math.min(seconds, duration) : seconds;
}

function shallowEqual(left: NarrationSnapshot, right: NarrationSnapshot): boolean {
  return (Object.keys(left) as Array<keyof NarrationSnapshot>).every((key) => left[key] === right[key]);
}
