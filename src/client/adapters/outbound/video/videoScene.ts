import { citationText, figureName, sectionById, type PaperBrief, type PaperFigure } from '../../../../shared/domain/paperBrief';
import { SLIDE_ALGORITHM_MAX_LINES, fitInside, presentationByline, slideTable } from '../../../../shared/domain/paperPresentation';
import type { PaperDeck, PaperSlide } from '../../../../shared/domain/paperSlides';
import {
  FADE_SECONDS,
  VIDEO_HEIGHT,
  VIDEO_WIDTH,
  captionAt,
  chartOfTable,
  ease,
  pointCues,
  segmentAt,
  type VideoChart,
  type VideoSegment,
  type VideoTimeline,
} from '../../../../shared/domain/paperVideo';

/** A picture ready to draw, with its size. */
export interface VideoPicture {
  image: CanvasImageSource;
  width: number;
  height: number;
}

/** Pictures the scenes need: figure images by URL, diagrams by deck index. */
export interface VideoAssets {
  images: Map<string, VideoPicture>;
  diagrams: Map<number, VideoPicture>;
}

export interface VideoSceneOptions {
  /** Draw the sentence being spoken along the bottom. */
  captions: boolean;
  fontFamily: string;
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const W = VIDEO_WIDTH;
const H = VIDEO_HEIGHT;
const PAD = 110;
const COLOR = {
  ink: '#1e293b',
  muted: '#64748b',
  accent: '#2563eb',
  accentSoft: '#93c5fd',
  night: '#0f172a',
  nightInk: '#f8fafc',
  nightMuted: '#cbd5e1',
  panel: '#f1f5f9',
  rule: '#e2e8f0',
  bars: ['#94a3b8', '#2563eb', '#0ea5e9', '#8b5cf6', '#f59e0b'],
};

/**
 * Draws the explainer video one frame at a time, on a 1920×1080 canvas.
 *
 * Every frame is a function of the time alone, so playing, scrubbing and
 * exporting draw exactly the same pictures. Nothing here runs content from
 * the paper: text is drawn as text and pictures as pictures.
 */
export class VideoScene {
  private readonly cues: number[][];
  private readonly charts: Array<VideoChart | null>;
  /** Draw the sentence being spoken; can be switched while watching. */
  captions: boolean;

  constructor(
    private readonly brief: PaperBrief,
    private readonly deck: Pick<PaperDeck, 'slides'>,
    private readonly timeline: VideoTimeline,
    private readonly assets: VideoAssets,
    private readonly options: VideoSceneOptions,
  ) {
    this.captions = options.captions;
    this.cues = deck.slides.map((slide) => pointCues(slide));
    this.charts = deck.slides.map((slide) => (slide.figure && slide.figure.rows.length > 0 ? chartOfTable(slide.figure.rows) : null));
  }

  get duration(): number {
    return this.timeline.duration;
  }

  /** Draws the frame at a time, scaled to the context's canvas. */
  draw(ctx: Context, time: number): void {
    const { width, height } = ctx.canvas;
    ctx.save();
    ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
    const { segment, index } = segmentAt(this.timeline, time);
    this.drawSegment(ctx, segment, time);
    // Cross-fade from the scene before.
    const into = time - segment.start;
    if (index > 0 && into < FADE_SECONDS) {
      ctx.save();
      ctx.globalAlpha = 1 - ease(into / FADE_SECONDS);
      const previous = this.timeline.segments[index - 1];
      this.drawSegment(ctx, previous, previous.end - 0.001);
      ctx.restore();
    }
    ctx.restore();
  }

  private drawSegment(ctx: Context, segment: VideoSegment, time: number): void {
    const t = time - segment.start;
    if (segment.kind === 'title') return this.drawTitle(ctx, t);
    if (segment.kind === 'end') return this.drawEnd(ctx, t);
    const span = Math.max(0.001, segment.speechEnd - segment.speechStart);
    const spoken = Math.max(0, Math.min(1, (time - segment.speechStart) / span));
    this.drawSlide(ctx, segment.deckIndex, t, spoken);
  }

