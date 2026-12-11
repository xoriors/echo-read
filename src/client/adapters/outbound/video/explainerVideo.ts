import type { PaperBrief } from '../../../../shared/domain/paperBrief';
import type { PaperDeck } from '../../../../shared/domain/paperSlides';
import { VIDEO_FPS, VIDEO_HEIGHT, VIDEO_WIDTH, videoTimeline, type VideoTimeline } from '../../../../shared/domain/paperVideo';
import type { SpeechGateway } from '../../../application/ports/speechGateway';
import { NARRATION_SAMPLE_RATE } from '../audio/webAudioOutput';
import { VideoScene, type VideoAssets, type VideoPicture } from './videoScene';

/** A deck ready to watch or export: the scene, its clock, and its whole soundtrack. */
export interface PreparedVideo {
  scene: VideoScene;
  timeline: VideoTimeline;
  /** Mono samples at the narration rate, silence where nothing is said. */
  soundtrack: Float32Array;
}

/** Slides voiced at once; the speech service is happier with a few at a time. */
const SPEECH_CONCURRENCY = 3;

async function mapLimited<T, R>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await work(items[index], index);
      }
    }),
  );
  return results;
}

function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const samples = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
  return samples;
}

async function pictureOf(blob: Blob): Promise<VideoPicture> {
  if (blob.type === 'image/svg+xml') {
    // An SVG through an <img> is a picture only: nothing in it runs.
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } finally {
      URL.revokeObjectURL(url);
    }
    return { image, width: image.naturalWidth || 800, height: image.naturalHeight || 450 };
  }
  const bitmap = await createImageBitmap(blob);
  return { image: bitmap, width: bitmap.width, height: bitmap.height };
}

/**
 * The pictures the scenes draw. Fetched (arxiv.org allows it) rather than
 * hot-linked, so the canvas stays readable and can be exported. A picture
 * that fails is left out and its scene shows text only.
 */
async function loadAssets(deck: PaperDeck): Promise<VideoAssets> {
  const images = new Map<string, VideoPicture>();
  const diagrams = new Map<number, VideoPicture>();
  const urls = [...new Set(deck.slides.flatMap((slide) => slide.figure?.images.slice(0, 4) ?? []))].filter((url) => url.startsWith('https://arxiv.org/'));
  await Promise.all([
    ...urls.map(async (url) => {
      try {
        const response = await fetch(url);
        if (response.ok) images.set(url, await pictureOf(await response.blob()));
      } catch {
        // Left out.
      }
    }),
    ...deck.slides.map(async (slide, index) => {
      if (!slide.diagram) return;
      try {
        const { diagramSvg } = await import('../browser/diagramImage');
        const { svg } = await diagramSvg(slide.diagram.mermaid, false);
        diagrams.set(index, await pictureOf(new Blob([svg], { type: 'image/svg+xml' })));
      } catch {
        // Left out.
      }
    }),
  ]);
  return { images, diagrams };
}

/**
 * Voices every slide, loads the pictures, and lays out the clock.
 * `onProgress` hears how many slides are voiced so far.
 */
export async function prepareVideo(
  brief: PaperBrief,
  deck: PaperDeck,
  speech: SpeechGateway,
  voice: string,
  { captions, fontFamily, onProgress }: { captions: boolean; fontFamily: string; onProgress?: (done: number, total: number) => void },
): Promise<PreparedVideo> {
  let voiced = 0;
  const [clips, assets] = await Promise.all([
    mapLimited(deck.slides, SPEECH_CONCURRENCY, async (slide) => {
      const samples = pcm16ToFloat(await speech.synthesize(slide.narration, voice));
      onProgress?.(++voiced, deck.slides.length);
      return samples;
    }),
    loadAssets(deck),
  ]);
  const timeline = videoTimeline(
    deck,
    clips.map((clip) => clip.length / NARRATION_SAMPLE_RATE),
  );
  const soundtrack = new Float32Array(Math.ceil(timeline.duration * NARRATION_SAMPLE_RATE));
  for (const segment of timeline.segments) {
    if (segment.kind === 'slide') soundtrack.set(clips[segment.deckIndex], Math.floor(segment.speechStart * NARRATION_SAMPLE_RATE));
  }
  return { scene: new VideoScene(brief, deck, timeline, assets, { captions, fontFamily }), timeline, soundtrack };
}

/** Plays a prepared video's soundtrack and reports the time, which the frames follow. */
export class VideoPlayback {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private buffer: AudioBuffer | null = null;
  private gain: GainNode | null = null;
  private volume = 1;
  /** Context time at which the soundtrack's zero would have played. */
  private origin = 0;
  private pausedAt = 0;
  onEnded: (() => void) | null = null;

  constructor(private readonly soundtrack: Float32Array, private readonly duration: number) {}

  get playing(): boolean {
    return this.source !== null;
  }

  get time(): number {
    if (!this.source || !this.context) return this.pausedAt;
    return Math.min(this.duration, this.context.currentTime - this.origin);
  }

