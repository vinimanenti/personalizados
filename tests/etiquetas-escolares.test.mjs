import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { acharVariante, arquivoFundo, arquivoPersonagem, filtrarTemas, idPersonagemPadrao, lerFacesCss, listarFontes, opcoesPersonagens } from '../src/lib/etiquetas-catalogo.mjs';
import { alinharElemento, aplicarAosDemais, aplicarCaixa, calcularLayout, configPadrao, configValida, copiar, copiarVisual, DADOS_VAZIOS, escalarElemento, linhasInfo, linhasNome, moverElemento, TAMANHOS } from '../src/lib/etiquetas-layout.mjs';
import { conferirFaca, lerFacaSvg, posicoesDoKit } from '../src/lib/etiquetas-faca.mjs';
import { gerarPdfLote, rgbFiltrado } from '../src/lib/etiquetas-pdf.mjs';
import { pintar } from '../src/lib/etiquetas-render.mjs';
import { criarKits, duplicarKit, kitsDoPedido, montarLotes, moverAntes, moverParaLote, nomeArquivo, relatorioCsv, resumoFila, trocar } from '../src/lib/etiquetas-fila.mjs';

const RAIZ = 'public/etiquetas-escolares/';
// As artes têm centenas de MB e podem não estar no computador que roda os testes.
const semRecursos = existsSync(`${RAIZ}catalogo.json`) ? false : 'recursos das etiquetas escolares ausentes';
const catalogo = semRecursos ? null : JSON.parse(readFileSync(`${RAIZ}catalogo.json`, 'utf8'));
const mapa = semRecursos ? null : JSON.parse(readFileSync(`${RAIZ}faca/mapa.json`, 'utf8'));
const svg = semRecursos ? '' : readFileSync(`${RAIZ}faca/faca.svg`, 'utf8');
const faca = semRecursos ? null : lerFacaSvg(svg);

// Fonte de mentira: cada letra ocupa 0,55 do tamanho.
const medir = (_, t) => ({ esquerda: 0, direita: [...t].length * 0.55, subida: 0.72, descida: 0.2 });
const tema = { id: 't', nome: 'Tema' };
const variante = { id: 't-unissex', categoria: 'unissex', fonte: { familia: 'Fredoka', peso: 600 }, personagemPadrao: 'b', fundoPadrao: '01',
  opcoesPersonagens: [{ id: 'a', arquivo: 'a.png' }, { id: 'b', arquivo: 'b.png' }], opcoesFundos: [{ id: '01', fundos: {} }, { id: '02', fundos: {} }] };
const config = () => configPadrao(tema, variante);
const dados = (nome, extra = {}) => ({ ...DADOS_VAZIOS, nome, ...extra });
const kit = (nome, codigo = '', n = 1) => criarKits({ pedido: { codigo, loja: 'TR Etiquetas', cliente: '', obs: '' }, dados: dados(nome), config: config(), descricao: { tema: 'Tema', personagem: 'B', fundo: '01' } }, n);

test('a faca é 1220 × 853,37302 mm e o mapa coincide com cada linha do SVG', { skip: semRecursos }, () => {
  assert.equal(faca.largura, 1220);
  assert.equal(faca.altura, 853.37302);
  assert.deepEqual(conferirFaca(mapa, faca), []);
  const total = [1, 2, 3, 4, 5, 6].flatMap(p => posicoesDoKit(mapa, p));
  assert.equal(total.length, 1200);
  assert.deepEqual(['60x40', '45x30', '30x11'].map(c => total.filter(e => e.chave === c).length), [108, 192, 900]);
  // Nenhuma etiqueta invade outra nem a coluna do vizinho.
  for (const p of [1, 2, 3, 4, 5, 6]) for (const e of posicoesDoKit(mapa, p)) {
    assert.ok(e.x > mapa.limitesVerticaisMm[p - 1] && e.x + e.largura < mapa.limitesVerticaisMm[p]);
  }
  for (let i = 0; i < total.length; i++) for (let j = i + 1; j < total.length; j++) {
    const a = total[i], b = total[j];
    const invade = Math.min(a.x + a.largura, b.x + b.largura) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.altura, b.y + b.altura) - Math.max(a.y, b.y) > 1e-6;
    if (invade) assert.fail(`${JSON.stringify(a)} invade ${JSON.stringify(b)}`);
  }
});

