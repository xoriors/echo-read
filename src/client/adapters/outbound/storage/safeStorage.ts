/**
 * `localStorage`, or `null` where it cannot be used. Privacy modes can expose
 * the object yet throw on every write, so it is probed with a write first.
 */
export function safeStorage(): Storage | null {
  try {
    const probe = '__echoread_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}
