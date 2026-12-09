import type PptxGenJS from 'pptxgenjs';

import { citationText, figureName, sectionById, type PaperBrief, type PaperFigure } from '../../../../shared/domain/paperBrief';
import type { PaperDiagram } from '../../../../shared/domain/paperChat';
import {
  SLIDE_ALGORITHM_MAX_LINES,
  fitInside,
  presentationByline,
  presentationPages,
  slideTable,
} from '../../../../shared/domain/paperPresentation';
import type { PaperDeck, PaperSlide } from '../../../../shared/domain/paperSlides';

/** A picture ready to place: a `data:` URL and its size in pixels. */
export interface SlideImage {
  data: string;
  width: number;
  height: number;
}

/**
 * Where pictures come from. In the browser, images are fetched from
 * arxiv.org and diagrams are drawn; either may fail, and the slide then
 * shows a link to the figure instead.
 */
export interface SlideAssets {
  image(url: string): Promise<SlideImage | null>;
  diagram(diagram: PaperDiagram): Promise<SlideImage | null>;
}

type Pptx = InstanceType<typeof PptxGenJS>;
type Slide = ReturnType<Pptx['addSlide']>;
type Box = { x: number; y: number; w: number; h: number };

// 16:9 at PowerPoint's widescreen size, in inches.
const WIDTH = 13.333;
const MARGIN = 0.6;
// Fonts every viewer has, Google Slides included.
const FONT = 'Arial';
const MONO = 'Courier New';
const COLOR = {
  ink: '1E293B',
  muted: '64748B',
  accent: '2563EB',
  night: '0F172A',
  nightInk: 'F8FAFC',
  nightMuted: 'CBD5E1',
  rule: 'E2E8F0',
  header: 'F1F5F9',
};
/** Most panels of one figure laid side by side on a slide. */
const MAX_PANELS = 4;

/**
 * Builds the deck as a PowerPoint file: a title page, one page per card with
 * its picture, table or diagram, the narration as speaker notes, and a closing
 * page with links to the paper. Google Slides opens the same file.
 */
export async function buildPptx(
  Pptx: typeof PptxGenJS,
  brief: PaperBrief,
  deck: Pick<PaperDeck, 'slides'>,
  assets: SlideAssets,
): Promise<Pptx> {
  const pptx = new Pptx();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = brief.paper.title;
  pptx.subject = `arXiv:${brief.paper.arxivId}`;
  pptx.company = 'EchoRead';

  const pages = presentationPages(deck);
  // Pictures are fetched together; the slides are then laid out in order.
  const visuals = await Promise.all(deck.slides.map((slide) => visualOf(slide, assets)));

  pages.forEach((page, index) => {
    if (page.kind === 'title') return titlePage(pptx, brief);
    if (page.kind === 'end') return endPage(pptx, brief);
    const slide = pptx.addSlide();
    contentPage(slide, page.slide, visuals[page.deckIndex]);
    footer(slide, brief, page.slide, index, pages.length);
    slide.addNotes(page.slide.narration);
  });
  return pptx;
}

type Visual =
  | { kind: 'images'; images: SlideImage[]; caption: string; link: string }
  | { kind: 'table'; rows: string[][]; caption: string; link: string }
  | { kind: 'lines'; lines: string[]; caption: string; link: string }
  | { kind: 'link'; caption: string; link: string }
  | { kind: 'diagram'; image: SlideImage; caption: string }
  | null;

async function visualOf(slide: PaperSlide, assets: SlideAssets): Promise<Visual> {
  if (slide.figure) return figureVisual(slide.figure, assets);
  if (slide.diagram) {
    const image = await assets.diagram(slide.diagram).catch(() => null);
    return image ? { kind: 'diagram', image, caption: slide.diagram.title } : null;
  }
  return null;
}

