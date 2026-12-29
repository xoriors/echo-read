/**
 * The whole app reading an article while it gets no animation frames, which is
 * what a tab in the background is given.
 *
 * Chromium on a desktop does not freeze pages as a phone does, so this cannot
 * show that a phone keeps the page running. It shows the two things that
 * depends on: the sound comes from a media element, with the media buttons
 * wired up, and the parts follow one another with no frame ever drawn.
 */
import { launchChromium } from './browser.mjs';

const BASE = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5204';
const ARTICLE = 'Spaced practice distributes study across separate sessions. '.repeat(80);

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const browser = await launchChromium({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
page.on('pageerror', (e) => console.log('  [page error]', String(e).slice(0, 200)));

await page.addInitScript(() => {
  window.requestAnimationFrame = () => 0;
  window.__playing = new Set();
  window.__buttons = {};
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    window.__playing.add(this);
    return play.call(this);
  };
  const setHandler = MediaSession.prototype.setActionHandler;
  MediaSession.prototype.setActionHandler = function (action, handler) {
    window.__buttons[action] = handler;
    return setHandler.call(this, action, handler);
  };
});

const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const spoken = [];
await page.route('**/api/review-queue', (r) => r.fulfill(json({ cards: [], questions: [] })));
await page.route('**/api/push/config', (r) => r.fulfill(json({ applicationServerKey: null })));
await page.route('**/api/fetch-article', (r) => r.fulfill(json({ text: ARTICLE, sources: [] })));
await page.route('**/api/generate-speech', async (r) => {
  spoken.push(r.request().postDataJSON().text);
  // Slower to make than to hear, so the player has to wait between parts.
  await new Promise((resolve) => setTimeout(resolve, 700));
  await r.fulfill(json({ base64Audio: Buffer.alloc(24_000).toString('base64') }));
});

await page.goto(`${BASE}/tests/pages/mobileLayout.html`);
await page.waitForSelector('input');
await page.locator('input').first().fill('https://example.com/article');
await page.locator('button', { hasText: /Read Aloud/ }).click();

const partShown = () => page.evaluate(() => /Part (\d+) of (\d+)/.exec(document.body.innerText)?.slice(1).map(Number) ?? null);
await page.waitForFunction(() => /Part 2 of/.test(document.body.innerText), null, { timeout: 15_000, polling: 100 });
check(true, 'the second part starts with no animation frame');
check((await page.evaluate(() => window.__playing.size)) === 1, 'one media element plays the narration');
check(await page.evaluate(() => [...window.__playing].every((element) => !element.paused)), 'and it is still playing across the seam');

const pressed = await page.evaluate(() => {
  if (typeof window.__buttons.pause !== 'function') return false;
  window.__buttons.pause({ action: 'pause' });
  return true;
});
check(pressed && (await page.evaluate(() => [...window.__playing].every((element) => element.paused))), 'the lock screen pause button pauses it');
await page.evaluate(() => window.__buttons.play({ action: 'play' }));

const total = (await partShown())[1];
await page.waitForFunction((last) => document.body.innerText.includes(`Part ${last} of ${last}`), total, { timeout: 20_000, polling: 100 });
check(new Set(spoken).size === total, `and playback reaches the last of ${total} parts`);

await browser.close();
console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
