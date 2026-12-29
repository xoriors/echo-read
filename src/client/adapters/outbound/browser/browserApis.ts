/** Thin wrappers over browser APIs, kept out of the components. */

/**
 * Whether a page may turn its own sound down. Not on an iPhone or iPad, where
 * the volume of a media element always reads 1 and only the buttons on the
 * side change what is heard.
 */
export function canSetVolume(element: HTMLMediaElement = document.createElement('audio')): boolean {
  element.volume = 0.5;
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
