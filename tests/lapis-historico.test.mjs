import test from 'node:test';
import assert from 'node:assert/strict';
import { acharCodigo, consumo, csvDosLotes, impressoEm, jaImpressas, juntarPendentes, mapaDeComponentes, marcasDeFaixa, montarLote, mudarEstado, substituidos, vinculo } from '../src/lib/lapis-historico.mjs';
import { compararComFila, conferirPlanilha, importarParaFila, jaGerado, lerTexto, mapearColunas } from '../src/lib/lapis-planilha.mjs';

// Códigos, nomes e SKUs fictícios.
const OPTS = { nameFont: 'cookie', gap: 1, letter: 'black', store: 'Loja A' };
const folha = h => ({ w: 290, h, placed: [] });
const job = (codigo, nomes, hs = [100], extra = {}) => ({ id: Math.random(), kind: 'dtf', opts: { ...OPTS, orderCode: codigo }, names: nomes.map(([name, qty, color = '']) => ({ name, qty, color })), sheets: hs.map(folha), normalMm: hs.reduce((a, b) => a + b, 0) + 10, ...extra });
const lote = (jobs, id = 'L1', em = '2026-12-27T10:00:00') => montarLote(jobs, { id, em, arquivo: `${id}.pdf`, gap: 6, custoMetro: 50 });
const EM = { em: '2026-12-27T11:00:00' };
const SKUS = { 'LAPIS-150': { qtd: 150 }, 'LAPIS-300': { qtd: 300 } };
const ler = texto => { const [c, ...l] = lerTexto(texto); return conferirPlanilha(l, mapearColunas(c.cols), { skus: SKUS }); };
const T = 'ID\tSKU\tNome\tQtd\tCor\nA1\tLAPIS-150\tAna\t150\tPreto\nB1\tLAPIS-150\tBia\t150\tBranco';
const importar = (texto, fila = [], reg = {}, feitos) => { const ps = compararComFila(ler(texto), reg, fila, feitos); return { ps, ...importarParaFila(fila, reg, ps.filter(p => p.auto), OPTS, '2026-12-27', 1 + fila.length * 10) }; };
// Gera o "PDF" da fila como a tela faz: só o que ainda não tem PDF.
const gerar = (fila, lotes, id) => {
  const js = fila.filter(j => !jaGerado(j)).map(j => ({ ...j, sheets: [folha(100)], normalMm: 110 }));
  const l = lote(js, id), sub = substituidos(js, lotes);
  const antigos = lotes.map(x => mudarEstado(x, sub.filter(s => s.lote === x.id).map(s => s.item), 'substituido', EM));
  return { lotes: [l, ...antigos], fila: fila.map(j => { const i = js.findIndex(x => x.id === j.id); return i < 0 ? j : { ...j, pdf: vinculo(l, i, j) }; }) };
};

test('manifesto: páginas, posições, faixas 1/2 e 2/2, quantidades e consumo', () => {
  const js = [job('A1', [['Ana', 150]]), job('B1', [['Bia', 100, 'preta'], ['Bia', 50, 'branca']], [4000]), job('B1', [['Caio', 75]], [950])];
  assert.deepEqual(marcasDeFaixa(js), [[''], ['1/2'], ['2/2']]);
  const l = lote(js);
  assert.deepEqual(l.itens.map(i => i.faixas), [[{ n: 1, pagina: 1, inicio: 0, altura: 100, marca: '' }], [{ n: 2, pagina: 1, inicio: 106, altura: 4000, marca: '1/2' }], [{ n: 3, pagina: 2, inicio: 0, altura: 950, marca: '2/2' }]]);
  assert.deepEqual([l.paginas, l.usadoMm, l.normalMm, l.larguraMm], [2, 5056, 5086, 290]);
  assert.deepEqual(l.itens.map(i => [i.qtd, i.estado]), [[150, 'pdf'], [150, 'pdf'], [75, 'pdf']]);
  assert.deepEqual(marcasDeFaixa([job('C1', [['Ana', 1]], [10, 10])]), [['1/2', '2/2']]);
  assert.deepEqual(marcasDeFaixa([job('', [['Ana', 1]]), job('', [['Bia', 1]])]), [[''], ['']]);
});

