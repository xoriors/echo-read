import { AppError, ContentUnavailableError, RateLimitedError, UpstreamError, messageOf } from '../../../../shared/domain/errors';

const RETRY_HINT = /retry in ([0-9.]+)s/i;
const RATE_LIMIT_MARKERS = ['429', 'quota', 'resource_exhausted'];
const UNAVAILABLE_MARKERS = ['503', 'unavailable'];

interface GoogleApiErrorBody {
  error?: { code?: number; message?: string; status?: string };
}

/**
 * The Gemini SDK reports failures as `Error`s whose message often *contains* a
 * JSON body. Digging that out is adapter work: everything above this file sees
 * a typed {@link AppError} instead.
 */
export function mapGeminiError(error: unknown, fallbackMessage: string): AppError {
  if (error instanceof AppError) return error;

  const { raw, status, message } = describe(error, fallbackMessage);
  const retryAfterSeconds = parseRetryHint(raw);

  if (isRateLimited(status, message)) {
    return new RateLimitedError(message, status === 503 ? 503 : 429, retryAfterSeconds);
  }

  return new UpstreamError(message, status);
}

/** The HTTP status and message inside an SDK error, as Google sent them. */
function describe(error: unknown, fallbackMessage: string): { raw: string; status: number; message: string } {
  const raw = messageOf(error, fallbackMessage);
  const body = parseEmbeddedJson(raw);
  return {
    raw,
    status: body?.error?.code ?? (error as { status?: number })?.status ?? 500,
    message: body?.error?.message ?? raw,
  };
}

function parseEmbeddedJson(raw: string): GoogleApiErrorBody | null {
  const start = raw.indexOf('{');
  if (start === -1) return null;

  try {
    return JSON.parse(raw.substring(start)) as GoogleApiErrorBody;
  } catch {
    return null;
  }
}

function parseRetryHint(raw: string): number | undefined {
  const seconds = RETRY_HINT.exec(raw)?.[1];
  return seconds ? Math.ceil(parseFloat(seconds)) + 2 : undefined;
}

function isRateLimited(status: number, message: string): boolean {
  if (status === 429 || status === 503) return true;
  const haystack = message.toLowerCase();
  return [...RATE_LIMIT_MARKERS, ...UNAVAILABLE_MARKERS].some((marker) => haystack.includes(marker));
}

/** What the reader sees when Gemini cannot open the video at all. */
export const VIDEO_NOT_PUBLIC_MESSAGE =
  'Only public YouTube videos can be analyzed. This one may be private, unlisted, age-restricted or removed.';

/** Wording Gemini uses when it cannot open a YouTube video, as opposed to a bad prompt or model. */
const VIDEO_INACCESSIBLE =
  /\b(private|unlisted|age[- ]restricted|video (is )?(unavailable|not available|not found|removed|deleted)|(cannot|could not|unable to) (access|fetch|retrieve|read|load|open) (the )?(video|file|uri|youtube))/i;

/**
 * A failure on a request that carried a YouTube video, reworded when it means
 * the video cannot be opened. It stays a 400, so no other model is tried: a
 * private video is private to every one of them.
 */
export function mapGeminiVideoError(error: unknown, fallbackMessage: string): AppError {
  if (error instanceof AppError) return error;
  // Read before the generic mapping, which takes "unavailable" for an overloaded server.
  const { status, message } = describe(error, fallbackMessage);
  if (status === 403 || (status >= 400 && status < 500 && status !== 429 && VIDEO_INACCESSIBLE.test(message))) {
    return new ContentUnavailableError(VIDEO_NOT_PUBLIC_MESSAGE);
  }
  return mapGeminiError(error, fallbackMessage);
}
