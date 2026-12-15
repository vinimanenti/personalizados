// "Limpar sem IA" no navegador: fundo sólido fora + bordas transparentes aparadas. Não chama nenhuma API.
import { cleanPixels, opaqueBounds, mergeMasks } from './clean-core.mjs';

export interface CleanOptions { tolerance?: number; inner?: boolean; bg?: number[] | null }

export async function cleanWithoutAI(dataUrl: string, opts: CleanOptions = {}): Promise<string> {
  const { tolerance = 30, inner = true, bg = null } = opts;
  const img = await new Promise<HTMLImageElement>((res, rej) => { const el = new Image(); el.onload = () => res(el); el.onerror = rej; el.src = dataUrl; });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  cleanPixels(id.data, c.width, c.height, tolerance, { inner, bg });
  const box = opaqueBounds(id.data, c.width, c.height);
  if (!box) throw new Error('A limpeza apagou a imagem inteira — a arte tem a mesma cor do fundo.');
  ctx.putImageData(id, 0, 0);
  const out = document.createElement('canvas');
  out.width = box.w; out.height = box.h;
  out.getContext('2d')!.drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return out.toDataURL('image/png');
}

// Cor do fundo da imagem original: média dos 4 cantos (null se os cantos já forem transparentes).
export async function cornerColor(dataUrl: string): Promise<number[] | null> {
  const img = await new Promise<HTMLImageElement>((res, rej) => { const el = new Image(); el.onload = () => res(el); el.onerror = rej; el.src = dataUrl; });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const pts = [[0, 0], [c.width - 1, 0], [0, c.height - 1], [c.width - 1, c.height - 1]].map(([x, y]) => ctx.getImageData(x, y, 1, 1).data);
  const op = pts.filter((p) => p[3] >= 200);
  if (!op.length) return null;
  return [0, 1, 2].map((k) => Math.round(op.reduce((s, p) => s + p[k], 0) / op.length));
}

function loadImg(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => { const el = new Image(); el.onload = () => res(el); el.onerror = rej; el.src = src; });
}
function pixels(img: HTMLImageElement, w: number, h: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}
function cropToPng(id: ImageData): string {
  const box = opaqueBounds(id.data, id.width, id.height);
  if (!box) throw new Error('A limpeza apagou a imagem inteira.');
  const c = document.createElement('canvas'); c.width = id.width; c.height = id.height;
  c.getContext('2d')!.putImageData(id, 0, 0);
  const out = document.createElement('canvas'); out.width = box.w; out.height = box.h;
  out.getContext('2d')!.drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return out.toDataURL('image/png');
}

// Modo "IA do navegador": junta o recorte da IA (cut) com a limpeza pela cor do original (src).
export async function cleanHybrid(src: string, cut: string, opts: CleanOptions = {}): Promise<string> {
  const { tolerance = 30, inner = true } = opts;
  const [a, b] = await Promise.all([loadImg(src), loadImg(cut)]);
  const w = a.naturalWidth, h = a.naturalHeight;
  const orig = pixels(a, w, h), ai = pixels(b, w, h);
  const byColor = new ImageData(new Uint8ClampedArray(orig.data), w, h);
  const r = cleanPixels(byColor.data, w, h, tolerance, { inner });
  if (!r.background) return cropToPng(ai); // original já era transparente: fica o recorte da IA
  const merged = mergeMasks(orig.data, byColor.data, ai.data, r.background, 60, w, h, 1, true);
  return cropToPng(new ImageData(merged, w, h));
}

// "Alterar a cor": pinta tudo o que aparece (alpha > 0) numa cor só, mantendo a transparência das bordas.
export async function recolor(dataUrl: string, hex: string): Promise<string> {
  const img = await loadImg(dataUrl);
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  const n = parseInt(hex.replace('#', ''), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  for (let p = 0; p < id.data.length; p += 4) if (id.data[p + 3]) { id.data[p] = r; id.data[p + 1] = g; id.data[p + 2] = b; }
  ctx.putImageData(id, 0, 0);
  return c.toDataURL('image/png');
}

// Modo "Como no Vetorizar (1 cor)": o mesmo motor da aba Vetorizar (Potrace) com "Remover fundo" e
// 1 cor — só as partes mais escuras que o limite ficam, viram vetor liso e voltam como PNG nítido.
export async function traceOneColor(dataUrl: string, opts: { color: string; threshold: number | null }): Promise<{ png: string; threshold: number }> {
  const { traceImage } = await import('../../lib/art-trace.js');
  const blob = await (await fetch(dataUrl)).blob();
  const res = await traceImage(blob, { colors: 1, removeBg: true, monoColor: opts.color, threshold: opts.threshold });
  const [w, h] = res.px;
  const svgUrl = URL.createObjectURL(new Blob([res.svg], { type: 'image/svg+xml' }));
  try {
    const img = await loadImg(svgUrl);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d')!.drawImage(img, 0, 0, w, h);
    const id = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h);
    return { png: cropToPng(id), threshold: res.threshold };
  } finally { URL.revokeObjectURL(svgUrl); }
}
