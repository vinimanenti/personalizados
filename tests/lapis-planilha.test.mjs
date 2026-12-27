import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { compararComFila, conferirPlanilha, importarParaFila, lerCodigo, lerCor, lerNome, lerTexto, lerXlsx, limparRegistro, mapearColunas } from '../src/lib/lapis-planilha.mjs';

// Códigos, nomes e SKUs fictícios.
const SKUS = { 'LAPIS-150': { qtd: 150 }, 'LAPIS-300': { qtd: 300 }, 'ESCOLAR-1': { outro: true } };
const ler = (texto, cfg = {}) => { const [cab, ...linhas] = lerTexto(texto); return conferirPlanilha(linhas, mapearColunas(cab.cols), { skus: SKUS, ...cfg }); };
const nomes = p => p.itens.flatMap(i => i.nomes.map(n => [n.name, n.qty, n.color]));
const tipos = p => p.motivos.map(m => m.tipo);
const OPTS = { nameFont: 'cookie', gap: 1, orderGap: 6, letter: 'black', store: 'Loja A', orderCode: 'RASCUNHO', ptNomes: { x: 1 } };

test('lê TSV do Google Sheets, CSV com ; ou , e mantém o número da linha', () => {
  assert.deepEqual(lerTexto('ID\tNome\r\nP1\tJoão "Juca" Silva\r\n\r\nP2\t"Ana\nBia"\r\nP3\tCaio\r\n'), [
    { linha: 1, cols: ['ID', 'Nome'] }, { linha: 2, cols: ['P1', 'João "Juca" Silva'] }, { linha: 4, cols: ['P2', 'Ana\nBia'] }, { linha: 6, cols: ['P3', 'Caio'] }]);
  assert.deepEqual(lerTexto('\uFEFFID;Nome\n"P;1";"a ""b"""').at(-1).cols, ['P;1', 'a "b"']);
  assert.deepEqual(lerTexto('ID,Nome\nP1,Ana').at(-1).cols, ['P1', 'Ana']);
  assert.deepEqual(lerTexto('ID\tNome\nP1\t"Ana').at(-1).cols, ['P1', '"Ana']); // aspas soltas não engolem a planilha
});

test('lê XLSX: textos comuns, células puladas, números e aba oculta', async () => {
  const z = new JSZip();
  z.file('xl/workbook.xml', '<workbook><sheets><sheet name="Velha" sheetId="1" state="hidden" r:id="r1"/><sheet name="Lápis &amp; cia" sheetId="2" r:id="r2"/></sheets></workbook>');
  z.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Target="worksheets/sheet2.xml" Id="r2"/></Relationships>');
  z.file('xl/sharedStrings.xml', '<sst><si><t>ID</t></si><si><r><t>João </t></r><r><t xml:space="preserve">&amp; Ana</t></r></si><si/></sst>');
  z.file('xl/worksheets/sheet2.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Nome</t></is></c></row><row r="2"/><row r="3"><c r="A3"><v>2.61201E+11</v></c><c r="B3" s="1"/><c r="C3" t="s"><v>1</v></c></row></sheetData></worksheet>');
  assert.deepEqual(await lerXlsx(await z.generateAsync({ type: 'uint8array' }), JSZip), [{ nome: 'Lápis & cia', linhas: [{ linha: 1, cols: ['ID', '', 'Nome'] }, { linha: 3, cols: ['261201000000', '', 'João & Ana'] }] }]);
  await assert.rejects(lerXlsx(new Uint8Array([1, 2, 3]), JSZip), /XLSX válido/);
});

test('reconhece as colunas da planilha', () => {
  assert.deepEqual(mapearColunas(['ID', 'SKU', 'Nome_1', 'Nome_2', 'Nome 3', 'Qtde', 'Cor', 'Observação', 'Leva junto', 'Estranha']), { codigo: 0, sku: 1, nome1: 2, nome2: 3, nome3: 4, qtd: 5, cor: 6, obs: 7, leva: 8 });
  assert.deepEqual(mapearColunas(['Código do pedido', 'Nome', 'Mais produtos no pedido', 'Nome']), { codigo: 0, nome1: 1, leva: 2 });
});

