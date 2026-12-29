import type { AudioClip, AudioOutput } from './ports/audioOutput';
import type { MediaControls } from './ports/mediaControls';
import type { SpeechGateway } from './ports/speechGateway';
import type { StatusChannel } from './ports/statusChannel';

/** Silence between a card's question and its answer, for a listener to recall in. */
export const RECALL_PAUSE_SECONDS = 3;

/**
 * Speaks a single flashcard, without disturbing the document being read.
 *
 * This exists because the obvious approach is wrong: `NarrationPlayer.load()`
 * *replaces* the document, so using it to read a card aloud would discard the
 * article the reader was listening to and reset their position. A card is an
 * interruption, not a new document.
 *
 * The pause between question and answer is the point rather than politeness —
 * hearing both together is recognition, and the gap is what turns it into
 * retrieval. It is what makes a deck usable on a commute, which is the one
 * thing this product can offer that a screen-bound study tool cannot.
 */
export class CardSpeaker {
  private token = 0;
  private speaking = false;
  /** Settles the clip being waited out, when it is cut off rather than heard. */
  private cutOff: (() => void) | null = null;

  constructor(
    private readonly speech: SpeechGateway,
    private readonly audio: AudioOutput,
    private readonly status: StatusChannel,
    private readonly voice: string,
    private readonly mediaControls: MediaControls,
  ) {}

  get isSpeaking(): boolean {
    return this.speaking;
  }

  /**
   * Speaks a question and its options, and stops there.
   *
   * Deliberately does not continue to the answer. On screen a revealed answer
   * can be ignored; spoken, it cannot be unheard, so the hidden-until-attempted
   * rule has to be enforced harder in audio, not more loosely.
   *
   * Runs without the recall pause: the options are part of the question, not
   * something to recall, so silence between them is dead air rather than
   * thinking time. The pause that matters comes before the answer — and that
   * is a separate button press, which is a longer gap than any timer.
   */
  async speakQuestion(stem: string, options: readonly string[]): Promise<void> {
    const lettered = options
      .map((option, index) => `${String.fromCharCode(65 + index)}. ${option}`)
      .join('. ');

    await this.speakSequence('Reading the question...', [stem, lettered], { pauseBetween: false });
  }

  /** Speaks the answer. Called only once an attempt has been made. */
  async speakAnswer(answer: string, rationale?: string): Promise<void> {
    const parts = [`The answer is: ${answer}`];
    if (rationale) parts.push(rationale);

    await this.speakSequence('Reading the answer...', parts, { pauseBetween: false });
  }

  /** Speaks the question, pauses, then the answer. Any earlier card is cut off. */
  async speakCard(front: string, back: string): Promise<void> {
    await this.speakSequence('Reading the card...', [front, back]);
  }

  /**
   * Speaks each part in turn, cutting off anything already speaking.
   *
   * The pause between parts is what turns hearing into retrieval: it is the
   * gap a listener answers in, and it is what makes a deck usable while
   * walking, which is the thing a screen-bound study tool cannot offer.
   */
  private async speakSequence(
    status: string,
    parts: readonly string[],
    { pauseBetween = true }: { pauseBetween?: boolean } = {},
  ): Promise<void> {
    this.stop();
    const mine = this.token;
    this.speaking = true;
    this.mediaControls.handle({ pause: () => this.stop() });

    try {
      this.status.publish(status);

      for (const [index, part] of parts.entries()) {
        if (index > 0 && pauseBetween) {
          if (!(await this.playOut(this.audio.silence(RECALL_PAUSE_SECONDS), mine))) return;
        }

        if (!(await this.play(part, mine))) return;
      }
    } catch {
      this.status.publish('Could not read that aloud.');
    } finally {
      if (this.token === mine) {
        this.speaking = false;
        this.audio.stop();
        this.status.publish('');
      }
    }
  }

  stop(): void {
    this.token++;
    this.speaking = false;
    this.audio.stop();
    this.cutOff?.();
    this.cutOff = null;
    this.status.publish('');
  }

  /** Returns false when a newer request has superseded this one. */
  private async play(text: string, mine: number): Promise<boolean> {
    // Held until the voice arrives, so a page in the background stays awake.
    this.audio.hold((playing) => this.onInterruption(playing, mine));
    const samples = await this.speech.synthesize(text, this.voice);
    if (this.token !== mine) return false;

    const clip = await this.audio.decode(samples);
    if (this.token !== mine) return false;

    return this.playOut(clip, mine);
  }

  /**
   * Plays a clip to its end. Returns false when something else took over.
   *
   * The speaker says when the clip is over, not a timer: timers are throttled
   * in a page nobody is looking at, which is where a card read aloud is heard.
   */
  private async playOut(clip: AudioClip, mine: number): Promise<boolean> {
    await new Promise<void>((resolve) => {
      this.cutOff = resolve;
      this.audio.play(clip, 0, resolve, (playing) => this.onInterruption(playing, mine));
    });
    return this.token === mine;
  }

  /** A card is short: one the phone interrupts is over, not left half said. */
  private onInterruption(playing: boolean, mine: number): void {
    if (!playing && this.token === mine) this.stop();
  }
}
