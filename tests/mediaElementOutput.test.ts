/**
 * The speaker every voice in the app plays through.
 *
 * It has to be a media element: Android keeps a page running in the background
 * for media, and sound made only with Web Audio does not count as media. What
 * is checked here is what the rest of the app relies on: the samples arrive
 * intact, the clock reads true, and the output knows the difference between a
 * pause the app asked for and one the phone imposed.
 */
import type { MediaElementAudioOutput } from '../src/client/adapters/outbound/audio/mediaElementAudioOutput';
import { FakeAudioElement, loudest, outputOver, settle } from './fakes/audioElement';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const RATE = 24_000;
const HEADER = 44;

/** Ten seconds of samples, each telling its own position. */
const samples = new Uint8Array(RATE * 10 * 2);
new DataView(samples.buffer).setInt16(RATE * 4 * 2, 1234, true);

const setUp = (): { element: FakeAudioElement; output: MediaElementAudioOutput } => {
  const element = new FakeAudioElement();
  return { element, output: outputOver(element) };
};

// --- The file the element is given ------------------------------------------------
{
  const { element, output } = setUp();
  const clip = output.decode(samples);
  check(clip.durationSeconds === 10, 'a clip knows its length');

  output.play(clip, 0);
  const bytes = await element.bytes();
  const view = new DataView(bytes.buffer);
  const tag = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  check(tag(0) === 'RIFF' && tag(8) === 'WAVE' && tag(12) === 'fmt ' && tag(36) === 'data', 'the element gets a WAV file');
  check(view.getUint32(4, true) === bytes.length - 8 && view.getUint32(40, true) === samples.length, 'whose sizes are right');
  check(
    view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1 && view.getUint32(24, true) === RATE &&
      view.getUint32(28, true) === RATE * 2 && view.getUint16(32, true) === 2 && view.getUint16(34, true) === 16,
    'and whose format is 24 kHz mono 16-bit PCM',
  );
  check(bytes.length === HEADER + samples.length, 'with every sample in it');

  check(view.getInt16(HEADER + RATE * 4 * 2, true) === 1234, 'each in its place');

  output.play(clip, 4);
  check(element.currentTime === 4 && output.positionSeconds() === 4, 'starting partway starts there');
  check(element.sources.length === 1, 'without loading the same clip again');
}

// --- Ending and stopping ------------------------------------------------------------
{
  const { element, output } = setUp();
  const clip = output.decode(samples);
  let ended = 0;
  const changes: boolean[] = [];
  output.play(clip, 0, () => ended++, (playing) => changes.push(playing));
  element.currentTime = 10;
  element.finish();
  check(ended === 1, 'a clip that plays out reports its end once');
  check(output.positionSeconds() === 10, 'and rests at its end');
  check(changes.length === 0, 'and the end is not mistaken for a pause');

  output.play(clip, 2, () => ended++, (playing) => changes.push(playing));
  element.currentTime = 3;
  output.stop();
  await settle();
  check(ended === 1 && changes.length === 0, 'stopping reports neither an end nor a pause');
  check(element.paused && output.positionSeconds() === 3, 'and rests where it stopped');

  output.play(clip, 10, () => ended++);
  await settle();
  check(ended === 2, 'starting at the very end ends at once');

  output.play(clip, 10, () => ended++);
  output.stop();
  await settle();
  check(ended === 2, 'unless it is stopped first');
}

// --- Replacing clips ------------------------------------------------------
{
  const { element, output } = setUp();
  const revoked: string[] = [];
  const revoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => (revoked.push(url), revoke.call(URL, url));
  const clip = output.decode(samples);
  output.play(clip, 0);
  output.hold();
  output.play(clip, 0);
  output.hold();
  output.play(clip, 0);
  URL.revokeObjectURL = revoke;
  check(revoked.join() === element.sources.slice(0, -1).join(), 'the address of everything that was replaced is released');
}

