# Architecture

EchoRead is organised as **two hexagons** (ports & adapters) that meet at a
shared contract: a browser application that decides *how a document is read
aloud*, and a server application that decides *how a source becomes text*.

```
                    ┌──────────── src/shared ────────────┐
                    │  domain vocabulary + wire contract │
                    └────────────────────────────────────┘
                             ▲                  ▲
   ┌─────────────────────────┴──────┐   ┌───────┴───────────────────────────┐
   │        src/client              │   │          src/server               │
   │                                │   │                                   │
   │  React ──▶ use cases ──▶ ports │   │  HTTP ──▶ use cases ──▶ ports     │
   │  (driving)            (driven) │   │  (driving)          (driven)      │
   │                          │     │   │                        │          │
   │            HTTP / <audio> /    │   │        Gemini / Jina / raw fetch / │
   │            clipboard / storage │   │        Browserless / console       │
   └────────────────────────────────┘   └───────────────────────────────────┘
```

The rule that shapes every directory: **dependencies point inward.** Domain
knows nothing. Application knows domain and its own ports. Adapters know
application. Nothing in `domain/` or `application/` imports React, Express,
`fetch`, `window` or the Gemini SDK.

## Layout

```
src/
├── shared/                     Vocabulary both sides speak
│   ├── domain/                 ReadMode, SourceKind, PdfSelection,
│   │                           GroundingSource, VideoNotes, voices, error types
│   └── contracts/api.ts        Route paths and request/response payloads
│
├── server/
│   ├── domain/                 ContentDocument, RawArticle, prompts,
│   │                           video notes (schema, time checks)
│   ├── application/
│   │   ├── ports/              ArticleFetcher, ContentAnalyzer,
│   │   │                       SpeechSynthesizer, VideoTitleFetcher,
│   │   │                       VideoDurationFetcher, Logger
│   │   └── usecases/           ReadArticle, AnalyzeVideo, SummarizeText,
│   │                           ReadPdf, SpeakText
│   ├── adapters/
│   │   ├── inbound/http/       Express routers, request parsing,
│   │   │                       error translation, static site
│   │   └── outbound/           article/  jina, http, browserless, fallback
│   │                           gemini/   analyzer, synthesizer, error mapper
│   │                           logging/  console logger
|   |                           youtube/ video title (oEmbed) and length
│   ├── config/                 environment + composition root
│   └── main.ts                 process entry point
│
└── client/
    ├── domain/                 Narration, chunking, highlighting, playback,
    │                           library rules, form validation
    ├── application/
    │   ├── ports/              ContentGateway, SpeechGateway, AudioOutput,
    │   │                       Ticker, StatusChannel, PdfSource,
    │   │                       LibraryRepository, MediaControls
    │   ├── narrationPlayer.ts  the reading engine
    │   ├── videoPlayback.ts    the explainer video's sound
    │   └── usecases/           LoadContent, LibraryService
    ├── adapters/
    │   ├── inbound/react/      App, components, hooks, DI context
    │   └── outbound/           http/    api client + gateways
    │                           audio/   media element output, PCM, ticker
    │                           pdf/     local file + remote download
    │                           status/  in-process pub/sub
    │                           storage/ library repository
    │                           browser/ clipboard, downloads, media buttons
    ├── config/container.ts     composition root
    └── main.tsx                browser entry point
```

## Where things live

**Prompts are domain, not infrastructure.** `server/domain/prompts.ts` defines
what "short summary" or "clean article" means for this product. The Gemini
adapter knows how to send a `Prompt`; it does not know what is in one.

**Fetching an article is a chain of responsibility.**
`FallbackArticleFetcher` walks a reader proxy, a plain GET and a remote browser
in order of cost, and each delegate declares how much text it must return
before its answer counts. Adding or reordering a strategy is a change to one
array in `server/config/container.ts`.

**Errors are types, not strings.** Adapters translate provider failures into
`ValidationError`, `ContentUnavailableError`, `RateLimitedError`,
`ConfigurationError` and `UpstreamError` at the boundary. One Express
middleware turns those into status codes, and the browser's API client reads
the code back to decide whether retrying could possibly help.

