import { useEffect, useRef, useState } from "react";
import { pintar, preparar } from "../../lib/etiquetas-render.mjs";
import { ELEMENTOS, TAMANHOS, caixaDe, escalarElemento, moverElemento } from "../../lib/etiquetas-layout.mjs";

const ORDEM = ["painel", "personagem", "info", "nome"]; // de baixo para cima
const IMA = 0.45; // mm

// Encosta o elemento no centro e nas margens de segurança, e diz quais guias mostrar.
function encaixar(caixa, dx, dy, layout) {
  const eixo = (inicio, tam, d, total, seg0, segTam) => {
    for (const [alvo, ref] of [[total / 2, inicio + tam / 2], [seg0, inicio], [seg0 + segTam, inicio + tam]]) if (Math.abs(ref + d - alvo) < IMA) return [alvo - ref, alvo];
    return [d, null];
  };
  const [x, gx] = eixo(caixa.x, caixa.w, dx, layout.largura, layout.seguro.x, layout.seguro.w);
  const [y, gy] = eixo(caixa.y, caixa.h, dy, layout.altura, layout.seguro.y, layout.seguro.h);
  return { x, y, gx, gy };
}

// Uma etiqueta desenhada pelo mesmo motor do PDF. Com `onAlterar`, os elementos podem ser arrastados.
export default function EtiquetaCanvas({ catalogo, config, dados, tamanhoId, escala, selecionado, onSelecionar, onAlterar, onLayout, margens, guias = true }) {
  const T = TAMANHOS[tamanhoId], canvas = useRef(null), svg = useRef(null), arraste = useRef(null);
  const [layout, setLayout] = useState(null), [erro, setErro] = useState(""), [linhas, setLinhas] = useState(null);
  const cfg = config.tamanhos[tamanhoId];
  const avisar = useRef(onLayout); avisar.current = onLayout;

  useEffect(() => {
    const controle = new AbortController();
    preparar(catalogo, config, dados, tamanhoId, controle.signal).then(composicao => {
      // Resposta atrasada de um tema anterior não pode pintar por cima do atual.
      if (controle.signal.aborted || !canvas.current) return;
      pintar(canvas.current, composicao, escala * Math.min(3, window.devicePixelRatio || 1));
      setLayout(composicao.layout); setErro("");
      avisar.current?.(tamanhoId, composicao.layout);
    }).catch(e => { if (e.name !== "AbortError" && !controle.signal.aborted) { setErro(e.message); avisar.current?.(tamanhoId, { avisos: [{ codigo: "erro", texto: e.message, grave: true }] }); } });
    return () => controle.abort();
  }, [catalogo, config.varianteId, cfg, dados, tamanhoId, escala]); // eslint-disable-line react-hooks/exhaustive-deps

  const ponto = e => { const r = svg.current.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * T.largura, (e.clientY - r.top) / r.height * T.altura]; };
  const iniciar = (e, elemento, modo) => {
    if (e.button || !layout) return;
    e.stopPropagation(); e.preventDefault();
    onSelecionar?.(elemento);
    svg.current.setPointerCapture(e.pointerId);
    const caixa = caixaDe(layout, elemento), [x, y] = ponto(e);
    const centro = [caixa.x + caixa.w / 2, caixa.y + caixa.h / 2];
    arraste.current = { elemento, modo, x, y, cfg, layout, caixa, centro, raio: Math.hypot(x - centro[0], y - centro[1]) || 1, chave: `arraste-${Date.now()}`, mexeu: false };
  };
  const mover = e => {
    const a = arraste.current;
    if (!a) return;
    const [x, y] = ponto(e);
    if (!a.mexeu && Math.hypot(x - a.x, y - a.y) * escala < 3) return;
    a.mexeu = true;
    if (a.modo === "escala") return onAlterar(escalarElemento(a.cfg, a.layout, a.elemento, Math.hypot(x - a.centro[0], y - a.centro[1]) / a.raio), a.chave);
    const d = guias && !e.altKey ? encaixar(a.caixa, x - a.x, y - a.y, a.layout) : { x: x - a.x, y: y - a.y };
    setLinhas(d);
    onAlterar(moverElemento(a.cfg, a.layout, a.elemento, d.x, d.y), a.chave);
  };
  const soltar = () => { arraste.current = null; setLinhas(null); };

  const traco = 1.4 / escala, sel = layout && selecionado && caixaDe(layout, selecionado);
  return <div className="ee-etiqueta" style={{ width: T.largura * escala, height: T.altura * escala }}>
    <canvas ref={canvas} style={{ width: "100%", height: "100%", display: "block" }} role="img" aria-label={`Etiqueta ${T.nome.toLowerCase()} de ${T.medida}`} />
    {erro ? <div className="ee-etiqueta-erro">{erro}</div> : !layout ? <div className="ee-etiqueta-erro neutro">Carregando…</div> : null}
    {onAlterar && layout?.seguro && <svg ref={svg} viewBox={`0 0 ${T.largura} ${T.altura}`} onPointerDown={() => onSelecionar?.(null)} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar}>
      {margens && <rect {...retangulo(layout.seguro)} className="ee-margem" strokeWidth={traco} strokeDasharray={`${4 / escala}`} />}
      {ORDEM.map(el => { const c = caixaDe(layout, el); return c && <rect key={el} {...retangulo(c)} className="ee-alvo" strokeWidth={traco} onPointerDown={e => iniciar(e, el, "mover")}><title>{ELEMENTOS[el]}: arraste para mover</title></rect>; })}
      {linhas?.gx != null && <line x1={linhas.gx} x2={linhas.gx} y1={0} y2={T.altura} className="ee-guia" strokeWidth={traco} />}
      {linhas?.gy != null && <line y1={linhas.gy} y2={linhas.gy} x1={0} x2={T.largura} className="ee-guia" strokeWidth={traco} />}
      {sel && <><rect {...retangulo(sel)} className="ee-sel" strokeWidth={traco} />
        {[[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => <circle key={`${i}${j}`} cx={sel.x + sel.w * i} cy={sel.y + sel.h * j} r={5 / escala} className="ee-alca" strokeWidth={traco} style={{ cursor: i === j ? "nwse-resize" : "nesw-resize" }} onPointerDown={e => iniciar(e, selecionado, "escala")} />)}</>}
    </svg>}
  </div>;
}
const retangulo = c => ({ x: c.x, y: c.y, width: Math.max(0, c.w), height: Math.max(0, c.h) });
