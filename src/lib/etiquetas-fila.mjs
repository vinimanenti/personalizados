// Fila das etiquetas escolares: uma lista simples de kits, na ordem de produção.
// Cada kit é uma cópia completa e ocupa uma coluna da faca. Funções puras (testáveis no Node).
import { ETIQUETAS_POR_KIT, KITS_POR_LOTE } from "./etiquetas-faca.mjs";
import { copiar, nomePlano } from "./etiquetas-layout.mjs";

export const novoId = () => globalThis.crypto?.randomUUID?.() || `k${Date.now()}${Math.random().toString(36).slice(2)}`;

// Dois kits do mesmo cliente viram dois registros independentes.
export function criarKits({ pedido, dados, config, descricao }, quantidade = 1, agora = Date.now()) {
  const grupo = novoId();
  return Array.from({ length: Math.max(1, Math.min(60, Math.floor(quantidade) || 1)) }, () => ({ id: novoId(), grupo, criadoEm: agora, selecionado: true, ...copiar({ pedido, dados, config, descricao }) }));
}
export const duplicarKit = (fila, id) => fila.flatMap(k => (k.id === id ? [k, { ...copiar(k), id: novoId() }] : [k]));

// Mesmo pedido: mesmo código; sem código, o que entrou junto na fila.
const chavePedido = k => (k.pedido.codigo ? `c:${k.pedido.codigo.trim().toUpperCase()}` : `g:${k.grupo}`);
export function kitsDoPedido(fila, kit) { const c = chavePedido(kit); return fila.filter(k => chavePedido(k) === c); }

// Números de lote: seguem em frente e pulam os já usados.
export function numerosDeLote(usados, quantos) {
  const ja = new Set(usados), saida = [];
  for (let n = 1; saida.length < quantos; n++) if (!ja.has(n)) saida.push(n);
  return saida;
}
export function montarLotes(fila, usados = []) {
  const prontos = fila.filter(k => k.selecionado !== false), grupos = [];
  for (let i = 0; i < prontos.length; i += KITS_POR_LOTE) grupos.push(prontos.slice(i, i + KITS_POR_LOTE));
  const numeros = numerosDeLote(usados, grupos.length);
  return grupos.map((kits, i) => ({ numero: numeros[i], kits, completo: kits.length === KITS_POR_LOTE, livres: KITS_POR_LOTE - kits.length, etiquetas: kits.length * ETIQUETAS_POR_KIT }));
}
export function resumoFila(fila) {
  const n = fila.filter(k => k.selecionado !== false).length, restantes = n % KITS_POR_LOTE;
  return { kits: fila.length, emEspera: fila.length - n, arquivos: Math.floor(n / KITS_POR_LOTE), restantes, livres: restantes ? KITS_POR_LOTE - restantes : 0, faltam: restantes ? KITS_POR_LOTE - restantes : n ? 0 : KITS_POR_LOTE, etiquetas: n * ETIQUETAS_POR_KIT };
}

// Lista: solta o kit antes de outro (ou no fim). Folha: troca duas posições, sem mexer no resto.
export function moverAntes(fila, id, destinoId) {
  const kit = fila.find(k => k.id === id);
  if (!kit || id === destinoId) return fila;
  const resto = fila.filter(k => k.id !== id), i = destinoId ? resto.findIndex(k => k.id === destinoId) : resto.length;
  return i < 0 ? fila : [...resto.slice(0, i), kit, ...resto.slice(i)];
}
export function trocar(fila, a, b) {
  const i = fila.findIndex(k => k.id === a), j = fila.findIndex(k => k.id === b);
  if (i < 0 || j < 0 || i === j) return fila;
  const saida = [...fila]; [saida[i], saida[j]] = [saida[j], saida[i]]; return saida;
}
// Lote com vaga: entra no fim dele. Lote cheio: troca com o último kit.
export function moverParaLote(fila, id, numero, usados = []) {
  const lote = montarLotes(fila, usados).find(l => l.numero === numero);
  if (!lote || lote.kits.some(k => k.id === id)) return fila;
  return lote.completo ? trocar(fila, id, lote.kits.at(-1).id) : moverAntes(fila.map(k => (k.id === id ? { ...k, selecionado: true } : k)), id, null);
}

export const numeroLote = n => String(n).padStart(3, "0");
export function dataArquivo(data = new Date()) { return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, "0")}-${String(data.getDate()).padStart(2, "0")}`; }
export const nomeArquivo = (numero, kits, data, sufixo = "") => `ESCOLARES_${dataArquivo(new Date(data))}_LOTE-${numeroLote(numero)}_${kits}-KITS${sufixo}`;

export const linhasRelatorio = lote => lote.kits.map((k, i) => k && { lote: numeroLote(lote.numero), data: new Date(lote.criadoEm).toLocaleDateString("pt-BR"), posicao: i + 1,
  codigo: k.pedido.codigo || "—", loja: k.pedido.loja || "—", sku: k.pedido.sku || "—", aluno: nomePlano(k.dados), tema: k.descricao.tema, quantidade: lote.kits.filter(o => o && chavePedido(o) === chavePedido(k)).length, obs: k.pedido.obs || "" }).filter(Boolean);
export function relatorioCsv(lotes) {
  // Fórmulas digitadas em campos livres não podem rodar no Excel.
  const campo = v => { const t = String(v); return `"${(/^[=+\-@\t]/u.test(t) ? `'${t}` : t).replace(/"/gu, '""')}"`; };
  const linhas = lotes.flatMap(linhasRelatorio).map(l => [l.lote, l.data, l.posicao, l.codigo, l.loja, l.sku, l.aluno, l.tema, l.quantidade, l.obs]);
  return `\uFEFF${[["Lote", "Data", "Posição do kit", "Código do pedido", "Loja", "SKU", "Aluno", "Tema", "Kits do pedido no lote", "Observações"], ...linhas].map(l => l.map(campo).join(";")).join("\r\n")}\r\n`;
}
