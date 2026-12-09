import React, { type ReactNode } from 'react';

import { sectionById, sectionLabel, type PaperBrief, type PaperSection } from '../../../../../../shared/domain/paperBrief';

/** `§3.2`, `Appendix B`, or the title when the heading has no number. */
export function citationText(section: PaperSection): string {
  return section.number ? (/^appendix/i.test(section.number) ? section.number : `§${section.number}`) : section.title;
}

export function CitationLink({ href, title, children }: { href: string; title?: string; children: ReactNode }): React.JSX.Element {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      className="inline-block ml-1 px-1.5 py-0.5 text-xs font-semibold rounded bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 hover:text-blue-300 align-middle"
    >
      {children}
    </a>
  );
}

/** Links to the cited sections of the paper; ids the outline does not know are skipped. */
export function Citations({ brief, sectionIds }: { brief: PaperBrief; sectionIds: readonly string[] }): React.JSX.Element | null {
  const sections = sectionIds
    .map((id) => sectionById(brief, id))
    .filter((section): section is NonNullable<typeof section> => !!section);
  if (sections.length === 0) return null;

  return (
    <span className="whitespace-nowrap">
      {sections.map((section) => (
        <CitationLink key={section.id} href={section.url} title={sectionLabel(section)}>
          {citationText(section)}
        </CitationLink>
      ))}
    </span>
  );
}
