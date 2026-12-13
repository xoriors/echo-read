import { isRangedSelection, type PdfSelection } from '../../shared/domain/contentSource';
import { OPTIONS_PER_QUIZ_ITEM } from '../../shared/domain/studyPack';
import type { ReadMode, SummaryMode } from '../../shared/domain/readMode';
import { formatTimestamp } from '../../shared/domain/videoNotes';

/**
 * The editorial rules of EchoRead, expressed as prompts.
 *
 * These are domain knowledge, not infrastructure: they say what a "short
 * summary" or a "clean article" means for this product. The Gemini adapter
 * knows how to send a `Prompt`; it does not know what is in one.
 */

export interface Prompt {
  systemInstruction: string;
  userPrompt: string;
}

/**
 * How much source text a summary hands to the model in one call.
 *
 * About 100,000 tokens: a long-form article whole, and well inside the
 * model's input window. A summary writes back a paragraph or a page, so unlike
 * "full text" its size is bounded by its input, not its output. "Full text"
 * is never clipped: it goes through {@link articleCleanupPrompt} in parts.
 */
export const MAX_SOURCE_CHARACTERS = 400_000;

/** Sentinel the model is told to emit when it cannot do the job at all. */
export const REFUSAL_SENTINEL = 'ERROR:';

const LONG_SUMMARY_TEMPLATE = `
**Brief Summary:**
[A concise, one-paragraph summary of the content's main point.]

**Key Topics Discussed:**
- **[Topic 1]:** [A brief explanation of the first key topic.]
- **[Topic 2]:** [A brief explanation of the second key topic.]
- **[And so on for major topics...]**

**Key Takeaways:**
- [The most important conclusion or takeaway from the content.]
- [Another significant insight or actionable point.]
- [And so on for key takeaways...]

Return only this structured analysis, without any added commentary.
`;

function clip(text: string): string {
  return text.substring(0, MAX_SOURCE_CHARACTERS);
}

/** Condenses scraped page text into a short or an in-depth summary. */
export function articlePrompt(articleText: string, readMode: SummaryMode): Prompt {
  const source = clip(articleText);

  if (readMode === 'short') {
    return {
      systemInstruction:
        'You are an expert article summarizer. Your task is to take text extracted from a webpage, summarize it into a single concise paragraph, and return only the summary text.',
      userPrompt: `Please summarize the following text into a concise, single-paragraph summary. Return only the summary text, without any added commentary or conversation.\n\nText:\n${source}`,
    };
  }

  return {
    systemInstruction:
      'You are an expert article analyst. Your task is to take text extracted from a webpage and generate a structured, in-depth summary in the requested format.',
    userPrompt: `Please create an in-depth summary of the following text extracted from a webpage. The output must strictly follow this format, using Markdown:\n\n${LONG_SUMMARY_TEMPLATE}\n\nText:\n${source}`,
  };
}

/**
 * Asks for one part of a scraped page back as clean article text.
 *
 * A long page is cleaned in parts (see `splitArticleIntoParts`), so the model
 * is told which part it holds: a part from the middle starts and ends
 * mid-article, and must be returned whole rather than read as an excerpt to
 * tidy up or summarise. A part that is all page chrome comes back empty.
 */
export function articleCleanupPrompt(
  partText: string,
  { part, total }: { part: number; total: number },
): Prompt {
  const position =
    total === 1
      ? 'the text extracted from a webpage'
      : `part ${part} of ${total} of the text extracted from a webpage, in order. It may begin or end mid-paragraph; the other parts are handled separately`;

  return {
    systemInstruction:
      'You are an expert article extractor. Your task is to take raw text from a webpage and return only the clean, main article content suitable for text-to-speech. You reproduce the article in full, word for word: you never summarise, shorten or skip any of it.',
    userPrompt: `Below is ${position}. Extract only the main article content. Exclude all extraneous material like advertisements, navigation menus, sidebars, headers, footers, and comment sections. Return every sentence of the article content in full, as clean text suitable for text-to-speech conversion, without any added commentary. If there is no article content in it at all, return nothing.\n\nText:\n${partText}`,
  };
}

/** Condenses text the user pasted in themselves. */
export function pastedTextPrompt(text: string, readMode: SummaryMode): Prompt {
  if (readMode === 'long') {
    return {
      systemInstruction:
        'You are an expert text analyst. Your task is to take a piece of text, create a structured, in-depth summary in the requested format, and return only that summary.',
      userPrompt: `Please provide an in-depth summary of the following text. The output must strictly follow this format, using Markdown:\n\n${LONG_SUMMARY_TEMPLATE}\n\nText:\n${text}`,
    };
  }

  return {
    systemInstruction:
      'You are an expert text summarizer. Your task is to take a piece of text, create a concise, single-paragraph summary, and return only the summary text.',
    userPrompt: `Please summarize the following text into a single, concise paragraph. Return only the summary text, without any added commentary or conversation.\n\nText:\n${text}`,
  };
}

