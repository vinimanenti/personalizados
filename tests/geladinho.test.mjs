import test from 'node:test';
import assert from 'node:assert/strict';
import { conferir, lerSabores, lerPlanilha, medidas, montarFolhas, cartelasDe, SAQUINHO, desenharFolha, desenharSabor, gerarPdf, assinatura, ETQ } from '../src/lib/geladinho.mjs';

const P = (qtd, sabores, extra = {}) => ({ codigo: 'TESTE1', material: 'branco', qtd, sabores, ...extra });
// Fonte fictícia: cada letra é um retângulo de 600 × 700 em 1000.
const caminho = (x, y, k) => ({ commands: [1], scale: a => caminho(x, y, a), translate: (dx, dy) => caminho(dx, dy, k), toSVG: () => `M${x} ${y}L${x + 600 * k} ${y}L${x + 600 * k} ${y - 700 * k}L${x} ${y - 700 * k}Z` });
const fonte = { unitsPerEm: 1000, capHeight: 700, layout: t => ({ glyphs: [...t].map(c => ({ id: 1, bbox: { minX: 0, minY: 0, maxX: 600, maxY: 700 }, path: c === ' ' ? { commands: [] } : caminho(0, 0, 1) })), positions: [...t].map(() => ({ xOffset: 0, yOffset: 0, xAdvance: 650 })) }) };

