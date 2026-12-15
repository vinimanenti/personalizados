import { useState, useEffect, useCallback } from 'react';
import { ImageUploader } from './components/ImageUploader';
import { ImageCard } from './components/ImageCard';
import { CanvasSettings } from './components/CanvasSettings';
import { CanvasPreview } from './components/CanvasPreview';
import { ExportPanel } from './components/ExportPanel';
import type { UploadedImage, CanvasConfig, PackedItem } from './types';
import { trimTransparentEdges, hasTransparency, getImageDimensions } from './utils/trimTransparency';
import { packRects } from './utils/maxrects';
import { headerSpaceMm, buildDtfPdf } from './utils/dtfPdf';
import { listJobs, putJob, deleteJob, clearJobs, type QueueJob } from './utils/queueStore';
import { renderToCanvas } from './utils/canvasExport';
import { listArts, saveArt, deleteArt, type SavedArt } from './utils/artLibrary';
import './packsticker.css';

const DEFAULT_CONFIG: CanvasConfig = {
  paperSize: '12cm', // rolo DTF de 29 cm; 12 cm de altura
  widthMm: 290,
  heightMm: 120,
  dpi: 300,
  paddingMm: 5,
  spacingMm: 2,
  rotateAllowed: true,
  fillMode: 'balanced',
  orderCode: '',
  store: '',
  whiteLayer: true,
  varnishLayer: true,
};
const STORES = ['TR Etiquetas', 'Casa do Condi', 'VM Adesivos', 'IG Stickers'];
const HEADER_GAP_MM = 2; // espaço entre o cabeçalho DTF e os adesivos

const hasHeader = (c: CanvasConfig) => !!(c.orderCode.trim() || c.store.trim());

function mmToPx(mm: number, dpi: number) {
  return (mm / 25.4) * dpi;
}

