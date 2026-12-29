// Lápis — mesa de corte (gabarito em teste).
// Geometria tirada da faca FACA_DE_CORTE_NOVO_LAPIS.plt (HPGL, 40 unidades por mm) e conferida com
// LAYOUT-NOVO-LAPIS.pdf. Tudo em mm, a partir do canto de cima à esquerda da folha.
// Folha com 10 cartelas (5 lado a lado × 2 linhas). Cada cartela tem 5 colunas × 30 linhas de células
// (dois blocos de 15 linhas), cabeçalho em cima e 4 marcas de registro (bolinhas de 10 mm) nos cantos.

const PLT = 40; // unidades HPGL por mm
// Origem do PLT na folha: a linha de corte x = -24467 fica em 14,672 mm e y = 4152 em 27,929 mm.
const px = x => (x + 24467) / PLT + 14.672;
const py = y => (4152 - y) / PLT + 27.929;

export const MESA = {
  page: { w: 1253.06, h: 976.42 },
  dot: 10, // diâmetro das marcas de registro
  dots: [[px(-24854), py(5041)], [px(24840), py(5041)], [px(-24854), py(-33588)], [px(24840), py(-33588)]], // centros
  slotsX: 5, slotsY: 2,
  pitchX: 9840 / PLT, // 246 mm entre cartelas
  pitchY: 18971 / PLT, // 474,275 mm entre as linhas de cartelas
  cols: 5, rows: 30, blockRows: 15,
  cell: { x: px(-24467), y: py(4152), w: 1915 / PLT, h: 8995 / 15 / PLT },
  block2: 9238 / PLT, // topo do 2º bloco de 15 linhas, a partir do topo da cartela
  inset: 0.2, // margem do nome dentro de cada célula
  header: { x: 14.892, y: 15.745, w: 238.892, h: 9.269 }, // área do cabeçalho da 1ª cartela
  outline: { x: 11.355, y: 13.718, w: 246, h: 474.27 }, // linha laranja (limite da cartela), só no preview
};
export const MESA_SLOTS = MESA.slotsX * MESA.slotsY; // cartelas por folha
export const MESA_LABELS = MESA.cols * MESA.rows; // 150 etiquetas por cartela

// Deslocamento da cartela `slot` (0–9: linha de cima da esquerda para a direita, depois a de baixo).
export const slotOffset = slot => ({ x: (slot % MESA.slotsX) * MESA.pitchX, y: Math.floor(slot / MESA.slotsX) * MESA.pitchY });

// Célula i (0–149) da cartela, na mesma ordem da aba Lápis (linha por linha, 5 por linha).
export function mesaCell(slot, i) {
  const o = slotOffset(slot), col = i % MESA.cols, row = Math.floor(i / MESA.cols);
  const top = row < MESA.blockRows ? row * MESA.cell.h : MESA.block2 + (row - MESA.blockRows) * MESA.cell.h;
  return { x: MESA.cell.x + o.x + col * MESA.cell.w, y: MESA.cell.y + o.y + top, w: MESA.cell.w, h: MESA.cell.h };
}

// Área do nome: a célula menos a margem (padrão 0,2 mm) de cada lado.
export function mesaNameBox(slot, i, inset = MESA.inset) {
  const c = mesaCell(slot, i), m = Math.max(0, Math.min(inset, c.h / 2 - 0.5));
  return { x: c.x + m, y: c.y + m, w: c.w - 2 * m, h: c.h - 2 * m };
}

export function mesaHeader(slot) {
  const o = slotOffset(slot), H = MESA.header;
  return { x: H.x + o.x, y: H.y + o.y, w: H.w, h: H.h };
}

// Cabeçalho da aba Lápis (arte artW × artH + espaço + QR) encaixado na área do cabeçalho:
// a arte reduz para a altura da área e o QR fica com a altura da área.
// Código de barras legível: a sobra de largura da área (`extra`) vai toda para o espaço do código de
// barras — o que fica à direita de `split` (mm da arte: código do pedido, "Leia o QR Code") anda
// para a direita, e o código de barras sai maior (barras mais largas e altura da área toda).
export const MESA_BARCODE = { split: 168, left: 107.19, maxModule: 0.45, margin: 0.25 };
export function mesaHeaderPlace(slot, artW, artH, gap = 3) {
  const H = mesaHeader(slot), s = H.h / artH, qr = H.h, g = gap * s;
  const extra = Math.max(0, H.w - (artW * s + g + qr)), x = H.x;
  return { x, y: H.y, s, extra, split: MESA_BARCODE.split, qr: { x: x + artW * s + extra + g, y: H.y, size: qr } };
}

