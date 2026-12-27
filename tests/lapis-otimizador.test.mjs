import test from 'node:test';
import assert from 'node:assert/strict';
import { comCorteFacil, MAX_PASSOS, montagemAlinhada, conferirMontagem, contarGirados, gapDaFonte, montagemNormal, otimizarMontagem, alturaTotal } from '../src/lib/lapis-otimizador.mjs';
import { cortesRetos } from '../src/lib/lapis-guias.mjs';
import { DEFAULT_OPTS, sheetContent, svgPathToPdf, pdfLayers } from '../src/lib/name-labels.mjs';

// Nome fictício de w × h mm; `desce` = parte abaixo da linha de base (g, j, ç…).
const nome = (w, h, desce = 0) => ({ d: `M${-w / 2} ${desce}L${w / 2} ${desce}L${w / 2} ${desce - h}Z`, emojis: [], minX: -w / 2, maxX: w / 2, minY: desce - h, maxY: desce });
const opts = (o = {}) => ({ ...DEFAULT_OPTS, gap: 1, orderGap: 6, autoRotate: true, ...o });
const header = { d: '', header: true, minX: 0, maxX: 285, minY: 0, maxY: 7.75 };

const certo = (grupos, o, h = header) => {
  const r = otimizarMontagem(grupos, o, h);
  assert.deepEqual(conferirMontagem(r.otimizada, grupos, o), []);
  assert.ok(alturaTotal(r.otimizada) <= alturaTotal(r.normal) + 1e-9, 'nunca gasta mais que a normal');
  return r;
};

test('sobra estreita na divisão central recebe nomes girados', () => {
  // Meia folha = 143,5 mm: 3 nomes de 44 mm usam 134 e sobram 9,5 mm; o nome tem 8 mm de altura.
  const g = [{ box: nome(44, 8, 2), qty: 62 }];
  const o = opts({ autoRotate: false });
  const r = certo(g, o);
  assert.ok(r.ganho > 0);
  const [s] = r.otimizada, girados = s.placed.filter(p => p.box.rot);
  assert.ok(girados.length > 0 && girados.length < 62);
  // os girados ficam junto à divisão: nenhum deitado entre eles e o centro
  for (const p of girados) {
    const x = p.x + (p.box.minX + p.box.maxX) / 2, dist = Math.abs(x - s.cutX);
    const mesmoLado = s.placed.filter(q => !q.box.rot && (q.x < s.cutX) === (x < s.cutX));
    assert.ok(mesmoLado.every(q => Math.abs(q.x - s.cutX) > dist));
  }
});

test('sem ganho com a rotação, fica a montagem normal', () => {
  const r = certo([{ box: nome(143, 5), qty: 4 }], opts());
  assert.equal(r.ganho, 0);
  assert.equal(r.otimizada, r.normal);
  assert.equal(contarGirados(r.otimizada), 0);
  assert.match(r.motivo, /normal/);
});

test('kits e divisões: total exato por nome e cor, sem sobreposição e sem passar da normal', () => {
  const [curto, medio, longo, alto] = [nome(9, 7), nome(28.3, 8.1, 2.4), nome(61.7, 9.2, 2.9), nome(33, 13.5, 4)];
  const cor = (b, letter) => ({ ...b, ink: { letter } });
  const casos = [
    [[curto, 150]], [[longo, 150]], [[medio, 300]], [[alto, 300]],
    [[medio, 75], [longo, 75]], [[curto, 50], [medio, 50], [longo, 50]],
    [[cor(longo, 'black'), 100], [cor(longo, 'white'), 50]], [[longo, 1]], [[medio, 7], [alto, 3]],
    Array.from({ length: 14 }, (_, i) => [nome(12 + i * 4.3, 6 + (i % 4)), 11]),
  ];
  for (const caso of casos) for (const gap of [1, 2, 6]) for (const centerGap of [3, 0]) for (const margin of [0, 2]) {
    certo(caso.map(([box, qty]) => ({ box, qty })), opts({ gap, centerGap, margin }));
  }
});

test('cores do mesmo nome ficam em sequência, sem intercalar', () => {
  const b = nome(61.7, 9.2), preto = { ...b, ink: { letter: 'black' } }, branco = { ...b, ink: { letter: 'white' } };
  const { otimizada: [s] } = certo([{ box: preto, qty: 100 }, { box: branco, qty: 50 }], opts());
  const lado = d => s.placed.filter(p => (p.x < s.cutX) === d).sort((a, c) => (a.y + a.box.minY) - (c.y + c.box.minY) || Math.abs(c.x - s.cutX) - Math.abs(a.x - s.cutX));
  const trocas = [true, false].map(d => lado(d).map(p => p.box.ink.letter)).flat().filter((l, i, t) => i && l !== t[i - 1]).length;
  assert.ok(trocas <= 2, `${trocas} trocas de cor`);
});

test('altura máxima da folha: otimização que não cabe volta para a normal e avisa', () => {
  const g = [{ box: nome(61.7, 9.2), qty: 150 }];
  const r = otimizarMontagem(g, opts({ maxSheetH: 100 }), header);
  assert.equal(r.otimizada, r.normal);
  assert.match(r.motivo, /altura máxima/);
});

