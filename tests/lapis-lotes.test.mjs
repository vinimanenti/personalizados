import test from 'node:test';
import assert from 'node:assert/strict';
import { dividirEmPdfs, nomeDaParte } from '../src/lib/lapis-lotes.mjs';
import { marcasDeFaixa } from '../src/lib/lapis-historico.mjs';

const job = (orderCode, ...alturas) => ({ id: `${orderCode}-${alturas}`, opts: { orderCode }, sheets: alturas.map(h => ({ w: 290, h })) });
const fila = (n, h) => Array.from({ length: n }, (_, i) => job(`T${1000 + i}`, h));
const ids = pdfs => pdfs.flatMap(p => p.jobs.map(j => j.id));

test('divide a fila em PDFs de até 10 m, na ordem e sem perder pedido', () => {
  const jobs = fila(120, 214), pdfs = dividirEmPdfs(jobs, { gap: 6, alvoM: 10 });
  assert.deepEqual(ids(pdfs), jobs.map(j => j.id));
  assert.equal(pdfs.length, 3);
  for (const p of pdfs) assert.ok(p.mm <= 10000 && p.paginas <= 2, `${p.mm}`);
  for (const p of pdfs.slice(0, -1)) assert.ok(p.mm > 9400, `${p.mm}`);
});
test('fila menor que o alvo e alvo 0 dão um PDF só', () => {
  assert.equal(dividirEmPdfs(fila(5, 200), { gap: 6 }).length, 1);
  assert.equal(dividirEmPdfs(fila(200, 200), { gap: 6, alvoM: 0 }).length, 1);
  assert.deepEqual(dividirEmPdfs([], { gap: 6 }), []);
});
test('faixas do mesmo pedido não se separam, mesmo longe na fila', () => {
  const jobs = [...fila(4, 2300), job('TESTE9_1', 300), ...fila(4, 2300).map((j, i) => ({ ...j, id: `x${i}`, opts: { orderCode: `U${i}` } })), job('TESTE9_2', 250)];
  const pdfs = dividirEmPdfs(jobs, { gap: 6, alvoM: 10 }), com = pdfs.filter(p => p.jobs.some(j => j.opts.orderCode.startsWith('TESTE9')));
  assert.equal(com.length, 1);
  assert.deepEqual(marcasDeFaixa(com[0].jobs).flat().filter(Boolean), ['1/2', '2/2']);
  assert.deepEqual(ids(pdfs).sort(), jobs.map(j => j.id).sort());
});
test('pedidos sem código não grudam e pedido maior que o alvo vai sozinho', () => {
  assert.equal(dividirEmPdfs([job('', 900), job('', 900)], { gap: 6, alvoM: 1 }).length, 2);
  const p = dividirEmPdfs([job('T1', 500), job('T2', 4000, 4000, 4000), job('T3', 500)], { gap: 6, alvoM: 10 });
  assert.deepEqual(p.map(x => x.jobs.length), [1, 1, 1]);
});
test('nome das partes', () => {
  assert.equal(nomeDaParte('lapis', 0, 1), 'lapis');
  assert.equal(nomeDaParte('lapis', 1, 3), 'lapis-2de3');
});

test('PDF leve desenha exatamente a mesma coisa, com arquivo muito menor', async () => {
  const { deflateSync } = await import('node:zlib');
  const { sheetContent, pdfLayers } = await import('../src/lib/name-labels.mjs');
  let d = 'M0 0'; for (let i = 0; i < 900; i++) d += (i % 60 ? '' : `Z\nM${i / 9} 0`) + `C${(i * 0.11).toFixed(4)} ${(Math.sin(i) * 3).toFixed(4)} ${(i * 0.13).toFixed(4)} ${(Math.cos(i) * 2).toFixed(4)} ${(i * 0.15).toFixed(4)} ${(Math.sin(i * 7) * 3).toFixed(4)}`;
  const placed = Array.from({ length: 150 }, (_, i) => ({ x: 3.3 + (i % 5) * 51.7, y: 9.1 + Math.floor(i / 5) * 7.77, box: { d: d + 'Z', ...(i > 100 ? { ink: { letter: 'white' } } : {}) } }));
  const layers = pdfLayers({ letter: 'black', whiteLayer: true, varnishLayer: true, whiteSpot: 'W', varnishSpot: 'V' });
  const args = [{ placed, w: 290, h: 260 }, layers, 14000, 'GS0', 1234.5, null, null];
  const a = sheetContent(...args), b = sheetContent(...args, true);
  // Interpreta os dois conteúdos e compara todos os pontos na página e a cor, etiqueta por etiqueta.
  const ler = (c, junta) => {
    const pilha = [], grupos = new Map(); let ox = 0, oy = 0, cor = '', fill = 0;
    const out = { push(o) { if (o[0] === 'f') { fill++; return; } const k = junta ? `${cor}|${ox}|${oy}` : fill; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(o); } };
    for (const l of c.split('\n')) {
      const t = l.split(' '), op = t.at(-1);
      if (op === 'q') pilha.push([ox, oy, cor]);
      else if (op === 'Q') [ox, oy, cor] = pilha.pop();
      else if (op === 'cm') { assert.deepEqual(t.slice(0, 4), ['1', '0', '0', '1']); ox += +t[4]; oy += +t[5]; }
      else if (op === 'k' || op === 'scn' || op === 'gs') cor += l;
      else if (l) out.push([op, cor, t.slice(0, -1).map((v, i) => +v + (i % 2 ? oy : ox))]);
    }
    assert.equal(pilha.length, 0);
    return [...grupos.values()].flat();
  };
  const x = ler(a, false), y = ler(b, true);
  assert.equal(x.length > 100000, true);
  assert.equal(x.length, y.length);
  let maior = 0;
  x.forEach((p, i) => { if (p[0] !== y[i][0] || p[1] !== y[i][1]) assert.fail(`operador ${i}`); p[2].forEach((v, k) => { maior = Math.max(maior, Math.abs(v - y[i][2][k])); }); });
  assert.ok(maior < 0.02, `diferença de ${maior} pt`);
  assert.ok(deflateSync(b).length * 20 < deflateSync(a).length);
});
