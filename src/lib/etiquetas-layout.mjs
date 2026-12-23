// Fonte única do layout das etiquetas escolares: prévia, editor e PDF usam calcularLayout().
// Tudo em milímetros, origem no canto superior esquerdo da etiqueta. Sem DOM (testável no Node):
// quem chama passa `medir(fonte, texto)` com as medidas da tinta para letra de tamanho 1.
import { TAMANHO_IDS, idFundoPadrao, idPersonagemPadrao } from "./etiquetas-catalogo.mjs";

export const PX_POR_MM = 12;
// Faixa sem tinta dentro da faca, independente da margem de segurança do texto.
export const BORDA_MM = 0.5;
const invadeBorda = (c, t, tolerancia) =>
  Math.min(c.x, c.y, t.largura - c.x - c.w, t.altura - c.y - c.h) < BORDA_MM - tolerancia;

// Pontos de partida próprios de cada tamanho (a pequena não é a grande encolhida).
export const TAMANHOS = {
  "60x40": { id: "60x40", nome: "Grande", medida: "60 × 40 mm", largura: 60, altura: 40, quantidade: 18, margem: 2, respiro: 1.5, padding: 1.6,
    celula: { w: 23, h: 35 }, nomeMax: 10.5, nomeMin: 3, infoTam: 3, infoMin: 1.7, raio: 2.4, contornoPainel: 0.4 },
  "45x30": { id: "45x30", nome: "Média", medida: "45 × 30 mm", largura: 45, altura: 30, quantidade: 32, margem: 1.5, respiro: 1.1, padding: 1.2,
    celula: { w: 17, h: 26.5 }, nomeMax: 8, nomeMin: 2.6, infoTam: 2.5, infoMin: 1.6, raio: 1.9, contornoPainel: 0.35 },
  "30x11": { id: "30x11", nome: "Pequena", medida: "30 × 11,25 mm", largura: 30, altura: 11.25, quantidade: 150, margem: 0.8, respiro: 0.6, padding: 0.65,
    celula: { w: 8.6, h: 9.7 }, nomeMax: 5.4, nomeMin: 1.9, infoTam: 1.6, infoMin: 1.4, raio: 1.3, contornoPainel: 0.25 },
};
export const CAMPOS = [["serie", "Série"], ["turma", "Turma"], ["escola", "Escola"], ["telefone", "Telefone"], ["extra", "Texto adicional"]];
const CAMPOS_PADRAO = {
  "60x40": { serie: true, turma: true, escola: true, telefone: true, extra: true },
  "45x30": { serie: true, turma: true, escola: false, telefone: false, extra: false },
  "30x11": { serie: false, turma: false, escola: false, telefone: false, extra: false },
};
export const ELEMENTOS = { personagem: "Personagem", nome: "Nome", info: "Informações", painel: "Área de contraste" };
export const DADOS_VAZIOS = { nome: "", serie: "", turma: "", escola: "", telefone: "", extra: "", caixa: "original", linhas: "auto", limparEspacos: true };

