import { UpstreamError } from '../../../../shared/domain/errors';
import type { Logger } from '../../../application/ports/logger';
import type { SpeechSynthesizer, SynthesizedSpeech } from '../../../application/ports/speechSynthesizer';
import type { GeminiClientProvider } from './geminiClient';
import { mapGeminiError } from './geminiErrorMapper';
import { DEFAULT_TTS_MODEL_CHAIN } from './geminiModels';
import { callWithModelFallback } from './modelFallback';
import { TARGET_SAMPLE_RATE, UnsupportedSpeechAudioError, normalizeSpeechAudio } from './speechAudio';

export const DEFAULT_TTS_MODEL = DEFAULT_TTS_MODEL_CHAIN[0];

/**
 * Speech alternatives, tried in order. Generations differ in what they send
 * back (headerless PCM or a WAV file), so every answer is normalised to the
 * same 24 kHz PCM: falling back changes which voice model renders the audio
 * but not how the client has to decode it.
 */
export const DEFAULT_TTS_MODELS: readonly string[] = DEFAULT_TTS_MODEL_CHAIN;

/** Sample rate of the PCM stream the browser decodes. */
export const GEMINI_TTS_SAMPLE_RATE = TARGET_SAMPLE_RATE;

export class GeminiSpeechSynthesizer implements SpeechSynthesizer {
  readonly sampleRate = GEMINI_TTS_SAMPLE_RATE;

  constructor(
    private readonly clients: GeminiClientProvider,
    private readonly logger: Logger,
    private readonly models: readonly string[] = DEFAULT_TTS_MODELS,
  ) {}

  async synthesize(text: string, voiceName: string, preferredModel?: string): Promise<SynthesizedSpeech> {
    let renderedBy = '';

    const base64Audio = await callWithModelFallback({
      models: this.chainFor(preferredModel),
      logger: this.logger,
      operationName: 'synthesize',
      mapError: (error) => mapGeminiError(error, 'Failed to generate speech with Gemini.'),
      operation: async (model) => {
        const response = await this.clients.get().models.generateContent({
          model,
          contents: [{ parts: [{ text }] }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
          },
        });

        const inline = response.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
        if (!inline?.data) throw new UpstreamError('No audio data received from API.');

        let pcm: string;
        try {
          pcm = normalizeSpeechAudio(inline.data, inline.mimeType);
        } catch (error) {
          if (!(error instanceof UnsupportedSpeechAudioError)) throw error;
          this.logger.warn('Speech audio in an unsupported format', { model, mimeType: inline.mimeType, reason: error.message });
          throw new UpstreamError('The speech model returned audio in a format this app cannot play.');
        }

        renderedBy = model;
        return pcm;
      },
    });

    return { base64Audio, model: renderedBy };
  }

  /**
   * The configured chain, led by the model the caller asked for — when it is
   * one of ours, so a request cannot send us to a model nobody configured.
   *
   * Every part of a document should come from the model that rendered its
   * first one: the same voice name is a different voice on a different model,
   * and a change of voice mid-article is the seam a listener notices most.
   * It also means a busy model abandoned for one part is not marched through
   * again, retry by retry, for the next.
   */
  private chainFor(preferredModel: string | undefined): readonly string[] {
    if (!preferredModel || !this.models.includes(preferredModel)) return this.models;
    return [preferredModel, ...this.models.filter((model) => model !== preferredModel)];
  }
}
