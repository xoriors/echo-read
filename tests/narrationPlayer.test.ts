/**
 * When the player asks for audio, and what it asks for.
 *
 * Time to first audio is decided here as much as in the chunker. The first
 * request has to be the short first part, and the second part has to be on
 * its way before the first has answered — a short first part buys a quick
 * start only if the seam after it is covered. And every part must be asked
 * for in the same voice: a document that changes voice between parts is worse
 * than one that starts slowly.
 */
import { NarrationPlayer } from '../src/client/application/narrationPlayer';
import type { AudioClip, AudioOutput } from '../src/client/application/ports/audioOutput';
import type { MediaActions } from '../src/client/application/ports/mediaControls';
import type { SpeechGateway } from '../src/client/application/ports/speechGateway';
import type { StatusChannel, Unsubscribe } from '../src/client/application/ports/statusChannel';
import type { Ticker } from '../src/client/application/ports/ticker';
import { PlaybackState } from '../src/client/domain/playback';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

interface Request {
  text: string;
  voice: string;
  answer: () => void;
}

/** Records every request and answers only when told to. */
class FakeSpeech implements SpeechGateway {
  readonly requests: Request[] = [];

  synthesize(text: string, voiceName: string): Promise<Uint8Array> {
    return new Promise((resolve) => {
      this.requests.push({ text, voice: voiceName, answer: () => resolve(new Uint8Array(text.length * 2)) });
    });
  }
}

/** A speaker whose clock is set by hand. */
class FakeAudio implements AudioOutput {
  position = 0;
  plays = 0;
  holding = false;
  private onEnded: (() => void) | null = null;
  private onPlayingChange: ((playing: boolean, why?: 'refused') => void) | null = null;

  decode(samples: Uint8Array): AudioClip {
    return { durationSeconds: samples.byteLength / 2 / 100 };
  }

  play(_clip: AudioClip, offsetSeconds: number, onEnded?: () => void, onPlayingChange?: (playing: boolean, why?: 'refused') => void): void {
    this.position = offsetSeconds;
    this.plays++;
    this.holding = false;
    this.onEnded = onEnded ?? null;
    this.onPlayingChange = onPlayingChange ?? null;
  }

  hold(onPlayingChange?: (playing: boolean, why?: 'refused') => void): void {
    this.holding = true;
    this.onEnded = null;
    this.onPlayingChange = onPlayingChange ?? null;
  }

  silence(seconds: number): AudioClip {
    return { durationSeconds: seconds };
  }

  stop(): void {
    this.holding = false;
    this.onEnded = null;
    this.onPlayingChange = null;
  }

  /** The phone pauses or resumes the speaker by itself. */
  interrupt(playing: boolean, why?: 'refused'): void {
    this.onPlayingChange?.(playing, why);
  }

  /** The clip plays out, as the audio thread reports it — no frame needed. */
  end(durationSeconds: number): void {
    this.position = durationSeconds;
    const onEnded = this.onEnded;
    this.onEnded = null;
    onEnded?.();
  }

  positionSeconds(): number {
    return this.position;
  }

  setPlaybackRate(): void {}
  setVolume(): void {}
}

class HandTicker implements Ticker {
  private onTick: (() => void) | null = null;

  start(onTick: () => void): void {
    this.onTick = onTick;
  }

  stop(): void {
    this.onTick = null;
  }

  tick(): void {
    this.onTick?.();
  }
}

class SilentStatus implements StatusChannel {
  publish(): void {}

  subscribe(): Unsubscribe {
    return () => {};
  }
}

