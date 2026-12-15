import { useEffect, useRef, useCallback, useState } from 'react';
import type { PackedItem, UploadedImage, CanvasConfig } from '../types';

interface Props {
  items: PackedItem[];
  images: UploadedImage[];
  config: CanvasConfig;
  totalPacked: number;
  coverage: number;
  headerMm?: number; // altura do cabeçalho DTF no topo (0 = sem cabeçalho)
}

const imageCache = new Map<string, HTMLImageElement>();

function loadImage(src: string): Promise<HTMLImageElement> {
  if (imageCache.has(src)) return Promise.resolve(imageCache.get(src)!);
  return new Promise((res, rej) => {
    const el = new Image();
    el.onload = () => { imageCache.set(src, el); res(el); };
    el.onerror = rej;
    el.src = src;
  });
}

/** Draw a light checkerboard to represent transparency */
function drawCheckerboard(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const s = 12;
  for (let y = 0; y < h; y += s) {
    for (let x = 0; x < w; x += s) {
      ctx.fillStyle = ((x / s + y / s) % 2 === 0) ? '#f0f0f0' : '#d8d8d8';
      ctx.fillRect(x, y, s, s);
    }
  }
}

export function CanvasPreview({ items, images, config, totalPacked, coverage, headerMm = 0 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const drawId = useRef(0);
  const [showTransparent, setShowTransparent] = useState(false);

  const fullW = Math.round((config.widthMm / 25.4) * config.dpi);
  const fullH = Math.round((config.heightMm / 25.4) * config.dpi);

  const draw = useCallback(async () => {
    const myId = ++drawId.current;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || items.length === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const containerW = container.clientWidth - 48;
    const containerH = container.clientHeight - 48;
    const scale = Math.min(containerW / fullW, containerH / fullH, 1);
    const cssW = Math.round(fullW * scale);
    const cssH = Math.round(fullH * scale);

    canvas.width = cssW * dpr;
    canvas.height = cssH * dpr;
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;

    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Background: checkerboard (transparent simulation) or white
    if (showTransparent) {
      drawCheckerboard(ctx, cssW, cssH);
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cssW, cssH);
    }

    const imageMap = new Map(images.map((img) => [img.id, img]));
    const uniqueDataUrls = [...new Set(
      items.map((item) => imageMap.get(item.imageId)?.processedDataUrl).filter(Boolean) as string[]
    )];
    await Promise.allSettled(uniqueDataUrls.map(loadImage));

    if (myId !== drawId.current) return;

    // Cabeçalho DTF (só a indicação na prévia; no PDF sai a arte do cabeçalho de verdade).
    if (headerMm > 0) {
      const k = (config.dpi / 25.4) * scale, x0 = config.paddingMm * k, y0 = config.paddingMm * k;
      const w = (config.widthMm - 2 * config.paddingMm) * k, h = headerMm * k, bw = Math.max(1, 1.7 * k);
      const inks = ['#ec008c', '#fff200', '#00aeef', '#231f20'];
      inks.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(x0 + i * bw, y0, bw, h); ctx.fillRect(x0 + w - (4 - i) * bw, y0, bw, h); });
      ctx.fillStyle = '#231f20';
      ctx.font = `bold ${Math.max(7, h * 0.62)}px Montserrat, Arial, sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.fillText((config.store || '').toUpperCase(), x0 + w * 0.077, y0 + h / 2);
      ctx.fillText(config.orderCode || '', x0 + w * 0.331, y0 + h / 2);
      for (let i = 0; i < 46; i++) if ((i * 7) % 3 !== 0) ctx.fillRect(x0 + w * 0.52 + i * (w * 0.2 / 46), y0 + h * 0.14, Math.max(0.6, (w * 0.2 / 46) * ((i % 4) ? 0.5 : 0.9)), h * 0.73);
    }

    for (const item of items) {
      const imgData = imageMap.get(item.imageId);
      if (!imgData) continue;
      const el = imageCache.get(imgData.processedDataUrl);
      if (!el) continue;
      ctx.save();
      if (item.rotated) {
        ctx.translate((item.x + item.width) * scale, item.y * scale);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(el, 0, 0, item.height * scale, item.width * scale);
      } else {
        ctx.drawImage(el, item.x * scale, item.y * scale, item.width * scale, item.height * scale);
      }
      ctx.restore();
    }
  }, [items, images, fullW, fullH, showTransparent, headerMm, config.store, config.orderCode, config.paddingMm, config.widthMm, config.dpi]);

  useEffect(() => {
    if (items.length === 0) return;
    draw();
  }, [draw, items]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (items.length > 0) draw(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [draw, items]);

  const coverageClass = coverage >= 80 ? 'good' : coverage >= 50 ? 'ok' : 'low';

  return (
    <div className="preview-wrapper">
      <div className="preview-header">
        <span className="preview-title">Prévia</span>
        <span className="preview-meta">{config.widthMm} × {config.heightMm} mm · {config.dpi} DPI</span>
        {totalPacked > 0 && (
          <>
            <span className="preview-count">{totalPacked} adesivos</span>
            <span className={`preview-coverage coverage-${coverageClass}`}>
              Aproveitamento {coverage}%
            </span>
          </>
        )}
        <div className="preview-bg-toggle" title="Trocar fundo da prévia">
          <button
            className={`bg-toggle-btn${!showTransparent ? ' active' : ''}`}
            onClick={() => setShowTransparent(false)}
          >
            Branco
          </button>
          <button
            className={`bg-toggle-btn${showTransparent ? ' active' : ''}`}
            onClick={() => setShowTransparent(true)}
          >
            Transparente
          </button>
        </div>
      </div>
      <div ref={containerRef} className="preview-canvas-container">
        {items.length === 0 ? (
          <div className="preview-empty">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1">
              <rect x="3" y="3" width="18" height="18" rx="2"/>
              <path d="M3 9h18M9 21V9"/>
            </svg>
            <p>Envie imagens para ver a montagem</p>
          </div>
        ) : (
          <canvas ref={canvasRef} className="preview-canvas" />
        )}
      </div>
    </div>
  );
}
