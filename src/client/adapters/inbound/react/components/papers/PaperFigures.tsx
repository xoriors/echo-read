import React, { memo, useEffect, useMemo, useRef, useState } from 'react';

import {
  FIGURE_KINDS,
  FIGURE_KIND_LABEL,
  figureName,
  sectionById,
  type PaperBrief,
  type PaperFigure,
  type PaperFigureKind,
} from '../../../../../../shared/domain/paperBrief';
import { usePaperDeck } from '../../hooks/usePaperDeck';
import { usePaperFigures } from '../../hooks/usePaperFigures';
import { ExternalLink } from '../controls';
import { CloseIcon, LoaderIcon } from '../icons';
import { Citations } from './citations';
import { CODE_BLOCK_CLASS } from './DiagramSource';

/** Shown before "Show all": enough to see what the paper has without a wall of thumbnails. */
const PREVIEW_COUNT = 6;

const NO_NOTES: Readonly<Record<string, string>> = {};

type Filter = 'all' | PaperFigureKind;

/**
 * Every figure, table and algorithm in the paper, in one place.
 *
 * Thumbnails first, so a reader can scan what the paper shows; any one opens
 * full size with its whole caption, and the arrow keys walk through the rest.
 * Keyed by paper where it is used, so a new paper starts with fresh state.
 *
 * Layout that the gallery cannot do without (the grid, the overlay) is set
 * inline as well as by class, so it holds even where the stylesheet has not
 * generated a class.
 */
