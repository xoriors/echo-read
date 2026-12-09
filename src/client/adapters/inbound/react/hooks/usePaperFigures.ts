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

/**
 * The open paper's figures: carried by the brief, or fetched once for a
 * brief written before briefs carried them. A PDF-only paper has none.
 */
export function usePaperFigures(brief: PaperBrief): PaperFiguresState {
  const { papers } = useContainer();
  const carried = brief.figures;
  const key = chatKey(brief);
  const needsFetch = carried === undefined && brief.readFrom === 'html';
  const [state, setState] = useState<PaperFiguresState>({ figures: carried ?? [], loading: needsFetch, error: null });

  useEffect(() => {
    if (!needsFetch) {
      setState({ figures: carried ?? [], loading: false, error: null });
      return;
    }
    let cancelled = false;
    setState({ figures: [], loading: true, error: null });
    papers
      .figures(key)
      .then((figures) => !cancelled && setState({ figures, loading: false, error: null }))
      .catch((failure: unknown) => !cancelled && setState({ figures: [], loading: false, error: messageOf(failure, 'The figures could not be loaded.') }));
    return () => {
      cancelled = true;
    };
  }, [carried, key, needsFetch, papers]);

  return state;
}
