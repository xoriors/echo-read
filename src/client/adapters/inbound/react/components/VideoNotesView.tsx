import React, { useEffect, useRef } from 'react';

import {
  formatTimestamp,
  notesLength,
  safeVideoResourceUrl,
  youtubeTimeLink,
  type VideoNotes,
  type VideoPoint,
} from '../../../../../shared/domain/videoNotes';
import type { VideoChunkProgress } from '../../../../../shared/domain/videoJobs';
import { FOLLOW_PAUSE_AFTER_SCROLL_MS, type ActiveNote } from '../../../../domain/videoFollow';
import { NoteText } from './video/NoteText';

interface VideoNotesViewProps {
  notes: VideoNotes;
  videoId: string;
  fontSize: number;
  /** The real length, when known; decides whether times show hours. */
  durationSeconds?: number | null;
  /** Plays a moment in the page. Without it, times open YouTube. */
  onSeek?: (seconds: number) => void;
  /** Plays one section, stopping at its end. */
  onPlaySection?: (start: number, end: number) => void;
  /** What the video is playing now, highlighted and kept in view. */
  active?: ActiveNote | null;
  /** Parts of a long video still being analysed, shown as placeholders. */
  pending?: readonly VideoChunkProgress[];
}

/** The video notes, every time is a link that opens the video at that second. */
export function VideoNotesView({
  notes,
  videoId,
  fontSize,
  durationSeconds = null,
  onSeek,
  onPlaySection,
  active = null,
  pending = [],
}: VideoNotesViewProps): React.JSX.Element {
  // in a video of an hour or more every time shows hours
  const withHours = (durationSeconds ?? notesLength(notes)) >= 3600;
  const time = (seconds: number): React.JSX.Element => (
    <Timestamp videoId={videoId} seconds={seconds} withHours={withHours} onSeek={onSeek} />
  );
  const activeRef = useFollowAlong(active);
  const waiting = pending.filter((chunk) => chunk.state !== 'done');

  const point = (item: VideoPoint, key: string, highlighted = false): React.JSX.Element => (
    <li
      key={key}
      data-active={highlighted ? 'true' : undefined}
      className={`flex gap-2 items-baseline rounded-md ${highlighted ? 'bg-blue-500/15 -mx-2 px-2 py-1' : ''}`}
    >
      {time(item.t)}
      <div className="min-w-0 flex-1">
        <p>
          <NoteText text={item.text} />
        </p>
        {item.code && (
          <figure className="mt-1.5">
            <figcaption className="text-xs text-subtle mb-1">▣ Shown on screen</figcaption>
            <pre className="er-codeblock">
              <code>{item.code}</code>
            </pre>
          </figure>
        )}
      </div>
    </li>
  );

  return (
    <div className="space-y-5 text-fg leading-relaxed" style={{ fontSize: `${fontSize}px` }}>
      {notes.focus && (
        <section aria-label="What you asked for" className="p-4 rounded-xl border border-purple-500/40 bg-purple-500/10">
          <h3 className="font-semibold text-secondary mb-2">
            🎯 Your goal: <span className="text-fg">“{notes.focus.goal}”</span>
          </h3>
          {notes.focus.points.length > 0 ? (
            <ul className="space-y-1.5">{notes.focus.points.map((item, index) => point(item, `${item.t}-${index}`))}</ul>
          ) : (
            <p className="text-muted">The video does not seem to cover this.</p>
          )}
        </section>
      )}

      {notes.tldr.length > 0 && (
        <section aria-label="TL;DR">
          <h3 className="font-semibold text-secondary mb-2">TL;DR</h3>
          <ul className="space-y-1.5">
            {notes.tldr.map((line, index) => (
              <li key={index} className="flex gap-2">
                <span aria-hidden="true" className="text-subtle">•</span>
                <span>
                  <NoteText text={line} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(notes.sections.length > 0 || waiting.length > 0) && <hr className="border-line" />}

      {notes.sections.map((section, sectionIndex) => {
        const isActive = active?.section === sectionIndex;
        return (
          <section
            key={section.start}
            ref={isActive ? activeRef : undefined}
            data-active={isActive ? 'true' : undefined}
            className={`space-y-2 rounded-xl transition-colors ${isActive ? 'border border-blue-500/40 bg-blue-500/10 p-3 -mx-3' : ''}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {time(section.start)}
              <h3 className="font-semibold text-fg mr-auto">{section.title}</h3>
              {isActive && (
                <span className="flex items-center gap-1 text-xs font-semibold tracking-wide text-blue-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse" /> NOW PLAYING
                </span>
              )}
              {onPlaySection && (
                <button
                  type="button"
                  onClick={() => onPlaySection(section.start, section.end)}
                  title={`Play ${formatTimestamp(section.start, withHours)}–${formatTimestamp(section.end, withHours)}`}
                  className="text-xs px-2 py-1 rounded-md border border-line-strong text-secondary hover:text-fg hover:bg-raised"
                >
                  ▶ Play section
                </button>
              )}
            </div>
            <ul className="space-y-1.5">
              {section.points.map((item, index) =>
                point(item, `${item.t}-${index}`, isActive && active?.point === index),
              )}
            </ul>
          </section>
        );
      })}

      {waiting.map((chunk) => (
        <p
          key={`pending-${chunk.start}`}
          data-pending={chunk.state}
          className={`p-3 rounded-lg border border-dashed border-line-strong text-muted ${chunk.state === 'running' ? 'animate-pulse' : ''}`}
        >
          {chunk.state === 'failed' ? 'Could not analyze' : chunk.state === 'running' ? 'Analyzing' : 'Waiting to analyze'}{' '}
          {formatTimestamp(chunk.start, withHours)}–{formatTimestamp(chunk.end, withHours)}…
        </p>
      ))}

      {notes.resources.length > 0 && (
        <>
          <hr className="border-line" />
          <section aria-label="Mentioned resources" className="space-y-2">
            <h3 className="font-semibold text-secondary">🔗 Mentioned resources</h3>
            <ul className="space-y-1.5">
              {notes.resources.map((resource, index) => {
                const url = safeVideoResourceUrl(resource.url);
                return (
                  <li key={`${resource.t}-${index}`} className="flex gap-2 items-baseline">
                    {time(resource.t)}
                    {url ? (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-400 hover:text-blue-300 hover:underline break-all"
                      >
                        {resource.label}
                      </a>
                    ) : (
                      <span>{resource.label}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

/**
 * Keeps the playing section in view, unless the reader scrolled in the last
 * few seconds: then they are reading something else and are left alone.
 */
function useFollowAlong(active: ActiveNote | null): React.RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement | null>(null);
  const lastManualScroll = useRef(0);

  useEffect(() => {
    const mark = (): void => {
      lastManualScroll.current = Date.now();
    };
    window.addEventListener('wheel', mark, { passive: true });
    window.addEventListener('touchmove', mark, { passive: true });
    return () => {
      window.removeEventListener('wheel', mark);
      window.removeEventListener('touchmove', mark);
    };
  }, []);

  const section = active?.section ?? null;
  useEffect(() => {
    if (section === null || !ref.current) return;
    if (Date.now() - lastManualScroll.current < FOLLOW_PAUSE_AFTER_SCROLL_MS) return;
    ref.current.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [section]);

  return ref;
}

interface TimestampProps {
  videoId: string;
  seconds: number;
  withHours: boolean;
  onSeek?: (seconds: number) => void;
}

/**
 * A real link, so middle click, ctrl click and copy link work like on any
 * other link. A plain click plays the moment in the page instead, when it can.
 */
export function Timestamp({ videoId, seconds, withHours, onSeek }: TimestampProps): React.JSX.Element {
  return (
    <a
      href={youtubeTimeLink(videoId, seconds)}
      target="_blank"
      rel="noopener noreferrer"
      data-seconds={seconds}
      onClick={(event) => {
        if (!onSeek || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onSeek(seconds);
      }}
      className="shrink-0 inline-block px-1.5 py-0.5 rounded bg-blue-500/15 font-mono text-xs text-blue-400 hover:bg-blue-500/25 hover:text-blue-300"
    >
      {formatTimestamp(seconds, withHours)}
    </a>
  );
}
