// Etiquetas de geladinho 3 × 1 cm: pedido → colunas de 100 (um sabor, 2 cartelas de 50) → folha com CutContour.
// A cartela cabe no saquinho de 12 × 18 cm; o cabeçalho fica em cima do pedido, fora das cartelas.
// Sem navegador, testado em tests/geladinho.test.mjs. Medidas em mm, a partir do canto de cima à esquerda.
import { lerNome, lerTexto, lerCodigo } from "./lapis-planilha.mjs";
import { svgPathToPdf } from "./name-labels.mjs";
import { barcodeText, code128Bars } from "../../shared/barcode.mjs";

export const KITS = [100, 200, 500, 1000];
export const LOTE = 100; // etiquetas por sabor
export const MATERIAIS = [["branco", "Vinil Branco"], ["transparente", "Vinil Transparente"]];
export const nomeMaterial = m => (MATERIAIS.find(([k]) => k === m) || ["", "Sem material"])[1];

const limpo = v => String(v ?? "").replace(/[\u00a0\u200b\ufeff]/gu, " ").replace(/\s+/gu, " ").trim();
const chave = v => limpo(v).normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLowerCase().replace(/[^a-z0-9]/gu, "");
export const maiusculas = v => limpo(v).normalize("NFC").toLocaleUpperCase("pt-BR");

// ─── Sabores e quantidades ───

/** "Chocolate, Morango x200\n200 de Uva" → [{ nome, qtd | null }]. "Morango e creme" continua um sabor só. */
export function lerSabores(texto) {
  return String(texto ?? "").split(/[\r\n;,|]+/u).map(limpo).filter(Boolean).map(t => {
    const a = /^(\d{1,2}\.?\d00)\s*(?:un\.?|unid\.?|unidades|etiquetas)?\s*(?:de|do|da|x|-|:)?\s+(\D.*)$/iu.exec(t);
    if (a) return { nome: a[2].trim(), qtd: +a[1].replace(".", "") };
    const c = /^(\d{3})\s*(?:un\.?|unid\.?|unidades|etiquetas)?\s*(?:de|do|da|x|-|:)?\s+(\D.*)$/iu.exec(t);
    if (c) return { nome: c[2].trim(), qtd: +c[1] };
    const n = lerNome(t);
    return { nome: n.name, qtd: n.qty };
  });
}

/** Pedido → { centos: [sabor de cada 100], sabores: [{ nome, qtd }], erros }. Nada é adivinhado: divisão que não fecha vira erro. */
export function conferir({ codigo, material, qtd, sabores }) {
  const erros = [], lista = typeof sabores === "string" ? lerSabores(sabores) : sabores || [];
  if (!limpo(codigo)) erros.push("falta o código do pedido");
  else if (!barcodeText(codigo)) erros.push("o código precisa começar com letra ou número");
  if (!MATERIAIS.some(([k]) => k === material)) erros.push("escolha vinil branco ou transparente");
  const total = Number(qtd), max = total / LOTE;
  if (!Number.isInteger(max) || max < 1 || max > 100) return { centos: [], sabores: lista, erros: [...erros, "a quantidade precisa ser de 100 em 100"] };
  if (!lista.length) return { centos: [], sabores: [], erros: [...erros, "faltam os sabores"] };
  if (lista.length > max) return { centos: [], sabores: lista, erros: [...erros, `${lista.length} sabores, mas ${total} etiquetas permitem até ${max}`] };
  const ruim = lista.find(s => s.qtd != null && (s.qtd < LOTE || s.qtd % LOTE));
  if (ruim) return { centos: [], sabores: lista, erros: [...erros, `${ruim.nome}: ${ruim.qtd} não é múltiplo de 100`] };
  const dados = lista.reduce((s, x) => s + (x.qtd || 0), 0), livres = lista.filter(s => s.qtd == null).length, resto = total - dados;
  if (livres ? resto < livres * LOTE : resto !== 0) return { centos: [], sabores: lista, erros: [...erros, `a soma dos sabores não fecha em ${total}`] };
  if (livres && resto % (livres * LOTE)) return { centos: [], sabores: lista, erros: [...erros, `diga quantas etiquetas de cada sabor (ex.: ${lista[0].nome} x${LOTE * 2})`] };
  const prontos = lista.map(s => ({ nome: s.nome, qtd: s.qtd ?? resto / livres }));
  return { centos: prontos.flatMap(s => Array(s.qtd / LOTE).fill(s.nome)), sabores: prontos, erros };
}
export const saboresTexto = sabores => sabores.map(s => (s.qtd == null ? s.nome : `${s.nome} x${s.qtd}`)).join("\n");

