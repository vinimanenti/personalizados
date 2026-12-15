import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEntries, packLabels } from '../src/lib/name-labels.mjs';

test('parses name/role separators, default role and repeat suffix', () => {
  const e = parseEntries('Ana Paula - Madrinha\nJoão; padrinho x2\nMaria Clara\n\n', { defaultRole: 'Dama' });
  assert.deepEqual(e, [
    { name: 'Ana Paula', role: 'MADRINHA' },
    { name: 'João', role: 'PADRINHO' },
    { name: 'João', role: 'PADRINHO' },
    { name: 'Maria Clara', role: 'DAMA' },
  ]);
});

test('keeps hyphenated names intact', () => {
  assert.deepEqual(parseEntries('Ana-Lu - Madrinha'), [{ name: 'Ana-Lu', role: 'MADRINHA' }]);
});

test('packs rows with exact ink gap and wraps at sheet width', () => {
  const box = { minX: -40, maxX: 40, minY: -10, maxY: 8 }; // 80 x 18 mm
  const [sheet] = packLabels([box, box, box, box], { sheetW: 290, margin: 0, gap: 6, centerGap: 0 });
  const xs = sheet.placed.map(p => p.x + box.minX);
  assert.deepEqual(xs, [0, 86, 172, 0]);              // 3 cabem em 290 (80*3+12=252), o 4º quebra
  assert.equal(sheet.placed[3].y - sheet.placed[0].y, 18 + 6);
  assert.equal(sheet.h, 18 * 2 + 6);
});

test('splits into sheets when max height is set', () => {
  const box = { minX: 0, maxX: 200, minY: -10, maxY: 10 };
  const sheets = packLabels([box, box, box], { sheetW: 290, gap: 6, maxSheetH: 50 });
  assert.equal(sheets.length, 2);
  assert.equal(sheets[0].placed.length, 2);
});

import { pdfLayers, svgPathToPdf, sheetContent } from '../src/lib/name-labels.mjs';

test('layers follow CMYK > Branco > Verniz and white letters skip CMYK', () => {
  const o = { letter: 'black', whiteLayer: true, varnishLayer: true, whiteSpot: 'TOYO 0024pc*', varnishSpot: 'TOYO 0044pc*' };
  assert.deepEqual(pdfLayers(o).map(l => l.key), ['cmyk', 'white', 'varnish']);
  assert.deepEqual(pdfLayers({ ...o, letter: 'white' }).map(l => l.key), ['white', 'varnish']);
});

test('converts svg path (mm, y down) to pdf operators (pt, y up)', () => {
  const ops = svgPathToPdf('M0 0L25.4 0Q25.4 25.4 0 25.4Z', 0, 0, 100);
  assert.equal(ops.split('\n')[0], '0 100 m');
  assert.equal(ops.split('\n')[1], '72 100 l');
  assert.match(ops, /0 28 c\nh\n$/);
});

test('page content draws each layer with its color; only spot layers overprint', () => {
  const sheet = { placed: [{ x: 0, y: 0, box: { d: 'M0 0L1 0L1 1Z' } }] };
  const layers = pdfLayers({ letter: 'black', whiteLayer: true, varnishLayer: true, whiteSpot: 'W', varnishSpot: 'V' });
  const c = sheetContent(sheet, layers, 100, 'GS0');
  const fills = c.match(/1 1 1 1 k|\/CS\w+ cs 1 scn/g);
  assert.deepEqual(fills, ['1 1 1 1 k', '/CSWhite cs 1 scn', '/CSVarnish cs 1 scn']);
  assert.deepEqual(c.match(/\/GS0 gs|1 1 1 1 k|\/CS\w+ cs/g), ['1 1 1 1 k', '/GS0 gs', '/CSWhite cs', '/GS0 gs', '/CSVarnish cs']);
});

