import { useEffect, useMemo, useRef, useState } from "react";
import { KITS, MATERIAIS, assinatura, cartelasDe, conferir, desenharFolha, desenharSabor, gerarPdf, lerPlanilha, montarFolhas, nomeMaterial, saboresTexto } from "../lib/geladinho.mjs";
import { decodificarCsv } from "../lib/etiquetas-importacao.mjs";

const FILA = "geladinho_fila_v1", AJUSTES = "geladinho_ajustes_v1";
const ler = (k, padrao) => { try { return JSON.parse(localStorage.getItem(k)) ?? padrao; } catch { return padrao; } };
const VAZIO = { codigo: "", material: "branco", qtd: 100, sabores: "", loja: "", obs: "", leva: "" };
const LOJAS = ["TR Etiquetas", "Jd Adesivos", "Casa do Condi", "VM Adesivos", "IG Stickers"];
const novoId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}${Math.random()}`;
const metros = mm => (mm / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let _fonte = null;
const carregarFonte = () => (_fonte ||= (async () => {
  let fontkit = null;
  for (const u of ["https://unpkg.com/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js", "https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js"]) {
    try { const r = await fetch(u); if (r.ok) { fontkit = new Function(`${await r.text()};return fontkit;`)(); break; } } catch { /* tenta o próximo */ }
  }
  if (!fontkit) throw new Error("Não foi possível carregar o leitor de fontes. Confira a internet e recarregue a página.");
  const r = await fetch(`${import.meta.env.BASE_URL || "/"}fonts/arialbd.ttf`);
  if (!r.ok) throw new Error("A fonte Arial Negrito não carregou. Recarregue a página.");
  return fontkit.create(new Uint8Array(await r.arrayBuffer()));
})().catch(e => { _fonte = null; throw e; }));

const caixa = { background: "var(--card)", border: "1px solid var(--brd)", borderRadius: 12, padding: 16 };
const campo = { width: "100%", background: "var(--bg)", color: "var(--t1)", border: "1px solid var(--brd)", borderRadius: 8, padding: "9px 12px", fontSize: 14, fontFamily: "inherit" };
const rotulo = { display: "block", fontSize: 12, color: "var(--t2)", marginBottom: 4 };
const mini = { padding: "6px 12px", fontSize: 12 };
const AMARELO = "#e8a33d";

function Previa({ folha, fonte, material }) {
  const { defs, usos, d } = useMemo(() => {
    const d = desenharFolha(folha, fonte), ids = new Map();
    const usos = d.textos.map(t => { if (!ids.has(t.d)) ids.set(t.d, `gl${ids.size}`); return [ids.get(t.d), t.x, t.y]; });
    return { defs: [...ids], usos, d };
  }, [folha, fonte]);
  return (
    <svg viewBox={`0 0 ${folha.w} ${folha.h}`} role="img" aria-label="Prévia das cartelas do pedido" style={{ width: "100%", maxHeight: 620, background: material === "transparente" ? "#dbe7ee" : "#fff", borderRadius: 8 }}>
      <defs>{defs.map(([p, id]) => <path key={id} id={id} d={p} />)}</defs>
      {d.barras.map((b, i) => <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} />)}
      {usos.map(([id, x, y], i) => <use key={i} href={`#${id}`} x={x} y={y} />)}
      {d.molduras.map((b, i) => <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="#999" strokeWidth=".3" />)}
      <path d={d.cortes.map(([a, b, c, e]) => `M${a} ${b}L${c} ${e}`).join("")} fill="none" stroke="#ec2a90" strokeWidth=".25" />
    </svg>
  );
}

