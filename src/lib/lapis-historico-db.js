// Históricos no IndexedDB do navegador. Lápis DTF UV: um registro por lote (PDF gerado).
// Lápis - Mesa de corte: um registro por cartela vendida (ver lapis-mesa-vendas.mjs).
const DTF = "pencil_dtf_historico", MESA = "pencil_mesa_vendas", STORE = "lotes";

const abrir = DB => new Promise((ok, fail) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
  req.onsuccess = () => ok(req.result);
  req.onerror = () => fail(req.error);
});
const tx = async (DB, modo, fn) => {
  const db = await abrir(DB);
  return new Promise((ok, fail) => {
    const t = db.transaction(STORE, modo), r = {};
    fn(t.objectStore(STORE), r);
    t.oncomplete = () => { db.close(); ok(r.v); };
    t.onerror = t.onabort = () => { db.close(); fail(t.error || new Error("gravação interrompida")); };
  });
};

/** Todos os lotes, do mais novo para o mais antigo. */
const ler = DB => tx(DB, "readonly", (s, r) => { const q = s.getAll(); q.onsuccess = () => { r.v = q.result.sort((a, b) => (a.em < b.em ? 1 : -1)); }; });
export const lerLotes = () => ler(DTF);
/**
 * Grava um lote novo e/ou altera lotes, tudo na mesma transação: `mudar` = [[id, lote => lote]].
 * Lê o registro na hora, para não desfazer o que outra aba do navegador marcou.
 */
const escrever = (DB, { novo = null, mudar = [], apagar = [] }) => tx(DB, "readwrite", s => {
  apagar.forEach(id => s.delete(id));
  if (novo) s.add(novo);
  for (const id of new Set(mudar.map(m => m[0]))) {
    const q = s.get(id);
    q.onsuccess = () => { if (q.result) s.put(mudar.filter(m => m[0] === id).reduce((l, [, f]) => f(l), q.result)); };
  }
});
export const gravar = o => escrever(DTF, o);

export const lerVendasMesa = () => ler(MESA);
export const gravarVendasMesa = o => escrever(MESA, o);
/** Lê e grava na mesma transação: `fn(existentes)` devolve { gravar: [registros], ... }, que também é o retorno. */
export const lancarVendasMesa = fn => tx(MESA, "readwrite", (s, r) => {
  const q = s.getAll();
  q.onsuccess = () => { r.v = fn(q.result); r.v.gravar.forEach(l => s.put(l)); };
});
