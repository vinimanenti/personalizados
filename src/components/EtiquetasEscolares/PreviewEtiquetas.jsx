import { useState } from "react";
import EtiquetaCanvas from "./EtiquetaCanvas";
import { Avisos } from "./EditorEtiqueta";
import { BotaoIcone, Janela, useMedida } from "./comum";
import { TAMANHOS, nomePlano } from "../../lib/etiquetas-layout.mjs";

// As três etiquetas na mesma escala: a proporção entre elas é a real.
export default function PreviewEtiquetas({ catalogo, config, dados, layouts, onLayout }) {
  const [ref, medida] = useMedida(), [ampliada, setAmpliada] = useState(null);
  const escala = Math.max(2.5, Math.min((medida.w - 76) / 105, (medida.h - 190) / 51.25, 11));
  const cartao = id => {
    const T = TAMANHOS[id], semNome = !nomePlano(dados), avisos = semNome ? [] : layouts[id]?.avisos || [];
    return <section key={id} className="ee-previa" aria-label={`Etiqueta ${T.nome}`}>
      <header><div><b>{T.nome}</b> <span>{T.medida} · {T.quantidade} un.</span></div>
        <span className={`ee-selo ${semNome ? "" : avisos.some(a => a.grave) ? "erro" : avisos.length ? "alerta" : "ok"}`} title={avisos.map(a => a.texto).join("\n") || "Leitura boa"}>{!layouts[id] || semNome ? "Sem nome" : avisos.length ? `${avisos.length} ${avisos.length === 1 ? "aviso" : "avisos"}` : "Boa leitura"}</span>
        <BotaoIcone n="ampliar" titulo={`Ampliar ${T.nome.toLowerCase()}`} onClick={() => setAmpliada(id)} /></header>
      <div onDoubleClick={() => setAmpliada(id)}><EtiquetaCanvas catalogo={catalogo} config={config} dados={dados} tamanhoId={id} escala={escala} onLayout={onLayout} /></div>
    </section>;
  };
  const avisos = !nomePlano(dados) ? [] : Object.values(TAMANHOS).flatMap(T => (layouts[T.id]?.avisos || []).map(a => ({ ...a, codigo: `${T.id}-${a.codigo}`, texto: `${T.nome}: ${a.texto}` })));
  return <div className="ee-previas" ref={ref}>
    {medida.w > 0 && <><div className="ee-previas-linha">{cartao("60x40")}{cartao("45x30")}</div><div className="ee-previas-linha">{cartao("30x11")}<Avisos avisos={avisos} /></div></>}
    {ampliada && <VisualizarKit titulo={`Etiqueta ${TAMANHOS[ampliada].nome.toLowerCase()} · ${TAMANHOS[ampliada].medida}`} catalogo={catalogo} config={config} dados={dados} ids={[ampliada]} onFechar={() => setAmpliada(null)} />}
  </div>;
}

export function VisualizarKit({ titulo, catalogo, config, dados, ids = Object.keys(TAMANHOS), onFechar, children }) {
  const largura = Math.min(window.innerWidth - 140, 1100), alturaMax = window.innerHeight - 260;
  const escala = ids.length === 1 ? Math.min(largura / TAMANHOS[ids[0]].largura, alturaMax / TAMANHOS[ids[0]].altura) : Math.min(largura / 110, alturaMax / 60);
  return <Janela titulo={titulo || nomePlano(dados)} onFechar={onFechar}>
    <div className="ee-visualizar">{ids.map(id => <figure key={id}><EtiquetaCanvas catalogo={catalogo} config={config} dados={dados} tamanhoId={id} escala={escala} />{ids.length > 1 && <figcaption>{TAMANHOS[id].nome} · {TAMANHOS[id].medida} · {TAMANHOS[id].quantidade} un.</figcaption>}</figure>)}</div>
    {children}
  </Janela>;
}
