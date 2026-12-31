import { useEffect } from "react";

/** Setas dos dois lados da folha, para passar de pedido em pedido. A lista da esquerda acompanha o escolhido. */
export function Setas({ chave, anterior, proximo, children }) {
  useEffect(() => { document.querySelector(".mc-lista .ld-linha.sel")?.scrollIntoView({ block: "nearest" }); }, [chave]);
  const seta = (ir, rotulo, d) => (
    <button className="mc-seta" disabled={!ir} onClick={ir || undefined} aria-label={rotulo} title={rotulo}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
    </button>
  );
  return <div className="mc-setas">{seta(anterior, "Pedido anterior", "M15 5l-7 7 7 7")}{children}{seta(proximo, "Próximo pedido", "M9 5l7 7-7 7")}</div>;
}

/** Todas as observações que vieram da planilha. Clicar leva ao pedido. itens: [{ id, nomes, codigo, texto }]. */
export function ListaObs({ itens, atual, onIr }) {
  if (!itens.length) return null;
  return <section className="mc-obs" aria-label="Observações da planilha">
    <h4>⚠ Observações ({itens.length})</h4>
    <div>{itens.map(o => (
      <button key={o.id} aria-current={o.id === atual ? "true" : undefined} title={`Abrir ${o.codigo}`} onClick={() => onIr(o.id)}>
        <b>{o.nomes || o.codigo}</b><span>{o.texto}</span>
      </button>
    ))}</div>
  </section>;
}