test('nome, código e cor', () => {
  assert.deepEqual(['Ana x75', '75x Ana', 'Ana (75)', 'Ana: 75', 'Ana - 75'].map(t => lerNome(t)), Array(5).fill({ name: 'Ana', qty: 75 }));
  assert.deepEqual(lerNome('Anna-Clara  D’Ávila'), { name: 'Anna-Clara D’Ávila', qty: null });
  assert.equal(lerNome('Sala 10').duvida, true);
  assert.deepEqual(lerCodigo('261201P0R_2-2'), { base: '261201P0R', comp: '2-2', nota: '' });
  assert.deepEqual(lerCodigo('261201P0R_ já tem 1 impressa'), { base: '261201P0R', comp: '', nota: 'já tem 1 impressa' });
  assert.equal(lerCodigo('já impresso'), null);
  assert.deepEqual([lerCor('Preto'), lerCor('DTF UV BRANCO'), lerCor(''), lerCor('Azul')], ['preta', 'branca', '', null]);
});

test('kits: 150, 300, 75/75, 50/50/50 e 100/50 entre cores fecham exatamente', () => {
  const ps = ler(['ID\tSKU\tNome_1\tNome_2\tNome_3\tCor', 'A1\tlapis-150\tAna\t\t\t', 'A2\tLAPIS-300\tBia\t\t\tBranco', 'A3\tLAPIS-150\tCaio x75\tDudu x75\t\tPreto',
    'A4\tLAPIS-150\tEva x50\tFabi x50\tGil x50\t', 'A5\tLAPIS-150\tHugo\t\t\tpreta 100 / branca 50', 'A6\tLAPIS-150\tIvo\t\t\tmetade preta metade branca', 'A7\tLAPIS-150\tJu x100\tLia\t\t'].join('\n'));
  assert.deepEqual(ps.map(p => p.estado), Array(7).fill('pronto'));
  assert.deepEqual(ps.map(nomes), [[['Ana', 150, '']], [['Bia', 300, 'branca']], [['Caio', 75, 'preta'], ['Dudu', 75, 'preta']], [['Eva', 50, ''], ['Fabi', 50, ''], ['Gil', 50, '']],
    [['Hugo', 100, 'preta'], ['Hugo', 50, 'branca']], [['Ivo', 75, 'preta'], ['Ivo', 75, 'branca']], [['Ju', 100, ''], ['Lia', 50, '']]]);
});

test('não inventa divisão: vai para revisão, até o operador autorizar', () => {
  const t = 'ID\tSKU\tNome_1\tNome_2\tCor\nA1\tLAPIS-150\tAna\tBia\t\nA2\tLAPIS-150\tCaio\t\tpreto e branco';
  assert.deepEqual(ler(t).map(p => [p.estado, tipos(p)]), [['revisao', ['divisao']], ['revisao', ['divisao']]]);
  assert.deepEqual(ler(t, { dividirIgual: true }).map(nomes), [[['Ana', 75, ''], ['Bia', 75, '']], [['Caio', 75, 'preta'], ['Caio', 75, 'branca']]]);
});

