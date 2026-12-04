/**
 * Starts the Chromium the browser tests drive.
 *
 * CHROME_PATH picks a specific build; without it, Playwright uses the one it
 * manages itself, which `npm run test:browser-install` downloads. A fixed path
 * here only ever worked on the machine it was written on.
 */
import { chromium } from 'playwright-core';

export function launchChromium(options = {}) {
  const chromePath = process.env.CHROME_PATH;
  if (chromePath) {
    return chromium.launch({ ...options, executablePath: chromePath });
  }

  // The full Chromium, not Playwright's default headless shell: the shell
  // reports notifications as blocked, which hides the review reminder the
  // due panel test looks for.
  return chromium.launch({ ...options, channel: 'chromium' });
}
