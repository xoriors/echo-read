// checks what the video use case sends to the model and what it returns
import { AnalyzeVideoUseCase } from '../src/server/application/usecases/analyzeVideo';
import type { AnalysisRequest, ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import type { VideoTitleFetcher } from '../src/server/application/ports/videoTitleFetcher';
import { ContentUnavailableError, UpstreamError, ValidationError } from '../src/shared/domain/errors';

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

// a fake title fetcher, it always gives the same title
function fakeTitles(title: string | null) {
  const asked: string[] = [];
  const fetcher: VideoTitleFetcher = {
    fetchTitle: async (url) => {
      asked.push(url);
      return title;
    },
  };
  return { fetcher, asked };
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
const titles = fakeTitles('Async Rust Without the Pain');
const result = await new AnalyzeVideoUseCase(good.analyzer, titles.fetcher).execute({ url: 'https://youtu.be/o4I_hOz_MLw?t=30' });
check(good.requests.length === 1, 'the model is asked once');
check(good.requests[0].videoUrl === link, 'the video is sent as the normal youtube link');
check(good.requests[0].useWebSearch !== true, 'web search is not used');
check(result.text === reply, 'the notes keep every line, even the separator');
check(result.videoSource.uri === link, 'the source is the video link');
check(result.videoSource.title === 'Async Rust Without the Pain', 'the title comes from youtube');
check(titles.asked[0] === link, 'the title is asked for the normal youtube link');
check(result.sources.length === 0, 'there are no web sources');

// when youtube gives no title the notes still come back
const noTitle = await new AnalyzeVideoUseCase(fakeAnalyzer(reply).analyzer, fakeTitles(null).fetcher).execute({ url: link });
check(noTitle.videoSource.title === 'Unknown Video', 'without a title the notes are still returned');

// a link that is not youtube must not reach the model
const other = fakeAnalyzer(reply);
const notYoutube = await getError(() => new AnalyzeVideoUseCase(other.analyzer, titles.fetcher).execute({ url: 'https://example.com/video' }));
check(notYoutube instanceof ValidationError, 'a link that is not youtube is a validation error');
check(other.requests.length === 0, 'and the model is not asked');

const empty = await getError(() => new AnalyzeVideoUseCase(other.analyzer, titles.fetcher).execute({ url: '  ' }));
check(empty instanceof ValidationError, 'an empty url is a validation error');

// replies with nothing useful
const blank = await getError(() => new AnalyzeVideoUseCase(fakeAnalyzer('  ').analyzer, titles.fetcher).execute({ url: link }));
check(blank instanceof ContentUnavailableError, 'an empty reply is content unavailable');

const refused = await getError(() =>
  new AnalyzeVideoUseCase(fakeAnalyzer('ERROR: Unable to analyze content.').analyzer, titles.fetcher).execute({ url: link }),
);
check(refused instanceof ContentUnavailableError, 'a refusal is content unavailable');

// gemini answers 403 for a video it cannot open, the user gets a clear message
const forbidden: ContentAnalyzer = {
  analyze: async () => {
    throw new UpstreamError('The caller does not have permission', 403);
  },
};
const noAccess = await getError(() => new AnalyzeVideoUseCase(forbidden, titles.fetcher).execute({ url: link }));
check(noAccess instanceof ContentUnavailableError, 'a 403 from gemini is content unavailable');
check(noAccess instanceof Error && noAccess.message.startsWith('This video cannot be analyzed'), 'the message says the video cannot be analyzed');

// any other upstream error is not hidden
const broken: ContentAnalyzer = {
  analyze: async () => {
    throw new UpstreamError('server error', 500);
  },
};
const serverError = await getError(() => new AnalyzeVideoUseCase(broken, titles.fetcher).execute({ url: link }));
check(serverError instanceof UpstreamError, 'other upstream errors are not changed');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
