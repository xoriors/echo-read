/**
 * Paper briefs: from an arXiv link to a layered brief whose links are real.
 *
 * The fixture mirrors the markup arXiv's LaTeXML renderer produces (checked
 * against arxiv.org/html/2512.24601v3), so the parser is tested against the
 * shape it will meet, without shipping anyone's paper in the repository.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { arxivLinks, parseArxivId } from '../src/shared/domain/arxiv';
import { authorLine, briefToMarkdown, briefingScript } from '../src/shared/domain/paperBrief';
import { parseArxivAtom } from '../src/server/domain/arxivAtom';
import { parseArxivHtml } from '../src/server/domain/arxivHtml';
import type { RawPaperBrief } from '../src/server/domain/paperBriefSchema';
import { BriefPaperUseCase, MAX_SECTION_CHARACTERS, sectionedText } from '../src/server/application/usecases/briefPaper';
import type { AnalysisRequest, AnalysisResult, ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import type { Logger } from '../src/server/application/ports/logger';
import type { PaperHtml, PaperSource } from '../src/server/application/ports/paperSource';
import type { ArxivId } from '../src/shared/domain/arxiv';
import type { ArxivRecord } from '../src/server/domain/arxivAtom';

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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = readFileSync(path.join(HERE, 'fixtures', 'arxivPaper.html'), 'utf8');
const silent: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

// --- Reading an id out of whatever was pasted ---------------------------------
const ids: Array<[string, string | null, number | null]> = [
  ['https://arxiv.org/abs/2512.24601', '2512.24601', null],
  ['https://arxiv.org/abs/2512.24601v3', '2512.24601', 3],
  ['arxiv.org/pdf/2512.24601v2.pdf', '2512.24601', 2],
  ['https://arxiv.org/pdf/2512.24601', '2512.24601', null],
  ['https://arxiv.org/html/2512.24601v3#S2', '2512.24601', 3],
  ['https://www.alphaxiv.org/abs/2512.24601', '2512.24601', null],
  ['https://huggingface.co/papers/2512.24601', '2512.24601', null],
  ['2512.24601', '2512.24601', null],
  ['arXiv:2512.24601v1', '2512.24601', 1],
  ['  2401.1234  ', '2401.1234', null],
  ['https://arxiv.org/abs/hep-th/9901001v2', 'hep-th/9901001', 2],
  ['math.GT/0309136', 'math.GT/0309136', null],
];
for (const [input, id, version] of ids) {
  const parsed = parseArxivId(input);
  check(parsed?.id === id && parsed?.version === version, `reads ${JSON.stringify(input)} as ${id}${version ? `v${version}` : ''}`);
}
for (const input of ['https://arxiv.org/abs/%E0%A4%A', '', 'hello', 'https://example.com/abs/2512.24601', 'https://arxiv.org/list/cs.CL/new', '12512.24601', 'https://huggingface.co/papers']) {
  check(parseArxivId(input) === null, `rejects ${JSON.stringify(input)}`);
}
check(
  arxivLinks.section({ id: '2512.24601', version: 3 }, 'S3.SS2') === 'https://arxiv.org/html/2512.24601v3#S3.SS2',
  'section links are pinned to the version that was read',
);

// --- The HTML rendering --------------------------------------------------------
const parsed = parseArxivHtml(FIXTURE);
check(parsed.title === 'Spaced Retrieval for Language Models', 'reads the title through inline markup');
check(parsed.authors.join('|') === 'Ada Lovelace|Alan Turing|Grace Hopper', `reads the authors without affiliations (${parsed.authors.join('|')})`);
check(parsed.abstract.includes('12% on k=4 benchmarks'), 'maths in the abstract keeps its LaTeX, entities are decoded');
check(parsed.abstract.includes('A nested div keeps the abstract whole.'), 'the abstract survives nested elements');
check(parsed.codeUrl === 'https://github.com/example/spaced-retrieval', 'finds the paper’s own repository, not one it cites');
check(
  parsed.sections.map((s) => s.id).join(',') === 'S1,S2,S2.SS1,S3,A1',
  `outline in order, bibliography skipped, script decoys ignored (${parsed.sections.map((s) => s.id).join(',')})`,
);
const method = parsed.sections.find((s) => s.id === 'S2')!;
const setup = parsed.sections.find((s) => s.id === 'S2.SS1')!;
check(method.number === '2' && method.title === 'Method' && method.level === 1, 'section number and title are split');
check(setup.number === '2.1' && setup.level === 2, 'subsections are level 2');
check(method.text.includes('t_{n+1}=2t_{n}') && !method.text.includes('We train for 3 epochs'), 'a section’s text stops where its subsection starts');
check(setup.text.includes('Table 1: Hyperparameters.') && setup.text.includes('lr | 0.001'), `tables keep their caption and their cells, as rows (${JSON.stringify(setup.text)})`);
check(!parsed.sections.some((s) => s.text.includes('Ebbinghaus')), 'references are not read as text');
check(parsed.sections.find((s) => s.id === 'A1')!.number === 'Appendix A', 'appendices keep their label');
check(!parsed.sections.at(-1)!.text.includes('Report an issue'), 'the page footer is not part of the last appendix');

const text = sectionedText(parsed.sections);
check(text.startsWith('[S1] 1 Introduction\n'), 'the model sees each section under the id it must cite');
const huge = sectionedText([{ id: 'S1', number: '1', title: 'Long', level: 1, text: 'x'.repeat(MAX_SECTION_CHARACTERS + 500) }]);
check(huge.includes('clipped') && huge.length < MAX_SECTION_CHARACTERS + 200, 'an oversized section is clipped, and says so');

// --- The API record -------------------------------------------------------------
const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
<entry><id>http://arxiv.org/abs/2512.24601v3</id><published>2025-12-31T18:00:00Z</published>
<title>Spaced Retrieval for
  Language Models</title><summary>  We study retrieval &amp; spacing. </summary>
<author><name>Ada Lovelace</name></author><author><name>Alan Turing</name><arxiv:affiliation>X</arxiv:affiliation></author>
<arxiv:primary_category term="cs.CL" scheme="http://arxiv.org/schemas/atom"/></entry></feed>`;
const record = parseArxivAtom(ATOM);
check(record?.title === 'Spaced Retrieval for Language Models', 'the API title is unwrapped');
check(record?.authors.join('|') === 'Ada Lovelace|Alan Turing', 'API authors');
check(record?.latestVersion === 3 && record?.primaryCategory === 'cs.CL', 'latest version and category');
check(record?.abstract === 'We study retrieval & spacing.', 'abstract is decoded and trimmed');
check(parseArxivAtom('<feed></feed>') === null, 'an empty feed is no paper');
check(
  parseArxivAtom('<feed><entry><id>http://arxiv.org/api/errors#incorrect_id_format</id><title>Error</title></entry></feed>') === null,
  'an error entry is no paper',
);

// --- The use case ----------------------------------------------------------------
class FakeSource implements PaperSource {
  pdfRequests = 0;
  constructor(
    private readonly options: { record?: ArxivRecord | null; html?: PaperHtml | null; pdf?: string | null; recordThrows?: boolean },
  ) {}
  async record(): Promise<ArxivRecord | null> {
    if (this.options.recordThrows) throw new Error('API down');
    return this.options.record ?? null;
  }
  async html(): Promise<PaperHtml | null> {
    return this.options.html ?? null;
  }
  async pdf(_: ArxivId): Promise<string | null> {
    this.pdfRequests++;
    return this.options.pdf ?? null;
  }
}

class ScriptedAnalyzer implements ContentAnalyzer {
  readonly requests: AnalysisRequest[] = [];
  constructor(private readonly reply: string, private readonly incomplete = false) {}
  async analyze(request: AnalysisRequest): Promise<AnalysisResult> {
    this.requests.push(request);
    return { text: this.reply, sources: [], incomplete: this.incomplete };
  }
}

const reply: RawPaperBrief = {
  tldr: '  Spacing retrieval beats massing it by 12 points. ',
  summary: 'The paper doubles review intervals and wins on four benchmarks.',
  sectionNotes: [
    { sectionId: 'S2', heading: 'Method', points: ['Intervals double.'] },
    { sectionId: 'S9', heading: 'Results', points: ['Wins by 12 points.'] },
    { sectionId: 'S7', heading: 'Made up', points: ['Nothing here.'] },
    { sectionId: 'S1', heading: 'Introduction', points: [] },
  ],
  lessons: [{ text: 'Spacing generalises.', sectionIds: ['S3', 'S42', 'S3'] }],
  practical: [{ text: 'Double your intervals.', sectionIds: ['S2.SS1'] }],
  limitations: [{ text: 'Not stated by the authors: one model size only.', sectionIds: [] }, { text: '  ', sectionIds: [] }],
  openQuestions: [{ text: 'Does it hold at scale?', sectionIds: ['A1'] }],
  keyTerms: [
    { term: 'Spacing', definition: 'Review spread over time.', sectionId: 'S2' },
    { term: 'Massing', definition: 'Review all at once.', sectionId: 'nope' },
  ],
};

const fixed = (): Date => new Date('2026-12-09T00:00:00Z');
{
  const source = new FakeSource({ record, html: { html: FIXTURE, version: 3 } });
  const analyzer = new ScriptedAnalyzer(JSON.stringify(reply));
  const brief = await new BriefPaperUseCase(source, analyzer, silent, fixed).execute({ input: 'https://huggingface.co/papers/2512.24601' });

  check(brief.readFrom === 'html' && source.pdfRequests === 0, 'a paper with HTML is never fetched as PDF');
  check(brief.paper.version === 3 && brief.paper.htmlUrl === 'https://arxiv.org/html/2512.24601v3', 'the version arXiv served is the one linked');
  check(brief.paper.title === 'Spaced Retrieval for Language Models' && brief.paper.primaryCategory === 'cs.CL', 'metadata comes from the API record');
  check(brief.paper.codeUrl === 'https://github.com/example/spaced-retrieval', 'and the code link from the paper');
  check(brief.sections.length === 5 && brief.sections[0].url.endsWith('#S1'), 'the outline is sent with links');
  check(brief.tldr === 'Spacing retrieval beats massing it by 12 points.', 'text is trimmed');

  const prompt = analyzer.requests[0];
  check(!!prompt.responseSchema, 'the brief is asked for as JSON against a schema');
  check(prompt.prompt.userPrompt.includes('[S2.SS1] 2.1 Training setup'), 'the prompt carries the section markers');
  check(!prompt.attachments?.length, 'and no PDF');

  check(brief.lessons[0].sectionIds.join(',') === 'S3', 'invented ids are dropped and duplicates collapsed');
  check(brief.openQuestions[0].sectionIds.join(',') === 'A1', 'appendix ids are real ids');
  check(brief.limitations.length === 1, 'blank points are dropped');
  const notes = brief.sectionNotes.map((n) => `${n.sectionId}:${n.heading}`).join('|');
  check(notes === 'S2:Method|S3:Results|:Made up', `an invented note id is repaired from its heading when it matches, else unlinked (${notes})`);
  check(brief.keyTerms[0].sectionId === 'S2' && brief.keyTerms[1].sectionId === null, 'key terms keep only real sections');
  check(brief.droppedCitations === 3, `dropped citations are counted (${brief.droppedCitations})`);
  check(brief.generatedAt === '2026-12-09T00:00:00.000Z', 'stamped with when it was made');

  const script = briefingScript(brief, 'briefing');
  check(script.startsWith('Spaced Retrieval for Language Models. By Ada Lovelace and Alan Turing.'), 'the briefing opens with title and authors');
  check(script.includes('Lessons learned.') && script.includes('Open questions.'), 'and reads the takeaways under spoken headings');
  check(!script.includes('S3') && !script.includes('§'), 'citations are not read aloud');
  check(briefingScript(brief, 'sections').startsWith('Section 2: Method.'), 'section notes are introduced as a listener would hear them');
  check(briefingScript(brief, 'sections').includes('Made up.'), 'an unlinked note still has its heading');

  const markdown = briefToMarkdown(brief);
  check(markdown.includes('### [§2 Method](https://arxiv.org/html/2512.24601v3#S2)'), 'Markdown links section headings to the paper');
  check(markdown.includes('Spacing generalises. ([3](https://arxiv.org/html/2512.24601v3#S3))'), 'and takeaways to their sections');
  check(markdown.includes('[Code](https://github.com/example/spaced-retrieval)'), 'and lists the code');
}

{
  const source = new FakeSource({ recordThrows: true, html: { html: FIXTURE, version: 2 } });
  const brief = await new BriefPaperUseCase(source, new ScriptedAnalyzer(JSON.stringify(reply)), silent).execute({ input: '2512.24601' });
  check(brief.paper.title === 'Spaced Retrieval for Language Models' && brief.paper.authors.length === 3, 'an API outage falls back to metadata from the HTML');
  check(brief.paper.version === 2, 'with the version the HTML came from');
}

{
  const source = new FakeSource({ record, html: null, pdf: 'JVBERi0x' });
  const analyzer = new ScriptedAnalyzer(JSON.stringify(reply));
  const brief = await new BriefPaperUseCase(source, analyzer, silent).execute({ input: 'arxiv.org/abs/2512.24601' });
  check(brief.readFrom === 'pdf' && source.pdfRequests === 1, 'no HTML rendering falls back to the PDF');
  check(analyzer.requests[0].attachments?.[0].mimeType === 'application/pdf', 'which is attached for the model');
  check(analyzer.requests[0].prompt.userPrompt.includes('leave every'), 'and the model is told there are no ids to cite');
  check(brief.sections.length === 0 && brief.lessons[0].sectionIds.length === 0, 'with nothing to link, nothing is linked');
  check(brief.paper.htmlUrl === null && brief.paper.version === 3, 'no HTML link, and the latest version from the record');
}

check(
  await rejects(() => new BriefPaperUseCase(new FakeSource({}), new ScriptedAnalyzer('{}'), silent).execute({ input: 'https://example.com' }), /does not look like an arXiv paper/),
  'a non-paper link is a validation error',
);
check(
  await rejects(() => new BriefPaperUseCase(new FakeSource({}), new ScriptedAnalyzer('{}'), silent).execute({ input: '2512.99999' }), /arXiv has no paper 2512\.99999/),
  'an id arXiv never issued says so',
);
check(
  await rejects(
    () => new BriefPaperUseCase(new FakeSource({ record, html: { html: FIXTURE, version: 3 } }), new ScriptedAnalyzer('{"tldr":', true), silent).execute({ input: '2512.24601' }),
    /stopped before finishing/,
  ),
  'a cut-off reply is an error, not half a brief',
);
check(
  await rejects(
    () => new BriefPaperUseCase(new FakeSource({ record, html: { html: FIXTURE, version: 3 } }), new ScriptedAnalyzer('not json'), silent).execute({ input: '2512.24601' }),
    /could not be read/,
  ),
  'unparseable JSON is an error',
);
check(
  await rejects(
    () => new BriefPaperUseCase(new FakeSource({ record, html: { html: FIXTURE, version: 3 } }), new ScriptedAnalyzer(JSON.stringify({ ...reply, tldr: ' ' })), silent).execute({ input: '2512.24601' }),
    /empty brief/,
  ),
  'a brief without a TL;DR is an error',
);

// Reviewer findings: HTML fetch failing falls through to the PDF, and an
// older pinned version does not take the latest version's metadata.
{
  class FlakyHtml extends FakeSource {
    async html(): Promise<PaperHtml | null> {
      throw new Error('arXiv HTML timed out');
    }
  }
  const source = new FlakyHtml({ record, pdf: 'JVBERi0x' });
  const brief = await new BriefPaperUseCase(source, new ScriptedAnalyzer(JSON.stringify(reply)), silent).execute({ input: '2512.24601' });
  check(brief.readFrom === 'pdf' && source.pdfRequests === 1, 'an HTML fetch that fails falls back to the PDF');
}
{
  const latest = { ...record!, title: 'Renamed In v3', latestVersion: 3 };
  const brief = await new BriefPaperUseCase(
    new FakeSource({ record: latest, html: { html: FIXTURE, version: 1 } }),
    new ScriptedAnalyzer(JSON.stringify(reply)),
    silent,
  ).execute({ input: 'arxiv.org/abs/2512.24601v1' });
  check(brief.paper.version === 1 && brief.paper.title === 'Spaced Retrieval for Language Models', 'a pinned older version keeps its own title, not the latest version’s');
}
{
  const latest = { ...record!, title: 'Renamed In v3', abstract: 'Newer abstract.', latestVersion: 3 };
  const brief = await new BriefPaperUseCase(
    new FakeSource({ record: latest, pdf: 'JVBERi0x' }),
    new ScriptedAnalyzer(JSON.stringify(reply)),
    silent,
  ).execute({ input: 'arxiv.org/abs/2512.24601v1' });
  check(
    brief.readFrom === 'pdf' && brief.paper.title === 'arXiv:2512.24601v1' && brief.paper.abstract === '' && brief.paper.authors.length === 0,
    'a pinned older version read from the PDF never borrows the latest version’s title, authors or abstract',
  );
}
{
  const unknown = { ...record!, latestVersion: null };
  const brief = await new BriefPaperUseCase(
    new FakeSource({ record: unknown, pdf: 'JVBERi0x' }),
    new ScriptedAnalyzer(JSON.stringify(reply)),
    silent,
  ).execute({ input: 'arxiv.org/abs/2512.24601v2' });
  check(brief.paper.title === 'arXiv:2512.24601v2', 'a pinned version is not matched to a record whose latest version is unknown');
}
{
  const { readCapped } = await import('../src/server/adapters/outbound/arxiv/arxivPaperSource');
  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(1024));
    },
  });
  const capped = await readCapped(new Response(endless), 10_000).then(() => 'read', (error: Error) => error.message);
  check(/too large/.test(capped) && pulled < 20, `an oversized PDF is refused while streaming (${pulled} chunks read)`);
  const small = await readCapped(new Response(new Uint8Array([1, 2, 3])), 10_000);
  check(small.length === 3, 'a PDF under the limit is read whole');
}

check(authorLine(['A', 'B', 'C', 'D']) === 'A et al.', 'long author lists are shortened for the ear');

if (failures.length > 0) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall passed');