test('sufixos _1 e _2 ficam no mesmo pedido; o operador diz se são kits ou partes', () => {
  const t = 'ID\tSKU\tNome\nA1_1\tLAPIS-150\tAna\nB1\tLAPIS-150\tZé\nA1_2\tLAPIS-150\tBia';
  const [a, b] = ler(t);
  assert.deepEqual([a.base, a.linhas, a.estado, b.estado], ['A1', [2, 4], 'revisao', 'pronto']);
  assert.deepEqual(nomes(ler(t, { variasLinhas: 'partes' })[0]), [['Ana', 75, ''], ['Bia', 75, '']]);
  assert.deepEqual(nomes(ler(t, { variasLinhas: 'kit' })[0]), [['Ana', 150, ''], ['Bia', 150, '']]);
  const comQtd = 'ID\tSKU\tNome\tQtd\nA1_1\tLAPIS-150\tAna\t100\nA1_2\tLAPIS-150\tBia\t50';
  assert.deepEqual([ler(comQtd)[0].estado, nomes(ler(comQtd)[0])], ['pronto', [['Ana', 100, ''], ['Bia', 50, '']]]);
});

test('validação aponta motivo e linha: sem nome, SKU, quantidade, número no nome, cor e código', () => {
  const ps = ler(['ID\tSKU\tNome\tQtd\tCor', 'A1\tLAPIS-150\tNão encontrado\t\t', 'A2\tNOVO-9\tAna\t\t', 'A3\t\tAna\t\t', 'A4\tLAPIS-150\tAna\t140\t', 'A5\tLAPIS-150\tSala 10\t\t', 'A6\tLAPIS-150\tAna\t\troxo', '???\tLAPIS-150\tAna\t\t', 'A8\tLAPIS-150\tAna\tdez\t'].join('\n'));
  assert.deepEqual(ps.map(p => [p.estado, tipos(p)[0], p.motivos[0].linha]), [['nome', 'nome', 2], ['revisao', 'sku', 3], ['revisao', 'sku', 4], ['revisao', 'quantidade', 5], ['revisao', 'quantidade', 6], ['revisao', 'cor', 7], ['revisao', 'codigo', 8], ['revisao', 'quantidade', 9]]);
  assert.match(ps[3].motivos[0].texto, /soma 140.*150/);
});

test('quantidade em unidades do SKU e quantidade padrão sem coluna de SKU', () => {
  assert.deepEqual(nomes(ler('ID\tSKU\tNome\tQtd\nA1\tLAPIS-150\tAna\t2', { qtdEm: 'unidades' })[0]), [['Ana', 300, '']]);
  assert.equal(ler('ID\tNome\nA1\tAna')[0].estado, 'revisao');
  assert.deepEqual(nomes(ler('ID\tNome\nA1\tAna', { qtdPadrao: 150 })[0]), [['Ana', 150, '']]);
});

test('dois SKUs no mesmo pedido não são duplicata; linha repetida é ignorada; conflito vai para revisão', () => {
  const [a] = ler('ID\tSKU\tNome\nA1\tLAPIS-150\tAna\nA1\tLAPIS-300\tAna\nA1\tLAPIS-150\tAna');
  assert.deepEqual([a.estado, a.itens.map(i => [i.sku, i.qtd]), tipos(a)], ['pronto', [['LAPIS-150', 150], ['LAPIS-300', 300]], ['duplicada']]);
  const t = 'ID\tSKU\tNome\tQtd\nA1\tLAPIS-150\tAna\t150\nA1\tLAPIS-150\tBia\t150';
  assert.equal(ler(t)[0].estado, 'revisao');
  assert.equal(ler(t, { variasLinhas: 'kit', correcoes: { 3: { separado: true } } })[0].estado, 'pronto');
  const cores = ler('ID\tSKU\tNome\tQtd\tCor\nA1\tLAPIS-150\tAna\t75\tPreto\nA1\tLAPIS-150\tAna\t75\tBranco')[0];
  assert.deepEqual([cores.estado, nomes(cores)], ['pronto', [['Ana', 75, 'preta'], ['Ana', 75, 'branca']]]);
});

test('outro produto não vira etiqueta, só avisa que vai junto', () => {
  const [a, b] = ler('ID\tSKU\tNome\tLeva junto\nA1\tLAPIS-150\tAna\tNão\nA1\tESCOLAR-1\tAna\t\nB1\tESCOLAR-1\tBia\t');
  assert.deepEqual([a.estado, a.itens.length, a.leva, b.estado], ['pronto', 1, ['ESCOLAR-1'], 'fora']);
});

