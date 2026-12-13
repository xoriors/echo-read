/**
 * An in-depth summary is Markdown. On screen it must read as bold labels and
 * a bulleted list, never as stars and dashes — and the spoken-word highlight
 * and tap-to-play must still land on the right word, measured in the plain
 * text the narrator reads.
 */
import { launchChromium } from './browser.mjs';

const BASE = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5204';
const browser = await launchChromium();
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('  [page error]', String(e).slice(0, 200)));

await page.goto(`${BASE}/tests/pages/summaryMarkdown.html`);
await page.waitForFunction(() => document.getElementById('out')?.textContent.includes('READY'));

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const shown = await page.locator('#root').innerText();
check(!shown.includes('**'), 'no double stars on screen');
check(!/^\s*- /m.test(shown), 'no dash bullets typed out as text');
check(!shown.includes('*established*'), 'no single-star italics typed out');

const bold = await page.locator('#root strong').allInnerTexts();
check(bold.includes('Brief Summary:') && bold.includes('Origin and Purpose of Infire:'), 'labels are bold');
check((await page.locator('#root ul > li').count()) === 2, 'the topics are a two-item list');
check((await page.locator('#root em').allInnerTexts()).includes('established'), 'italics are italic');
check((await page.locator('#root b').count()) === 0 && shown.includes('<b>not bold</b>'), 'HTML in model text is shown as text, not run');

// Highlight: the word at a given progress through the plain text.
const target = await page.evaluate(() => {
  const plain = window.plain;
  const at = plain.indexOf('batching');
  window.renderAt((at + 2) / plain.length);
  return at;
});
await page.waitForTimeout(100);
const active = await page.evaluate(() => document.getElementById('active-highlight-word')?.textContent ?? null);
check(active?.startsWith('batching'), `the highlight sits on the narrated word (got ${active})`);

// Tap: clicking a word in the second bullet seeks to that word in the plain text.
const box = await page.evaluate(() => {
  const walker = document.createTreeWalker(document.getElementById('root'), NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const index = node.textContent.indexOf('engines');
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(node, index + 2);
    range.setEnd(node, index + 3);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return null;
});
await page.mouse.click(box.x, box.y);
const { seeks, expected } = await page.evaluate(() => ({ seeks: window.seeks, expected: window.plain.indexOf('engines') }));
check(seeks.length === 1 && seeks[0] === expected, `a tap seeks to the word's place in the plain text (${seeks[0]} vs ${expected})`);
check(target > 0, 'the probe found its word');

await browser.close();

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
