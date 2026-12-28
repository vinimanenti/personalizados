// Etiquetas de nome (ex.: "Ana Paula" em Great Vibes + "MADRINHA" em Times).
// Tudo em milímetros, eixo Y para baixo. O texto vira curvas (paths), então o
// PDF/SVG não depende da fonte instalada e a medida é exatamente a tinta impressa.

import { hexToRgb } from "./emoji-art.mjs";
import { barcodeText, code128Bars, QUIET } from "../../shared/barcode.mjs";

export const PT_TO_MM = 25.4 / 72;

export const DEFAULT_OPTS = {
  sheetW: 290,      // largura da folha (mm)
  maxSheetH: 0,     // altura máxima por folha (mm); 0 = rolo contínuo
  margin: 0,        // margem da folha (mm)
  centerGap: 3,     // faixa sem impressão no meio da largura, para cortar a folha ao meio (mm); 0 = sem faixa
  gap: 6,           // espaço entre etiquetas (mm), medido na tinta
  nameFont: "greatvibes", // fonte do nome (ver NAME_FONTS em NameLabels.jsx)
  nameSize: 32,     // pt
  roleSize: 11,     // pt
  roleGap: 4,       // linha de base do nome → topo da função (mm)
  roleClear: 1,     // folga mínima entre a perna das letras (J, g, p…) e a função (mm)
  roleUpper: true,
  overprint: true,  // "Impressão sobreposta do preenchimento" no PDF
  letter: "black",  // "black" = CMYK 100/100/100/100 + Branco + Verniz; "white" = Branco + Verniz; "color" = CMYK `cmyk` + Branco + Verniz
  cmyk: [0, 100, 100, 0], // cor da letra quando letter = "color" (C, M, Y, K em %)
  whiteLayer: true,
  varnishLayer: true,
  whiteSpot: "TOYO 0024pc*",
  varnishSpot: "TOYO 0044pc*",
  defaultRole: "",
  lines: 2,         // 2 = nome / função; 3 = linha de cima (Times) / nome / linha de baixo (Times)
  defaultTop: "",   // linha de cima quando a linha da lista não traz uma
  topSize: 11,      // pt (Times)
  topGap: 3,        // linha de base da linha de cima → topo das letras do nome logo abaixo (mm)
  copies: 1,
  orderCode: "",    // código do pedido: vai no cabeçalho de cada folha (texto + código de barras)
  store: "",        // loja do pedido, no cabeçalho
  codeSize: 10,     // pt (Times)
  emojiScale: 0.6,  // tamanho do emoji em relação ao texto
  optimize: true,   // reordena e gira nomes (em pé) quando isso gasta menos material
};

// Separadores entre as partes de uma linha: " - ", ";", "|" ou tab.
export const PART_SEP = /\s+[-–—]\s+|\s*[;|\t]\s*/;

// Qual parte da linha é o nome: com 3 linhas e 3 partes ("Cima - Nome - Baixo") é a do meio.
export const nameIndex = (parts, lines) => (lines === 3 && parts.length >= 3 ? 1 : 0);

// 2 linhas: "Ana Paula - Madrinha", "Ana Paula; Madrinha", "Ana Paula | Madrinha", tab.
// 3 linhas: "Cima - Nome - Baixo"; com 2 partes é "Nome - Baixo" e com 1 só o nome (o resto vem
// dos padrões). Sufixo " x3" repete a etiqueta.
export function parseEntries(text, { defaultRole = "", defaultTop = "", lines = 2, copies = 1, roleUpper = true } = {}) {
  const out = [];
  const up = s => (roleUpper ? s.toLocaleUpperCase("pt-BR") : s);
  for (const raw of String(text || "").split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    let qty = 1;
    const q = line.match(/\s+x\s*(\d+)$/i);
    if (q) { qty = Math.max(1, parseInt(q[1], 10)); line = line.slice(0, q.index).trim(); }
    const parts = line.split(PART_SEP).map(s => s.trim());
    const ni = nameIndex(parts, lines);
    const name = parts[ni];
    if (!name) continue;
    const rest = parts.slice(ni + 1).join(" ");
    const entry = { name, role: up(rest || defaultRole.trim()) };
    if (lines === 3) entry.top = up(ni ? parts[0] : defaultTop.trim());
    for (let i = 0; i < qty * Math.max(1, copies | 0); i++) out.push({ ...entry });
  }
  return out;
}

// Emojis (com tom de pele, ZWJ 👨‍👩‍👧 e bandeiras) viram trechos separados: no lugar deles fica um
// quadrado reservado, preenchido depois com o desenho colorido (ver emoji-art.mjs).
const EMOJI_RE = /(\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic}\uFE0F?)*|[\u{1F1E6}-\u{1F1FF}]{2})/u;
export const hasEmoji = text => EMOJI_RE.test(String(text || ""));
export function splitEmoji(text) {
  return String(text).split(EMOJI_RE).map((t, i) => ({ text: t, emoji: i % 2 === 1 })).filter(s => s.text);
}
export const emojisIn = text => splitEmoji(text).filter(s => s.emoji).map(s => s.text);

// Ícones (emojis) no nome do lápis: tirar todos, ou pôr um antes/depois (trocando o que já houver).
export const stripIcons = name => splitEmoji(name).filter(s => !s.emoji).map(s => s.text).join("").replace(/\s+/g, " ").trim();
export function setIcon(name, icon, pos = "after") {
  const base = stripIcons(name);
  if (!base) return name;
  return pos === "before" ? `${icon} ${base}` : `${base} ${icon}`;
}
// Aplica `fn` só ao nome de cada linha da lista, mantendo o "; quantidade".
export function mapListNames(text, fn) {
  return String(text).split(/\r?\n/).map(line => {
    const m = line.match(/^(.*?)(\s*[;|\t].*)?$/);
    return m[1].trim() ? fn(m[1]) + (m[2] || "") : line;
  }).join("\n");
}