function selectionClause(selection: PdfSelection): string {
  if (!isRangedSelection(selection) || !selection.start || !selection.end) return '';
  const unit = selection.mode === 'pages' ? 'pages' : 'chapters';
  return ` from ${unit} ${selection.start} to ${selection.end}`;
}

/** Reads an attached PDF, honouring the page/chapter range the user picked. */
export function pdfPrompt(readMode: ReadMode, selection: PdfSelection): Prompt {
  const scope = selectionClause(selection);
  const refusalRule = ` If you cannot process the PDF for any reason, respond with the single phrase: '${REFUSAL_SENTINEL} Unable to process PDF.'`;

  switch (readMode) {
    case 'short':
      return {
        systemInstruction: `You are an expert document summarizer. Your task is to take a PDF, summarize it concisely into a single paragraph${scope}, and return only the summary text.${refusalRule}`,
        userPrompt: `Please provide a concise, single-paragraph summary of the attached PDF document${scope}. Return only the summary text, without any added commentary or conversation.`,
      };
    case 'long':
      return {
        systemInstruction: `You are an expert document analyst. Your task is to take a PDF, create a structured, in-depth summary in the requested format${scope}, and return only that summary.${refusalRule}`,
        userPrompt: `Please create an in-depth summary of the attached PDF document${scope}. The output must strictly follow this format, using Markdown:\n\n${LONG_SUMMARY_TEMPLATE}`,
      };
    default:
      return {
        systemInstruction: `You are an expert text extractor. Your task is to take a PDF and return only its text content${scope}, clean and ready for text-to-speech.${refusalRule}`,
        userPrompt: `Please extract all the text content${scope} from the attached PDF document. Return only the clean text, formatted for readability, without any added commentary or conversation.`,
      };
  }
}

/**
 * Version of {@link videoContentPrompt}. Cached analyses are stored under it,
 * so bump it whenever the prompt or the shape of its answer changes: the old
 * analyses then stop matching and every video is analysed again.
 * 2: notes from the video itself instead of web search results.
 * 3: notes as sections with times, answered as JSON.
 * 4: a verdict and a skip map; a focus goal; long videos in chunks.
 */
export const VIDEO_PROMPT_VERSION = 4;

export interface VideoPromptOptions {
  /** What the reader wants from the video, when they said. */
  goal?: string | null;
  /** The part of a long video this request is shown, in seconds. */
  chunk?: { start: number; end: number } | null;
}

/**
 * asks the model to write notes with times from the video it is shown.
 * duration is the real length in seconds, when we know it.
 */
