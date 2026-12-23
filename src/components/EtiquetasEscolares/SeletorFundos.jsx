import { idFundoPadrao, opcoesFundos, urlRecurso } from "../../lib/etiquetas-catalogo.mjs";
import { BotaoIcone, Cor, Faixa, Segmentos } from "./comum";

export default function SeletorFundos({ variante, fundo, onMudar }) {
  const opcoes = opcoesFundos(variante), indice = Math.max(0, opcoes.findIndex(o => o.id === fundo.id)), padrao = idFundoPadrao(variante);
  const passar = d => onMudar({ tipo: "imagem", id: opcoes[(indice + d + opcoes.length) % opcoes.length].id }, "fundo");
  return <>
    <Segmentos rotulo="Tipo de fundo" opcoes={[["imagem", "Do tema"], ["branco", "Branco"], ["cor", "Cor sólida"]]} valor={fundo.tipo} onChange={tipo => onMudar({ tipo }, "tipo")} />
    <div className="ee-atual">
      <BotaoIcone n="esq" titulo="Fundo anterior" onClick={() => passar(-1)} />
      <div><b>{fundo.tipo === "imagem" ? `Fundo ${fundo.id}` : fundo.tipo === "branco" ? "Fundo branco" : "Cor sólida"}</b><small>{opcoes.length} {opcoes.length === 1 ? "fundo disponível" : "fundos disponíveis"}</small></div>
      <button type="button" className="ee-btn" disabled={fundo.tipo === "imagem" && fundo.id === padrao} onClick={() => onMudar({ tipo: "imagem", id: padrao, opacidade: 1 }, "fundo")}>Usar o recomendado</button>
      <BotaoIcone n="dir" titulo="Próximo fundo" onClick={() => passar(1)} />
    </div>
    <div className="ee-controles">
      {fundo.tipo === "cor" && <Cor rotulo="Cor do fundo" valor={fundo.cor} onChange={cor => onMudar({ cor }, "cor")} />}
      {fundo.tipo !== "branco" && <Faixa rotulo="Opacidade" unidade="%" min={0} max={100} passo={1} casas={0} valor={fundo.opacidade * 100} onChange={v => onMudar({ opacidade: v / 100 }, "opacidade")} />}
    </div>
    <div className="ee-rolagem"><div className="ee-grade fundos">
      {opcoes.map(o => { const ativo = fundo.tipo === "imagem" && o.id === fundo.id; return <div key={o.id} className={`ee-opcao${ativo ? " ativo" : ""}`}>
        <button type="button" className="ee-opcao-area" aria-pressed={ativo} onClick={() => onMudar({ tipo: "imagem", id: o.id }, "fundo")}><img src={urlRecurso(o.fundos["45x30"])} alt="" loading="lazy" decoding="async" /><b>Fundo {o.id}</b>{o.id === padrao && <small>recomendado</small>}</button>
      </div>; })}
    </div></div>
  </>;
}
