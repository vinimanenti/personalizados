import { useMemo, useRef, useState } from "react";
import { PENCIL_COLORS } from "../lib/name-labels.mjs";
import { jaGerado } from "../lib/lapis-planilha.mjs";
import { ESTADOS, acharCodigo, consumo, csvDosLotes, foiImpresso, impressoEm, podeMudar } from "../lib/lapis-historico.mjs";

const campo = { padding: "7px 9px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 13 };
const mini = { padding: "5px 9px", fontSize: 12 };
const linha = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, color: "var(--t2)" };
const AMARELO = "#fbbf24";
const CORES = { pdf: AMARELO, impresso: "#60a5fa", separado: "#4ade80", substituido: "var(--t3)" };
const quando = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}` : "");
const metros = mm => `${(mm / 1000).toFixed(2).replace(".", ",")} m`;
const reais = v => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const corNome = k => PENCIL_COLORS.find(c => c.key === k)?.label || k;
const nomesDe = it => it.nomes.map(n => `${n.name} ×${n.qty} (${corNome(n.color)})`).join(", ");

function Item({ it, onEstado, onReimprimir, naFila }) {
  const [motivo, setMotivo] = useState(null); // texto do motivo quando o operador pede reimpressão
  const onde = it.faixas.map(f => `faixa ${f.n}${f.marca ? ` (${f.marca} do pedido)` : ""}, pág. ${f.pagina}`).join(" e ");
  return (
    <div style={{ padding: "8px 0", borderTop: "1px solid var(--brd)" }}>
      <div style={linha}>
        <span style={{ fontFamily: "monospace", fontSize: 13, color: "var(--t1)", minWidth: 140 }}>{it.codigo || "sem código"}</span>
        <span style={{ color: CORES[it.estado], minWidth: 120 }}>{ESTADOS[it.estado]}</span>
        <span style={{ flex: 1, minWidth: 220 }}>
          <span style={{ color: "var(--t1)" }}>{nomesDe(it)}</span>
          <br />{[it.partes.map(p => p.sku).filter(Boolean).join(" + "), onde, foiImpresso(it) && `impresso em ${quando(impressoEm(it))}`].filter(Boolean).join(" · ")}
        </span>
        {it.leva && <span style={{ color: AMARELO }}>Leva junto: {it.leva}</span>}
        {it.reimpressao && <span style={{ color: AMARELO }}>Reimpressão: {it.reimpressao.motivo}</span>}
        {podeMudar(it, "impresso") && it.estado === "pdf" && <button className="bp" style={mini} onClick={() => onEstado([it.id], "impresso")}>Marcar impresso</button>}
        {it.estado === "impresso" && <button className="bp" style={mini} onClick={() => onEstado([it.id], "separado")}>Marcar separado</button>}
        {foiImpresso(it) && <button className="bs" style={mini} onClick={() => onEstado([it.id], it.estado === "separado" ? "impresso" : "pdf")}>Desfazer</button>}
        {foiImpresso(it) && motivo === null && <button className="bs" style={mini} disabled={naFila} title={naFila ? "A reimpressão já está na fila" : ""} onClick={() => setMotivo("")}>Reimprimir</button>}
      </div>
      {motivo !== null && <form style={{ ...linha, marginTop: 6 }} onSubmit={e => { e.preventDefault(); if (motivo.trim()) { onReimprimir(it, motivo.trim()); setMotivo(null); } }}>
        <input autoFocus aria-label="Motivo da reimpressão" placeholder="Motivo da reimpressão" value={motivo} onChange={e => setMotivo(e.target.value)} style={{ ...campo, flex: 1, minWidth: 200 }} />
        <button className="bp" style={mini} disabled={!motivo.trim()}>Pôr na fila de novo</button>
        <button type="button" className="bs" style={mini} onClick={() => setMotivo(null)}>Cancelar</button>
      </form>}
    </div>
  );
}

/** Histórico de PDFs do Lápis DTF UV: estados, leitura na bancada, reimpressão e listas. */
export default function HistoricoLapis({ lotes, fila, pendentes, filtro, setFiltro, onEstado, onReimprimir, onBaixar, onGuias, onDispensar, baixarTexto, onFechar }) {
  const [busca, setBusca] = useState("");
  const [acao, setAcao] = useState("impresso"); // o que a leitura do código faz
  const [lido, setLido] = useState("");
  const [achados, setAchados] = useState(null); // { codigo, texto, cor, itens } da última leitura
  const [mostrar, setMostrar] = useState(10);
  const [copiado, setCopiado] = useState(false);
  const leitor = useRef(null);

  const termo = busca.trim().toLowerCase();
  const passa = it => (filtro === "todos" || it.estado === filtro) && (!termo || it.codigo.toLowerCase().includes(termo) || it.nomes.some(n => n.name.toLowerCase().includes(termo)));
  const visiveis = useMemo(() => lotes.map(l => ({ l, itens: l.itens.filter(passa) })).filter(x => x.itens.length), [lotes, filtro, termo]); // eslint-disable-line react-hooks/exhaustive-deps
  const conta = e => lotes.reduce((n, l) => n + l.itens.filter(i => i.estado === e).length, 0);
  const reimpressoesNaFila = new Set(fila.map(j => j.reimpressao?.item).filter(Boolean));
  const listaVisivel = () => visiveis.map(x => x.l);

  // O que ainda falta do mesmo pedido: importa na hora de separar e embalar.
  const faltas = codigo => {
    const itens = acharCodigo(lotes, codigo).map(x => x.item), base = itens[0]?.base;
    const f = itens.filter(i => i.estado === "pdf").map(i => `${nomesDe(i)} ainda não impresso`);
    if (fila.some(j => !jaGerado(j) && base && (j.imp?.base || j.opts.orderCode) === base)) f.push("há uma faixa deste pedido na fila, sem PDF");
    const p = pendentes.find(x => x.base === base);
    if (p) f.push(`há uma parte em ${p.estado === "nome" ? "aguardando nome" : "revisão"}`);
    const leva = [...new Set(itens.map(i => i.leva).filter(Boolean))];
    if (leva.length) f.push(`leva junto: ${leva.join(", ")}`);
    return f;
  };
  const ler = async e => {
    e.preventDefault();
    const codigo = lido.trim();
    if (!codigo) return;
    setLido("");
    const todos = acharCodigo(lotes, codigo), podem = todos.filter(x => podeMudar(x.item, acao) && (acao === "separado" || x.item.estado === "pdf"));
    if (!todos.length) setAchados({ codigo, cor: "#f87171", texto: "não está em nenhum PDF gerado.", itens: [] });
    else if (!podem.length) {
      const i = todos[0].item;
      setAchados({ codigo, cor: AMARELO, texto: i.estado === "pdf" ? "ainda não foi marcado como impresso." : `já está como ${ESTADOS[i.estado].toLowerCase()}${impressoEm(i) ? `, impresso em ${quando(impressoEm(i))}` : ""}.`, itens: [] });
    } else if (podem.length > 1) setAchados({ codigo, cor: AMARELO, texto: `tem ${podem.length} faixas. Escolha qual ${acao === "impresso" ? "foi impressa" : "foi separada"}:`, itens: podem.map(x => x.item.id) });
    else if (await onEstado([podem[0].item.id], acao, "leitor")) setAchados({ codigo, cor: "#4ade80", texto: `marcado como ${ESTADOS[acao].toLowerCase()}: ${nomesDe(podem[0].item)}.`, itens: [], faltas: acao === "separado" });
    leitor.current?.focus();
  };
  const escolhas = achados?.itens.length ? lotes.flatMap(l => l.itens).filter(i => achados.itens.includes(i.id) && podeMudar(i, acao)) : [];
  const faltando = achados?.faltas ? faltas(achados.codigo) : [];
  const copiar = async () => {
    const codigos = [...new Set(visiveis.flatMap(x => x.itens.map(i => i.codigo)).filter(Boolean))];
    try { await navigator.clipboard.writeText(codigos.join("\n")); setCopiado(true); setTimeout(() => setCopiado(false), 2000); }
    catch { baixarTexto(codigos.join("\r\n"), "codigos-lapis-dtf.txt"); }
  };

  return (
    <section aria-label="Histórico" style={{ background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 14, padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={linha}>
        <h3 style={{ fontSize: 15, flex: 1, color: "var(--t1)" }}>Histórico de PDFs</h3>
        <button className="bs" style={mini} onClick={onFechar}>Fechar</button>
      </div>

      <form onSubmit={ler} style={linha}>
        <label style={linha}>Ler código e marcar como
          <select value={acao} onChange={e => { setAcao(e.target.value); setAchados(null); }} style={campo}><option value="impresso">impresso</option><option value="separado">separado/embalado</option></select>
        </label>
        <input ref={leitor} aria-label="Código lido" value={lido} onChange={e => setLido(e.target.value)} placeholder="Passe o leitor ou digite o código e Enter" style={{ ...campo, flex: 1, minWidth: 240, fontFamily: "monospace" }} />
        <button className="bs" style={mini} disabled={!lido.trim()}>Marcar</button>
      </form>
      {achados && <div role="status" style={{ fontSize: 13 }}>
        {(!achados.itens.length || escolhas.length > 0) && <p style={{ color: achados.cor }}><b style={{ fontFamily: "monospace" }}>{achados.codigo}</b> {achados.texto}</p>}
        {escolhas.map(i => <div key={i.id} style={{ ...linha, marginTop: 6 }}><span style={{ color: "var(--t1)" }}>{nomesDe(i)}</span><button className="bp" style={mini} onClick={() => onEstado([i.id], acao, "leitor")}>Esta</button></div>)}
        {achados.itens.length > 0 && !escolhas.length && <p style={{ color: "#4ade80" }}><b style={{ fontFamily: "monospace" }}>{achados.codigo}</b> todas as faixas estão marcadas.</p>}
        {faltando.length > 0 && <p style={{ color: AMARELO, marginTop: 4 }}>Antes de fechar o pacote: {faltando.join("; ")}.</p>}
      </div>}

      {pendentes.length > 0 && <details>
        <summary style={{ fontSize: 13, cursor: "pointer", color: AMARELO }}>Fora da fila, esperando nome ou revisão ({pendentes.length})</summary>
        {pendentes.map(p => <div key={p.base} style={{ ...linha, marginTop: 6 }}>
          <span style={{ fontFamily: "monospace", color: "var(--t1)", minWidth: 140 }}>{p.base}</span><span>{p.estado === "nome" ? "Aguardando nome" : "Revisão"}</span>
          <span style={{ flex: 1 }}>{p.motivos.join("; ")} · desde {p.d.split("-").reverse().join("/")}</span>
          <button className="bs" style={mini} onClick={() => onDispensar(p.base)}>Tirar da lista</button>
        </div>)}
        <p style={{ fontSize: 12, color: "var(--t2)", marginTop: 6 }}>Eles saem sozinhos quando você corrige a planilha e importa de novo.</p>
      </details>}

      <div style={linha}>
        <input aria-label="Buscar no histórico" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar código ou nome" style={{ ...campo, width: 220 }} />
        {[["todos", "Todos"], ...Object.entries(ESTADOS)].map(([k, l]) => (k === "todos" || k === filtro || conta(k) > 0) && <button key={k} aria-pressed={filtro === k} className={filtro === k ? "bp" : "bs"} style={mini} onClick={() => setFiltro(k)}>{l}{k !== "todos" && ` (${conta(k)})`}</button>)}
        <span style={{ flex: 1 }} />
        <button className="bs" style={mini} disabled={!visiveis.length} onClick={copiar}>{copiado ? "Copiado" : "Copiar códigos"}</button>
        <button className="bs" style={mini} disabled={!visiveis.length} onClick={() => baixarTexto(csvDosLotes(listaVisivel(), passa), "historico-lapis-dtf.csv")}>Baixar lista CSV</button>
      </div>

      {!lotes.length && <p style={{ fontSize: 13, color: "var(--t2)" }}>Nenhum PDF ainda. Cada PDF gerado nesta aba aparece aqui.</p>}
      {lotes.length > 0 && !visiveis.length && <p style={{ fontSize: 13, color: "var(--t2)" }}>Nada encontrado com esse filtro.</p>}
      {visiveis.slice(0, mostrar).map(({ l, itens }, i) => {
        const c = consumo(l.normalMm, l.usadoMm, l.larguraMm, l.custoMetro), abertos = itens.filter(x => x.estado === "pdf"), impressos = itens.filter(x => x.estado === "impresso");
        return (
          <details key={l.id} open={i === 0 || !!termo || undefined} style={{ background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 10, padding: "10px 12px" }}>
            <summary style={{ cursor: "pointer", fontSize: 13 }}>
              <b>{quando(l.em)}</b> <span style={{ color: "var(--t2)" }}>· {l.itens.length} faixa{l.itens.length === 1 ? "" : "s"} · {l.itens.reduce((t, x) => t + x.qtd, 0)} etiquetas · {metros(l.usadoMm)}{l.custoMetro > 0 && ` · ${reais(c.custo)}`}{c.mm > 0.05 && ` · economia de ${metros(c.mm)} (${c.pct.toFixed(1).replace(".", ",")}%)`} · {l.id}</span>
            </summary>
            <div style={{ ...linha, margin: "10px 0" }}>
              {abertos.length > 1 && <button className="bp" style={mini} onClick={() => { if (confirm(`Marcar ${abertos.length} faixas como impressas?`)) onEstado(abertos.map(x => x.id), "impresso"); }}>Marcar {abertos.length} como impressas</button>}
              {impressos.length > 1 && <button className="bp" style={mini} onClick={() => { if (confirm(`Marcar ${impressos.length} faixas como separadas/embaladas?`)) onEstado(impressos.map(x => x.id), "separado"); }}>Marcar {impressos.length} como separadas</button>}
              {l.itens.every(x => x.estado === "pdf") && <button className="bs" style={mini} onClick={() => onBaixar(l)}>Baixar o PDF de novo</button>}
              <button className="bs" style={mini} title="Só as linhas de corte, em arquivo separado, na mesma medida deste PDF" onClick={() => onGuias(l)}>Guias de corte</button>
              <button className="bs" style={mini} onClick={() => baixarTexto(csvDosLotes([l]), `${l.id}.csv`)}>Lista deste PDF</button>
              <span>{l.arquivo}</span>
            </div>
            {itens.map(it => <Item key={it.id} it={it} naFila={reimpressoesNaFila.has(it.id)} onEstado={onEstado} onReimprimir={onReimprimir} />)}
          </details>
        );
      })}
      {visiveis.length > mostrar && <button className="bs" style={{ ...mini, alignSelf: "flex-start" }} onClick={() => setMostrar(n => n + 20)}>Mostrar mais ({visiveis.length - mostrar})</button>}
    </section>
  );
}