/* ─── Texto ─── */
const LIGACAO = new Set(["de", "da", "do", "das", "dos", "e", "di", "du", "del"]);
const iniciais = texto => {
  let primeira = true;
  return texto.toLocaleLowerCase("pt-BR").replace(/[^\s]+/gu, palavra => {
    const manter = !primeira && LIGACAO.has(palavra);
    primeira = false;
    return manter ? palavra : palavra.replace(/(^|[-'’])(\p{L})/gu, (_, antes, letra) => antes + letra.toLocaleUpperCase("pt-BR"));
  });
};
export function aplicarCaixa(texto, dados) {
  let t = String(texto || "").normalize("NFC").replace(/\r\n?/gu, "\n");
  if (dados.limparEspacos !== false) t = t.split("\n").map(l => l.replace(/[^\S\n]+/gu, " ").trim()).join("\n");
  if (dados.caixa === "maiusculas") return t.toLocaleUpperCase("pt-BR");
  if (dados.caixa === "iniciais") return iniciais(t);
  return t;
}
// Enter no campo do nome = quebra definida pelo operador.
export const linhasNome = dados => aplicarCaixa(dados.nome, dados).split("\n").filter(l => l.trim());
export const nomePlano = dados => linhasNome(dados).join(" ").replace(/\s+/gu, " ").trim();

export function linhasInfo(dados, campos) {
  const valor = chave => (campos[chave] ? aplicarCaixa(dados[chave], dados).replace(/\n/gu, " ").trim() : "");
  let turma = valor("turma");
  if (turma && turma.length <= 3) turma = aplicarCaixa(`Turma ${turma}`, { ...dados, caixa: dados.caixa === "maiusculas" ? "maiusculas" : "original" });
  let serie = valor("serie");
  if (serie && /^\d+$/u.test(serie)) serie = aplicarCaixa(`${serie}º ano`, { ...dados, caixa: dados.caixa === "maiusculas" ? "maiusculas" : "original" });
  return [[serie, turma].filter(Boolean).join(" • "), valor("escola"), valor("telefone"), valor("extra")].filter(Boolean);
}

/* ─── Configuração ─── */
const FONTE_INFO = { familia: "Nunito", peso: 800 };

// `cor` = cor de destaque tirada do personagem (ver etiquetas-render).
export function configPadrao(tema, variante, { cor = "#2b2d6e" } = {}) {
  const fonte = { familia: variante.fonte?.familia || "Nunito", peso: variante.fonte?.peso || 800 };
  const tamanhos = {};
  for (const id of TAMANHO_IDS) {
    const t = TAMANHOS[id];
    tamanhos[id] = {
      fundo: { tipo: "imagem", id: idFundoPadrao(variante), cor: "#ffffff", opacidade: 1 },
      // x/y nulos = posição automática (à esquerda, centralizado na altura).
      personagem: { id: idPersonagemPadrao(variante), x: null, y: null, escala: 1, rotacao: 0, espelhar: false, visivel: true },
      // rect nulo = a área acompanha o texto.
      painel: { ativo: true, cor: "#ffffff", opacidade: 0.92, raio: t.raio, contorno: true, contornoCor: cor, contornoMm: t.contornoPainel, rect: null },
      nome: { fonte, auto: true, tamanho: t.nomeMax * 0.6, cor, contorno: false, contornoCor: "#ffffff", contornoMm: id === "30x11" ? 0.25 : 0.4,
        sombra: false, sombraCor: "#c9cbe0", alinhamento: "centro", espLetras: 0, espLinhas: 1, dx: 0, dy: 0 },
      info: { fonte: FONTE_INFO, tamanho: t.infoTam, cor: "#33364d", contorno: false, contornoCor: "#ffffff", contornoMm: 0.25,
        sombra: false, sombraCor: "#c9cbe0", alinhamento: "centro", espLetras: 0, espLinhas: 1, dx: 0, dy: 0 },
      campos: { ...CAMPOS_PADRAO[id] },
    };
  }
  return { temaId: tema.id, varianteId: variante.id, personagemLivre: false, fundoLivre: false, tamanhos };
}

export const copiar = valor => JSON.parse(JSON.stringify(valor));
export const configValida = cfg => Boolean(cfg?.varianteId && TAMANHO_IDS.every(id => cfg.tamanhos?.[id]?.nome?.fonte && cfg.tamanhos[id].personagem && cfg.tamanhos[id].fundo && cfg.tamanhos[id].painel && cfg.tamanhos[id].info && cfg.tamanhos[id].campos));

// Leva o visual de outro tema sem trazer as imagens dele.
export function copiarVisual(destino, origem) {
  const saida = copiar(destino);
  for (const id of TAMANHO_IDS) {
    const o = copiar(origem.tamanhos[id]), d = saida.tamanhos[id];
    saida.tamanhos[id] = { ...o, fundo: { ...o.fundo, id: d.fundo.id }, personagem: { ...o.personagem, id: d.personagem.id } };
  }
  return saida;
}

const COM_MEDIDA = { personagem: ["x", "y"], painel: ["rect", "raio", "contornoMm"], nome: ["tamanho", "dx", "dy", "contornoMm"], info: ["tamanho", "dx", "dy", "contornoMm"] };
// Copia um tamanho para os outros, convertendo posições e medidas para a proporção de cada etiqueta.
export function aplicarAosDemais(cfg, origemId) {
  const saida = copiar(cfg), o = TAMANHOS[origemId];
  for (const id of TAMANHO_IDS) {
    if (id === origemId) continue;
    const d = TAMANHOS[id], fx = d.largura / o.largura, fy = d.altura / o.altura, f = Math.min(fx, fy);
    const base = copiar(cfg.tamanhos[origemId]), antigo = saida.tamanhos[id];
    for (const [parte, chaves] of Object.entries(COM_MEDIDA)) for (const chave of chaves) {
      const v = base[parte][chave];
      if (v == null) continue;
      if (chave === "rect") base.painel.rect = { x: v.x * fx, y: v.y * fy, w: v.w * fx, h: v.h * fy };
      else base[parte][chave] = v * (chave === "x" || chave === "dx" ? fx : chave === "y" || chave === "dy" ? fy : f);
    }
    if (!cfg.personagemLivre) base.personagem.id = antigo.personagem.id;
    if (!cfg.fundoLivre) base.fundo.id = antigo.fundo.id;
    base.campos = antigo.campos; // cada tamanho mantém as informações que cabem nele
    saida.tamanhos[id] = base;
  }
  return saida;
}

/* ─── Geometria ─── */
const limitar = (v, min, max) => Math.min(max, Math.max(min, v));
const caixaRotacionada = (cx, cy, w, h, graus) => {
  const a = graus * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const W = w * c + h * s, H = w * s + h * c;
  return { x: cx - W / 2, y: cy - H / 2, w: W, h: H };
};
const sobrepoe = (a, b, folga = 0) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > folga && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > folga;

/* ─── Blocos de texto ─── */
const ENTRELINHA = 0.12; // folga entre as linhas, em relação ao tamanho da letra
function medirBloco(linhas, estilo, medir, uniforme) {
  const medidas = linhas.map(texto => {
    const m = medir(estilo.fonte, texto);
    return { ...m, largura: m.esquerda + m.direita + Math.max(0, [...texto].length - 1) * estilo.espLetras };
  });
  if (uniforme) {
    const ref = medir(estilo.fonte, "ÁÇpg");
    for (const m of medidas) { m.subida = ref.subida; m.descida = ref.descida; }
  }
  const folga = ENTRELINHA * estilo.espLinhas;
  return { linhas, medidas, folga, largura: Math.max(...medidas.map(m => m.largura)),
    altura: medidas.reduce((s, m) => s + m.subida + m.descida, 0) + folga * (linhas.length - 1) };
}
export const SOMBRA_MM = 0.045; // deslocamento da sombra, em relação ao tamanho da letra
const sobraEstilo = estilo => (estilo.contorno ? 2 * estilo.contornoMm : 0);
const fatorSombra = estilo => (estilo.sombra ? SOMBRA_MM : 0);
// Maior letra em que o bloco cabe, já descontando contorno e sombra.
const tamanhoQueCabe = (bloco, estilo, w, h) => Math.min((w - sobraEstilo(estilo)) / (bloco.largura + fatorSombra(estilo)), (h - sobraEstilo(estilo)) / (bloco.altura + fatorSombra(estilo)));

function divisoes(palavras) {
  const saida = [];
  for (let i = 1; i < palavras.length; i++) saida.push([palavras.slice(0, i).join(" "), palavras.slice(i).join(" ")]);
  return saida;
}

// Escolhe 1 ou 2 linhas (sempre em palavras inteiras) e devolve o maior tamanho possível.
export function ajustarNome(linhasDigitadas, modo, estilo, w, h, medir, maximo) {
  const palavras = linhasDigitadas.join(" ").split(/\s+/u).filter(Boolean);
  const avaliar = linhas => { const bloco = medirBloco(linhas, estilo, medir); return { bloco, tamanho: Math.min(maximo, tamanhoQueCabe(bloco, estilo, w, h)) }; };
  if (linhasDigitadas.length > 1) return avaliar(linhasDigitadas);
  const uma = avaliar([linhasDigitadas[0]]);
  if (modo === "uma" || palavras.length < 2) return uma;
  let melhor = null, nota = -1;
  for (const linhas of divisoes(palavras)) {
    const teste = avaliar(linhas);
    const fim = linhas[0].split(" ").pop().toLocaleLowerCase("pt-BR");
    // Desempata pela divisão mais equilibrada e evita terminar a linha em "de", "dos"...
    const equilibrio = Math.min(...teste.bloco.medidas.map(m => m.largura)) / teste.bloco.largura;
    const n = teste.tamanho * (LIGACAO.has(fim) ? 0.93 : 1) * (0.97 + 0.03 * equilibrio);
    if (n > nota) { nota = n; melhor = teste; }
  }
  return modo === "duas" || melhor.tamanho > uma.tamanho * 1.12 ? melhor : uma;
}

function posicionarBloco(bloco, tamanho, estilo, area, topo) {
  const sobra = sobraEstilo(estilo) / 2, linhas = [];
  let y = topo + sobra, minX = Infinity, maxX = -Infinity;
  bloco.linhas.forEach((texto, i) => {
    const m = bloco.medidas[i], w = m.largura * tamanho;
    const x = estilo.alinhamento === "esquerda" ? area.x + sobra : estilo.alinhamento === "direita" ? area.x + area.w - sobra - w : area.x + (area.w - w) / 2;
    y += m.subida * tamanho;
    linhas.push({ texto, x: x + m.esquerda * tamanho + estilo.dx, y: y + estilo.dy });
    y += (m.descida + bloco.folga) * tamanho;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x + w);
  });
  const altura = bloco.altura * tamanho + 2 * sobra, s = fatorSombra(estilo) * tamanho;
  return { tamanho, linhas, caixa: { x: minX - sobra + estilo.dx, y: topo + estilo.dy, w: maxX - minX + 2 * sobra + s, h: altura + s } };
}

function montarInfo(textos, estilo, w, hMax, medir) {
  if (!textos.length) return null;
  const cabe = (linhas, t) => medirBloco(linhas, estilo, medir, true).largura * t + sobraEstilo(estilo) <= w + 1e-6;
  // Linha comprida (escola, em geral) vira duas antes de diminuir a letra.
  const linhas = textos.flatMap(texto => {
    if (cabe([texto], estilo.tamanho)) return [texto];
    const palavras = texto.split(/\s+/u);
    if (palavras.length < 2) return [texto];
    return divisoes(palavras).map(d => ({ d, l: medirBloco(d, estilo, medir, true).largura })).sort((a, b) => a.l - b.l)[0].d;
  });
  const bloco = medirBloco(linhas, estilo, medir, true);
  const tamanho = Math.min(estilo.tamanho, tamanhoQueCabe(bloco, estilo, w, hMax));
  return { bloco, tamanho, altura: bloco.altura * tamanho + sobraEstilo(estilo) };
}

/* ─── Contraste ─── */
const luminancia = hex => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, n >> 8 & 255, n & 255].reduce((s, v, i) => { v /= 255; return s + [0.2126, 0.7152, 0.0722][i] * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
};
export const contraste = (a, b) => { const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/* ─── Layout completo de uma etiqueta ─── */
// personagemPx = { w, h } da imagem original (ou null).
export function calcularLayout(tamanhoId, cfg, dados, personagemPx, medir) {
  const T = TAMANHOS[tamanhoId], avisos = [];
  const aviso = (codigo, texto, grave = false) => avisos.push({ codigo, texto, grave });
  const seguro = { x: T.margem, y: T.margem, w: T.largura - 2 * T.margem, h: T.altura - 2 * T.margem };

  let personagem = null;
  if (cfg.personagem.visivel && personagemPx) {
    const base = Math.min(T.celula.w / personagemPx.w, T.celula.h / personagemPx.h) * cfg.personagem.escala;
    const w = personagemPx.w * base, h = personagemPx.h * base;
    const giro = caixaRotacionada(0, 0, w, h, cfg.personagem.rotacao);
    const cx = cfg.personagem.x ?? T.margem + giro.w / 2, cy = cfg.personagem.y ?? T.altura / 2;
    personagem = { cx, cy, w, h, rotacao: cfg.personagem.rotacao, espelhar: cfg.personagem.espelhar, caixa: caixaRotacionada(cx, cy, w, h, cfg.personagem.rotacao) };
    const c = personagem.caixa;
    if (invadeBorda(c, T, 0.05)) aviso("personagem-corte", "O personagem invade a borda sem tinta e será cortado.");
    if (personagemPx.w / w < 150 / 25.4) aviso("personagem-resolucao", `Imagem do personagem com baixa resolução neste tamanho (${Math.round(personagemPx.w / w * 25.4)} DPI).`);
  }

  // Área do texto: o lado livre ao redor do personagem.
  let area = { ...seguro };
  if (personagem) {
    const c = personagem.caixa, direita = seguro.x + seguro.w - (c.x + c.w + T.respiro), esquerda = c.x - T.respiro - seguro.x;
    const maior = Math.max(direita, esquerda);
    if (maior >= seguro.w * 0.3) area = direita >= esquerda ? { ...seguro, x: seguro.x + seguro.w - Math.min(direita, seguro.w), w: Math.min(direita, seguro.w) } : { ...seguro, w: Math.min(esquerda, seguro.w) };
  }
  const p = cfg.painel, pad = p.ativo ? T.padding + (p.contorno ? p.contornoMm / 2 : 0) : 0;
  if (p.ativo && p.rect) area = { ...p.rect };
  const interna = { x: area.x + pad, y: area.y + pad, w: Math.max(1, area.w - 2 * pad), h: Math.max(1, area.h - 2 * pad) };

  const digitadas = linhasNome(dados);
  const textosInfo = linhasInfo(dados, cfg.campos);
  let info = montarInfo(textosInfo, cfg.info, interna.w, interna.h * (digitadas.length ? 0.52 : 1), medir);
  let nome = null;
  const vao = info && digitadas.length ? Math.max(0.35, interna.h * 0.035) : 0;
  if (digitadas.length) {
    const hNome = interna.h - (info ? info.altura + vao : 0);
    const melhor = ajustarNome(digitadas, dados.linhas, cfg.nome, interna.w, hNome, medir, T.nomeMax);
    const tamanho = cfg.nome.auto ? Math.max(0.3, melhor.tamanho) : cfg.nome.tamanho;
    nome = { bloco: melhor.bloco, tamanho, altura: melhor.bloco.altura * tamanho + sobraEstilo(cfg.nome) + fatorSombra(cfg.nome) * tamanho };
  } else aviso("sem-nome", "Digite o nome do aluno.", true);

  const conteudo = (nome?.altura || 0) + vao + (info?.altura || 0);
  const topo = interna.y + (interna.h - conteudo) / 2;
  const saidaNome = nome && posicionarBloco(nome.bloco, nome.tamanho, cfg.nome, interna, topo);
  const saidaInfo = info && posicionarBloco(info.bloco, info.tamanho, cfg.info, interna, topo + (nome?.altura || 0) + vao);
  let painel = null;
  if (p.ativo && (p.rect || conteudo > 0)) {
    const h = p.rect ? area.h : limitar(conteudo + 2 * pad, 0, area.h);
    painel = { x: area.x, y: p.rect ? area.y : area.y + (area.h - h) / 2, w: area.w, h, raio: Math.min(p.raio, area.w / 2, h / 2) };
  }

  /* Avisos de legibilidade */
  const fundoTexto = p.ativo && p.opacidade >= 0.6 ? p.cor : cfg.fundo.tipo === "branco" ? "#ffffff" : cfg.fundo.tipo === "cor" && cfg.fundo.opacidade > 0.6 ? cfg.fundo.cor : null;
  for (const [bloco, estilo, rotulo, minimo] of [[saidaNome, cfg.nome, "Nome", T.nomeMin], [saidaInfo, cfg.info, "Informações", T.infoMin]]) {
    if (!bloco) continue;
    const c = bloco.caixa;
    if (bloco.tamanho < minimo) aviso(`${rotulo}-pequeno`, `${rotulo}: letra de ${bloco.tamanho.toFixed(1).replace(".", ",")} mm, pequena demais para ler bem.`);
    if (invadeBorda(c, T, 0.01)) aviso(`${rotulo}-corte`, `${rotulo}: o texto invade a borda sem tinta e será cortado.`, true);
    else if (c.x < seguro.x - 0.05 || c.y < seguro.y - 0.05 || c.x + c.w > seguro.x + seguro.w + 0.05 || c.y + c.h > seguro.y + seguro.h + 0.05) aviso(`${rotulo}-margem`, `${rotulo}: fora da margem de segurança.`);
    if (personagem && sobrepoe(c, personagem.caixa, 0.3)) aviso(`${rotulo}-sobreposto`, `${rotulo}: encosta no personagem.`);
    if (fundoTexto && contraste(estilo.cor, fundoTexto) < 2.5 && !(estilo.contorno && contraste(estilo.cor, estilo.contornoCor) >= 2.5)) aviso(`${rotulo}-contraste`, `${rotulo}: cor da letra muito parecida com o fundo.`);
    if (!fundoTexto && !estilo.contorno) aviso(`${rotulo}-fundo`, `${rotulo}: sem área de contraste nem contorno sobre o fundo.`);
  }
  if (saidaNome && saidaInfo && sobrepoe(saidaNome.caixa, saidaInfo.caixa, 0.2)) aviso("textos-sobrepostos", "O nome encosta nas informações.");
  return { tamanhoId, largura: T.largura, altura: T.altura, seguro, personagem, painel, nome: saidaNome, info: saidaInfo, avisos };
}

/* ─── Edição visual ─── */
export const caixaDe = (layout, elemento) => (elemento === "painel" ? layout.painel : layout[elemento]?.caixa) || null;

// Novas posições sempre a partir do estado no início do arraste (evita acumular erro).
export function moverElemento(cfg, layout, elemento, dx, dy) {
  const c = copiar(cfg);
  if (elemento === "personagem" && layout.personagem) { c.personagem.x = layout.personagem.cx + dx; c.personagem.y = layout.personagem.cy + dy; }
  else if (elemento === "painel" && layout.painel) { const { x, y, w, h } = layout.painel; c.painel.rect = { x: x + dx, y: y + dy, w, h }; }
  else if (elemento === "nome" || elemento === "info") { c[elemento].dx = cfg[elemento].dx + dx; c[elemento].dy = cfg[elemento].dy + dy; }
  return c;
}
export function escalarElemento(cfg, layout, elemento, fator) {
  const c = copiar(cfg), f = limitar(fator, 0.1, 10);
  if (elemento === "personagem") c.personagem.escala = limitar(cfg.personagem.escala * f, 0.2, 4);
  else if (elemento === "painel" && layout.painel) {
    const { x, y, w, h } = layout.painel;
    c.painel.rect = { x: x + w * (1 - f) / 2, y: y + h * (1 - f) / 2, w: Math.max(3, w * f), h: Math.max(2, h * f) };
  } else if (elemento === "nome" && layout.nome) { c.nome.auto = false; c.nome.tamanho = limitar(layout.nome.tamanho * f, 0.8, 30); }
  else if (elemento === "info" && layout.info) c.info.tamanho = limitar(layout.info.tamanho * f, 0.8, 15);
  return c;
}
export function alinharElemento(cfg, layout, elemento, onde) {
  const c = caixaDe(layout, elemento);
  if (!c) return cfg;
  const s = layout.seguro;
  const dx = { esquerda: s.x - c.x, centroX: layout.largura / 2 - (c.x + c.w / 2), direita: s.x + s.w - (c.x + c.w) }[onde] ?? (onde === "centro" ? layout.largura / 2 - (c.x + c.w / 2) : 0);
  const dy = { topo: s.y - c.y, centroY: layout.altura / 2 - (c.y + c.h / 2), base: s.y + s.h - (c.y + c.h) }[onde] ?? (onde === "centro" ? layout.altura / 2 - (c.y + c.h / 2) : 0);
  return moverElemento(cfg, layout, elemento, dx, dy);
}
