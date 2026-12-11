// checks how the times of the video notes are cleaned
import { cleanVideoNotes } from '../src/server/domain/videoNotesValidation';
import type { VideoNotes } from '../src/shared/domain/videoNotes';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

// notes with only the parts a test needs
function notesWith(parts: Partial<VideoNotes>): VideoNotes {
  return { title: 'a video', tldr: [], sections: [], resources: [], ...parts };
}

// times past the end of the video are cut to the end
const tooLong = cleanVideoNotes(
  notesWith({ sections: [{ start: 0, end: 900, title: 'one', points: [{ t: 800, text: 'late' }] }] }),
  600,
);
check(tooLong.sections[0].end === 600, 'a section end past the video is cut to the length');
check(tooLong.sections[0].points.length === 0, 'a point past the video is dropped');

// a section needs start before end
const flat = cleanVideoNotes(
  notesWith({
    sections: [
      { start: 50, end: 50, title: 'empty', points: [] },
      { start: 90, end: 60, title: 'backwards', points: [] },
      { start: 0, end: 40, title: 'good', points: [] },
    ],
  }),
  100,
);
check(flat.sections.length === 1 && flat.sections[0].title === 'good', 'sections with start not before end are dropped');

// sections are put in order
const unordered = cleanVideoNotes(
  notesWith({
    sections: [
      { start: 60, end: 90, title: 'second', points: [] },
      { start: 0, end: 50, title: 'first', points: [] },
    ],
  }),
  100,
);
check(unordered.sections[0].title === 'first', 'sections are sorted by start');

// sections do not overlap
const overlap = cleanVideoNotes(
  notesWith({
    sections: [
      { start: 0, end: 80, title: 'one', points: [] },
      { start: 50, end: 100, title: 'two', points: [] },
    ],
  }),
  100,
);
check(overlap.sections[0].end === 50, 'a section that overlaps the next one is cut');
check(overlap.sections[1].start === 50, 'the next section keeps its start');

// points stay inside their section and are in order
const points = cleanVideoNotes(
  notesWith({
    sections: [
      {
        start: 10,
        end: 50,
        title: 'one',
        points: [
          { t: 40, text: 'later' },
          { t: 5, text: 'before the section' },
          { t: 20, text: 'earlier' },
          { t: 70, text: 'after the section' },
        ],
      },
    ],
  }),
  100,
);
check(points.sections[0].points.length === 2, 'points outside the section are dropped');
check(points.sections[0].points[0].text === 'earlier', 'points are sorted by time');

// without the real length the biggest time is used
const unknown = cleanVideoNotes(
  notesWith({
    sections: [{ start: 0, end: 300, title: 'one', points: [] }],
    resources: [{ t: 9000, label: 'a book' }],
  }),
  null,
);
check(unknown.sections[0].end === 300, 'without a length a normal section is kept');
check(unknown.resources[0].t === 9000, 'without a length the biggest time sets the limit');

// resources are cut to the length
const resources = cleanVideoNotes(notesWith({ resources: [{ t: 700, label: 'a tool' }] }), 600);
check(resources.resources[0].t === 600, 'a resource time past the video is cut');

// text without markdown, and three bullets at most
const text = cleanVideoNotes(
  notesWith({
    title: '**A title**',
    tldr: ['one', '**two**', '  ', 'three', 'four'],
    sections: [{ start: 0, end: 10, title: 'Intro [t=0]', points: [{ t: 1, text: 'a **bold** point' }] }],
  }),
  10,
);
check(text.title === 'A title', 'the asterisks are removed from the title');
check(text.tldr.length === 3 && text.tldr[1] === 'two', 'empty bullets are dropped and only three stay');
check(text.sections[0].title === 'Intro', 'a [t=...] mark is removed');
check(text.sections[0].points[0].text === 'a bold point', 'the asterisks are removed from a point');

// times that are not numbers become 0
const broken = cleanVideoNotes(notesWith({ sections: [{ start: NaN, end: 20, title: 'x', points: [] }] }), 20);
check(broken.sections[0].start === 0, 'a time that is not a number becomes 0');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