function nanoid() {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Round-robin interleave: A0 B0 C0 A1 B1 C1 ...
 * preserves per-image target counts faithfully.
 * Pass to packRects with preserveOrder=true so no image type is starved.
 */
function buildRoundRobin(
  entries: { id: string; w: number; h: number; targetCopies: number }[]
): { id: string; copyIndex: number; w: number; h: number }[] {
  const result: { id: string; copyIndex: number; w: number; h: number }[] = [];
  const maxRounds = Math.max(...entries.map((e) => e.targetCopies), 0);
  for (let round = 0; round < maxRounds; round++) {
    for (const e of entries) {
      if (round < e.targetCopies) {
        result.push({ id: e.id, copyIndex: round, w: e.w, h: e.h });
      }
    }
  }
  return result;
}

/**
 * Weighted interleave for fill mode — priority = (c + 0.5) / targetCopies.
 * Maintains proportional representation; packed with area-sort.
 */
function buildWeightedItems(
  entries: { id: string; w: number; h: number; targetCopies: number }[]
): { id: string; copyIndex: number; w: number; h: number }[] {
  type Item = { id: string; copyIndex: number; w: number; h: number; priority: number };
  const all: Item[] = [];
  for (const e of entries) {
    for (let c = 0; c < e.targetCopies; c++) {
      all.push({ id: e.id, copyIndex: c, w: e.w, h: e.h, priority: (c + 0.5) / e.targetCopies });
    }
  }
  all.sort((a, b) => a.priority - b.priority);
  return all;
}

// Aba "Montar Adesivos" do Sticker Studio — adaptado do PackSticker (MIT © iriskumi,
// https://github.com/iriskumi/pack-sticker), traduzido e com o CSS preso em .packsticker.
export default function PackSticker() {
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [config, setConfig] = useState<CanvasConfig>(DEFAULT_CONFIG);
  const [packedItems, setPackedItems] = useState<PackedItem[]>([]);
  const [packedCounts, setPackedCounts] = useState<Map<string, number>>(new Map());
  const [recommendedCopies, setRecommendedCopies] = useState<Map<string, number>>(new Map());
  const [coverage, setCoverage] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const fullW = Math.round((config.widthMm / 25.4) * config.dpi);
  const fullH = Math.round((config.heightMm / 25.4) * config.dpi);

  useEffect(() => {
    const readyImages = images.filter((img) => !img.isProcessing && img.naturalWidth > 0);
    if (readyImages.length === 0) {
      setPackedItems([]);
      setPackedCounts(new Map());
      setRecommendedCopies(new Map());
      setCoverage(0);
      return;
    }

    const binW = mmToPx(config.widthMm - config.paddingMm * 2, config.dpi);
    // Com pedido ou loja, o cabeçalho DTF ocupa o topo da folha e a montagem começa abaixo dele.
    const headerMm = hasHeader(config) ? headerSpaceMm(config.widthMm, config.paddingMm, HEADER_GAP_MM) : 0;
    const binH = mmToPx(config.heightMm - config.paddingMm * 2 - headerMm, config.dpi);
    const padX = mmToPx(config.paddingMm, config.dpi);
    const padY = mmToPx(config.paddingMm + headerMm, config.dpi);
    const spacing = mmToPx(config.spacingMm, config.dpi);
    const binArea = binW * binH;
    const N = readyImages.length;

    const imgSizes = readyImages.map((img) => {
      const pw = mmToPx(img.targetWidthCm * 10, config.dpi);
      const aspect = img.naturalHeight / img.naturalWidth;
      const ph = pw * aspect;
      return { img, pw: Math.round(pw), ph: Math.round(ph) };
    });

    // Compute recommended balanced copies for each image
    // Each image should occupy 1/N of the bin area
    const fairShareArea = binArea / N;
    const recMap = new Map<string, number>();
    for (const { img, pw, ph } of imgSizes) {
      const imgArea = (pw + spacing) * (ph + spacing);
      const rec = imgArea > 0 ? Math.max(1, Math.round(fairShareArea / imgArea)) : 1;
      recMap.set(img.id, rec);
    }
    setRecommendedCopies(recMap);

    let inputItems: { id: string; copyIndex: number; w: number; h: number }[];
    let preserveOrder = false;

    if (config.fillMode === 'fill') {
      // Maximise quantity — area-sorted greedy packing
      const entries = imgSizes.map(({ img, pw, ph }) => {
        const imgArea = (pw + spacing) * (ph + spacing);
        const maxCopies = imgArea > 0 ? Math.ceil(binArea / imgArea) * 2 + 5 : 5;
        return { id: img.id, w: Math.round(pw + spacing), h: Math.round(ph + spacing), targetCopies: maxCopies };
      });
      inputItems = buildWeightedItems(entries);

    } else if (config.fillMode === 'balanced') {
      // Equal area share — round-robin, preserve order so no image is starved
      // If user set a per-image balancedCopies override, use that; else use auto recommendation
      preserveOrder = true;
      const entries = imgSizes.map(({ img, pw, ph }) => {
        const rec = recMap.get(img.id)!;
        const userOverride = img.balancedCopies; // 0 means "use auto"
        // User override is exact; auto gets a small buffer (+30%) for better gap-filling
        const targetCopies = userOverride > 0
          ? userOverride
          : Math.max(1, Math.round(rec * 1.3));
        return { id: img.id, w: Math.round(pw + spacing), h: Math.round(ph + spacing), targetCopies };
      });
      inputItems = buildRoundRobin(entries);

    } else {
      // Manual
      inputItems = imgSizes.flatMap(({ img, pw, ph }) =>
        Array.from({ length: img.copies }, (_, ci) => ({
          id: img.id,
          copyIndex: ci,
          w: Math.round(pw + spacing),
          h: Math.round(ph + spacing),
        }))
      );
    }

    const placed = packRects(inputItems, binW, binH, config.rotateAllowed, preserveOrder);

    const packed: PackedItem[] = placed.map((p) => ({
      imageId: p.id,
      copyIndex: p.copyIndex,
      x: Math.round(p.x + padX),
      y: Math.round(p.y + padY),
      width: Math.round(p.w - spacing),
      height: Math.round(p.h - spacing),
      rotated: p.rotated,
    }));

    const counts = new Map<string, number>();
    let packedArea = 0;
    for (const p of packed) {
      counts.set(p.imageId, (counts.get(p.imageId) || 0) + 1);
      packedArea += p.width * p.height;
    }

    setPackedItems(packed);
    setPackedCounts(counts);
    setCoverage(Math.round((packedArea / (fullW * fullH)) * 100));
  }, [images, config, fullW, fullH]);

  const handleFiles = useCallback(async (files: File[]) => {
    const newImages: UploadedImage[] = files.map((f) => ({
      id: nanoid(),
      file: f,
      originalDataUrl: '',
      processedDataUrl: '',
      naturalWidth: 0,
      naturalHeight: 0,
      targetWidthCm: 5,
      isProcessing: true,
      copies: 1,
      balancedCopies: 0,
      bgQuality: 'high',
      hasTransparency: false,
    }));

    setImages((prev) => [...prev, ...newImages]);

    for (const img of newImages) {
      const reader = new FileReader();
      reader.onload = async (e) => {
        const dataUrl = e.target!.result as string;
        try {
          const transparent = await hasTransparency(dataUrl);
          let processed = dataUrl;
          if (transparent) {
            processed = await trimTransparentEdges(dataUrl);
          }
          const dims = await getImageDimensions(processed);
          setImages((prev) =>
            prev.map((im) =>
              im.id === img.id
                ? {
                    ...im,
                    originalDataUrl: dataUrl,
                    processedDataUrl: processed,
                    naturalWidth: dims.width,
                    naturalHeight: dims.height,
                    hasTransparency: transparent,
                    isProcessing: false,
                  }
                : im
            )
          );
        } catch {
          setImages((prev) => prev.filter((im) => im.id !== img.id));
        }
      };
      reader.readAsDataURL(img.file);
    }
  }, []);

  const handleUpdate = useCallback((id: string, changes: Partial<UploadedImage>) => {
    setImages((prev) => prev.map((img) => (img.id === id ? { ...img, ...changes } : img)));
  }, []);

  const handleRemove = useCallback((id: string) => {
    setImages((prev) => prev.filter((img) => img.id !== id));
  }, []);

  // Biblioteca de artes aprovadas (IndexedDB deste navegador): reusar não chama a IA.
  const [arts, setArts] = useState<SavedArt[]>([]);
  const [libMsg, setLibMsg] = useState('');
  const reloadArts = useCallback(() => { listArts().then(setArts).catch(() => setArts([])); }, []);
  useEffect(() => { reloadArts(); }, [reloadArts]);
  const flash = (m: string) => { setLibMsg(m); setTimeout(() => setLibMsg(''), 3000); };
  const storeArt = useCallback(async (name: string, dataUrl: string, source: 'ia' | 'manual') => {
    const dims = await getImageDimensions(dataUrl);
    await saveArt({ name, dataUrl, width: dims.width, height: dims.height, source });
    reloadArts();
    flash(`"${name}" salva na biblioteca.`);
  }, [reloadArts]);
  const handleSaveArt = useCallback(async (id: string) => {
    const img = images.find((i) => i.id === id);
    if (!img) return;
    try { await storeArt(img.file.name.replace(/\.[a-z0-9]+$/i, ''), img.processedDataUrl, 'manual'); }
    catch { alert('Não consegui salvar na biblioteca deste navegador.'); }
  }, [images, storeArt]);
  const useSavedArt = useCallback((art: SavedArt) => {
    const file = new File([], `${art.name}.png`, { type: 'image/png' });
    setImages((prev) => [...prev, {
      id: nanoid(), file, originalDataUrl: art.dataUrl, processedDataUrl: art.dataUrl,
      naturalWidth: art.width, naturalHeight: art.height, targetWidthCm: 5, isProcessing: false,
      copies: 1, balancedCopies: 0, bgQuality: 'high', hasTransparency: true,
    }]);
  }, []);
  const removeSavedArt = useCallback(async (art: SavedArt) => {
    if (!window.confirm(`Apagar "${art.name}" da biblioteca?`)) return;
    await deleteArt(art.id); reloadArts();
  }, [reloadArts]);

  // Troca a imagem pela versão recriada com IA (guarda a anterior para "Voltar à anterior").
  const handleApplyAi = useCallback(async (id: string, dataUrl: string) => {
    setImages((prev) => prev.map((i) => (i.id === id ? { ...i, isProcessing: true } : i)));
    try {
      const transparent = await hasTransparency(dataUrl);
      const processed = transparent ? await trimTransparentEdges(dataUrl) : dataUrl;
      const dims = await getImageDimensions(processed);
      const name = (images.find((i) => i.id === id)?.file.name || 'arte').replace(/\.[a-z0-9]+$/i, '');
      setImages((prev) => prev.map((i) => (i.id === id ? {
        ...i, previousDataUrl: i.processedDataUrl, originalDataUrl: dataUrl, processedDataUrl: processed,
        naturalWidth: dims.width, naturalHeight: dims.height, hasTransparency: transparent, isProcessing: false,
      } : i)));
      // PNG aprovado vai para a biblioteca: reusar depois não chama a IA.
      try { await storeArt(`${name} (IA)`, processed, 'ia'); } catch { /* biblioteca indisponível: segue sem salvar */ }
    } catch {
      alert('Não consegui usar a imagem da IA.');
      setImages((prev) => prev.map((i) => (i.id === id ? { ...i, isProcessing: false } : i)));
    }
  }, [images, storeArt]);

  const handleRevertAi = useCallback(async (id: string) => {
    const img = images.find((i) => i.id === id);
    if (!img?.previousDataUrl) return;
    const prev = img.previousDataUrl;
    const dims = await getImageDimensions(prev);
    const transparent = await hasTransparency(prev);
    setImages((all) => all.map((i) => (i.id === id ? {
      ...i, processedDataUrl: prev, originalDataUrl: prev, previousDataUrl: undefined,
      naturalWidth: dims.width, naturalHeight: dims.height, hasTransparency: transparent,
    } : i)));
  }, [images]);

  // Limpar sem IA aprovado na pré-visualização grande (o processamento roda no navegador, sem API).
  const handleCleanApply = useCallback(async (id: string, out: string) => {
    const dims = await getImageDimensions(out);
    setImages((prev) => prev.map((i) => (i.id === id ? {
      ...i, previousDataUrl: i.processedDataUrl, processedDataUrl: out, originalDataUrl: i.originalDataUrl || out,
      naturalWidth: dims.width, naturalHeight: dims.height, hasTransparency: true,
    } : i)));
  }, []);

  // ─── Fila (igual às abas Etiquetas Nome / Lápis DTF UV): cada pedido montado espera o PDF único ───
  const [queue, setQueue] = useState<QueueJob[]>([]);
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueMsg, setQueueMsg] = useState('');
  const reloadQueue = useCallback(() => { listJobs().then(setQueue).catch(() => setQueue([])); }, []);
  useEffect(() => { reloadQueue(); }, [reloadQueue]);
  const pxToMm = (px: number) => (px / config.dpi) * 25.4;
  const currentJob = useCallback(async (): Promise<QueueJob> => {
    const imageMap = new Map(images.map((i) => [i.id, i]));
    const used = [...new Set(packedItems.map((p) => p.imageId))].filter((id) => imageMap.has(id));
    const imagesRec: Record<string, string> = {};
    used.forEach((id) => { imagesRec[id] = imageMap.get(id)!.processedDataUrl; });
    const thumbCanvas = await renderToCanvas(packedItems, images, config).catch(() => null);
    let thumb = '';
    if (thumbCanvas) {
      const t = document.createElement('canvas'), k = Math.min(1, 360 / thumbCanvas.width);
      t.width = Math.round(thumbCanvas.width * k); t.height = Math.round(thumbCanvas.height * k);
      const tc = t.getContext('2d')!; tc.fillStyle = '#fff'; tc.fillRect(0, 0, t.width, t.height); tc.drawImage(thumbCanvas, 0, 0, t.width, t.height);
      thumb = t.toDataURL('image/jpeg', 0.7);
    }
    return {
      id: nanoid(), createdAt: Date.now(),
      orderCode: config.orderCode.trim(), store: config.store.trim(),
      widthMm: config.widthMm, heightMm: config.heightMm, paddingMm: config.paddingMm,
      items: packedItems.filter((p) => imageMap.has(p.imageId)).map((p) => ({ key: p.imageId, x: pxToMm(p.x), y: pxToMm(p.y), w: pxToMm(p.width), h: pxToMm(p.height), rot: p.rotated })),
      images: imagesRec, count: packedItems.length, thumb,
      source: {
        config: { ...config },
        images: images.filter((i) => !i.isProcessing && i.processedDataUrl).map((i) => ({
          id: i.id, name: i.file.name, dataUrl: i.processedDataUrl,
          targetWidthCm: i.targetWidthCm, copies: i.copies, balancedCopies: i.balancedCopies,
        })),
      },
    };
  }, [images, packedItems, config]); // eslint-disable-line react-hooks/exhaustive-deps
  // Pedido da fila aberto para correção: "Salvar alterações" troca ele no mesmo lugar da fila.
  const [editing, setEditing] = useState<{ id: string; createdAt: number; orderCode: string } | null>(null);
  const resetMontagem = useCallback(() => {
    setImages([]);
    setConfig((c) => ({ ...c, orderCode: '', store: '' }));
  }, []);
  const editJob = useCallback(async (job: QueueJob) => {
    if (images.length && !window.confirm('Abrir este pedido da fila para corrigir? A montagem atual (que ainda não foi para a fila) será descartada.')) return;
    let list: UploadedImage[];
    if (job.source) {
      list = await Promise.all(job.source.images.map(async (s) => {
        const dims = await getImageDimensions(s.dataUrl);
        return {
          id: s.id, file: new File([], s.name, { type: 'image/png' }), originalDataUrl: s.dataUrl, processedDataUrl: s.dataUrl,
          naturalWidth: dims.width, naturalHeight: dims.height, targetWidthCm: s.targetWidthCm, isProcessing: false,
          copies: s.copies, balancedCopies: s.balancedCopies, bgQuality: 'high' as const, hasTransparency: await hasTransparency(s.dataUrl).catch(() => true),
        };
      }));
      setConfig((c) => ({ ...c, ...(job.source!.config as Partial<CanvasConfig>), orderCode: job.orderCode, store: job.store }));
    } else {
      // Pedido antigo (sem as medidas guardadas): recria pelas cópias da folha, no modo Manual.
      list = await Promise.all(Object.entries(job.images).map(async ([key, url]) => {
        const its = job.items.filter((i) => i.key === key);
        const dims = await getImageDimensions(url);
        const wMm = its.length ? (its[0].rot ? its[0].h : its[0].w) : 50;
        return {
          id: key, file: new File([], `${key}.png`, { type: 'image/png' }), originalDataUrl: url, processedDataUrl: url,
          naturalWidth: dims.width, naturalHeight: dims.height, targetWidthCm: Math.round(wMm) / 10, isProcessing: false,
          copies: Math.max(1, its.length), balancedCopies: 0, bgQuality: 'high' as const, hasTransparency: true,
        };
      }));
      setConfig((c) => ({ ...c, fillMode: 'manual', paperSize: 'custom', widthMm: job.widthMm, heightMm: job.heightMm, paddingMm: job.paddingMm, orderCode: job.orderCode, store: job.store }));
    }
    setImages(list);
    setEditing({ id: job.id, createdAt: job.createdAt, orderCode: job.orderCode });
  }, [images.length]);
  const cancelEdit = useCallback(() => { setEditing(null); resetMontagem(); }, [resetMontagem]);

  const addToQueue = useCallback(async () => {
    if (!packedItems.length) return;
    if (!config.orderCode.trim() && !window.confirm('Sem código do pedido: a folha vai sem cabeçalho de separação. Adicionar assim mesmo?')) return;
    try {
      const job = await currentJob();
      if (editing) { job.id = editing.id; job.createdAt = editing.createdAt; } // mesmo lugar na fila
      await putJob(job);
      reloadQueue();
      setQueueMsg(`Pedido ${config.orderCode || 'sem código'} ${editing ? 'atualizado na fila' : 'adicionado à fila'}.`);
      setEditing(null);
      // Zera para o próximo pedido: tira as imagens e limpa pedido e loja (a folha e as camadas continuam).
      resetMontagem();
      setTimeout(() => setQueueMsg(''), 3000);
    } catch { alert('Não consegui guardar na fila deste navegador.'); }
  }, [packedItems, config, currentJob, reloadQueue, editing]);
  const moveJob = useCallback(async (i: number, d: number) => {
    const q = [...queue]; const j = i + d;
    if (j < 0 || j >= q.length) return;
    const a = q[i].createdAt; q[i].createdAt = q[j].createdAt; q[j].createdAt = a;
    await putJob(q[i]); await putJob(q[j]); reloadQueue();
  }, [queue, reloadQueue]);
  const removeJob = useCallback(async (id: string) => {
    await deleteJob(id); reloadQueue();
    if (editing?.id === id) setEditing(null);
  }, [reloadQueue, editing]);
  const clearQueue = useCallback(async () => {
    if (!window.confirm('Limpar a fila de impressão?')) return;
    await clearJobs(); reloadQueue();
  }, [reloadQueue]);
  const download = (bytes: Uint8Array, name: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const dtfOpts = { white: config.whiteLayer, varnish: config.varnishLayer };
  const generateQueuePdf = useCallback(async () => {
    setQueueBusy(true);
    try { download(await buildDtfPdf(queue, dtfOpts), `fila-montar-adesivos-${stamp()}.pdf`); }
    catch (e) { alert(`Erro ao gerar PDF: ${(e as Error).message}`); }
    finally { setQueueBusy(false); }
  }, [queue, config.whiteLayer, config.varnishLayer]); // eslint-disable-line react-hooks/exhaustive-deps
  const exportCurrentDtf = useCallback(async () => {
    const job = await currentJob();
    download(await buildDtfPdf([job], dtfOpts), `adesivos-${job.orderCode || stamp()}.pdf`);
  }, [currentJob, config.whiteLayer, config.varnishLayer]); // eslint-disable-line react-hooks/exhaustive-deps
  const queueHeightCm = queue.reduce((h, j, i) => h + j.heightMm + (i ? 6 : 0), 0) / 10;

  const totalPacked = packedItems.length;

  return (
    <div className="packsticker" style={{ height: 'calc(100vh - 150px)', minHeight: 620, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--brd, #2d2d42)' }}>
    <div className="app">
      <header className="app-header">
        <div className="header-left">
          <button className="sidebar-toggle" onClick={() => setSidebarOpen((v) => !v)} aria-label="Mostrar/ocultar painel">
            <span /><span /><span />
          </button>
          <div className="logo">
            <svg width="28" height="28" viewBox="0 0 32 32" fill="none">
              <rect x="2" y="2" width="28" height="28" rx="6" fill="#7c6ef0"/>
              <rect x="7" y="7" width="8" height="8" rx="2" fill="white" opacity="0.9"/>
              <rect x="17" y="7" width="8" height="5" rx="1.5" fill="white" opacity="0.7"/>
              <rect x="7" y="17" width="5" height="8" rx="1.5" fill="white" opacity="0.7"/>
              <rect x="14" y="14" width="11" height="11" rx="2" fill="white" opacity="0.9"/>
            </svg>
            <span className="logo-text">Montar Adesivos</span>
            <a href="https://github.com/iriskumi/pack-sticker" target="_blank" rel="noreferrer" style={{ fontSize: 11, color: 'var(--text-sidebar-muted)', marginLeft: 4 }}>baseado no PackSticker</a>
          </div>
        </div>
        <div className="header-right">
          {totalPacked > 0 && (
            <div className="header-stats">
              <span className="header-stat">{totalPacked} adesivos</span>
              <span className={`header-coverage coverage-${coverage >= 80 ? 'good' : coverage >= 50 ? 'ok' : 'low'}`}>
                Aproveitamento {coverage}%
              </span>
            </div>
          )}
          <ExportPanel items={packedItems} images={images} config={config} disabled={packedItems.length === 0} onPdf={exportCurrentDtf} />
        </div>
      </header>

      <div className="app-body">
        <aside className={`sidebar${sidebarOpen ? ' open' : ' closed'}`}>
          <div className="sidebar-inner">
            <div className="sidebar-section order-section">
              <h3 className="section-title">Pedido</h3>
              <div className="settings-grid">
                <div className="field-group">
                  <label>Código do pedido</label>
                  <input value={config.orderCode} onChange={(e) => setConfig({ ...config, orderCode: e.target.value })} placeholder="ex.: 2612079X8HN991" />
                </div>
                <div className="field-group">
                  <label>Loja</label>
                  <input list="ps-lojas" value={config.store} onChange={(e) => setConfig({ ...config, store: e.target.value })} placeholder="Loja" />
                  <datalist id="ps-lojas">{STORES.map((s) => <option key={s} value={s} />)}</datalist>
                </div>
              </div>
              <p className="order-hint">Vão no cabeçalho DTF da folha (barras de cor, loja, pedido e código de barras).</p>
              <div className="layer-toggles">
                <label><input type="checkbox" checked={config.whiteLayer} onChange={(e) => setConfig({ ...config, whiteLayer: e.target.checked })} /> Máscara Branco</label>
                <label><input type="checkbox" checked={config.varnishLayer} onChange={(e) => setConfig({ ...config, varnishLayer: e.target.checked })} /> Máscara Verniz</label>
              </div>
            </div>
            <div className="divider" />
            <CanvasSettings config={config} onChange={setConfig} />
            <div className="divider" />
            <div className="sidebar-section">
              <h3 className="section-title">Imagens</h3>
              <ImageUploader onFiles={handleFiles} />
              <div className="art-library">
                <div className="art-library-head">
                  <span>Biblioteca de artes ({arts.length})</span>
                  {libMsg && <span className="art-library-msg">{libMsg}</span>}
                </div>
                {arts.length === 0
                  ? <p className="art-library-empty">Artes aprovadas da IA (e as que você salvar) ficam aqui para reusar sem gastar crédito.</p>
                  : <div className="art-library-grid">
                      {arts.map((a) => (
                        <div key={a.id} className="art-library-item" title={`${a.name} · ${a.width}×${a.height}px`}>
                          <img src={a.dataUrl} alt={a.name} />
                          <span className="art-library-name">{a.name}</span>
                          <div className="art-library-actions">
                            <button className="btn-sm btn-primary-ai" onClick={() => useSavedArt(a)}>Usar</button>
                            <button className="btn-sm btn-danger" onClick={() => removeSavedArt(a)} title="Apagar da biblioteca">✕</button>
                          </div>
                        </div>
                      ))}
                    </div>}
              </div>
              {images.length > 0 && (
                <div className="image-list">
                  {images.map((img) => (
                    <ImageCard
                      key={img.id}
                      image={img}
                      fillMode={config.fillMode}
                      packedCount={packedCounts.get(img.id) || 0}
                      recommendedCount={recommendedCopies.get(img.id) || 0}
                      onUpdate={handleUpdate}
                      onRemove={handleRemove}
                      onCleanApply={handleCleanApply}
                      onSaveArt={handleSaveArt}
                      onApplyAi={handleApplyAi}
                      onRevertAi={handleRevertAi}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </aside>

        <main className="main-area">
          <CanvasPreview
            items={packedItems}
            images={images}
            config={config}
            totalPacked={totalPacked}
            coverage={coverage}
            headerMm={hasHeader(config) ? headerSpaceMm(config.widthMm, config.paddingMm, HEADER_GAP_MM) - HEADER_GAP_MM : 0}
          />
          <section className="queue-panel">
            <div className="queue-head">
              <strong>Fila de impressão ({queue.length})</strong>
              {queue.length > 0 && <span className="queue-sub">PDF único com {(config.widthMm / 10).toFixed(1)} × {queueHeightCm.toFixed(1)} cm</span>}
              {queueMsg && <span className="queue-msg">{queueMsg}</span>}
              {editing && <span className="edit-banner">Corrigindo o pedido {editing.orderCode || 'sem código'} — mude o que precisar e clique em "Salvar alterações"</span>}
              <span style={{ flex: 1 }} />
              {editing && <button className="btn-sm btn-secondary" onClick={cancelEdit}>Cancelar correção</button>}
              <button className="btn-sm btn-primary-ai" onClick={addToQueue} disabled={!packedItems.length}>{editing ? '✓ Salvar alterações' : '+ Adicionar à fila'}</button>
              {queue.length > 0 && <button className="btn-sm btn-secondary" onClick={clearQueue}>Limpar fila</button>}
              <button className="btn-sm btn-primary-ai" onClick={generateQueuePdf} disabled={!queue.length || queueBusy}>{queueBusy ? 'Gerando…' : 'Gerar PDF único'}</button>
            </div>
            {!queue.length
              ? <p className="queue-empty">Monte um pedido e clique em "+ Adicionar à fila". No fim, "Gerar PDF único" junta todos, um embaixo do outro, com cabeçalho e máscaras Branco e Verniz.</p>
              : <div className="queue-list">
                  {queue.map((j, i) => (
                    <div key={j.id} className={`queue-item${editing?.id === j.id ? ' editing' : ''}`}>
                      {j.thumb && <img src={j.thumb} alt="" />}
                      <div className="queue-info">
                        <span className="queue-code">{j.orderCode || 'sem código'}</span>
                        <span className="queue-meta">{j.store || '—'} · {(j.widthMm / 10).toFixed(1)} × {(j.heightMm / 10).toFixed(1)} cm · {j.count} adesivos</span>
                      </div>
                      <button className="btn-sm btn-secondary" disabled={i === 0} onClick={() => moveJob(i, -1)} title="Subir">↑</button>
                      <button className="btn-sm btn-secondary" disabled={i === queue.length - 1} onClick={() => moveJob(i, 1)} title="Descer">↓</button>
                      {editing?.id === j.id
                        ? <span className="queue-editing">corrigindo…</span>
                        : <button className="btn-sm btn-secondary" onClick={() => editJob(j)} title="Abrir este pedido para corrigir">✎ Editar</button>}
                      <button className="btn-sm btn-danger" onClick={() => removeJob(j.id)} title="Tirar da fila">✕</button>
                    </div>
                  ))}
                </div>}
          </section>
        </main>
      </div>
    </div>
    </div>
  );
}