// Converte uma linha de texto em path SVG (mm) centralizado em x = 0, linha de base em y = baseY.
// Cada emoji ocupa um quadrado de lado `emojiScale` × tamanho do texto, apoiado um pouco abaixo da
// linha de base; vai em `emojis` como { seq, x, y (topo), s } para ser desenhado em cores.
function textShape(font, text, sizePt, baseY, emojiScale = 1) {
  if (!text) return null;
  const placed = [], emojis = [];
  const k = (sizePt * PT_TO_MM) / font.unitsPerEm;
  let pen = 0; // mm
  for (const seg of splitEmoji(text)) {
    if (seg.emoji) {
      const s = sizePt * emojiScale * PT_TO_MM;
      emojis.push({ seq: seg.text, x: pen + s * 0.08, y: -s * 0.85, s });
      pen += s * 1.16;
      continue;
    }
    const run = font.layout(seg.text);
    run.glyphs.forEach((g, i) => {
      const p = run.positions[i];
      if (g.id !== 0) placed.push({ g, x: pen + p.xOffset * k, y: p.yOffset * k }); // id 0 = sem desenho na fonte (o "quadradinho")
      pen += p.xAdvance * k;
    });
  }
  const shift = -pen / 2;
  const boxes = [];
  let d = "";
  for (const { g, x, y } of placed) {
    const b = g.bbox;
    if (!g.path.commands.length || b.minX === Infinity) continue;
    d += g.path.scale(k, -k).translate(shift + x, baseY - y).toSVG() + "\n"; // quebra de linha = fim da letra (ver sheetContent)
    boxes.push({ minX: shift + x + b.minX * k, maxX: shift + x + b.maxX * k, minY: baseY - y - b.maxY * k, maxY: baseY - y - b.minY * k });
  }
  const em = emojis.map(e => ({ ...e, x: shift + e.x, y: baseY + e.y }));
  for (const e of em) boxes.push({ minX: e.x, maxX: e.x + e.s, minY: e.y, maxY: e.y + e.s });
  if (!boxes.length) return null;
  return {
    d, emojis: em, boxes,
    minX: Math.min(...boxes.map(b => b.minX)), maxX: Math.max(...boxes.map(b => b.maxX)),
    minY: Math.min(...boxes.map(b => b.minY)), maxY: Math.max(...boxes.map(b => b.maxY)),
  };
}

// Uma etiqueta: nome com linha de base em y = 0, função centralizada abaixo e, com 3 linhas,
// a linha de cima centralizada acima.
export function buildLabel(entry, fonts, opts) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const name = textShape(fonts.name, entry.name, o.nameSize, 0, o.emojiScale);
  const capH = ((fonts.role["OS/2"]?.capHeight || fonts.role.capHeight || fonts.role.unitsPerEm * 0.66) / fonts.role.unitsPerEm) * o.roleSize * PT_TO_MM;
  // Se uma letra do nome desce sobre a área da função (ex.: o J de "Jane"), a função desce junto.
  let roleTop = o.roleGap;
  const probe = name && textShape(fonts.role, entry.role, o.roleSize, 0, o.emojiScale);
  if (probe) {
    for (const g of name.boxes) {
      if (g.maxX > probe.minX - o.roleClear && g.minX < probe.maxX + o.roleClear) roleTop = Math.max(roleTop, g.maxY + o.roleClear);
    }
  }
  const role = textShape(fonts.role, entry.role, o.roleSize, roleTop + capH, o.emojiScale);
  // Linha de cima (3 linhas): fica `topGap` acima da letra mais alta do nome que está embaixo dela
  // (ex.: o "P" de "Paula"), descontando o que ela própria desce abaixo da linha de base.
  let top = null;
  const topProbe = entry.top && textShape(fonts.role, entry.top, o.topSize, 0, o.emojiScale);
  if (topProbe) {
    const under = name ? name.boxes.filter(g => g.maxX > topProbe.minX && g.minX < topProbe.maxX) : [];
    const nameTop = under.length ? Math.min(...under.map(g => g.minY)) : name ? name.minY : 0;
    top = textShape(fonts.role, entry.top, o.topSize, nameTop - o.topGap - Math.max(0, topProbe.maxY), o.emojiScale);
  }
  const parts = [top, name, role].filter(Boolean);
  if (!parts.length) return null;
  return {
    entry,
    d: parts.map(p => p.d).join(""),
    emojis: parts.flatMap(p => p.emojis),
    minX: Math.min(...parts.map(p => p.minX)),
    maxX: Math.max(...parts.map(p => p.maxX)),
    minY: Math.min(...parts.map(p => p.minY)),
    maxY: Math.max(...parts.map(p => p.maxY)),
  };
}

// ─── Lápis DTF UV: um nome por etiqueta, até 2 linhas, largura máxima ───

