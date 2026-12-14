// Pré-visualização grande do "Limpar sem IA": mostra o resultado em fundo xadrez/branco/preto/colorido
// (para achar franja e sobras), com ajuste de tolerância e "dentro das letras". Tudo no navegador, sem API.
import { useEffect, useState } from 'react';
import { cleanWithoutAI } from '../utils/cleanNoAI';

const BGS = [
  { id: 'xadrez', label: 'Xadrez', css: 'repeating-conic-gradient(#d8d8e0 0 25%, #f4f4f8 0 50%) 0 0 / 20px 20px' },
  { id: 'preto', label: 'Preto', css: '#111' },
  { id: 'branco', label: 'Branco', css: '#fff' },
  { id: 'cor', label: 'Laranja', css: '#ff7a00' },
];
const PREF = 'ss_limpar_pref';
function loadPref() {
  try { const p = JSON.parse(localStorage.getItem(PREF) || '{}'); return { tolerance: Number.isFinite(p.tolerance) ? p.tolerance : 30, inner: p.inner !== false }; }
  catch { return { tolerance: 30, inner: true }; }
}

export function CleanPreview({ src, title = 'Limpar sem IA', onApply, onClose }: { src: string; title?: string; onApply: (dataUrl: string) => void; onClose: () => void }) {
  const [opts, setOpts] = useState(loadPref);
  const [bg, setBg] = useState('xadrez');
  const [out, setOut] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setBusy(true); setError('');
    const t = setTimeout(() => {
      cleanWithoutAI(src, opts).then((r) => { if (alive) setOut(r); }).catch((e) => { if (alive) { setOut(''); setError((e as Error).message); } }).finally(() => { if (alive) setBusy(false); });
    }, 150);
    try { localStorage.setItem(PREF, JSON.stringify(opts)); } catch { /* sem storage */ }
    return () => { alive = false; clearTimeout(t); };
  }, [src, opts]);
  return (
    <div className="ai-modal" onClick={onClose}>
      <div className="ai-modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="ai-modal-head">
          <strong>{title}</strong>
          <span className="ai-modal-meta">no navegador · não usa a IA nem gasta crédito</span>
          <button className="ai-modal-x" onClick={onClose} title="Fechar">✕</button>
        </div>
        <div className="ai-modal-body">
          <div className="ai-modal-big" style={{ background: BGS.find((b) => b.id === bg)!.css }}>
            {out ? <img src={out} alt="Resultado da limpeza" style={{ opacity: busy ? 0.5 : 1 }} /> : <span className="spinner" />}
          </div>
          <div className="ai-modal-side">
            <figure><img src={src} alt="Antes" /><figcaption>Antes</figcaption></figure>
            <div>
              <div className="ai-label">Fundo da prévia</div>
              <div className="ai-row">
                {BGS.map((b) => <button key={b.id} className={`quality-btn${bg === b.id ? ' active' : ''}`} onClick={() => setBg(b.id)}>{b.label}</button>)}
              </div>
            </div>
            <label className="ai-check">
              <input type="checkbox" checked={opts.inner} onChange={(e) => setOpts({ ...opts, inner: e.target.checked })} />
              Tirar o fundo de dentro das letras
            </label>
            <div>
              <div className="ai-label">Tolerância da cor do fundo: {opts.tolerance}</div>
              <input type="range" min={5} max={90} step={1} value={opts.tolerance} onChange={(e) => setOpts({ ...opts, tolerance: Number(e.target.value) })} style={{ width: '100%' }} />
              <p className="ai-hint">Mais alto tira sombras e fundos manchados; mais baixo protege detalhes claros.</p>
            </div>
            {error && <p className="ai-error">{error}</p>}
            <button className="btn-sm btn-primary-ai" onClick={() => out && onApply(out)} disabled={busy || !out}>✓ Aplicar limpeza</button>
            <button className="btn-sm btn-secondary" onClick={onClose}>Cancelar</button>
          </div>
        </div>
      </div>
    </div>
  );
}