test('order code sits top-left of every sheet and pushes labels down by gap', () => {
  const box = { d: 'M0 0Z', minX: 0, maxX: 200, minY: -10, maxY: 10 };
  const code = { d: 'M0 0Z', minX: 0.2, maxX: 20, minY: -3, maxY: 0.5 };
  const sheets = packLabels([box, box, box], { sheetW: 290, gap: 6, maxSheetH: 60, margin: 0 }, code);
  assert.equal(sheets.length, 2);
  for (const s of sheets) {
    assert.deepEqual([s.code.x + code.minX, s.code.y + code.minY], [0, 0]);
    assert.equal(s.placed[0].y + box.minY, 3.5 + 6); // altura do código + espaço
  }
  // código em preto puro (só K), fora do Branco e do Verniz
  const layers = [{ key: 'white', cs: 'CSWhite', spot: 'W' }, { key: 'varnish', cs: 'CSVarnish', spot: 'V' }];
  const c = sheetContent(sheets[0], layers, 100, 'GS0');
  assert.match(c, /^q\n0 0 0 1 k\n[^Q]*f\nQ\nq\n\/GS0 gs\n\/CSWhite/);
  assert.equal(c.match(/ k\n/g).length, 1, 'no other CMYK ink');
  const fills = name => c.split(`/${name} cs 1 scn\n`)[1].split('Q\n')[0].split('f\n').length - 1;
  assert.equal(fills('CSWhite'), sheets[0].placed.length);
  assert.equal(fills('CSVarnish'), sheets[0].placed.length);
  assert.doesNotMatch(sheetContent({ ...sheets[0], code: null }, layers, 100, 'GS0'), / k\n/, 'no code, no black');
});

import { stackSheets, letterCmyk } from '../src/lib/name-labels.mjs';

test('custom letter color goes into the CMYK layer', () => {
  const o = { letter: 'color', cmyk: [0, 100, 100, 0], whiteLayer: true, varnishLayer: false, whiteSpot: 'W' };
  assert.deepEqual(letterCmyk(o), [0, 1, 1, 0]);
  const layers = pdfLayers(o);
  assert.equal(layers[0].label, 'CMYK 0/100/100/0');
  const c = sheetContent({ placed: [{ x: 0, y: 0, box: { d: 'M0 0Z' } }] }, layers, 100, 'GS0');
  assert.match(c, /^q\n0 1 1 0 k\n/);
});

test('stacks sheets of several orders one below the other', () => {
  const s = h => ({ w: 290, h, placed: [] });
  const pages = stackSheets([s(40), s(30), s(50)], { gap: 6, maxPageH: 100 });
  assert.deepEqual(pages.map(p => p.items.map(i => i.oy)), [[0, 46], [0]]);
  assert.deepEqual(pages.map(p => p.h), [76, 50]);
});

test('3-line mode: "Cima - Nome - Baixo", defaults fill the missing lines', () => {
  const o = { lines: 3, defaultTop: 'Casamento', defaultRole: 'Madrinha' };
  assert.deepEqual(parseEntries('Padrinhos - Ana Paula - 12.11.2026\nJoão - Pajem\nMaria', o), [
    { top: 'PADRINHOS', name: 'Ana Paula', role: '12.11.2026' },
    { top: 'CASAMENTO', name: 'João', role: 'PAJEM' },
    { top: 'CASAMENTO', name: 'Maria', role: 'MADRINHA' },
  ]);
  // com 2 linhas nada muda: a primeira parte é o nome
  assert.deepEqual(parseEntries('Ana - Madrinha - x'), [{ name: 'Ana', role: 'MADRINHA X' }]);
});

import { optimizeLabels, rotateBox } from '../src/lib/name-labels.mjs';

test('optimizeLabels reorders and stands names up only when that saves material', () => {
  const box = (w, h, tag) => ({ d: 'M0 0Z', minX: 0, maxX: w, minY: -h, maxY: 0, tag });
  const opts = { sheetW: 100, gap: 5, margin: 0, maxSheetH: 0, centerGap: 0 };
  const total = order => packLabels(order, opts).reduce((sum, s) => sum + s.contentH, 0);
  // Wide + narrow alternated: the list order wastes the end of every row.
  const list = [box(60, 10, 'a'), box(60, 10, 'b'), box(35, 10, 'c'), box(35, 10, 'd')];
  const best = optimizeLabels(list, opts);
  assert.equal(total(list), 10 + 5 + 10 + 5 + 10);
  assert.equal(total(best), 10 + 5 + 10, 'each wide label shares its row with a narrow one');
  assert.equal(best.filter(b => b.rot).length, 0);
  assert.deepEqual(best.map(b => b.tag).sort(), ['a', 'b', 'c', 'd'], 'every label is still there');
  // Standing up pays off: 3 labels of 90 × 20 lying use 3 rows (70 mm); standing they share one row of 90 mm...
  const tall = [box(90, 20), box(90, 20), box(90, 20), box(90, 20), box(90, 20), box(90, 20), box(90, 20), box(90, 20)];
  const stood = optimizeLabels(tall, opts);
  assert.ok(total(stood) < total(tall), 'eight wide labels fit in fewer mm when four stand per row');
  assert.ok(stood.some(b => b.rot));
  // A label wider than the sheet stands up when it fits that way.
  const [only] = optimizeLabels([box(140, 20)], opts);
  assert.equal(only.rot, true); assert.equal(only.maxX - only.minX, 20);
  // Already optimal: the list comes back untouched (same order, nothing rotated).
  const fine = [box(40, 10), box(40, 10)];
  assert.equal(optimizeLabels(fine, opts), fine);
  // A sheet height limit is respected: a 140 mm label cannot stand on a 100 mm sheet.
  assert.equal(optimizeLabels([box(140, 20), box(30, 10)], { ...opts, maxSheetH: 100 }).some(b => b.rot), false);
  assert.equal(rotateBox(box(90, 20)).maxY - rotateBox(box(90, 20)).minY, 90);
});

