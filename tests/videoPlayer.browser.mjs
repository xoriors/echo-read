/**
 * The embedded player behind the video notes, with a stand-in player: times
 * play in the page, sections play whole, the playing section is highlighted,
 * auto-skip jumps filler, and video and narration never play together.
 */
import { launchChromium } from './browser.mjs';

const BASE = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5204';
const browser = await launchChromium();
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('  [page error]', String(e).slice(0, 200)));
await page.goto(`${BASE}/tests/pages/videoNotes.html`);
await page.waitForFunction(() => document.getElementById('out')?.textContent.includes('READY'));

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};
const calls = () => page.evaluate(() => window.probe.calls.map((c) => c.join(':')));

check((await page.evaluate(() => window.probe.created())) === 0, 'no player is made until a time is clicked');
check(await page.getByRole('button', { name: 'Play the video here' }).isVisible(), 'a thumbnail stands in for the player');
const header = await page.locator('header').innerText();
check(header.includes('RustConf') && header.includes('Cached') && header.includes('analyzed 2 days ago'), 'the header shows the channel and that the notes are cached');
check((await page.locator('section[aria-label="Skip map"]').innerText()).includes('Content density 30%'), 'the content density is shown');
check((await page.locator('code.er-code').first().innerText()) === 'MutexGuard', 'code in backticks is shown as code');
check((await page.locator('section[aria-label="TL;DR"]').innerText()).includes('opinion'), 'an opinion is tagged');
check((await page.locator('pre.er-codeblock').innerText()).includes('Box::pin(async move'), 'code shown on screen is a code block');
check(await page.locator('section[aria-label="Export"]').getByRole('button', { name: /Download \.md/ }).isVisible(), 'export sits beside the notes');

const link = page.locator('a[data-seconds="200"]');
check((await link.getAttribute('href')) === 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=200s', 'a time is still a real link');
await link.click();
await page.waitForFunction(() => window.probe.calls.length > 0);
check((await calls()).includes('seek:200'), 'a click plays that moment in the page');
check(page.url().includes('/tests/pages/videoNotes.html') && (await page.context().pages()).length === 1, 'without leaving the notes or opening a tab');
check(await page.getByRole('button', { name: 'Play the video here' }).isHidden(), 'the player replaces the thumbnail');
check((await page.evaluate(() => window.probe.plays)) >= 1, 'and narration is told to stop');

const ctrlPrevented = await page.evaluate(() => {
  const a = document.querySelector('a[data-seconds="10"]');
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true, button: 0 });
  // Stop the browser from really opening a tab; the handler has already run by then.
  a.addEventListener('click', (e) => { window.__prevented = e.defaultPrevented; e.preventDefault(); }, { once: true });
  a.dispatchEvent(event);
  return window.__prevented;
});
check(ctrlPrevented === false, 'ctrl-click is left to the browser, like any link');
check(!(await calls()).includes('seek:10'), 'and does not play in the page');

await page.getByRole('button', { name: '▶ Play section' }).nth(1).click();
await page.waitForFunction(() => window.probe.calls.some((c) => c[0] === 'playRange'));
check((await calls()).includes('playRange:120:300'), '"Play section" plays exactly that section');

await page.evaluate(() => window.probe.setTime(205));
await page.waitForFunction(() => document.querySelector('section[data-active="true"]')?.textContent.includes('Pricing'), null, { timeout: 3000 });
check(true, 'the playing section is highlighted');
const activePoint = await page.locator('li[data-active="true"]').innerText();
check(activePoint.includes('annual plan'), 'and the point the video is at');
check((await page.locator('section[data-active="true"]').innerText()).includes('NOW PLAYING'), 'the playing section says so');
check((await page.getByTestId('playhead').getAttribute('style'))?.includes('left: 34'), 'the skip map marks where the video is');

await page.evaluate(() => window.probe.setTime(10));
await page.waitForFunction(() => document.querySelector('section[data-active="true"]')?.textContent.includes('Intro'), null, { timeout: 3000 });
check(true, 'the highlight follows the video');

await page.evaluate(() => window.probe.narrationStarts());
await page.waitForFunction(() => window.probe.calls.some((c) => c[0] === 'pause'));
check(true, 'narration starting pauses the video');

// The skip map: its blocks play from their start, and auto-skip jumps filler.
await page.locator('button[data-kind="filler"]').click();
await page.waitForFunction(() => window.probe.calls.some((c) => c.join(':') === 'seek:300'));
check(true, 'a block of the skip map plays from its start');
await page.getByLabel('Skip intros, sponsors and filler while the video plays').check();
await page.evaluate(() => { window.probe.setTime(400); window.probe.play(); });
await page.waitForFunction(() => window.probe.calls.some((c) => c.join(':') === 'seek:600'), null, { timeout: 3000 });
check(true, 'auto-skip jumps to the end of the filler');

await page.locator('ol button', { hasText: '2:00–5:00' }).click();
await page.waitForFunction(() => window.probe.calls.filter((c) => c.join(':') === 'seek:120').length > 0);
check(true, '"Watch only these parts" plays from the part');

check((await page.locator('section[aria-label="What you asked for"]').innerText()).includes('It costs $10.'), 'the focus block is shown');
const askLink = page.locator('section[aria-label="Ask the video"] a[data-seconds="130"]');
await askLink.click();
await page.waitForFunction(() => window.probe.calls.filter((c) => c.join(':') === 'seek:130').length > 0);
check(true, 'a cited moment in an answer plays in the page');
await page.getByLabel('Question about the video').fill('Is there a free tier?');
await page.getByRole('button', { name: 'Ask', exact: true }).click();
check((await page.evaluate(() => window.probe.asked)).join() === 'Is there a free tier?', 'a question is sent');
check((await page.evaluate(() => window.probe.created())) === 1, 'one player served every click');

// A player that fails to load for a video already left behind must not
// show its error on, or cancel the loading of, the video now open.
await page.evaluate(() => { window.probe.hold(); window.probe.switchVideo('aaaaaaaaaaa'); });
await page.locator('a[data-seconds="200"]').first().click();
await page.waitForFunction(() => window.probe.pending().length === 1);
await page.evaluate(() => window.probe.switchVideo('bbbbbbbbbbb'));
await page.locator('a[data-seconds="200"]').first().click();
await page.waitForFunction(() => window.probe.pending().length === 2);
check((await page.evaluate(() => window.probe.pending())).join() === 'aaaaaaaaaaa,bbbbbbbbbbb', 'each video starts its own player');
await page.evaluate(() => window.probe.settle(0, 'video A failed'));
await page.waitForTimeout(100);
const madeBefore = await page.evaluate(() => window.probe.created());
await page.locator('a[data-seconds="130"]').first().click();
await page.waitForTimeout(100);
check((await page.evaluate(() => window.probe.created())) === madeBefore, 'a late failure for the old video leaves the new one loading');
await page.evaluate(() => window.probe.settle(1));
await page.waitForFunction(() => window.probe.calls.filter((c) => c.join(':') === 'seek:130').length > 1);
check(true, 'and the new video plays once it loads');
check(!(await page.locator('[aria-label="Video player"]').innerText()).includes('video A failed'), 'the old video\'s error is not shown');

await browser.close();
console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
