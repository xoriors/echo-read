/**
 * A paper's figures, tables and algorithms, collected from arXiv's HTML.
 *
 * The markup below follows what LaTeXML writes today, checked against real
 * papers: captioned figures with nested panels, an uncaptioned wrapper around
 * two captioned algorithms, tables with header rows, images as `<img>` or as
 * an SVG `<object>`, and older renderings whose images sit beside the page.
 */
import type { PaperSource } from '../src/server/application/ports/paperSource';
import { CachingPaperSource } from '../src/server/application/cachingPaperSource';
import { PaperFiguresUseCase, toPaperFigure } from '../src/server/application/usecases/paperFigures';
import { parseArxivFigures, prettyTex } from '../src/server/domain/arxivHtml';
import { arxivLinks } from '../src/shared/domain/arxiv';
import { briefToMarkdown, type PaperBrief } from '../src/shared/domain/paperBrief';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const HTML = `<html><body><article class="ltx_document">
<section id="S1" class="ltx_section"><h2 class="ltx_title"><span class="ltx_tag">1 </span>Introduction</h2>
<figure id="S1.F1" class="ltx_figure"><object type="image/svg+xml" data="2512.24601v3/scaling_plot.svg" width="452" height="124"></object>
<figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure"><span class="ltx_text">Figure 1</span>: </span><span class="ltx_text">Scaling from <math alttext="2^{13}" class="ltx_Math"><mn>2</mn></math> to <math alttext="2^{20}"></math> tokens &amp; beyond.</span></figcaption></figure>
</section>
<section id="S2" class="ltx_section"><h2 class="ltx_title"><span class="ltx_tag">2 </span>Method</h2>
<figure id="S2.tab1" class="ltx_table">
<figure id="algorithm1" class="ltx_float ltx_algorithm ltx_figure_panel"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_float"><span class="ltx_text">Algorithm&nbsp;1</span> </span>A recursive model around <math alttext="\\mathcal{M}"></math>.</figcaption>
<div class="ltx_listing"><div class="ltx_listingline"><span>Input: prompt <math alttext="P"></math></span></div>
<div class="ltx_listingline"><span>state <math alttext="\\leftarrow"></math> InitREPL(P)</span></div></div></figure>
<figure id="algorithm2" class="ltx_float ltx_algorithm ltx_figure_panel"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_float">Algorithm 2 </span>A worse scaffold.</figcaption>
<div class="ltx_listing"><div class="ltx_listingline">actions <math alttext="\\leftarrow\\{Finish,\\,Exec\\}"></math></div></div></figure>
</figure>
<section id="S2.SS1" class="ltx_subsection"><h3 class="ltx_title"><span class="ltx_tag">2.1 </span>Panels</h3>
<figure id="S2.F2" class="ltx_figure">
<figure id="S2.F2.sf1" class="ltx_figure ltx_figure_panel"><img src="2512.24601v3/figures/a.png"><figcaption class="ltx_caption"><span class="ltx_tag">(a) </span>Left.</figcaption></figure>
<figure id="S2.F2.sf2" class="ltx_figure ltx_figure_panel"><img src="2512.24601v3/figures/b.png"><figcaption class="ltx_caption"><span class="ltx_tag">(b) </span>Right.</figcaption></figure>
<figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 2: </span>Two panels.</figcaption></figure>
</section></section>
<section id="S3" class="ltx_section"><h2 class="ltx_title"><span class="ltx_tag">3 </span>Results</h2>
<figure id="S3.T1" class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table"><span>Table 1</span>: </span>Scores <math alttext="\\pm"></math> std.</figcaption>
<table class="ltx_tabular"><tbody><tr><th>Model</th><th>Score</th></tr><tr><td>RLM</td><td>91.2 <math alttext="\\pm"></math> 0.3</td></tr><tr><td></td><td></td></tr></tbody></table></figure>
<figure id="S3.F3" class="ltx_figure"><img src="https://evil.example/track.png"><img src="javascript:alert(1)"><img src="x3.png"><figcaption class="ltx_caption">Figure 3: Plain-text label.</figcaption></figure>
<figure id="S3.T2" class="ltx_table"><figcaption class="ltx_caption">Tab. 2: Labelled oddly, still a table.</figcaption><table><tr><td>a</td></tr></table></figure>
</section>
<section id="bib" class="ltx_bibliography"><figure id="bib.F9" class="ltx_figure"><figcaption>Not a figure of the paper</figcaption></figure></section>
</article>
<figure id="footer.F1"><figcaption>Figure 99: page chrome</figcaption></figure>
</body></html>`;

const parsed = parseArxivFigures(HTML);
const byId = new Map(parsed.map((figure) => [figure.id, figure]));