export function videoContentPrompt(duration: number | null = null, options: VideoPromptOptions = {}): Prompt {
  const withHours = (duration ?? options.chunk?.end ?? 0) >= 3600;
  const clock = (seconds: number): string => formatTimestamp(seconds, withHours);
  // telling the model how long the video is keeps its times inside the video
  const length =
    duration === null ? [] : [`The video is ${clock(duration)} long, so no time can be later than that.`];
  const chunk = options.chunk
    ? [
        '',
        `You are shown only the part of the video from ${clock(options.chunk.start)} to ${clock(options.chunk.end)}.`,
        'Write notes for that part only.',
        `Write every time from the start of the WHOLE video, not from the start of this part: the first time you write is about ${clock(options.chunk.start)}.`,
      ]
    : [];
  const goal = options.goal?.trim();
  const focus = goal
    ? [
        '',
        `The reader wants this from the video: "${goal}".`,
        '- focus: everything relevant to that, first and in full detail, each point with its time.',
        '  If the video has nothing on it, give no focus points and say so in the tldr.',
        '- Keep the rest of the notes brief.',
      ]
    : [];

  return {
    systemInstruction: [
      'You are writing notes so the reader never has to watch this video.',
      'You can see and hear the attached video. Write only what is in the video.',
      'Answer only with the JSON that was asked for.',
    ].join(' '),
    userPrompt: [
      'Write notes for the attached YouTube video.',
      '',
      'Rules:',
      '- Extract the substance, not a description of it. If the video lists N items, list all N.',
      '- Include concrete numbers, prices, names, commands, code and URLs exactly as stated or shown on screen.',
      '- Transcribe important on-screen text (slides, code, diagrams) that the speaker refers to.',
      "- Separate the speaker's claims and opinions from demonstrated facts. Mark opinions by ending them with (opinion).",
      '- Write code, identifiers, commands, flags and file names in backticks, like `tokio::spawn`.',
      '- When a point is about code or a command shown on screen, copy it verbatim into that point\'s code field',
      '  (a few lines at most). Leave code out otherwise.',
      "- Don't pad. If the video has little substance, say so.",
      '',
      'Structure:',
      '- title: the title of the video.',
      '- tldr: three bullets at most, the main points.',
      '- sections: the video split in order, each with a start and an end.',
      '- points: the details of a section, each with the time where it is said or shown.',
      '- resources: tools, books, papers or links the video mentions, each with the time.',
      '- segments: the whole video split into stretches, each one of: content, intro, outro, sponsor,',
      '  self_promo, filler or tangent. Together they cover the video from start to end without overlapping.',
      '- verdict: call is watch, skim or skip; reason is one honest sentence; watchOnly lists the parts',
      '  worth watching, each with why. Be honest. If 80% is filler, say so.',
      ...focus,
      ...chunk,
      '',
      'Every time is written as minutes and seconds from the start of the video, like 12:22.',
      'When the video is an hour or longer, write hours too, like 1:02:15.',
      'Read each time from the clock of the video, do not guess it.',
      ...length,
      'A point must be inside the start and end of its section. Sections must not overlap.',
      'Write plain text. Do not use markdown, no asterisks.',
    ].join('\n'),
  };
}

/**
 * The summary and verdict of a long video, written from the notes of its
 * parts. Text only: the video is not sent again.
 */
export function videoReducePrompt(notesText: string, goal: string | null = null): Prompt {
  return {
    systemInstruction:
      'You turn the notes of the parts of one long video into its summary and verdict. Use only the notes. Answer only with the JSON that was asked for.',
    userPrompt: [
      'These are notes for each part of one video, in order, with times.',
      '',
      notesText,
      '',
      '- tldr: three bullets at most, the main points of the whole video.',
      '- verdict: call is watch, skim or skip; reason is one honest sentence; watchOnly lists up to five',
      '  parts worth watching, each with why. Be honest. If most of it is filler, say so.',
      ...(goal ? [`The reader wants this from the video: "${goal}". Mention in the tldr whether the video covers it.`] : []),
      'Write times as minutes and seconds, like 12:22, or 1:02:15 past an hour. Plain text, no markdown.',
    ].join('\n'),
  };
}

/** Answers a question from the saved notes alone, or says they do not cover it. */
export function videoNotesQuestionPrompt(notesText: string, question: string): Prompt {
  return {
    systemInstruction: [
      'You answer questions about a video using only its notes, which have times.',
      'If the notes do not answer the question fully, set covered to false and, when the notes',
      'suggest where in the video the answer is, give that part as lookAt. Never guess.',
      'Answer only with the JSON that was asked for.',
    ].join(' '),
    userPrompt: [
      'Notes of the video:',
      notesText,
      '',
      `Question: ${question}`,
      '',
      'Cite the time of every moment your answer rests on, with a short quote of what is said there.',
      'Write times as minutes and seconds, like 12:22, or 1:02:15 past an hour. Plain text, no markdown.',
    ].join('\n'),
  };
}

/** Answers a question by watching the video, or a part of it. */
export function videoQuestionPrompt(question: string, clip: { start: number; end: number } | null): Prompt {
  const withHours = (clip?.end ?? 0) >= 3600;
  return {
    systemInstruction: [
      'You answer questions about the attached YouTube video, from what is said and shown in it.',
      'If the video does not answer the question, set covered to false and say so plainly. Never guess.',
      'Answer only with the JSON that was asked for.',
    ].join(' '),
    userPrompt: [
      `Question: ${question}`,
      ...(clip
        ? [
            `You are shown the part of the video from ${formatTimestamp(clip.start, withHours)} to ${formatTimestamp(clip.end, withHours)}.`,
            'Write every time from the start of the WHOLE video.',
          ]
        : []),
      'Cite the time of every moment your answer rests on, with a short quote of what is said or shown there.',
      'Write times as minutes and seconds, like 12:22, or 1:02:15 past an hour. Plain text, no markdown.',
    ].join('\n'),
  };
}

export function isRefusal(text: string): boolean {
  return text.trim().startsWith(REFUSAL_SENTINEL);
}

