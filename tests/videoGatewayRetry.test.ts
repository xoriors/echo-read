/** A video job that fails on the server's side is started once more, after a pause. */
import type { ApiClient } from '../src/client/adapters/outbound/http/apiClient';
import { HttpContentGateway } from '../src/client/adapters/outbound/http/httpContentGateway';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const result = {
  text: 'notes',
  sources: [],
  videoId: 'dQw4w9WgXcQ',
  notes: { title: 'T', tldr: ['a'], sections: [], resources: [] },
  durationSeconds: 600,
  channel: null,
  analyzedAt: '2026-12-12T10:00:00Z',
  cached: false,
};

const log: string[] = [];
let posts = 0;
const api = {
  async post() {
    posts += 1;
    log.push(`post${posts}`);
    return posts === 1
      ? { jobId: 'j1', status: 'failed', error: { message: 'model down', status: 503 } }
      : { jobId: 'j2', status: 'done', result };
  },
  async get() {
    throw new Error('not polled');
  },
} as unknown as ApiClient;

const gateway = new HttpContentGateway(api, async (ms) => {
  log.push(`sleep${ms}`);
});
const loaded = await gateway.analyzeVideo('https://youtu.be/dQw4w9WgXcQ');
check(loaded.text === 'notes', 'the second job is used');
check(log.join() === 'post1,sleep5000,post2', `a pause comes before the retry (${log.join()})`);

posts = 0;
log.length = 0;
const refusing = {
  async post() {
    posts += 1;
    return { jobId: 'j', status: 'failed', error: { message: 'bad link', status: 400 } };
  },
} as unknown as ApiClient;
let threw = false;
try {
  await new HttpContentGateway(refusing, async () => undefined).analyzeVideo('x');
} catch {
  threw = true;
}
check(threw && posts === 1, 'a 4xx is not retried');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
