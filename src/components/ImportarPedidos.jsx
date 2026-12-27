import { useMemo, useRef, useState } from "react";
import { PENCIL_COLORS } from "../lib/name-labels.mjs";
import { CAMPOS, compararComFila, conferirPlanilha, importarParaFila, itensQueEntram, lerTexto, lerXlsx, limparRegistro, mapearColunas, palpiteSku } from "../lib/lapis-planilha.mjs";

const SKUS_KEY = "pencil_dtf_skus_v1", REG_KEY = "pencil_dtf_importados_v1";
const lerJson = (k, f) => { try { return JSON.parse(localStorage.getItem(k)) ?? f; } catch { return f; } };
const decodificar = bytes => { try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); } };
const FILTROS = [
  ["todos", "Todos", () => true],
  ["prontos", "Prontos", p => p.estado === "pronto" && !p.tudoIgual],
  ["nome", "Aguardando nome", p => p.estado === "nome" && !p.tudoIgual],
  ["revisao", "Revisão", p => p.estado === "revisao" && !p.tudoIgual],
  ["multiplos", "Vários itens ou nomes", p => p.itens.length > 1 || p.itens.some(i => i.nomes.length > 1)],
  ["leva", "Levam outro produto", p => p.leva.length > 0],
  ["importados", "Já importados", p => p.itens.some(i => i.acao !== "novo")],
  ["duplicadas", "Linhas repetidas", p => p.motivos.some(m => m.tipo.startsWith("duplica"))],
];
const campo = { padding: "6px 8px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 8, color: "var(--t1)", fontSize: 12 };
const mini = { padding: "5px 9px", fontSize: 12 };
const linha = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, color: "var(--t2)" };
const AMARELO = "#fbbf24";
const corNome = k => (k ? PENCIL_COLORS.find(c => c.key === k)?.label : "Padrão");

// Corrige uma linha da planilha: nomes, quantidade e cor de cada um.
function Correcao({ item, motivos, opts, onSalvar, onCancelar }) {
  const [nomes, setNomes] = useState(() => (item.nomes.length ? item.nomes : [{ name: "", qty: "", color: "" }]).map(n => ({ ...n, qty: n.qty || "" })));
  const [fonte, setFonte] = useState(item.fonte);
  const [conferida, setConferida] = useState(item.conferida);
  const mudar = (i, k, v) => setNomes(ns => ns.map((n, j) => (j === i ? { ...n, [k]: v } : n)));
  const total = nomes.reduce((t, n) => t + (parseInt(n.qty, 10) || 0), 0), conflito = motivos.some(m => m.tipo === "duplicata" && m.linha === item.linha);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 10, marginTop: 6, border: "1px solid var(--brd)", borderRadius: 8 }}>
      <b style={{ fontSize: 12 }}>Linha {item.linha}{item.sku && ` · ${item.sku}`}</b>
      {nomes.map((n, i) => (
        <div key={i} style={linha}>
          <input aria-label={`Nome ${i + 1}`} placeholder="Nome" value={n.name} onChange={e => mudar(i, "name", e.target.value)} style={{ ...campo, flex: 1, minWidth: 160 }} />
          <input aria-label={`Quantidade ${i + 1}`} placeholder="Qtd." type="number" min={1} value={n.qty} onChange={e => mudar(i, "qty", e.target.value)} style={{ ...campo, width: 80 }} />
          <select aria-label={`Cor ${i + 1}`} value={n.color} onChange={e => mudar(i, "color", e.target.value)} style={campo}>
            <option value="">Cor padrão</option>{PENCIL_COLORS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          {nomes.length > 1 && <button className="bs" style={mini} onClick={() => setNomes(ns => ns.filter((_, j) => j !== i))}>Tirar</button>}
        </div>
      ))}
      <div style={linha}>
        <button className="bs" style={mini} onClick={() => setNomes(ns => [...ns, { name: "", qty: "", color: "" }])}>+ Nome</button>
        <select aria-label="Fonte" value={fonte} onChange={e => setFonte(e.target.value)} style={campo}><option value="">Fonte padrão</option><option value="cookie">Cookie</option><option value="arialbd">Arial Negrito</option></select>
        <span>Total: {total}{item.kit ? ` de ${item.kit}` : ""}</span>
        <label style={{ display: "flex", alignItems: "center", gap: 5 }}><input type="checkbox" checked={conferida} onChange={e => setConferida(e.target.checked)} /> Conferi: a quantidade é essa mesmo</label>
        <span style={{ flex: 1 }} />
        <button className="bs" style={mini} onClick={onCancelar}>Cancelar</button>
        {conflito && <button className="bs" style={mini} onClick={() => onSalvar({ ignorar: true })}>Ignorar esta linha</button>}
        <button className="bp" style={mini} onClick={() => onSalvar({ nomes: nomes.map(n => ({ ...n, qty: parseInt(n.qty, 10) || 0 })), conferida, separado: conflito, fonte: fonte || (motivos.some(m => m.tipo === "fonte" && m.linha === item.linha) ? opts.nameFont : "") })}>{conflito ? "É outro item: salvar" : "Salvar correção"}</button>
      </div>
    </div>
  );
}