async function figureVisual(figure: PaperFigure, assets: SlideAssets): Promise<Visual> {
  const caption = figureName(figure);
  const link = figure.url;
  if (figure.rows.length > 0) return { kind: 'table', rows: slideTable(figure).rows, caption, link };
  if (figure.lines.length > 0) return { kind: 'lines', lines: figure.lines.slice(0, SLIDE_ALGORITHM_MAX_LINES), caption, link };
  const images = (await Promise.all(figure.images.slice(0, MAX_PANELS).map((url) => assets.image(url).catch(() => null)))).filter(
    (image): image is SlideImage => image !== null,
  );
  return images.length > 0 ? { kind: 'images', images, caption, link } : { kind: 'link', caption, link };
}

function titlePage(pptx: Pptx, brief: PaperBrief): void {
  const slide = pptx.addSlide();
  slide.background = { color: COLOR.night };
  // The title grows upwards from the byline, so a short one sits beside it.
  slide.addText(brief.paper.title, {
    x: MARGIN,
    y: 2.45,
    w: WIDTH - 2 * MARGIN,
    h: 2.1,
    fontFace: FONT,
    fontSize: 36,
    bold: true,
    color: COLOR.nightInk,
    valign: 'bottom',
    fit: 'shrink',
  });
  slide.addShape('rect', { x: MARGIN, y: 4.62, w: 1.2, h: 0.08, fill: { color: COLOR.accent }, line: { color: COLOR.accent } });
  slide.addText(presentationByline(brief), {
    x: MARGIN,
    y: 4.75,
    w: WIDTH - 2 * MARGIN,
    h: 0.6,
    fontFace: FONT,
    fontSize: 18,
    color: COLOR.nightMuted,
  });
  slide.addText(brief.tldr, {
    x: MARGIN,
    y: 5.45,
    w: WIDTH - 2 * MARGIN,
    h: 1.2,
    fontFace: FONT,
    fontSize: 15,
    italic: true,
    color: COLOR.nightMuted,
    valign: 'top',
    fit: 'shrink',
  });
  slide.addNotes(brief.tldr);
}

function endPage(pptx: Pptx, brief: PaperBrief): void {
  const slide = pptx.addSlide();
  slide.background = { color: COLOR.night };
  slide.addText('Read the paper', { x: MARGIN, y: 2.4, w: WIDTH - 2 * MARGIN, h: 1, fontFace: FONT, fontSize: 36, bold: true, color: COLOR.nightInk });
  const links = [
    { label: 'Abstract', url: brief.paper.absUrl },
    ...(brief.paper.htmlUrl ? [{ label: 'HTML', url: brief.paper.htmlUrl }] : []),
    { label: 'PDF', url: brief.paper.pdfUrl },
    ...(brief.paper.codeUrl ? [{ label: 'Code', url: brief.paper.codeUrl }] : []),
  ];
  slide.addText(
    links.map(({ label, url }) => ({
      text: `${label}: ${url}`,
      options: { hyperlink: { url }, color: COLOR.nightMuted, breakLine: true },
    })),
    { x: MARGIN, y: 3.5, w: WIDTH - 2 * MARGIN, h: 2, fontFace: FONT, fontSize: 18, valign: 'top', paraSpaceAfter: 6 },
  );
}

function contentPage(slide: Slide, card: PaperSlide, visual: Visual): void {
  slide.background = { color: 'FFFFFF' };
  slide.addShape('rect', { x: 0, y: 0, w: WIDTH, h: 0.12, fill: { color: COLOR.accent }, line: { color: COLOR.accent } });
  slide.addText(card.title, {
    x: MARGIN,
    y: 0.4,
    w: WIDTH - 2 * MARGIN,
    h: 0.95,
    fontFace: FONT,
    fontSize: 30,
    bold: true,
    color: COLOR.ink,
    valign: 'middle',
    fit: 'shrink',
  });

  const textBox: Box = visual ? { x: MARGIN, y: 1.55, w: 4.8, h: 5.1 } : { x: MARGIN + 0.3, y: 1.7, w: WIDTH - 2 * MARGIN - 0.6, h: 4.9 };
  if (card.points.length > 0) {
    slide.addText(
      card.points.map((point) => ({ text: point, options: { bullet: { indent: 18 }, breakLine: true } })),
      { ...textBox, fontFace: FONT, fontSize: visual ? 20 : 26, color: COLOR.ink, valign: 'top', paraSpaceAfter: 10, fit: 'shrink' },
    );
  }
  if (visual) placeVisual(slide, visual, { x: 5.75, y: 1.55, w: WIDTH - 5.75 - MARGIN, h: 4.75 });
}

