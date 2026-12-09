import React from 'react';

import type { SourceFormProps } from './SourceFormProps';
import { PrimaryButton, TEXT_INPUT_CLASS } from '../controls';
import { LoaderIcon } from '../icons';

/**
 * A research paper in, a layered brief out.
 *
 * No read-mode selector: a paper is never read out whole here. The brief is
 * the product, and its layers are the depth control.
 */
export function PaperSourceForm({ controller, busy, canSubmit, onSubmit }: SourceFormProps): React.JSX.Element {
  return (
    <div className="space-y-4">
      <p className="text-chrome text-lg">
        Paste an arXiv paper to get a TL;DR, a summary, notes section by section and the takeaways, each linked back to
        the paper, ready to read or listen to.
      </p>
      <div className="flex flex-col sm:flex-row items-center space-y-4 sm:space-y-0 sm:space-x-4">
        <input
          type="url"
          inputMode="url"
          value={controller.form.url}
          onChange={(event) => controller.setUrl(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && onSubmit()}
          placeholder="https://arxiv.org/abs/2512.24601"
          aria-label="Paper link or arXiv id"
          className={`flex-grow w-full ${TEXT_INPUT_CLASS}`}
          disabled={busy}
        />
        <PrimaryButton onClick={onSubmit} disabled={busy || !canSubmit} className="w-full sm:w-auto whitespace-nowrap">
          {busy ? (
            <>
              <LoaderIcon />
              <span className="ml-2">Reading...</span>
            </>
          ) : (
            'Brief Me'
          )}
        </PrimaryButton>
      </div>
      <p className="text-sm text-subtle">
        Works with links from arxiv.org, alphaxiv.org and huggingface.co/papers, or a bare id such as 2512.24601.
      </p>
    </div>
  );
}
