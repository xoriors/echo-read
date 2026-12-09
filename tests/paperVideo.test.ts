/**
 * The explainer video's clock and what it shows when: scenes timed to the
 * narration, points arriving as the voice names them, results tables read as
 * charts, captions following the sentence being spoken.
 */
import {
  END_SECONDS,
  SCENE_TAIL_SECONDS,
  TITLE_SECONDS,
  captionAt,
  chartOfTable,
  clockTime,
  pointCues,
  segmentAt,
  videoTimeline,
} from '../src/shared/domain/paperVideo';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const slide = (narration: string, points: string[] = []) => ({ title: 't', points, narration, sectionIds: [], figure: null, diagram: null });

// --- Clock ---------------------------------------------------------------------
{
  const timeline = videoTimeline({ slides: [slide('a'), slide('b')] }, [5, 7]);
  check(timeline.segments.map((segment) => segment.kind).join() === 'title,slide,slide,end', 'a title card, a scene per slide, an end card');
  check(timeline.duration === TITLE_SECONDS + 5 + 7 + 2 * SCENE_TAIL_SECONDS + END_SECONDS, 'scenes last as long as their narration, plus a beat');
  const second = timeline.segments[2];
  check(second.kind === 'slide' && second.speechStart === TITLE_SECONDS + 5 + SCENE_TAIL_SECONDS && second.speechEnd === second.speechStart + 7, 'each scene knows when its voice starts and stops');
  check(segmentAt(timeline, 0).segment.kind === 'title' && segmentAt(timeline, TITLE_SECONDS + 1).index === 1, 'the scene at a time is found');
  check(segmentAt(timeline, 999).segment.kind === 'end', 'past the end is the end card');
  check(clockTime(75.9) === '1:15', 'times read as m:ss');
}

// --- Points arrive when the voice names them -----------------------------------------
{
  const narration = 'Models forget what they saw early. The fix is to revisit chunks on a doubling schedule, which costs no extra tokens.';
  const cues = pointCues(slide(narration, ['Early facts are forgotten', 'Doubling schedule', 'No extra tokens']));
  check(cues.length === 3 && cues[0] < cues[1] && cues[1] < cues[2], 'points arrive in order');
  check(Math.abs(cues[1] - narration.indexOf('doubling') / narration.length) < 0.02, 'a point arrives when the voice says its words');
  const unnamed = pointCues(slide('Nothing in common here at all.', ['Alpha', 'Beta']));
  check(unnamed[0] > 0 && unnamed[1] > unnamed[0] && unnamed[1] <= 0.65, 'points the voice never names are spread out, before the end');
}

// --- Captions -------------------------------------------------------------------------------
{
  const narration = 'First sentence here. Second one follows! And a third?';
  check(captionAt(narration, 0) === 'First sentence here.', 'captions start with the first sentence');
  check(captionAt(narration, 0.5) === 'Second one follows!', 'and follow the voice');
  check(captionAt(narration, 1) === 'And a third?', 'to the last');
}

// --- Results tables as charts ----------------------------------------------------------------
{
  const chart = chartOfTable([
    ['Method', 'NIAH', 'Notes', 'CodeQA'],
    ['Massed', '71.2 ± 0.4', 'baseline', '38.0'],
    ['Spaced (ours)', '84.9 ± 0.3', 'ours', '49.7'],
  ]);
  check(chart !== null && chart.metrics.join() === 'NIAH,CodeQA', 'only columns with numbers in every row are charted');
  check(chart !== null && chart.series[1].label === 'Spaced (ours)' && chart.series[1].values.join() === '84.9,49.7' && chart.max === 84.9, 'one bar per method, mean read past the ±');
  check(chartOfTable([['A', 'B'], ['x', '1']]) === null, 'one row is not worth a chart');
  check(chartOfTable([['A', 'B'], ['x', 'n/a'], ['y', 'none']]) === null, 'nor a table without numbers');
  check(chartOfTable([['A', 'B'], ['x', '-1'], ['y', '2']]) === null, 'negative numbers are left as a table');
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
