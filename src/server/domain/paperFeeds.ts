import { parseArxivId } from '../../shared/domain/arxiv';
import type { DiscoveredPaper, PaperCandidate } from '../../shared/domain/paperDiscovery';
import type { ArxivRecord } from './arxivAtom';
import type { Prompt } from './prompts';

/**
 * Feeds of recent papers, merged and ranked.
 *
 * Pure functions over what the feeds returned: the adapters fetch, this decides
 * what counts as the same paper and what order to show them in.
 */

/** Most papers the model is asked to rank at once; abstracts are long. */
export const MAX_RANKED_CANDIDATES = 60;

/** Abstract characters per candidate shown to the ranker. */
const RANKING_ABSTRACT_CHARACTERS = 700;

interface HuggingFaceDailyEntry {
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    authors?: Array<{ name?: string; hidden?: boolean }>;
    upvotes?: number;
    publishedAt?: string;
    githubRepo?: string;
  };
  title?: string;
  summary?: string;
  publishedAt?: string;
  numComments?: number;
}

/** `huggingface.co/api/daily_papers`. Entries without an arXiv id are skipped. */
export function parseHuggingFaceDaily(json: unknown): PaperCandidate[] {
  if (!Array.isArray(json)) return [];

  const candidates: PaperCandidate[] = [];
  for (const entry of json as HuggingFaceDailyEntry[]) {
    const paper = entry?.paper;
    const id = parseArxivId(String(paper?.id ?? ''));
    const title = squash(paper?.title ?? entry?.title ?? '');
    if (!id || !title) continue;

    candidates.push({
      arxivId: id.id,
      title,
      authors: (paper?.authors ?? []).filter((author) => !author?.hidden).map((author) => squash(author?.name ?? '')).filter(Boolean),
      abstract: squash(paper?.summary ?? entry?.summary ?? ''),
      publishedAt: paper?.publishedAt ?? entry?.publishedAt ?? null,
      feeds: ['huggingface'],
      upvotes: typeof paper?.upvotes === 'number' ? paper.upvotes : null,
      comments: typeof entry?.numComments === 'number' ? entry.numComments : null,
      codeUrl: typeof paper?.githubRepo === 'string' && /^https:\/\//.test(paper.githubRepo) ? paper.githubRepo : null,
      categories: [],
    });
  }
  return candidates;
}

export function candidateFromArxiv(record: ArxivRecord): PaperCandidate {
  return {
    arxivId: record.arxivId,
    title: record.title,
    authors: record.authors,
    abstract: record.abstract,
    publishedAt: record.published,
    feeds: ['arxiv'],
    upvotes: null,
    comments: null,
    codeUrl: record.codeUrl,
    categories: record.categories,
  };
}

/**
 * One entry per paper, however many feeds listed it.
 *
 * Fields are filled from whichever feed has them — upvotes only exist on
 * Hugging Face, categories only on arXiv — and the feeds a paper was found in
 * are kept, because "trending on Hugging Face *and* new in cs.CL" is itself a
 * signal.
 */
export function mergeCandidates(lists: readonly (readonly PaperCandidate[])[]): PaperCandidate[] {
  const byId = new Map<string, PaperCandidate>();

  for (const list of lists) {
    for (const candidate of list) {
      const existing = byId.get(candidate.arxivId);
      if (!existing) {
        byId.set(candidate.arxivId, { ...candidate, feeds: [...candidate.feeds] });
        continue;
      }
      byId.set(candidate.arxivId, {
        ...existing,
        abstract: existing.abstract || candidate.abstract,
        authors: existing.authors.length ? existing.authors : candidate.authors,
        publishedAt: existing.publishedAt ?? candidate.publishedAt,
        feeds: [...new Set([...existing.feeds, ...candidate.feeds])],
        upvotes: existing.upvotes ?? candidate.upvotes,
        comments: existing.comments ?? candidate.comments,
        codeUrl: existing.codeUrl ?? candidate.codeUrl,
        categories: [...new Set([...existing.categories, ...candidate.categories])],
      });
    }
  }

  return [...byId.values()];
}

