/**
 * A paper's narrated deck and its plain-English figure notes.
 *
 * The model's answer is checked the way the brief's is: section ids against
 * the outline, figure ids against the figures the page has, and anything the
 * voice would read aloud stripped of citation markers.
 */
import type { ContentAnalyzer } from '../src/server/application/ports/contentAnalyzer';
import type { PaperSource } from '../src/server/application/ports/paperSource';
import { PaperSlidesUseCase } from '../src/server/application/usecases/paperSlides';
import { deckFrom } from '../src/server/domain/paperSlides';
import { EMPTY_PAPER_DECKS, PAPER_DECKS_LIMIT, parsePaperDecks, withDeck } from '../src/client/domain/paperDecks';
import { briefToMarkdown, type PaperBrief, type PaperFigure } from '../src/shared/domain/paperBrief';
import { deckScript, slideAt, type PaperDeck } from '../src/shared/domain/paperSlides';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const figure = (id: string, kind: PaperFigure['kind'] = 'figure'): PaperFigure => ({
  id,
  kind,
  label: kind === 'table' ? 'Table 1' : 'Figure 1',
  caption: 'Caption.',
  sectionId: 'S3',
  url: `https://arxiv.org/html/2512.00001v2#${id}`,
  images: kind === 'figure' ? ['https://arxiv.org/html/2512.00001v2/x1.png'] : [],
  rows: kind === 'table' ? [['Model', 'Acc'], ['Ours', '90']] : [],
  lines: [],
});

const FIGURES = [figure('S3.F1'), figure('S4.T1', 'table')];
const MERMAID = 'flowchart LR\n  A["Prompt"] --> B["Model"]';

// --- What the model returned, kept to what can be shown and checked -----------
{
  const deck = deckFrom(
    {
      slides: [
        { title: 'The problem', points: ['Long context is costly [S1]', ''], narration: 'Recursive models [S1] read long prompts.', sectionIds: ['S1', 'S9'], figureId: '', diagramTitle: '', diagramMermaid: '' },
        { title: 'How it works', points: ['Calls itself'], narration: 'It calls itself.', sectionIds: ['S3'], figureId: 'S3.F1', diagramTitle: 'Flow', diagramMermaid: MERMAID },
        { title: 'Again', points: [], narration: 'The same figure.', sectionIds: [], figureId: 'S3.F1', diagramTitle: 'Flow', diagramMermaid: MERMAID },
        { title: 'Made up', points: [], narration: 'A figure that is not there.', sectionIds: [], figureId: 'S9.F9', diagramTitle: '', diagramMermaid: 'not a flowchart' },
        { title: '', points: [], narration: 'No title.', sectionIds: [], figureId: '', diagramTitle: '', diagramMermaid: '' },
        { title: 'Silent', points: [], narration: '  ', sectionIds: [], figureId: '', diagramTitle: '', diagramMermaid: '' },
      ],
      figureNotes: [
        { figureId: 'S3.F1', note: 'Accuracy holds as prompts grow [S3].' },
        { figureId: 'S9.F9', note: 'Not a figure of this paper.' },
        { figureId: 'S4.T1', note: '' },
      ],
    },
    FIGURES,
    new Set(['S1', 'S3']),
  );

  check(deck.slides.length === 4, `cards with no title or no narration are dropped (${deck.slides.length})`);
  const [problem, method, again, madeUp] = deck.slides;
  check(JSON.stringify(problem.sectionIds) === '["S1"]', 'section ids are kept only when the outline has them');
  check(problem.narration === 'Recursive models read long prompts.', `the voice reads no citation markers (${problem.narration})`);
  check(JSON.stringify(problem.points) === '["Long context is costly"]', 'points lose citations and empties');
  check(method.figure?.id === 'S3.F1' && method.diagram === null, "a card shows the paper's own figure rather than a drawn diagram");
  check(again.figure === null && again.diagram?.mermaid === MERMAID, 'a figure is used once; a later card falls back to its diagram');
  check(madeUp.figure === null && madeUp.diagram === null, 'an unknown figure and a broken diagram are both dropped');
  check(
    JSON.stringify(deck.figureNotes) === JSON.stringify({ 'S3.F1': 'Accuracy holds as prompts grow.' }),
    `figure notes are kept for known figures only (${JSON.stringify(deck.figureNotes)})`,
  );
}