/**
 * Asks for a study pack over one batch of pages.
 *
 * Three things here are deliberate, and all three come from the evidence this
 * feature is built on.
 *
 * Pre-questions come *before* the content, because prequestioning works by
 * directing attention during reading rather than testing after it.
 *
 * The instruction is to produce retrieval items, never a summary. Summarising
 * is rated low-utility; practice testing is one of only two techniques rated
 * high, so a pack that drifts into prose has failed at its purpose.
 *
 * Distractors get the most specific instruction in the prompt because they are
 * the measured weak point: across the AI-MCQ studies, distractor efficiency is
 * consistently where generated items fall short of human-written ones. Asking
 * for three, requiring each to be defensibly wrong, and requiring the model to
 * check each against the source is aimed squarely at that.
 *
 * `sourcePage` must be a real page from this batch and `sourceQuote` must be
 * copied verbatim, because the caller verifies the quote occurs on the cited
 * page and discards the item when it does not.
 */
export function studyPackPrompt(
  batchText: string,
  { firstPage, lastPage, itemCount }: { firstPage: number; lastPage: number; itemCount: number },
): Prompt {
  const pageRange =
    firstPage === lastPage ? `page ${firstPage}` : `pages ${firstPage} to ${lastPage}`;

  return {
    systemInstruction: [
      'You write study material that makes a learner recall, not reread.',
      'You never summarise: every item you produce must require the learner to retrieve something.',
      'You ground every item in the supplied text and cite the page it came from.',
      'You never invent a page number or a quotation.',
    ].join(' '),
    userPrompt: `The text below is ${pageRange} of a document. Each page begins with a
marker like [Page 7]; everything after a marker belongs to that page, until the
next marker. Use those markers to decide which page a quotation came from.

Produce study material as JSON matching the supplied schema.

Requirements:
- ${itemCount} flashcards. Front asks something specific; back answers it in one or two sentences.
- ${Math.max(1, Math.round(itemCount / 2))} multiple-choice questions, each with exactly ${OPTIONS_PER_QUIZ_ITEM} options.
  * Exactly one option is correct.
  * The other ${OPTIONS_PER_QUIZ_ITEM - 1} must be plausible to someone who has not read carefully, yet
    unambiguously wrong to someone who has. Before emitting each wrong option,
    check it against the text and confirm the text contradicts it or does not
    support it. Do not use "all of the above", "none of the above", joke
    options, or options that are obviously absurd.
  * Give the rationale for the correct answer.
  * Tag each with a Bloom level: recall, understand, apply, or analyse. Do not
    make every item recall.
- 2 to 3 pre-questions: what a reader should be looking for in this passage,
  asked before they read it.
- 1 self-explanation prompt asking the learner to explain a key idea in their
  own words.

For every flashcard, question and self-explanation prompt:
- "sourcePage" must be a page number between ${firstPage} and ${lastPage}.
- "sourceQuote" must be copied word for word from the text below, from that
  page, short enough to locate the claim (roughly 5 to 20 words).

Text:
${batchText}`,
  };
}

/**
 * Grades a learner's own-words explanation against the passage it came from.
 *
 * The model marks rather than the learner because the finding this feature is
 * built on is that people judge their own understanding badly — the illusion of
 * competence is strongest exactly after reading something fluent. Handing back
 * a reference answer and asking "how did you do?" gives the judgement to the
 * faculty least able to make it.
 *
 * What separates useful feedback from flattery is the instruction to name what
 * is *missing*. A model shown an answer and asked to comment will agree with
 * it; being told that omissions are the point, and that the source decides what
 * counts as one, is what makes the reply worth reading.
 *
 * Citations follow the pack's rule — real page, verbatim quote — because the
 * caller checks each one and discards the points it cannot verify.
 */
