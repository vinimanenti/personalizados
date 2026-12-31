// Lápis DTF UV: histórico dos PDFs (manifesto de cada lote), estados de produção e custo.
// Gerar PDF não é imprimir: só `mudarEstado`, chamado por uma ação do operador, marca impresso ou separado.
// Sem navegador, testado em tests/lapis-historico.test.mjs. Quem guarda é lapis-historico-db.js.
import { stackSheets } from "./name-labels.mjs";
import { assinatura, jaGerado, lerCodigo } from "./lapis-planilha.mjs";
import { barcodeText } from "../../shared/barcode.mjs";

export const ESTADOS = { pdf: "PDF gerado", impresso: "Impresso", separado: "Separado/embalado", substituido: "Substituído" };
const IMPRESSOS = ["impresso", "separado"];
// Passos permitidos. Voltar um passo é o "desfazer", que também fica registrado nos eventos.
const PASSOS = { pdf: ["impresso", "substituido"], impresso: ["separado", "pdf"], separado: ["impresso"], substituido: [] };

export const baseDe = codigo => lerCodigo(codigo)?.base || String(codigo || "").trim();
const nomeCor = (nomes, padrao) => nomes.map(n => `${n.name.trim().toLowerCase()}|${n.color || padrao || ""}`);
const corPadrao = opts => (opts.letter === "white" ? "branca" : opts.letter === "color" ? `cor ${(opts.cmyk || []).join("/")}` : "preta");
const emComum = (a, b) => a.some(x => b.includes(x));

/** Componentes que a faixa leva: código + SKU + componente. Pedido feito à mão é um componente só. */
function partesDe(job) {
  if (!job.imp) return [{ chave: `${baseDe(job.opts.orderCode)}||manual`, sku: "", comp: "" }];
  return job.imp.comps.map(c => ({ chave: c.chave, sku: c.sku, comp: c.comp }));
}

/** Numera as faixas de um pedido que ocupa mais de uma: [["1/2"], ["2/2"], []] (uma lista por job, uma marca por folha). */
export function marcasDeFaixa(jobs) {
  const total = new Map(), vez = new Map();
  const base = j => baseDe(j.opts.orderCode);
  for (const j of jobs) total.set(base(j), (total.get(base(j)) || 0) + j.sheets.length);
  return jobs.map(j => j.sheets.map(() => {
    const b = base(j), n = (vez.get(b) || 0) + 1;
    vez.set(b, n);
    return b && total.get(b) > 1 ? `${n}/${total.get(b)}` : "";
  }));
}

/**
 * Manifesto do PDF. `jobs`: pedidos com `sheets` já montadas, `normalMm` (altura na montagem normal), `girados`, `reduzidos`, `abaixo`.
 * Páginas e posições saem do mesmo empilhamento que gera o PDF.
 */
