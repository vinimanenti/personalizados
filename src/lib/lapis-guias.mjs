// Lápis DTF UV: guias de corte. Descobre os cortes retos, de ponta a ponta, que soltam todos os nomes de uma faixa, e
// gera um PDF só com essas linhas, na mesma medida do PDF de impressão. As camadas de impressão nunca recebem as guias.
// Sem navegador, testado em tests/lapis-guias.test.mjs.
import { stackSheets } from "./name-labels.mjs";

const EPS = 1e-6, MM = 72 / 25.4;
const f = n => +n.toFixed(3);

// Tipos de arquivo. Só "guia" é o uso normal; picote e pré-corte servem para teste físico e nunca vêm ligados.
// Cada um tem o seu nome de cor, para um RIP não cortar por engano uma guia comum.
export const TIPOS_DE_GUIA = {
  guia: { label: "Guia de corte (linha contínua)", spot: "GuiaCorte", arquivo: "guias" },
  picote: { label: "Picote (teste)", spot: "PerfCutContour", arquivo: "TESTE-picote" },
  precorte: { label: "Pré-corte (teste)", spot: "CutContour", arquivo: "TESTE-pre-corte" },
};

/** Espaços livres entre os intervalos, de ponta a ponta e com pelo menos `min` mm: o meio de cada um é um corte possível. */
function vaos(rs, a, b, min) {
  const xs = rs.map(r => [r[a], r[b]]).sort((m, n) => m[0] - n[0]), out = [];
  let fim = xs[0][1];
  for (const [i, j] of xs) { if (i >= fim + min - 1e-3) out.push((fim + i) / 2); fim = Math.max(fim, j); }
  return out;
}

/**
 * Cortes retos de uma folha: { linhas: [{ x1, y1, x2, y2 }], passos, ok }. `passos` = quantos cortes em sequência até
 * soltar o nome mais difícil (depois de separar o cabeçalho e as duas metades). ok = false: algum nome não sai com corte reto.
 */
export function cortesRetos(sheet) {
  // Vão menor que o espaço entre nomes não serve: a linha passaria rente à letra. Só o espaço de 1 mm usa o limite menor.
  const folgado = cortar(sheet, 2);
  return folgado.ok ? folgado : cortar(sheet, 1);
}

function cortar(sheet, min) {
  const rets = sheet.placed.map(({ box, x, y, cel }) => cel || { x0: x + box.minX, x1: x + box.maxX, y0: y + box.minY, y1: y + box.maxY });
  if (!rets.length) return { linhas: [], passos: 0, ok: true };
  const linhas = [], topoNomes = Math.min(...rets.map(r => r.y0));
  const topo = sheet.code ? (sheet.code.y + sheet.code.box.maxY + topoNomes) / 2 : 0;
  if (sheet.code) linhas.push({ x1: 0, y1: topo, x2: sheet.w, y2: topo });
  const cruza = sheet.cutX && rets.some(r => r.x0 < sheet.cutX - EPS && r.x1 > sheet.cutX + EPS);
  const metades = sheet.cutX && !cruza ? [[0, sheet.cutX], [sheet.cutX, sheet.w]] : [[0, sheet.w]];
  if (metades.length > 1) linhas.push({ x1: sheet.cutX, y1: topo, x2: sheet.cutX, y2: sheet.h });
  let ok = true;
  const dividir = (rs, x0, y0, x1, y1) => {
    if (rs.length < 2) return 0;
    const hs = vaos(rs, "y0", "y1", min), vs = hs.length ? [] : vaos(rs, "x0", "x1", min);
    if (!hs.length && !vs.length) { ok = false; return 0; }
    let passos = 0;
    if (hs.length) {
      for (const y of hs) linhas.push({ x1: x0, y1: y, x2: x1, y2: y });
      const ys = [y0, ...hs, y1];
      for (let i = 1; i < ys.length; i++) passos = Math.max(passos, dividir(rs.filter(r => r.y0 > ys[i - 1] - EPS && r.y1 < ys[i] + EPS), x0, ys[i - 1], x1, ys[i]));
    } else {
      for (const x of vs) linhas.push({ x1: x, y1: y0, x2: x, y2: y1 });
      const xs = [x0, ...vs, x1];
      for (let i = 1; i < xs.length; i++) passos = Math.max(passos, dividir(rs.filter(r => r.x0 > xs[i - 1] - EPS && r.x1 < xs[i] + EPS), xs[i - 1], y0, xs[i], y1));
    }
    return passos + 1;
  };
  const passos = Math.max(...metades.map(([a, b]) => { const rs = rets.filter(r => r.x0 >= a - EPS && r.x1 <= b + EPS); return rs.length ? dividir(rs, a, topo, b, sheet.h) : 0; }));
  return { linhas: emendar(linhas), passos, ok };
}

// Trechos seguidos na mesma reta viram uma linha só: menos levantadas de lâmina.
function emendar(linhas) {
  const retas = new Map();
  for (const l of linhas) {
    const v = l.x1 === l.x2, k = `${v ? "v" : "h"}${(v ? l.x1 : l.y1).toFixed(3)}`;
    if (!retas.has(k)) retas.set(k, { v, pos: v ? l.x1 : l.y1, ts: [] });
    retas.get(k).ts.push(v ? [l.y1, l.y2] : [l.x1, l.x2]);
  }
  return [...retas.values()].flatMap(({ v, pos, ts }) => {
    const out = [];
    for (const [a, b] of ts.sort((m, n) => m[0] - n[0])) { const u = out.at(-1); if (u && a <= u[1] + 1e-3) u[1] = Math.max(u[1], b); else out.push([a, b]); }
    return out.map(([a, b]) => (v ? { x1: pos, y1: a, x2: pos, y2: b } : { x1: a, y1: pos, x2: b, y2: pos }));
  });
}

/** PDF só com as guias, folha por folha na mesma posição e medida do PDF de impressão. `picote` = { corte, ponte } em mm. */
export async function pdfDeGuias(PDFLib, sheets, gap, tipo = "guia", picote = { corte: 2, ponte: 1 }) {
  const { PDFDocument, PDFName } = PDFLib, t = TIPOS_DE_GUIA[tipo];
  const doc = await PDFDocument.create(), ctx = doc.context;
  const fn = ctx.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 1, 0, 0], N: 1 });
  const cor = ctx.register(ctx.obj([PDFName.of("Separation"), PDFName.of(t.spot), PDFName.of("DeviceCMYK"), fn]));
  const semCorte = [];
  for (const page of stackSheets(sheets, { gap })) {
    const pg = doc.addPage([page.w * MM, page.h * MM]), H = pg.getHeight();
    pg.node.normalizedEntries().Resources.set(PDFName.of("ColorSpace"), ctx.obj({ CS1: cor }));
    let c = `q\n/CS1 CS 1 SCN\n0.25 w\n${tipo === "picote" ? `[${f(picote.corte * MM)} ${f(picote.ponte * MM)}] 0 d\n` : ""}`;
    for (const { sheet, oy } of page.items) {
      const { linhas, ok } = cortesRetos(sheet);
      if (!ok) semCorte.push(sheet);
      for (const l of linhas) c += `${f(l.x1 * MM)} ${f(H - (l.y1 + oy) * MM)} m ${f(l.x2 * MM)} ${f(H - (l.y2 + oy) * MM)} l S\n`;
    }
    pg.node.addContentStream(ctx.register(ctx.flateStream(c + "Q\n")));
  }
  doc.setTitle(`${t.label} — não imprimir`);
  doc.setCreator("Sticker Studio");
  return { bytes: await doc.save(), semCorte: semCorte.length };
}
