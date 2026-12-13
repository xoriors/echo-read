import { YoutubeDurationFetcher } from '../src/server/adapters/outbound/youtube/youtubeDurationFetcher';
import type { Logger } from '../src/server/application/ports/logger';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const warnings: string[] = [];
const logger: Logger = {
  debug: () => {},
  info: () => {},
  warn: (message, context) => warnings.push(JSON.stringify({ message, context })),
  error: () => {},
};
const realFetch = globalThis.fetch;
const videoId = 'o4I_hOz_MLw';
const key = 'secret-key';
let now = 0;
const createFetcher = () => new YoutubeDurationFetcher(key, logger, () => now);
const success = () => Response.json({ items: [{ contentDetails: { duration: 'PT1H2M3S' } }] });
const requests: Request[] = [];
let respond: () => Response = success;

try {
  globalThis.fetch = async (input, init) => {
    requests.push(new Request(input, init));
    return respond();
  };

  const disabled = new YoutubeDurationFetcher(undefined, logger);
  check((await disabled.fetchDurationSeconds(videoId)) === null && requests.length === 0, 'no key skips all network work');
  check((await createFetcher().fetchDurationSeconds(videoId)) === 3723, 'a successful response gives seconds');

  const request = requests[0];
  const url = new URL(request.url);
  check(url.origin + url.pathname === 'https://www.googleapis.com/youtube/v3/videos', 'the YouTube endpoint is fixed');
  check(url.searchParams.get('part') === 'contentDetails,snippet' && url.searchParams.get('id') === videoId, 'the requested video ID is sent');
  check(!url.searchParams.has('key') && !url.href.includes(key), 'the key stays out of URLs');
  check(request.headers.get('x-goog-api-key') === key, 'the key is sent in the header');
  check(request.redirect === 'error', 'the request cannot forward its key on a redirect');

  for (const [label, response] of [
    ['forbidden', () => new Response(key, { status: 403 })],
    ['missing video', () => Response.json({ items: [] })],
    ['bad duration', () => Response.json({ items: [{ contentDetails: { duration: 'later' } }] })],
    ['bad JSON', () => new Response(key)],
    ['transport error', () => { throw new Error(`request with ${key} failed`); }],
  ] as const) {
    respond = response;
    const before = requests.length;
    check((await createFetcher().fetchDurationSeconds(videoId)) === null && requests.length === before + 1, label);
  }
  check(warnings.length >= 3 && !warnings.join('').includes(key), 'exceptions and response bodies cannot leak the key');

  const recovering = createFetcher();
  respond = () => new Response('unavailable', { status: 503 });
  await recovering.fetchDurationSeconds(videoId);
  respond = success;
  const beforeRetry = requests.length;
  now += 60_000;
  check((await recovering.fetchDurationSeconds(videoId)) === null && requests.length === beforeRetry, 'failed lookup backs off');
  check((await recovering.fetchDurationSeconds('dQw4w9WgXcQ')) === 3723, 'other videos can still get a duration');
  now += 4 * 60_000;
  check((await recovering.fetchDurationSeconds(videoId)) === 3723, 'duration is retried once the cooldown expires');

  const limited = createFetcher();
  const beforeBurst = requests.length;
  for (let i = 0; i < 6; i++) await limited.fetchDurationSeconds(`o4I_hOz_ML${i}`);
  check((await limited.fetchDurationSeconds(videoId)) === null && requests.length === beforeBurst + 6, 'metadata calls are bounded across IDs');
  now += 60_000;
  check((await limited.fetchDurationSeconds(videoId)) === 3723, 'the rolling budget releases expired slots');
} finally {
  globalThis.fetch = realFetch;
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