test('mapa alterado em 0,01 mm é recusado', { skip: semRecursos }, () => {
  const torto = copiar(mapa); torto.kits[2].cartelas[1].xMm[2] += 0.01;
  assert.match(conferirFaca(torto, faca).join(), /Kit 3/u);
  const registro = copiar(mapa); registro.registros[0].cx += 0.01;
  assert.match(conferirFaca(registro, faca).join(), /registro-1/u);
});

test('os três tamanhos mantêm 0,5 mm sem tinta nas quatro bordas em ambas as resoluções', async t => {
  // O canvas nativo vem com a dependência opcional do pdfjs-dist.
  const { createCanvas } = await import('@napi-rs/canvas').catch(e => {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    return {};
  });
  if (!createCanvas) return t.skip('canvas nativo indisponível');
  for (const { id, largura, altura } of Object.values(TAMANHOS)) for (const escala of [12, 24]) {
    const layout = { largura, altura };
    const cfg = { fundo: { tipo: 'cor', cor: '#000000', opacidade: 1 } };
    const canvas = pintar(createCanvas(1, 1), { layout, cfg }, escala);
    const { width: w, height: h } = canvas;
    assert.deepEqual([w, h], [largura * escala, altura * escala]);
    const pixels = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const cor = Math.min(x, y, w - 1 - x, h - 1 - y) < 0.5 * escala ? 255 : 0;
      if (pixels[i] !== cor || pixels[i + 1] !== cor || pixels[i + 2] !== cor || pixels[i + 3] !== 255)
        assert.fail(`${id} a ${escala} px/mm, pixel (${x}, ${y}) incorreto`);
    }
  }
});

test('o editor sinaliza texto e personagem que invadem a borda interna', () => {
  const cfg = config().tamanhos['30x11'];
  const ver = () => calcularLayout('30x11', cfg, dados('Ana'), { w: 600, h: 720 }, medir);
  const inicial = ver();
  cfg.personagem.x = inicial.personagem.w / 2 + 0.25;
  cfg.nome.dy = 0.25 - inicial.nome.caixa.y;
  const { avisos } = ver();
  assert.ok(avisos.some(a => a.codigo === 'personagem-corte'));
  assert.ok(avisos.some(a => a.codigo === 'Nome-corte' && a.grave));
});

