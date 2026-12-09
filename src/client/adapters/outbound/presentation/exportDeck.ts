import type { PaperBrief } from '../../../../shared/domain/paperBrief';
import type { PaperDeck } from '../../../../shared/domain/paperSlides';
import { buildPptx, type SlideAssets, type SlideImage } from './pptxDeck';

export const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

async function blobImage(blob: Blob): Promise<SlideImage> {
  const [data, bitmap] = await Promise.all([
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }),
    createImageBitmap(blob),
  ]);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return { data, ...size };
}

/** Longest side of an SVG figure drawn to a PNG for a slide. */
const SVG_RASTER_PX = 1600;

/** An SVG figure drawn to a PNG, since slide apps do not all take SVG. */
async function svgAsImage(blob: Blob): Promise<SlideImage> {
  const url = URL.createObjectURL(blob);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const width = picture.naturalWidth || 800;
    const height = picture.naturalHeight || 450;
    const scale = SVG_RASTER_PX / Math.max(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas to draw the figure on.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Pictures for an exported deck. Figure images come from arxiv.org, which
 * allows any origin to read them; diagrams are drawn here with the same code
 * the page uses (loaded on first use). A picture that fails is left out.
 */
const browserAssets: SlideAssets = {
  async image(url) {
    if (!url.startsWith('https://arxiv.org/')) return null;
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.type === 'image/svg+xml') return svgAsImage(blob);
    if (!/^image\/(png|jpe?g|gif)$/.test(blob.type)) return null;
    return blobImage(blob);
  },
  async diagram(diagram) {
    const { diagramPng } = await import('../browser/diagramImage');
    return blobImage(await diagramPng(diagram.mermaid));
  },
};

/** The deck as a .pptx file, built in the browser. PptxGenJS loads on first use. */
export async function deckAsPptx(brief: PaperBrief, deck: PaperDeck): Promise<Blob> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = await buildPptx(PptxGenJS, brief, deck, browserAssets);
  const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
  return blob.type === PPTX_TYPE ? blob : new Blob([blob], { type: PPTX_TYPE });
}