// ─── Planilha ───

const COLUNAS = {
  codigo: ["id", "codigo", "pedido", "codigodopedido", "codigopedido", "iddopedido", "idpedido", "numerodopedido", "orderid", "ordersn"],
  sku: ["sku", "skuproduto", "skuvariacao", "variacao", "nomedavariacao", "referencia", "produto"],
  qtd: ["quantidade", "qtd", "qtde", "etiquetas", "unidades", "kit"], material: ["material", "vinil", "tipo", "cor"],
  obs: ["obs", "observacao", "observacoes"], loja: ["loja"],
  leva: ["levajunto", "maisprodutosnopedido", "maisprodutonopedido", "outrosprodutos"],
};
const lerMaterial = v => { const t = chave(v); const tr = /transp/u.test(t) || /(^|[^a-z])tr([^a-z]|$)/iu.test(v), br = /branc/u.test(t) || /(^|[^a-z])br([^a-z]|$)/iu.test(v); return tr === br ? "" : tr ? "transparente" : "branco"; };
const numeros = v => (String(v ?? "").replace(/(\d)\.(\d{3})(?!\d)/gu, "$1$2").match(/\d+/gu) || []).map(Number);

/**
 * CSV ou texto colado do Sheets → [{ linha, codigo, material, qtd, sabores (texto), obs, loja, leva, erros }].
 * Quantidade de 100 para cima = etiquetas; menor que 100 = quantos kits do SKU ou da variação.
 */
export function lerPlanilha(texto) {
  const linhas = lerTexto(texto);
  if (!linhas.length) return [];
  const mapa = {}, cols = [], qtds = {};
  linhas[0].cols.forEach((t, i) => {
    const k = chave(t), n = /^(?:nome|sabor)(\d{1,2})$/u.exec(k), q = /^(?:qtd|qtde|quantidade)(\d{1,2})$/u.exec(k);
    if (n) cols.push([i, n[1]]); else if (q) qtds[q[1]] = i;
    else if (["nome", "nomes", "sabor", "sabores"].includes(k)) cols.push([i, "1"]);
    else for (const [campo, nomes] of Object.entries(COLUNAS)) if (nomes.includes(k) && mapa[campo] === undefined) mapa[campo] = i;
  });
  if (mapa.codigo === undefined || !cols.length) throw new Error("A primeira linha precisa ter os títulos das colunas, com pelo menos ID e Sabores (ou Nome_1, Nome_2…).");
  const vazio = /^(nao|n|no|false|0|-+)?$/u;
  return linhas.slice(1).map(({ linha, cols: c }) => {
    const v = campo => (mapa[campo] === undefined ? "" : limpo(c[mapa[campo]]));
    const cod = lerCodigo(v("codigo")), extra = [];
    if (v("codigo") && !cod) extra.push("código ilegível na planilha");
    const kit = numeros(v("sku")).filter(n => KITS.includes(n)).at(-1), q = numeros(v("qtd"))[0];
    const qtd = q >= LOTE ? q : kit ? kit * (q || 1) : "";
    const sabores = cols.flatMap(([i, n]) => {
      const lista = lerSabores(c[i]).filter(s => !/^(naoencontrado|notfound|naodetectado|aguardando.*|pendente|semnome)$/u.test(chave(s.nome)));
      const dela = numeros(c[qtds[n]])[0];
      return lista.length === 1 && dela && lista[0].qtd == null ? [{ ...lista[0], qtd: dela }] : lista;
    });
    const p = {
      linha, codigo: cod ? cod.base + (cod.comp ? `_${cod.comp}` : "") : "", material: lerMaterial(v("material")) || lerMaterial(v("sku")), qtd,
      sabores: saboresTexto(sabores), obs: v("obs"), loja: v("loja"), leva: vazio.test(chave(v("leva"))) ? "" : v("leva"),
    };
    return { ...p, erros: [...extra, ...conferir(p).erros] };
  });
}
/** Mesmo pedido, material, quantidade e sabores: é repetido. */
export const assinatura = p => [chave(p.codigo), p.material, p.qtd, ...conferir(p).centos.map(chave).sort()].join("|");

