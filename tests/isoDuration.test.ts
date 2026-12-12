// checks how a youtube length is turned into seconds
import { parseIsoDuration } from '../src/server/domain/isoDuration';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

check(parseIsoDuration('PT1H2M3S') === 3723, 'PT1H2M3S is 3723 seconds');
check(parseIsoDuration('PT45S') === 45, 'only seconds');
check(parseIsoDuration('PT12M') === 720, 'only minutes');
check(parseIsoDuration('PT2H') === 7200, 'only hours');
check(parseIsoDuration('PT10M5S') === 605, 'minutes and seconds');
check(parseIsoDuration('P1DT1H') === 90000, 'a day and an hour');

check(parseIsoDuration('') === null, 'an empty text is not a length');
check(parseIsoDuration('PT') === null, 'PT without numbers is not a length');
check(parseIsoDuration('12:22') === null, 'a time like 12:22 is not a length');
check(parseIsoDuration('PT0S') === null, 'zero duration is unknown');
check(parseIsoDuration('PT0H0M0S') === null, 'all-zero duration is unknown');
check(parseIsoDuration('PT999999999999999999999999H') === null, 'unrepresentable duration is unknown');
check(parseIsoDuration('PT1X') === null, 'a wrong unit is not a length');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
