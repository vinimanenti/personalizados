import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRequire } from 'node:module';
import vm from 'node:vm';

// Render the real React component with a restored draft. No production
// credentials, browser session, remote API or customer records are used.
const compiled = await build({ entryPoints: ['src/components/LapisImport.jsx'], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'], loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' }, logLevel: 'silent' });

function render(draft, store = {}) {
  const module = { exports: {} };
  const local = { ss_session: JSON.stringify({ user: 'test-only', ts: 1 }), ...store };
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url), console, URL, setTimeout, clearTimeout,
    localStorage: { getItem: key => local[key] ?? null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => draft ? JSON.stringify({ version: 1, ts: Date.now(), draft }) : null, setItem() {}, removeItem() {} },
  });
  return renderToStaticMarkup(React.createElement(module.exports.default));
}

test('300 restored orders render counters and only fifty compact rows, all collapsed', () => {
  const collected = Array.from({ length: 300 }, (_, i) => ({ id: `ORDER${i}`, status: 'collected', text: '' }));
  const results = Object.fromEntries(collected.slice(0, 20).map(order => [order.id, { id: order.id, names: [{ name: 'Ana Exemplo', quantity: null, evidence: '' }], status: 'found', reason: '' }]));
  const draft = { codes: collected.map(order => order.id).join('\n'), raw: '', collected, results, selected: {}, reviewed: {}, shipDates: { ORDER0: '02/12/2026' }, extractionErrors: {} };
  const markup = render(draft);
  assert.equal((markup.match(/<li class="lapis-row /g) || []).length, 50);
  assert.equal((markup.match(/lapis-row-body/g) || []).length, 0, 'rows start collapsed');
  assert.equal((markup.match(/>Conferi</g) || []).length, 20, 'orders with names can be approved from the row');
  assert.match(markup, /Todos<strong>300<\/strong>/);
  assert.match(markup, /Para conferir<strong>20<\/strong>/);
  assert.match(markup, /Sem nome<strong>280<\/strong>/);
  assert.doesNotMatch(markup, /Com dúvida<strong>/, 'empty tabs stay hidden');
  assert.match(markup, /1–50 de 300 pedidos/);
  assert.match(markup, /Códigos extraídos · 300/);
  assert.match(markup, /Copiar só os sem nome · 280/);
  assert.match(markup, /envio 02\/12\/2026/);
  assert.match(markup, />Zerar lista</);
});

test('no autopilot or Duoke controls remain', () => {
  const markup = render(null);
  assert.match(markup, /Extrair códigos dos PDFs/);
  assert.match(markup, /ID, Nome_1, Nome_2, Nome_3/);
  for (const gone of [/Piloto/, /Duoke/, /Coletar e extrair/, /Processar lista/, /Código de acesso/, /Fila de processamento/, /type="password"/])
    assert.doesNotMatch(markup, gone);
});

test('the Sem nome tab shows only orders without names', () => {
  const collected = ['A1', 'A2', 'A3'].map(id => ({ id, status: 'collected', text: '' }));
  const results = { A1: { id: 'A1', names: [{ name: 'Ana', quantity: null, evidence: '' }], status: 'found', reason: '' }, A2: { id: 'A2', names: [], status: 'not_found', reason: '' } };
  const markup = render({ codes: 'A1\nA2\nA3', raw: '', collected, results, selected: {}, reviewed: {}, shipDates: {}, extractionErrors: {} }, { ss_lapis_tab_v2: 'sem' });
  assert.equal((markup.match(/<li class="lapis-row /g) || []).length, 2);
  assert.match(markup, /aria-selected="true"[^>]*>Sem nome/);
  assert.match(markup, /O CSV não trouxe nome para este pedido/);
  assert.match(markup, /Importe o CSV com os nomes/);
});