// --- Holding the place between clips -----------------------------------------------------
{
  const { element, output } = setUp();
  const clip = output.decode(samples);
  output.play(clip, 0);
  element.currentTime = 7;
  output.hold();
  const silence = await element.bytes();
  check(!element.paused && element.loop, 'holding keeps the element playing');
  check(loudest(silence) < 16, 'with what nobody can hear');
  check(loudest(silence) > 8, 'yet is not pure silence, which a browser does not count as playing');
  const view = new DataView(silence.buffer);
  check(view.getUint32(40, true) / view.getUint32(28, true) >= 5, 'at least five seconds long, the least Android counts as media');
  element.currentTime = 3;
  check(output.positionSeconds() === 7, 'and the position does not move');
  output.play(clip, 0);
  check(!element.loop, 'the next clip does not loop');
  output.hold();
  output.stop();
  check(element.paused, 'stopping ends the hold too');
}

// --- Interruptions ---------------------------------------------------------------------------
{
  const { element, output } = setUp();
  const clip = output.decode(samples);
  const changes: boolean[] = [];
  output.play(clip, 0, undefined, (playing) => changes.push(playing));
  element.pause();
  check(changes.join() === 'false', 'a pause from outside, such as a phone call, is reported');
  void element.play();
  check(changes.join() === 'false,true', 'and so is the phone resuming it');

  output.stop();
  void element.play();
  check(element.paused, 'something stopped by the app cannot be started again from outside');

  element.refusal = Object.assign(new Error('no tap yet'), { name: 'NotAllowedError' });
  let refused = false;
  output.play(clip, 0, undefined, (playing, why) => {
    changes.push(playing);
    refused = why === 'refused';
  });
  await settle();
  check(changes.join() === 'false,true,false' && refused, 'a browser refusing to start is reported as a pause, and as a refusal');

  element.refusal = Object.assign(new Error('superseded'), { name: 'AbortError' });
  output.play(clip, 0, undefined, (playing) => changes.push(playing));
  await settle();
  check(changes.length === 3, 'but a start cut short by the next one is not');

  element.refusal = Object.assign(new Error('no tap yet'), { name: 'NotAllowedError' });
  output.play(clip, 0, undefined, () => changes.push(false));
  output.stop();
  await settle();
  check(changes.length === 3, 'and neither is a refusal of something already stopped');

  element.refusal = null;
  output.play(clip, 0, undefined, (playing) => changes.push(playing));
  element.dispatchEvent(new Event('error'));
  check(changes.length === 4 && changes[3] === false, 'a clip the browser cannot play is reported rather than left hanging');
  const loads = element.sources.length;
  output.play(clip, 0);
  check(element.sources.length === loads + 1, 'and loaded afresh when it is tried again');
}

// --- Speed and volume -----------------------------------------------------------------------------
{
  const { element, output } = setUp();
  output.setPlaybackRate(1.5);
  output.setVolume(0.25);
  const clip = output.decode(samples);
  output.play(clip, 0);
  check(element.playbackRate === 1.5, 'a speed chosen before the first clip applies to it');
  check(element.volume === 0.25 && !element.muted, 'and so does the volume');
  output.play(clip, 0);
  check(element.playbackRate === 1.5, 'and the speed survives into the next clip');
  output.setPlaybackRate(2);
  check(element.playbackRate === 2, 'a new speed applies at once');
  output.setVolume(0);
  check(element.muted, 'silent is muted, for phones that ignore the volume of a page');
}

// --- The hold with the app turned down ---------------------------------------------------------------
{
  const { element, output } = setUp();
  output.setVolume(0.04);
  output.hold();
  check(element.volume === 1, 'the faint sound of a hold is not turned down with the app, or it would count as silence');
  output.setVolume(0.09);
  check(element.volume === 1, 'not even while it lasts');
  output.play(output.decode(samples), 0);
  check(element.volume === 0.09, 'what is spoken is');
  output.setVolume(0);
  output.hold();
  check(element.muted, 'and muted stays muted');
}

// --- Silence as a clip ------------------------------------------------------------------------------
{
  const { element, output } = setUp();
  const pause = output.silence(3);
  let ended = 0;
  output.play(pause, 0, () => ended++);
  const bytes = await element.bytes();
  check(pause.durationSeconds === 3 && bytes.length === HEADER + 3 * RATE * 2, 'a stretch of silence is a clip of that length');
  element.finish();
  check(ended === 1, 'that ends like any other');
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
