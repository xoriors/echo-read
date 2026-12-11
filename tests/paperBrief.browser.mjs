/**
 * The Paper tab end to end in the real app: paste a link, get a layered brief,
 * follow its section links, and listen to one layer.
 *
 * The server is stubbed at the network: `/api/brief-paper` answers with a
 * fixed brief and `/api/generate-speech` records what it was asked to say. What
 * is under test is the client — the tab, the panel and the player wiring.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { chromium } from 'playwright-core';

const BASE = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5204';
// Optional: a local copy of the Tailwind CDN script, for screenshots that look
// like the app. Functional checks do not need it.
const TAILWIND = process.env.TAILWIND_JS ?? 'tests/pages/tailwind-local.js';
const SCREENSHOTS = process.env.SCREENSHOT_DIR;

const section = (id, number, title, level = 1) => ({
  id,
  number,
  title,
  level,
  url: `https://arxiv.org/html/2512.00001v2#${id}`,
});

const BRIEF = {
  paper: {
    arxivId: '2512.00001',
    version: 2,
    title: 'Spaced Retrieval for Language Models',
    authors: ['Ada Lovelace', 'Alan Turing', 'Grace Hopper'],
    published: '2025-12-01T00:00:00Z',
    abstract: 'We study retrieval spaced over time.',
    primaryCategory: 'cs.CL',
    absUrl: 'https://arxiv.org/abs/2512.00001v2',
    pdfUrl: 'https://arxiv.org/pdf/2512.00001v2',
    htmlUrl: 'https://arxiv.org/html/2512.00001v2',
    codeUrl: 'https://github.com/example/spaced-retrieval',
  },
  sections: [
    section('S1', '1', 'Introduction'),
    section('S2', '2', 'Method'),
    section('S2.SS1', '2.1', 'Training setup', 2),
    section('S3', '3', 'Results'),
    section('A1', 'Appendix A', 'Negative results'),
  ],
  tldr: 'Spacing a model’s retrieval of earlier context over time, instead of retrieving everything at once, improves long-context accuracy by 12 points on four benchmarks at the same cost.',
  summary:
    'Long-context models lose track of facts they saw early. The authors propose spaced retrieval: the model revisits earlier chunks on a doubling schedule rather than all at once. Against massed retrieval and a sliding-window baseline on four long-context benchmarks, spaced retrieval gains 12 points on average with no extra tokens. The main caveat is that every experiment uses a single 8B model.',
  sectionNotes: [
    { sectionId: 'S2', heading: 'Method', points: ['Intervals double after each successful retrieval.', 'A failed retrieval resets the interval.'] },
    { sectionId: 'S3', heading: 'Results', points: ['Twelve points better on average.', 'Largest gain on the longest inputs.'] },
    { sectionId: 'A1', heading: 'Negative results', points: ['Random intervals did not help.'] },
  ],
  lessons: [
    { text: 'When information is revisited matters as much as whether it is revisited.', sectionIds: ['S3'] },
    { text: 'A fixed schedule beat a learned one, which suggests the signal is simple.', sectionIds: ['S2', 'A1'] },
  ],
  practical: [{ text: 'Try a doubling re-read schedule in your RAG pipeline before tuning anything learned.', sectionIds: ['S2.SS1'] }],
  limitations: [{ text: 'Not stated by the authors: one model size only, so scaling is untested.', sectionIds: [] }],
  openQuestions: [{ text: 'Does the gain hold for models over 70B parameters?', sectionIds: [] }],
  keyTerms: [{ term: 'Massed retrieval', definition: 'Retrieving all earlier context in one step.', sectionId: 'S2' }],
  readFrom: 'html',
  droppedCitations: 1,
  generatedAt: '2026-12-09T00:00:00Z',
};

const FIGURES = [
    {
      id: 'S1.F1', kind: 'figure', label: 'Figure 1', sectionId: 'S1', url: 'https://arxiv.org/html/2512.00001v2#S1.F1',
      caption: 'Accuracy against input length: spaced retrieval holds steady while massed retrieval falls off past 128K tokens.',
      images: ['https://arxiv.org/html/2512.00001v2/figures/accuracy.png'], rows: [], lines: [],
    },
    {
      id: 'S2.F2', kind: 'figure', label: 'Figure 2', sectionId: 'S2', url: 'https://arxiv.org/html/2512.00001v2#S2.F2',
      caption: 'The schedule: each successful retrieval doubles the interval; a failure resets it.',
      images: ['https://arxiv.org/html/2512.00001v2/figures/schedule.png'], rows: [], lines: [],
    },
    {
      id: 'algorithm1', kind: 'algorithm', label: 'Algorithm 1', sectionId: 'S2', url: 'https://arxiv.org/html/2512.00001v2#algorithm1',
      caption: 'Spaced retrieval.', images: [], rows: [],
      lines: ['Input: chunks C, interval t ← 1', 'for each step n do', '  if n mod t = 0 then retrieve(C)', '  t ← success ? 2t : 1'],
    },
    {
      id: 'S3.T1', kind: 'table', label: 'Table 1', sectionId: 'S3', url: 'https://arxiv.org/html/2512.00001v2#S3.T1',
      caption: 'Accuracy (%) on four long-context benchmarks, mean ± std over 3 seeds.', images: [], lines: [],
      rows: [['Method', 'NIAH', 'OOLONG', 'CodeQA', 'BrowseComp+'], ['Massed', '71.2 ± 0.4', '40.1 ± 1.1', '38.0 ± 0.9', '22.5 ± 1.3'], ['Spaced (ours)', '84.9 ± 0.3', '52.6 ± 0.8', '49.7 ± 1.0', '35.1 ± 1.2']],
    },
  ];

const DECK = {
  slides: [
    {
      title: 'Models forget early context',
      points: ['Facts seen early are lost by the end', 'Re-reading everything costs tokens'],
      narration: 'Spaced Retrieval for Language Models starts from a familiar failure: long-context models lose facts they saw early.',
      sectionIds: ['S1'], figure: null, diagram: null,
    },
    {
      title: 'Revisit on a doubling schedule',
      points: ['Intervals double after a success', 'A failure resets the interval'],
      narration: 'The method revisits earlier chunks on a doubling schedule, and resets after a miss.',
      sectionIds: ['S2'], figure: null,
      diagram: { title: 'Spaced retrieval', mermaid: 'flowchart LR\n  Q["Query"] --> R["Retrieve chunk"]\n  R --> S["Schedule next revisit"]\n  S --> R' },
    },
    {
      title: 'Twelve points better',
      points: ['Wins on all four benchmarks', 'Same token budget'],
      narration: 'Across four benchmarks it gains twelve points on average at the same cost.',
      sectionIds: ['S3'], figure: FIGURES[3], diagram: null,
    },
  ],
  figureNotes: { 'S1.F1': 'Spaced retrieval stays accurate as inputs grow, while massed retrieval collapses past 128K tokens.' },
  madeAt: '2026-12-09T05:00:00Z',
};

const DISCOVERY = {
  generatedAt: new Date().toISOString(),
  ranked: true,
  unavailableFeeds: [],
  papers: [
    {
      arxivId: '2512.00003', title: 'Borrow-Checked KV Caches for LLM Inference', authors: ['Grace Hopper'],
      abstract: 'We make the KV cache safe with ownership types.', publishedAt: '2026-12-08T00:00:00Z',
      feeds: ['huggingface', 'arxiv'], upvotes: 87, comments: 4, codeUrl: 'https://github.com/example/kv', categories: ['cs.LG'],
      score: 9, why: 'Rust-style ownership applied to LLM inference memory, squarely your area.',
    },
    {
      arxivId: '2512.00004', title: 'Long-Context Agents That Forget on Purpose', authors: ['Alan Turing', 'A', 'B', 'C'],
      abstract: 'Agents that prune context.', publishedAt: '2026-12-07T00:00:00Z',
      feeds: ['arxiv'], upvotes: null, comments: null, codeUrl: null, categories: ['cs.CL'],
      score: 7, why: 'Agents managing long context, with a cheap pruning rule.',
    },
    {
      arxivId: '2512.00005', title: 'A Survey of Diffusion for Video', authors: ['Ada Lovelace'],
      abstract: 'Video diffusion survey.', publishedAt: '2026-12-06T00:00:00Z',
      feeds: ['huggingface'], upvotes: 230, comments: 12, codeUrl: null, categories: [],
      score: 2, why: 'Popular, but video generation is outside your interests.',
    },
  ],
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
});

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

/** How long the fake speech service takes, so the wait can be seen. */
let speechDelayMs = 0;
/** Bytes of 16-bit PCM at 24 kHz per clip: 4,800 is a tenth of a second. */
let speechBytes = 4_800;