/**
 * Popularity order, used to pick what the model ranks and as the fallback
 * order when it cannot: listed in more feeds first, then upvotes, then newest.
 */
export function byPopularity(left: PaperCandidate, right: PaperCandidate): number {
  return (
    right.feeds.length - left.feeds.length ||
    (right.upvotes ?? -1) - (left.upvotes ?? -1) ||
    (right.publishedAt ?? '').localeCompare(left.publishedAt ?? '')
  );
}

export const PAPER_RANKING_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    rankings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          arxivId: { type: 'string' },
          score: { type: 'integer' },
          why: { type: 'string' },
        },
        required: ['arxivId', 'score', 'why'],
      },
    },
  },
  required: ['rankings'],
} as const;

export interface RawRanking {
  rankings: Array<{ arxivId: string; score: number; why: string }>;
}

/**
 * Asks how much each paper deserves this reader's attention.
 *
 * The scale is anchored so scores mean something across runs, and the model
 * is told that popularity is evidence, not the answer: a paper with three
 * upvotes squarely on the reader's interests beats a viral one beside them.
 */
export function paperRankingPrompt(interests: string, candidates: readonly PaperCandidate[]): Prompt {
  const list = candidates
    .map((candidate) => {
      const signals = [
        candidate.upvotes !== null ? `${candidate.upvotes} upvotes on Hugging Face` : null,
        candidate.categories.length ? candidate.categories.slice(0, 4).join(', ') : null,
        candidate.codeUrl ? 'has code' : null,
      ].filter(Boolean);
      const abstract = candidate.abstract.slice(0, RANKING_ABSTRACT_CHARACTERS);
      return `[${candidate.arxivId}] ${candidate.title}${signals.length ? ` (${signals.join('; ')})` : ''}\n${abstract}`;
    })
    .join('\n\n');

  return {
    systemInstruction: [
      'You triage new research papers for one busy, technical reader.',
      'You judge each paper only from its title, abstract and the signals given.',
      'You are selective: most papers are not worth this reader’s time, and saying so is the job.',
    ].join(' '),
    userPrompt: `The reader's interests: ${interests}

Score every paper below from 0 to 10 for how much it deserves this reader's attention, and say why in one short sentence (under 20 words) that names what is new or useful in it for them.

Scale: 9-10 a must-read squarely on their interests with a substantial result; 6-8 relevant and solid; 3-5 adjacent or incremental; 0-2 off-topic.
Popularity is evidence of quality, not of relevance: rank by fit to the interests first.
Return JSON matching the supplied schema, one entry per paper, using the id in square brackets exactly.

Papers:
${list}`,
  };
}

/**
 * Applies the model's scores to the shortlist.
 *
 * Scores for ids that were not on the list are ignored, papers the model
 * skipped keep a null score and sink below the scored ones, and scores are
 * clamped to the scale — a schema says "integer", not "between 0 and 10".
 */
export function applyRanking(candidates: readonly PaperCandidate[], raw: RawRanking | null): DiscoveredPaper[] {
  const scores = new Map<string, { score: number; why: string }>();
  for (const ranking of raw?.rankings ?? []) {
    const id = parseArxivId(String(ranking?.arxivId ?? ''))?.id;
    if (!id || scores.has(id) || typeof ranking.score !== 'number' || !Number.isFinite(ranking.score)) continue;
    scores.set(id, { score: Math.max(0, Math.min(10, Math.round(ranking.score))), why: squash(String(ranking.why ?? '')) });
  }

  return candidates
    .map((candidate): DiscoveredPaper => {
      const ranked = scores.get(candidate.arxivId);
      return { ...candidate, score: ranked?.score ?? null, why: ranked?.why || null };
    })
    .sort((left, right) => (right.score ?? -1) - (left.score ?? -1) || byPopularity(left, right));
}

function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