// ─── Folha ───

export const ETQ = { w: 30, h: 10, cols: 5, rows: 10, margem: 2 };
export const SAQUINHO = { w: 180, h: 120 };
const POR_CARTELA = ETQ.cols * ETQ.rows, CARTELAS = LOTE / POR_CARTELA; // 2 cartelas de 50, uma embaixo da outra
const BEIRA = 1.5, CAB = 12, BORDA = 5, ENTRE = 6; // beira da cartela, cabeçalho com o espaço, margem da folha e entre pedidos
export const LARGURA_BOBINA = 1180, COMPRIMENTO_PADRAO = 5000;
/** Medidas da cartela de 50. As etiquetas são encostadas: a mesma linha corta as duas vizinhas. */
export function medidas(larguraMax = LARGURA_BOBINA, comprimentoMax = COMPRIMENTO_PADRAO) {
  const w = ETQ.cols * ETQ.w + 2 * BEIRA, h = ETQ.rows * ETQ.h + 2 * BEIRA;
  const util = Math.min(LARGURA_BOBINA, Number(larguraMax) || LARGURA_BOBINA) - 2 * BORDA, C = Math.min(5000, Number(comprimentoMax) || COMPRIMENTO_PADRAO);
  const alt = CAB + CARTELAS * h;
  return { w, h, alt, util, colunas: Math.max(1, Math.floor(util / w)), linhas: Math.max(1, Math.floor((C - 2 * BORDA + ENTRE) / (alt + ENTRE))) };
}

/**
 * Pedidos (do mesmo material) → folhas [{ w, h, blocos: [{ pedido, sabores, parte, partes, x, y }] }].
 * Cada bloco é um cabeçalho com uma coluna por 100 etiquetas. Pedido maior que a bobina (1.000 etiquetas)
 * continua na faixa de baixo, com o cabeçalho repetido; pedidos pequenos preenchem as sobras das faixas.
 */
