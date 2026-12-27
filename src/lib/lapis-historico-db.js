// Histórico do Lápis DTF UV no IndexedDB do navegador: um registro por lote (PDF gerado).
const DB = "pencil_dtf_historico", STORE = "lotes";

const abrir = () => new Promise((ok, fail) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
  req.onsuccess = () => ok(req.result);
  req.onerror = () => fail(req.error);
});
const tx = async (modo, fn) => {
  const db = await abrir();
  return new Promise((ok, fail) => {
    const t = db.transaction(STORE, modo), r = {};
    fn(t.objectStore(STORE), r);
    t.oncomplete = () => { db.close(); ok(r.v); };
    t.onerror = t.onabort = () => { db.close(); fail(t.error || new Error("gravação interrompida")); };
  });
};

/** Todos os lotes, do mais novo para o mais antigo. */
export const lerLotes = () => tx("readonly", (s, r) => { const q = s.getAll(); q.onsuccess = () => { r.v = q.result.sort((a, b) => (a.em < b.em ? 1 : -1)); }; });
/**
 * Grava um lote novo e/ou altera lotes, tudo na mesma transação: `mudar` = [[id, lote => lote]].
 * Lê o registro na hora, para não desfazer o que outra aba do navegador marcou.
 */
export const gravar = ({ novo = null, mudar = [] }) => tx("readwrite", s => {
  if (novo) s.add(novo);
  for (const id of new Set(mudar.map(m => m[0]))) {
    const q = s.get(id);
    q.onsuccess = () => { if (q.result) s.put(mudar.filter(m => m[0] === id).reduce((l, [, f]) => f(l), q.result)); };
  }
});
