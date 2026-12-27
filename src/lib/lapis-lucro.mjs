// Lápis DTF UV: preço de venda e lucro por pedido, a partir do histórico de PDFs.
// Preço, custo do metro e taxas ficam gravados no lote; o que faltou na hora usa o valor de hoje.
// Sem navegador, testado em tests/lapis-lucro.test.mjs.
import { foiImpresso, impressoEm } from "./lapis-historico.mjs";

const soma = nomes => nomes.reduce((t, n) => t + (n.qty || 0), 0);
const centavos = v => Math.round((v + Number.EPSILON) * 100) / 100;
export const KITS = [50, 100, 150, 300]; // preço de pedido sem SKU, pela quantidade de etiquetas
export const chaveKit = qtd => `qtd:${qtd}`;
export const temPreco = v => typeof v === "number" && v >= 0;

/**
 * Preço da faixa pela tabela: SKU × kits (75 de um kit de 150 = metade); sem SKU, o preço da quantidade exata.
 * `precos`: { SKU: R$, "qtd:150": R$ }; `skus`: cadastro da importação. null = falta preço.
 */
export function precoDaTabela({ names, imp }, precos, skus) {
  const comps = (imp?.comps || []).filter(c => c.sku);
  if (!comps.length) { const p = precos[chaveKit(soma(names))]; return temPreco(p) ? p : null; }
  const unico = new Set(comps.map(c => c.sku)).size === 1; // editado à mão: vale a quantidade da faixa
  const partes = unico ? [{ sku: comps[0].sku, qtd: soma(names) }] : comps.map(c => ({ sku: c.sku, qtd: soma(c.nomes) }));
  let total = 0;
  for (const { sku, qtd } of partes) {
    const kit = skus[sku]?.qtd;
    if (!temPreco(precos[sku]) || !(kit > 0)) return null;
    total += (precos[sku] * qtd) / kit;
  }
  return centavos(total);
}

/** Preço de um item do histórico: o gravado ou, se faltou, o da tabela de hoje. Reimpressão não é outra venda. */
export function precoDoItem(it, precos, skus) {
  if (it.reimpressao) return 0;
  return temPreco(it.preco) ? it.preco : precoDaTabela(it.job, precos, skus);
}

/**
 * Lucro por pedido, do mais novo para o mais antigo. Só conta faixa impressa.
 * `atual`: { precos, skus, custoMetro, taxas: { pct, fixa, outros } }: valores de hoje, para o que o lote não gravou.
 * A taxa fixa e os outros custos valem uma vez por pedido; a reimpressão só soma material.
 */
export function lucroPorPedido(lotes, atual) {
  const pedidos = new Map();
  for (const l of lotes) for (const it of l.itens) {
    if (!foiImpresso(it)) continue;
    const k = it.base || it.id;
    if (!pedidos.has(k)) pedidos.set(k, { base: k, codigo: it.codigo, loja: it.loja, itens: [], material: 0, etiquetas: 0, semCusto: false });
    const p = pedidos.get(k), metro = l.custoMetro || (atual.custoDe ? atual.custoDe(l) : atual.custoMetro) || 0;
    p.itens.push({ lote: l.id, it, em: impressoEm(it), preco: precoDoItem(it, atual.precos, atual.skus), taxas: l.taxas || atual.taxas });
    p.material += (it.usadoMm / 1000) * metro;
    if (!metro) p.semCusto = true;
    if (!it.reimpressao) p.etiquetas += it.qtd;
  }
  return [...pedidos.values()].map(p => {
    const itens = p.itens.sort((a, b) => (a.em < b.em ? -1 : 1)), vendas = itens.filter(i => !i.it.reimpressao);
    const semPreco = vendas.some(i => i.preco === null), venda = centavos(vendas.reduce((t, i) => t + (i.preco || 0), 0));
    const t = (vendas[0] || itens[0]).taxas || {}, material = centavos(p.material);
    const taxas = vendas.length ? centavos((venda * (t.pct || 0)) / 100 + (t.fixa || 0)) : 0, outros = vendas.length ? centavos(t.outros || 0) : 0;
    const codigo = new Set(itens.map(i => i.it.codigo)).size > 1 ? p.base : p.codigo; // _1 e _2 juntos: mostra o código comum
    return { ...p, codigo, itens, em: (vendas[0] || itens[0]).em, venda, material, taxas, outros, semPreco, reimpressoes: itens.length - vendas.length, lucro: semPreco ? null : centavos(venda - material - taxas - outros) };
  }).sort((a, b) => (a.em < b.em ? 1 : -1));
}

