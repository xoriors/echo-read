import { arxivLinks, type ArxivId } from '../../../../shared/domain/arxiv';
import { ContentUnavailableError, UpstreamError } from '../../../../shared/domain/errors';
import type { Logger } from '../../../application/ports/logger';
import type { PaperHtml, PaperSource } from '../../../application/ports/paperSource';
import { parseArxivAtom, type ArxivRecord } from '../../../domain/arxivAtom';

const USER_AGENT = 'EchoRead/1.0 (paper briefs; +https://github.com/xoriors/echo-read)';
const REQUEST_TIMEOUT_MS = 30_000;

/** Inline attachments to the model are capped at 20 MB, and base64 adds a third. */
export const MAX_PDF_BYTES = 14 * 1024 * 1024;

/** Reads papers straight from arxiv.org and its API. */
export class ArxivPaperSource implements PaperSource {
  constructor(private readonly logger: Logger) {}

  async record(paper: ArxivId): Promise<ArxivRecord | null> {
    const url = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(paper.id)}&max_results=1`;
    const response = await this.get(url);
    if (!response.ok) {
      this.logger.warn('arXiv API rejected the request', { id: paper.id, status: response.status });
      return null;
    }
    return parseArxivAtom(await response.text());
  }

  async html(paper: ArxivId): Promise<PaperHtml | null> {
    const response = await this.get(arxivLinks.html(paper));
    if (response.status === 404) return null;
    if (!response.ok) {
      // A rate limit or a 5xx is a passing failure, not "no HTML": callers
      // that can read the PDF instead catch it; the figures gallery retries.
      this.logger.warn('arXiv HTML unavailable', { id: paper.id, status: response.status });
      throw new UpstreamError(`arXiv refused the HTML (HTTP ${response.status}).`, 502);
    }

    const html = await response.text();
    // A paper LaTeXML could not convert gets a notice page, not a 404.
    if (!/class="[^"]*ltx_document/.test(html)) return null;

    const served = /\/html\/[^/?#]+?v(\d+)/.exec(response.url)?.[1];
    return { html, version: served ? Number.parseInt(served, 10) : paper.version, url: response.url || arxivLinks.html(paper) };
  }

  async pdf(paper: ArxivId): Promise<string | null> {
    const response = await this.get(arxivLinks.pdf(paper));
    if (response.status === 404) return null;
    if (!response.ok) throw new UpstreamError(`arXiv refused the PDF (HTTP ${response.status}).`, 502);

    return (await readCapped(response, MAX_PDF_BYTES)).toString('base64');
  }

  private async get(url: string): Promise<Response> {
    try {
      return await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn('arXiv unreachable', { url, reason: (error as Error).message });
      throw new UpstreamError('Could not reach arXiv. Please try again.', 502);
    }
  }
}

/**
 * The body, refusing it the moment it passes `limit` rather than after the
 * whole of an oversized PDF has been downloaded into memory.
 */
export async function readCapped(response: Response, limit: number): Promise<Buffer> {
  const tooLarge = (): ContentUnavailableError =>
    new ContentUnavailableError('This paper has no HTML version and its PDF is too large to read.');

  if (Number(response.headers.get('content-length') ?? 0) > limit) {
    await response.body?.cancel();
    throw tooLarge();
  }

  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
