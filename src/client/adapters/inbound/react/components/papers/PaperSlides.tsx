import React, { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { figureName, sectionById, type PaperBrief } from '../../../../../../shared/domain/paperBrief';
import { pageOfSlide } from '../../../../../../shared/domain/paperPresentation';
import { deckScript, slideAt, type PaperDeck, type PaperSlide } from '../../../../../../shared/domain/paperSlides';
import { useDeckExport } from '../../hooks/useDeckExport';
import { usePaperDeck } from '../../hooks/usePaperDeck';
import { ExternalLink } from '../controls';
import { LoaderIcon, PlayIcon } from '../icons';
import { Citations } from './citations';
import { LazyDiagram } from './LazyDiagram';
import { FigureBody, NavButton } from './PaperFigures';
import { ExportStatus, ExportTools, PaperPresentation } from './PaperPresentation';
import { PaperVideo } from './PaperVideo';
import { useContainer } from '../../ContainerContext';

/** A swipe shorter than this is a tap or a wobble, not a turn of the card. */
const SWIPE_PX = 50;

interface PaperSlidesProps {
  brief: PaperBrief;
  /** Progress (0–1) through the deck's script while it is being listened to; null otherwise. */
  progress: number | null;
  /** True while the deck's speech is being made, before it plays. */
  preparing: boolean;
  /** True while the deck's voice is playing (not paused). */
  playing: boolean;
  /** Plays the deck from one card. */
  onListen: (deck: PaperDeck, fromSlide: number) => void;
  /** Pauses or resumes the voice. */
  onTogglePlay: () => void;
}

/**
 * The paper as a short narrated deck: problem, idea, method, results, limits,
 * takeaways. Made on request (one model call), then kept with the paper.
 *
 * While it is being heard the deck follows the voice; turning a card while
 * it plays moves the voice to that card. Arrow keys and swipes turn cards.
 */
// Memoised: the player re-renders the page every frame while it plays.
export const PaperSlides = memo(function PaperSlides({ brief, progress, preparing, playing, onListen, onTogglePlay }: PaperSlidesProps): React.JSX.Element {
  const { deck, making, error, make } = usePaperDeck(brief);
  const exporter = useDeckExport(brief, deck);
  const { player } = useContainer();
  /** The voice the video is recorded in, while it is open. */
  const [watching, setWatching] = useState<string | null>(null);
  const [chosen, setChosen] = useState(0);
  /** The page the presentation opened on, while it is open. */
  const [presenting, setPresenting] = useState<number | null>(null);
  const { script, offsets } = useMemo(() => (deck ? deckScript(deck) : { script: '', offsets: [] }), [deck]);
  const listening = progress !== null;
  const heard = listening ? slideAt(offsets, script.length, progress) : null;
  const index = Math.min(heard ?? chosen, Math.max(0, (deck?.slides.length ?? 1) - 1));

  // When listening stops, stay on the card that was being heard.
  const lastHeard = useRef<number | null>(null);
  useEffect(() => {
    if (heard !== null) lastHeard.current = heard;
    else if (lastHeard.current !== null) {
      setChosen(lastHeard.current);
      lastHeard.current = null;
    }
  }, [heard]);

  const swipeStart = useRef<number | null>(null);

  if (!deck) {
    return (
      <section aria-label="Slides" className="space-y-3">
        <h3 className="text-2xl font-bold text-fg">Slides</h3>
        <p className="text-muted">
          A short narrated deck of this paper: the problem, the key idea, how it works, the results, its limits and what to take away,
          with the paper's own figures where they help.
        </p>
        <MakeButton making={making} onMake={make} label="Make slides" />
        {error && (
          <p className="text-red-400" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  const count = deck.slides.length;
  const slide = deck.slides[index];
  const go = (target: number): void => {
    const next = Math.max(0, Math.min(count - 1, target));
    if (next === index) return;
    // While it plays the voice moves with the card; otherwise only the card turns.
    if (listening) onListen(deck, next);
    else setChosen(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowRight') go(index + 1);
    else if (event.key === 'ArrowLeft') go(index - 1);
    else return;
    event.preventDefault();
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    swipeStart.current = event.clientX;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (swipeStart.current === null) return;
    const moved = event.clientX - swipeStart.current;
    swipeStart.current = null;
    if (moved <= -SWIPE_PX) go(index + 1);
    else if (moved >= SWIPE_PX) go(index - 1);
  };

  return (
    <section aria-label="Slides" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xl font-bold text-fg">
          Slides <span className="text-muted font-normal text-lg">({count})</span>
        </h3>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            // From the start, the title page; from a later card, that card.
            onClick={() => setPresenting(index === 0 && !listening ? 0 : pageOfSlide(index))}
            className="flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-semibold border bg-blue-600 border-blue-500 text-white hover:bg-blue-500"
            title="Full-screen presentation with speaker notes"
          >
            Present
          </button>
          <button
            type="button"
            onClick={() => setWatching(player.getSnapshot().voice)}
            className="flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-semibold border bg-raised hover:bg-raised-hover border-line-strong text-fg"
            title="A short narrated explainer video of the slides, downloadable as MP4"
          >
            <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">
              <PlayIcon />
            </span>
            Watch video
          </button>
          <button
            type="button"
            onClick={() => onListen(deck, index)}
            aria-pressed={listening}
            aria-busy={listening && preparing}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-semibold border transition-colors ${
              listening ? 'bg-blue-600 border-blue-500 text-white' : 'bg-raised hover:bg-raised-hover border-line-strong text-fg'
            }`}
          >
            <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">{listening && preparing ? <LoaderIcon /> : <PlayIcon />}</span>
            <span>{listening && preparing ? 'Generating audio…' : index > 0 ? 'Listen from here' : 'Listen to slides'}</span>
          </button>
          <ExportTools exporter={exporter} />
          <MakeButton making={making} onMake={make} label="Make again" quiet />
        </div>
      </div>
      <ExportStatus exporter={exporter} />
      {error && (
        <p className="text-red-400" role="alert">
          {error}
        </p>
      )}

      <div
        role="group"
        aria-roledescription="slide"
        aria-label={`Slide ${index + 1} of ${count}: ${slide.title}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (swipeStart.current = null)}
        // An image dragged by the swipe would swallow the pointer-up.
        onDragStart={(event) => event.preventDefault()}
        className="rounded-2xl border border-line bg-raised/40 p-5 sm:p-6 space-y-4 focus:outline-none focus:ring-2 focus:ring-blue-500"
        style={{ minHeight: '18rem', touchAction: 'pan-y' }}
      >
        <SlideCard brief={brief} slide={slide} />
      </div>

      <div className="flex items-center justify-between gap-3">
        <NavButton disabled={index === 0} onClick={() => go(index - 1)} label="Previous slide">
          ‹
        </NavButton>
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Slides">
          {deck.slides.map((item, dot) => (
            <button
              key={dot}
              type="button"
              role="tab"
              aria-selected={dot === index}
              aria-label={`Slide ${dot + 1}: ${item.title}`}
              onClick={() => go(dot)}
              className={`rounded-full transition-colors ${dot === index ? 'bg-blue-500' : 'bg-line-strong hover:bg-muted'}`}
              style={{ width: '0.6rem', height: '0.6rem' }}
            />
          ))}
        </div>
        <NavButton disabled={index === count - 1} onClick={() => go(index + 1)} label="Next slide">
          ›
        </NavButton>
      </div>

      <details className="text-secondary">
        <summary className="cursor-pointer text-muted text-sm">What the voice says on this slide</summary>
        <p className="mt-2 leading-relaxed">{slide.narration}</p>
      </details>

      {watching !== null && <PaperVideo brief={brief} deck={deck} voice={watching} onClose={() => setWatching(null)} />}

      {presenting !== null && (
        <PaperPresentation
          brief={brief}
          deck={deck}
          startPage={presenting}
          heard={heard}
          playing={playing}
          preparing={listening && preparing}
          onListen={(from) => onListen(deck, from)}
          onTogglePlay={onTogglePlay}
          exporter={exporter}
          onClose={(last) => {
            setPresenting(null);
            if (last !== null && !listening) setChosen(last);
          }}
        />
      )}
    </section>
  );
});

function SlideCard({ brief, slide }: { brief: PaperBrief; slide: PaperSlide }): React.JSX.Element {
  const sections = slide.sectionIds.filter((id) => sectionById(brief, id));
  return (
    <>
      <h4 className="text-2xl font-bold text-fg">{slide.title}</h4>
      {slide.points.length > 0 && (
        <ul className="list-disc pl-6 space-y-1.5 text-lg text-secondary">
          {slide.points.map((point, index) => (
            <li key={index}>{point}</li>
          ))}
        </ul>
      )}
      {slide.figure && (
        <figure className="space-y-2">
          <FigureBody figure={slide.figure} maxHeight="45vh" />
          <figcaption className="text-sm text-muted">
            {figureName(slide.figure)} · <ExternalLink href={slide.figure.url}>Open in the paper</ExternalLink>
          </figcaption>
        </figure>
      )}
      {slide.diagram && <LazyDiagram diagram={slide.diagram} />}
      {sections.length > 0 && (
        <p className="text-sm text-muted">
          From
          <Citations brief={brief} sectionIds={sections} />
        </p>
      )}
    </>
  );
}

function MakeButton({ making, onMake, label, quiet = false }: { making: boolean; onMake: () => void; label: string; quiet?: boolean }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onMake}
      disabled={making}
      aria-busy={making}
      className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-semibold border transition-colors disabled:cursor-wait ${
        quiet ? 'bg-transparent border-line text-muted hover:text-fg' : 'bg-blue-600 border-blue-500 text-white hover:bg-blue-500'
      }`}
    >
      {making && (
        <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">
          <LoaderIcon />
        </span>
      )}
      <span>{making ? 'Making slides… about a minute' : label}</span>
    </button>
  );
}