test('kits do anúncio: um sabor a cada 100', () => {
  assert.deepEqual(conferir(P(100, 'Chocolate')).centos, ['Chocolate']);
  assert.deepEqual(conferir(P(200, 'Chocolate, Morango')).centos, ['Chocolate', 'Morango']);
  assert.equal(conferir(P(1000, 'A,B,C,D,E,F,G,H,I,J')).centos.length, 10);
  assert.deepEqual(conferir(P(500, 'Uva')).sabores, [{ nome: 'Uva', qtd: 500 }]);
  assert.match(conferir(P(100, 'Uva, Coco')).erros[0], /até 1/);
  assert.match(conferir(P(150, 'Uva')).erros[0], /100 em 100/);
});
test('divisão que não fecha vira erro, nunca palpite', () => {
  assert.match(conferir(P(500, 'Uva, Coco')).erros[0], /quantas etiquetas de cada/);
  assert.deepEqual(conferir(P(500, 'Uva x300, Coco')).sabores, [{ nome: 'Uva', qtd: 300 }, { nome: 'Coco', qtd: 200 }]);
  assert.match(conferir(P(500, 'Uva x300, Coco x100')).erros[0], /não fecha/);
  assert.match(conferir(P(200, 'Uva x150, Coco x50')).erros[0], /múltiplo/);
  assert.equal(conferir(P(100, '', { codigo: '', material: '' })).erros.length, 3);
});
test('leitura dos sabores', () => {
  assert.deepEqual(lerSabores('Morango e creme\n200 de Uva; Leite Ninho (300)\n1.000 Coco'), [{ nome: 'Morango e creme', qtd: null }, { nome: 'Uva', qtd: 200 }, { nome: 'Leite Ninho', qtd: 300 }, { nome: 'Coco', qtd: 1000 }]);
});
test('planilha: kit e material pelo SKU, unidades compradas e colunas de nome', () => {
  const r = lerPlanilha('ID;SKU;Quantidade;Sabor_1;Sabor_2;Qtd_1;Qtd_2;Mais produtos no pedido\nT1;GELADINHO-BR-200;1;Uva;Coco;;;Não\nT2;1.000 unidades,Vinil Transparente;1;Uva;Coco;700;300;Sim\nT3;100 un Branco;2;Uva;Coco;;;\nT4;GELADINHO;1;Uva;;;;\nT5;200 branco;1;NÃO ENCONTRADO;;;;');
  assert.deepEqual(r.map(p => [p.codigo, p.material, p.qtd, p.erros.length, p.leva]), [['T1', 'branco', 200, 0, ''], ['T2', 'transparente', 1000, 0, 'Sim'], ['T3', 'branco', 200, 0, ''], ['T4', '', '', 2, ''], ['T5', 'branco', 200, 1, '']]);
  assert.equal(conferir(r[1]).centos.filter(x => x === 'Uva').length, 7);
  assert.throws(() => lerPlanilha('a;b\n1;2'), /títulos/);
});
test('repetido: mesma compra em outra ordem', () => {
  assert.equal(assinatura(P(200, 'Uva, Coco')), assinatura(P(200, 'coco\nUVA')));
  assert.notEqual(assinatura(P(200, 'Uva, Coco')), assinatura(P(200, 'Uva')));
});
test('folha: cabe em 118 cm e no saquinho; corte em linhas contínuas em volta de cada etiqueta', () => {
  const m = medidas();
  assert.equal(m.colunas, 7);
  assert.ok(m.w <= SAQUINHO.w - 8 && m.h <= SAQUINHO.h - 8, `${m.w} × ${m.h}`);
  const folhas = montarFolhas([P(1000, 'Uva'), P(200, 'A, B', { codigo: 'T2' }), P(100, 'C', { codigo: 'T3' })]);
  assert.equal(folhas.length, 1);
  const f = folhas[0];
  assert.ok(f.w <= 1180 && f.h <= 5000, `${f.w} × ${f.h}`);
  // 1.000 = faixa cheia (7) + 3; os pedidos pequenos entram na sobra da segunda faixa.
  assert.deepEqual(f.blocos.map(b => [b.pedido.codigo, b.sabores.length, b.y > 6]), [['TESTE1', 7, false], ['TESTE1', 3, true], ['T2', 2, true], ['T3', 1, true]]);
  assert.equal(cartelasDe(f), 26);
  const d = desenharFolha(f, fonte);
  assert.equal(d.molduras.length, 26);
  for (const b of f.blocos) for (const r of d.barras.filter(r => r.x >= b.x && r.x < b.x + b.sabores.length * m.w && r.y === b.y)) assert.ok(r.y + r.h < b.y + 12);
  // 2 faixas × (22 horizontais contínuas) + 6 verticais por coluna de 100.
  assert.equal(d.cortes.length, 2 * 22 + 13 * 6);
  const tem = (x0, y0, x1, y1) => d.cortes.some(([a, b, c, e]) => Math.min(a, c) <= x0 + 1e-6 && Math.max(a, c) >= x1 - 1e-6 && Math.min(b, e) <= y0 + 1e-6 && Math.max(b, e) >= y1 - 1e-6);
  for (const r of d.molduras) for (let i = 0; i < 50; i++) {
    const x = r.x + 1.5 + (i % 5) * 30, y = r.y + 1.5 + Math.floor(i / 5) * 10;
    assert.ok(tem(x, y, x + 30, y) && tem(x, y + 10, x + 30, y + 10) && tem(x, y, x, y + 10) && tem(x + 30, y, x + 30, y + 10));
  }
  // Nenhuma linha passa pelo cabeçalho nem pelo meio de uma etiqueta.
  for (const [a, b, c, e] of d.cortes) for (const k of f.blocos) assert.ok(Math.max(b, e) < k.y || Math.min(b, e) >= k.y + 12, `${[a, b, c, e]}`);
  for (const r of d.molduras) for (const [a, b, c, e] of d.cortes) {
    if (a === c && Math.min(b, e) < r.y + r.h && Math.max(b, e) > r.y && a > r.x && a < r.x + r.w) assert.ok(Math.abs((a - r.x - 1.5) / 30 - Math.round((a - r.x - 1.5) / 30)) < 1e-6);
    if (b === e && b > r.y && b < r.y + r.h) assert.ok(Math.abs((b - r.y - 1.5) / 10 - Math.round((b - r.y - 1.5) / 10)) < 1e-6);
  }
  // Vaivém: a lâmina nunca anda levantada mais que o passo entre linhas, fora a troca de faixa.
  const saltos = d.cortes.slice(1).map((l, i) => Math.hypot(l[0] - d.cortes[i][2], l[1] - d.cortes[i][3]));
  assert.equal(saltos.filter(s => s > 30.01).length, 1);
});
test('pedido fica inteiro na folha; só um maior que ela continua na seguinte', () => {
  const folhas = montarFolhas([P(500, 'A'), P(500, 'B', { codigo: 'T2' }), P(200, 'C', { codigo: 'T3' })], { comprimentoMax: 300 });
  assert.deepEqual(folhas.map(f => f.blocos.map(b => b.pedido.codigo + b.sabores.length).join()), ['TESTE15,T32', 'T25']);
  assert.deepEqual(montarFolhas([P(1000, 'A')], { comprimentoMax: 300 }).map(f => f.blocos.map(b => `${b.parte}/${b.partes}`).join()), ['1/2', '2/2']);
});
test('sabor cabe na etiqueta e quebra em duas linhas quando fica maior', () => {
  assert.equal(desenharSabor(fonte, 'Uva').linhas.length, 1);
  const s = desenharSabor(fonte, 'Morango com Leite Ninho');
  assert.equal(s.linhas.length, 2);
  for (const p of s.partes) { const xs = p.d.match(/-?[\d.]+/g).map(Number).filter((_, i) => i % 2 === 0); assert.ok(Math.min(...xs) + p.x >= ETQ.margem - 1e-6 && Math.max(...xs) + p.x <= 28 + 1e-6); }
});
test('PDF: CutContour como cor especial e a medida certa', async () => {
  const f = montarFolhas([P(100, 'Uva')]), t = new TextDecoder('latin1').decode(await gerarPdf(f, fonte));
  assert.match(t, /\/Separation \/CutContour/);
  assert.ok(t.includes(`/MediaBox [0 0 ${+(f[0].w * 72 / 25.4).toFixed(3)} `));
  assert.equal(Number(/startxref\n(\d+)/.exec(t)[1]), t.indexOf('xref\n0 '));
});
