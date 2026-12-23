import { useState } from "react";
import { BotaoConfirmar, BotaoIcone } from "./comum";
import { acharVariante, NOME_CATEGORIA } from "../../lib/etiquetas-catalogo.mjs";

export const nomeVariante = (catalogo, varianteId) => {
  const a = acharVariante(catalogo, varianteId);
  return a ? `${a.tema.nome}${a.tema.variantes.length > 1 ? ` (${NOME_CATEGORIA[a.variante.categoria]})` : ""}` : varianteId;
};

// Modelos guardam só o visual. Nome, escola e telefone do aluno nunca entram aqui.
export default function ModelosTema({ catalogo, varianteId, guardados, onSalvarPadrao, onRestaurarOriginal, onRemoverPadrao, onCopiarDe, onSalvarNovo, onAplicar, onDuplicar, onExcluir }) {
  const [nome, setNome] = useState(""), [origem, setOrigem] = useState("");
  const temPadrao = Boolean(guardados.padroes[varianteId]), titulo = nomeVariante(catalogo, varianteId);
  const daqui = guardados.modelos.filter(m => m.varianteId === varianteId), outros = guardados.modelos.filter(m => m.varianteId !== varianteId);
  const variantes = catalogo.temas.flatMap(t => t.variantes.map(v => v.id)).filter(id => id !== varianteId);
  const linha = m => <li key={m.id}><div><b>{m.nome}</b><small>{nomeVariante(catalogo, m.varianteId)}</small></div>
    <button type="button" className="ee-btn" onClick={() => onAplicar(m)}>Aplicar</button><BotaoIcone n="copiar" titulo={`Duplicar ${m.nome}`} onClick={() => onDuplicar(m)} /><BotaoConfirmar confirmar="Excluir?" onClick={() => onExcluir(m)}>Excluir</BotaoConfirmar></li>;
  return <div className="ee-painel-corpo"><div className="ee-rolagem">
    <div className="ee-bloco"><h4>Padrão de {titulo}</h4>
      <p className="ee-dica">{temPadrao ? "Este tema abre com o padrão que você salvou." : "Este tema abre com o layout original."} Os dados do aluno não são salvos.</p>
      <button type="button" className="ee-btn forte largo" onClick={onSalvarPadrao}>Salvar como padrão deste tema</button>
      <button type="button" className="ee-btn largo" onClick={onRestaurarOriginal}>Restaurar padrão original</button>
      {temPadrao && <BotaoConfirmar className="ee-btn largo" confirmar="Confirmar: apagar o padrão salvo" onClick={onRemoverPadrao}>Apagar o padrão salvo</BotaoConfirmar>}
    </div>
    <div className="ee-bloco"><h4>Copiar o visual de outro tema</h4>
      <p className="ee-dica">Traz cores, fontes e posições. O personagem e o fundo continuam os deste tema.</p>
      <div className="ee-linha"><select value={origem} onChange={e => setOrigem(e.target.value)} aria-label="Tema de origem"><option value="">Escolha o tema…</option>{variantes.map(id => <option key={id} value={id}>{nomeVariante(catalogo, id)}{guardados.padroes[id] ? " ★" : ""}</option>)}</select>
        <button type="button" className="ee-btn" disabled={!origem} onClick={() => onCopiarDe(origem)}>Copiar</button></div>
    </div>
    <div className="ee-bloco"><h4>Modelos salvos</h4>
      <form className="ee-linha" onSubmit={e => { e.preventDefault(); if (nome.trim() && onSalvarNovo(nome.trim())) setNome(""); }}><input value={nome} maxLength={60} onChange={e => setNome(e.target.value)} placeholder="Nome do novo modelo" aria-label="Nome do novo modelo" /><button className="ee-btn" disabled={!nome.trim()}>Salvar como novo modelo</button></form>
      {daqui.length + outros.length ? <ul className="ee-modelos">{daqui.map(linha)}{outros.map(linha)}</ul> : <p className="ee-vazio">Nenhum modelo salvo ainda.</p>}
    </div>
  </div></div>;
}