test('correção do operador: nomes e quantidades digitados e quantidade conferida', () => {
  const t = 'ID\tSKU\tNome\nA1\tLAPIS-150\t\nA2\tLAPIS-150\tAna x140';
  const ps = ler(t, { correcoes: { 2: { nomes: [{ name: 'Ana', qty: 100, color: 'preta' }, { name: 'Bia', qty: 50 }] }, 3: { conferida: true } } });
  assert.deepEqual(ps.map(p => p.estado), ['pronto', 'pronto']);
  assert.deepEqual(nomes(ps[0]), [['Ana', 100, 'preta'], ['Bia', 50, '']]);
});

const rodar = (texto, fila, reg, cfg, forcar = false) => {
  const ps = compararComFila(ler(texto, cfg), reg, fila);
  return { ps, ...importarParaFila(fila, reg, ps.filter(p => p.auto || (forcar && !p.tudoIgual)), OPTS, '2026-12-27', 1000 + fila.length * 100) };
};
const T = 'ID\tSKU\tNome\tQtd\tFonte\nA1_1\tLAPIS-150\tAna\t75\t\nB1\tLAPIS-150\tZé\t\tletra de forma\nA1_2\tLAPIS-150\tBia\t75\t\nC1\tNOVO\tEva\t\t';

test('importa agrupado por pedido; repetir o arquivo não cria cópias nem mexe no resto', () => {
  const manual = { id: 1, kind: 'dtf', names: [{ name: 'Manual', qty: 5, color: '' }], opts: { ...OPTS, orderCode: 'M1' }, count: 5 };
  const a = rodar(T, [manual], {});
  assert.deepEqual(a.fila.map(j => [j.opts.orderCode, j.count, j.opts.nameFont, j.opts.gap, j.opts.maiusculas]), [['M1', 5, 'cookie', 1, undefined], ['A1', 150, 'cookie', 1, false], ['B1', 150, 'arialbd', 2, false]]);
  assert.equal(a.fila[0], manual);
  assert.equal(a.fila[1].opts.ptNomes, undefined);
  const b = rodar(T, a.fila, a.registro);
  assert.deepEqual(b.fila, a.fila);
  assert.deepEqual(b.ps.map(p => p.tudoIgual), [true, true, false]);
});

test('corrigir uma linha e reimportar troca só aquele item; item novo entra no pedido certo', () => {
  const a = rodar(T, [], {});
  a.fila[0].opts.rotaSobra = true;
  const b = rodar(T.replace('Bia', 'Beatriz').replace('NOVO\tEva', 'LAPIS-150\tEva') + '\nA1\tLAPIS-300\tIvo\t300\t', a.fila, a.registro);
  assert.deepEqual(b.fila.map(j => [j.opts.orderCode, j.names.map(n => n.name + n.qty).join()]), [['A1', 'Ana75,Beatriz75,Ivo300'], ['B1', 'Zé150'], ['C1', 'Eva150']]);
  assert.equal(b.fila[0].id, a.fila[0].id);
  assert.equal(b.fila[0].opts.rotaSobra, true);
  assert.equal(b.fila[1], a.fila[1].id === b.fila[1].id ? b.fila[1] : null);
});

test('pedido que já saiu da fila não volta sozinho, só se o operador marcar', () => {
  const a = rodar(T, [], {});
  const b = rodar(T, [], a.registro);
  assert.equal(b.fila.length, 0);
  assert.match(b.ps[0].aviso, /27\/12\/2026.*não está mais na fila/);
  assert.equal(rodar(T, [], a.registro, {}, true).fila.length, 2);
});