async function openApp(viewport) {
  const page = await browser.newPage({ viewport, isMobile: viewport.width < 640, deviceScaleFactor: SCREENSHOTS ? 2 : 1 });
  page.on('pageerror', (e) => console.log('  [page error]', String(e).slice(0, 200)));

  if (existsSync(TAILWIND)) {
    const tailwind = (r) => r.fulfill({ path: TAILWIND, contentType: 'application/javascript' });
    await page.route('https://cdn.tailwindcss.com', tailwind);
    await page.route('https://cdn.tailwindcss.com/**', tailwind);
  } else {
    await page.route('https://cdn.tailwindcss.com/**', (r) => r.fulfill({ body: '', contentType: 'application/javascript' }));
    await page.route('https://cdn.tailwindcss.com', (r) => r.fulfill({ body: '', contentType: 'application/javascript' }));
  }

  await page.route('**/api/review-queue', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '{"cards":[],"questions":[]}' }),
  );
  await page.route('**/api/push/config', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '{"applicationServerKey":null}' }),
  );

  // The paper's own images on arxiv.org, drawn locally so the test needs no network.
  await page.route('https://arxiv.org/html/**', (r) => {
    const name = new URL(r.request().url()).pathname.split('/').pop();
    const bars = name === 'accuracy.png'
      ? '<polyline points="40,40 120,45 200,48 280,50" fill="none" stroke="#2563eb" stroke-width="4"/><polyline points="40,42 120,60 200,110 280,150" fill="none" stroke="#dc2626" stroke-width="4"/>'
      : '<rect x="40" y="60" width="40" height="40" fill="#2563eb"/><rect x="110" y="60" width="80" height="40" fill="#2563eb"/><rect x="220" y="60" width="40" height="40" fill="#dc2626"/>';
    return r.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#fff"/><line x1="30" y1="160" x2="300" y2="160" stroke="#333"/><line x1="30" y1="20" x2="30" y2="160" stroke="#333"/>${bars}</svg>`,
    });
  });

  await page.route('**/api/papers/figures', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ figures: FIGURES }) }),
  );

  const slideRequests = [];
  await page.route('**/api/papers/slides', async (r) => {
    slideRequests.push(JSON.parse(r.request().postData() ?? '{}'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(DECK) });
  });

  // Google: a client id is set up, sign-in grants a token, Drive takes the upload.
  const uploads = [];
  await page.route('**/api/papers/export-config', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ googleClientId: 'test-client.apps.googleusercontent.com' }) }),
  );
  await page.route('https://accounts.google.com/gsi/client', (r) =>
    r.fulfill({
      contentType: 'application/javascript',
      body: `window.google = { accounts: { oauth2: { initTokenClient: (config) => ({
        requestAccessToken: () => { window.__googleClient = config.client_id; setTimeout(() => config.callback({ access_token: 'token-1', expires_in: 3600 }), 50); },
      }) } } };`,
    }),
  );
  await page.route('https://www.googleapis.com/upload/drive/v3/files**', async (r) => {
    const body = r.request().postDataBuffer() ?? Buffer.alloc(0);
    uploads.push({ url: r.request().url(), auth: r.request().headers().authorization, body });
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'deck-1', webViewLink: 'https://docs.google.com/presentation/d/deck-1/edit' }) });
  });
  await page.context().route('https://docs.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Slides</title>' }));

  const askRequests = [];
  await page.route('**/api/papers/ask', async (r) => {
    const body = JSON.parse(r.request().postData() ?? '{}');
    askRequests.push(body);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const drawing = body.action === 'diagram';
    await r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        answer: {
          role: 'assistant',
          text: drawing
            ? 'The model revisits earlier chunks on a doubling schedule [S2.SS1].'
            : 'It beats massed retrieval by 12 points [S3].\n\n- Same token budget\n- One 8B model\n\n```rust\nfn main() {}\n```',
          diagram: drawing
            ? { title: 'Spaced retrieval', mermaid: 'flowchart LR\n  Q["Query"] --> R["Retrieve chunk"]\n  R --> S["Schedule next revisit"]\n  S --> R\n  R --> A["Answer"]' }
            : null,
          followUps: ['Which benchmarks?', 'What does it cost?', 'Would it work on 70B?'],
          ...(body.deep ? { deep: true } : {}),
          at: new Date().toISOString(),
        },
      }),
    });
  });

  const briefRequests = [];
  await page.route('**/api/brief-paper', async (r) => {
    briefRequests.push(JSON.parse(r.request().postData() ?? '{}'));
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BRIEF) });
  });

  // A reading list the stub server keeps, so statuses can move as a real
  // queue's would: queued on add, ready on the next read.
  const list = [];
  const discoverRequests = [];
  const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/papers/discover', async (r) => {
    discoverRequests.push(JSON.parse(r.request().postData() ?? '{}'));
    await r.fulfill(json(DISCOVERY));
  });
  await page.route('**/api/papers/reading-list', async (r) => {
    for (const item of list) if (item.status === 'queued') item.status = 'ready';
    await r.fulfill(json({ items: list }));
  });
  await page.route('**/api/papers/reading-list/add', async (r) => {
    for (const paper of JSON.parse(r.request().postData()).papers) {
      list.push({ ...paper, status: 'queued', error: null, addedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), seenAt: null });
    }
    await r.fulfill(json({ items: list }));
  });
  await page.route('**/api/papers/reading-list/brief', async (r) => {
    const { arxivId } = JSON.parse(r.request().postData());
    const item = list.find((entry) => entry.arxivId === arxivId);
    item.seenAt = new Date().toISOString();
    await r.fulfill(json({ ...BRIEF, paper: { ...BRIEF.paper, arxivId, title: item.title } }));
  });

  const spoken = [];
  await page.route('**/api/generate-speech', async (r) => {
    spoken.push(JSON.parse(r.request().postData() ?? '{}').text);
    if (speechDelayMs) await new Promise((resolve) => setTimeout(resolve, speechDelayMs));
    // A tenth of a second of silence: 16-bit PCM at 24 kHz.
    await r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ base64Audio: Buffer.alloc(speechBytes).toString('base64'), model: 'test-tts' }),
    });
  });

  await page.goto(`${BASE}/tests/pages/mobileLayout.html`);
  await page.waitForSelector('[role="tab"]');
  return { page, briefRequests, spoken, discoverRequests, list, askRequests, slideRequests, uploads };
}

