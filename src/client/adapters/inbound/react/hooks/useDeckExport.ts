import { useCallback, useState } from 'react';

import { messageOf } from '../../../../../shared/domain/errors';
import type { PaperBrief } from '../../../../../shared/domain/paperBrief';
import { presentationFileName } from '../../../../../shared/domain/paperPresentation';
import type { PaperDeck } from '../../../../../shared/domain/paperSlides';
import { downloadBlob } from '../../../outbound/browser/browserApis';
import { deckAsPptx } from '../../../outbound/presentation/exportDeck';

export interface DeckExport {
  /** True while the file is being made. */
  busy: boolean;
  error: string | null;
  /** What happened last, in a sentence. */
  done: string | null;
  downloadPptx: () => void;
}

/** Exports a deck as a PowerPoint file, built in the browser. */
export function useDeckExport(brief: PaperBrief, deck: PaperDeck | null): DeckExport {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const downloadPptx = useCallback(() => {
    if (!deck || busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    deckAsPptx(brief, deck)
      .then((blob) => {
        downloadBlob(presentationFileName(brief, 'pptx'), blob);
        setDone('PowerPoint file downloaded.');
      })
      .catch((failure: unknown) => setError(messageOf(failure)))
      .finally(() => setBusy(false));
  }, [brief, busy, deck]);

  return { busy, error, done, downloadPptx };
}
