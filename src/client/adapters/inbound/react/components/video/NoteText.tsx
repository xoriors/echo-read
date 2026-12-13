import React from 'react';

import { codeRuns, splitOpinion } from '../../../../../../shared/domain/videoNotes';

/** Note text with `code` shown as code, and a tag when the speaker gave an opinion. */
export function NoteText({ text }: { text: string }): React.JSX.Element {
  const { text: body, opinion } = splitOpinion(text);
  return (
    <>
      {codeRuns(body).map((run, index) =>
        run.code ? (
          <code key={index} className="er-code">
            {run.text}
          </code>
        ) : (
          <React.Fragment key={index}>{run.text}</React.Fragment>
        ),
      )}
      {opinion && (
        <span
          title="The speaker's opinion, not something shown or demonstrated"
          className="ml-1.5 align-middle text-[0.7rem] px-1.5 py-px rounded border border-amber-500/40 text-amber-500 whitespace-nowrap"
        >
          opinion
        </span>
      )}
    </>
  );
}
