// checks how the reply of the model is split into the video and the notes
import { parseVideoAnalysis } from '../src/server/domain/videoAnalysisParser';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const link = 'https://www.youtube.com/watch?v=o4I_hOz_MLw';

// a reply with a header
const withHeader = parseVideoAnalysis(['VIDEO_TITLE: Async Rust', `VIDEO_URL: ${link}`, '---', '- one point'].join('\n'), link);
check(withHeader.videoSource.title === 'Async Rust', 'the title is read from the header');
check(withHeader.analysis === '- one point', 'the notes start after the separator');

// a reply without a header keeps everything
const notes = ['- one point', '', '---', '', '- another point'].join('\n');
const withoutHeader = parseVideoAnalysis(notes, link);
check(withoutHeader.analysis === notes, 'without a header the whole reply is kept');
check(withoutHeader.videoSource.title === 'Unknown Video', 'without a header the title is unknown');
check(withoutHeader.videoSource.uri === link, 'the link is the one we asked about');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
