// "Limpar sem IA" no navegador: fundo sólido fora + bordas transparentes aparadas. Não chama nenhuma API.
import { cleanPixels, opaqueBounds } from './clean-core.mjs';

export interface CleanOptions { tolerance?: number; inner?: boolean }

export async function cleanWithoutAI(dataUrl: string, opts: CleanOptions = {}): Promise<string> {
  const { tolerance = 30, inner = true } = opts;
  const img = await new Promise<HTMLImageElement>((res, rej) => { const el = new Image(); el.onload = () => res(el); el.onerror = rej; el.src = dataUrl; });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  cleanPixels(id.data, c.width, c.height, tolerance, { inner });
  const box = opaqueBounds(id.data, c.width, c.height);
  if (!box) throw new Error('A limpeza apagou a imagem inteira — a arte tem a mesma cor do fundo.');
  ctx.putImageData(id, 0, 0);
  const out = document.createElement('canvas');
  out.width = box.w; out.height = box.h;
  out.getContext('2d')!.drawImage(c, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  return out.toDataURL('image/png');
}
