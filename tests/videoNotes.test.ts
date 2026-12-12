// checks how times are shown and linked
import { safeVideoResourceUrl, formatTimestamp, notesLength, parseTimestamp, youtubeTimeLink, type VideoNotes } from '../src/shared/domain/videoNotes';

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

// reading a time back
check(parseTimestamp('12:22') === 742, '12:22 is 742 seconds');
check(parseTimestamp('0:05') === 5, '0:05 is 5 seconds');
check(parseTimestamp('1:02:15') === 3735, '1:02:15 is 3735 seconds');
check(parseTimestamp('75:10') === 4510, 'minutes can go past 59');
check(parseTimestamp(' 3:07 ') === 3 * 60 + 7, 'spaces around a time are ignored');
check(parseTimestamp(90) === 90, 'a number is taken as seconds');
check(parseTimestamp('90') === 90, 'digits only are taken as seconds');
check(Number.isNaN(parseTimestamp('later')), 'a text that is not a time is NaN');
check(Number.isNaN(parseTimestamp('1:2')), 'seconds need two digits');
check(Number.isNaN(parseTimestamp(undefined)), 'a missing time is NaN');
check(parseTimestamp(formatTimestamp(4510, true)) === 4510, 'a time shown with hours is read back');

for (const clock of ['1:99', '0:60', '1:65:00', '0:60:59', '1:59:60', '99999999999999999999:00']) {
  check(Number.isNaN(parseTimestamp(clock)), `invalid clock is rejected: ${clock}`);
}
check(parseTimestamp('1:59:59') === 7199, 'last second of the hour is valid');
for (const url of ['javascript:void(0)', 'data:text/plain,notes', 'https://user@example.com', 'https://user:pass@example.com']) {
  check(safeVideoResourceUrl(url) === undefined, `unsafe resource is plain text: ${url}`);
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
