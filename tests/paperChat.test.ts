/**
 * Asking questions of a paper.
 *
 * The answer is grounded in the paper's text, cites it by section, may carry
 * a diagram, and is checked the same way the brief is: citations to sections
 * that do not exist are removed before the reader sees them.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { GeminiContentAnalyzer } from '../src/server/adapters/outbound/gemini/geminiContentAnalyzer';
import type { GeminiClientProvider } from '../src/server/adapters/outbound/gemini/geminiClient';
import type { AnalysisRequest, AnalysisResult, ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import type { Logger } from '../src/server/application/ports/logger';
import type { PaperHtml, PaperSource } from '../src/server/application/ports/paperSource';
import { AskPaperUseCase } from '../src/server/application/usecases/askPaper';
import { CachingPaperSource } from '../src/server/application/cachingPaperSource';
import type { ArxivRecord } from '../src/server/domain/arxivAtom';
import { diagramFrom, paperChatPrompt } from '../src/server/domain/paperChat';
import { EMPTY_PAPER_CHATS, PAPER_CHATS_LIMIT, chatFor, parsePaperChats, withChat } from '../src/client/domain/paperChats';
import { chatAnswerScript, keepKnownCitations, splitCitations, type PaperChatTurn } from '../src/shared/domain/paperChat';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};
const rejects = async (run: () => Promise<unknown>, pattern: RegExp): Promise<boolean> => {
  try {
    await run();
    return false;
  } catch (error) {
    return pattern.test((error as Error).message);
  }
};
const silent: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(path.join(HERE, 'fixtures', 'arxivPaper.html'), 'utf8');

// --- Citations and the spoken answer ----------------------------------------------
check(
  JSON.stringify(splitCitations('Works [S2.SS1], and more [S3, A1].')) ===
    JSON.stringify([{ text: 'Works ' }, { sectionIds: ['S2.SS1'] }, { text: ', and more ' }, { sectionIds: ['S3', 'A1'] }, { text: '.' }]),
  'answers split into text and citations',
);
{
  const { text, dropped } = keepKnownCitations('A [S2]. B [S9]. C [S2, S8].', new Set(['S2']));
  check(text === 'A [S2]. B. C [S2].' && dropped === 2, 'citations to unknown sections are removed');
}
check(keepKnownCitations('See [1] and [Table 2].', new Set()).text === 'See [1] and [Table 2].', 'other brackets are left alone');
{
  const answer = 'Index it [S9]:\n```python\nstate[A1] = 0\n```\nThen `x[S9]` stays.';
  const cleaned = keepKnownCitations(answer, new Set());
  check(
    cleaned.text === 'Index it:\n```python\nstate[A1] = 0\n```\nThen `x[S9]` stays.' && cleaned.dropped === 1,
    `code is left as written (${JSON.stringify(cleaned.text)})`,
  );
}
{
  const turn: PaperChatTurn = {
    role: 'assistant',
    text: 'It retrieves in steps [S2.SS1].\n\n- First, embed\n- Then rank\n\n```python\nprint(1)\n```',
    diagram: { title: 'Pipeline', mermaid: 'flowchart LR\n A --> B' },
    at: 't',
  };
  const script = chatAnswerScript(turn);
  check(!script.includes('[S2') && !script.includes('print(1)'), 'the spoken answer has no citations or code');
  check(script.includes('A code sketch is shown on screen') && script.includes('"Pipeline"'), 'and points to the code and the diagram on screen');
  check(!/^\s*-\s/m.test(script), 'bullets are read as sentences');
}

// --- Diagrams ---------------------------------------------------------------------
check(diagramFrom('Flow', '```mermaid\nflowchart TD\n  A["In"] --> B["Out"]\n```')?.mermaid === 'flowchart TD\n  A["In"] --> B["Out"]', 'fences around a diagram are removed');
check(diagramFrom('Flow', 'sequenceDiagram\n A->>B: hi') === null, 'only flowcharts are accepted');
check(diagramFrom('', '') === null, 'an empty diagram is no diagram');
check(diagramFrom('', 'graph LR\n A-->B')?.title === 'Diagram', 'an untitled diagram gets a title');

// --- The prompt -------------------------------------------------------------------
{
  const prompt = paperChatPrompt({
    title: 'T',
    authors: ['A'],
    abstract: 'Abs',
    sectionedText: '[S1] 1 Intro\nHello',
    history: [{ role: 'user', text: 'Earlier?' }],
    question: 'Why?',
  });
  check(prompt.userPrompt.startsWith('Paper text:'), 'the paper comes first, so questions share a cacheable prefix');
  check(prompt.userPrompt.trim().endsWith('Reader\'s question: Why?'), 'and the question comes last');
  check(prompt.userPrompt.includes('Reader: Earlier?'), 'earlier turns are included');
}

// --- The use case -----------------------------------------------------------------
class FakeSource implements PaperSource {
  htmlRequests = 0;
  pdfRequests = 0;
  constructor(private readonly options: { record?: ArxivRecord | null; html?: PaperHtml | null; pdf?: string | null }) {}
  async record(): Promise<ArxivRecord | null> {
    return this.options.record ?? null;
  }
  async html(): Promise<PaperHtml | null> {
    this.htmlRequests++;
    return this.options.html ?? null;
  }
  async pdf(): Promise<string | null> {
    this.pdfRequests++;
    return this.options.pdf ?? null;
  }
}

class ScriptedAnalyzer implements ContentAnalyzer {
  readonly requests: AnalysisRequest[] = [];
  constructor(private readonly reply: object | string) {}
  async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
    this.requests.push(request);
    return { text: typeof this.reply === 'string' ? this.reply : JSON.stringify(this.reply), sources: [] };
  }
}

const reply = {
  answer: 'They space retrieval over time [S2.SS1], which beats the baseline [S9].',
  diagramTitle: 'Method',
  diagramMermaid: 'flowchart LR\n  A["Query"] --> B["Retrieve"]',
  followUps: ['What baselines?', 'How much compute?', 'Does it scale?', 'A fourth'],
};

{
  const source = new FakeSource({ html: { html: FIXTURE, version: 2 } });
  const analyzer = new ScriptedAnalyzer(reply);
  const deep = new ScriptedAnalyzer(reply);
  const useCase = new AskPaperUseCase(source, analyzer, silent, deep, () => new Date('2026-12-09T00:00:00Z'));

  const answer = await useCase.execute({ paper: '2512.00001v2', question: 'How does it work?', history: [] });
  check(answer.role === 'assistant' && answer.text === 'They space retrieval over time [S2.SS1], which beats the baseline.', 'the answer keeps real citations and drops invented ones');
  check(answer.diagram?.title === 'Method' && answer.diagram.mermaid.startsWith('flowchart LR'), 'the diagram comes back');
  check(answer.followUps?.length === 3, 'at most three follow-ups');
  check(analyzer.requests[0].prompt.userPrompt.includes('[S2.SS1]'), 'the model is shown the section-marked text');

  await useCase.execute({ paper: '2512.00001v2', question: 'And then?', history: [{ role: 'user', text: 'How does it work?' }] });
  check(source.htmlRequests === 1, 'the paper is fetched once per conversation, not per question');

  await useCase.execute({ paper: '2512.00001v2', question: '', action: 'weaknesses', history: [], deep: true });
  check(deep.requests.length === 1 && analyzer.requests.length === 2, '"Think harder" uses the deep analyzer, which is configured at high effort');
  check(deep.requests[0].prompt.userPrompt.includes('weaknesses of this paper'), 'a one-tap action asks its own question');

  const long = Array.from({ length: 30 }, (_, i) => ({ role: 'user' as const, text: `q${i}` }));
  await useCase.execute({ paper: '2512.00001v2', question: 'x', history: long });
  const sent = analyzer.requests.at(-1)!.prompt.userPrompt;
  check(!sent.includes('Reader: q17') && sent.includes('Reader: q18') && sent.includes('Reader: q29'), 'only the newest twelve turns are sent');
}

{
  const source = new FakeSource({ pdf: 'JVBERi0x' });
  const analyzer = new ScriptedAnalyzer(reply);
  const answer = await new AskPaperUseCase(source, analyzer, silent).execute({ paper: '2512.00002', question: 'What?', history: [] });
  check(analyzer.requests[0].attachments?.[0]?.mimeType === 'application/pdf', 'a paper without HTML is attached as a PDF');
  check(!answer.text.includes('['), 'and every citation is removed, since a PDF has no section ids');
}

check(
  await rejects(() => new AskPaperUseCase(new FakeSource({}), new ScriptedAnalyzer(reply), silent).execute({ paper: 'nope', question: 'x', history: [] }), /not an arXiv paper/),
  'a non-paper is refused',
);
check(
  await rejects(() => new AskPaperUseCase(new FakeSource({}), new ScriptedAnalyzer(reply), silent).execute({ paper: '2512.00001', question: ' ', history: [] }), /Ask a question/),
  'an empty question is refused',
);
check(
  await rejects(
    () => new AskPaperUseCase(new FakeSource({ html: { html: FIXTURE, version: 2 } }), new ScriptedAnalyzer({ ...reply, answer: ' ' }), silent).execute({ paper: '2512.00001', question: 'x', history: [] }),
    /empty answer/,
  ),
  'an empty answer is an error, not a blank bubble',
);

// --- Thinking levels in the Gemini adapter ------------------------------------------
{
  const configs: Array<Record<string, unknown>> = [];
  const clients = {
    get: () => ({
      models: {
        generateContent: async ({ config }: { config: Record<string, unknown> }) => {
          configs.push(config);
          if (config.thinkingConfig) throw new Error('{"error":{"code":400,"message":"Thinking level MINIMAL is not supported for this model.","status":"INVALID_ARGUMENT"}}');
          return { text: 'ok', candidates: [{ finishReason: 'STOP' }] };
        },
      },
    }),
  } as unknown as GeminiClientProvider;
  const analyzer = new GeminiContentAnalyzer(clients, silent, ['gemini-3.8-flash'], 'minimal');
  const result = await analyzer.analyze({ prompt: { systemInstruction: '', userPrompt: 'x' } });
  check(result.text === 'ok' && configs.length === 2 && !configs[1].thinkingConfig, 'a rejected thinking level is retried without one');
  await analyzer.analyze({ prompt: { systemInstruction: '', userPrompt: 'y' } });
  check(configs.length === 3 && !configs[2].thinkingConfig, 'and is not sent to that model again');
}
{
  const configs: Array<Record<string, unknown>> = [];
  const clients = {
    get: () => ({ models: { generateContent: async ({ config }: { config: Record<string, unknown> }) => (configs.push(config), { text: 'ok', candidates: [{ finishReason: 'STOP' }] }) } }),
  } as unknown as GeminiClientProvider;
  await new GeminiContentAnalyzer(clients, silent, ['m'], 'low').analyze({ prompt: { systemInstruction: '', userPrompt: 'x' }, thinking: 'high' });
  check((configs[0].thinkingConfig as { thinkingLevel?: string })?.thinkingLevel === 'HIGH', 'a request can ask for more thinking than its job usually gets');
}

// --- Conversations kept between visits -----------------------------------------------
{
  const turn = (text: string): PaperChatTurn => ({ role: 'user', text, at: 't' });
  let chats = withChat(EMPTY_PAPER_CHATS, '1v1', [turn('a')], '2026-01-01');
  chats = withChat(chats, '2v1', [turn('b')], '2026-01-02');
  check(chatFor(chats, '1v1')[0].text === 'a' && chatFor(chats, '2v1')[0].text === 'b', 'each paper keeps its own conversation');
  check(chatFor(withChat(chats, '1v1', [], '2026-01-03'), '1v1').length === 0, 'clearing removes it');
  let many = EMPTY_PAPER_CHATS;
  for (let i = 0; i < PAPER_CHATS_LIMIT + 5; i++) many = withChat(many, `p${i}`, [turn('x')], `2026-01-01T00:00:${String(i).padStart(2, '0')}`);
  check(Object.keys(many.byPaper).length === PAPER_CHATS_LIMIT && !many.byPaper.p0 && !!many.byPaper[`p${PAPER_CHATS_LIMIT + 4}`], 'the oldest conversations are dropped past the limit');
  check(Object.keys(parsePaperChats({ byPaper: { x: { turns: [{ role: 'bot', text: 1 }], updatedAt: 'y' } } }).byPaper).length === 0, 'malformed stored turns are dropped');
}

// --- One fetch serves the brief and every question -------------------------
{
  let calls = 0;
  let failNext = true;
  const counting: PaperSource = {
    record: async () => null,
    html: async () => {
      calls++;
      if (failNext) {
        failNext = false;
        throw new Error('arXiv is down');
      }
      return { html: FIXTURE, version: 2 };
    },
    pdf: async () => 'pdf',
  };
  let clock = 0;
  const cached = new CachingPaperSource(counting, { papers: 2, pdfs: 1, ttlMs: 1_000 }, () => clock);
  const id = { id: '2512.00001', version: 2 };
  check(await rejects(() => cached.html(id), /arXiv is down/), 'a failure reaches the caller');
  await Promise.all([cached.html(id), cached.html(id)]);
  check(calls === 2, `a failure is not remembered, and concurrent asks share one fetch (${calls} fetches)`);
  clock = 1_500;
  await cached.html(id);
  check(calls === 3, 'an entry past its time is fetched again');
  await cached.html({ id: '2512.00002', version: 1 });
  await cached.html({ id: '2512.00003', version: 1 });
  await cached.html(id);
  check(calls === 6, 'the least recently used paper is dropped past the limit');
}

console.log(failures.length === 0 ? '\nall passed' : `\n${failures.length} failed`);
if (failures.length > 0) process.exit(1);
