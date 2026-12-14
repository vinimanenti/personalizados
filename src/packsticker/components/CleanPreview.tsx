// Pré-visualização grande do "Limpar fundo": mostra o resultado em fundo xadrez/branco/preto/colorido
// (para achar franja e sobras), com ajuste de tolerância e "dentro das letras". Tudo no navegador, sem API.
import { useEffect, useState } from 'react';
import { cleanWithoutAI, cleanHybrid } from '../utils/cleanNoAI';
import { removeBackground } from '../utils/backgroundRemoval';

const BGS = [
  { id: 'xadrez', label: 'Xadrez', css: 'repeating-conic-gradient(#d8d8e0 0 25%, #f4f4f8 0 50%) 0 0 / 20px 20px' },
  { id: 'preto', label: 'Preto', css: '#111' },
  { id: 'branco', label: 'Branco', css: '#fff' },
  { id: 'cor', label: 'Laranja', css: '#ff7a00' },
];
const PREF = 'ss_limpar_pref';
type Mode = 'cor' | 'ia';
function loadPref(): { tolerance: number; inner: boolean; mode: Mode } {
  try {
    const p = JSON.parse(localStorage.getItem(PREF) || '{}');
    return { tolerance: Number.isFinite(p.tolerance) ? p.tolerance : 30, inner: p.inner !== false, mode: p.mode === 'ia' ? 'ia' : 'cor' };
  } catch { return { tolerance: 30, inner: true, mode: 'cor' }; }
}
// Recorte da IA do navegador guardado por imagem: mexer nas opções não roda o modelo de novo.
const iaCache = new Map<string, Promise<string>>();
function iaCut(src: string) {
  if (!iaCache.has(src)) {
    const p = removeBackground(src, 'high', false);
    p.catch(() => iaCache.delete(src));
    iaCache.set(src, p);
  }
  return iaCache.get(src)!;
}

export function CleanPreview({ src, title = 'Limpar fundo', onApply, onClose }: { src: string; title?: string; onApply: (dataUrl: string) => void; onClose: () => void }) {
  const [opts, setOpts] = useState(loadPref);
  const [bg, setBg] = useState('xadrez');
  const [out, setOut] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  useEffect(() => {
    let alive = true;
    setBusy(true); setError('');
    const run = async () => {
      if (opts.mode === 'ia') {
        setStatus('IA do navegador recortando… (1ª vez baixa o modelo, ~80 MB)');
        const cut = await iaCut(src);
        // Junta com a limpeza pela cor: textos e contornos nítidos voltam, pelo branco e sombra ficam com a IA.
        return cleanHybrid(src, cut, { tolerance: opts.tolerance, inner: opts.inner });
      }
      setStatus('');
      return cleanWithoutAI(src, opts);
    };
    const t = setTimeout(() => {
      run().then((r) => { if (alive) setOut(r); })
        .catch((e) => {
          if (!alive) return;
          setOut('');
          const msg = (e as Error).message || 'Falha na limpeza.';
          setError(opts.mode === 'ia' && /fetch|network|load/i.test(msg)
            ? 'Não consegui baixar o modelo da IA do navegador. Confira a internet e tente de novo (ou use "Pela cor do fundo").'
            : msg);
        })
        .finally(() => { if (alive) { setBusy(false); setStatus(''); } });
    }, 150);
    try { localStorage.setItem(PREF, JSON.stringify(opts)); } catch { /* sem storage */ }
    return () => { alive = false; clearTimeout(t); };
  }, [src, opts]);
  return (
    <div className="ai-modal" onClick={onClose}>
      <div className="ai-modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="ai-modal-head">
          <strong>{title}</strong>
          <span className="ai-modal-meta">{opts.mode === 'ia' ? 'IA do navegador + cor do fundo' : 'pela cor do fundo'} · roda no navegador · não usa a OpenAI nem gasta crédito</span>
          <button className="ai-modal-x" onClick={onClose} title="Fechar">✕</button>
        </div>
        <div className="ai-modal-body">
          <div className="ai-modal-big" style={{ background: BGS.find((b) => b.id === bg)!.css }}>
            {out ? <img src={out} alt="Resultado da limpeza" style={{ opacity: busy ? 0.5 : 1 }} /> : <span className="spinner" />}
            {busy && status && <div className="clean-status">{status}</div>}
          </div>
          <div className="ai-modal-side">
            <figure><img src={src} alt="Antes" /><figcaption>Antes</figcaption></figure>
            <div>
              <div className="ai-label">Fundo da prévia</div>
              <div className="ai-row">
                {BGS.map((b) => <button key={b.id} className={`quality-btn${bg === b.id ? ' active' : ''}`} onClick={() => setBg(b.id)}>{b.label}</button>)}
              </div>
            </div>
            <div>
              <div className="ai-label">Como limpar</div>
              <div className="clean-modes">
                <button className={`fill-mode-card${opts.mode === 'cor' ? ' active' : ''}`} onClick={() => setOpts({ ...opts, mode: 'cor' })}>
                  <span className="fill-mode-label">Pela cor do fundo</span>
                  <p className="fill-mode-desc">Instantâneo. Ótimo para letras e logos em fundo liso.</p>
                </button>
                <button className={`fill-mode-card${opts.mode === 'ia' ? ' active' : ''}`} onClick={() => setOpts({ ...opts, mode: 'ia' })}>
                  <span className="fill-mode-label">IA do navegador (grátis)</span>
                  <p className="fill-mode-desc">Para ilustrações com partes brancas encostando no fundo (pelo, neve) e sombra no chão. Não usa a OpenAI.</p>
                </button>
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
