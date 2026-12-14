import { useState } from 'react';
import type { UploadedImage } from '../types';
import { recreateWithAI, getAccessCode, saveAccessCode, DEFAULT_PROMPT } from '../utils/aiRecreate';

interface Props {
  image: UploadedImage;
  fillMode: 'fill' | 'balanced' | 'manual';
  packedCount: number;
  recommendedCount: number;
  onUpdate: (id: string, changes: Partial<UploadedImage>) => void;
  onRemove: (id: string) => void;
  onRemoveBg: (id: string) => void;
  onRemoveColorBg: (id: string) => void;
  onApplyAi: (id: string, dataUrl: string) => void;
  onRevertAi: (id: string) => void;
}

export function ImageCard({ image, fillMode, packedCount, recommendedCount, onUpdate, onRemove, onRemoveBg, onRemoveColorBg, onApplyAi, onRevertAi }: Props) {
  // Recriar com IA (OpenAI pela função imagem-ia do Supabase)
  const [aiOpen, setAiOpen] = useState(false);
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [quality, setQuality] = useState<'low' | 'medium' | 'high'>('medium');
  const [transparent, setTransparent] = useState(true);
  const [code, setCode] = useState(getAccessCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ image: string; transparent: boolean } | null>(null);
  const runAi = async () => {
    setBusy(true); setError(''); setResult(null);
    try {
      saveAccessCode(code);
      setResult(await recreateWithAI(image.originalDataUrl || image.processedDataUrl, { prompt, quality, transparent, code }));
    } catch (e) { setError((e as Error).message || 'Falha ao recriar a imagem.'); }
    finally { setBusy(false); }
  };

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
              <button
                className="btn-sm btn-secondary"
                onClick={() => onRemoveColorBg(image.id)}
                disabled={image.isProcessing}
                title="Remove só o fundo branco que encosta na borda — bom para logos, traços e ilustrações"
              >
                Remover fundo branco
              </button>
            </>
          )}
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
            <button className="btn-sm btn-primary-ai" onClick={runAi} disabled={busy || !prompt.trim()}>
              {busy ? <><span className="spinner" /> Gerando… (até 1–2 min)</> : 'Gerar com IA'}
            </button>
            <p className="ai-hint">Cada geração é cobrada na sua conta da OpenAI (Baixa ≈ centavos; Alta custa mais).</p>
            {error && <p className="ai-error">{error}</p>}
            {result && (
              <div className="ai-result">
                <div className="ai-compare">
                  <figure><img src={image.processedDataUrl} alt="Atual" /><figcaption>Atual</figcaption></figure>
                  <figure><img src={result.image} alt="Nova" /><figcaption>Nova (IA)</figcaption></figure>
                </div>
                {transparent && !result.transparent && (
                  <p className="ai-error">O modelo configurado não faz fundo transparente — depois de usar, clique em "Remover fundo".</p>
                )}
                <div className="ai-row">
                  <button className="btn-sm btn-primary-ai" onClick={() => { onApplyAi(image.id, result.image); setResult(null); setAiOpen(false); }}>Usar a nova</button>
                  <button className="btn-sm btn-secondary" onClick={runAi} disabled={busy}>Gerar outra</button>
                  <button className="btn-sm btn-secondary" onClick={() => setResult(null)}>Descartar</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