  async play(from = this.pausedAt): Promise<void> {
    this.stopSource();
    if (!this.context) {
      this.context = new AudioContext({ sampleRate: NARRATION_SAMPLE_RATE });
      this.gain = this.context.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') await this.context.resume();
    if (!this.buffer) {
      this.buffer = this.context.createBuffer(1, this.soundtrack.length, NARRATION_SAMPLE_RATE);
      this.buffer.copyToChannel(this.soundtrack as Float32Array<ArrayBuffer>, 0);
    }
    const start = Math.max(0, Math.min(from, this.duration - 0.05));
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    source.connect(this.gain!);
    source.onended = () => {
      if (this.source !== source) return;
      this.source = null;
      this.pausedAt = this.duration;
      this.onEnded?.();
    };
    this.origin = this.context.currentTime - start;
    source.start(0, start);
    this.source = source;
  }

  pause(): void {
    this.pausedAt = this.time;
    this.stopSource();
  }

  seek(to: number): void {
    const wasPlaying = this.playing;
    this.pausedAt = Math.max(0, Math.min(to, this.duration));
    if (wasPlaying) void this.play(this.pausedAt);
  }

  /** Gain, 0–1, for the soundtrack now and after. The exported file is unaffected. */
  setVolume(volume: number): void {
    this.volume = volume;
    if (this.gain) this.gain.gain.value = volume;
  }

  close(): void {
    this.stopSource();
    void this.context?.close().catch(() => undefined);
    this.context = null;
    this.gain = null;
  }

  private stopSource(): void {
    const source = this.source;
    this.source = null;
    if (!source) return;
    try {
      source.stop();
    } catch {
      // Already stopped.
    }
    source.disconnect();
  }
}

/** True when this browser can encode a video file at all. */
export function canExportVideo(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined';
}

/**
 * Encodes a prepared video in the browser: every frame drawn off screen at
 * 30 fps, the soundtrack alongside. MP4 (H.264 and AAC) where the browser
 * can make it, otherwise WebM. Mediabunny loads on first use.
 */
export async function exportVideo(
  prepared: PreparedVideo,
  { onProgress, signal }: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<{ blob: Blob; extension: 'mp4' | 'webm' }> {
  const media = await import('mediabunny');
  const size = { width: VIDEO_WIDTH, height: VIDEO_HEIGHT };
  const mp4Video = await media.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], size);
  const mp4Audio = await media.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 1, sampleRate: 48_000 });
  const useMp4 = mp4Video !== null && mp4Audio !== null;
  const videoCodec = useMp4 ? mp4Video : await media.getFirstEncodableVideoCodec(['vp9', 'vp8', 'av1'], size);
  const audioCodec = useMp4 ? mp4Audio : await media.getFirstEncodableAudioCodec(['opus', 'vorbis'], { numberOfChannels: 1, sampleRate: 48_000 });
  if (!videoCodec || !audioCodec) throw new Error('This browser cannot make video files. Try Chrome, Edge or Safari.');

  const canvas = new OffscreenCanvas(VIDEO_WIDTH, VIDEO_HEIGHT);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas to draw the video on.');

  const output = new media.Output({
    format: useMp4 ? new media.Mp4OutputFormat({ fastStart: 'in-memory' }) : new media.WebMOutputFormat(),
    target: new media.BufferTarget(),
  });
  const video = new media.CanvasSource(canvas, { codec: videoCodec, quality: media.QUALITY_HIGH, keyFrameInterval: 2 });
  const audio = new media.AudioBufferSource({ codec: audioCodec, bitrate: media.QUALITY_HIGH });
  output.addVideoTrack(video, { frameRate: VIDEO_FPS });
  output.addAudioTrack(audio);
  await output.start();

  try {
    // The soundtrack, resampled to 48 kHz, which every audio encoder takes.
    const offline = new OfflineAudioContext(1, Math.ceil(prepared.timeline.duration * 48_000), 48_000);
    const buffer = offline.createBuffer(1, prepared.soundtrack.length, NARRATION_SAMPLE_RATE);
    buffer.copyToChannel(prepared.soundtrack as Float32Array<ArrayBuffer>, 0);
    const source = offline.createBufferSource();
    source.buffer = buffer;
    source.connect(offline.destination);
    source.start();
    await audio.add(await offline.startRendering());
    audio.close();

    const frames = Math.ceil(prepared.timeline.duration * VIDEO_FPS);
    for (let frame = 0; frame < frames; frame++) {
      if (signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
      const time = frame / VIDEO_FPS;
      prepared.scene.draw(ctx, time);
      await video.add(time, 1 / VIDEO_FPS);
      if (frame % 15 === 0) onProgress?.(frame / frames);
    }
    video.close();
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  }
  onProgress?.(1);
  const bytes = output.target.buffer;
  if (!bytes) throw new Error('The video came out empty.');
  return { blob: new Blob([bytes], { type: useMp4 ? 'video/mp4' : 'video/webm' }), extension: useMp4 ? 'mp4' : 'webm' };
}
