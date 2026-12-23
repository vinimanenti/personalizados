// Posições da faca. A geometria é fixa: tudo sai do mapa.json, etiqueta por etiqueta, sem
// calcular passo nominal nem arredondar. O faca.svg serve para conferir o mapa e desenhar a sobreposição.
export const KITS_POR_LOTE = 6;
export const ETIQUETAS_POR_KIT = 200;
export const MAGENTA = "#EC2A90";
export const CIANO = "#00AFEF";

const atributo = (tag, nome) => new RegExp(`\\s${nome}="([^"]*)"`, "u").exec(tag)?.[1];

export function lerFacaSvg(svg) {
  const raiz = /<svg[^>]*>/u.exec(svg)?.[0] || "";
  const linhas = [...svg.matchAll(/<path[^>]*>/gu)].map(([tag]) => {
    const d = atributo(tag, "d") || "";
    if (/[^MLZ\d\s.,-]/u.test(d)) throw new Error("A faca tem um traço que o sistema não reconhece.");
    const numeros = (d.match(/-?\d+(?:\.\d+)?/gu) || []).map(Number), pontos = [];
    for (let i = 0; i < numeros.length; i += 2) pontos.push([numeros[i], numeros[i + 1]]);
    return { id: atributo(tag, "id"), cor: (atributo(tag, "stroke") || "").toUpperCase(), espessura: Number(atributo(tag, "stroke-width")) || 0.2, pontos, fechado: /Z/u.test(d) };
  });
  const circulos = [...svg.matchAll(/<circle[^>]*>/gu)].map(([tag]) => ({ id: atributo(tag, "id"), cx: Number(atributo(tag, "cx")), cy: Number(atributo(tag, "cy")), raio: Number(atributo(tag, "r")) }));
  return { largura: parseFloat(atributo(raiz, "width")), altura: parseFloat(atributo(raiz, "height")), viewBox: (atributo(raiz, "viewBox") || "").split(/\s+/u).map(Number), linhas, circulos };
}

// Todas as etiquetas de um kit (posição 1 a 6), com o retângulo real de cada uma.
export function posicoesDoKit(mapa, posicao) {
  const kit = mapa.kits.find(k => k.posicao === posicao);
  if (!kit) throw new Error(`A faca não tem a posição ${posicao}.`);
  const saida = [];
  kit.cartelas.forEach((cartela, indice) => {
    for (let linha = 0; linha < cartela.linhas; linha++) for (let coluna = 0; coluna < cartela.colunas; coluna++) {
      const x = cartela.xMm[coluna], y = cartela.yMm[linha];
      saida.push({ kit: posicao, cartela: indice, chave: cartela.chaveFundo, linha, coluna, x, y, largura: cartela.xMm[coluna + 1] - x, altura: cartela.yMm[linha + 1] - y });
    }
  });
  return saida;
}

const NOMINAL = { "60x40": [60, 40, 18], "45x30": [45, 30, 32], "30x11": [30, 11.25, 150] };
const perto = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol;

// Confere o mapa contra os traços reais do SVG. Lista vazia = pode imprimir.
export function conferirFaca(mapa, faca) {
  const erros = [];
  if (!perto(mapa.pagina.larguraMm, faca.largura) || !perto(mapa.pagina.alturaMm, faca.altura)) erros.push("O tamanho da página do mapa é diferente do SVG.");
  if (!perto(faca.viewBox[2], faca.largura) || !perto(faca.viewBox[3], faca.altura) || faca.viewBox[0] || faca.viewBox[1]) erros.push("O SVG da faca não está em escala 1:1.");
  if (mapa.registros.length !== 4 || faca.circulos.length !== 4) erros.push("A faca precisa ter quatro registros.");
  for (const r of mapa.registros) if (!faca.circulos.some(c => perto(c.cx, r.cx) && perto(c.cy, r.cy) && perto(c.raio, r.raio))) erros.push(`O ${r.id} não coincide com o SVG.`);
  const vert = [], horiz = [];
  for (const l of faca.linhas) {
    const pts = l.fechado ? [...l.pontos, l.pontos[0]] : l.pontos;
    for (let i = 1; i < pts.length; i++) {
      const [[x1, y1], [x2, y2]] = [pts[i - 1], pts[i]];
      if (perto(x1, x2)) vert.push([x1, Math.min(y1, y2), Math.max(y1, y2)]);
      else if (perto(y1, y2)) horiz.push([y1, Math.min(x1, x2), Math.max(x1, x2)]);
    }
  }
  const cortado = (lista, pos, a, b) => lista.some(([p, i, f]) => perto(p, pos) && i <= a + 1e-4 && f >= b - 1e-4);
  if (mapa.kits.length !== KITS_POR_LOTE) erros.push("O mapa precisa ter seis kits.");
  for (const kit of mapa.kits) {
    const contagem = {};
    let semCorte = 0;
    for (const e of posicoesDoKit(mapa, kit.posicao)) {
      contagem[e.chave] = (contagem[e.chave] || 0) + 1;
      const [w, h] = NOMINAL[e.chave] || [];
      const x2 = e.x + e.largura, y2 = e.y + e.altura;
      if (!perto(e.largura, w, 0.002) || !perto(e.altura, h, 0.002) || !cortado(vert, e.x, e.y, y2) || !cortado(vert, x2, e.y, y2) || !cortado(horiz, e.y, e.x, x2) || !cortado(horiz, y2, e.x, x2)) semCorte++;
    }
    for (const [chave, [, , total]] of Object.entries(NOMINAL)) if (contagem[chave] !== total) erros.push(`Kit ${kit.posicao}: ${contagem[chave] || 0} etiquetas ${chave}, esperado ${total}.`);
    if (semCorte) erros.push(`Kit ${kit.posicao}: ${semCorte} etiquetas não coincidem com as linhas do SVG.`);
  }
  return erros;
}

export const limitesDaCartela = cartela => ({ x: cartela.xMm[0], y: cartela.yMm[0], w: cartela.xMm.at(-1) - cartela.xMm[0], h: cartela.yMm.at(-1) - cartela.yMm[0] });
export function limitesDoKit(mapa, posicao) {
  const [x1, x2] = [mapa.limitesVerticaisMm[posicao - 1], mapa.limitesVerticaisMm[posicao]], ys = mapa.limitesHorizontaisMm;
  return { x: x1, y: ys[0], w: x2 - x1, h: ys.at(-1) - ys[0] };
}
