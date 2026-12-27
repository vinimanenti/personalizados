// Lápis DTF UV: planilha (colada do Google Sheets, CSV ou XLSX) → pedidos conferidos → fila.
// Nada é inventado: quantidade, divisão, SKU ou nome que falte manda o pedido para revisão.
// Sem navegador, testado em tests/lapis-planilha.test.mjs.
import { PENCIL_COLORS } from "./name-labels.mjs";
import { gapDaFonte } from "./lapis-otimizador.mjs";

const limpo = v => String(v ?? "").replace(/[\u00a0\u200b\ufeff]/gu, " ").trim();
const semAcento = v => limpo(v).normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLowerCase();
const chaveTxt = v => semAcento(v).replace(/[^a-z0-9]/gu, "");
const SIM = /^(sim|s|yes|y|x|1|true|verdadeiro)$/u, NAO = /^(nao|n|no|0|false|falso|-+)?$/u;
const FALTA = /^(nao encontrad[oa]|not found|nao detectado|aguardando.*|sem nome|pendente|-+|\?+)$/u;

// ─── Leitura ───

/** Texto colado ou CSV → [{ linha, cols }]. Separador (tab, ; ou ,) descoberto pelo cabeçalho. */
export function lerTexto(texto) {
  const t = String(texto || "").replace(/^\uFEFF/u, "");
  const primeira = (/^[^\r\n]*/u.exec(t.replace(/^\s*[\r\n]+/u, "")) || [""])[0].replace(/"[^"]*"/gu, "");
  const sep = primeira.includes("\t") ? "\t" : primeira.includes(";") ? ";" : ",";
  const out = [];
  let cols = [], cel = "", aspas = false, linha = 1, inicio = 1;
  // Aspas só abrem uma célula se fecham antes do próximo separador; soltas, são do próprio nome.
  const celula = new RegExp(`"(?:[^"]|"")*"(?=${sep}|\\r|\\n|$)`, "uy");
  const abre = i => { celula.lastIndex = i; return celula.test(t); };
  const fim = () => { cols.push(cel); cel = ""; if (cols.some(c => c.trim())) out.push({ linha: inicio, cols }); cols = []; inicio = linha + 1; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"') { if (t[i + 1] === '"') { cel += '"'; i++; } else aspas = false; } else { if (c === "\n") linha++; cel += c; }
    } else if (c === '"' && !cel && abre(i)) aspas = true;
    else if (c === sep) { cols.push(cel); cel = ""; }
    else if (c === "\n") { fim(); linha++; }
    else if (c !== "\r") cel += c;
  }
  if (cel || cols.length) fim();
  return out;
}

const xml = s => s.replace(/&#x([0-9a-f]+);/giu, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/gu, (_, d) => String.fromCodePoint(+d))
  .replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&quot;/gu, '"').replace(/&apos;/gu, "'").replace(/&amp;/gu, "&");
const textos = s => [...s.replace(/<rPh\b[\s\S]*?<\/rPh>/gu, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)].map(m => xml(m[1])).join("");

