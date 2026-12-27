// Lápis DTF UV: montagem normal e montagem otimizada (nomes girados na sobra ao lado da divisão central).
// Tudo em mm e medido na tinta (caixa real do nome em curvas). Um pedido por vez: cada pedido continua
// com a sua faixa de largura total. Sem navegador, testado em tests/lapis-otimizador.test.mjs.
import { buildPencilLabel, laneWidth, optimizeLabels, packLabels, pencilInk, rotateBox, sheetLanes } from "./name-labels.mjs";
import { planRotation } from "./art-upload.mjs";
import { cortesRetos } from "./lapis-guias.mjs";

const EPS = 1e-6;
const MAX_ETIQUETAS = 1500; // acima disso o cálculo travaria a tela
const GANHO_MINIMO = 0.05; // mm; menos que isso não vale trocar a montagem
const larg = b => b.maxX - b.minX, alt = b => b.maxY - b.minY;

// Distância padrão entre nomes por fonte (mm) e entre faixas/cabeçalho.
export const GAP_PADRAO = 2, GAP_MIN = 1, GAP_MAX = 4;
export const gapDaFonte = () => GAP_PADRAO; // Cookie e Arial: 2 mm, para o cliente recortar com tesoura
export const FAIXA_GAP = 6;
export const TAMANHO_PADRAO = 22; // pt; em 22 pt a maiúscula da Cookie (5,4 mm) e a da Arial (5,6 mm) quase empatam
export const AVISO_PT = 16;       // abaixo disso o nome pede revisão manual
const GAP_GIRADO = 2;              // mm; com `corteFacil`, nome girado na sobra nunca fica mais perto que isso
const GANHO_GIRADO = 5;            // mm; com `corteFacil`, economia menor que isso não justifica girar
export const MAX_PASSOS = 3;       // cortes retos em sequência até soltar um nome: zona, linha, nome

/**
 * Configuração salva antes de `corteFacil` (regras de recorte): passa para o espaço novo. Pedido antigo aberto
 * para edição não passa por aqui, para não mudar de montagem sozinho.
 */
export function comCorteFacil(o) {
  if (o.corteFacil) return o;
  const gap = +o.gap > GAP_PADRAO ? Math.min(GAP_MAX, +o.gap) : GAP_PADRAO;
  return { ...o, corteFacil: true, iniciais: o.iniciais ?? true, gap };
}

const LIGACOES = new Set(["da", "de", "di", "do", "du", "das", "dos", "e"]);
/**
 * Só a primeira letra de cada nome em maiúscula ("MARIA DA SILVA" → "Maria da Silva"). Palavra escrita com caixa
 * mista ("McLaren", "D'Ávila") e sigla curta no meio de um nome normal ("Ana JP") ficam como o cliente mandou.
 */
