import { useEffect, useMemo, useRef, useState } from "react";
import { CIANO, KITS_POR_LOTE, limitesDaCartela, limitesDoKit, posicoesDoKit } from "../../lib/etiquetas-faca.mjs";
import { TAMANHOS, nomePlano } from "../../lib/etiquetas-layout.mjs";
import { chaveArte, compor } from "../../lib/etiquetas-render.mjs";
import { cabecalhoKit, faixaKit } from "../../lib/etiquetas-cabecalho.mjs";
import { Faixa, Marcar } from "./comum";

const ESCALA_ARTE = 12; // px/mm: resolução de impressão, para o zoom ser fiel
const MAX_ARTES = 36;
const artes = new Map(); // chave → promessa de { grande, pequena }

function arte(catalogo, kit, id) {
  const chave = chaveArte(kit.config, kit.dados, id);
  let p = artes.get(chave);
  if (p) artes.delete(chave);
  else {
    p = compor(catalogo, kit.config, kit.dados, id, ESCALA_ARTE).then(({ canvas }) => {
      const pequena = document.createElement("canvas"); // versão leve para a folha inteira
      pequena.width = canvas.width / 4; pequena.height = canvas.height / 4;
      const c = pequena.getContext("2d"); c.imageSmoothingQuality = "high"; c.drawImage(canvas, 0, 0, pequena.width, pequena.height);
      return { grande: canvas, pequena };
    });
    p.catch(() => artes.delete(chave));
  }
  artes.set(chave, p);
  while (artes.size > MAX_ARTES) artes.delete(artes.keys().next().value);
  return p;
}

