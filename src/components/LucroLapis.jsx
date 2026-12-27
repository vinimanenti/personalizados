import { useMemo, useState } from "react";
import CampoReais from "./CampoReais";
import { KITS, chaveKit, csvDoLucro, lucroPorPedido, noPeriodo, totais } from "../lib/lapis-lucro.mjs";

const mini = { padding: "5px 9px", fontSize: 12 };
const linha = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, color: "var(--t2)" };
const AMARELO = "#fbbf24", VERDE = "#4ade80", VERMELHO = "#f87171";
const reais = v => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = v => `${v.toFixed(1).replace(".", ",")}%`;
const corDe = v => (v < 0 ? VERMELHO : VERDE);
const PERIODOS = [["hoje", "Hoje"], ["semana", "7 dias"], ["mes", "Este mês"], ["tudo", "Tudo"]];
const cel = { padding: "7px 8px", textAlign: "right", whiteSpace: "nowrap" }, celEsq = { ...cel, textAlign: "left" };

const TEXTOS = { data: "Impresso", material: "Bobina", faltaCusto: "Informe o custo do metro: sem ele, a bobina entra como zero.", semSku: "Preço dos pedidos sem SKU", vazio: "Nenhum pedido impresso neste período.",
  regra: "Mudanças aqui valem para os próximos PDFs. Os anteriores guardam os valores do dia.", csv: "lucro-lapis-dtf.csv" };

/**
 * Lucro do Lápis: preços, custos e o resultado de cada pedido impresso. Os padrões são do DTF UV; a mesa de corte
 * passa `custos` ([rótulo, valor, gravar]), `kits`, `textos` e `onRemover(ids)`, e não usa SKU.
 */
