/**
 * Discovery and the reading list: feeds merged and ranked, and briefs written
 * in the background from a queue that lives in SQLite.
 */
import { rmSync } from 'node:fs';
import path from 'node:path';

import { migrate } from '../src/server/adapters/outbound/sqlite/migrations';
import { SqliteDatabaseProvider } from '../src/server/adapters/outbound/sqlite/sqliteDatabase';
import { SqliteReadingListRepository } from '../src/server/adapters/outbound/sqlite/sqliteReadingListRepository';
import { PaperBriefQueue } from '../src/server/application/paperBriefQueue';
import type { AnalysisRequest, AnalysisResult, ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import type { Logger } from '../src/server/application/ports/logger';
import type { PaperFeed } from '../src/server/application/ports/paperFeed';
import type { PushResult, PushSender } from '../src/server/application/ports/pushSender';
import type { BriefPaperUseCase } from '../src/server/application/usecases/briefPaper';
import { DiscoverPapersUseCase } from '../src/server/application/usecases/discoverPapers';
import { parseArxivEntries } from '../src/server/domain/arxivAtom';
import {
  applyRanking,
  byPopularity,
  candidateFromArxiv,
  mergeCandidates,
  paperRankingPrompt,
  parseHuggingFaceDaily,
} from '../src/server/domain/paperFeeds';
import type { PaperBrief } from '../src/shared/domain/paperBrief';
import { hasPendingWork, type PaperCandidate } from '../src/shared/domain/paperDiscovery';
import { parsePaperPreferences, toggleCategory } from '../src/client/domain/paperPreferences';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};
const silent: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

// --- Feeds ---------------------------------------------------------------------
// Shaped like huggingface.co/api/daily_papers, checked against the live API.
const HF = [
  {
    paper: {
      id: '2612.11710',
      title: 'Test-Time  Scaling for Vision',
      summary: 'We scale at test time.',
      authors: [{ name: 'Ada Lovelace' }, { name: 'Hidden Person', hidden: true }],
      upvotes: 42,
      publishedAt: '2026-12-07T00:00:00.000Z',
      githubRepo: 'https://github.com/example/tts',
    },
    numComments: 3,
  },
  { paper: { id: '2612.00002', title: 'Spaced Retrieval', summary: 'Spacing helps.', upvotes: 5, authors: [] } },
  { paper: { id: 'not-an-id', title: 'Broken' } },
  { title: 'No paper at all' },
];
const hf = parseHuggingFaceDaily(HF);
check(hf.length === 2, 'Hugging Face entries without an arXiv id are skipped');
check(hf[0].title === 'Test-Time Scaling for Vision' && hf[0].upvotes === 42 && hf[0].comments === 3, 'title, upvotes and comments');
check(hf[0].authors.join('|') === 'Ada Lovelace', 'hidden authors are left out');
check(hf[0].codeUrl === 'https://github.com/example/tts', 'the linked repository is kept');
check(parseHuggingFaceDaily({ error: 'nope' }).length === 0, 'a non-list answer is no papers');

const ATOM = `<feed>
<entry><id>http://arxiv.org/abs/2612.00002v1</id><published>2026-12-08T00:00:00Z</published><title>Spaced Retrieval</title>
<summary>Spacing helps a lot.</summary><arxiv:comment>12 pages. Code: https://github.com/example/spaced.</arxiv:comment><author><name>Alan Turing</name></author>
<category term="cs.CL"/><category term="cs.LG"/></entry>
<entry><id>http://arxiv.org/abs/2612.00003v2</id><published>2026-12-08T01:00:00Z</published><title>Rust for Inference</title>
<summary>Borrow checking the KV cache.</summary><author><name>Grace Hopper</name></author><category term="cs.PL"/></entry>
</feed>`;
const arxiv = parseArxivEntries(ATOM).map(candidateFromArxiv);
check(arxiv.length === 2 && arxiv[1].arxivId === '2612.00003', 'every arXiv entry is read, ids without versions');
check(arxiv[0].categories.join(',') === 'cs.CL,cs.LG', 'with categories');
check(arxiv[0].codeUrl === 'https://github.com/example/spaced', 'and the repository the authors name in their comment');

const merged = mergeCandidates([hf, arxiv]);
const spaced = merged.find((paper) => paper.arxivId === '2612.00002')!;
check(merged.length === 3, 'a paper on both feeds appears once');
check(spaced.feeds.join(',') === 'huggingface,arxiv', 'and remembers both feeds');
check(spaced.upvotes === 5 && spaced.categories.includes('cs.CL') && spaced.authors.join('') === 'Alan Turing', 'fields are filled from whichever feed has them');

const popular = [...merged].sort(byPopularity).map((paper) => paper.arxivId);
check(popular[0] === '2612.00002', 'listed on two feeds ranks first by popularity');
check(popular[1] === '2612.11710', 'then upvotes');

