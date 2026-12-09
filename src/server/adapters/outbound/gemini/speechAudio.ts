/**
 * Brings whatever a Gemini speech model returns to the one format the browser
 * decodes: 16-bit mono PCM at {@link TARGET_SAMPLE_RATE}, base64-encoded.
 *
 * Older TTS models answer with headerless `audio/L16;rate=24000`. The 3.8
 * models answer with a WAV file by default. Both are accepted here, so a
 * fallback between generations does not change what the client receives.
 */

export const TARGET_SAMPLE_RATE = 24_000;

export interface PcmAudio {
  /** Little-endian signed 16-bit samples, one channel. */
  samples: Int16Array;
  sampleRate: number;
}

export class UnsupportedSpeechAudioError extends Error {}

/** Normalises one inline audio part to base64 PCM at the target rate. */
export function normalizeSpeechAudio(base64Audio: string, mimeType: string | undefined): string {
  // The common case, raw PCM already at the target rate, passes through
  // without decoding the clip: 16 base64 characters hold the 12-byte header.
  const wav = isWav(Buffer.from(base64Audio.slice(0, 16), 'base64'));
  // Headerless audio is only trusted as PCM when it says so (or says nothing,
  // as the older models may): MP3 or Ogg played as samples is loud noise.
  if (!wav && mimeType && !RAW_PCM_MIME.test(mimeType)) {
    throw new UnsupportedSpeechAudioError(`Unsupported speech audio type: ${mimeType}.`);
  }
  const rawRate = rateFromMimeType(mimeType);
  if (!wav && rawRate === TARGET_SAMPLE_RATE) return base64Audio;

  const bytes = Buffer.from(base64Audio, 'base64');
  const audio = wav ? readWav(bytes) : readRawPcm(bytes, rawRate);
  const resampled = resample(audio.samples, audio.sampleRate, TARGET_SAMPLE_RATE);
  return Buffer.from(resampled.buffer, resampled.byteOffset, resampled.byteLength).toString('base64');
}

/** MIME types that mean headerless 16-bit PCM. */
const RAW_PCM_MIME = /^audio\/(?:l16|pcm)\b/i;

function isWav(bytes: Buffer): boolean {
  return bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE';
}

/** `audio/L16;codec=pcm;rate=24000` → 24000; no rate means the documented 24 kHz. */
export function rateFromMimeType(mimeType: string | undefined): number {
  const match = /rate=(\d+)/i.exec(mimeType ?? '');
  const rate = match ? Number.parseInt(match[1], 10) : TARGET_SAMPLE_RATE;
  return rate > 0 ? rate : TARGET_SAMPLE_RATE;
}

function readRawPcm(bytes: Buffer, sampleRate: number): PcmAudio {
  return { samples: int16View(bytes, 0, bytes.length - (bytes.length % 2)), sampleRate };
}

/**
 * Reads a PCM WAV file: walks the chunks for `fmt ` and `data`, and mixes
 * stereo down to mono. Anything but 16-bit integer PCM is refused rather than
 * played as noise.
 */
export function readWav(bytes: Buffer): PcmAudio {
  let offset = 12;
  let format: { channels: number; sampleRate: number; bitsPerSample: number; audioFormat: number } | null = null;

  while (offset + 8 <= bytes.length) {
    const id = bytes.toString('ascii', offset, offset + 4);
    const declared = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    // Streamed WAVs may declare an unknown (0 or 0xFFFFFFFF) data size: read to the end.
    const size = id === 'data' && (declared === 0 || start + declared > bytes.length) ? bytes.length - start : declared;

    if (id === 'fmt ') {
      // A short or cut-off format chunk would otherwise throw a RangeError
      // that escapes as a bare 500 instead of an unsupported-audio answer.
      if (declared < 16 || start + 16 > bytes.length) {
        throw new UnsupportedSpeechAudioError('WAV audio has a truncated format chunk.');
      }
      format = {
        audioFormat: bytes.readUInt16LE(start),
        channels: bytes.readUInt16LE(start + 2),
        sampleRate: bytes.readUInt32LE(start + 4),
        bitsPerSample: bytes.readUInt16LE(start + 14),
      };
    } else if (id === 'data') {
      if (!format) throw new UnsupportedSpeechAudioError('WAV audio has no format chunk before its data.');
      // 1 is integer PCM; 0xFFFE (extensible) carries PCM in practice for these models.
      if (
        (format.audioFormat !== 1 && format.audioFormat !== 0xfffe) ||
        format.bitsPerSample !== 16 ||
        format.channels < 1 ||
        format.sampleRate < 1
      ) {
        throw new UnsupportedSpeechAudioError(
          `Unsupported WAV audio: format ${format.audioFormat}, ${format.bitsPerSample}-bit.`,
        );
      }
      const usable = size - (size % (2 * format.channels));
      // Nothing to play is a failed answer, so the next model gets its turn.
      if (usable === 0) throw new UnsupportedSpeechAudioError('WAV audio has no complete sample frames.');
      const interleaved = int16View(bytes, start, usable);
      return { samples: toMono(interleaved, format.channels), sampleRate: format.sampleRate };
    }

    offset = start + size + (size % 2);
  }

  throw new UnsupportedSpeechAudioError('WAV audio has no data chunk.');
}

/**
 * Copies into a fresh, aligned buffer, because a Buffer's offset need not be
 * 2-byte aligned. One memcpy; the samples are little-endian, as is every
 * platform Node runs this server on.
 */
function int16View(bytes: Buffer, start: number, length: number): Int16Array {
  const aligned = new Uint8Array(length);
  aligned.set(bytes.subarray(start, start + length));
  return new Int16Array(aligned.buffer);
}

function toMono(interleaved: Int16Array, channels: number): Int16Array {
  if (channels <= 1) return interleaved;
  const mono = new Int16Array(Math.floor(interleaved.length / channels));
  for (let frame = 0; frame < mono.length; frame++) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) sum += interleaved[frame * channels + channel];
    mono[frame] = Math.round(sum / channels);
  }
  return mono;
}

/** Linear interpolation: plenty for speech, and returns the input untouched when no change is needed. */
export function resample(samples: Int16Array, from: number, to: number): Int16Array {
  if (from === to || samples.length === 0) return samples;
  const length = Math.max(1, Math.round((samples.length * to) / from));
  const out = new Int16Array(length);
  const step = from / to;
  for (let i = 0; i < length; i++) {
    const position = i * step;
    const left = Math.floor(position);
    const right = Math.min(left + 1, samples.length - 1);
    const fraction = position - left;
    out[i] = Math.round(samples[Math.min(left, samples.length - 1)] * (1 - fraction) + samples[right] * fraction);
  }
  return out;
}
