// checks how the analyzer build the request for gemini
import type { GeminiClientProvider } from '../src/server/adapters/outbound/gemini/geminiClient';
import { GeminiContentAnalyzer } from '../src/server/adapters/outbound/gemini/geminiContentAnalyzer';
import type { Logger } from '../src/server/application/ports/logger';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

const logger: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const prompt = { systemInstruction: 'be short', userPrompt: 'write notes' };
const video = 'https://www.youtube.com/watch?v=o4I_hOz_MLw';

interface SentRequest {
  contents: { parts: object[] };
  config: { tools?: unknown };
}

// a fake gemini client that only remembers the requests it gets
const sent: SentRequest[] = [];
const client = {
  get: () => ({
    models: {
      generateContent: async (request: SentRequest) => {
        sent.push(request);
        return { text: 'notes' };
      },
    },
  }),
} as unknown as GeminiClientProvider;
const analyzer = new GeminiContentAnalyzer(client, logger);

// a video link goes as a file part, before the question
await analyzer.analyze({ prompt, videoUrl: video });
const withVideo = sent[0];
check(withVideo.contents.parts.length === 2, 'the video and the question are sent');
check(JSON.stringify(withVideo.contents.parts[0]) === JSON.stringify({ fileData: { fileUri: video } }), 'the video is a fileData part');
check(JSON.stringify(withVideo.contents.parts[1]) === JSON.stringify({ text: 'write notes' }), 'the question comes after the video');
check(withVideo.config.tools === undefined, 'no web search tool when it was not asked for');

// without a video nothing changes
await analyzer.analyze({ prompt });
check(sent[1].contents.parts.length === 1, 'without a video only the question is sent');

// a pdf still goes as bytes
await analyzer.analyze({ prompt, attachments: [{ mimeType: 'application/pdf', data: 'QUJD' }] });
const pdfPart = sent[2].contents.parts[0];
check(JSON.stringify(pdfPart) === JSON.stringify({ inlineData: { mimeType: 'application/pdf', data: 'QUJD' } }), 'a pdf is still sent as bytes');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
