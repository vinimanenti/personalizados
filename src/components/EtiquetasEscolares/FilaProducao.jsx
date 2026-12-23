import { useState } from "react";
import EtiquetaCanvas from "./EtiquetaCanvas";
import { VisualizarKit } from "./PreviewEtiquetas";
import { BotaoConfirmar, BotaoIcone, Marcar } from "./comum";
import { semAcento } from "../../lib/etiquetas-catalogo.mjs";
import { nomePlano } from "../../lib/etiquetas-layout.mjs";
import { duplicarKit, kitsDoPedido, moverAntes, moverParaLote, numeroLote, resumoFila, trocar } from "../../lib/etiquetas-fila.mjs";

export function ResumoFila({ fila }) {
  const r = resumoFila(fila);
  return <div className="ee-resumo">{[[r.kits, "kits na fila"], [r.arquivos, r.arquivos === 1 ? "arquivo completo" : "arquivos completos"], [r.restantes, "kits restantes"], [r.livres, "posições livres"], [r.faltam, "faltam para o próximo arquivo"], [r.etiquetas.toLocaleString("pt-BR"), "etiquetas a produzir"]].map(([n, t]) => <div key={t}><b>{n}</b><span>{t}</span></div>)}</div>;
}

export default function FilaProducao({ catalogo, fila, lotes, usados, mudarFila, onEditar, onAbrirLote, onNovo, bloqueado }) {
  const [busca, setBusca] = useState(""), [visto, setVisto] = useState(null), [arrastando, setArrastando] = useState(null), [alvo, setAlvo] = useState(null);
  const palavras = semAcento(busca).split(/\s+/u).filter(Boolean);
  const bate = k => { const t = semAcento([nomePlano(k.dados), k.pedido.codigo, k.pedido.loja, k.pedido.sku, k.descricao.tema].join(" ")); return palavras.every(p => t.includes(p)); };
  const espera = fila.filter(k => k.selecionado === false);
  const soltar = destino => e => { e.preventDefault(); if (arrastando) mudarFila(f => (destino ? trocar(f, arrastando, destino) : moverAntes(f, arrastando, null))); setArrastando(null); setAlvo(null); };
  const areaSolta = destino => bloqueado ? {} : { onDragOver: e => { if (arrastando) { e.preventDefault(); setAlvo(destino || "fim"); } }, onDragLeave: () => setAlvo(null), onDrop: soltar(destino) };

  const cartao = (k, i, lote) => {
    const doPedido = kitsDoPedido(fila, k), nome = nomePlano(k.dados), pos = fila.indexOf(k);
    return <article key={k.id} className={`ee-kit${bate(k) ? "" : " apagado"}${alvo === k.id && arrastando !== k.id ? " alvo" : ""}${arrastando === k.id ? " arrastando" : ""}`} draggable={!bloqueado} onDragStart={e => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", k.id); setArrastando(k.id); }} onDragEnd={() => { setArrastando(null); setAlvo(null); }} {...(lote ? areaSolta(k.id) : {})}>
      <div className="ee-kit-topo"><Marcar rotulo={lote ? `Posição ${i + 1}` : "Em espera"} valor={k.selecionado !== false} title="Selecionado para impressão" disabled={bloqueado} onChange={v => mudarFila(f => f.map(x => (x.id === k.id ? { ...x, selecionado: v } : x)))} />
        <BotaoIcone n="esq" titulo="Mover para antes" disabled={bloqueado || pos === 0} onClick={() => mudarFila(f => trocar(f, k.id, f[f.findIndex(x => x.id === k.id) - 1]?.id))} /><BotaoIcone n="dir" titulo="Mover para depois" disabled={bloqueado || pos === fila.length - 1} onClick={() => mudarFila(f => trocar(f, k.id, f[f.findIndex(x => x.id === k.id) + 1]?.id))} /></div>
      <button type="button" className="ee-kit-img" onClick={() => setVisto(k)} title="Visualizar as três etiquetas"><EtiquetaCanvas catalogo={catalogo} config={k.config} dados={k.dados} tamanhoId="60x40" escala={3.4} /></button>
      <h4 title={nome}>{nome}</h4>
      <dl><div><dt>Pedido</dt><dd>{k.pedido.codigo || "—"}</dd></div><div><dt>Loja</dt><dd>{k.pedido.loja || "—"}</dd></div><div><dt>Tema</dt><dd>{k.descricao.tema}</dd></div><div><dt>SKU</dt><dd title={k.pedido.sku}>{k.pedido.sku || "—"}</dd></div><div><dt>Personagem</dt><dd title={k.descricao.personagem}>{k.descricao.personagem}</dd></div><div><dt>Fundo</dt><dd>{k.descricao.fundo}</dd></div>
        <div><dt>Kits do pedido</dt><dd>{doPedido.length > 1 ? `${doPedido.indexOf(k) + 1} de ${doPedido.length}` : "1"}</dd></div><div><dt>Status</dt><dd className={lote?.completo ? "bom" : ""}>{!lote ? "Em espera" : lote.completo ? "Pronto para impressão" : `Aguardando ${lote.livres}`}</dd></div></dl>
      {k.pedido.obs && <p className="ee-obs" title={k.pedido.obs}>{k.pedido.obs}</p>}
      {lotes.length > 1 && lote && <select value={lote.numero} aria-label={`Mover ${nome} para outro lote`} disabled={bloqueado} onChange={e => mudarFila(f => moverParaLote(f, k.id, Number(e.target.value), usados))}>{lotes.map(l => <option key={l.numero} value={l.numero}>{l === lote ? `Lote ${numeroLote(l.numero)}` : `Mover para o lote ${numeroLote(l.numero)}`}</option>)}</select>}
      <div className="ee-linha"><button type="button" className="ee-btn" disabled={bloqueado} onClick={() => onEditar(k)}>Editar</button><button type="button" className="ee-btn" disabled={bloqueado} onClick={() => mudarFila(f => duplicarKit(f, k.id))}>Duplicar</button><BotaoConfirmar disabled={bloqueado} confirmar="Remover?" onClick={() => mudarFila(f => f.filter(x => x.id !== k.id))}>Remover</BotaoConfirmar></div>
    </article>;
  };

  return <div className="ee-fila">
    <ResumoFila fila={fila} />
    {!fila.length ? <div className="ee-vazio grande"><b>A fila está vazia</b><p>Personalize um kit e clique em Adicionar à fila. A cada seis kits, um arquivo fica pronto.</p><button type="button" className="ee-btn forte" onClick={onNovo}>Personalizar um kit</button></div> : <>
      <div className="ee-barra"><input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Destacar por nome, pedido, loja, SKU ou tema" aria-label="Buscar na fila" />
        <button type="button" className="ee-btn" disabled={bloqueado} onClick={() => mudarFila(f => f.map(k => ({ ...k, selecionado: true })))}>Selecionar todos</button><button type="button" className="ee-btn" disabled={bloqueado} onClick={() => mudarFila(f => f.map(k => ({ ...k, selecionado: false })))}>Deixar todos em espera</button>
        <span className="ee-dica">Arraste um kit sobre outro para trocar as posições.</span></div>
      {lotes.map(l => <section key={l.numero} className="ee-lote"><header><h3>Lote {numeroLote(l.numero)}</h3><span>{l.kits.length}/6 kits · {l.etiquetas.toLocaleString("pt-BR")} etiquetas</span><span className={`ee-selo ${l.completo ? "ok" : "alerta"}`}>{l.completo ? "Pronto para impressão" : `Aguardando ${l.livres} ${l.livres === 1 ? "kit" : "kits"}`}</span><span className="ee-espaco" /><button type="button" className="ee-btn" onClick={() => onAbrirLote(l.numero)}>Ver na folha</button></header>
        <div className="ee-kits">{l.kits.map((k, i) => cartao(k, i, l))}{Array.from({ length: l.livres }, (_, i) => <div key={i} className={`ee-livre${alvo === "fim" ? " alvo" : ""}`} {...areaSolta(null)}><span>Posição {l.kits.length + i + 1}</span>Livre</div>)}</div></section>)}
      {espera.length > 0 && <section className="ee-lote"><header><h3>Em espera</h3><span>{espera.length} {espera.length === 1 ? "kit fora" : "kits fora"} da impressão. Marque a caixa para voltar aos lotes.</span></header><div className="ee-kits">{espera.map((k, i) => cartao(k, i, null))}</div></section>}
    </>}
    {visto && <VisualizarKit titulo={`${nomePlano(visto.dados)} · ${visto.descricao.tema}`} catalogo={catalogo} config={visto.config} dados={visto.dados} onFechar={() => setVisto(null)} />}
  </div>;
}
