/**
 * The model gets times wrong, so its segments and verdict are cleaned before
 * the skip map shows them.
 */
import { cleanSegments, cleanVerdict } from '../src/server/domain/skipMapValidation';
import type { VideoSegment, VideoVerdict } from '../src/shared/domain/videoSegments';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) {
    failures.push(label);
  }
};

const TEN_MINUTES = 600;

/** Shorter to read in the checks below: "0-60 content, 60-90 sponsor". */
const describe = (segments: readonly VideoSegment[]): string =>
  segments.map((segment) => `${segment.start}-${segment.end} ${segment.kind}`).join(', ');

// Segments
check(
  describe(
    cleanSegments(
      [
        { start: 0, end: 60, kind: 'intro' },
        { start: 60, end: 600, kind: 'content' },
      ],
      TEN_MINUTES,
    ),
  ) === '0-60 intro, 60-600 content',
  'good segments come back as they were',
);
check(
  describe(
    cleanSegments(
      [
        { start: 300, end: 600, kind: 'content' },
        { start: 0, end: 300, kind: 'intro' },
      ],
      TEN_MINUTES,
    ),
  ) === '0-300 intro, 300-600 content',
  'segments are put in time order',
);
check(
  describe(cleanSegments([{ start: -10, end: 900, kind: 'content' }], TEN_MINUTES)) === '0-600 content',
  'times outside the video are pulled back inside it',
);
check(
  describe(
    cleanSegments(
      [
        { start: 0, end: 200, kind: 'content' },
        { start: 150, end: 300, kind: 'sponsor' },
      ],
      TEN_MINUTES,
    ),
  ) === '0-150 content, 150-300 sponsor',
  'when two overlap, the later one cuts the earlier one short',
);
check(
  describe(
    cleanSegments(
      [
        { start: 100, end: 100, kind: 'filler' },
        { start: 300, end: 200, kind: 'filler' },
        { start: 700, end: 800, kind: 'outro' },
      ],
      TEN_MINUTES,
    ),
  ) === '',
  'empty, backwards and past-the-end segments are dropped',
);
check(
  describe(
    cleanSegments(
      [
        { start: 0, end: 60, kind: 'ad' as VideoSegment['kind'] },
        { start: Number.NaN, end: 60, kind: 'intro' },
      ],
      TEN_MINUTES,
    ),
  ) === '0-60 intro',
  'an unknown kind is dropped, and a time that is not a number counts as 0',
);

// Verdict
const verdict: VideoVerdict = {
  call: 'skim',
  reason: '  Most of it is setup.  ',
  watchOnly: [
    { start: 400, end: 500, why: 'the bug fix' },
    { start: 100, end: 200, why: ' the demo ' },
    { start: 550, end: 900, why: 'the summary' },
    { start: 300, end: 250, why: 'backwards' },
  ],
};
const cleaned = cleanVerdict(verdict, TEN_MINUTES);
check(cleaned !== null && cleaned.call === 'skim', 'a known call is kept');
check(cleaned?.reason === 'Most of it is setup.', 'the reason is trimmed');
check(cleaned?.watchOnly.length === 3, 'a backwards range is dropped');
check(cleaned?.watchOnly[0].start === 100 && cleaned.watchOnly[0].why === 'the demo', 'ranges are in time order, trimmed');
check(cleaned?.watchOnly[2].end === TEN_MINUTES, 'a range past the end stops at the end');
check(
  cleanVerdict({ ...verdict, call: 'maybe' as VideoVerdict['call'] }, TEN_MINUTES) === null,
  'an unknown call drops the whole verdict rather than guessing',
);

console.log(failures.length === 0 ? '\nAll passed' : `\n${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
