/** Thin wrappers over browser APIs, kept out of the components. */

/**
 * Whether a page may turn its own sound down. Not on an iPhone or iPad, where
 * only the buttons on the side change what is heard: a volume set by a page is
 * put back to what it was a moment later.
 */
export async function canSetVolume(element: HTMLMediaElement = document.createElement('audio')): Promise<boolean> {
  element.volume = 0.5;
  await new Promise((resolve) => setTimeout(resolve, 50));
  return element.volume === 0.5;
}

export function downloadTextFile(fileName: string, contents: string): void {
  downloadBlob(fileName, new Blob([contents], { type: 'text/plain' }));
}

export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
