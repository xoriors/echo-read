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
 * uses this is keyed by paper, so each paper starts from a fresh fetch. Asked
 * even of a brief read from the PDF: that may have been a passing failure,
 * and arXiv may have an HTML version now.
 */
export function usePaperFigures(brief: PaperBrief): PaperFiguresState {
  const { papers } = useContainer();
  const key = chatKey(brief);
  const [state, setState] = useState<PaperFiguresState>({ ...NONE, loading: true });

  useEffect(() => {
    let cancelled = false;
    papers
      .figures(key)
      .then((figures) => !cancelled && setState({ figures, loading: false, error: null }))
      .catch((failure: unknown) => !cancelled && setState({ ...NONE, error: messageOf(failure, 'The figures could not be loaded.') }));
    return () => {
      cancelled = true;
    };
  }, [key, papers]);

  return state;
}
