import type { PaperDeck } from './paperSlides';

/**
 * A paper, read for someone who does not have time to read it.
 *
 * The brief is layered so a reader can stop at any depth: a TL;DR, a one
 * paragraph summary, notes section by section, and then the broader take —
 * lessons, what to do with it, its limits, and what it leaves open. Every claim
 * that can point back at the paper does, by section, so a reader who wants the
 * detail is one click from it.
 */

export interface PaperMetadata {
  /** Bare arXiv id, e.g. `2512.24601`. */
  arxivId: string;
  /** The version that was actually read. */
  version: number | null;
  title: string;
  authors: string[];
  /** ISO date of first submission, when arXiv reported it. */
  published: string | null;
  abstract: string;
  primaryCategory: string | null;
  absUrl: string;
  pdfUrl: string;
  /** Null when arXiv has no HTML rendering of this paper. */
  htmlUrl: string | null;
  /** A code repository the paper itself points to, if any. */
  codeUrl: string | null;
}

/** One heading in the paper, as arXiv's HTML rendering numbers it. */
export interface PaperSection {
  /** The anchor in the HTML rendering, e.g. `S3.SS2` or `A1`. */
  id: string;
  /** As printed: `3.2`, `Appendix B`. Empty for unnumbered headings. */
  number: string;
  title: string;
  /** 1 for sections and appendices, 2 for subsections. */
  level: number;
  /** Deep link to the heading. */
  url: string;
}

/** A claim in the brief, with the sections that back it. */
export interface BriefPoint {
  text: string;
  /** Verified against the paper's outline; unknown ids are dropped. */
  sectionIds: string[];
}

export interface SectionNote {
  /** Empty when the paper had no HTML outline to cite. */
  sectionId: string;
  heading: string;
  points: string[];
}

export interface KeyTerm {
  term: string;
  definition: string;
  sectionId: string | null;
}

/** What kind of visual a figure is, as the paper labels it. */
export type PaperFigureKind = 'figure' | 'table' | 'algorithm';

/**
 * A figure, table or algorithm from the paper, with its caption.
 *
 * Images are the paper's own files on arxiv.org. Tables and algorithms are
 * carried as text, so they can be shown, searched and read without the paper.
 */
export interface PaperFigure {
  /** The anchor in the HTML rendering, e.g. `S4.F3` or `S4.T1`. */
  id: string;
  kind: PaperFigureKind;
  /** As printed: `Figure 3`, `Table 1`, `Algorithm 1`. Empty when unnumbered. */
  label: string;
  caption: string;
  /** The section it sits in, when that section is in the outline. */
  sectionId: string | null;
  /** Deep link to the figure in the paper. */
  url: string;
  /** Image URLs on arxiv.org, in the paper's order (a figure may have several panels). */
  images: string[];
  /** A table's cells, row by row; empty for anything else. */
  rows: string[][];
  /** An algorithm's lines; empty for anything else. */
  lines: string[];
}

export const FIGURE_KIND_LABEL: Record<PaperFigureKind, string> = {
  figure: 'Figures',
  table: 'Tables',
  algorithm: 'Algorithms',
};

export const FIGURE_KINDS = Object.keys(FIGURE_KIND_LABEL) as PaperFigureKind[];

/** `Figure 3`, or what kind of thing it is when the paper did not number it. */
export function figureName(figure: Pick<PaperFigure, 'label' | 'kind'>): string {
  return figure.label || `Unnumbered ${figure.kind}`;
}

export interface PaperBrief {
  paper: PaperMetadata;
  /** The paper's outline, in reading order. Empty for a PDF-only paper. */
  sections: PaperSection[];
  /** Two or three sentences. */
  tldr: string;
  /** One paragraph: problem, approach, result. */
  summary: string;
  sectionNotes: SectionNote[];
  lessons: BriefPoint[];
  /** What a practitioner could take from it and use. */
  practical: BriefPoint[];
  limitations: BriefPoint[];
  openQuestions: BriefPoint[];
  keyTerms: KeyTerm[];
  /** How the paper was read: its HTML outline, or the PDF as a fallback. */
  readFrom: 'html' | 'pdf';
  /** Section citations the model made up and that were removed. */
  droppedCitations: number;
  generatedAt: string;
}

/** The layers a reader can listen to on their own. */
export const BRIEF_LAYERS = ['briefing', 'tldr', 'summary', 'sections', 'takeaways'] as const;

export type BriefLayer = (typeof BRIEF_LAYERS)[number];

export const BRIEF_LAYER_LABEL: Record<BriefLayer, string> = {
  briefing: 'Briefing',
  tldr: 'TL;DR',
  summary: 'Summary',
  sections: 'Section by section',
  takeaways: 'Takeaways',
};

export const TAKEAWAY_GROUPS = ['lessons', 'practical', 'limitations', 'openQuestions'] as const;

export type TakeawayGroup = (typeof TAKEAWAY_GROUPS)[number];

export const TAKEAWAY_GROUP_LABEL: Record<TakeawayGroup, string> = {
  lessons: 'Lessons learned',
  practical: 'What to take from it',
  limitations: 'Limitations and caveats',
  openQuestions: 'Open questions',
};

export function sectionById(brief: Pick<PaperBrief, 'sections'>, id: string): PaperSection | undefined {
  return brief.sections.find((section) => section.id === id);
}

/** `§3.2 Methods and Baselines`, or the title alone when it has no number. */
export function sectionLabel(section: PaperSection): string {
  if (!section.number) return section.title;
  const mark = /^appendix/i.test(section.number) ? '' : '§';
  return `${mark}${section.number} ${section.title}`;
}

