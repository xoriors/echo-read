/**
 * The skip map on screen: the verdict, one block per segment in the right
 * place, and a legend with only the kinds the video has.
 */
import { chromium } from 'playwright-core';

const BASE = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5204';
const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('  [page error]', String(e).slice(0, 200)));

await page.goto(`${BASE}/tests/pages/skipMap.html`);
await page.waitForFunction(() => document.getElementById('out')?.textContent.includes('READY'));

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const text = await page.locator('#root').innerText();
check(text.includes('Skim — ~6 of 10 min matter'), 'the verdict chip is shown');
check(text.includes('The middle is the useful part.'), 'and the reason under it');

const blocks = await page.locator('[data-kind]').evaluateAll((elements) =>
  elements.map((element) => ({
    kind: element.dataset.kind,
    left: element.style.left,
    width: element.style.width,
  })),
);
check(blocks.length === 4, 'one block per segment');
check(blocks[1].kind === 'sponsor', 'the second block is the sponsor');
check(blocks[1].left === '10%' && blocks[1].width === '20%', 'and it sits from 1:00 to 3:00 of 10:00');

const legend = await page.locator('li').allInnerTexts();
check(legend.join(',') === 'Intro,Sponsor,Content,Outro', 'the legend lists each kind in the video once');

await browser.close();

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
