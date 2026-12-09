import React, { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

import { citationText, figureName, sectionById, type PaperBrief, type PaperFigure } from '../../../../../../shared/domain/paperBrief';
import type { PaperDiagram } from '../../../../../../shared/domain/paperChat';
import {
  SLIDE_ALGORITHM_MAX_LINES,
  pageOfSlide,
  presentationByline,
  presentationPages,
  slideTable,
  type PresentationPage,
} from '../../../../../../shared/domain/paperPresentation';
import type { PaperDeck, PaperSlide } from '../../../../../../shared/domain/paperSlides';
import type { DeckExport } from '../../hooks/useDeckExport';
import { CloseIcon, DownloadIcon, LoaderIcon, PauseIcon, PlayIcon } from '../icons';

interface PaperPresentationProps {
  brief: PaperBrief;
  deck: PaperDeck;
  /** The page to open on. */
  startPage: number;
  /** The deck card the voice is on, or null when the deck is not being heard. */
  heard: number | null;
  playing: boolean;
  preparing: boolean;
  onListen: (fromSlide: number) => void;
  onTogglePlay: () => void;
  exporter: DeckExport;
  /** Closes the presentation, on the deck card it was showing (if any). */
  onClose: (lastSlide: number | null) => void;
}

// Sizes scale with the stage: 1cqw is 1% of the slide's width.
const cq = (value: number): string => `${value}cqw`;
/** Fills the stage. Inline, as the page's layout must not depend on the stylesheet. */
const FILL: CSSProperties = { position: 'absolute', inset: 0 };
const TOOL = { idle: { background: '#1e293b', borderColor: '#334155', color: '#f1f5f9' }, on: { background: '#2563eb', borderColor: '#3b82f6', color: '#fff' } };
const COLOR = { ink: '#1e293b', muted: '#64748b', accent: '#2563eb', night: '#0f172a', nightInk: '#f8fafc', nightMuted: '#cbd5e1', panel: '#f1f5f9' };

/**
 * The deck as a full-screen presentation: 16:9 pages that scale to the screen,
 * a title and a closing page around the cards, speaker notes, and the voice.
 *
 * Keys: → Space PageDown next, ← PageUp back, Home/End, P play/pause,
 * N notes, F full screen, Esc close.
 */
export function PaperPresentation({
  brief,
  deck,
  startPage,
  heard,
  playing,
  preparing,
  onListen,
  onTogglePlay,
  exporter,
  onClose,
}: PaperPresentationProps): React.JSX.Element {
  const pages = presentationPages(deck);
  const [chosen, setChosen] = useState(startPage);
  const [notes, setNotes] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const listening = heard !== null;
  const page = listening ? pageOfSlide(heard) : Math.min(chosen, pages.length - 1);
  const current = pages[page];

  // Keep the page the voice reached when it stops.
  useEffect(() => {
    if (heard !== null) setChosen(pageOfSlide(heard));
  }, [heard]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    root.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onFullScreen = (): void => setFullScreen(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', onFullScreen);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('fullscreenchange', onFullScreen);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      opener?.focus();
    };
  }, []);

  const go = (target: number): void => {
    const next = Math.max(0, Math.min(pages.length - 1, target));
    const to = pages[next];
    if (listening) {
      // The voice moves with the page; the title and closing pages have no voice.
      if (to.kind === 'slide' && to.deckIndex !== heard) onListen(to.deckIndex);
      return;
    }
    setChosen(next);
  };
  const close = (): void => onClose(current.kind === 'slide' ? current.deckIndex : null);
  const listenHere = (): void => {
    if (listening) onTogglePlay();
    else onListen(current.kind === 'slide' ? current.deckIndex : 0);
  };
  const toggleFullScreen = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void root.current?.requestFullscreen?.().catch(() => undefined);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // Keys belong to a focused button inside the toolbar, except arrows and Escape.
    const onButton = (event.target as HTMLElement).closest('button, a') !== null;
    switch (event.key) {
      case 'ArrowRight':
      case 'PageDown':
        go(page + 1);
        break;
      case ' ':
        if (onButton) return;
        go(page + 1);
        break;
      case 'ArrowLeft':
      case 'PageUp':
        go(page - 1);
        break;
      case 'Home':
        go(listening ? 1 : 0);
        break;
      case 'End':
        go(listening ? pages.length - 2 : pages.length - 1);
        break;
      case 'p':
      case 'P':
        listenHere();
        break;
      case 'n':
      case 'N':
        setNotes((open) => !open);
        break;
      case 'f':
      case 'F':
        toggleFullScreen();
        break;
      case 'Escape':
        close();
        break;
      default:
        return;
    }
    event.preventDefault();
    // The page's own Space shortcut (play/pause) must not also fire.
    event.stopPropagation();
  };
  // Keys are heard on the whole window, so they still work after focus wanders
  // (a click on the slide, a sign-in window closing), and before the page's own.
  const keys = useRef(onKeyDown);
  keys.current = onKeyDown;
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => keys.current(event);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, []);

  const notesText = current.kind === 'slide' ? current.slide.narration : current.kind === 'title' ? brief.tldr : '';
  const stageStyle: CSSProperties = {
    // As wide as fits both the width and, at 16:9, the height left by the toolbar and notes.
    width: `min(100%, calc((100dvh - ${notes ? '13rem' : '5.5rem'}) * 16 / 9))`,
    aspectRatio: '16 / 9',
    containerType: 'inline-size',
  };

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={`Presentation: ${brief.paper.title}`}
      tabIndex={-1}
      className="flex flex-col items-center focus:outline-none"
      // Inline, so the slideshow covers the page (player included) whatever the stylesheet has.
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: '#000' }}
      data-testid="presentation"
    >
      <div className="flex-1 w-full flex items-center justify-center p-2 sm:p-4 min-h-0">
        <div
          style={stageStyle}
          className="relative overflow-hidden rounded-md shadow-2xl"
          role="group"
          aria-roledescription="slide"
          aria-label={`Page ${page + 1} of ${pages.length}`}
          onClick={(event) => {
            // A click on the slide turns it, as in a slideshow; links still work.
            if ((event.target as HTMLElement).closest('a')) return;
            go(event.clientX < (event.currentTarget.getBoundingClientRect().left + event.currentTarget.clientWidth / 3) ? page - 1 : page + 1);
          }}
        >
          <Page brief={brief} page={current} index={page} total={pages.length} />
        </div>
      </div>

      {notes && (
        <div className="w-full max-w-5xl px-4 pb-2 h-28 overflow-y-auto text-base leading-relaxed" style={{ color: '#e2e8f0' }} aria-label="Speaker notes" role="note">
          {notesText || <span style={{ color: '#64748b' }}>No notes on this page.</span>}
        </div>
      )}

      <div className="w-full flex flex-wrap items-center justify-center gap-2 px-3 pb-3 text-sm" role="toolbar" aria-label="Presentation">
        <Tool onClick={() => go(page - 1)} label="Previous page" disabled={page === 0 || (listening && page <= 1)}>
          ‹
        </Tool>
        <span className="tabular-nums text-center" style={{ color: '#94a3b8', minWidth: '4.5rem' }} aria-live="polite">
          {page + 1} / {pages.length}
        </span>
        <Tool onClick={() => go(page + 1)} label="Next page" disabled={page === pages.length - 1 || (listening && page >= pages.length - 2)}>
          ›
        </Tool>
        <Tool onClick={listenHere} label={listening && playing ? 'Pause the voice' : 'Play the voice from this page'} wide>
          <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">
            {listening && preparing ? <LoaderIcon /> : listening && playing ? <PauseIcon /> : <PlayIcon />}
          </span>
          <span>{listening && preparing ? 'Generating audio…' : listening && playing ? 'Pause' : 'Play'}</span>
        </Tool>
        <Tool onClick={() => setNotes((open) => !open)} label="Speaker notes" pressed={notes} wide>
          Notes
        </Tool>
        <Tool onClick={toggleFullScreen} label={fullScreen ? 'Leave full screen' : 'Full screen'} pressed={fullScreen} wide>
          {fullScreen ? 'Exit full screen' : 'Full screen'}
        </Tool>
        <ExportTools exporter={exporter} dark />
        <Tool onClick={close} label="Close the presentation" wide>
          <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">
            <CloseIcon />
          </span>
          <span>Close</span>
        </Tool>
      </div>
      <ExportStatus exporter={exporter} dark />
    </div>,
    document.body,
  );
}

