/**
 * Splitting a long scraped article into parts the model can clean one at a time.
 *
 * "Full text" asks the model to give the article back, minus the page chrome.
 * Sent whole, a long article fails in two ways: the input used to be clipped
 * to a fixed length, so everything past it was never seen, and even unclipped,
 * one call has to write the entire article back out, which runs into the
 * output budget and invites the model to abridge. Parts small enough that the
 * model can reproduce each in full avoid both.
 */

/**
 * Longest part sent in one cleanup call: about 5,000 tokens each way, far
 * inside the model's output budget, so a part is never cut short.
 */
export const MAX_ARTICLE_PART_CHARACTERS = 20_000;

/**
 * Seams to prefer, best first: a paragraph break, a line break, a sentence
 * end, then any whitespace. Cutting at a paragraph keeps both halves readable
 * on their own, which is what the model sees.
 */
const SEAMS: readonly RegExp[] = [/\n\s*\n/g, /\n/g, /[.!?]\s+/g, /\s+/g];

/**
 * Splits `text` into consecutive parts of at most `maxLength` characters.
 *
 * Nothing is dropped or reordered: joining the parts gives back the original
 * text exactly. A part is cut at the best seam in its second half, so parts
 * stay close to the limit and the call count stays low; only text with no
 * whitespace at all is cut mid-word.
 */
export function splitArticleIntoParts(text: string, maxLength: number = MAX_ARTICLE_PART_CHARACTERS): string[] {
  if (maxLength < 1) throw new RangeError('maxLength must be positive');

  const parts: string[] = [];
  let rest = text;

  while (rest.length > maxLength) {
    const cut = seamBefore(rest, maxLength);
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }

  if (rest.length > 0) parts.push(rest);
  return parts;
}

/** Index to cut `text` at so the head is at most `limit` long. */
function seamBefore(text: string, limit: number): number {
  const window = text.slice(0, limit);
  const floor = Math.floor(limit / 2);

  for (const seam of SEAMS) {
    let best = -1;
    for (const match of window.matchAll(seam)) {
      const end = (match.index ?? 0) + match[0].length;
      if (end <= limit) best = end;
    }
    if (best >= floor) return best;
  }

  // No seam: cut at the limit, but never between the two halves of a
  // surrogate pair, which would leave both halves unreadable.
  return limit > 1 && isHighSurrogate(text.charCodeAt(limit - 1)) ? limit - 1 : limit;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