/** Importar pedidos da planilha para a fila do Lápis DTF UV. `feitos`: componentes com PDF ou impressos. `onImportar(fila, pedidos, hoje)`. */
export default function ImportarPedidos({ fila, emEdicao, opts, feitos, onImportar, onFechar }) {
  const [texto, setTexto] = useState("");
  const [abas, setAbas] = useState([]);       // [{ nome, linhas }] do arquivo ou do texto colado
  const [aba, setAba] = useState(0);
  const [mapa, setMapa] = useState({});
  const [cfg, setCfg] = useState({ qtdEm: "etiquetas", qtdPadrao: 0, dividirIgual: false, variasLinhas: "revisar" });
  const [skus, setSkus] = useState(() => lerJson(SKUS_KEY, {}));
  const [novos, setNovos] = useState({});     // SKU → quantidade digitada, ainda não confirmada
  const [correcoes, setCorrecoes] = useState({});
  const [abrir, setAbrir] = useState(null);   // linha em correção
  const [escolha, setEscolha] = useState({}); // pedido → marcado ou não pelo operador
  const [registro, setRegistro] = useState(() => lerJson(REG_KEY, {}));
  const [filtro, setFiltro] = useState("todos");
  const [msg, setMsg] = useState(null);       // { erro, texto }
  const arquivoRef = useRef(null);

  const linhas = abas[aba]?.linhas || [], cabecalho = linhas[0]?.cols || [];
  const receber = (novas, i = 0) => {
    const m = mapearColunas(novas[i].linhas[0].cols);
    // Quantidades pequenas (1, 2, 3…) costumam ser unidades do SKU; o operador vê e troca se não for.
    const qs = m.qtd === undefined ? [] : novas[i].linhas.slice(1).map(l => parseInt(l.cols[m.qtd], 10)).filter(Boolean);
    setAbas(novas); setAba(i); setMapa(m); setCorrecoes({}); setEscolha({}); setAbrir(null); setFiltro("todos");
    setCfg(c => ({ ...c, qtdEm: qs.length && Math.max(...qs) <= 10 ? "unidades" : "etiquetas" }));
    setMsg(novas[i].linhas.length < 2 ? { erro: true, texto: "A planilha tem só uma linha. Copie também o cabeçalho com os nomes das colunas." } : null);
  };
  const lerColado = () => {
    try { const ls = lerTexto(texto); if (!ls.length) throw new Error("Cole as linhas da planilha primeiro."); receber([{ nome: "Colado", linhas: ls }]); }
    catch (e) { setMsg({ erro: true, texto: e.message }); }
  };
  const lerArquivo = async f => {
    if (!f) return;
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (/\.xlsx$/iu.test(f.name)) receber(await lerXlsx(bytes, (await import("jszip")).default));
      else if (/\.xls$/iu.test(f.name)) throw new Error("O formato .xls antigo não é aceito. Salve como .xlsx ou .csv.");
      else { const ls = lerTexto(decodificar(bytes)); if (!ls.length) throw new Error("O arquivo está vazio."); receber([{ nome: f.name, linhas: ls }]); }
    } catch (e) { setMsg({ erro: true, texto: `Não foi possível ler ${f.name}: ${e.message}` }); }
  };

  const temNome = ["nome1", "nome2", "nome3", "nomes"].some(c => mapa[c] !== undefined);
  const pedidos = useMemo(() => {
    if (linhas.length < 2 || mapa.codigo === undefined || !temNome) return [];
    return compararComFila(conferirPlanilha(linhas.slice(1), mapa, { ...cfg, skus, correcoes }), registro, emEdicao ? [...fila, emEdicao] : fila, feitos);
  }, [linhas, mapa, temNome, cfg, skus, correcoes, registro, fila, emEdicao, feitos]);
  const pode = p => p.estado === "pronto" && !p.tudoIgual;
  const marcado = p => pode(p) && (escolha[p.base] ?? p.auto);
  const entram = pedidos.filter(marcado), pendentes = pedidos.filter(p => !p.tudoIgual && (p.estado === "revisao" || p.estado === "nome"));
  const visiveis = pedidos.filter(FILTROS.find(f => f[0] === filtro)[2]);
  const desconhecidos = useMemo(() => {
    const m = new Map();
    if (mapa.sku !== undefined) for (const l of linhas.slice(1)) { const s = String(l.cols[mapa.sku] || "").trim().toUpperCase(); if (s && !skus[s]) m.set(s, (m.get(s) || 0) + 1); }
    return [...m];
  }, [linhas, mapa, skus]);
  const salvarSkus = s => { setSkus(s); try { localStorage.setItem(SKUS_KEY, JSON.stringify(s)); } catch { setMsg({ erro: true, texto: "O navegador não deixou guardar os SKUs; eles valem só até recarregar a página." }); } };

  const importar = () => {
    const hoje = new Date().toLocaleDateString("sv-SE");
    const r = importarParaFila(fila, registro, entram, opts, hoje);
    const reg = limparRegistro(r.registro, hoje);
    // Sem conseguir guardar, não importa: senão o mesmo arquivo entraria de novo depois.
    try { localStorage.setItem(REG_KEY, JSON.stringify(reg)); }
    catch { setMsg({ erro: true, texto: "O navegador está sem espaço para guardar a importação. Nada foi importado." }); return; }
    const etiquetas = entram.reduce((t, p) => t + itensQueEntram(p).reduce((a, i) => a + i.qtd, 0), 0);
    setRegistro(reg); setEscolha({}); onImportar(r.fila, pedidos, hoje);
    setMsg({ texto: !entram.length ? `${pendentes.length} guardado${pendentes.length === 1 ? "" : "s"} como pendente${pendentes.length === 1 ? "" : "s"}.` : `${entram.length} pedido${entram.length === 1 ? "" : "s"} na fila (${etiquetas} etiquetas).` });
  };

  const seletor = (k, l, ops) => (
    <label style={linha}>{l}
      <select value={cfg[k]} onChange={e => setCfg(c => ({ ...c, [k]: e.target.value }))} style={campo}>{ops.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
    </label>
  );
  const conta = f => pedidos.filter(f).length;

  return (
    <section aria-label="Importar pedidos" style={{ background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 14, padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={linha}>
        <h3 style={{ fontSize: 15, flex: 1, color: "var(--t1)" }}>Importar pedidos da planilha</h3>
        <button className="bs" style={mini} onClick={onFechar}>Fechar</button>
      </div>

      {!abas.length ? <>
        <textarea aria-label="Linhas da planilha" value={texto} onChange={e => setTexto(e.target.value)} rows={6} placeholder="Copie as linhas no Google Sheets, com o cabeçalho, e cole aqui"
          onDragOver={e => e.preventDefault()} onDrop={e => { if (e.dataTransfer.files?.[0]) { e.preventDefault(); lerArquivo(e.dataTransfer.files[0]); } }}
          style={{ ...campo, width: "100%", fontSize: 13, fontFamily: "inherit", resize: "vertical" }} />
        <div style={linha}>
          <button className="bp" style={{ padding: "8px 14px", fontSize: 13 }} disabled={!texto.trim()} onClick={lerColado}>Conferir</button>
          <button className="bs" style={{ padding: "8px 14px", fontSize: 13 }} onClick={() => arquivoRef.current?.click()}>Abrir arquivo CSV, TSV ou XLSX</button>
          <span>Nada entra na fila antes de você conferir.</span>
        </div>
      </> : <div style={linha}>
        <span>{abas[aba].nome}: {linhas.length - 1} linha{linhas.length === 2 ? "" : "s"}</span>
        {abas.length > 1 && <select aria-label="Aba da planilha" value={aba} onChange={e => receber(abas, +e.target.value)} style={campo}>{abas.map((a, i) => <option key={i} value={i}>{a.nome}</option>)}</select>}
        <button className="bs" style={mini} onClick={() => { setAbas([]); setMsg(null); }}>Trocar planilha</button>
      </div>}
      <input ref={arquivoRef} type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" style={{ display: "none" }} onChange={e => { lerArquivo(e.target.files?.[0]); e.target.value = ""; }} />
      {msg && <p role="status" style={{ fontSize: 13, color: msg.erro ? "#f87171" : "#4ade80" }}>{msg.texto}</p>}

      {linhas.length > 1 && <>
        <details open={mapa.codigo === undefined || !temNome || undefined}>
          <summary style={{ fontSize: 13, cursor: "pointer" }}>Colunas: {CAMPOS.filter(([c]) => mapa[c] !== undefined).map(([c, l]) => `${l} = ${cabecalho[mapa[c]] || `coluna ${mapa[c] + 1}`}`).join(" · ") || "nenhuma reconhecida"}</summary>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 8, marginTop: 10 }}>
            {CAMPOS.map(([c, l]) => (
              <label key={c} style={{ ...linha, flexWrap: "nowrap", justifyContent: "space-between" }}>{l}
                <select value={mapa[c] ?? ""} onChange={e => setMapa(m => { const n = { ...m }; if (e.target.value === "") delete n[c]; else n[c] = +e.target.value; return n; })} style={{ ...campo, width: 120 }}>
                  <option value="">—</option>{cabecalho.map((t, i) => <option key={i} value={i}>{t || `Coluna ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>
        </details>
        {(mapa.codigo === undefined || !temNome) && <p style={{ fontSize: 13, color: AMARELO }}>Escolha a coluna do código do pedido e pelo menos uma de nome.</p>}

        <div style={{ ...linha, gap: 16 }}>
          {mapa.qtd !== undefined && seletor("qtdEm", "A coluna Quantidade traz", [["etiquetas", "etiquetas (150)"], ["unidades", "unidades do SKU (1, 2…)"]])}
          {mapa.sku === undefined && <label style={linha}>Etiquetas por pedido, quando a planilha não diz
            <input type="number" min={0} value={cfg.qtdPadrao || ""} placeholder="revisar" onChange={e => setCfg(c => ({ ...c, qtdPadrao: Math.max(0, parseInt(e.target.value, 10) || 0) }))} style={{ ...campo, width: 80 }} /></label>}
          {seletor("variasLinhas", "Várias linhas do mesmo pedido e SKU", [["revisar", "mandar para revisão"], ["kit", "cada linha é um kit inteiro"], ["partes", "dividem um kit por igual"]])}
          <label style={linha}><input type="checkbox" checked={cfg.dividirIgual} onChange={e => setCfg(c => ({ ...c, dividirIgual: e.target.checked }))} /> Dividir por igual quando há vários nomes sem quantidade</label>
        </div>

        <p style={{ fontSize: 12, color: "var(--t2)" }}>Sem fonte ou cor na planilha, vale o que está no formulário: {opts.nameFont === "arialbd" ? "Arial Negrito" : "Cookie"}, letra {{ white: "branca", color: "colorida" }[opts.letter] || "preta"}.</p>

        {desconhecidos.length > 0 && <div style={{ border: `1px solid ${AMARELO}`, borderRadius: 10, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          <b style={{ fontSize: 13, color: AMARELO }}>SKUs que ainda não conheço: diga quantas etiquetas cada um tem</b>
          {desconhecidos.map(([s, n]) => {
            const q = novos[s] ?? palpiteSku(s);
            return (
              <div key={s} style={linha}>
                <span style={{ fontFamily: "monospace", color: "var(--t1)", minWidth: 180 }}>{s}</span><span>{n} linha{n === 1 ? "" : "s"}</span>
                <input aria-label={`Etiquetas do SKU ${s}`} type="number" min={1} value={q} placeholder="etiquetas" onChange={e => setNovos(v => ({ ...v, [s]: e.target.value }))} style={{ ...campo, width: 90 }} />
                <button className="bp" style={mini} disabled={!(parseInt(q, 10) > 0)} onClick={() => salvarSkus({ ...skus, [s]: { qtd: parseInt(q, 10) } })}>Confirmar</button>
                <button className="bs" style={mini} onClick={() => salvarSkus({ ...skus, [s]: { outro: true } })}>Não é lápis DTF</button>
              </div>
            );
          })}
        </div>}
        {Object.keys(skus).length > 0 && <details>
          <summary style={{ fontSize: 12, color: "var(--t2)", cursor: "pointer" }}>SKUs cadastrados ({Object.keys(skus).length})</summary>
          {Object.entries(skus).map(([s, i]) => <div key={s} style={{ ...linha, marginTop: 6 }}>
            <span style={{ fontFamily: "monospace", minWidth: 180 }}>{s}</span><span>{i.outro ? "não é lápis DTF" : `${i.qtd} etiquetas`}</span>
            <button className="bs" style={mini} onClick={() => { const n = { ...skus }; delete n[s]; salvarSkus(n); }}>Tirar</button>
          </div>)}
        </details>}

        {pedidos.length > 0 && <>
          <div role="group" aria-label="Filtrar pedidos" style={linha}>
            {FILTROS.map(([k, l, f]) => (k === "todos" || conta(f) > 0) && <button key={k} aria-pressed={filtro === k} className={filtro === k ? "bp" : "bs"} style={mini} onClick={() => setFiltro(k)}>{l} ({conta(f)})</button>)}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: "60vh", overflow: "auto" }}>
            {visiveis.map(p => {
              const cor = p.tudoIgual || p.estado === "fora" ? "var(--t2)" : p.estado === "pronto" ? "#4ade80" : AMARELO;
              const estado = p.tudoIgual ? (p.impresso ? "Já impresso" : "Já na fila") : { pronto: p.itens.some(i => i.acao === "alterado") ? "Alterado" : "Pronto", nome: "Aguardando nome", revisao: "Revisão", fora: "Sem lápis DTF" }[p.estado];
              return (
                <div key={p.base} style={{ padding: "8px 12px", background: "var(--inp)", border: "1px solid var(--brd)", borderRadius: 10, fontSize: 12 }}>
                  <div style={linha}>
                    <input type="checkbox" aria-label={`Importar ${p.base}`} disabled={!pode(p)} checked={marcado(p)} onChange={e => setEscolha(x => ({ ...x, [p.base]: e.target.checked }))} />
                    <span style={{ fontFamily: "monospace", fontSize: 13, color: "var(--t1)", minWidth: 140 }}>{p.base}</span>
                    <span style={{ color: cor, minWidth: 100 }}>{estado}</span>
                    <span style={{ flex: 1, minWidth: 220, color: "var(--t1)" }}>
                      {p.itens.map(i => <div key={i.chave}>{i.nomes.map(n => `${n.name} ×${n.qty || "?"}${n.color ? ` (${corNome(n.color)})` : ""}`).join(", ") || "—"}
                        <span style={{ color: "var(--t2)" }}>{i.sku && ` · ${i.sku}`}{i.fonte && ` · ${i.fonte === "cookie" ? "Cookie" : "Arial Negrito"}`} · linha {i.linha}</span></div>)}
                    </span>
                    {p.leva.length > 0 && <span style={{ color: AMARELO }}>Leva junto: {p.leva.join(", ")}</span>}
                    {!p.tudoIgual && p.itens.map(i => <button key={i.chave} className="bs" style={mini} onClick={() => setAbrir(a => (a === i.linha ? null : i.linha))}>Corrigir{p.itens.length > 1 ? ` linha ${i.linha}` : ""}</button>)}
                  </div>
                  {!p.tudoIgual && p.motivos.map((m, i) => <p key={i} style={{ color: m.tipo === "duplicada" ? "var(--t2)" : AMARELO, marginTop: 4 }}>Linha {m.linha}: {m.texto}</p>)}
                  {p.aviso && <p style={{ color: AMARELO, marginTop: 4 }}>{p.aviso}</p>}
                  {p.obs.length > 0 && <p style={{ color: "var(--t2)", marginTop: 4 }}>Obs.: {p.obs.join(" · ")}</p>}
                  {p.itens.filter(i => i.linha === abrir).map(i => <Correcao key={i.linha} item={i} motivos={p.motivos} opts={opts} onCancelar={() => setAbrir(null)}
                    onSalvar={c => { setCorrecoes(x => ({ ...x, [i.linha]: c })); setAbrir(null); }} />)}
                </div>
              );
            })}
          </div>
          <div style={linha}>
            <button className="bp" style={{ padding: "10px 16px", fontSize: 13 }} disabled={!entram.length && !pendentes.length} onClick={importar}>{entram.length || !pendentes.length ? `Importar ${entram.length} pedido${entram.length === 1 ? "" : "s"} para a fila` : `Guardar ${pendentes.length} pendente${pendentes.length === 1 ? "" : "s"}`}</button>
            {pendentes.length > 0 && <span>{pendentes.length} {pendentes.length === 1 ? "fica" : "ficam"} de fora até resolver, na lista de pendentes do Histórico.</span>}
          </div>
        </>}
      </>}
    </section>
  );
}
