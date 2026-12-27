import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNamesCsv, quantitiesFromNote, toLabelFields } from '../shared/lapis.mjs';
import { fitLines, measureComEmoji } from '../src/lib/lapis-mesa.mjs';
import { splitEmoji } from '../src/lib/name-labels.mjs';

const H = 'ID,Nome_1,Nome_2,Nome_3,Observação\n';
const qtds = csv => parseNamesCsv(csv).map(o => toLabelFields(o).map(f => f.qty));

test('divisão escrita na observação vale quando fecha 150', () => {
  assert.deepEqual(qtds(H + 'T1,Ana Teste,Bia,Caio,"130 de Ana, 10 de Bia e 10 de Caio"'), [[130, 10, 10]]);
  assert.deepEqual(qtds(H + 'T1,Ana,Bia,Caio,"130, 10, 10"'), [[130, 10, 10]]);
  assert.deepEqual(qtds(H + 'T1,Ana,Bia,,100 Ana + 50 Bia'), [[100, 50]]);
  assert.deepEqual(qtds(H + 'T1,Ana,Bia,,"Ana - 50, Bia - 100"'), [[50, 100]]);
  assert.deepEqual(qtds(H + 'T1,João ❤️,Bia,,100 etiquetas de Joao e 50 de Bia (150 no total)'), [[100, 50]]);
});
test('observação que não fecha ou é ambígua continua dividindo igual', () => {
  for (const obs of ['75 de cada', '150 por nome', 'Kit 1 de 2', '100 de Ana', '100 de Ana e 60 de Bia', '10/12/2026', '100 e 50 e 0'])
    assert.deepEqual(qtds(`${H}T1,Ana,Bia,,${obs}`), [[75, 75]], obs);
  assert.equal(quantitiesFromNote('100 de Ana e 50 de Ana', ['Ana Lima', 'Ana Reis']), null);
  assert.deepEqual(quantitiesFromNote('100 de Ana Lima e 50 de Ana Reis', ['Ana Lima', 'Ana Reis']), [100, 50]);
});
test('quantidade em coluna ou junto do nome', () => {
  assert.deepEqual(qtds('ID,Nome1,Qtd1,Nome2,Qtd2,Nome3,Qtd3\nT1,Ana,130,Bia,10,Caio,10'), [[130, 10, 10]]);
  assert.deepEqual(parseNamesCsv(H + 'T1,Ana x130,10x Bia,Turma 2 x10,').map(o => o.names.map(n => [n.name, n.quantity])), [[['Ana', 130], ['Bia', 10], ['Turma 2', 10]]]);
  assert.deepEqual(parseNamesCsv(H + 'T1,Ana 2,Max,,')[0].names.map(n => [n.name, n.quantity]), [['Ana 2', null], ['Max', null]]);
  assert.throws(() => parseNamesCsv('ID,Nome,Qtd\nT1,Ana,muitas'), /T1: quantidade/);
});
test('partes _1 e _2 com 150 cada ficam em cartelas separadas', () => {
  assert.deepEqual(parseNamesCsv('ID,Nome,Qtd\nT1_1,Ana,150\nT1_2,Bia,150').map(o => o.id), ['T1_1', 'T1_2']);
  assert.deepEqual(parseNamesCsv('ID,Nome,Qtd\nT1_1,Ana,100\nT1_2,Bia,50').map(o => o.id), ['T1']);
});
test('emoji do CSV é mantido e entra na medida do nome', () => {
  assert.equal(parseNamesCsv(H + 'T1,Ana ❤️,,,')[0].names[0].name, 'Ana ❤️');
  const measure = t => ({ left: 0.1, right: 0.1 + t.length * 0.5, ascent: 0.7, descent: 0.2 });
  const m = measureComEmoji(measure, splitEmoji);
  assert.deepEqual(m('Ana'), measure('Ana'));
  const { size, items: [it] } = fitLines(['🦋 Ana ❤️'], m, 40, 12, 0.15, 7);
  assert.deepEqual(it.parts.map(p => p.emoji || p.text), ['🦋', 'Ana', '❤️']);
  const fim = it.parts.at(-1);
  assert.ok(it.x >= -1e-9 && it.x + (fim.x + fim.side) * size <= 40 + 1e-9);
  assert.ok(it.h <= 7 + 1e-9 && it.baseline - fim.top * size >= -1e-9);
  assert.ok(fitLines(['❤️'], m, 40, 12).items.length === 1);
});