  private font(weight: number, size: number, style = ''): string {
    return `${style} ${weight} ${size}px ${this.options.fontFamily}`.trim();
  }

  private drawTitle(ctx: Context, t: number): void {
    ctx.fillStyle = COLOR.night;
    ctx.fillRect(0, 0, W, H);
    const { paper } = this.brief;
    ctx.font = this.font(700, 84);
    const titleLines = wrap(ctx, paper.title, W - 2 * PAD).slice(0, 3);
    const titleTop = H / 2 - titleLines.length * 96 + 20;

    ctx.fillStyle = COLOR.accent;
    ctx.fillRect(PAD, titleTop - 110, 180 * ease(t / 0.8), 12);

    fadeUp(ctx, ease((t - 0.2) / 0.7), () => {
      ctx.fillStyle = COLOR.nightInk;
      ctx.font = this.font(700, 84);
      titleLines.forEach((line, index) => ctx.fillText(line, PAD, titleTop + index * 96));
    });
    fadeUp(ctx, ease((t - 0.8) / 0.6), () => {
      ctx.fillStyle = COLOR.nightMuted;
      ctx.font = this.font(400, 38);
      ctx.fillText(presentationByline(this.brief), PAD, titleTop + titleLines.length * 96 + 40);
    });
    fadeUp(ctx, ease((t - 1.4) / 0.7), () => {
      ctx.fillStyle = COLOR.nightMuted;
      ctx.font = this.font(400, 34, 'italic');
      wrap(ctx, this.brief.tldr, W - 2 * PAD - 200)
        .slice(0, 3)
        .forEach((line, index) => ctx.fillText(line, PAD, titleTop + titleLines.length * 96 + 130 + index * 48));
    });
  }