test('conferência acusa sobreposição, divisão, cabeçalho e quantidade', () => {
  const box = nome(40, 6), g = [{ box, qty: 2 }], o = opts();
  const folha = ps => [{ placed: ps.map(([x, y]) => ({ box, x, y })), code: { box: header, x: 0, y: 0 }, w: 290, h: 100 }];
  assert.deepEqual(conferirMontagem(folha([[30, 40], [30, 47]]), g, o), []);
  assert.deepEqual(conferirMontagem(folha([[30, 40], [30, 46.5]]), g, o), ['nomes mais próximos que a distância mínima']);
  assert.deepEqual(conferirMontagem(folha([[145, 40], [30, 60]]), g, o), ['nome fora da margem ou sobre a divisão central']);
  assert.deepEqual(conferirMontagem(folha([[30, 15], [30, 60]]), g, o), ['nome sobre o cabeçalho']);
  assert.deepEqual(conferirMontagem(folha([[30, 40]]), g, o), ['quantidade diferente do pedido']);
});

test('nome girado sai igual na tinta, no branco e no verniz', () => {
  const g = [{ box: nome(61.7, 9.2), qty: 40 }];
  const { otimizada: [s] } = certo(g, opts());
  const c = sheetContent(s, pdfLayers(opts()), 1000, 'GS0');
  const p = s.placed.find(q => q.box.rot);
  assert.equal(c.split(svgPathToPdf(p.box.d, p.x, p.y, 1000)).length - 1, 3);
});

test('com o espaço entre pedidos separado, o cabeçalho não encosta nos nomes', () => {
  assert.equal(gapDaFonte('cookie'), 2);
  assert.equal(gapDaFonte('arialbd'), 2);
  const g = [{ box: nome(20, 6), qty: 3 }];
  const y0 = o => Math.min(...montagemNormal(g, o, header)[0].placed.map(p => p.y + p.box.minY));
  assert.equal(y0(opts()), 13.75);
  assert.equal(y0({ ...opts({ gap: 4 }), orderGap: undefined }), 11.75); // pedido antigo: igual a antes
});

test('recorte fácil: giro na sobra respeita 2 mm, só cortes retos, mesmo com espaço de 1 mm nos nomes', () => {
  const g = [{ box: nome(44, 5, 1), qty: 150 }], o = opts({ gap: 1, corteFacil: true, autoRotate: false });
  const { otimizada, ganho } = otimizarMontagem(g, o, header);
  if (ganho) assert.deepEqual(conferirMontagem(otimizada, g, { ...o, gap: 2 }), []);
  const g2 = opts({ gap: 2, corteFacil: true, autoRotate: false }), r = otimizarMontagem(g, g2, header);
  assert.ok(r.ganho > 5 && contarGirados(r.otimizada) > 0);
  assert.deepEqual(conferirMontagem(r.otimizada, g, g2), []);
  const c = cortesRetos(r.otimizada[0]);
  assert.ok(c.ok && c.passos <= MAX_PASSOS);
});

test('alinhada: linhas e colunas retas, total exato e nada mais perto que o espaço configurado', () => {
  const b = nome(28.3, 8.1, 2.4), preto = { ...b, ink: { letter: 'black' } }, branco = { ...b, ink: { letter: 'white' } };
  const kits = [150, 300, 450].flatMap(q => [[[nome(9, 7), q]], [[nome(49.8, 5.2, 1.4), q]]]);
  kits.push([[branco, 100], [preto, 50]], [[nome(9, 7), 50], [nome(28, 8, 2), 50], [nome(49, 9, 3), 50]], Array.from({ length: 14 }, (_, i) => [nome(12 + i * 2.3, 6 + (i % 4), i % 3), 11]));
  for (const k of kits) for (const gap of [1, 2, 4]) for (const autoRotate of [true, false]) {
    const g = k.map(([box, qty]) => ({ box, qty })), o = opts({ gap, autoRotate, corteFacil: true }), ss = montagemAlinhada(g, o, header);
    assert.deepEqual(conferirMontagem(ss, g, o), []);
    const c = cortesRetos(ss[0]);
    assert.ok(c.ok && c.passos <= 2);
    if (!autoRotate) assert.equal(contarGirados(ss), 0);
    assert.ok(ss[0].w === 290);
  }
  assert.equal(montagemAlinhada([{ box: nome(200, 150), qty: 2 }], opts(), header), null);
  assert.ok(montagemAlinhada([{ box: b, qty: 150 }], opts({ gap: 2, maxSheetH: 60 }), header).every(s => s.contentH <= 60));
});

test('configuração salva: 1 mm e fora da faixa vão para o permitido; quem já escolheu fica', () => {
  assert.equal(comCorteFacil({ gap: 1 }).gap, 2);
  assert.equal(comCorteFacil({ gap: 3 }).gap, 3);
  assert.equal(comCorteFacil({ gap: 6 }).gap, 4);
  const o = { gap: 1, corteFacil: true };
  assert.equal(comCorteFacil(o), o);
});