// Cores prontas (CMYK em %), usadas na "Cor da letra" e na cor de cada nome.
export const COLOR_PRESETS = [
  ["Vermelho", [0, 100, 100, 0]],
  ["Azul marinho", [100, 80, 0, 30]],
  ["Dourado", [0, 25, 70, 20]],
  ["Rosé", [0, 40, 30, 5]],
  ["Verde", [80, 0, 100, 20]],
  ["Rosa", [0, 60, 0, 0]],
];
const slug = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, "");
// Cores que cada nome pode ter; `ink` vai em box.ink (ver letterCmyk). Sem cor = a "Cor da letra" do pedido.
export const PENCIL_COLORS = [
  { key: "preta", label: "Preta", ink: { letter: "black" } },
  { key: "branca", label: "Branca", ink: { letter: "white" } },
  ...COLOR_PRESETS.map(([label, cmyk]) => ({ key: slug(label), label, ink: { letter: "color", cmyk } })),
];
export const pencilInk = key => PENCIL_COLORS.find(c => c.key === key)?.ink || null;

// Nome com "Metade em" outra cor: a quantidade se divide (a 1ª cor fica com a sobra, se for ímpar).
export function expandPencilRows(rows) {
  return rows.filter(r => r.name?.trim()).flatMap(r => {
    const qty = Math.max(0, r.qty | 0);
    if (!r.color2) return [{ name: r.name.trim(), qty, color: r.color || "" }];
    return [{ name: r.name.trim(), qty: Math.ceil(qty / 2), color: r.color || "" }, { name: r.name.trim(), qty: Math.floor(qty / 2), color: r.color2 }];
  }).filter(r => r.qty > 0);
}

// Lista: um nome por linha, todos na cor do pedido; depois de ";" (ou tab ou "|") pode vir a
// quantidade daquele nome ("Bia; 100" ou "Bia | x100"). Sem quantidade, usa `defQty`.
// Devolve { rows, errors } — errors lista o que veio depois do ";" e não é número.
export function parsePencilList(text, defQty) {
  const rows = [], errors = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const [name, ...rest] = raw.split(/\s*[;|\t]\s*/).map(s => s.trim());
    if (!name) continue;
    const row = { name, qty: defQty };
    for (const part of rest.filter(Boolean)) {
      const n = part.match(/^x?\s*(\d+)$/i);
      if (n) row.qty = parseInt(n[1], 10);
      else errors.push(`${name}: "${part}" não é uma quantidade`);
    }
    rows.push(row);
  }
  return { rows, errors };
}

// Divide o nome em até 2 linhas: "-" força a quebra ("Maria - Clara"); sem "-", só quebra se passar de
// `maxW`, no espaço que deixa as duas linhas mais parecidas. `measure(texto)` devolve a largura em mm.
export function pencilLines(text, measure, maxW) {
  const t = String(text || "").trim().replace(/\s+/g, " ");
  if (!t) return [];
  const dash = t.split(/\s*[-–—]\s*/).filter(Boolean);
  if (dash.length > 1) return [dash[0], dash.slice(1).join(" ")];
  if (!maxW || measure(t) <= maxW) return [t];
  const words = t.split(" ");
  if (words.length < 2) return [t];
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
    const w = Math.max(measure(a), measure(b));
    if (!best || w < best.w) best = { w, lines: [a, b] };
  }
  return best.lines;
}

// Etiqueta do lápis: linhas centralizadas, a 1ª com linha de base em y = 0. Se ainda passar de
// `maxWidth` (ou um nome sem espaço for comprido), a fonte diminui até caber (mínimo `minSize`).
// Com `umaLinha`, o nome nunca quebra (o "-" sai escrito) e a fonte diminui só o necessário, de 0,1 em 0,1 pt.
export function buildPencilLabel(text, font, opts) {
  const o = { nameSize: 24, maxWidth: 50, lineGap: 1.1, minSize: 8, emojiScale: DEFAULT_OPTS.emojiScale, upper: false, ...opts };
  const src = o.upper ? String(text).toLocaleUpperCase("pt-BR") : String(text);
  const shape = (t, size, base = 0) => textShape(font, t, size, base, o.emojiScale);
  const width = (t, size) => { const s = shape(t, size); return s ? s.maxX - s.minX : 0; };
  let size = o.nameSize;
  const inteiro = src.trim().replace(/\s+/g, " ");
  const lines = o.umaLinha ? (inteiro ? [inteiro] : []) : pencilLines(src, t => width(t, size), o.maxWidth);
  if (!lines.length) return null;
  if (o.umaLinha && o.maxWidth > 0) {
    const w = width(inteiro, size); // a largura é proporcional ao tamanho
    if (w > o.maxWidth) size = Math.min(size, Math.max(o.minSize, Math.floor((size * o.maxWidth * 10) / w + 1e-6) / 10));
  } else while (size > o.minSize && o.maxWidth > 0 && Math.max(...lines.map(l => width(l, size))) > o.maxWidth) size -= 0.5;
  const step = size * PT_TO_MM * o.lineGap;
  const parts = lines.map((l, i) => shape(l, size, i * step)).filter(Boolean);
  if (!parts.length) return null;
  return {
    entry: { name: text }, size, lines,
    d: parts.map(p => p.d).join(""),
    emojis: parts.flatMap(p => p.emojis),
    minX: Math.min(...parts.map(p => p.minX)), maxX: Math.max(...parts.map(p => p.maxX)),
    minY: Math.min(...parts.map(p => p.minY)), maxY: Math.max(...parts.map(p => p.maxY)),
  };
}

// Código do pedido: caixa no mesmo formato de uma etiqueta (origem na linha de base).
export function buildCode(fonts, opts) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const code = String(o.orderCode || "").trim();
  return code ? textShape(fonts.role, code, o.codeSize, 0) : null;
}