test('center cut strip: no label crosses the 3 mm in the middle of the 290 mm width', () => {
  const box = { minX: -30, maxX: 30, minY: -9, maxY: 9 }; // 60 x 18 mm
  const sheets = packLabels(Array(9).fill(box), { sheetW: 290, margin: 0, gap: 6, centerGap: 3 });
  const [sheet] = sheets;
  const cutA = (290 - 3) / 2, cutB = cutA + 3;
  for (const p of sheet.placed) {
    const left = p.x + box.minX, right = p.x + box.maxX;
    assert.ok(right <= cutA + 1e-6 || left >= cutB - 1e-6, `label at ${left}-${right} crosses the cut strip`);
  }
  // 2 per half (60+6+60 = 126 <= 143.5), so 4 per row; each half's block is centered in it
  // ((143.5 - 126) / 2 = 8.75 mm on both sides).
  assert.deepEqual(sheet.placed.slice(0, 4).map(p => +(p.x + box.minX).toFixed(2)), [8.75, 74.75, 155.25, 221.25]);
  assert.equal(sheet.cutX, 145);
  // Default is 3 mm.
  const [def] = packLabels([box, box, box], { sheetW: 290, margin: 0, gap: 6 });
  assert.equal(def.cutX, 145);
  // A label wider than half the sheet takes the whole row alone.
  const wide = { minX: 0, maxX: 200, minY: -9, maxY: 9 };
  const [w] = packLabels([box, wide, box], { sheetW: 290, margin: 0, gap: 6, centerGap: 3 });
  assert.deepEqual(w.placed.map(p => p.y), [9, 9 + 18 + 6, 9 + 2 * (18 + 6)]);
});

test('optimizeLabels fills each half of the sheet when there is a center cut', () => {
  const box = (w, h) => ({ d: 'M0 0Z', minX: 0, maxX: w, minY: -h, maxY: 0 });
  const opts = { sheetW: 290, gap: 6, margin: 0, maxSheetH: 0, centerGap: 3 };
  const order = optimizeLabels([box(70, 10), box(70, 10), box(60, 10), box(60, 10)], opts);
  const [sheet] = packLabels(order, opts);
  for (const p of sheet.placed) assert.ok(p.x + p.box.maxX - p.box.minX <= 143.5 + 1e-6 || p.x >= 146.5 - 1e-6);
});


test('cabeçalho: retângulo de Branco por baixo do código e do código de barras, só na camada Branco', async () => {
  const { sheetContent, pdfLayers, headerWhite } = await import('../src/lib/name-labels.mjs');
  const sheet = { w: 290, h: 50, placed: [], code: { x: 0, y: 0, box: { d: 'M0 0L1 0L1 1Z', bars: [], white: [{ x: 90, y: 0.5, w: 50, h: 6 }, { x: 140, y: 0.5, w: 70, h: 7 }] } } };
  const layers = pdfLayers({ letter: 'black', whiteLayer: true, varnishLayer: true, whiteSpot: 'W', varnishSpot: 'V' });
  const c = sheetContent(sheet, layers, 100, 'GS0');
  const white = c.slice(c.indexOf('/CSWhite'), c.indexOf('/CSVarnish'));
  const varnish = c.slice(c.indexOf('/CSVarnish'));
  assert.equal((white.match(/ re\nf/g) || []).length, 2);
  assert.equal((varnish.match(/ re\nf/g) || []).length, 0);
  assert.equal(headerWhite({ code: null }, 0, 100), '');
  // posição em pt: x = 90 mm, base = 100 - (0.5 + 6) mm
  assert.match(headerWhite(sheet, 0, 100), /^255\.118 81\.575 141\.732 17\.008 re/);
});