export function soIniciais(nome) {
  const t = String(nome), min = x => x.toLocaleLowerCase("pt-BR"), mai = x => x.toLocaleUpperCase("pt-BR");
  const tudoMaiusculo = t === mai(t);
  let i = -1;
  return t.replace(/[\p{L}\p{M}\p{N}'’ªº]+/gu, p => {
    i++;
    if (!/^\p{L}/u.test(p)) return p; // "2º", "3A"
    const alta = p === mai(p), baixa = p === min(p);
    if (!alta && !baixa) return p;
    if (alta && /^(?:II|III|IV|VI|VII|VIII|IX)$/u.test(p)) return p;
    if (alta && !tudoMaiusculo && [...p].length <= 3) return p;
    if (i > 0 && LIGACOES.has(min(p)) && !(alta && [...p].length === 1)) return min(p);
    return min(p).replace(/^\p{L}|(?<=^\p{L}['’])\p{L}/gu, mai);
  });
}

/** Nomes do pedido → [{ box, qty }], um grupo por nome e cor. */
export function gruposDoPedido(names, font, opts, upper = false) {
  return names.filter(n => n.name.trim()).map(n => {
    const nome = n.name.trim(), reduzido = opts.ptNomes?.[nome]; // redução aceita pelo operador, igual em todas as cópias
    const texto = opts.iniciais && !upper && opts.nameFont === "cookie" ? soIniciais(n.name) : n.name;
    const label = buildPencilLabel(texto, font, { ...opts, nameSize: reduzido > 0 ? Math.min(reduzido, opts.nameSize) : opts.nameSize, upper });
    return { nome, box: label && n.color ? { ...label, ink: pencilInk(n.color) } : label, qty: Math.max(0, n.qty | 0) };
  }).filter(g => g.box && g.qty);
}

/** Um item por nome diferente que saiu menor que o tamanho pedido: { nome, pt, revisar, naoCabe }. */
export function nomesReduzidos(grupos, opts) {
  const limite = opts.avisoPt ?? AVISO_PT, vistos = new Map();
  for (const { nome, box } of grupos) {
    const naoCabe = opts.maxWidth > 0 && larg(box) > opts.maxWidth + 0.01;
    if (box.size < opts.nameSize - EPS || box.size < limite - EPS || naoCabe) vistos.set(nome, { nome, pt: box.size, revisar: box.size < limite - EPS || naoCabe, naoCabe });
  }
  return [...vistos.values()].sort((a, b) => a.pt - b.pt);
}

const girar = box => ({ ...rotateBox(box), src: box });

/** Montagem de sempre: com autoRotate, linhas inteiras em pé e linhas inteiras deitadas. */
export function montagemNormal(grupos, opts, header = null) {
  const W = laneWidth(opts), empe = [], deitado = [];
  for (const { box, qty } of grupos) {
    const w = larg(box), h = alt(box);
    if (opts.autoRotate === false || w === h) { deitado.push(...Array(qty).fill(box)); continue; }
    const p = planRotation(qty, w, h, W, opts.gap);
    const [alta, baixa] = p.tallRot ? [girar(box), box] : [box, girar(box)];
    empe.push(...Array(p.tall).fill(alta));
    deitado.push(...Array(p.short).fill(baixa));
  }
  return packLabels([...empe, ...deitado], opts, header);
}

/**
 * Montagem alinhada: linhas e colunas retas, para cortar com tesoura ou guilhotina. Nomes de largura parecida dividem
 * uma grade (cada um centralizado na sua célula) e cada grade fica inteira deitada ou inteira em pé. Escolhe a divisão
 * em grades que gasta menos. null = algum nome não cabe em meia folha.
 */
export function montagemAlinhada(grupos, opts, header = null) {
  const g = opts.gap, W = laneWidth(opts), lados = sheetLanes(opts).length;
  const ordem = grupos.map((x, i) => ({ ...x, i, w: larg(x.box) })).sort((a, b) => a.w - b.w || a.i - b.i);
  const max = (xs, f) => Math.max(...xs.map(f));
  const grade = xs => {
    const qtd = xs.reduce((t, x) => t + x.qty, 0), cima = max(xs, x => -x.box.minY), baixo = max(xs, x => x.box.maxY), maior = max(xs, x => x.w);
    const cabem = w => Math.floor((W + g + EPS) / (w + g)) * lados;
    const deitados = cabem(maior), empe = opts.autoRotate === false ? 0 : cabem(cima + baixo);
    let best = null;
    // `t` linhas em pé em cima e o resto deitado embaixo; em pé só entra quando economiza de verdade.
    for (let t = 0; t <= (empe ? Math.ceil(qtd / empe) : 0); t++) {
      const resto = Math.max(0, qtd - t * empe);
      if (resto && !deitados) continue;
      const altura = t * (maior + g) + (resto ? Math.ceil(resto / deitados) * (cima + baixo + g) : 0);
      if (!best || altura < best.altura - (t && !best.t ? GANHO_GIRADO : EPS)) best = { altura, t, girados: qtd - resto, maior, cima, baixo, xs };
    }
    return best;
  };
  // Melhor divisão da lista (do mais curto ao mais comprido) em grades seguidas.
  const melhor = [{ altura: 0, grades: [] }];
  for (let j = 1; j <= ordem.length; j++) for (let i = 0; i < j; i++) {
    const b = melhor[i] && grade(ordem.slice(i, j));
    if (b && (!melhor[j] || melhor[i].altura + b.altura < melhor[j].altura - EPS)) melhor[j] = { altura: melhor[i].altura + b.altura, grades: [...melhor[i].grades, b] };
  }
  const final = melhor[ordem.length];
  if (!final) return null;
  // Célula em volta da origem do nome: deitado, todos na mesma linha de base; em pé, a linha de base é a coluna.
  const celula = (box, rot, { maior, cima, baixo }) => {
    const b = rot ? girar(box) : box, meio = (b.minX + b.maxX) / 2;
    return rot ? { box: b, dy: -maior / 2 - (b.minY + b.maxY) / 2, minX: -cima, maxX: baixo, minY: -maior, maxY: 0 }
      : { box: b, dy: 0, minX: meio - maior / 2, maxX: meio + maior / 2, minY: -cima, maxY: baixo };
  };
  const celulas = final.grades.flatMap(gr => {
    let n = 0;
    return gr.xs.flatMap(({ box, qty }) => {
      const cel = [false, true].map(rot => celula(box, rot, gr));
      return Array.from({ length: qty }, () => { const c = cel[n < gr.girados ? 1 : 0]; return n++ === 0 || n - 1 === gr.girados ? { ...c, novaLinha: true } : c; });
    });
  });
  return packLabels(celulas, opts, header).map(s => ({ ...s, placed: s.placed.map(({ box: c, x, y }) => ({
    box: c.box, x, y: y + c.dy, cel: { x0: x + c.minX, x1: x + c.maxX, y0: y + c.minY, y1: y + c.maxY },
  })) }));
}

export const alturaTotal = sheets => sheets.reduce((t, s) => t + s.h, 0);
export const contarGirados = sheets => sheets.reduce((n, s) => n + s.placed.filter(p => p.box.rot).length, 0);
/** % da área da faixa ocupada pelas caixas dos nomes (o cabeçalho conta como espaço usado sem nome). */
export function aproveitamento(sheets) {
  const area = sheets.reduce((t, s) => t + s.w * s.h, 0);
  return area ? (100 * sheets.reduce((t, s) => t + s.placed.reduce((a, p) => a + larg(p.box) * alt(p.box), 0), 0)) / area : 0;
}

// ─── Blocos de um nome só ───
// Bloco = `a` colunas de nomes deitados + `c` colunas de nomes girados ao lado. Antes dele podem vir
// `t` linhas inteiras de nomes girados. Devolve a menor altura para `q` cópias na largura W.
function planejador(w, h, W, g) {
  const memo = new Map(), base = new Map();
  const giradosPorLinha = w > h ? Math.floor((W + g + EPS) / (h + g)) : 0;
  const maxA = Math.floor((W + g + EPS) / (w + g));
  const colunas = [];
  for (let a = 0; a <= maxA; a++) {
    const resto = a ? W - (a * (w + g) - g) : W + g;
    const maxC = w > h ? Math.max(0, Math.floor((resto + EPS) / (h + g))) : 0;
    for (let c = 0; c <= maxC; c++) if (a + c) colunas.push({ a, c });
  }
  colunas.sort((x, y) => x.c - y.c || y.a - x.a); // no empate, menos nomes girados
  const bloco = q => {
    if (base.has(q)) return base.get(q);
    let best = null;
    for (const { a, c } of colunas) {
      // Menor altura em que as duas zonas somam q: avança para a próxima linha que termina mais cedo.
      let rh = 0, rv = 0, L = 0;
      while (a * rh + c * rv < q) {
        const ph = a ? (rh + 1) * (h + g) - g : Infinity, pv = c ? (rv + 1) * (w + g) - g : Infinity;
        L = Math.min(ph, pv);
        if (ph <= L + EPS) rh++;
        if (pv <= L + EPS) rv++;
        if (best && L > best.altura - EPS) break;
      }
      if (a * rh + c * rv >= q && (!best || L < best.altura - EPS)) best = { altura: L, a, c, rh, rv };
    }
    base.set(q, best);
    return best;
  };
  return q => {
    if (q <= 0) return { altura: 0, t: 0, b: null, q: 0 };
    if (memo.has(q)) return memo.get(q);
    let best = null;
    const maxT = giradosPorLinha ? Math.ceil(q / giradosPorLinha) : 0;
    for (let t = 0; t <= maxT; t++) {
      const topo = t * (w + g), falta = q - t * giradosPorLinha;
      if (best && topo - g > best.altura) break;
      const b = falta > 0 ? bloco(falta) : null;
      if (falta > 0 && !b) continue;
      const altura = falta > 0 ? topo + b.altura : topo - g;
      if (!best || altura < best.altura - EPS) best = { altura, t, b, q, giradosPorLinha };
    }
    memo.set(q, best);
    return best;
  };
}

// Lugares do plano, em coordenadas do bloco (x da borda de fora para a divisão central).
function lugares(p, w, h, g) {
  const out = [];
  let falta = p.q;
  for (let i = 0; i < p.t; i++) for (let j = 0; j < p.giradosPorLinha && falta > 0; j++, falta--) {
    out.push({ x: j * (h + g), y: i * (w + g), rot: true });
  }
  if (p.b && falta > 0) {
    const { a, c, rh, rv } = p.b, y0 = p.t * (w + g), vagas = [];
    for (let r = 0; r < rh; r++) for (let j = 0; j < a; j++) vagas.push({ x: j * (w + g), y: y0 + r * (h + g), rot: false, fim: r * (h + g) + h });
    for (let r = 0; r < rv; r++) for (let j = 0; j < c; j++) vagas.push({ x: a * (w + g) + j * (h + g), y: y0 + r * (w + g), rot: true, fim: r * (w + g) + w });
    out.push(...vagas.sort((m, n) => m.fim - n.fim || m.rot - n.rot || m.x - n.x).slice(0, falta));
  }
  return out.sort((m, n) => m.y - n.y || m.x - n.x);
}

const permutar = xs => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => permutar([...xs.slice(0, i), ...xs.slice(i + 1)]).map(r => [x, ...r])));

// Cada nome num bloco; os blocos enchem o lado esquerdo e depois o direito, e no máximo um nome se
// divide entre os dois lados. Cores do mesmo nome têm a mesma medida e dividem o bloco, em sequência.
function porBlocos(grupos, faixas, W, g) {
  const geos = [];
  for (const { box, qty } of grupos) {
    const w = larg(box), h = alt(box);
    let geo = geos.find(x => Math.abs(x.w - w) < EPS && Math.abs(x.h - h) < EPS);
    if (!geo) geos.push(geo = { w, h, itens: [], plano: planejador(w, h, W, g) });
    for (let i = 0; i < qty; i++) geo.itens.push(box);
  }
  if (geos.some(x => !x.plano(1))) return null;
  const inteiro = geos.map(x => x.plano(x.itens.length).altura);
  const soma = ids => ids.reduce((t, i) => t + inteiro[i] + g, 0);
  let best = null;
  const ordens = geos.length <= 4 ? permutar(geos.map((_, i) => i)) : [geos.map((_, i) => i)];
  for (const ordem of ordens) {
    if (faixas.length < 2) { best = { altura: soma(ordem) - g, lados: [ordem.map(i => [i, geos[i].itens.length])] }; break; }
    ordem.forEach((meio, k) => {
      const antes = ordem.slice(0, k), depois = ordem.slice(k + 1), n = geos[meio].itens.length;
      const hA = soma(antes), hD = soma(depois);
      for (let q = 0; q <= n; q++) {
        const esq = (q ? hA + geos[meio].plano(q).altura : hA - g), dir = (n - q ? hD + geos[meio].plano(n - q).altura : hD - g);
        const altura = Math.max(esq, dir), total = esq + dir;
        if (!best || altura < best.altura - EPS || (altura < best.altura + EPS && total < best.total - EPS)) {
          best = { altura, total, lados: [[...antes.map(i => [i, geos[i].itens.length]), [meio, q]], [[meio, n - q], ...depois.map(i => [i, geos[i].itens.length])]] };
        }
      }
    });
  }
  const usados = geos.map(() => 0);
  const lados = best.lados.map(lado => {
    const pecas = [];
    let y = 0;
    for (const [i, q] of lado) {
      if (!q) continue;
      const { w, h, itens, plano } = geos[i], p = plano(q), vagas = lugares(p, w, h, g);
      const usado = Math.max(...vagas.map(v => v.x + (v.rot ? h : w)));
      for (const v of vagas) pecas.push({ box: itens[usados[i]++], rot: v.rot, x: v.x, y: y + v.y, usado });
      y += p.altura + g;
    }
    // Encosta cada bloco no lado da divisão central.
    const usado = Math.max(0, ...pecas.map(p => p.usado));
    return { usado, pecas: pecas.map(p => ({ ...p, x: p.x + usado - p.usado })) };
  });
  return { altura: best.altura, lados };
}

// Muitos nomes diferentes: linhas corridas de nomes deitados, com colunas de nomes girados (os mais
// compridos) junto à divisão central. Testa quantos girar e quantas colunas pôr de cada lado.
function comColunas(grupos, faixas, W, g) {
  const itens = grupos.flatMap(({ box, qty }, grupo) => Array.from({ length: qty }, () => ({ box, grupo, w: larg(box), h: alt(box) })));
  const compridos = itens.filter(i => i.w > i.h).sort((a, b) => b.w - a.w || a.grupo - b.grupo);
  const passos = [...new Set(Array.from({ length: 41 }, (_, i) => Math.round((i * compridos.length) / 40)))];
  let best = null;
  for (const k of passos) {
    const emPe = compridos.slice(0, k), set = new Set(emPe);
    const resto = itens.filter(i => !set.has(i));
    const colW = Math.max(0, ...emPe.map(i => i.h));
    const maxC = k ? Math.min(4, Math.floor(W / (colW + g))) : 0;
    for (const ordem of [resto, [...resto].sort((a, b) => b.h - a.h)]) for (let cE = 0; cE <= maxC; cE++) for (let cD = 0; cD <= (faixas.length > 1 ? maxC : 0); cD++) {
      if (k ? !(cE + cD) : cE + cD) continue;
      const cs = faixas.length > 1 ? [cE, cD] : [cE];
      const lados = cs.map(c => ({ X: W - c * (colW + g), c, y: 0, linhas: [] }));
      const cols = lados.flatMap(l => Array.from({ length: l.c }, (_, j) => ({ l, j, y: 0, itens: [] })));
      for (const i of emPe) {
        const col = cols.reduce((m, x) => (x.y < m.y - EPS ? x : m));
        col.itens.push({ i, y: col.y }); col.y += i.w + g;
      }
      let limite = Math.max(0, ...cols.map(c => c.y)) - g;
      if (best && limite >= best.altura - EPS) continue;
      let linha = null, ok = true;
      const fechar = () => { if (linha) { linha.l.y += linha.up + linha.down + g; linha = null; } };
      for (const i of ordem) {
        if (linha && linha.x + i.w > linha.l.X + EPS) fechar();
        if (!linha) {
          const l = lados.filter(x => i.w <= x.X + EPS).reduce((m, x) => (!m || x.y < m.y - EPS ? x : m), null);
          if (!l) { ok = false; break; }
          linha = { l, x: 0, up: 0, down: 0, y: l.y, itens: [] };
          l.linhas.push(linha);
        }
        linha.itens.push({ i, x: linha.x });
        linha.x += i.w + g;
        linha.up = Math.max(linha.up, -i.box.minY); linha.down = Math.max(linha.down, i.box.maxY);
      }
      if (!ok) continue;
      fechar();
      const altura = Math.max(limite, ...lados.map(l => l.y - g));
      if (!best || altura < best.altura - EPS) best = { altura, lados, cols, colW };
    }
  }
  if (!best) return null;
  return {
    altura: best.altura,
    lados: best.lados.map(l => {
      const largLinhas = Math.max(0, ...l.linhas.map(r => r.x - g));
      const x0 = largLinhas ? largLinhas + g : 0;
      const pecas = l.linhas.flatMap(r => r.itens.map(({ i, x }) => ({ box: i.box, rot: false, x, y: r.y + r.up + i.box.minY })));
      for (const c of best.cols.filter(c => c.l === l)) for (const { i, y } of c.itens) pecas.push({ box: i.box, rot: true, x: x0 + c.j * (best.colW + g), y });
      const usado = Math.max(0, ...pecas.map(p => p.x + (p.rot ? alt(p.box) : larg(p.box))));
      return { usado, pecas };
    }),
  };
}

// Peças por lado (x contado da borda de fora para a divisão) → folha no formato do packLabels.
function paraFolha({ altura, lados }, faixas, opts, header) {
  const m = opts.margin || 0, giradas = new Map(), placed = [];
  const topo = header ? alt(header) + (opts.orderGap ?? opts.gap) : 0;
  lados.forEach(({ usado, pecas }, i) => {
    const f = faixas[i], folga = (f.w - usado) / 2;
    for (const p of pecas) {
      if (p.rot && !giradas.has(p.box)) giradas.set(p.box, girar(p.box));
      const box = p.rot ? giradas.get(p.box) : p.box;
      const x = i ? usado - p.x - larg(box) : p.x; // lado direito espelhado: a sobra também fica no meio
      placed.push({ box, x: m + f.x0 + (faixas.length > 1 ? folga : 0) + x - box.minX, y: m + topo + p.y - box.minY });
    }
  });
  const sheet = { placed, contentH: topo + altura };
  if (header) sheet.code = { box: header, x: m - header.minX, y: m - header.minY };
  if (faixas.length > 1) sheet.cutX = m + (faixas[0].w + faixas[1].x0) / 2;
  sheet.w = opts.sheetW;
  sheet.h = opts.maxSheetH > 0 ? opts.maxSheetH : Math.ceil((sheet.contentH + 2 * m) * 10 - EPS) / 10;
  return sheet;
}

/** Confere uma montagem: quantidades exatas, limites, divisão, cabeçalho e distância mínima. [] = tudo certo. */
export function conferirMontagem(sheets, grupos, opts) {
  const erros = new Set(), m = opts.margin || 0, g = opts.gap, tol = 1e-4;
  const conta = new Map();
  const faixas = sheetLanes(opts);
  for (const s of sheets) {
    const topo = m + (s.code ? alt(s.code.box) + (opts.orderGap ?? g) : 0);
    const r = s.placed.map(({ box, x, y }) => {
      const src = box.src || box;
      conta.set(src, (conta.get(src) || 0) + 1);
      return { x0: x + box.minX, x1: x + box.maxX, y0: y + box.minY, y1: y + box.maxY };
    }).sort((a, b) => a.y0 - b.y0);
    r.forEach(a => {
      if (a.y0 < topo - tol) erros.add("nome sobre o cabeçalho");
      if (a.y1 > s.h - m + tol) erros.add("nome fora da altura da faixa");
      a.lado = faixas.findIndex(f => a.x0 >= m + f.x0 - tol && a.x1 <= m + f.x0 + f.w + tol);
      if (a.lado < 0) erros.add("nome fora da margem ou sobre a divisão central");
    });
    // Entre um lado e outro vale a faixa de corte, não a distância entre nomes.
    r.forEach((a, i) => {
      for (let j = i + 1; j < r.length && r[j].y0 < a.y1 + g - tol; j++) {
        if (a.lado === r[j].lado && r[j].x0 < a.x1 + g - tol && a.x0 < r[j].x1 + g - tol) erros.add("nomes mais próximos que a distância mínima");
      }
    });
  }
  for (const { box, qty } of grupos) if (conta.get(box) !== qty) erros.add("quantidade diferente do pedido");
  if (conta.size !== grupos.length) erros.add("nome que não é do pedido");
  return [...erros];
}

/**
 * Compara a montagem normal com as otimizadas e devolve a menor.
 * { normal, otimizada, ganho (mm), motivo } — sem ganho, `otimizada` é a própria normal.
 */
export function otimizarMontagem(grupos, pedido, header = null) {
  const normal = montagemNormal(grupos, pedido, header);
  // Recorte fácil: nada mais perto que 2 mm, só cortes retos em até MAX_PASSOS e economia que valha a pena.
  const facil = !!pedido.corteFacil, opts = facil ? { ...pedido, gap: Math.max(GAP_GIRADO, pedido.gap) } : pedido;
  const igual = motivo => ({ normal, otimizada: normal, ganho: 0, motivo });
  if (!grupos.length) return igual("");
  const total = grupos.reduce((n, x) => n + x.qty, 0);
  if (total > MAX_ETIQUETAS) return igual(`Pedido com mais de ${MAX_ETIQUETAS} etiquetas; fica a montagem normal.`);
  const faixas = sheetLanes(opts), W = laneWidth(opts), g = opts.gap;
  const opcoes = [porBlocos(grupos, faixas, W, g), comColunas(grupos, faixas, W, g)].filter(Boolean).map(o => [paraFolha(o, faixas, opts, header)]);
  // Reordenação por linhas que já existia nas Etiquetas Nome; só entra em pedidos de tamanho normal, por ser mais lenta.
  if (grupos.length > 1 && total <= 400) {
    const giradas = optimizeLabels(grupos.flatMap(x => Array(x.qty).fill({ ...x.box, src: x.box })), opts, header);
    opcoes.push(packLabels(giradas, opts, header));
  }
  const altura = ss => ss.reduce((t, s) => t + s.contentH, 0) + (ss.length - 1) * 1e6;
  const cabe = ss => !(opts.maxSheetH > 0) || ss.every(s => s.contentH + 2 * (opts.margin || 0) <= opts.maxSheetH + EPS);
  const antes = altura(normal);
  const validas = opcoes.filter(ss => cabe(ss) && antes - altura(ss) > (facil ? GANHO_GIRADO : GANHO_MINIMO)).sort((a, b) => altura(a) - altura(b) || contarGirados(a) - contarGirados(b));
  const reto = ss => ss.every(s => { const c = cortesRetos(s); return c.ok && c.passos <= MAX_PASSOS; });
  const melhor = validas.find(ss => !conferirMontagem(ss, grupos, opts).length && (!facil || reto(ss)));
  if (melhor) return { normal, otimizada: melhor, ganho: alturaTotal(normal) - alturaTotal(melhor), motivo: "" };
  return igual(opts.maxSheetH > 0 && opcoes.length && !opcoes.some(cabe) ? "O pedido passa da altura máxima da folha; a otimização funciona com rolo (altura máx. 0)." : validas.length ? "Girar deixaria o recorte complicado; fica a montagem regular." : facil ? "Girar não economiza o bastante neste pedido; fica a montagem regular." : "Girar não economiza neste pedido; fica a montagem normal.");
}
