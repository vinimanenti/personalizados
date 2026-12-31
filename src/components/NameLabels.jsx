import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_OPTS, parseEntries, buildLabel, buildCode, buildHeader, laneWidth, packLabels, optimizeLabels, sheetToSvg, pdfLayers, sheetContent, stackSheets, letterCmyk, cmykToHex, emojisIn, stripIcons, setIcon, mapListNames, PART_SEP, nameIndex, COLOR_PRESETS, PENCIL_COLORS, pencilInk, expandPencilRows, parsePencilList } from "../lib/name-labels.mjs";
import { loadEmojiArt } from "../lib/emoji-art.mjs";
import { ART_KINDS, fitArtBoxes } from "../lib/art-upload.mjs";
import { gruposDoPedido, montagemNormal, otimizarMontagem, alturaTotal, aproveitamento, contarGirados, montagemAlinhada, comCorteFacil, soIniciais, gapDaFonte, GAP_PADRAO, GAP_MIN, GAP_MAX, nomesReduzidos, FAIXA_GAP, TAMANHO_PADRAO, AVISO_PT } from "../lib/lapis-otimizador.mjs";
import { dividirEmPdfs, nomeDaParte, METROS_PADRAO } from "../lib/lapis-lotes.mjs";
import { cortesRetos, pdfDeGuias, TIPOS_DE_GUIA } from "../lib/lapis-guias.mjs";
import { assinatura, jaGerado, lerCodigo } from "../lib/lapis-planilha.mjs";
import { baseDe, consumo, foiImpresso, impressoEm, jaImpressas, juntarPendentes, mapaDeComponentes, marcasDeFaixa, montarLote, mudarEstado, substituidos, vinculo } from "../lib/lapis-historico.mjs";
import { definirPreco, precoDaTabela, recalcular, temPreco } from "../lib/lapis-lucro.mjs";
import CampoReais from "./CampoReais";
import PreviaAmpliada from "./PreviaAmpliada";
import { ListaObs, Setas } from "./PedidoExtras";
import "./lapis-dtf.css";
import { gravar, lerLotes } from "../lib/lapis-historico-db.js";
import { saveArtFile, loadArtFile, deleteArtFile } from "../lib/art-store.js";

const ImportarPedidos = lazy(() => import("./ImportarPedidos"));
const LucroLapis = lazy(() => import("./LucroLapis"));
const HistoricoLapis = lazy(() => import("./HistoricoLapis"));
const PRECOS_KEY = "pencil_dtf_precos_v1", TAXAS_KEY = "pencil_dtf_taxas_v1", SKUS_KEY = "pencil_dtf_skus_v1";
const METROS_KEY = "pencil_dtf_metros_pdf_v1"; // tamanho de cada PDF da fila, em metros (0 = não dividir)
const CUSTO_KEY = "pencil_dtf_custo_v1", PENDENTES_KEY = "pencil_dtf_pendentes_v1";
// Data e hora locais em formato ISO, para o histórico mostrar o horário da produção.
const agora = () => new Date().toLocaleString("sv-SE").replace(" ", "T");
const MM = 72 / 25.4; // mm → pt
const STORE_KEY = "name_labels_v1";
const QUEUE_KEY = "name_labels_queue_v1";
const FONT_FILES = { role: "times.ttf", header: "montserrat-bold.ttf" };
// Lojas para o cabeçalho de separação.
const STORES = ["TR Etiquetas", "Casa do Condi", "VM Adesivos", "IG Stickers"];
// Fontes do nome (arquivos em public/fonts). Para adicionar outra, é só incluir aqui.
const NAME_FONTS = {
  greatvibes: { label: "Great Vibes", file: "greatvibes.ttf" },
  lobster: { label: "Lobster", file: "lobster.ttf" },
  baguetscript: { label: "Baguet Script", file: "baguetscript.otf" },
  playlist: { label: "Playlist", file: "playlist.otf" },
};
// Fontes do Lápis DTF UV; `upper` = sempre em maiúsculas.
const PENCIL_FONTS = {
  cookie: { label: "Cookie", file: "cookie.ttf" },
  arialbd: { label: "Arial Negrito", file: "arialbd.ttf", upper: true },
};
const PENCIL_QTYS = [50, 100, 150];
const emptyPencil = () => Array.from({ length: 3 }, () => ({ name: "", qty: 150, color: "", color2: "" }));

// Cada aba tem a sua configuração, rascunho e fila (o Lápis DTF UV é outro material).
const VARIANTS = {
  names: { storeKey: STORE_KEY, queueKey: QUEUE_KEY, fonts: NAME_FONTS, defaults: {}, file: "fila-etiquetas-nome" },
  dtf: { storeKey: "pencil_dtf_v1", queueKey: "pencil_dtf_queue_v1", fonts: PENCIL_FONTS, defaults: { nameFont: "cookie", nameSize: TAMANHO_PADRAO, maxWidth: 50, umaLinha: true, avisoPt: AVISO_PT, autoRotate: true, gap: gapDaFonte("cookie"), orderGap: FAIXA_GAP, corteFacil: true, iniciais: true }, file: "fila-lapis-dtf-uv" },
};
// Cores prontas para repintar um SVG enviado (as mesmas da letra, mais preto e branco).
// Configuração ou pedido salvo antes da "distância entre pedidos" (orderGap): continua usando a mesma
// distância que já tinha entre os nomes, para nada mudar de tamanho sozinho.
const comOrderGap = o => (o && o.orderGap === undefined && o.gap !== undefined ? { ...o, orderGap: o.gap } : o);
// Pedido da fila de antes da regra de uma linha: ao editar, continua podendo quebrar em 2.
// `antigo` faz o próximo pedido novo voltar para uma linha.
// Configuração salva antes das regras de recorte passa para 2 mm. Pedido antigo que estava aberto para edição (já com
// PDF) fica como estava: mudar sozinho pediria outro PDF.
const configSalva = o => (!o || o.corteFacil ? o || {} : o.pdfDe || o.antigo ? { ...o, corteFacil: undefined, iniciais: undefined } : comCorteFacil(o));
// Montagens que o operador escolhe antes de exportar.
const MONTAGENS = [
  ["regular", "Regular", "Linhas seguidas, como sempre foi."],
  ["alinhada", "Alinhado", "Linhas e colunas retas: o mais fácil de recortar com tesoura."],
  ["otimizada", "Otimizado com giro", "Nomes girados na sobra do meio, a pelo menos 2 mm e só com cortes retos."],
];
const modoDe = o => (o.alinhar ? "alinhada" : o.rotaSobra ? "otimizada" : "regular");
const comModo = (o, modo) => ({ ...o, rotaSobra: modo === "otimizada", alinhar: modo === "alinhada" || undefined });
const pedidoAntigo = o => (o.umaLinha === undefined ? { ...comOrderGap(o), umaLinha: false, antigo: true } : o);
const SVG_COLORS = [["Preto", "#000000"], ["Branco", "#ffffff"], ...COLOR_PRESETS.map(([label, cmyk]) => [label, cmykToHex(cmyk.map(v => v / 100)).toLowerCase()])];
const EXAMPLE = "Ana Paula - Madrinha\nCarlos Eduardo - Padrinho\nMaria Clara - Dama de Honra";

/* ─── Loaders (mesmo CDN usado pelo PrintLab) ─── */
const loadScript = async (urls, global) => {
  for (const u of urls) {
    try { const r = await fetch(u); if (!r.ok) continue; return new Function(`${await r.text()};return ${global};`)(); } catch { /* próximo */ }
  }
  throw new Error(`Falha ao carregar ${global}`);
};
let _libs = null;
const loadLibs = () => _libs ||= Promise.all([
  loadScript(["https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js", "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js"], "PDFLib"),
  loadScript(["https://unpkg.com/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js", "https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js"], "fontkit"),
]).catch(e => { _libs = null; throw e; });

// Carrega a Times (função e código do pedido) e as fontes de nome da aba (`fontMap`).
const _fonts = new Map();
const loadFonts = fontMap => {
  const key = Object.keys(fontMap).join(",");
  if (!_fonts.has(key)) {
    _fonts.set(key, loadLibs().then(async ([, fontkit]) => {
      const base = import.meta.env.BASE_URL || "/";
      const get = async f => { const r = await fetch(`${base}fonts/${f}`); if (!r.ok) throw new Error(`Fonte ${f} não encontrada`); return new Uint8Array(await r.arrayBuffer()); };
      const keys = Object.keys(fontMap);
      const [role, header, ...names] = await Promise.all([get(FONT_FILES.role), get(FONT_FILES.header), ...keys.map(k => get(fontMap[k].file))]);
      return { role: fontkit.create(role), header: fontkit.create(header), names: Object.fromEntries(keys.map((k, i) => [k, fontkit.create(names[i])])) };
    }).catch(e => { _fonts.delete(key); throw e; }));
  }
  return _fonts.get(key);
};

// Emojis coloridos em vetor (Twemoji); o desenho de cada um é baixado na primeira vez que aparece.
const EMOJI_PALETTE = ["💖", "❤️", "💕", "💗", "💜", "💙", "🤍", "✨", "⭐", "🌸", "🌹", "🌷", "🦋", "👑", "💍", "🎀", "🎉", "🥂", "🙏", "😍", "🥰", "😘", "👶", "🍼", "🐶", "🐱", "☀️", "🌈", "⚽", "🎂"];
const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };

const _nomes = new Map();
function layoutJob(text, opts, loaded) {
  const key = JSON.stringify([text, opts]);
  let folhas = _nomes.get(key);
  if (!folhas) {
    folhas = montarNomes(text, opts, loaded);
    if (_nomes.size > 300) _nomes.clear();
    _nomes.set(key, folhas);
  }
  return folhas;
}
function montarNomes(text, opts, loaded) {
  const fonts = { role: loaded.role, name: loaded.names[opts.nameFont] || loaded.names[DEFAULT_OPTS.nameFont] };
  const labels = parseEntries(text, opts).map(e => buildLabel(e, fonts, opts)).filter(Boolean);
  const code = buildHeader({ ...fonts, header: loaded.header }, opts);
  return packLabels(opts.optimize !== false ? optimizeLabels(labels, opts, code) : labels, opts, code);
}

// Lápis DTF UV: cada nome vira `qty` etiquetas iguais. A montagem (normal e otimizada) fica em
// lapis-otimizador.mjs; o resultado é guardado, porque a fila inteira é remontada a cada mudança.
const _pencil = new Map();
function pencilJob(names, opts, loaded) {
  const { rotaSobra, alinhar, imp, pdfDe, reimp, preco, ...o } = opts; // eslint-disable-line no-unused-vars
  const key = JSON.stringify([names, o]);
  let job = _pencil.get(key);
  if (!job) {
    const f = PENCIL_FONTS[o.nameFont] || PENCIL_FONTS.cookie;
    const font = loaded.names[o.nameFont] || Object.values(loaded.names)[0];
    const full = { ...DEFAULT_OPTS, ...o };
    const grupos = gruposDoPedido(names, font, full, full.maiusculas ?? !!f.upper);
    const header = buildHeader({ role: loaded.role, header: loaded.header }, full);
    let normal = null, comparado = null, alinhada;
    job = {
      normal: () => comparado?.normal || (normal ||= montagemNormal(grupos, full, header)),
      comparar: () => comparado ||= otimizarMontagem(grupos, full, header),
      alinhada: () => (alinhada === undefined ? (alinhada = montagemAlinhada(grupos, full, header)) : alinhada), // null = não cabe
      pronto: () => !!comparado,
      grupos, reduzidos: nomesReduzidos(grupos, full),
    };
    if (_pencil.size > 300) _pencil.delete(_pencil.keys().next().value);
    _pencil.set(key, job);
  }
  return job;
}
const layoutPencilJob = (names, opts, loaded) => {
  const job = pencilJob(names, opts, loaded);
  return opts.alinhar ? job.alinhada() || job.normal() : opts.rotaSobra ? job.comparar().otimizada : job.normal();
};

// Pedido em mais de uma faixa ou folha: o cabeçalho leva "1/2", "2/2" depois do código (o código de barras não muda).
const comMarcas = (jobs, loaded) => {
  const marcas = marcasDeFaixa(jobs);
  return jobs.map((j, i) => (marcas[i].some(Boolean) ? { ...j, sheets: j.sheets.map((s, k) => {
    const box = s.code && buildHeader({ role: loaded.role, header: loaded.header }, { ...j.opts, orderCode: `${j.opts.orderCode}  ${marcas[i][k]}` });
    return box ? { ...s, code: { ...s.code, box } } : s;
  }) } : j));
};

// Arte enviada: `qty` cópias de w × h mm, com o código do pedido no canto, como as etiquetas.
// Com autoRotate, parte das cópias pode ser girada 90° para gastar menos altura de rolo.
function layoutArtJob(job, loaded, prepared) {
  const o = { ...DEFAULT_OPTS, ...job.opts };
  const boxes = fitArtBoxes(job.qty, job.w, job.h, { W: laneWidth(o), gap: o.gap, autoRotate: job.autoRotate !== false }, { artId: job.id, preview: prepared?.preview });
  return packLabels(boxes, job.opts, buildHeader({ role: loaded.role, header: loaded.header }, job.opts));
}

// Coloca no PDF a cor (imagem ou página vetorial) e a máscara de contorno de cada arte enviada.
async function embedArts(doc, jobs, arts) {
  const ctx = doc.context, artRes = new Map(), xobjects = {}, embedded = new Map();
  for (const job of jobs.filter(j => j.kind === "art")) {
    const p = arts.get(job.artId);
    if (!p) throw new Error(`arquivo de ${job.name} não carregado`);
    if (!embedded.has(job.artId)) {
      const n = embedded.size + 1;
      let color, form = null, mask = null;
      if (p.kind === "png") color = await doc.embedPng(p.bytes);
      else if (p.kind === "jpg") color = await doc.embedJpg(p.bytes);
      else { [color] = await doc.embedPdf(p.pdfBytes, [0]); form = { w: color.width, h: color.height }; }
      xobjects[`Art${n}`] = color.ref;
      if (p.stencil) {
        const { w, h, bits } = p.stencil;
        xobjects[`Mask${n}`] = ctx.register(ctx.flateStream(bits, { Type: "XObject", Subtype: "Image", Width: w, Height: h, ImageMask: true, BitsPerComponent: 1 }));
        mask = `Mask${n}`;
      }
      embedded.set(job.artId, { color: `Art${n}`, form, mask });
    }
    const e = embedded.get(job.artId);
    artRes.set(job.id, { ...e, mask: job.mask === "shape" ? e.mask : null });
  }
  return { artRes, xobjects: ctx.obj(xobjects), hasArt: embedded.size > 0 };
}