test('gerar PDF não é imprimir; os passos são explícitos e nada some dos eventos', () => {
  let l = lote([job('A1', [['Ana', 150]]), job('B1', [['Bia', 150]])]);
  const [a, b] = l.itens.map(i => i.id);
  assert.equal(mudarEstado(l, [a], 'separado', EM).itens[0].estado, 'pdf'); // não pula o impresso
  l = mudarEstado(l, [a], 'impresso', { ...EM, via: 'leitor' });
  assert.deepEqual(l.itens.map(i => i.estado), ['impresso', 'pdf']);
  l = mudarEstado(l, [a, b], 'separado', EM);
  assert.deepEqual(l.itens.map(i => i.estado), ['separado', 'pdf']);
  l = mudarEstado(l, [a], 'impresso', { em: '2026-12-28T09:00:00' }); // desfazer
  assert.equal(impressoEm(l.itens[0]), EM.em);
  l = mudarEstado(l, [a], 'pdf', EM);
  assert.equal(impressoEm(l.itens[0]), '');
  assert.equal(l.itens[0].eventos.length, 5);
});

test('imprimir o branco não marca o preto do mesmo pedido', () => {
  let l = lote([job('A1', [['Ana', 75, 'branca']]), job('A1', [['Ana', 75, 'preta']])]);
  assert.equal(acharCodigo([l], 'a1').length, 2); // o leitor mostra os dois para escolher
  l = mudarEstado(l, [l.itens[0].id], 'impresso', EM);
  assert.equal(l.itens[1].estado, 'pdf');
  assert.equal(jaImpressas([l], 'A1', [{ name: 'ana', color: 'branca' }], OPTS).length, 1);
  assert.equal(jaImpressas([l], 'A1', [{ name: 'Ana', color: 'preta' }], OPTS).length, 0);
  assert.equal(jaImpressas([l], 'A1', [{ name: 'Ana', color: '' }], OPTS).length, 0); // cor padrão do pedido = preta
  assert.equal(jaImpressas([l], 'A1', [{ name: 'Ana', color: '' }], { ...OPTS, letter: 'white' }).length, 1);
});

test('retomar o lote: o que já tem PDF não entra no próximo e reimportar não duplica', () => {
  const a = importar(T), g = gerar(a.fila, [], 'L1');
  assert.ok(g.fila.every(jaGerado));
  const b = importar(`${T}\nC1\tLAPIS-150\tCaio\t150\t\nA1\tLAPIS-300\tDudu\t300\t`, g.fila, a.registro, mapaDeComponentes(g.lotes));
  assert.deepEqual(b.fila.map(j => [j.opts.orderCode, j.names[0].name, jaGerado(j)]), [['A1', 'Ana', true], ['A1', 'Dudu', false], ['B1', 'Bia', true], ['C1', 'Caio', false]]);
  const g2 = gerar(b.fila, g.lotes, 'L2');
  assert.deepEqual(g2.lotes[0].itens.map(i => i.nomes[0].name), ['Dudu', 'Caio']);
  assert.ok(g2.lotes[1].itens.every(i => i.estado === 'pdf'));
});

test('código já impresso fica fora da nova importação; componente que falta entra', () => {
  const a = importar(T), g = gerar(a.fila, [], 'L1');
  const l = mudarEstado(g.lotes[0], [g.lotes[0].itens[0].id], 'impresso', EM);
  // fila limpa e registro perdido: o histórico sozinho segura a repetição
  const b = importar(T.replace('B1', 'A1'), [], {}, mapaDeComponentes([l]));
  assert.deepEqual(b.fila.map(j => j.names.map(n => n.name)), []); // A1 agora tem duas cores: outra identidade
  const c = importar(`${T}\nA1\tLAPIS-300\tDudu\t300\t`, [], {}, mapaDeComponentes([l]));
  assert.deepEqual(c.ps.map(p => [p.base, p.itens.map(i => i.acao), p.auto]), [['A1', ['impresso', 'novo'], true], ['B1', ['saiu'], false]]);
  assert.deepEqual(c.fila.map(j => j.names[0].name), ['Dudu']);
  assert.match(c.ps[0].aviso, /Linha 2 já impressa em 27\/12\/2026/);
  assert.match(c.ps[1].aviso, /não está marcado como impresso/);
});