test('pedido feito ou editado à mão na fila não é trocado sem confirmação', () => {
  const a = rodar(T, [], {});
  a.fila[0].imp.manual = true;
  const b = rodar(T.replace('Bia', 'Beatriz'), a.fila, a.registro);
  assert.deepEqual(b.fila, a.fila);
  assert.match(b.ps[0].aviso, /à mão/);
});

test('linha corrigida na prévia e importada não aparece como alterada ao repetir o arquivo', () => {
  const t = 'ID\tSKU\tNome\nA1\tLAPIS-150\t', cfg = { correcoes: { 2: { nomes: [{ name: 'Ana', qty: 150 }] } } };
  const a = rodar(t, [], {}, cfg);
  assert.equal(a.fila.length, 1);
  assert.deepEqual(compararComFila(ler(t), a.registro, a.fila)[0].itens.map(i => i.acao), ['igual']);
  assert.equal(compararComFila(ler(t, { correcoes: { 2: { nomes: [{ name: 'Bia', qty: 150 }] } } }), a.registro, a.fila)[0].itens[0].acao, 'alterado');
});

test('registro antigo é esquecido', () => {
  assert.deepEqual(limparRegistro({ a: { h: '1', d: '2026-01-01' }, b: { h: '2', d: '2026-12-01' } }, '2026-12-27'), { b: { h: '2', d: '2026-12-01' } });
});

const H = 'ID\tSKU\tNome\tQtd\tCor\n', BRANCO = 'A1\tLAPIS-150\tAna\t75\tBranco', PRETO = 'A1\tLAPIS-150\tAna\t75\tPreto';
const cores = f => f.flatMap(j => j.names.map(n => n.color)).sort();
const SEM_SKU = { skus: { 'LAPIS-150': { qtd: 75 } }, variasLinhas: 'kit' };

test('a outra cor do mesmo pedido chega depois: não duplica a que já veio', () => {
  for (const [antes, depois] of [[BRANCO, `${PRETO}\n${BRANCO}`], [PRETO, `${BRANCO}\n${PRETO}`]]) {
    const a = rodar(H + antes, [], {}, SEM_SKU), b = rodar(H + depois, a.fila, a.registro, SEM_SKU);
    assert.deepEqual(cores(b.fila), ['branca', 'preta']);
    assert.deepEqual(rodar(H + depois, b.fila, b.registro, SEM_SKU).fila, b.fila);
  }
});

test('reimportar só uma das cores não cria cópia; mudar a cor de uma linha troca o item', () => {
  const a = rodar(`${H}${BRANCO}\n${PRETO}`, [], {}, SEM_SKU);
  assert.deepEqual(rodar(H + PRETO, a.fila, a.registro, SEM_SKU).fila, a.fila);
  const u = rodar(H + BRANCO, [], {}, SEM_SKU);
  assert.deepEqual(cores(rodar(H + BRANCO.replace('Branco', 'Rosa'), u.fila, u.registro, SEM_SKU).fila), ['rosa']);
});

test('aspas soltas em uma linha não engolem as seguintes', () => {
  assert.deepEqual(lerTexto('ID\tNome\nP1\t"Ana\nP2\t"Bia"\nP3\tCaio').map(l => l.cols), [['ID', 'Nome'], ['P1', '"Ana'], ['P2', 'Bia'], ['P3', 'Caio']]);
});

test('código que o Excel transformou em notação científica vai para revisão', () => {
  assert.equal(lerCodigo('2,61201E+11'), null);
  assert.equal(lerCodigo('2.6E+11'), null);
});

test('fonte desconhecida pode ser corrigida na prévia', () => {
  const t = 'ID\tSKU\tNome\tFonte\nA1\tLAPIS-150\tAna\tgótica';
  assert.equal(ler(t)[0].estado, 'revisao');
  const [p] = ler(t, { correcoes: { 2: { fonte: 'arialbd', nomes: [{ name: 'Ana', qty: 150 }] } } });
  assert.deepEqual([p.estado, p.itens[0].fonte], ['pronto', 'arialbd']);
});
