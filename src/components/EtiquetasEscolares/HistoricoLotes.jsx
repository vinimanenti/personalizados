import { useState } from "react";
import { BotaoConfirmar } from "./comum";
import { semAcento } from "../../lib/etiquetas-catalogo.mjs";
import { nomePlano } from "../../lib/etiquetas-layout.mjs";
import { numeroLote } from "../../lib/etiquetas-fila.mjs";

export default function HistoricoLotes({ lotes, selecionado, onSelecionar, onReimprimir, onRelatorio, onDevolver, onApagar, bloqueado }) {
  const [busca, setBusca] = useState("");
  const palavras = semAcento(busca).split(/\s+/u).filter(Boolean);
  const visiveis = lotes.filter(l => { const t = semAcento([numeroLote(l.numero), ...l.kits.flatMap(k => [nomePlano(k.dados), k.pedido.codigo, k.pedido.sku, k.descricao.tema])].join(" ")); return palavras.every(p => t.includes(p)); });
  return <>
    <input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar aluno, SKU, pedido ou lote" aria-label="Buscar no histórico" />
    <div className="ee-rolagem">{visiveis.map(l => <div key={l.id} className={`ee-item-lote${selecionado === l.id ? " ativo" : ""}`}>
      <button type="button" className="ee-item-topo" onClick={() => onSelecionar(l.id)}><b>Lote {numeroLote(l.numero)}</b><span>{new Date(l.criadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span></button>
      <ol>{l.kits.map(k => <li key={k.id}>{nomePlano(k.dados)} <small>{k.descricao.tema}{k.pedido.codigo ? ` · ${k.pedido.codigo}` : ""}</small></li>)}</ol>
      <div className="ee-linha"><button type="button" className="ee-btn" disabled={bloqueado} onClick={() => onReimprimir(l)}>Reimprimir</button><button type="button" className="ee-btn" disabled={bloqueado} onClick={() => onRelatorio([l])}>Relatório</button>
        <BotaoConfirmar disabled={bloqueado} confirmar="Devolver cópias?" title="Coloca uma cópia dos kits no fim da fila; o lote continua no histórico" onClick={() => onDevolver(l)}>Voltar à fila</BotaoConfirmar><BotaoConfirmar disabled={bloqueado} confirmar="Apagar lote?" onClick={() => onApagar(l)}>Apagar</BotaoConfirmar></div>
      {l.reimpressoes > 0 && <small className="ee-dica">Reimpresso {l.reimpressoes}×</small>}
    </div>)}
    {!visiveis.length && <p className="ee-vazio">{lotes.length ? "Nenhum lote encontrado." : "Os lotes gerados aparecem aqui."}</p>}</div>
  </>;
}