// --- Desktop -----------------------------------------------------------------
{
  const { page, briefRequests, spoken, askRequests, slideRequests, uploads } = await openApp({ width: 1100, height: 900 });

  await page.locator('[role="tab"]', { hasText: 'Paper' }).click();
  const input = page.getByLabel('Paper link or arXiv id');
  check(await input.count() === 1, 'the Paper tab has its own input');
  check(await page.locator('button', { hasText: 'Learn' }).count() === 0, 'and no read-mode selector: the brief is the product');

  await input.fill('https://example.com/not-a-paper');
  await page.locator('button', { hasText: 'Brief Me' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('does not look like an arXiv paper'));
  check(briefRequests.length === 0, 'a link that is not a paper is refused before any request');

  await input.fill('https://huggingface.co/papers/2512.00001');
  await page.locator('button', { hasText: 'Brief Me' }).click();
  await page.waitForSelector('article[aria-label="Paper brief"]');
  check(briefRequests[0]?.input === 'https://huggingface.co/papers/2512.00001', 'the link is sent as typed; the server reads the id');

  const brief = page.locator('article[aria-label="Paper brief"]');
  const text = await brief.innerText();
  check(text.includes('Spaced Retrieval for Language Models'), 'the brief shows the title');
  check(text.includes('Ada Lovelace, Alan Turing, Grace Hopper'), 'and the authors');
  check(text.indexOf('TL;DR') < text.indexOf('Summary') && text.indexOf('Summary') < text.indexOf('Takeaways'), 'layers run shallow to deep');
  check(text.includes('Lessons learned') && text.includes('What to take from it') && text.includes('Open questions'), 'takeaways are grouped');
  check(text.includes('1 section reference the AI made up was removed'), 'dropped citations are disclosed');

  const citation = brief.getByRole('link', { name: '§2.1', exact: true });
  check((await citation.getAttribute('href')) === 'https://arxiv.org/html/2512.00001v2#S2.SS1', 'citations link to the section in the paper');
  check((await brief.locator('a', { hasText: 'Code' }).getAttribute('href')) === BRIEF.paper.codeUrl, 'the code repository is linked');

  check(spoken.length === 0, 'nothing is spoken until the reader asks');
  check(await page.locator('button', { hasText: 'Listen to briefing' }).getAttribute('aria-pressed') === 'true', 'the briefing is ready in the player');

  if (SCREENSHOTS) {
    mkdirSync(SCREENSHOTS, { recursive: true });
    await brief.screenshot({ path: `${SCREENSHOTS}/paper-desktop.png` });
  }

  speechDelayMs = 1_500;
  await page.locator('section[aria-label="TL;DR"] button', { hasText: 'Listen' }).click();
  const tldrListen = page.locator('section[aria-label="TL;DR"] button').first();
  await page.waitForFunction(() => document.querySelector('section[aria-label="TL;DR"] button')?.getAttribute('aria-busy') === 'true');
  check((await tldrListen.textContent())?.includes('Generating audio'), 'Listen shows that audio is being made while the reader waits');
  check(await page.locator('button[aria-label="Play"][aria-busy="true"]').count() === 1, 'and so does the player');
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/paper-listen-loading.png` });
  speechDelayMs = 0;
  await page.waitForFunction(() => document.querySelector('section[aria-label="TL;DR"] button')?.getAttribute('aria-busy') !== 'true');
  check((await tldrListen.textContent())?.trim() === 'Listen', 'the button returns to Listen once audio plays');
  await page.waitForFunction(() => document.querySelector('section[aria-label="TL;DR"] button')?.getAttribute('aria-pressed') === 'true');
  await page.waitForTimeout(300);
  check(spoken.some((said) => said.includes('Spacing a model')), 'Listen on a layer speaks that layer');

  // Read along: the layer being heard is shown word by word, and a tap on a word plays from there.
  speechBytes = 24_000 * 2 * 4;
  await page.getByRole('button', { name: /Settings/ }).click();
  await page.getByLabel('Highlight Text').check();
  await page.getByLabel('Tap to Play From Word').check();
  await page.getByLabel('Auto-Scroll').check();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const readAlong = page.locator('section[aria-label="Now reading"]');
  await readAlong.waitFor();
  check((await readAlong.textContent())?.includes('Now reading: TL;DR'), 'the layer being heard is shown to read along');
  await page.waitForSelector('#active-highlight-word');
  check(true, 'the word being spoken is highlighted');
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/paper-read-along.png` });
  const before = spoken.length;
  const word = readAlong.locator('p').last();
  const box = await word.boundingBox();
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height - 6);
  await page.waitForTimeout(500);
  check(spoken.length > before && !spoken[spoken.length - 1].startsWith('Spaced Retrieval'), 'tapping a word plays from there');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await readAlong.waitFor({ state: 'detached' });
  check(true, 'stopping returns to the plain brief');
  speechBytes = 4_800;
  check(!spoken.some((said) => said.includes('Lessons learned')), 'and only that layer');

  await page.locator('summary', { hasText: '§2 Method' }).click();
  check(await page.locator('a', { hasText: 'Read this section in the paper' }).first().getAttribute('href') === 'https://arxiv.org/html/2512.00001v2#S2', 'each section note links to its section');

  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/paper-full.png`, fullPage: true });

  // Figures: every visual in one gallery, each opening full size.
  const gallery = page.locator('section[aria-label="Figures and tables"]');
  check((await gallery.locator('h3').innerText()).includes('(4)'), 'the gallery counts the paper\'s figures, tables and algorithms');
  check((await gallery.locator('ul[aria-label="Figures"] > li').count()) === 4, 'each has a thumbnail');
  await gallery.getByRole('button', { name: /^Tables/ }).click();
  check((await gallery.locator('ul[aria-label="Figures"] > li').count()) === 1, 'filtering by kind shows only that kind');
  await gallery.getByRole('button', { name: /^All/ }).click();
  await gallery.locator('img').first().evaluate((image) => image.complete || new Promise((resolve) => image.addEventListener('load', resolve)));
  if (SCREENSHOTS) {
    // The player is pinned to the bottom of the window; the gallery is shown above it.
    await gallery.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: `${SCREENSHOTS}/paper-figures.png` });
  }
  await gallery.getByRole('button', { name: /^Open Figure 1/ }).click();
  const viewer = page.getByRole('dialog', { name: 'Figure 1' });
  await viewer.waitFor();
  check(await viewer.locator('img').isVisible(), 'a figure opens full size');
  check((await viewer.getByRole('link', { name: 'Open in the paper' }).getAttribute('href')) === 'https://arxiv.org/html/2512.00001v2#S1.F1', 'with a link to it in the paper');
  check((await viewer.innerText()).includes('massed retrieval falls off'), 'and its whole caption');
  // A click on the caption leaves nothing focused; the keys must still work.
  await viewer.getByText('massed retrieval falls off').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const tableViewer = page.getByRole('dialog', { name: 'Table 1' });
  await tableViewer.waitFor();
  check((await tableViewer.locator('td').filter({ hasText: '84.9 ± 0.3' }).count()) === 1, 'the arrow keys walk through them, even after a click inside, and a table shows its cells');
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/paper-figure-viewer.png` });
  await page.keyboard.press('Escape');
  await tableViewer.waitFor({ state: 'detached' });
  check(true, 'Escape closes the viewer');

  // Ask about the paper: one-tap actions, typed questions, citations, diagrams, listening.
  const chat = page.locator('section[aria-label="Ask about this paper"]');
  // The dev server compiles Excalidraw on first request, which can outlast a
  // dynamic import; built bundles have no such step. Warm it up first.
  await page.evaluate(async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await import('/src/client/adapters/inbound/react/components/papers/DiagramView.tsx');
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }
  });
  await chat.scrollIntoViewIfNeeded();
  await chat.getByRole('button', { name: 'Key numbers' }).click();
  check(await chat.getByRole('status').filter({ hasText: 'Reading the paper' }).count() === 1, 'the chat shows that it is working');
  const firstAnswer = chat.locator('article[aria-label="Answer"]').first();
  await firstAnswer.waitFor();
  check(askRequests[0].paper === '2512.00001v2' && askRequests[0].action === 'numbers', 'a one-tap action asks about this paper version');
  check((await firstAnswer.getByRole('link', { name: '§3', exact: true }).getAttribute('href')) === 'https://arxiv.org/html/2512.00001v2#S3', 'answers cite the paper with links');
  check(await firstAnswer.locator('li').count() === 2 && (await firstAnswer.locator('pre').textContent())?.includes('fn main'), 'bullets and code render');
  check(await chat.getByRole('button', { name: 'Which benchmarks?' }).count() === 1, 'follow-up questions are offered');

  await chat.getByLabel(/Think harder/).check();
  await chat.getByLabel('Your question').fill('Can you draw how it works?');
  await chat.getByLabel('Your question').press('Enter');
  await chat.locator('article[aria-label="Answer"]').nth(1).waitFor();
  check(askRequests[1].question === 'Can you draw how it works?' && askRequests[1].deep === true, 'a typed question is sent, with Think harder');
  check(askRequests[1].history.length === 2 && askRequests[1].history[0].role === 'user', 'with the conversation so far');
  await chat.getByRole('button', { name: 'Draw the method' }).click();
  const drawn = chat.locator('figure[aria-label="Diagram: Spaced retrieval"]');
  await drawn.waitFor({ timeout: 30_000 });
  await drawn.locator('canvas').first().waitFor({ timeout: 30_000 });
  check(true, 'a diagram is drawn as an editable sketch');
  check(await drawn.getByRole('button', { name: /PNG/ }).isEnabled(), 'and can be downloaded');
  const canvasBox = drawn.getByTestId('diagram-canvas');
  const smallHeight = (await canvasBox.boundingBox())?.height ?? 0;
  await drawn.getByRole('button', { name: 'Full screen' }).click();
  await page.waitForFunction(() => document.querySelector('figure[aria-label="Diagram: Spaced retrieval"]')?.hasAttribute('data-fullscreen'));
  await page.waitForTimeout(300);
  const fullHeight = (await canvasBox.boundingBox())?.height ?? 0;
  check(fullHeight > smallHeight + 100 && (await drawn.locator('canvas').count()) > 0, 'a diagram opens full screen, keeping the drawing');
  await drawn.getByRole('button', { name: 'Exit full screen' }).click();
  await page.waitForFunction(() => !document.querySelector('figure[aria-label="Diagram: Spaced retrieval"]')?.hasAttribute('data-fullscreen'));
  check(true, 'and leaves it again');
  // Where the browser has no Fullscreen API (iPhone Safari), the diagram covers the page instead.
  await page.evaluate(() => Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => false }));
  await drawn.getByRole('button', { name: 'Full screen' }).click();
  check((await drawn.getAttribute('data-fullscreen')) === 'overlay' && (await page.evaluate(() => document.body.style.overflow)) === 'hidden', 'without the Fullscreen API it covers the page');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('figure[aria-label="Diagram: Spaced retrieval"]')?.hasAttribute('data-fullscreen'));
  check((await page.evaluate(() => document.body.style.overflow)) !== 'hidden', 'and Escape puts it back');
  await page.evaluate(() => delete document.fullscreenEnabled);
  if (SCREENSHOTS) {
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: /Settings/ }).click();
    await drawn.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SCREENSHOTS}/paper-chat.png` });
    await page.getByRole('button', { name: /Settings/ }).click();
  }

  await firstAnswer.getByRole('button', { name: 'Listen' }).click();
  await page.locator('section[aria-label="Now reading"]').waitFor();
  check((await page.locator('section[aria-label="Now reading"]').textContent())?.includes('Now reading: Answer'), 'an answer can be heard and read along');
  await page.waitForTimeout(300);
  check(spoken.some((said) => said.includes('It beats massed retrieval') && !said.includes('[S3]') && !said.includes('fn main')), 'without citations or code read aloud');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();

  // Slides: made on request, swiped or keyed through, heard card by card.
  const slides = page.locator('section[aria-label="Slides"]');
  await slides.scrollIntoViewIfNeeded();
  check(slideRequests.length === 0, 'slides are not made until the reader asks');
  await slides.getByRole('button', { name: 'Make slides' }).click();
  check(await slides.getByRole('button', { name: /Making slides/ }).count() === 1, 'making slides shows that it is working');
  const card = slides.locator('[aria-roledescription="slide"]');
  await card.waitFor();
  check(slideRequests[0].paper === '2512.00001v2', 'slides are made for this paper version');
  check((await card.getAttribute('aria-label')) === 'Slide 1 of 3: Models forget early context', 'the deck opens on its first card');
  check((await card.getByRole('link', { name: '§1', exact: true }).getAttribute('href')) === 'https://arxiv.org/html/2512.00001v2#S1', 'each card links to the sections it rests on');

  check(
    (await gallery.getByRole('button', { name: /^Open Figure 1/ }).innerText()).includes('collapses past 128K'),
    'the figures gallery now explains each figure in plain English',
  );
  await gallery.getByRole('button', { name: /^Open Figure 1/ }).click();
  check((await page.getByRole('dialog', { name: 'Figure 1' }).innerText()).includes('In plain English: Spaced retrieval stays accurate'), 'and so does the viewer');
  await page.keyboard.press('Escape');

  await card.focus();
  await page.keyboard.press('ArrowRight');
  check((await card.getAttribute('aria-label')).startsWith('Slide 2 of 3'), 'the arrow keys turn the cards');
  await card.locator('figure[aria-label="Diagram: Spaced retrieval"] canvas').first().waitFor({ timeout: 30_000 });
  check(true, 'a method card draws its diagram');
  if (SCREENSHOTS) {
    const settings = page.getByRole('button', { name: /Settings/ });
    if ((await settings.getAttribute('aria-expanded')) === 'true') await settings.click();
    await page.waitForTimeout(800);
    await slides.evaluate((node) => node.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: `${SCREENSHOTS}/paper-slides.png` });
  }
  // A swipe left turns to the next card.
  const cardBox = await card.boundingBox();
  await page.mouse.move(cardBox.x + cardBox.width - 40, cardBox.y + 30);
  await page.mouse.down();
  await page.mouse.move(cardBox.x + 40, cardBox.y + 30, { steps: 5 });
  await page.mouse.up();
  check((await card.getAttribute('aria-label')).startsWith('Slide 3 of 3'), 'a swipe turns the card');
  check((await card.locator('td').filter({ hasText: '84.9 ± 0.3' }).count()) === 1, "a results card shows the paper's own table");
  if (SCREENSHOTS) {
    await slides.evaluate((node) => node.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: `${SCREENSHOTS}/paper-slides-results.png` });
  }

  // Present: a full-screen 16:9 slideshow with a title page, notes and exports.
  await slides.getByRole('tab', { name: /^Slide 1:/ }).click();
  await slides.getByRole('button', { name: 'Present' }).click();
  const show = page.getByRole('dialog', { name: /^Presentation:/ });
  const stage = show.locator('[aria-roledescription="slide"]');
  check((await stage.getAttribute('aria-label')) === 'Page 1 of 5' && (await stage.innerText()).includes('Spaced Retrieval for Language Models'), 'Present opens on a title page');
  const stageBox = await stage.boundingBox();
  check(Math.abs(stageBox.width / stageBox.height - 16 / 9) < 0.02, 'the pages are 16:9');
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/presentation-title.png` });
  await page.keyboard.press('ArrowRight');
  check((await stage.innerText()).includes('Models forget early context'), 'the arrow keys turn the pages');
  await page.keyboard.press('n');
  check((await show.getByRole('note', { name: 'Speaker notes' }).innerText()).startsWith('Spaced Retrieval for Language Models starts'), 'N shows the speaker notes: what the voice says');
  await page.keyboard.press('ArrowRight');
  await stage.locator('img[alt="Diagram: Spaced retrieval"]').waitFor({ timeout: 30_000 });
  check(true, 'a method page shows its diagram as a picture');
  if (SCREENSHOTS) {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SCREENSHOTS}/presentation-diagram.png` });
  }
  await page.keyboard.press('n');
  await page.keyboard.press(' ');
  check((await stage.locator('td').filter({ hasText: '84.9 ± 0.3' }).count()) === 1, "Space turns the page too, and the results page has the paper's table");
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/presentation-table.png` });

  const [pptxDownload] = await Promise.all([page.waitForEvent('download'), show.getByRole('button', { name: 'PowerPoint' }).click()]);
  check(pptxDownload.suggestedFilename() === '2512.00001 Spaced Retrieval for Language Models.pptx', 'PowerPoint downloads a .pptx named after the paper');
  const pptx = await JSZip.loadAsync(readFileSync(await pptxDownload.path()));
  const pptxSlides = Object.keys(pptx.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  check(pptxSlides.length === 5, 'with the same five pages');
  check((await pptx.file('ppt/slides/slide4.xml').async('string')).includes('84.9 ± 0.3'), 'its tables as real tables');
  check(Object.keys(pptx.files).some((name) => /^ppt\/media\/.+\.png$/.test(name)), 'its diagram as a picture');
  const notesFile = Object.keys(pptx.files).find((name) => /notesSlide\d+\.xml$/.test(name) && name !== 'ppt/notesSlides/notesSlide1.xml');
  check(notesFile !== undefined && (await pptx.file('ppt/notesSlides/notesSlide2.xml').async('string')).includes('long-context models lose facts'), 'and the narration as speaker notes');

  const opened = page.context().waitForEvent('page');
  await show.getByRole('button', { name: 'Google Slides' }).click();
  await show.getByRole('status').filter({ hasText: 'Saved to your Google Drive' }).waitFor();
  check(uploads.length === 1 && uploads[0].auth === 'Bearer token-1', 'Google Slides signs in to Drive and uploads the deck');
  check(uploads[0].body.includes('application/vnd.google-apps.presentation') && uploads[0].body.includes('"name":"2512.00001 Spaced Retrieval for Language Models"'), 'converted to Google Slides, named after the paper');
  check((await show.getByRole('link', { name: 'Open it' }).getAttribute('href')) === 'https://docs.google.com/presentation/d/deck-1/edit', 'with a link to open it');
  const slidesTab = await opened;
  check(slidesTab.url() === 'https://docs.google.com/presentation/d/deck-1/edit', 'and opens it');
  await slidesTab.close();
  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/presentation-exported.png` });

  await page.keyboard.press('Escape');
  check(await page.getByRole('dialog', { name: /^Presentation:/ }).count() === 0, 'Escape closes the presentation');
  check((await card.getAttribute('aria-label')).startsWith('Slide 3 of 3'), 'and the deck stays on the card it was showing');

  // The explainer video: voiced slide by slide, drawn as it plays, exported as a file.
  const savedSpeechBytes = speechBytes;
  speechBytes = 24_000 * 2 * 3; // three seconds a slide, so the animation has room
  const voicedBefore = spoken.length;
  await slides.getByRole('button', { name: 'Watch video' }).click();
  const film = page.getByRole('dialog', { name: /^Explainer video:/ });
  await film.getByRole('button', { name: 'Pause' }).waitFor({ timeout: 30_000 });
  check(spoken.slice(voicedBefore).length === 3 && spoken.slice(voicedBefore).every((said) => DECK.slides.some((slide) => slide.narration === said)), 'the video voices each slide once');
  const scrubber = film.getByRole('slider', { name: 'Position in the video' });
  const length = Number(await scrubber.getAttribute('max'));
  check(Math.abs(length - (4 + 3 * 3.6 + 3.5)) < 0.3, 'it lasts the title, every slide as long as its voice, and the end');
  await page.waitForTimeout(700);
  check(Number(await scrubber.inputValue()) > 0.3, 'and plays');
  await film.getByRole('button', { name: 'Pause' }).click();
  const frameAt = async (seconds, name) => {
    await scrubber.fill(seconds.toFixed(1));
    await page.waitForTimeout(250);
    if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/${name}.png` });
    return film.locator('canvas').evaluate((canvas) => canvas.toDataURL().length);
  };
  const titleFrame = await frameAt(2.5, 'video-title');
  const methodFrame = await frameAt(4 + 3.6 + 2.2, 'video-diagram');
  const resultsFrame = await frameAt(4 + 7.2 + 2.6, 'video-chart');
  check(titleFrame > 10_000 && methodFrame !== titleFrame && resultsFrame !== methodFrame, 'scrubbing draws each scene');
  check(await film.locator('canvas').evaluate((canvas) => { const row = canvas.getContext('2d').getImageData(800, 700, 1000, 1).data; for (let i = 0; i < row.length; i += 4) if (row[i] === 0x25 && row[i + 1] === 0x63 && row[i + 2] === 0xeb) return true; return false; }), 'the results scene draws the table as bars');
  await page.keyboard.press('c');
  check((await film.getByRole('button', { name: 'Captions' }).getAttribute('aria-pressed')) === 'false', 'C turns captions off');
  const [film_download] = await Promise.all([
    page.waitForEvent('download', { timeout: 240_000 }),
    film.getByRole('button', { name: 'MP4' }).click(),
  ]);
  const filmBytes = readFileSync(await film_download.path());
  check(film_download.suggestedFilename().startsWith('2512.00001 Spaced Retrieval') && /\.(mp4|webm)$/.test(film_download.suggestedFilename()), 'the video downloads as a file named after the paper');
  check(filmBytes.length > 20_000 && (filmBytes.subarray(4, 8).toString() === 'ftyp' || filmBytes[0] === 0x1a), 'and is a real video file');
  check(spoken.slice(voicedBefore).length === 3, 'without voicing the slides again');
  await page.keyboard.press('Escape');
  check(await film.count() === 0, 'Escape closes the video');
  speechBytes = savedSpeechBytes;

  await slides.getByRole('tab', { name: /^Slide 1:/ }).click();
  const heardBefore = spoken.length;
  await slides.getByRole('button', { name: 'Listen to slides' }).click();
  await page.waitForTimeout(400);
  check(spoken.slice(heardBefore).some((said) => said.startsWith('Spaced Retrieval for Language Models starts')), 'Listen speaks the deck from the first card');
  check(await page.locator('section[aria-label="Now reading"]').count() === 0, 'the deck follows the voice itself, with no second copy of the script');
  const heardFirst = spoken.length;
  await slides.getByRole('button', { name: 'Next slide' }).click();
  await page.waitForTimeout(400);
  check(spoken.slice(heardFirst).some((said) => said.startsWith('The method revisits')), 'turning a card while listening moves the voice to it');
  await page.waitForFunction(() => document.querySelector('[aria-roledescription="slide"]')?.getAttribute('aria-label')?.startsWith('Slide 2'));
  check(true, 'and the deck shows the card being heard');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();

  // The library keeps the brief, so reopening needs no new request.
  await page.reload();
  await page.waitForSelector('[role="tab"]');
  await page.locator('header button', { hasText: 'History' }).click();
  await page.locator('text=Spaced Retrieval for Language Models').first().click();
  await page.waitForSelector('article[aria-label="Paper brief"]');
  check(briefRequests.length === 1, 'reopening a paper from history shows its brief without asking again');
  check(await page.locator('article[aria-label="Answer"]').count() === 3, 'and its conversation is still there');
  check(await page.locator('[aria-roledescription="slide"]').count() === 1 && slideRequests.length === 1, 'and its slides, without making them again');

  await page.close();
}

