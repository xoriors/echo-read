/**
 * Per-job Gemini models, and speech audio from any model generation.
 *
 * Each job (reading, briefs, ranking, study, chat) has its own model chain
 * with its own override, and the 3.8 speech models' WAV answers reach the
 * browser as the same 24 kHz PCM the older models sent.
 */
import type { GeminiClientProvider } from '../src/server/adapters/outbound/gemini/geminiClient';
import {
  DEFAULT_TEXT_MODELS_BY_TASK,
  DEFAULT_THINKING_BY_TASK,
  DEFAULT_TTS_MODEL_CHAIN,
  TEXT_TASKS,
  textModelsFor,
  textModelsVariable,
} from '../src/server/adapters/outbound/gemini/geminiModels';
import { GeminiSpeechSynthesizer } from '../src/server/adapters/outbound/gemini/geminiSpeechSynthesizer';
import {
  TARGET_SAMPLE_RATE,
  normalizeSpeechAudio,
  rateFromMimeType,
  resample,
} from '../src/server/adapters/outbound/gemini/speechAudio';
import type { Logger } from '../src/server/application/ports/logger';
import { loadServerConfig } from '../src/server/config/environment';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};
const silent: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

// --- Model chains ---------------------------------------------------------------
check(DEFAULT_TEXT_MODELS_BY_TASK.brief[0] === 'gemini-4-hydrogen' && DEFAULT_TEXT_MODELS_BY_TASK.chat[0] === 'gemini-4-hydrogen', 'briefs and chat lead with Gemini 4 Hydrogen');
check(DEFAULT_TEXT_MODELS_BY_TASK.reading[0] === 'gemini-3.8-flash', 'high-volume reading leads with 3.8 Flash');
check(DEFAULT_TEXT_MODELS_BY_TASK.ranking[0] === 'gemini-3.5-flash-lite', 'ranking leads with the fast lite model');
check(
  TEXT_TASKS.every((task) => DEFAULT_TEXT_MODELS_BY_TASK[task].at(-1) === 'gemini-2.5-flash'),
  'every text chain ends on the last known-good model',
);
check(DEFAULT_TTS_MODEL_CHAIN[0] === 'gemini-3.8-flash-lite-tts', 'narration leads with the fast 3.8 voice model');
check(textModelsVariable('brief') === 'GEMINI_BRIEF_MODELS', 'each job has its own variable');

check(
  textModelsFor('brief', { byTask: { brief: ['x'] }, shared: ['y'] }).join() === 'x',
  "a job's own override wins",
);
check(textModelsFor('ranking', { byTask: { brief: ['x'] }, shared: ['y'] }).join() === 'y', 'then the shared override');
check(
  textModelsFor('ranking', { byTask: {}, shared: [] }) === DEFAULT_TEXT_MODELS_BY_TASK.ranking,
  'then the defaults',
);

{
  const config = loadServerConfig({
    NODE_ENV: 'test',
    GEMINI_BRIEF_MODELS: ' gemini-4-argon , gemini-3.8-flash ',
    GEMINI_TEXT_MODELS: 'gemini-3.6-flash',
  } as NodeJS.ProcessEnv);
  check(config.geminiTaskModels.brief?.join() === 'gemini-4-argon,gemini-3.8-flash', 'per-job variables are read and trimmed');
  check(config.geminiTaskModels.ranking === undefined, 'unset jobs are left to the shared chain');
  check(config.geminiTextModels.join() === 'gemini-3.6-flash', 'the shared variable still works');
}

