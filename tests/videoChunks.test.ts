/**
 * Long videos: how they are split, how a part's times are put back on the
 * clock of the whole video, and how the parts are joined again.
 */
import { parseChapters } from '../src/server/domain/videoChapters';
import { clipToChunk, mergeChunkNotes, mergeSections, toAbsoluteTimes } from '../src/server/domain/videoChunkNotes';
import { CHUNK_OVERLAP_SECONDS, planChunks } from '../src/server/domain/videoChunks';
import type { VideoNotes } from '../src/shared/domain/videoNotes';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};
const json = (value: unknown): string => JSON.stringify(value);

// ── chapters ────────────────────────────────────────────────────────────
const description = [
  'Great talk. Links below.',
  '0:00 Intro',
  '02:30 - Why async',
  '(10:00) Pinning',
  '1:05:00 Q&A',
  'not a chapter 99',
].join('\n');
const chapters = parseChapters(description, 4000);
check(json(chapters.map((c) => c.start)) === json([0, 150, 600, 3900]), 'chapters are read with their times');
check(chapters[1].title === 'Why async', 'and their titles, without the dash');
check(parseChapters('0:00 a\n1:00 b', 600).length === 0, 'fewer than three chapters are not chapters');
check(parseChapters('0:05 a\n1:00 b\n2:00 c', 600).length === 0, 'chapters must start at 0:00');
check(parseChapters('0:00 a\n0:05 b\n2:00 c', 600).length === 0, 'a chapter under 10 s means none count');
check(parseChapters('0:00 a\n1:00 b\n2:00 c\n20:00 late', 600).length === 3, 'a chapter past the end is ignored');

// ── chunk planning ──────────────────────────────────────────────────────
check(json(planChunks(null)) === json([{ start: 0, end: 0 }]), 'an unknown length is one chunk');
check(json(planChunks(40 * 60)) === json([{ start: 0, end: 2400 }]), 'a 40 min video is one chunk');
const twoHours = planChunks(2 * 3600);
check(twoHours.length === 5, `two hours in fixed windows is 5 chunks (got ${twoHours.length})`);
check(twoHours[0].start === 0 && twoHours[twoHours.length - 1].end === 7200, 'the windows cover the whole video');
check(
  twoHours.slice(1).every((chunk, i) => twoHours[i].end - chunk.start === CHUNK_OVERLAP_SECONDS),
  'neighbouring windows overlap by 30 s',
);
const shortTail = planChunks(25 * 60 * 2 + 120);
check(shortTail.length === 2 && shortTail[1].end === 3120, 'a tail under 5 min is folded into the last window');

const withChapters = planChunks(3 * 3600, [
  { start: 0, title: 'a' },
  { start: 1200, title: 'b' },
  { start: 2400, title: 'c' },
  { start: 3000, title: 'd' },
  { start: 4200, title: 'e (very long)' },
]);
check(withChapters[0].start === 0 && withChapters[0].end === 1200, 'chapters are grouped up to about 30 min');
check(withChapters.some((chunk) => chunk.start === 1200 && chunk.end === 3000), 'and two short ones share a chunk');
check(withChapters[withChapters.length - 1].end === 10800, 'a very long last chapter is cut into windows to the end');
check(withChapters.every((chunk) => chunk.end - chunk.start <= 30 * 60 + 5 * 60), 'no chunk is much longer than 30 min');

// ── relative to absolute ────────────────────────────────────────────────
const part = (start: number, end: number, extra: Partial<VideoNotes> = {}): VideoNotes => ({
  title: 'T',
  tldr: [],
  sections: [{ start, end, title: 'S', points: [{ t: start + 10, text: 'p' }] }],
  resources: [],
  ...extra,
});
const chunk = { start: 1800, end: 3600 };
check(toAbsoluteTimes(part(1800, 2400), chunk).sections[0].start === 1800, 'absolute times are kept');
const fixed = toAbsoluteTimes(part(0, 600, { segments: [{ start: 0, end: 60, kind: 'intro' }] }), chunk);
check(fixed.sections[0].start === 1800 && fixed.sections[0].points[0].t === 1810, 'relative times get the chunk start added');
check(fixed.segments?.[0].start === 1800, 'segments are moved too');
check(toAbsoluteTimes(part(0, 600), { start: 0, end: 1800 }).sections[0].start === 0, 'the first chunk is never moved');

// A chunk that starts inside the slack: both readings fit loosely.
const early = { start: 60, end: 1860 };
const relativeEarly = toAbsoluteTimes(part(0, 1800), early);
check(relativeEarly.sections[0].start === 60 && relativeEarly.sections[0].points[0].t === 70, 'relative times near the start are moved by the exact bounds');
const absoluteEarly = toAbsoluteTimes(
  { title: 'T', tldr: [], sections: [{ start: 50, end: 1860, title: 'S', points: [{ t: 70, text: 'p' }] }], resources: [] },
  early,
);
check(absoluteEarly.sections[0].start === 50 && absoluteEarly.sections[0].points[0].t === 70, 'a true tie keeps absolute times where they are');
check(clipToChunk(absoluteEarly, early).sections[0].points[0]?.t === 70, 'and clipping keeps the point');

const clipped = clipToChunk(part(1700, 2000), chunk);
check(clipped.sections[0].start === 1800 && clipped.sections[0].points.length === 0, 'a section is cut at the chunk edge');

// ── merging ─────────────────────────────────────────────────────────────
const joined = mergeSections([
  { start: 0, end: 1530, title: 'Pinning', points: [{ t: 1500, text: 'Pin exists for self-references' }] },
  { start: 1500, end: 2000, title: 'pinning', points: [{ t: 1500, text: 'Pin exists for self-references.' }, { t: 1600, text: 'new' }] },
]);
check(joined.length === 1 && joined[0].end === 2000, 'a section split at the overlap is joined');
check(joined[0].points.length === 2, 'and the point said twice is kept once');

const trimmed = mergeSections([
  { start: 0, end: 1530, title: 'A', points: [{ t: 10, text: 'a' }] },
  { start: 1500, end: 3000, title: 'B', points: [{ t: 1600, text: 'b' }] },
]);
check(trimmed.length === 2 && trimmed[0].end === 1500, 'different sections that overlap are cut, not joined');

const merged = mergeChunkNotes([
  part(0, 600, { resources: [{ t: 5, label: 'Tokio', url: 'https://tokio.rs/' }], focus: { goal: 'g', points: [{ t: 3, text: 'x' }] } }),
  part(1800, 2400, { resources: [{ t: 1900, label: 'tokio', url: 'https://tokio.rs' }], focus: { goal: 'g', points: [{ t: 1900, text: 'y' }] } }),
]);
check(merged.sections.length === 2 && merged.resources.length === 1, 'resources mentioned in two parts are kept once');
check(merged.focus?.points.length === 2 && merged.focus.goal === 'g', 'focus points from every part are kept');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
