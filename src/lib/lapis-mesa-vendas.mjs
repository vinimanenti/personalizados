// Lápis - Mesa de corte: cada cartela baixada em PDF vira uma venda no Lucro.
// O registro tem o formato de um lote do histórico (um item, "1 metro" = 1 cartela), para usar as mesmas contas.
// Sem navegador, testado em tests/lapis-mesa-vendas.test.mjs.
import { barcodeText } from "../../shared/barcode.mjs";
import { MESA_LABELS } from "./lapis-mesa.mjs";
import { precoDaTabela, temPreco } from "./lapis-lucro.mjs";

export const KITS_MESA = [50, 100, 150];
const conteudo = l => JSON.stringify([l.itens[0].codigo, l.itens[0].nomes.map(n => [n.name, n.qty])]);

/** Nomes que saem na cartela: no máximo 150 etiquetas, como no PDF. */
export function nomesDaCartela(page) {
  let livre = MESA_LABELS;
  return (page.fields || []).filter(f => f.nome?.trim()).map(f => {
    const qty = Math.min(livre, Math.max(0, Number(f.qty) || 0));
    livre -= qty;
    return { name: f.nome.trim(), qty };
  }).filter(n => n.qty > 0);
}
export const precoSugerido = (page, precos) => precoDaTabela({ names: nomesDaCartela(page) }, precos, {});

/** Cartela da fila → registro de venda. `page.vid` identifica a cartela; `custos`: { Branco, Transparente }. */
export function vendaDaCartela(page, { em, material, precos, custos, taxas }) {
  const nomes = nomesDaCartela(page), codigo = String(page.pedido || "").trim();
  const preco = temPreco(page.preco) ? page.preco : precoSugerido(page, precos);
  return { id: page.vid, em, material, custoMetro: custos[material] || 0, ...(taxas.pct || taxas.fixa || taxas.outros ? { taxas } : {}),
    itens: [{ id: page.vid, codigo, base: barcodeText(codigo), loja: "", nomes, qtd: nomes.reduce((t, n) => t + n.qty, 0), partes: [], usadoMm: 1000, job: { names: nomes },
      estado: "impresso", eventos: [{ estado: "impresso", em }], ...(preco === null ? {} : { preco }), ...(temPreco(page.preco) ? { precoManual: true } : {}) }] };
}

/**
 * O que gravar ao baixar um PDF. Baixar de novo não cria outra venda: vale a mesma cartela (`vid`) ou o mesmo
 * pedido com os mesmos nomes. A venda guarda a data, o preço e os custos do primeiro download.
 */
export function lancar(existentes, novas) {
  const porId = new Map(existentes.map(l => [l.id, l])), porConteudo = new Map(existentes.filter(l => l.itens[0].codigo).map(l => [conteudo(l), l]));
  const out = new Map();
  for (const n of novas) {
    const antes = porId.get(n.id) || (n.itens[0].codigo && porConteudo.get(conteudo(n)));
    let l = n;
    if (antes) {
      const a = antes.itens[0], i = n.itens[0];
      const guardaPreco = !i.precoManual && temPreco(a.preco) && (a.precoManual || a.qtd === i.qtd);
      l = { ...n, id: antes.id, em: antes.em, custoMetro: antes.material === n.material ? antes.custoMetro || n.custoMetro : n.custoMetro, ...(antes.taxas ? { taxas: antes.taxas } : {}),
        itens: [{ ...i, id: a.id, eventos: a.eventos, ...(guardaPreco ? { preco: a.preco, ...(a.precoManual ? { precoManual: true } : {}) } : {}) }] };
    }
    out.set(l.id, l); porId.set(l.id, l);
    if (l.itens[0].codigo) porConteudo.set(conteudo(l), l);
  }
  return { gravar: [...out.values()], novas: [...out.keys()].filter(id => !existentes.some(l => l.id === id)).length };
}