// --- Speech audio ---------------------------------------------------------------
function wav(samples: number[], { sampleRate = 24_000, channels = 1, bits = 16, format = 1, extra = false } = {}): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, i) => data.writeInt16LE(sample, i * 2));
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(format, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * channels * (bits / 8), 8);
  fmt.writeUInt16LE(channels * (bits / 8), 12);
  fmt.writeUInt16LE(bits, 14);
  const chunk = (id: string, body: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.write(id, 0, 'ascii');
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body, body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const body = Buffer.concat([
    Buffer.from('WAVE', 'ascii'),
    chunk('fmt ', fmt),
    ...(extra ? [chunk('LIST', Buffer.from('abc', 'ascii'))] : []),
    chunk('data', data),
  ]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

const pcmOf = (base64: string): number[] => {
  const bytes = Buffer.from(base64, 'base64');
  return Array.from({ length: bytes.length / 2 }, (_, i) => bytes.readInt16LE(i * 2));
};

{
  const raw = Buffer.alloc(8);
  [1, -2, 300, -400].forEach((sample, i) => raw.writeInt16LE(sample, i * 2));
  const base64 = raw.toString('base64');
  check(normalizeSpeechAudio(base64, 'audio/L16;codec=pcm;rate=24000') === base64, 'raw 24 kHz PCM passes through untouched');
  check(normalizeSpeechAudio(base64, undefined) === base64, 'and so does PCM with no declared rate');
}

check(
  pcmOf(normalizeSpeechAudio(wav([5, -6, 700]).toString('base64'), 'audio/wav')).join() === '5,-6,700',
  'a 24 kHz WAV loses its header and keeps its samples',
);
check(
  pcmOf(normalizeSpeechAudio(wav([5, -6, 700], { extra: true }).toString('base64'), 'audio/wav')).join() === '5,-6,700',
  'chunks before the data are skipped',
);
check(
  pcmOf(normalizeSpeechAudio(wav([100, 300, -100, -300], { channels: 2 }).toString('base64'), 'audio/wav')).join() === '200,-200',
  'stereo is mixed down to mono',
);
{
  const out = pcmOf(normalizeSpeechAudio(wav(Array.from({ length: 480 }, () => 1000), { sampleRate: 48_000 }).toString('base64'), 'audio/wav'));
  check(out.length === 240 && out.every((sample) => sample === 1000), 'a 48 kHz WAV is resampled to 24 kHz');
}
{
  let refused = false;
  try {
    normalizeSpeechAudio(wav([1, 2], { bits: 8 }).toString('base64'), 'audio/wav');
  } catch {
    refused = true;
  }
  check(refused, 'audio that is not 16-bit PCM is refused, not played as noise');
}
{
  let refused = false;
  try {
    normalizeSpeechAudio(wav([]).toString('base64'), 'audio/wav');
  } catch {
    refused = true;
  }
  check(refused, 'a WAV with no samples is refused, so the next model is tried');
}
check(rateFromMimeType('audio/L16;rate=16000') === 16_000 && rateFromMimeType('audio/wav') === TARGET_SAMPLE_RATE, 'the rate is read from the MIME type');
check(resample(Int16Array.from([0, 100]), 12_000, 24_000).join() === '0,50,100,100', 'upsampling interpolates');

{
  const clients = {
    get: () => ({
      models: {
        generateContent: async () => ({
          candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: wav([9, 8, 7]).toString('base64') } }] } }],
        }),
      },
    }),
  } as unknown as GeminiClientProvider;
  const speech = await new GeminiSpeechSynthesizer(clients, silent, ['gemini-3.8-flash-lite-tts']).synthesize('Hi', 'Kore');
  check(pcmOf(speech.base64Audio).join() === '9,8,7' && speech.model === 'gemini-3.8-flash-lite-tts', 'the synthesizer hands the browser PCM from a WAV model');
}

// --- Think harder is a job like the others ----------------------------------
check(DEFAULT_TEXT_MODELS_BY_TASK.deep[0] === 'gemini-4-argon', 'Think harder starts on Argon');
check(textModelsVariable('deep') === 'GEMINI_DEEP_MODELS', 'and is overridden with GEMINI_DEEP_MODELS, as before');
check(DEFAULT_THINKING_BY_TASK.deep === 'high', 'at high effort');

console.log(failures.length === 0 ? '\nall passed' : `\n${failures.length} failed`);
if (failures.length > 0) process.exit(1);