  private drawEnd(ctx: Context, t: number): void {
    ctx.fillStyle = COLOR.night;
    ctx.fillRect(0, 0, W, H);
    fadeUp(ctx, ease(t / 0.6), () => {
      ctx.fillStyle = COLOR.nightInk;
      ctx.font = this.font(700, 84);
      ctx.fillText('Read the paper', PAD, H / 2 - 40);
    });
    fadeUp(ctx, ease((t - 0.4) / 0.6), () => {
      ctx.fillStyle = COLOR.accentSoft;
      ctx.font = this.font(400, 40);
      ctx.fillText(this.brief.paper.absUrl.replace(/^https:\/\//, ''), PAD, H / 2 + 50);
      ctx.fillStyle = COLOR.nightMuted;
      ctx.font = this.font(400, 30);
      ctx.fillText(this.brief.paper.title, PAD, H / 2 + 120, W - 2 * PAD);
    });
  }

  private drawSlide(ctx: Context, deckIndex: number, t: number, spoken: number): void {
    const slide = this.deck.slides[deckIndex];
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = COLOR.accent;
    ctx.fillRect(0, 0, W, 16);
    // How far through the deck: a thin bar along the top.
    ctx.fillStyle = COLOR.accentSoft;
    ctx.fillRect(0, 16, W * ((deckIndex + spoken) / this.deck.slides.length), 6);

    fadeUp(ctx, ease(t / 0.5), () => {
      ctx.fillStyle = COLOR.ink;
      ctx.font = this.font(700, 64);
      wrap(ctx, slide.title, W - 2 * PAD)
        .slice(0, 2)
        .forEach((line, index) => ctx.fillText(line, PAD, 150 + index * 74));
    });

    const visual = this.hasVisual(slide, deckIndex);
    const textWidth = visual ? 640 : W - 2 * PAD - 80;
    const fontSize = visual ? 40 : 50;
    ctx.font = this.font(400, fontSize);
    let y = visual ? 300 : 330;
    const cues = this.cues[deckIndex];
    const newest = cues.reduce((last, cue, index) => (spoken >= cue ? index : last), -1);
    slide.points.forEach((point, index) => {
      const shown = ease((spoken - cues[index]) / 0.06);
      const lines = wrap(ctx, point, textWidth - 50);
      if (shown > 0) {
        fadeUp(ctx, shown, () => {
          ctx.fillStyle = index === newest ? COLOR.accent : COLOR.muted;
          ctx.beginPath();
          ctx.arc(PAD + 12, y - fontSize * 0.32, index === newest ? 11 : 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = COLOR.ink;
          ctx.font = this.font(index === newest ? 600 : 400, fontSize);
          lines.forEach((line, lineIndex) => ctx.fillText(line, PAD + 50, y + lineIndex * fontSize * 1.25));
        });
      }
      y += lines.length * fontSize * 1.25 + fontSize * 0.7;
    });

    if (visual) {
      // Leaves room under the label for captions.
      const box = { x: PAD + textWidth + 60, y: 270, w: W - PAD - (PAD + textWidth + 60), h: 580 };
      this.drawVisual(ctx, slide, deckIndex, box, t, spoken);
    }

    this.drawFooter(ctx, slide, deckIndex);
    if (this.captions) this.drawCaption(ctx, captionAt(slide.narration, spoken), t);
  }

  private hasVisual(slide: PaperSlide, deckIndex: number): boolean {
    if (slide.diagram) return this.assets.diagrams.has(deckIndex);
    const figure = slide.figure;
    if (!figure) return false;
    return figure.rows.length > 0 || figure.lines.length > 0 || figure.images.some((url) => this.assets.images.has(url));
  }

  private drawVisual(ctx: Context, slide: PaperSlide, deckIndex: number, box: Box, t: number, spoken: number): void {
    if (slide.diagram) {
      const picture = this.assets.diagrams.get(deckIndex)!;
      const place = fitInside(picture, inset(box, 20));
      // Drawn in from left to right while the voice explains it.
      const reveal = ease((spoken - 0.03) / 0.55);
      ctx.save();
      ctx.beginPath();
      ctx.rect(place.x - 10, place.y - 10, (place.w + 20) * reveal, place.h + 20);
      ctx.clip();
      ctx.drawImage(picture.image, place.x, place.y, place.w, place.h);
      ctx.restore();
      this.drawLabel(ctx, slide.diagram.title, box, ease(t / 0.6));
      return;
    }
    const figure = slide.figure!;
    const chart = this.charts[deckIndex];
    if (chart) return this.drawChart(ctx, chart, figure, box, spoken);
    if (figure.rows.length > 0) return this.drawTable(ctx, figure, box, ease((spoken - 0.05) / 0.2));
    if (figure.lines.length > 0) return this.drawAlgorithm(ctx, figure, box, spoken);
    this.drawImages(ctx, figure, box, t, spoken);
  }

  private drawImages(ctx: Context, figure: PaperFigure, box: Box, t: number, spoken: number): void {
    const pictures = figure.images.map((url) => this.assets.images.get(url)).filter((picture) => picture !== undefined).slice(0, 4);
    const columns = pictures.length <= 2 ? pictures.length : 2;
    const rows = Math.ceil(pictures.length / columns);
    const gap = 20;
    const cellW = (box.w - gap * (columns - 1)) / columns;
    const cellH = (box.h - 60 - gap * (rows - 1)) / rows;
    const shown = ease((spoken - 0.04) / 0.12);
    // A slow push in, as a video would.
    const zoom = 1 + 0.06 * Math.min(1, t / 12);
    ctx.save();
    ctx.globalAlpha *= shown;
    pictures.forEach((picture, index) => {
      const cell = { x: box.x + (index % columns) * (cellW + gap), y: box.y + Math.floor(index / columns) * (cellH + gap), w: cellW, h: cellH };
      const place = fitInside(picture, cell);
      ctx.save();
      ctx.beginPath();
      ctx.rect(cell.x, cell.y, cell.w, cell.h);
      ctx.clip();
      const w = place.w * zoom;
      const h = place.h * zoom;
      ctx.drawImage(picture.image, place.x - (w - place.w) / 2, place.y - (h - place.h) / 2, w, h);
      ctx.restore();
    });
    ctx.restore();
    this.drawLabel(ctx, figureName(figure), box, shown);
  }

  private drawChart(ctx: Context, chart: VideoChart, figure: PaperFigure, box: Box, spoken: number): void {
    const legendH = 50;
    const labelH = 60;
    const plot = { x: box.x + 10, y: box.y + legendH + 40, w: box.w - 20, h: box.h - legendH - labelH - 100 };
    const groupW = plot.w / chart.metrics.length;
    const barW = Math.min(70, (groupW * 0.8) / chart.series.length);
    const appear = ease((spoken - 0.03) / 0.1);

    ctx.save();
    ctx.globalAlpha *= appear;
    // Legend.
    ctx.font = this.font(500, 26);
    let lx = plot.x;
    chart.series.forEach((series, index) => {
      ctx.fillStyle = COLOR.bars[index % COLOR.bars.length];
      ctx.fillRect(lx, box.y + 12, 24, 24);
      ctx.fillStyle = COLOR.ink;
      const label = clip(ctx, series.label, 260);
      ctx.fillText(label, lx + 34, box.y + 33);
      lx += 34 + ctx.measureText(label).width + 36;
    });
    // Axis.
    ctx.strokeStyle = COLOR.rule;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(plot.x, plot.y + plot.h);
    ctx.lineTo(plot.x + plot.w, plot.y + plot.h);
    ctx.stroke();
    ctx.restore();

    chart.metrics.forEach((metric, group) => {
      const best = Math.max(...chart.series.map((series) => series.values[group]));
      const groupX = plot.x + group * groupW + (groupW - barW * chart.series.length) / 2;
      chart.series.forEach((series, index) => {
        // Bars grow one group after another while the voice talks about results.
        const start = 0.08 + (group / chart.metrics.length) * 0.45;
        const grow = ease((spoken - start) / 0.18);
        const value = series.values[group];
        const h = (value / chart.max) * plot.h * grow;
        const x = groupX + index * barW;
        ctx.fillStyle = COLOR.bars[index % COLOR.bars.length];
        ctx.fillRect(x + 3, plot.y + plot.h - h, barW - 6, h);
        if (grow > 0.95) {
          ctx.fillStyle = value === best ? COLOR.accent : COLOR.muted;
          ctx.font = this.font(value === best ? 700 : 500, Math.min(26, barW * 0.42));
          const text = formatValue(value);
          ctx.fillText(text, x + barW / 2 - ctx.measureText(text).width / 2, plot.y + plot.h - h - 10);
        }
      });
      ctx.save();
      ctx.globalAlpha *= appear;
      ctx.fillStyle = COLOR.ink;
      ctx.font = this.font(600, 28);
      const label = clip(ctx, metric, groupW - 10);
      ctx.fillText(label, plot.x + group * groupW + groupW / 2 - ctx.measureText(label).width / 2, plot.y + plot.h + 42);
      ctx.restore();
    });
    this.drawLabel(ctx, `${figureName(figure)} · from the paper's own numbers`, box, appear);
  }

  private drawTable(ctx: Context, figure: PaperFigure, box: Box, shown: number): void {
    const { rows } = slideTable(figure);
    const columns = Math.max(1, ...rows.map((row) => row.length));
    const rowH = Math.min(64, (box.h - 80) / rows.length);
    const colW = box.w / columns;
    ctx.save();
    ctx.globalAlpha *= shown;
    rows.forEach((row, r) => {
      if (r === 0) {
        ctx.fillStyle = COLOR.panel;
        ctx.fillRect(box.x, box.y, box.w, rowH);
      }
      ctx.fillStyle = COLOR.ink;
      ctx.font = this.font(r === 0 ? 700 : 400, Math.min(28, rowH * 0.5));
      row.forEach((cell, c) => ctx.fillText(clip(ctx, cell, colW - 20), box.x + c * colW + 12, box.y + r * rowH + rowH * 0.65));
      ctx.fillStyle = COLOR.rule;
      ctx.fillRect(box.x, box.y + (r + 1) * rowH, box.w, 2);
    });
    ctx.restore();
    this.drawLabel(ctx, figureName(figure), box, shown);
  }

  private drawAlgorithm(ctx: Context, figure: PaperFigure, box: Box, spoken: number): void {
    const lines = figure.lines.slice(0, SLIDE_ALGORITHM_MAX_LINES);
    const lineH = Math.min(48, (box.h - 100) / lines.length);
    ctx.fillStyle = COLOR.panel;
    ctx.fillRect(box.x, box.y, box.w, lines.length * lineH + 50);
    ctx.font = `${Math.min(30, lineH * 0.7)}px ui-monospace, Menlo, Consolas, monospace`;
    lines.forEach((line, index) => {
      // One line after another, like code being walked through.
      const shown = ease((spoken - 0.05 - (index / lines.length) * 0.6) / 0.08);
      if (shown <= 0) return;
      ctx.save();
      ctx.globalAlpha *= shown;
      ctx.fillStyle = COLOR.ink;
      ctx.fillText(clip(ctx, line, box.w - 50), box.x + 25, box.y + 45 + index * lineH);
      ctx.restore();
    });
    this.drawLabel(ctx, figureName(figure), box, 1);
  }

  private drawLabel(ctx: Context, text: string, box: Box, alpha: number): void {
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.fillStyle = COLOR.muted;
    ctx.font = this.font(500, 26);
    const label = clip(ctx, text, box.w);
    ctx.fillText(label, box.x + box.w / 2 - ctx.measureText(label).width / 2, box.y + box.h + 10);
    ctx.restore();
  }

  private drawFooter(ctx: Context, slide: PaperSlide, deckIndex: number): void {
    const sections = slide.sectionIds.map((id) => sectionById(this.brief, id)).filter((section) => section !== undefined);
    ctx.fillStyle = COLOR.muted;
    ctx.font = this.font(400, 24);
    const source = sections.length > 0 ? `From ${sections.map(citationText).join(', ')} · ` : '';
    ctx.fillText(clip(ctx, `${source}${this.brief.paper.title}`, W - 2 * PAD - 200), PAD, H - 40);
    const count = `${deckIndex + 1} / ${this.deck.slides.length}`;
    ctx.fillText(count, W - PAD - ctx.measureText(count).width, H - 40);
  }

  private drawCaption(ctx: Context, text: string, t: number): void {
    if (!text) return;
    ctx.save();
    ctx.globalAlpha *= ease(t / 0.4);
    ctx.font = this.font(500, 36);
    const lines = wrap(ctx, text, W - 2 * PAD - 120).slice(-2);
    const lineH = 48;
    const boxH = lines.length * lineH + 30;
    const boxY = H - 72 - boxH;
    const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    roundRect(ctx, W / 2 - widest / 2 - 30, boxY, widest + 60, boxH, 14);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    lines.forEach((line, index) => ctx.fillText(line, W / 2 - ctx.measureText(line).width / 2, boxY + 50 + index * lineH));
    ctx.restore();
  }
}

type Box = { x: number; y: number; w: number; h: number };

function inset(box: Box, by: number): Box {
  return { x: box.x + by, y: box.y + by, w: box.w - 2 * by, h: box.h - 2 * by };
}

/** Fades something in while it rises a little into place. */
function fadeUp(ctx: Context, amount: number, draw: () => void): void {
  if (amount <= 0) return;
  ctx.save();
  ctx.globalAlpha *= amount;
  ctx.translate(0, (1 - amount) * 24);
  draw();
  ctx.restore();
}

/** Breaks text into lines no wider than the width, at spaces. */
export function wrap(ctx: Context, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** Shortens text with an ellipsis to fit a width. */
function clip(ctx: Context, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function roundRect(ctx: Context, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function formatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(value < 10 ? 2 : 1);
}