// Onde vai o código de barras grande do cabeçalho da mesa (mm na folha), para `width` módulos (com a
// zona de silêncio): o maior módulo que cabe no espaço, até maxModule, centralizado no espaço.
export function mesaBarcodeBox(pl, width, artH) {
  const B = MESA_BARCODE, k = pl.s;
  const left = pl.x + B.left * k, right = pl.x + B.split * k + pl.extra - 1;
  const m = Math.min(B.maxModule, (right - left) / width);
  return { x: (left + right) / 2 - (width * m) / 2, y: pl.y + B.margin, m, h: artH * k - 2 * B.margin, slot: { left, right } };
}

// Medida de uma linha com emoji: cada emoji é um quadrado um pouco mais alto que a maiúscula.
// `split(texto)` separa em trechos { text, emoji }. Devolve também `parts`, com a posição de cada trecho
// (tamanho 1): x = origem do texto ou lado esquerdo do emoji; top = altura do topo acima da linha de base.
export const measureComEmoji = (measure, split) => t => {
  const segs = split(t);
  if (!segs.some(s => s.emoji)) return measure(segs.map(s => s.text).join(""));
  const cap = measure("H").ascent, side = cap * 1.2, top = cap * 1.1, gap = cap * 0.22;
  let pen = 0, ascent = 0, descent = 0;
  const parts = [];
  for (const s of segs) {
    const text = s.text.trim();
    if (!text) continue;
    const m = s.emoji ? { left: 0, right: side, ascent: top, descent: side - top } : measure(text);
    if (!(m.right > m.left)) continue;
    if (parts.length) pen += gap;
    parts.push(s.emoji ? { emoji: s.text, x: pen, top, side } : { text, x: pen - m.left });
    pen += m.right - m.left;
    ascent = Math.max(ascent, m.ascent); descent = Math.max(descent, m.descent);
  }
  return { left: 0, right: pen, ascent, descent, parts };
};

// Encaixa o nome (1 ou mais linhas) para ocupar a área W × H o máximo possível, pelo contorno real
// das letras. `measure(texto)` devolve { left, right, ascent, descent } para tamanho 1.
// Devolve o tamanho e, para cada linha, x e a linha de base a partir do canto de cima à esquerda.
// `maxH` (opcional): altura máxima das letras de cada linha (do topo à base do desenho), nas mesmas
// unidades de W e H — segura os nomes curtos, que senão cresceriam até a altura toda da célula.
export function fitLines(lines, measure, W, H, gap = 0.15, maxH = Infinity) {
  const ms = lines.map(t => ({ t, ...measure(t) })).filter(m => m.right > m.left);
  if (!ms.length) return { size: 0, items: [] };
  const sumH = ms.reduce((s, m) => s + m.ascent + m.descent, 0) + (ms.length - 1) * gap;
  const size = Math.min(...ms.map(m => W / (m.right - m.left)), H / sumH, ...ms.map(m => maxH / (m.ascent + m.descent)));
  let y = (H - size * sumH) / 2;
  const items = ms.map(m => {
    const baseline = y + m.ascent * size;
    y = baseline + (m.descent + gap) * size;
    return { text: m.t, x: (W - (m.right - m.left) * size) / 2 - m.left * size, baseline, h: (m.ascent + m.descent) * size, ...(m.parts ? { parts: m.parts } : {}) };
  });
  return { size, items };
}

// Vários layouts (de 10 cartelas) um embaixo do outro na mesma página: a bolinha de cima do layout
// seguinte fica MESA_GAP mm abaixo da bolinha de baixo do anterior (de borda a borda).
export const MESA_GAP = 40;
export const MESA_LAYOUTS_PER_PDF = 10;
const dotTop = Math.min(...MESA.dots.map(d => d[1])) - MESA.dot / 2;
const dotBottom = Math.max(...MESA.dots.map(d => d[1])) + MESA.dot / 2;
export const MESA_LAYOUT_PITCH = dotBottom - dotTop + MESA_GAP; // distância entre o topo de um layout e o do seguinte
export const mesaLayoutY = k => k * MESA_LAYOUT_PITCH;
export const mesaPageHeight = n => mesaLayoutY(Math.max(1, n) - 1) + MESA.page.h;