function Tool({
  onClick,
  label,
  children,
  disabled = false,
  pressed,
  wide = false,
}: {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
  disabled?: boolean;
  pressed?: boolean;
  wide?: boolean;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={wide ? undefined : label}
      title={label}
      aria-pressed={pressed}
      className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
      style={pressed ? TOOL.on : TOOL.idle}
    >
      {children}
    </button>
  );
}

/** PowerPoint and Google Slides buttons, shared by the deck's header and the presentation. */
export function ExportTools({ exporter, dark = false }: { exporter: DeckExport; dark?: boolean }): React.JSX.Element {
  const style = dark ? 'hover:opacity-90' : 'bg-raised hover:bg-raised-hover border-line-strong text-fg';
  const button = (job: 'pptx' | 'slides', onClick: () => void, label: string, title: string): React.JSX.Element => (
    <button
      type="button"
      onClick={onClick}
      disabled={exporter.busy !== null}
      aria-busy={exporter.busy === job}
      title={title}
      className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold transition-colors disabled:cursor-wait ${style}`}
      style={dark ? TOOL.idle : undefined}
    >
      <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">{exporter.busy === job ? <LoaderIcon /> : <DownloadIcon />}</span>
      <span>{label}</span>
    </button>
  );
  return (
    <>
      {button('pptx', exporter.downloadPptx, 'PowerPoint', 'Download as a PowerPoint (.pptx) file, with speaker notes')}
      {button('slides', exporter.openInGoogleSlides, 'Google Slides', 'Open as a Google Slides presentation')}
    </>
  );
}

export function ExportStatus({ exporter, dark = false }: { exporter: DeckExport; dark?: boolean }): React.JSX.Element | null {
  if (exporter.error)
    return (
      <p className="text-red-400 text-sm px-3 pb-2" role="alert">
        {exporter.error}
      </p>
    );
  if (!exporter.done) return null;
  return (
    <p className={`text-sm px-3 pb-2 ${dark ? '' : 'text-muted'}`} style={dark ? { color: '#cbd5e1' } : undefined} role="status">
      {exporter.done.text}{' '}
      {exporter.done.href && (
        <a href={exporter.done.href} target="_blank" rel="noopener noreferrer" className="text-blue-400 underline">
          Open it
        </a>
      )}
    </p>
  );
}

function Page({ brief, page, index, total }: { brief: PaperBrief; page: PresentationPage; index: number; total: number }): React.JSX.Element {
  if (page.kind === 'title') {
    return (
      <div className="flex flex-col justify-center" style={{ ...FILL, background: COLOR.night, padding: `0 ${cq(5)}` }}>
        <div style={{ width: cq(9), height: cq(0.6), background: COLOR.accent, marginBottom: cq(1.8) }} />
        <h2 style={{ color: COLOR.nightInk, fontSize: cq(3.8), fontWeight: 700, lineHeight: 1.15 }}>{brief.paper.title}</h2>
        <p style={{ color: COLOR.nightMuted, fontSize: cq(1.6), marginTop: cq(2) }}>{presentationByline(brief)}</p>
        <p style={{ color: COLOR.nightMuted, fontSize: cq(1.35), marginTop: cq(1.6), fontStyle: 'italic', maxWidth: cq(80) }}>{brief.tldr}</p>
      </div>
    );
  }
  if (page.kind === 'end') {
    const links = [
      { label: 'Abstract', url: brief.paper.absUrl },
      ...(brief.paper.htmlUrl ? [{ label: 'HTML', url: brief.paper.htmlUrl }] : []),
      { label: 'PDF', url: brief.paper.pdfUrl },
      ...(brief.paper.codeUrl ? [{ label: 'Code', url: brief.paper.codeUrl }] : []),
    ];
    return (
      <div className="flex flex-col justify-center" style={{ ...FILL, background: COLOR.night, padding: `0 ${cq(5)}` }}>
        <h2 style={{ color: COLOR.nightInk, fontSize: cq(3.8), fontWeight: 700 }}>Read the paper</h2>
        <ul style={{ marginTop: cq(2), fontSize: cq(1.6), lineHeight: 1.8 }}>
          {links.map(({ label, url }) => (
            <li key={label}>
              <span style={{ color: COLOR.nightMuted }}>{label}: </span>
              <a href={url} target="_blank" rel="noopener noreferrer" style={{ color: '#93c5fd' }}>
                {url}
              </a>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return <ContentPage brief={brief} slide={page.slide} number={index} count={total - 2} />;
}

function ContentPage({ brief, slide, number, count }: { brief: PaperBrief; slide: PaperSlide; number: number; count: number }): React.JSX.Element {
  const visual = slide.figure || slide.diagram;
  const sections = slide.sectionIds.map((id) => sectionById(brief, id)).filter((section) => section !== undefined);
  return (
    <div className="flex flex-col" style={{ ...FILL, background: '#fff', color: COLOR.ink }}>
      <div style={{ height: cq(0.9), background: COLOR.accent, flex: 'none' }} />
      <h2 style={{ fontSize: cq(2.9), fontWeight: 700, lineHeight: 1.15, padding: `${cq(2.4)} ${cq(4.5)} ${cq(1.2)}`, flex: 'none' }}>{slide.title}</h2>
      <div className="flex min-h-0 flex-1" style={{ gap: cq(3), padding: `${cq(0.5)} ${cq(4.5)} 0` }}>
        {slide.points.length > 0 && (
          <ul
            className="list-disc"
            style={{
              flex: visual ? '0 0 36%' : '1',
              fontSize: cq(visual ? 1.85 : 2.4),
              lineHeight: 1.35,
              paddingLeft: cq(2.2),
              paddingTop: visual ? 0 : cq(1),
            }}
          >
            {slide.points.map((point, index) => (
              <li key={index} style={{ marginBottom: cq(1.1) }}>
                {point}
              </li>
            ))}
          </ul>
        )}
        {visual && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ paddingBottom: cq(0.5) }}>
            {slide.figure ? <FigureVisual figure={slide.figure} /> : slide.diagram && <DiagramPicture diagram={slide.diagram} />}
          </div>
        )}
      </div>
      <div className="flex items-center justify-between" style={{ fontSize: cq(0.95), color: COLOR.muted, padding: `${cq(1)} ${cq(4.5)} ${cq(1.4)}`, flex: 'none' }}>
        <span className="truncate">
          {sections.length > 0 && (
            <>
              From{' '}
              {sections.map((section, index) => (
                <React.Fragment key={section.id}>
                  {index > 0 && ', '}
                  <a href={section.url} target="_blank" rel="noopener noreferrer" style={{ color: COLOR.accent }}>
                    {citationText(section)}
                  </a>
                </React.Fragment>
              ))}
              {' · '}
            </>
          )}
          {brief.paper.title}
        </span>
        <span className="tabular-nums" style={{ marginLeft: cq(2), flex: 'none' }}>
          {number} / {count}
        </span>
      </div>
    </div>
  );
}

function Caption({ figure }: { figure: PaperFigure }): React.JSX.Element {
  return (
    <p className="text-center" style={{ fontSize: cq(0.95), color: COLOR.muted, marginTop: cq(0.6), flex: 'none' }}>
      <a href={figure.url} target="_blank" rel="noopener noreferrer" style={{ color: COLOR.muted, textDecoration: 'underline' }}>
        {figureName(figure)}
      </a>
    </p>
  );
}

function FigureVisual({ figure }: { figure: PaperFigure }): React.JSX.Element {
  if (figure.rows.length > 0) {
    const [head, ...body] = slideTable(figure).rows;
    return (
      <>
        <div className="min-h-0 flex-1 overflow-hidden">
          <table className="w-full border-collapse" style={{ fontSize: cq(figure.rows.length > 7 ? 1.05 : 1.3) }}>
            <thead>
              <tr>
                {(head ?? []).map((cell, index) => (
                  <th key={index} className="text-left" style={{ background: COLOR.panel, padding: `${cq(0.5)} ${cq(0.8)}`, borderBottom: '1px solid #e2e8f0' }}>
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index} style={{ padding: `${cq(0.45)} ${cq(0.8)}`, borderBottom: '1px solid #e2e8f0' }}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Caption figure={figure} />
      </>
    );
  }
  if (figure.lines.length > 0) {
    return (
      <>
        <pre className="min-h-0 flex-1 overflow-hidden whitespace-pre-wrap" style={{ background: COLOR.panel, fontSize: cq(1.2), padding: cq(1.2), borderRadius: cq(0.5) }}>
          {figure.lines.slice(0, SLIDE_ALGORITHM_MAX_LINES).join('\n')}
        </pre>
        <Caption figure={figure} />
      </>
    );
  }
  const images = figure.images.slice(0, 4);
  return (
    <>
      <div
        className="grid min-h-0 flex-1"
        style={{ gridTemplateColumns: `repeat(${images.length <= 2 ? Math.max(images.length, 1) : 2}, minmax(0, 1fr))`, gap: cq(0.8) }}
      >
        {images.map((src) => (
          <img key={src} src={src} alt="" loading="lazy" className="h-full w-full min-h-0 object-contain" draggable={false} />
        ))}
      </div>
      <Caption figure={figure} />
    </>
  );
}

/** A diagram as a still picture for the slide (the editable sketch is under the deck). */
function DiagramPicture({ diagram }: { diagram: PaperDiagram }): React.JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let made: string | null = null;
    import('../../../../outbound/browser/diagramImage')
      .then(({ diagramSvg }) => diagramSvg(diagram.mermaid, false))
      .then(({ svg }) => {
        if (cancelled) return;
        // Through an <img>, so nothing in the drawing can run.
        made = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        setUrl(made);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [diagram.mermaid]);

  return (
    <>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        {url ? (
          <img src={url} alt={`Diagram: ${diagram.title}`} className="h-full w-full object-contain" draggable={false} />
        ) : (
          <pre style={{ fontSize: cq(1.1), color: COLOR.muted }}>{failed ? diagram.mermaid : 'Drawing…'}</pre>
        )}
      </div>
      <p className="text-center" style={{ fontSize: cq(0.95), color: COLOR.muted, marginTop: cq(0.6), flex: 'none' }}>
        {diagram.title}
      </p>
    </>
  );
}
