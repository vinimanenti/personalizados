// Desenho das etiquetas no canvas. A prévia, o editor, a folha e o PDF passam todos por compor():
// muda só a escala (pixels por mm), nunca o layout.
import { acharVariante, arquivoFundo, arquivoPersonagem, urlRecurso } from "./etiquetas-catalogo.mjs";
import { BORDA_MM, SOMBRA_MM, TAMANHOS, calcularLayout, contraste } from "./etiquetas-layout.mjs";

/* ─── Imagens: carregadas sob demanda, com limite de memória e cancelamento ─── */
const MAX_IMAGENS = 60;
const imagens = new Map(); // caminho → { promessa, controle, interessados, pronta }

export function carregarImagem(caminho, sinal) {
  if (sinal?.aborted) return Promise.reject(new DOMException("Cancelado", "AbortError"));
  let item = imagens.get(caminho);
  if (item) { imagens.delete(caminho); imagens.set(caminho, item); }
  else {
    const controle = new AbortController();
    item = { controle, interessados: 0, pronta: false };
    item.promessa = fetch(urlRecurso(caminho), { signal: controle.signal }).then(async r => {
      if (!r.ok || !/^image\//u.test(r.headers.get("content-type") || "")) throw new Error(`Imagem não encontrada: ${caminho}`);
      const bitmap = await createImageBitmap(await r.blob());
      item.pronta = true;
      return bitmap;
    });
    item.promessa.catch(() => { if (imagens.get(caminho) === item) imagens.delete(caminho); });
    imagens.set(caminho, item);
    for (const [chave, antigo] of imagens) { if (imagens.size <= MAX_IMAGENS) break; if (antigo.pronta) imagens.delete(chave); }
  }
  item.interessados++;
  if (!sinal) return item.promessa;
  return new Promise((ok, falha) => {
    const cancelar = () => {
      // Só interrompe o download se ninguém mais estiver esperando esta imagem.
      if (--item.interessados <= 0 && !item.pronta) { if (imagens.get(caminho) === item) imagens.delete(caminho); item.controle.abort(); }
      falha(new DOMException("Cancelado", "AbortError"));
    };
    sinal.addEventListener("abort", cancelar, { once: true });
    item.promessa.then(ok, falha).finally(() => sinal.removeEventListener("abort", cancelar));
  });
}

/* ─── Fontes ─── */
const registro = new Map(); // "Familia|peso" → { url, variavel }
const faces = new Map();
export function configurarFontes(fontes) {
  for (const f of fontes) for (const p of f.pesos) registro.set(`${f.familia}|${p.peso}`, p);
}
const apelido = fonte => `EE ${fonte.familia} ${fonte.peso}`;
const cssFonte = (fonte, px) => `${registro.get(`${fonte.familia}|${fonte.peso}`)?.variavel ? fonte.peso : 400} ${px}px "${apelido(fonte)}"`;
export function carregarFonte(fonte) {
  const chave = `${fonte.familia}|${fonte.peso}`;
  if (!faces.has(chave)) {
    const dados = registro.get(chave);
    if (!dados) return Promise.reject(new Error(`Fonte ${fonte.familia} (${fonte.peso}) não está disponível.`));
    const face = new FontFace(apelido(fonte), `url("${dados.url}")`, dados.variavel ? { weight: dados.variavel.join(" ") } : {});
    faces.set(chave, face.load().then(f => { document.fonts.add(f); return f; }).catch(() => { faces.delete(chave); throw new Error(`Não foi possível carregar a fonte ${fonte.familia}.`); }));
  }
  return faces.get(chave);
}
export const familiaCss = fonte => ({ fontFamily: `"${apelido(fonte)}"`, fontWeight: registro.get(`${fonte.familia}|${fonte.peso}`)?.variavel ? fonte.peso : 400 });

let ctxMedida = null;
const contextoMedida = () => (ctxMedida ||= document.createElement("canvas").getContext("2d"));
const BASE = 200;
const medidas = new Map();
// Medidas da tinta (não da caixa da fonte) para letra de tamanho 1. Exige a fonte já carregada.
export function medir(fonte, texto) {
  const chave = `${fonte.familia}|${fonte.peso}|${texto}`;
  let m = medidas.get(chave);
  if (!m) {
    const ctx = contextoMedida();
    ctx.font = cssFonte(fonte, BASE);
    const t = ctx.measureText(texto);
    m = { esquerda: t.actualBoundingBoxLeft / BASE, direita: t.actualBoundingBoxRight / BASE, subida: t.actualBoundingBoxAscent / BASE, descida: t.actualBoundingBoxDescent / BASE };
    if (medidas.size > 4000) medidas.clear();
    medidas.set(chave, m);
  }
  return m;
}
// Letra que a fonte não tem muda de largura conforme a fonte reserva.
export function letrasFaltando(fonte, texto) {
  const ctx = contextoMedida(), base = cssFonte(fonte, 100), faltam = [];
  for (const letra of new Set([...texto].filter(l => l.trim()))) {
    ctx.font = `${base}, monospace`; const a = ctx.measureText(letra).width;
    ctx.font = `${base}, serif`; const b = ctx.measureText(letra).width;
    ctx.font = `${base}, cursive`; const c = ctx.measureText(letra).width;
    if (Math.abs(a - b) > 0.01 || Math.abs(a - c) > 0.01) faltam.push(letra);
  }
  return faltam;
}

/* ─── Desenho ─── */
const rgba = (hex, alfa) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${alfa})`; };

function desenharTexto(ctx, bloco, estilo) {
  if (!bloco) return;
  // Letra em 100 unidades com a escala no contexto: o navegador não arredonda tamanhos pequenos.
  const f = bloco.tamanho / 100;
  const passar = (modo, dx, dy) => {
    for (const linha of bloco.linhas) {
      ctx.save();
      ctx.translate(linha.x + dx, linha.y + dy);
      ctx.scale(f, f);
      const pintar = (texto, x) => (modo === "contorno" ? ctx.strokeText(texto, x, 0) : ctx.fillText(texto, x, 0));
      if (!estilo.espLetras) pintar(linha.texto, 0);
      else [...linha.texto].reduce((antes, letra, i) => { pintar(letra, ctx.measureText(antes).width + i * estilo.espLetras * 100); return antes + letra; }, "");
      ctx.restore();
    }
  };
  ctx.font = cssFonte(estilo.fonte, 100);
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round"; ctx.miterLimit = 2;
  ctx.lineWidth = 2 * estilo.contornoMm / f;
  if (estilo.sombra) {
    const d = SOMBRA_MM * bloco.tamanho;
    ctx.fillStyle = ctx.strokeStyle = estilo.sombraCor;
    if (estilo.contorno) passar("contorno", d, d);
    passar("letra", d, d);
  }
  if (estilo.contorno) { ctx.strokeStyle = estilo.contornoCor; passar("contorno", 0, 0); }
  ctx.fillStyle = estilo.cor;
  passar("letra", 0, 0);
}

export function desenhar(ctx, { layout, cfg, fundo, personagem }) {
  const { largura: W, altura: H } = layout;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  ctx.save();
  // Recorta todas as camadas sobre a base branca, sem redimensionar a arte ou a faca.
  ctx.beginPath();
  ctx.rect(BORDA_MM, BORDA_MM, W - 2 * BORDA_MM, H - 2 * BORDA_MM);
  ctx.clip();
  // 1. Fundo: preenche a área real com recorte central, sem deformar (30x11 → 30 × 11,25 mm).
  ctx.globalAlpha = cfg.fundo.opacidade;
  if (cfg.fundo.tipo === "imagem" && fundo) {
    const e = Math.max(W / fundo.width, H / fundo.height), sw = W / e, sh = H / e;
    ctx.drawImage(fundo, (fundo.width - sw) / 2, (fundo.height - sh) / 2, sw, sh, 0, 0, W, H);
  } else if (cfg.fundo.tipo === "cor") { ctx.fillStyle = cfg.fundo.cor; ctx.fillRect(0, 0, W, H); }
  ctx.globalAlpha = 1;
  // 2. Área de contraste
  if (layout.painel) {
    const { x, y, w, h, raio } = layout.painel, p = cfg.painel;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, raio);
    ctx.fillStyle = rgba(p.cor, p.opacidade); ctx.fill();
    if (p.contorno && p.contornoMm > 0) { ctx.strokeStyle = p.contornoCor; ctx.lineWidth = p.contornoMm; ctx.stroke(); }
  }
  // 3. Personagem
  if (layout.personagem && personagem) {
    const { cx, cy, w, h, rotacao, espelhar } = layout.personagem;
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(rotacao * Math.PI / 180); if (espelhar) ctx.scale(-1, 1);
    ctx.drawImage(personagem, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  // 4 e 5. Textos
  desenharTexto(ctx, layout.info, cfg.info);
  desenharTexto(ctx, layout.nome, cfg.nome);
  ctx.restore();
}

// Carrega o que a etiqueta usa e calcula o layout. Falha (não improvisa) se faltar imagem ou fonte.
export async function preparar(catalogo, config, dados, tamanhoId, sinal) {
  const achado = acharVariante(catalogo, config.varianteId);
  if (!achado) throw new Error(`O tema "${config.varianteId}" não está mais no catálogo.`);
  const cfg = config.tamanhos[tamanhoId], { variante } = achado;
  const [fundo, personagem] = await Promise.all([
    cfg.fundo.tipo === "imagem" ? carregarImagem(arquivoFundo(variante, cfg.fundo.id, tamanhoId), sinal) : null,
    cfg.personagem.visivel && cfg.personagem.id ? carregarImagem(arquivoPersonagem(variante, cfg.personagem.id), sinal) : null,
    carregarFonte(cfg.nome.fonte), carregarFonte(cfg.info.fonte),
  ]);
  const layout = calcularLayout(tamanhoId, cfg, dados, personagem && { w: personagem.width, h: personagem.height }, medir);
  for (const [bloco, estilo, rotulo] of [[layout.nome, cfg.nome, "Nome"], [layout.info, cfg.info, "Informações"]]) {
    const faltam = bloco ? letrasFaltando(estilo.fonte, bloco.linhas.map(l => l.texto).join("")) : [];
    if (faltam.length) layout.avisos.push({ codigo: `${rotulo}-letras`, grave: true, texto: `${rotulo}: a fonte ${estilo.fonte.familia} não tem ${faltam.map(l => `“${l}”`).join(", ")}. Escolha outra fonte.` });
  }
  return { layout, cfg, fundo, personagem };
}

export function pintar(canvas, composicao, escala) {
  const { largura, altura } = composicao.layout;
  const w = Math.round(largura * escala), h = Math.round(altura * escala);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(w / largura, 0, 0, h / altura, 0, 0);
  desenhar(ctx, composicao);
  return canvas;
}

export async function compor(catalogo, config, dados, tamanhoId, escala, sinal) {
  const composicao = await preparar(catalogo, config, dados, tamanhoId, sinal);
  return { canvas: pintar(document.createElement("canvas"), composicao, escala), layout: composicao.layout };
}

// Mesma arte = mesma chave: usada para não desenhar duas vezes.
export const chaveArte = (config, dados, tamanhoId) => JSON.stringify([config.varianteId, tamanhoId, config.tamanhos[tamanhoId], dados]);

/* ─── Cor de destaque do tema ─── */
const paraHsl = (r, g, b) => {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1)), l];
};
const paraHex = (h, s, l) => {
  const a = s * Math.min(l, 1 - l), f = n => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); };
  return `#${f(0)}${f(8)}${f(4)}`;
};
// Cor viva mais presente no personagem e no fundo, escurecida até dar leitura sobre branco.
export function corDestaque(personagem, fundo) {
  const lado = 48, c = document.createElement("canvas"); c.width = c.height = lado;
  const ctx = c.getContext("2d", { willReadFrequently: true }), faixas = Array.from({ length: 24 }, () => ({ peso: 0, sat: 0 }));
  for (const [img, valor] of [[personagem, 1], [fundo, 0.45]]) {
    if (!img) continue;
    ctx.clearRect(0, 0, lado, lado); ctx.drawImage(img, 0, 0, lado, lado);
    const px = ctx.getImageData(0, 0, lado, lado).data;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      const [h, s, l] = paraHsl(px[i], px[i + 1], px[i + 2]);
      if (s < 0.3 || l < 0.12 || l > 0.93) continue;
      const pele = h > 12 && h < 42 && s < 0.8 && l > 0.35 ? 0.25 : 1; // pele e madeira não viram cor de letra
      const f = faixas[Math.floor(h / 15) % 24]; f.peso += s * valor * pele; f.sat += s * s * valor * pele;
    }
  }
  const i = faixas.reduce((m, f, n) => (f.peso > faixas[m].peso ? n : m), 0), f = faixas[i];
  if (f.peso < 12) return "#2b2d6e";
  const h = i * 15 + 7.5, s = Math.max(0.55, Math.min(0.9, f.sat / f.peso));
  let l = 0.5, hex = paraHex(h, s, l);
  while (contraste(hex, "#ffffff") < 5 && l > 0.15) hex = paraHex(h, s, l -= 0.02);
  return hex;
}
