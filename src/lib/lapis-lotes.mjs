// Lápis DTF UV: divide a fila em PDFs de cerca de `alvoM` metros de bobina, na ordem da fila.
// Nenhum pedido é cortado: as faixas do mesmo código vão sempre para o mesmo PDF.
// Sem navegador, testado em tests/lapis-lotes.test.mjs.
import { stackSheets } from "./name-labels.mjs";
import { baseDe } from "./lapis-historico.mjs";

export const METROS_PADRAO = 10;
export const PAGINA_MM = 5000; // altura máxima de uma página (limite do Acrobat), igual à do stackSheets

const medir = (jobs, gap) => {
  const paginas = stackSheets(jobs.flatMap(j => j.sheets), { gap, maxPageH: PAGINA_MM });
  return { mm: paginas.reduce((t, p) => t + p.h, 0), paginas: paginas.length };
};

/**
 * `jobs`: pedidos com `sheets` montadas. Devolve [{ jobs, mm, paginas }]. `alvoM` 0 = um PDF só.
 * O PDF não passa do alvo nem ganha uma página extra pequena; só passa se um pedido sozinho for maior que o alvo.
 */
export function dividirEmPdfs(jobs, { gap, alvoM = METROS_PADRAO }) {
  if (!jobs.length) return [];
  if (!(alvoM > 0)) return [{ jobs, ...medir(jobs, gap) }];
  const grupos = [], porBase = new Map();
  for (const j of jobs) {
    const base = baseDe(j.opts.orderCode);
    if (base && porBase.has(base)) { porBase.get(base).push(j); continue; }
    const g = [j];
    grupos.push(g);
    if (base) porBase.set(base, g);
  }
  const alvo = alvoM * 1000, maxPaginas = Math.ceil(alvo / PAGINA_MM), pdfs = [];
  for (const g of grupos) {
    const atual = pdfs.at(-1), juntos = atual && [...atual.jobs, ...g], m = juntos && medir(juntos, gap);
    if (m && m.mm <= alvo + 1e-6 && m.paginas <= maxPaginas) pdfs[pdfs.length - 1] = { jobs: juntos, ...m };
    else pdfs.push({ jobs: g, ...medir(g, gap) });
  }
  return pdfs;
}
/** Nome do arquivo de cada parte: "lapis-….pdf" → "lapis-…-1de3.pdf". Com um PDF só, não muda. */
export const nomeDaParte = (nome, i, total) => (total > 1 ? `${nome}-${i + 1}de${total}` : nome);