export default function Geladinho() {
  const [fila, setFila] = useState(() => { const f = ler(FILA, []); return Array.isArray(f) ? f : []; });
  const [aj, setAj] = useState(() => ({ larguraMax: 1180, comprimentoMax: 5000, ...ler(AJUSTES, {}) }));
  const [form, setForm] = useState(VAZIO), [editando, setEditando] = useState(null);
  const [fonte, setFonte] = useState(null), [erro, setErro] = useState(""), [aviso, setAviso] = useState("");
  const [texto, setTexto] = useState(""), [importar, setImportar] = useState(false), [gerando, setGerando] = useState(false);
  const topo = useRef(null);
  const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { setErro("Este navegador está sem espaço: a fila não foi salva. Não feche a página antes de gerar o PDF."); } };
  useEffect(() => guardar(FILA, fila), [fila]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => guardar(AJUSTES, aj), [aj]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { carregarFonte().then(setFonte, e => setErro(e.message)); }, []);

  const mudar = m => setForm(f => ({ ...f, ...m }));
  const conf = useMemo(() => conferir(form), [form]);
  const pequenos = useMemo(() => (fonte ? [...new Set(conf.centos)].filter(s => { try { return desenharSabor(fonte, s).pequena; } catch { return false; } }) : []), [conf, fonte]);
  const semLetra = useMemo(() => { if (!fonte) return ""; try { conf.centos.forEach(s => desenharSabor(fonte, s)); return ""; } catch (e) { return `${e.message}. Tire o emoji ou símbolo.`; } }, [conf, fonte]);
  const problemas = [...conf.erros, ...(semLetra ? [semLetra] : [])];
  const previa = useMemo(() => {
    if (!fonte || !conf.centos.length || semLetra) return null;
    try { const [f] = montarFolhas([{ ...form, codigo: form.codigo || "CODIGO", material: form.material || "branco" }], aj); desenharFolha(f, fonte); return f; } catch { return null; }
  }, [form, conf, fonte, aj, semLetra]);

  const repetido = (p, lista, menos) => { const a = assinatura(p); return lista.some(o => o.id !== menos && !conferir(o).erros.length && assinatura(o) === a); };
  const adicionar = () => {
    setErro(""); setAviso("");
    if (problemas.length) return;
    if (repetido(form, fila, editando) && !window.confirm("Um pedido igual já está na fila. Adicionar mesmo assim?")) return;
    const p = { ...form, sabores: saboresTexto(conf.sabores), qtd: Number(form.qtd) };
    if (editando) setFila(f => f.map(o => (o.id === editando ? { ...p, id: o.id } : o)));
    else setFila(f => [...f, { ...p, id: novoId() }]);
    setEditando(null); setForm({ ...VAZIO, material: form.material, loja: form.loja });
  };
  const editar = p => { setEditando(p.id); setForm({ ...VAZIO, ...p, pdf: undefined }); topo.current?.scrollIntoView({ behavior: "smooth" }); };

  const importarTexto = t => {
    setErro(""); setAviso("");
    try {
      const lidos = lerPlanilha(t);
      if (!lidos.length) throw new Error("Nenhum pedido encontrado abaixo dos títulos.");
      const novos = []; let iguais = 0;
      for (const { linha, erros, ...p } of lidos) { if (!erros.length && repetido(p, [...fila, ...novos])) { iguais++; continue; } novos.push({ ...p, id: novoId() }); }
      const revisar = novos.filter(p => conferir(p).erros.length).length;
      setFila(f => [...f, ...novos]); setTexto(""); setImportar(false);
      setAviso(`${novos.length} pedido${novos.length === 1 ? "" : "s"} na fila${revisar ? `, ${revisar} para revisar` : ""}${iguais ? `. ${iguais} repetido${iguais > 1 ? "s" : ""} ficou de fora` : ""}.`);
    } catch (e) { setErro(e.message); }
  };

  const linhas = useMemo(() => fila.map(p => {
    const c = conferir(p); let sem = [];
    if (fonte) try { c.centos.forEach(s => desenharSabor(fonte, s)); } catch (e) { sem = [e.message]; }
    return { p, c, erros: [...c.erros, ...sem] };
  }), [fila, fonte]);
  const prontos = linhas.filter(l => !l.erros.length && !l.p.pdf).map(l => l.p);
  const revisar = linhas.filter(l => l.erros.length).length, gerados = fila.filter(p => p.pdf).length;
  const grupos = useMemo(() => MATERIAIS.map(([m, nome]) => { const ps = prontos.filter(p => p.material === m); return { m, nome, ps, folhas: ps.length ? montarFolhas(ps, aj) : [] }; }).filter(g => g.ps.length), [fila, fonte, aj]); // eslint-disable-line react-hooks/exhaustive-deps

  const gerar = async g => {
    setErro(""); setAviso(""); setGerando(true);
    try {
      const d = new Date(), n2 = v => String(v).padStart(2, "0");
      const nome = `Geladinho_${g.m === "branco" ? "Branco" : "Transparente"}_${n2(d.getDate())}${n2(d.getMonth() + 1)}_${n2(d.getHours())}${n2(d.getMinutes())}${n2(d.getSeconds())}.pdf`;
      const url = URL.createObjectURL(new Blob([await gerarPdf(g.folhas, await carregarFonte())], { type: "application/pdf" }));
      const a = document.createElement("a"); a.href = url; a.download = nome; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      const ids = new Set(g.ps.map(p => p.id));
      setFila(f => f.map(p => (ids.has(p.id) ? { ...p, pdf: nome } : p)));
      setAviso(`${nome} gerado com ${g.ps.length} pedido${g.ps.length > 1 ? "s" : ""}.`);
    } catch (e) { setErro(`O PDF não foi gerado. ${e.message}`); } finally { setGerando(false); }
  };

  return (
    <div ref={topo} style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div><h2 style={{ fontSize: 22 }}>Geladinho 3 × 1 cm</h2><p style={{ fontSize: 13, color: "var(--t2)" }}>Um sabor a cada 100 etiquetas, em cartelas de 50 para o saquinho de 12 × 18 cm.</p></div>
        <button className="bs" aria-expanded={importar} onClick={() => setImportar(v => !v)}>Importar pedidos (CSV)</button>
      </div>
      {erro && <div role="alert" style={{ ...caixa, borderColor: "#e5484d", color: "#ff8a8d", fontSize: 14 }}>{erro}</div>}
      {aviso && <div role="status" style={{ ...caixa, borderColor: "#30a46c", fontSize: 14 }}>{aviso}</div>}

      {importar && <div style={{ ...caixa, display: "grid", gap: 10 }}>
        <p style={{ fontSize: 13, color: "var(--t2)" }}>Colunas: <b>ID</b>, <b>SKU</b> ou <b>Variação</b> (com 100, 200, 500 ou 1000 e branco ou transparente) e <b>Sabores</b> separados por vírgula, ou <b>Nome_1</b>, <b>Nome_2</b>… Também lê Quantidade, Material, Loja, Observação e Mais produtos no pedido.</p>
        <textarea aria-label="Linhas da planilha" rows={5} style={{ ...campo, fontFamily: "monospace", fontSize: 12 }} value={texto} onChange={e => setTexto(e.target.value)} placeholder={"ID\tVariação\tSabores\nPEDIDO1\t200 un, Branco\tChocolate, Morango"} />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="bp" disabled={!texto.trim()} onClick={() => importarTexto(texto)}>Importar o texto colado</button>
          <label className="bs">Abrir arquivo CSV<input type="file" accept=".csv,.tsv,.txt" style={{ display: "none" }} onChange={async e => { const f = e.target.files[0]; e.target.value = ""; if (f) importarTexto(decodificarCsv(await f.arrayBuffer())); }} /></label>
        </div>
      </div>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16, alignItems: "start" }}>
        <div style={{ ...caixa, display: "grid", gap: 12 }}>
          <h3 style={{ fontSize: 16 }}>{editando ? "Editar pedido" : "Novo pedido"}</h3>
          <div><label style={rotulo} htmlFor="gl-cod">Código do pedido</label><input id="gl-cod" style={campo} value={form.codigo} onChange={e => mudar({ codigo: e.target.value.trimStart() })} /></div>
          <div><span style={rotulo}>Material</span><div style={{ display: "flex", gap: 8 }}>{MATERIAIS.map(([k, n]) => <button key={k} aria-pressed={form.material === k} className={form.material === k ? "bp" : "bs"} style={{ padding: "8px 14px", fontSize: 13 }} onClick={() => mudar({ material: k })}>{n}</button>)}</div></div>
          <div><span style={rotulo}>Quantidade de etiquetas</span><div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{KITS.map(k => <button key={k} aria-pressed={Number(form.qtd) === k} className={Number(form.qtd) === k ? "bp" : "bs"} style={{ padding: "8px 14px", fontSize: 13 }} onClick={() => mudar({ qtd: k })}>{k.toLocaleString("pt-BR")}</button>)}
            <input aria-label="Outra quantidade" type="number" min="100" step="100" style={{ ...campo, width: 100 }} value={form.qtd} onChange={e => mudar({ qtd: e.target.value })} /></div></div>
          <div><label style={rotulo} htmlFor="gl-sab">Sabores: um por linha ou separados por vírgula (até {Math.max(1, Math.floor(Number(form.qtd) / 100) || 1)})</label>
            <textarea id="gl-sab" rows={5} style={campo} value={form.sabores} onChange={e => mudar({ sabores: e.target.value })} placeholder={"Chocolate x300\nMorango x200"} /></div>
          {!!conf.sabores.length && !conf.erros.length && <p style={{ fontSize: 13, color: "var(--t2)" }}>{conf.sabores.map(s => `${s.nome}: ${s.qtd}`).join(" · ")} · {conf.centos.length * 2} cartelas</p>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div><label style={rotulo} htmlFor="gl-loja">Loja</label><input id="gl-loja" list="gl-lojas" style={campo} value={form.loja} onChange={e => mudar({ loja: e.target.value })} /><datalist id="gl-lojas">{LOJAS.map(l => <option key={l} value={l} />)}</datalist></div>
            <div><label style={rotulo} htmlFor="gl-obs">Observação (não imprime)</label><input id="gl-obs" style={campo} value={form.obs} onChange={e => mudar({ obs: e.target.value })} /></div>
          </div>
          <label style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={!!form.leva} onChange={e => mudar({ leva: e.target.checked ? "Sim" : "" })} /> Tem mais produto no pedido (aviso no cabeçalho)</label>
          {!!problemas.length && (form.codigo || form.sabores) && <p style={{ fontSize: 13, color: AMARELO }}>Falta corrigir: {problemas.join("; ")}.</p>}
          {!!pequenos.length && <p style={{ fontSize: 13, color: AMARELO }}>Letra pequena, confira a leitura: {pequenos.join(", ")}.</p>}
          <div style={{ display: "flex", gap: 8 }}><button className="bp" disabled={!!problemas.length || !fonte} onClick={adicionar}>{editando ? "Salvar pedido" : "Adicionar à fila"}</button>
            {editando && <button className="bs" onClick={() => { setEditando(null); setForm(VAZIO); }}>Cancelar</button>}</div>
        </div>
        <div style={{ ...caixa, display: "grid", gap: 10 }}>
          <h3 style={{ fontSize: 16 }}>Prévia</h3>
          {previa ? <><Previa folha={previa} fonte={fonte} material={form.material} /><p style={{ fontSize: 12, color: "var(--t2)" }}>Rosa: corte (CutContour), em linhas contínuas. Cinza: limite de cada cartela, {(previa.m.w / 10).toLocaleString("pt-BR")} × {(previa.m.h / 10).toLocaleString("pt-BR")} cm.</p></>
            : <p style={{ fontSize: 13, color: "var(--t2)", padding: "40px 0", textAlign: "center" }}>{fonte ? "Digite os sabores para ver as cartelas." : "Carregando a fonte…"}</p>}
        </div>
      </div>

      <div style={{ ...caixa, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12, alignItems: "end" }}>
          <div><h3 style={{ fontSize: 16 }}>Fila ({fila.length})</h3><p style={{ fontSize: 13, color: "var(--t2)" }}>{prontos.length} para imprimir{revisar ? ` · ${revisar} para revisar` : ""}{gerados ? ` · ${gerados} com PDF gerado` : ""}</p></div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "end" }}>
            <div><label style={rotulo} htmlFor="gl-larg">Largura da bobina (cm)</label><input id="gl-larg" key={aj.larguraMax} type="number" min="20" max="118" style={{ ...campo, width: 110 }} defaultValue={aj.larguraMax / 10} onBlur={e => setAj(a => ({ ...a, larguraMax: Math.min(1180, Math.max(200, Number(e.target.value) * 10 || 1180)) }))} /></div>
            <div><label style={rotulo} htmlFor="gl-comp">Página até (m)</label><input id="gl-comp" key={aj.comprimentoMax} type="number" min="0.3" max="5" step="0.5" style={{ ...campo, width: 90 }} defaultValue={aj.comprimentoMax / 1000} onBlur={e => setAj(a => ({ ...a, comprimentoMax: Math.min(5000, Math.max(300, Number(e.target.value) * 1000 || 5000)) }))} /></div>
          </div>
        </div>
        {grupos.map(g => <div key={g.m} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", borderTop: "1px solid var(--brd)", paddingTop: 12 }}>
          <span style={{ fontSize: 14 }}><b>{g.nome}</b>: {g.ps.length} pedido{g.ps.length > 1 ? "s" : ""}, {g.folhas.reduce((n, f) => n + cartelasDe(f), 0)} cartelas, {metros(g.folhas.reduce((n, f) => n + f.h, 0))} m de bobina × {(Math.max(...g.folhas.map(f => f.w)) / 10).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} cm</span>
          <button className="bp" disabled={gerando || !fonte} onClick={() => gerar(g)}>{gerando ? "Gerando…" : `Gerar PDF ${g.nome}`}</button></div>)}
        {!fila.length && <p style={{ fontSize: 13, color: "var(--t2)" }}>Nenhum pedido ainda. Preencha o formulário ou importe um CSV.</p>}
        {linhas.map(({ p, c, erros }) => <div key={p.id} style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", border: `1px solid ${erros.length ? AMARELO : "var(--brd)"}`, borderRadius: 10, padding: "10px 12px", opacity: p.pdf ? 0.65 : 1 }}>
          <b style={{ fontFamily: "monospace", fontSize: 14, minWidth: 130 }}>{p.codigo || "Sem código"}</b>
          <span style={{ flex: "1 1 260px", fontSize: 13 }}>{nomeMaterial(p.material)} · {p.qtd || "?"} un · {c.sabores.map(s => (s.qtd ? `${s.nome} ${s.qtd}` : s.nome)).join(", ") || "sem sabores"}
            {p.obs && <span style={{ display: "block", color: "var(--t2)" }}>Obs.: {p.obs}</span>}
            {!!erros.length && <span style={{ display: "block", color: AMARELO }}>Revisar: {erros.join("; ")}</span>}
            {p.pdf && <span style={{ display: "block", color: "var(--t2)" }}>PDF gerado: {p.pdf}</span>}</span>
          {p.pdf && <button className="bs" style={mini} onClick={() => setFila(f => f.map(o => (o.id === p.id ? { ...o, pdf: undefined } : o)))}>Imprimir de novo</button>}
          <button className="bs" style={mini} onClick={() => editar(p)}>Editar</button>
          <button className="bs" style={mini} onClick={() => { setFila(f => f.filter(o => o.id !== p.id)); if (editando === p.id) { setEditando(null); setForm(VAZIO); } }}>Remover</button>
        </div>)}
        {!!gerados && <div><button className="bs" style={mini} onClick={() => { if (window.confirm(`Tirar da fila ${gerados} pedido(s) com PDF gerado?`)) setFila(f => f.filter(p => !p.pdf)); }}>Limpar os que já têm PDF</button></div>}
      </div>
    </div>
  );
}
