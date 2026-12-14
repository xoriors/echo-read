/**
 * Summaries arrive as Markdown. The reader sees structure, the narrator reads
 * the plain text, and both are measured against the same string.
 */
import { parseInline, parseMarkdown, plainInlineOf, plainTextOf } from '../src/client/domain/markdown';
import { splitIntoChunks } from '../src/client/domain/textChunker';
import { freeTokenBase } from '../src/client/adapters/inbound/react/components/InlineMarkdown';
import { chatAnswerScript } from '../src/shared/domain/paperChat';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const SUMMARY = `**Brief Summary:**
Cloudflare has open-sourced Infire, its LLM inference engine written in Rust.

**Key Topics Discussed:**
- **Origin and Purpose of Infire:** Built in Rust to gain control over batching.
- **Performance:** Beat *established* engines in \`high-concurrency\` benchmarks.

### Key Takeaways
1. Reference implementation, not a product.
2. See [the post](https://blog.example.com/infire).`;

const rich = parseMarkdown(SUMMARY);
const spanText = (start: number, end: number): string => rich.plain.slice(start, end);

check(!rich.plain.includes('**') && !rich.plain.includes('- ') && !rich.plain.includes('###'), 'no markup survives into the plain text');
check(rich.plain.startsWith('Brief Summary:\nCloudflare'), 'the bold label keeps its own line');
check(rich.blocks.map((block) => block.kind).join(',') === 'paragraph,paragraph,bullet,bullet,heading,ordered,ordered', 'blocks are read in order');

const firstBullet = rich.blocks[2];
check(firstBullet.spans[0].bold === true && spanText(firstBullet.spans[0].start, firstBullet.spans[0].end) === 'Origin and Purpose of Infire:', 'a bullet’s bold lead-in is bold');
const performance = rich.blocks[3].spans;
check(performance.some((span) => span.italic && spanText(span.start, span.end) === 'established'), 'single stars are italic');
check(performance.some((span) => span.code && spanText(span.start, span.end) === 'high-concurrency'), 'backticks are code');
check(rich.blocks[4].level === 3, 'a heading keeps its level');
check(rich.blocks[5].number === 1 && rich.blocks[6].number === 2, 'numbered items keep their numbers');
check(rich.blocks[6].spans.some((span) => span.href === 'https://blog.example.com/infire'), 'an https link is kept');

// Every span indexes the plain text, and together they cover all of it but the block breaks.
const covered = rich.blocks
  .map((block) => block.spans.map((span) => spanText(span.start, span.end)).join(''))
  .join('\n');
check(covered === rich.plain, 'spans tile the plain text exactly');

// Narration splits plain text on newlines, so headings and items are sentences of their own.
const chunks = splitIntoChunks(rich.plain, { firstLength: 40, growth: 1, maxLength: 40 });
check(!chunks.some((chunk) => chunk.includes('*')), 'nothing narrated is a star');

// --- Safety --------------------------------------------------------------
const hostile = parseMarkdown('[click](javascript:alert(1)) <img src=x onerror=alert(1)>');
check(!hostile.blocks.some((block) => block.spans.some((span) => span.href)), 'a javascript: link is shown as text, not a link');
check(hostile.plain.includes('<img src=x onerror=alert(1)>'), 'HTML is kept as literal text for React to escape');

// --- Things that look like markup but are not ------------------------------
check(plainTextOf('2 * 3 * 4 = 24') === '2 * 3 * 4 = 24', 'spaced stars in arithmetic stay');
check(plainTextOf('call snake_case_name here') === 'call snake_case_name here', 'underscores inside words stay');
check(plainTextOf('An ordinary paragraph.\nWith a second line.') === 'An ordinary paragraph.\nWith a second line.', 'plain prose comes back unchanged');
check(plainTextOf('Price is \\*not\\* bold') === 'Price is *not* bold', 'escaped stars are literal');
check(plainTextOf('```rust\nfn main() {}\n```') === 'fn main() {}', 'fenced code keeps its content');

check(plainTextOf('2*3*4 = 24') === '2*3*4 = 24', 'unspaced stars in arithmetic stay');
check(plainTextOf('# C#') === 'C#' && plainTextOf('## Topic ##') === 'Topic', 'a heading keeps a # that is part of a word');
check(plainTextOf('````\n```not a close\n````') === '```not a close', 'a longer fence is closed only by an equal fence');
const wiki = parseMarkdown('[C](https://en.wikipedia.org/wiki/C_(programming_language)) here');
check(wiki.plain === 'C here' && wiki.blocks[0].spans[0].href === 'https://en.wikipedia.org/wiki/C_(programming_language)', 'links keep balanced parentheses');
const nested = parseMarkdown('*a **b** c*');
check(nested.plain === 'a b c' && nested.blocks[0].spans.some((span) => span.bold && span.italic), 'bold nests inside italics');

// Stray delimiters in a long paste must not go quadratic.
for (const [label, sample] of [['stars', '*a '], ['backticks', '``a `'], ['brackets', '[a ']] as const) {
  const big = sample.repeat(70_000);
  const started = Date.now();
  const parsed = plainTextOf(big);
  const took = Date.now() - started;
  // Backticks pair up into code spans, which is right; the others stay as typed.
  check((label === 'backticks' || parsed === big.trim()) && took < 1500, `70k stray ${label} parse in linear time (${Math.round(took)} ms)`);
}

const bracketed = parseMarkdown('[a[b](https://example.com) after');
check(bracketed.plain === 'a[b after' && bracketed.blocks[0].spans[0].href === 'https://example.com', 'a bracket inside a link label does not loop');

const answer = plainTextOf(chatAnswerScript({ text: 'The **key result [S3]** holds [S4].' } as Parameters<typeof chatAnswerScript>[0]));
check(answer === 'The key result holds.', `an answer read-along drops citations and the stars around them (got "${answer}")`);

const leading = plainTextOf(chatAnswerScript({ text: 'The **[S3] key result** holds.' } as Parameters<typeof chatAnswerScript>[0]));
check(leading === 'The key result holds.', `a citation just inside the opening stars is dropped cleanly too (got "${leading}")`);

check(plainTextOf('*a \\* b*') === 'a * b', 'an escaped star does not close emphasis');
check(plainTextOf('**Use `a**b` here**') === 'Use a**b here', 'stars inside code do not close bold');
const script = (text: string): string => plainInlineOf(chatAnswerScript({ text } as Parameters<typeof chatAnswerScript>[0]));
check(script('The **key result**[S3] holds.') === 'The key result holds.', 'a citation after closing stars keeps the next space');
check(script('Alpha [S3]beta.') === 'Alpha beta.', 'a citation between two words keeps them apart');
check(plainInlineOf('2024. A new method.') === '2024. A new method.', 'a brief line starting with a year keeps it');

check(freeTokenBase('Literal \uE000 and \uE001 [S3]', 2) === 0xe002, 'citation placeholders skip private-use characters the text already has');

let everyPrivateUse = '';
for (let code = 0xe000; code <= 0xf8ff; code++) everyPrivateUse += String.fromCharCode(code);
check(freeTokenBase(`${everyPrivateUse} [S3]`, 2) === null, 'with no free placeholder range, none is offered');

check(plainTextOf('\\`**bold**\\`') === '`bold`', 'escaped backticks do not hide emphasis between them');

const inline = parseInline('Uses **LoRA** and `rank`');
check(inline.plain === 'Uses LoRA and rank' && inline.spans.some((span) => span.bold), 'inline lines read bold and code');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
