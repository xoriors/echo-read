import { useCallback, useEffect, useState } from 'react';

import { messageOf } from '../../../../../shared/domain/errors';
import type { PaperBrief } from '../../../../../shared/domain/paperBrief';
import { presentationFileName } from '../../../../../shared/domain/paperPresentation';
import type { PaperDeck } from '../../../../../shared/domain/paperSlides';
import { downloadBlob } from '../../../outbound/browser/browserApis';
import { deckAsPptx } from '../../../outbound/presentation/exportDeck';
import {
  DRIVE_URL,
  preloadGoogleSignIn,
  requestDriveAccess,
  uploadAsGoogleSlides,
} from '../../../outbound/presentation/googleSlides';
import { useContainer } from '../ContainerContext';

export type DeckExportJob = 'pptx' | 'slides';

export interface DeckExport {
  /** What is being made now, if anything. */
  busy: DeckExportJob | null;
  error: string | null;
  /** What happened last, in a sentence, with a link when there is one. */
  done: { text: string; href?: string } | null;
  downloadPptx: () => void;
  openInGoogleSlides: () => void;
}

/**
 * Exports a deck as PowerPoint, or into Google Slides.
 *
 * With a Google client id set up, "Open in Google Slides" signs in to Drive
 * (only files this app makes) and uploads the deck converted to Slides. Without
 * one it downloads the .pptx and opens Drive, where it can be dropped in.
 */
export function useDeckExport(brief: PaperBrief, deck: PaperDeck | null): DeckExport {
  const { papers } = useContainer();
  const [clientId, setClientId] = useState<string | null>(null);
  const [busy, setBusy] = useState<DeckExportJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<DeckExport['done']>(null);

  // Google's script is loaded before the click, so sign-in opens from the click itself.
  useEffect(() => {
    if (!deck) return;
    let cancelled = false;
    papers
      .googleClientId()
      .then((id) => {
        if (cancelled || !id) return;
        setClientId(id);
        void preloadGoogleSignIn().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [deck, papers]);

  const run = useCallback(async (job: DeckExportJob, work: () => Promise<DeckExport['done']>) => {
    setBusy(job);
    setError(null);
    setDone(null);
    try {
      setDone(await work());
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(null);
    }
  }, []);

  const downloadPptx = useCallback(() => {
    if (!deck || busy) return;
    void run('pptx', async () => {
      downloadBlob(presentationFileName(brief, 'pptx'), await deckAsPptx(brief, deck));
      return { text: 'PowerPoint file downloaded.' };
    });
  }, [brief, busy, deck, run]);

  const openInGoogleSlides = useCallback(() => {
    if (!deck || busy) return;
    if (!clientId) {
      // Opened now, while the click still counts, or the browser blocks it.
      window.open(DRIVE_URL, '_blank', 'noopener');
      void run('slides', async () => {
        downloadBlob(presentationFileName(brief, 'pptx'), await deckAsPptx(brief, deck));
        return { text: 'Downloaded. Drop the file into Google Drive, then open it with Google Slides.', href: DRIVE_URL };
      });
      return;
    }
    // Sign-in starts before anything is awaited; the deck is built meanwhile.
    const access = requestDriveAccess(clientId);
    void run('slides', async () => {
      const [accessToken, pptx] = await Promise.all([access, deckAsPptx(brief, deck)]);
      const href = await uploadAsGoogleSlides(accessToken, presentationFileName(brief, 'pptx').replace(/\.pptx$/, ''), pptx);
      // A tab opened after the upload may be blocked as a pop-up; the link stays either way.
      window.open(href, '_blank', 'noopener');
      return { text: 'Saved to your Google Drive as Google Slides.', href };
    });
  }, [brief, busy, clientId, deck, run]);

  return { busy, error, done, downloadPptx, openInGoogleSlides };
}