const dentro = (r, x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

export default function PreviewFaca({ catalogo, mapa, faca, kits, kitSelecionado, onSelecionarKit, onEditarKit }) {
  const { larguraMm: W, alturaMm: H } = mapa.pagina;
  const caixa = useRef(null), tela = useRef(null), arraste = useRef(null);
  const [tamanho, setTamanho] = useState({ w: 0, h: 0 }), [visao, setVisao] = useState({ z: 0, x: 0, y: 0 });
  const [prontas, setProntas] = useState({}), [erro, setErro] = useState(""), [alvo, setAlvo] = useState(null);
  const [ver, setVer] = useState({ faca: true, cartelas: false, posicoes: true, registros: true, opacidade: 70 });
  const posicoes = useMemo(() => Array.from({ length: KITS_POR_LOTE }, (_, i) => posicoesDoKit(mapa, i + 1)), [mapa]);
  const ajuste = tamanho.w ? Math.min((tamanho.w - 24) / W, (tamanho.h - 24) / H) : 0;

  const enquadrar = (r, folga = 0.92) => {
    const z = Math.min(tamanho.w / r.w, tamanho.h / r.h) * folga;
    setVisao({ z, x: tamanho.w / 2 - (r.x + r.w / 2) * z, y: tamanho.h / 2 - (r.y + r.h / 2) * z });
  };
  const inteira = () => setVisao({ z: ajuste, x: (tamanho.w - W * ajuste) / 2, y: (tamanho.h - H * ajuste) / 2 });

  useEffect(() => {
    const obs = new ResizeObserver(([e]) => setTamanho({ w: e.contentRect.width, h: e.contentRect.height }));
    obs.observe(caixa.current); return () => obs.disconnect();
  }, []);
  useEffect(() => { if (tamanho.w) inteira(); }, [tamanho.w, tamanho.h]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let vivo = true;
    setErro("");
    const usadas = {};
    setProntas({});
    Promise.all(kits.flatMap((k, i) => (k ? [cabecalhoKit(k).then(c => { if (vivo) usadas[i + "|cab"] = c; }), ...Object.keys(TAMANHOS).map(id => arte(catalogo, k, id).then(a => { if (!vivo) return; usadas[`${i}|${id}`] = a; setProntas({ ...usadas }); }))] : []))).then(() => vivo && setProntas({ ...usadas })).catch(e => vivo && setErro(e.message));
    return () => { vivo = false; };
  }, [catalogo, kits]);

  useEffect(() => {
    const c = tela.current, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!c || !tamanho.w || !visao.z) return;
    const quadro = requestAnimationFrame(() => {
      c.width = Math.round(tamanho.w * dpr); c.height = Math.round(tamanho.h * dpr);
      const ctx = c.getContext("2d"), z = visao.z;
      ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * visao.x, dpr * visao.y);
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
      const v = { x: -visao.x / z, y: -visao.y / z, w: tamanho.w / z, h: tamanho.h / z };
      posicoes.forEach((lista, i) => {
        if (!kits[i]) return;
        const cab = prontas[i + "|cab"];
        if (cab) {
          const f = faixaKit(mapa, i);
          ctx.drawImage(cab, f.x, f.y, f.largura, f.altura);
        }
        for (const p of lista) {
          if (p.x > v.x + v.w || p.x + p.largura < v.x || p.y > v.y + v.h || p.y + p.altura < v.y) continue;
          const a = prontas[`${i}|${p.chave}`];
          if (a) ctx.drawImage(z * dpr > ESCALA_ARTE / 4 ? a.grande : a.pequena, p.x, p.y, p.largura, p.altura);
          else { ctx.fillStyle = "#eceef5"; ctx.fillRect(p.x, p.y, p.largura, p.altura); }
        }
      });
      const fino = 1 / z;
      kits.forEach((k, i) => {
        const r = limitesDoKit(mapa, i + 1);
        if (!k) {
          ctx.fillStyle = "rgba(120,130,160,.12)"; ctx.fillRect(r.x, r.y, r.w, r.h);
          ctx.fillStyle = "#7a8194"; ctx.font = "600 16px Outfit, sans-serif"; ctx.textAlign = "center"; ctx.fillText("Posição livre", r.x + r.w / 2, r.y + r.h / 2);
        }
      });
      if (ver.faca) {
        ctx.globalAlpha = ver.opacidade / 100;
        for (const l of faca.linhas) {
          ctx.strokeStyle = l.cor; ctx.lineWidth = Math.max(l.espessura, fino * 0.7);
          ctx.beginPath(); l.pontos.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (l.fechado) ctx.closePath(); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      if (ver.registros) { ctx.fillStyle = "#000"; for (const r of mapa.registros) { ctx.beginPath(); ctx.arc(r.cx, r.cy, r.raio, 0, Math.PI * 2); ctx.fill(); } }
      if (ver.cartelas) { ctx.strokeStyle = "#7c3aed"; ctx.lineWidth = Math.max(0.6, 2 * fino); for (const k of mapa.kits) for (const ct of k.cartelas) { const r = limitesDaCartela(ct); ctx.strokeRect(r.x, r.y, r.w, r.h); } }
      if (ver.posicoes) kits.forEach((k, i) => {
        // Só na tela: o nome fica acima da faixa impressa e nunca vai para o PDF.
        const r = limitesDoKit(mapa, i + 1); ctx.fillStyle = "#1b2136"; ctx.font = "700 8px Outfit, sans-serif"; ctx.textAlign = "left";
        ctx.fillText(`${i + 1}. ${k ? nomePlano(k.dados) : "livre"}`, r.x + 22, r.y - 6, r.w - 44);
      });
      const indice = kits.findIndex(k => k && k.id === kitSelecionado);
      if (indice >= 0) { const r = limitesDoKit(mapa, indice + 1); ctx.strokeStyle = "#e85d3a"; ctx.lineWidth = 3 * fino; ctx.strokeRect(r.x, r.y, r.w, r.h); }
      if (alvo?.etiqueta && kits[alvo.kit]?.id === kitSelecionado) { const p = alvo.etiqueta; ctx.strokeStyle = "#e85d3a"; ctx.lineWidth = 2 * fino; ctx.strokeRect(p.x, p.y, p.largura, p.altura); }
    });
    return () => cancelAnimationFrame(quadro);
  }, [tamanho, visao, prontas, kits, ver, kitSelecionado, alvo, posicoes, faca, mapa, W, H]);

  const ponto = e => { const r = tela.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const zoomEm = (fator, px = tamanho.w / 2, py = tamanho.h / 2) => setVisao(v => { const z = Math.min(60, Math.max(ajuste * 0.6, v.z * fator)), f = z / v.z; return { z, x: px - (px - v.x) * f, y: py - (py - v.y) * f }; });
  const zoomRef = useRef(); zoomRef.current = zoomEm;
  useEffect(() => {
    const c = tela.current, roda = e => { e.preventDefault(); zoomRef.current(Math.exp(-e.deltaY * 0.0015), ...ponto(e)); };
    c.addEventListener("wheel", roda, { passive: false }); return () => c.removeEventListener("wheel", roda);
  }, []);
  const achar = e => {
    const [px, py] = ponto(e), x = (px - visao.x) / visao.z, y = (py - visao.y) / visao.z, kit = kits.findIndex((_, i) => dentro(limitesDoKit(mapa, i + 1), x, y));
    if (kit < 0) return null;
    const etiqueta = posicoes[kit].find(p => dentro({ x: p.x, y: p.y, w: p.largura, h: p.altura }, x, y)) || null;
    return { kit, etiqueta, cartela: etiqueta?.cartela ?? mapa.kits[kit].cartelas.findIndex(c => dentro(limitesDaCartela(c), x, y)) };
  };
  const clicar = e => { const a = achar(e); setAlvo(a); onSelecionarKit(a && kits[a.kit] ? kits[a.kit].id : null); };
  const indice = kits.findIndex(k => k && k.id === kitSelecionado), kit = kits[indice];
  const alternar = campo => v => setVer(s => ({ ...s, [campo]: v }));

  return <div className="ee-folha" ref={el => { if (el) el.telaCheia = () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen()); }}>
    <div className="ee-barra">
      <button type="button" className="ee-btn" onClick={() => zoomEm(1 / 1.4)} aria-label="Diminuir zoom">−</button><span className="ee-zoom">{ajuste ? Math.round(visao.z / ajuste * 100) : 100}%</span><button type="button" className="ee-btn" onClick={() => zoomEm(1.4)} aria-label="Aumentar zoom">+</button>
      <button type="button" className="ee-btn" onClick={inteira}>Ajustar à tela</button><button type="button" className="ee-btn" onClick={e => e.currentTarget.closest(".ee-folha").telaCheia()}>Tela cheia</button>
      <Marcar rotulo="Faca" valor={ver.faca} onChange={alternar("faca")} /><Marcar rotulo="Cartelas" valor={ver.cartelas} onChange={alternar("cartelas")} /><Marcar rotulo="Nomes dos kits" valor={ver.posicoes} onChange={alternar("posicoes")} /><Marcar rotulo="Registros" valor={ver.registros} onChange={alternar("registros")} />
      <Faixa rotulo="Opacidade da faca" min={5} max={100} passo={5} casas={0} unidade="%" valor={ver.opacidade} onChange={alternar("opacidade")} disabled={!ver.faca} />
    </div>
    <div className="ee-folha-area" ref={caixa}><canvas ref={tela} style={{ width: tamanho.w, height: tamanho.h }} role="img" aria-label="Folha de 1220 por 853,37 milímetros com seis kits"
      onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); arraste.current = { x: e.clientX, y: e.clientY, v: visao, mexeu: false }; }}
      onPointerMove={e => { const a = arraste.current; if (!a) return; const dx = e.clientX - a.x, dy = e.clientY - a.y; if (!a.mexeu && Math.hypot(dx, dy) < 4) return; a.mexeu = true; setVisao({ ...a.v, x: a.v.x + dx, y: a.v.y + dy }); }}
      onPointerUp={e => { const a = arraste.current; arraste.current = null; if (a && !a.mexeu) clicar(e); }} onPointerCancel={() => { arraste.current = null; }}
      onDoubleClick={e => { const a = achar(e); if (a?.etiqueta) { const p = a.etiqueta; enquadrar({ x: p.x, y: p.y, w: p.largura, h: p.altura }, 0.7); } }} />
      {erro && <p className="ee-erro flutuante" role="alert">{erro}</p>}</div>
    <div className="ee-barra baixa">{kit ? <><b>Kit {indice + 1}: {nomePlano(kit.dados)}</b><span>{kit.descricao.tema}{kit.pedido.codigo ? ` · ${kit.pedido.codigo}` : ""}</span>
      <button type="button" className="ee-btn" onClick={() => enquadrar(limitesDoKit(mapa, indice + 1))}>Ampliar kit</button>
      {mapa.kits[indice].cartelas.map((c, i) => <button type="button" className="ee-btn" key={c.chaveFundo} onClick={() => enquadrar(limitesDaCartela(c))}>Cartela {["grande", "média", "pequena"][i]}</button>)}
      <button type="button" className="ee-btn" disabled={!alvo?.etiqueta} onClick={() => { const p = alvo.etiqueta; enquadrar({ x: p.x, y: p.y, w: p.largura, h: p.altura }, 0.7); }}>Ampliar etiqueta</button>
      {alvo?.etiqueta && <span className="ee-dica">Linha {alvo.etiqueta.linha + 1}, coluna {alvo.etiqueta.coluna + 1} · x {alvo.etiqueta.x.toFixed(5).replace(".", ",")} · y {alvo.etiqueta.y.toFixed(5).replace(".", ",")} mm</span>}
      <span className="ee-espaco" />{onEditarKit && <button type="button" className="ee-btn forte" onClick={() => onEditarKit(kit)}>Editar este kit</button>}</>
      : <span className="ee-dica">Clique em um kit para selecionar. Role para dar zoom, arraste para mover e clique duas vezes em uma etiqueta para ampliar. O PDF final usa as linhas <i style={{ color: "#EC2A90" }}>magenta</i> como CutContour. As linhas <i style={{ color: CIANO }}>ciano</i> aparecem só na prévia e na conferência.</span>}</div>
  </div>;
}