test('o PDF mantém página, 1.200 etiquetas e quatro registros e usa só o magenta como CutContour', { skip: semRecursos }, async () => {
  const cores = [];
  const compor = async (k, id, escala) => {
    const w = Math.round(TAMANHOS[id].largura * escala), h = Math.round(TAMANHOS[id].altura * escala);
    cores.push([k.nome, id, w, h]);
    return { canvas: { width: w, height: h, getContext: () => ({ getImageData: () => ({ data: new Uint8Array(w * h * 4).fill(k.nome) }) }) } };
  };
  const kits = [1, 2, 3, 4, 5, 6].map(nome => ({ nome }));
  const gerar = tecnico => gerarPdfLote({ kits, mapa, faca, compor, chave: (k, id) => `${k.nome}${id}`, escala: 12, tecnico });
  const ler = async blob => {
    const bytes = Buffer.from(await blob.arrayBuffer()), bruto = bytes.toString('latin1');
    const m = /4 0 obj\n<< \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/u.exec(bruto), inicio = m.index + m[0].length;
    return { bruto, fluxo: inflateSync(bytes.subarray(inicio, inicio + Number(m[1]))).toString() };
  };
  const { blob, etiquetas, artes } = await gerar(false);
  assert.deepEqual([etiquetas, artes], [1200, 18]);
  assert.deepEqual(cores.slice(0, 3).map(c => c.slice(1)), [['60x40', 720, 480], ['45x30', 540, 360], ['30x11', 360, 135]]);
  const { bruto, fluxo } = await ler(blob);
  const caixa = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/u.exec(bruto).slice(1).map(v => Number(v) * 25.4 / 72);
  assert.ok(Math.abs(caixa[0] - 1220) < 1e-5 && Math.abs(caixa[1] - 853.37302) < 1e-5);
  assert.equal((bruto.match(/\/Type \/Page /gu) || []).length, 1);
  const usos = [...fluxo.matchAll(/q ([\d.]+) 0 0 -([\d.]+) ([\d.]+) ([\d.]+) cm \/A(\d+) Do Q/gu)].map(m => m.slice(1).map(Number));
  assert.equal(usos.length, 1200);
  const xs = new Set(), ys = new Set();
  for (const l of faca.linhas) for (const [x, y] of l.pontos) { xs.add(x.toFixed(5)); ys.add(y.toFixed(5)); }
  usos.forEach(([w, h, x, base, arte], i) => {
    for (const v of [x, x + w]) assert.ok(xs.has(v.toFixed(5)), `x ${v}`);
    for (const v of [base - h, base]) assert.ok(ys.has(v.toFixed(5)), `y ${v}`);
    // Cada coluna usa só as artes do seu cliente.
    assert.equal(Math.floor(arte / 3), Math.floor(i / 200));
    assert.ok(x > mapa.limitesVerticaisMm[Math.floor(i / 200)] && x < mapa.limitesVerticaisMm[Math.floor(i / 200) + 1]);
  });
  assert.equal((fluxo.match(/ c f$/gmu) || []).length, 4);
  for (const r of mapa.registros) assert.ok(fluxo.includes(`${Number((r.cx + 5).toFixed(5))} ${r.cy} m`), r.id);
  assert.match(bruto, /\/CS_CutContour \[\/Separation \/CutContour \/DeviceCMYK/u);
  assert.match(fluxo, /\/CS_CutContour CS 1 SCN/u);
  assert.doesNotMatch(fluxo, /\bRG\b/u, 'sem traços RGB na produção');
  const magenta = faca.linhas.filter(l => l.cor === '#EC2A90');
  assert.equal(magenta.length, 140);
  const caminhos = fluxo.split('\n').filter(l => / [sS]$/u.test(l));
  assert.deepEqual(caminhos, magenta.map(l => [
    l.espessura, 'w', ...l.pontos.flatMap(([x, y], i) => [x, y, i ? 'l' : 'm']), l.fechado ? 's' : 'S'
  ].join(' ')));
  const prova = await ler((await gerar(true)).blob);
  assert.doesNotMatch(prova.bruto, /CutContour/u);
  assert.equal((prova.fluxo.match(/ RG /gu) || []).length, faca.linhas.length);
});

test('posição vazia fica vazia', { skip: semRecursos }, async () => {
  const compor = async () => ({ canvas: { width: 1, height: 1, getContext: () => ({ getImageData: () => ({ data: new Uint8Array(4) }) }) } });
  const r = await gerarPdfLote({ kits: [{ n: 1 }, null, { n: 2 }], mapa, faca, compor, chave: (k, id) => k.n + id });
  assert.equal(r.etiquetas, 400);
});

test('filtro de linha do PNG é reversível', () => {
  const rgba = Uint8Array.from([10, 20, 30, 255, 5, 200, 31, 255]), f = rgbFiltrado(rgba, 2, 1);
  assert.deepEqual([...f], [1, 10, 20, 30, 251, 180, 1]);
});

test('catálogo: busca sem acento, variantes separadas e padrões existentes', { skip: semRecursos }, () => {
  assert.deepEqual(filtrarTemas(catalogo.temas, { busca: 'POKEMON' }).map(t => t.nome), ['Pokémon']);
  assert.ok(filtrarTemas(catalogo.temas, { categoria: 'unissex' }).every(t => t.variantes.some(v => v.categoria === 'unissex')));
  const { variante: meninas } = acharVariante(catalogo, 'bluey-meninas'), { variante: meninos } = acharVariante(catalogo, 'bluey-meninos');
  assert.ok(opcoesPersonagens(meninas).every(o => o.arquivo.includes('/meninas/')) && opcoesPersonagens(meninos).every(o => o.arquivo.includes('/meninos/')));
  for (const t of catalogo.temas) for (const v of t.variantes) {
    const c = configPadrao(t, v);
    assert.equal(c.tamanhos['60x40'].personagem.id, v.personagemPadrao);
    assert.ok(existsSync(RAIZ + arquivoPersonagem(v, c.tamanhos['60x40'].personagem.id)));
    for (const id of Object.keys(TAMANHOS)) assert.ok(existsSync(RAIZ + arquivoFundo(v, c.tamanhos[id].fundo.id, id)));
  }
  assert.throws(() => arquivoPersonagem(meninas, 'nao-existe'), /catálogo/u);
});

test('catálogo antigo com personagem único continua funcionando', () => {
  const antigo = { personagem: 'x/personagem.png' };
  assert.equal(idPersonagemPadrao(antigo), 'padrao');
  assert.equal(arquivoPersonagem(antigo, 'padrao'), 'x/personagem.png');
});

test('fontes: 18 famílias do catálogo, com os pesos extras do CSS', { skip: semRecursos }, () => {
  const css = readFileSync('public/fonts/google-fonts.css', 'utf8'), fontes = listarFontes(catalogo, css);
  assert.equal(fontes.length, 18);
  assert.ok(fontes.find(f => f.familia === 'Nunito').pesos.length > 5);
  for (const f of lerFacesCss(css)) assert.ok(existsSync(`public/fonts/${f.arquivo}`), f.arquivo);
});

test('caixa do texto preserva acentos, conectivos e a quebra do operador', () => {
  assert.equal(aplicarCaixa('  joão   DE  souza ', { caixa: 'iniciais' }), 'João de Souza');
  assert.equal(aplicarCaixa('luiz antônio', { caixa: 'maiusculas' }), 'LUIZ ANTÔNIO');
  assert.equal(aplicarCaixa('Ana  D’Ávila', { limparEspacos: false }), 'Ana  D’Ávila');
  assert.deepEqual(linhasNome(dados('Ana\nJúlia')), ['Ana', 'Júlia']);
  assert.deepEqual(linhasInfo(dados('A', { serie: '3', turma: 'B', escola: '' }), { serie: true, turma: true, escola: true }), ['3º ano • Turma B']);
});

test('o nome sempre cabe na área, sem cortar nem encostar no personagem', () => {
  const nomes = ['Ana', 'João', 'Ana Júlia', 'João Pedro', 'Maria Eduarda', 'Luiz Antônio de Oliveira', 'Maria Fernanda dos Santos Silva', 'Wolfeschlegelsteinhausenbergerdorff'];
  for (const nome of nomes) for (const id of Object.keys(TAMANHOS)) for (const px of [{ w: 600, h: 720 }, { w: 720, h: 101 }, { w: 250, h: 720 }]) {
    const c = config().tamanhos[id];
    for (const extra of [{}, { contorno: true, sombra: true, espLetras: 0.05 }]) {
      Object.assign(c.nome, extra);
      const l = calcularLayout(id, c, dados(nome, { serie: '3º ano', turma: 'B', escola: 'Escola Municipal Professora Maria Aparecida', telefone: '(11) 99999-9999' }), px, medir);
      assert.deepEqual(l.avisos.filter(a => /corte|margem|sobrepost/u.test(a.codigo)), [], `${nome} ${id}`);
      assert.equal(l.nome.linhas.map(x => x.texto).join(' '), nome, 'nome inteiro');
      assert.ok(Math.abs(l.personagem.w / l.personagem.h - px.w / px.h) < 1e-9, 'personagem sem deformação');
    }
  }
});

test('nome longo usa duas linhas, campo vazio não ocupa espaço e o manual é respeitado', () => {
  const c = config().tamanhos['60x40'], px = { w: 600, h: 720 };
  assert.equal(calcularLayout('60x40', c, dados('Maria Fernanda dos Santos Silva'), px, medir).nome.linhas.length, 2);
  assert.equal(calcularLayout('60x40', c, dados('Maria Fernanda', { linhas: 'uma' }), px, medir).nome.linhas.length, 1);
  assert.equal(calcularLayout('60x40', c, dados('Ana'), px, medir).info, null);
  c.nome.auto = false; c.nome.tamanho = 4;
  assert.equal(calcularLayout('60x40', c, dados('Ana'), px, medir).nome.tamanho, 4);
  assert.ok(calcularLayout('60x40', c, dados(''), px, medir).avisos.some(a => a.grave));
  assert.ok(calcularLayout('30x11', config().tamanhos['30x11'], dados('Wolfeschlegelsteinhausenbergerdorff'), px, medir).avisos.some(a => a.codigo === 'Nome-pequeno'));
});

test('sem personagem o texto usa a etiqueta toda; personagem à direita joga o texto para a esquerda', () => {
  const c = config().tamanhos['60x40'], px = { w: 600, h: 720 };
  c.personagem.x = 48;
  const direita = calcularLayout('60x40', c, dados('Ana'), px, medir);
  assert.ok(direita.painel.x + direita.painel.w < direita.personagem.caixa.x);
  c.personagem.visivel = false;
  assert.equal(calcularLayout('60x40', c, dados('Ana'), px, medir).painel.w, 56);
});

test('mover, alinhar e escalar alteram só o elemento', () => {
  const c = config().tamanhos['60x40'], px = { w: 600, h: 720 }, ver = k => calcularLayout('60x40', k, dados('Ana'), px, medir);
  const l = ver(c), m = ver(moverElemento(c, l, 'personagem', 2, -1));
  assert.ok(Math.abs(m.personagem.cx - l.personagem.cx - 2) < 1e-9 && Math.abs(m.personagem.cy - l.personagem.cy + 1) < 1e-9);
  const a = ver(alinharElemento(c, l, 'nome', 'topo'));
  assert.ok(Math.abs(a.nome.caixa.y - a.seguro.y) < 1e-9);
  assert.equal(escalarElemento(c, l, 'personagem', 1.5).personagem.escala, 1.5);
  assert.equal(escalarElemento(c, l, 'nome', 0.5).nome.auto, false);
});

test('aplicar aos demais converte medidas e copiar visual não troca as imagens', () => {
  const c = config();
  c.tamanhos['60x40'].personagem.x = 30; c.tamanhos['60x40'].nome.cor = '#ff0000';
  const s = aplicarAosDemais(c, '60x40');
  assert.equal(s.tamanhos['30x11'].personagem.x, 15);
  assert.equal(s.tamanhos['45x30'].nome.cor, '#ff0000');
  assert.equal(s.tamanhos['30x11'].campos.escola, false);
  const outro = config(); outro.tamanhos['60x40'].personagem.id = 'a'; outro.tamanhos['60x40'].fundo.id = '02';
  const v = copiarVisual(outro, c);
  assert.deepEqual([v.tamanhos['60x40'].personagem.id, v.tamanhos['60x40'].fundo.id, v.tamanhos['60x40'].nome.cor], ['a', '02', '#ff0000']);
  assert.ok(configValida(v));
});

test('fila agrupa de seis em seis e guarda o resto', () => {
  for (const [n, arquivos, restantes, faltam] of [[1, 0, 1, 5], [5, 0, 5, 1], [6, 1, 0, 0], [7, 1, 1, 5], [12, 2, 0, 0], [20, 3, 2, 4]]) {
    const fila = kit('Ana', '', n), r = resumoFila(fila), lotes = montarLotes(fila);
    assert.deepEqual([r.arquivos, r.restantes, r.faltam, r.etiquetas], [arquivos, restantes, faltam, n * 200], `${n} kits`);
    assert.equal(lotes.filter(l => l.completo).length, arquivos);
    assert.equal(lotes.flatMap(l => l.kits).length, n);
  }
});

test('kits são cópias independentes e a ordem pode mudar', () => {
  const [a, b] = kit('Ana', 'P1', 2);
  a.config.tamanhos['60x40'].nome.cor = '#123456';
  assert.notEqual(b.config.tamanhos['60x40'].nome.cor, '#123456');
  const fila = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(n => ({ ...kit(n)[0], id: n })), ids = f => f.map(k => k.id).join('');
  assert.equal(ids(moverAntes(fila, 'H', 'A')), 'HABCDEFG');
  assert.equal(ids(moverAntes(fila, 'A', null)), 'BCDEFGHA');
  assert.equal(ids(trocar(fila, 'A', 'G')), 'GBCDEFAH');
  assert.equal(ids(moverParaLote(fila, 'H', 1)), 'ABCDEHGF');
  assert.equal(ids(moverParaLote(fila, 'A', 2)), 'BCDEFGHA');
  const dobro = duplicarKit(fila, 'B');
  assert.equal(dobro.length, 9); assert.notEqual(dobro[2].id, 'B'); assert.equal(dobro[2].dados.nome, 'B');
  assert.equal(kitsDoPedido([...kit('X', 'p9'), ...kit('Y', 'P9 '), ...kit('Z')], { pedido: { codigo: 'P9' } }).length, 2);
});

test('kit em espera não entra no lote e número usado não se repete', () => {
  const fila = kit('Ana', '', 7); fila[0].selecionado = false;
  assert.deepEqual(montarLotes(fila, [1, 3]).map(l => [l.numero, l.kits.length]), [[2, 6]]);
  assert.deepEqual(montarLotes(kit('Ana', '', 13), [1, 3]).map(l => l.numero), [2, 4, 5]);
});

test('nome do arquivo e relatório', () => {
  const data = new Date(2026, 11, 22, 10).getTime();
  assert.equal(nomeArquivo(1, 6, data), 'ESCOLARES_2026-12-22_LOTE-001_6-KITS');
  const csv = relatorioCsv([{ numero: 1, criadoEm: data, kits: [...kit('Ana "Ju"', '=1+1'), null] }]);
  assert.match(csv, /"001";"22\/12\/2026";"1";"'=1\+1";"TR Etiquetas";"—";"Ana ""Ju""";"Tema";"1"/u);
});
