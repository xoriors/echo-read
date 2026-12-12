/** The browser side of video notes that needs no browser: follow-along, auto-skip, kept questions, progress text. */
import { describeVideoProgress } from '../src/client/application/usecases/loadContent';
import { activeNoteAt, skipTarget } from '../src/client/domain/videoFollow';
import { EMPTY_LIBRARY, saveForLater, type LibraryEntry } from '../src/client/domain/library';
import { addVideoQaTurn, countPendingAsk, parseVideoQa, VIDEO_QA_LIMIT } from '../src/client/domain/videoQa';
import type { VideoNotes } from '../src/shared/domain/videoNotes';
import type { VideoQaTurn } from '../src/shared/domain/videoQa';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const notes: VideoNotes = {
  title: '',
  tldr: [],
  resources: [],
  sections: [
    { start: 0, end: 60, title: 'a', points: [{ t: 5, text: 'x' }, { t: 30, text: 'y' }] },
    { start: 90, end: 120, title: 'b', points: [{ t: 100, text: 'z' }] },
  ],
};
check(JSON.stringify(activeNoteAt(notes, 31)) === '{"section":0,"point":1}', 'the section and the last point reached are active');
check(JSON.stringify(activeNoteAt(notes, 92)) === '{"section":1,"point":-1}', 'before the first point of a section, only the section is');
check(activeNoteAt(notes, 70) === null, 'between sections nothing is');

const segments = [
  { start: 0, end: 30, kind: 'intro' as const },
  { start: 30, end: 100, kind: 'content' as const },
  { start: 100, end: 160, kind: 'sponsor' as const },
];
check(skipTarget(segments, 5) === 30, 'an intro is skipped to its end');
check(skipTarget(segments, 50) === null, 'content is not skipped');
check(skipTarget(segments, 159.5) === null, 'a segment about to end is left to end');

const turn = (at: number): VideoQaTurn => ({ question: 'q', answer: 'a', covered: true, from: 'notes', citations: [{ t: 1, quote: 'x' }], at });
let history = {};
for (let i = 0; i < VIDEO_QA_LIMIT + 5; i++) history = addVideoQaTurn(history, `video${i}`, turn(i));
check(Object.keys(history).length === VIDEO_QA_LIMIT && !('video0' in history), 'only the most recently asked videos are kept');
check(Object.keys(parseVideoQa({ a: [turn(1), { junk: true }], b: 'nope' })).join() === 'a', 'stored questions are read defensively');
check(parseVideoQa({ a: [turn(1), { junk: true }] }).a.length === 1, 'and a malformed turn is dropped');

const progress = describeVideoProgress({
  videoId: 'x',
  durationSeconds: 7200,
  partial: null,
  chunks: [
    { start: 0, end: 1500, state: 'done' },
    { start: 1470, end: 3000, state: 'running' },
    { start: 2970, end: 4500, state: 'pending' },
  ],
});
check(progress === 'Analyzing 0:24:30–0:50:00... (1 of 3 parts done)', `a long video says which part it is on (${progress})`);
check(describeVideoProgress({ videoId: 'x', durationSeconds: 60, partial: null, chunks: [{ start: 0, end: 60, state: 'running' }] }) === 'Analyzing video...', 'a short video says nothing about parts');

const videoEntry = (analyzedAt: string, text: string): LibraryEntry => ({
  id: analyzedAt, kind: 'video', title: 'v', url: 'u', text, sources: [], videoSource: null, createdAt: 0,
  video: { notes, videoId: 'x', durationSeconds: null, channel: null, analyzedAt, cached: false, goal: null },
});
const once = saveForLater(saveForLater(EMPTY_LIBRARY, videoEntry('old', 'a')), videoEntry('old', 'a'));
check(once.readLater.length === 1, 'saving the same video twice keeps one row');
const updated = saveForLater(once, videoEntry('new', 'b'));
check(updated.readLater.length === 1 && updated.readLater[0].video?.analyzedAt === 'new' && updated.readLater[0].text === 'b', 'saving it after Re-analyze replaces the saved notes');

// Waiting questions are counted per video: A asked twice, B once.
let waiting = countPendingAsk(countPendingAsk(countPendingAsk({}, 'A', 1), 'B', 1), 'A', 1);
waiting = countPendingAsk(waiting, 'A', -1);
check(waiting.A === 1 && waiting.B === 1, 'the first answer for A leaves its second question waiting, and B too');
waiting = countPendingAsk(countPendingAsk(waiting, 'A', -1), 'B', -1);
check(Object.keys(waiting).length === 0, 'and once all are answered nothing waits');
check(Object.keys(countPendingAsk({}, 'A', -1)).length === 0, 'a stray answer never goes below zero');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
