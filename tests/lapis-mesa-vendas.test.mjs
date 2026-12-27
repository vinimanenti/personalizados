import test from 'node:test';
import assert from 'node:assert/strict';
import { lancar, vendaDaCartela } from '../src/lib/lapis-mesa-vendas.mjs';
import { lucroPorPedido, recalcular } from '../src/lib/lapis-lucro.mjs';
import { restoreQueue, saveQueue } from '../src/lib/lapis-queue.mjs';

// Códigos, nomes e valores fictícios.
const V = { em: '2026-12-27T10:00:00', material: 'Branco', precos: { 'qtd:150': 30, 'qtd:100': 22 }, custos: { Branco: 5, Transparente: 7 }, taxas: { pct: 20, fixa: 4, outros: 1 } };
const ATUAL = { precos: V.precos, skus: {}, custoDe: l => V.custos[l.material], taxas: V.taxas };
const pg = (vid, pedido, nomes = [['Ana', 150]], extra = {}) => ({ vid, pedido, fields: nomes.map(([nome, qty]) => ({ nome, qty })), ...extra });
const vendas = (pages, v = {}) => pages.map(p => vendaDaCartela(p, { ...V, ...v }));

test('lucro da cartela: venda − material − taxas − outros', () => {
  const [p] = lucroPorPedido(vendas([pg('a', 'T1')]), ATUAL);
  assert.deepEqual([p.venda, p.material, p.taxas, p.outros, p.lucro, p.etiquetas], [30, 5, 10, 1, 14, 150]);
});

test('_1 e _2 são o mesmo pedido: duas cartelas e uma taxa fixa', () => {
  const ps = lucroPorPedido(vendas([pg('a', 'T1_1'), pg('b', 'T1_2')]), ATUAL);
  assert.equal(ps.length, 1);
  assert.deepEqual([ps[0].venda, ps[0].material, ps[0].taxas, ps[0].lucro], [60, 10, 16, 33]);
});

test('pedidos sem código não se juntam; acima de 150 conta só o que sai', () => {
  const ps = lucroPorPedido(vendas([pg('a', ''), pg('b', '', [['Ana', 100], ['Bia', 100]])]), ATUAL);
  assert.deepEqual(ps.map(p => p.etiquetas), [150, 150]);
});

test('baixar de novo, ou importar de novo o mesmo pedido, não duplica', () => {
  const l1 = lancar([], vendas([pg('a', 'T1'), pg('b', 'T2')]));
  assert.equal(l1.novas, 2);
  const l2 = lancar(l1.gravar, vendas([pg('a', 'T1', [['Anna', 150]]), pg('z', 'T2'), pg('c', 'T2', [['Lia', 150]])], { em: '2026-12-28T09:00:00', custos: { Branco: 9 }, precos: { 'qtd:150': 99 } }));
  assert.deepEqual([l2.novas, l2.gravar.map(l => [l.id, l.em.slice(8, 10), l.custoMetro, l.itens[0].preco])], [1, [['a', '27', 5, 30], ['b', '27', 5, 30], ['c', '28', 9, 99]]]);
  assert.equal(l2.gravar[0].itens[0].nomes[0].name, 'Anna');
});

test('preço digitado vale; mudar a quantidade refaz o preço da tabela', () => {
  const l1 = lancar([], vendas([pg('a', 'T1'), pg('b', 'T2', undefined, { preco: 45 })])).gravar;
  const l2 = lancar(l1, vendas([pg('a', 'T1', [['Ana', 100]]), pg('b', 'T2', [['Lia', 100]])])).gravar;
  assert.deepEqual(l2.map(l => l.itens[0].preco), [22, 45]);
});

test('sem custo gravado usa o custo de hoje do material; recalcular troca os valores', () => {
  const [l] = vendas([pg('a', 'T1')], { custos: {}, material: 'Transparente', precos: {} });
  assert.equal(lucroPorPedido([l], ATUAL)[0].material, 7);
  const r = recalcular(l, ['a'], { ...ATUAL, custoMetro: 8 });
  assert.deepEqual([r.custoMetro, r.itens[0].preco], [8, 30]);
});

test('a fila guarda o preço e a identificação da cartela', () => {
  const m = new Map(), s = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
  const page = { pedido: 'T1', dataEnvio: '', vid: 'M1', preco: 0, fields: [{ nome: 'Ana', qty: 150, fs: 24, font: 'cookie', emoji: '', emojiPos: 'before' }] };
  saveQueue(s, 'k', [page, { ...page, vid: undefined, preco: -3 }], 1000);
  const r = restoreQueue(s, 'k', () => [], 1001);
  assert.deepEqual(r.map(p => [p.vid, p.preco]), [['M1', 0], [undefined, undefined]]);
});

test('pedido em partes mostra o código comum; de uma parte só, o código inteiro', () => {
  const ps = lucroPorPedido(vendas([pg('a', 'T1_1'), pg('b', 'T1_2'), pg('c', 'T2_1')]), ATUAL);
  assert.deepEqual(ps.map(p => p.codigo).sort(), ['T1', 'T2_1']);
});