check(
  parsed.map((figure) => figure.id).join(' ') === 'S1.F1 algorithm1 algorithm2 S2.F2 S3.T1 S3.F3 S3.T2 bib.F9',
  `figures in reading order, wrappers looked through, panels kept inside their figure (${parsed.map((figure) => figure.id).join(' ')})`,
);
check(byId.get('S3.T2')!.kind === 'table' && byId.get('S3.T2')!.rows.length === 1, 'the kind comes from the markup, not the label wording');
check(!byId.has('footer.F1'), 'nothing after the article is collected');

const scaling = byId.get('S1.F1')!;
check(scaling.label === 'Figure 1' && scaling.kind === 'figure', 'the printed label and the kind');
check(scaling.caption === 'Scaling from 2^13 to 2^20 tokens & beyond.', `the caption reads as text, maths included (${scaling.caption})`);
check(scaling.sources[0] === '2512.24601v3/scaling_plot.svg', 'an SVG object counts as an image');
check(scaling.sectionId === 'S1', 'the section it sits in');

const algorithm = byId.get('algorithm1')!;
check(algorithm.kind === 'algorithm' && algorithm.label === 'Algorithm 1', `an algorithm is an algorithm (${algorithm.label})`);
check(algorithm.caption === 'A recursive model around M .', `its caption (${algorithm.caption})`);
check(algorithm.lines.join(' / ') === 'Input: prompt P / state ← InitREPL(P)', `its lines (${algorithm.lines.join(' / ')})`);
check(byId.get('algorithm2')!.lines[0] === 'actions ←{Finish, Exec}', `escaped braces stay (${byId.get('algorithm2')!.lines[0]})`);

const panels = byId.get('S2.F2')!;
check(panels.label === 'Figure 2' && panels.caption === 'Two panels.', 'a figure with panels keeps its own caption');
check(panels.sources.length === 2 && panels.sectionId === 'S2.SS1', 'and every panel image, in its subsection');

const table = byId.get('S3.T1')!;
check(table.kind === 'table' && table.label === 'Table 1', 'a table is a table');
check(JSON.stringify(table.rows) === JSON.stringify([['Model', 'Score'], ['RLM', '91.2 ± 0.3']]), `its cells, empty rows dropped (${JSON.stringify(table.rows)})`);

const plain = byId.get('S3.F3')!;
check(plain.label === 'Figure 3' && plain.caption === 'Plain-text label.', 'a label printed as caption text is still found');
check(byId.get('bib.F9')!.sectionId === null, 'a figure in the bibliography has no outline section');

// --- Links -------------------------------------------------------------------
const paper = { id: '2512.24601', version: 3 };
const figures = parsed.map((figure) => toPaperFigure(paper, 'https://arxiv.org/html/2512.24601v3', figure));
const resolved = figures.find((figure) => figure.id === 'S3.F3')!;
check(
  resolved.images.length === 1 && resolved.images[0] === 'https://arxiv.org/html/x3.png',
  `only arxiv.org images are kept, resolved against the page (${resolved.images.join(', ')})`,
);
check(figures[0].images[0] === 'https://arxiv.org/html/2512.24601v3/scaling_plot.svg', 'a path resolves as the browser would');
check(
  toPaperFigure(paper, 'https://arxiv.org/html/2310.06825v1/', { ...parsed[0], sources: ['x1.png'] }).images[0] === 'https://arxiv.org/html/2310.06825v1/x1.png',
  'a page served as a folder resolves a bare file name inside it',
);
check(figures[0].url === 'https://arxiv.org/html/2512.24601v3#S1.F1', 'each figure links to itself in the paper');
check(figures.find((figure) => figure.id === 'S2.F2')!.sectionId === 'S2.SS1', 'a subsection in the outline is linked');
check(arxivLinks.asset('https://arxiv.org/html/2512.24601v3', 'http://arxiv.org/x.png') === null, 'plain http is refused');

check(prettyTex('\\text{sub\\_RLM}_{\\mathcal{M}}') === 'sub_RLM_M', 'TeX reads as text');

// --- In the brief's Markdown -------------------------------------------------
const markdown = briefToMarkdown({
  paper: { arxivId: '2512.24601', version: 3, title: 'T', authors: [], published: null, abstract: '', primaryCategory: null, absUrl: 'a', pdfUrl: 'p', htmlUrl: null, codeUrl: null },
  sections: [],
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
} satisfies PaperBrief, figures);
check(
  markdown.includes('## Figures and tables') && markdown.includes('![Figure 2 (2)](https://arxiv.org/html/2512.24601v3/figures/b.png)'),
  'the Markdown download lists figures with their images',
);

