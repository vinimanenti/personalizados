import type { UploadedImage } from '../types';

interface Props {
  image: UploadedImage;
  fillMode: 'fill' | 'balanced' | 'manual';
  packedCount: number;
  recommendedCount: number;
  onUpdate: (id: string, changes: Partial<UploadedImage>) => void;
  onRemove: (id: string) => void;
  onRemoveBg: (id: string) => void;
  onRemoveColorBg: (id: string) => void;
}

export function ImageCard({ image, fillMode, packedCount, recommendedCount, onUpdate, onRemove, onRemoveBg, onRemoveColorBg }: Props) {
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
          <button className="btn-sm btn-danger" onClick={() => onRemove(image.id)}>
            ✕ Excluir
          </button>
        </div>
      </div>
    </div>
  );
}