/** Lets every pending promise chain run to its next await. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const ARTICLE = 'Spaced practice distributes study across sessions rather than massing it. '.repeat(120).trim();

const speech = new FakeSpeech();
const audio = new FakeAudio();
const ticker = new HandTicker();
let mediaButtons: MediaActions | null = null;
const player = new NarrationPlayer({
  speech,
  audio,
  ticker,
  status: new SilentStatus(),
  defaultVoice: 'Kore',
  mediaControls: { handle: (_owner, actions) => void (mediaButtons = actions) },
});

const part = (index: number): string => player.document.chunkAt(index)?.text ?? '';

// --- Starting -----------------------------------------------------------------
void player.load(ARTICLE);
check(audio.holding, 'the speaker is held from the very tap that starts it, while the first part is made');
await settle();

check(player.document.chunkCount === 5, `the article is five parts (got ${player.document.chunkCount})`);
check(player.getSnapshot().state === PlaybackState.Buffering, 'loading a document starts buffering');
check(speech.requests.length === 2, `the first two parts are requested together (got ${speech.requests.length})`);
check(speech.requests[0]?.text === part(0), 'the first request is the first part');
check((speech.requests[0]?.text.length ?? 0) <= 300, `which is short (${speech.requests[0]?.text.length} chars)`);
check(speech.requests[1]?.text === part(1), 'the second request is the second part, before the first has answered');

speech.requests[0].answer();
await settle();

const started = player.getSnapshot();
check(started.state === PlaybackState.Playing && started.chunkIndex === 0, 'the first part plays as soon as it arrives');
check(speech.requests.length === 2, 'and starting it requests nothing more');
check(!audio.holding, 'and the hold gives way to it');

// --- Crossing the first seam -------------------------------------------------
speech.requests[1].answer();
await settle();
check(speech.requests.length === 3, 'once the second part is here the third is asked for: two are kept ready');

audio.position = player.getSnapshot().durationSeconds;
ticker.tick();
await settle();

const second = player.getSnapshot();
check(second.state === PlaybackState.Playing && second.chunkIndex === 1, 'the second part plays from the cache when the first ends');
check(speech.requests.length === 3, `without asking for it again (${speech.requests.length} requests)`);
check(speech.requests[2]?.text === part(2), 'and the third part is already on its way');

// --- Seeking to a word --------------------------------------------------------
speech.requests[2].answer();
await settle();

const within = 100;
player.playFromCharacter(player.document.chunks[2].sourceOffset + within);
await settle();

check(speech.requests[3]?.text === part(3), 'the part after the next is asked for once the next has arrived');
check(speech.requests.length === 5, `a tap in a cached part requests only what is missing (got ${speech.requests.length - 4})`);
check(speech.requests[4]?.text === part(2).slice(within), 'the part from the tapped word on');

// --- In a background tab ------------------------------------------------------
// No animation frames arrive in a hidden tab, so the ticker never fires. The
// speaker's own end-of-clip report must carry playback into the next part.
const answerAll = async (): Promise<void> => {
  for (const request of speech.requests) request.answer();
  await settle();
};

void player.playFrom({ chunkIndex: 3 });
await settle();
await answerAll();

audio.end(player.getSnapshot().durationSeconds);
await settle();
const hidden = player.getSnapshot();
check(
  hidden.state === PlaybackState.Playing && hidden.chunkIndex === 4,
  `the next part starts when a clip ends with no tick at all (part ${hidden.chunkIndex + 1})`,
);

// In the foreground both reports arrive; the part must start only once.
void player.playFrom({ chunkIndex: 3 });
await settle();
await answerAll();
const before = audio.plays;
audio.position = player.getSnapshot().durationSeconds;
ticker.tick();
audio.end(player.getSnapshot().durationSeconds);
await settle();
check(audio.plays - before === 1, `a clip ending on both the tick and the speaker starts the next part once (${audio.plays - before} starts)`);
check(player.getSnapshot().chunkIndex === 4, 'and that is the next part');

// The last part ending stops the narration rather than looking for more.
audio.end(player.getSnapshot().durationSeconds);
await settle();
check(player.getSnapshot().state === PlaybackState.Idle, 'the end of the last part ends the narration');

// --- When the next part is late ------------------------------------------------
// The page has to stay a playing page while it waits, or a phone in a pocket
// freezes it and the part never comes.
{
  const slow = new FakeSpeech();
  const speaker = new FakeAudio();
  let buttons: MediaActions | null = null;
  const late = new NarrationPlayer({
    speech: slow,
    audio: speaker,
    ticker: new HandTicker(),
    status: new SilentStatus(),
    defaultVoice: 'Kore',
    mediaControls: { handle: (_owner, actions) => void (buttons = actions) },
  });
  void late.load(ARTICLE);
  await settle();
  slow.requests[0].answer();
  await settle();
  speaker.position = 1;
  speaker.interrupt(false);
  speaker.interrupt(true);
  speaker.end(late.getSnapshot().durationSeconds);
  await settle();
  check(late.getSnapshot().state === PlaybackState.Buffering && speaker.holding, 'a part that is not ready yet is waited for with the speaker held');

  const requested = slow.requests.length;
  buttons!.play!();
  await settle();
  check(slow.requests.length === requested && late.getSnapshot().state === PlaybackState.Buffering, 'pressing play during the wait changes nothing');

  buttons!.pause();
  check(late.getSnapshot().state === PlaybackState.Paused && !speaker.holding, 'pausing during the wait works');
  slow.requests[1].answer();
  await settle();
  check(late.getSnapshot().state === PlaybackState.Paused && speaker.plays === 1, 'and the part does not start by itself when it arrives');
  buttons!.play!();
  await settle();
  const resumed = late.getSnapshot();
  check(resumed.state === PlaybackState.Playing && resumed.chunkIndex === 1 && resumed.positionSeconds === 0, 'playing again starts that part, from its beginning');

  speaker.end(resumed.durationSeconds);
  await settle();
  speaker.interrupt(false);
  const waiting = late.getSnapshot();
  check(waiting.state === PlaybackState.Paused && speaker.holding, 'an interruption during the wait shows as paused, the speaker left for the phone to resume');
  check(waiting.documentProgress === late.document.progressAt({ chunkIndex: 2, chunkProgress: 0 }), 'at the part being waited for');
  slow.requests[2].answer();
  await settle();
  check(late.getSnapshot().state === PlaybackState.Paused, 'a part arriving during a phone call does not talk over it');
  speaker.interrupt(true);
  await settle();
  check(late.getSnapshot().state === PlaybackState.Playing && late.getSnapshot().chunkIndex === 2, 'and plays when the call is over');
}

// --- Before there is a document ---------------------------------------------------
{
  const speaker = new FakeAudio();
  let buttons: MediaActions | null = null;
  const early = new NarrationPlayer({
    speech: new FakeSpeech(),
    audio: speaker,
    ticker: new HandTicker(),
    status: new SilentStatus(),
    defaultVoice: 'Kore',
    mediaControls: { handle: (_owner, actions) => void (buttons = actions) },
  });
  early.expect();
  check(speaker.holding && early.getSnapshot().state === PlaybackState.Idle, 'the page keeps playing while the document itself is fetched');
  void early.load(ARTICLE, { autoplay: false });
  check(!speaker.holding, 'until it is there');
  early.expect();
  early.reset();
  check(!speaker.holding, 'or is not coming');

  early.expect();
  await early.load(ARTICLE.slice(0, 200), { autoplay: false });
  early.reset();
  early.expect();
  speaker.interrupt(false);
  void early.load(ARTICLE);
  await settle();
  check(early.getSnapshot().state === PlaybackState.Idle && early.getSnapshot().isLoaded, 'a document arriving during a phone call is ready, and silent');
  void early.resume();
  check(early.getSnapshot().state === PlaybackState.Buffering, 'until it is played');

  early.reset();
  early.expect();
  speaker.interrupt(false, 'refused');
  void early.load(ARTICLE);
  check(early.getSnapshot().state === PlaybackState.Buffering, 'a wait begun before any tap is no reason not to try again when the document comes');

  early.reset();
  early.expect();
  buttons!.pause();
  check(!speaker.holding, 'pause on the lock screen ends that wait too');
  buttons!.play!();
  check(speaker.holding, 'and play takes it up again');
  void early.load(ARTICLE);
  check(early.getSnapshot().state === PlaybackState.Buffering, 'so that the document is read when it comes');
  early.stop();
  check(buttons === null, 'a narration that was stopped gives the buttons back');

  early.reset();
  early.expect();
  void early.load('');
  check(buttons === null && !speaker.holding, 'and so does a document with nothing in it');
}

// --- A document replaced before it was read ------------------------------------------
{
  const slow = new FakeSpeech();
  let buttons: MediaActions | null = null;
  const replaced = new NarrationPlayer({
    speech: slow,
    audio: new FakeAudio(),
    ticker: new HandTicker(),
    status: new SilentStatus(),
    defaultVoice: 'Kore',
    mediaControls: { handle: (_owner, actions) => void (buttons = actions) },
  });
  void replaced.load(ARTICLE);
  replaced.reset();
  replaced.expect();
  for (const request of slow.requests) request.answer();
  await settle();
  check(buttons !== null, 'the last answer for an old document does not take the buttons from the next');
}

// --- A tapped word, paused before it was made ---------------------------------------
{
  const slow = new FakeSpeech();
  const tapped = new NarrationPlayer({
    speech: slow,
    audio: new FakeAudio(),
    ticker: new HandTicker(),
    status: new SilentStatus(),
    defaultVoice: 'Kore',
    mediaControls: { handle: () => {} },
  });
  void tapped.load(ARTICLE, { autoplay: false });
  tapped.playFromCharacter(100);
  await settle();
  tapped.pause();
  void tapped.resume();
  await settle();
  const fromWord = tapped.document.chunkAt(0)!.text.slice(100);
  check(slow.requests.filter(({ text }) => text === fromWord).length === 1, 'pausing and playing while a tapped word is being made does not ask for it twice');
}

// --- Stopped after a tapped word ----------------------------------------------------
player.playFromCharacter(player.document.chunks[1].sourceOffset + 100);
await settle();
for (const request of speech.requests) request.answer();
await settle();
player.stop();
await player.resume();
check(player.getSnapshot().documentProgress === player.document.progressAt({ chunkIndex: 1, chunkProgress: 0 }), 'play after stop starts the part over, not at the word tapped before');

// --- Interrupted by the phone ----------------------------------------------------
void player.playFrom({ chunkIndex: 0 });
await settle();
audio.position = 1.5;
audio.interrupt(false);
check(player.getSnapshot().state === PlaybackState.Paused && player.getSnapshot().positionSeconds === 1.5, 'a phone call pauses the narration where it was');
audio.interrupt(true);
check(player.getSnapshot().state === PlaybackState.Playing, 'and it goes on when the phone resumes it');
const startsBefore = audio.plays;
audio.end(player.getSnapshot().durationSeconds);
await settle();
check(player.getSnapshot().chunkIndex === 1 && audio.plays === startsBefore + 1, 'still moving to the next part by itself');

// Paused by the listener, the sleep timer or a video during the call: the call
// ending must not start it again.
void player.playFrom({ chunkIndex: 0 });
await settle();
audio.interrupt(false);
player.pause();
audio.interrupt(true);
check(player.getSnapshot().state === PlaybackState.Paused, 'something paused during a phone call stays paused after it');

void player.playFrom({ chunkIndex: 0 });
await settle();
audio.position = 0.5;
audio.interrupt(false);
player.seekTo(1);
audio.interrupt(true);
check(player.getSnapshot().positionSeconds === 1, 'a seek made during a phone call is not undone by its end');
await player.resume();
check(audio.position === 1, 'and is where playing goes on from');

// --- A new voice while a part is being made ----------------------------------------
{
  const slow = new FakeSpeech();
  const twice = new NarrationPlayer({
    speech: slow,
    audio: new FakeAudio(),
    ticker: new HandTicker(),
    status: new SilentStatus(),
    defaultVoice: 'Kore',
    mediaControls: { handle: () => {} },
  });
  void twice.load(ARTICLE);
  await settle();
  slow.requests[0].answer();
  await settle();
  void twice.setVoice('Puck');
  await settle();
  slow.requests[1].answer(); // The second part, in the voice no longer wanted.
  await settle();
  twice.skipToNextChunk();
  await settle();
  const second = twice.document.chunkAt(1)!.text;
  check(slow.requests.filter(({ text, voice }) => text === second && voice === 'Puck').length === 1, 'an answer in the old voice does not make the new one be asked for twice');
}

// --- A new voice before anything has been heard --------------------------------------
{
  const slow = new FakeSpeech();
  const early = new NarrationPlayer({
    speech: slow,
    audio: new FakeAudio(),
    ticker: new HandTicker(),
    status: new SilentStatus(),
    defaultVoice: 'Kore',
    mediaControls: { handle: () => {} },
  });
  void early.load(ARTICLE);
  await settle();
  void early.setVoice('Puck');
  await settle();
  for (const request of slow.requests) request.answer();
  await settle();
  const heard = early.getSnapshot();
  check(heard.state === PlaybackState.Playing && heard.chunkIndex === 0, 'a voice changed while the first part is being made is the one that part is read in');
}

// --- The media buttons ------------------------------------------------------------
check(mediaButtons !== null, 'narration takes the lock screen and headset buttons');
audio.position = 2;
mediaButtons!.pause();
check(player.getSnapshot().state === PlaybackState.Paused, 'whose pause pauses');
mediaButtons!.play!();
await settle();
check(player.getSnapshot().state === PlaybackState.Playing && audio.position === 2, 'and whose play goes on from there');
player.stop();

// --- The voice -----------------------------------------------------------------
check(
  speech.requests.every((request) => request.voice === 'Kore'),
  'every part is requested in the same voice',
);

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
