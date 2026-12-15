// Artes aprovadas (PNG) guardadas neste navegador (IndexedDB) para reusar na cartela sem chamar a IA de novo.
export interface SavedArt { id: string; name: string; dataUrl: string; width: number; height: number; createdAt: number; source: 'ia' | 'manual' }

const DB = 'montar-adesivos', STORE = 'artes';
// v2: + 'fila' (pedidos montados esperando o PDF único, ver queueStore.ts)
export function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
      if (!r.result.objectStoreNames.contains('fila')) r.result.createObjectStore('fila', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((res, rej) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
export async function listArts(): Promise<SavedArt[]> {
  const all = await tx<SavedArt[]>('readonly', s => s.getAll() as IDBRequest<SavedArt[]>);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
export async function saveArt(art: Omit<SavedArt, 'id' | 'createdAt'>): Promise<SavedArt> {
  const full: SavedArt = { ...art, id: Math.random().toString(36).slice(2, 10), createdAt: Date.now() };
  await tx('readwrite', s => s.put(full));
  return full;
}
export async function deleteArt(id: string): Promise<void> { await tx('readwrite', s => s.delete(id)); }