// Grupos (na ordem dada) que somam o mais perto possível de `alvo`, sem passar: { soma, idx }.
function combinar(tamanhos, ordem, alvo) {
  const melhor = new Array(alvo + 1).fill(null);
  melhor[0] = [];
  for (const i of ordem) {
    if (melhor[alvo]) break;
    for (let v = alvo; v >= tamanhos[i]; v--) if (!melhor[v] && melhor[v - tamanhos[i]]) melhor[v] = [...melhor[v - tamanhos[i]], i];
  }
  let soma = alvo;
  while (!melhor[soma]) soma--;
  return { soma, idx: melhor[soma] };
}

// Uma tentativa de montagem no menor número de layouts possível. `preferir` ordena os kits a tentar primeiro.
function montarKits(groups, size, preferir, maiorPrimeiro) {
  const total = groups.reduce((n, g) => n + g.length, 0), layouts = [];
  let resto = [...groups], folga = Math.ceil(total / size) * size - total, divididos = 0, continua = null;
  while (resto.length || continua) {
    // Cada layout começa pela continuação de um kit dividido ou pelo próximo da fila (ou o maior).
    let primeiro = continua;
    if (!primeiro) primeiro = resto.splice(maiorPrimeiro ? resto.reduce((m, g, i) => (g.length > resto[m].length ? i : m), 0) : 0, 1)[0];
    const veioDividido = !!continua, tam = resto.map(g => g.length), ordem = tam.map((_, i) => i);
    continua = null;
    if (preferir) ordem.sort((a, b) => preferir(tam[a], tam[b]) || a - b);
    const { idx } = combinar(tam, ordem, size - primeiro.length), usados = new Set(idx);
    const cur = [primeiro, ...resto.filter((_, i) => usados.has(i))];
    resto = resto.filter((_, i) => !usados.has(i));
    const vazio = size - cur.reduce((n, g) => n + g.length, 0);
    if (vazio <= folga) folga -= vazio;
    else {
      // Esse buraco custaria um layout a mais: um kit só é dividido aqui, e continua no layout seguinte.
      const k = resto.reduce((m, g, i) => (g.length > resto[m].length ? i : m), 0), [g] = resto.splice(k, 1);
      cur.push(g.slice(0, vazio)); continua = g.slice(vazio); divididos++;
    }
    layouts.push({ grupos: cur, ligado: veioDividido });
  }
  return { layouts, divididos };
}

// Distribui os pedidos nos layouts de `size` cartelas gastando o mínimo de layouts possível. Os pedidos do
// mesmo kit (mesma chave, ex.: 2612066BSU2K6K_1 e _2) ficam juntos: procura a combinação de kits que fecha
// cada layout. Só quando nenhuma fecha, e o buraco custaria um layout inteiro a mais, um kit é dividido entre
// dois layouts seguidos, no mesmo PDF (`perPdf` layouts). Devolve a lista de layouts (cada um, a lista de pedidos).
export function packKits(pages, keyOf, size = MESA_SLOTS, perPdf = MESA_LAYOUTS_PER_PDF) {
  const groups = [], byKey = new Map();
  for (const p of pages) {
    const k = keyOf(p);
    if (k && byKey.has(k)) byKey.get(k).push(p);
    else { const g = [p]; groups.push(g); if (k) byKey.set(k, g); }
  }
  const kits = groups.flatMap(g => { const parts = []; for (let i = 0; i < g.length; i += size) parts.push(g.slice(i, i + size)); return parts; });
  const maior = (a, b) => b - a, impar = (a, b) => b % 2 - a % 2 || b - a;
  let melhor = null;
  for (const m of [false, true]) for (const p of [null, maior, impar]) {
    const t = montarKits(kits, size, p, m);
    if (!melhor || t.divididos < melhor.divididos) melhor = t;
  }
  // Layouts ligados por um kit dividido andam juntos e não ficam em PDFs diferentes, se der.
  const blocos = [];
  for (const l of melhor.layouts) if (l.ligado) blocos.at(-1).push(l.grupos); else blocos.push([l.grupos]);
  const out = [];
  while (blocos.length) {
    const livre = perPdf - (out.length % perPdf), i = blocos.findIndex(b => b.length <= livre);
    out.push(...blocos.splice(Math.max(0, i), 1)[0]);
  }
  // Dentro do layout, se der, cada fileira fecha com kits inteiros, para as cartelas ficarem lado a lado.
  const fileira = size / 2;
  return out.map(gs => {
    const { soma, idx } = Number.isInteger(fileira) ? combinar(gs.map(g => g.length), gs.map((_, i) => i), fileira) : { soma: 0, idx: [] };
    return (soma === fileira ? [...gs.filter((_, i) => idx.includes(i)), ...gs.filter((_, i) => !idx.includes(i))] : gs).flat();
  });
}
