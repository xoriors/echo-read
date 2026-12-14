import { MediaResolution, ThinkingLevel, type Part } from '@google/genai';

import { dedupeSources, groundingSourceOf, type GroundingSource } from '../../../../shared/domain/groundingSource';
import type {
  AnalysisRequest,
  AnalysisResult,
  ContentAnalyzer,
  ThinkingEffort,
} from '../../../application/ports/contentAnalyzer';
import type { Logger } from '../../../application/ports/logger';
import type { GeminiClientProvider } from './geminiClient';
import { mapGeminiError, mapGeminiVideoError } from './geminiErrorMapper';
import { DEFAULT_TEXT_MODELS_BY_TASK } from './geminiModels';
import { callWithModelFallback } from './modelFallback';

interface GroundingChunk {
  web?: { uri?: string; title?: string };
}

/** Drives Google's Gemini models for every text-producing use case. */
export class GeminiContentAnalyzer implements ContentAnalyzer {
  constructor(
    private readonly clients: GeminiClientProvider,
    private readonly logger: Logger,
    /** Tried in order; each job's chain lives in `geminiModels`. */
    readonly models: readonly string[] = DEFAULT_TEXT_MODELS_BY_TASK.reading,
    /** The job's usual reasoning effort; unset leaves each model at its own default. */
    private readonly thinking?: ThinkingEffort,
  ) {}

  /** Models that refused `thinking`'s level once, so later calls do not ask again. */
  private readonly rejectsLevel = new Set<string>();

  async analyze({
    prompt,
    attachments = [],
    videoUrl,
    videoClip,
    videoDetail = 'default',
    useWebSearch = false,
    responseSchema,
    thinking = this.thinking,
  }: AnalysisRequest): Promise<AnalysisResult> {
    return callWithModelFallback({
      models: this.models,
      logger: this.logger,
      operationName: 'analyze',
      mapError: (error) =>
        videoUrl
          ? mapGeminiVideoError(error, 'Failed to process content with Gemini.')
          : mapGeminiError(error, 'Failed to process content with Gemini.'),
      operation: async (model) => {
        // The video goes first, then the files, then the question.
        const parts: Part[] = [
          ...(videoUrl ? [videoPart(videoUrl, videoClip, videoDetail)] : []),
          ...attachments.map(({ mimeType, data }) => ({ inlineData: { mimeType, data } })),
          { text: prompt.userPrompt },
        ];
        const request = (withThinking: boolean) =>
          this.clients.get().models.generateContent({
            model,
            contents: { parts },
            config: {
              systemInstruction: prompt.systemInstruction,
              ...(videoUrl && videoDetail === 'low' ? { mediaResolution: MediaResolution.MEDIA_RESOLUTION_LOW } : {}),
              ...(useWebSearch ? { tools: [{ googleSearch: {} }] } : {}),
              // Search and structured output are mutually exclusive in the API,
              // and nothing needs both: grounding is for prose, schemas are for
              // results that code consumes.
              ...(responseSchema && !useWebSearch
                ? { responseMimeType: 'application/json', responseSchema }
                : {}),
              ...(withThinking && thinking ? { thinkingConfig: { thinkingLevel: THINKING_LEVEL[thinking] } } : {}),
            },
          });

        // Models accept different levels (3.8 Flash has no "minimal"), and a
        // level a model rejects is a 400 that would fail the whole call.
        // The answer matters more than the effort setting: ask again without
        // it, and remember not to send that level to that model again.
        const levelKey = `${model}:${thinking}`;
        // Decided once, before the call: a concurrent call that sent the same
        // level and was refused must still get its retry.
        const sentThinking = Boolean(thinking) && !this.rejectsLevel.has(levelKey);
        let response;
        try {
          response = await request(sentThinking);
        } catch (error) {
          if (!sentThinking || !rejectsThinking(error)) throw error;
          this.rejectsLevel.add(levelKey);
          this.logger.warn('Model rejected the thinking level; retrying without it', { model, thinking });
          response = await request(false);
        }

        return {
          text: response.text?.trim() ?? '',
          sources: useWebSearch ? readGroundingSources(response) : [],
          incomplete: isIncomplete(response),
          model,
        };
      },
    });
  }
}

/** Frames per second sent for a low-detail video; talking heads lose little. */
const LOW_DETAIL_FPS = 0.5;

/** A YouTube video, optionally clipped to a part and sampled less often. */
function videoPart(fileUri: string, clip: AnalysisRequest['videoClip'], detail: 'low' | 'default'): Part {
  const metadata = {
    ...(clip ? { startOffset: `${Math.floor(clip.start)}s`, endOffset: `${Math.ceil(clip.end)}s` } : {}),
    ...(detail === 'low' ? { fps: LOW_DETAIL_FPS } : {}),
  };
  return Object.keys(metadata).length > 0 ? { fileData: { fileUri }, videoMetadata: metadata } : { fileData: { fileUri } };
}

const THINKING_LEVEL: Record<ThinkingEffort, ThinkingLevel> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

/** A 400 that names thinking: the model does not take this level (or any). */
function rejectsThinking(error: unknown): boolean {
  const mapped = mapGeminiError(error, '');
  return mapped.status === 400 && /thinking/i.test(mapped.message);
}

/** Finish reasons that mean the answer is whole. */
const COMPLETE_FINISH_REASONS = new Set(['STOP', 'FINISH_REASON_UNSPECIFIED']);

/**
 * Whether the reply was cut short. A blocked reply carries no text and the
 * SDK reports it as `undefined` rather than throwing, so without this a
 * block reads as an empty answer.
 */
function isIncomplete(response: unknown): boolean {
  const { promptFeedback, candidates } = response as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{ finishReason?: string }>;
  };

  if (promptFeedback?.blockReason) return true;
  const candidate = candidates?.[0];
  if (!candidate) return true;
  return !!candidate.finishReason && !COMPLETE_FINISH_REASONS.has(candidate.finishReason);
}

function readGroundingSources(response: unknown): GroundingSource[] {
  const candidate = (response as { candidates?: Array<{ groundingMetadata?: { groundingChunks?: GroundingChunk[] } }> })
    ?.candidates?.[0];

  const chunks = candidate?.groundingMetadata?.groundingChunks ?? [];

  return dedupeSources(
    chunks
      .map((chunk) => groundingSourceOf(chunk.web?.uri ?? '', chunk.web?.title || 'Unknown Source'))
      .filter((source) => !!source.uri),
  );
}
