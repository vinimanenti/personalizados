import { useState } from "react";
import { idPersonagemPadrao, opcoesPersonagens, urlRecurso } from "../../lib/etiquetas-catalogo.mjs";
import { BotaoIcone, Faixa, Icone, Janela, Marcar } from "./comum";

export const ControlesPersonagem = ({ p, onMudar, onRestaurar, posicao }) => <div className="ee-controles">
  <Marcar rotulo="Mostrar personagem" valor={p.visivel} onChange={v => onMudar({ visivel: v }, "visivel")} />
  <Marcar rotulo="Espelhar" valor={p.espelhar} onChange={v => onMudar({ espelhar: v }, "espelhar")} />
  <Faixa rotulo="Tamanho" unidade="%" min={20} max={300} passo={1} casas={0} valor={p.escala * 100} onChange={v => onMudar({ escala: v / 100 }, "escala")} disabled={!p.visivel} />
  <Faixa rotulo="Rotação" unidade="°" min={-180} max={180} passo={1} casas={0} valor={p.rotacao} onChange={v => onMudar({ rotacao: v }, "rotacao")} disabled={!p.visivel} />
  {posicao}
  <button type="button" className="ee-btn" onClick={onRestaurar}><Icone n="voltar" s={14} /> Posição original</button>
</div>;

export default function SeletorPersonagens({ variante, atual, visivel, onEscolher, onVisivel, children }) {
  const opcoes = opcoesPersonagens(variante), indice = Math.max(0, opcoes.findIndex(o => o.id === atual)), opcao = opcoes[indice], padrao = idPersonagemPadrao(variante);
  const [ampliado, setAmpliado] = useState(false);
  const passar = d => onEscolher(opcoes[(indice + d + opcoes.length) % opcoes.length].id);
  if (!opcao) return <p className="ee-vazio">Este tema não tem personagens no catálogo.</p>;
  return <>
    <div className="ee-atual">
      <BotaoIcone n="esq" titulo="Personagem anterior" onClick={() => passar(-1)} />
      <button type="button" className="ee-atual-img" onClick={() => setAmpliado(true)} title="Ampliar"><img src={urlRecurso(opcao.miniatura || opcao.arquivo)} alt="" /></button>
      <div><b>{opcao.nome}</b><small>{indice + 1} de {opcoes.length}{opcao.grupo ? ` · ${opcao.grupo}` : ""}{opcao.id === padrao ? " · recomendado" : ""}</small>
        <div className="ee-linha">
          <button type="button" className="ee-btn" disabled={atual === padrao} onClick={() => onEscolher(padrao)}>Usar o recomendado</button>
          <button type="button" className="ee-btn" onClick={() => onVisivel(!visivel)}>{visivel ? "Ocultar" : "Mostrar"}</button>
        </div></div>
      <BotaoIcone n="dir" titulo="Próximo personagem" onClick={() => passar(1)} />
    </div>
    <div className="ee-rolagem"><div className="ee-grade">
      {opcoes.map(o => <div key={o.id} className={`ee-opcao${o.id === atual ? " ativo" : ""}`}>
        <button type="button" className="ee-opcao-area" aria-pressed={o.id === atual} onClick={() => onEscolher(o.id)} title={o.nome}><img src={urlRecurso(o.miniatura || o.arquivo)} alt="" loading="lazy" decoding="async" /><b>{o.nome}</b>{o.grupo && <small>{o.grupo}</small>}</button>
      </div>)}
    </div>{children}</div>
    {ampliado && <Janela titulo={`${opcao.nome} (${indice + 1} de ${opcoes.length})`} onFechar={() => setAmpliado(false)}>
      <div className="ee-ampliado"><BotaoIcone n="esq" titulo="Anterior" onClick={() => passar(-1)} /><img src={urlRecurso(opcao.arquivo)} alt={opcao.nome} /><BotaoIcone n="dir" titulo="Próximo" onClick={() => passar(1)} /></div>
    </Janela>}
  </>;
}