const prompt = paperRankingPrompt('Rust and inference', merged);
check(prompt.userPrompt.includes('Rust and inference'), 'the ranker is told the interests');
check(prompt.userPrompt.includes('[2612.11710] Test-Time Scaling for Vision (42 upvotes on Hugging Face; has code)'), 'and each paper’s id and signals');

const ranked = applyRanking(merged, {
  rankings: [
    { arxivId: '2612.00003', score: 14, why: 'Rust inference, exactly your area.' },
    { arxivId: '2612.11710', score: 2, why: 'Vision, off-topic.' },
    { arxivId: '9999.99999', score: 10, why: 'Not on the list.' },
    { arxivId: '2612.00003', score: 0, why: 'Duplicate.' },
  ],
});
check(ranked.map((paper) => paper.arxivId).join(',') === '2612.00003,2612.11710,2612.00002', `scored papers lead, unscored sink (${ranked.map((p) => p.arxivId)})`);
check(ranked[0].score === 10 && ranked[0].why === 'Rust inference, exactly your area.', 'scores are clamped, and the first score for an id wins');
check(!ranked.some((paper) => paper.arxivId === '9999.99999'), 'ids the model invented are ignored');
check(applyRanking(merged, null).every((paper) => paper.score === null), 'no ranking leaves scores empty');

// --- The discover use case ----------------------------------------------------------
class StaticFeed implements PaperFeed {
  asked: string[][] = [];
  constructor(readonly name: 'huggingface' | 'arxiv', private readonly papers: PaperCandidate[] | Error) {}
  async recent({ categories }: { categories: readonly string[] }): Promise<PaperCandidate[]> {
    this.asked.push([...categories]);
    if (this.papers instanceof Error) throw this.papers;
    return this.papers;
  }
}
class Answering implements ContentAnalyzer {
  requests: AnalysisRequest[] = [];
  constructor(private readonly reply: string | Error) {}
  async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
    this.requests.push(request);
    if (this.reply instanceof Error) throw this.reply;
    return { text: this.reply, sources: [] };
  }
}

{
  const arxivFeed = new StaticFeed('arxiv', arxiv);
  const analyzer = new Answering(JSON.stringify({ rankings: [{ arxivId: '2612.00003', score: 9, why: 'Yes.' }] }));
  const result = await new DiscoverPapersUseCase([new StaticFeed('huggingface', hf), arxivFeed], analyzer, silent).execute({
    interests: '  ',
    categories: ['cs.PL', 'not a category!', 'cs.CL'],
  });
  check(result.ranked && result.papers[0].arxivId === '2612.00003', 'discovery returns the ranked list');
  check(arxivFeed.asked[0].join(',') === 'cs.PL,cs.CL', 'invalid categories never reach a feed');
  check(analyzer.requests[0].prompt.userPrompt.includes('LLMs, inference and long context'), 'blank interests fall back to the defaults');
  check(!!analyzer.requests[0].responseSchema, 'ranking is asked for as JSON');
}
{
  const result = await new DiscoverPapersUseCase(
    [new StaticFeed('huggingface', new Error('HF down')), new StaticFeed('arxiv', arxiv)],
    new Answering(new Error('quota')),
    silent,
  ).execute({});
  check(result.unavailableFeeds.join(',') === 'huggingface', 'a feed that fails is reported, and the others still answer');
  check(!result.ranked && result.papers.length === 2, 'a ranking failure falls back to popularity instead of failing');
}
{
  let threw = false;
  try {
    await new DiscoverPapersUseCase([new StaticFeed('huggingface', new Error('x')), new StaticFeed('arxiv', new Error('y'))], new Answering('{}'), silent).execute({});
  } catch (error) {
    threw = /No paper feed/.test((error as Error).message);
  }
  check(threw, 'only when every feed fails is it an error');
}

// --- The reading list and its queue -------------------------------------------------
const DIR = path.join(process.cwd(), '.test-data-papers');
rmSync(DIR, { recursive: true, force: true });
const databases = new SqliteDatabaseProvider(DIR);
migrate(databases.get());
const list = new SqliteReadingListRepository(databases);
const T0 = '2026-12-09T00:00:00.000Z';

await list.add('ada', [{ arxivId: '2612.00002', title: 'Spaced Retrieval' }, { arxivId: '2612.00003', title: 'Rust for Inference' }], T0);
await list.add('ada', [{ arxivId: '2612.00002', title: 'Spaced Retrieval' }], '2026-12-09T00:01:00.000Z');
let items = await list.list('ada');
check(items.length === 2 && items.every((item) => item.status === 'queued'), 'adding queues papers, and adding one twice is a no-op');
check(hasPendingWork(items), 'which counts as pending work');
check((await list.list('grace')).length === 0, 'one reader’s list is not another’s');