**The reading engine is framework-free.** `NarrationPlayer` owns chunk
synthesis, caching, prefetch, seam-crossing and the transport state machine. It
reaches the network, the speaker and the frame clock only through ports, and
publishes an immutable snapshot that React binds to with
`useSyncExternalStore`. Swapping the view layer would not touch it.

**Everything that speaks keeps playing in the background.** Narration, cards
and the explainer video each play through a `MediaElementAudioOutput`, because
a phone lets a page run in the background only while a media element is playing.
Three rules follow. Moving on never depends on a frame or a timer: the sound
ending is enough. Waiting for speech is done with `hold()`, which plays silence, so the
page never stops being one that plays. And the phone may pause a sound by
itself, so the output reports what the app did not ask for. The embedded YouTube
player is the exception: what it does in the background is YouTube's decision.

**Composition happens in exactly two files.** `server/config/container.ts` and
`client/config/container.ts` are the only modules that name concrete adapters.
Everything else depends on interfaces, which is what makes the ports worth
having: a test builds a container from fakes and exercises the real use cases.

**A paper's citations are checked, not trusted.** `BriefPaperUseCase` reads
arXiv's HTML rendering, whose LaTeXML outline gives every section a stable
anchor (`S3.SS2`). The model sees each section under its id and must cite those
ids; any id not in the outline is dropped before it can become a dead link. A
paper with no HTML rendering falls back to its PDF and gets a brief without
links. Parsing lives in `server/domain/arxivHtml.ts`; arXiv itself is behind the
`PaperSource` port.

**The reading list is the queue.** `paper_reading_item` rows are both what a
reader sees and the jobs `PaperBriefQueue` drains. The machine scales to zero
when idle, so nothing about background work lives only in memory: a row left
`preparing` by a stopped process is re-queued at the next boot, and a brief any
reader already has is reused rather than paid for again. Discovery reads every
`PaperFeed` in parallel and degrades — one feed down, or ranking unavailable,
still returns a list and says what is missing.

**Answers about a paper are checked the same way.** `AskPaperUseCase` keeps
the last few papers' text in memory for an hour, so a conversation fetches the
paper once. The paper's text leads the prompt and the question ends it, so
questions about one paper share a prefix Gemini can cache. Inline `[S3.SS2]`
citations are filtered against the outline; a diagram is accepted only as a
Mermaid flowchart, which the browser turns into Excalidraw shapes in a chunk
loaded on first use.

**Each Gemini job has its own model chain and thinking level.**
`geminiModels.ts` names them (briefs and chat lead with Gemini 4 Hydrogen,
ranking with 3.5 Flash-Lite, narration with 3.8 Flash-Lite TTS), each chain
ends on an older known-good model, and `GEMINI_<JOB>_MODELS` overrides one.
A model that rejects a thinking level is asked again without one.

## Adding things

- **A new content source** — add a case to `LoadContentCommand`, a method on
  `ContentGateway`, a use case on the server, a route, and a form component.
  The player is untouched.
- **A different speech provider** — implement `SpeechSynthesizer`, wire it in
  the server container. Nothing else changes. For an on-device model the port
  to implement is `SpeechGateway` on the *client* side instead; see
  [TEXT-TO-SPEECH-ALTERNATIVES.md](./TEXT-TO-SPEECH-ALTERNATIVES.md).
- **A different storage backend** — implement `LibraryRepository` and swap it
  in the client container, as `LocalStorageLibraryRepository` does. The cap and
  de-duplication rules stay in `client/domain/library.ts`.

## Further reading

- [TEXT-TO-SPEECH.md](./TEXT-TO-SPEECH.md) — how narration actually works
  today: chunking, the model fallback chain, the headerless-PCM decode, and
  what leaves the device.
- [TEXT-TO-SPEECH-ALTERNATIVES.md](./TEXT-TO-SPEECH-ALTERNATIVES.md) — open and
  on-device models, and what it would take to keep narration off a provider's
  servers.
