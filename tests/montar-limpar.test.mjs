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