export function explanationFeedbackPrompt(
  prompt: string,
  answer: string,
  sourceText: string,
  { firstPage, lastPage }: { firstPage: number; lastPage: number },
): Prompt {
  const pageRange =
    firstPage === lastPage ? `page ${firstPage}` : `pages ${firstPage} to ${lastPage}`;

  return {
    systemInstruction: [
      'You give a learner feedback on an explanation they wrote in their own words.',
      'You judge only against the supplied source, never against what you happen to know.',
      'You are candid about what is missing: agreeing with a weak answer teaches nothing.',
      'You never invent a page number or a quotation.',
    ].join(' '),
    userPrompt: `The text below is ${pageRange} of a document a learner has been
studying. Each page begins with a marker like [Page 7]; everything after a
marker belongs to that page, until the next marker.

They were asked:
${prompt}

They wrote:
${answer}

Return JSON matching the supplied schema.

- "covered": what they got right, each stated in the source's own terms.
- "missed": what the source treats as central to this question and their answer
  left out. This is the most useful part of the reply — do not pad it, and do
  not leave it empty just to be encouraging.
- "incorrect": claims the source contradicts. Leave this empty if there are
  none. A difference of wording or emphasis is not an error, and neither is a
  claim the source simply does not address — if the source does not settle it,
  say so in the summary instead of marking it wrong.
- "summary": one or two sentences, addressed to the learner, saying where their
  explanation stands and what to look at next.

For every point in every list:
- "sourcePage" must be a page number between ${firstPage} and ${lastPage}.
- "sourceQuote" must be copied word for word from the text below, from that
  page, short enough to locate the claim (roughly 5 to 20 words).

Text:
${sourceText}`,
  };
}

/** What the brief prompt is told about the paper besides its text. */
export interface PaperBriefContext {
  title: string;
  authors: readonly string[];
  abstract: string;
  /**
   * The paper's text, each section opened by a marker such as
   * `[S3.SS2] 3.2 Methods and Baselines`. Absent when the paper is attached
   * as a PDF instead, because arXiv has no HTML rendering of it.
   */
  sectionedText?: string;
}

/**
 * Asks for a layered brief of a research paper.
 *
 * The reader is busy and technical: they want to know in two sentences whether
 * the paper matters to them, in a paragraph what it did, and then what to
 * *take* from it. So the prompt pushes hard on specifics — numbers, baselines,
 * datasets — because a brief that says "improves performance significantly"
 * has told the reader nothing, and on separating what the authors claim from
 * what the brief itself judges, because a summary that adopts a paper's own
 * framing uncritically is advertising.
 *
 * The output is read aloud as well as shown, so it is written as plain
 * sentences: no Markdown, and maths said in words rather than LaTeX.
 *
 * Section ids must come from the markers, because the caller drops every id it
 * cannot find in the paper's outline.
 */
export function paperBriefPrompt({ title, authors, abstract, sectionedText }: PaperBriefContext): Prompt {
  const citing = sectionedText
    ? `The paper's text is below. Each section starts with a marker in square
brackets holding its id, then its number and title, e.g. "[S3.SS2] 3.2 Methods".
Whenever a field asks for section ids, use ids exactly as they appear in those
markers. Never invent an id. Cite the most specific section that supports the
claim; cite nothing rather than guess.`
    : `The paper is attached as a PDF. It has no section ids, so leave every
"sectionIds" list empty and every "sectionId" an empty string. In "heading",
give the section's number and title as printed in the paper.`;

  return {
    systemInstruction: [
      'You brief busy engineers and researchers on research papers so they can decide what matters without reading the whole paper.',
      'You are concrete: you name the method, the baselines, the datasets and the numbers.',
      'You never invent results, numbers or claims that are not in the paper.',
      'You keep what the authors claim separate from your own judgement, and say which is which.',
      'Your output is read aloud as well as shown: write plain sentences without Markdown, and say mathematics in words instead of LaTeX.',
    ].join(' '),
    userPrompt: `Write a brief of this paper as JSON matching the supplied schema.

Title: ${title}
Authors: ${authors.join(', ') || 'unknown'}
Abstract: ${abstract || 'not available'}

Fields:
- "tldr": two or three sentences. What problem, what they did, the headline result with its number.
- "summary": one paragraph of 120 to 180 words: the problem and why it matters, the approach and what is new about it, how it was evaluated (against what, on what), the main results with numbers, and the most important caveat.
- "sectionNotes": for each main section of the paper in order, and for any appendix that holds something a reader would miss (negative results, costs, key ablations), 2 to 4 short points saying what that section establishes. Skip references and boilerplate. "heading" is the section's title.
- "lessons": 3 to 5 lessons learned: the insights that generalise beyond this paper's exact setup.
- "practical": 3 to 5 things a practitioner could take from it and use or try, stated as concrete actions or rules of thumb.
- "limitations": 2 to 4 limitations and caveats. Include those the authors state, and any you see in the evaluation yourself; start the latter with "Not stated by the authors:".
- "openQuestions": 2 or 3 questions the paper leaves open, worth following up.
- "keyTerms": 3 to 8 terms a reader needs, each defined in one sentence as the paper uses it.

Each list item is one or two sentences. ${citing}

${sectionedText ? `Paper text:\n${sectionedText}` : ''}`.trim(),
  };
}