// Gera um PDF com as folhas empilhadas uma embaixo da outra. Cada folha leva as camadas do seu pedido.
async function buildPdf(jobs, gap, art, arts = new Map()) {
  const [{ PDFDocument, PDFName }] = await loadLibs();
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const { artRes, xobjects, hasArt } = await embedArts(doc, jobs, arts);
  // Cores spot (Separation): o RIP reconhece pelo nome; `alt` é só a cor de visualização.
  const spotKeys = new Map(), colorSpaces = {};
  const withLayers = jobs.flatMap(({ sheets, opts, kind }) => {
    const layers = pdfLayers(kind === "art" ? { ...opts, letter: "white" } : opts).map(l => {
      if (!l.spot) return l;
      if (!spotKeys.has(l.spot)) {
        const key = `CS${spotKeys.size + 1}`;
        spotKeys.set(l.spot, key);
        const fn = ctx.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: l.alt, N: 1 });
        colorSpaces[key] = ctx.register(ctx.obj([PDFName.of("Separation"), PDFName.of(l.spot), PDFName.of("DeviceCMYK"), fn]));
      }
      return { ...l, cs: spotKeys.get(l.spot) };
    });
    if (!layers.length && kind !== "art") throw new Error(`pedido ${opts.orderCode || "sem código"} sem nenhuma camada`);
    return sheets.map(sheet => ({ ...sheet, layers, overprint: opts.overprint, leve: kind === "dtf" }));
  });
  // Sobreposição do preenchimento: /op (preenchimento) e /OP (traço) + OPM 1
  const gsRef = ctx.register(ctx.obj({ Type: "ExtGState", op: true, OP: true, OPM: 1 }));
  for (const page of stackSheets(withLayers, { gap })) {
    const pg = doc.addPage([page.w * MM, page.h * MM]);
    const res = pg.node.normalizedEntries().Resources;
    if (spotKeys.size) res.set(PDFName.of("ColorSpace"), ctx.obj(colorSpaces));
    res.set(PDFName.of("ExtGState"), ctx.obj({ GSOver: gsRef }));
    if (hasArt) res.set(PDFName.of("XObject"), xobjects);
    const content = page.items.map(({ sheet, oy }) => sheetContent(sheet, sheet.layers, pg.getHeight(), sheet.overprint && "GSOver", oy, art, artRes, sheet.leve)).join("");
    pg.node.addContentStream(ctx.register(ctx.flateStream(content)));
  }
  doc.setTitle(`Etiquetas nome — ${jobs.map(j => j.opts.orderCode).filter(Boolean).join(", ") || "sem código"}`);
  doc.setCreator("Sticker Studio");
  return doc.save();
}

const letterFill = o => o.letter === "white" ? "#fff" : cmykToHex(letterCmyk(o));