// Cabeçalho de separação (arte CABEÇARIO_DTF do Corel, 285,4 mm): barras de cor nas duas pontas,
// LOJA, CÓDIGO DO PEDIDO e o código de barras do pedido (Code 128, só o número, sem sufixo).
// Medidas em mm, com o topo das barras em y = 0. Em folha mais estreita que a arte, tudo encolhe junto.
export const HEADER = {
  w: 285.37, h: 7.75,
  bar: { w: 1.725, inks: [[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 0, 0], [0, 0, 0, 1]] }, // M, Y, C, K
  store: { x: 21.84, base: 6.69, maxRight: 88 },
  code: { x: 94.49, base: 5.71, maxRight: 142 }, // até 142 mm: não invade a faixa de corte do meio (143,5–146,5 mm)
  barcode: { cx: 177.82, y: 1.06, h: 5.67, maxW: 60.16, module: 0.4 },
  sizePt: 13.8, // Montserrat Bold
};

// Texto da fonte do cabeçalho com a tinta começando em `left`, encolhendo até caber em `maxW`.
// Devolve o path e a caixa da tinta (para o retângulo de Branco por baixo).
function headerText(font, text, sizePt, left, base, maxW) {
  let size = sizePt, t = textShape(font, text, size, base);
  while (t && t.maxX - t.minX > maxW && size > 5) { size -= 0.25; t = textShape(font, text, size, base); }
  if (!t) return { d: "", box: null };
  const dx = left - t.minX;
  return { d: mapPath(t.d, (x, y) => [x + dx, y]), box: { x: left, y: t.minY, w: t.maxX - t.minX, h: t.maxY - t.minY } };
}
// Folga do retângulo de Branco em volta do código do pedido e do código de barras (mm).
export const HEADER_WHITE_PAD = 1;

const rectPath = (x, y, w, h) => `M${fmt(x)} ${fmt(y)}L${fmt(x + w)} ${fmt(y)}L${fmt(x + w)} ${fmt(y + h)}L${fmt(x)} ${fmt(y + h)}Z`;

// Caixa do cabeçalho no formato de `buildCode` (d = tudo o que sai em preto) + `bars` coloridas.
// Sem a fonte do cabeçalho (`fonts.header`), cai no código simples em Times.
export function buildHeader(fonts, opts) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const code = String(o.orderCode || "").trim(), store = String(o.store || "").trim();
  if (!code && !store) return null;
  if (!fonts.header) return buildCode(fonts, o);
  const W = o.sheetW - 2 * o.margin, H = HEADER, s = Math.min(1, W / H.w);
  let d = "";
  // Bobina transparente: retângulo de Branco por baixo do código do pedido e do código de barras,
  // para o preto aparecer (sai só na camada Branco; ver sheetContent).
  const white = [], pad = HEADER_WHITE_PAD * s;
  const padBox = b => ({ x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad });
  if (store) d += headerText(fonts.header, store.toUpperCase(), H.sizePt * s, H.store.x * s, H.store.base * s, (H.store.maxRight - H.store.x) * s).d;
  if (code) {
    const t = headerText(fonts.header, code, H.sizePt * s, H.code.x * s, H.code.base * s, (H.code.maxRight - H.code.x) * s);
    d += t.d;
    if (t.box) white.push(padBox(t.box));
  }
  const bc = code128Bars(barcodeText(code));
  if (bc) {
    const m = Math.min(H.barcode.module * s, (H.barcode.maxW * s) / (bc.width - 2 * QUIET));
    const x0 = H.barcode.cx * s - (bc.width * m) / 2;
    for (const b of bc.bars) d += rectPath(x0 + b.x * m, H.barcode.y * s, b.w * m, H.barcode.h * s);
    // inclui a zona de silêncio (QUIET módulos de cada lado), para o leitor ler em cima do branco
    white.push(padBox({ x: x0, y: H.barcode.y * s, w: bc.width * m, h: H.barcode.h * s }));
  }
  const bars = [0, W - H.bar.inks.length * H.bar.w * s].flatMap(x0 => H.bar.inks.map((cmyk, i) => ({ x: x0 + i * H.bar.w * s, y: 0, w: H.bar.w * s, h: H.h * s, cmyk })));
  return { d, bars, white, header: true, minX: 0, maxX: W, minY: 0, maxY: H.h * s };
}

// Encaixe em prateleiras: da esquerda para a direita, linhas alinhadas pela linha de base
// do nome. `gap` é a distância mínima entre a tinta de duas etiquetas vizinhas.
// Recebe caixas { minX, maxX, minY, maxY } (relativas à origem da etiqueta) e devolve
// folhas com { x, y } = posição da origem de cada etiqueta. Com `code`, cada folha
// leva o código no canto superior esquerdo e as etiquetas começam `gap` abaixo dele.
// Faixas da largura onde as etiquetas podem ficar. Com `centerGap`, a folha vira duas metades
// separadas por uma faixa sem impressão no meio (para cortar ali); nenhuma etiqueta atravessa a faixa.
export function sheetLanes(opts) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const usable = o.sheetW - 2 * o.margin, cut = Math.max(0, +o.centerGap || 0);
  if (!cut || cut >= usable) return [{ x0: 0, w: usable }];
  const half = (usable - cut) / 2;
  return [{ x0: 0, w: half }, { x0: half + cut, w: half }];
}

/** Largura útil de uma faixa (a metade da folha, quando há faixa de corte no meio). */
export const laneWidth = opts => Math.max(...sheetLanes(opts).map(l => l.w));

