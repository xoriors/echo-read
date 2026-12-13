/** Code in backticks, opinions, and code shown on screen, from the model to the page and the export. */
import { codeRuns, splitOpinion, type VideoNotes } from '../src/shared/domain/videoNotes';
import { videoNotesToMarkdown } from '../src/shared/domain/videoNotesMarkdown';
import { notesToPlainText } from '../src/shared/domain/videoNotesText';
import { parseVideoNotes } from '../src/server/domain/videoNotesSchema';
import { cleanVideoNotes } from '../src/server/domain/videoNotesValidation';
import { contentDensity } from '../src/client/domain/skipMap';
import { analyzedLabel } from '../src/client/domain/videoDocument';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

// ── backticks and opinions ──────────────────────────────────────────────
const runs = codeRuns('Use `tokio::spawn` for `async fn` work');
check(runs.map((r) => `${r.code ? 'C' : 'T'}:${r.text}`).join('|') === 'T:Use |C:tokio::spawn|T: for |C:async fn|T: work', 'backticks split into code runs');
check(codeRuns('a lone ` stays').length === 1, 'a lone backtick stays plain text');
check(JSON.stringify(splitOpinion('Tokio is best (opinion)')) === JSON.stringify({ text: 'Tokio is best', opinion: true }), 'a trailing (opinion) becomes a tag');
check(splitOpinion('(Opinion) Tokio is best.').text === 'Tokio is best.' && splitOpinion('(Opinion) Tokio is best.').opinion, 'and a leading one too');
check(!splitOpinion('My opinion of it is mixed').opinion, 'the word alone is not a tag');

// ── code shown on screen survives parsing and cleaning ──────────────────
const raw = JSON.stringify({
  title: 'T',
  tldr: ['a'],
  sections: [
    {
      start: '0:00',
      end: '5:00',
      title: 'S',
      points: [
        { t: '1:00', text: 'Pin it', code: '\n\nlet fut = Box::pin(f);\n' + 'x\n'.repeat(20) },
        { t: '2:00', text: 'No code', code: '   ' },
      ],
    },
  ],
  resources: [],
});
const parsed = parseVideoNotes(raw);
check(parsed?.sections[0].points[0].code?.includes('Box::pin') === true, 'the parser keeps code');
check(parsed?.sections[0].points[1].code === undefined, 'and drops blank code');
const cleaned = cleanVideoNotes(parsed!, 300);
const code = cleaned.sections[0].points[0].code ?? '';
check(code.startsWith('let fut') && code.split('\n').length === 12, 'cleaning trims blank lines and keeps a screenful');

// ── export ──────────────────────────────────────────────────────────────
const notes: VideoNotes = {
  title: 'T',
  tldr: ['Hold no `MutexGuard` across `.await` (opinion)'],
  sections: [{ start: 0, end: 300, title: 'S', points: [{ t: 60, text: 'Call `__init__` first', code: 'fn main() {\n    run();\n}' }] }],
  resources: [],
};
const md = videoNotesToMarkdown(notes, { videoId: 'dQw4w9WgXcQ', durationSeconds: 300, analyzedAt: '2026-12-13' });
check(md.includes('`MutexGuard`') && md.includes('`__init__`'), 'Markdown keeps code spans as code');
check(md.includes('  ```\n  fn main() {\n      run();\n  }\n  ```'), 'and code shown on screen as a fenced block under its point');
check(!notesToPlainText(notes).includes('`'), 'narration text has no backticks');

// ── page helpers ────────────────────────────────────────────────────────
check(contentDensity([{ start: 0, end: 180, kind: 'content' }, { start: 180, end: 600, kind: 'filler' }], 600) === 30, 'content density is the share of real content');
check(contentDensity([], 600) === null, 'and unknown without segments');
const now = new Date('2026-12-13T10:00:00Z');
check(analyzedLabel('2026-12-11T09:00:00Z', now) === 'analyzed 2 days ago', 'two days ago reads as such');
check(analyzedLabel('2026-12-13T09:59:40Z', now) === 'analyzed just now', 'a moment ago is just now');
check(analyzedLabel('2026-12-13T07:00:00Z', now) === 'analyzed 3 hours ago', 'hours ago');
check(analyzedLabel('2026-11-01T07:00:00Z', now) === 'analyzed Nov 1', 'after a week, the date');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