function placeVisual(slide: Slide, visual: NonNullable<Visual>, box: Box): void {
  const caption = (text: string, link?: string, below = box.y + box.h): void => {
    slide.addText(link ? [{ text, options: { hyperlink: { url: link } } }] : text, {
      x: box.x,
      y: Math.min(below, box.y + box.h) + 0.05,
      w: box.w,
      h: 0.35,
      fontFace: FONT,
      fontSize: 11,
      color: COLOR.muted,
      align: 'center',
    });
  };

  switch (visual.kind) {
    case 'diagram':
      slide.addImage({ data: visual.image.data, ...fitInside(visual.image, box) });
      caption(visual.caption);
      return;
    case 'images': {
      // Panels side by side, or two by two when there are more than two.
      const columns = visual.images.length <= 2 ? visual.images.length : 2;
      const rows = Math.ceil(visual.images.length / columns);
      const gap = 0.15;
      const cellW = (box.w - gap * (columns - 1)) / columns;
      const cellH = (box.h - gap * (rows - 1)) / rows;
      visual.images.forEach((image, index) => {
        const cell = { x: box.x + (index % columns) * (cellW + gap), y: box.y + Math.floor(index / columns) * (cellH + gap), w: cellW, h: cellH };
        slide.addImage({ data: image.data, ...fitInside(image, cell) });
      });
      caption(visual.caption, visual.link);
      return;
    }
    case 'table': {
      const [head, ...body] = visual.rows;
      const fontSize = visual.rows.length > 7 || (head?.length ?? 0) > 5 ? 11 : 13;
      slide.addTable(
        [
          (head ?? []).map((cell) => ({ text: cell, options: { bold: true, fill: { color: COLOR.header } } })),
          ...body.map((row) => row.map((cell) => ({ text: cell }))),
        ],
        { ...box, h: undefined, fontFace: FONT, fontSize, color: COLOR.ink, border: { type: 'solid', pt: 0.5, color: COLOR.rule }, autoPage: false },
      );
      // Under the table, which is only as tall as its rows.
      caption(visual.caption, visual.link, box.y + visual.rows.length * (fontSize === 11 ? 0.3 : 0.36));
      return;
    }
    case 'lines':
      slide.addText(visual.lines.join('\n'), { ...box, fontFace: MONO, fontSize: 13, color: COLOR.ink, valign: 'top', fill: { color: COLOR.header }, fit: 'shrink' });
      caption(visual.caption, visual.link);
      return;
    case 'link':
      slide.addText([{ text: `See ${visual.caption} in the paper`, options: { hyperlink: { url: visual.link } } }], {
        ...box,
        fontFace: FONT,
        fontSize: 18,
        color: COLOR.accent,
        align: 'center',
        valign: 'middle',
        fill: { color: COLOR.header },
      });
      return;
  }
}

function footer(slide: Slide, brief: PaperBrief, card: PaperSlide, index: number, total: number): void {
  const sections = card.sectionIds.map((id) => sectionById(brief, id)).filter((section) => section !== undefined);
  const source = sections.length > 0 ? `From ${sections.map(citationText).join(', ')} · ` : '';
  slide.addText(
    [
      ...(sections.length > 0
        ? [{ text: source, options: { hyperlink: { url: sections[0].url }, color: COLOR.muted } }]
        : []),
      { text: brief.paper.title, options: { color: COLOR.muted } },
    ],
    { x: MARGIN, y: 6.95, w: WIDTH - 2 * MARGIN - 1.2, h: 0.35, fontFace: FONT, fontSize: 10, fit: 'shrink' },
  );
  slide.addText(`${index} / ${total - 2}`, { x: WIDTH - MARGIN - 1.2, y: 6.95, w: 1.2, h: 0.35, fontFace: FONT, fontSize: 10, color: COLOR.muted, align: 'right' });
}
