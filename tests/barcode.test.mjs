import test from 'node:test';
import assert from 'node:assert/strict';
import { barcodeText, code128Symbols, code128Bars, QUIET } from '../shared/barcode.mjs';

test('takes the Shopee order code without the cartela suffix', () => {
  assert.equal(barcodeText('251206ABCD12'), '251206ABCD12');
  assert.equal(barcodeText('251206ABCD12 · 1/2 · DTF UV PRETO'), '251206ABCD12');
  assert.equal(barcodeText(''), '');
  // Sufixo de nome/kit não entra no código de barras.
  assert.equal(barcodeText('251206ABCD12_1'), '251206ABCD12');
  assert.equal(barcodeText('251206ABCD12_2 · 1/2 · DTF UV PRETO'), '251206ABCD12');
  assert.equal(barcodeText('ELABCDEFGH-3'), 'ELABCDEFGH');
  assert.equal(barcodeText('2612079X8HN991_2-2'), '2612079X8HN991');
});

test('encodes Code 128 with start, checksum and stop', () => {
  // "A1" in set B: start B (104), 33, 17, checksum (104 + 33 + 34) % 103 = 68, stop.
  assert.deepEqual(code128Symbols('A1'), [104, 33, 17, 68, 106]);
  // Digits only, even length: set C, two digits per symbol.
  assert.deepEqual(code128Symbols('1234'), [105, 12, 34, (105 + 12 + 68) % 103, 106]);
  // Letters then a long digit run switch from B to C.
  assert.deepEqual(code128Symbols('X123456').slice(0, 6), [104, 56, 99, 12, 34, 56]);
});

test('rejects text the scanner cannot read back', () => {
  assert.equal(code128Symbols(''), null);
  assert.equal(code128Symbols('Pedido ção'), null);
  assert.equal(code128Bars(null), null);
});

test('bars fit inside the width and every symbol is 11 modules', () => {
  const { width, bars } = code128Bars('251206ABCD1234');
  const symbols = code128Symbols('251206ABCD1234').length;
  assert.equal(width, QUIET * 2 + (symbols - 1) * 11 + 13);
  assert.ok(bars.every(b => b.x >= QUIET && b.x + b.w <= width - QUIET && b.w >= 1 && b.w <= 4));
});