// variant "names" = aba Etiquetas Nome (nomes + upload de arte); "dtf" = aba Lápis DTF UV.
export default function NameLabels({ variant = "names" }) {
  const V = VARIANTS[variant];
  const STORE_KEY = V.storeKey, QUEUE_KEY = V.queueKey; // eslint-disable-line no-shadow
  const isDtf = variant === "dtf";
  // Versão anterior tirava da fila o pedido em edição: se ficou um aberto, ele volta para o lugar.
  const [salvo] = useState(() => { const s = readJson(STORE_KEY, {}); return isDtf && s.editando ? { ...s, opts: s.editando.antes, pencil: undefined, listText: "", volta: s.editando } : s; });
  const [text, setText] = useState(() => readJson(STORE_KEY, {}).text ?? (isDtf ? "" : EXAMPLE));
  const [opts, setOpts] = useState(() => ({ ...DEFAULT_OPTS, ...V.defaults, ...(isDtf ? configSalva(comOrderGap(salvo.opts)) : readJson(STORE_KEY, {}).opts) }));
  const [queue, setQueue] = useState(() => { const q = readJson(QUEUE_KEY, []), v = salvo.volta; return v?.job && !q.some(j => j.id === v.job.id) ? [...q.slice(0, v.i), v.job, ...q.slice(v.i)] : q; });
  const [fonts, setFonts] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [andamento, setAndamento] = useState(""); // "2 de 3" enquanto gera vários PDFs
  // Lápis DTF UV: até 3 nomes, cada um com a sua quantidade.
  const [pencil, setPencil] = useState(() => salvo.pencil ?? emptyPencil());
  const [pencilMode, setPencilMode] = useState(() => readJson(STORE_KEY, {}).pencilMode || "rows"); // "rows" (até 3) ou "list"
  const [listText, setListText] = useState(() => salvo.listText || "");
  const [listQty, setListQty] = useState(() => readJson(STORE_KEY, {}).listQty || 50);
  const parsedList = useMemo(() => parsePencilList(listText, listQty), [listText, listQty]);
  const pencilEntries = useMemo(() => expandPencilRows(pencilMode === "list" ? parsedList.rows : pencil), [pencilMode, parsedList, pencil]);
  const upPencil = (i, k, v) => setPencil(ps => ps.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  // Ícones do lápis: clicar insere no último campo usado (no cursor); os botões aplicam em todos os nomes.
  const pencilRefs = useRef([]), listRef = useRef(null), lastField = useRef(0); // número da linha ou "list"
  const [pencilIcon, setPencilIcon] = useState("⭐");
  const insertPencilIcon = icon => {
    setPencilIcon(icon);
    const f = lastField.current, el = f === "list" ? listRef.current : pencilRefs.current[f];
    const val = f === "list" ? listText : pencil[f]?.name ?? "";
    const a = el?.selectionStart ?? val.length, b = el?.selectionEnd ?? val.length;
    const before = val.slice(0, a), ins = (before && !/\s$/.test(before) ? " " : "") + icon;
    const next = before + ins + val.slice(b);
    if (f === "list") setListText(next); else upPencil(f, "name", next);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + ins.length, a + ins.length); });
  };
  const iconOnAll = fn => {
    if (pencilMode === "list") setListText(t => mapListNames(t, fn));
    else setPencil(ps => ps.map(p => (p.name.trim() ? { ...p, name: fn(p.name) } : p)));
  };

  // ─── Modo Arquivo: arte enviada (PNG/JPG/SVG/PDF) com Branco e Verniz ───
  const [mode, setMode] = useState(() => (isDtf ? "dtf" : readJson(STORE_KEY, {}).mode || "names"));
  const [arts, setArts] = useState(() => new Map()); // id do arquivo → arte preparada (art-prepare.js)
  const [cur, setCur] = useState(null);              // { fileId, w, h, qty, mask, lock } da arte no editor
  const [loadingArt, setLoadingArt] = useState(false);
  const fileRef = useRef(null);
  const curArt = cur && arts.get(cur.fileId);
  const rawArt = useRef(new Map()); // id → arquivo original, para repintar um SVG sem enviar de novo
  const readArt = async (id, file, color = "") => {
    rawArt.current.set(id, file);
    const { prepareArt } = await import("../lib/art-prepare.js");
    const prepared = await prepareArt({ ...file, color });
    setArts(m => new Map(m).set(id, prepared));
    return prepared;
  };
  const lerArteGuardada = async id => rawArt.current.get(id) || loadArtFile(id);
  // Cor do SVG: "" = cores originais; senão a arte inteira sai nessa cor.
  const setArtColor = async color => {
    if (!cur || color === (cur.color || "")) return;
    const id = cur.fileId;
    setErr(""); setLoadingArt(true);
    try {
      const file = await lerArteGuardada(id);
      if (!file) throw new Error("arquivo original não encontrado — envie de novo");
      await readArt(id, file, color);
      setCur(c => (c && c.fileId === id ? { ...c, color } : c));
    } catch (e) { setErr(`Não foi possível trocar a cor: ${e.message}`); }
    setLoadingArt(false);
  };
  // Artes da fila: os arquivos ficam no IndexedDB e são lidos de novo ao abrir a aba.
  useEffect(() => {
    for (const j of readJson(QUEUE_KEY, []).filter(j => j.kind === "art")) {
      loadArtFile(j.artId).then(f => f ? readArt(j.artId, f, j.color || "") : setErr(`Arquivo de ${j.name} não encontrado — remova e envie de novo`))
        .catch(e => setErr(`Erro ao ler ${j.name}: ${e.message}`));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onFile = async file => {
    if (!file) return;
    setErr(""); setLoadingArt(true);
    try {
      const id = `art-${Date.now()}`;
      const data = { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) };
      const p = await readArt(id, data);
      // Guardar no navegador só serve para a fila sobreviver a um recarregamento; se o navegador
      // bloquear (janela anônima, dados de site bloqueados), a arte continua funcionando nesta sessão.
      await saveArtFile(id, data).catch(e => setErr(`${file.name} foi carregado, mas o navegador não deixou guardá-lo (${e?.message || e}). Gere o PDF antes de recarregar a página.`));
      const maxW = opts.sheetW - 2 * opts.margin;
      const k = p.w > maxW ? maxW / p.w : 1;
      setCur({ fileId: id, w: +(p.w * k).toFixed(1), h: +(p.h * k).toFixed(1), qty: 1, mask: p.stencil ? "shape" : "rect", lock: true, autoRotate: true });
    } catch (e) { setErr(`Não foi possível ler ${file.name}: ${e.message}`); }
    setLoadingArt(false);
  };
  const setSize = (k, v) => setCur(c => {
    const n = { ...c, [k]: v };
    if (c.lock && curArt && v > 0) {
      if (k === "w") n.h = +((v * curArt.h) / curArt.w).toFixed(1);
      if (k === "h") n.w = +((v * curArt.w) / curArt.h).toFixed(1);
    }
    return n;
  });
  const curArtJob = cur && curArt ? { id: "current", kind: "art", artId: cur.fileId, name: curArt.name, fileType: curArt.kind, w: cur.w, h: cur.h, qty: cur.qty, mask: cur.mask, autoRotate: cur.autoRotate !== false, color: cur.color || "", opts, count: cur.qty } : null;

  const [art, setArt] = useState(() => new Map()); // emoji → formas coloridas (null = sem desenho)
  const [lastEmoji, setLastEmoji] = useState("💖");
  const textRef = useRef(null);
  useEffect(() => { loadFonts(V.fonts).then(setFonts, e => setErr(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const neededEmojis = useMemo(() => [...new Set([text, ...pencilEntries.map(p => p.name), ...queue.flatMap(j => j.names ? j.names.map(n => n.name) : [j.text || ""])].flatMap(emojisIn))], [text, pencilEntries, queue]);
  const loadArt = async seqs => {
    const got = await Promise.all(seqs.map(async q => [q, await loadEmojiArt(q)]));
    const next = new Map([...art, ...got]);
    setArt(next);
    return next;
  };
  useEffect(() => {
    const missing = neededEmojis.filter(q => !art.has(q));
    if (missing.length) loadArt(missing);
  }, [neededEmojis]); // eslint-disable-line react-hooks/exhaustive-deps
  const noArt = neededEmojis.filter(q => art.has(q) && !art.get(q));

  const insertEmoji = e => {
    setLastEmoji(e);
    const el = textRef.current;
    const a = el?.selectionStart ?? text.length, b = el?.selectionEnd ?? text.length;
    const before = text.slice(0, a), ins = (before && !/\s$/.test(before) ? " " : "") + e;
    setText(before + ins + text.slice(b));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(a + ins.length, a + ins.length); });
  };
  // Coloca o emoji depois do nome em toda linha que ainda não tem emoji no nome.
  const emojiOnAll = e => setText(t => t.split(/\r?\n/).map(line => {
    if (!line.trim()) return line;
    const q = line.match(/\s+x\s*\d+\s*$/i);
    const body = q ? line.slice(0, q.index) : line;
    const pieces = body.split(new RegExp(`(${PART_SEP.source})`)); // [parte, separador, parte, …]
    const i = 2 * nameIndex(pieces.filter((_, j) => j % 2 === 0), opts.lines);
    if (emojisIn(pieces[i]).length) return line;
    pieces[i] = `${pieces[i].trimEnd()} ${e}`;
    return pieces.join("") + (q ? q[0] : "");
  }).join("\n"));
  useEffect(() => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(queue)); } catch { /* sem storage */ } }, [queue]); // eslint-disable-line react-hooks/exhaustive-deps

  const entries = useMemo(() => parseEntries(text, opts), [text, opts]);
  const pencilCount = pencilEntries.reduce((n, p) => n + p.qty, 0);
  const nameSheets = useMemo(() => fonts && !isDtf ? layoutJob(text, opts, fonts) : [], [fonts, text, opts, isDtf]);
  const pencilSheets = useMemo(() => fonts && isDtf ? comMarcas([{ opts, sheets: layoutPencilJob(pencilEntries, opts, fonts) }], fonts)[0].sheets : [], [fonts, pencilEntries, opts, isDtf]);
  const artSheets = fonts && curArtJob ? layoutArtJob(curArtJob, fonts, curArt) : [];
  const sheets = mode === "art" ? artSheets : isDtf ? pencilSheets : nameSheets;
  const rotatedCount = sheets.reduce((n, s) => n + s.placed.filter(p => p.box.rot).length, 0);
  const layoutQueued = j => j.kind === "art" ? layoutArtJob(j, fonts, arts.get(j.artId)) : j.kind === "dtf" ? layoutPencilJob(j.names, j.opts, fonts) : layoutJob(j.text, j.opts, fonts);
  const queueJobs = useMemo(() => fonts ? queue.map(j => ({ ...j, sheets: layoutQueued(j) })) : [], [fonts, queue, arts]); // eslint-disable-line react-hooks/exhaustive-deps
  // Lápis DTF UV: pedido da fila aberto nos campos. `job` = como estava ao abrir; `novo` = os campos do pedido novo, que voltam depois.
  const [editando, setEditando] = useState(null);
  const folhaOpts = editando ? editando.novo.opts : opts; // a folha da fila segue os Ajustes, não o pedido aberto
  const stackGap = (isDtf && folhaOpts.orderGap) ?? folhaOpts.gap; // distância entre um pedido e outro no PDF único
  // Lápis DTF UV: o que já está num PDF gerado não entra no próximo.
  const paraGerar = isDtf ? queueJobs.filter(j => !jaGerado(j)) : queueJobs;
  const [metrosPdf, setMetrosPdf] = useState(() => (isDtf ? Math.max(0, +readJson(METROS_KEY, METROS_PADRAO) || 0) : 0));
  const mudarMetros = v => { const n = Math.max(0, Math.min(100, parseFloat(v) || 0)); setMetrosPdf(n); try { localStorage.setItem(METROS_KEY, JSON.stringify(n)); } catch { /* sem storage */ } };
  // Fila dividida em PDFs de cerca de `metrosPdf` metros; cada PDF vira um lote no histórico.
  const pdfsDaFila = useMemo(() => dividirEmPdfs(isDtf ? queueJobs.filter(j => !jaGerado(j)) : queueJobs, { gap: stackGap, alvoM: metrosPdf }), [isDtf, queueJobs, stackGap, metrosPdf]);
  const pdfDoPedido = useMemo(() => new Map(pdfsDaFila.length > 1 ? pdfsDaFila.flatMap((p, k) => p.jobs.map(j => [j.id, k + 1])) : []), [pdfsDaFila]);
  const queueH = paraGerar.flatMap(j => j.sheets).reduce((h, s, i) => h + s.h + (i ? stackGap : 0), 0);
  // Lápis DTF UV: normal × otimizada do pedido na tela e, um por vez para não travar, dos pedidos da fila.
  const comparacao = useMemo(() => fonts && isDtf && pencilEntries.length ? pencilJob(pencilEntries, opts, fonts).comparar() : null, [fonts, isDtf, pencilEntries, opts]);
  const reduzidos = useMemo(() => fonts && isDtf ? pencilJob(pencilEntries, opts, fonts).reduzidos : [], [fonts, isDtf, pencilEntries, opts]);
  const revisar = reduzidos.filter(r => r.revisar);
  const modo = modoDe(opts);
  const montagens = comparacao ? { regular: comparacao.normal, alinhada: pencilJob(pencilEntries, opts, fonts).alinhada(), otimizada: comparacao.otimizada } : {};
  const caixaAjustada = isDtf && opts.iniciais && opts.nameFont === "cookie" && !opts.maiusculas ? [...new Set(pencilEntries.map(n => n.name))].map(n => [n, soIniciais(n)]).filter(([a, b]) => a !== b) : [];
  // Guias de corte: sempre em arquivo separado. As medidas do picote são só para teste e não ficam salvas.
  const [verGuias, setVerGuias] = useState(false);
  const [picote, setPicote] = useState({ corte: 2, ponte: 1 });
  const temReducaoAceita = pencilEntries.some(n => opts.ptNomes?.[n.name.trim()]);
  const [, setCalculados] = useState(0);
  const comparacaoDa = j => { const p = fonts && j.kind === "dtf" ? pencilJob(j.names, j.opts, fonts) : null; return p?.pronto() ? p.comparar() : null; };
  useEffect(() => {
    if (!fonts || !isDtf) return;
    let timer;
    const proximo = () => {
      const j = queue.find(x => x.kind === "dtf" && !pencilJob(x.names, x.opts, fonts).pronto());
      if (!j) return;
      pencilJob(j.names, j.opts, fonts).comparar();
      setCalculados(n => n + 1);
      timer = setTimeout(proximo, 20);
    };
    timer = setTimeout(proximo, 20);
    return () => clearTimeout(timer);
  }, [fonts, isDtf, queue]);
  // ─── Lápis DTF UV: histórico de PDFs, estados e custo ───
  const [lotes, setLotes] = useState([]);
  // Lápis DTF UV: parte da tela aberta, pedido escolhido na fila e pedido em edição.
  const [tela, setTela] = useState("fila"); // "fila", "importar", "historico", "lucro" ou "ajustes"
  const [filtroFila, setFiltroFila] = useState("todos");
  const [selId, setSelId] = useState(null);
  const [novo, setNovo] = useState(() => (isDtf ? pencilEntries.length > 0 : mode === "names" && !!text.trim() && text !== EXAMPLE)); // os campos mostram um pedido que ainda não está na fila
  const [abertos, setAbertos] = useState(() => ({ emojis: window.innerHeight >= 800, tamanho: false }));
  const [maisNomes, setMaisNomes] = useState(0); // campos de nome abertos além dos preenchidos
  const noFiltro = j => filtroFila === "todos" || filtroFila === (jaGerado(j) ? "gerado" : "pronto");
  // Só o pedido novo fica guardado aqui; o pedido aberto é gravado direto na fila.
  useEffect(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify({ text, mode, listQty, ...(editando ? editando.novo : { opts, pencil, pencilMode, listText }) })); } catch { /* sem storage */ } }, [text, opts, mode, pencil, pencilMode, listText, listQty, editando]); // eslint-disable-line react-hooks/exhaustive-deps
  const [ampliada, setAmpliada] = useState(null); // prévia aberta em tamanho grande: { titulo, folhas, opts, nomes, guias }
  const [aviso, setAviso] = useState(null); // { texto, volta? } — `volta`: pedido removido que ainda dá para desfazer
  const [filtroHist, setFiltroHist] = useState("todos");
  const [pendentes, setPendentes] = useState(() => (isDtf ? readJson(PENDENTES_KEY, []) : []));
  // Preço de venda: por SKU ou quantidade (tabela) e, se for diferente, digitado no pedido.
  const [precos, setPrecos] = useState(() => (isDtf ? readJson(PRECOS_KEY, {}) : {}));
  const [taxas, setTaxas] = useState(() => ({ pct: 0, fixa: 0, outros: 0, ...(isDtf ? readJson(TAXAS_KEY, {}) : {}) }));
  const [custoMetro, setCustoMetro] = useState(() => (isDtf ? +readJson(CUSTO_KEY, 0) || 0 : 0));
  useEffect(() => { if (isDtf) try { localStorage.setItem(PENDENTES_KEY, JSON.stringify(pendentes)); localStorage.setItem(CUSTO_KEY, JSON.stringify(custoMetro)); localStorage.setItem(PRECOS_KEY, JSON.stringify(precos)); localStorage.setItem(TAXAS_KEY, JSON.stringify(taxas)); } catch { /* sem storage */ } }, [isDtf, pendentes, custoMetro, precos, taxas]);
  const recarregar = async () => { const l = await lerLotes(); setLotes(l); return l; };
  useEffect(() => {
    if (!isDtf) return;
    const ler = () => recarregar().catch(e => setErr(`Não foi possível abrir o histórico: ${e?.message || e}`));
    ler();
    window.addEventListener("focus", ler); // outra aba pode ter marcado algo
    return () => window.removeEventListener("focus", ler);
  }, [isDtf]);
  const feitos = useMemo(() => mapaDeComponentes(lotes), [lotes]);
  const contaEstado = e => lotes.reduce((n, l) => n + l.itens.filter(i => i.estado === e).length, 0);
  const mudar = async (ids, estado, via = "manual") => {
    const em = agora();
    try {
      await gravar({ mudar: lotes.filter(l => l.itens.some(i => ids.includes(i.id))).map(l => [l.id, x => mudarEstado(x, ids, estado, { em, via })]) });
      const novos = await recarregar();
      // Impresso sai da fila; o registro fica no histórico.
      const prontos = new Set(novos.flatMap(l => l.itens).filter(i => ids.includes(i.id) && foiImpresso(i)).map(i => i.id));
      setQueue(q => q.filter(j => !(jaGerado(j) && prontos.has(j.pdf.item))));
      return true;
    } catch (e) { setErr(`Não foi possível gravar no histórico: ${e?.message || e}`); return false; }
  };
  const alterarItens = async (ids, fn) => {
    try { await gravar({ mudar: lotes.filter(l => l.itens.some(i => ids.includes(i.id))).map(l => [l.id, fn]) }); await recarregar(); }
    catch (e) { setErr(`Não foi possível gravar no histórico: ${e?.message || e}`); }
  };
  const reimprimir = (it, motivo) => {
    setQueue(q => (q.some(j => j.reimpressao?.item === it.id) ? q : [...q, { id: Date.now(), kind: "dtf", ...it.job, count: it.qtd, leva: it.leva, obs: it.obs, reimpressao: { motivo, item: it.id } }]));
  };
  const repetidas = useMemo(() => (isDtf ? jaImpressas(lotes, opts.orderCode, pencilEntries, opts) : []), [isDtf, lotes, opts, pencilEntries]);
  // PDF baixado do formulário e já impresso não vale para a reimpressão: ela precisa de outro lote.
  const pdfLigado = isDtf && opts.pdfDe && !lotes.some(l => l.itens.some(i => i.id === opts.pdfDe.item && foiImpresso(i))) ? opts.pdfDe : undefined;
  const semMotivo = repetidas.length > 0 && !opts.reimp?.motivo?.trim();
  const jaNaFila = isDtf && !!baseDe(opts.orderCode) && queue.some(j => j.kind === "dtf" && j.id !== editando?.job.id && baseDe(j.opts.orderCode) === baseDe(opts.orderCode));
  const valoresAtuais = useMemo(() => ({ precos, skus: isDtf ? readJson(SKUS_KEY, {}) : {}, custoMetro, taxas }), [isDtf, precos, custoMetro, taxas, tela, queue]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pedido da planilha que está aberto para edição: a importação precisa saber que ele ainda existe.
  const emEdicao = useMemo(() => (isDtf && !editando && opts.imp ? { id: "edicao", kind: "dtf", opts: { orderCode: opts.imp.base }, imp: { ...opts.imp, manual: true } } : null), [isDtf, editando, opts.imp]);
  const [marcados, setMarcados] = useState(() => new Set());
  const marcar = (id, on) => setMarcados(m => { const n = new Set(m); if (on) n.add(id); else n.delete(id); return n; });
  const usarMontagem = (ids, m) => setQueue(q => q.map(j => (ids.has(j.id) && !jaGerado(j) ? { ...j, opts: comModo(j.opts, m) } : j)));
  // Pedidos de antes da regra de 2 mm só mudam quando o operador manda; os nomes continuam como foram digitados.
  const atualizarEspaco = () => setQueue(q => q.map(j => (semCorteFacil.some(x => x.id === j.id) ? { ...j, opts: comCorteFacil({ ...j.opts, iniciais: false }) } : j)));
  const naFila = queue.filter(j => marcados.has(j.id));
  // Diferença de cada pedido para a montagem regular (pode ser negativa) e o que ainda dá para ganhar otimizando.
  const comparadas = queueJobs.filter(j => !isDtf || !jaGerado(j)).map(j => [j, comparacaoDa(j), alturaTotal(j.sheets)]).filter(([, c]) => c);
  const economizado = comparadas.reduce((t, [, c, h]) => t + alturaTotal(c.normal) - h, 0);
  const aindaDa = comparadas.reduce((t, [j, c, h]) => t + (modoDe(j.opts) === "otimizada" ? 0 : Math.max(0, h - alturaTotal(c.otimizada))), 0);
  const usoFila = { atual: consumo(queueH + economizado, queueH, folhaOpts.sheetW, custoMetro), tudo: consumo(queueH + economizado, queueH - aindaDa, folhaOpts.sheetW, custoMetro) };
  const semCorteFacil = queue.filter(j => j.kind === "dtf" && !j.opts.corteFacil && !jaGerado(j));
  const contasFila = isDtf && fonts ? paraGerar.reduce((t, j) => {
    const red = pencilJob(j.names, j.opts, fonts).reduzidos;
    return { etiquetas: t.etiquetas + j.count, pe: t.pe + contarGirados(j.sheets), red: t.red + red.length, abaixo: t.abaixo + red.filter(x => x.revisar).length };
  }, { etiquetas: 0, pe: 0, red: 0, abaixo: 0 }) : null;
  const tooWide = sheets.some(s => s.placed.some(p => p.box.maxX - p.box.minX > opts.sheetW - 2 * opts.margin + 1e-6));

  const up = (k, v) => setOpts(p => ({ ...p, [k]: v }));
  const stamp = () => (isDtf ? agora() : new Date().toISOString()).slice(0, 16).replace(/[-:T]/g, "");
  const download = (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  const pdfBytes = async (jobs, gap) => {
    const seqs = [...new Set(jobs.flatMap(j => j.sheets.flatMap(s => s.placed.flatMap(p => (p.box.emojis || []).map(e => e.seq)))))];
    const full = seqs.every(q => art.has(q)) ? art : await loadArt(seqs);
    return new Blob([await buildPdf(isDtf ? comMarcas(jobs, fonts) : jobs, gap, full, arts)], { type: "application/pdf" });
  };
  // Lápis DTF UV: grava o manifesto do PDF e liga cada pedido da fila à sua faixa. `solto` = baixado do formulário.
  const registrarPdf = async (jobs, arquivo, solto, parte = "") => {
    const em = agora(), id = `L${em.slice(2).replace(/\D/g, "")}${Math.random().toString(36).slice(2, 4).toUpperCase()}${parte}`;
    const completos = jobs.map(j => {
      const { imp, pdfDe, reimp, preco, ...o } = j.opts, p = pencilJob(j.names, o, fonts); // eslint-disable-line no-unused-vars
      return { ...j, opts: o, normalMm: alturaTotal(p.comparar().normal), girados: contarGirados(j.sheets), reduzidos: p.reduzidos.length, abaixo: p.reduzidos.filter(x => x.revisar).length };
    });
    const lote = { ...montarLote(completos, { id, em, arquivo, gap: stackGap, custoMetro }), ...(taxas.pct || taxas.fixa || taxas.outros ? { taxas } : {}) };
    // Grava o preço do dia; sem preço, a tela Lucro usa a tabela ou pede para preencher.
    lote.itens = lote.itens.map(it => {
      if (it.reimpressao) return it;
      const v = temPreco(it.preco) ? it.preco : precoDaTabela(it.job, precos, readJson(SKUS_KEY, {}));
      return v === null ? it : { ...it, preco: v, ...(temPreco(it.preco) ? { precoManual: true } : {}) };
    });
    const velhos = substituidos(completos, await lerLotes());
    await gravar({ novo: lote, mudar: velhos.map(v => [v.lote, l => mudarEstado(l, [v.item], "substituido", { em, via: "pdf", motivo: `substituído por ${id}` })]) });
    if (solto) setOpts(p => ({ ...p, pdfDe: vinculo(lote, 0, completos[0], true) }));
    else {
      const novos = new Map(completos.map((j, i) => [j.id, vinculo(lote, i, j)]));
      setQueue(q => q.map(j => (novos.has(j.id) ? { ...j, pdf: novos.get(j.id) } : j)));
    }
    await recarregar();
  };
  const exportPdf = (jobs, name, solto = false) => exportPdfs([{ jobs }], name.replace(/\.pdf$/i, ""), solto);
  // Um arquivo por parte. Se uma parte falhar, para nela: as anteriores já saíram e as seguintes continuam prontas para gerar.
  const exportPdfs = async (partes, nome, solto = false) => {
    setBusy(true); setErr("");
    const semHistorico = [];
    let k = 0;
    try {
      for (; k < partes.length; k++) {
        const { jobs } = partes[k], name = `${nomeDaParte(nome, k, partes.length)}.pdf`;
        if (partes.length > 1) setAndamento(`${k + 1} de ${partes.length}`);
        const blob = await pdfBytes(jobs, stackGap);
        if (isDtf && !jobs.every(jaGerado)) try { await registrarPdf(jobs, name, solto, partes.length > 1 ? `P${k + 1}` : ""); } catch (e) { semHistorico.push(`${name}: ${e?.message || e}`); }
        download(blob, name);
        if (k < partes.length - 1) await new Promise(ok => setTimeout(ok, 600)); // dá tempo de o navegador iniciar cada download
      }
      if (semHistorico.length) setErr(`O PDF foi baixado, mas não entrou no histórico (${semHistorico.join("; ")}). Anote os códigos: eles continuam como prontos para gerar.`);
    }
    catch (e) { setErr(`Erro ao gerar ${partes.length > 1 ? `o PDF ${k + 1} de ${partes.length}` : "PDF"}: ${e.message}${k ? ". Os anteriores foram baixados; os pedidos que faltam continuam na fila." : ""}`); }
    setAndamento(""); setBusy(false);
  };
  const exportGuias = (folhas, gap, nome, tipo = "guia") => exportGuiasPartes([folhas], gap, nome, tipo);
  const exportGuiasPartes = async (partes, gap, nome, tipo = "guia") => {
    setBusy(true); setErr("");
    try {
      const [PDFLib] = await loadLibs();
      let semCorte = 0;
      for (const [k, folhas] of partes.entries()) {
        const g = await pdfDeGuias(PDFLib, folhas, gap, tipo, picote);
        semCorte += g.semCorte;
        download(new Blob([g.bytes], { type: "application/pdf" }), `${TIPOS_DE_GUIA[tipo].arquivo}-${nomeDaParte(nome, k, partes.length)}.pdf`);
        if (k < partes.length - 1) await new Promise(ok => setTimeout(ok, 600));
      }
      if (semCorte) setErr(`${semCorte} faixa(s) têm nomes que não saem só com cortes retos. Use a montagem Alinhado.`);
    } catch (e) { setErr(`Erro ao gerar as guias: ${e.message}`); }
    setBusy(false);
  };
  // Remonta um lote do histórico e confere se ainda é igual ao PDF que foi gerado.
  const remontar = lote => {
    const jobs = lote.itens.map(i => ({ kind: "dtf", ...i.job, sheets: layoutPencilJob(i.job.names, i.job.opts, fonts) }));
    if (jobs.some((j, k) => Math.abs(alturaTotal(j.sheets) - lote.itens[k].usadoMm) > 0.05)) throw new Error("a montagem mudou desde que este PDF foi gerado; edite os pedidos na fila e gere outro");
    return jobs;
  };
  const guiasDoLote = lote => { try { exportGuias(remontar(lote).flatMap(j => j.sheets), lote.gap, lote.arquivo.replace(/\.pdf$/i, "")); } catch (e) { setErr(`Não foi possível gerar as guias: ${e.message}`); } };
  const baixarDeNovo = async lote => {
    setBusy(true); setErr("");
    try {
      const jobs = remontar(lote);
      download(await pdfBytes(jobs, lote.gap), lote.arquivo);
    } catch (e) { setErr(`Não foi possível baixar de novo: ${e.message}`); }
    setBusy(false);
  };
  const exportSvg = () => sheets.forEach((s, i) => download(new Blob([sheetToSvg(s, { fill: letterFill(opts), art })], { type: "image/svg+xml" }), `${isDtf ? "lapis-dtf-uv" : "etiquetas-nome"}-${stamp()}${sheets.length > 1 ? `-${i + 1}` : ""}.svg`));

  const addToQueue = () => {
    if (isDtf) {
      const job = montarPedido(Date.now());
      if (temPreco(opts.preco) && pdfLigado) alterarItens([pdfLigado.item], l => definirPreco(l, pdfLigado.item, opts.preco));
      // Volta para junto dos outros itens do mesmo pedido da planilha.
      setQueue(q => { const i = job.imp ? q.findLastIndex(j => j.imp?.base === job.imp.base) : -1; return i < 0 ? [...q, job] : [...q.slice(0, i + 1), job, ...q.slice(i + 1)]; });
      setPencil(emptyPencil()); setListText(""); setMaisNomes(0); setFiltroFila("todos");
      setAviso({ texto: `${job.opts.orderCode || "Pedido sem código"} adicionado.` });
      setNovo(true); // o formulário fica pronto para o próximo
      focarCodigo();
    } else {
      setQueue(q => [...q, montarPedido(Date.now())]);
      setText(""); setCur(null); setNovo(true);
      setAviso({ texto: `${opts.orderCode || "Pedido sem código"} adicionado.` });
      focarCodigo();
    }
    setOpts(semPedido);
  };
  // Ajustes sem os dados do pedido.
  const semPedido = p => (o => (isDtf ? comCorteFacil(o) : o))({ ...p, orderCode: "", ptNomes: undefined, imp: undefined, pdfDe: undefined, reimp: undefined, preco: undefined, ...(p.antigo && { umaLinha: true, antigo: undefined }) });

  // ─── Lápis DTF UV: o pedido escolhido fica aberto nos campos e continua na fila; cada mudança é gravada nele na hora. ───
  // O que está nos campos, como pedido da fila. `original` = pedido que está sendo editado.
  const montarPedido = (id, original) => {
    if (!isDtf) return mode === "art" ? { ...curArtJob, id } : { id, text, opts, count: entries.length };
    // Pedido que veio da planilha e foi editado à mão continua ligado a ela, para não entrar duas vezes.
    const { imp, pdfDe, reimp, preco, ...o } = opts; // eslint-disable-line no-unused-vars
    const historico = { ...(temPreco(preco) ? { preco } : {}), ...(pdfLigado ? { pdf: pdfLigado } : {}), ...(repetidas.length ? { reimpressao: { ...reimp, motivo: reimp.motivo.trim() } } : {}) };
    const daPlanilha = imp && lerCodigo(o.orderCode)?.base === imp.base ? { imp: { base: imp.base, comps: imp.comps, manual: true }, obs: imp.obs, leva: imp.leva } : {};
    return { id, kind: "dtf", names: pencilEntries, opts: o, count: pencilCount, ...(original && original.opts.orderCode === o.orderCode && { leva: original.leva }), ...daPlanilha, ...(original?.obs && { obs: original.obs }), ...historico };
  };
  const marcaDosCampos = (names, o) => `${assinatura({ names, opts: o })}|${o.reimp?.motivo || ""}`;
  const camposAtuais = () => ({ opts, pencil, pencilMode, listText, ...(!isDtf && { text, mode, cur }) });
  const carregarCampos = c => { setOpts(c.opts); setPencil(c.pencil); setPencilMode(c.pencilMode); setListText(c.listText); if (!isDtf) { setText(c.text); setMode(c.mode); setCur(c.cur); } };
  // Os campos em uma linha de texto, para saber se o pedido mudou desde que foi aberto.
  const marcaDe = c => (isDtf ? marcaDosCampos(expandPencilRows(c.pencilMode === "list" ? parsePencilList(c.listText, listQty).rows : c.pencil), c.opts)
    : JSON.stringify([c.mode, c.mode === "art" ? { ...c.cur, lock: 0 } : c.text, c.opts]));
  const temNovo = c => (isDtf ? c.pencilMode === "list" ? !!c.listText.trim() : c.pencil.some(p => p.name.trim()) : c.mode === "art" ? !!c.cur : !!c.text.trim() && c.text !== EXAMPLE);
  const camposValidos = isDtf ? pencilEntries.length > 0 : mode === "art" ? !!curArtJob && cur.w > 0 && cur.h > 0 : entries.length > 0;
  const focarCodigo = () => requestAnimationFrame(() => document.getElementById("ld-codigo")?.focus());
  const gravado = useRef(null); // o pedido aberto, como está na fila: se a fila tiver outro, alguém mudou por fora
  const abrirPedido = job => {
    const c = camposDoPedido(job);
    gravado.current = job;
    setEditando({ job, novo: editando ? editando.novo : camposAtuais(), marca: marcaDe(c) });
    carregarCampos(c); setMaisNomes(0); setSelId(job.id); setNovo(false);
  };
  // Fecha o pedido aberto e devolve aos campos o pedido novo que estava sendo digitado.
  const fecharPedido = () => { if (!editando) return; carregarCampos(editando.novo); setEditando(null); gravado.current = null; };
  const irPara = k => { if (k !== "fila") fecharPedido(); setTela(k); };
  const escolher = id => {
    setTela("fila"); setAviso(null); setNovo(false);
    const job = queue.find(j => j.id === id);
    if (job) { if (job.id !== editando?.job.id) abrirPedido(job); } else { fecharPedido(); setSelId(id); }
  };
  const abrirNovo = codigo => {
    const c = editando ? editando.novo : camposAtuais();
    if (codigo && (c.listText.trim() || c.pencil.some(p => p.name.trim())) && !confirm("Há outro pedido novo que ainda não foi adicionado à fila. Descartar?")) return;
    fecharPedido();
    if (codigo) { setOpts(p => ({ ...semPedido(p), orderCode: codigo })); setPencil(emptyPencil()); setListText(""); }
    setTela("fila"); setAviso(null); setNovo(true); focarCodigo();
  };
  const descartarNovo = () => {
    if (temNovo(camposAtuais()) && !confirm("O pedido novo ainda não foi adicionado à fila. Descartar?")) return;
    setOpts(semPedido); setPencil(emptyPencil()); setListText(""); setMaisNomes(0); setNovo(false);
    if (!isDtf) { setText(""); setCur(null); }
  };
  const jobAberto = editando && queue.find(j => j.id === editando.job.id);
  const camposMudaram = !!editando && marcaDe(camposAtuais()) !== editando.marca;
  const desfazerMudancas = () => {
    const { job } = editando;
    if (jaGerado(job) && (job.preco ?? null) !== (opts.preco ?? null)) alterarItens([job.pdf.item], l => definirPreco(l, job.pdf.item, job.preco ?? null));
    carregarCampos(camposDoPedido(job));
    // A cor do SVG é aplicada no arquivo: volta também o desenho.
    if (job.kind === "art" && (cur?.color || "") !== (job.color || "")) lerArteGuardada(job.artId).then(a => a && readArt(job.artId, a, job.color || "")).catch(e => setErr(`Não foi possível voltar a cor: ${e.message}`));
  };
  // Sem pedido aberto, abre o escolhido ou o primeiro da fila.
  useEffect(() => {
    if (tela !== "fila" || editando || novo || String(selId).startsWith("p:")) return;
    const j = queue.find(x => x.id === selId) || queue.find(noFiltro);
    if (j) abrirPedido(j);
  }, [isDtf, tela, editando, novo, selId, queue, filtroFila]); // eslint-disable-line react-hooks/exhaustive-deps
  // A fila mudou por fora dos campos (PDF gerado, impresso, importação, montagem em lote): os campos acompanham.
  useEffect(() => {
    if (!editando) return;
    if (!jobAberto) { fecharPedido(); setSelId(null); } else if (jobAberto !== gravado.current) abrirPedido(jobAberto);
  }, [isDtf, queue, editando]); // eslint-disable-line react-hooks/exhaustive-deps
  // Grava a mudança no pedido da fila. Sem nome ou sem o motivo da reimpressão, vale o que já estava.
  useEffect(() => {
    if (!editando || !gravado.current || !camposValidos) return;
    const { job } = editando, mesmoPreco = (opts.preco ?? null) === (job.preco ?? null);
    if (camposMudaram && semMotivo) return;
    const { preco, ...semPreco } = job; // eslint-disable-line no-unused-vars
    const certo = camposMudaram ? montarPedido(job.id, job) : mesmoPreco ? job : { ...semPreco, ...(temPreco(opts.preco) ? { preco: opts.preco } : {}) };
    if (JSON.stringify(certo) === JSON.stringify(gravado.current)) return;
    gravado.current = certo;
    setQueue(q => q.map(j => (j.id === job.id ? certo : j)));
  }, [isDtf, editando, opts, pencilEntries, semMotivo, text, cur, arts]); // eslint-disable-line react-hooks/exhaustive-deps
  // Apaga do navegador o arquivo que nenhum pedido usa mais, nem o Desfazer.
  const artesVistas = useRef(new Set());
  useEffect(() => {
    if (isDtf) return;
    const usadas = new Set([...queue.map(j => j.artId), cur?.fileId, editando?.job.artId, editando?.novo.cur?.fileId, aviso?.volta?.job.artId].filter(Boolean));
    for (const id of artesVistas.current) if (!usadas.has(id)) { artesVistas.current.delete(id); deleteArtFile(id).catch(() => {}); }
    usadas.forEach(id => artesVistas.current.add(id));
  }, [isDtf, queue, cur, editando, aviso]);
  const tirarDaFila = job => { setAviso({ texto: `${job.opts.orderCode || "Pedido sem código"} removido.`, volta: { job, i: queue.findIndex(j => j.id === job.id) } }); fecharPedido(); setSelId(null); removeJob(job); };
  const desfazer = ({ job, i }) => { setQueue(q => (q.some(j => j.id === job.id) ? q : [...q.slice(0, i), job, ...q.slice(i)])); fecharPedido(); setNovo(false); setSelId(job.id); setAviso(null); };
  const optsDoPedido = job => ({ ...DEFAULT_OPTS, ...V.defaults, ...(isDtf ? pedidoAntigo(job.opts) : job.opts), imp: job.imp ? { ...job.imp, obs: job.obs, leva: job.leva } : undefined, ...(isDtf && { corteFacil: job.opts.corteFacil, iniciais: job.opts.iniciais, pdfDe: job.pdf, reimp: job.reimpressao, preco: job.preco }) });
  const camposDoPedido = job => {
    if (!isDtf) return { opts: optsDoPedido(job), pencil, pencilMode, listText, text: job.text || "", mode: job.kind === "art" ? "art" : "names",
      cur: job.kind === "art" ? { fileId: job.artId, w: job.w, h: job.h, qty: job.qty, mask: job.mask, lock: true, autoRotate: job.autoRotate !== false, color: job.color || "" } : null };
    // Até 3 nomes diferentes vai para os campos (juntando as metades de cor); mais que isso, como lista.
    const groups = [];
    for (const n of job.names) {
      const g = groups.find(x => x.name === n.name && !x.color2 && x.color !== n.color);
      // Só junta metades de verdade: 200 pretas + 100 brancas continuam em dois campos.
      if (g && g === groups[groups.length - 1] && g.qty - n.qty >= 0 && g.qty - n.qty <= 1) { g.qty += n.qty; g.color2 = n.color || ""; }
      else groups.push({ name: n.name, qty: n.qty, color: n.color || "", color2: "" });
    }
    // Com cor por nome também usa os campos: a lista não guarda a cor de cada um.
    const campos = groups.length <= 3 || groups.some(g => g.color);
    return { opts: optsDoPedido(job), pencilMode: campos ? "rows" : "list",
      pencil: campos ? [...groups.map(g => ({ ...g, custom: !PENCIL_QTYS.includes(g.qty) })), ...emptyPencil()].slice(0, Math.max(3, groups.length)) : emptyPencil(),
      listText: campos ? "" : job.names.map(n => `${n.name}; ${n.qty}`).join("\n") };
  };
  const removeJob = job => setQueue(q => q.filter(j => j.id !== job.id));
  const moveJob = (i, d) => setQueue(q => { const n = [...q]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });

  const num = (label, key, unit, step = 1) => (
    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
      <span style={{ width: 120 }}>{label}</span>
      <input type="number" value={opts[key]} step={step} min={0} onChange={e => up(key, parseFloat(e.target.value) || 0)}
        style={{ width: 80, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, textAlign: "center" }} />
      <span style={{ fontSize: 11, color: "var(--t3)" }}>{unit}</span>
    </label>
  );
  const card = { background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 14, padding: 18 };
  const swatch = (color, size = 14) => <span style={{ display: "inline-block", width: size, height: size, borderRadius: 4, background: color, border: "1px solid var(--brd)", flexShrink: 0 }} />;
  const small = { padding: "5px 9px", fontSize: 12 };

  const ptBr = n => String(+(+n).toFixed(1)).replace(".", ",");
  const cm = mm => (mm / 10).toFixed(1).replace(".", ",");
  const reais = v => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const pct = (parte, todo) => `${(todo ? (100 * parte) / todo : 0).toFixed(1).replace(".", ",")}%`;
  const folhaDtf = (s, i, guias = verGuias, o = opts, nomes = pencilEntries) => (
    <div key={i} style={{ background: o.letter === "white" ? "#3a3d45" : nomes.some(e => e.color === "branca") ? "#9aa0aa" : "#fff", borderRadius: 4, boxShadow: "0 1px 6px rgba(0,0,0,.3)" }}
      dangerouslySetInnerHTML={{ __html: sheetToSvg(s, { fill: letterFill(o), codeFill: "#000", art, guides: true, linhas: guias ? cortesRetos(s).linhas : [] }).replace(/width="[^"]+" height="[^"]+"/, 'width="100%" style="display:block"') }} />
  );

  const layerControls = <>
      <p style={{ fontSize: 11, color: "var(--t3)" }}>Camadas do RIP: {(mode === "art" ? ["Cores da arte", ...pdfLayers({ ...opts, letter: "white" }).map(l => l.label)] : pdfLayers(opts).map(l => l.label)).join(" > ") || "nenhuma"}</p>
      {[["whiteLayer", "whiteSpot", "Branco"], ["varnishLayer", "varnishSpot", "Verniz"]].map(([on, name, label]) => (
        <label key={on} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
          <input type="checkbox" checked={opts[on]} onChange={e => up(on, e.target.checked)} />
          <span style={{ width: 60 }}>{label}</span>
          <input value={opts[name]} onChange={e => up(name, e.target.value)}
            style={{ flex: 1, padding: "6px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 12, fontFamily: "monospace" }} />
        </label>
      ))}
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <input type="checkbox" checked={opts.overprint} onChange={e => up("overprint", e.target.checked)} /> Impressão sobreposta do preenchimento (só Branco e Verniz)
      </label>
    </>;

  const cmykCampos = <div className="ld-cmyk">
      {swatch(letterFill(opts), 24)}
      {["C", "M", "Y", "K"].map((ch, i) => (
        <input key={ch} type="number" min={0} max={100} value={opts.cmyk[i]} aria-label={ch} title={ch}
          onChange={e => up("cmyk", opts.cmyk.map((v, j) => j === i ? Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)) : v))} />
      ))}
      <select aria-label="Cores prontas" value="" onChange={e => up("cmyk", COLOR_PRESETS[+e.target.value][1])}>
        <option value="" disabled>Prontas</option>
        {COLOR_PRESETS.map(([nome], i) => <option key={nome} value={i}>{nome}</option>)}
      </select>
    </div>;
  const temMaiusculas = opts.maiusculas ?? !!PENCIL_FONTS[opts.nameFont]?.upper;
  const precoTabela = isDtf ? precoDaTabela({ names: pencilEntries, imp: opts.imp }, precos, valoresAtuais.skus) : null;
  const nomesVisiveis = Math.min(pencil.length, Math.max(1, maisNomes, pencil.findLastIndex(p => p.name.trim()) + 1));
  const pencilCampos = (<>
    <div className="mc-codigo">
      <label>Código do pedido
        <input id="ld-codigo" value={opts.orderCode} onChange={e => up("orderCode", e.target.value)} placeholder="ex.: 251101ABC123" style={{ fontFamily: "monospace" }} />
      </label>
      <div>Preço (R$)
        <CampoReais key={editando?.job.id || "novo"} rotulo="Preço de venda" valor={opts.preco} dica={precoTabela === null ? "R$" : precoTabela.toFixed(2).replace(".", ",")} onMudar={v => { up("preco", v ?? undefined); if (jobAberto && jaGerado(jobAberto)) alterarItens([jobAberto.pdf.item], l => definirPreco(l, jobAberto.pdf.item, v)); }} style={{ width: "100%" }} />
      </div>
    </div>
    <div className="ld-trio">
      <label>Loja
        <input value={opts.store || ""} onChange={e => up("store", e.target.value)} list="lojas-cabecalho" placeholder="Loja" />
      </label>
      <label>Fonte
        <select value={opts.nameFont} onChange={e => { const k = e.target.value; setOpts(p => ({ ...p, nameFont: k, maiusculas: undefined, ptNomes: undefined, gap: p.gap === gapDaFonte(p.nameFont) ? gapDaFonte(k) : p.gap })); }}>{Object.entries(PENCIL_FONTS).map(([k, f]) => <option key={k} value={k}>{f.upper ? "Arial" : f.label}</option>)}</select>
      </label>
      <label>Cor da letra
        <select value={opts.letter} onChange={e => up("letter", e.target.value)}><option value="black">Preta</option><option value="white">Branca</option><option value="color">Colorida</option></select>
      </label>
    </div>
    {opts.letter === "color" && cmykCampos}
    {pencilMode === "list" ? <>
      <div className="ld-qtd ld-qtd-lista"><span>Cada nome</span>
        {PENCIL_QTYS.map(q => <button key={q} className={listQty === q ? "bp" : "bs"} aria-pressed={listQty === q} onClick={() => setListQty(q)}>{q}</button>)}
        <input type="number" min={1} aria-label="Outra quantidade" value={listQty} onChange={e => setListQty(Math.max(1, parseInt(e.target.value, 10) || 1))} />
      </div>
      <textarea ref={listRef} onFocus={() => { lastField.current = "list"; }} value={listText} onChange={e => setListText(e.target.value)} aria-label="Um nome por linha" placeholder={"Um nome por linha. Para outra quantidade, use ; e o número:\nAna Clara\nBia; 100"} />
      {parsedList.errors.length > 0 && <p style={{ color: "#fbbf24" }}>{parsedList.errors.join("; ")} — fica com a quantidade de cada.</p>}
    </> : pencil.slice(0, nomesVisiveis).map((p, i) => (
      <div key={i} className="mc-nome ld-nome">
        <input ref={el => { pencilRefs.current[i] = el; }} onFocus={() => { lastField.current = i; }} value={p.name} onChange={e => upPencil(i, "name", e.target.value)} placeholder={`Nome ${i + 1}`} aria-label={`Nome ${i + 1}`} />
        <select value={p.color || ""} aria-label={`Cor, nome ${i + 1}`} title="Padrão segue a Cor da letra" onChange={e => upPencil(i, "color", e.target.value)}>
          <option value="">Padrão</option>{PENCIL_COLORS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <div className="ld-qtd">
          {PENCIL_QTYS.map(q => <button key={q} className={p.qty === q && p.name.trim() ? "bp" : "bs"} aria-pressed={p.qty === q} onClick={() => setPencil(ps => ps.map((x, j) => (j === i ? { ...x, qty: q, custom: false } : x)))}>{q}</button>)}
          <input type="number" min={1} value={p.qty} aria-label={`Quantidade do nome ${i + 1}`} onChange={e => upPencil(i, "qty", Math.max(1, parseInt(e.target.value, 10) || 1))} />
        </div>
        <select value={p.color2 || ""} aria-label={`Metade em outra cor, nome ${i + 1}`} title={p.color2 ? `${Math.ceil(p.qty / 2)} + ${Math.floor(p.qty / 2)}` : "Divide a quantidade em duas cores"} onChange={e => upPencil(i, "color2", e.target.value)}>
          <option value="">Uma cor</option>{PENCIL_COLORS.map(c => <option key={c.key} value={c.key}>½ {c.label}</option>)}
        </select>
      </div>
    ))}
    <div className="mc-total">
      <b style={{ color: "var(--t1)" }}>{pencilCount} etiqueta{pencilCount === 1 ? "" : "s"}</b>
      <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <button className="mc-link" onClick={() => setPencilMode(pencilMode === "list" ? "rows" : "list")}>{pencilMode === "list" ? "Usar os campos" : "Digitar em lista"}</button>
      {pencilMode !== "list" && nomesVisiveis < pencil.length && <button className="bs" style={{ padding: "5px 9px", fontSize: 12 }} onClick={() => { setMaisNomes(nomesVisiveis + 1); requestAnimationFrame(() => pencilRefs.current[nomesVisiveis]?.focus()); }}>+ Nome</button>}
      </span>
    </div>
    <div className="ld-extras">
    <details className="mc-medidas" open={abertos.emojis} onToggle={e => { const o = e.currentTarget.open; setAbertos(a => (a.emojis === o ? a : { ...a, emojis: o })); }}>
      <summary>Emojis</summary>
      <div className="ld-emojis">
        {EMOJI_PALETTE.map(e => (
          <button key={e} title="Inserir no cursor" aria-pressed={pencilIcon === e} onMouseDown={ev => ev.preventDefault()} onClick={() => insertPencilIcon(e)}>{e}</button>
        ))}
      </div>
      <div>Em todos:
        <button className="bs" style={small} onClick={() => iconOnAll(n => setIcon(n, pencilIcon, "before"))}>{pencilIcon} antes</button>
        <button className="bs" style={small} onClick={() => iconOnAll(n => setIcon(n, pencilIcon, "after"))}>{pencilIcon} depois</button>
        <button className="bs" style={small} onClick={() => iconOnAll(stripIcons)}>Tirar</button>
      </div>
    </details>
    <details className="mc-medidas" open={abertos.tamanho} onToggle={e => { const o = e.currentTarget.open; setAbertos(a => (a.tamanho === o ? a : { ...a, tamanho: o })); }}>
      <summary>Maiúsculas e tamanho</summary>
      {opts.nameFont === "cookie" && <label title="MARIA sai Maria"><input type="checkbox" checked={!!opts.iniciais && !opts.maiusculas} disabled={!!opts.maiusculas} onChange={e => up("iniciais", e.target.checked)} /> Só a primeira maiúscula</label>}
      <label><input type="checkbox" checked={temMaiusculas} onChange={e => up("maiusculas", e.target.checked)} /> Tudo em MAIÚSCULAS</label>
      <div>
        <label>Letra <input type="number" min={4} step={0.5} value={opts.nameSize} onChange={e => up("nameSize", parseFloat(e.target.value) || 0)} /> pt</label>
        <label>Espaço <input type="number" min={GAP_MIN} max={GAP_MAX} step={0.5} value={opts.gap} onChange={e => { const v = parseFloat(e.target.value); if (v >= GAP_MIN && v <= GAP_MAX) up("gap", v); }} /> mm</label>
        <label>Largura máx. <input type="number" min={5} step={1} value={opts.maxWidth} onChange={e => up("maxWidth", parseFloat(e.target.value) || 0)} /> mm</label>
      </div>
    </details>
    </div>
  </>);
  const pencilFolha = (
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Folha e texto</h3>
      {num("Largura da folha", "sheetW", "mm")}
      {num("Altura máx.", "maxSheetH", "mm (0 = rolo)")}
      {num("Faixa de corte", "centerGap", "mm no meio (0 = sem)")}
      {num("Margem", "margin", "mm", 0.5)}
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }} title="Distância mínima entre a tinta de um nome e a do vizinho, na horizontal e na vertical">
        <span style={{ width: 120 }}>Espaço entre nomes</span>
        <input type="range" min={GAP_MIN} max={GAP_MAX} step={0.5} value={opts.gap} onChange={e => up("gap", parseFloat(e.target.value))} style={{ width: 80 }} />
        <span style={{ fontSize: 13, color: "var(--t1)" }}>{ptBr(opts.gap)} mm</span>
        {opts.gap < GAP_PADRAO && <span style={{ fontSize: 11, color: "#fbbf24" }}>difícil de recortar</span>}
      </label>
      {opts.gap !== gapDaFonte(opts.nameFont) && <button className="bs" style={{ ...small, alignSelf: "flex-start" }} onClick={() => setOpts(p => ({ ...comCorteFacil(p), gap: GAP_PADRAO }))}>Usar {GAP_PADRAO} mm (padrão)</button>}
      {num("Entre pedidos", "orderGap", "mm", 0.5)}
      {num("Tamanho da fonte", "nameSize", "pt", 0.5)}
      {opts.nameSize !== TAMANHO_PADRAO && <button className="bs" style={{ ...small, alignSelf: "flex-start" }} onClick={() => up("nameSize", TAMANHO_PADRAO)}>Usar {TAMANHO_PADRAO} pt (padrão)</button>}
      {num("Largura máx. do nome", "maxWidth", "mm", 1)}
      {num("Avisar abaixo de", "avisoPt", "pt", 0.5)}
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <input type="checkbox" checked={!!opts.umaLinha} onChange={e => up("umaLinha", e.target.checked)} /> Sempre em uma linha
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <input type="checkbox" checked={opts.autoRotate !== false} onChange={e => up("autoRotate", e.target.checked)} /> Girar nomes (em pé) para economizar material
      </label>
      {num("Código do pedido", "codeSize", "pt", 0.5)}
      {num("Emoji (× texto)", "emojiScale", "×", 0.05)}
      <button className="bs" style={{ marginTop: 6, ...small }} onClick={() => setOpts({ ...DEFAULT_OPTS, ...V.defaults, orderCode: opts.orderCode, imp: opts.imp, pdfDe: opts.pdfDe, reimp: opts.reimp, preco: opts.preco, store: opts.store, nameFont: opts.nameFont, gap: GAP_PADRAO, rotaSobra: opts.rotaSobra, alinhar: opts.alinhar, maiusculas: opts.maiusculas, letter: opts.letter, cmyk: opts.cmyk, whiteSpot: opts.whiteSpot, varnishSpot: opts.varnishSpot })}>Restaurar padrão</button>
    </div>
  );

  if (isDtf) {
    const metros = mm => `${(mm / 1000).toFixed(2).replace(".", ",")} m`;
    const nomeDe = job => job.opts.orderCode || "sem código";
    const alturaDe = job => alturaTotal(queueJobs.find(j => j.id === job.id)?.sheets || []);
    const letraPequena = job => (fonts ? pencilJob(job.names, job.opts, fonts).reduzidos.filter(r => r.revisar) : []);
    const FILTROS = [["todos", "Todos", queue.length + pendentes.length], ["corrigir", "Para corrigir", pendentes.length], ["pronto", "Prontos", queue.length - queue.filter(jaGerado).length], ["gerado", "PDF gerado", queue.filter(jaGerado).length]];
    const linhasFila = queue.filter(j => noFiltro(j) || j.id === editando?.job.id);
    const linhasPend = filtroFila === "todos" || filtroFila === "corrigir" ? pendentes : [];
    const pendSel = !editando && !novo && pendentes.find(p => `p:${p.base}` === selId);
    const mostraNovo = !editando && !pendSel && (novo || !queue.length);
    const digitado = editando ? editando.novo : camposAtuais();
    const nomesDigitados = digitado.pencilMode === "list" ? digitado.listText.split("\n") : digitado.pencil.map(p => p.name);
    const temRascunho = nomesDigitados.some(n => n.trim());
    const gerado = jobAberto && jaGerado(jobAberto);
    const paraMarcar = contaEstado("pdf") + contaEstado("impresso");
    const caixa = { ...card, padding: 16, borderRadius: 12 };
    const AMARELO = "#fbbf24", VERDE = "#4ade80";
    const linha = (id, sel, abrir, nomes, sub, estado, caixinha) => (
      <div key={id} className={`ld-linha${sel ? " sel" : ""}`}>
        {caixinha}
        <button className="ld-pedido" aria-current={sel ? "true" : undefined} onClick={abrir}>
          <span><span className="ld-nomes">{nomes}</span><span className="ld-sub">{sub}</span>{estado}</span>
        </button>
      </div>
    );
    const amarelo = t => <span className="ld-sub" style={{ color: AMARELO }}>⚠ {t}</span>;
    const ampliar = () => { if (sheets.length) setAmpliada({ titulo: nomeDe({ opts }), folhas: sheets, opts, nomes: pencilEntries, guias: verGuias }); };

    const vizinho = d => { const alvo = jobAberto && linhasFila[linhasFila.indexOf(jobAberto) + d]; return alvo ? () => escolher(alvo.id) : null; };
    const meio = <div className="mc-meio ld-meio">
      <Setas chave={jobAberto?.id || "novo"} anterior={vizinho(-1)} proximo={vizinho(1)}><div className="ld-previa" role="button" tabIndex={0} title="Clique para ampliar" aria-label="Ampliar a prévia" onClick={ampliar} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ampliar(); } }}>
        {!fonts && !err ? <p>Carregando fontes…</p> : !pencilEntries.length ? <p>Digite um nome para ver a folha.</p> : sheets.map((s, i) => folhaDtf(s, i))}
      </div></Setas>
      {comparacao && <div role="group" aria-label="Montagem" className="ld-montagens">
        {MONTAGENS.map(([m, l, dica]) => {
          const ss = montagens[m], h = ss ? alturaTotal(ss) : 0, dif = ss ? alturaTotal(comparacao.normal) - h : 0;
          return <button key={m} aria-pressed={modo === m} disabled={!ss || gerado} title={gerado ? "Este pedido já está num PDF" : m === "otimizada" && comparacao.motivo ? `${dica} ${comparacao.motivo}` : dica} className={modo === m ? "bp" : "bs"} onClick={() => setOpts(p => comModo(p, m))}>
            <span>{l}</span>
            {ss ? <><b>{cm(h)} cm</b><span>{custoMetro > 0 ? reais((h / 1000) * custoMetro) : ""}{Math.abs(dif) >= 0.05 && `${custoMetro > 0 ? " · " : ""}${dif > 0 ? "−" : "+"}${pct(Math.abs(dif), alturaTotal(comparacao.normal))}`}</span></> : <span>não cabe</span>}
          </button>;
        })}
      </div>}
      {sheets.length > 0 && <details className="ld-mais">
        <summary>Guias de corte e arquivos deste pedido</summary>
        <div>
          <label><input type="checkbox" checked={verGuias} onChange={e => setVerGuias(e.target.checked)} /> Ver guias na prévia</label>
          <button className="bs" style={small} disabled={busy} onClick={() => exportGuias(sheets, stackGap, opts.orderCode || stamp())}>Baixar guias</button>
          {/* Pedido da fila sai pelo caminho da fila, para ficar ligado ao histórico. */}
          <button className="bs" style={small} disabled={busy || semMotivo} onClick={() => { const j = jobAberto && queueJobs.find(x => x.id === jobAberto.id); exportPdf([j || { kind: "dtf", names: pencilEntries, count: pencilCount, sheets, opts, pdf: pdfLigado, preco: opts.preco, imp: opts.imp, obs: opts.imp?.obs, leva: opts.imp?.leva, ...(repetidas.length ? { reimpressao: opts.reimp } : {}) }], `lapis-dtf-uv-${opts.orderCode || stamp()}.pdf`, !j); }}>Baixar PDF</button>
          <button className="bs" style={small} onClick={exportSvg}>Baixar SVG</button>
          <p>Teste de picote ou pré-corte (nunca entra no PDF de impressão):</p>
          <label>corta <input type="number" aria-label="Trecho cortado do picote (mm)" min={0.2} step={0.1} value={picote.corte} onChange={e => setPicote(p => ({ ...p, corte: Math.max(0.2, parseFloat(e.target.value) || 0.2) }))} /> mm</label>
          <label>pula <input type="number" aria-label="Ponte do picote (mm)" min={0.2} step={0.1} value={picote.ponte} onChange={e => setPicote(p => ({ ...p, ponte: Math.max(0.2, parseFloat(e.target.value) || 0.2) }))} /> mm</label>
          <button className="bs" style={small} disabled={busy} onClick={() => exportGuias(sheets, stackGap, opts.orderCode || stamp(), "picote")}>Baixar picote</button>
          <button className="bs" style={small} disabled={busy} onClick={() => exportGuias(sheets, stackGap, opts.orderCode || stamp(), "precorte")}>Baixar pré-corte</button>
        </div>
      </details>}
    </div>;

    const posicao = jobAberto ? queue.indexOf(jobAberto) : -1;
    const campos = <aside className="ld-campos mc-campos" aria-label={jobAberto ? "Editar pedido" : "Novo pedido"}>
      <div className="mc-cabeca">
        <h3>{jobAberto ? `Pedido ${posicao + 1} de ${queue.length}` : "Novo pedido"}</h3>
        {jobAberto ? <>
          <button className="bs" style={small} disabled={posicao === 0} onClick={() => moveJob(posicao, -1)} aria-label="Subir na fila" title="Subir na fila">↑</button>
          <button className="bs" style={small} disabled={posicao === queue.length - 1} onClick={() => moveJob(posicao, 1)} aria-label="Descer na fila" title="Descer na fila">↓</button>
          <button className="bs" style={small} onClick={() => tirarDaFila(jobAberto)}>Remover</button>
        </> : (temRascunho || queue.length > 0) && <button className="bs" style={small} onClick={descartarNovo}>{temRascunho ? "Descartar" : "Fechar"}</button>}
      </div>
      {repetidas.length > 0 && <div className="ld-repetida">
        <p><b style={{ color: AMARELO }}>Já impresso em {impressoEm(repetidas[0]).slice(0, 10).split("-").reverse().join("/")}</b>: {repetidas[0].nomes.map(n => `${n.name} ×${n.qty}`).join(", ")}</p>
        <input aria-label="Motivo da reimpressão" value={opts.reimp?.motivo || ""} onChange={e => up("reimp", { ...opts.reimp, motivo: e.target.value })} placeholder="Motivo para imprimir de novo" />
      </div>}
      {pencilCampos}
      <div className="mc-avisos">
        {jobAberto && !pencilEntries.length && <p style={{ color: AMARELO }}>Sem nome. No PDF ainda vale o que estava antes.</p>}
        {jobAberto && camposMudaram && semMotivo && <p style={{ color: AMARELO }}>Escreva o motivo para a mudança valer.</p>}
        {jobAberto?.leva && <p style={{ color: AMARELO }}>Leva junto: {jobAberto.leva}</p>}
        {gerado && <p>Já está num PDF. Se mudar, entra no próximo.</p>}
        {jaNaFila && pencilEntries.length > 0 && <p style={{ color: AMARELO }}>Já há outra faixa com este código na fila.</p>}
        {noArt.length > 0 && <p style={{ color: AMARELO }}>Sem desenho para: {noArt.join(" ")} — esse emoji não vai sair.</p>}
        {revisar.length > 0 && <p role="status" style={{ color: AMARELO }}>Letra abaixo de {ptBr(opts.avisoPt ?? AVISO_PT)} pt, confira: {revisar.map(r => `${r.nome} (${ptBr(r.pt)} pt${r.naoCabe ? `, não cabe em ${opts.maxWidth} mm` : ""})`).join(", ")}</p>}
        {reduzidos.length > revisar.length && <p>Letra reduzida para caber: {reduzidos.filter(r => !r.revisar).map(r => `${r.nome} (${ptBr(r.pt)} pt)`).join(", ")}</p>}
        {caixaAjustada.length > 0 && <p>Maiúsculas ajustadas: {caixaAjustada.slice(0, 3).map(([a, b]) => `${a} → ${b}`).join("; ")}{caixaAjustada.length > 3 && ` e mais ${caixaAjustada.length - 3}`}</p>}
        {temReducaoAceita && <p>Letra reduzida para economizar. <button className="mc-link" onClick={() => up("ptNomes", undefined)}>Voltar ao normal</button></p>}
      </div>
      <ListaObs itens={[...pendentes.filter(p => p.obs).map(p => ({ id: `p:${p.base}`, nomes: "", codigo: p.base, texto: p.obs })), ...queue.filter(j => j.obs).map(j => ({ id: j.id, nomes: j.names.map(n => n.name).join(", "), codigo: nomeDe(j), texto: j.obs }))]} atual={jobAberto?.id} onIr={escolher} />
      <div className="mc-acao">
        {jobAberto ? (camposMudaram || (opts.preco ?? null) !== (editando.job.preco ?? null)) && <button className="bs" onClick={desfazerMudancas}>Desfazer mudanças</button>
          : <button className="bp" disabled={!sheets.length || semMotivo} onClick={addToQueue}>Adicionar à fila</button>}
      </div>
    </aside>;

    const detalhePendente = p => (
      <div className="mc-resto" style={{ ...caixa, display: "flex", flexDirection: "column", gap: 12, fontSize: 13 }}>
        <div><h3 style={{ fontSize: 16, fontFamily: "monospace" }}>{p.base}</h3><p style={{ color: AMARELO, marginTop: 4 }}>{p.estado === "nome" ? "Falta o nome" : "Precisa de revisão"}, desde {p.d.split("-").reverse().join("/")}</p></div>
        {p.motivos.length > 0 && <ul style={{ paddingLeft: 18, lineHeight: 1.6 }}>{p.motivos.map(m => <li key={m}>{m}</li>)}</ul>}
        <p style={{ color: "var(--t2)", lineHeight: 1.6 }}>Este pedido não entra no PDF. O melhor é corrigir na planilha e importar de novo: assim quantidades, cores e outros itens do mesmo código vêm certos.</p>
        {queue.some(j => baseDe(j.opts.orderCode) === p.base) && <p>Já há um pedido com este código na fila. Se era só isso, clique em Já resolvi.</p>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="bs" onClick={() => irPara("importar")}>Importar de novo</button>
          <button className="bs" onClick={() => abrirNovo(p.base)}>Digitar aqui</button>
          <button className="bs" onClick={() => { setPendentes(ps => ps.filter(x => x.base !== p.base)); setSelId(null); }}>Já resolvi</button>
        </div>
      </div>
    );

    const carregando = <p style={{ fontSize: 13, color: "var(--t2)" }}>Carregando…</p>;
    const baixarTexto = (t, nome) => download(new Blob([t], { type: "text/plain;charset=utf-8" }), nome);
    const campoAjuste = { width: 90, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, textAlign: "center" };
    return (
      <div className="ld mc-tela">
        <datalist id="lojas-cabecalho">{STORES.map(l => <option key={l} value={l} />)}</datalist>
        {ampliada && <PreviaAmpliada titulo={ampliada.titulo} onFechar={() => setAmpliada(null)}>
          {ampliada.folhas.map((s, i) => folhaDtf(s, i, !!ampliada.guias, ampliada.opts, ampliada.nomes))}
        </PreviaAmpliada>}
        <section className="mc-fila" aria-label="Fila de impressão">
          <div className="mc-topo">
            <h2>Lápis DTF UV</h2>
            <nav className="ld-abas" aria-label="Partes do Lápis DTF UV">
              {[["fila", "Fila"], ["historico", "Histórico"], ["lucro", "Lucro"], ["ajustes", "Ajustes"]].map(([k, l]) => (
                <button key={k} aria-current={tela === k ? "page" : undefined} onClick={() => { if (k === "historico") setFiltroHist("todos"); irPara(k); }}>{l}</button>
              ))}
            </nav>
            <div className="mc-dupla"><button className="bs" onClick={() => irPara("importar")}>Importar</button><button className="bs" onClick={() => abrirNovo()}>+ Novo</button></div>
            {(queue.length > 0 || pendentes.length > 0) && <div className="ld-selecao">
              <input type="checkbox" aria-label="Selecionar todos" title="Selecionar todos" checked={linhasFila.length > 0 && linhasFila.every(j => marcados.has(j.id))} onChange={e => setMarcados(new Set(e.target.checked ? linhasFila.map(j => j.id) : []))} />
              <select aria-label="Filtrar pedidos" value={filtroFila} onChange={e => { setFiltroFila(e.target.value); fecharPedido(); setSelId(null); if (!temRascunho) setNovo(false); }}>{FILTROS.map(([k, l, n]) => <option key={k} value={k}>{l} ({n})</option>)}</select>
            </div>}
            {naFila.length > 0 && <div className="ld-selecao">
              <span>{naFila.length} marcado{naFila.length === 1 ? "" : "s"}</span>
              <select aria-label="Montagem dos marcados" value="" onChange={e => usarMontagem(marcados, e.target.value)}><option value="" disabled>Montagem</option>{MONTAGENS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}</select>
              <button className="bs" style={small} onClick={() => { if (confirm(`Remover ${naFila.length} pedido(s) da fila?`)) { setQueue(q => q.filter(j => !marcados.has(j.id))); setMarcados(new Set()); setAviso(null); } }}>Remover</button>
            </div>}
          </div>
          {err && <p role="alert" className="mc-aviso" style={{ color: "#f87171" }}><span>{err}</span><button className="mc-link" onClick={() => setErr("")}>Fechar</button></p>}
          <div role="status">{aviso && <p className="mc-aviso"><span>✓ {aviso.texto}</span>{aviso.volta && <button className="bs" style={small} onClick={() => desfazer(aviso.volta)}>Desfazer</button>}</p>}</div>
          {semCorteFacil.length > 0 && <p className="mc-aviso"><span>{semCorteFacil.length} pedido{semCorteFacil.length === 1 ? " está" : "s estão"} sem os 2 mm entre os nomes.</span><button className="bs" style={small} onClick={atualizarEspaco}>Usar 2 mm</button></p>}
          <div className="mc-lista">
            {(temRascunho || (mostraNovo && queue.length > 0)) && linha("novo", mostraNovo && tela === "fila", () => abrirNovo(), nomesDigitados.filter(n => n.trim()).join(", ") || "Novo pedido", "Ainda fora da fila")}
            {linhasPend.map(p => linha(`p:${p.base}`, pendSel?.base === p.base && tela === "fila", () => escolher(`p:${p.base}`), p.base, p.motivos.join(" · "), amarelo(p.estado === "nome" ? "Falta o nome" : "Revisar")))}
            {linhasFila.map(job => {
              const avisos = [job.leva && "Leva junto", job.reimpressao && "Reimpressão", letraPequena(job).length > 0 && "Letra pequena"].filter(Boolean);
              return linha(job.id, jobAberto?.id === job.id, () => escolher(job.id), job.names.map(n => `${n.name} ×${n.qty}`).join(", "), nomeDe(job),
                <><span className="ld-sub"><span style={{ color: jaGerado(job) ? "var(--t2)" : VERDE }}>{jaGerado(job) ? "↓ PDF gerado" : "✓ Pronto"}</span> · {cm(alturaDe(job))} cm{pdfDoPedido.has(job.id) && ` · PDF ${pdfDoPedido.get(job.id)}`}</span>{avisos.length > 0 && amarelo(avisos.join(", "))}</>,
                <input type="checkbox" aria-label={`Selecionar ${nomeDe(job)}`} checked={marcados.has(job.id)} onChange={e => marcar(job.id, e.target.checked)} />);
            })}
            {!linhasFila.length && !linhasPend.length && <p className="mc-vazia">{queue.length + pendentes.length ? "Nenhum pedido neste filtro." : "A fila está vazia. Importe a planilha ou preencha os campos ao lado."}</p>}
          </div>
          {queue.length > 0 && <div className="mc-gerar">
            <span><b>{paraGerar.length ? `${paraGerar.length} pedido${paraGerar.length === 1 ? "" : "s"}` : "Tudo já está em PDF"}</b>{paraGerar.length > 0 && ` · ${metros(queueH)}${custoMetro > 0 ? ` · ${reais(usoFila.atual.custo)}` : ""}`}</span>
            {!paraGerar.length ? <span>Depois de imprimir, marque no Histórico{paraMarcar > 0 ? ` (${paraMarcar})` : ""}.</span> : contasFila && <details className="ld-mais">
              <summary>{pdfsDaFila.length > 1 ? `${pdfsDaFila.length} PDFs, consumo e economia` : "Consumo e economia"}</summary>
              <div>
                {pdfsDaFila.length > 1 && pdfsDaFila.map((p, k) => <p key={k}>PDF {k + 1}: {metros(p.mm)}, {p.jobs.length} pedido{p.jobs.length === 1 ? "" : "s"}</p>)}
                {[["Montagem regular", queueH + economizado, usoFila.atual.custoNormal], ["Como está na fila", queueH, usoFila.atual.custo, usoFila.atual], ...(aindaDa > 0.05 ? [["Otimizando todos", queueH - aindaDa, usoFila.tudo.custo, usoFila.tudo]] : [])].map(([l, mm, custo, c]) => (
                  <p key={l}>{l}: <b>{metros(mm)}{custoMetro > 0 && ` · ${reais(custo)}`}</b>{c?.mm > 0.05 && <span style={{ color: VERDE }}> −{cm(c.mm)} cm ({pct(c.mm, queueH + economizado)}){custoMetro > 0 && `, ${reais(c.reais)}`}</span>}</p>
                ))}
                <p>{contasFila.etiquetas} etiquetas · {Math.round(aproveitamento(paraGerar.flatMap(j => j.sheets)))}% aproveitado · {contasFila.pe} em pé · {contasFila.red} nome{contasFila.red === 1 ? "" : "s"} com letra reduzida{contasFila.abaixo > 0 && <span style={{ color: AMARELO }}> · {contasFila.abaixo} abaixo do limite, conferir</span>}{comparadas.length < paraGerar.length && " · calculando…"}</p>
              </div>
            </details>}
            <button className="bp" disabled={!paraGerar.length || busy} onClick={() => exportPdfs(pdfsDaFila, `${V.file}-${stamp()}`)}>{busy ? `Gerando…${andamento && ` ${andamento}`}` : pdfsDaFila.length > 1 ? `Gerar ${pdfsDaFila.length} PDFs` : "Gerar PDF"}</button>
            <button className="bs" disabled={!paraGerar.length || busy} title="Arquivo separado, na mesma medida do PDF de impressão. Depois de gerar o PDF, as guias também ficam no Histórico." onClick={() => exportGuiasPartes(pdfsDaFila.map(p => p.jobs.flatMap(j => j.sheets)), stackGap, `${V.file}-${stamp()}`)}>Guias de corte</button>
          </div>}
        </section>

        {tela === "fila" && (pendSel ? detalhePendente(pendSel) : jobAberto || mostraNovo ? <>{meio}{campos}</> : <p className="mc-vazia mc-resto">Nenhum pedido neste filtro.</p>)}
        {tela !== "fila" && <div className="mc-resto ld-partes">
          {tela === "importar" && <Suspense fallback={carregando}>
            <ImportarPedidos fila={queue} emEdicao={emEdicao} opts={comCorteFacil(opts)} feitos={feitos} onImportar={(fila, pedidos, hoje) => { setQueue(fila); setPendentes(p => juntarPendentes(p, pedidos, hoje)); setSelId(null); setNovo(false); setFiltroFila("todos"); }} onFechar={() => setTela("fila")} />
          </Suspense>}
          {tela === "lucro" && <Suspense fallback={carregando}>
            <LucroLapis lotes={lotes} atual={valoresAtuais} setPrecos={setPrecos} setCustoMetro={setCustoMetro} setTaxas={setTaxas} onPreco={(id, v) => alterarItens([id], l => definirPreco(l, id, v))}
              onRecalcular={ids => alterarItens(ids, l => recalcular(l, ids, valoresAtuais))} baixarTexto={baixarTexto} onFechar={() => setTela("fila")} />
          </Suspense>}
          {tela === "historico" && <>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {[["pdf", "PDF gerado"], ["impresso", "Impressos, falta separar"], ["separado", "Separados"]].map(([f, l]) => <button key={f} className="ld-filtro" aria-pressed={filtroHist === f} onClick={() => setFiltroHist(filtroHist === f ? "todos" : f)}>{l} ({contaEstado(f)})</button>)}
            </div>
            <Suspense fallback={carregando}>
              <HistoricoLapis lotes={lotes} fila={queue} pendentes={pendentes} filtro={filtroHist} setFiltro={setFiltroHist} onEstado={mudar} onReimprimir={reimprimir} onBaixar={baixarDeNovo} onGuias={guiasDoLote}
                onDispensar={base => setPendentes(p => p.filter(x => x.base !== base))} baixarTexto={baixarTexto} onFechar={() => setTela("fila")} />
            </Suspense>
          </>}
          {tela === "ajustes" && <>
            <p style={{ fontSize: 13, color: "var(--t2)", maxWidth: "70ch", lineHeight: 1.6 }}>Folha e texto e Camadas valem para os próximos pedidos. Os que já estão na fila não mudam: neles, use Maiúsculas e tamanho, ao lado da folha.</p>
            <div className="ld-ajustes">
              {pencilFolha}
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div style={{ ...caixa, display: "flex", flexDirection: "column", gap: 12, fontSize: 13, color: "var(--t2)" }}>
                  <h3 style={{ fontSize: 15, color: "var(--t1)" }}>PDF e custo</h3>
                  <label style={{ display: "flex", alignItems: "center", gap: 8 }} title="Cada PDF fecha antes de passar desta metragem, sem separar as faixas de um pedido."><span style={{ width: 140 }}>Dividir a cada</span>
                    <input type="number" min={0} max={100} step={1} value={metrosPdf || ""} placeholder="não" onChange={e => mudarMetros(e.target.value)} style={campoAjuste} /> m (0 = um PDF só)</label>
                  <label style={{ display: "flex", alignItems: "center", gap: 8 }}><span style={{ width: 140 }}>Custo do metro</span>
                    <input type="number" min={0} step={0.5} value={custoMetro || ""} placeholder="0" onChange={e => setCustoMetro(Math.max(0, parseFloat(e.target.value) || 0))} style={campoAjuste} /> R$</label>
                </div>
                <div style={{ ...caixa, display: "flex", flexDirection: "column", gap: 8 }}><h3 style={{ fontSize: 15 }}>Camadas</h3>{layerControls}</div>
              </div>
            </div>
          </>}
        </div>}
      </div>
    );
  }

  // ─── Etiquetas Nome: mesma tela dos Lápis (fila | folha | campos). ───
  const enderecoArte = "repeating-conic-gradient(#d6d6d6 0 25%, #f4f4f4 0 50%) 0 0/16px 16px";
  const folhaNome = (s, i) => (
    <div key={i} style={{ background: mode === "art" ? enderecoArte : opts.letter === "white" ? "#3a3d45" : "#fff", borderRadius: 4, boxShadow: "0 1px 6px rgba(0,0,0,.3)" }}
      dangerouslySetInnerHTML={{ __html: sheetToSvg(s, { fill: letterFill(opts), codeFill: "#000", art, guides: true }).replace(/width="[^"]+" height="[^"]+"/, 'width="100%" style="display:block"') }} />
  );
  const nomeDe = o => o.orderCode || "sem código";
  const digitado = editando ? editando.novo : camposAtuais();
  const linhasDe = t => (t || "").split(/\r?\n/).filter(l => l.trim());
  const resumo = (m, t, c, nome, n) => (m === "art" ? `${nome || "Arquivo"} ×${c.qty}` : `${linhasDe(t).slice(0, 3).join(", ")}${n > 3 ? "…" : ""}`);
  const temRascunho = temNovo(digitado), mostraNovo = !editando && (novo || !queue.length);
  const posicao = jobAberto ? queue.indexOf(jobAberto) : -1;
  const vizinho = d => { const alvo = jobAberto && queue[posicao + d]; return alvo ? () => escolher(alvo.id) : null; };
  const ampliar = () => { if (sheets.length) setAmpliada(true); };
  const caixa = { ...card, padding: 16, borderRadius: 12, display: "flex", flexDirection: "column", gap: 8 };
  const aviso2 = t => <p style={{ color: "#fbbf24" }}>{t}</p>;
  const tamanhos = <>
    {num("Nome", "nameSize", "pt", 0.5)}
    {opts.lines === 3 && num("Cima (Times)", "topSize", "pt", 0.5)}
    {opts.lines === 3 && num("Cima → nome", "topGap", "mm", 0.5)}
    {num(opts.lines === 3 ? "Baixo (Times)" : "Função (Times)", "roleSize", "pt", 0.5)}
    {num(opts.lines === 3 ? "Nome → baixo" : "Nome → função", "roleGap", "mm", 0.5)}
    {num("Folga das pernas", "roleClear", "mm", 0.5)}
    {num("Emoji (× texto)", "emojiScale", "×", 0.05)}
    {num("Cópias de cada", "copies", "×")}
    <label><input type="checkbox" checked={opts.roleUpper} onChange={e => up("roleUpper", e.target.checked)} /> Linhas em Times em MAIÚSCULAS</label>
  </>;
  const medidasFolha = <>
    {num("Largura da folha", "sheetW", "mm")}
    {num("Altura máx.", "maxSheetH", "mm (0 = rolo)")}
    {num("Faixa de corte", "centerGap", "mm no meio (0 = sem)")}
    {num("Margem", "margin", "mm", 0.5)}
    {num("Espaço entre", "gap", "mm", 0.5)}
    {num("Código do pedido", "codeSize", "pt", 0.5)}
    <label title="Testa reordenar os nomes e virar alguns em pé, e fica com o encaixe que gasta menos material"><input type="checkbox" checked={opts.optimize !== false} onChange={e => up("optimize", e.target.checked)} /> Otimizar espaço (nomes)</label>
  </>;
  const abre = k => ({ open: !!abertos[k], onToggle: e => { const o = e.currentTarget.open; setAbertos(a => (!!a[k] === o ? a : { ...a, [k]: o })); } });
  const dpi = curArt?.px && cur?.w > 0 ? Math.round(curArt.px[0] / (cur.w / 25.4)) : null;

  const camposNome = <>
    <div className="ld-trio">
      <label>Fonte
        <select value={opts.nameFont} onChange={e => up("nameFont", e.target.value)}>{Object.entries(NAME_FONTS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</select>
      </label>
      <label>Linhas
        <select value={opts.lines} onChange={e => up("lines", +e.target.value)}><option value={2}>2</option><option value={3}>3</option></select>
      </label>
      <label>Cor da letra
        <select value={opts.letter} onChange={e => up("letter", e.target.value)}><option value="black">Preta</option><option value="white">Branca</option><option value="color">Colorida</option></select>
      </label>
    </div>
    {opts.letter === "color" && cmykCampos}
    <label className="ld-texto">{opts.lines === 3 ? "Um por linha: Cima - Nome - Baixo" : "Um por linha: Nome - Função"} (x3 no fim repete)
      <textarea ref={textRef} value={text} onChange={e => setText(e.target.value)} placeholder={opts.lines === 3 ? "Padrinhos - Ana e Caio - Obrigado" : "Ana Paula - Madrinha"} />
    </label>
    <div className="ld-par">
      {opts.lines === 3 && <label>Cima padrão<input value={opts.defaultTop} onChange={e => up("defaultTop", e.target.value)} placeholder="ex.: Padrinhos" /></label>}
      <label>{opts.lines === 3 ? "Baixo padrão" : "Função padrão"}<input value={opts.defaultRole} onChange={e => up("defaultRole", e.target.value)} placeholder="ex.: Madrinha" /></label>
    </div>
    <div className="ld-extras">
      <details className="mc-medidas" {...abre("emojis")}>
        <summary>Emojis</summary>
        <div className="ld-emojis">
          {EMOJI_PALETTE.map(e => <button key={e} title="Inserir no cursor" aria-pressed={lastEmoji === e} onMouseDown={ev => ev.preventDefault()} onClick={() => insertEmoji(e)}>{e}</button>)}
        </div>
        <div><button className="bs" style={small} onClick={() => emojiOnAll(lastEmoji)}>Colocar {lastEmoji} em todos</button></div>
      </details>
      <details className="mc-medidas" {...abre("tamanho")}><summary>Tamanhos</summary><div>{tamanhos}</div></details>
      <details className="mc-medidas" {...abre("folha")}><summary>Folha e camadas</summary><div>{medidasFolha}{layerControls}</div></details>
    </div>
  </>;

  const camposArte = <>
    <div className="ld-arquivo" role="button" tabIndex={0} aria-label={curArt ? "Trocar o arquivo" : "Escolher o arquivo"} onClick={() => fileRef.current?.click()} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileRef.current?.click(); } }} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); onFile(e.dataTransfer.files?.[0]); }}>
      {loadingArt ? "Lendo arquivo…" : curArt
        ? <><img src={curArt.preview} alt="" /><span><b>{curArt.name}</b>{ART_KINDS[curArt.kind]} · original {curArt.w.toFixed(1)} × {curArt.h.toFixed(1)} mm · clique para trocar</span></>
        : <span>Clique ou arraste aqui um <b>PNG, JPG, SVG ou PDF</b></span>}
    </div>
    <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.svg,.pdf,image/png,image/jpeg,image/svg+xml,application/pdf" style={{ display: "none" }}
      onChange={e => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
    {cur && curArt && <>
      <div className="ld-trio" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
        <label>Largura (mm)<input type="number" min={1} step={0.5} value={cur.w} onChange={e => setSize("w", parseFloat(e.target.value) || 0)} /></label>
        <label>Altura (mm)<input type="number" min={1} step={0.5} value={cur.h} onChange={e => setSize("h", parseFloat(e.target.value) || 0)} /></label>
        <label>Quantidade<input type="number" min={1} value={cur.qty} onChange={e => setCur(c => ({ ...c, qty: Math.max(1, parseInt(e.target.value, 10) || 1) }))} /></label>
      </div>
      <label><input type="checkbox" checked={cur.lock} onChange={e => setCur(c => ({ ...c, lock: e.target.checked }))} /> Manter proporção</label>
      <label><input type="checkbox" checked={cur.autoRotate !== false} onChange={e => setCur(c => ({ ...c, autoRotate: e.target.checked }))} /> Girar para economizar material</label>
      {curArt.kind === "svg" && <div>Cor<div className="ld-cores">
        <button className={!cur.color ? "bp" : "bs"} disabled={loadingArt} style={small} onClick={() => setArtColor("")}>Original</button>
        {SVG_COLORS.map(([label, hex]) => <button key={hex} title={label} aria-label={label} aria-pressed={(cur.color || "").toLowerCase() === hex} disabled={loadingArt} onClick={() => setArtColor(hex)} style={{ background: hex }} />)}
        <input type="color" aria-label="Outra cor" title="Outra cor" disabled={loadingArt} value={cur.color || "#000000"} onChange={e => setArtColor(e.target.value.toLowerCase())} />
      </div></div>}
      <div>Branco e verniz<div className="ld-qtd ld-segmento">
        {[["shape", "Contorno"], ["rect", "Retângulo"]].map(([v, l]) => <button key={v} className={cur.mask === v ? "bp" : "bs"} aria-pressed={cur.mask === v} disabled={v === "shape" && !curArt.stencil} onClick={() => setCur(c => ({ ...c, mask: v }))}>{l}</button>)}
      </div></div>
    </>}
    <details className="mc-medidas" {...abre("folha")}><summary>Folha e camadas</summary><div>{medidasFolha}{layerControls}</div></details>
  </>;

  return (
    <div className="ld mc-tela">
      <datalist id="lojas-cabecalho">{STORES.map(l => <option key={l} value={l} />)}</datalist>
      {ampliada && <PreviaAmpliada titulo={nomeDe(opts)} onFechar={() => setAmpliada(null)}>{sheets.map(folhaNome)}</PreviaAmpliada>}
      <section className="mc-fila" aria-label="Fila de impressão">
        <div className="mc-topo">
          <h2>Etiquetas Nome</h2>
          <nav className="ld-abas" aria-label="Partes do Etiquetas Nome">
            {[["fila", "Fila"], ["ajustes", "Ajustes"]].map(([k, l]) => <button key={k} aria-current={tela === k ? "page" : undefined} onClick={() => irPara(k)}>{l}</button>)}
          </nav>
          <div className="mc-dupla"><button className="bs" onClick={() => abrirNovo()}>+ Novo</button></div>
        </div>
        {err && <p role="alert" className="mc-aviso" style={{ color: "#f87171" }}><span>{err}</span><button className="mc-link" onClick={() => setErr("")}>Fechar</button></p>}
        <div role="status">{aviso && <p className="mc-aviso"><span>✓ {aviso.texto}</span>{aviso.volta && <button className="bs" style={small} onClick={() => desfazer(aviso.volta)}>Desfazer</button>}</p>}</div>
        <div className="mc-lista">
          {(temRascunho || (mostraNovo && queue.length > 0)) && <div className={`ld-linha${mostraNovo && tela === "fila" ? " sel" : ""}`}><button className="ld-pedido" onClick={() => abrirNovo()}><span>
            <span className="ld-nomes">{(temRascunho && resumo(digitado.mode, digitado.text, digitado.cur, arts.get(digitado.cur?.fileId)?.name, linhasDe(digitado.text).length)) || "Novo pedido"}</span><span className="ld-sub">Ainda fora da fila</span></span></button></div>}
          {queue.map(job => {
            const sel = jobAberto?.id === job.id;
            return <div key={job.id} className={`ld-linha${sel ? " sel" : ""}`}>
              {job.kind === "art" && <img src={arts.get(job.artId)?.preview} alt="" style={{ width: 28, height: 28, objectFit: "contain", flexShrink: 0 }} />}
              <button className="ld-pedido" aria-current={sel ? "true" : undefined} onClick={() => escolher(job.id)}><span>
                <span className="ld-nomes">{resumo(job.kind === "art" ? "art" : "names", job.text, job, job.name, linhasDe(job.text).length)}</span>
                <span className="ld-sub">{nomeDe(job.opts)}</span>
                <span className="ld-sub">{job.count} {job.kind === "art" ? "cópia" : "etiqueta"}{job.count === 1 ? "" : "s"} · {cm(alturaTotal(queueJobs.find(j => j.id === job.id)?.sheets || []))} cm</span>
              </span></button>
            </div>;
          })}
          {!queue.length && <p className="mc-vazia">A fila está vazia. Preencha os campos ao lado e adicione o pedido.</p>}
        </div>
        {queue.length > 0 && <div className="mc-gerar">
          <div className="mc-total"><span><b>{queue.length} pedido{queue.length === 1 ? "" : "s"}</b> · {cm(folhaOpts.sheetW)} × {cm(queueH)} cm</span>
            <button className="mc-link" onClick={() => { if (confirm("Limpar a fila de impressão?")) { setQueue([]); setAviso(null); } }}>Limpar</button></div>
          <button className="bp" disabled={!paraGerar.length || busy} onClick={() => exportPdfs(pdfsDaFila, `${V.file}-${stamp()}`)}>{busy ? "Gerando…" : "Gerar PDF"}</button>
        </div>}
      </section>

      {tela === "fila" && <>
        <div className="mc-meio ld-meio">
          <Setas chave={jobAberto?.id || "novo"} anterior={vizinho(-1)} proximo={vizinho(1)}>
            <div className="ld-previa" role="button" tabIndex={0} title="Clique para ampliar" aria-label="Ampliar a prévia" onClick={ampliar} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ampliar(); } }}>
              {!fonts && !err ? <p>Carregando fontes…</p> : !sheets.length ? <p>{mode === "art" ? (loadingArt ? "Lendo arquivo…" : "Envie um arquivo para ver as cópias na folha.") : "Digite um nome para ver a folha."}</p> : sheets.map(folhaNome)}
            </div>
          </Setas>
          {sheets.length > 0 && <div className="ld-pe">
            <span><b>{mode === "art" ? `${cur.qty} cópia${cur.qty === 1 ? "" : "s"}${rotatedCount ? ` (${rotatedCount} girada${rotatedCount === 1 ? "" : "s"})` : ""}` : `${entries.length} etiqueta${entries.length === 1 ? "" : "s"}`}</b> · {sheets.map(s => `${cm(s.w)} × ${cm(s.h)} cm`).join(" + ")}</span>
            {mode !== "art" && <button className="bs" style={small} onClick={exportSvg}>Baixar SVG</button>}
            <button className="bs" style={small} disabled={busy} onClick={() => exportPdf([mode === "art" ? { ...curArtJob, sheets } : { sheets, opts }], `${mode === "art" ? "arte" : "etiquetas-nome"}-${opts.orderCode || stamp()}.pdf`)}>PDF só deste</button>
          </div>}
        </div>
        <aside className="ld-campos mc-campos" aria-label={jobAberto ? "Editar pedido" : "Novo pedido"}>
          <div className="mc-cabeca">
            <h3>{jobAberto ? `Pedido ${posicao + 1} de ${queue.length}` : "Novo pedido"}</h3>
            {jobAberto ? <>
              <button className="bs" style={small} disabled={posicao === 0} onClick={() => moveJob(posicao, -1)} aria-label="Subir na fila" title="Subir na fila">↑</button>
              <button className="bs" style={small} disabled={posicao === queue.length - 1} onClick={() => moveJob(posicao, 1)} aria-label="Descer na fila" title="Descer na fila">↓</button>
              <button className="bs" style={small} onClick={() => tirarDaFila(jobAberto)}>Remover</button>
            </> : (temRascunho || queue.length > 0) && <button className="bs" style={small} onClick={descartarNovo}>{temRascunho ? "Descartar" : "Fechar"}</button>}
          </div>
          {!editando && <div className="ld-qtd ld-segmento">{[["names", "Nomes"], ["art", "Arquivo"]].map(([m, l]) => <button key={m} className={mode === m ? "bp" : "bs"} aria-pressed={mode === m} onClick={() => setMode(m)}>{l}</button>)}</div>}
          <div className="ld-par">
            <label>Código do pedido<input id="ld-codigo" value={opts.orderCode} onChange={e => up("orderCode", e.target.value)} placeholder="ex.: 251101ABC123" style={{ fontFamily: "monospace" }} /></label>
            <label>Loja<input value={opts.store || ""} onChange={e => up("store", e.target.value)} list="lojas-cabecalho" placeholder="Loja" /></label>
          </div>
          {mode === "art" ? camposArte : camposNome}
          <div className="mc-avisos">
            {jobAberto && !camposValidos && fonts && !loadingArt && aviso2(mode === "art" ? "Confira o arquivo e a medida. No PDF ainda vale o que estava antes." : "Sem nome. No PDF ainda vale o que estava antes.")}
            {noArt.length > 0 && aviso2(`Sem desenho para: ${noArt.join(" ")} — esse emoji não vai sair.`)}
            {mode === "names" && tooWide && aviso2(opts.optimize !== false ? "Algum nome não cabe na folha nem em pé. Diminua o tamanho da letra." : "Algum nome é mais largo que a folha. Diminua a letra ou ligue Otimizar espaço.")}
            {mode === "art" && cur && curArt && <>
              {curArt.kind === "jpg" && aviso2("JPG não tem transparência: Branco e Verniz saem no retângulo da imagem.")}
              {cur.mask === "shape" && curArt.coverage > 0.97 && aviso2("Este arquivo não tem fundo transparente: o contorno vai sair igual ao retângulo.")}
              {cur.color && aviso2("Cor única: todo preenchimento e traço do SVG sai nessa cor (inclusive fundos e degradês).")}
              {curArt.hasText && aviso2("O SVG tem textos que não foram convertidos em curvas; eles podem sair com outra fonte. Converta em curvas no Corel antes de exportar.")}
              {curArt.pages > 1 && aviso2(`O PDF tem ${curArt.pages} páginas; só a primeira é usada.`)}
              {dpi && dpi < 200 && aviso2(`Resolução baixa para esse tamanho: ${dpi} dpi (o ideal é 300).`)}
              {Math.min(cur.w, cur.h) > opts.sheetW - 2 * opts.margin ? aviso2("A arte não cabe na largura da folha nem girada.")
                : cur.w > opts.sheetW - 2 * opts.margin && cur.autoRotate === false ? aviso2("A arte é mais larga que a folha. Ative o giro ou diminua a medida.") : null}
            </>}
          </div>
          <div className="mc-acao">
            {jobAberto ? camposMudaram && <button className="bs" disabled={loadingArt} onClick={desfazerMudancas}>Desfazer mudanças</button>
              : <button className="bp" disabled={!sheets.length || loadingArt || !camposValidos} onClick={addToQueue}>Adicionar à fila</button>}
          </div>
        </aside>
      </>}
      {tela === "ajustes" && <div className="mc-resto ld-partes">
        <p style={{ fontSize: 13, color: "var(--t2)", maxWidth: "70ch", lineHeight: 1.6 }}>Valem para os próximos pedidos. Os que já estão na fila não mudam: neles, use Tamanhos e Folha e camadas, ao lado da folha.</p>
        <div className="ld-ajustes ld-campos-soltos">
          <div style={caixa}><h3 style={{ fontSize: 15 }}>Texto</h3>{tamanhos}</div>
          <div style={caixa}><h3 style={{ fontSize: 15 }}>Folha</h3>{medidasFolha}</div>
          <div style={caixa}><h3 style={{ fontSize: 15 }}>Camadas</h3>{layerControls}</div>
        </div>
        <button className="bs" style={{ alignSelf: "flex-start", ...small }} onClick={() => setOpts({ ...DEFAULT_OPTS, defaultRole: opts.defaultRole, orderCode: opts.orderCode, store: opts.store, letter: opts.letter, cmyk: opts.cmyk, nameFont: opts.nameFont, lines: opts.lines, defaultTop: opts.defaultTop, whiteSpot: opts.whiteSpot, varnishSpot: opts.varnishSpot })}>Restaurar padrão</button>
      </div>}
    </div>
  );
}
