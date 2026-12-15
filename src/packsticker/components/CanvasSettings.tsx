import type { CanvasConfig, PaperSize } from '../types';
import { PAPER_SIZES } from '../types';

interface Props {
  config: CanvasConfig;
  onChange: (c: CanvasConfig) => void;
}

const FILL_MODES = [
  {
    id: 'balanced' as const,
    label: 'Equilibrado',
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1" y="9" width="4" height="6" rx="1"/>
        <rect x="6" y="5" width="4" height="10" rx="1"/>
        <rect x="11" y="2" width="4" height="13" rx="1"/>
      </svg>
    ),
    desc: 'Divide a folha por área: adesivos pequenos saem mais vezes, grandes menos — cada arte ocupa um espaço parecido',
  },
  {
    id: 'fill' as const,
    label: 'Encher a folha',
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1" y="1" width="6" height="6" rx="1"/>
        <rect x="9" y="1" width="6" height="6" rx="1"/>
        <rect x="1" y="9" width="6" height="6" rx="1"/>
        <rect x="9" y="9" width="6" height="6" rx="1"/>
      </svg>
    ),
    desc: 'Coloca o máximo possível de adesivos na folha',
  },
  {
    id: 'manual' as const,
    label: 'Manual',
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M8 1v14M1 8h14"/>
      </svg>
    ),
    desc: 'Você define a quantidade de cada arte',
  },
];

export function CanvasSettings({ config, onChange }: Props) {
  const set = (patch: Partial<CanvasConfig>) => onChange({ ...config, ...patch });

  const setPaper = (size: PaperSize) => {
    if (size === 'custom') {
      set({ paperSize: 'custom' });
    } else {
      const p = PAPER_SIZES[size];
      set({ paperSize: size, widthMm: p.w, heightMm: p.h });
    }
  };

  const paperLabels: Record<string, string> = { '12cm': '12 cm de altura', A4: 'A4 (21 cm)', custom: 'Personalizado' };

  return (
    <div className="canvas-settings">
      <h3 className="settings-title">Modo de montagem</h3>

      <div className="fill-mode-cards">
        {FILL_MODES.map((m) => (
          <button
            key={m.id}
            className={`fill-mode-card${config.fillMode === m.id ? ' active' : ''}`}
            onClick={() => set({ fillMode: m.id })}
          >
            <div className="fill-mode-top">
              <span className="fill-mode-icon">{m.icon}</span>
              <span className="fill-mode-label">{m.label}</span>
              {config.fillMode === m.id && <span className="fill-mode-check">✓</span>}
            </div>
            <p className="fill-mode-desc">{m.desc}</p>
          </button>
        ))}
      </div>

      <h3 className="settings-title" style={{ marginTop: 14 }}>Folha</h3>

      <div className="settings-grid">
        <div className="field-group" style={{ gridColumn: '1 / -1' }}>
          <label>Tamanho</label>
          <div className="paper-buttons">
            {(['12cm', 'A4', 'custom'] as PaperSize[]).map((s) => (
              <button
                key={s}
                className={`paper-btn${config.paperSize === s ? ' active' : ''}`}
                onClick={() => setPaper(s)}
              >
                {paperLabels[s]}
              </button>
            ))}
          </div>
        </div>

        <div className="field-group">
          <label>Largura (mm)</label>
          <input
            type="number"
            value={config.widthMm}
            min="50"
            max="5000"
            onChange={(e) => set({ paperSize: 'custom', widthMm: parseFloat(e.target.value) || 290 })}
          />
        </div>

        <div className="field-group">
          <label>Altura (mm)</label>
          <input
            type="number"
            value={config.heightMm}
            min="50"
            max="5000"
            onChange={(e) => set({ paperSize: 'custom', heightMm: parseFloat(e.target.value) || 120 })}
          />
        </div>

        <div className="field-group">
          <label>Resolução (DPI)</label>
          <select value={config.dpi} onChange={(e) => set({ dpi: parseInt(e.target.value) })}>
            <option value={72}>72 (tela)</option>
            <option value={150}>150</option>
            <option value={300}>300 (impressão)</option>
            <option value={600}>600 (alta)</option>
          </select>
        </div>

        <div className="field-group">
          <label>Espaço entre (mm)</label>
          <input
            type="number"
            value={config.spacingMm}
            min="0"
            max="20"
            step="0.5"
            onChange={(e) => set({ spacingMm: parseFloat(e.target.value) || 0 })}
          />
        </div>

        <div className="field-group">
          <label>Margem (mm)</label>
          <input
            type="number"
            value={config.paddingMm}
            min="0"
            max="30"
            step="0.5"
            onChange={(e) => set({ paddingMm: parseFloat(e.target.value) || 0 })}
          />
        </div>

        <div className="field-group toggle-group">
          <label>Permitir girar</label>
          <button
            className={`toggle-btn${config.rotateAllowed ? ' on' : ''}`}
            onClick={() => set({ rotateAllowed: !config.rotateAllowed })}
          >
            {config.rotateAllowed ? 'Sim' : 'Não'}
          </button>
        </div>
      </div>

      <div className="canvas-info">
        {Math.round((config.widthMm / 25.4) * config.dpi)} ×{' '}
        {Math.round((config.heightMm / 25.4) * config.dpi)} pixels · {config.dpi} DPI
      </div>
    </div>
  );
}
