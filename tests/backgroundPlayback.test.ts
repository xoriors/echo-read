/**
 * Listening with the browser in the background, end to end short of a phone.
 *
 * The real narration player and explainer-video playback, over the real output
 * and a fake `<audio>` element. Two things a hidden page loses are taken away
 * outright: animation frames never come, and timers throw. What is left is
 * what a phone in a pocket has, and a whole document must still play through.
 */
import { AnimationFrameTicker } from '../src/client/adapters/outbound/audio/animationFrameTicker';
import { MediaSessionControls } from '../src/client/adapters/outbound/browser/mediaSessionControls';
import { NarrationPlayer } from '../src/client/application/narrationPlayer';
import { VideoPlayback } from '../src/client/application/videoPlayback';
import { PlaybackState } from '../src/client/domain/playback';
import { FakeAudioElement, outputOver, settle, takeTimersAway } from './fakes/audioElement';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => undefined;
takeTimersAway();

const handlers = new Map<string, MediaSessionActionHandler | null>();
const session = { setActionHandler: (action: string, handler: MediaSessionActionHandler | null) => void handlers.set(action, handler) };
const controls = new MediaSessionControls(session as unknown as MediaSession);

// --- A whole document -------------------------------------------------------------
{
  const element = new FakeAudioElement();
  const audio = outputOver(element);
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
  const playback = new VideoPlayback(outputOver(element), controls);
  const changes: boolean[] = [];
  playback.onPlayingChange = (playing) => changes.push(playing);

  playback.open();
  check(!element.paused && element.loop && playback.time === 0, 'the page keeps playing while the video is being made');
  playback.load(new Uint8Array(48_000 * 20));
  check(playback.playing && !element.paused && !element.loop, 'and the soundtrack follows on in the same element');
  element.currentTime = 7;
  check(playback.time === 7, 'the picture can follow its time');
  handlers.get('play')!({ action: 'play' });
  check(playback.time === 7, 'and a headset asking for play while it plays does not start it over');
  const loads = element.sources.length;
  for (const to of [8, 6, 5]) playback.seek(to);
  check(element.currentTime === 5 && playback.time === 5 && element.sources.length === loads, 'dragging the slider seeks, without loading the soundtrack again');

  handlers.get('pause')!({ action: 'pause' });
  check(!playback.playing && changes.at(-1) === false, 'the lock screen pauses it and the view hears of it');
  playback.seek(6);
  check(element.paused && playback.time === 6, 'seeking while paused stays paused');
  handlers.get('play')!({ action: 'play' });
  check(playback.playing && playback.time === 6 && changes.at(-1) === true, 'and plays on from there');

  element.pause();
  check(!playback.playing && changes.at(-1) === false, 'an interruption shows as paused');
  void element.play();
  check(playback.playing && changes.at(-1) === true, 'and its end as playing');

  element.currentTime = 20;
  element.finish();
  check(!playback.playing && playback.time === 20 && changes.at(-1) === false, 'the end is the end');
  handlers.get('play')!({ action: 'play' });
  check(playback.playing && playback.time === 0, 'and playing it again, from the lock screen too, starts over');

  element.pause();
  playback.seek(12);
  void element.play();
  check(element.paused && playback.time === 12, 'a seek made during an interruption is not undone by its end');
  playback.close();
  check(element.paused && !playback.playing, 'closing stops the sound');

  playback.open();
  handlers.get('pause')!({ action: 'pause' });
  playback.load(new Uint8Array(48_000));
  check(element.paused && !playback.playing, 'a video paused while it was being made does not start by itself');
  playback.play();
  check(playback.playing && !element.loop, 'but plays when asked to');
  playback.close();
}

// --- A phone call while the video is being made ---------------------------------------------------
{
  const element = new FakeAudioElement();
  const playback = new VideoPlayback(outputOver(element), controls);
  playback.open();
  element.pause();
  playback.load(new Uint8Array(48_000 * 5));
  check(element.paused && !playback.playing, 'the soundtrack does not start during a phone call');
  void element.play();
  check(playback.playing && !element.loop && !element.paused, 'and is what plays when the call is over');

  playback.seek(5);
  await settle();
  check(!playback.playing && element.paused && playback.time === 5, 'skipping to the very end ends it, sound and all');
  playback.close();
}

// --- Who has the media buttons ------------------------------------------------------------------
{
  const narration = { name: 'narration' };
  const video = { name: 'video' };
  const pressed: string[] = [];
  const press = (): void => handlers.get('pause')!({ action: 'pause' });
  controls.handle(narration, { pause: () => pressed.push('narration') });
  controls.handle(video, { pause: () => pressed.push('video') });
  press();
  controls.handle(narration, { pause: () => pressed.push('narration, next part') });
  press();
  controls.handle(video, null);
  press();
  check(pressed.join() === 'video,video,narration, next part', 'whoever speaks last has the buttons, and gives them back to the one before');
  controls.handle(narration, null);
  check(handlers.get('pause') === null && handlers.get('play') === null, 'until nobody wants them');
}

// --- A browser without media buttons ---------------------------------------------------------
{
  new MediaSessionControls(undefined).handle({}, { pause: () => undefined });
  const partial = { setActionHandler: () => { throw new TypeError('unsupported action'); } };
  new MediaSessionControls(partial as unknown as MediaSession).handle({}, { pause: () => undefined });
  check(true, 'a browser without media buttons, or without one of them, is fine');
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
