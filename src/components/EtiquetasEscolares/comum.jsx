import { useEffect, useRef, useState } from "react";

const TRACOS = {
  busca: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>,
  estrela: <path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" />,
  esq: <path d="M15 18l-6-6 6-6" />, dir: <path d="M9 18l6-6-6-6" />,
  ampliar: <><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" /></>,
  editar: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></>,
  voltar: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></>,
  desfazer: <><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>,
  refazer: <><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></>,
  copiar: <><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></>,
  lixo: <><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></>,
  olho: <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z" /><circle cx="12" cy="12" r="3" /></>,
  fechar: <path d="M6 6l12 12M18 6L6 18" />,
  alerta: <><path d="M12 3L2 20h20z" /><path d="M12 10v4M12 17v.01" /></>,
  baixar: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 21h16" /></>,
  mais: <path d="M12 5v14M5 12h14" />,
};
export const Icone = ({ n, s = 16, cheio }) => <svg width={s} height={s} viewBox="0 0 24 24" fill={cheio ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TRACOS[n]}</svg>;

export const BotaoIcone = ({ n, titulo, ativo, ...resto }) => <button type="button" className={`ee-ico${ativo ? " ativo" : ""}`} title={titulo} aria-label={titulo} {...resto}><Icone n={n} /></button>;

export const Segmentos = ({ opcoes, valor, onChange, rotulo }) => <div className="ee-seg" role="group" aria-label={rotulo}>
  {opcoes.map(([id, texto]) => <button type="button" key={id} className={valor === id ? "ativo" : ""} aria-pressed={valor === id} onClick={() => onChange(id)}>{texto}</button>)}
</div>;

// Número digitado só vale quando é um número; enquanto isso o campo guarda o texto.
export function Numero({ valor, onChange, min = -Infinity, max = Infinity, passo = 0.1, casas = 2, ...resto }) {
  const [texto, setTexto] = useState(null);
  const mostrar = texto ?? String(Number(Number(valor).toFixed(casas)));
  return <input type="number" className="ee-num" step={passo} min={Number.isFinite(min) ? min : undefined} max={Number.isFinite(max) ? max : undefined} value={mostrar}
    onChange={e => { setTexto(e.target.value); const v = parseFloat(e.target.value); if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))); }} onBlur={() => setTexto(null)} {...resto} />;
}
export const Faixa = ({ rotulo, valor, onChange, min, max, passo = 0.1, casas = 2, unidade = "", disabled }) => <label className="ee-faixa">
  <span>{rotulo}</span>
  <input type="range" min={min} max={max} step={passo} value={valor} disabled={disabled} onChange={e => onChange(Number(e.target.value))} aria-label={rotulo} />
  <Numero valor={valor} onChange={onChange} min={min} max={max} passo={passo} casas={casas} disabled={disabled} aria-label={`${rotulo} (valor)`} /><i>{unidade}</i>
</label>;
export const Cor = ({ rotulo, valor, onChange, disabled }) => <label className="ee-cor"><input type="color" value={valor} disabled={disabled} onChange={e => onChange(e.target.value)} aria-label={rotulo} /><span>{rotulo}</span></label>;
export const Marcar = ({ rotulo, valor, onChange, ...resto }) => <label className="ee-check"><input type="checkbox" checked={Boolean(valor)} onChange={e => onChange(e.target.checked)} {...resto} /><span>{rotulo}</span></label>;

// Ação que apaga algo: o segundo clique confirma.
export function BotaoConfirmar({ children, confirmar = "Confirmar?", onClick, className = "ee-btn", ...resto }) {
  const [armado, setArmado] = useState(false);
  useEffect(() => { if (!armado) return; const t = setTimeout(() => setArmado(false), 4000); return () => clearTimeout(t); }, [armado]);
  return <button type="button" {...resto} className={`${className}${armado ? " perigo" : ""}`} onClick={() => { if (armado) { setArmado(false); onClick(); } else setArmado(true); }}>{armado ? confirmar : children}</button>;
}

export function Janela({ titulo, onFechar, children, larga }) {
  const ref = useRef(null);
  useEffect(() => {
    const antes = document.activeElement;
    ref.current?.focus();
    const tecla = e => { if (e.key === "Escape") onFechar(); };
    window.addEventListener("keydown", tecla);
    return () => { window.removeEventListener("keydown", tecla); antes?.focus?.(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="ee-fundo-janela" onMouseDown={e => { if (e.target === e.currentTarget) onFechar(); }}>
    <div className={`ee-janela${larga ? " larga" : ""}`} role="dialog" aria-modal="true" aria-label={titulo} tabIndex={-1} ref={ref}>
      <header><h3>{titulo}</h3><BotaoIcone n="fechar" titulo="Fechar" onClick={onFechar} /></header>
      {children}
    </div>
  </div>;
}

// Tamanho do elemento na tela, para a prévia ocupar o espaço que houver.
export function useMedida() {
  const ref = useRef(null), [medida, setMedida] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new ResizeObserver(([e]) => setMedida({ w: e.contentRect.width, h: e.contentRect.height }));
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return [ref, medida];
}

export const baixar = (blob, nome) => {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