export function montarFolhas(pedidos, { larguraMax, comprimentoMax } = {}) {
  const m = medidas(larguraMax, comprimentoMax), folhas = [];
  const espaco = (faixa, n) => faixa.x + (faixa.x ? ENTRE : 0) + n * m.w <= m.util + 1e-6;
  const por = (faixa, b) => { const x = faixa.x + (faixa.x ? ENTRE : 0); faixa.blocos.push({ ...b, x: BORDA + x }); faixa.x = x + b.sabores.length * m.w; };
  for (const pedido of pedidos) {
    const { centos, erros } = conferir(pedido);
    if (erros.length) throw new Error(`${pedido.codigo || "Pedido sem código"}: ${erros.join("; ")}`);
    const partes = [];
    for (let i = 0; i < centos.length; i += m.colunas) partes.push(centos.slice(i, i + m.colunas));
    // O pedido inteiro fica na mesma folha; só um pedido maior que a folha passa para a seguinte.
    const cabeEm = f => { const x = f.map(a => a.x); let novas = m.linhas - f.length; return partes.every(p => { const i = x.findIndex(v => v + (v ? ENTRE : 0) + p.length * m.w <= m.util + 1e-6); if (i >= 0) { x[i] += (x[i] ? ENTRE : 0) + p.length * m.w; return true; } if (novas-- > 0) { x.push(p.length * m.w); return true; } return false; }); };
    let folha = folhas.find(cabeEm);
    if (!folha) folhas.push(folha = []);
    partes.forEach((sabores, i) => {
      let faixa = folha.find(a => espaco(a, sabores.length));
      if (!faixa) { if (folha.length === m.linhas) folhas.push(folha = []); folha.push(faixa = { x: 0, blocos: [] }); }
      por(faixa, { pedido, sabores, parte: i + 1, partes: partes.length });
    });
  }
  return folhas.map(f => ({
    m, w: 2 * BORDA + Math.max(...f.map(a => a.x)), h: 2 * BORDA + f.length * m.alt + (f.length - 1) * ENTRE,
    blocos: f.flatMap((a, i) => a.blocos.map(b => ({ ...b, y: BORDA + i * (m.alt + ENTRE) }))),
  }));
}
export const cartelasDe = folha => folha.blocos.reduce((n, b) => n + b.sabores.length * CARTELAS, 0);

// ─── Desenho ───

/** Texto em curvas, com a linha de base em y = 0 e o começo em x = 0: { d, x0, x1, topo, base } para 1 mm de tamanho × `tam`. */
export function curvas(font, texto, tam) {
  const k = tam / font.unitsPerEm, run = font.layout(texto);
  let pen = 0, d = "", x0 = Infinity, x1 = -Infinity, topo = 0, base = 0;
  run.glyphs.forEach((g, i) => {
    const p = run.positions[i];
    if (g.id === 0) throw new Error(`A fonte não tem um dos caracteres de "${texto}"`);
    if (g.path.commands.length) {
      const b = g.bbox, x = pen + p.xOffset * k;
      d += g.path.scale(k, -k).translate(x, -p.yOffset * k).toSVG();
      x0 = Math.min(x0, x + b.minX * k); x1 = Math.max(x1, x + b.maxX * k); topo = Math.max(topo, b.maxY * k); base = Math.max(base, -b.minY * k);
    }
    pen += p.xAdvance * k;
  });
  return { d, x0, x1, topo, base };
}
export const LETRA = { max: 5.2, min: 2.4 }; // tamanho da fonte em mm (maiúscula ≈ 0,72 ×); abaixo de `min`, avisa

/** Sabor centralizado na etiqueta: uma linha, ou duas quando a letra fica maior assim. */
export function desenharSabor(font, sabor, w = ETQ.w, h = ETQ.h) {
  const t = maiusculas(sabor), W = w - 2 * ETQ.margem, H = h - 2 * 1.2, pal = t.split(" "), cap = (font.capHeight || font.unitsPerEm * 0.716) / font.unitsPerEm;
  const opcoes = [[t], ...pal.slice(1).map((_, i) => [pal.slice(0, i + 1).join(" "), pal.slice(i + 1).join(" ")])].map(linhas => {
    const larg = Math.max(...linhas.map(l => { const c = curvas(font, l, 1); return c.x1 - c.x0; }));
    return { linhas, tam: Math.min(LETRA.max, W / larg, linhas.length > 1 ? H / 2.12 : Infinity) };
  });
  const uma = opcoes[0], duas = opcoes.slice(1).sort((a, b) => b.tam - a.tam)[0], o = duas && duas.tam > uma.tam * 1.15 ? duas : uma;
  const passo = o.tam * 1.12, primeira = h / 2 + (cap * o.tam - (o.linhas.length - 1) * passo) / 2;
  return {
    tam: o.tam, linhas: o.linhas, pequena: o.tam < LETRA.min,
    partes: o.linhas.map((l, i) => { const c = curvas(font, l, o.tam); return { d: c.d, x: w / 2 - (c.x0 + c.x1) / 2, y: primeira + i * passo }; }),
  };
}

