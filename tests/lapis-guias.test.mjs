import test from 'node:test';
import assert from 'node:assert/strict';
import { cortesRetos } from '../src/lib/lapis-guias.mjs';
import { montagemAlinhada, otimizarMontagem } from '../src/lib/lapis-otimizador.mjs';
import { DEFAULT_OPTS, pdfLayers, sheetContent } from '../src/lib/name-labels.mjs';

const nome = (w, h, desce = 0) => ({ d: `M${-w / 2} ${desce}L${w / 2} ${desce}L${w / 2} ${desce - h}Z`, emojis: [], minX: -w / 2, maxX: w / 2, minY: desce - h, maxY: desce });
const header = { d: '', header: true, minX: 0, maxX: 285, minY: 0, maxY: 7.75 };
const o = { ...DEFAULT_OPTS, gap: 2, orderGap: 6, corteFacil: true };

// Distância da linha até cada nome e o cabeçalho; e cada região entre as linhas só pode ter um nome.
const folga = (s, linhas) => Math.min(...linhas.flatMap(l => s.placed.map(({ box, x, y }) => {
  const dx = Math.max(0, x + box.minX - l.x2, l.x1 - x - box.maxX), dy = Math.max(0, y + box.minY - l.y2, l.y1 - y - box.maxY);
  return Math.hypot(dx, dy);
})));

test('guias passam no meio do espaço, longe das letras, e nunca sobre o cabeçalho', () => {
  const g = [{ box: nome(28.3, 8.1, 2.4), qty: 100 }, { box: nome(41, 7, 1), qty: 50 }];
  for (const [s] of [montagemAlinhada(g, o, header), otimizarMontagem(g, o, header).otimizada, otimizarMontagem(g, o, header).normal]) {
    const { linhas, ok } = cortesRetos(s);
    assert.ok(ok && linhas.length);
    assert.ok(folga(s, linhas) >= 1 - 1e-6, `${folga(s, linhas)} mm`);
    assert.ok(linhas.every(l => Math.min(l.y1, l.y2) > 7.75 + 1 && Math.max(l.y1, l.y2) <= s.h && l.x1 >= 0 && l.x2 <= 290));
    assert.ok(linhas.every(l => l.x1 === l.x2 || l.y1 === l.y2));
  }
});

test('grade de um nome só vira poucas linhas compridas', () => {
  const [s] = montagemAlinhada([{ box: nome(26, 8), qty: 100 }], { ...o, autoRotate: false }, header); // 5 por metade, 10 linhas
  assert.equal(cortesRetos(s).linhas.length, 1 + 1 + 9 + 8); // cabeçalho, meio, entre linhas, entre colunas
});

test('cata-vento: sem corte de ponta a ponta, avisa', () => {
  const em = (x, y, w, h) => ({ box: { minX: 0, maxX: w, minY: 0, maxY: h }, x, y });
  const s = { w: 60, h: 60, placed: [em(0, 0, 30, 10), em(35, 0, 10, 30), em(15, 35, 30, 10), em(0, 15, 10, 30)] };
  assert.equal(cortesRetos(s).ok, false);
});

test('o PDF de impressão não muda por causa das guias', () => {
  const [s] = montagemAlinhada([{ box: nome(26, 8), qty: 10 }], o, header);
  const antes = sheetContent(s, pdfLayers(o), 1000, 'GS0');
  cortesRetos(s);
  assert.equal(sheetContent(s, pdfLayers(o), 1000, 'GS0'), antes);
  assert.ok(!/ l S|CutContour|GuiaCorte/.test(antes));
});

test('vão estreito entre zonas não vira guia rente à letra', () => {
  const em = (x, y, w, h) => ({ box: { minX: 0, maxX: w, minY: 0, maxY: h }, x, y });
  // À direita, a coluna girada termina 0,3 mm antes de começar a linha de baixo da esquerda.
  const s = { w: 60, h: 40, placed: [em(0, 0, 30, 10), em(0, 12, 30, 10), em(32, 0, 8, 11.7), em(32, 13.7, 8, 11.7)] };
  const { linhas, ok } = cortesRetos(s);
  assert.ok(ok);
  assert.ok(folga(s, linhas) >= 1 - 1e-6, `${folga(s, linhas)} mm`);
});

test('kits otimizados: toda guia fica a pelo menos 1 mm da letra', () => {
  for (const [w, h] of [[44, 5], [35.2, 8.3], [49.6, 6.1]]) for (const qty of [150, 300, 450]) for (const autoRotate of [true, false]) {
    const g = [{ box: nome(w, h, 1), qty: qty - 50 }, { box: nome(w * 0.8, h, 1), qty: 50 }], op = { ...o, autoRotate };
    for (const [s] of [otimizarMontagem(g, op, header).otimizada, montagemAlinhada(g, op, header)]) assert.ok(folga(s, cortesRetos(s).linhas) >= 1 - 1e-3);
  }
});
