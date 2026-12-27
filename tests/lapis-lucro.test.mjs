import test from 'node:test';
import assert from 'node:assert/strict';
import { csvDoLucro, definirPreco, lerReais, lucroPorPedido, recalcular, noPeriodo, precoDaTabela, totais } from '../src/lib/lapis-lucro.mjs';
import { montarLote, mudarEstado } from '../src/lib/lapis-historico.mjs';
import { assinatura } from '../src/lib/lapis-planilha.mjs';

// Códigos, nomes, SKUs e preços fictícios.
const SKUS = { K150: { qtd: 150 }, K300: { qtd: 300 } }, PRECOS = { K150: 30, K300: 50, 'qtd:100': 22 };
const TAXAS = { pct: 20, fixa: 4, outros: 1 };
const ATUAL = { precos: PRECOS, skus: SKUS, custoMetro: 40, taxas: TAXAS };
const job = (codigo, qty, sku, extra = {}) => ({ id: codigo, kind: 'dtf', opts: { orderCode: codigo, store: 'Loja A' }, names: [{ name: 'Ana', qty, color: '' }], sheets: [{ w: 290, h: 100 }], normalMm: 100,
  ...(sku ? { imp: { base: codigo, comps: [{ chave: `${codigo}|${sku}|1`, sku, comp: '1', nomes: [{ name: 'Ana', qty }] }] } } : {}), ...extra });
const impresso = (jobs, id = 'L1', em = '2026-12-27T10:00:00', extra = {}) => {
  const l = { ...montarLote(jobs, { id, em, arquivo: 'x.pdf', gap: 6, custoMetro: 0 }), ...extra };
  return mudarEstado(l, l.itens.map(i => i.id), 'impresso', { em });
};

test('preço pela tabela: SKU, metade do kit, dois kits, sem SKU e sem preço', () => {
  const p = (qty, sku) => precoDaTabela(job('A', qty, sku), PRECOS, SKUS);
  assert.deepEqual([p(150, 'K150'), p(75, 'K150'), p(300, 'K150'), p(100), p(70), p(150, 'NOVO')], [30, 15, 60, 22, null, null]);
  const dois = job('A', 450, 'K150');
  dois.imp.comps = [{ sku: 'K150', nomes: [{ qty: 150 }] }, { sku: 'K300', nomes: [{ qty: 300 }] }];
  assert.equal(precoDaTabela(dois, PRECOS, SKUS), 80);
});

test('lucro = venda − material − taxas − outros; taxa fixa uma vez por pedido', () => {
  const [p] = lucroPorPedido([impresso([job('A1', 150, 'K150'), job('A1', 300, 'K300')])], ATUAL);
  // venda 80; material 0,2 m × 40 = 8; taxas 16 + 4 = 20; outros 1
  assert.deepEqual([p.venda, p.material, p.taxas, p.outros, p.lucro, p.etiquetas], [80, 8, 20, 1, 51, 450]);
  assert.deepEqual([totais([p]).lucro, totais([p]).margem], [51, 63.75]);
});

test('PDF gerado, mas não impresso, não conta', () => {
  assert.equal(lucroPorPedido([montarLote([job('A1', 150, 'K150')], { id: 'L1', em: '2026-12-27T10:00:00', arquivo: 'x', gap: 6 })], ATUAL).length, 0);
});

test('reimpressão soma material e não soma venda nem taxa', () => {
  const l1 = impresso([job('A1', 150, 'K150')]), l2 = impresso([job('A1', 150, 'K150', { reimpressao: { motivo: 'falha' } })], 'L2', '2026-12-28T10:00:00');
  const [p] = lucroPorPedido([l2, l1], ATUAL);
  assert.deepEqual([p.venda, p.material, p.taxas, p.lucro, p.reimpressoes, p.etiquetas, p.em.slice(0, 10)], [30, 8, 10, 11, 1, 150, '2026-12-27']);
});

test('sem preço fica fora do total e é contado à parte; preço zero é preço', () => {
  const l = impresso([job('A1', 70), job('B1', 150, 'K150'), job('C1', 70)]);
  l.itens[2].preco = 0;
  const ps = lucroPorPedido([l], ATUAL), t = totais(ps);
  assert.equal(ps.find(p => p.base === 'A1').lucro, null);
  assert.deepEqual([t.pedidos, t.semPreco, t.venda], [2, 1, 30]);
});

test('preço, custo e taxas gravados no lote não mudam quando a tabela muda', () => {
  const l = impresso([job('A1', 150, 'K150')], 'L1', '2026-12-27T10:00:00', { custoMetro: 20, taxas: { pct: 10, fixa: 0, outros: 0 } });
  l.itens[0].preco = 35;
  assert.deepEqual(lucroPorPedido([l], { ...ATUAL, precos: { K150: 99 } }).map(p => [p.venda, p.material, p.taxas, p.lucro]), [[35, 2, 3.5, 29.5]]);
});

test('período, CSV e assinatura', () => {
  const ps = lucroPorPedido([impresso([job('A1', 150, 'K150')], 'L1', '2026-12-01T10:00:00'), impresso([job('B1', 150, 'K150')], 'L2', '2026-12-21T10:00:00'), impresso([job('C1', 150, 'K150')], 'L3', '2026-11-30T23:00:00')], ATUAL);
  const n = x => noPeriodo(ps, x, '2026-12-27').map(p => p.base).join();
  assert.deepEqual([n('hoje'), n('semana'), n('mes'), n('tudo')], ['', 'B1', 'B1,A1', 'B1,A1,C1']);
  assert.match(csvDoLucro(ps), /;30,00;4,00;10,00;1,00;15,00;50,00;0/);
  const j = job('A1', 150);
  assert.equal(assinatura(j), assinatura({ ...j, opts: { ...j.opts, preco: 30 } })); // mudar o preço não pede outro PDF
});

test('valor digitado em reais', () => {
  assert.deepEqual(['29,90', 'R$ 1.250,50', '29.9', '30', '', 'abc', '-5'].map(lerReais), [29.9, 1250.5, 29.9, 30, null, null, null]);
});

test('recalcular usa os valores de hoje e respeita o preço digitado', () => {
  let l = impresso([job('A1', 150, 'K150'), job('B1', 150, 'K150'), job('C1', 70)]);
  l.itens[0].preco = 10;
  l = definirPreco(l, l.itens[1].id, 45);
  const r = recalcular(l, l.itens.map(i => i.id), ATUAL);
  assert.deepEqual([r.custoMetro, r.taxas, r.itens.map(i => i.preco)], [40, TAXAS, [30, 45, undefined]]);
  assert.equal(recalcular(l, ['outro'], ATUAL), l);
  assert.equal(definirPreco(r, r.itens[1].id, null).itens[1].preco, undefined);
});