/**
 * Linhas de corte retas e contínuas: as horizontais atravessam a faixa toda (todos os pedidos lado a lado) e
 * as verticais atravessam as duas cartelas da coluna. Vão em vaivém, para a lâmina andar pouco levantada.
 */
export function linhasDeCorte(folha) {
  const { w, h } = folha.m, faixas = new Map(), out = [];
  for (const b of folha.blocos) { if (!faixas.has(b.y)) faixas.set(b.y, []); faixas.get(b.y).push(b); }
  for (const [y, blocos] of faixas) {
    const xs = blocos.flatMap(b => b.sabores.flatMap((_, c) => Array.from({ length: ETQ.cols + 1 }, (_, i) => b.x + c * w + BEIRA + i * ETQ.w))).sort((a, b) => a - b);
    const ys = Array.from({ length: CARTELAS }, (_, k) => Array.from({ length: ETQ.rows + 1 }, (_, i) => y + CAB + k * h + BEIRA + i * ETQ.h)).flat();
    const [x0, x1, y0, y1] = [xs[0], xs.at(-1), ys[0], ys.at(-1)];
    ys.forEach((v, i) => out.push(i % 2 ? [x1, v, x0, v] : [x0, v, x1, v]));
    // As horizontais (número par) terminam na esquerda, embaixo: as verticais começam dali.
    xs.forEach((v, i) => out.push(i % 2 ? [v, y0, v, y1] : [v, y1, v, y0]));
  }
  return out;
}

/** Folha → { textos: [{ d, x, y }], barras e molduras: [{ x, y, w, h }], cortes: [[x0, y0, x1, y1]] }, usados no PDF e na prévia. */
export function desenharFolha(folha, font) {
  const textos = [], barras = [], molduras = [], feitos = new Map(), { w, h } = folha.m;
  const sabor = s => { const k = maiusculas(s); if (!feitos.has(k)) feitos.set(k, desenharSabor(font, k)); return feitos.get(k); };
  const escrever = (t, x, y, tam, larg) => { if (!t) return; let c = curvas(font, t, tam); if (c.x1 - c.x0 > larg) c = curvas(font, t, (tam * larg) / (c.x1 - c.x0)); textos.push({ d: c.d, x: x - c.x0, y }); };
  for (const b of folha.blocos) {
    const { pedido: p } = b, bc = code128Bars(barcodeText(p.codigo)), larguraBloco = b.sabores.length * w;
    let tx = b.x;
    if (bc) {
      const mod = Math.min(0.35, 62 / bc.width);
      for (const r of bc.bars) barras.push({ x: b.x + r.x * mod, y: b.y, w: r.w * mod, h: 9.5 });
      tx += bc.width * mod;
    }
    const larg = b.x + larguraBloco - tx;
    escrever([limpo(p.codigo), b.partes > 1 && `(${b.parte}/${b.partes})`].filter(Boolean).join(" "), tx, b.y + 3.4, 4.4, larg);
    escrever(`${nomeMaterial(p.material)} · ${p.qtd} un · ${conferir(p).sabores.map(s => `${maiusculas(s.nome)} ${s.qtd}`).join(" / ")}`, tx, b.y + 6.6, 2.8, larg);
    escrever([p.leva && "ATENÇÃO: MAIS PRODUTO NO PEDIDO", limpo(p.loja)].filter(Boolean).join(" · "), tx, b.y + 9.4, 2.5, larg);
    b.sabores.forEach((nome, col) => {
      const s = sabor(nome);
      for (let k = 0; k < CARTELAS; k++) {
        const cx = b.x + col * w, cy = b.y + CAB + k * h, gx = cx + BEIRA, gy = cy + BEIRA;
        molduras.push({ x: cx, y: cy, w, h });
        for (let i = 0; i < POR_CARTELA; i++) {
          const x = gx + (i % ETQ.cols) * ETQ.w, y = gy + Math.floor(i / ETQ.cols) * ETQ.h;
          for (const l of s.partes) textos.push({ d: l.d, x: x + l.x, y: y + l.y });
        }
      }
    });
  }
  return { textos, barras, molduras, cortes: linhasDeCorte(folha) };
}