export default function LucroLapis({ custos, kits = KITS, textos = TEXTOS, comSku = true, onRemover, lotes, atual, setPrecos, setCustoMetro, setTaxas, onPreco, onRecalcular, baixarTexto, onFechar }) {
  const [periodo, setPeriodo] = useState("mes");
  const [mostrar, setMostrar] = useState(50);
  const { precos, skus, custoMetro, taxas } = atual;
  const todos = useMemo(() => lucroPorPedido(lotes, atual), [lotes, atual]);
  const pedidos = noPeriodo(todos, periodo, new Date().toLocaleDateString("sv-SE"));
  const t = totais(pedidos);
  const esperando = lotes.reduce((n, l) => n + l.itens.filter(i => i.estado === "pdf").length, 0);
  const listaSkus = [...new Set([...Object.keys(skus).filter(s => !skus[s].outro), ...lotes.flatMap(l => l.itens.flatMap(i => i.partes.map(p => p.sku).filter(Boolean)))])].sort();
  const mudarPreco = (k, v) => setPrecos(p => { const n = { ...p }; if (v === null) delete n[k]; else n[k] = v; return n; });
  const semNada = !Object.keys(precos).length;

  return (
    <section aria-label="Lucro" style={{ background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 14, padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={linha}>
        <h3 style={{ fontSize: 15, flex: 1, color: "var(--t1)" }}>Lucro</h3>
        {PERIODOS.map(([k, l]) => <button key={k} aria-pressed={periodo === k} className={periodo === k ? "bp" : "bs"} style={mini} onClick={() => setPeriodo(k)}>{l}</button>)}
        <button className="bs" style={mini} onClick={onFechar}>Fechar</button>
      </div>

      <div style={{ display: "flex", gap: 28, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div style={{ fontSize: 12, color: "var(--t2)" }}>Lucro<br /><b style={{ fontSize: 26, color: t.pedidos ? corDe(t.lucro) : "var(--t1)" }}>{reais(t.lucro)}</b>{t.margem !== null && <span> · {pct(t.margem)} da venda</span>}</div>
        {[["Vendas", t.venda], [textos.material, t.material], ["Taxas", t.taxas], ["Outros custos", t.outros]].map(([l, v]) => <div key={l} style={{ fontSize: 12, color: "var(--t2)" }}>{l}<br /><b style={{ fontSize: 16, color: "var(--t1)" }}>{reais(v)}</b></div>)}
        <div style={{ fontSize: 12, color: "var(--t2)" }}>Pedidos<br /><b style={{ fontSize: 16, color: "var(--t1)" }}>{t.pedidos}</b></div>
      </div>
      {(t.semPreco > 0 || t.semCusto) && <p role="status" style={{ fontSize: 13, color: AMARELO }}>
        {t.semPreco > 0 && `${t.semPreco} pedido${t.semPreco === 1 ? "" : "s"} sem preço, fora da conta. `}{t.semCusto && textos.faltaCusto}
      </p>}

      <details open={semNada || undefined}>
        <summary style={{ fontSize: 13, cursor: "pointer" }}>Preços e custos</summary>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 24, marginTop: 12 }}>
          {comSku && <div>
            <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Preço de venda por SKU (um kit)</p>
            {!listaSkus.length && <p style={{ fontSize: 12, color: "var(--t2)" }}>Os SKUs aparecem aqui depois da primeira importação.</p>}
            {listaSkus.map(s => <div key={s} style={{ ...linha, flexWrap: "nowrap", marginBottom: 6 }}>
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}><span style={{ fontFamily: "monospace", color: "var(--t1)" }}>{s}</span> {skus[s]?.qtd ? `${skus[s].qtd} etiquetas` : "sem quantidade cadastrada"}</span>
              <CampoReais rotulo={`Preço do SKU ${s}`} valor={precos[s]} onMudar={v => mudarPreco(s, v)} />
            </div>)}
          </div>}
          <div>
            <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{textos.semSku}</p>
            {kits.map(q => <div key={q} style={{ ...linha, marginBottom: 6 }}><span style={{ flex: 1 }}>{q} etiquetas</span><CampoReais rotulo={`Preço de ${q} etiquetas`} valor={precos[chaveKit(q)]} onMudar={v => mudarPreco(chaveKit(q), v)} /></div>)}
          </div>
          <div>
            <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Custos</p>
            {(custos || [["Metro da bobina (R$)", custoMetro, setCustoMetro]]).map(([l, v, mudar]) => <div key={l} style={{ ...linha, marginBottom: 6 }}><span style={{ flex: 1 }}>{l}</span><CampoReais rotulo={l} valor={v || null} onMudar={x => mudar(x || 0)} /></div>)}
            <div style={{ ...linha, marginBottom: 6 }}><span style={{ flex: 1 }}>Taxa da loja (% da venda)</span><CampoReais rotulo="Taxa em porcentagem" valor={taxas.pct || null} onMudar={v => setTaxas(x => ({ ...x, pct: Math.min(100, v || 0) }))} /></div>
            <div style={{ ...linha, marginBottom: 6 }}><span style={{ flex: 1 }}>Taxa fixa por pedido (R$)</span><CampoReais rotulo="Taxa fixa por pedido" valor={taxas.fixa || null} onMudar={v => setTaxas(x => ({ ...x, fixa: v || 0 }))} /></div>
            <div style={{ ...linha, marginBottom: 6 }}><span style={{ flex: 1 }}>Outros por pedido: embalagem, brinde (R$)</span><CampoReais rotulo="Outros custos por pedido" valor={taxas.outros || null} onMudar={v => setTaxas(x => ({ ...x, outros: v || 0 }))} /></div>
          </div>
        </div>
        <div style={{ ...linha, marginTop: 8 }}>
          <button className="bs" style={mini} disabled={!pedidos.length} onClick={() => { if (confirm(`Refazer a conta de ${pedidos.length} pedido${pedidos.length === 1 ? "" : "s"} com os preços e custos de agora? Os preços digitados no próprio pedido não mudam.`)) onRecalcular(pedidos.flatMap(p => p.itens.map(i => i.it.id))); }}>Refazer a conta deste período com estes valores</button>
          <span>{textos.regra}</span>
        </div>
      </details>

      {!pedidos.length ? <p style={{ fontSize: 13, color: "var(--t2)" }}>{textos.vazio}</p> : <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, fontVariantNumeric: "tabular-nums" }}>
          <thead><tr style={{ color: "var(--t2)" }}>{[textos.data, "Pedido", "Preço de venda", textos.material, "Taxas", "Outros", "Lucro", "Margem", ...(onRemover ? [""] : [])].map((h, i) => <th key={h} style={{ ...(i < 2 ? celEsq : cel), fontWeight: 500 }}>{h}</th>)}</tr></thead>
          <tbody>{pedidos.slice(0, mostrar).map(p => {
            const vendas = p.itens.filter(i => !i.it.reimpressao);
            return <tr key={p.base} style={{ borderTop: "1px solid var(--brd)" }}>
              <td style={{ ...celEsq, color: "var(--t2)" }}>{p.em.slice(8, 10)}/{p.em.slice(5, 7)} {p.em.slice(11, 16)}</td>
              <td style={celEsq}><span style={{ fontFamily: "monospace", fontSize: 13 }}>{p.codigo || "sem código"}</span><br /><span style={{ color: "var(--t2)" }}>{p.etiquetas} etiquetas{p.loja && ` · ${p.loja}`}{p.reimpressoes > 0 && <span style={{ color: AMARELO }}> · {p.reimpressoes} {p.reimpressoes === 1 ? "reimpressão" : "reimpressões"}</span>}</span></td>
              <td style={cel}>{vendas.map(i => <div key={i.it.id} style={{ marginBottom: 2 }}>
                {vendas.length > 1 && <span style={{ color: "var(--t2)" }}>{i.it.nomes.map(n => n.name).join(", ").slice(0, 24)} </span>}
                <CampoReais rotulo={`Preço de venda de ${p.codigo || "pedido sem código"}`} dica="sem preço" valor={i.preco ?? undefined} onMudar={v => onPreco(i.it.id, v)} style={i.preco === null ? { borderColor: AMARELO } : undefined} />
              </div>)}{!vendas.length && "—"}</td>
              <td style={cel}>{reais(p.material)}</td><td style={cel}>{reais(p.taxas)}</td><td style={cel}>{reais(p.outros)}</td>
              <td style={{ ...cel, fontWeight: 600, color: p.lucro === null ? AMARELO : corDe(p.lucro) }}>{p.lucro === null ? "falta preço" : reais(p.lucro)}</td>
              <td style={cel}>{p.lucro === null || !p.venda ? "—" : pct((100 * p.lucro) / p.venda)}</td>
              {onRemover && <td style={cel}><button className="bs" style={mini} aria-label={`Tirar ${p.codigo || "pedido sem código"} do lucro`} onClick={() => { if (confirm(`Tirar ${p.codigo || "este pedido"} do Lucro? Use quando a cartela não foi impressa ou a venda foi cancelada.`)) onRemover(p.itens.map(i => i.lote)); }}>Tirar</button></td>}
            </tr>;
          })}</tbody>
        </table>
      </div>}
      <div style={linha}>
        {pedidos.length > mostrar && <button className="bs" style={mini} onClick={() => setMostrar(n => n + 100)}>Mostrar mais ({pedidos.length - mostrar})</button>}
        <button className="bs" style={mini} disabled={!pedidos.length} onClick={() => baixarTexto(csvDoLucro(pedidos), textos.csv)}>Baixar CSV</button>
        {esperando > 0 && <span>{esperando} faixa{esperando === 1 ? "" : "s"} com PDF gerado ainda não {esperando === 1 ? "entra" : "entram"}: marque como {esperando === 1 ? "impressa" : "impressas"} no Histórico.</span>}
      </div>
    </section>
  );
}