/** XLSX → [{ nome, linhas: [{ linha, cols }] }], uma entrada por aba visível. `JSZip` vem de quem chama. */
export async function lerXlsx(bytes, JSZip) {
  let zip;
  try { zip = await JSZip.loadAsync(bytes); } catch { throw new Error("O arquivo não é um XLSX válido."); }
  const ler = async p => (zip.file(p) ? zip.file(p).async("string") : "");
  const livro = await ler("xl/workbook.xml"), rels = await ler("xl/_rels/workbook.xml.rels");
  if (!livro) throw new Error("O arquivo não é um XLSX válido.");
  const atributo = (tag, n) => xml((new RegExp(`\\s${n}="([^"]*)"`, "u").exec(tag) || [])[1] || "");
  const alvo = new Map([...rels.matchAll(/<Relationship\b[^>]*>/gu)].map(([r]) => [atributo(r, "Id"), atributo(r, "Target")]));
  const comuns = [...(await ler("xl/sharedStrings.xml")).matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/gu)].map(m => textos(m[1] || ""));
  const abas = [];
  for (const [tag] of livro.matchAll(/<sheet\b[^>]*>/gu)) {
    if (/hidden/iu.test(atributo(tag, "state"))) continue;
    const t = alvo.get(atributo(tag, "r:id")) || "", folha = await ler(t.startsWith("/") ? t.slice(1) : `xl/${t}`);
    const linhas = [];
    for (const [, attrs, corpo] of folha.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gu)) {
      const cols = [];
      for (const [, a, dentro = ""] of (corpo || "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)) {
        const letras = (/[A-Z]+/u.exec(atributo(` ${a}`, "r")) || [""])[0];
        const i = letras ? [...letras].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : cols.length;
        const v = (/<v[^>]*>([\s\S]*?)<\/v>/u.exec(dentro) || [])[1], tipo = atributo(` ${a}`, "t");
        cols[i] = tipo === "s" ? comuns[+v] ?? "" : tipo === "inlineStr" ? textos(dentro) : v === undefined ? "" : tipo === "str" ? xml(v) : tipo === "b" ? (v === "1" ? "Sim" : "Não") : String(Number(v));
      }
      const cheias = Array.from(cols, c => c ?? "");
      if (cheias.some(c => c.trim())) linhas.push({ linha: +atributo(` ${attrs}`, "r") || linhas.length + 1, cols: cheias });
    }
    if (linhas.length) abas.push({ nome: atributo(tag, "name"), linhas });
  }
  if (!abas.length) throw new Error("O XLSX não tem nenhuma aba com dados.");
  return abas;
}

// ─── Colunas ───

export const CAMPOS = [
  ["codigo", "Código do pedido"], ["sku", "SKU"], ["nome1", "Nome 1"], ["nome2", "Nome 2"], ["nome3", "Nome 3"], ["nomes", "Lista de nomes"],
  ["qtd", "Quantidade"], ["qtd1", "Quantidade do nome 1"], ["qtd2", "Quantidade do nome 2"], ["qtd3", "Quantidade do nome 3"],
  ["cor", "Cor"], ["cor1", "Cor do nome 1"], ["cor2", "Cor do nome 2"], ["cor3", "Cor do nome 3"],
  ["fonte", "Fonte"], ["obs", "Observação"], ["leva", "Leva junto"], ["loja", "Loja"],
];
const APELIDOS = {
  codigo: ["id", "codigo", "pedido", "codigodopedido", "codigopedido", "iddopedido", "idpedido", "ndopedido", "numerodopedido", "orderid", "ordersn"],
  sku: ["sku", "skuproduto", "skudoproduto", "skuvariacao", "referencia", "ref"],
  nomes: ["nomes", "listadenomes", "lista"],
  qtd: ["quantidade", "qtd", "qtde", "qnt", "quant", "etiquetas"],
  cor: ["cor", "cordaletra", "cores"], fonte: ["fonte", "letra", "tipodeletra"],
  obs: ["obs", "observacao", "observacoes", "anotacao", "anotacoes"],
  leva: ["levajunto", "maisprodutosnopedido", "maisprodutonopedido", "outrosprodutos"], loja: ["loja", "store"],
};
/** Cabeçalho → { campo: índice da coluna }. Campo que não achou fica de fora, para escolher à mão. */
export function mapearColunas(cabecalho) {
  const mapa = {};
  cabecalho.forEach((titulo, i) => {
    const k = chaveTxt(titulo);
    let campo = Object.keys(APELIDOS).find(c => APELIDOS[c].includes(k));
    const n = /^(nome|name|qtd|qtde|quantidade|qtdnome|quantidadenome|cor|cornome)([123])$/u.exec(k);
    if (n) campo = (/^(nome|name)$/u.test(n[1]) ? "nome" : n[1].startsWith("cor") ? "cor" : "qtd") + n[2];
    if (["nome", "name", "nomecompleto", "nomedaetiqueta"].includes(k)) campo = "nome1";
    if (campo && mapa[campo] === undefined) mapa[campo] = i;
  });
  return mapa;
}

// ─── Valores ───

