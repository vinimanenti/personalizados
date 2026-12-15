// Fila da aba Montar Adesivos: cada pedido montado fica guardado neste navegador (IndexedDB) até
// gerar o PDF único, como a fila das abas Etiquetas Nome e Lápis DTF UV.
import { openDb } from './artLibrary';

export interface QueueItem { key: string; x: number; y: number; w: number; h: number; rot: boolean } // mm na folha
export interface QueueJob {
  id: string; createdAt: number;
  orderCode: string; store: string;
  widthMm: number; heightMm: number; paddingMm: number;
  items: QueueItem[];
  images: Record<string, string>; // key → PNG/JPG (data URL)
  count: number; thumb: string;
  // Para voltar e corrigir o pedido: as artes com as medidas/quantidades e a configuração da montagem.
  source?: {
    config: Record<string, unknown>;
    images: { id: string; name: string; dataUrl: string; targetWidthCm: number; copies: number; balancedCopies: number }[];
  };
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((res, rej) => {
    const req = fn(db.transaction('fila', mode).objectStore('fila'));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
export async function listJobs(): Promise<QueueJob[]> {
  const all = await tx<QueueJob[]>('readonly', (s) => s.getAll() as IDBRequest<QueueJob[]>);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}
export async function putJob(job: QueueJob) { await tx('readwrite', (s) => s.put(job)); }
export async function deleteJob(id: string) { await tx('readwrite', (s) => s.delete(id)); }
export async function clearJobs() { await tx('readwrite', (s) => s.clear()); }
