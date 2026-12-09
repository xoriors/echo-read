import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  FIGURE_KIND_LABEL,
  sectionById,
  sectionLabel,
  type PaperBrief,
  type PaperFigure,
  type PaperFigureKind,
} from '../../../../../../shared/domain/paperBrief';
import { usePaperFigures } from '../../hooks/usePaperFigures';
import { CloseIcon, LoaderIcon } from '../icons';
import { CitationLink, citationText } from './citations';

/** Shown before "Show all": enough to see what the paper has without a wall of thumbnails. */
const PREVIEW_COUNT = 6;

type Filter = 'all' | PaperFigureKind;

/**
 * Every figure, table and algorithm in the paper, in one place.
 *
 * Thumbnails first, so a reader can scan what the paper shows; any one opens
 * full size with its whole caption, and the arrow keys walk through the rest.
 */
export const PaperFigures = memo(function PaperFigures({ brief }: { brief: PaperBrief }): React.JSX.Element | null {
  const { figures, loading, error } = usePaperFigures(brief);
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  const kinds = useMemo(
    () => (['figure', 'table', 'algorithm'] as const).filter((kind) => figures.some((figure) => figure.kind === kind)),
    [figures],
  );
  const shown = useMemo(() => (filter === 'all' ? figures : figures.filter((figure) => figure.kind === filter)), [figures, filter]);
  const visible = expanded ? shown : shown.slice(0, PREVIEW_COUNT);

  // A new paper starts from the top of its own gallery.
  useEffect(() => {
    setFilter('all');
    setExpanded(false);
    setOpen(null);
  }, [brief.paper.arxivId, brief.paper.version]);

  if (brief.readFrom === 'pdf') {
    return (
      <section aria-label="Figures and tables" className="space-y-2">
        <h3 className="text-2xl font-bold text-fg">Figures and tables</h3>
        <p className="text-muted">
          arXiv has no HTML version of this paper, so its figures can only be seen in the{' '}
          <a href={brief.paper.pdfUrl} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">
            PDF
          </a>
          .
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
        {kinds.length > 1 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
            {(['all', ...kinds] as const).map((kind) => {
              const count = kind === 'all' ? figures.length : figures.filter((figure) => figure.kind === kind).length;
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

      {visible.length > 0 && (
        <ul
          className="grid gap-3"
          aria-label="Figures"
          // Layout set inline: a gallery that collapses to one column is unusable.
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(11rem, 100%), 1fr))' }}
        >
          {visible.map((figure, index) => (
            <li key={figure.id}>
              <Thumbnail figure={figure} onOpen={() => setOpen(index)} />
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

function Thumbnail({ figure, onOpen }: { figure: PaperFigure; onOpen: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full h-full text-left rounded-lg border border-line bg-raised/40 hover:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 overflow-hidden flex flex-col"
      aria-label={`Open ${figure.label || 'figure'}: ${figure.caption.slice(0, 120)}`}
    >
      <div className="flex items-center justify-center overflow-hidden" style={{ height: '8.5rem', background: '#fff' }}>
        <Preview figure={figure} />
      </div>
      <div className="p-2 space-y-0.5">
        <p className="text-sm font-semibold text-fg">{figure.label || 'Unnumbered'}</p>
        <p
          className="text-xs text-muted"
          style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
        >
          {figure.caption}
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
      {lines.length > 0 ? lines.join('\n') : broken ? 'Image unavailable' : figure.label}
    </pre>
  );
}

/** One figure at full size, as a dialog: Esc closes, the arrow keys move. */
function FigureViewer({
  brief,
  figures,
  index,
  onMove,
  onClose,
}: {
  brief: PaperBrief;
  figures: PaperFigure[];
  index: number;
  onMove: (index: number) => void;
  onClose: () => void;
}): React.JSX.Element {
  const figure = figures[index];
  const closeRef = useRef<HTMLButtonElement>(null);
  const section = figure.sectionId ? sectionById(brief, figure.sectionId) : undefined;
  const previous = index > 0 ? index - 1 : null;
  const next = index < figures.length - 1 ? index + 1 : null;

  // Focus moves into the dialog and back to where it was when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => before?.focus();
  }, []);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft' && previous !== null) onMove(previous);
      else if (event.key === 'ArrowRight' && next !== null) onMove(next);
      else return;
      event.preventDefault();
    },
    [next, onClose, onMove, previous],
  );

  return (
    <div
      className="fixed inset-0 flex items-center justify-center p-2 sm:p-6"
      // Above the sticky player, and dark even before any stylesheet arrives.
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0, 0, 0, 0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      onClick={(event) => event.target === event.currentTarget && onClose()}
      onKeyDown={onKeyDown}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={figure.label || 'Figure'}
        className="bg-surface rounded-2xl shadow-2xl w-full flex flex-col overflow-hidden"
        style={{ maxHeight: '94vh', maxWidth: '64rem', display: 'flex', flexDirection: 'column' }}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-line">
          <p className="font-semibold text-fg">
            {figure.label || 'Unnumbered'} <span className="text-subtle font-normal text-sm">({index + 1} of {figures.length})</span>
          </p>
          <div className="flex items-center gap-2">
            <NavButton disabled={previous === null} onClick={() => previous !== null && onMove(previous)} label="Previous">
              ←
            </NavButton>
            <NavButton disabled={next === null} onClick={() => next !== null && onMove(next)} label="Next">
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

        <div className="overflow-auto p-4 space-y-4" style={{ overflow: 'auto' }}>
          <FigureBody figure={figure} />
          <p className="text-secondary leading-relaxed whitespace-pre-line">{figure.caption}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <a href={figure.url} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">
              Open in the paper
            </a>
            {section && (
              <span className="text-muted">
                In
                <CitationLink href={section.url} title={sectionLabel(section)}>
                  {citationText(section)}
                </CitationLink>
              </span>
            )}
            {figure.images.map((image, imageIndex) => (
              <a key={image} href={image} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">
                {figure.images.length > 1 ? `Image ${imageIndex + 1}` : 'Full-size image'}
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function FigureBody({ figure }: { figure: PaperFigure }): React.JSX.Element | null {
  if (figure.images.length > 0) {
    return (
      <div className="space-y-3">
        {figure.images.map((image) => (
          <div key={image} className="rounded-lg p-2 flex justify-center" style={{ background: '#fff' }}>
            <img src={image} alt={figure.caption.slice(0, 200)} className="object-contain" style={{ maxWidth: '100%', maxHeight: '62vh' }} />
          </div>
        ))}
      </div>
    );
  }
  if (figure.rows.length > 0) {
    return (
      <div className="overflow-auto rounded-lg border border-line" style={{ maxHeight: '62vh' }}>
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
      <pre className="overflow-x-auto rounded-lg bg-black/40 border border-line p-3 text-sm" aria-label={figure.label || 'Algorithm'}>
        <code>{figure.lines.join('\n')}</code>
      </pre>
    );
  }
  return null;
}

function NavButton({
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