const brief = (id: string): PaperBrief => ({
  paper: {
    arxivId: id, version: 1, title: `Brief of ${id}`, authors: [], published: null, abstract: '', primaryCategory: null,
    absUrl: `https://arxiv.org/abs/${id}v1`, pdfUrl: '', htmlUrl: null, codeUrl: null,
  },
  sections: [], tldr: 't', summary: 's', sectionNotes: [], lessons: [], practical: [], limitations: [], openQuestions: [], keyTerms: [],
  readFrom: 'html', droppedCitations: 0, generatedAt: T0,
});

class FakeBriefs {
  calls: string[] = [];
  async execute({ input }: { input: string }): Promise<PaperBrief> {
    this.calls.push(input);
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (input === '2612.00003') throw new Error('arXiv has no readable copy of 2612.00003.');
    return brief(input);
  }
}
class RecordingPush implements PushSender {
  readonly applicationServerKey = 'key';
  sent: string[] = [];
  async send(endpoint: string): Promise<PushResult> {
    this.sent.push(endpoint);
    return 'sent';
  }
}

databases.get().prepare("INSERT INTO push_subscription (owner_id, endpoint) VALUES ('ada', 'https://fcm.googleapis.com/x')").run();
const briefs = new FakeBriefs();
const push = new RecordingPush();
const queue = new PaperBriefQueue(list, briefs as unknown as BriefPaperUseCase, push, silent, () => new Date(T0));

await Promise.all([queue.kick(), queue.kick()]);
items = await list.list('ada');
const byId = Object.fromEntries(items.map((item) => [item.arxivId, item]));
check(briefs.calls.length === 2, `each paper is briefed once, however often the queue is kicked (${briefs.calls.length})`);
check(byId['2612.00002'].status === 'ready' && byId['2612.00002'].title === 'Brief of 2612.00002', 'a finished brief is ready, under the paper’s real title');
check(byId['2612.00003'].status === 'failed' && /no readable copy/.test(byId['2612.00003'].error ?? ''), 'a failure is recorded with its reason');
check(push.sent.length === 1, 'the reader is pushed once, when nothing is left pending');
check((await list.brief('ada', '2612.00002'))?.tldr === 't', 'the brief can be read back');
check((await list.brief('ada', '2612.00003')) === null, 'a failed one has none');

await list.markSeen('ada', '2612.00002', '2026-12-09T01:00:00.000Z');
check((await list.list('ada')).find((item) => item.arxivId === '2612.00002')?.seenAt === '2026-12-09T01:00:00.000Z', 'opening marks it seen');

await list.add('ada', [{ arxivId: '2612.00003', title: 'Rust for Inference' }], T0);
check((await list.list('ada')).find((item) => item.arxivId === '2612.00003')?.status === 'queued', 'adding a failed paper again retries it');

// Another reader asks for a paper someone already has: no second model call.
await list.add('grace', [{ arxivId: '2612.00002', title: 'Spaced Retrieval' }], T0);
const before = briefs.calls.length;
await list.remove('ada', '2612.00003');
await queue.kick();
check(briefs.calls.length === before, 'a brief anyone already has is reused');
check((await list.list('grace'))[0].status === 'ready', 'and the second reader gets it');

// A process stopped mid-brief leaves 'preparing'; the next boot puts it back.
await list.add('grace', [{ arxivId: '2612.00009', title: 'Interrupted' }], T0);
await list.claimNext(T0);
check((await list.list('grace')).some((item) => item.status === 'preparing'), 'a claimed job is preparing');
const restarted = new PaperBriefQueue(list, briefs as unknown as BriefPaperUseCase, push, silent);
await restarted.start();
await restarted.kick();
check((await list.list('grace')).find((item) => item.arxivId === '2612.00009')?.status === 'ready', 'and is finished after a restart');

await list.remove('grace', '2612.00009');
check(!(await list.list('grace')).some((item) => item.arxivId === '2612.00009'), 'remove removes');

databases.get().close?.();
rmSync(DIR, { recursive: true, force: true });

// --- Preferences --------------------------------------------------------------------
check(parsePaperPreferences(null).categories.join(',') === 'cs.AI,cs.CL,cs.LG', 'default categories');
check(parsePaperPreferences('{"interests":"Rust","categories":["cs.PL","bad one!"]}').categories.join(',') === 'cs.PL', 'stored preferences are validated');
check(parsePaperPreferences('not json').interests.length > 0, 'corrupt storage falls back');
check(toggleCategory({ interests: '', categories: ['cs.PL'] }, 'cs.PL').categories.join(',') === 'cs.PL', 'the last category cannot be turned off');

if (failures.length > 0) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall passed');