export const PaperFigures = memo(function PaperFigures({ brief }: { brief: PaperBrief }): React.JSX.Element | null {
  const { figures, loading, error } = usePaperFigures(brief);
  // Plain-English notes come with the paper's slides, from one model call.
  const { deck, making, error: notesError, make } = usePaperDeck(brief);
  const notes = deck?.figureNotes ?? NO_NOTES;
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  const counts = useMemo(() => {
    const byKind: Record<PaperFigureKind, number> = { figure: 0, table: 0, algorithm: 0 };
    for (const figure of figures) byKind[figure.kind]++;
    return byKind;
  }, [figures]);
  const kinds = FIGURE_KINDS.filter((kind) => counts[kind] > 0);
  const shown = useMemo(() => (filter === 'all' ? figures : figures.filter((figure) => figure.kind === filter)), [figures, filter]);
  const visible = expanded ? shown : shown.slice(0, PREVIEW_COUNT);

  // Read from the PDF and still no figures: say where they can be seen.
  if (brief.readFrom === 'pdf' && !loading && !error && figures.length === 0) {
    return (
      <section aria-label="Figures and tables" className="space-y-2">
        <h3 className="text-2xl font-bold text-fg">Figures and tables</h3>
        <p className="text-muted">
          No figures could be read from this paper online; see them in the{' '}
          <ExternalLink href={brief.paper.pdfUrl}>PDF</ExternalLink>.
        </p>
      </section>
    );
  }

  if (!loading && !error && figures.length === 0) return null;

  return (
    <section aria-label="Figures and tables" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-2xl font-bold text-fg">
          Figures and tables {figures.length > 0 && <span className="text-muted font-normal text-lg">({figures.length})</span>}
        </h3>
        {!deck && figures.length > 0 && (
          <button
            type="button"
            onClick={make}
            disabled={making}
            aria-busy={making}
            title="Also makes the paper's slides"
            className="flex items-center gap-2 px-3 py-1 rounded-full text-sm border border-line-strong bg-raised hover:bg-raised-hover text-fg disabled:cursor-wait"
          >
            {making && (
              <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">
                <LoaderIcon />
              </span>
            )}
            {making ? 'Explaining… about a minute' : 'Explain in plain English'}
          </button>
        )}
        {kinds.length > 1 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
            {(['all', ...kinds] as const).map((kind) => {
              const count = kind === 'all' ? figures.length : counts[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={filter === kind}
                  onClick={() => {
                    setFilter(kind);
                    setExpanded(false);
                  }}
                  className={`px-3 py-1 rounded-full text-sm border transition-colors ${
                    filter === kind ? 'bg-blue-600 border-blue-500 text-white' : 'bg-raised border-line-strong text-fg hover:bg-raised-hover'
                  }`}
                >
                  {kind === 'all' ? 'All' : FIGURE_KIND_LABEL[kind]} ({count})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {loading && (
        <p className="flex items-center gap-2 text-muted" role="status">
          <span className="w-4 h-4 inline-flex [&>svg]:w-4 [&>svg]:h-4">
            <LoaderIcon />
          </span>
          Collecting the paper's figures…
        </p>
      )}
      {error && (
        <p className="text-red-400" role="alert">
          {error}
        </p>
      )}
      {notesError && !deck && (
        <p className="text-red-400" role="alert">
          {notesError}
        </p>
      )}

      {visible.length > 0 && (
        <ul
          className="grid gap-3"
          aria-label="Figures"
          // Layout set inline: a gallery that collapses to one column is unusable.
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(11rem, 100%), 1fr))' }}
        >
          {visible.map((figure, index) => (
            <li key={figure.id}>
              <Thumbnail figure={figure} note={notes[figure.id]} onOpen={() => setOpen(index)} />
            </li>
          ))}
        </ul>
      )}

      {shown.length > PREVIEW_COUNT && (
        <button type="button" onClick={() => setExpanded((value) => !value)} className="text-blue-400 hover:text-blue-300 hover:underline">
          {expanded ? 'Show fewer' : `Show all ${shown.length}`}
        </button>
      )}

      {open !== null && shown[open] && (
        <FigureViewer
          brief={brief}
          notes={notes}
          figures={shown}
          index={open}
          onMove={(next) => {
            setOpen(next);
            // The viewer can walk past the preview; the grid follows so closing lands nearby.
            if (next >= PREVIEW_COUNT) setExpanded(true);
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
});

function Thumbnail({ figure, note, onOpen }: { figure: PaperFigure; note: string | undefined; onOpen: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full h-full text-left rounded-lg border border-line bg-raised/40 hover:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 overflow-hidden flex flex-col"
      aria-label={`Open ${figureName(figure)}: ${figure.caption.slice(0, 120)}`}
    >
      <div className="flex items-center justify-center overflow-hidden" style={{ height: '8.5rem', background: '#fff' }}>
        <Preview figure={figure} />
      </div>
      <div className="p-2 space-y-0.5">
        <p className="text-sm font-semibold text-fg">{figureName(figure)}</p>
        <p
          className="text-xs text-muted"
          style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
        >
          {note ?? figure.caption}
        </p>
      </div>
    </button>
  );
}

/** What a thumbnail shows: the first image, or the start of a table or algorithm. */
function Preview({ figure }: { figure: PaperFigure }): React.JSX.Element {
  const [broken, setBroken] = useState(false);
  if (figure.images.length > 0 && !broken) {
    return (
      <img
        src={figure.images[0]}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setBroken(true)}
        className="object-contain"
        style={{ maxWidth: '100%', maxHeight: '100%' }}
      />
    );
  }
  const lines = figure.rows.length > 0 ? figure.rows.slice(0, 5).map((row) => row.join('  ·  ')) : figure.lines.slice(0, 6);
  return (
    <pre
      className="w-full h-full p-2 overflow-hidden whitespace-pre-wrap font-mono"
      style={{ fontSize: '10px', lineHeight: 1.3, color: '#1f2937', margin: 0 }}
    >
      {lines.length > 0 ? lines.join('\n') : broken ? 'Image unavailable' : figureName(figure)}
    </pre>
  );
}

/** One figure at full size, as a dialog: Esc closes, the arrow keys move. */
function FigureViewer({
  brief,
  notes,
  figures,
  index,
  onMove,
  onClose,
}: {
  brief: PaperBrief;
  notes: Readonly<Record<string, string>>;
  figures: PaperFigure[];
  index: number;
  onMove: (index: number) => void;
  onClose: () => void;
}): React.JSX.Element {
  const figure = figures[index];
  const name = figureName(figure);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const isFirst = index === 0;
  const isLast = index === figures.length - 1;
  const move = (delta: number): void => {
    const target = index + delta;
    if (target >= 0 && target < figures.length) onMove(target);
  };

  // Focus moves into the dialog and back to where it was when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => before?.focus();
  }, []);

  // Keys are heard on the document, not the overlay: a click on the image or
  // caption, or a Next button that turns disabled under the pointer, leaves
  // focus on the page body, and the viewer must still close and move.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Tab') return keepFocusInside(event);
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft') move(-1);
      else if (event.key === 'ArrowRight') move(1);
      else return;
      event.preventDefault();
    };
    // A modal dialog keeps Tab inside it, wrapping at either end.
    const keepFocusInside = (event: KeyboardEvent): void => {
      const dialog = dialogRef.current;
      const focusable = [...(dialog?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [])];
      if (!dialog || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (dialog.contains(active) && active !== (event.shiftKey ? first : last)) return;
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-2 sm:p-6"
      // Above the sticky player (z-30) and the drawer's backdrop (z-40).
      style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0, 0, 0, 0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={name}
        className="bg-surface rounded-2xl shadow-2xl w-full flex flex-col overflow-hidden"
        style={{ maxHeight: '94vh', maxWidth: '64rem', display: 'flex', flexDirection: 'column' }}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-line">
          <p className="font-semibold text-fg">
            {name} <span className="text-subtle font-normal text-sm">({index + 1} of {figures.length})</span>
          </p>
          <div className="flex items-center gap-2">
            <NavButton disabled={isFirst} onClick={() => move(-1)} label="Previous">
              ←
            </NavButton>
            <NavButton disabled={isLast} onClick={() => move(1)} label="Next">
              →
            </NavButton>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-9 h-9 inline-flex items-center justify-center rounded-md hover:bg-raised-hover text-fg [&>svg]:w-5 [&>svg]:h-5"
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        <div className="overflow-auto p-4 space-y-4">
          <FigureBody figure={figure} />
          {notes[figure.id] && (
            <p className="text-fg leading-relaxed border-l-4 border-blue-500 pl-3">
              <span className="font-semibold">In plain English: </span>
              {notes[figure.id]}
            </p>
          )}
          <p className="text-secondary leading-relaxed whitespace-pre-line">{figure.caption}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <ExternalLink href={figure.url}>Open in the paper</ExternalLink>
            {figure.sectionId && sectionById(brief, figure.sectionId) && (
              <span className="text-muted">
                In
                <Citations brief={brief} sectionIds={[figure.sectionId]} />
              </span>
            )}
            {figure.images.map((image, imageIndex) => (
              <ExternalLink key={image} href={image}>
                {figure.images.length > 1 ? `Image ${imageIndex + 1}` : 'Full-size image'}
              </ExternalLink>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A figure at full size: its images, its table or its algorithm. */
export function FigureBody({ figure, maxHeight = '62vh' }: { figure: PaperFigure; maxHeight?: string }): React.JSX.Element | null {
  if (figure.images.length > 0) {
    return (
      <div className="space-y-3">
        {figure.images.map((image) => (
          <div key={image} className="rounded-lg p-2 flex justify-center" style={{ background: '#fff' }}>
            <img src={image} alt={figure.caption.slice(0, 200)} className="object-contain" style={{ maxWidth: '100%', maxHeight }} />
          </div>
        ))}
      </div>
    );
  }
  if (figure.rows.length > 0) {
    return (
      <div className="overflow-auto rounded-lg border border-line" style={{ maxHeight }}>
        <table className="min-w-full text-sm text-left">
          <tbody>
            {figure.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className={rowIndex === 0 ? 'bg-raised font-semibold text-fg' : 'border-t border-line text-secondary'}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} className="px-3 py-1.5 whitespace-nowrap">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (figure.lines.length > 0) {
    return (
      <pre className={CODE_BLOCK_CLASS} aria-label={figureName(figure)}>
        <code>{figure.lines.join('\n')}</code>
      </pre>
    );
  }
  return null;
}

export function NavButton({
  disabled,
  onClick,
  label,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="w-9 h-9 inline-flex items-center justify-center rounded-md border border-line-strong bg-raised hover:bg-raised-hover text-fg text-lg disabled:opacity-40 disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}
