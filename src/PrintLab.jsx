import { useState, useRef, useEffect, useMemo, lazy, Suspense } from "react";
import LapisImport from "./components/LapisImport";
import CampoReais from "./components/CampoReais";
import PreviaAmpliada from "./components/PreviaAmpliada";
import { ListaObs, Setas } from "./components/PedidoExtras";
import "./components/lapis-dtf.css";
import { definirPreco, recalcular, temPreco } from "./lib/lapis-lucro.mjs";
import { KITS_MESA, lancar, precoSugerido, vendaDaCartela } from "./lib/lapis-mesa-vendas.mjs";
import { gravarVendasMesa, lancarVendasMesa, lerVendasMesa } from "./lib/lapis-historico-db.js";
import { parseNamesCsv, toLabelFields } from "../shared/lapis.mjs";
import { orderRevision, queueKey, restoreQueue, saveQueue } from "./lib/lapis-queue.mjs";
import { itemPlan } from "../shared/lapis-cartelas.mjs";
import { barcodeText, code128Bars, QUIET } from "../shared/barcode.mjs";
import { QR_ESCOLAR, qrRetangulos } from "../shared/qr-escolar.mjs";
import { MESA, MESA_SLOTS, mesaCell, mesaNameBox, mesaHeaderPlace, mesaBarcodeBox, fitLines, measureComEmoji, packKits, MESA_LAYOUTS_PER_PDF, mesaLayoutY, mesaPageHeight } from "./lib/lapis-mesa.mjs";
import { emojisIn, splitEmoji } from "./lib/name-labels.mjs";
import { hexToRgb, loadEmojiArt } from "./lib/emoji-art.mjs";

const LucroLapis = lazy(() => import("./components/LucroLapis"));

