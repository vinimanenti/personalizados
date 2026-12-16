import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MESA, MESA_SLOTS, MESA_LABELS, mesaCell, mesaNameBox, mesaHeader, mesaHeaderPlace } from '../src/lib/lapis-mesa.mjs';

// Lê as linhas de corte (SP7) e as bolinhas (SP8, círculos) da faca, convertidas para mm na folha.
const plt = readFileSync(new URL('./fixtures/faca-lapis-mesa.plt', import.meta.url), 'utf8');
const px = x => (x + 24467) / 40 + 14.672, py = y => (4152 - y) / 40 + 27.929;
const cmds = plt.split(';').map(s => s.trim()).filter(Boolean);
const lines = [];
for (let i = 0; i < cmds.length - 1; i++) {
  if (!cmds[i].startsWith('PU') || !cmds[i + 1].startsWith('PD')) continue;
  const [x0, y0] = cmds[i].slice(2).split(/[ ,]/).map(Number), [x1, y1] = cmds[i + 1].slice(2).split(/[ ,]/).map(Number);
  if (cmds[i + 2]?.startsWith('PD')) continue; // retângulos e círculos
  lines.push({ x0: px(x0), y0: py(y0), x1: px(x1), y1: py(y1) });
}
const vx = [...new Set(lines.filter(l => Math.abs(l.x0 - l.x1) < 0.01).map(l => +l.x0.toFixed(2)))];
const hy = [...new Set(lines.filter(l => Math.abs(l.y0 - l.y1) < 0.01).map(l => +l.y0.toFixed(2)))];
const near = (v, list, tol = 0.15) => list.some(w => Math.abs(v - w) <= tol);
const uniq = list => list.sort((a, b) => a - b).filter((v, i, a) => !i || v - a[i - 1] > 0.15);

test('faca tem 10 cartelas de 5 × 30 células', () => {
  assert.equal(MESA_SLOTS, 10);
  assert.equal(MESA_LABELS, 150);
  assert.equal(uniq([...vx]).length, 30); // 5 colunas de cartela × 6 linhas verticais
  assert.equal(uniq([...hy]).length, 64); // 4 blocos × 16 linhas horizontais
});

test('todas as células caem exatamente nas linhas de corte da faca', () => {
  for (let s = 0; s < MESA_SLOTS; s++) for (let i = 0; i < MESA_LABELS; i++) {
    const c = mesaCell(s, i);
    assert.ok(near(c.x, vx) && near(c.x + c.w, vx), `x da célula ${s}/${i}`);
    assert.ok(near(c.y, hy) && near(c.y + c.h, hy), `y da célula ${s}/${i}`);
  }
  // e toda linha da faca é borda de alguma célula
  const xs = [], ys = [];
  for (let s = 0; s < MESA_SLOTS; s++) for (let i = 0; i < MESA_LABELS; i++) { const c = mesaCell(s, i); xs.push(c.x, c.x + c.w); ys.push(c.y, c.y + c.h); }
  for (const x of vx) assert.ok(near(x, xs), `linha vertical ${x}`);
  for (const y of hy) assert.ok(near(y, ys), `linha horizontal ${y}`);
});

test('marcas de registro nos centros das bolinhas da faca', () => {
  const circles = [];
  for (let i = 0; i < cmds.length; i++) {
    if (cmds[i] !== 'SP8' || !cmds[i + 1]?.startsWith('PU')) continue;
    const pts = [];
    for (let j = i + 1; j < cmds.length && /^P[UD]/.test(cmds[j]); j++) pts.push(cmds[j].slice(2).split(' ').map(Number));
    if (pts.length < 20) continue; // retângulos das cartelas
    const xs = pts.map(p => px(p[0])), ys = pts.map(p => py(p[1]));
    circles.push({ cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, d: Math.max(...xs) - Math.min(...xs) });
  }
  assert.equal(circles.length, 4);
  for (const c of circles) {
    assert.ok(Math.abs(c.d - MESA.dot) < 0.1);
    assert.ok(MESA.dots.some(([x, y]) => Math.abs(x - c.cx) < 0.05 && Math.abs(y - c.cy) < 0.05), `bolinha ${c.cx},${c.cy}`);
  }
});

test('nome fica 0,2 mm para dentro da célula', () => {
  const c = mesaCell(3, 77), b = mesaNameBox(3, 77);
  assert.ok(Math.abs(b.x - c.x - 0.2) < 1e-9 && Math.abs(c.x + c.w - b.x - b.w - 0.2) < 1e-9);
  assert.ok(Math.abs(b.y - c.y - 0.2) < 1e-9 && Math.abs(c.y + c.h - b.y - b.h - 0.2) < 1e-9);
});

test('cabeçalho cabe na área destacada, acima das células e fora das linhas de corte', () => {
  for (let s = 0; s < MESA_SLOTS; s++) {
    const H = mesaHeader(s), p = mesaHeaderPlace(s, 256.963, 13.335), first = mesaCell(s, 0);
    assert.ok(p.x >= H.x - 1e-9 && p.qr.x + p.qr.size <= H.x + H.w + 1e-9);
    assert.ok(Math.abs(p.s * 13.335 - H.h) < 1e-9 && p.qr.size <= H.h + 1e-9);
    assert.ok(H.y + H.h < first.y);
    assert.ok(!hy.some(y => y > H.y && y < H.y + H.h), 'nenhuma linha horizontal corta o cabeçalho');
  }
});