// --- Discover and the reading list ---------------------------------------------
{
  const { page, discoverRequests, list } = await openApp({ width: 1100, height: 900 });
  await page.locator('[role="tab"]', { hasText: 'Papers' }).click();
  await page.locator('button', { hasText: 'Discover' }).click();

  const interests = page.getByLabel('Your interests');
  check((await interests.inputValue()).includes('Rust'), 'interests start from sensible defaults');
  await interests.fill('Rust, LLM inference, agents');
  await page.locator('button[aria-pressed]', { hasText: 'cs.PL' }).click();
  await page.locator('button', { hasText: 'Find papers' }).click();
  await page.waitForSelector('ol[aria-label="Discovered papers"] li');

  check(discoverRequests[0]?.interests === 'Rust, LLM inference, agents', 'discovery is sent the reader’s interests');
  check(discoverRequests[0]?.categories.includes('cs.PL'), 'and the categories they picked');
  const rows = page.locator('ol[aria-label="Discovered papers"] > li');
  check(await rows.count() === 3, 'every paper is listed');
  check((await rows.first().innerText()).includes('Rust-style ownership'), 'best first, with why it matters');
  check((await rows.first().innerText()).includes('Hugging Face ▲87'), 'and where it was found');

  if (SCREENSHOTS) await page.screenshot({ path: `${SCREENSHOTS}/papers-discover.png`, fullPage: true });

  await rows.nth(0).locator('input[type="checkbox"]').check();
  await rows.nth(1).locator('input[type="checkbox"]').check();
  await page.locator('button', { hasText: 'Add 2 to reading list' }).click();
  await page.waitForSelector('ul[aria-label="Reading list"] li');
  check(list.length === 2 && list[0].arxivId === '2512.00003', 'the chosen papers are added');

  // The stub marks them ready on the next read; the view polls while pending.
  await page.waitForFunction(() => document.querySelectorAll('ul[aria-label="Reading list"] button').length > 0 &&
    [...document.querySelectorAll('ul[aria-label="Reading list"] button')].some((b) => b.textContent.includes('Open brief')), null, { timeout: 15_000 });
  check(true, 'queued briefs turn ready without a reload');
  check((await page.locator('[role="group"][aria-label="Papers"]').innerText()).includes('2'), 'the tab counts briefs ready and unopened');

  if (SCREENSHOTS) {
    await page.waitForTimeout(400); // let the tab highlight finish its transition
    await page.screenshot({ path: `${SCREENSHOTS}/papers-reading-list.png` });
  }

  await page.locator('ul[aria-label="Reading list"] li', { hasText: 'Borrow-Checked' }).locator('button', { hasText: 'Open brief' }).click();
  await page.waitForSelector('article[aria-label="Paper brief"]');
  check((await page.locator('article[aria-label="Paper brief"] h2').innerText()).includes('Borrow-Checked KV Caches'), 'a ready brief opens in the brief view');
  check(list[0].seenAt !== null, 'and is marked seen');

  await page.locator('button', { hasText: 'Discover' }).click();
  check((await rows.first().innerText()).includes('On your list'), 'papers already listed are marked in Discover');
  await page.close();
}

// --- Phone -------------------------------------------------------------------
{
  const { page } = await openApp({ width: 390, height: 844 });
  await page.locator('[role="tab"]', { hasText: 'Paper' }).click();
  await page.getByLabel('Paper link or arXiv id').fill('2512.00001');
  await page.locator('button', { hasText: 'Brief Me' }).click();
  await page.waitForSelector('article[aria-label="Paper brief"]');

  // Measured only with real styles: an unstyled page says nothing about the layout that ships.
  if (existsSync(TAILWIND)) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(overflow <= 0, `nothing overflows sideways on a phone (${overflow}px)`);
  } else {
    console.log(`SKIP  phone overflow check: no Tailwind at ${TAILWIND} (run npm run test:assets)`);
  }
  if (SCREENSHOTS) await page.locator('article[aria-label="Paper brief"]').screenshot({ path: `${SCREENSHOTS}/paper-phone.png` });
  await page.close();
}

await browser.close();

if (failures.length > 0) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nall passed');