test('mudar a linha depois do PDF pede confirmação e substitui o PDF antigo', () => {
  const a = importar(T), g = gerar(a.fila, [], 'L1');
  const novo = T.replace('Ana', 'Anna');
  const ps = compararComFila(ler(novo), a.registro, g.fila, mapaDeComponentes(g.lotes));
  assert.deepEqual([ps[0].auto, ps[0].itens[0].acao], [false, 'alterado']);
  assert.match(ps[0].aviso, /depois que o PDF foi gerado/);
  const f = importarParaFila(g.fila, a.registro, [ps[0]], OPTS, '2026-12-27');
  assert.deepEqual(f.fila.map(jaGerado), [false, true]);
  const g2 = gerar(f.fila, g.lotes, 'L2');
  assert.deepEqual(g2.lotes.map(l => l.itens.map(i => `${i.nomes[0].name} ${i.estado}`)), [['Anna pdf'], ['Ana substituido', 'Bia pdf']]);
  assert.deepEqual(acharCodigo(g2.lotes, 'A1').map(x => x.lote), ['L2']);
});

test('PDF solto só substitui o anterior se for a mesma parte do pedido', () => {
  const l = lote([job('A1', [['Ana', 150]])]), pdf = { lote: 'L1', item: 'L1-1', ass: 'x', solto: true };
  assert.equal(substituidos([job('A1', [['Ana', 100]], [90], { pdf })], [l]).length, 1);
  assert.equal(substituidos([job('A1', [['Bia', 100]], [90], { pdf })], [l]).length, 0);
  assert.equal(substituidos([job('Z9', [['Ana', 100]], [90], { pdf })], [l]).length, 0);
});

test('reimpressão guarda o motivo e volta a contar na importação', () => {
  const a = importar(T), g = gerar(a.fila, [], 'L1');
  const l = mudarEstado(g.lotes[0], g.lotes[0].itens.map(i => i.id), 'impresso', EM);
  const it = l.itens[0], re = { ...it.job, id: 99, kind: 'dtf', count: it.qtd, reimpressao: { motivo: 'falha no verniz', lote: 'L1', item: it.id } };
  assert.deepEqual(compararComFila(ler(T), a.registro, [re], mapaDeComponentes([l]))[0].itens[0].acao, 'igual');
  const g2 = gerar([re], [l], 'L2');
  assert.match(g2.lotes[0].itens[0].eventos[0].motivo, /falha no verniz/);
  assert.equal(g2.lotes[1].itens[0].estado, 'impresso');
  assert.match(csvDosLotes(g2.lotes), /falha no verniz/);
});

test('consumo e custo usam o mesmo preço nas duas montagens', () => {
  const c = consumo(2000, 1500, 290, 40);
  assert.deepEqual([c.mm, c.pct, +c.m2.toFixed(3), c.custoNormal, c.custo, c.reais], [500, 25, 0.145, 80, 60, 20]);
  assert.equal(consumo(0, 0).pct, 0);
});

test('CSV: acentos, separador, aspas e fórmula neutralizada', () => {
  const t = csvDosLotes([lote([job('A1', [['=SOMA(1)', 10], ['Zoë; "Bia"', 5]])])]);
  assert.ok(t.startsWith('\uFEFFLote;'));
  assert.match(t, /"'=SOMA\(1\) x10, Zoë; ""Bia"" x5"/);
});

test('pendentes entram com o motivo e saem quando se resolvem', () => {
  const t = 'ID\tSKU\tNome\nA1\tLAPIS-150\t\nB1\tNOVO\tBia';
  const p1 = juntarPendentes([], compararComFila(ler(t), {}, []), '2026-12-26');
  assert.deepEqual(p1.map(p => [p.base, p.estado, p.motivos[0], p.d]), [['A1', 'nome', 'sem nome', '2026-12-26'], ['B1', 'revisao', 'SKU não cadastrado: NOVO', '2026-12-26']]);
  const p2 = juntarPendentes(p1, compararComFila(ler('ID\tSKU\tNome\nA1\tLAPIS-150\tAna'), {}, []), '2026-12-27');
  assert.deepEqual(p2.map(p => p.base), ['B1']);
});