export function montarLote(jobs, { id, em, arquivo, gap, custoMetro = 0 }) {
  const marcas = marcasDeFaixa(jobs);
  const folhas = jobs.flatMap((j, i) => j.sheets.map((s, k) => ({ w: s.w, h: s.h, i, marca: marcas[i][k] })));
  const paginas = stackSheets(folhas, { gap });
  const faixas = jobs.map(() => []);
  let n = 0;
  paginas.forEach((p, k) => p.items.forEach(({ sheet, oy }) => faixas[sheet.i].push({ n: ++n, pagina: k + 1, inicio: +oy.toFixed(1), altura: sheet.h, marca: sheet.marca })));
  const itens = jobs.map((j, i) => ({
    id: `${id}-${i + 1}`, codigo: j.opts.orderCode || "", base: baseDe(j.opts.orderCode), loja: j.opts.store || "", fonte: j.opts.nameFont,
    partes: partesDe(j), nomes: j.names.map(({ name, qty, color }) => ({ name, qty, color: color || corPadrao(j.opts) })), qtd: j.names.reduce((t, x) => t + x.qty, 0),
    faixas: faixas[i], usadoMm: j.sheets.reduce((t, s) => t + s.h, 0), normalMm: j.normalMm, girados: j.girados || 0, reduzidos: j.reduzidos || 0, abaixo: j.abaixo || 0,
    leva: j.leva || "", obs: j.obs || "",
    ...(typeof j.preco === "number" ? { preco: j.preco } : {}),
    estado: "pdf", eventos: [{ em, estado: "pdf", ...(j.reimpressao ? { motivo: `Reimpressão: ${j.reimpressao.motivo}` } : {}) }],
    ...(j.reimpressao ? { reimpressao: j.reimpressao } : {}),
    job: { names: j.names, opts: j.opts, ...(j.imp ? { imp: j.imp } : {}) }, // para baixar de novo ou reimprimir igual
  }));
  const usadoMm = paginas.reduce((t, p) => t + p.h, 0);
  return {
    id, em, arquivo, gap, custoMetro, larguraMm: Math.max(...folhas.map(f => f.w)), paginas: paginas.length, usadoMm,
    normalMm: usadoMm + itens.reduce((t, x) => t + x.normalMm - x.usadoMm, 0), itens,
  };
}

/** Muda o estado dos itens que podem dar esse passo; os outros ficam como estão. Nunca apaga eventos. */
export function mudarEstado(lote, ids, estado, { em, via = "manual", motivo = "" }) {
  return { ...lote, itens: lote.itens.map(it => (ids.includes(it.id) && PASSOS[it.estado].includes(estado)
    ? { ...it, estado, eventos: [...it.eventos, { em, estado, via, ...(motivo ? { motivo } : {}), ...(estado === "pdf" || (estado === "impresso" && it.estado === "separado") ? { desfeito: true } : {}) }] } : it)) };
}
export const podeMudar = (it, estado) => PASSOS[it.estado].includes(estado);
export const foiImpresso = it => IMPRESSOS.includes(it.estado);
/** Data (ISO) em que o item foi impresso; "" se não foi. */
export const impressoEm = it => (foiImpresso(it) ? it.eventos.findLast(e => e.estado === "impresso" && !e.desfeito)?.em || "" : "");

/**
 * PDFs antigos que o novo lote substitui: a faixa que foi editada depois de gerada. `solto`: PDF baixado direto do
 * formulário; aí só substitui se algum nome e cor coincidem (pode ser outra parte do mesmo pedido).
 */
export function substituidos(jobs, lotes) {
  const out = [];
  for (const j of jobs) {
    if (!j.pdf || jaGerado(j)) continue;
    const it = lotes.find(l => l.id === j.pdf.lote)?.itens.find(x => x.id === j.pdf.item);
    if (!it || it.estado !== "pdf" || it.base !== baseDe(j.opts.orderCode)) continue;
    if (j.pdf.solto && !emComum(nomeCor(it.nomes), nomeCor(j.names, corPadrao(j.opts)))) continue;
    out.push({ lote: j.pdf.lote, item: it.id });
  }
  return out;
}

/** Vínculo que o pedido da fila guarda com o item do lote (ver `jaGerado`). */
export const vinculo = (lote, i, job, solto = false) => ({ lote: lote.id, item: lote.itens[i].id, ass: assinatura(job), ...(solto ? { solto: true } : {}) });

/** Faixas já impressas do mesmo pedido com algum nome e cor iguais. Outra cor ou outro nome não é repetição. */
export function jaImpressas(lotes, codigo, nomes, opts) {
  const base = baseDe(codigo), alvo = nomeCor(nomes, corPadrao(opts));
  if (!base || !alvo.length) return [];
  return lotes.flatMap(l => l.itens.filter(it => it.base === base && foiImpresso(it) && emComum(nomeCor(it.nomes), alvo)));
}

