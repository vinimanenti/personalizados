import test from 'node:test';
import assert from 'node:assert/strict';
import { artKind, svgSizeMM, alphaToStencil, artBoxes } from '../src/lib/art-upload.mjs';
import { packLabels } from '../src/lib/name-labels.mjs';

test('detects file kind by type or extension', () => {
  assert.equal(artKind('logo.PNG'), 'png');
  assert.equal(artKind('foto.jpeg'), 'jpg');
  assert.equal(artKind('x', 'image/svg+xml'), 'svg');
  assert.equal(artKind('arte.pdf'), 'pdf');
  assert.equal(artKind('arte.cdr'), null);
});

test('reads SVG size in mm from units or viewBox', () => {
  assert.deepEqual(svgSizeMM('<svg width="100mm" height="50mm" viewBox="0 0 1000 500">'), { w: 100, h: 50 });
  assert.deepEqual(svgSizeMM('<svg width="10cm" viewBox="0 0 200 100">'), { w: 100, h: 50 });
  const px = svgSizeMM('<svg viewBox="0 0 96 192">');
  assert.deepEqual([px.w, px.h].map(v => +v.toFixed(3)), [25.4, 50.8]);
});

test('alpha becomes a 1-bit stencil (0 = paint), rows padded to bytes', () => {
  // 10 x 1: só os pixels 0 e 9 opacos
  const rgba = new Uint8Array(10 * 4);
  rgba[3] = 255; rgba[9 * 4 + 3] = 200;
  assert.deepEqual([...alphaToStencil(rgba, 10, 1)], [0b01111111, 0b10111111]);
});

test('art copies pack in rows with gap', () => {
  const sheets = packLabels(artBoxes(5, 80, 40), { sheetW: 290, gap: 6, margin: 0, centerGap: 0 });
  assert.equal(sheets[0].placed.length, 5);
  assert.deepEqual(sheets[0].placed.map(p => [p.x, p.y]), [[0, 40], [86, 40], [172, 40], [0, 86], [86, 86]]);
  assert.equal(sheets[0].h, 86);
});

import { sheetContent, pdfLayers } from '../src/lib/name-labels.mjs';

test('art: colors after CMYK, then mask (stencil or rectangle) in white and varnish', () => {
  const [sheet] = packLabels([...artBoxes(1, 25.4, 25.4, { artId: 'a' }), ...artBoxes(1, 25.4, 25.4, { artId: 'b' })], { sheetW: 290, gap: 6, centerGap: 0 });
  const artRes = new Map([['a', { color: 'A1', form: null, mask: 'M1' }], ['b', { color: 'F2', form: { w: 36, h: 36 }, mask: null }]]);
  const layers = pdfLayers({ letter: 'white', whiteLayer: true, varnishLayer: true, whiteSpot: 'W', varnishSpot: 'V' });
  const c = sheetContent(sheet, layers, 100, 'GS0', 0, null, artRes);
  const seq = c.match(/\/A1 Do|\/F2 Do|\/M1 Do|re\nf|\/CS\w+ cs/g);
  assert.deepEqual(seq, ['/A1 Do', '/F2 Do', '/CSWhite cs', '/M1 Do', 're\nf', '/CSVarnish cs', '/M1 Do', 're\nf']);
  assert.match(c, /q\n72 0 0 72 0 28 cm\n\/A1 Do/);      // imagem: escala = tamanho em pt
  assert.match(c, /q\n2 0 0 2 89\.008 28 cm\n\/F2 Do/);  // PDF/SVG: escala = tamanho / tamanho da página
  assert.doesNotMatch(c, /^q\n\nQ/m);                     // sem path vazio das artes no texto
});

import { planRotation, fitArtBoxes } from '../src/lib/art-upload.mjs';

test('rotation plan: picks orientation that uses the width best', () => {
  // 100 x 60 em 290 mm: deitada cabem 2 por linha (alt. 60); em pé cabem 4 (alt. 100)
  // 8 cópias: em pé = 2 linhas de 100 + 6 = 206; deitada = 4 linhas de 60 + 18 = 258
  const p = planRotation(8, 100, 60, 290, 6);
  assert.deepEqual([p.tall, p.short, p.tallRot, p.height], [8, 0, true, 206]);
  // 5 cópias: 1 linha em pé (4) + 1 deitada (1) = 100 + 6 + 60 = 166 < 2 linhas em pé (206)
  const q = planRotation(5, 100, 60, 290, 6);
  assert.deepEqual([q.tall, q.short, q.height], [4, 1, 166]);
  // 2 cópias: deitadas lado a lado (60) ganham de em pé (100)
  assert.deepEqual([planRotation(2, 100, 60, 290, 6).short, planRotation(2, 100, 60, 290, 6).height], [2, 60]);
});

test('rotation plan: art wider than the sheet only fits rotated', () => {
  const p = planRotation(3, 300, 50, 290, 6);
  assert.deepEqual([p.tall, p.tallRot], [3, true]);
});

test('fitArtBoxes marks rotated copies with swapped size', () => {
  const boxes = fitArtBoxes(5, 100, 60, { W: 290, gap: 6 });
  assert.deepEqual(boxes.map(b => [b.w, b.h, b.rot]), [[60, 100, true], [60, 100, true], [60, 100, true], [60, 100, true], [100, 60, false]]);
  assert.ok(fitArtBoxes(5, 100, 60, { W: 290, gap: 6, autoRotate: false }).every(b => !b.rot));
  const [sheet] = packLabels(boxes, { sheetW: 290, gap: 6 });
  assert.equal(sheet.h, 166);
});

test('recolorSvg paints fills, strokes, styles and gradients with one color and keeps none', async () => {
  const { recolorSvg } = await import('../src/lib/art-upload.mjs');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm"><style>.a{fill:#f00;stroke:none;fill-opacity:.5}</style>
<linearGradient id="g"><stop stop-color="red"/><stop style="stop-color:blue"/></linearGradient>
<path class="a" d="M0 0"/><rect fill="url(#g)" stroke='black' stroke-width="2"/><circle fill="none" style="stroke:rgb(1,2,3);fill:transparent"/><path d="M1 1"/></svg>`;
  const out = recolorSvg(svg, '#12ab34');
  assert.match(out, /\.a\{fill:#12ab34;stroke:none;fill-opacity:\.5\}/);
  assert.match(out, /stop-color="#12ab34"/); assert.match(out, /stop-color:#12ab34/);
  assert.match(out, /<rect fill="#12ab34" stroke='#12ab34' stroke-width="2"\/>/);
  assert.match(out, /<circle fill="none" style="stroke:#12ab34;fill:transparent"\/>/);
  assert.match(out, /<svg [^>]*fill="#12ab34">/, 'shapes without a fill inherit the new color');
  assert.doesNotMatch(out, /#f00|red|blue|black|rgb\(/);
  assert.equal(recolorSvg(svg, 'javascript:alert(1)'), svg, 'only #rrggbb is accepted');
  assert.equal(recolorSvg(svg, ''), svg);
});