const CORES = new Map(PENCIL_COLORS.flatMap(c => [[chaveTxt(c.label), c.key], [c.key, c.key]]).concat([["preto", "preta"], ["branco", "branca"], ["vermelha", "vermelho"], ["dourada", "dourado"], ["marinho", "azulmarinho"]]));
/** "Preto" → "preta"; "" → "" (cor do pedido); desconhecida → null. */
export const lerCor = v => (limpo(v) ? CORES.get(chaveTxt(limpo(v).replace(/^(adesivo\s+)?(dtf\s*(uv)?\s+)?/iu, ""))) ?? null : "");
function lerFonte(v) {
  const t = semAcento(v);
  if (!t) return { fonte: "" };
  const maiusculas = /maiuscul|caixa alta/u.test(t);
  if (/cookie|cursiv|manuscrit/u.test(t)) return { fonte: "cookie", maiusculas };
  if (/arial|forma|bastao|maiuscul|caixa alta/u.test(t)) return { fonte: "arialbd", maiusculas };
  return { erro: `fonte desconhecida: "${limpo(v)}"` };
}
const inteiro = v => { const t = limpo(v).replace(/^x\s*/iu, "").replace(/\s*(un|und|unid|unidades|etiquetas|x)\.?$/iu, ""); return /^\d{1,5}(?:[.,]0+)?$/u.test(t) ? parseInt(t, 10) : null; };

/** "Ana x75", "75x Ana", "Ana (75)", "Ana: 75", "Ana - 75" → { name, qty }; "Sala 10" continua nome, com `duvida`. */
export function lerNome(v) {
  const t = limpo(v).replace(/\s+/gu, " ").normalize("NFC");
  const m = /^(.+?)\s*(?:\s[x×]\s*(\d{1,5})|\((\d{1,5})(?:\s*(?:un|unid|unidades|etiquetas))?\)|\s*[:=]\s*(\d{1,5})|\s[-–]\s*(\d{1,5}))$/iu.exec(t);
  if (m) return { name: m[1].trim(), qty: +(m[2] || m[3] || m[4] || m[5]) };
  const a = /^(\d{1,5})\s*[x×]\s+(.+)$/iu.exec(t);
  if (a) return { name: a[2].trim(), qty: +a[1] };
  return { name: t, qty: null, ...(/\s\d+$/u.test(t) ? { duvida: true } : {}) };
}

// "preta 75 / branca 75", "metade preta metade branca" → [{ color, qty | null, metade }]; null = não entendi.
function lerCores(v) {
  const uma = lerCor(v);
  if (uma !== null) return [{ color: uma, qty: null }];
  const partes = semAcento(v).split(/\s*(?:[/;,+\n]|\be\b)\s*|(?<=\S)\s+(?=metade\b)/u).filter(Boolean).map(p => {
    const metade = /\bmetade\b/u.test(p), qty = (/\d+/u.exec(p) || [])[0];
    const color = lerCor(p.replace(/\bmetade\b|\d+|\bx\b|[()x:=-]/gu, " ").replace(/\s+/gu, " "));
    return color ? { color, qty: qty ? +qty : null, metade } : null;
  });
  return partes.length > 1 && partes.every(Boolean) ? partes : null;
}

/** Código da planilha → { base, comp, nota }. "_1", "_2-2" são o componente; texto depois do código vira observação. */
export function lerCodigo(v) {
  const t = limpo(v);
  if (/^\d+[.,]\d+E\+?\d+$/iu.test(t)) return null; // o Excel trocou o código por um número (2,61E+11)
  const m = /^([A-Za-z0-9][A-Za-z0-9_-]{0,79})(?=$|[\s(),;:])/u.exec(t);
  if (!m) return null;
  const id = m[1].replace(/[_-]+$/u, ""), s = /^(.+)_(\d{1,3}(?:-\d{1,3})?)$/u.exec(id);
  return { base: s ? s[1] : id, comp: s ? s[2] : "", nota: t.slice(m[1].length).trim() };
}

const resumo = s => { // cyrb53: só para saber se a linha mudou
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
};
const dividir = (total, n) => Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0));
export const chaveSku = v => limpo(v).toUpperCase();
/** Palpite para o cadastro (o operador confirma): "LAPIS-DTF-150" → 150. */
export const palpiteSku = sku => { const n = (String(sku).match(/\d+/gu) || []).map(Number).filter(x => [50, 100, 150, 200, 300, 450, 600].includes(x)); return n.length ? n.at(-1) : ""; };

// ─── Conferência ───

