/**
 * Listening with the browser in the background, end to end short of a phone.
 *
 * The real narration player and explainer-video playback, over the real output
 * and a fake `<audio>` element. Two things a hidden page loses are taken away
 * outright: animation frames never come, and timers throw. What is left is
 * what a phone in a pocket has, and a whole document must still play through.
 */
import { AnimationFrameTicker } from '../src/client/adapters/outbound/audio/animationFrameTicker';
import { MediaElementAudioOutput } from '../src/client/adapters/outbound/audio/mediaElementAudioOutput';
import { MediaSessionControls } from '../src/client/adapters/outbound/browser/mediaSessionControls';
import { VideoPlayback } from '../src/client/adapters/outbound/video/explainerVideo';
import { NarrationPlayer } from '../src/client/application/narrationPlayer';
import { PlaybackState } from '../src/client/domain/playback';
import { FakeAudioElement, settle } from './fakes/audioElement';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => undefined;
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (() => {
  throw new Error('a hidden page cannot count on timers');
}) as unknown as typeof setTimeout;

const handlers = new Map<string, MediaSessionActionHandler | null>();
const session = { setActionHandler: (action: string, handler: MediaSessionActionHandler | null) => void handlers.set(action, handler) };
const controls = new MediaSessionControls(session as unknown as MediaSession);

// --- A whole document -------------------------------------------------------------
{
  const element = new FakeAudioElement();
  const audio = new MediaElementAudioOutput(24_000, () => element as unknown as HTMLAudioElement);
  const waiting: Array<() => void> = [];
  const player = new NarrationPlayer({
    speech: { synthesize: () => new Promise((resolve) => waiting.push(() => resolve(new Uint8Array(48_000).fill(1)))) },
    audio,
    ticker: new AnimationFrameTicker(),
    status: { publish: () => {}, subscribe: () => () => {} },
    defaultVoice: 'Kore',
    mediaControls: controls,
  });
  const answerAll = async (): Promise<void> => {
    while (waiting.length > 0) {
      waiting.splice(0).forEach((answer) => answer());
      await settle();
    }
  };

  void player.load('Spaced practice distributes study across sessions. '.repeat(400));
  const heard: number[] = [];
  let silentMoments = 0;
  for (let step = 0; step < 50 && player.getSnapshot().state !== PlaybackState.Idle; step++) {
    if (element.paused) silentMoments++;
    // Every other part is late: its audio arrives only after the last has ended.
    await answerAll();
    if (element.paused) silentMoments++;
    heard.push(player.getSnapshot().chunkIndex);
    element.finish();
    await settle();
  }
  const count = player.getSnapshot().chunkCount;
  check(count > 5, `the document is long (${count} parts)`);
  check(heard.join() === Array.from({ length: count }, (_, index) => index).join(), `every part plays, once and in order (${heard.join()})`);
  check(silentMoments === 0, 'and the element never stops between them');
  check(player.getSnapshot().state === PlaybackState.Idle && element.paused, 'until the end');

  // --- The lock screen ---
  void player.playFrom({ chunkIndex: 1 });
  await answerAll();
  handlers.get('pause')!({ action: 'pause' });
  check(element.paused && player.getSnapshot().state === PlaybackState.Paused, 'pause on the lock screen pauses');
  handlers.get('play')!({ action: 'play' });
  await settle();
  check(!element.paused && player.getSnapshot().state === PlaybackState.Playing, 'and play goes on');
  player.reset();
}

// --- The explainer video's sound ---------------------------------------------------------
{
  const element = new FakeAudioElement();
  const audio = new MediaElementAudioOutput(24_000, () => element as unknown as HTMLAudioElement);
  const soundtrack = new Float32Array(24_000 * 20);
  soundtrack[24_000 * 5] = 1000 / 32768;
  const playback = new VideoPlayback(soundtrack, 20, audio, controls);
  const changes: boolean[] = [];
  playback.onPlayingChange = (playing) => changes.push(playing);

  await playback.play(0);
  check(playback.playing && !element.paused, 'the soundtrack plays through a media element');
  element.currentTime = 7;
  check(playback.time === 7, 'the picture can follow its time');
  playback.seek(5);
  check(new DataView((await element.bytes()).buffer).getInt16(44, true) === 1000 && playback.time === 5, 'seeking lands on the sample');

  handlers.get('pause')!({ action: 'pause' });
  check(!playback.playing && changes.at(-1) === false, 'the lock screen pauses it and the view hears of it');
  playback.seek(6);
  check(element.paused && playback.time === 6, 'seeking while paused stays paused');
  handlers.get('play')!({ action: 'play' });
  await settle();
  check(playback.playing && playback.time === 6 && changes.at(-1) === true, 'and plays on from there');

  element.pause();
  check(!playback.playing && changes.at(-1) === false, 'an interruption shows as paused');
  void element.play();
  check(playback.playing && changes.at(-1) === true, 'and its end as playing');

  element.finish();
  check(!playback.playing && playback.time === 20 && changes.at(-1) === false, 'the end is the end');
  await playback.play();
  check(playback.playing, 'pressing play again plays');
  playback.close();
  check(element.paused && !playback.playing, 'closing stops the sound');
  check(handlers.get('play') === null, 'and gives the media buttons back');
}

// --- Closed before it could start -------------------------------------------------------------
{
  const element = new FakeAudioElement();
  const audio = new MediaElementAudioOutput(24_000, () => element as unknown as HTMLAudioElement);
  const playback = new VideoPlayback(new Float32Array(24_000), 1, audio, controls);
  const starting = playback.play(0);
  playback.close();
  await starting;
  check(!playback.playing && element.plays === 0, 'a video closed while its sound was being readied stays silent');
}

// --- A browser without media buttons ---------------------------------------------------------
{
  new MediaSessionControls(undefined).handle({ pause: () => undefined });
  const partial = { setActionHandler: () => { throw new TypeError('unsupported action'); } };
  new MediaSessionControls(partial as unknown as MediaSession).handle({ pause: () => undefined });
  check(true, 'a browser without media buttons, or without one of them, is fine');
}

globalThis.setTimeout = realTimeout;
console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