export function packLabels(boxes, opts, code = null) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const usable = o.sheetW - 2 * o.margin;
  const laneDefs = sheetLanes(o);
  const rows = [];
  let row = null;
  const newRow = () => { row = { items: [], lanes: laneDefs.map(l => ({ ...l, used: 0, n: 0 })), up: 0, down: 0, full: false }; rows.push(row); };
  // Lugar da etiqueta na linha atual: a primeira faixa (metade) onde ela ainda cabe.
  const slot = w => row && !row.full ? row.lanes.find(l => (l.n ? l.used + o.gap + w : w) <= l.w + 1e-6) : null;
  for (const box of boxes) {
    const w = box.maxX - box.minX;
    if (box.novaLinha && row?.items.length) newRow(); // montagem alinhada: cada bloco começa numa linha nova
    let lane = slot(w);
    if (!lane) {
      if (!row || row.items.length) newRow();
      lane = slot(w);
    }
    if (lane) {
      if (lane.n) lane.used += o.gap;
      row.items.push({ box, left: lane.x0 + lane.used, lane: row.lanes.indexOf(lane) });
      lane.used += w; lane.n++;
    } else {
      // Mais larga que meia folha: ocupa a linha inteira sozinha (atravessa a faixa de corte).
      row.items.push({ box, left: Math.max(0, (usable - w) / 2), lane: -1 });
      row.full = true;
    }
    row.up = Math.max(row.up, -box.minY);
    row.down = Math.max(row.down, box.maxY);
  }

  // Com faixa de corte, o bloco de etiquetas de cada metade fica centralizado nela: a sobra é
  // dividida igual entre a borda da folha e a faixa (mesmo recuo em todas as linhas da metade).
  if (laneDefs.length > 1) {
    const offsets = laneDefs.map((l, i) => (l.w - Math.max(0, ...rows.map(r => (r.full ? 0 : r.lanes[i].used)))) / 2);
    for (const r of rows) for (const it of r.items) if (it.lane >= 0) it.left += offsets[it.lane];
  }

  const limit = o.maxSheetH > 0 ? o.maxSheetH - 2 * o.margin : Infinity;
  const top = code ? code.maxY - code.minY + (o.orderGap ?? o.gap) : 0; // orderGap: só o Lápis DTF UV separa os dois
  const sheets = [];
  let sheet = null, y = 0;
  for (const r of rows) {
    const h = r.up + r.down;
    if (!sheet || (sheet.placed.length && y + o.gap + h > limit + 1e-6)) {
      sheet = { placed: [], contentH: 0 };
      if (code) sheet.code = { box: code, x: o.margin - code.minX, y: o.margin - code.minY };
      sheets.push(sheet);
      y = top;
    } else if (sheet.placed.length) {
      y += o.gap;
    }
    const base = o.margin + y + r.up;
    for (const it of r.items) {
      sheet.placed.push({ box: it.box, x: o.margin + it.left - it.box.minX, y: base });
    }
    y += h;
    sheet.contentH = y;
  }
  for (const s of sheets) {
    // Centro da faixa de corte (mm, na folha), para a prévia desenhar a linha de corte.
    if (laneDefs.length > 1) s.cutX = o.margin + (laneDefs[0].w + laneDefs[1].x0) / 2;
    s.w = o.sheetW;
    s.h = o.maxSheetH > 0 ? o.maxSheetH : Math.ceil((s.contentH + 2 * o.margin) * 10) / 10;
  }
  return sheets;
}

// Procura o encaixe que gasta menos material: testa a lista como veio e várias combinações de
// "os k nomes mais largos em pé" (girados 90°), sempre agrupando por altura e completando as
// sobras de cada linha. Devolve as caixas na ordem (e rotação) escolhida para packLabels.
// Um nome mais largo que a folha vai em pé sempre que couber assim. Empate fica com a lista original.
export function optimizeLabels(boxes, opts, code = null) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const usable = laneWidth(o); // com faixa de corte, cada metade é uma "linha" independente
  const limit = o.maxSheetH > 0 ? o.maxSheetH - 2 * o.margin - (code ? code.maxY - code.minY + o.gap : 0) : Infinity;
  const W = b => b.maxX - b.minX, H = b => b.maxY - b.minY;
  const rotated = new Map();
  const rot = b => { if (!rotated.has(b)) rotated.set(b, rotateBox(b)); return rotated.get(b); };
  const canRotate = b => H(b) <= usable + 1e-6 && W(b) <= limit + 1e-6;
  // Linhas por "primeiro que couber", da etiqueta mais alta para a mais baixa; devolve a ordem das linhas.
  const firstFit = list => {
    const rows = [];
    for (const b of [...list].sort((a, c) => H(c) - H(a) || W(c) - W(a))) {
      const w = W(b);
      const row = rows.find(r => r.w + o.gap + w <= usable + 1e-6);
      if (row) { row.items.push(b); row.w += o.gap + w; } else rows.push({ items: [b], w });
    }
    return rows.flatMap(r => r.items);
  };
  const score = order => { const sheets = packLabels(order, o, code); return sheets.length * 1e7 + sheets.reduce((sum, s) => sum + s.contentH, 0); };
  const forced = new Set(boxes.filter(b => W(b) > usable + 1e-6 && canRotate(b)));
  const wide = boxes.filter(b => !forced.has(b) && canRotate(b) && W(b) !== H(b)).sort((a, c) => W(c) - W(a));
  const steps = wide.length <= 48 ? wide.map((_, i) => i + 1) : Array.from({ length: 48 }, (_, i) => Math.round(((i + 1) * wide.length) / 48));
  let best = forced.size ? null : { order: boxes, value: score(boxes), turned: 0 };
  for (const k of [0, ...new Set(steps)]) {
    const up = new Set([...forced, ...wide.slice(0, k)]);
    const tall = boxes.filter(b => up.has(b)).map(rot), flat = boxes.filter(b => !up.has(b));
    for (const order of [[...firstFit(tall), ...firstFit(flat)], firstFit([...tall, ...flat])]) {
      const value = score(order);
      if (!best || value < best.value - 1e-6 || (Math.abs(value - best.value) < 1e-6 && up.size < best.turned)) best = { order, value, turned: up.size };
    }
  }
  return best.order;
}

