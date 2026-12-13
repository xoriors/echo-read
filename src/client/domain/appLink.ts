import { isSourceKind, type PdfSelectionMode } from '../../shared/domain/contentSource';
import { DOCUMENT_MODES, type DocumentMode } from './documentMode';
import { EMPTY_CONTENT_FORM, EMPTY_PDF_FORM, type ContentForm } from './contentForm';
import type { VideoDetailChoice } from '../../shared/domain/videoJobs';

/**
 * The app's own address for a source: `/?kind=video&src=https://…`.
 *
 * It is kept in the address bar while a source is open, so copying the
 * address, or "Copy Link", gives a link that opens EchoRead with the same
 * source loaded. Only sources that live at an address can be put in a link:
 * pasted text and a PDF picked from disk cannot.
 */
export interface SourceLink {
  kind: 'url' | 'video' | 'paper' | 'pdf';
  src: string;
  /** Left out for Full, the default. */
  mode?: DocumentMode;
  goal?: string;
  detail?: VideoDetailChoice;
  /** A PDF page or chapter range. */
  range?: { mode: Exclude<PdfSelectionMode, 'all'>; start: number; end: number };
}

/** Query parameters this module owns; anything else in the address is left alone. */
const OWN_PARAMS = ['kind', 'src', 'mode', 'goal', 'detail', 'pages', 'chapters'] as const;

/** The link for what the reader just submitted, or `null` when it has no address. */
export function sourceLinkOfForm(form: ContentForm): SourceLink | null {
  const mode = form.readMode === 'full' ? undefined : form.readMode;
  switch (form.kind) {
    case 'url':
      return form.url.trim() ? { kind: 'url', src: form.url.trim(), mode } : null;
    case 'video':
      if (!form.url.trim()) return null;
      return {
        kind: 'video',
        src: form.url.trim(),
        goal: form.videoGoal.trim() || undefined,
        detail: form.videoDetail === 'high' ? 'high' : undefined,
      };
    case 'paper':
      return form.url.trim() ? { kind: 'paper', src: form.url.trim() } : null;
    case 'pdf': {
      if (form.pdf.method !== 'url' || !form.pdf.url.trim()) return null;
      const start = Number.parseInt(form.pdf.rangeStart, 10);
      const end = Number.parseInt(form.pdf.rangeEnd, 10);
      const ranged = form.pdf.selectionMode !== 'all' && start >= 1 && end >= start;
      return {
        kind: 'pdf',
        src: form.pdf.url.trim(),
        mode,
        ...(ranged ? { range: { mode: form.pdf.selectionMode as 'pages' | 'chapters', start, end } } : {}),
      };
    }
    case 'text':
      return null;
  }
}

/**
 * Writes a link into a query string, keeping any parameters it does not own.
 * `null` takes the source out, for something opened that has no address.
 */
export function withSourceLink(search: string, link: SourceLink | null): string {
  const params = new URLSearchParams(search);
  for (const name of OWN_PARAMS) params.delete(name);
  // `?papers=…` picks a Papers view; once a source is open it no longer applies.
  if (link) params.delete('papers');

  if (link) {
    params.set('kind', link.kind);
    params.set('src', link.src);
    if (link.mode) params.set('mode', link.mode);
    if (link.goal) params.set('goal', link.goal);
    if (link.detail) params.set('detail', link.detail);
    if (link.range) params.set(link.range.mode, `${link.range.start}-${link.range.end}`);
  }

  const query = params.toString();
  return query ? `?${query}` : '';
}

/** Reads a link back out of a query string; `null` when it names no source. */
export function sourceLinkFromSearch(search: string): SourceLink | null {
  const params = new URLSearchParams(search);
  const kind = params.get('kind');
  const src = params.get('src')?.trim();
  if (!src || !isSourceKind(kind) || kind === 'text') return null;

  const link: SourceLink = { kind, src };

  const mode = params.get('mode');
  if ((kind === 'url' || kind === 'pdf') && mode && (DOCUMENT_MODES as readonly string[]).includes(mode)) {
    link.mode = mode as DocumentMode;
  }

  if (kind === 'video') {
    const goal = params.get('goal')?.trim();
    if (goal) link.goal = goal;
    if (params.get('detail') === 'high') link.detail = 'high';
  }

  if (kind === 'pdf') {
    for (const rangeMode of ['pages', 'chapters'] as const) {
      const match = /^(\d+)-(\d+)$/.exec(params.get(rangeMode) ?? '');
      if (!match) continue;
      const start = Number(match[1]);
      const end = Number(match[2]);
      if (start >= 1 && end >= start) {
        link.range = { mode: rangeMode, start, end };
        break;
      }
    }
  }

  return link;
}

/** The form a link fills in, ready to submit. */
export function formOfSourceLink(link: SourceLink): ContentForm {
  const form: ContentForm = {
    ...EMPTY_CONTENT_FORM,
    pdf: { ...EMPTY_PDF_FORM },
    kind: link.kind,
    readMode: link.mode ?? 'full',
  };

  switch (link.kind) {
    case 'url':
    case 'paper':
      return { ...form, url: link.src };
    case 'video':
      return { ...form, url: link.src, videoGoal: link.goal ?? '', videoDetail: link.detail ?? 'auto' };
    case 'pdf':
      return {
        ...form,
        pdf: {
          ...form.pdf,
          method: 'url',
          url: link.src,
          ...(link.range
            ? {
                selectionMode: link.range.mode,
                rangeStart: String(link.range.start),
                rangeEnd: String(link.range.end),
              }
            : {}),
        },
      };
  }
}
