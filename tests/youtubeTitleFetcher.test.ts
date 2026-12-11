// checks how the title is asked from youtube, no real network is used
import { YoutubeTitleFetcher } from '../src/server/adapters/outbound/youtube/youtubeTitleFetcher';
import type { Logger } from '../src/server/application/ports/logger';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const logger: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const link = 'https://www.youtube.com/watch?v=o4I_hOz_MLw';
const fetcher = new YoutubeTitleFetcher(logger);
const realFetch = globalThis.fetch;

// every fetch gets this answer, the address that was asked is saved
let asked = '';
function answerWith(response: Response): void {
  globalThis.fetch = async (input) => {
    asked = String(input);
    return response;
  };
}

// a normal answer, with extra spaces around the title
answerWith(new Response(JSON.stringify({ title: '  Async Rust  ' })));
check((await fetcher.fetchTitle(link)) === 'Async Rust', 'the title is given without extra spaces');
check(asked.startsWith('https://www.youtube.com/oembed?url='), 'the oembed address is used');
check(asked.includes(encodeURIComponent(link)), 'the video link is encoded in the address');

// everything that can go wrong gives null
answerWith(new Response('not found', { status: 404 }));
check((await fetcher.fetchTitle(link)) === null, 'a 404 gives null');

answerWith(new Response(JSON.stringify({ author_name: 'someone' })));
check((await fetcher.fetchTitle(link)) === null, 'an answer without a title gives null');

globalThis.fetch = async () => {
  throw new Error('no network');
};
check((await fetcher.fetchTitle(link)) === null, 'a network error gives null');

// put the real fetch back
globalThis.fetch = realFetch;

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