/**
 * Linhas + colunas escolhidas → pedidos conferidos. `cfg`:
 *  skus: { SKU: { qtd, cor } | { outro: true } } — etiquetas por unidade, ou produto que não é lápis;
 *  qtdEm: "etiquetas" | "unidades" (do SKU); qtdPadrao: etiquetas por pedido quando não há SKU nem quantidade;
 *  dividirIgual: o operador autorizou repartir por igual os nomes de uma linha sem a divisão;
 *  variasLinhas: linhas do mesmo pedido e SKU sem quantidade: "revisar" | "kit" (cada uma é um kit) | "partes" (dividem um kit);
 *  correcoes: { [linha]: { nomes: [{ name, qty, color }], conferida, separado, ignorar } }.
 * Devolve [{ base, linhas, itens, motivos, estado: "pronto" | "nome" | "revisao" | "fora", leva, loja, obs }].
 */
export function conferirPlanilha(linhas, mapa, cfg = {}) {
  const { skus = {}, qtdEm = "etiquetas", qtdPadrao = 0, dividirIgual = false, variasLinhas = "revisar", correcoes = {} } = cfg;
  const cel = (r, campo) => (mapa[campo] === undefined ? "" : limpo(r.cols[mapa[campo]]).replace(/^'(?=[+@=-])/u, ""));
  const pedidos = new Map(), vistos = new Map();
  // Mesmo código, SKU e sufixo em cores diferentes são componentes diferentes; aí a cor entra na identidade.
  const idLinha = r => { const c = lerCodigo(cel(r, "codigo")); return [c?.base, chaveSku(cel(r, "sku")), c?.comp].join("|"); };
  const coresPorId = new Map();
  for (const r of linhas) { const k = idLinha(r); coresPorId.set(k, (coresPorId.get(k) || new Set()).add(chaveTxt(cel(r, "cor")))); }
  for (const r of linhas) {
    const corr = correcoes[r.linha] || {}, motivos = [];
    const erro = (tipo, texto) => motivos.push({ tipo, texto, linha: r.linha });
    const cod = lerCodigo(cel(r, "codigo"));
    const base = cod?.base || `linha ${r.linha}`;
    if (!cod) erro("codigo", cel(r, "codigo") ? `código inválido: "${cel(r, "codigo")}"` : "sem código do pedido");
    if (!pedidos.has(base)) pedidos.set(base, { base, valido: !!cod, itens: [], motivos: [], leva: [], obs: [], loja: "", linhas: [] });
    const p = pedidos.get(base);
    p.linhas.push(r.linha);
    if (corr.ignorar) continue;
    const obs = [cod?.nota, cel(r, "obs")].filter(Boolean).join(" · ");
    if (obs && !p.obs.includes(obs)) p.obs.push(obs);
    const leva = cel(r, "leva");
    if (!NAO.test(semAcento(leva))) { const t = SIM.test(semAcento(leva)) ? "outro produto" : leva; if (!p.leva.includes(t)) p.leva.push(t); }
    p.loja ||= cel(r, "loja");

    const sku = chaveSku(cel(r, "sku")), info = sku ? skus[sku] : null;
    if (info?.outro) { if (!p.leva.includes(sku)) p.leva.push(sku); continue; } // não é lápis: só avisa que vai junto
    if (mapa.sku !== undefined && !sku) erro("sku", "SKU ausente");
    if (sku && !info) erro("sku", `SKU não cadastrado: ${sku}`);

    // Nomes, com quantidade e cor de cada um quando a planilha informa.
    let nomes = [];
    if (corr.nomes) nomes = corr.nomes.map(n => ({ name: limpo(n.name), qty: n.qty || null, color: n.color || "" })).filter(n => n.name);
    else {
      for (const i of [1, 2, 3]) {
        if (!cel(r, `nome${i}`)) continue;
        const n = lerNome(cel(r, `nome${i}`)), q = cel(r, `qtd${i}`), c = lerCor(cel(r, `cor${i}`));
        if (q && inteiro(q) === null) erro("quantidade", `quantidade do nome ${i} inválida: "${q}"`);
        if (c === null) erro("cor", `cor desconhecida: "${cel(r, `cor${i}`)}"`);
        nomes.push({ ...n, qty: inteiro(q) ?? n.qty, color: c || "", ...(q ? { duvida: false } : {}) });
      }
      nomes.push(...cel(r, "nomes").split(/\s*[\n;|/,]\s*/u).filter(Boolean).map(t => ({ ...lerNome(t), color: "" })));
      nomes = nomes.filter(n => !FALTA.test(semAcento(n.name)));
      for (const n of nomes) if (n.duvida) erro("quantidade", `"${n.name}": o número faz parte do nome ou é a quantidade?`);
    }
    if (!nomes.length) erro("nome", "sem nome");
    if (nomes.some(n => n.name.length > 120)) erro("nome", "nome com mais de 120 caracteres");

    // Quantidade total da linha: SKU confirmado × unidades, ou a quantidade informada em etiquetas.
    const qTxt = cel(r, "qtd"), q = inteiro(qTxt);
    if (qTxt && !q) erro("quantidade", `quantidade inválida: "${qTxt}"`);
    const kit = info?.qtd || (mapa.sku === undefined && qtdPadrao) || null; // etiquetas de um kit
    const unidades = qtdEm === "unidades" ? q || 1 : 1;
    const total = qtdEm === "etiquetas" && q ? q : null;

    // Cor da linha inteira ou divisão por cor.
    if (!corr.nomes) {
      const cores = lerCores(cel(r, "cor"));
      if (!cores) erro("cor", `cor não entendida: "${cel(r, "cor")}"`);
      else if (cores.length === 1) nomes = nomes.map(n => ({ ...n, color: n.color || cores[0].color || info?.cor || "" }));
      else if (nomes.length === 1) nomes = cores.map(c => ({ ...nomes[0], color: c.color, qty: c.qty, metade: c.metade }));
      else if (nomes.length) erro("divisao", "várias cores e vários nomes: informe a quantidade e a cor de cada nome");
    }

    const fonte = { ...lerFonte(cel(r, "fonte")), ...(corr.fonte ? { fonte: corr.fonte, erro: "" } : {}) };
    if (fonte.erro) erro("fonte", fonte.erro);

    // Identidade do componente: pedido + SKU + sufixo.
    const cor = lerCor(cel(r, "cor")) ?? chaveTxt(cel(r, "cor")), simples = [base, sku, cod?.comp || "1"].join("|");
    let comp = [cod?.comp || "1", coresPorId.get(idLinha(r)).size > 1 && chaveTxt(cel(r, "cor"))].filter(Boolean).join("·"), chave = [base, sku, comp].join("|");
    const hash = resumo(JSON.stringify(CAMPOS.map(([c]) => (c === "leva" || c === "loja" ? "" : cel(r, c)))));
    let repetida = 0;
    if (vistos.has(chave)) {
      if (vistos.get(chave).hash === hash && !corr.separado) { p.motivos.push({ tipo: "duplicada", texto: `linha ${r.linha} repete a linha ${vistos.get(chave).linha}; foi ignorada`, linha: r.linha }); continue; }
      if (!corr.separado) { erro("duplicata", `mesmo código e SKU da linha ${vistos.get(chave).linha}, com dados diferentes`); repetida = vistos.get(chave).linha; }
      for (let n = 2; vistos.has(chave); n++) chave = [base, sku, `${comp}#${n}`].join("|");
      comp = chave.split("|").at(-1);
    }
    vistos.set(chave, { hash, linha: r.linha });
    p.itens.push({ chave, comp, simples, cor, corTxt: chaveTxt(cel(r, "cor")), sku, hash, linha: r.linha, nomes, total, kit: kit && kit * unidades, fonte: fonte.fonte || "", maiusculas: !!fonte.maiusculas, corrigido: !!(corr.nomes || corr.fonte || corr.conferida || corr.separado), conferida: !!corr.conferida, repetida });
    p.motivos.push(...motivos);
  }

  for (const p of pedidos.values()) {
    const erro = (it, tipo, texto) => p.motivos.push({ tipo, texto, linha: it.linha });
    for (const sku of new Set(p.itens.map(i => i.sku))) {
      const itens = p.itens.filter(i => i.sku === sku);
      const soltas = itens.filter(i => i.total === null && i.nomes.length && !i.nomes.every(n => n.qty));
      const kits = itens.every(i => i.kit) ? itens.reduce((t, i) => t + i.kit, 0) : null;
      const esperado = kits && (itens.length === 1 || variasLinhas === "kit" ? kits : itens[0].kit);
      // Uma linha: vale o kit do SKU. Várias: só o operador diz se cada linha é um kit ou parte de um.
      if (esperado && soltas.length) {
        if (itens.length === 1 || variasLinhas === "kit") soltas.forEach(i => { i.total = i.kit; });
        else if (variasLinhas === "partes" && soltas.length === itens.length) dividir(esperado, itens.length).forEach((q, k) => { itens[k].total = q; });
        else soltas.forEach(i => erro(i, "divisao", `${itens.length} linhas do mesmo pedido e SKU: falta a quantidade desta linha`));
      }
      for (const it of itens) {
        if (!it.nomes.length) continue;
        const faltam = it.nomes.filter(n => !n.qty), soma = it.nomes.reduce((t, n) => t + (n.qty || 0), 0);
        if (faltam.length && it.total) {
          const resto = it.total - soma;
          if (resto < faltam.length) erro(it, "quantidade", `os nomes somam ${soma}, mas o total é ${it.total}`);
          else if (faltam.length === 1) faltam[0].qty = resto;
          else if (dividirIgual || faltam.every(n => n.metade)) dividir(resto, faltam.length).forEach((q, k) => { faltam[k].qty = q; });
          else erro(it, "divisao", `${faltam.length} ${new Set(faltam.map(n => n.name)).size > 1 ? "nomes" : "cores"} para ${resto} etiquetas, sem a divisão`);
        } else if (faltam.length && !p.motivos.some(m => m.linha === it.linha && ["sku", "divisao"].includes(m.tipo))) erro(it, "quantidade", "sem quantidade");
        else if (!faltam.length && it.total && soma !== it.total && !it.conferida) erro(it, "quantidade", `os nomes somam ${soma}, mas o total é ${it.total}`);
      }
      const somaSku = itens.reduce((t, i) => t + i.nomes.reduce((a, n) => a + (n.qty || 0), 0), 0);
      if (esperado && itens.every(i => i.nomes.length && i.nomes.every(n => n.qty)) && somaSku !== esperado && !itens.some(i => i.conferida) && !p.motivos.some(m => m.tipo === "quantidade")) {
        erro(itens[0], "quantidade", `a planilha soma ${somaSku}, mas ${sku ? `o SKU ${sku} tem` : "o pedido tem"} ${esperado}`);
      }
    }
    for (const it of p.itens) { it.nomes = it.nomes.map(({ name, qty, color }) => ({ name, qty, color })); it.qtd = it.nomes.reduce((t, n) => t + (n.qty || 0), 0); }
    const graves = p.motivos.filter(m => m.tipo !== "duplicada");
    p.estado = graves.length ? (graves.every(m => m.tipo === "nome") ? "nome" : "revisao") : p.itens.length ? "pronto" : "fora";
  }
  return [...pedidos.values()];
}

// ─── Deduplicação e fila ───

const ordenado = v => (Array.isArray(v) ? v.map(ordenado) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, ordenado(v[k])])) : v);
/** Resumo do que sai impresso no pedido (nomes e configuração). Mudou, precisa de outro PDF. */
export function assinatura({ names, opts }) {
  const { imp, pdfDe, reimp, preco, ...o } = opts; // eslint-disable-line no-unused-vars
  return resumo(JSON.stringify([names.map(n => [n.name, n.qty, n.color || ""]), ordenado(o)]));
}
/** O pedido da fila já está num PDF gerado e não mudou desde então. */
export const jaGerado = job => !!job.pdf && job.pdf.ass === assinatura(job);
const dia = iso => iso.slice(0, 10).split("-").reverse().join("/");

