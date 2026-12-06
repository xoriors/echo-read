// checks how the answer of the model is read
import { VIDEO_NOTES_RESPONSE_SCHEMA, parseVideoNotes } from '../src/server/domain/videoNotesSchema';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

// a full answer
const full = parseVideoNotes(
  JSON.stringify({
    title: 'Async Rust',
    tldr: ['one'],
    sections: [{ start: 0, end: 60, title: 'Intro', points: [{ t: 10, text: 'a point' }] }],
    resources: [{ t: 30, label: 'Tokio', url: 'https://tokio.rs' }],
  }),
);
check(full?.title === 'Async Rust', 'the title is read');
check(full?.sections[0].points[0].t === 10, 'the time of a point is read');
check(full?.resources[0].url === 'https://tokio.rs', 'the link of a resource is read');

// times written as minutes and seconds are turned into seconds
const clock = parseVideoNotes(
  JSON.stringify({
    title: 'Clock',
    tldr: [],
    sections: [{ start: '0:00', end: '15:19', title: 'All', points: [{ t: '12:22', text: 'late point' }] }],
    resources: [{ t: '1:02:15', label: 'Book' }],
  }),
);
check(clock?.sections[0].end === 919, 'the end of a section is read from 15:19');
check(clock?.sections[0].points[0].t === 742, 'the time of a point is read from 12:22');
check(clock?.resources[0].t === 3735, 'a time with hours is read');

// a time that cannot be read becomes NaN and not a wrong number
const broken = parseVideoNotes('{"title":"x","sections":[{"start":"soon","end":"1:00","title":"a","points":[]}]}');
check(Number.isNaN(broken?.sections[0].start ?? 0), 'a time that is not a time is NaN');

// an answer with parts missing still works
const partial = parseVideoNotes('{"title":"Only a title"}');
check(partial?.sections.length === 0 && partial?.tldr.length === 0, 'missing lists become empty lists');

// text that is not json
check(parseVideoNotes('this is not json') === null, 'text that is not json gives null');
check(parseVideoNotes('null') === null, 'null gives null');

// the schema asks for what we read
check(VIDEO_NOTES_RESPONSE_SCHEMA.required.includes('sections'), 'the schema needs the sections');
check(VIDEO_NOTES_RESPONSE_SCHEMA.properties.sections.items.properties.start.type === 'string', 'the times are asked as text');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
