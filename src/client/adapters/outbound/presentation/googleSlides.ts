/**
 * Puts a .pptx into the reader's Google Drive as a Google Slides file.
 *
 * Sign-in is Google Identity Services' token flow with the `drive.file`
 * scope, which reaches only files this app creates, never the rest of the
 * reader's Drive. The token stays in memory for its lifetime and is never
 * sent to EchoRead's server: the upload goes from the browser to Google.
 */

const GIS_SCRIPT = 'https://accounts.google.com/gsi/client';
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink';
const SLIDES_TYPE = 'application/vnd.google-apps.presentation';
/** Where a reader without one-step upload drops the downloaded file. */
export const DRIVE_URL = 'https://drive.google.com/drive/my-drive';

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  requestAccessToken(options?: { prompt?: string }): void;
}
declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient(config: {
            client_id: string;
            scope: string;
            callback: (response: TokenResponse) => void;
            error_callback?: (error: { type?: string; message?: string }) => void;
          }): TokenClient;
        };
      };
    };
  }
}

let script: Promise<void> | null = null;

/**
 * Loads Google's sign-in script. Called ahead of time, because the sign-in
 * window has to open straight from the click, before anything is awaited,
 * or the browser blocks it as a pop-up.
 */
export function preloadGoogleSignIn(): Promise<void> {
  script ??= new Promise<void>((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    const tag = document.createElement('script');
    tag.src = GIS_SCRIPT;
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => {
      script = null;
      tag.remove();
      reject(new Error('Google sign-in could not load. Check your connection or ad blocker, then try again.'));
    };
    document.head.appendChild(tag);
  });
  return script;
}

let token: { value: string; expiresAt: number } | null = null;

function hasDriveToken(): boolean {
  return token !== null && token.expiresAt > Date.now() + 60_000;
}

/**
 * Asks Google for access to files this app creates. Must be called straight
 * from a click; the script must already be loaded (see preloadGoogleSignIn).
 */
export function requestDriveAccess(clientId: string): Promise<string> {
  if (hasDriveToken()) return Promise.resolve(token!.value);
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) return Promise.reject(new Error('Google sign-in is still loading. Try again in a moment.'));
  return new Promise<string>((resolve, reject) => {
    oauth2
      .initTokenClient({
        client_id: clientId,
        scope: DRIVE_FILE_SCOPE,
        callback: (response) => {
          if (!response.access_token) {
            reject(new Error(response.error_description || 'Google did not give access to Drive.'));
            return;
          }
          token = { value: response.access_token, expiresAt: Date.now() + (response.expires_in ?? 3600) * 1000 };
          resolve(response.access_token);
        },
        error_callback: (error) =>
          reject(new Error(error.type === 'popup_closed' ? 'The Google sign-in window was closed.' : error.message || 'Google sign-in failed.')),
      })
      .requestAccessToken();
  });
}

/** Uploads the deck, converted to Google Slides, and returns the link that opens it. */
export async function uploadAsGoogleSlides(accessToken: string, name: string, pptx: Blob): Promise<string> {
  const body = new FormData();
  body.append('metadata', new Blob([JSON.stringify({ name, mimeType: SLIDES_TYPE })], { type: 'application/json' }));
  body.append('file', pptx);
  const response = await fetch(UPLOAD_URL, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body });
  if (response.status === 401) token = null;
  if (!response.ok) throw new Error(`Google Drive refused the upload (${response.status}).`);
  const file = (await response.json()) as { id?: string; webViewLink?: string };
  if (!file.id) throw new Error('Google Drive did not return the new file.');
  return file.webViewLink ?? `https://docs.google.com/presentation/d/${encodeURIComponent(file.id)}/edit`;
}
