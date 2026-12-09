import { useEffect, useState } from 'react';

import { messageOf } from '../../../../../shared/domain/errors';
import type { PaperBrief, PaperFigure } from '../../../../../shared/domain/paperBrief';
import { chatKey } from '../../../../domain/paperChats';
import { useContainer } from '../ContainerContext';

export interface PaperFiguresState {
  figures: PaperFigure[];
  loading: boolean;
  error: string | null;
}

const NONE: PaperFiguresState = { figures: [], loading: false, error: null };

/**
 * The open paper's figures, read from its HTML rendering. The component that
 * uses this is keyed by paper, so each paper starts from a fresh fetch. A
 * PDF-only paper has none.
 */
export function usePaperFigures(brief: PaperBrief): PaperFiguresState {
  const { papers } = useContainer();
  const fromHtml = brief.readFrom === 'html';
  const key = chatKey(brief);
  const [state, setState] = useState<PaperFiguresState>({ ...NONE, loading: fromHtml });

  useEffect(() => {
    if (!fromHtml) return;
    let cancelled = false;
    papers
      .figures(key)
      .then((figures) => !cancelled && setState({ figures, loading: false, error: null }))
      .catch((failure: unknown) => !cancelled && setState({ ...NONE, error: messageOf(failure, 'The figures could not be loaded.') }));
    return () => {
      cancelled = true;
    };
  }, [fromHtml, key, papers]);

  return fromHtml ? state : NONE;
}
