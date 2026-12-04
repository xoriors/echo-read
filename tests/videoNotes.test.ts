// checks how times are shown and linked
import { formatTimestamp, notesLength, youtubeTimeLink, type VideoNotes } from '../src/shared/domain/videoNotes';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

// minutes and seconds
check(formatTimestamp(742, false) === '12:22', '742 seconds is 12:22');
check(formatTimestamp(5, false) === '0:05', 'seconds get a leading zero');
check(formatTimestamp(0, false) === '0:00', 'zero is 0:00');
check(formatTimestamp(59.9, false) === '0:59', 'a decimal is cut, not rounded up');
check(formatTimestamp(-4, false) === '0:00', 'a negative time is 0:00');

// hours
check(formatTimestamp(3725, true) === '1:02:05', '3725 seconds is 1:02:05');
check(formatTimestamp(3600, true) === '1:00:00', 'one hour is 1:00:00');
check(formatTimestamp(742, true) === '0:12:22', 'in a long video a short time still shows hours');

// the link
check(
  youtubeTimeLink('o4I_hOz_MLw', 742) === 'https://www.youtube.com/watch?v=o4I_hOz_MLw&t=742s',
  'the link opens the video at the second',
);
check(youtubeTimeLink('o4I_hOz_MLw', 12.8).endsWith('&t=12s'), 'the second in the link is a whole number');

// the biggest time
const notes: VideoNotes = {
  title: 'x',
  tldr: [],
  sections: [{ start: 0, end: 100, title: 'a', points: [{ t: 40, text: 'b' }] }],
  resources: [{ t: 150, label: 'c' }],
};
check(notesLength(notes) === 150, 'the length is the biggest time in the notes');
check(notesLength({ title: '', tldr: [], sections: [], resources: [] }) === 0, 'no times means length 0');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
