/** Base64 → bytes, for audio payloads that travel as JSON strings. */
export function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Sample rate of the PCM the speech gateway delivers. */
export const NARRATION_SAMPLE_RATE = 24_000;
export const BYTES_PER_SAMPLE = 2;
const INT16_FULL_SCALE = 32768;

/** Signed 16-bit samples as floats, -1 to 1. */
export function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / BYTES_PER_SAMPLE));
  const samples = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / INT16_FULL_SCALE;
  return samples;
}

/** The inverse of {@link pcm16ToFloat}: the same samples come back exactly. */
export function floatToPcm16(samples: Float32Array): Uint8Array {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    pcm[i] = Math.max(-INT16_FULL_SCALE, Math.min(INT16_FULL_SCALE - 1, Math.round(samples[i] * INT16_FULL_SCALE)));
  }
  return new Uint8Array(pcm.buffer);
}

/**
 * The 44 bytes that turn raw mono 16-bit PCM into a WAV file.
 *
 * The synthesizer returns headerless samples, which no media element will
 * play. Putting this in front of them is all it takes: nothing is re-encoded.
 */
export function wavHeader(pcmByteLength: number, sampleRate: number): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const tag = (at: number, text: string): void => {
    for (let i = 0; i < text.length; i++) header[at + i] = text.charCodeAt(i);
  };

  tag(0, 'RIFF');
  view.setUint32(4, 36 + pcmByteLength, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * BYTES_PER_SAMPLE, true);
  view.setUint16(32, BYTES_PER_SAMPLE, true);
  view.setUint16(34, BYTES_PER_SAMPLE * 8, true);
  tag(36, 'data');
  view.setUint32(40, pcmByteLength, true);
  return header;
}