const fmt = n => +n.toFixed(3);

const svgPath = p => `<path transform="translate(${fmt(p.x)} ${fmt(p.y)})" d="${p.box.d}"/>`;

// Emojis de todas as etiquetas da folha, já na posição da folha (mm).
export const sheetEmojis = sheet => sheet.placed.flatMap(p => (p.box.emojis || []).map(e => ({ ...e, x: p.x + e.x, y: p.y + e.y })));

// Aplica `f(x, y) → [x, y]` a todos os pontos de um path absoluto M/L/Q/C/Z (fontkit, emoji-art).
// As quebras de linha entre as letras são mantidas.
export function mapPath(d, f) {
  if (d.includes("\n")) return d.split("\n").map(p => mapPath(p, f)).join("\n");
  const t = d.match(/[MLQCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  let out = "", i = 0;
  while (i < t.length) {
    const c = t[i++].toUpperCase();
    const n = { M: 1, L: 1, Q: 2, C: 3, Z: 0 }[c] ?? 0;
    const pts = [];
    for (let k = 0; k < n; k++) { const [x, y] = f(parseFloat(t[i++]), parseFloat(t[i++])); pts.push(`${fmt(x)} ${fmt(y)}`); }
    out += c + pts.join(" ");
  }
  return out;
}

// Etiqueta girada 90° anti-horário (o texto fica de pé, lido de baixo para cima): (x, y) → (y, −x).
// Os emojis giram junto (`rot` faz o desenho girar dentro do quadrado deles).
export function rotateBox(box) {
  return {
    ...box, rot: true,
    d: mapPath(box.d, (x, y) => [y, -x]),
    emojis: (box.emojis || []).map(e => ({ ...e, x: e.y, y: -e.x - e.s, rot: true })),
    minX: box.minY, maxX: box.maxY, minY: -box.maxX, maxY: -box.minX,
  };
}
const emojiShapeD = (e, s) => (e.rot ? mapPath(s.d, (u, v) => [v, 1 - u]) : s.d);

// `art`: Map emoji → [{ d, fill }] (coordenadas 0–1), de emoji-art.mjs. Emoji ainda não carregado não aparece.
export function sheetToSvg(sheet, { fill = "#000", codeFill = "#000", art = null, guides = false, linhas = [] } = {}) {
  const bars = sheet.code?.box.bars ? `<g transform="translate(${fmt(sheet.code.x)} ${fmt(sheet.code.y)})">${sheet.code.box.bars.map(b => `<rect x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.w)}" height="${fmt(b.h)}" fill="${cmykToHex(b.cmyk)}"/>`).join("")}</g>` : "";
  const code = sheet.code ? `<g fill="${codeFill}">${svgPath(sheet.code)}</g>${bars}` : "";
  const emojis = sheetEmojis(sheet).map(e => {
    const shapes = art?.get(e.seq);
    return shapes ? `<g transform="translate(${fmt(e.x)} ${fmt(e.y)}) scale(${fmt(e.s)})">${shapes.map(s => `<path fill="${s.fill}" d="${emojiShapeD(e, s)}"/>`).join("")}</g>` : "";
  }).join("");
  // Artes enviadas (art-upload.mjs): a prévia da arte no lugar de cada cópia.
  const arts = sheet.placed.filter(p => p.box.art && p.box.preview).map(({ x, y, box: b }) => b.rot
    ? `<image transform="translate(${fmt(x)} ${fmt(y)}) rotate(-90)" width="${fmt(b.ow)}" height="${fmt(b.oh)}" preserveAspectRatio="none" href="${b.preview}"/>`
    : `<image x="${fmt(x)}" y="${fmt(y - b.h)}" width="${fmt(b.w)}" height="${fmt(b.h)}" preserveAspectRatio="none" href="${b.preview}"/>`).join("");
  // Etiqueta com cor própria (`box.ink`, ver letterCmyk) leva o seu fill; as outras herdam `fill`.
  const texts = sheet.placed.filter(p => !p.box.art).map(p => {
    if (!p.box.ink) return svgPath(p);
    const c = letterCmyk(p.box.ink);
    return svgPath(p).replace("<path ", `<path fill="${c ? cmykToHex(c) : "#fff"}" `);
  }).join("");
  // Linha de corte (só na prévia): tracejada no meio da faixa sem impressão.
  const cut = guides && sheet.cutX ? `<line x1="${fmt(sheet.cutX)}" y1="0" x2="${fmt(sheet.cutX)}" y2="${sheet.h}" stroke="#e5484d" stroke-width="0.35" stroke-dasharray="2 1.5"/>` : "";
  // Guias de corte (só na prévia; no arquivo saem separadas, ver lapis-guias.mjs).
  const guias = linhas.length ? `<path d="${linhas.map(l => `M${fmt(l.x1)} ${fmt(l.y1)}L${fmt(l.x2)} ${fmt(l.y2)}`).join("")}" fill="none" stroke="#e5489d" stroke-width="0.25"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sheet.w}mm" height="${sheet.h}mm" viewBox="0 0 ${sheet.w} ${sheet.h}">${code}<g fill="${fill}">${texts}</g>${emojis}${arts}${cut}${guias}</svg>`;
}