// --- Served on their own, from the cached page ------------------------------
{
  const source: PaperSource = {
    record: async () => null,
    html: async () => ({ html: HTML, version: 3, url: 'https://arxiv.org/html/2512.24601v3' }),
    pdf: async () => null,
  };
  const listed = await new PaperFiguresUseCase(source).execute({ paper: '2512.24601' });
  check(listed.length === 8 && listed[0].url.includes('2512.24601v3#'), 'figures are read from the page, pinned to the version served');
  const none = await new PaperFiguresUseCase({ ...source, html: async () => null }).execute({ paper: '2512.24601' });
  check(none.length === 0, 'a paper without HTML has none, which is not an error');

  // Should a page set `<base href>` (arXiv's do not today), images resolve against it, as in a browser.
  const based = `<html><head><base href="/html/2310.06825v1/"/></head><body><article class="ltx_document">
<section id="S1" class="ltx_section"><h2 class="ltx_title">Intro</h2>
<figure id="S1.F1" class="ltx_figure"><img src="x1.png"><img src="./x1.png"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_figure">Figure 1: </span>Based.</figcaption></figure>
<figure id="alg1" class="ltx_float ltx_float_algorithm ltx_framed_top"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_float">Algorithm 1</span> Ruled.</figcaption>
<div class="ltx_listing"><div class="ltx_listingline">for <math alttext="i=1"></math> to <math alttext="|V|"></math> do</div></div></figure>
<figure id="S1.T1" class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 1: </span>Sizes.</figcaption><table><tr><th>Graph</th><th><math alttext="|V|"></math></th></tr></table></figure>
<figure id="S1.F2" class="ltx_figure"><figcaption class="ltx_caption">Unnumbered<span class="ltx_note ltx_role_footnote"><span class="ltx_note_content"><span class="ltx_tag ltx_tag_note">1</span>A note.</span></span></figcaption></figure>
</section></article></body></html>`;
  const fromBase = await new PaperFiguresUseCase({ ...source, html: async () => ({ html: based, version: 1, url: 'https://arxiv.org/html/2310.06825v1' }) }).execute({
    paper: '2310.06825v1',
  });
  const [image, ruled, sizes, noted] = fromBase;
  check(
    image.images.length === 1 && image.images[0] === 'https://arxiv.org/html/2310.06825v1/x1.png',
    `a bare file name resolves against the page's <base href>, once (${image.images.join(', ')})`,
  );
  check(ruled.kind === 'algorithm' && ruled.lines[0] === 'for i=1 to |V| do', `a ruled algorithm float is an algorithm (${ruled.kind}: ${ruled.lines[0]})`);
  check(JSON.stringify(sizes.rows) === JSON.stringify([['Graph', '|V|']]), `a cell ending in | keeps it (${JSON.stringify(sizes.rows)})`);
  check(noted.label === '', `a footnote's tag is not a float's label (${noted.label})`);

  // Spans fill the grid; a figure after a closed subsection belongs to its parent.
  const spanned = `<html><body><article class="ltx_document">
<section id="S2" class="ltx_section"><h2 class="ltx_title">Results</h2>
<section id="S2.SS1" class="ltx_subsection"><h3 class="ltx_title">Setup</h3><p>x</p></section>
<figure id="S2.T1" class="ltx_table"><figcaption class="ltx_caption"><span class="ltx_tag ltx_tag_table">Table 1: </span>Spans.</figcaption><table>
<tr><th>Model</th><th>Dataset</th><th>Acc</th></tr>
<tr><td rowspan="2">Ours</td><td>Dev</td><td>90</td></tr>
<tr><td>Test</td><td>85</td></tr>
<tr><td colspan="2">Mean</td><td>87</td></tr></table></figure>
</section></article></body></html>`;
  const [grid] = parseArxivFigures(spanned);
  check(
    JSON.stringify(grid.rows) === JSON.stringify([['Model', 'Dataset', 'Acc'], ['Ours', 'Dev', '90'], ['Ours', 'Test', '85'], ['Mean', 'Mean', '87']]),
    `rowspan and colspan keep values under their headers (${JSON.stringify(grid.rows)})`,
  );
  check(grid.sectionId === 'S2', `a figure after a closed subsection is in its parent (${grid.sectionId})`);

  // A passing refusal from arXiv is an error the client can retry, not an empty gallery.
  let refused = false;
  try {
    await new PaperFiguresUseCase({ ...source, html: async () => { throw new Error('arXiv refused the HTML (HTTP 503).'); } }).execute({ paper: '2512.24601' });
  } catch {
    refused = true;
  }
  check(refused, 'a refused HTML request fails the figures request');
}

{
  // HTML asked by bare id is reused when asked again by the version served.
  let fetches = 0;
  const cached = new CachingPaperSource({
    record: async () => null,
    html: async () => {
      fetches++;
      return { html: '<article class="ltx_document"></article>', version: 2, url: 'https://arxiv.org/html/2512.00001v2' };
    },
    pdf: async () => null,
  });
  await cached.html({ id: '2512.00001', version: null });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await cached.html({ id: '2512.00001', version: 2 });
  check(fetches === 1, `the page fetched by bare id serves its pinned version too (${fetches} fetches)`);
  await cached.html({ id: '2512.00001', version: 1 });
  check(fetches === 2, 'another pinned version is fetched on its own');
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
