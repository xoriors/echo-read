import React, { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

import { messageOf } from '../../../../../../shared/domain/errors';
import type { PaperBrief } from '../../../../../../shared/domain/paperBrief';
import { presentationFileName } from '../../../../../../shared/domain/paperPresentation';
import type { PaperDeck } from '../../../../../../shared/domain/paperSlides';
import { clockTime } from '../../../../../../shared/domain/paperVideo';
import { chatKey } from '../../../../../domain/paperChats';
import { downloadBlob } from '../../../../outbound/browser/browserApis';
import { VideoPlayback, canExportVideo, exportVideo, prepareVideo, type PreparedVideo } from '../../../../outbound/video/explainerVideo';
import { useContainer } from '../../ContainerContext';
import { CloseIcon, DownloadIcon, LoaderIcon, PauseIcon, PlayIcon } from '../icons';
import { VolumeControl } from '../VolumeControl';

/**
 * Videos already voiced, so closing and reopening (or watching again after an
 * export) costs no new speech. Keyed by paper version, deck and voice.
 */
const prepared = new Map<string, Promise<PreparedVideo>>();
const PREPARED_KEPT = 2;

const TOOL = { background: '#1e293b', borderColor: '#334155', color: '#f1f5f9' };
const TOOL_ON = { background: '#2563eb', borderColor: '#3b82f6', color: '#fff' };

interface PaperVideoProps {
  brief: PaperBrief;
  deck: PaperDeck;
  voice: string;
  onClose: () => void;
}

/**
 * The deck as a narrated explainer video, drawn on a canvas as it plays:
 * points arrive as the voice reaches them, diagrams draw in, results become
 * growing bar charts, captions follow the voice. Downloadable as MP4.
 *
 * Keys: Space play/pause, ←/→ five seconds, C captions, Esc close.
 */
export function PaperVideo({ brief, deck, voice, onClose }: PaperVideoProps): React.JSX.Element {
  const { speech, player, volume, createAudioOutput, mediaControls } = useContainer();
  const [video, setVideo] = useState<PreparedVideo | null>(null);
  const [voiced, setVoiced] = useState<{ done: number; total: number }>({ done: 0, total: deck.slides.length });
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [captions, setCaptions] = useState(true);
  const [exporting, setExporting] = useState<number | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const playback = useRef<VideoPlayback | null>(null);
  const abort = useRef<AbortController | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // Voice the slides and load the pictures; then start playing.
  useEffect(() => {
    // The page's own narration would talk over the video.
    player.pause();
    // Making the video takes a while. A phone keeps the page going for it, in
    // the background too, only while it is playing something.
    const speaker = createAudioOutput();
    const detachVolume = volume.attach(speaker);
    mediaControls.handle({ pause: () => speaker.stop() });
    speaker.hold();
    const key = `${chatKey(brief)}|${deck.madeAt}|${voice}`;
    let making = prepared.get(key);
    if (!making) {
      making = prepareVideo(brief, deck, speech, voice, {
        captions: true,
        fontFamily: getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif',
        onProgress: (done, total) => setVoiced({ done, total }),
      });
      making.catch(() => prepared.delete(key));
      prepared.set(key, making);
      while (prepared.size > PREPARED_KEPT) prepared.delete(prepared.keys().next().value!);
    }
    let cancelled = false;
    making
      .then((ready) => {
        if (cancelled) return;
        const audio = new VideoPlayback(ready.soundtrack, ready.timeline.duration, speaker, mediaControls);
        audio.onPlayingChange = setPlaying;
        playback.current = audio;
        setVideo(ready);
        void audio.play(0).catch(() => undefined);
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        speaker.stop();
        setError(messageOf(failure));
      });
    return () => {
      cancelled = true;
      detachVolume();
      speaker.stop();
      playback.current?.close();
      playback.current = null;
      abort.current?.abort();
    };
  }, [brief, createAudioOutput, deck, mediaControls, player, speech, voice, volume]);

  // Draw the frame for the playback's time, every animation frame.
  useEffect(() => {
    if (!video) return;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    let frame = 0;
    let shownSecond = -1;
    const tick = (): void => {
      const now = playback.current?.time ?? 0;
      video.scene.captions = captions;
      video.scene.draw(ctx, now);
      // The clock under the video moves in whole seconds; no need to re-render more.
      if (Math.floor(now * 4) !== shownSecond) {
        shownSecond = Math.floor(now * 4);
        setTime(now);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [video, captions]);

  useEffect(() => {
    root.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);

  const toggle = useCallback(() => {
    const audio = playback.current;
    if (!audio) return;
    if (audio.playing) audio.pause();
    else void audio.play(audio.time >= (video?.timeline.duration ?? 0) - 0.1 ? 0 : audio.time);
  }, [video]);
  const seek = useCallback((to: number) => {
    playback.current?.seek(to);
    setTime(to);
  }, []);

  const download = async (): Promise<void> => {
    if (!video || exporting !== null) return;
    playback.current?.pause();
    setError(null);
    setExported(null);
    setExporting(0);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const { blob, extension } = await exportVideo(video, { onProgress: setExporting, signal: controller.signal });
      downloadBlob(presentationFileName(brief, extension), blob);
      setExported(extension === 'mp4' ? 'MP4 downloaded.' : 'This browser cannot make MP4, so it was saved as WebM.');
    } catch (failure) {
      if (!controller.signal.aborted) setError(messageOf(failure));
    } finally {
      abort.current = null;
      setExporting(null);
    }
  };

  // Keys on the whole window, ahead of the page's own Space shortcut.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keys.current = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const onControl = (event.target as HTMLElement).closest('button, input, a') !== null;
    if (event.key === 'Escape') onClose();
    else if (event.key === ' ' && !onControl) toggle();
    else if (event.key === 'ArrowRight' && !(event.target instanceof HTMLInputElement)) seek(Math.min(time + 5, video?.timeline.duration ?? 0));
    else if (event.key === 'ArrowLeft' && !(event.target instanceof HTMLInputElement)) seek(Math.max(time - 5, 0));
    else if (event.key === 'c' || event.key === 'C') setCaptions((on) => !on);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => keys.current(event);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, []);

  const duration = video?.timeline.duration ?? 0;
  const stageStyle: CSSProperties = { width: 'min(100%, calc((100dvh - 7rem) * 16 / 9))', aspectRatio: '16 / 9', background: '#0f172a', position: 'relative' };

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`Explainer video: ${brief.paper.title}`}
      tabIndex={-1}
      className="flex flex-col items-center focus:outline-none"
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: '#000' }}
    >
      <div className="flex w-full flex-1 items-center justify-center p-2 sm:p-4" style={{ minHeight: 0 }}>
        <div style={stageStyle} className="overflow-hidden rounded-md shadow-2xl">
          <canvas
            ref={canvas}
            width={1920}
            height={1080}
            onClick={toggle}
            aria-label={video ? 'Explainer video. Click to play or pause.' : 'Explainer video, being made'}
            style={{ width: '100%', height: '100%', display: video ? 'block' : 'none', cursor: 'pointer' }}
          />
          {!video && (
            <div className="flex flex-col items-center justify-center gap-3" style={{ position: 'absolute', inset: 0, color: '#cbd5e1' }} role="status">
              {error ? (
                <p style={{ color: '#f87171' }}>{error}</p>
              ) : (
                <>
                  <span className="inline-flex h-8 w-8 [&>svg]:h-8 [&>svg]:w-8">
                    <LoaderIcon />
                  </span>
                  <p>
                    Recording the voice: slide {Math.min(voiced.done + 1, voiced.total)} of {voiced.total}…
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex w-full max-w-5xl items-center gap-3 px-4 pb-2" style={{ color: '#cbd5e1' }}>
        <button
          type="button"
          onClick={toggle}
          disabled={!video}
          aria-label={playing ? 'Pause' : 'Play'}
          className="flex items-center justify-center rounded-full border p-2 disabled:opacity-40"
          style={TOOL}
        >
          <span className="inline-flex h-5 w-5 [&>svg]:h-5 [&>svg]:w-5">{playing ? <PauseIcon /> : <PlayIcon />}</span>
        </button>
        <span className="text-sm tabular-nums">{clockTime(time)}</span>
        <input
          type="range"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.1}
          value={Math.min(time, duration)}
          onChange={(event) => seek(Number(event.target.value))}
          disabled={!video}
          aria-label="Position in the video"
          className="flex-1"
        />
        <span className="text-sm tabular-nums">{clockTime(duration)}</span>
        <VolumeControl sliderClassName="hidden sm:block w-20" buttonClassName="hover:text-white" />
      </div>

      <div className="flex w-full flex-wrap items-center justify-center gap-2 px-3 pb-3 text-sm" role="toolbar" aria-label="Video">
        <button
          type="button"
          onClick={() => setCaptions((on) => !on)}
          aria-pressed={captions}
          className="rounded-md border px-3 py-1.5 font-semibold"
          style={captions ? TOOL_ON : TOOL}
        >
          Captions
        </button>
        {canExportVideo() && (
          <button
            type="button"
            onClick={() => (exporting !== null ? abort.current?.abort() : void download())}
            disabled={!video}
            className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 font-semibold disabled:opacity-40"
            style={TOOL}
            title="Download the video as an MP4 file"
          >
            <span className="inline-flex h-4 w-4 [&>svg]:h-4 [&>svg]:w-4">{exporting !== null ? <LoaderIcon /> : <DownloadIcon />}</span>
            <span>{exporting !== null ? `Making MP4… ${Math.round(exporting * 100)}% · Stop` : 'MP4'}</span>
          </button>
        )}
        <button type="button" onClick={onClose} className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 font-semibold" style={TOOL}>
          <span className="inline-flex h-4 w-4 [&>svg]:h-4 [&>svg]:w-4">
            <CloseIcon />
          </span>
          <span>Close</span>
        </button>
      </div>
      {(exported || (error && video)) && (
        <p className="pb-2 text-sm" role={error ? 'alert' : 'status'} style={{ color: error ? '#f87171' : '#cbd5e1' }}>
          {error ?? exported}
        </p>
      )}
    </div>,
    document.body,
  );
}
