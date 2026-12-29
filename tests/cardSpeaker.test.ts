/**
 * Reading a card aloud with the phone in a pocket.
 *
 * Timers in a hidden page are throttled, so a card must move from question to
 * pause to answer on the sound itself ending, never on a clock.
 */
import { CardSpeaker, RECALL_PAUSE_SECONDS } from '../src/client/application/cardSpeaker';
import type { MediaControls, MediaActions } from '../src/client/application/ports/mediaControls';
import { MediaElementAudioOutput } from '../src/client/adapters/outbound/audio/mediaElementAudioOutput';
import { FakeAudioElement, settle } from './fakes/audioElement';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const element = new FakeAudioElement();
const audio = new MediaElementAudioOutput(24_000, () => element as unknown as HTMLAudioElement);
const asked: string[] = [];
let answer: (() => void) | null = null;
const speech = {
  synthesize: (text: string): Promise<Uint8Array> =>
    new Promise((resolve) => {
      asked.push(text);
      answer = () => resolve(new Uint8Array(48_000).fill(1));
    }),
};
let status = '';
let actions: MediaActions | null = null;
const controls: MediaControls = { handle: (next) => void (actions = next) };
const speaker = new CardSpeaker(speech, audio, { publish: (m) => void (status = m), subscribe: () => () => {} }, 'Kore', controls);

const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (() => {
  throw new Error('a hidden page cannot count on timers');
}) as unknown as typeof setTimeout;

const playedSeconds = async (): Promise<number> => ((await element.bytes()).length - 44) / 48_000;
const isSilent = async (): Promise<boolean> => (await element.bytes()).subarray(44).every((byte) => byte === 0);

const done = speaker.speakCard('Front?', 'Back.');
check(!element.paused && element.loop, 'the speaker is held from the tap on, while the voice is made');
await settle();
answer!();
await settle();
check(asked.join() === 'Front?' && !(await isSilent()), 'the question is spoken');

element.finish();
await settle();
check((await isSilent()) && (await playedSeconds()) === RECALL_PAUSE_SECONDS, 'then the pause to recall in, played as silence');

element.finish();
await settle();
check(asked.join() === 'Front?,Back.' && element.loop, 'then the answer is asked for, the speaker still held');
answer!();
await settle();
element.finish();
await done;
check(!speaker.isSpeaking && status === '' && element.paused, 'and the card is over');

// --- Cut off --------------------------------------------------------------------
const first = speaker.speakCard('One?', 'One.');
await settle();
answer!();
await settle();
const second = speaker.speakQuestion('Two?', ['a', 'b']);
await first;
check(speaker.isSpeaking, 'a new card cuts off the one speaking, which settles');
speaker.stop();
answer!();
await second;
check(!speaker.isSpeaking && element.paused, 'and stopping settles the last one');

// --- From the lock screen, or a phone call -----------------------------------------
const third = speaker.speakAnswer('Three');
await settle();
answer!();
await settle();
check(actions !== null, 'the card takes the media buttons');
actions!.pause();
await third;
check(!speaker.isSpeaking && element.paused, 'whose pause stops the card');

const fourth = speaker.speakAnswer('Four');
await settle();
answer!();
await settle();
element.pause();
await fourth;
check(!speaker.isSpeaking && status === '', 'an interruption ends the card rather than leaving it hanging');

globalThis.setTimeout = realTimeout;
console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