/** Totais só dos pedidos com preço; os outros são contados à parte, para o lucro não sair errado. */
export function totais(pedidos) {
  const ok = pedidos.filter(p => p.lucro !== null), s = k => centavos(ok.reduce((t, p) => t + p[k], 0));
  const venda = s("venda"), lucro = s("lucro");
  return { pedidos: ok.length, semPreco: pedidos.length - ok.length, semCusto: ok.some(p => p.semCusto), venda, material: s("material"), taxas: s("taxas"), outros: s("outros"), lucro, margem: venda ? (100 * lucro) / venda : null };
}

const PERIODOS_DIAS = { hoje: 0, semana: 6 };
/** `periodo`: hoje | semana (7 dias) | mes (mês atual) | tudo. `hoje` = "AAAA-MM-DD". */
export function noPeriodo(pedidos, periodo, hoje) {
  if (periodo === "tudo") return pedidos;
  const desde = periodo === "mes" ? `${hoje.slice(0, 7)}-01` : new Date(new Date(`${hoje}T12:00:00Z`).getTime() - PERIODOS_DIAS[periodo] * 864e5).toISOString().slice(0, 10);
  return pedidos.filter(p => p.em.slice(0, 10) >= desde);
}

const csv = v => { let t = String(v ?? "").replace(/\s+/gu, " "); if (/^[=+@]|^-(?![\d])/u.test(t)) t = `'${t}`; return /[";]/u.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
const valor = v => (v === null ? "" : v.toFixed(2).replace(".", ","));
export function csvDoLucro(pedidos) {
  const l = [["Impresso em", "Código", "Loja", "Etiquetas", "Venda", "Material", "Taxas", "Outros custos", "Lucro", "Margem %", "Reimpressões"],
    ...pedidos.map(p => [p.em.slice(0, 16).replace("T", " "), p.codigo, p.loja, p.etiquetas, p.semPreco ? "sem preço" : valor(p.venda), valor(p.material), valor(p.taxas), valor(p.outros), valor(p.lucro), p.lucro === null || !p.venda ? "" : valor((100 * p.lucro) / p.venda), p.reimpressoes])];
  return `\uFEFF${l.map(x => x.map(csv).join(";")).join("\r\n")}\r\n`;
}

/** "29,90", "R$ 1.250,50" ou "29.9" → número; vazio ou inválido → null. */
export function lerReais(v) {
  let t = String(v ?? "").replace(/[R$\s]/gu, "");
  if (t.includes(",")) t = t.replace(/\./gu, "").replace(",", ".");
  return /^\d+(\.\d*)?$/u.test(t) ? centavos(parseFloat(t)) : null;
}

/** Refaz os itens `ids` com os valores de hoje. O preço digitado no pedido (`precoManual`) fica como está. */
export function recalcular(lote, ids, { precos, skus, custoMetro, taxas }) {
  if (!lote.itens.some(i => ids.includes(i.id))) return lote;
  return { ...lote, custoMetro, taxas, itens: lote.itens.map(it => {
    if (!ids.includes(it.id) || it.precoManual || it.reimpressao) return it;
    const { preco, ...resto } = it, novo = precoDaTabela(it.job, precos, skus);
    return novo === null ? (temPreco(preco) ? it : resto) : { ...resto, preco: novo };
  }) };
}
/** Preço digitado para um item do histórico; null volta a usar a tabela. */
export const definirPreco = (lote, id, v) => ({ ...lote, itens: lote.itens.map(it => {
  if (it.id !== id) return it;
  const { preco, precoManual, ...resto } = it; // eslint-disable-line no-unused-vars
  return v === null ? resto : { ...resto, preco: v, precoManual: true };
}) });