// A cor só entra na chave quando o arquivo traz mais de uma cor do mesmo componente. Se outra importação trouxe uma
// quantidade diferente de cores, o mesmo item tem outra chave: aqui ele volta a usar a que já é conhecida.
function chavesConhecidas(itens, registro, feitos) {
  const conhece = k => !!registro[k] || feitos.has(k), out = itens.map(i => ({ ...i }));
  const usar = (it, chave) => { const outro = out.find(x => x !== it && x.chave === chave); if (outro) { outro.chave = it.chave; outro.comp = it.comp; } it.chave = chave; it.comp = chave.split("|").at(-1); };
  for (const simples of new Set(out.map(i => i.simples))) {
    const grupo = out.filter(i => i.simples === simples && !i.chave.includes("#"));
    if (grupo.length > 1 && conhece(simples)) {
      const cor = registro[simples]?.c ?? feitos.get(simples)?.cor;
      usar(grupo.find(i => i.cor === cor) || grupo.find(i => !conhece(i.chave)) || grupo[0], simples);
    } else if (grupo.length === 1 && grupo[0].corTxt && !conhece(grupo[0].chave)) {
      const comCor = `${simples}·${grupo[0].corTxt}`;
      if (conhece(comCor)) usar(grupo[0], comCor);
    }
  }
  return out;
}

