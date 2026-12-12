// checks the plain text made from the video notes
import { notesToPlainText } from '../src/shared/domain/videoNotesText';
import type { VideoNotes } from '../src/shared/domain/videoNotes';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const notes: VideoNotes = {
  title: 'Async Rust',
  tldr: ['three bug classes', 'use spawn_blocking'],
  sections: [
    { start: 200, end: 400, title: 'Why async', points: [{ t: 225, text: '10k connections' }] },
    { start: 400, end: 900, title: 'Pinning', points: [{ t: 420, text: 'why Pin exists' }] },
  ],
  resources: [{ t: 500, label: 'Tokio book', url: 'https://tokio.rs' }],
};

const text = notesToPlainText(notes);
const expected = [
  'Async Rust',
  'Summary\nthree bug classes\nuse spawn_blocking',
  'Why async\n10k connections',
  'Pinning\nwhy Pin exists',
  'Resources\nTokio book',
].join('\n\n');

check(text === expected, 'the text has the title, summary, sections and resources');
check(!text.includes('3:45') && !text.includes('225'), 'there are no times in the text');
check(!text.includes('*') && !text.includes('http'), 'there is no markdown and no link in the text');

const small = notesToPlainText({ title: '', tldr: [], sections: [], resources: [] });
check(small === '', 'empty notes give an empty text');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
