# EchoRead

> [!WARNING]
> This is just experimental at this point; it is still under development. Please do not use it with sensitive data for now; please wait for a
stable release.
> It's mostly ideal for experimental and learning projects.**

EchoRead transforms any written content — articles, books, PDFs, newsletters, or webpages — into a clear, natural spoken experience.
Upload a link, and within seconds, the app reads it aloud in a human voice.
It’s built for everyone who wants to absorb knowledge hands-free — from visually impaired users to professionals on the move.

Articles, pasted text, PDFs (whole, or a page/chapter range) and YouTube videos
can all be turned into narrated audio, in full or as a short or in-depth
summary.

YouTube videos become **video notes**, written from the video itself so you
rarely need to watch it: every section and point has a timestamp, and a click
plays that moment in a mini-player pinned to the corner (▶ **Play section**
plays one section and stops; the playing section is highlighted as it goes).
A **verdict** and **skip map** show how much of the video matters, using
SponsorBlock's crowd-sourced segments where they exist, with an optional
auto-skip of intros, sponsors and filler. Say what you want from the video
(*"just the pricing"*) and that comes first, in full; **Ask the video** answers
follow-up questions with cited timestamps, from the notes when they cover it
and from the video otherwise. Long videos (podcasts, lectures) are analysed in
parts, by chapter when the uploader wrote them, and the notes fill in as each
part finishes. Notes are cached per video (**Re-analyze** asks again) and export
as **Markdown** with timestamp links for Obsidian or Notion.

Research papers get their own **Paper** tab: paste an arXiv link (or an
alphaXiv / Hugging Face Papers link, or a bare id like `2512.24601`) and get a
layered brief — TL;DR, summary, section-by-section notes, then lessons,
practical takeaways, limitations and open questions. Claims link back to the
section of the paper that supports them, every layer can be listened to on its
own (with the spoken words highlighted as you go), and the brief downloads as
Markdown.

Every figure, table and algorithm in the paper is collected into a
**Figures and tables** gallery under the summary: thumbnails you can filter by
kind, each opening full size with its caption, a link to it in the paper, and
the arrow keys to walk through the rest. Tables come through as real cells.

Under every brief, **Ask about this paper** is a chat grounded in the paper's
full text: one-tap questions (key numbers, weaknesses, how to implement it),
answers that cite sections inline, follow-up suggestions, and **diagrams** drawn
as editable Excalidraw sketches you can download as PNG or SVG. **Think harder**
sends a question to a stronger model at high reasoning effort. Conversations are
kept per paper in the browser.

**Slides** turn a paper into a short narrated deck with its own figures,
tables and diagrams. **Present** shows it as a full-screen 16:9 slideshow with
speaker notes and the voice; the deck downloads as **PowerPoint** (.pptx, with
the narration as speaker notes), which Keynote and Google Slides also open.

**Discover** finds new papers on demand: it reads Hugging Face's daily papers
and the newest arXiv submissions in the categories you pick, merges the
duplicates, and ranks them against a line describing your interests. Tick the
ones you want and they go on your **reading list**, where their briefs are
written on the server in the background — close the tab, and a notification
says when they are ready.

## Running it

```bash
npm install
cp .env.example .env   # then fill in GEMINI_API_KEY
npm run dev            # http://localhost:3000
```

`.env` is git-ignored. The server also reads the same variables straight from
the environment, so CI and hosting platforms can inject them without a file.

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | yes | Article clean-up, summarisation, PDF reading, text-to-speech |
| `GEMINI_<JOB>_MODELS` | no | Comma-separated model chain for one job: `READING`, `BRIEF`, `RANKING`, `STUDY`, `CHAT` or `DEEP`. Defaults are in `src/server/adapters/outbound/gemini/geminiModels.ts` |
| `GEMINI_TEXT_MODELS` | no | One chain for every text job that has no job-specific override |
| `GEMINI_TTS_MODELS` | no | Model chain for narration |
| `GEMINI_DEEP_MODELS` | no | The `DEEP` job: "Think harder" in the paper chat, at high effort (default `gemini-4-argon`, then Hydrogen and the 3.x Flash chain; Argon needs billing on the key; like every job, it falls back to `GEMINI_TEXT_MODELS` when that is set) |
| `YOUTUBE_API_KEY` | no | YouTube Data API: a video's real length, chapters and channel. Without it, long videos are analysed in one request and times are checked against the notes alone |
| `BROWSERLESS_API_KEY` | no | Remote-browser fallback for pages that need JavaScript to render |
| `PORT` | no | Defaults to `3000` |

Other scripts:

```bash
npm run typecheck   # tsc --noEmit
npm run build       # client bundle + server bundle into dist/
npm start           # run the built server (needs NODE_ENV=production)
npm test            # every test suite, including the ones in a real browser
```

The browser suites need Chromium. Run `npm run test:browser-install`.

## Architecture

The code is organised as two hexagons (ports & adapters) — a browser
application and a server application — sharing a small domain vocabulary and
the HTTP contract between them. Dependencies point inward: nothing in
`domain/` or `application/` imports React, Express, `fetch`, `window` or the
Gemini SDK.

```
src/shared    domain vocabulary + wire contract
src/server    domain → application (ports, use cases) → adapters (http, gemini, scrapers)
src/client    domain → application (ports, use cases) → adapters (react, http, web audio)
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full layout and the
reasoning behind where things live.

## Contribute

Feel free to fork, change, and use it however you want. We always appreciate it if you build something interesting and feel like sharing pull requests.

How to contribute:
- Please see [CONTRIBUTING.md](https://github.com/xoriors/rencfs/blob/main/.github/CONTRIBUTING.md)

## Get in touch

- Part of [xorio](https://xorio.rs/)
- [hello@xorio.rs](mailto:hello@xorio.rs)
- [LinkedIn](https://www.linkedin.com/company/xorio)
