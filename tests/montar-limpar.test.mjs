import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPixels, opaqueBounds } from '../src/packsticker/utils/clean-core.mjs';

// Imagem de teste: fundo de cor sólida, arte no meio com um "buraco" da mesma cor do fundo
// (como o miolo de uma letra O), que precisa ficar.
function makeImage(w, h, bg, draw) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...bg, 255], i * 4);
  draw((x, y, c) => data.set([...c, 255], (y * w + x) * 4));
  return data;
}
const px = (data, w, x, y) => Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 4));

test('tira o fundo sólido ligado à borda e preserva o miolo da mesma cor', () => {
  const w = 20, h = 20, bg = [30, 200, 90], ink = [10, 10, 10];
  const data = makeImage(w, h, bg, set => {
    for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) set(x, y, ink);
    for (let y = 8; y < 12; y++) for (let x = 8; x < 12; x++) set(x, y, bg); // miolo
  });
  const r = cleanPixels(data, w, h);
  assert.deepEqual(r.background, bg);
  assert.equal(px(data, w, 0, 0)[3], 0);          // fundo externo some
  assert.equal(px(data, w, 19, 10)[3], 0);
  assert.equal(px(data, w, 6, 6)[3], 255);        // arte fica
  assert.deepEqual(px(data, w, 9, 9), [...bg, 255]); // miolo fica, mesma cor do fundo
  assert.deepEqual(opaqueBounds(data, w, h), { x: 5, y: 5, w: 10, h: 10 });
});

test('fundo branco com letras: cores das letras não mudam', () => {
  const w = 12, h = 8, red = [220, 30, 40];
  const data = makeImage(w, h, [255, 255, 255], set => { for (let x = 3; x < 9; x++) for (let y = 3; y < 5; y++) set(x, y, red); });
  cleanPixels(data, w, h);
  assert.deepEqual(px(data, w, 5, 3), [...red, 255]);
  assert.equal(px(data, w, 1, 1)[3], 0);
});

test('imagem já transparente: não apaga a arte preta, só apara', () => {
  const w = 10, h = 10, data = new Uint8ClampedArray(w * h * 4); // tudo transparente (0,0,0,0)
  for (let y = 2; y < 8; y++) for (let x = 3; x < 7; x++) data.set([0, 0, 0, 255], (y * w + x) * 4); // arte preta
  const r = cleanPixels(data, w, h);
  assert.equal(r.background, null);
  assert.equal(px(data, w, 4, 4)[3], 255);
  assert.deepEqual(opaqueBounds(data, w, h), { x: 3, y: 2, w: 4, h: 6 });
});

test('dentro das letras: tira o miolo pequeno e tira a franja da borda', () => {
  const w = 30, h = 30, bg = [255, 255, 255], ink = [20, 20, 20];
  const data = makeImage(w, h, bg, set => {
    for (let y = 5; y < 25; y++) for (let x = 5; x < 25; x++) set(x, y, ink);
    for (let y = 12; y < 16; y++) for (let x = 12; x < 16; x++) set(x, y, bg);   // miolo pequeno
    for (let y = 5; y < 25; y++) set(4, y, [140, 140, 140]);                    // franja cinza (antialias)
  });
  const r = cleanPixels(data, w, h, 30, { inner: true });
  assert.equal(r.holes, 1);
  assert.equal(px(data, w, 13, 13)[3], 0);           // miolo saiu
  const edge = px(data, w, 4, 10);                     // franja: vira tinta semitransparente, sem branco
  assert.deepEqual(edge.slice(0, 3), ink);
  assert.ok(edge[3] > 80 && edge[3] < 200);
  assert.deepEqual(px(data, w, 8, 8), [...ink, 255]); // tinta sólida intacta
});

test('IA + cor: texto que a IA apagou volta, pelo branco que a IA manteve fica firme', async () => {
  const { mergeMasks } = await import('../src/packsticker/utils/clean-core.mjs');
  const w = 6, h = 1, bg = [255, 255, 255];
  // pixels: fundo, texto vermelho, fundo, pelo branco, pelo branco, fundo
  const orig = new Uint8ClampedArray([255,255,255,255, 220,30,40,255, 255,255,255,255, 250,248,246,255, 250,248,246,255, 255,255,255,255]);
  const byColor = orig.slice(); [0, 2, 3, 4, 5].forEach(i => { byColor[i * 4 + 3] = 0; });      // cor tirou o pelo junto
  const byAI = orig.slice(); [0, 1, 2, 5].forEach(i => { byAI[i * 4 + 3] = 0; }); byAI[3 * 4 + 3] = 120; byAI[4 * 4 + 3] = 200; // IA tirou o texto
  const out = mergeMasks(orig, byColor, byAI, bg, 60, w, h, 0, true);
  assert.equal(out[1 * 4 + 3], 255);              // texto voltou (cor)
  assert.equal(out[3 * 4 + 3], 204);              // pelo meio transparente ficou mais firme
  assert.equal(out[4 * 4 + 3], 255);
  assert.equal(out[0 + 3], 0);
});
