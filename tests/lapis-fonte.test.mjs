import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPencilLabel } from '../src/lib/name-labels.mjs';
import { gruposDoPedido, nomesReduzidos, soIniciais } from '../src/lib/lapis-otimizador.mjs';
import { DEFAULT_OPTS } from '../src/lib/name-labels.mjs';

// Fonte fictícia: cada caractere é um retângulo de 0,5 × 0,7 do corpo, sem espaço entre eles.
const path = (k, x = 0, y = 0) => ({ commands: [1], scale: a => path(a, x, y), translate: (a, b) => path(k, x + a, y + b), toSVG: () => `M${x} ${y}L${x + 500 * k} ${y}L${x + 500 * k} ${y - 700 * k}Z` });
const font = { unitsPerEm: 1000, layout: t => ({ glyphs: [...t].map((c, i) => ({ id: i + 1, bbox: { minX: 0, maxX: 500, minY: 0, maxY: 700 }, path: path(1) })), positions: [...t].map(() => ({ xOffset: 0, yOffset: 0, xAdvance: 500 })) }) };
const larg = b => b.maxX - b.minX;
const o = (x = {}) => ({ ...DEFAULT_OPTS, nameSize: 22, maxWidth: 50, umaLinha: true, gap: 1, orderGap: 6, autoRotate: true, ...x });

test('uma linha: nome comprido não quebra e a letra diminui só o necessário', () => {
  const b = buildPencilLabel('Maximiliano Augusto', font, o()); // 19 letras × 3,88 mm = 73,7 mm
  assert.deepEqual(b.lines, ['Maximiliano Augusto']);
  assert.ok(larg(b) <= 50 && larg(b) > 49.5, `${larg(b)} mm`);
  assert.equal(b.size, 14.9);
  assert.equal(buildPencilLabel('Ana', font, o()).size, 22);
});

test('uma linha: grafia, hífen, acentos e caixa ficam como vieram', () => {
  for (const n of ['Anna-Clara', 'Maria - Clara', 'JOÃO', 'D’Ávila ç']) assert.deepEqual(buildPencilLabel(n, font, o()).lines, [n]);
  assert.deepEqual(buildPencilLabel('ágata', font, o({ upper: true })).lines, ['ÁGATA']);
});

test('pedido antigo, sem a regra, continua quebrando em 2 linhas', () => {
  assert.deepEqual(buildPencilLabel('Maximiliano Augusto', font, o({ umaLinha: undefined })).lines, ['Maximiliano', 'Augusto']);
});

test('avisos: abaixo do limite pede revisão; o limite é configurável', () => {
  const g = x => [gruposDoPedido([{ name: 'Maximiliano Augusto', qty: 10 }, { name: 'Bernardo Silva', qty: 5, color: 'preta' }, { name: 'Bernardo Silva', qty: 5, color: 'rosa' }, { name: 'Ana', qty: 5 }], font, o(x)), o(x)];
  assert.deepEqual(nomesReduzidos(...g()).map(r => [r.nome, r.pt, r.revisar]), [['Maximiliano Augusto', 14.9, true], ['Bernardo Silva', 20.2, false]]);
  assert.ok(nomesReduzidos(...g({ avisoPt: 14 })).every(r => !r.revisar));
  const [r] = nomesReduzidos(gruposDoPedido([{ name: 'A'.repeat(60), qty: 1 }], font, o()), o());
  assert.ok(r.naoCabe && r.revisar && r.pt === 8);
});

test('pedido antigo com letra reduzida para economizar continua igual', () => {
  const [g] = gruposDoPedido([{ name: 'Joana Lima', qty: 75 }], font, o({ ptNomes: { 'Joana Lima': 19.9 } }));
  assert.equal(g.box.size, 19.9);
});

test('só a primeira letra maiúscula, sem estragar grafia própria, siglas e numerais', () => {
  const casos = { 'MARIA DA SILVA': 'Maria da Silva', 'maria clara': 'Maria Clara', 'JOÃO': 'João', 'ágata conceição': 'Ágata Conceição', 'Ana JP': 'Ana JP', McLaren: 'McLaren', "D'ÁVILA": "D'Ávila", 'ANNA-CLARA': 'Anna-Clara', 'PEDRO II': 'Pedro II', 'ANA E': 'Ana E', '2º ANO B': '2º Ano B', 'LÍVIA ⭐': 'Lívia ⭐', Theo: 'Theo' };
  for (const [a, b] of Object.entries(casos)) assert.equal(soIniciais(a), b);
  const linha = x => gruposDoPedido([{ name: 'MARIA DA SILVA', qty: 1 }], font, o(x), !!x.up)[0].box.lines[0];
  assert.equal(linha({ nameFont: 'cookie', iniciais: true }), 'Maria da Silva');
  assert.equal(linha({ nameFont: 'cookie' }), 'MARIA DA SILVA'); // pedido antigo
  assert.equal(linha({ nameFont: 'arialbd', iniciais: true }), 'MARIA DA SILVA');
  assert.equal(linha({ nameFont: 'cookie', iniciais: true, up: true }), 'MARIA DA SILVA');
});