// --- The deck as one script, and following the voice -------------------------
{
  const { script, offsets } = deckScript({ slides: [{ narration: 'One two.' }, { narration: ' Three. ' }, { narration: 'Four.' }] as PaperDeck['slides'] });
  check(script === 'One two.\n\nThree.\n\nFour.' && JSON.stringify(offsets) === '[0,10,18]', `cards join into one script with their offsets (${JSON.stringify(offsets)})`);
  check(slideAt(offsets, script.length, 0) === 0, 'the start is the first card');
  check(slideAt(offsets, script.length, 11 / script.length) === 1, 'partway through is the card being read');
  check(slideAt(offsets, script.length, 1) === 2, 'the end is the last card');
}

// --- Kept between visits -----------------------------------------------------
{
  const made: PaperDeck = {
    slides: [
      {
        title: 'T',
        points: ['p'],
        narration: 'n',
        sectionIds: ['S1'],
        figure: { ...figure('S3.F1'), images: ['https://arxiv.org/html/x.png', 'https://evil.example/x.png'] },
        diagram: null,
      },
    ],
    figureNotes: { 'S3.F1': 'note', bad: 3 as unknown as string },
    madeAt: '2026-12-09T00:00:00Z',
  };
  const stored = parsePaperDecks(JSON.parse(JSON.stringify(withDeck(EMPTY_PAPER_DECKS, '2512.00001v2', made))));
  const deck = stored.byPaper['2512.00001v2'];
  check(deck?.slides.length === 1 && deck.slides[0].figure?.images.length === 1, 'a stored deck reads back, with images only from arXiv');
  check(JSON.stringify(deck?.figureNotes) === '{"S3.F1":"note"}', 'malformed notes are dropped');
  check(
    parsePaperDecks({ byPaper: { a: { slides: [{ title: 1 }], madeAt: 'x' }, b: 'junk' } }).byPaper.a === undefined,
    'a deck with no readable card is dropped, not thrown',
  );
  const evil = parsePaperDecks({ byPaper: { a: { ...made, slides: [{ ...made.slides[0], figure: { ...made.slides[0].figure, url: 'javascript:alert(1)' } }] } } });
  check(evil.byPaper.a?.slides[0].figure === null, 'a stored figure linking off arXiv is dropped');

  let many = EMPTY_PAPER_DECKS;
  for (let index = 0; index < PAPER_DECKS_LIMIT + 5; index++) {
    many = withDeck(many, `p${index}`, { ...made, madeAt: `2026-12-09T00:00:${String(index).padStart(2, '0')}Z` });
  }
  check(Object.keys(many.byPaper).length === PAPER_DECKS_LIMIT && !many.byPaper.p0, 'only the most recent decks are kept');
}

