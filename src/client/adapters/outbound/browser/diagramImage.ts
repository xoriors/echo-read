import { convertToExcalidrawElements, exportToBlob, exportToSvg } from '@excalidraw/excalidraw';
import { parseMermaidToExcalidraw } from '@excalidraw/mermaid-to-excalidraw';

export type DiagramScene = { elements: ReturnType<typeof convertToExcalidrawElements>; files: Record<string, unknown> };

/** A Mermaid flowchart as Excalidraw shapes. Rejects when it will not parse. */
export async function diagramScene(mermaid: string): Promise<DiagramScene> {
  const { elements, files } = await parseMermaidToExcalidraw(mermaid, { themeVariables: { fontSize: '16px' } });
  return { elements: convertToExcalidrawElements(elements, { regenerateIds: false }), files: files ?? {} };
}

function exportInput(scene: DiagramScene, dark: boolean) {
  return {
    elements: scene.elements,
    files: scene.files as never,
    appState: { exportBackground: false, exportWithDarkMode: dark, exportPadding: 16 },
  };
}

/**
 * A diagram as a still picture, for a slide: an SVG document (shown through
 * an <img>, so nothing in it can run) and its drawn size.
 */
export async function diagramSvg(mermaid: string, dark: boolean): Promise<{ svg: string; width: number; height: number }> {
  const element = await exportToSvg(exportInput(await diagramScene(mermaid), dark));
  const width = Number.parseFloat(element.getAttribute('width') ?? '') || 800;
  const height = Number.parseFloat(element.getAttribute('height') ?? '') || 450;
  return { svg: element.outerHTML, width, height };
}

/** A diagram as a PNG on white, for a PowerPoint or Slides file. */
export async function diagramPng(mermaid: string): Promise<Blob> {
  const scene = await diagramScene(mermaid);
  const input = exportInput(scene, false);
  return exportToBlob({ ...input, appState: { ...input.appState, exportBackground: true, viewBackgroundColor: '#ffffff', exportScale: 2 }, mimeType: 'image/png' });
}
