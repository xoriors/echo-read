// checks what the video use case sends to the model and what it returns
import { AnalyzeVideoUseCase } from '../src/server/application/usecases/analyzeVideo';
import type { AnalysisRequest, ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import { ContentUnavailableError, ValidationError } from '../src/shared/domain/errors';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const link = 'https://www.youtube.com/watch?v=o4I_hOz_MLw';
// the notes have a separator line in the middle on purpose
const reply = ['**TL;DR:**', '- one point', '', '---', '', '**Notes:**', '- another point'].join('\n');

// a fake analyzer, it remembers the requests and always gives the same reply
function fakeAnalyzer(text: string) {
  const requests: AnalysisRequest[] = [];
  const analyzer: ContentAnalyzer = {
    analyze: async (request) => {
      requests.push(request);
      return { text, sources: [] };
    },
  };
  return { analyzer, requests };
}

// runs the call and gives back the error it threw, or null
async function getError(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
    return null;
  } catch (error) {
    return error;
  }
}

// a short youtu.be link with a time in it
const good = fakeAnalyzer(reply);
const result = await new AnalyzeVideoUseCase(good.analyzer).execute({ url: 'https://youtu.be/o4I_hOz_MLw?t=30' });
check(good.requests.length === 1, 'the model is asked once');
check(good.requests[0].videoUrl === link, 'the video is sent as the normal youtube link');
check(good.requests[0].useWebSearch !== true, 'web search is not used');
check(result.text === reply, 'the notes keep every line, even the separator');
check(result.videoSource.uri === link, 'the source is the video link');
check(result.sources.length === 0, 'there are no web sources');

// a link that is not youtube must not reach the model
const other = fakeAnalyzer(reply);
const notYoutube = await getError(() => new AnalyzeVideoUseCase(other.analyzer).execute({ url: 'https://example.com/video' }));
check(notYoutube instanceof ValidationError, 'a link that is not youtube is a validation error');
check(other.requests.length === 0, 'and the model is not asked');

const empty = await getError(() => new AnalyzeVideoUseCase(other.analyzer).execute({ url: '  ' }));
check(empty instanceof ValidationError, 'an empty url is a validation error');

// replies with nothing useful
const blank = await getError(() => new AnalyzeVideoUseCase(fakeAnalyzer('  ').analyzer).execute({ url: link }));
check(blank instanceof ContentUnavailableError, 'an empty reply is content unavailable');

const refused = await getError(() =>
  new AnalyzeVideoUseCase(fakeAnalyzer('ERROR: Unable to analyze content.').analyzer).execute({ url: link }),
);
check(refused instanceof ContentUnavailableError, 'a refusal is content unavailable');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