/* ─── Constants ─── */
// Lucro da mesa: preços e custo da cartela são desta aba; as taxas da loja são as mesmas do Lápis DTF UV.
const PRECOS_MESA = "pencil_mesa_precos_v1", CUSTOS_MESA = "pencil_mesa_custos_v1", TAXAS_KEY = "pencil_dtf_taxas_v1";
const lerJson = k => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch { return {}; } };
const gravarJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem storage */ } };
const novoVid = () => `M${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const TEXTOS_MESA = { data: "PDF baixado", material: "Material", faltaCusto: "Informe o custo da cartela: sem ele, o material entra como zero.", semSku: "Preço de venda da cartela", vazio: "Nenhuma cartela neste período. Elas entram aqui quando você baixa o PDF da mesa de corte.",
  regra: "Mudanças aqui valem para os próximos PDFs. As taxas são as mesmas do Lápis DTF UV.", csv: "lucro-lapis-mesa.csv" };
const COLS = 6, ROWS = 25, LPP = COLS * ROWS, PPP = 12;
const PW = 328, PH = 497, LW = 50, LH = 18, MM = 2.8346;
const GW = COLS * LW, GH = ROWS * LH, ML = (PW - GW) / 2, MT = (PH - GH) / 2;
const PW_PT = PW * MM, PH_PT = PH * MM, LW_PT = LW * MM, LH_PT = LH * MM;
const CLW = 0.5, DFS = 24, MFS = 8, HFS = 16, PAD = 2 * MM, AW = LW_PT - 2 * PAD, MLFS = 16;
const SKIP = new Set(["NÃO ENCONTRADO", "NOT FOUND", "NÃO DETECTADO", "NAO DETECTADO", ""]);
const QO = [50, 75, 100, 150];
// Cabeçalho da cartela: arte do Corel (public/templates/cabecalho-lapis.pdf, 256,96 × 13,34 mm)
// centralizada na margem de cima. As partes fixas (barras de cor, divisória, "Data de Envio:" e o
// bloco do QR Code) saem da própria arte; material, data, código de barras e pedido entram por cima.
// Medidas em mm, a partir do canto de cima à esquerda da arte.
const HDR = {
  w: 256.963, h: 13.335,
  // [x0, y0, x1, y1]. A data saiu do cabeçalho: o rótulo "Data de Envio:" (60.5–88.6) não entra mais.
  fixed: [[0, 0, 11, 13.335], [58, 0, 60.3, 13.335], [224, 0, 256.963, 13.335]],
  dateLabel: [60.5, 0, 88.6, 5.6], // área do rótulo antigo, tapada na prévia (o fundo da prévia ainda tem ele)
  material: { cx: 32.43, base1: 5.35, base2: 10.19, size: 15.57, maxW: 40 },
  date: { x: 61.69, base: 11.27, size: 16, maxW: 42 },
  barcode: { cx: 136.49, top: 2.41, h: 7.92, maxW: 58.6, module: 0.35 },
  code: { x: 170.79, base: 8.45, size: 14.29, maxW: 53, subBase: 12.1, subSize: 8 },
  kit: { x: 89.3, top: 2.41, w: 15, h: 7.92, size: 13 }, // selo vermelho "1 de 2" antes do código de barras (fora da zona de silêncio dele)
  mais: { x: 61.5, top: 2.41, w: 26.5, h: 7.92, size1: 9, size2: 6.6 }, // aviso amarelo "Atenção! Mais produto no pedido." (no lugar da data)
};
// Pedido dividido (ID com _1, _2… ou _1-2): { n, total }. O total vem do próprio ID (_1-2), da
// observação "Kit 1 de 2" ou de quantas partes do mesmo pedido estão na fila — o maior deles.
function kitDe(pd, pages = []) {
  const id = splitPedido(pd?.pedido).id, m = /_(\d+)(?:-(\d+))?\s*$/.exec(id);
  if (!m) return null;
  const n = Number(m[1]), base = barcodeText(id);
  let total = Math.max(n, Number(m[2]) || 0, Number((/kit\s*\d+\s*de\s*(\d+)/i.exec(pd.obs || "") || [])[1]) || 0);
  for (const p of pages) {
    const o = splitPedido(p.pedido).id;
    if (barcodeText(o) !== base) continue;
    const mm = /_(\d+)(?:-\d+)?\s*$/.exec(o);
    total = Math.max(total, mm ? Number(mm[1]) : 0, pages.filter(q => barcodeText(splitPedido(q.pedido).id) === base).length);
  }
  return n >= 1 ? { n, total } : null;
}
const HX = (PW - HDR.w) / 2, HY = (MT - HDR.h) / 2;
// QR Code da loja (mm): logo depois do "Leia o QR Code" da arte, centralizado na altura do cabeçalho.
const QR_MM = 15, QR_X = HX + HDR.w + 3, QR_Y = HY + HDR.h / 2 - QR_MM / 2, QR_RETS = qrRetangulos();
// Onde o cabeçalho entra na folha (mm): posição da arte, escala e QR. Na mesa de corte vem de mesaHeaderPlace.
const MARGEM_PADRAO = 2;
const NOME_MIN = 3; // mm: na mesa, avisa quando a letra maiúscula de um nome fica menor que isso
const ALTURA_PADRAO = { cookie: 7, arial: 5.5 }; // mm, altura máxima das letras por fonte na mesa de corte // mm, margem do nome dentro da célula na mesa de corte
const HDR_PLACE = { x: HX, y: HY, s: 1, qr: { x: QR_X, y: QR_Y, size: QR_MM } };
const HDR_ASSETS = { template: "templates/cabecalho-lapis.pdf", regular: "fonts/montserrat-regular.ttf", black: "fonts/montserrat-black.ttf", arial: "fonts/arial.ttf" };
const assetUrl = path => `${import.meta.env.BASE_URL || "/"}${path}`;
// "08/12/2026" → "08/12/26", como na arte.
const shortDate = d => String(d || "").trim().replace(/^(\d{2}\/\d{2}\/)\d{2}(\d{2})$/, "$1$2");
// "ABC123 · 1/2 · DTF UV" → { id: "ABC123", rest: "1/2 · DTF UV" }
const splitPedido = p => { const [id, ...rest] = String(p || "").split("·").map(x => x.trim()); return { id: id || "", rest: rest.filter(Boolean).join(" · ") }; };
// Módulo do código de barras: o da arte, menor quando o código é longo demais para a área.
const barcodeLayout = bc => { const m = Math.min(HDR.barcode.module, HDR.barcode.maxW / (bc.width - 2 * QUIET)); return { m, x0: HDR.barcode.cx - (bc.width * m) / 2 }; };
let _hdr = null;
async function loadHeaderAssets() {
  if (_hdr) return _hdr;
  const out = {};
  for (const [k, path] of Object.entries(HDR_ASSETS)) {
    const r = await fetch(assetUrl(path));
    if (!r.ok) throw new Error(`Não foi possível carregar ${path} do cabeçalho`);
    out[k] = await r.arrayBuffer();
  }
  _hdr = out;
  return out;
}
const FONTS = {
  cookie: { label: "Cookie", urls: ["fonts/cookie.ttf", "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/cookie/Cookie-Regular.ttf", "https://github.com/google/fonts/raw/main/ofl/cookie/Cookie-Regular.ttf"], css: "'PL Cookie','Cookie',cursive", yO: 0.25, ls: 1.2, cw: 0.48 },
  arial: { label: "ARIAL NEGRITO", urls: ["fonts/arialbd.ttf"], upper: true, css: "'PL Arial Bold',Arial,sans-serif", yO: 0.2, ls: 1.0, cw: 0.62 },
};
const FK = Object.keys(FONTS), DF = "cookie";
const EMOJIS = ["😀","😂","🥰","😍","😘","🤩","😎","🥳","😇","🤗","❤️","🧡","💛","💚","💙","💜","🖤","🤍","💖","💝","👍","👏","🙏","✌️","🤞","💪","👋","🤝","✨","🔥","🌸","🌺","🌻","🌹","🌷","🌼","🍀","🌈","⭐","🌙","🦋","🐾","🐶","🐱","🦄","🐻","🐰","🦊","🐝","🕊️","👑","💎","🎀","🎁","🎉","🎂","🎈","💐","📿","🧿","🍕","🍰","🧁","🍫","☕","🍷","🥂","🍓","🍒","🫶"];

const emptyFields = () => [
  { nome: "", qty: 150, fs: DFS, font: DF, emoji: "", emojiPos: "before" },
  { nome: "", qty: 150, fs: DFS, font: DF, emoji: "", emojiPos: "before" },
  { nome: "", qty: 150, fs: DFS, font: DF, emoji: "", emojiPos: "before" },
];

// Arial Negrito sai sempre em maiúsculas.
const shown = (name, fk) => (FONTS[fk]?.upper ? String(name).toLocaleUpperCase("pt-BR") : name);
// Aviso falso do Duoke ("logística em transporte"): some da observação.
const limpaObs = o => String(o || "").replace(/[^.;]*Duoke mostra log[íi]stica em transporte[^.]*\.?/giu, "").replace(/\s{2,}/g, " ").replace(/[;,.\s]+$/u, m => m.includes(".") ? "." : "").trim();
const stripEmoji = n => n.replace(/[\u{1F600}-\u{1F9FF}\u{2600}-\u{2B55}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu, "").trim();
// Contorno real das letras (tamanho 1) para encaixar o nome na célula da mesa de corte.
const pdfMeasure = cf => t => {
  const f = cf.embedder?.font;
  if (f?.layout) { const b = f.layout(t).bbox, u = f.unitsPerEm; return { left: b.minX / u, right: b.maxX / u, ascent: b.maxY / u, descent: -b.minY / u }; }
  const a = cf.heightAtSize(1, { descender: false });
  return { left: 0, right: cf.widthOfTextAtSize(t, 1), ascent: a, descent: cf.heightAtSize(1) - a };
};
// Mesa: separa o nome em texto e emojis (os caracteres invisíveis dos emojis não vão para o texto).
const trechos = t => splitEmoji(t).map(s => s.emoji ? s : { ...s, text: s.text.replace(/[\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu, "") });
const emojisDe = fields => (fields || []).filter(f => f.nome?.trim() && !SKIP.has(f.nome.trim().toUpperCase())).flatMap(f => emojisIn(nomeImpresso(f)));
let _cv = null;
const cssMeasure = css => t => {
  _cv = _cv || document.createElement("canvas").getContext("2d");
  _cv.font = `100px ${css}`;
  const m = _cv.measureText(t);
  return { left: -m.actualBoundingBoxLeft / 100, right: m.actualBoundingBoxRight / 100, ascent: m.actualBoundingBoxAscent / 100, descent: m.actualBoundingBoxDescent / 100 };
};

function splitN(n) { return n.split("-").map(s => s.trim()).filter(s => s.length > 0); }

const nomeImpresso = f => { const n = f.nome.trim(); return !f.emoji ? n : f.emojiPos === "after" ? `${n} ${f.emoji}` : `${f.emoji} ${n}`; };

function buildLabels(fields) {
  const o = [];
  for (const f of fields) {
    const nm = f.nome.trim();
    if (!nm || SKIP.has(nm.toUpperCase())) continue;
    const d = nomeImpresso(f);
    for (let i = 0; i < f.qty; i++) o.push({ name: d, fs: f.fs || DFS, font: f.font || DF, margem: f.margem, altura: f.altura });
  }
  return o.slice(0, LPP);
}

function autoQty(names) {
  const f = names.filter(n => n.trim() && !SKIP.has(n.trim().toUpperCase()));
  return f.length <= 1 ? 150 : f.length === 2 ? 75 : 50;
}

function parseCSV(text) {
  return parseNamesCsv(text).filter(order => order.names.length > 0).map(order => {
    if (order.status === "review") throw new Error(`Pedido ${order.id}: ${order.reason}`);
    const fields = toLabelFields(order);
    return { pedido: order.id, dataEnvio: "", labels: buildLabels(fields), fields, names: fields.map(f => f.nome), obs: order.note || "", importRevision: orderRevision(order), ...(order.maisProdutos ? { maisProdutos: true } : {}) };
  });
}

function groupPDFs(p, n = PPP) { const g = []; for (let i = 0; i < p.length; i += n) g.push(p.slice(i, i + n)); return g; }

/* ─── Font / lib loaders ─── */
let _pl = null;
async function loadPdfLib() {
  if (_pl) return _pl;
  for (const u of ["https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js", "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js"]) {
    try { const r = await fetch(u); if (!r.ok) continue; const c = await r.text(); _pl = new Function(c + ";return PDFLib;")(); return _pl; } catch (e) { /* try next */ }
  }
  throw new Error("pdf-lib failed");
}
let _fk = null;
async function loadFontkit() {
  if (_fk) return _fk;
  for (const u of ["https://unpkg.com/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js", "https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js"]) {
    try { const r = await fetch(u); if (!r.ok) continue; const c = await r.text(); _fk = new Function(c + ";return fontkit;")(); return _fk; } catch (e) { /* try next */ }
  }
  return null;
}
let _fc = {};
async function loadFont(key) {
  if (_fc[key]) return _fc[key];
  const fc = FONTS[key];
  if (!fc) return null;
  for (const u of fc.urls) {
    try {
      const r = await fetch(/^https?:/.test(u) ? u : assetUrl(u)); // caminho sem http = arquivo do próprio site
      if (!r.ok) continue;
      const b = await r.arrayBuffer();
      if (b.byteLength < 1000) continue;
      const m = new DataView(b).getUint32(0);
      if (m !== 0x00010000 && m !== 0x74727565) continue;
      _fc[key] = b;
      return b;
    } catch (e) { /* try next */ }
  }
  return null;
}

/* ─── Component ─── */
// variant "mesa": gabarito novo da mesa de corte (em teste) — 10 cartelas numa folha só, sem CutContour,
// só marcas de registro, cabeçalho e nomes nas posições da faca (ver src/lib/lapis-mesa.mjs).
export default function PrintLab({ variant = "classic" }) {
  const mesa = variant === "mesa", perPdf = mesa ? MESA_SLOTS * MESA_LAYOUTS_PER_PDF : PPP;
  const [pedido, setPedido] = useState("");
  const [dataEnvio, setDataEnvio] = useState("");
  const [fields, setFields] = useState(emptyFields());
  const [queueStorageKey] = useState(() => {
    try { const k = queueKey(localStorage); return k && mesa ? `${k}:mesa` : k; } catch { return null; }
  });
  const [pages, setPages] = useState(() => {
    try { return restoreQueue(sessionStorage, queueStorageKey, buildLabels); } catch { return []; }
  });
  const [queueSaved, setQueueSaved] = useState(true);
  const [pvIdx, setPvIdx] = useState(-1);
  const [manualOpen, setManualOpen] = useState(true);
  const fileRef = useRef(null);
  const [gen, setGen] = useState(false);
  const [prog, setProg] = useState("");
  const [links, setLinks] = useState([]);
  const [expQ, setExpQ] = useState(null);
  const [emojiO, setEmojiO] = useState(null);
  const [toast, setToast] = useState(null);
  const [material, setMaterial] = useState("Branco"); // "Branco" ou "Transparente"
  // Margem do nome dentro da célula da mesa (mm), ajustável na tela e guardada neste navegador.
  // Padrão 2,0 mm (o que ficou melhor nos testes de corte). Chave nova para todos começarem no padrão novo.
  const [margem, setMargemRaw] = useState(() => { try { const v = parseFloat(localStorage.getItem("ss_mesa_margem_v2")); return Number.isFinite(v) ? v : MARGEM_PADRAO; } catch { return MARGEM_PADRAO; } });
  const setMargem = v => { const n = Math.max(0, Math.min(5, Math.round(Number(v) * 10) / 10)); setMargemRaw(n); setLinks([]); try { localStorage.setItem("ss_mesa_margem_v2", String(n)); } catch { /* sem storage */ } };
  // Altura máxima das letras na mesa (mm): nomes curtos param nela em vez de encher a célula.
  const [alturas, setAlturas] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem("ss_mesa_alturas") || "{}"); return Object.fromEntries(FK.map(k => [k, Number.isFinite(v[k]) ? v[k] : ALTURA_PADRAO[k]])); }
    catch { return { ...ALTURA_PADRAO }; }
  });
  const setAltura = (fk, v) => {
    const n = Math.max(2, Math.min(15, Math.round(Number(v) * 10) / 10));
    setAlturas(a => { const next = { ...a, [fk]: n }; try { localStorage.setItem("ss_mesa_alturas", JSON.stringify(next)); } catch { /* sem storage */ } return next; });
    setLinks([]);
  };
  // Lucro (só na mesa): preço por cartela na fila; a venda é lançada quando o PDF é baixado.
  // Tela da mesa: parte aberta, filtro da fila, formulário ("novo" ou null) e o pedido como estava antes de editar.
  const [tela, setTela] = useState("fila");
  const [filtro, setFiltro] = useState("todos");
  const [form, setForm] = useState(null);
  const antes = useRef(null);
  const [aviso, setAviso] = useState(null);
  const [ampliada, setAmpliada] = useState(null);
  const [maisForm, setMaisForm] = useState(false);
  const layouts = useMemo(() => (mesa ? packKits(pages, p => barcodeText(p.pedido)).length : 0), [mesa, pages]);
  const [vendas, setVendas] = useState([]);
  const [precoForm, setPrecoForm] = useState(null);
  const [precos, setPrecos] = useState(() => lerJson(PRECOS_MESA));
  const [custos, setCustos] = useState(() => lerJson(CUSTOS_MESA));
  const [taxas, setTaxas] = useState(() => ({ pct: 0, fixa: 0, outros: 0, ...lerJson(TAXAS_KEY) }));
  useEffect(() => { if (mesa) { gravarJson(PRECOS_MESA, precos); gravarJson(CUSTOS_MESA, custos); gravarJson(TAXAS_KEY, taxas); } }, [mesa, precos, custos, taxas]);
  const atual = useMemo(() => ({ precos, skus: {}, taxas, custoDe: l => custos[l.material] || 0 }), [precos, taxas, custos]);
  useEffect(() => { if (mesa && pages.some(p => !p.vid)) setPages(ps => ps.map(p => p.vid ? p : { ...p, vid: novoVid() })); }, [mesa, pages]);
  const comVendas = async fn => {
    try { const r = await fn(); setVendas(await lerVendasMesa()); return r; }
    catch (e) { show(`Não foi possível gravar no Lucro: ${e?.message || e}`, "error"); return null; }
  };
  const mudarVendas = (ids, fn) => comVendas(() => gravarVendasMesa({ mudar: ids.map(id => [id, fn]) }));
  const lancarPdf = async cartelas => {
    if (!mesa) return;
    const em = new Date().toLocaleString("sv-SE").replace(" ", "T"), hoje = new Map(pages.map(p => [p.vid, p.preco]));
    const novas = cartelas.map(c => vendaDaCartela(hoje.has(c.vid) ? { ...c, preco: hoje.get(c.vid) } : c, { em, material, precos, custos, taxas }));
    const r = await comVendas(() => lancarVendasMesa(antes => lancar(antes, novas)));
    if (r) show(r.novas ? `${r.novas} cartela${r.novas > 1 ? "s lançadas" : " lançada"} no Lucro` : "Estas cartelas já estavam no Lucro");
  };
  // Mudar o preço na fila não pede outro PDF; se a venda já foi lançada, ela acompanha.
  const mudarPreco = (p, v) => { setPages(ps => ps.map(x => x.vid === p.vid ? { ...x, preco: v ?? undefined } : x)); mudarVendas([p.vid], l => definirPreco(l, p.vid, v)); };
  const alturaDe = fk => alturas[fk] ?? ALTURA_PADRAO[fk] ?? 7;
  // Nomes do pedido que, na mesa, ficam com letra menor que NOME_MIN (nomes longos encolhem para caber).
  const _pequenos = useRef(new Map());
  const nomesPequenos = p => {
    if (!mesa) return [];
    const out = [];
    for (const f of p.fields || []) {
      const nome = f.nome?.trim();
      if (!nome || SKIP.has(nome.toUpperCase())) continue;
      const impresso = nomeImpresso(f);
      const font = f.font || DF, mg = f.margem ?? margem, alt = f.altura ?? alturaDe(font), box = mesaNameBox(0, 0, mg);
      const key = [impresso, font, mg, alt, fontsTick].join("|");
      let h = _pequenos.current.get(key);
      if (h === undefined) {
        // Altura de uma letra maiúscula (H) no tamanho em que o nome cabe na célula.
        const ms = cssMeasure((FONTS[font] || FONTS[DF]).css), fit = fitLines(splitN(shown(impresso, font)), measureComEmoji(ms, trechos), box.w, box.h, 0.15, alt);
        h = fit.items.length ? fit.size * ms("H").ascent : Infinity;
        _pequenos.current.set(key, h);
      }
      if (h < NOME_MIN) out.push({ nome, h });
    }
    return out;
  };
  // Quadro "Atenção": tudo o que vale conferir antes de gerar, com atalho para o pedido.
  const alertasDaFila = () => {
    const out = [], laranja = "#e8a33d", vermelho = "#ef4444";
    const porBase = new Map(), porPedido = new Map();
    pages.forEach((p, i) => {
      const id = String(p.pedido || "").trim(), base = barcodeText(id);
      if (base) { if (!porBase.has(base)) porBase.set(base, []); porBase.get(base).push(i); }
      if (id) { if (!porPedido.has(id)) porPedido.set(id, []); porPedido.get(id).push(i); }
    });
    pages.forEach((p, i) => {
      const add = (tipo, texto, cor = laranja) => out.push({ i, tipo, texto, cor, pedido: p.pedido });
      const nomes = (p.fields || []).filter(f => f.nome?.trim() && !SKIP.has(f.nome.trim().toUpperCase()));
      const id = String(p.pedido || "").trim(), base = barcodeText(id);
      if (!nomes.length) add("Sem nome", "Pedido sem nenhum nome para imprimir", vermelho);
      if (!base) add("Sem número do pedido", "Não sai código de barras nem número no cabeçalho", vermelho);
      if (limpaObs(p.obs)) add("Observação", limpaObs(p.obs));
      if (p.maisProdutos) add("Mais produto no pedido", "Separe junto o outro produto deste pedido", "#f5c400");
      for (const { nome, h } of nomesPequenos(p)) add(`Letra pequena (${(Math.floor(h * 10) / 10).toFixed(1).replace(".", ",")} mm)`, nome);
      const qtd = nomes.reduce((t, f) => t + (Number(f.qty) || 0), 0);
      if (nomes.length && qtd > LPP) add("Etiquetas demais", `${qtd} etiquetas para ${LPP} espaços — ${qtd - LPP} não saem`, vermelho);
      else if (nomes.length && qtd < LPP) add("Cartela incompleta", `${qtd} de ${LPP} etiquetas — ${LPP - qtd} espaços em branco`);
      if (!mesa) { if (nomes.some(f => /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(f.nome) || f.emoji)) add("Emoji", "Emoji não sai na impressão"); }
      else { const sem = [...new Set(emojisDe(nomes))].filter(e => artes[e] === null); if (sem.length) add("Emoji sem desenho", `${sem.join(" ")} não carregou: troque o emoji ou confira a internet`, vermelho); }
      for (const f of nomes) if (!(Number(f.qty) > 0)) add("Nome sem etiquetas", `${f.nome.trim()} está com quantidade 0`, vermelho);
      if (id && porPedido.get(id).length > 1 && porPedido.get(id)[0] === i) add("Pedido repetido", `${id} está ${porPedido.get(id).length}× na fila`, vermelho);
      const kit = /kit\s*(\d+)\s*de\s*(\d+)/i.exec(p.obs || "");
      if (kit && base && porBase.get(base).length < Number(kit[2]) && porBase.get(base)[0] === i) add("Kit incompleto", `${porBase.get(base).length} de ${kit[2]} partes do kit na fila`, vermelho);
    });
    return out;
  };
  const avisoPequeno = (p, size = 10) => nomesPequenos(p).map(({ nome, h }) => (
    <div key={nome} style={{ fontSize: size, color: "#e8a33d", marginTop: 1, fontWeight: 600 }}>⚠ Letra pequena ({(Math.floor(h * 10) / 10).toFixed(1).replace(".", ",")} mm): {nome} — use "-" para quebrar em 2 linhas</div>
  ));
  // Prévia da mesa mede as letras no canvas: refaz quando as fontes terminam de carregar.
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    if (!mesa || !document.fonts) return;
    const up = () => setFontsTick(t => t + 1);
    document.fonts.ready.then(up); document.fonts.addEventListener?.("loadingdone", up);
    return () => document.fonts.removeEventListener?.("loadingdone", up);
  }, [mesa]);

  // Desenhos dos emojis usados na fila e no formulário (só na mesa): { emoji: formas | null se não carregou }.
  const [artes, setArtes] = useState({});
  const emojisUsados = mesa ? [...new Set([...pages.flatMap(p => emojisDe(p.fields)), ...emojisDe(fields)])].join("\n") : "";
  useEffect(() => {
    if (!emojisUsados) return;
    let vivo = true;
    Promise.all(emojisUsados.split("\n").map(async e => [e, await loadEmojiArt(e)])).then(l => { if (vivo) setArtes(a => ({ ...a, ...Object.fromEntries(l) })); });
    return () => { vivo = false; };
  }, [emojisUsados]);

  const total = pages.length;
  const curL = buildLabels(fields);
  const hasC = curL.length > 0;
  const isEd = pvIdx === -1;
  const pvP = isEd ? { pedido, dataEnvio, labels: curL } : pages[pvIdx] ? { ...pages[pvIdx], pedido: pages[pvIdx].pedido || pedido, dataEnvio: pages[pvIdx].dataEnvio || dataEnvio } : { pedido: "", dataEnvio: "", labels: [] };
  const pvL = pvP.labels || [];

  const show = (msg, type = "success") => setToast({ msg, type });

  useEffect(() => {
    try { setQueueSaved(saveQueue(sessionStorage, queueStorageKey, pages)); }
    catch { setQueueSaved(false); }
  }, [pages, queueStorageKey]);

  // Load Google Fonts CSS for preview
  useEffect(() => {
    if (!document.getElementById("printlab-fonts")) {
      const link = document.createElement("link");
      link.id = "printlab-fonts";
      link.rel = "stylesheet";
      link.href = "https://fonts.googleapis.com/css2?family=Cookie&display=swap";
      document.head.appendChild(link);
      const st = document.createElement("style");
      st.textContent = `@font-face{font-family:'PL Arial Bold';src:url('${assetUrl("fonts/arialbd.ttf")}')}@font-face{font-family:'PL Cookie';src:url('${assetUrl("fonts/cookie.ttf")}')}`;
      document.head.appendChild(st);
    }
  }, []);

  const upF = (i, k, v) => { setFields(p => { const n = [...p]; n[i] = { ...n[i], [k]: k === "qty" ? Math.max(0, Math.min(LPP, Math.round(Number(v) || 0))) : k === "fs" ? Number(v) : v, ...(k === "qty" ? { qtyManual: true } : {}) }; return n; }); if (!isEd) setPvIdx(-1); setLinks([]); };
  const upN = (i, v) => {
    setFields(p => {
      const n = [...p]; n[i] = { ...n[i], nome: v };
      const an = n.map((f, j) => j === i ? v.trim() : f.nome.trim());
      // Quantidade escolhida à mão não muda mais; o que sobra das 150 é dividido entre os outros nomes.
      const manual = j => p[j].qtyManual && an[j], livres = an.map((nm, j) => j).filter(j => an[j] && !manual(j));
      if (livres.length < an.filter(Boolean).length) {
        const sobra = Math.max(0, LPP - an.reduce((t, _, j) => t + (manual(j) ? p[j].qty : 0), 0));
        return n.map((f, j) => { const k = livres.indexOf(j); return k < 0 ? (an[j] ? f : { ...f, qtyManual: false }) : { ...f, qty: Math.floor(sobra / livres.length) + (k < sobra % livres.length ? 1 : 0) }; });
      }
      const q = autoQty(an);
      return n.map((f, j) => ({ ...f, nome: j === i ? v : f.nome, qtyManual: false, qty: (j === i ? v : f.nome).trim() ? q : f.qty }));
    });
    if (!isEd) setPvIdx(-1); setLinks([]);
  };
  const totalForm = fields.filter(f => f.nome.trim()).reduce((t, f) => t + (Number(f.qty) || 0), 0), podeAdd = hasC && totalForm <= LPP;
  const addPage = () => { if (!podeAdd) return; setPages(p => [...p, { ...(mesa && { vid: novoVid(), ...(temPreco(precoForm) ? { preco: precoForm } : {}) }), pedido, dataEnvio, labels: curL, ...(mesa && maisForm && { maisProdutos: true }), fields: fields.map(({ qtyManual, ...f }) => f), names: fields.filter(f => f.nome.trim()).map(f => f.nome.trim()) }]); setFields(emptyFields()); setPrecoForm(null); setPvIdx(-1); setLinks([]); if (!mesa) show("Pagina adicionada"); };
  const addReviewedOrders = orders => {
    // Validate the whole selection before changing the print queue.
    const existing = new Set(pages.map(page => page.importRevision).filter(Boolean));
    const imported = orders.filter(order => !existing.has(orderRevision(order))).map(order => {
      const fields = toLabelFields(order);
      // Aviso amarelo no cabeçalho: CSV com "Mais produtos no pedido" = Sim, ou outro item no pedido (Duoke).
      const maisProdutos = !!order.maisProdutos || itemPlan(order.items).others.length > 0;
      return { pedido: order.id, dataEnvio: order.shipDate || dataEnvio, labels: buildLabels(fields), fields, names: fields.map(f => f.nome), importRevision: orderRevision(order), ...(maisProdutos ? { maisProdutos } : {}) };
    });
    if (!imported.length) return;
    setPages(previous => {
      const revisions = new Set(previous.map(page => page.importRevision).filter(Boolean));
      return [...previous, ...imported.filter(page => {
        if (revisions.has(page.importRevision)) return false;
        revisions.add(page.importRevision); return true;
      })];
    });
    setPvIdx(-1);
    setLinks([]);
    show(`${imported.length} pedido${imported.length > 1 ? "s" : ""} adicionado${imported.length > 1 ? "s" : ""} à fila`);
  };
  const rmPage = i => { setPages(p => p.filter((_, j) => j !== i)); if (pvIdx >= pages.length - 1) setPvIdx(-1); if (expQ === i) setExpQ(null); setLinks([]); };
  const handleCSV = e => {
    const f = e.target.files[0]; if (!f) return; setLinks([]);
    const r = new FileReader();
    r.onload = ev => {
      try {
        const parsed = parseCSV(ev.target.result);
        if (!parsed.length) { show("CSV sem nomes para imprimir", "error"); return; }
        // O mesmo CSV de novo não duplica: pedido igual ao que já está na fila fica de fora.
        const naFila = new Set(pages.map(p => p.importRevision).filter(Boolean));
        const novos = parsed.filter(p => !naFila.has(p.importRevision)), iguais = parsed.length - novos.length;
        if (!novos.length) { show("Esses pedidos já estão na fila", "error"); return; }
        setPages(prev => [...prev, ...novos]); setPvIdx(pages.length);
        show(`${novos.length} cartela${novos.length > 1 ? "s" : ""} importada${novos.length > 1 ? "s" : ""}${iguais ? `; ${iguais} já estava${iguais > 1 ? "m" : ""} na fila` : ""}`);
      } catch (error) { show(error.message || "CSV inválido", "error"); }
    };
    r.onerror = () => show("Não foi possível ler o arquivo", "error");
    r.readAsText(f, "UTF-8"); e.target.value = "";
  };
  const upQF = (pi, fi, k, v) => {
    setPages(prev => {
      const n = [...prev]; const pg = { ...n[pi] }; const fl = [...pg.fields];
      fl[fi] = { ...fl[fi], [k]: k === "fs" ? Number(v) : k === "qty" ? Math.max(0, Math.min(LPP, Math.round(Number(v) || 0))) : (k === "margem" || k === "altura") ? (v == null ? undefined : Math.round(Number(v) * 10) / 10) : v };
      if (k === "nome" || k === "qty") delete pg.importRevision;
      // Nome novo entra com as etiquetas que ainda sobram na cartela.
      if (k === "nome" && String(v).trim() && !pg.fields[fi].nome.trim()) fl[fi].qty = Math.max(0, LPP - fl.reduce((t, f, j) => t + (j !== fi && f.nome.trim() ? Number(f.qty) || 0 : 0), 0));
      pg.fields = fl; pg.labels = buildLabels(fl);
      pg.names = fl.filter(f => f.nome.trim()).map(f => f.nome.trim());
      n[pi] = pg; return n;
    }); setLinks([]);
  };
  const mudarCodigo = (i, v) => { setPages(ps => ps.map((p, j) => j === i ? { ...p, pedido: v.slice(0, 200) } : p)); setLinks([]); };
  const novoNome = i => { setPages(ps => ps.map((p, j) => j === i && p.fields.length < 3 ? { ...p, fields: [...p.fields, { ...emptyFields()[0], font: p.fields[0]?.font || DF }] } : p)); };
  const clearAll = () => { if (pages.length && confirm("Limpar toda a fila?")) { setPages([]); setPvIdx(-1); setExpQ(null); setLinks([]); } };

  /* ─── PDF Generation ─── */
  // box (pt): área da célula e largura útil do texto. Padrão = cartela da aba Lápis.
  const drawLabelText = (pg, x, y, name, fm, rgb, fs, fk, box = { w: LW_PT, h: LH_PT, aw: AW, fitH: false }) => {
    const { w: BW, h: BH, aw: BAW } = box;
    const cf = fm[fk] || fm[DF];
    const fc = FONTS[fk] || FONTS[DF];
    const cn = stripEmoji(shown(name, fk));
    if (!cn) return;
    const lines = splitN(cn);
    if (!lines.length) return;
    if (lines.length === 1) {
      let sz = box.fitH ? Math.min(fs, BH / 0.9) : fs; // na mesa, o nome também não passa da altura da célula
      while (sz > MFS && cf.widthOfTextAtSize(lines[0], sz) > BAW) sz -= 0.5;
      const tw = cf.widthOfTextAtSize(lines[0], sz);
      pg.drawText(lines[0], { x: x + (BW - tw) / 2, y: y + (BH - sz) / 2 + sz * fc.yO, size: sz, font: cf, color: rgb(0.216, 0.204, 0.208) });
    } else {
      const mb = Math.min(fs, MLFS);
      const info = lines.map(l => { let sz = mb; while (sz > MFS && cf.widthOfTextAtSize(l, sz) > BAW) sz -= 0.5; return { t: l, s: Math.min(sz, mb) }; });
      const ls = fc.ls;
      let th = info.reduce((s, li) => s + li.s * ls, 0);
      if (th > BH) { const r = BH / th; info.forEach(li => { li.s = Math.max(MFS, li.s * r); }); th = info.reduce((s, li) => s + li.s * ls, 0); }
      let cy = y + (BH + th) / 2 - info[0].s * (ls - 0.2);
      for (const li of info) {
        const tw = cf.widthOfTextAtSize(li.t, li.s);
        pg.drawText(li.t, { x: x + (BW - tw) / 2, y: cy, size: li.s, font: cf, color: rgb(0.216, 0.204, 0.208) });
        cy -= li.s * ls;
      }
    }
  };

  const drawGridCutContour = (pg, ctx, sepRef, PDFLib) => {
    const { PDFName, PDFArray } = PDFLib;
    // Register CutContour color space in page resources
    const pageDict = pg.node;
    let resources = pageDict.get(PDFName.of("Resources"));
    if (!resources) { resources = ctx.obj({}); pageDict.set(PDFName.of("Resources"), resources); }
    let colorSpaces = resources.get(PDFName.of("ColorSpace"));
    if (!colorSpaces) { colorSpaces = ctx.obj({}); resources.set(PDFName.of("ColorSpace"), colorSpaces); }
    colorSpaces.set(PDFName.of("CS_CutContour"), sepRef);

    const gL = ML * MM, gT = PH_PT - MT * MM, gB = gT - ROWS * LH_PT, gR = gL + COLS * LW_PT;
    const ops = [
      "q",
      "/CS_CutContour CS",
      "1 SCN",
      `${CLW.toFixed(2)} w`,
    ];
    // Vertical lines
    for (let c = 0; c <= COLS; c++) {
      const x = gL + c * LW_PT;
      ops.push(`${x.toFixed(2)} ${gT.toFixed(2)} m`, `${x.toFixed(2)} ${gB.toFixed(2)} l`, "S");
    }
    // Horizontal lines
    for (let r = 0; r <= ROWS; r++) {
      const y = gT - r * LH_PT;
      ops.push(`${gL.toFixed(2)} ${y.toFixed(2)} m`, `${gR.toFixed(2)} ${y.toFixed(2)} l`, "S");
    }
    ops.push("Q");
    const opsBytes = new TextEncoder().encode(ops.join("\n"));
    const rawStream = ctx.stream(opsBytes);
    const rawRef = ctx.register(rawStream);
    const contents = pageDict.get(PDFName.of("Contents"));
    if (contents instanceof PDFArray) {
      contents.push(rawRef);
    } else if (contents) {
      pageDict.set(PDFName.of("Contents"), ctx.obj([contents, rawRef]));
    } else {
      pageDict.set(PDFName.of("Contents"), ctx.obj([rawRef]));
    }
  };

  const drawPage = (pg, pd, fm, af, rgb, ctx, sepRef, PDFLib, mat, hdr) => {
    // Gray border at page edge (cartela limit)
    const bw = 0.4;
    pg.drawRectangle({ x: bw / 2, y: bw / 2, width: PW_PT - bw, height: PH_PT - bw, borderWidth: bw, borderColor: rgb(0.216, 0.204, 0.208), color: undefined });

    drawHeader(pg, pd, mat, hdr);
    // Text labels first, then CutContour grid on top
    for (let i = 0; i < pd.labels.length; i++) {
      const col = i % COLS, row = Math.floor(i / COLS);
      if (row >= ROWS) break;
      const lb = pd.labels[i];
      drawLabelText(pg, ML * MM + col * LW_PT, PH_PT - MT * MM - (row + 1) * LH_PT, lb.name, fm, rgb, lb.fs, lb.font);
    }
    drawGridCutContour(pg, ctx, sepRef, PDFLib);
  };

  // Cabeçalho (ver HDR): partes fixas da arte + material, data, código de barras e pedido.
  // `hdr` = { parts: páginas da arte já recortadas, fonts: { regular, black, arial }, ink }.
  // `pl` = onde entra (HDR_PLACE ou mesaHeaderPlace), `pageH` = altura da página em pt.
  const drawHeader = (pg, pd, mat, hdr, pl = HDR_PLACE, pageH = PH_PT) => {
    // Na mesa (pl.extra), o que fica à direita de pl.split anda pl.extra mm para dar espaço ao código de barras.
    const k = pl.s, X = mm => (pl.x + mm * k + (pl.extra && mm >= pl.split ? pl.extra : 0)) * MM, Y = mm => pageH - (pl.y + mm * k) * MM;
    HDR.fixed.forEach(([x0, , , y1], i) => pg.drawPage(hdr.parts[i], { x: X(x0), y: Y(y1), xScale: k, yScale: k }));
    const { regular, black, arial } = hdr.fonts, color = hdr.ink;
    const fit = (font, text, size, maxW, min = 6) => { let s = size * k; while (s > min * k && font.widthOfTextAtSize(text, s) > maxW * k * MM) s -= 0.25 * k; return s; };
    const M = HDR.material;
    [["Adesivo", M.base1], [mat || "", M.base2]].forEach(([t, base]) => {
      if (!t) return;
      const sz = fit(regular, t, M.size, M.maxW);
      pg.drawText(t, { x: X(M.cx) - regular.widthOfTextAtSize(t, sz) / 2, y: Y(base), size: sz, font: regular, color });
    });
    // Aviso amarelo: o pedido tem mais produto (no lugar da data, que saiu do cabeçalho).
    if (pd.maisProdutos) {
      const J = HDR.mais, l1 = "ATENÇÃO!", l2 = "Mais produto no pedido.";
      pg.drawRectangle({ x: X(J.x), y: Y(J.top + J.h), width: J.w * k * MM, height: J.h * k * MM, color: hdr.yellow });
      const s1 = fit(black, l1, J.size1, J.w - 2, 4), s2 = fit(black, l2, J.size2, J.w - 1.6, 3.5);
      pg.drawText(l1, { x: X(J.x + J.w / 2) - black.widthOfTextAtSize(l1, s1) / 2, y: Y(J.top + J.h * 0.46), size: s1, font: black, color });
      pg.drawText(l2, { x: X(J.x + J.w / 2) - black.widthOfTextAtSize(l2, s2) / 2, y: Y(J.top + J.h * 0.82), size: s2, font: black, color });
    }
    const { id, rest } = splitPedido(pd.pedido), C = HDR.code;
    if (id) pg.drawText(id, { x: X(C.x), y: Y(C.base), size: fit(arial, id, C.size, C.maxW), font: arial, color });
    if (rest) pg.drawText(rest, { x: X(C.x), y: Y(C.subBase), size: fit(arial, rest, C.subSize, C.maxW, 5), font: arial, color });
    // QR Code da loja (canto superior direito da folha).
    const q = pl.qr, qm = q.size / QR_ESCOLAR.length;
    for (const r of QR_RETS) pg.drawRectangle({ x: (q.x + r.x * qm) * MM, y: pageH - (q.y + (r.y + 1) * qm) * MM, width: r.w * qm * MM, height: qm * MM, color });
    // Selo do kit: retângulo vermelho com "1 de 2" em branco.
    if (pd.kit) {
      const K = HDR.kit, t = `${pd.kit.n} de ${pd.kit.total}`, sz = fit(black, t, K.size, K.w - 2, 6);
      pg.drawRectangle({ x: X(K.x), y: Y(K.top + K.h), width: K.w * k * MM, height: K.h * k * MM, color: hdr.red });
      const cap = black.heightAtSize(sz, { descender: false }) * 0.72;
      pg.drawText(t, { x: X(K.x + K.w / 2) - black.widthOfTextAtSize(t, sz) / 2, y: Y(K.top + K.h / 2) - cap / 2, size: sz, font: black, color: hdr.white });
    }
    const bc = code128Bars(barcodeText(pd.pedido));
    if (bc && pl.extra) {
      // Mesa: código de barras grande (módulo até 0,45 mm, altura da faixa toda) para o leitor pegar fácil.
      const box = mesaBarcodeBox(pl, bc.width, HDR.h);
      for (const b of bc.bars) pg.drawRectangle({ x: (box.x + b.x * box.m) * MM, y: pageH - (box.y + box.h) * MM, width: b.w * box.m * MM, height: box.h * MM, color });
    } else if (bc) {
      const { m, x0 } = barcodeLayout(bc), B = HDR.barcode;
      for (const b of bc.bars) pg.drawRectangle({ x: X(x0 + b.x * m), y: Y(B.top + B.h), width: b.w * m * k * MM, height: B.h * k * MM, color });
    }
  };

  // Folha da mesa de corte: 4 marcas de registro, e para cada pedido (até 10) o cabeçalho e os nomes
  // nas células da faca. Sem contorno de corte: quem corta é a mesa, pela faca (.plt).
  // `oy` = deslocamento do layout para baixo (mm) e `pageH` = altura da página (pt), para empilhar layouts.
  const drawMesaSheet = (pg, group, fm, mat, hdr, oy = 0, pageH = MESA.page.h * MM) => {
    for (const [cx, cy] of MESA.dots) pg.drawCircle({ x: cx * MM, y: pageH - (cy + oy) * MM, size: (MESA.dot / 2) * MM, color: hdr.ink });
    group.forEach((pd, slot) => {
      const hp = mesaHeaderPlace(slot, HDR.w, HDR.h);
      drawHeader(pg, pd, mat, hdr, { ...hp, y: hp.y + oy, qr: { ...hp.qr, y: hp.qr.y + oy } }, pageH);
      // Cada nome ocupa a célula toda (menos 0,2 mm de cada lado), pelo contorno real das letras.
      const fits = {};
      pd.labels.slice(0, 150).forEach((lb, i) => {
        const b = mesaNameBox(slot, i, lb.margem ?? margem), cf = fm[lb.font] || fm[DF], key = `${lb.font}|${lb.name}|${lb.margem}|${lb.altura}`;
        const fit = fits[key] || (fits[key] = fitLines(splitN(shown(lb.name, lb.font)), measureComEmoji(pdfMeasure(cf), trechos), b.w * MM, b.h * MM, 0.15, (lb.altura ?? alturaDe(lb.font)) * MM));
        for (const it of fit.items) for (const q of it.parts || [{ text: it.text, x: 0 }]) {
          const x = b.x * MM + it.x + q.x * fit.size, y = pageH - (b.y + oy) * MM - it.baseline, lado = q.side * fit.size;
          if (q.emoji) pg.drawPage(hdr.emojis[q.emoji], { x, y: y + q.top * fit.size - lado, width: lado, height: lado });
          else pg.drawText(q.text, { x, y, size: fit.size, font: cf, color: hdr.rgb(0.216, 0.204, 0.208) });
        }
      });
    });
  };

  const genPDFs = async () => {
    if (!total) return;
    setGen(true); setLinks([]); setProg("Carregando...");
    try {
      const PL = await loadPdfLib();
      const { PDFDocument, rgb, StandardFonts, PDFName, PDFArray } = PL;
      const fk = await loadFontkit();
      setProg("Fontes...");
      const fb = {};
      for (const k of FK) { fb[k] = await loadFont(k); }
      // Não gera com fonte trocada: se uma fonte usada na fila não carregou, para e avisa.
      const usadas = new Set(pages.flatMap(p => (p.labels || []).map(l => l.font || DF)));
      const faltando = [...usadas].filter(k => !fb[k]).map(k => FONTS[k]?.label || k);
      if (faltando.length) throw new Error(`A fonte ${faltando.join(" e ")} não carregou. O PDF não foi gerado para não sair com a fonte errada — recarregue a página (Ctrl+F5) e tente de novo.`);
      // Emojis (só na mesa): sem o desenho, não gera, para nenhum nome sair faltando o emoji.
      const desenhos = {};
      if (mesa) {
        for (const e of new Set(pages.flatMap(p => emojisDe(p.fields)))) desenhos[e] = await loadEmojiArt(e);
        const sem = Object.keys(desenhos).filter(e => !desenhos[e]?.length);
        if (sem.length) throw new Error(`O emoji ${sem.join(" ")} não carregou. Confira a internet ou troque o emoji; o PDF não foi gerado.`);
      }
      const ha = await loadHeaderAssets();
      const allP = pages.map(p => ({ ...p, pedido: p.pedido || (mesa ? "" : pedido), dataEnvio: p.dataEnvio || dataEnvio, kit: kitDe(p, pages) }));
      // Mesa: kits do mesmo pedido (_1, _2…) ficam juntos no mesmo layout; até 10 layouts por PDF.
      const groups = mesa ? groupPDFs(packKits(allP, p => barcodeText(p.pedido)), MESA_LAYOUTS_PER_PDF) : groupPDFs(allP, perPdf);
      const lk = [];
      for (let gi = 0; gi < groups.length; gi++) {
        setProg(`PDF ${gi + 1}/${groups.length}`);
        const doc = await PDFDocument.create();
        if (fk) doc.registerFontkit(fk);
        const fm = {};
        for (const [k, b] of Object.entries(fb)) { if (b) try { fm[k] = await doc.embedFont(b); } catch (e) { if (usadas.has(k)) throw new Error(`Não foi possível usar a fonte ${FONTS[k].label} no PDF`); } }
        const hf = await doc.embedFont(StandardFonts.Helvetica);
        if (!fm.cookie) fm.cookie = hf;
        if (!fm.arial) fm.arial = hf;

        // Create CutContour spot color (Separation color space)
        const ctx = doc.context;
        const tintFn = ctx.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 1, 0, 0], N: 1 });
        const tintFnRef = ctx.register(tintFn);
        const sepArray = ctx.obj([PDFName.of("Separation"), PDFName.of("CutContour"), PDFName.of("DeviceCMYK"), tintFnRef]);
        const sepRef = ctx.register(sepArray);

        // Cabeçalho: recortes da arte (caixas em pt, origem embaixo à esquerda) e as fontes dele.
        const tplPage = (await PDFDocument.load(ha.template)).getPage(0);
        const parts = await Promise.all(HDR.fixed.map(([x0, y0, x1, y1]) => doc.embedPage(tplPage, { left: x0 * MM, right: x1 * MM, bottom: (HDR.h - y1) * MM, top: (HDR.h - y0) * MM })));
        const hdr = { parts, ink: PL.cmyk(0, 0, 0, 1), red: PL.cmyk(0, 1, 1, 0), yellow: PL.cmyk(0, 0.1, 1, 0), white: PL.cmyk(0, 0, 0, 0), fonts: {
          regular: await doc.embedFont(ha.regular, { subset: true }), black: await doc.embedFont(ha.black, { subset: true }), arial: await doc.embedFont(ha.arial, { subset: true }) } };
        if (mesa) {
          // Cada emoji vira um desenho reaproveitado em todas as etiquetas (o PDF não cresce por etiqueta).
          hdr.emojis = {};
          for (const e of new Set(groups[gi].flat().flatMap(p => emojisDe(p.fields)))) {
            const d1 = await PDFDocument.create(), pe = d1.addPage([100, 100]);
            for (const { d, fill } of desenhos[e]) { const c = hexToRgb(fill); if (c.every(Number.isFinite)) pe.drawSvgPath(d, { x: 0, y: 100, scale: 100, color: rgb(...c) }); }
            [hdr.emojis[e]] = await doc.embedPdf(await d1.save());
          }
          // Uma página só: a cada 10 pedidos outro layout, 4 cm abaixo do anterior.
          const layouts = groups[gi], pageH = mesaPageHeight(layouts.length) * MM;
          const pg = doc.addPage([MESA.page.w * MM, pageH]);
          layouts.forEach((lay, k) => drawMesaSheet(pg, lay, fm, material, { ...hdr, rgb }, mesaLayoutY(k), pageH));
        }
        else for (const pd of groups[gi]) { const pg = doc.addPage([PW_PT, PH_PT]); drawPage(pg, pd, fm, hf, rgb, ctx, sepRef, PL, material, hdr); }
        const bytes = await doc.save();
        const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
        const d = new Date();
        lk.push({ url, name: `${mesa ? "Mesa_" : ""}${material}_${String(d.getDate()).padStart(2, "0")}${String(d.getMonth() + 1).padStart(2, "0")}_${String(gi + 1).padStart(4, "0")}.pdf`, ct: mesa ? groups[gi].flat().length : groups[gi].length, cartelas: groups[gi].flat() });
      }
      setLinks(lk); setProg("");
      show(`${lk.length} PDF${lk.length > 1 ? "s" : ""} gerado${lk.length > 1 ? "s" : ""}!`);
    } catch (err) {
      show(`Erro: ${err.message}`, "error");
    } finally { setGen(false); }
  };

  /* ─── Preview label render ─── */
  const S = 2.0;
  const renderName = (name, cw, ch, fs, fk) => {
    const fc = FONTS[fk] || FONTS[DF];
    name = shown(name, fk);
    const lines = splitN(name);
    const pp = S * 0.353;
    if (lines.length <= 1) {
      let sz = fs * pp;
      while (sz > 4 && name.length * sz * fc.cw > cw) sz *= 0.95;
      return <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", fontFamily: fc.css, fontSize: sz, color: "#e0e0e0", whiteSpace: "nowrap", textAlign: "center" }}>{name}</div>;
    }
    let sz = fs * pp;
    const lo = Math.max(...lines.map(l => l.length));
    while (sz > 4 && lo * sz * fc.cw > cw) sz *= 0.95;
    const th = lines.length * sz * fc.ls;
    if (th > ch) sz = ch / (lines.length * fc.ls);
    return <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)", fontFamily: fc.css, textAlign: "center", lineHeight: fc.ls, color: "#e0e0e0" }}>{lines.map((l, i) => <div key={i} style={{ fontSize: sz, whiteSpace: "nowrap" }}>{l}</div>)}</div>;
  };

  // Cabeçalho no preview: k = px por mm da arte; left/top em px.
  // pl (mesa): o que fica à direita de pl.split anda pl.extra (mm da folha) e o código de barras sai grande.
  const headerPreview = (k, left, top, pl = null, pv = pvP) => {
            const pt = 0.3528 * k, { id, rest } = splitPedido(pv.pedido), date = shortDate(pv.dataEnvio), bc = code128Bars(barcodeText(pv.pedido));
            const ex = pl?.extra ? pl.extra * (k / pl.s) : 0, sx = x => x * k + (ex && x >= pl.split ? ex : 0);
            // Texto posicionado pela linha de base: o div termina na linha de base (line-height 0 + flex-end).
            const txt = (t, x, base, style, anchor = "left") => (
              <div style={{ position: "absolute", top: base * k, left: anchor === "center" ? sx(x - 30) : sx(x), width: anchor === "center" ? 60 * k : undefined, textAlign: anchor, whiteSpace: "nowrap", lineHeight: 0, color: "#231f20", ...style }}>{t}</div>
            );
            const M = HDR.material, D = HDR.date, C = HDR.code, fundo = assetUrl("templates/cabecalho-lapis-fundo.png");
            return (
              <div style={{ position: "absolute", left, top, width: HDR.w * k + ex, height: HDR.h * k, zIndex: 2 }}>
                {!ex
                  ? <img src={fundo} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
                  : <>
                      <div style={{ position: "absolute", left: 0, top: 0, width: pl.split * k, height: "100%", overflow: "hidden" }}><img src={fundo} alt="" style={{ position: "absolute", left: 0, top: 0, width: HDR.w * k, height: "100%" }} /></div>
                      <div style={{ position: "absolute", left: pl.split * k + ex, top: 0, width: (HDR.w - pl.split) * k, height: "100%", overflow: "hidden" }}><img src={fundo} alt="" style={{ position: "absolute", left: -pl.split * k, top: 0, width: HDR.w * k, height: "100%" }} /></div>
                    </>}
                {txt("Adesivo", M.cx, M.base1 - 1.6, { fontFamily: "'PL Montserrat'", fontSize: M.size * pt }, "center")}
                {txt(material, M.cx, M.base2 - 1.6, { fontFamily: "'PL Montserrat'", fontSize: Math.min(M.size, M.size * 12 / Math.max(12, material.length)) * pt }, "center")}
                {/* a data saiu do cabeçalho: tapa o rótulo "Data de Envio:" que está no fundo da prévia */}
                <div style={{ position: "absolute", left: HDR.dateLabel[0] * k, top: HDR.dateLabel[1] * k, width: (HDR.dateLabel[2] - HDR.dateLabel[0]) * k, height: (HDR.dateLabel[3] - HDR.dateLabel[1]) * k, background: "#fff" }} />
                {pv.maisProdutos && (() => { const J = HDR.mais; return (
                  <div style={{ position: "absolute", left: J.x * k, top: J.top * k, width: J.w * k, height: J.h * k, background: "#ffe100", color: "#231f20", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", lineHeight: 1.05, overflow: "hidden", fontFamily: "'PL Montserrat'", fontWeight: 900 }}>
                    <span style={{ fontSize: J.size1 * pt }}>ATENÇÃO!</span>
                    <span style={{ fontSize: J.size2 * pt, whiteSpace: "nowrap" }}>Mais produto no pedido.</span>
                  </div>); })()}
                {id && txt(id, C.x, C.base - 1.5, { fontFamily: "Arial", fontSize: Math.min(C.size, C.size * 14 / Math.max(14, id.length)) * pt })}
                {rest && txt(rest, C.x, C.subBase - 0.8, { fontFamily: "Arial", fontSize: Math.min(C.subSize, C.subSize * 26 / Math.max(26, rest.length)) * pt })}
                {(() => { const kt = kitDe(pv, pages), K = HDR.kit; return kt && (
                  <div style={{ position: "absolute", left: K.x * k, top: K.top * k, width: K.w * k, height: K.h * k, background: "#e30613", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'PL Montserrat'", fontWeight: 900, fontSize: Math.min(K.size, K.size * 6 / Math.max(6, `${kt.n} de ${kt.total}`.length)) * pt, whiteSpace: "nowrap" }}>{kt.n} de {kt.total}</div>); })()}
                {bc && ex > 0 && (() => { const S0 = k / pl.s, b = mesaBarcodeBox(pl, bc.width, HDR.h); return (
                  <svg width={bc.width * b.m * S0} height={b.h * S0} viewBox={`0 0 ${bc.width} 1`} preserveAspectRatio="none" shapeRendering="crispEdges" style={{ position: "absolute", left: (b.x - pl.x) * S0, top: (b.y - pl.y) * S0 }}>
                    {bc.bars.map((r, i) => <rect key={i} x={r.x} y={0} width={r.w} height={1} fill="#231f20" />)}
                  </svg>); })()}
                {bc && !ex && (() => { const { m, x0 } = barcodeLayout(bc); return (
                  <svg width={bc.width * m * k} height={HDR.barcode.h * k} viewBox={`0 0 ${bc.width} 1`} preserveAspectRatio="none" shapeRendering="crispEdges" style={{ position: "absolute", left: x0 * k, top: HDR.barcode.top * k }}>
                    {bc.bars.map((b, i) => <rect key={i} x={b.x} y={0} width={b.w} height={1} fill="#231f20" />)}
                  </svg>); })()}
              </div>
            );
  };

  // Edição dos nomes do pedido selecionado (painel à direita da visualização).
  const pageEditor = (i, p) => (
    <>
      {p.fields.map((f, fi) => {
        return (
          <div key={fi} style={{ marginBottom: fi < p.fields.length - 1 ? 10 : 0 }}>
            <div style={{ display: "flex", gap: 6, marginBottom: 5 }} onClick={ev => ev.stopPropagation()}>
              <input value={f.nome} onChange={ev => upQF(i, fi, "nome", ev.target.value)} placeholder={`Nome ${fi + 1}`}
                style={{ flex: 1, fontSize: 14, padding: "8px 10px", borderRadius: 8, border: `1px solid ${brd}`, background: cardBg, color: t1, fontFamily: "inherit", outline: "none" }} />
            </div>
            {f.nome.trim() && <div style={{ display: "flex", gap: 3, alignItems: "center", marginBottom: 5 }} onClick={ev => ev.stopPropagation()}>
              <span style={{ fontSize: 9, color: t3, fontWeight: 600, minWidth: 30 }}>QTD</span>
              {QO.map(q => (
                <button key={q} onClick={() => upQF(i, fi, "qty", q)} style={{ flex: 1, padding: "4px 0", borderRadius: 6, border: `1px solid ${f.qty === q ? accent : brd}`, background: f.qty === q ? accentBg : "transparent", color: f.qty === q ? accent : t3, fontSize: 11, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{q}</button>
              ))}
              <input type="number" min="0" max={LPP} value={f.qty} onChange={ev => upQF(i, fi, "qty", ev.target.value)} title="Outra quantidade"
                style={{ width: 54, padding: "4px 6px", borderRadius: 6, border: `1px solid ${QO.includes(f.qty) ? brd : accent}`, background: cardBg, color: t1, fontSize: 12, fontFamily: "monospace", outline: "none" }} />
            </div>}
            {f.nome.trim() && <div style={{ display: "flex", gap: 4, alignItems: "center", marginBottom: 4 }} onClick={ev => ev.stopPropagation()}>
              <span style={{ fontSize: 9, color: t3, fontWeight: 600 }}>FONTE</span>
              {FK.map(k => (
                <button key={k} onClick={() => upQF(i, fi, "font", k)} style={{ padding: "3px 10px", borderRadius: 8, border: `1px solid ${f.font === k ? accent : brd}`, background: f.font === k ? accentBg : "transparent", color: f.font === k ? accent : t3, fontSize: 10, fontWeight: 600, fontFamily: FONTS[k].css, cursor: "pointer" }}>{FONTS[k].label}</button>
              ))}
            </div>}
            {f.nome.trim() && <div style={{ display: "flex", gap: 4, alignItems: "center" }} onClick={ev => ev.stopPropagation()}>
              <span style={{ fontSize: 9, color: t3, fontWeight: 600 }}>TAM</span>
              <input type="range" min="8" max="120" step="1" value={f.fs} onChange={ev => upQF(i, fi, "fs", ev.target.value)} style={{ flex: 1 }} />
              <span style={{ fontSize: 12, fontWeight: 700, color: accent, fontFamily: "monospace", minWidth: 30, textAlign: "right" }}>{f.fs}pt</span>
            </div>}
          </div>
        );
      })}
      {p.fields.length < 3 && <button onClick={() => novoNome(i)} style={{ marginTop: 10, padding: "6px 12px", borderRadius: 8, border: `1px dashed ${brd}`, background: "transparent", color: accent, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>+ Nome</button>}
      <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, fontSize: 12, color: p.maisProdutos ? "#f5c400" : t2, fontWeight: 600, cursor: "pointer" }} onClick={ev => ev.stopPropagation()}>
        <input type="checkbox" checked={!!p.maisProdutos} onChange={ev => { const on = ev.target.checked; setPages(ps => ps.map((x, j) => j === i ? { ...x, maisProdutos: on } : x)); setLinks([]); }} />
        Mais produto no pedido (aviso amarelo no cabeçalho)
      </label>
      {(() => { const tot = p.fields.filter(f => f.nome.trim()).reduce((t, f) => t + (Number(f.qty) || 0), 0); return (
        <div style={{ marginTop: 10, fontSize: 11, fontWeight: 600, color: tot === LPP ? "#10b981" : tot > LPP ? "#ef4444" : "#e8a33d" }}>
          Total: {tot} de {LPP} etiquetas{tot > LPP ? ` — ${tot - LPP} não cabem` : tot < LPP ? ` — ${LPP - tot} espaços em branco` : ""}
        </div>); })()}
    </>
  );

  /* ─── Styles adapted for dark theme ─── */
  const cardBg = "var(--card, #1e1e2e)";
  const brd = "var(--brd, #333)";
  const accent = "#4361ee";
  const accentBg = "rgba(67,97,238,0.12)";
  const t1 = "var(--t1, #e0e0e0)";
  const t2 = "var(--t2, #999)";
  const t3 = "var(--t3, #666)";
  const pink = "#e91e8c";

  /* ─── Mesa de corte: fila, cartela grande no meio e campos ao lado, tudo na altura da tela ─── */
  if (mesa) {
    const AMARELO = "#fbbf24", VERMELHO = "#f87171", VERDE = "#4ade80";
    const caixa = { background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 12, padding: 16 };
    const mini = { padding: "5px 9px", fontSize: 12 };
    const num1 = v => Number(v).toFixed(1).replace(".", ",");
    const reais = v => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const nomeDe = p => String(p.pedido || "").trim() || "sem código";
    const nomesDe = p => (p.fields || []).filter(f => f.nome.trim());
    const soma = fs => fs.filter(f => f.nome.trim()).reduce((t, f) => t + (Number(f.qty) || 0), 0);
    const mudarPagina = (i, dados) => { setPages(ps => ps.map((x, j) => (j === i ? { ...x, ...dados } : x))); setLinks([]); };
    const precoDica = p => (v => (v === null ? "R$" : v.toFixed(2).replace(".", ",")))(precoSugerido(p, precos));

    // Alertas por pedido: "Mais produto" é só um lembrete; o resto pede conferência.
    const alertas = pages.map(() => []);
    for (const a of alertasDaFila()) alertas[a.i].push({ ...a, erro: a.cor === "#ef4444" });
    const conferir = i => alertas[i].some(a => a.tipo !== "Mais produto no pedido");
    const nConferir = pages.filter((_, i) => conferir(i)).length, nErro = pages.filter((_, i) => alertas[i].some(a => a.erro)).length;
    const linhas = pages.map((p, i) => [p, i]).filter(([, i]) => filtro === "todos" || i === pvIdx || (filtro === "conferir") === conferir(i));
    const sel = linhas.some(([, i]) => i === pvIdx) ? pvIdx : linhas[0]?.[1] ?? -1;
    const rascunho = soma(fields) > 0 || pedido.trim() || !!precoForm;

    const cartela = pv => {
      // Uma cartela da folha (a 1ª posição), recortada na linha laranja do gabarito.
      const O = MESA.outline, X = mm => (mm - O.x) * S, Y = mm => (mm - O.y) * S, hp = mesaHeaderPlace(0, HDR.w, HDR.h), labels = pv.labels || [];
      return (
        <div style={{ position: "relative", width: O.w * S, height: O.h * S, background: "#fff", border: "1.5px solid #f39237", overflow: "hidden" }}>
          <style>{`@font-face{font-family:'PL Montserrat';src:url('${assetUrl(HDR_ASSETS.regular)}');font-weight:400}@font-face{font-family:'PL Montserrat';src:url('${assetUrl(HDR_ASSETS.black)}');font-weight:900}`}</style>
          {headerPreview(S * hp.s, X(hp.x), Y(hp.y), hp, pv)}
          <svg width={hp.qr.size * S} height={hp.qr.size * S} viewBox={`0 0 ${QR_ESCOLAR.length} ${QR_ESCOLAR.length}`} shapeRendering="crispEdges" aria-label="QR Code da loja" style={{ position: "absolute", left: X(hp.qr.x), top: Y(hp.qr.y), zIndex: 3 }}>
            {QR_RETS.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill="#231f20" />)}
          </svg>
          {Array.from({ length: 150 }).map((_, i) => {
            const c = mesaCell(0, i), lb = labels[i];
            return (
              <div key={i} style={{ position: "absolute", left: X(c.x), top: Y(c.y), width: c.w * S, height: c.h * S, boxSizing: "border-box", border: `1px solid ${pink}40`, overflow: "hidden" }}>
                {lb && (() => {
                  const nb = mesaNameBox(0, i, lb.margem ?? margem), W = nb.w * S, H = nb.h * S, css = (FONTS[lb.font] || FONTS[DF]).css;
                  const fit = fitLines(splitN(shown(lb.name, lb.font)), measureComEmoji(cssMeasure(css), trechos), W, H, 0.15, (lb.altura ?? alturaDe(lb.font)) * S);
                  return <svg width={W} height={H} style={{ position: "absolute", left: (nb.x - c.x) * S, top: (nb.y - c.y) * S, overflow: "visible" }} data-f={fontsTick}>
                    {(lb.margem ?? margem) > 0 && <rect x={0} y={0} width={W} height={H} fill="none" stroke="#4361ee" strokeOpacity={0.35} strokeDasharray="2 2" strokeWidth={0.6} />}
                    {fit.items.map((it, j) => (it.parts || [{ text: it.text, x: 0 }]).map((q, k) => q.emoji
                      ? <g key={`${j}-${k}`} transform={`translate(${it.x + q.x * fit.size} ${it.baseline - q.top * fit.size}) scale(${q.side * fit.size})`}>{(artes[q.emoji] || []).map((s, n) => <path key={n} d={s.d} fill={s.fill} />)}</g>
                      : <text key={`${j}-${k}`} x={it.x + q.x * fit.size} y={it.baseline} fontSize={fit.size} fontFamily={css} fill="#373435">{q.text}</text>))}
                  </svg>;
                })()}
              </div>
            );
          })}
        </div>
      );
    };
    const LC = MESA.outline.w * S, AC = MESA.outline.h * S;
    const previa = pv => (
      <div className="mc-previa" role="button" tabIndex={0} title="Clique para ampliar" aria-label="Ampliar a prévia" onClick={() => setAmpliada(pv)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setAmpliada(pv); } }}>
        <Ajustada w={LC} h={AC}>{cartela(pv)}</Ajustada>
      </div>
    );
    const avisosDe = l => l.map((a, k) => <p key={k} style={{ color: a.erro ? VERMELHO : AMARELO }}><b>{a.tipo}</b>: {a.texto}</p>);

    /* Uma tela só, na altura da janela: fila à esquerda, cartela grande no meio, campos à direita.
       Os campos editam na hora o pedido escolhido; em "novo", guardam o rascunho até adicionar à fila. */
    const novo = form === "novo" || !total;
    const naFila = novo ? null : pages[sel];
    if (naFila?.vid && antes.current?.vid !== naFila.vid) antes.current = naFila;
    const focarCodigo = () => requestAnimationFrame(() => document.getElementById("mc-codigo")?.focus());
    const abrirNovo = () => { setTela("fila"); setAviso(null); setForm("novo"); focarCodigo(); };
    const escolher = i => { antes.current = pages[i]; setTela("fila"); setAviso(null); setForm(null); setPvIdx(i); };
    const adicionar = () => { const codigo = pedido.trim(); addPage(); setForm("novo"); setPedido(""); setMaisForm(false); setAviso({ texto: `${codigo || "Pedido sem código"} adicionado.` }); focarCodigo(); };
    const descartar = () => {
      if (rascunho && !confirm("O pedido novo ainda não foi adicionado à fila. Descartar?")) return;
      setFields(emptyFields()); setPedido(""); setPrecoForm(null); setMaisForm(false); setForm(null);
    };
    const remover = i => { const p = pages[i]; rmPage(i); setPvIdx(-1); setAviso({ texto: `${nomeDe(p)} removido.`, volta: { p, i } }); };
    const desfazerMudancas = () => { const a = antes.current; if (a.preco !== naFila.preco) mudarPreco(a, a.preco ?? null); setPages(ps => ps.map(x => (x.vid === a.vid ? a : x))); setLinks([]); };

    const p = naFila || (novo ? { pedido, fields, labels: curL, maisProdutos: maisForm } : null);
    const muda = (k, i, v) => (naFila ? upQF(sel, i, k, v) : k === "nome" ? upN(i, v) : upF(i, k, v));
    const medida = (f, i, k, rotulo, padrao, min, max) => (
      <label title={f[k] != null ? "Só neste nome. Apague para voltar ao padrão." : "Padrão de Ajustes"}>{rotulo}{" "}
        <input type="number" min={min} max={max} step={0.1} value={f[k] ?? ""} placeholder={num1(padrao)} onChange={e => { const v = parseFloat(e.target.value); muda(k, i, Number.isFinite(v) ? Math.round(Math.max(min, Math.min(max, v)) * 10) / 10 : null); }} /></label>
    );
    const campos = () => {
      const tot = soma(p.fields), mudou = naFila && antes.current?.vid === naFila.vid && antes.current !== naFila;
      return <aside className="ld-campos mc-campos" aria-label={naFila ? "Editar pedido" : "Novo pedido"} onFocusCapture={() => { if (naFila && pvIdx !== sel) setPvIdx(sel); }}>
        <div className="mc-cabeca">
          <h3>{naFila ? `Pedido ${sel + 1} de ${total}` : "Novo pedido"}</h3>
          {naFila && <button className="bs" style={mini} onClick={() => remover(sel)}>Remover</button>}
          {!naFila && (rascunho || total > 0) && <button className="bs" style={mini} onClick={descartar}>{rascunho ? "Descartar" : "Fechar"}</button>}
        </div>
        <div className="mc-codigo">
          <label>Código do pedido
            <input id="mc-codigo" value={p.pedido || ""} placeholder="ex.: 251101ABC123" style={{ fontFamily: "monospace" }} onChange={e => (naFila ? mudarCodigo(sel, e.target.value) : setPedido(e.target.value))} onBlur={e => { const v = e.target.value.trim(); if (v !== e.target.value) { if (naFila) mudarCodigo(sel, v); else setPedido(v); } }} />
          </label>
          <div>Preço (R$)
            <CampoReais key={naFila?.vid || "novo"} rotulo="Preço de venda" valor={(naFila ? p.preco : precoForm) ?? undefined} dica={precoDica(p)} onMudar={v => (naFila ? mudarPreco(p, v) : setPrecoForm(v))} style={{ width: "100%" }} />
          </div>
        </div>
        {p.fields.map((f, i) => (
          <div key={i} className="mc-nome">
            <input value={f.nome} placeholder={`Nome ${i + 1}`} aria-label={`Nome ${i + 1}`} title='Use "-" para quebrar em 2 linhas' onChange={e => muda("nome", i, e.target.value)} />
            <select value={f.emoji || ""} aria-label={`Emoji do nome ${i + 1}`} title="Emoji" onChange={e => muda("emoji", i, e.target.value)}><option value="">☺</option>{[...new Set([...(f.emoji ? [f.emoji] : []), ...EMOJIS])].map(e => <option key={e} value={e}>{e}</option>)}</select>
            <div className="ld-qtd">
              {QO.map(q => <button key={q} className={f.qty === q ? "bp" : "bs"} aria-pressed={f.qty === q} onClick={() => muda("qty", i, q)}>{q}</button>)}
              <input type="number" min={0} max={LPP} value={f.qty} aria-label={`Quantidade do nome ${i + 1}`} onChange={e => muda("qty", i, e.target.value)} />
            </div>
            <select value={f.font || DF} aria-label={`Fonte do nome ${i + 1}`} onChange={e => muda("font", i, e.target.value)}>{FK.map(k => <option key={k} value={k}>{FONTS[k].upper ? "Arial" : FONTS[k].label}</option>)}</select>
          </div>
        ))}
        <div className="mc-total">
          <b style={{ color: tot > LPP ? VERMELHO : tot === LPP ? VERDE : "var(--t2)" }}>{tot} de {LPP} etiquetas{tot > LPP ? `: diminua ${tot - LPP}` : ""}</b>
          {naFila && p.fields.length < 3 && <button className="bs" style={mini} onClick={() => novoNome(sel)}>+ Nome</button>}
        </div>
        <label><input type="checkbox" checked={!!p.maisProdutos} onChange={e => (naFila ? mudarPagina(sel, { maisProdutos: e.target.checked }) : setMaisForm(e.target.checked))} /> Mais produto no pedido (aviso amarelo)</label>
        {nomesDe(p).length > 0 && <details className="mc-medidas">
          <summary>Tamanho de cada nome{p.fields.some(f => f.margem != null || f.altura != null) ? " (alterado)" : ""}</summary>
          {p.fields.map((f, i) => f.nome.trim() && <div key={i}>
            <b>{f.nome.trim()}</b>
            {medida(f, i, "margem", "Margem", margem, 0, 5)}
            {medida(f, i, "altura", "Altura", alturaDe(f.font || DF), 2, 15)}
            {f.emoji && <button className="bs" style={mini} onClick={() => muda("emojiPos", i, f.emojiPos === "after" ? "before" : "after")}>Emoji {f.emojiPos === "after" ? "depois" : "antes"}</button>}
          </div>)}
        </details>}
        <div className="mc-avisos">
          {naFila ? avisosDe(alertas[sel].filter(a => !/^(Mais produto|Etiquetas demais|Observação)/.test(a.tipo)))
            : nomesPequenos(p).map(({ nome, h }) => <p key={nome} style={{ color: AMARELO }}><b>Letra pequena ({num1(Math.floor(h * 10) / 10)} mm)</b>: {nome}. Use "-" para quebrar em 2 linhas.</p>)}
        </div>
        <ListaObs itens={pages.map((x, i) => ({ id: i, nomes: nomesDe(x).map(f => f.nome.trim()).join(", "), codigo: nomeDe(x), texto: limpaObs(x.obs) })).filter(o => o.texto)} atual={naFila ? sel : null} onIr={escolher} />
        <div className="mc-acao">
          {naFila ? mudou && <button className="bs" onClick={desfazerMudancas}>Desfazer mudanças</button>
            : <button className="bp" disabled={!podeAdd} onClick={adicionar}>Adicionar à fila</button>}
        </div>
      </aside>;
    };

    const ajuste = (rotulo, v, set, min, max, padrao) => (
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ width: 130 }}>{rotulo}</span>
        <button className="bs" style={mini} aria-label={`Diminuir ${rotulo}`} onClick={() => set(v - 0.1)}>−</button>
        <input type="range" aria-label={rotulo} min={min} max={max} step={0.1} value={v} onChange={e => set(e.target.value)} style={{ flex: 1, minWidth: 120 }} />
        <button className="bs" style={mini} aria-label={`Aumentar ${rotulo}`} onClick={() => set(v + 0.1)}>+</button>
        <b style={{ width: 56, textAlign: "right", color: "var(--t1)" }}>{num1(v)} mm</b>
        <button className="bs" style={{ ...mini, visibility: v === padrao ? "hidden" : "visible" }} onClick={() => set(padrao)}>Voltar a {num1(padrao)}</button>
      </div>
    );
    const vizinho = d => { const alvo = naFila && linhas[linhas.findIndex(([, i]) => i === sel) + d]; return alvo ? () => escolher(alvo[1]) : null; };
    const nPdf = Math.ceil(layouts / MESA_LAYOUTS_PER_PDF), vagas = layouts * MESA_SLOTS - total;
    return (
      <div className="ld mc-tela">
        {toast && <div role="status" className="mc-toast" style={{ borderColor: toast.type === "error" ? VERMELHO : VERDE }}>{toast.type === "error" ? "⚠" : "✓"} {toast.msg}<AutoDismiss key={toast.msg} onClose={() => setToast(null)} /></div>}
        {ampliada && <PreviaAmpliada titulo={nomeDe(ampliada)} inicial={1} onFechar={() => setAmpliada(null)}><Ajustada w={LC} h={AC} soLargura>{cartela(ampliada)}</Ajustada></PreviaAmpliada>}
        <input ref={fileRef} type="file" accept=".csv,.txt" onChange={e => { setTela("fila"); setForm(null); setPvIdx(-1); setFiltro("todos"); setAviso(null); handleCSV(e); }} style={{ display: "none" }} />
        <section className="mc-fila" aria-label="Fila de impressão">
          <div className="mc-topo">
            <h2>Mesa de corte</h2>
            <nav className="ld-abas" aria-label="Partes da Mesa de corte">
              {[["fila", "Fila"], ["lucro", "Lucro"], ["ajustes", "Ajustes"]].map(([k, l]) => <button key={k} aria-current={tela === k ? "page" : undefined} onClick={() => { if (k === "lucro") comVendas(() => null); setTela(k); }}>{l}</button>)}
            </nav>
            <div className="mc-dupla"><button className="bs" onClick={() => fileRef.current?.click()}>Importar CSV</button><button className="bs" onClick={abrirNovo}>+ Novo</button></div>
            {total > 0 && <div className="mc-filtros" role="group" aria-label="Filtrar pedidos">
              {[["todos", "Todos", total], ["conferir", "Conferir", nConferir], ["pronto", "Prontos", total - nConferir]].map(([k, l, n]) => <button key={k} className="ld-filtro" aria-pressed={filtro === k} onClick={() => { setFiltro(k); setPvIdx(-1); if (!rascunho) setForm(null); }}>{l} {n}</button>)}
            </div>}
          </div>
          <div role="status">{aviso && <p className="mc-aviso"><span>✓ {aviso.texto}</span>{aviso.volta && <button className="bs" style={mini} onClick={() => { const { p, i } = aviso.volta; setPages(ps => (ps.some(x => x.vid === p.vid) ? ps : [...ps.slice(0, i), p, ...ps.slice(i)])); setForm(null); setPvIdx(i); setLinks([]); setAviso(null); }}>Desfazer</button>}</p>}</div>
          {!queueSaved && total > 0 && <p role="alert" className="mc-aviso" style={{ color: VERMELHO }}>A fila não pôde ser salva. Gere os PDFs antes de sair desta aba.</p>}
          <div className="mc-lista">
            {(rascunho || (novo && total > 0)) && <div className={`ld-linha${novo ? " sel" : ""}`}><button className="ld-pedido" onClick={abrirNovo}><span><span className="ld-nomes">{nomesDe({ fields }).map(f => f.nome.trim()).join(", ") || "Novo pedido"}</span><span className="ld-sub">Ainda fora da fila</span></span></button></div>}
            {linhas.map(([p, i]) => {
              const l = alertas[i], erro = l.some(a => a.erro), tipos = [...new Set(l.filter(a => a.tipo !== "Mais produto no pedido").map(a => a.tipo.replace(/ \(.*/, "")))];
              return <div key={p.vid || i} className={`ld-linha${!novo && sel === i ? " sel" : ""}`}>
                <button className="ld-pedido" aria-current={!novo && sel === i ? "true" : undefined} onClick={() => escolher(i)}>
                  <span>
                    <span className="ld-nomes">{nomesDe(p).map(f => `${f.nome.trim()} ×${f.qty}`).join(", ") || "Sem nome"}</span>
                    <span className="ld-sub">{nomeDe(p)}</span>
                    {(tipos.length > 0 || p.maisProdutos) && <span className="ld-sub" style={{ color: erro ? VERMELHO : AMARELO }}>⚠ {[...tipos, ...(p.maisProdutos ? ["Mais produto"] : [])].join(", ")}</span>}
                  </span>
                  {!tipos.length && <span style={{ color: VERDE }} title="Pronto" aria-label="Pronto">✓</span>}
                </button>
              </div>;
            })}
            {!linhas.length && <p className="mc-vazia">{total ? "Nenhum pedido neste filtro." : "A fila está vazia. Importe o CSV ou preencha os campos ao lado."}</p>}
          </div>
          {total > 0 && <div className="mc-gerar">
            <div className="mc-total"><span><b>{total} cartela{total > 1 ? "s" : ""}</b> · {layouts} layout{layouts > 1 ? "s" : ""}{custos[material] > 0 && ` · ${reais(custos[material] * total)}`}</span><button className="mc-link" onClick={() => { clearAll(); setAviso(null); }}>Limpar</button></div>
            <span style={{ color: nErro ? VERMELHO : "var(--t2)" }}>{nErro ? `${nErro} pedido${nErro > 1 ? "s" : ""} com erro, confira antes` : vagas ? `Cabe${vagas > 1 ? "m" : ""} mais ${vagas} sem gastar outro layout` : "Layouts cheios"}</span>
            <div className="mc-dupla" role="group" aria-label="Material deste PDF">{["Branco", "Transparente"].map(m => <button key={m} className="ld-filtro" aria-pressed={material === m} disabled={gen} onClick={() => { setMaterial(m); setLinks([]); }}>{m}</button>)}</div>
            {links.length > 0 && <div className="mc-links">{links.map((l, i) => <a key={l.url} className="bp" href={l.url} download={l.name} title={l.name} onClick={() => lancarPdf(l.cartelas)}>↓ Baixar PDF{links.length > 1 ? ` ${i + 1}` : ""} ({l.ct})</a>)}</div>}
            <button className={links.length ? "bs" : "bp"} disabled={gen} onClick={genPDFs}>{gen ? prog || "Gerando…" : links.length ? "Gerar de novo" : nPdf > 1 ? `Gerar ${nPdf} PDFs` : "Gerar PDF"}</button>
          </div>}
        </section>

        {tela === "fila" && (p ? <><div className="mc-meio"><Setas chave={naFila?.vid || "novo"} anterior={vizinho(-1)} proximo={vizinho(1)}>{previa(p)}</Setas></div>{campos()}</> : <p className="mc-vazia mc-resto">Nenhum pedido neste filtro.</p>)}

        {tela === "lucro" && <Suspense fallback={<p style={{ fontSize: 13, color: "var(--t2)" }}>Carregando…</p>}><div className="mc-resto"><LucroLapis lotes={vendas} atual={atual} setPrecos={setPrecos} setTaxas={setTaxas} comSku={false} kits={KITS_MESA} textos={TEXTOS_MESA}
          custos={["Branco", "Transparente"].map(m => [`Cartela ${m} (R$)`, custos[m], v => setCustos(c => ({ ...c, [m]: v }))])}
          onPreco={(id, v) => { setPages(ps => ps.map(p => p.vid === id ? { ...p, preco: v ?? undefined } : p)); mudarVendas([id], l => definirPreco(l, id, v)); }}
          onRecalcular={ids => mudarVendas(ids, l => recalcular(l, ids, { ...atual, custoMetro: atual.custoDe(l) }))}
          onRemover={ids => comVendas(() => gravarVendasMesa({ apagar: ids }))}
          baixarTexto={(t, nome) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([t], { type: "text/plain;charset=utf-8" })); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }}
          onFechar={() => setTela("fila")} /></div></Suspense>}

        {tela === "ajustes" && <div className="mc-resto" style={{ ...caixa, display: "flex", flexDirection: "column", gap: 16, fontSize: 13, color: "var(--t2)" }}>
          <h3 style={{ fontSize: 15, color: "var(--t1)" }}>Tamanho dos nomes</h3>
          {ajuste("Margem do nome", margem, setMargem, 0, 5, MARGEM_PADRAO)}
          {FK.map(fk => <div key={fk}>{ajuste(`Altura ${FONTS[fk].upper ? "Arial" : FONTS[fk].label}`, alturas[fk], v => setAltura(fk, v), 2, 15, ALTURA_PADRAO[fk])}</div>)}
          <p style={{ lineHeight: 1.6 }}>A margem é o espaço entre o nome e a linha de corte, em cada lado. A altura é o limite das letras nos nomes curtos. Vale para toda a fila, menos os nomes com medida própria.</p>
        </div>}
      </div>
    );
  }

  return (
    <>
    <LapisImport onAddOrders={addReviewedOrders} queuedRevisions={pages.map(page => page.importRevision).filter(Boolean)} />
    {!queueSaved && pages.length > 0 && <p role="alert" style={{ color: "#9b3131", padding: "8px 16px" }}>Não foi possível salvar a fila nesta sessão. Gere os PDFs antes de trocar de aba ou recarregar.</p>}
    <div style={{ display: "flex", gap: 24, animation: "fadeIn .3s" }}>
      {/* Toast */}
      {toast && (
        <div style={{ position: "fixed", top: 20, right: 20, padding: "12px 20px", borderRadius: 10, background: toast.type === "error" ? "rgba(239,68,68,0.15)" : "rgba(16,185,129,0.15)", border: `1px solid ${toast.type === "error" ? "#ef4444" : "#10b981"}`, color: toast.type === "error" ? "#ef4444" : "#10b981", fontSize: 13, fontWeight: 500, boxShadow: "0 8px 30px rgba(0,0,0,0.3)", zIndex: 999, display: "flex", gap: 8, alignItems: "center" }}>
          <span style={{ fontSize: 16 }}>{toast.type === "error" ? "!" : "ok"}</span>{toast.msg}
          <AutoDismiss onClose={() => setToast(null)} />
        </div>
      )}

      {/* LEFT PANEL — Controls */}
      <div style={{ width: 360, flexShrink: 0, display: "flex", flexDirection: "column", gap: 0, background: cardBg, borderRadius: 14, border: `1px solid ${brd}`, overflow: "hidden", height: PH * S + 40 }}>

        {/* Header */}
        <div style={{ padding: "16px 20px", borderBottom: `1px solid ${brd}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: accent, display: "flex", alignItems: "center", justifyContent: "center" }}><span style={{ fontSize: 15, fontWeight: 700, color: "#fff" }}>PL</span></div>
            <div><div style={{ fontSize: 16, fontWeight: 700, color: t1 }}>PrintLab</div><div style={{ fontSize: 11, color: t3 }}>Gerador de Etiquetas para Lapis</div></div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <div style={{ flex: 1 }}>
              <label style={{ display: "block", fontSize: 10, fontWeight: 600, color: t3, marginBottom: 4, textTransform: "uppercase", letterSpacing: 1 }}>N Pedido</label>
              <input placeholder="323265626" value={pedido} onChange={e => setPedido(e.target.value)} style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: `1px solid ${brd}`, background: "var(--bg, #12121a)", color: t1, fontSize: 13, fontFamily: "inherit", outline: "none" }} />
            </div>
            <div style={{ flex: 1 }}>
              <label style={{ display: "block", fontSize: 10, fontWeight: 600, color: t3, marginBottom: 4, textTransform: "uppercase", letterSpacing: 1 }}>Data Envio</label>
              <input placeholder="01/04/2026" value={dataEnvio} onChange={e => setDataEnvio(e.target.value)} style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: `1px solid ${brd}`, background: "var(--bg, #12121a)", color: t1, fontSize: 13, fontFamily: "inherit", outline: "none" }} />
            </div>
          </div>
        </div>

        {/* Material selector */}
        <div style={{ padding: "10px 20px", borderBottom: `1px solid ${brd}`, display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 10, fontWeight: 600, color: t3, textTransform: "uppercase", letterSpacing: 1 }}>Material</span>
          {["Branco", "Transparente"].map(m => (
            <button key={m} onClick={() => { setMaterial(m); setLinks([]); }} style={{ flex: 1, padding: "7px", borderRadius: 8, border: `1px solid ${material === m ? accent : brd}`, background: material === m ? accentBg : "transparent", color: material === m ? accent : t2, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{m}</button>
          ))}
        </div>

        {/* Actions */}
        <div style={{ padding: "10px 20px", borderBottom: `1px solid ${brd}`, display: "flex", gap: 6 }}>
          <button onClick={() => setManualOpen(!manualOpen)} style={{ flex: 1, padding: "8px", borderRadius: 8, border: `1px solid ${manualOpen ? accent : brd}`, background: manualOpen ? accentBg : "transparent", color: manualOpen ? accent : t2, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{manualOpen ? "X Fechar" : "+ Manual"}</button>
          <button onClick={() => fileRef.current?.click()} style={{ flex: 1, padding: "8px", borderRadius: 8, border: `1px solid ${brd}`, background: "transparent", color: t2, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>CSV</button>
          <input ref={fileRef} type="file" accept=".csv,.txt" onChange={handleCSV} style={{ display: "none" }} />
          {total > 0 && <button onClick={clearAll} style={{ padding: "8px 12px", borderRadius: 8, border: `1px solid ${brd}`, background: "transparent", color: "#ef4444", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }} title="Limpar fila">Limpar</button>}
        </div>

        {/* Manual form */}
        {manualOpen && (
          <div style={{ padding: "14px 20px", borderBottom: `1px solid ${brd}`, overflowY: "auto", flex: pages.length > 0 ? "none" : 1, minHeight: 0, maxHeight: pages.length > 0 ? 360 : undefined }}>
            {fields.map((f, idx) => (
              <div key={idx} style={{ background: "var(--bg, #12121a)", border: `1px solid ${f.nome.trim() ? "#34d399" : brd}`, borderRadius: 10, padding: 12, marginBottom: 8 }}>
                <input placeholder={`Nome ${idx + 1}`} value={f.nome} onChange={e => upN(idx, e.target.value)}
                  style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: `1px solid ${brd}`, background: cardBg, color: t1, fontSize: 14, fontFamily: "inherit", marginBottom: 8, outline: "none" }} />

                {/* Qty buttons */}
                <div style={{ display: "flex", gap: 3, marginBottom: 8 }}>
                  {QO.map(q => (
                    <button key={q} onClick={() => upF(idx, "qty", q)} style={{ flex: 1, padding: "5px", borderRadius: 6, border: `1px solid ${f.qty === q ? accent : brd}`, background: f.qty === q ? accentBg : "transparent", color: f.qty === q ? accent : t3, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{q}</button>
                  ))}
                  <input type="number" min="0" max={LPP} value={f.qty} onChange={e => upF(idx, "qty", e.target.value)} title="Outra quantidade" aria-label={`Quantidade do nome ${idx + 1}`}
                    style={{ width: 58, padding: "4px 6px", borderRadius: 6, border: `1px solid ${QO.includes(f.qty) ? brd : accent}`, background: cardBg, color: t1, fontSize: 12, fontFamily: "monospace", outline: "none" }} />
                </div>

                {/* Font selection */}
                <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 8 }}>
                  <span style={{ fontSize: 10, color: t3, fontWeight: 600 }}>FONTE</span>
                  {FK.map(k => (
                    <button key={k} onClick={() => upF(idx, "font", k)} style={{ padding: "5px 14px", borderRadius: 8, border: `1px solid ${f.font === k ? accent : brd}`, background: f.font === k ? accentBg : "transparent", color: f.font === k ? accent : t3, fontSize: 12, fontWeight: 600, fontFamily: FONTS[k].css, cursor: "pointer" }}>{FONTS[k].label}</button>
                  ))}
                </div>

                {/* Font size slider */}
                <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 8 }}>
                  <span style={{ fontSize: 10, color: t3, fontWeight: 600 }}>TAM</span>
                  <input type="range" min="8" max="120" step="1" value={f.fs} onChange={e => upF(idx, "fs", e.target.value)} style={{ flex: 1 }} />
                  <span style={{ fontSize: 13, fontWeight: 700, color: accent, fontFamily: "monospace", minWidth: 34, textAlign: "right" }}>{f.fs}pt</span>
                </div>

                {/* Emoji */}
                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <span style={{ fontSize: 10, color: t3, fontWeight: 600 }}>EMOJI</span>
                  <button onClick={() => setEmojiO(emojiO === idx ? null : idx)} style={{ padding: "2px 10px", borderRadius: 6, border: `1px solid ${emojiO === idx ? accent : brd}`, background: emojiO === idx ? accentBg : "transparent", color: t1, fontSize: 14, cursor: "pointer" }}>{f.emoji || "+"}</button>
                  {f.emoji && <>
                    <button onClick={() => upF(idx, "emojiPos", f.emojiPos === "before" ? "after" : "before")} style={{ padding: "2px 8px", borderRadius: 5, border: `1px solid ${brd}`, background: "transparent", color: t3, fontSize: 10, fontWeight: 600, cursor: "pointer" }}>{f.emojiPos === "before" ? "<-" : "->"}</button>
                    <button onClick={() => upF(idx, "emoji", "")} style={{ background: "none", border: "none", color: "#ef4444", fontSize: 12, cursor: "pointer" }}>X</button>
                  </>}
                </div>
                {emojiO === idx && (
                  <div style={{ marginTop: 6, padding: 6, background: cardBg, border: `1px solid ${brd}`, borderRadius: 8, display: "flex", flexWrap: "wrap", gap: 2, maxHeight: 90, overflowY: "auto" }}>
                    {EMOJIS.map((em, ei) => (
                      <button key={ei} onClick={() => { upF(idx, "emoji", em); setEmojiO(null); }} style={{ width: 28, height: 28, borderRadius: 5, border: "none", background: f.emoji === em ? accentBg : "transparent", fontSize: 15, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>{em}</button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Add to queue button — always visible when manual is open */}
        {manualOpen && (
          <div style={{ padding: "8px 20px", borderBottom: `1px solid ${brd}` }}>
            {hasC && <div style={{ marginBottom: 8, fontSize: 11, fontWeight: 600, color: totalForm === LPP ? "#10b981" : totalForm > LPP ? "#ef4444" : "#e8a33d" }}>
              Total: {totalForm} de {LPP} etiquetas{totalForm > LPP ? ` — diminua ${totalForm - LPP} para adicionar` : totalForm < LPP ? ` — ${LPP - totalForm} espaços em branco` : ""}
            </div>}
            <button onClick={addPage} disabled={!podeAdd} style={{ width: "100%", padding: "10px", borderRadius: 8, border: "none", background: podeAdd ? accent : brd, color: podeAdd ? "#fff" : t3, fontSize: 13, fontWeight: 600, cursor: podeAdd ? "pointer" : "not-allowed", fontFamily: "inherit" }}>Adicionar a fila</button>
          </div>
        )}

        {/* Queue */}
        <div style={{ flex: 1, overflowY: "auto", padding: "10px 20px" }}>
          {pages.length > 0 ? <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 10, fontWeight: 600, color: t3, textTransform: "uppercase", letterSpacing: 1 }}>Fila de impressao</span>
              <span style={{ fontSize: 11, color: t3, fontFamily: "monospace" }}>{total} pag | {Math.ceil(total / perPdf)} PDF{Math.ceil(total / perPdf) > 1 ? "s" : ""}</span>
            </div>
            {pages.map((p, i) => {
                            const isSel = pvIdx === i;
              return (
                <div key={i} style={{ marginBottom: 4, borderRadius: 8, overflow: "hidden", border: `1px solid ${isSel ? accent : brd}`, background: isSel ? accentBg : cardBg, transition: "border-color 0.12s" }}>
                  <div onClick={() => setPvIdx(i)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", cursor: "pointer", minHeight: 38 }}>
                    <span style={{ fontSize: 11, color: t3, fontWeight: 600, fontFamily: "monospace", minWidth: 22 }}>{String(i + 1).padStart(2, "0")}</span>
                    <div style={{ flex: 1, overflow: "hidden" }}>
                      <div style={{ fontSize: 13, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: t1 }}>{(p.fields || []).filter(f => f.nome.trim()).map((f, _, l) => l.length > 1 ? `${f.nome.trim()} (${f.qty})` : f.nome.trim()).join(" | ") || "(vazio)"}</div>
                      {p.pedido && <div style={{ fontSize: 10, color: t3, marginTop: 1 }}>{p.pedido}</div>}
                      {limpaObs(p.obs) && <div style={{ fontSize: 10, color: "#e8a33d", marginTop: 1, fontWeight: 600 }}>⚠ {limpaObs(p.obs)}</div>}
                      {avisoPequeno(p)}
                    </div>
                    <button onClick={ev => { ev.stopPropagation(); rmPage(i); }} style={{ background: "none", border: "none", color: "#ef4444", fontSize: 13, opacity: 0.5, cursor: "pointer" }}>X</button>
                  </div>
                </div>
              );
            })}
          </> : (
            <div style={{ textAlign: "center", padding: "48px 20px", color: t3 }}>
              <div style={{ fontSize: 14, fontWeight: 500 }}>Fila vazia</div>
              <div style={{ fontSize: 12, marginTop: 4 }}>Adicione manualmente ou importe CSV</div>
            </div>
          )}
        </div>

        {/* Bottom — PDF gen */}
        <div style={{ padding: "12px 20px", borderTop: `1px solid ${brd}` }}>
          {links.length > 0 && (
            <div style={{ marginBottom: 8, display: "flex", flexDirection: "column", gap: 3 }}>
              {links.map((l, i) => (
                <a key={i} href={l.url} download={l.name} onClick={() => lancarPdf(l.cartelas)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", borderRadius: 8, background: "rgba(16,185,129,0.1)", border: "1px solid rgba(16,185,129,0.3)", color: t1, textDecoration: "none", fontSize: 13, fontWeight: 500 }}>
                  <span style={{ color: "#10b981" }}>DL</span>
                  <span style={{ flex: 1 }}>{l.name}</span>
                  <span style={{ color: "#10b981", fontSize: 11, fontFamily: "monospace" }}>{l.ct}pg</span>
                </a>
              ))}
            </div>
          )}
          <button onClick={genPDFs} disabled={total === 0 || gen} style={{ width: "100%", padding: "12px", borderRadius: 8, border: "none", background: total === 0 ? brd : gen ? t3 : accent, color: total === 0 ? t3 : "#fff", fontSize: 14, fontWeight: 600, cursor: total === 0 || gen ? "not-allowed" : "pointer", fontFamily: "inherit", boxShadow: total > 0 && !gen ? "0 2px 12px rgba(67,97,238,0.2)" : "none" }}>
            {gen ? `${prog}` : `Gerar ${total > 0 ? Math.ceil(total / perPdf) : 0} PDF${Math.ceil(total / perPdf) > 1 ? "s" : ""}`}
          </button>
        </div>
      </div>

      {/* RIGHT PANEL — Preview */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center" }}>
        {/* Navigation */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
          {total > 0 && <button onClick={() => setPvIdx(p => Math.max(0, (p === -1 ? pages.length : p) - 1))} style={{ padding: "7px 16px", borderRadius: 8, border: `1px solid ${brd}`, background: cardBg, color: t2, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit" }}>{"<"}</button>}
          <span style={{ fontSize: 13, fontWeight: isEd ? 600 : 400, color: isEd ? "#10b981" : t2, fontFamily: "monospace" }}>
            {isEd ? "Editor" : ` ${pvIdx + 1} / ${total}`}
            {!isEd && <span style={{ color: t3, marginLeft: 6 }}>PDF {Math.floor(pvIdx / perPdf) + 1}</span>}
          </span>
          {total > 0 && <button onClick={() => setPvIdx(p => p === -1 ? -1 : p < pages.length - 1 ? p + 1 : -1)} style={{ padding: "7px 16px", borderRadius: 8, border: `1px solid ${brd}`, background: cardBg, color: t2, fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit" }}>{">"}</button>}
          {!isEd && <button onClick={() => setPvIdx(-1)} style={{ padding: "7px 14px", borderRadius: 8, border: "1px solid rgba(16,185,129,0.3)", background: "rgba(16,185,129,0.1)", color: "#10b981", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>Editor</button>}
        </div>

        {/* Page preview */}
        <div style={{ position: "relative", width: PW * S, height: PH * S, background: "#ffffff", borderRadius: 8, boxShadow: "0 4px 32px rgba(0,0,0,0.3)", border: `1px solid ${brd}`, overflow: "hidden" }}>
          {/* Gray border — cartela limit */}
          <div style={{ position: "absolute", inset: 0, border: "1.5px solid #373435", borderRadius: 0, pointerEvents: "none", zIndex: 5 }} />
          {/* QR Code da loja — canto superior direito */}
          <svg width={QR_MM * S} height={QR_MM * S} viewBox={`0 0 ${QR_ESCOLAR.length} ${QR_ESCOLAR.length}`} shapeRendering="crispEdges" aria-label="QR Code da loja" style={{ position: "absolute", left: QR_X * S, top: QR_Y * S, zIndex: 3 }}>
            {QR_RETS.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill="#231f20" />)}
          </svg>
          {/* Cabeçalho: arte do Corel sem as partes variáveis + material, data, código de barras e pedido */}
          <style>{`@font-face{font-family:'PL Montserrat';src:url('${assetUrl(HDR_ASSETS.regular)}');font-weight:400}@font-face{font-family:'PL Montserrat';src:url('${assetUrl(HDR_ASSETS.black)}');font-weight:900}`}</style>
          {headerPreview(S, HX * S, HY * S)}

          {/* Grid lines */}
          {Array.from({ length: COLS + 1 }).map((_, c) => (
            <div key={`v${c}`} style={{ position: "absolute", left: (ML + c * LW) * S, top: MT * S, width: 1, height: GH * S, background: pink, opacity: 0.25 }} />
          ))}
          {Array.from({ length: ROWS + 1 }).map((_, r) => (
            <div key={`h${r}`} style={{ position: "absolute", left: ML * S, top: (MT + r * LH) * S, width: GW * S, height: 1, background: pink, opacity: 0.25 }} />
          ))}

          {/* Labels */}
          {pvL.map((lb, i) => {
            const col = i % COLS, row = Math.floor(i / COLS);
            if (row >= ROWS) return null;
            return (
              <div key={i} style={{ position: "absolute", left: (ML + col * LW) * S + 1, top: (MT + row * LH) * S, width: LW * S - 2, height: LH * S, overflow: "hidden" }}>
                {renderName(lb.name, LW * S, LH * S, lb.fs, lb.font)}
              </div>
            );
          })}

          {/* Empty state */}
          {pvL.length === 0 && (
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6 }}>
              <div style={{ width: 44, height: 44, borderRadius: 12, background: accent, display: "flex", alignItems: "center", justifyContent: "center" }}><span style={{ fontSize: 18, fontWeight: 700, color: "#fff" }}>PL</span></div>
              <span style={{ fontSize: 14, fontWeight: 600, color: "#666" }}>PrintLab</span>
              <span style={{ fontSize: 12, color: "#999" }}>Adicione nomes ou importe CSV</span>
            </div>
          )}
        </div>
      </div>

      {/* Coluna da direita: edição do pedido em visualização + quadro de atenção */}
      {(() => { const alertas = alertasDaFila(); if (isEd && !alertas.length) return null; return (
      <div style={{ width: 320, flexShrink: 0, alignSelf: "flex-start", position: "sticky", top: 16, display: "flex", flexDirection: "column", gap: 12 }}>
      {!isEd && pages[pvIdx] && (() => { const p = pages[pvIdx]; return (
        <div style={{ background: cardBg, borderRadius: 14, border: `1px solid ${brd}`, overflow: "hidden" }}>
          <div style={{ padding: "14px 18px", borderBottom: `1px solid ${brd}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 10, fontWeight: 600, color: t3, textTransform: "uppercase", letterSpacing: 1 }}>Editar pedido {pvIdx + 1}/{total}</span>
              <button onClick={() => setPvIdx(-1)} style={{ background: "none", border: "none", color: t3, fontSize: 13, cursor: "pointer" }} title="Fechar">X</button>
            </div>
            <label style={{ display: "block", marginTop: 8, fontSize: 10, fontWeight: 600, color: t3 }}>Código do pedido
              <input value={p.pedido || ""} onChange={ev => mudarCodigo(pvIdx, ev.target.value)} onBlur={ev => mudarCodigo(pvIdx, ev.target.value.trim())} placeholder="Sem código"
                style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 4, padding: "8px 10px", borderRadius: 8, border: `1px solid ${p.pedido?.trim() ? brd : "#ef4444"}`, background: "var(--bg, #12121a)", color: t1, fontSize: 15, fontWeight: 700, fontFamily: "monospace", outline: "none" }} />
            </label>
            {limpaObs(p.obs) && <div style={{ fontSize: 11, color: "#e8a33d", marginTop: 4, fontWeight: 600 }}>⚠ {limpaObs(p.obs)}</div>}
            {avisoPequeno(p, 11)}
          </div>
          <div style={{ padding: "14px 18px", maxHeight: "50vh", overflowY: "auto" }}>{pageEditor(pvIdx, p)}</div>
          <div style={{ padding: "10px 18px", borderTop: `1px solid ${brd}`, display: "flex", gap: 6 }}>
            <button onClick={() => setPvIdx(Math.max(0, pvIdx - 1))} disabled={pvIdx === 0} style={{ flex: 1, padding: "8px", borderRadius: 8, border: `1px solid ${brd}`, background: "transparent", color: t2, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{"< Anterior"}</button>
            <button onClick={() => setPvIdx(pvIdx < total - 1 ? pvIdx + 1 : pvIdx)} disabled={pvIdx >= total - 1} style={{ flex: 1, padding: "8px", borderRadius: 8, border: `1px solid ${brd}`, background: "transparent", color: t2, fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>{"Próximo >"}</button>
            <button onClick={() => rmPage(pvIdx)} style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid rgba(239,68,68,0.4)", background: "transparent", color: "#ef4444", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }} title="Tirar da fila">Remover</button>
          </div>
        </div>); })()}
      {alertas.length > 0 && (
        <div style={{ background: cardBg, borderRadius: 14, border: "1px solid rgba(232,163,61,0.45)", overflow: "hidden" }}>
          <div style={{ padding: "12px 18px", borderBottom: `1px solid ${brd}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#e8a33d", textTransform: "uppercase", letterSpacing: 1 }}>⚠ Atenção</span>
            <span style={{ fontSize: 11, color: t3, fontFamily: "monospace" }}>{alertas.length} {alertas.length > 1 ? "itens" : "item"} · {new Set(alertas.map(a => a.i)).size} ped.</span>
          </div>
          <div style={{ maxHeight: isEd ? "75vh" : "32vh", overflowY: "auto", padding: 6 }}>
            {alertas.map((a, k) => (
              <button key={k} onClick={() => setPvIdx(a.i)} title="Ir para o pedido" style={{ display: "flex", gap: 8, width: "100%", textAlign: "left", padding: "7px 10px", borderRadius: 8, border: `1px solid ${pvIdx === a.i ? accent : "transparent"}`, background: pvIdx === a.i ? accentBg : "transparent", cursor: "pointer", fontFamily: "inherit", marginBottom: 2 }}>
                <span style={{ fontSize: 11, color: t3, fontFamily: "monospace", minWidth: 26, paddingTop: 1 }}>{String(a.i + 1).padStart(2, "0")}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 11, fontWeight: 700, color: a.cor }}>{a.tipo}</span>
                  <span style={{ display: "block", fontSize: 11, color: t2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.texto}</span>
                  {a.pedido && <span style={{ display: "block", fontSize: 10, color: t3, fontFamily: "monospace" }}>{a.pedido}</span>}
                </span>
                <span style={{ color: accent, fontSize: 12, alignSelf: "center" }}>→</span>
              </button>
            ))}
          </div>
        </div>
      )}
      </div>); })()}
    </div>
    </>
  );
}

/** Encolhe um desenho de tamanho fixo (w × h px) para caber no espaço que houver; `soLargura` segue só a largura. */
function Ajustada({ w, h, soLargura = false, children }) {
  const ref = useRef(null), [k, setK] = useState(0);
  useEffect(() => {
    const el = ref.current, medir = () => setK(Math.min(el.clientWidth / w, soLargura ? Infinity : el.clientHeight / h));
    const ro = new ResizeObserver(medir); ro.observe(el); medir();
    return () => ro.disconnect();
  }, [w, h, soLargura]);
  return <div ref={ref} style={{ width: "100%", height: soLargura ? h * k : "100%", overflow: "hidden" }}>
    <div style={{ width: w * k, height: h * k, margin: "0 auto", overflow: "hidden" }}><div style={{ width: w, height: h, transform: `scale(${k})`, transformOrigin: "0 0" }}>{children}</div></div>
  </div>;
}

/* Auto-dismiss helper */
function AutoDismiss({ onClose }) {
  useEffect(() => { const t = setTimeout(onClose, 3500); return () => clearTimeout(t); }, []);
  return null;
}
