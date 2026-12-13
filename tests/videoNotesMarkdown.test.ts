/** The Markdown export of video notes: valid frontmatter and a working link for every time. */
import { videoNotesToMarkdown } from '../src/shared/domain/videoNotesMarkdown';
import type { VideoNotes } from '../src/shared/domain/videoNotes';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const notes: VideoNotes = {
  title: 'Rule 3: "Put it first" # really',
  tldr: ['Put the whole task up front'],
  sections: [
    { start: 742, end: 900, title: 'Rule 3', points: [{ t: 760, text: 'State the goal\nfirst' }] },
    { start: 3700, end: 3800, title: 'Q&A', points: [] },
  ],
  resources: [
    { t: 800, label: 'Prompt [guide]', url: 'https://example.com/guide' },
    { t: 810, label: 'No link' },
  ],
  verdict: { call: 'skim', reason: 'Mostly filler.', watchOnly: [{ start: 742, end: 900, why: 'the rule' }] },
  segments: [
    { start: 0, end: 742, kind: 'filler' },
    { start: 742, end: 900, kind: 'content' },
  ],
  focus: { goal: 'the rules', points: [{ t: 742, text: 'Rule 3' }] },
};

const md = videoNotesToMarkdown(notes, {
  videoId: 'o4I_hOz_MLw',
  channel: 'Some: Channel',
  durationSeconds: 3733,
  analyzedAt: '2026-11-14T10:00:00.000Z',
  questions: [{ question: 'Which rule?', answer: 'Rule 3.', covered: true, from: 'notes', at: 1, citations: [{ t: 742, quote: 'rule three' }] }],
});
const [, front, body] = md.split(/^---$/m);

check(md.startsWith('---\n'), 'it opens with frontmatter');
check(front.includes('title: "Rule 3: \\"Put it first\\" # really"'), 'a title with quotes, a colon and a hash is escaped');
check(front.includes('channel: "Some: Channel"'), 'the channel is quoted too');
check(front.includes('url: https://www.youtube.com/watch?v=o4I_hOz_MLw'), 'the video link is there');
check(front.includes('duration: "1:02:13"'), 'the duration is written with hours');
check(front.includes('analyzed: 2026-11-14') && front.includes('source: EchoRead'), 'the date and source are there');
for (const line of front.trim().split('\n')) {
  const value = line.slice(line.indexOf(':') + 1).trim();
  const ok = /^[a-z]+:/.test(line) && (!value.startsWith('"') || JSON.parse(value) !== undefined);
  check(ok, `frontmatter line is valid YAML: ${line}`);
}

check(body.includes('## [0:12:22](https://www.youtube.com/watch?v=o4I_hOz_MLw&t=742s) Rule 3'), 'a section heading links to its second');
check(body.includes('- [0:12:40](https://www.youtube.com/watch?v=o4I_hOz_MLw&t=760s) State the goal first'), 'a point links too, on one line');
check(body.includes('## TL;DR\n- Put the whole task up front'), 'the TL;DR is a list');
check(body.includes('[Prompt \\[guide\\]](<https://example.com/guide>)'), 'a resource link survives brackets in its label');
check(body.includes(') No link'), 'a resource without a link is plain text');
check(body.includes('**Skim**') && body.includes('Watch only these parts'), 'the verdict is included');
check(body.includes('## What you asked for: the rules'), 'the focus block comes with its goal');
check(body.indexOf('What you asked for') < body.indexOf('TL;DR'), 'and comes first');
check(body.includes('**Q:** Which rule?') && body.includes('t=742s) rule three'), 'questions and their cited moments are included');
const links = [...md.matchAll(/\]\((https:\/\/www\.youtube\.com\/[^)]+)\)/g)].map((m) => m[1]);
check(links.length > 0 && links.every((link) => /&t=\d+s$/.test(link)), 'every timestamp link opens YouTube at a second');

const short = videoNotesToMarkdown({ title: '', tldr: [], sections: [{ start: 65, end: 90, title: 'A', points: [] }], resources: [] }, {
  videoId: 'o4I_hOz_MLw',
  durationSeconds: null,
  analyzedAt: '2026-11-14',
});
check(short.includes('[1:05]') && !short.includes('duration:'), 'a short video has no hours and an unknown length is left out');

const literal = videoNotesToMarkdown(
  { title: 'x', tldr: ['Call __init__ with *args'], sections: [], resources: [] },
  { videoId: 'o4I_hOz_MLw', durationSeconds: null, analyzedAt: '2026-11-14' },
);
check(literal.includes('Call \\_\\_init\\_\\_ with \\*args'), 'text from the video is escaped, so __init__ is not rendered bold');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