/** Resumo para a importação: Map chave do componente → { estado, em }. O impresso vale mais que o PDF gerado. */
export function mapaDeComponentes(lotes) {
  const m = new Map();
  for (const l of lotes) for (const it of l.itens) {
    if (it.estado === "substituido") continue;
    for (const p of it.partes) {
      const antes = m.get(p.chave);
      if (!antes || (foiImpresso(it) && antes.estado === "pdf")) m.set(p.chave, { estado: foiImpresso(it) ? "impresso" : "pdf", em: impressoEm(it) || l.em, cor: new Set(it.nomes.map(n => n.color)).size === 1 ? it.nomes[0].color : undefined });
    }
  }
  return m;
}

/** Código lido na bancada (código de barras ou digitado) → itens do pedido, do lote mais novo para o mais antigo. */
export function acharCodigo(lotes, lido) {
  const alvo = barcodeText(lido).toUpperCase();
  if (!alvo) return [];
  return [...lotes].sort((a, b) => (a.em < b.em ? 1 : -1)).flatMap(l => l.itens.filter(it => it.estado !== "substituido" && barcodeText(it.codigo).toUpperCase() === alvo).map(item => ({ lote: l.id, item })));
}

/** Economia em mm, %, área e dinheiro, com o mesmo custo por metro nas duas montagens. */
export function consumo(normalMm, usadoMm, larguraMm = 0, custoMetro = 0) {
  const mm = normalMm - usadoMm;
  return { mm, pct: normalMm ? (100 * mm) / normalMm : 0, m2: (mm * larguraMm) / 1e6, custoNormal: (normalMm / 1000) * custoMetro, custo: (usadoMm / 1000) * custoMetro, reais: (mm / 1000) * custoMetro };
}

const csv = v => { let t = String(v ?? "").replace(/\s+/gu, " "); if (/^[=+@-]/u.test(t)) t = `'${t}`; return /[";]/u.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
/** Lista de códigos (CSV com ; para o Excel e o Google Sheets em português). `filtro(item)` escolhe os itens. */
export function csvDosLotes(lotes, filtro = () => true) {
  const linhas = [["Lote", "Data", "Arquivo", "Código", "SKU", "Componente", "Nomes", "Quantidade", "Cores", "Página", "Faixa", "Estado", "Impresso em", "Motivo da reimpressão"]];
  for (const l of lotes) for (const it of l.itens.filter(filtro)) {
    linhas.push([l.id, l.em.slice(0, 16).replace("T", " "), l.arquivo, it.codigo, it.partes.map(p => p.sku).filter(Boolean).join(" + "), it.partes.map(p => p.comp).filter(Boolean).join(" + "),
      it.nomes.map(n => `${n.name} x${n.qty}`).join(", "), it.qtd, [...new Set(it.nomes.map(n => n.color))].join(", "), [...new Set(it.faixas.map(f => f.pagina))].join(", "), it.faixas.map(f => f.n).join(", "),
      ESTADOS[it.estado], impressoEm(it).slice(0, 16).replace("T", " "), it.reimpressao?.motivo || ""]);
  }
  return `\uFEFF${linhas.map(l => l.map(csv).join(";")).join("\r\n")}\r\n`;
}

/** Pedidos da planilha que ficaram de fora: entram os que esperam nome ou revisão, saem os que se resolveram. */
export function juntarPendentes(antes, pedidos, hoje) {
  const m = new Map(antes.map(p => [p.base, p]));
  for (const p of pedidos) {
    if (!p.tudoIgual && (p.estado === "nome" || p.estado === "revisao")) m.set(p.base, { base: p.base, estado: p.estado, motivos: [...new Set(p.motivos.filter(x => x.tipo !== "duplicada").map(x => x.texto))], d: m.get(p.base)?.d || hoje, ...(p.obs?.length ? { obs: p.obs.join(" · ") } : {}) });
    else m.delete(p.base);
  }
  return [...m.values()];
}