/**
 * Compara com o que já foi importado (`registro`: { chave: { h: hash, d: "AAAA-MM-DD" } }) e com a fila.
 * `feitos`: Map chave → { estado: "impresso" | "pdf", em } do histórico de PDFs.
 * Cada item ganha `acao`: novo | igual | alterado (na fila) | saiu | alteradoSaiu (já não está na fila) | impresso (não entra).
 * O pedido ganha `auto` (entra por padrão) e `aviso`.
 */
export function compararComFila(pedidos, registro, fila, feitos = new Map()) {
  return pedidos.map(p => {
    const naFila = fila.filter(j => j.kind === "dtf" && lerCodigo(j.opts.orderCode)?.base === p.base);
    const manual = naFila.some(j => !j.imp || j.imp.manual), feitoAMao = feitos.get(`${p.base}||manual`);
    const itens = chavesConhecidas(p.itens, registro, feitos).map(it => {
      const reg = registro[it.chave], hash = it.corrigido ? resumo(it.hash + JSON.stringify([it.nomes, it.fonte])) : it.hash;
      const presente = naFila.some(j => j.imp?.comps.some(c => c.chave === it.chave));
      const mesmo = reg && (reg.h === hash || (!it.corrigido && reg.o === it.hash)); // corrigido antes e reimportado igual não é alteração
      const feito = feitos.get(it.chave), naReimpressao = naFila.some(j => j.reimpressao && j.imp?.comps.some(c => c.chave === it.chave));
      if (feito?.estado === "impresso" && !naReimpressao) return { ...it, hashFinal: hash, data: feito.em, acao: "impresso" };
      if (!reg && feito) return { ...it, hashFinal: hash, data: feito.em, acao: presente ? "igual" : "saiu" };
      return { ...it, hashFinal: hash, data: reg?.d || "", acao: !reg ? "novo" : mesmo ? (presente ? "igual" : "saiu") : presente ? "alterado" : "alteradoSaiu" };
    });
    const automaticos = itens.filter(i => i.acao === "novo" || i.acao === "alterado");
    const impressos = itens.filter(i => i.acao === "impresso"), sairam = itens.filter(i => i.acao === "saiu" || i.acao === "alteradoSaiu");
    // Mudou depois do PDF pronto: pode já ter ido para a impressora, então o operador decide.
    const depoisDoPdf = itens.some(i => i.acao === "alterado" && naFila.some(j => jaGerado(j) && j.imp?.comps.some(c => c.chave === i.chave)));
    const avisos = [];
    if (impressos.length) avisos.push(`${impressos.length === itens.length ? "Já impresso" : `Linha ${impressos.map(i => i.linha).join(", ")} já impressa`} em ${dia(impressos[0].data)}. Para reimprimir, use o Histórico.`);
    if (automaticos.length && manual) avisos.push("Já há um pedido com este código na fila, feito ou editado à mão. Marque se quiser importar assim mesmo.");
    else if (automaticos.length && feitoAMao) avisos.push(`Já há uma faixa deste código feita à mão, com ${feitoAMao.estado === "impresso" ? "impressão" : "PDF"} em ${dia(feitoAMao.em)}. Marque se quiser importar assim mesmo.`);
    if (depoisDoPdf) avisos.push("Mudou depois que o PDF foi gerado. Confira se já imprimiu antes de marcar.");
    if (!automaticos.length && sairam.length) avisos.push(`Já importado em ${dia(sairam[0].data)} e não está mais na fila.${sairam.some(i => feitos.get(i.chave)?.estado === "pdf") ? " O PDF foi gerado, mas não está marcado como impresso." : ""} Marque se quiser importar assim mesmo.`);
    return { ...p, itens, aviso: avisos.join(" "), impresso: impressos.length > 0, tudoIgual: itens.length > 0 && itens.every(i => i.acao === "igual" || i.acao === "impresso"),
      auto: p.estado === "pronto" && automaticos.length > 0 && !manual && !feitoAMao && !depoisDoPdf };
  });
}

