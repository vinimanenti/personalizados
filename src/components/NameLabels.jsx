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

function layoutJob(text, opts, loaded) {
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
const letterName = o => o.letter === "white" ? "Branca" : o.letter === "color" ? `Cor ${(o.cmyk || []).join("/")}` : "Preta";

// variant "names" = aba Etiquetas Nome (nomes + upload de arte); "dtf" = aba Lápis DTF UV.
export default function NameLabels({ variant = "names" }) {
  const V = VARIANTS[variant];
  const STORE_KEY = V.storeKey, QUEUE_KEY = V.queueKey; // eslint-disable-line no-shadow
  const isDtf = variant === "dtf";
  const [text, setText] = useState(() => readJson(STORE_KEY, {}).text ?? (isDtf ? "" : EXAMPLE));
  const [opts, setOpts] = useState(() => ({ ...DEFAULT_OPTS, ...V.defaults, ...(isDtf ? configSalva(comOrderGap(readJson(STORE_KEY, {}).opts)) : readJson(STORE_KEY, {}).opts) }));
  const [queue, setQueue] = useState(() => readJson(QUEUE_KEY, []));
  const [fonts, setFonts] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [andamento, setAndamento] = useState(""); // "2 de 3" enquanto gera vários PDFs
  // Lápis DTF UV: até 3 nomes, cada um com a sua quantidade.
  const [pencil, setPencil] = useState(() => readJson(STORE_KEY, {}).pencil ?? emptyPencil());
  const [pencilMode, setPencilMode] = useState(() => readJson(STORE_KEY, {}).pencilMode || "rows"); // "rows" (até 3) ou "list"
  const [listText, setListText] = useState(() => readJson(STORE_KEY, {}).listText || "");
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
  // Cor do SVG: "" = cores originais; senão a arte inteira sai nessa cor.
  const setArtColor = async color => {
    if (!cur || color === (cur.color || "")) return;
    const id = cur.fileId;
    setErr(""); setLoadingArt(true);
    try {
      const file = rawArt.current.get(id) || await loadArtFile(id);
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
      if (cur && !queue.some(j => j.artId === cur.fileId)) deleteArtFile(cur.fileId).catch(() => {});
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
  useEffect(() => { try { localStorage.setItem(STORE_KEY, JSON.stringify({ text, opts, mode, pencil, pencilMode, listText, listQty })); } catch { /* sem storage */ } }, [text, opts, mode, pencil, pencilMode, listText, listQty]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const stackGap = (isDtf && opts.orderGap) ?? opts.gap; // distância entre um pedido e outro no PDF único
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
  const montagemMudou = !!montagens[modo] && montagens[modo] !== comparacao.normal;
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
  const [verHistorico, setVerHistorico] = useState(false);
  const [filtroHist, setFiltroHist] = useState("todos");
  const [pendentes, setPendentes] = useState(() => (isDtf ? readJson(PENDENTES_KEY, []) : []));
  // Preço de venda: por SKU ou quantidade (tabela) e, se for diferente, digitado no pedido.
  const [verLucro, setVerLucro] = useState(false);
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
  const abrirHistorico = f => { setFiltroHist(f); setVerHistorico(true); setVerLucro(false); setImportando(false); };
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
  const jaNaFila = isDtf && !!baseDe(opts.orderCode) && queue.some(j => j.kind === "dtf" && baseDe(j.opts.orderCode) === baseDe(opts.orderCode));
  const [importando, setImportando] = useState(false);
  const valoresAtuais = useMemo(() => ({ precos, skus: isDtf ? readJson(SKUS_KEY, {}) : {}, custoMetro, taxas }), [isDtf, precos, custoMetro, taxas, importando, verLucro, queue]); // eslint-disable-line react-hooks/exhaustive-deps
  const precoDaFila = j => (j.reimpressao ? 0 : temPreco(j.preco) ? j.preco : precoDaTabela(j, precos, valoresAtuais.skus));
  // Mudar o preço na fila não pede outro PDF; se ele já foi gerado, o histórico acompanha.
  const mudarPreco = (job, v) => {
    setQueue(q => q.map(j => { if (j.id !== job.id) return j; const { preco, ...o } = j; return v === null ? o : { ...o, preco: v }; })); // eslint-disable-line no-unused-vars
    if (jaGerado(job)) alterarItens([job.pdf.item], l => definirPreco(l, job.pdf.item, v));
  };
  // Pedido da planilha que está aberto para edição: a importação precisa saber que ele ainda existe.
  const emEdicao = useMemo(() => (isDtf && opts.imp ? { id: "edicao", kind: "dtf", opts: { orderCode: opts.imp.base }, imp: { ...opts.imp, manual: true } } : null), [isDtf, opts.imp]);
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
  const usoFila = { atual: consumo(queueH + economizado, queueH, opts.sheetW, custoMetro), tudo: consumo(queueH + economizado, queueH - aindaDa, opts.sheetW, custoMetro) };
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
      // Pedido que veio da planilha e foi editado à mão continua ligado a ela, para não entrar duas vezes.
      const { imp, pdfDe, reimp, preco, ...o } = opts; // eslint-disable-line no-unused-vars
      if (temPreco(preco) && pdfLigado) alterarItens([pdfLigado.item], l => definirPreco(l, pdfLigado.item, preco));
      const historico = { ...(temPreco(preco) ? { preco } : {}), ...(pdfLigado ? { pdf: pdfLigado } : {}), ...(repetidas.length ? { reimpressao: { ...reimp, motivo: reimp.motivo.trim() } } : {}) };
      const daPlanilha = imp && lerCodigo(o.orderCode)?.base === imp.base ? { imp: { base: imp.base, comps: imp.comps, manual: true }, obs: imp.obs, leva: imp.leva } : {};
      const job = { id: Date.now(), kind: "dtf", names: pencilEntries, opts: o, count: pencilCount, ...daPlanilha, ...historico };
      // Volta para junto dos outros itens do mesmo pedido da planilha.
      setQueue(q => { const i = job.imp ? q.findLastIndex(j => j.imp?.base === job.imp.base) : -1; return i < 0 ? [...q, job] : [...q.slice(0, i + 1), job, ...q.slice(i + 1)]; });
      setPencil(emptyPencil()); setListText("");
    } else if (mode === "art") {
      const { opts: o, ...job } = curArtJob;
      setQueue(q => [...q, { ...job, id: Date.now(), opts: o }]);
      setCur(null);
    } else {
      setQueue(q => [...q, { id: Date.now(), text, opts, count: entries.length }]);
      setText("");
    }
    setOpts(p => ({ ...p, orderCode: "", ptNomes: undefined, imp: undefined, pdfDe: undefined, reimp: undefined, preco: undefined, ...(p.antigo && { umaLinha: true, antigo: undefined }) }));
    if (isDtf) setOpts(comCorteFacil); // depois de editar um pedido antigo, o próximo volta às regras novas
  };
  const editJob = job => {
    setOpts({ ...DEFAULT_OPTS, ...V.defaults, ...(isDtf ? pedidoAntigo(job.opts) : job.opts), imp: job.imp ? { ...job.imp, obs: job.obs, leva: job.leva } : undefined, ...(isDtf && { corteFacil: job.opts.corteFacil, iniciais: job.opts.iniciais, pdfDe: job.pdf, reimp: job.reimpressao, preco: job.preco }) });
    if (job.kind === "dtf") {
      // Até 3 nomes diferentes volta para os campos (juntando as metades de cor); mais que isso, como lista.
      const groups = [];
      for (const n of job.names) {
        const g = groups.find(x => x.name === n.name && !x.color2 && x.color !== n.color);
        // Só junta metades de verdade: 200 pretas + 100 brancas continuam em dois campos.
        if (g && g === groups[groups.length - 1] && g.qty - n.qty >= 0 && g.qty - n.qty <= 1) { g.qty += n.qty; g.color2 = n.color || ""; }
        else groups.push({ name: n.name, qty: n.qty, color: n.color || "", color2: "" });
      }
      // Com cor por nome também usa os campos: a lista não guarda a cor de cada um.
      if (groups.length <= 3 || groups.some(g => g.color)) { setPencilMode("rows"); setPencil([...groups.map(g => ({ ...g, custom: !PENCIL_QTYS.includes(g.qty) })), ...emptyPencil()].slice(0, Math.max(3, groups.length))); }
      else { setPencilMode("list"); setListText(job.names.map(n => `${n.name}; ${n.qty}`).join(String.fromCharCode(10))); }
    } else if (job.kind === "art") {
      if (cur && !queue.some(j => j.artId === cur.fileId)) deleteArtFile(cur.fileId).catch(() => {});
      setMode("art");
      setCur({ fileId: job.artId, w: job.w, h: job.h, qty: job.qty, mask: job.mask, lock: true, autoRotate: job.autoRotate !== false, color: job.color || "" });
    } else {
      setMode("names");
      setText(job.text);
    }
    setQueue(q => q.filter(j => j.id !== job.id));
  };
  const removeJob = job => {
    if (job.kind === "art" && cur?.fileId !== job.artId) deleteArtFile(job.artId).catch(() => {});
    setQueue(q => q.filter(j => j.id !== job.id));
  };
  const clearQueue = () => {
    queue.filter(j => j.kind === "art" && j.artId !== cur?.fileId).forEach(j => deleteArtFile(j.artId).catch(() => {}));
    setQueue([]);
  };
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
  const folhaDtf = (s, i, guias = verGuias) => (
    <div key={i} style={{ background: opts.letter === "white" ? "#3a3d45" : pencilEntries.some(e => e.color === "branca") ? "#9aa0aa" : "#fff", borderRadius: 4, boxShadow: "0 1px 6px rgba(0,0,0,.3)" }}
      dangerouslySetInnerHTML={{ __html: sheetToSvg(s, { fill: letterFill(opts), codeFill: "#000", art, guides: true, linhas: guias ? cortesRetos(s).linhas : [] }).replace(/width="[^"]+" height="[^"]+"/, 'width="100%" style="display:block"') }} />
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

  const field = { width: 80, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, textAlign: "center" };
  const warn = t => <p style={{ fontSize: 12, color: "#fbbf24" }}>{t}</p>;
  const dpi = curArt?.px && cur?.w > 0 ? Math.round(curArt.px[0] / (cur.w / 25.4)) : null;
  const artEditor = <>
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <span style={{ width: 120, fontWeight: 600 }}>Código do pedido</span>
        <input value={opts.orderCode} onChange={e => up("orderCode", e.target.value)} placeholder="ex.: 251101ABC123"
          style={{ flex: 1, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, fontFamily: "monospace" }} />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <span style={{ width: 120, fontWeight: 600 }}>Loja</span>
        <input value={opts.store || ""} onChange={e => up("store", e.target.value)} list="lojas-cabecalho" placeholder="ex.: Casa do Condi"
          style={{ flex: 1, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 }} />
      </label>
      <h3 style={{ fontSize: 15 }}>Arquivo</h3>
      <div onClick={() => fileRef.current?.click()} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); onFile(e.dataTransfer.files?.[0]); }}
        style={{ border: "2px dashed var(--brd)", borderRadius: 10, padding: 14, textAlign: "center", cursor: "pointer", fontSize: 13, color: "var(--t2)" }}>
        {loadingArt ? "Lendo arquivo…" : curArt
          ? <div style={{ display: "flex", alignItems: "center", gap: 12, textAlign: "left" }}>
              <img src={curArt.preview} alt="" style={{ width: 64, height: 64, objectFit: "contain", background: "repeating-conic-gradient(#bbb 0 25%, #eee 0 50%) 0 0/12px 12px", borderRadius: 6 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, color: "var(--t1)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{curArt.name}</div>
                <div style={{ fontSize: 11 }}>{ART_KINDS[curArt.kind]} · original {curArt.w.toFixed(1)} × {curArt.h.toFixed(1)} mm · clique para trocar</div>
              </div>
            </div>
          : <>Clique ou arraste aqui um <b>PNG, JPG, SVG ou PDF</b></>}
      </div>
      <input ref={fileRef} type="file" accept=".png,.jpg,.jpeg,.svg,.pdf,image/png,image/jpeg,image/svg+xml,application/pdf" style={{ display: "none" }}
        onChange={e => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
      {cur && curArt && <>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
          <span style={{ width: 60 }}>Medida</span>
          <input type="number" min={1} step={0.5} value={cur.w} onChange={e => setSize("w", parseFloat(e.target.value) || 0)} style={field} />
          ×
          <input type="number" min={1} step={0.5} value={cur.h} onChange={e => setSize("h", parseFloat(e.target.value) || 0)} style={field} />
          mm
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
          <input type="checkbox" checked={cur.lock} onChange={e => setCur(c => ({ ...c, lock: e.target.checked }))} /> Manter proporção
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
          <input type="checkbox" checked={cur.autoRotate !== false} onChange={e => setCur(c => ({ ...c, autoRotate: e.target.checked }))} /> Girar automaticamente para economizar material
        </label>
        {curArt.kind === "svg" && <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--t2)", flexWrap: "wrap" }}>
          <span style={{ width: 60 }}>Cor</span>
          <button className={!cur.color ? "bp" : "bs"} disabled={loadingArt} style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => setArtColor("")}>Original</button>
          {SVG_COLORS.map(([label, hex]) => (
            <button key={hex} title={label} aria-label={label} disabled={loadingArt} onClick={() => setArtColor(hex)}
              style={{ width: 26, height: 26, borderRadius: 6, background: hex, cursor: "pointer", border: (cur.color || "").toLowerCase() === hex ? "2px solid var(--acc, #4361ee)" : "1px solid var(--brd)", outline: (cur.color || "").toLowerCase() === hex ? "2px solid var(--card)" : "none", outlineOffset: -4 }} />
          ))}
          <label title="Outra cor" style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
            <input type="color" disabled={loadingArt} value={cur.color || "#000000"} onChange={e => setArtColor(e.target.value.toLowerCase())}
              style={{ width: 30, height: 26, padding: 0, border: "1px solid var(--brd)", borderRadius: 6, background: "none", cursor: "pointer" }} /> outra
          </label>
        </div>}
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
          <span style={{ width: 60 }}>Quantidade</span>
          <input type="number" min={1} value={cur.qty} onChange={e => setCur(c => ({ ...c, qty: Math.max(1, parseInt(e.target.value, 10) || 1) }))} style={field} />
        </label>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
          <span style={{ width: 60 }}>Branco/Verniz</span>
          {[["shape", "Contorno"], ["rect", "Retângulo"]].map(([v, l]) => (
            <button key={v} className={cur.mask === v ? "bp" : "bs"} disabled={v === "shape" && !curArt.stencil} style={{ flex: 1, padding: "6px 10px", fontSize: 12 }}
              onClick={() => setCur(c => ({ ...c, mask: v }))}>{l}</button>
          ))}
        </div>
        {curArt.kind === "jpg" && warn("JPG não tem transparência: Branco e Verniz saem no retângulo da imagem.")}
        {cur.mask === "shape" && curArt.coverage > 0.97 && warn("Este arquivo não tem fundo transparente — o contorno vai sair igual ao retângulo.")}
        {cur.color && warn("Cor única: todo preenchimento e traço do SVG sai nessa cor (inclusive fundos e degradês).")}
        {curArt.hasText && warn("O SVG tem textos que não foram convertidos em curvas; eles podem sair com outra fonte. Converta em curvas no Corel antes de exportar.")}
        {curArt.pages > 1 && warn(`O PDF tem ${curArt.pages} páginas; só a primeira é usada.`)}
        {dpi && dpi < 200 && warn(`Resolução baixa para esse tamanho: ${dpi} dpi (o ideal é 300).`)}
        {Math.min(cur.w, cur.h) > opts.sheetW - 2 * opts.margin ? warn("A arte não cabe na largura da folha nem girada.")
          : cur.w > opts.sheetW - 2 * opts.margin && cur.autoRotate === false ? warn("A arte é mais larga que a folha — ative o giro automático ou diminua a medida.") : null}
      </>}
    </div>
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Camadas</h3>
      {layerControls}
    </div>
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Folha</h3>
      {num("Largura da folha", "sheetW", "mm")}
      {num("Altura máx.", "maxSheetH", "mm (0 = rolo)")}
      {num("Faixa de corte", "centerGap", "mm no meio (0 = sem)")}
      {num("Margem", "margin", "mm", 0.5)}
      {num("Espaço entre", "gap", "mm", 0.5)}
      {num("Código do pedido", "codeSize", "pt", 0.5)}
    </div>
  </>;

  const colorCard = (
  <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8 }}>
    <h3 style={{ fontSize: 15, marginBottom: 4 }}>Cor da letra</h3>
    <div style={{ display: "flex", gap: 6 }}>
      {[["black", "Preta"], ["white", "Branca"], ["color", "Colorida"]].map(([v, l]) => (
        <button key={v} className={opts.letter === v ? "bp" : "bs"} style={{ flex: 1, padding: "7px 10px", fontSize: 12 }} onClick={() => up("letter", v)}>{l}</button>
      ))}
    </div>
    {opts.letter === "color" && <>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {swatch(letterFill(opts), 30)}
        {["C", "M", "Y", "K"].map((ch, i) => (
          <label key={ch} style={{ display: "flex", alignItems: "center", gap: 3, fontSize: 12, color: "var(--t2)" }}>
            {ch}
            <input type="number" min={0} max={100} value={opts.cmyk[i]}
              onChange={e => up("cmyk", opts.cmyk.map((v, j) => j === i ? Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)) : v))}
              style={{ width: 52, padding: "6px 4px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 12, textAlign: "center" }} />
          </label>
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {COLOR_PRESETS.map(([name, c]) => (
          <button key={name} className="bs" style={{ ...small, display: "flex", alignItems: "center", gap: 6 }} onClick={() => up("cmyk", c)}>
            {swatch(cmykToHex(c.map(v => v / 100)))}{name}
          </button>
        ))}
      </div>
    </>}
    {layerControls}
  </div>
  );

  const pencilEditor = <>
    <div style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <span style={{ width: 120, fontWeight: 600 }}>Código do pedido</span>
        <input value={opts.orderCode} onChange={e => up("orderCode", e.target.value)} placeholder="ex.: 251101ABC123"
          style={{ flex: 1, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, fontFamily: "monospace" }} />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <span style={{ width: 120, fontWeight: 600 }}>Loja</span>
        <input value={opts.store || ""} onChange={e => up("store", e.target.value)} list="lojas-cabecalho" placeholder="ex.: Casa do Condi"
          style={{ flex: 1, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 }} />
      </label>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <span style={{ width: 120, fontWeight: 600 }}>Preço de venda</span>
        <CampoReais rotulo="Preço de venda" valor={opts.preco} dica={(v => (v === null ? "R$" : v.toFixed(2).replace(".", ",")))(precoDaTabela({ names: pencilEntries, imp: opts.imp }, precos, valoresAtuais.skus))} onMudar={v => up("preco", v ?? undefined)} />
        <span style={{ fontSize: 11 }}>{pencilCount > 0 && !temPreco(opts.preco) && precoDaTabela({ names: pencilEntries, imp: opts.imp }, precos, valoresAtuais.skus) !== null ? "da tabela" : ""}</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <h3 style={{ fontSize: 15, flex: 1 }}>Nomes</h3>
        {Object.entries(PENCIL_FONTS).map(([k, f]) => (
          <button key={k} className={opts.nameFont === k ? "bp" : "bs"} style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => setOpts(p => ({ ...p, nameFont: k, maiusculas: undefined, ptNomes: undefined, gap: p.gap === gapDaFonte(p.nameFont) ? gapDaFonte(k) : p.gap }))}>{f.label}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        {[["rows", "Até 3 nomes"], ["list", "Lista (muitos nomes)"]].map(([m, l]) => (
          <button key={m} className={pencilMode === m ? "bp" : "bs"} style={{ flex: 1, padding: "6px 10px", fontSize: 12 }} onClick={() => setPencilMode(m)}>{l}</button>
        ))}
      </div>
      <p style={{ fontSize: 11, color: "var(--t3)" }}>
        {opts.umaLinha
          ? <>Cada nome sai em uma linha; se passar de {opts.maxWidth} mm, a letra diminui só o necessário.</>
          : <>Nome maior que {opts.maxWidth} mm vai para 2 linhas; use <b>-</b> para escolher onde quebrar (ex.: <b>Maria - Clara</b>).</>}
        {pencilMode === "rows" && " Cor \"Padrão\" segue a Cor da letra abaixo."}
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 2 }}>
        {EMOJI_PALETTE.map(e => (
          <button key={e} title="Inserir no cursor" onMouseDown={ev => ev.preventDefault()} onClick={() => insertPencilIcon(e)}
            style={{ fontSize: 17, lineHeight: 1, padding: 4, background: pencilIcon === e ? "var(--inp)" : "none", border: `1px solid ${pencilIcon === e ? "var(--brd)" : "transparent"}`, borderRadius: 6, cursor: "pointer" }}>{e}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button className="bs" style={small} onClick={() => iconOnAll(n => setIcon(n, pencilIcon, "before"))}>{pencilIcon} antes de todos</button>
        <button className="bs" style={small} onClick={() => iconOnAll(n => setIcon(n, pencilIcon, "after"))}>{pencilIcon} depois de todos</button>
        <button className="bs" style={small} onClick={() => iconOnAll(stripIcons)}>Tirar ícones</button>
      </div>
      {pencilMode === "list" ? <>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--t2)", flexWrap: "wrap" }}>
          <span>Quantidade de cada:</span>
          {PENCIL_QTYS.map(q => (
            <button key={q} className={listQty === q ? "bp" : "bs"} style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => setListQty(q)}>{q}</button>
          ))}
          <input type="number" min={1} value={listQty} onChange={e => setListQty(Math.max(1, parseInt(e.target.value, 10) || 1))} style={{ ...field, width: 70 }} title="Personalizado" />
        </div>
        <textarea ref={listRef} onFocus={() => { lastField.current = "list"; }} value={listText} onChange={e => setListText(e.target.value)} rows={12} placeholder={"Ana Clara\nBia; 100\nCaio\nDudu; 150"}
          style={{ width: "100%", padding: 10, background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, fontFamily: "inherit", resize: "vertical" }} />
        <p style={{ fontSize: 11, color: "var(--t3)" }}>
          Um nome por linha. Para mudar a quantidade de um nome, coloque <b>;</b> e o número (ex.: <b>Bia; 100</b>).
          A lista inteira sai na <b>Cor da letra</b> abaixo.
        </p>
        {parsedList.errors.map(e => <p key={e} style={{ fontSize: 12, color: "#fbbf24" }}>{e} — fica com a quantidade de cada.</p>)}
      </> : pencil.map((p, i) => (
        <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6, padding: 10, background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 10 }}>
          <input ref={el => { pencilRefs.current[i] = el; }} onFocus={() => { lastField.current = i; }} value={p.name} onChange={e => upPencil(i, "name", e.target.value)} placeholder={`Nome ${i + 1}`}
            style={{ padding: "7px 9px", background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 14 }} />
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--t2)" }}>
            {PENCIL_QTYS.map(q => (
              <button key={q} className={p.qty === q && !p.custom ? "bp" : "bs"} style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => setPencil(ps => ps.map((x, j) => (j === i ? { ...x, qty: q, custom: false } : x)))}>{q}</button>
            ))}
            <button className={p.custom ? "bp" : "bs"} style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => upPencil(i, "custom", true)}>Personalizado</button>
            {p.custom && <input type="number" min={1} value={p.qty} onChange={e => upPencil(i, "qty", Math.max(1, parseInt(e.target.value, 10) || 1))} style={{ ...field, width: 70 }} />}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--t2)", flexWrap: "wrap" }}>
            {[["color", "Cor"], ["color2", "Metade em"]].map(([k, l]) => (
              <label key={k} style={{ display: "flex", alignItems: "center", gap: 5 }}>
                {l}
                {swatch(p[k] ? (pencilInk(p[k]).letter === "white" ? "#fff" : cmykToHex(letterCmyk(pencilInk(p[k])))) : k === "color" ? letterFill(opts) : "transparent")}
                <select value={p[k] || ""} onChange={e => upPencil(i, k, e.target.value)}
                  style={{ padding: "5px 6px", background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 12 }}>
                  <option value="">{k === "color" ? "Padrão" : "—"}</option>
                  {PENCIL_COLORS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              </label>
            ))}
            {p.color2 && p.qty > 0 && <span style={{ fontSize: 11, color: "var(--t3)" }}>{Math.ceil(p.qty / 2)} + {Math.floor(p.qty / 2)}</span>}
          </div>
        </div>
      ))}
    </div>
    {colorCard}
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
      {opts.nameFont === "cookie" && <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <input type="checkbox" checked={!!opts.iniciais && !opts.maiusculas} disabled={!!opts.maiusculas} onChange={e => up("iniciais", e.target.checked)} /> Só a primeira letra maiúscula (MARIA → Maria)
      </label>}
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <input type="checkbox" checked={opts.maiusculas ?? !!PENCIL_FONTS[opts.nameFont]?.upper} onChange={e => up("maiusculas", e.target.checked)} /> Escrever tudo em MAIÚSCULAS
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
        <input type="checkbox" checked={opts.autoRotate !== false} onChange={e => up("autoRotate", e.target.checked)} /> Girar nomes (em pé) para economizar material
      </label>
      {num("Código do pedido", "codeSize", "pt", 0.5)}
      {num("Emoji (× texto)", "emojiScale", "×", 0.05)}
      <button className="bs" style={{ marginTop: 6, ...small }} onClick={() => setOpts({ ...DEFAULT_OPTS, ...V.defaults, orderCode: opts.orderCode, imp: opts.imp, pdfDe: opts.pdfDe, reimp: opts.reimp, preco: opts.preco, store: opts.store, nameFont: opts.nameFont, gap: GAP_PADRAO, rotaSobra: opts.rotaSobra, alinhar: opts.alinhar, maiusculas: opts.maiusculas, letter: opts.letter, cmyk: opts.cmyk, whiteSpot: opts.whiteSpot, varnishSpot: opts.varnishSpot })}>Restaurar padrão</button>
    </div>
  </>;


  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20, animation: "fadeIn .3s" }}>
      <datalist id="lojas-cabecalho">{STORES.map(l => <option key={l} value={l} />)}</datalist>
      {!isDtf && <div style={{ display: "flex", gap: 6 }}>
        {[["names", "Etiquetas de nome"], ["art", "Arquivo (upload)"]].map(([m, l]) => (
          <button key={m} className={mode === m ? "bp" : "bs"} style={{ padding: "8px 16px", fontSize: 13 }} onClick={() => setMode(m)}>{l}</button>
        ))}
      </div>}
      {isDtf && (importando
        ? <Suspense fallback={<p style={{ fontSize: 13, color: "var(--t2)" }}>Carregando…</p>}>
            <ImportarPedidos fila={queue} emEdicao={emEdicao} opts={comCorteFacil(opts)} feitos={feitos} onImportar={(fila, pedidos, hoje) => { setQueue(fila); setPendentes(p => juntarPendentes(p, pedidos, hoje)); }} onFechar={() => setImportando(false)} />
          </Suspense>
        : <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button className="bs" onClick={() => { setImportando(true); setVerHistorico(false); setVerLucro(false); }}>Importar pedidos da planilha</button>
            <button className="bs" aria-expanded={verHistorico} onClick={() => (verHistorico ? setVerHistorico(false) : abrirHistorico("todos"))}>Histórico de PDFs</button>
            <button className="bs" aria-expanded={verLucro} onClick={() => { setVerLucro(v => !v); setVerHistorico(false); }}>Lucro</button>
            <span style={{ flex: 1 }} />
            {[["Aguardando nome", pendentes.filter(p => p.estado === "nome").length, "todos"], ["Revisão", pendentes.filter(p => p.estado === "revisao").length, "todos"], ["Prontos para gerar", paraGerar.length],
              ["PDF gerado", contaEstado("pdf"), "pdf"], ["Impressos, falta separar", contaEstado("impresso"), "impresso"], ["Separados", contaEstado("separado"), "separado"]].map(([l, n, f]) => (
              f ? <button key={l} className="bs" style={{ padding: "5px 9px", fontSize: 12 }} onClick={() => abrirHistorico(f)}>{l}: <b>{n}</b></button> : <span key={l} style={{ fontSize: 12, color: "var(--t2)" }}>{l}: <b style={{ color: "var(--t1)" }}>{n}</b></span>
            ))}
          </div>)}
      {isDtf && verLucro && !importando && <Suspense fallback={<p style={{ fontSize: 13, color: "var(--t2)" }}>Carregando…</p>}>
        <LucroLapis lotes={lotes} atual={valoresAtuais} setPrecos={setPrecos} setCustoMetro={setCustoMetro} setTaxas={setTaxas} onPreco={(id, v) => alterarItens([id], l => definirPreco(l, id, v))}
          onRecalcular={ids => alterarItens(ids, l => recalcular(l, ids, valoresAtuais))} baixarTexto={(t, nome) => download(new Blob([t], { type: "text/plain;charset=utf-8" }), nome)} onFechar={() => setVerLucro(false)} />
      </Suspense>}
      {isDtf && verHistorico && !importando && <Suspense fallback={<p style={{ fontSize: 13, color: "var(--t2)" }}>Carregando…</p>}>
        <HistoricoLapis lotes={lotes} fila={queue} pendentes={pendentes} filtro={filtroHist} setFiltro={setFiltroHist} onEstado={mudar} onReimprimir={reimprimir} onBaixar={baixarDeNovo} onGuias={guiasDoLote}
          onDispensar={base => setPendentes(p => p.filter(x => x.base !== base))} baixarTexto={(t, nome) => download(new Blob([t], { type: "text/plain;charset=utf-8" }), nome)} onFechar={() => setVerHistorico(false)} />
      </Suspense>}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(300px, 380px) 1fr", gap: 20 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {mode === "art" ? artEditor : isDtf ? pencilEditor : <>
          <div style={card}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)", marginBottom: 14 }}>
              <span style={{ width: 120, fontWeight: 600 }}>Código do pedido</span>
              <input value={opts.orderCode} onChange={e => up("orderCode", e.target.value)} placeholder="ex.: 251101ABC123"
                style={{ flex: 1, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, fontFamily: "monospace" }} />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)", marginBottom: 14 }}>
              <span style={{ width: 120, fontWeight: 600 }}>Loja</span>
              <input value={opts.store || ""} onChange={e => up("store", e.target.value)} list="lojas-cabecalho" placeholder="ex.: Casa do Condi"
                style={{ flex: 1, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 }} />
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <h3 style={{ fontSize: 15, flex: 1 }}>Nomes</h3>
              {[[2, "2 linhas"], [3, "3 linhas"]].map(([n, l]) => (
                <button key={n} className={opts.lines === n ? "bp" : "bs"} style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => up("lines", n)}>{l}</button>
              ))}
            </div>
            <p style={{ fontSize: 11, color: "var(--t3)", marginBottom: 10 }}>
              {opts.lines === 3
                ? <>Um por linha: <b>Cima - Nome - Baixo</b> (Times / {NAME_FONTS[opts.nameFont]?.label} / Times). Com só <b>Nome - Baixo</b> ou só o <b>Nome</b>, o resto vem dos padrões abaixo.</>
                : <>Um por linha: <b>Nome - Função</b>.</>} Use <b>x3</b> no fim para repetir.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 2, marginBottom: 6 }}>
              {EMOJI_PALETTE.map(e => (
                <button key={e} title="Inserir no cursor" onClick={() => insertEmoji(e)}
                  style={{ fontSize: 17, lineHeight: 1, padding: 4, background: lastEmoji === e ? "var(--inp)" : "none", border: `1px solid ${lastEmoji === e ? "var(--brd)" : "transparent"}`, borderRadius: 6, cursor: "pointer" }}>{e}</button>
              ))}
            </div>
            <button className="bs" style={{ padding: "5px 9px", fontSize: 12, marginBottom: 8 }} onClick={() => emojiOnAll(lastEmoji)}>Colocar {lastEmoji} em todos os nomes</button>
            <textarea ref={textRef} value={text} onChange={e => setText(e.target.value)} rows={12}
              style={{ width: "100%", padding: 10, background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13, fontFamily: "inherit", resize: "vertical" }} />
            {opts.lines === 3 && (
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)", marginTop: 10 }}>
                <span style={{ width: 120 }}>Cima padrão</span>
                <input value={opts.defaultTop} onChange={e => up("defaultTop", e.target.value)} placeholder="ex.: Padrinhos"
                  style={{ flex: 1, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 }} />
              </label>
            )}
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)", marginTop: 10 }}>
              <span style={{ width: 120 }}>{opts.lines === 3 ? "Baixo padrão" : "Função padrão"}</span>
              <input value={opts.defaultRole} onChange={e => up("defaultRole", e.target.value)} placeholder="ex.: Madrinha"
                style={{ flex: 1, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 }} />
            </label>
          </div>

          {colorCard}

          <div style={{ ...card, display: "flex", flexDirection: "column", gap: 8 }}>
            <h3 style={{ fontSize: 15, marginBottom: 4 }}>Folha e texto</h3>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
              <span style={{ width: 120 }}>Fonte do nome</span>
              <div style={{ display: "flex", gap: 6, flex: 1 }}>
                {Object.entries(NAME_FONTS).map(([k, f]) => (
                  <button key={k} className={opts.nameFont === k ? "bp" : "bs"} style={{ flex: 1, padding: "6px 10px", fontSize: 12 }} onClick={() => up("nameFont", k)}>{f.label}</button>
                ))}
              </div>
            </label>
            {num("Largura da folha", "sheetW", "mm")}
            {num("Altura máx.", "maxSheetH", "mm (0 = rolo)")}
      {num("Faixa de corte", "centerGap", "mm no meio (0 = sem)")}
            {num("Margem", "margin", "mm", 0.5)}
            {num("Espaço entre", "gap", "mm", 0.5)}
            {num("Nome", "nameSize", "pt", 0.5)}
            {opts.lines === 3 && num("Cima (Times)", "topSize", "pt", 0.5)}
            {opts.lines === 3 && num("Cima → nome", "topGap", "mm", 0.5)}
            {num(opts.lines === 3 ? "Baixo (Times)" : "Função (Times)", "roleSize", "pt", 0.5)}
            {num(opts.lines === 3 ? "Nome → baixo" : "Nome → função", "roleGap", "mm", 0.5)}
            {num("Folga das pernas", "roleClear", "mm", 0.5)}
            {num("Cópias de cada", "copies", "×")}
            {num("Código do pedido", "codeSize", "pt", 0.5)}
            {num("Emoji (× texto)", "emojiScale", "×", 0.05)}
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }} title="Testa reordenar os nomes e virar alguns em pé, e fica com o encaixe que gasta menos material">
              <input type="checkbox" checked={opts.optimize !== false} onChange={e => up("optimize", e.target.checked)} /> Otimizar espaço (reordena e vira nomes em pé se economizar)
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--t2)" }}>
              <input type="checkbox" checked={opts.roleUpper} onChange={e => up("roleUpper", e.target.checked)} /> Linhas em Times em MAIÚSCULAS
            </label>
            <button className="bs" style={{ marginTop: 6, ...small }} onClick={() => setOpts({ ...DEFAULT_OPTS, defaultRole: opts.defaultRole, orderCode: opts.orderCode, store: opts.store, letter: opts.letter, cmyk: opts.cmyk, nameFont: opts.nameFont, lines: opts.lines, defaultTop: opts.defaultTop, whiteSpot: opts.whiteSpot, varnishSpot: opts.varnishSpot })}>Restaurar padrão</button>
          </div>
          </>}
        </div>

        <div style={{ ...card, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
            <h3 style={{ fontSize: 15, flex: 1 }}>
              {mode === "art" ? `${cur && curArt ? cur.qty : 0} cópia${cur?.qty === 1 ? "" : "s"}${rotatedCount ? ` (${rotatedCount} girada${rotatedCount === 1 ? "" : "s"})` : ""}` : isDtf ? `${pencilCount} etiqueta${pencilCount === 1 ? "" : "s"}${rotatedCount ? ` (${rotatedCount} em pé)` : ""}` : `${entries.length} etiqueta${entries.length === 1 ? "" : "s"}`}
              {sheets.length > 0 && <span style={{ fontSize: 12, color: "var(--t2)", fontWeight: 400 }}> · {sheets.map(s => `${(s.w / 10).toFixed(1)} × ${(s.h / 10).toFixed(1)} cm`).join(" + ")}</span>}
            </h3>
            {mode !== "art" && <button className="bs" disabled={!sheets.length} onClick={exportSvg}>Baixar SVG</button>}
            <button className="bs" disabled={!sheets.length || busy || semMotivo} onClick={() => exportPdf([mode === "art" ? { ...curArtJob, sheets } : isDtf ? { kind: "dtf", names: pencilEntries, count: pencilCount, sheets, opts, pdf: pdfLigado, preco: opts.preco, imp: opts.imp, obs: opts.imp?.obs, leva: opts.imp?.leva, ...(repetidas.length ? { reimpressao: opts.reimp } : {}) } : { sheets, opts }], `${mode === "art" ? "arte" : isDtf ? "lapis-dtf-uv" : "etiquetas-nome"}-${opts.orderCode || stamp()}.pdf`, isDtf)}>Baixar PDF</button>
            <button className="bp" disabled={!sheets.length || semMotivo} onClick={addToQueue}>+ Adicionar à fila</button>
          </div>
          {err && <p style={{ color: "#f87171", fontSize: 13, marginBottom: 10 }}>{err}</p>}
          {repetidas.length > 0 && <div role="status" style={{ marginBottom: 12, padding: "10px 12px", border: "1px solid #fbbf24", borderRadius: 10, fontSize: 13 }}>
            <b style={{ color: "#fbbf24" }}>Este pedido já foi impresso em {impressoEm(repetidas[0]).slice(0, 10).split("-").reverse().join("/")}</b>: {repetidas[0].nomes.map(n => `${n.name} ×${n.qty}`).join(", ")}
            <input aria-label="Motivo da reimpressão" value={opts.reimp?.motivo || ""} onChange={e => up("reimp", { ...opts.reimp, motivo: e.target.value })} placeholder="Para imprimir de novo, escreva o motivo"
              style={{ display: "block", width: "100%", marginTop: 8, padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 }} />
          </div>}
          {jaNaFila && pencilEntries.length > 0 && <p style={{ color: "#fbbf24", fontSize: 13, marginBottom: 10 }}>Já há uma faixa com este código na fila.</p>}
          {noArt.length > 0 && <p style={{ color: "#fbbf24", fontSize: 13, marginBottom: 10 }}>Sem desenho para: {noArt.join(" ")} — esse emoji não vai sair.</p>}
          {mode === "art" && !curArt && !loadingArt && <p style={{ color: "var(--t2)", fontSize: 13 }}>Envie um arquivo para ver as cópias na folha.</p>}
          {mode === "names" && tooWide && <p style={{ color: "#fbbf24", fontSize: 13, marginBottom: 10 }}>{opts.optimize !== false ? "Algum nome não cabe na folha nem em pé — diminua o tamanho da fonte." : "Algum nome é mais largo que a folha — diminua o tamanho da fonte ou ligue Otimizar espaço."}</p>}
          {!fonts && !err && <p style={{ color: "var(--t2)", fontSize: 13 }}>Carregando fontes…</p>}
          {comparacao && <div style={{ marginBottom: 12, padding: "10px 12px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 10, fontSize: 13 }}>
            <div role="group" aria-label="Montagem" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8 }}>
              {MONTAGENS.map(([m, l, dica]) => {
                const ss = montagens[m], h = ss ? alturaTotal(ss) : 0, dif = ss ? alturaTotal(comparacao.normal) - h : 0;
                return (
                  <button key={m} aria-pressed={modo === m} disabled={!ss} title={dica} className={modo === m ? "bp" : "bs"} style={{ padding: "8px 12px", fontSize: 12, textAlign: "left", lineHeight: 1.5 }} onClick={() => setOpts(p => comModo(p, m))}>
                    <b>{l}</b><br />
                    {ss ? <><span style={{ fontSize: 15, fontWeight: 600 }}>{cm(h)} cm{custoMetro > 0 && ` · ${reais((h / 1000) * custoMetro)}`}</span><br />
                      {m === "regular" ? "base da comparação" : Math.abs(dif) < 0.05 ? "igual à regular" : `${dif > 0 ? "−" : "+"}${cm(Math.abs(dif))} cm (${pct(Math.abs(dif), alturaTotal(comparacao.normal))})`}</> : "não cabe em meia folha"}
                  </button>
                );
              })}
            </div>
            <p style={{ fontSize: 12, color: "var(--t2)", marginTop: 8 }}>
              {MONTAGENS.find(([m]) => m === modo)[2]}{modo === "otimizada" && comparacao.motivo && ` ${comparacao.motivo}`}{!custoMetro && " Informe o custo do metro na fila para ver em reais."}
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 8, fontSize: 12, color: "var(--t2)" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6 }}><input type="checkbox" checked={verGuias} onChange={e => setVerGuias(e.target.checked)} /> Ver guias de corte na prévia</label>
              <button className="bs" style={small} disabled={busy} onClick={() => exportGuias(sheets, stackGap, opts.orderCode || stamp())}>Baixar guias (PDF separado)</button>
              <details>
                <summary style={{ cursor: "pointer" }}>Teste de picote ou pré-corte</summary>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  <label>Corta <input type="number" aria-label="Trecho cortado do picote (mm)" min={0.2} step={0.1} value={picote.corte} onChange={e => setPicote(p => ({ ...p, corte: Math.max(0.2, parseFloat(e.target.value) || 0.2) }))} style={{ ...field, width: 60 }} /> mm</label>
                  <label>pula <input type="number" aria-label="Ponte do picote (mm)" min={0.2} step={0.1} value={picote.ponte} onChange={e => setPicote(p => ({ ...p, ponte: Math.max(0.2, parseFloat(e.target.value) || 0.2) }))} style={{ ...field, width: 60 }} /> mm</label>
                  <button className="bs" style={small} disabled={busy} onClick={() => exportGuias(sheets, stackGap, opts.orderCode || stamp(), "picote")}>Baixar picote</button>
                  <button className="bs" style={small} disabled={busy} onClick={() => exportGuias(sheets, stackGap, opts.orderCode || stamp(), "precorte")}>Baixar pré-corte</button>
                  <span>Só para testar no material. Nunca entra no PDF de impressão.</span>
                </div>
              </details>
            </div>
          </div>}
          {caixaAjustada.length > 0 && <p style={{ fontSize: 12, color: "var(--t2)", marginBottom: 12 }}>Maiúsculas ajustadas: {caixaAjustada.slice(0, 6).map(([a, b]) => `${a} → ${b}`).join("; ")}{caixaAjustada.length > 6 && ` e mais ${caixaAjustada.length - 6}`}. Para sair como digitado, desligue em Folha e texto.</p>}
          {revisar.length > 0 && <div role="status" style={{ marginBottom: 12, padding: "10px 12px", border: "1px solid #fbbf24", borderRadius: 10, fontSize: 13 }}>
            <b style={{ color: "#fbbf24" }}>Revisar {revisar.length === 1 ? "1 nome" : `${revisar.length} nomes`}: letra abaixo de {ptBr(opts.avisoPt ?? AVISO_PT)} pt</b>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {revisar.map(r => <li key={r.nome}>{r.nome}: {ptBr(r.pt)} pt{r.naoCabe && ` — nem no menor tamanho cabe em ${opts.maxWidth} mm`}</li>)}
            </ul>
          </div>}
          {reduzidos.length > revisar.length && <p style={{ fontSize: 12, color: "var(--t2)", marginBottom: 12 }}>
            Letra reduzida: {reduzidos.filter(r => !r.revisar).map(r => `${r.nome} (${ptBr(r.pt)} pt)`).join(", ")}
          </p>}
          {temReducaoAceita && <p style={{ fontSize: 12, color: "var(--t2)", marginBottom: 12 }}>Este pedido usa letra reduzida para economizar. <button className="bs" style={small} onClick={() => up("ptNomes", undefined)}>Voltar ao tamanho normal</button></p>}
          {comparacao && montagemMudou && <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, maxHeight: "75vh", overflow: "auto" }}>
            {[["Regular", comparacao.normal], [`${MONTAGENS.find(([m]) => m === modo)[1]} (vai para o PDF)`, montagens[modo]]].map(([titulo, ss]) => (
              <div key={titulo} style={{ minWidth: 0 }}>
                <p style={{ fontSize: 13, fontWeight: 600 }}>{titulo}</p>
                <p style={{ fontSize: 12, color: "var(--t2)", marginBottom: 8 }}>{cm(alturaTotal(ss))} cm · {ss.reduce((n, s) => n + s.placed.length, 0)} etiquetas · {contarGirados(ss)} em pé · {Math.round(aproveitamento(ss))}% aproveitado</p>
                {ss.map((s, i) => folhaDtf(s, i, verGuias && ss !== comparacao.normal))}
              </div>
            ))}
          </div>}
          {!(comparacao && montagemMudou) && <div style={{ display: "flex", flexDirection: "column", gap: 16, maxHeight: "75vh", overflow: "auto" }}>
            {sheets.map((s, i) => isDtf ? folhaDtf(s, i) : (
              <div key={i} style={{ background: mode === "art" ? "repeating-conic-gradient(#d6d6d6 0 25%, #f4f4f4 0 50%) 0 0/16px 16px" : opts.letter === "white" ? "#3a3d45" : "#fff", borderRadius: 4, boxShadow: "0 1px 6px rgba(0,0,0,.3)" }}
                dangerouslySetInnerHTML={{ __html: sheetToSvg(s, { fill: letterFill(opts), codeFill: "#000", art, guides: true }).replace(/width="[^"]+" height="[^"]+"/, 'width="100%" style="display:block"') }} />
            ))}
          </div>}
        </div>
      </div>

      <div style={card}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: queue.length ? 14 : 0 }}>
          <h3 style={{ fontSize: 15, flex: 1 }}>
            Fila de impressão ({queue.length})
            {queueH > 0 && <span style={{ fontSize: 12, color: "var(--t2)", fontWeight: 400 }}> · {pdfsDaFila.length > 1 ? `${pdfsDaFila.length} PDFs, no total` : "PDF único com"} {(opts.sheetW / 10).toFixed(1)} × {(queueH / 10).toFixed(1)} cm{economizado > 0 && ` (na montagem regular: ${cm(queueH + economizado)} cm; economia de ${cm(economizado)} cm)`}</span>}
          </h3>
          {queue.length > 0 && <button className="bs" onClick={() => { if (confirm("Limpar a fila de impressão?")) clearQueue(); }}>Limpar fila</button>}
          {isDtf && <button className="bs" disabled={!paraGerar.length || busy} title="Arquivo separado, na mesma medida do PDF de impressão. Depois de gerar o PDF, as guias também ficam no Histórico." onClick={() => exportGuiasPartes(pdfsDaFila.map(p => p.jobs.flatMap(j => j.sheets)), stackGap, `${V.file}-${stamp()}`)}>Guias de corte</button>}
          <button className="bp" disabled={!paraGerar.length || busy} onClick={() => exportPdfs(pdfsDaFila, `${V.file}-${stamp()}`)}>{busy ? `Gerando…${andamento && ` ${andamento}`}` : pdfsDaFila.length > 1 ? `Gerar ${pdfsDaFila.length} PDFs (${paraGerar.length} pedidos)` : isDtf && paraGerar.length < queue.length ? `Gerar PDF único (${paraGerar.length})` : "Gerar PDF único"}</button>
        </div>
        {isDtf && queue.length > 0 && !paraGerar.length && fonts && <p style={{ fontSize: 13, color: "var(--t2)", marginBottom: 10 }}>Todos já estão num PDF gerado. Depois de imprimir, marque no Histórico e eles saem da fila.</p>}
        {contasFila && paraGerar.length > 0 && <div style={{ marginBottom: 12, padding: "10px 12px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 10, fontSize: 12, color: "var(--t2)" }}>
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "flex-end" }}>
            {[["Montagem regular", queueH + economizado, usoFila.atual.custoNormal], ["Como está na fila", queueH, usoFila.atual.custo, usoFila.atual], ...(aindaDa > 0.05 ? [["Otimizando todos", queueH - aindaDa, usoFila.tudo.custo, usoFila.tudo]] : [])].map(([l, mm, custo, c]) => (
              <div key={l}>{l}<br /><b style={{ fontSize: 15, color: "var(--t1)" }}>{(mm / 1000).toFixed(2).replace(".", ",")} m{custoMetro > 0 && ` · ${reais(custo)}`}</b>
                {c?.mm > 0.05 && <><br /><span style={{ color: "#4ade80" }}>−{cm(c.mm)} cm ({pct(c.mm, queueH + economizado)}), {c.m2.toFixed(3).replace(".", ",")} m²{custoMetro > 0 && `, ${reais(c.reais)}`}</span></>}
              </div>
            ))}
            <label style={{ marginLeft: "auto" }} title="Cada PDF fecha antes de passar desta metragem, sem separar as faixas de um pedido. 0 = um PDF só.">Dividir a cada (m)<br />
              <input type="number" min={0} max={100} step={1} value={metrosPdf || ""} placeholder="não dividir" onChange={e => mudarMetros(e.target.value)} style={{ width: 90, padding: "6px 8px", background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 }} /></label>
            <label>Custo do metro (R$)<br />
              <input type="number" min={0} step={0.5} value={custoMetro || ""} placeholder="0" onChange={e => setCustoMetro(Math.max(0, parseFloat(e.target.value) || 0))} style={{ width: 90, padding: "6px 8px", background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 }} /></label>
          </div>
          {pdfsDaFila.length > 1 && <p style={{ marginTop: 8, color: "var(--t1)" }}>{pdfsDaFila.map((p, k) => `PDF ${k + 1}: ${(p.mm / 1000).toFixed(2).replace(".", ",")} m, ${p.jobs.length} pedido${p.jobs.length === 1 ? "" : "s"}`).join(" · ")}</p>}
          <p style={{ marginTop: 8 }}>{contasFila.etiquetas} etiquetas · {Math.round(aproveitamento(paraGerar.flatMap(j => j.sheets)))}% aproveitado · {contasFila.pe} em pé · {contasFila.red} nome{contasFila.red === 1 ? "" : "s"} com letra reduzida{contasFila.abaixo > 0 && <span style={{ color: "#fbbf24" }}> · {contasFila.abaixo} abaixo do limite, conferir</span>}</p>
        </div>}
        {!queue.length && <p style={{ fontSize: 13, color: "var(--t3)", marginTop: 8 }}>Monte um pedido ou envie um arquivo acima e clique em "Adicionar à fila". No fim, "Gerar PDF único" junta todos, um embaixo do outro.</p>}
        {isDtf && queue.length > 0 && <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10, fontSize: 12, color: "var(--t2)" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={naFila.length === queue.length} onChange={e => setMarcados(new Set(e.target.checked ? queue.map(j => j.id) : []))} /> Selecionar todos
          </label>
          {MONTAGENS.map(([m, l]) => <button key={m} className="bs" style={small} disabled={!naFila.length} onClick={() => usarMontagem(marcados, m)}>{l} ({naFila.length})</button>)}
          {semCorteFacil.length > 0 && <button className="bs" style={small} title="Pedidos que já estavam na fila antes da regra de 2 mm. Só o espaço muda." onClick={atualizarEspaco}>Usar 2 mm nos pedidos antigos ({semCorteFacil.length})</button>}
          {aindaDa > 0.05 && <span>O giro na sobra ainda economizaria {cm(aindaDa)} cm{comparadas.length < paraGerar.length ? " (calculando…)" : ""}</span>}
        </div>}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {queue.map((job, i) => {
            const comp = comparacaoDa(job);
            const h = queueJobs[i]?.sheets.reduce((t, s) => t + s.h, 0) || 0;
            return (
              <div key={job.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 10 }}>
                {isDtf && <input type="checkbox" aria-label={`Selecionar ${job.opts.orderCode || "pedido sem código"}`} checked={marcados.has(job.id)} onChange={e => marcar(job.id, e.target.checked)} />}
                <span style={{ width: 22, fontSize: 12, color: "var(--t3)" }}>{i + 1}.</span>
                {job.kind === "art"
                  ? <img src={arts.get(job.artId)?.preview} alt="" style={{ width: 18, height: 18, objectFit: "contain", flexShrink: 0 }} />
                  : swatch(letterFill(job.opts), 18)}
                <span style={{ fontFamily: "monospace", fontSize: 13, minWidth: 140 }}>{job.opts.orderCode || "sem código"}</span>
                <span style={{ fontSize: 12, color: "var(--t2)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {job.kind === "art"
                    ? <>{job.qty} cópia{job.qty === 1 ? "" : "s"} · {job.name} · {job.w} × {job.h} mm · branco/verniz: {job.mask === "shape" ? "contorno" : "retângulo"} · {(h / 10).toFixed(1)} cm</>
                    : job.kind === "dtf"
                    ? <>{job.count} etiquetas · {PENCIL_FONTS[job.opts.nameFont]?.label || "Cookie"} · letra {letterName(job.opts)} · {(h / 10).toFixed(1)} cm · {job.names.map(n => `${n.name} ×${n.qty}${n.color ? ` (${PENCIL_COLORS.find(c => c.key === n.color)?.label})` : ""}`).join(", ")}</>
                    : <>{job.count} etiqueta{job.count === 1 ? "" : "s"} · {NAME_FONTS[job.opts.nameFont]?.label || "Great Vibes"} · letra {letterName(job.opts)} · {(h / 10).toFixed(1)} cm · {job.text.split(/\r?\n/).filter(Boolean).slice(0, 3).join(", ")}{job.text.split(/\r?\n/).filter(Boolean).length > 3 ? "…" : ""}</>}
                </span>
                {(job.leva || job.obs) && <span style={{ fontSize: 11, color: job.leva ? "#fbbf24" : "var(--t2)", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={[job.leva && `Leva junto: ${job.leva}`, job.obs && `Obs.: ${job.obs}`].filter(Boolean).join(" · ")}>{job.leva ? `Leva junto: ${job.leva}` : `Obs.: ${job.obs}`}</span>}
                {job.kind === "dtf" && fonts && (n => n > 0 && <span style={{ fontSize: 11, color: "#fbbf24", whiteSpace: "nowrap" }} title={pencilJob(job.names, job.opts, fonts).reduzidos.filter(r => r.revisar).map(r => `${r.nome}: ${ptBr(r.pt)} pt`).join(", ")}>Revisar letra ({n})</span>)(pencilJob(job.names, job.opts, fonts).reduzidos.filter(r => r.revisar).length)}
                {job.reimpressao && <span style={{ fontSize: 11, color: "#fbbf24", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={job.reimpressao.motivo}>Reimpressão: {job.reimpressao.motivo}</span>}
                {pdfDoPedido.has(job.id) && <span style={{ fontSize: 11, color: "var(--t2)", whiteSpace: "nowrap" }}>PDF {pdfDoPedido.get(job.id)}</span>}
                {isDtf && jaGerado(job) && <span style={{ fontSize: 11, color: "#4ade80", whiteSpace: "nowrap" }} title={`Lote ${job.pdf.lote}. Editar o pedido faz ele voltar para o próximo PDF.`}>PDF gerado</span>}
                {comp && !jaGerado(job) && (dif => <>
                  {Math.abs(dif) > 0.05 && <span style={{ fontSize: 11, color: dif > 0 ? "#4ade80" : "var(--t2)", whiteSpace: "nowrap" }} title="Diferença para a montagem regular">{dif > 0 ? "−" : "+"}{cm(Math.abs(dif))} cm</span>}
                  <select aria-label={`Montagem de ${job.opts.orderCode || "pedido sem código"}`} value={modoDe(job.opts)} onChange={e => usarMontagem(new Set([job.id]), e.target.value)}
                    style={{ padding: "5px 6px", background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 12 }}>
                    {MONTAGENS.map(([m, l]) => <option key={m} value={m}>{l}{m === "otimizada" && comp.ganho > 0 ? ` (−${cm(comp.ganho)} cm)` : ""}</option>)}
                  </select>
                </>)(alturaTotal(comp.normal) - h)}
                {job.kind === "dtf" && isDtf && !job.reimpressao && <CampoReais rotulo={`Preço de venda de ${job.opts.orderCode || "pedido sem código"}`} dica="Preço R$" valor={precoDaFila(job) ?? undefined} onMudar={v => mudarPreco(job, v)} style={{ width: 80, background: "var(--card)", fontSize: 12 }} />}
                <button className="bs" style={small} disabled={i === 0} onClick={() => moveJob(i, -1)} title="Subir">↑</button>
                <button className="bs" style={small} disabled={i === queue.length - 1} onClick={() => moveJob(i, 1)} title="Descer">↓</button>
                <button className="bs" style={small} onClick={() => editJob(job)}>Editar</button>
                <button className="bs" style={small} onClick={() => removeJob(job)}>Remover</button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