// ─── PDF ───

const PT = 72 / 25.4, n3 = v => String(+v.toFixed(3));
export function conteudoPdf(folha, desenho) {
  const H = folha.h * PT, prontos = new Map(), out = ["0 0 0 1 k"];
  for (const b of desenho.barras) out.push(`${n3(b.x * PT)} ${n3(H - (b.y + b.h) * PT)} ${n3(b.w * PT)} ${n3(b.h * PT)} re`);
  if (desenho.barras.length) out.push("f");
  for (const t of desenho.textos) {
    if (!prontos.has(t.d)) prontos.set(t.d, svgPathToPdf(t.d, 0, 0, 0));
    out.push(`q 1 0 0 1 ${n3(t.x * PT)} ${n3(H - t.y * PT)} cm\n${prontos.get(t.d)}f\nQ`);
  }
  // Limite da cartela: linha cinza fina impressa, para separar com estilete ou guilhotina.
  out.push("q 0 0 0 0.35 K 0.3 w", ...desenho.molduras.map(b => `${n3(b.x * PT)} ${n3(H - (b.y + b.h) * PT)} ${n3(b.w * PT)} ${n3(b.h * PT)} re`), "S Q");
  out.push("q /GS_Corte gs /CS_CutContour CS 1 SCN 0.5 w");
  for (const [a, b, c, d] of desenho.cortes) out.push(`${n3(a * PT)} ${n3(H - b * PT)} m ${n3(c * PT)} ${n3(H - d * PT)} l S`);
  return [...out, "Q"].join("\n");
}
const comprimir = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());

/** Folhas → bytes do PDF: uma página por folha, texto em preto puro (K) e corte na cor especial CutContour. */
export async function gerarPdf(folhas, font) {
  const enc = new TextEncoder(), partes = [], pos = [];
  let tam = 0;
  const por = v => { const b = typeof v === "string" ? enc.encode(v) : v; partes.push(b); tam += b.length; };
  const objeto = (dic, dados) => { pos.push(tam); por(`${pos.length} 0 obj\n`); if (dados) { por(`<< ${dic} /Length ${dados.length} >>\nstream\n`); por(dados); por("\nendstream\nendobj\n"); } else por(`${dic}\nendobj\n`); };
  por("%PDF-1.4\n"); por(new Uint8Array([37, 226, 227, 207, 211, 10]));
  objeto("<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>");
  objeto(`<< /Type /Pages /Kids [${folhas.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${folhas.length} >>`);
  objeto("<< /ColorSpace << /CS_CutContour [/Separation /CutContour /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>] >> /ExtGState << /GS_Corte << /Type /ExtGState /OP true /OPM 1 >> >> >>");
  for (const [i, f] of folhas.entries()) {
    const caixa = `[0 0 ${n3(f.w * PT)} ${n3(f.h * PT)}]`;
    objeto(`<< /Type /Page /Parent 2 0 R /MediaBox ${caixa} /TrimBox ${caixa} /Resources 3 0 R /Contents ${5 + i * 2} 0 R >>`);
    objeto("/Filter /FlateDecode", await comprimir(enc.encode(conteudoPdf(f, desenharFolha(f, font)))));
  }
  const xref = tam;
  por(`xref\n0 ${pos.length + 1}\n0000000000 65535 f \n${pos.map(p => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${pos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(tam);
  let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}
