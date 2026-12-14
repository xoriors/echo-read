/** A video Gemini cannot open gets one clear message, and no other model is tried for it. */
import { mapGeminiVideoError, VIDEO_NOT_PUBLIC_MESSAGE } from '../src/server/adapters/outbound/gemini/geminiErrorMapper';
import { ContentUnavailableError, RateLimitedError } from '../src/shared/domain/errors';

const failures: string[] = [];
const check = (ok: boolean, label: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};
const body = (code: number, message: string, status = 'INVALID_ARGUMENT') =>
  new Error(`got status: ${code}. ${JSON.stringify({ error: { code, message, status } })}`);

const privateVideo = mapGeminiVideoError(body(400, 'The video is private and cannot be processed.'), 'x');
check(privateVideo instanceof ContentUnavailableError && privateVideo.message === VIDEO_NOT_PUBLIC_MESSAGE, 'a private video gets the public-only message');
check(privateVideo.status === 400, 'as a 400, so no other model is tried');
check(mapGeminiVideoError(body(403, 'The caller does not have permission', 'PERMISSION_DENIED'), 'x') instanceof ContentUnavailableError, 'a 403 on a video means it cannot be opened');
check(mapGeminiVideoError(body(400, 'Video unavailable'), 'x') instanceof ContentUnavailableError, 'so does "Video unavailable"');
check(mapGeminiVideoError(body(400, 'Unable to access the video at the given URI.'), 'x') instanceof ContentUnavailableError, 'and "unable to access the video"');

const missingModel = mapGeminiVideoError(body(404, 'models/gemini-x is not found for API version v1beta', 'NOT_FOUND'), 'x');
check(!(missingModel instanceof ContentUnavailableError) && missingModel.status === 404, 'a retired model is still a 404, so the next model is tried');
check(mapGeminiVideoError(body(429, 'Resource exhausted', 'RESOURCE_EXHAUSTED'), 'x') instanceof RateLimitedError, 'quota stays a rate limit');
check(!(mapGeminiVideoError(body(400, 'thinking level is not supported'), 'x') instanceof ContentUnavailableError), 'other bad requests keep their own message');

console.log(failures.length === 0 ? '\nDONE all passed' : `\nDONE ${failures.length} failed`);
process.exit(failures.length === 0 ? 0 : 1);