test('tudo dentro da folha', () => {
  const last = mesaCell(9, 149);
  assert.ok(last.x + last.w < MESA.page.w && last.y + last.h < MESA.page.h);
  for (const [x, y] of MESA.dots) assert.ok(x - 5 >= -0.01 && y + 5 <= MESA.page.h + 0.01 && x + 5 <= MESA.page.w + 0.01);
});

test('fitLines: nome ocupa a área toda e fica centralizado', async () => {
  const { fitLines } = await import('../src/lib/lapis-mesa.mjs');
  const measure = t => ({ left: 0.05, right: 0.05 + 0.5 * t.length, ascent: 0.7, descent: 0.2 });
  const one = fitLines(['Ana'], measure, 47.475, 14.592);
  assert.ok(Math.abs(one.size * 0.9 - 14.592) < 1e-9); // limitado pela altura
  const long = fitLines(['Maria Eduarda'], measure, 47.475, 14.592);
  assert.ok(Math.abs(long.size * 6.5 - 47.475) < 1e-9); // limitado pela largura
  assert.ok(Math.abs(long.items[0].x + 0.05 * long.size) < 1e-9);
  const two = fitLines(['Ana Clara', 'Silva'], measure, 47.475, 14.592);
  const last = two.items[1], bottom = last.baseline + 0.2 * two.size, top = two.items[0].baseline - 0.7 * two.size;
  assert.ok(Math.abs(top - (14.592 - bottom)) < 1e-9 && bottom <= 14.592 + 1e-9);
});

test('fitLines: nome curto para na altura máxima das letras', async () => {
  const { fitLines } = await import('../src/lib/lapis-mesa.mjs');
  const measure = t => ({ left: 0, right: 0.5 * t.length, ascent: 0.7, descent: 0.2 });
  const lu = fitLines(['Lu'], measure, 47.475, 14.592, 0.15, 7);
  assert.ok(Math.abs(lu.size * 0.9 - 7) < 1e-9);
  const top = lu.items[0].baseline - 0.7 * lu.size;
  assert.ok(Math.abs(top - (14.592 - 7) / 2) < 1e-9); // centralizado na altura
  const longo = fitLines(['Maria Eduarda Santos'], measure, 47.475, 14.592, 0.15, 7);
  assert.ok(Math.abs(longo.size * 10 - 47.475) < 1e-9); // nome longo continua limitado pela largura
});

test('layouts empilhados: bolinha do próximo corte a 40 mm da última do anterior', async () => {
  const { MESA_GAP, mesaLayoutY, mesaPageHeight } = await import('../src/lib/lapis-mesa.mjs');
  const bottomOfFirst = Math.max(...MESA.dots.map(d => d[1])) + MESA.dot / 2;
  const topOfSecond = mesaLayoutY(1) + Math.min(...MESA.dots.map(d => d[1])) - MESA.dot / 2;
  assert.ok(Math.abs(topOfSecond - bottomOfFirst - MESA_GAP) < 1e-9);
  assert.equal(MESA_GAP, 40);
  const lastBottom = mesaLayoutY(9) + Math.max(...MESA.dots.map(d => d[1])) + MESA.dot / 2;
  assert.ok(lastBottom <= mesaPageHeight(10) + 0.01);
  assert.equal(mesaPageHeight(1), MESA.page.h);
});

test('packKits: kits ficam juntos no mesmo layout, sem buracos desnecessários', async () => {
  const { packKits } = await import('../src/lib/lapis-mesa.mjs');
  const key = p => p.split('_')[0];
  const pages = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'K_1', 'K_2', 'J', 'L_1', 'L_2', 'M'];
  const lay = packKits(pages, key, 10);
  assert.deepEqual(lay[0], ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J']); // J puxado para não partir o kit K
  assert.deepEqual(lay[1], ['K_1', 'K_2', 'L_1', 'L_2', 'M']);
  assert.equal(lay.flat().length, pages.length);
  const big = packKits(Array.from({ length: 12 }, (_, i) => `Z_${i}`), key, 10);
  assert.deepEqual(big.map(l => l.length), [10, 2]);
});

test('mesa: código de barras grande e legível dentro da faixa do cabeçalho', async () => {
  const { mesaHeaderPlace, mesaBarcodeBox, mesaHeader } = await import('../src/lib/lapis-mesa.mjs');
  for (const width of [167, 200, 240]) { // módulos (com a zona de silêncio)
    const pl = mesaHeaderPlace(0, 256.963, 13.335), b = mesaBarcodeBox(pl, width, 13.335), H = mesaHeader(0);
    assert.ok(b.m >= 0.3, `módulo ${b.m} mm para ${width} módulos`);
    assert.ok(b.x >= b.slot.left - 1e-9 && b.x + width * b.m <= b.slot.right + 1e-9);
    assert.ok(b.h > 8.5 && b.y >= H.y && b.y + b.h <= H.y + H.h);
    assert.ok(pl.qr.x + pl.qr.size <= H.x + H.w + 1e-9);
  }
});