/** Names as a listener would hear them: "A, B and C", or "A et al." past three. */
/** `§3.2`, `Appendix B`, or the title when the heading has no number. */
export function citationText(section: PaperSection): string {
  return section.number ? (/^appendix/i.test(section.number) ? section.number : `§${section.number}`) : section.title;
}

export function authorLine(authors: readonly string[]): string {
  if (authors.length === 0) return '';
  if (authors.length > 3) return `${authors[0]} et al.`;
  if (authors.length === 1) return authors[0];
  return `${authors.slice(0, -1).join(', ')} and ${authors[authors.length - 1]}`;
}

/**
 * What the narrator reads for one layer.
 *
 * Written for the ear: headings become spoken lead-ins, and the section
 * citations that are links on screen are left out, because "section three
 * point two" after every sentence is noise when listening.
 */
export function briefingScript(brief: PaperBrief, layer: BriefLayer): string {
  const parts: string[] = [];
  const by = authorLine(brief.paper.authors);

  const intro = (): void => {
    parts.push(`${brief.paper.title}.${by ? ` By ${by}.` : ''}`);
  };

  const takeaways = (): void => {
    for (const group of TAKEAWAY_GROUPS) {
      const points = brief[group];
      if (points.length === 0) continue;
      parts.push(`${TAKEAWAY_GROUP_LABEL[group]}.`);
      parts.push(...points.map((point) => point.text));
    }
  };

  switch (layer) {
    case 'briefing':
      intro();
      parts.push('In short.', brief.tldr);
      parts.push('The summary.', brief.summary);
      takeaways();
      break;
    case 'tldr':
      intro();
      parts.push(brief.tldr);
      break;
    case 'summary':
      parts.push(brief.summary);
      break;
    case 'sections':
      for (const note of brief.sectionNotes) {
        parts.push(`${spokenHeading(brief, note)}.`);
        parts.push(...note.points);
      }
      break;
    case 'takeaways':
      takeaways();
      break;
  }

  return parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n\n');
}

function spokenHeading(brief: PaperBrief, note: SectionNote): string {
  const section = note.sectionId ? sectionById(brief, note.sectionId) : undefined;
  if (!section) return note.heading;
  if (!section.number) return section.title;
  return /^appendix/i.test(section.number)
    ? `${section.number}: ${section.title}`
    : `Section ${section.number}: ${section.title}`;
}

/**
 * The brief as Markdown, for keeping in notes.
 *
 * Citations become links back to the paper, which is the point of keeping it.
 * Figures are not part of the brief (they are read from the paper on demand),
 * so a caller that has them passes them in, with their plain-English notes
 * and the paper's slides when those have been made.
 */
export function briefToMarkdown(
  brief: PaperBrief,
  figures: readonly PaperFigure[] = [],
  deck: Pick<PaperDeck, 'slides' | 'figureNotes'> | null = null,
): string {
  const { paper } = brief;
  const lines: string[] = [];
  const cite = (ids: readonly string[]): string => {
    const links = ids
      .map((id) => sectionById(brief, id))
      .filter((section): section is PaperSection => !!section)
      .map((section) => `[${section.number || section.title}](${section.url})`);
    return links.length > 0 ? ` (${links.join(', ')})` : '';
  };

  lines.push(`# ${paper.title}`, '');
  if (paper.authors.length > 0) lines.push(`*${paper.authors.join(', ')}*`, '');

  const links = [`[arXiv](${paper.absUrl})`, `[PDF](${paper.pdfUrl})`];
  if (paper.htmlUrl) links.push(`[HTML](${paper.htmlUrl})`);
  if (paper.codeUrl) links.push(`[Code](${paper.codeUrl})`);
  lines.push([paper.published?.slice(0, 10), paper.primaryCategory, links.join(' · ')].filter(Boolean).join(' · '), '');

  lines.push('## TL;DR', '', brief.tldr, '', '## Summary', '', brief.summary, '');

  for (const group of TAKEAWAY_GROUPS) {
    if (brief[group].length === 0) continue;
    lines.push(`## ${TAKEAWAY_GROUP_LABEL[group]}`, '');
    lines.push(...brief[group].map((point) => `- ${point.text}${cite(point.sectionIds)}`), '');
  }

  if (brief.sectionNotes.length > 0) {
    lines.push('## Section by section', '');
    for (const note of brief.sectionNotes) {
      const section = note.sectionId ? sectionById(brief, note.sectionId) : undefined;
      lines.push(section ? `### [${sectionLabel(section)}](${section.url})` : `### ${note.heading}`, '');
      lines.push(...note.points.map((point) => `- ${point}`), '');
    }
  }

  if (figures.length > 0) {
    lines.push('## Figures and tables', '');
    for (const figure of figures) {
      const name = figureName(figure);
      lines.push(`- **[${name}](${figure.url})**: ${figure.caption.replace(/\s+/g, ' ')}`);
      const note = deck?.figureNotes[figure.id];
      if (note) lines.push(`  *In plain English:* ${note}`);
      lines.push(...figure.images.map((image, index) => `  ![${name}${figure.images.length > 1 ? ` (${index + 1})` : ''}](${image})`));
    }
    lines.push('');
  }

  if (deck && deck.slides.length > 0) {
    lines.push('## Slides', '');
    deck.slides.forEach((slide, index) => {
      lines.push(`### ${index + 1}. ${slide.title}${cite(slide.sectionIds)}`, '');
      lines.push(...slide.points.map((point) => `- ${point}`), '');
      lines.push(`> ${slide.narration}`, '');
    });
  }

  if (brief.keyTerms.length > 0) {
    lines.push('## Key terms', '');
    lines.push(...brief.keyTerms.map((term) => `- **${term.term}**: ${term.definition}`), '');
  }

  lines.push(`---`, `_AI-generated brief, ${brief.generatedAt.slice(0, 10)}. Check claims against the paper._`, '');
  return lines.join('\n');
}