/** Itens que entram se o pedido for marcado: os novos e alterados; sem eles, os que já saíram da fila (reimportar). */
export const itensQueEntram = p => {
  const a = p.itens.filter(i => i.acao === "novo" || i.acao === "alterado");
  return a.length ? a : p.itens.filter(i => i.acao !== "igual" && i.acao !== "impresso");
};

/** Põe os pedidos marcados na fila, um grupo por código e fonte, sem tocar nos outros. Devolve { fila, registro }. */
export function importarParaFila(fila, registro, marcados, opts, hoje, idBase = Date.now()) {
  const nova = fila.map(j => (j.imp ? { ...j, imp: { ...j.imp, comps: [...j.imp.comps] } } : j)), reg = { ...registro };
  const mexidos = new Set();
  let id = idBase;
  for (const p of marcados) {
    if (p.estado !== "pronto") continue;
    for (const it of itensQueEntram(p)) {
      const fonte = it.fonte || opts.nameFont, maiusculas = it.fonte ? it.maiusculas : fonte === "arialbd" ? false : opts.maiusculas ?? false;
      const comp = { chave: it.chave, sku: it.sku, comp: it.comp, nomes: it.nomes };
      const mesmo = j => j.imp && !j.imp.manual && j.imp.base === p.base && j.opts.nameFont === fonte && !!j.opts.maiusculas === maiusculas;
      let guardado = false;
      for (const j of nova.filter(x => x.imp)) {
        const k = j.imp.comps.findIndex(c => c.chave === it.chave);
        if (k < 0) continue;
        mexidos.add(j.id);
        if (mesmo(j)) { j.imp.comps[k] = comp; guardado = true; } else { j.imp.comps.splice(k, 1); if (j.imp.manual) j.imp.manual = false; }
      }
      if (!guardado) {
        let j = nova.find(x => mesmo(x) && !x.reimpressao && !jaGerado(x)); // PDF pronto não recebe item novo
        if (!j) {
          const { ptNomes, imp, antigo, pdfDe, reimp, preco, ...o } = opts; // eslint-disable-line no-unused-vars
          j = { id: id++, kind: "dtf", names: [], count: 0, imp: { base: p.base, comps: [] },
            opts: { ...o, orderCode: p.base, store: p.loja || o.store || "", nameFont: fonte, maiusculas, umaLinha: true, gap: o.gap === gapDaFonte(o.nameFont) ? gapDaFonte(fonte) : o.gap } };
          const ultimo = nova.findLastIndex(x => x.kind === "dtf" && lerCodigo(x.opts.orderCode)?.base === p.base);
          if (ultimo >= 0) nova.splice(ultimo + 1, 0, j); else nova.push(j);
        }
        j.imp.comps.push(comp); mexidos.add(j.id);
      }
      reg[it.chave] = { h: it.hashFinal, ...(it.corrigido ? { o: it.hash } : {}), c: it.cor, d: hoje };
    }
    for (const j of nova) if (j.imp?.base === p.base && mexidos.has(j.id)) { j.obs = p.obs.join(" · "); j.leva = p.leva.join(", "); }
  }
  const pronta = nova.map(j => {
    if (!mexidos.has(j.id)) return j;
    const names = j.imp.comps.flatMap(c => c.nomes);
    return { ...j, names, count: names.reduce((t, n) => t + n.qty, 0) };
  }).filter(j => !mexidos.has(j.id) || j.names.length);
  return { fila: pronta, registro: reg };
}

/** Esquece o que foi importado há mais de `dias` dias, para o navegador não encher. */
export function limparRegistro(registro, hoje, dias = 120) {
  const corte = new Date(new Date(`${hoje}T12:00:00Z`).getTime() - dias * 864e5).toISOString().slice(0, 10);
  return Object.fromEntries(Object.entries(registro).filter(([, r]) => r.d >= corte));
}
