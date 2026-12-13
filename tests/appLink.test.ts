import { EMPTY_CONTENT_FORM, EMPTY_PDF_FORM, type ContentForm } from '../src/client/domain/contentForm';
import { formOfSourceLink, sourceLinkFromSearch, sourceLinkOfForm, withSourceLink } from '../src/client/domain/appLink';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const form = (changes: Partial<ContentForm>): ContentForm => ({ ...EMPTY_CONTENT_FORM, pdf: { ...EMPTY_PDF_FORM }, ...changes });

/** Form → address → form, as a shared link travels. */
const roundTrip = (submitted: ContentForm): ContentForm | null => {
  const link = sourceLinkOfForm(submitted);
  if (!link) return null;
  const back = sourceLinkFromSearch(withSourceLink('', link));
  return back ? formOfSourceLink(back) : null;
};

{
  const article = form({ kind: 'url', url: 'https://example.com/a?x=1&y=2#frag', readMode: 'short' });
  const search = withSourceLink('', sourceLinkOfForm(article));
  check(search.startsWith('?kind=url&src=') && search.includes('mode=short'), 'an article link names its kind, address and mode');
  const back = roundTrip(article);
  check(back?.url === article.url && back.readMode === 'short' && back.kind === 'url', 'an article address with its own query survives the round trip');
}

{
  const full = withSourceLink('', sourceLinkOfForm(form({ kind: 'url', url: 'https://example.com' })));
  check(!full.includes('mode='), 'Full, the default mode, is left out');
}

{
  const video = form({ kind: 'video', url: 'https://youtu.be/abc123', videoGoal: 'the sorting part', videoDetail: 'high' });
  const back = roundTrip(video);
  check(
    back?.kind === 'video' && back.url === video.url && back.videoGoal === 'the sorting part' && back.videoDetail === 'high',
    'a video link keeps its goal and detail, which key the cached notes',
  );
  const plain = roundTrip(form({ kind: 'video', url: 'https://youtu.be/abc123' }));
  check(plain?.videoGoal === '' && plain.videoDetail === 'auto', 'a video link without a goal opens with none');
}

{
  const back = roundTrip(form({ kind: 'paper', url: '2512.24601' }));
  check(back?.kind === 'paper' && back.url === '2512.24601', 'a paper link keeps the paper');
}

{
  const pdf = form({
    kind: 'pdf',
    readMode: 'learn',
    pdf: { ...EMPTY_PDF_FORM, method: 'url', url: 'https://example.com/x.pdf', selectionMode: 'pages', rangeStart: '3', rangeEnd: '9' },
  });
  const back = roundTrip(pdf);
  check(
    back?.pdf.method === 'url' && back.pdf.url === 'https://example.com/x.pdf' && back.pdf.selectionMode === 'pages' &&
      back.pdf.rangeStart === '3' && back.pdf.rangeEnd === '9' && back.readMode === 'learn',
    'a PDF link keeps its address, page range and mode',
  );
}

check(sourceLinkOfForm(form({ kind: 'text', pastedText: 'hello' })) === null, 'pasted text has no link');
check(
  sourceLinkOfForm(form({ kind: 'pdf', pdf: { ...EMPTY_PDF_FORM, method: 'file', fileName: 'notes.pdf' } })) === null,
  'a PDF from disk has no link',
);

check(withSourceLink('?papers=discover&utm=1', { kind: 'paper', src: '2512.24601' }) === '?utm=1&kind=paper&src=2512.24601', 'a link replaces the Papers view but keeps other parameters');
check(withSourceLink('?kind=url&src=https%3A%2F%2Fa.b&mode=short&utm=1', null) === '?utm=1', 'opening something unlinkable takes the old source out');
check(withSourceLink('?kind=url&src=x', null) === '', 'and leaves no bare question mark');

check(sourceLinkFromSearch('?papers=reading-list') === null, 'the Papers view parameter is not a source');
check(sourceLinkFromSearch('?kind=text&src=hello') === null, 'text cannot be opened from a link');
check(sourceLinkFromSearch('?kind=bogus&src=x') === null, 'an unknown kind is ignored');
check(sourceLinkFromSearch('?kind=url&src=%20') === null, 'an empty source is ignored');
check(sourceLinkFromSearch('?kind=url&src=x&mode=bogus')?.mode === undefined, 'an unknown mode falls back to Full');
check(sourceLinkFromSearch('?kind=pdf&src=x&pages=9-3')?.range === undefined, 'a backwards page range is ignored');

if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