// Camadas do RIP, na ordem em que são impressas: CMYK > Branco > Verniz.
// `cs` é o nome do recurso de espaço de cor da página (null = processo CMYK com `cmyk`, 0–1).
export function letterCmyk(o) {
  if (o.letter === "white") return null;
  if (o.letter === "color") return (o.cmyk || DEFAULT_OPTS.cmyk).map(v => Math.min(100, Math.max(0, +v || 0)) / 100);
  return [1, 1, 1, 1];
}

export function pdfLayers(o) {
  const out = [];
  const cmyk = letterCmyk(o);
  if (cmyk) out.push({ key: "cmyk", label: `CMYK ${cmyk.map(v => Math.round(v * 100)).join("/")}`, cs: null, cmyk });
  if (o.whiteLayer) out.push({ key: "white", label: o.whiteSpot, cs: "CSWhite", spot: o.whiteSpot, alt: [0, 0, 0, 0.15] });
  if (o.varnishLayer) out.push({ key: "varnish", label: o.varnishSpot, cs: "CSVarnish", spot: o.varnishSpot, alt: [0, 0, 0.3, 0] });
  return out;
}

// Path SVG absoluto (M/L/Q/C/Z, como o fontkit gera) → operadores de caminho do PDF.
// (tx, ty) e o path em mm com Y para baixo (path multiplicado por `scale`); a saída em pt com Y para
// cima, numa página de altura pageH pt.
export function svgPathToPdf(d, tx, ty, pageH, scale = 1) {
  const MM = 72 / 25.4;
  const X = x => fmt((tx + x * scale) * MM), Y = y => fmt(pageH - (ty + y * scale) * MM);
  const t = d.match(/[MLQCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  let i = 0, cx = 0, cy = 0;
  const out = [];
  const n = () => parseFloat(t[i++]);
  while (i < t.length) {
    const c = t[i++].toUpperCase();
    if (c === "M" || c === "L") { cx = n(); cy = n(); out.push(`${X(cx)} ${Y(cy)} ${c === "M" ? "m" : "l"}`); }
    else if (c === "C") { const v = [n(), n(), n(), n(), n(), n()]; out.push(`${X(v[0])} ${Y(v[1])} ${X(v[2])} ${Y(v[3])} ${X(v[4])} ${Y(v[5])} c`); cx = v[4]; cy = v[5]; }
    else if (c === "Q") {
      const qx = n(), qy = n(), x = n(), y = n();
      out.push(`${X(cx + (2 / 3) * (qx - cx))} ${Y(cy + (2 / 3) * (qy - cy))} ${X(x + (2 / 3) * (qx - x))} ${Y(y + (2 / 3) * (qy - y))} ${X(x)} ${Y(y)} c`);
      cx = x; cy = y;
    } else if (c === "Z") out.push("h");
  }
  return out.map(l => l + "\n").join("");
}

// Conteúdo da página: cada camada repete as mesmas letras, por cima da anterior.
// Só as camadas spot (Branco, Verniz) levam sobreposição (gs); o CMYK fica sem.
// O código do pedido sai em preto puro (só K) na camada CMYK, sem Branco e sem Verniz.
// `oy` desloca a folha para baixo (mm), para empilhar várias numa página só.
// Emojis (`art`, ver sheetToSvg) saem nas cores originais logo depois da camada CMYK, sem sobreposição;
// nas camadas Branco e Verniz entra a silhueta deles, como máscara.
// Artes enviadas (`artRes`: Map artId → { color, form: { w, h } | null, mask }, nomes de XObject da
// página): a arte sai nas cores dela depois da camada CMYK, sem sobreposição; no Branco e no Verniz
// entra a máscara 1 bit do contorno (`mask`) ou, sem ela, o retângulo da cópia.
// `leve`: cada desenho repetido sai com as mesmas coordenadas e só a posição (cm) muda. A impressão é a
// mesma e o arquivo comprimido fica dezenas de vezes menor.
export function sheetContent(sheet, layers, pageH, gs, oy = 0, art = null, artRes = null, leve = false) {
  // Nomes repetidos: os desenhos grandes vão letra por letra, em blocos menores que a janela da compressão (32 KB).
  const BLOCO = 12000;
  const etiquetas = lista => {
    if (!leve) return lista.map(p => desenho(p.box.d, p.x, p.y + oy)).join("");
    const porDesenho = new Map();
    for (const p of lista) { if (!porDesenho.has(p.box.d)) porDesenho.set(p.box.d, []); porDesenho.get(p.box.d).push(p); }
    let out = "";
    for (const [d, copias] of porDesenho) {
      const blocos = [];
      for (const letra of d.split("\n").filter(Boolean)) {
        if (blocos.length && blocos.at(-1).length + letra.length <= BLOCO) blocos[blocos.length - 1] += letra;
        else blocos.push(letra);
      }
      for (const b of blocos) for (const p of copias) out += desenho(b, p.x, p.y + oy);
    }
    return out;
  };
  const feitos = new Map();
  const desenho = (d, x, y, scale = 1) => {
    if (!leve) return svgPathToPdf(d, x, y, pageH, scale) + "f\n";
    const chave = `${scale}|${d}`, MMd = 72 / 25.4;
    if (!feitos.has(chave)) feitos.set(chave, svgPathToPdf(d, 0, 0, 0, scale) + "f\nQ\n");
    return `q\n1 0 0 1 ${fmt(x * MMd)} ${fmt(pageH - y * MMd)} cm\n${feitos.get(chave)}`;
  };
  const codePath = sheet.code ? svgPathToPdf(sheet.code.box.d, sheet.code.x, sheet.code.y + oy, pageH) + "f\n" : "";
  const paths = etiquetas(sheet.placed.filter(p => !p.box.art));
  const arts = sheet.placed.filter(p => p.box.art && artRes?.get(p.box.artId)).map(p => {
    const MM = 72 / 25.4, r = artRes.get(p.box.artId), b = p.box;
    const x = p.x * MM, y = pageH - (p.y + oy) * MM, w = b.w * MM, h = b.h * MM; // lugar na folha
    // Leva o quadrado da arte (sx × sy unidades) para o lugar; girada = 90° anti-horário
    // (o topo da arte fica do lado esquerdo).
    const cm = (sx, sy) => (b.rot
      ? [0, h / sx, -w / sy, 0, x + w, y]
      : [w / sx, 0, 0, h / sy, x, y]).map(fmt).join(" ") + " cm";
    return {
      color: `q\n${r.form ? cm(r.form.w, r.form.h) : cm(1, 1)}\n/${r.color} Do\nQ\n`,
      mask: r.mask ? `q\n${cm(1, 1)}\n/${r.mask} Do\nQ\n` : `${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re\nf\n`,
    };
  });
  const artColor = arts.map(a => a.color).join(""), artMask = arts.map(a => a.mask).join("");
  const emojis = sheetEmojis(sheet).map(e => ({ e, shapes: art?.get(e.seq) })).filter(x => x.shapes);
  const emojiPath = (e, s) => desenho(emojiShapeD(e, s), e.x, e.y + oy, e.s);
  const masks = emojis.map(({ e, shapes }) => shapes.map(s => emojiPath(e, s)).join("")).join("");
  const color = emojis.length ? `q\n${emojis.map(({ e, shapes }) => shapes.map(s => `${hexToRgb(s.fill).map(fmt).join(" ")} rg\n${emojiPath(e, s)}`).join("")).join("")}Q\n` : "";
  const fill = l => l.cs ? `/${l.cs} cs 1 scn` : `${(l.cmyk || [1, 1, 1, 1]).map(fmt).join(" ")} k`;
  const layer = l => ["q", gs && l.spot && `/${gs} gs`, fill(l)].filter(Boolean).join("\n") + "\n" + paths + (l.spot ? masks + artMask : "") + (l.key === "white" ? headerWhite(sheet, oy, pageH) : "") + "Q\n";
  const spots = layers.filter(l => l.spot);
  // Camada CMYK: cada etiqueta na cor dela (`box.ink`) ou na do pedido; letra branca não tem CMYK.
  const def = layers.find(l => !l.spot)?.cmyk || null;
  const byInk = new Map();
  for (const p of sheet.placed.filter(p => !p.box.art)) {
    const c = p.box.ink ? letterCmyk(p.box.ink) : def;
    if (!c) continue;
    const k = c.map(fmt).join(" ");
    if (!byInk.has(k)) byInk.set(k, []);
    byInk.get(k).push(p);
  }
  const cmyk = [...byInk].map(([k, ps]) => `q\n${k} k\n${etiquetas(ps)}Q\n`).join("");
  // Barras de cor do cabeçalho: cada uma na sua cor de processo, só na camada CMYK.
  const MMp = 72 / 25.4;
  const barInk = (sheet.code?.box.bars || []).map(b => `${b.cmyk.map(fmt).join(" ")} k\n${fmt((sheet.code.x + b.x) * MMp)} ${fmt(pageH - (sheet.code.y + oy + b.y + b.h) * MMp)} ${fmt(b.w * MMp)} ${fmt(b.h * MMp)} re\nf\n`).join("");
  const codeInk = codePath || barInk ? `q\n${barInk}0 0 0 1 k\n${codePath}Q\n` : "";
  return codeInk + cmyk + color + artColor + spots.map(layer).join("");
}

// Retângulos de Branco do cabeçalho (código do pedido e código de barras), em operadores de PDF.
export function headerWhite(sheet, oy, pageH) {
  const c = sheet.code;
  if (!c?.box?.white?.length) return "";
  const MMp = 72 / 25.4;
  return c.box.white.map(r => `${fmt((c.x + r.x) * MMp)} ${fmt(pageH - (c.y + oy + r.y + r.h) * MMp)} ${fmt(r.w * MMp)} ${fmt(r.h * MMp)} re\nf\n`).join("");
}

// Junta as folhas de vários pedidos uma embaixo da outra, com `gap` mm entre elas.
// Abre página nova quando passa de `maxPageH` mm (o Acrobat não abre página com mais de ~5 m).
export function stackSheets(sheets, { gap = DEFAULT_OPTS.gap, maxPageH = 5000 } = {}) {
  const pages = [];
  let page = null;
  for (const sheet of sheets) {
    if (!page || page.h + gap + sheet.h > maxPageH) {
      page = { w: 0, h: 0, items: [] };
      pages.push(page);
    } else page.h += gap;
    page.items.push({ sheet, oy: page.h });
    page.h += sheet.h;
    page.w = Math.max(page.w, sheet.w);
  }
  return pages;
}

// Cor aproximada para a tela (o RIP usa os valores CMYK de verdade).
export function cmykToHex([c, m, y, k]) {
  const ch = v => Math.round(255 * (1 - v) * (1 - k)).toString(16).padStart(2, "0");
  return `#${ch(c)}${ch(m)}${ch(y)}`;
}
