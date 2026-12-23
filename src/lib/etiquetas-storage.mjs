// Persistência das etiquetas escolares, no navegador como as outras filas do Studio.
// localStorage: fila, modelos, rascunho e preferências (só IDs e números, nunca imagens).
// IndexedDB: histórico de lotes, que cresce sem limite.
import { configValida } from "./etiquetas-layout.mjs";

const CHAVES = { fila: "ee_fila_v1", modelos: "ee_modelos_v1", rascunho: "ee_rascunho_v1", preferencias: "ee_preferencias_v1", lotes: "ee_lotes_usados_v1" };
export const CHAVE_FILA = CHAVES.fila;
const ler = (chave, reserva) => { try { return JSON.parse(localStorage.getItem(chave)) ?? reserva; } catch { return reserva; } };
// Devolve false se o navegador recusar (memória cheia, modo privado): a tela avisa o operador.
const gravar = (chave, valor) => { try { localStorage.setItem(chave, JSON.stringify(valor)); return true; } catch { return false; } };

const kitValido = k => Boolean(k?.id && k.dados && k.pedido && k.descricao && configValida(k.config));
export const lerFila = () => { const f = ler(CHAVES.fila, []); return Array.isArray(f) ? f.filter(kitValido) : []; };
export const gravarFila = fila => gravar(CHAVES.fila, fila);

// { padroes: { [varianteId]: config }, modelos: [{ id, nome, varianteId, config }] }
export function lerModelos() {
  const m = ler(CHAVES.modelos, {});
  return { padroes: Object.fromEntries(Object.entries(m.padroes || {}).filter(([, c]) => configValida(c))), modelos: (m.modelos || []).filter(x => x?.id && configValida(x.config)) };
}
export const gravarModelos = modelos => gravar(CHAVES.modelos, modelos);

export const lerRascunho = () => { const r = ler(CHAVES.rascunho, null); return r && configValida(r.config) ? r : null; };
export const gravarRascunho = rascunho => gravar(CHAVES.rascunho, rascunho);
export const lerPreferencias = () => ({ favoritos: [], recentes: [], escala: 24, loja: "", ...ler(CHAVES.preferencias, {}) });
export const gravarPreferencias = p => gravar(CHAVES.preferencias, p);
export const lerLotesUsados = () => { const l = ler(CHAVES.lotes, []); return Array.isArray(l) ? l.filter(Number.isInteger) : []; };
export const gravarLotesUsados = l => gravar(CHAVES.lotes, l);

/* ─── Histórico ─── */
const abrir = () => new Promise((ok, falha) => {
  const req = indexedDB.open("etiquetas_escolares", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("lotes", { keyPath: "id" });
  req.onsuccess = () => ok(req.result);
  req.onerror = () => falha(req.error);
});
const transacao = async (modo, fn) => {
  const db = await abrir();
  return new Promise((ok, falha) => {
    const t = db.transaction("lotes", modo), req = fn(t.objectStore("lotes"));
    t.oncomplete = () => { db.close(); ok(req?.result); };
    t.onerror = t.onabort = () => { db.close(); falha(t.error); };
  });
};
export const listarLotes = async () => (await transacao("readonly", s => s.getAll())).sort((a, b) => b.criadoEm - a.criadoEm || b.numero - a.numero);
export const salvarLote = lote => transacao("readwrite", s => s.put(lote));
export const apagarLote = id => transacao("readwrite", s => s.delete(id));
