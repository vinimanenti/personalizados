// Pré-visualização grande do "Limpar fundo": mostra o resultado em fundo xadrez/branco/preto/colorido
// (para achar franja e sobras), com ajuste de tolerância e "dentro das letras". Tudo no navegador, sem API.
import { useEffect, useState } from 'react';
import { cleanWithoutAI, cleanHybrid, recolor, traceOneColor } from '../utils/cleanNoAI';
import { removeBackground } from '../utils/backgroundRemoval';

const BGS = [
  { id: 'xadrez', label: 'Xadrez', css: 'repeating-conic-gradient(#d8d8e0 0 25%, #f4f4f8 0 50%) 0 0 / 20px 20px' },
  { id: 'preto', label: 'Preto', css: '#111' },
  { id: 'branco', label: 'Branco', css: '#fff' },
  { id: 'cor', label: 'Laranja', css: '#ff7a00' },
];
const PREF = 'ss_limpar_pref';
type Mode = 'cor' | 'ia' | 'vetor';
interface Pref { tolerance: number; inner: boolean; mode: Mode; recolor: boolean; color: string; autoLimit: boolean; limit: number }
const DEF: Pref = { tolerance: 30, inner: true, mode: 'cor', recolor: false, color: '#000000', autoLimit: true, limit: 128 };
function loadPref(): Pref {
  try {
    const p = JSON.parse(localStorage.getItem(PREF) || '{}');
    return {
      tolerance: Number.isFinite(p.tolerance) ? p.tolerance : DEF.tolerance, inner: p.inner !== false,
      mode: ['cor', 'ia', 'vetor'].includes(p.mode) ? p.mode : 'cor',
      recolor: !!p.recolor, color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : DEF.color,
      autoLimit: p.autoLimit !== false, limit: Number.isFinite(p.limit) ? p.limit : DEF.limit,
    };
  } catch { return { ...DEF }; }
}
const COLORS = ['#000000', '#ffffff', '#d7262b', '#1f5fbf', '#1e8a4c', '#f5a400', '#e5007e', '#6b3fa0'];
const MODE_LABEL: Record<Mode, string> = { cor: 'pela cor do fundo', ia: 'IA do navegador + cor do fundo', vetor: 'como no Vetorizar (1 cor)' };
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
  const [autoThr, setAutoThr] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    setBusy(true); setError('');
    const run = async () => {
      if (opts.mode === 'vetor') {
        setStatus('Vetorizando (1 cor)…');
        const r = await traceOneColor(src, { color: opts.color, threshold: opts.autoLimit ? null : opts.limit });
        setAutoThr(Math.round(r.threshold));
        return r.png;
      }
      let res: string;
      if (opts.mode === 'ia') {
        setStatus('IA do navegador recortando… (1ª vez baixa o modelo, ~80 MB)');
        const cut = await iaCut(src);
        // Junta com a limpeza pela cor: textos e contornos nítidos voltam, pelo branco e sombra ficam com a IA.
        res = await cleanHybrid(src, cut, { tolerance: opts.tolerance, inner: opts.inner });
      } else {
        setStatus('');
        res = await cleanWithoutAI(src, opts);
      }
      return opts.recolor ? recolor(res, opts.color) : res;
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
          <span className="ai-modal-meta">{MODE_LABEL[opts.mode]} · roda no navegador · não usa a OpenAI nem gasta crédito</span>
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
                <button className={`fill-mode-card${opts.mode === 'vetor' ? ' active' : ''}`} onClick={() => setOpts({ ...opts, mode: 'vetor' })}>
                  <span className="fill-mode-label">Como no Vetorizar (1 cor)</span>
                  <p className="fill-mode-desc">O mesmo da aba Vetorizar com "Remover fundo" e 1 cor: só as partes escuras ficam, com contorno liso, numa cor só. Ótimo para nomes, frases e logos de traço.</p>
                </button>
              </div>
            </div>
            {opts.mode !== 'vetor' ? <>
              <label className="ai-check">
                <input type="checkbox" checked={opts.inner} onChange={(e) => setOpts({ ...opts, inner: e.target.checked })} />
                Tirar o fundo de dentro das letras
              </label>
              <div>
                <div className="ai-label">Tolerância da cor do fundo: {opts.tolerance}</div>
                <input type="range" min={5} max={90} step={1} value={opts.tolerance} onChange={(e) => setOpts({ ...opts, tolerance: Number(e.target.value) })} style={{ width: '100%' }} />
                <p className="ai-hint">Mais alto tira sombras e fundos manchados; mais baixo protege detalhes claros.</p>
              </div>
            </> : <div>
              <label className="ai-check">
                <input type="checkbox" checked={opts.autoLimit} onChange={(e) => setOpts({ ...opts, autoLimit: e.target.checked, limit: autoThr ?? opts.limit })} />
                Limite automático{opts.autoLimit && autoThr != null ? ` (${autoThr})` : ''}
              </label>
              {!opts.autoLimit && <>
                <div className="ai-label">Limite do escuro: {opts.limit}</div>
                <input type="range" min={10} max={245} step={1} value={opts.limit} onChange={(e) => setOpts({ ...opts, limit: Number(e.target.value) })} style={{ width: '100%' }} />
                <p className="ai-hint">Mais alto pega tons mais claros também; mais baixo deixa só o bem escuro.</p>
              </>}
            </div>}
            <div className="recolor-box">
              {opts.mode !== 'vetor' && (
                <label className="ai-check">
                  <input type="checkbox" checked={opts.recolor} onChange={(e) => setOpts({ ...opts, recolor: e.target.checked })} />
                  Alterar a cor (tudo numa cor só)
                </label>
              )}
              {(opts.mode === 'vetor' || opts.recolor) && (
                <div className="ai-row">
                  <span className="ai-label">{opts.mode === 'vetor' ? 'Cor' : 'Nova cor'}</span>
                  {COLORS.map((c) => (
                    <button key={c} className={`swatch${opts.color === c ? ' active' : ''}`} style={{ background: c }} onClick={() => setOpts({ ...opts, color: c })} title={c} />
                  ))}
                  <input type="color" value={opts.color} onChange={(e) => setOpts({ ...opts, color: e.target.value })} title="Outra cor" className="swatch-picker" />
                </div>
              )}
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