// --- Made from the paper -----------------------------------------------------
{
  const HTML = `<html><body><article class="ltx_document">
<h1 class="ltx_title ltx_title_document">Recursive Models</h1>
<section id="S1" class="ltx_section"><h2 class="ltx_title"><span class="ltx_tag">1 </span>Introduction</h2><p class="ltx_p">Long prompts are costly to read in full.</p></section>
<section id="S3" class="ltx_section"><h2 class="ltx_title"><span class="ltx_tag">3 </span>Method</h2><p class="ltx_p">The model calls itself on parts of the prompt.</p>
<figure id="S3.F1" class="ltx_figure"><img src="2512.00001v2/x1.png"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 1: </span>Accuracy against length.</figcaption></figure></section>
</article></body></html>`;
  const source: PaperSource = {
    record: async () => null,
    html: async () => ({ html: HTML, version: 2, url: 'https://arxiv.org/html/2512.00001v2' }),
    pdf: async () => 'UERG',
  };
  const asked: string[] = [];
  const answer = JSON.stringify({
    slides: [
      { title: 'Problem', points: ['Costly'], narration: 'Recursive Models looks at long prompts.', sectionIds: ['S1'], figureId: '', diagramTitle: '', diagramMermaid: '' },
      { title: 'Method', points: ['Recursion'], narration: 'It recurses.', sectionIds: ['S3'], figureId: 'S3.F1', diagramTitle: '', diagramMermaid: '' },
    ],
    figureNotes: [{ figureId: 'S3.F1', note: 'Accuracy stays high as prompts grow.' }],
  });
  const analyzer: ContentAnalyzer = {
    analyze: async ({ prompt, attachments }) => {
      asked.push(`${prompt.userPrompt}${attachments ? ' [pdf]' : ''}`);
      return { text: answer, sources: [] };
    },
  };
  const logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const useCase = new PaperSlidesUseCase(source, analyzer, logger as never, () => new Date('2026-12-09T05:00:00Z'));

  const deck = await useCase.execute({ paper: '2512.00001' });
  check(deck.slides.length === 2 && deck.madeAt === '2026-12-09T05:00:00.000Z', 'a deck is made from the paper');
  check(asked[0].includes('[S3] 3 Method') && asked[0].includes('S3.F1 (Figure 1): Accuracy against length.'), 'the model sees the sectioned text and the list of figures');
  check(
    deck.slides[1].figure?.images[0] === 'https://arxiv.org/html/2512.00001v2/x1.png',
    `a card's figure carries its image on arXiv (${deck.slides[1].figure?.images[0]})`,
  );
  check(deck.slides[1].figure?.url === 'https://arxiv.org/html/2512.00001v2#S3.F1', "a card's figure links to the version served");

  const fromPdf = await new PaperSlidesUseCase({ ...source, html: async () => null }, analyzer, logger as never).execute({ paper: '2512.00001v2' });
  check(asked[1].endsWith('[pdf]') && asked[1].includes('leave every "figureId" empty'), 'without HTML the PDF is attached and no figures are offered');
  check(fromPdf.slides.every((slide) => slide.sectionIds.length === 0 && slide.figure === null), 'a PDF deck cites no sections and shows no figures');

  let refused = '';
  try {
    await new PaperSlidesUseCase(source, { analyze: async () => ({ text: '{"slides":[],"figureNotes":[]}', sources: [] }) }, logger as never).execute({ paper: '2512.00001' });
  } catch (error) {
    refused = (error as Error).message;
  }
  check(/too few slides/.test(refused), 'an empty deck is an error, not an empty section');

  let invalid = '';
  try {
    await useCase.execute({ paper: 'not a paper' });
  } catch (error) {
    invalid = (error as Error).message;
  }
  check(/arXiv paper id/.test(invalid), 'a bad id is refused before any call');
}

// --- In the brief's Markdown -------------------------------------------------
{
  const brief = {
    paper: { arxivId: '2512.00001', version: 2, title: 'T', authors: [], published: null, abstract: '', primaryCategory: null, absUrl: 'a', pdfUrl: 'p', htmlUrl: null, codeUrl: null },
    sections: [{ id: 'S3', number: '3', title: 'Method', url: 'https://arxiv.org/html/2512.00001v2#S3', level: 1 }],
    tldr: 't',
    summary: 's',
    sectionNotes: [],
    lessons: [],
    practical: [],
    limitations: [],
    openQuestions: [],
    keyTerms: [],
    readFrom: 'html',
    droppedCitations: 0,
    generatedAt: '',
  } as unknown as PaperBrief;
  const markdown = briefToMarkdown(brief, [FIGURES[0]], {
    slides: [{ title: 'Method', points: ['Recursion'], narration: 'It recurses.', sectionIds: ['S3'], figure: null, diagram: null }],
    figureNotes: { 'S3.F1': 'Accuracy holds.' },
  });
  check(markdown.includes('*In plain English:* Accuracy holds.'), 'figure notes are in the Markdown');
  check(markdown.includes('## Slides') && markdown.includes('### 1. Method ([3](https://arxiv.org/html/2512.00001v2#S3))') && markdown.includes('> It recurses.'), 'so are the slides, with their narration');
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
