import { useEffect, useRef, useState } from "react";
import EtiquetaCanvas from "./EtiquetaCanvas";
import { BotaoIcone, Janela, Marcar, Numero, Segmentos, useMedida } from "./comum";
import { ControlesPersonagem } from "./SeletorPersonagens";
import { ControlesCampos, ControlesPainel, ControlesTexto } from "./ConfiguracaoTextos";
import { ELEMENTOS, TAMANHOS, alinharElemento, caixaDe, moverElemento, nomePlano } from "../../lib/etiquetas-layout.mjs";

export const PosicaoMm = ({ cfg, layout, elemento, onAlterar }) => {
  const c = layout?.seguro && caixaDe(layout, elemento);
  if (!c) return null;
  return <div className="ee-posicao"><span>Centro</span>
    <label>X <Numero valor={c.x + c.w / 2} passo={0.1} aria-label="Centro X em mm" onChange={v => onAlterar(moverElemento(cfg, layout, elemento, v - (c.x + c.w / 2), 0), `x-${elemento}`)} /></label>
    <label>Y <Numero valor={c.y + c.h / 2} passo={0.1} aria-label="Centro Y em mm" onChange={v => onAlterar(moverElemento(cfg, layout, elemento, 0, v - (c.y + c.h / 2)), `y-${elemento}`)} /></label><i>mm</i></div>;
};

const ALINHAR = [["esquerda", "Esquerda"], ["centroX", "Centro ↔"], ["direita", "Direita"], ["topo", "Topo"], ["centroY", "Centro ↕"], ["base", "Base"], ["centro", "Centralizar"]];

// Recebe e devolve a configuração de um tamanho; quem guarda o histórico é a tela principal.
export default function EditorEtiqueta({ catalogo, fontes, recomendada, config, dados, tamanhoId, onTamanho, onAlterar, onContornoBranco, onRestaurar, onAplicarDemais, desfazer, refazer, podeDesfazer, podeRefazer, onFechar }) {
  const T = TAMANHOS[tamanhoId], cfg = config.tamanhos[tamanhoId];
  const [elemento, setElemento] = useState("personagem"), [layout, setLayout] = useState(null), [margens, setMargens] = useState(true), [guias, setGuias] = useState(true);
  const [area, medida] = useMedida();
  const escala = Math.max(4, Math.min((medida.w - 40) / T.largura, (medida.h - 40) / T.altura));
  const alterar = (novo, chave) => onAlterar(tamanhoId, novo, chave);
  const parte = (nome, campos, chave) => alterar({ ...cfg, [nome]: { ...cfg[nome], ...campos } }, `${nome}-${chave}`);

  const estado = useRef(); estado.current = { cfg, layout, elemento, alterar, desfazer, refazer };
  useEffect(() => {
    const tecla = e => {
      const s = estado.current;
      if (/^(INPUT|SELECT|TEXTAREA)$/u.test(e.target.tagName) && e.target.type !== "checkbox") return;
      if ((e.ctrlKey || e.metaKey) && /^[zy]$/iu.test(e.key)) { e.preventDefault(); if (e.key.toLowerCase() === "y" || e.shiftKey) s.refazer(); else s.desfazer(); return; }
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d || !s.elemento || !s.layout?.seguro) return;
      e.preventDefault();
      const passo = e.shiftKey ? 1 : 0.1;
      s.alterar(moverElemento(s.cfg, s.layout, s.elemento, d[0] * passo, d[1] * passo), `setas-${s.elemento}`);
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);

  const posicao = <PosicaoMm cfg={cfg} layout={layout} elemento={elemento} onAlterar={alterar} />;
  return <Janela larga titulo={`Editar etiqueta ${T.nome.toLowerCase()} · ${T.medida}`} onFechar={onFechar}>
    <div className="ee-editor">
      <div className="ee-editor-centro">
        <div className="ee-barra">
          <Segmentos rotulo="Tamanho" opcoes={Object.values(TAMANHOS).map(t => [t.id, t.nome])} valor={tamanhoId} onChange={id => { setLayout(null); onTamanho(id); }} />
          <BotaoIcone n="desfazer" titulo="Desfazer (Ctrl+Z)" disabled={!podeDesfazer} onClick={desfazer} /><BotaoIcone n="refazer" titulo="Refazer (Ctrl+Y)" disabled={!podeRefazer} onClick={refazer} />
          <Marcar rotulo="Margens" valor={margens} onChange={setMargens} /><Marcar rotulo="Guias" valor={guias} onChange={setGuias} />
          <span className="ee-espaco" />
          <button type="button" className="ee-btn" onClick={() => onRestaurar(tamanhoId)}>Restaurar layout</button>
          <button type="button" className="ee-btn" onClick={() => onAplicarDemais(tamanhoId)}>Aplicar aos demais tamanhos</button>
        </div>
        <div className="ee-editor-area" ref={area}>{medida.w > 0 && <EtiquetaCanvas key={tamanhoId} catalogo={catalogo} config={config} dados={dados} tamanhoId={tamanhoId} escala={escala} selecionado={elemento} onSelecionar={setElemento} onAlterar={alterar} onLayout={(_, l) => setLayout(l)} margens={margens} guias={guias} />}</div>
        <Avisos avisos={layout?.avisos} />
        <p className="ee-dica">Arraste para mover e puxe os cantos para redimensionar. Setas movem 0,1 mm; com Shift, 1 mm. Segure Alt para não encaixar nas guias.</p>
      </div>
      <aside>
        <Segmentos rotulo="Elemento" opcoes={[...Object.entries(ELEMENTOS).map(([id, n]) => [id, id === "painel" ? "Contraste" : id === "info" ? "Infos" : n])]} valor={elemento} onChange={setElemento} />
        <div className="ee-rolagem">
          {elemento && <div className="ee-alinhar">{ALINHAR.map(([id, n]) => <button type="button" key={id} className="ee-btn" disabled={!layout?.seguro || !caixaDe(layout, elemento)} onClick={() => alterar(alinharElemento(cfg, layout, elemento, id), `alinhar-${Date.now()}`)}>{n}</button>)}</div>}
          {elemento === "personagem" && <ControlesPersonagem p={cfg.personagem} onMudar={(c, k) => parte("personagem", c, k)} onRestaurar={() => parte("personagem", { x: null, y: null, escala: 1, rotacao: 0, espelhar: false, visivel: true }, "restaurar")} posicao={posicao} />}
          {(elemento === "nome" || elemento === "info") && <>
            <ControlesTexto parte={elemento} estilo={cfg[elemento]} fontes={fontes} recomendada={recomendada} texto={nomePlano(dados)} unico tamanhoAtual={layout?.nome?.tamanho} onMudar={(c, k) => parte(elemento, c, k)} posicao={posicao} />
            {elemento === "info" && <ControlesCampos campos={cfg.campos} onMudar={(c, k) => parte("campos", c, k)} />}</>}
          {elemento === "painel" && <ControlesPainel p={cfg.painel} layout={layout} unico posicao={posicao} onMudar={(c, k, contorno) => (contorno ? onContornoBranco([tamanhoId]) : parte("painel", c, k))} />}
          {!elemento && <p className="ee-vazio">Clique em um elemento da etiqueta.</p>}
        </div>
      </aside>
    </div>
  </Janela>;
}

export const Avisos = ({ avisos }) => (avisos?.length ? <ul className="ee-avisos">{avisos.map(a => <li key={a.codigo} className={a.grave ? "grave" : ""}>{a.texto}</li>)}</ul> : null);
