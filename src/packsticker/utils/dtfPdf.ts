// PDF no padrão das abas DTF (Etiquetas Nome / Lápis DTF UV): folha com o cabeçalho de separação
// (barras CMYK, LOJA, código do pedido e código de barras), a arte colorida e as máscaras do
// Branco e do Verniz (cores spot TOYO) no contorno de cada adesivo, com sobreposição.
// Vários pedidos saem um embaixo do outro (stackSheets), como o "Gerar PDF único" das outras abas.
import { DEFAULT_OPTS, buildHeader, pdfLayers, sheetContent, stackSheets, HEADER, headerWhite } from '../../lib/name-labels.mjs';
import { alphaToStencil } from '../../lib/art-upload.mjs';
import type { QueueJob } from './queueStore';

const MM = 72 / 25.4;
const f = (v: number) => (Math.round(v * 1000) / 1000).toString();

/* eslint-disable @typescript-eslint/no-explicit-any */
const loadScript = async (urls: string[], global: string) => {
  for (const u of urls) {
    try { const r = await fetch(u); if (!r.ok) continue; return new Function(`${await r.text()};return ${global};`)(); } catch { /* próximo */ }
  }
  throw new Error(`Falha ao carregar ${global}`);
};
let libs: Promise<any[]> | null = null;
const loadLibs = () => (libs ||= Promise.all([
  loadScript(['https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js', 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js'], 'PDFLib'),
  loadScript(['https://unpkg.com/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js', 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js'], 'fontkit'),
]).catch((e) => { libs = null; throw e; }));
let fontsP: Promise<any> | null = null;
const loadFonts = () => (fontsP ||= loadLibs().then(async ([, fontkit]) => {
  const base = (import.meta as any).env?.BASE_URL || '/';
  const get = async (file: string) => { const r = await fetch(`${base}fonts/${file}`); if (!r.ok) throw new Error(`Fonte ${file} não encontrada`); return new Uint8Array(await r.arrayBuffer()); };
  const [role, header] = await Promise.all([get('times.ttf'), get('montserrat-bold.ttf')]);
  return { role: fontkit.create(role), header: fontkit.create(header), names: {} };
}).catch((e) => { fontsP = null; throw e; }));

// Altura que o cabeçalho ocupa no topo da folha (mm), para a montagem começar abaixo dele.
export function headerSpaceMm(widthMm: number, paddingMm: number, gapMm: number) {
  const s = Math.min(1, (widthMm - 2 * paddingMm) / HEADER.w);
  return HEADER.h * s + gapMm;
}

// PNG da arte + máscara 1 bit do contorno (alpha ≥ 50%), na resolução da imagem.
async function prepImage(dataUrl: string) {
  const img = await new Promise<HTMLImageElement>((res, rej) => { const el = new Image(); el.onload = () => res(el); el.onerror = rej; el.src = dataUrl; });
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, c.width, c.height);
  const png = /^data:image\/png/.test(dataUrl) ? dataUrl : c.toDataURL('image/png');
  const bytes = Uint8Array.from(atob(png.split(',')[1]), (ch) => ch.charCodeAt(0));
  return { bytes, w: c.width, h: c.height, bits: alphaToStencil(data, c.width, c.height) };
}

export async function buildDtfPdf(jobs: QueueJob[], opts: { white?: boolean; varnish?: boolean; gap?: number } = {}): Promise<Uint8Array> {
  const { white = true, varnish = true, gap = DEFAULT_OPTS.gap } = opts;
  if (!jobs.length) throw new Error('Nada para gerar.');
  const [[PDFLib], fonts] = await Promise.all([loadLibs(), loadFonts()]);
  const { PDFDocument, PDFName } = PDFLib;
  const doc = await PDFDocument.create();
  const ctx = doc.context;

  // Cada imagem entra uma vez só no PDF (150 cópias = 1 imagem).
  const xobj: Record<string, any> = {}, byUrl = new Map<string, { color: string; mask: string }>();
  for (const job of jobs) for (const url of Object.values(job.images)) {
    if (byUrl.has(url)) continue;
    const n = byUrl.size + 1, p = await prepImage(url);
    xobj[`Img${n}`] = (await doc.embedPng(p.bytes)).ref;
    xobj[`Msk${n}`] = ctx.register(ctx.flateStream(p.bits, { Type: 'XObject', Subtype: 'Image', Width: p.w, Height: p.h, ImageMask: true, BitsPerComponent: 1 }));
    byUrl.set(url, { color: `Img${n}`, mask: `Msk${n}` });
  }

  // Branco e Verniz: as mesmas cores spot das outras abas DTF.
  const layers = pdfLayers({ ...DEFAULT_OPTS, letter: 'white', whiteLayer: white, varnishLayer: varnish }).filter((l: any) => l.spot);
  const colorSpaces: Record<string, any> = {};
  layers.forEach((l: any) => {
    const fn = ctx.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: l.alt, N: 1 });
    colorSpaces[l.cs] = ctx.register(ctx.obj([PDFName.of('Separation'), PDFName.of(l.spot), PDFName.of('DeviceCMYK'), fn]));
  });
  const gsRef = ctx.register(ctx.obj({ Type: 'ExtGState', op: true, OP: true, OPM: 1 }));

  const sheets = jobs.map((job) => {
    const code = buildHeader(fonts, { orderCode: job.orderCode, store: job.store, sheetW: job.widthMm, margin: job.paddingMm });
    return { w: job.widthMm, h: job.heightMm, placed: [], code: code ? { x: job.paddingMm, y: job.paddingMm, box: code } : null, job };
  });
  for (const page of stackSheets(sheets, { gap })) {
    const pg = doc.addPage([page.w * MM, page.h * MM]);
    const pageH = pg.getHeight();
    const res = pg.node.normalizedEntries().Resources;
    if (layers.length) res.set(PDFName.of('ColorSpace'), ctx.obj(colorSpaces));
    res.set(PDFName.of('ExtGState'), ctx.obj({ GSOver: gsRef }));
    res.set(PDFName.of('XObject'), ctx.obj(xobj));
    let content = '';
    for (const { sheet, oy } of page.items as any[]) {
      const job: QueueJob = sheet.job;
      content += sheetContent(sheet, [], pageH, null, oy); // cabeçalho (barras CMYK + preto)
      // Posição de cada cópia: girada = 90° horário, como na prévia.
      const cm = (it: QueueJob['items'][number]) => {
        const X = it.x * MM, W = it.w * MM, H = it.h * MM, Yb = pageH - (it.y + oy + it.h) * MM;
        return (it.rot ? [0, -H, W, 0, X, Yb + H] : [W, 0, 0, H, X, Yb]).map(f).join(' ') + ' cm';
      };
      const refs = job.items.map((it) => ({ it, r: byUrl.get(job.images[it.key]) })).filter((x) => x.r);
      content += refs.map(({ it, r }) => `q\n${cm(it)}\n/${r!.color} Do\nQ\n`).join('');
      for (const l of layers as any[]) {
        // No Branco entra também o retângulo por baixo do código do pedido e do código de barras (bobina transparente).
        content += `q\n/GSOver gs\n/${l.cs} cs 1 scn\n` + refs.map(({ it, r }) => `q\n${cm(it)}\n/${r!.mask} Do\nQ\n`).join('') + (l.key === 'white' ? headerWhite(sheet, oy, pageH) : '') + 'Q\n';
      }
    }
    pg.node.addContentStream(ctx.register(ctx.flateStream(content)));
  }
  doc.setTitle(`Montar Adesivos — ${jobs.map((j) => j.orderCode).filter(Boolean).join(', ') || 'sem código'}`);
  doc.setCreator('Sticker Studio');
  return doc.save();
}
