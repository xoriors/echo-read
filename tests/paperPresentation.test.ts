/**
 * A paper's deck as a presentation: the pages the full-screen view and the
 * PowerPoint export share, and the .pptx itself (opened as the zip it is).
 */
import JSZip from 'jszip';
import PptxModule from 'pptxgenjs';

import { buildPptx, type SlideAssets } from '../src/client/adapters/outbound/presentation/pptxDeck';
import type { PaperBrief, PaperFigure } from '../src/shared/domain/paperBrief';
import {
  SLIDE_TABLE_MAX_COLUMNS,
  SLIDE_TABLE_MAX_ROWS,
  fitInside,
  pageOfSlide,
  presentationByline,
  presentationFileName,
  presentationPages,
  slideTable,
} from '../src/shared/domain/paperPresentation';
import type { PaperSlide } from '../src/shared/domain/paperSlides';

// Node loads the CommonJS build, where the class sits one `default` deeper.
const PptxGenJS = ((PptxModule as unknown as { default?: typeof PptxModule }).default ?? PptxModule) as typeof PptxModule;

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const brief = {
  paper: {
    arxivId: '2512.00001',
    version: 2,
    title: 'Spaced Retrieval: Long Context / Short Memory?',
    authors: ['Ada Lovelace', 'Alan Turing', 'Grace Hopper', 'Edsger Dijkstra'],
    published: '2025-12-01',
    abstract: '',
    primaryCategory: null,
    absUrl: 'https://arxiv.org/abs/2512.00001v2',
    pdfUrl: 'https://arxiv.org/pdf/2512.00001v2',
    htmlUrl: 'https://arxiv.org/html/2512.00001v2',
    codeUrl: null,
  },
  sections: [{ id: 'S3', number: '3', title: 'Method', url: 'https://arxiv.org/html/2512.00001v2#S3', level: 1 }],
  tldr: 'Revisit chunks on a doubling schedule.',
} as unknown as PaperBrief;

const figure = (overrides: Partial<PaperFigure>): PaperFigure => ({
  id: 'S3.F1',
  kind: 'figure',
  label: 'Figure 1',
  caption: '',
  sectionId: 'S3',
  url: 'https://arxiv.org/html/2512.00001v2#S3.F1',
  images: [],
  rows: [],
  lines: [],
  ...overrides,
});

const card = (title: string, extra: Partial<PaperSlide> = {}): PaperSlide => ({
  title,
  points: ['One point', 'Another'],
  narration: `Narration for ${title}.`,
  sectionIds: ['S3'],
  figure: null,
  diagram: null,
  ...extra,
});

// --- Pages ---------------------------------------------------------------------
{
  const pages = presentationPages({ slides: [card('A'), card('B')] });
  check(pages.map((page) => page.kind).join() === 'title,slide,slide,end', 'a title page, the cards, then a closing page');
  check(pages[pageOfSlide(1)].kind === 'slide' && (pages[pageOfSlide(1)] as { deckIndex: number }).deckIndex === 1, 'a card is found by its deck index');
  check(presentationByline(brief) === 'Ada Lovelace et al. · 2025 · arXiv:2512.00001v2', 'the byline names the authors, year and version');
  check(presentationFileName(brief, 'pptx') === '2512.00001 Spaced Retrieval Long Context Short Memory.pptx', 'the file name is the id and a clean title');

  const wide = slideTable({ rows: Array.from({ length: 15 }, (_, row) => Array.from({ length: row === 0 ? 9 : 3 }, (_, col) => `${row}.${col}`)) });
  check(wide.rows.length === SLIDE_TABLE_MAX_ROWS && wide.rows.every((row) => row.length === SLIDE_TABLE_MAX_COLUMNS), 'a big table is cut to a slide and made rectangular');
  check(wide.cut && !slideTable({ rows: [['a', 'b']] }).cut, 'and says it was cut');

  const fit = fitInside({ width: 200, height: 100 }, { x: 0, y: 0, w: 4, h: 4 });
  check(fit.w === 4 && fit.h === 2 && fit.y === 1, 'a picture is fitted and centred, keeping its shape');
}

// --- The PowerPoint file -------------------------------------------------------------
{
  const asked: string[] = [];
  const assets: SlideAssets = {
    image: async (url) => {
      asked.push(url);
      return url.endsWith('missing.png') ? null : { data: PNG, width: 640, height: 480 };
    },
    diagram: async () => ({ data: PNG, width: 800, height: 300 }),
  };
  const slides = [
    card('Figure card', { figure: figure({ images: ['https://arxiv.org/html/2512.00001v2/x1.png', 'https://arxiv.org/html/2512.00001v2/x2.png'] }) }),
    card('Table card', { figure: figure({ id: 'S3.T1', kind: 'table', label: 'Table 1', rows: [['Method', 'Acc'], ['Ours', '84.9']] }) }),
    card('Diagram card', { diagram: { title: 'Flow', mermaid: 'flowchart LR\n A --> B' } }),
    card('Missing figure', { figure: figure({ images: ['https://arxiv.org/html/2512.00001v2/missing.png'] }) }),
    card('Algorithm card', { figure: figure({ kind: 'algorithm', label: 'Algorithm 1', lines: ['for each step', '  retrieve'] }) }),
    card('Text only'),
  ];
  const pptx = await buildPptx(PptxGenJS, brief, { slides }, assets);
  const buffer = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  check(slideFiles.length === slides.length + 2, 'one page per card, plus title and closing pages');
  const xml = async (n: number): Promise<string> => zip.file(`ppt/slides/slide${n}.xml`)!.async('string');
  const notes = async (n: number): Promise<string> => {
    const name = Object.keys(zip.files).find((file) => file === `ppt/notesSlides/notesSlide${n}.xml`);
    return name ? zip.file(name)!.async('string') : '';
  };

  check((await xml(1)).includes('Spaced Retrieval: Long Context / Short Memory?'), 'the title page has the paper title');
  check((await notes(2)).includes('Narration for Figure card.'), 'the narration is the speaker notes');
  const media = Object.keys(zip.files).filter((name) => /^ppt\/media\/.+\.png$/.test(name));
  check(media.length === 3, 'two figure panels and one diagram are embedded');
  check(asked.length === 3, 'every panel was asked for once');
  check((await xml(3)).includes('<a:tbl>') && (await xml(3)).includes('84.9'), 'a table is a real table');
  check((await xml(5)).includes('See Figure 1 in the paper'), 'a picture that cannot be had becomes a link to it');
  check((await xml(6)).includes('retrieve'), 'an algorithm is shown as its lines');
  check((await xml(2)).includes('From §3'), 'the footer cites the section');
  check((await xml(8)).includes('Read the paper') && (await xml(8)).includes('Abstract: https://arxiv.org/abs/2512.00001v2'), 'the closing page links to the paper');
}

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
