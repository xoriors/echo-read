import { RateLimitedError, UpstreamError, ValidationError } from '../../../shared/domain/errors';
import { parseTimestamp, type VideoNotes } from '../../../shared/domain/videoNotes';
import {
  MAX_VIDEO_QUESTION_LENGTH,
  NOT_COVERED_ANSWER,
  type VideoAnswer,
  type VideoCitation,
} from '../../../shared/domain/videoQa';
import { VIDEO_PROMPT_VERSION, videoNotesQuestionPrompt, videoQuestionPrompt } from '../../domain/prompts';
import { cleanVideoText } from '../../domain/videoNotesValidation';
import type { ContentAnalyzer } from '../ports/contentAnalyzer';
import type { Logger } from '../ports/logger';
import type { VideoAnalysisCache } from '../ports/videoAnalysisCache';
import { VideoRequestBudget } from '../videoRequestBudget';
import { normalizeGoal, notesAsText, videoCacheKey } from './analyzeVideo';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** Seconds added on each side of the part the notes point to, so the answer is not cut off. */
const CLIP_PADDING_SECONDS = 30;
/** Past this length the whole video is looked at in low detail, to stay within one request. */
const LOW_DETAIL_FROM_SECONDS = 45 * 60;

const CITATION = {
  type: 'object',
  properties: { t: { type: 'string', description: 'minutes and seconds, like 12:22' }, quote: { type: 'string' } },
  required: ['t', 'quote'],
};

const FROM_NOTES_SCHEMA = {
  type: 'object',
  properties: {
    covered: { type: 'boolean' },
    answer: { type: 'string' },
    citations: { type: 'array', items: CITATION },
    lookAt: {
      type: 'object',
      nullable: true,
      properties: {
        start: { type: 'string', description: 'minutes and seconds' },
        end: { type: 'string', description: 'minutes and seconds' },
      },
    },
  },
  required: ['covered', 'answer', 'citations'],
};

const FROM_VIDEO_SCHEMA = {
  type: 'object',
  properties: {
    covered: { type: 'boolean' },
    answer: { type: 'string' },
    citations: { type: 'array', items: CITATION },
  },
  required: ['covered', 'answer', 'citations'],
};

export interface AskVideoCommand {
  videoId: string;
  question: string;
  /** The goal the notes were made with; its notes are used when there are no generic ones. */
  goal?: string | null;
}

interface ParsedAnswer {
  covered: boolean;
  answer: string;
  citations: VideoCitation[];
  lookAt: { start: number; end: number } | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAnswer(text: string, limit: number | null): ParsedAnswer | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data) || typeof data.answer !== 'string') return null;
  const inside = (t: number): boolean => Number.isFinite(t) && t >= 0 && (limit === null || t <= limit);
  const citations = (Array.isArray(data.citations) ? data.citations : [])
    .filter(isRecord)
    .map((citation) => ({ t: parseTimestamp(citation.t), quote: typeof citation.quote === 'string' ? cleanVideoText(citation.quote) : '' }))
    .filter((citation) => inside(citation.t))
    .map((citation) => ({ ...citation, t: Math.round(citation.t) }))
    .sort((a, b) => a.t - b.t);
  let lookAt: ParsedAnswer['lookAt'] = null;
  if (isRecord(data.lookAt)) {
    const start = parseTimestamp(data.lookAt.start);
    const end = parseTimestamp(data.lookAt.end);
    if (inside(start) && inside(end) && start < end) lookAt = { start, end };
  }
  return { covered: data.covered === true, answer: cleanVideoText(data.answer), citations, lookAt };
}

/**
 * Answers a question about a video in two tiers, cheapest first.
 *
 * The saved notes are asked first, as text: most questions are about what
 * the notes already say, and that costs no video tokens. Only when the notes
 * do not cover it is the video itself sent, clipped to the part the notes
 * point to when they point anywhere.
 */
export class AskVideoUseCase {
  private readonly videoBudget = new VideoRequestBudget();

  constructor(
    /** Text only, for the notes. */
    private readonly notesAnalyzer: ContentAnalyzer,
    /** Watches the video; must accept YouTube links. */
    private readonly videoAnalyzer: ContentAnalyzer,
    private readonly cache: VideoAnalysisCache,
    private readonly logger: Logger,
  ) {}

