// checks how the length of a video is asked from youtube, no real network is used
import { YoutubeDurationFetcher } from '../src/server/adapters/outbound/youtube/youtubeDurationFetcher';
import type { Logger } from '../src/server/application/ports/logger';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const logger: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const realFetch = globalThis.fetch;

// every fetch gets this answer, the address that was asked is saved
let asked = '';
let calls = 0;
function answerWith(response: Response): void {
  globalThis.fetch = async (input) => {
    calls++;
    asked = String(input);
    return response;
  };
}

const fetcher = new YoutubeDurationFetcher('secret-key', logger);

// a normal answer
answerWith(new Response(JSON.stringify({ items: [{ contentDetails: { duration: 'PT1H2M3S' } }] })));
check((await fetcher.fetchDurationSeconds('o4I_hOz_MLw')) === 3723, 'the length is given in seconds');
check(asked.startsWith('https://www.googleapis.com/youtube/v3/videos?'), 'the youtube data api is used');
check(asked.includes('part=contentDetails') && asked.includes('id=o4I_hOz_MLw'), 'the video id and the part are asked');
check(asked.includes('key=secret-key'), 'the key is sent');

// no key means no request at all
calls = 0;
const noKey = new YoutubeDurationFetcher(undefined, logger);
check((await noKey.fetchDurationSeconds('o4I_hOz_MLw')) === null, 'without a key the answer is null');
check(calls === 0, 'and nothing is asked from youtube');

// everything that can go wrong gives null
answerWith(new Response('forbidden', { status: 403 }));
check((await fetcher.fetchDurationSeconds('o4I_hOz_MLw')) === null, 'a 403 gives null');

answerWith(new Response(JSON.stringify({ items: [] })));
check((await fetcher.fetchDurationSeconds('o4I_hOz_MLw')) === null, 'a video that is not found gives null');

answerWith(new Response(JSON.stringify({ items: [{ contentDetails: { duration: 'later' } }] })));
check((await fetcher.fetchDurationSeconds('o4I_hOz_MLw')) === null, 'a length that cannot be read gives null');

globalThis.fetch = async () => {
  throw new Error('no network');
};
check((await fetcher.fetchDurationSeconds('o4I_hOz_MLw')) === null, 'a network error gives null');

// put the real fetch back
globalThis.fetch = realFetch;

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
