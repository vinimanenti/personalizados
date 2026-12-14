import { useState } from 'react';
import type { UploadedImage } from '../types';
import { recreateWithAI, getAccessCode, saveAccessCode, DEFAULT_PROMPT } from '../utils/aiRecreate';
import { CleanPreview } from './CleanPreview';

interface Props {
  image: UploadedImage;
  fillMode: 'fill' | 'balanced' | 'manual';
  packedCount: number;
  recommendedCount: number;
  onUpdate: (id: string, changes: Partial<UploadedImage>) => void;
  onRemove: (id: string) => void;
  onRemoveBg: (id: string) => void;
  onCleanApply: (id: string, dataUrl: string) => void;
  onSaveArt: (id: string) => void;
  onApplyAi: (id: string, dataUrl: string) => void;
  onRevertAi: (id: string) => void;
}

export function ImageCard({ image, fillMode, packedCount, recommendedCount, onUpdate, onRemove, onRemoveBg, onCleanApply, onSaveArt, onApplyAi, onRevertAi }: Props) {
  // Recriar com IA (OpenAI pela função imagem-ia do Supabase)
  const [aiOpen, setAiOpen] = useState(false);
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [quality, setQuality] = useState<'low' | 'medium' | 'high'>('low'); // Baixa por padrão (mais barata)
  const [transparent, setTransparent] = useState(true);
  const [code, setCode] = useState(getAccessCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ image: string; transparent: boolean; quality: 'low' | 'medium' | 'high'; raw: string; cleaned: boolean } | null>(null);
  const [cleanOpen, setCleanOpen] = useState<'card' | 'result' | null>(null);
  // Uma chamada à API por clique (n=1). Nada de nova tentativa automática.
  const runAi = async (q: 'low' | 'medium' | 'high' = quality) => {
    setBusy(true); setError('');
    try {
      saveAccessCode(code);
      const r = await recreateWithAI(image.originalDataUrl || image.processedDataUrl, { prompt, quality: q, transparent, code });
      setResult({ ...r, quality: q, raw: r.image, cleaned: false });
    } catch (e) { setError((e as Error).message || 'Falha ao recriar a imagem.'); }
    finally { setBusy(false); }
  };
  const qLabel = (q: string) => (q === 'low' ? 'Baixa' : q === 'medium' ? 'Média' : 'Alta');

  const aspect = image.naturalHeight / image.naturalWidth;
  const heightCm = (image.targetWidthCm * aspect).toFixed(2);

  const effectiveBalanced = image.balancedCopies > 0 ? image.balancedCopies : recommendedCount;
  const isOverridden = image.balancedCopies > 0;

  return (
    <div className={`image-card${image.isProcessing ? ' processing' : ''}`}>
      <div className="image-card-thumb">
        <img src={image.processedDataUrl} alt={image.file.name} />
        {image.isProcessing && (
          <div className="processing-overlay">
            <span className="spinner" />
          </div>
        )}
      </div>

      <div className="image-card-body">
        <p className="image-card-name" title={image.file.name}>{image.file.name}</p>
        <p className="image-card-dims">
          {image.naturalWidth} × {image.naturalHeight}px
          {image.hasTransparency && <span className="badge-trans">transparente</span>}
        </p>

        <div className="field-row">
          <label>Largura</label>
          <input
            type="number"
            min="0.5"
            max="50"
            step="0.1"
            value={image.targetWidthCm}
            onChange={(e) => onUpdate(image.id, { targetWidthCm: parseFloat(e.target.value) || 1 })}
          />
          <span className="field-hint">{image.targetWidthCm} × {heightCm} cm</span>
        </div>

        {fillMode === 'balanced' && (
          <div className="balanced-copies-row">
            <div className="balanced-copies-label">
              <span>Quantidade</span>
              {!isOverridden && (
                <span className="auto-tag">auto</span>
              )}
            </div>
            <div className="balanced-copies-input-group">
              <input
                type="number"
                min="1"
                max="200"
                step="1"
                value={effectiveBalanced || ''}
                placeholder={recommendedCount ? String(recommendedCount) : '…'}
                onChange={(e) => {
                  const v = parseInt(e.target.value);
                  onUpdate(image.id, { balancedCopies: isNaN(v) || v < 1 ? 0 : v });
                }}
              />
              {isOverridden && (
                <button
                  className="reset-btn"
                  title={`Voltar ao automático (${recommendedCount} un.)`}
                  onClick={() => onUpdate(image.id, { balancedCopies: 0 })}
                >
                  ↺
                </button>
              )}
            </div>
            <div className="packed-info-inline">
              {packedCount > 0 ? (
                <span className="packed-inline-num">Cabem {packedCount}</span>
              ) : (
                <span className="packed-inline-zero">Não cabe</span>
              )}
            </div>
          </div>
        )}

        {fillMode === 'fill' && (
          <div className="packed-info-row">
            {packedCount > 0 ? (
              <div className="packed-result">
                <span className="packed-num">{packedCount}</span>
                <span className="packed-label">un.</span>
              </div>
            ) : (
              <span className="packed-badge zero">Não cabe — diminua o tamanho</span>
            )}
          </div>
        )}

        {fillMode === 'manual' && (
          <div className="field-row">
            <label>Quantidade</label>
            <input
              type="number"
              min="1"
              max="200"
              step="1"
              value={image.copies}
              onChange={(e) => onUpdate(image.id, { copies: Math.max(1, parseInt(e.target.value) || 1) })}
            />
            {packedCount > 0 && (
              <span className="field-hint">Montadas {packedCount}</span>
            )}
          </div>
        )}

        <div className="image-card-actions">
          {!image.hasTransparency && (
            <>
              <div className="removebg-group">
                <button
                  className="btn-sm btn-secondary"
                  onClick={() => onRemoveBg(image.id)}
                  disabled={image.isProcessing}
                  title="Remove o fundo com IA — bom para fotos e artes complexas"
                >
                  {image.isProcessing ? 'Processando…' : 'Remover fundo (IA)'}
                </button>
                <div className="quality-toggle" title="Alta qualidade fica melhor, mas demora mais para carregar na 1ª vez">
                  <button
                    className={`quality-btn${image.bgQuality === 'high' ? ' active' : ''}`}
                    onClick={() => onUpdate(image.id, { bgQuality: 'high' })}
                    disabled={image.isProcessing}
                  >Alta</button>
                  <button
                    className={`quality-btn${image.bgQuality === 'fast' ? ' active' : ''}`}
                    onClick={() => onUpdate(image.id, { bgQuality: 'fast' })}
                    disabled={image.isProcessing}
                  >Rápida</button>
                </div>
              </div>
            </>
          )}
          <button className="btn-sm btn-secondary" onClick={() => setCleanOpen('card')} disabled={image.isProcessing}
            title="No navegador, sem API: tira o fundo de cor sólida que encosta na borda e apara as bordas transparentes. Letras, cores e detalhes de dentro ficam.">
            🧹 Limpar sem IA
          </button>
          <button className="btn-sm btn-secondary" onClick={() => onSaveArt(image.id)} disabled={image.isProcessing} title="Guarda este PNG na biblioteca para reusar depois">
            💾 Salvar na biblioteca
          </button>
          <button className="btn-sm btn-secondary" onClick={() => setAiOpen((v) => !v)} disabled={image.isProcessing} title="Redesenha a arte com a IA da OpenAI (ChatGPT)">
            ✨ Recriar com IA
          </button>
          {image.previousDataUrl && (
            <button className="btn-sm btn-secondary" onClick={() => onRevertAi(image.id)} title="Volta para a imagem de antes da IA">↺ Voltar à anterior</button>
          )}
          <button className="btn-sm btn-danger" onClick={() => onRemove(image.id)}>
            ✕ Excluir
          </button>
        </div>

        {aiOpen && (
          <div className="ai-panel">
            <label className="ai-label">O que a IA deve fazer</label>
            <textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={busy} />
            <div className="ai-row">
              <label className="ai-label">Qualidade</label>
              {(['low', 'medium', 'high'] as const).map((q) => (
                <button key={q} className={`quality-btn${quality === q ? ' active' : ''}`} onClick={() => setQuality(q)} disabled={busy}>
                  {q === 'low' ? 'Baixa' : q === 'medium' ? 'Média' : 'Alta'}
                </button>
              ))}
            </div>
            <label className="ai-check">
              <input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} disabled={busy} /> Fundo transparente
            </label>
            <div className="ai-row">
              <label className="ai-label">Código de acesso</label>
              <input type="password" value={code} onChange={(e) => setCode(e.target.value)} disabled={busy} placeholder="mesmo da extração" />
            </div>
            <button className="btn-sm btn-primary-ai" onClick={() => runAi()} disabled={busy || !prompt.trim()}>
              {busy ? <><span className="spinner" /> Gerando… (até 1–2 min)</> : `Gerar 1 imagem (${qLabel(quality)})`}
            </button>
            <p className="ai-hint">Cada clique faz 1 chamada à OpenAI e é cobrado na sua conta. Baixa é a mais barata.</p>
            {error && !result && <p className="ai-error">{error}</p>}
            {result && !busy && <button className="btn-sm btn-secondary" onClick={() => setResult({ ...result })}>Ver resultado de novo</button>}
          </div>
        )}

        {/* Pré-visualização grande do resultado da IA */}
        {result && (
          <div className="ai-modal" onClick={() => setResult(null)}>
            <div className="ai-modal-box" onClick={(e) => e.stopPropagation()}>
              <div className="ai-modal-head">
                <strong>Resultado da IA</strong>
                <span className="ai-modal-meta">qualidade {qLabel(result.quality)} · 1 chamada{result.cleaned ? ' · limpo sem IA' : ''}</span>
                <button className="ai-modal-x" onClick={() => setResult(null)} title="Fechar">✕</button>
              </div>
              <div className="ai-modal-body">
                <div className="ai-modal-big"><img src={result.image} alt="Resultado da IA" /></div>
                <div className="ai-modal-side">
                  <figure><img src={image.processedDataUrl} alt="Atual" /><figcaption>Atual</figcaption></figure>
                  {transparent && !result.transparent && !result.cleaned && (
                    <p className="ai-error">Veio com fundo — use "Limpar sem IA".</p>
                  )}
                  {error && <p className="ai-error">{error}</p>}
                  <button className="btn-sm btn-primary-ai" onClick={() => { onApplyAi(image.id, result.image); setResult(null); setAiOpen(false); }} disabled={busy}>
                    ✓ Aprovar e usar
                  </button>
                  <p className="ai-hint">Aprovado, o PNG vai para a biblioteca. Montar as cópias na cartela não chama a IA de novo.</p>
                  {!result.cleaned
                    ? <button className="btn-sm btn-secondary" onClick={() => setCleanOpen('result')} disabled={busy}>🧹 Limpar sem IA</button>
                    : <button className="btn-sm btn-secondary" onClick={() => setResult({ ...result, image: result.raw, cleaned: false })}>Desfazer limpeza</button>}
                  {result.quality !== 'high' && (
                    <button className="btn-sm btn-secondary" onClick={() => runAi('high')} disabled={busy} title="Faz mais 1 chamada, em qualidade Alta (custa mais)">
                      {busy ? <><span className="spinner" /> Gerando em alta…</> : 'Refazer em alta (1 chamada)'}
                    </button>
                  )}
                  <button className="btn-sm btn-secondary" onClick={() => setResult(null)} disabled={busy}>Descartar</button>
                </div>
              </div>
            </div>
          </div>
        )}
        {cleanOpen === 'card' && (
          <CleanPreview src={image.originalDataUrl || image.processedDataUrl} onClose={() => setCleanOpen(null)}
            onApply={(d) => { onCleanApply(image.id, d); setCleanOpen(null); }} />
        )}
        {cleanOpen === 'result' && result && (
          <CleanPreview src={result.raw} title="Limpar sem IA — resultado da IA" onClose={() => setCleanOpen(null)}
            onApply={(d) => { setResult({ ...result, image: d, cleaned: true }); setCleanOpen(null); }} />
        )}
      </div>
    </div>
  );
}