  async execute({ videoId, question, goal }: AskVideoCommand): Promise<VideoAnswer> {
    if (!VIDEO_ID.test(videoId)) throw new ValidationError('This is not a YouTube video id');
    const asked = question?.replace(/\s+/g, ' ').trim() ?? '';
    if (!asked) throw new ValidationError('Please type a question.');
    if (asked.length > MAX_VIDEO_QUESTION_LENGTH) {
      throw new ValidationError(`Keep the question under ${MAX_VIDEO_QUESTION_LENGTH} characters.`);
    }

    const saved = await this.savedNotes(videoId, normalizeGoal(goal));
    const duration = saved?.duration ?? null;
    let lookAt: ParsedAnswer['lookAt'] = null;

    if (saved) {
      const fromNotes = await this.fromNotes(saved.notes, asked, duration);
      if (fromNotes?.covered && fromNotes.citations.length > 0) {
        this.logger.info('Video question answered from the notes', { videoId });
        return { answer: fromNotes.answer, covered: true, citations: fromNotes.citations, from: 'notes' };
      }
      lookAt = fromNotes?.lookAt ?? null;
    }

    const wait = this.videoBudget.take();
    if (wait) throw new RateLimitedError('Too many questions that need the video. Please try again shortly.', 429, wait);

    const clip = lookAt
      ? { start: Math.max(0, lookAt.start - CLIP_PADDING_SECONDS), end: lookAt.end + CLIP_PADDING_SECONDS }
      : null;
    if (clip && duration !== null) clip.end = Math.min(clip.end, duration);
    let answer = await this.fromVideo(videoId, asked, clip, duration);
    // The notes only guessed where to look; a miss there says nothing about the rest of the video.
    if (clip && (!answer.covered || answer.citations.length === 0)) {
      answer = await this.fromVideo(videoId, asked, null, duration);
    }

    // An answer must rest on a moment of the video, or say the video has none.
    if (!answer.covered || answer.citations.length === 0) {
      const said = answer.answer && !answer.covered ? answer.answer : '';
      return { answer: said || NOT_COVERED_ANSWER, covered: false, citations: [], from: 'video' };
    }
    return { answer: answer.answer, covered: true, citations: answer.citations, from: 'video' };
  }

  private async fromVideo(
    videoId: string,
    question: string,
    clip: { start: number; end: number } | null,
    duration: number | null,
  ): Promise<ParsedAnswer> {
    this.logger.info('Sending the video to the model for a question', { videoId, clipped: clip !== null });
    const result = await this.videoAnalyzer.analyze({
      prompt: videoQuestionPrompt(question, clip),
      videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
      ...(clip ? { videoClip: clip } : {}),
      ...(!clip && duration !== null && duration > LOW_DETAIL_FROM_SECONDS ? { videoDetail: 'low' as const } : {}),
      responseSchema: FROM_VIDEO_SCHEMA,
    });
    const answer = result.incomplete ? null : parseAnswer(result.text, duration);
    if (!answer) throw new UpstreamError('The AI could not answer that. Please try again.', 502);
    return answer;
  }

  private async fromNotes(notes: VideoNotes, question: string, duration: number | null): Promise<ParsedAnswer | null> {
    const withHours = (duration ?? 0) >= 3600 || notes.sections.some((section) => section.end >= 3600);
    try {
      const result = await this.notesAnalyzer.analyze({
        prompt: videoNotesQuestionPrompt(notesAsText(notes, withHours), question),
        responseSchema: FROM_NOTES_SCHEMA,
      });
      return result.incomplete ? null : parseAnswer(result.text, duration);
    } catch (error) {
      // The video can still answer; the notes were only the cheap way.
      this.logger.warn('Could not answer from the notes; asking the video', { reason: (error as Error).message });
      return null;
    }
  }

  private async savedNotes(videoId: string, goal: string | null): Promise<{ notes: VideoNotes; duration: number | null } | null> {
    const keys = goal ? [videoId, videoCacheKey(videoId, goal)] : [videoId];
    for (const key of keys) {
      try {
        const cached = await this.cache.get(key, VIDEO_PROMPT_VERSION);
        if (cached) return { notes: cached.analysis.notes, duration: cached.durationSeconds };
      } catch {
        // A broken cache only means the video is asked directly.
      }
    }
    return null;
  }
}
