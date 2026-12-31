import { useEffect, useMemo, useRef, useState } from "react";
import { KITS, MATERIAIS, assinatura, cartelasDe, conferir, desenharFolha, desenharSabor, gerarPdf, lerPlanilha, montarFolhas, nomeMaterial, saboresTexto } from "../lib/geladinho.mjs";
import { decodificarCsv } from "../lib/etiquetas-importacao.mjs";
import PreviaAmpliada from "./PreviaAmpliada";
import { ListaObs, Setas } from "./PedidoExtras";
import "./lapis-dtf.css";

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
    <svg viewBox={`0 0 ${folha.w} ${folha.h}`} role="img" aria-label="Prévia das cartelas do pedido" style={{ width: "100%" }}>
      <rect width={folha.w} height={folha.h} fill={material === "transparente" ? "#dbe7ee" : "#fff"} />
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
  const [form, setForm] = useState(VAZIO); // pedido novo, ainda fora da fila
  const [novo, setNovo] = useState(false), [selId, setSelId] = useState(null), [tela, setTela] = useState("fila"), [filtro, setFiltro] = useState("todos");
  const [fonte, setFonte] = useState(null), [erro, setErro] = useState(""), [aviso, setAviso] = useState(null), [ampliada, setAmpliada] = useState(false);
  const [texto, setTexto] = useState(""), [gerando, setGerando] = useState(false);
  const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { setErro("Este navegador está sem espaço: a fila não foi salva. Não feche a página antes de gerar o PDF."); } };
  useEffect(() => guardar(FILA, fila), [fila]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => guardar(AJUSTES, aj), [aj]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { carregarFonte().then(setFonte, e => setErro(e.message)); }, []);

  const linhas = useMemo(() => fila.map(p => {
    const c = conferir(p); let sem = [];
    if (fonte) try { c.centos.forEach(s => desenharSabor(fonte, s)); } catch (e) { sem = [e.message]; }
    return { p, c, erros: [...c.erros, ...sem] };
  }), [fila, fonte]);
  const estado = l => (l.p.pdf ? "gerado" : l.erros.length ? "revisar" : "pronto");
  const conta = e => linhas.filter(l => estado(l) === e).length;
  const visiveis = linhas.filter(l => filtro === "todos" || estado(l) === filtro || l.p.id === selId);
  // O pedido aberto continua na fila: cada mudança nos campos é gravada nele na hora.
  const aberto = novo ? null : (visiveis.find(l => l.p.id === selId) || visiveis[0])?.p || null;
  const antes = useRef(null); // como o pedido estava ao abrir, para Desfazer mudanças
  if (aberto && antes.current?.id !== aberto.id) antes.current = aberto;
  const semPdf = p => JSON.stringify({ ...p, pdf: undefined });
  const mudou = !!aberto && !!antes.current && semPdf(aberto) !== semPdf(antes.current);
  const atual = aberto || form;
  const trocar = (id, f) => setFila(ps => ps.map(p => (p.id === id ? f(p) : p)));
  // Pedido que muda depois do PDF volta para o próximo.
  const mudar = m => (aberto ? trocar(aberto.id, p => ({ ...p, ...m, pdf: undefined })) : setForm(f => ({ ...f, ...m })));

  const conf = useMemo(() => conferir(atual), [atual]);
  const pequenos = useMemo(() => (fonte ? [...new Set(conf.centos)].filter(s => { try { return desenharSabor(fonte, s).pequena; } catch { return false; } }) : []), [conf, fonte]);
  const semLetra = useMemo(() => { if (!fonte) return ""; try { conf.centos.forEach(s => desenharSabor(fonte, s)); return ""; } catch (e) { return `${e.message}. Tire o emoji ou símbolo.`; } }, [conf, fonte]);
  const problemas = [...conf.erros, ...(semLetra ? [semLetra] : [])];
  const previa = useMemo(() => {
    if (!fonte || !conf.centos.length || semLetra) return null;
    try { const [f] = montarFolhas([{ ...atual, codigo: atual.codigo || "CODIGO", material: atual.material || "branco" }], aj); desenharFolha(f, fonte); return f; } catch { return null; }
  }, [atual, conf, fonte, aj, semLetra]);

  const repetido = (p, lista, menos) => { const a = assinatura(p); return lista.some(o => o.id !== menos && !conferir(o).erros.length && assinatura(o) === a); };
  const igualNaFila = !problemas.length && repetido(atual, fila, aberto?.id);
  const focarCodigo = () => requestAnimationFrame(() => document.getElementById("gl-cod")?.focus());
  const escolher = id => { antes.current = null; setTela("fila"); setAviso(null); setNovo(false); setSelId(id); };
  const abrirNovo = () => { setTela("fila"); setAviso(null); setNovo(true); focarCodigo(); };
  const adicionar = () => {
    setErro("");
    if (problemas.length || (igualNaFila && !window.confirm("Um pedido igual já está na fila. Adicionar mesmo assim?"))) return;
    setFila(f => [...f, { ...form, sabores: saboresTexto(conf.sabores), qtd: Number(form.qtd), id: novoId() }]);
    setForm({ ...VAZIO, material: form.material, loja: form.loja }); setNovo(true); setFiltro("todos");
    setAviso({ texto: `${form.codigo} adicionado.` }); focarCodigo();
  };
  const temRascunho = !!(form.codigo.trim() || form.sabores.trim());
  const descartar = () => { if (temRascunho && !window.confirm("O pedido novo ainda não foi adicionado à fila. Descartar?")) return; setForm(VAZIO); setNovo(false); };
  const remover = p => { setAviso({ texto: `${p.codigo || "Pedido sem código"} removido.`, volta: { p, i: fila.findIndex(o => o.id === p.id) } }); setFila(f => f.filter(o => o.id !== p.id)); setSelId(null); };
  const desfazer = ({ p, i }) => { setFila(f => (f.some(o => o.id === p.id) ? f : [...f.slice(0, i), p, ...f.slice(i)])); setNovo(false); setSelId(p.id); setAviso(null); };

  const importarTexto = t => {
    setErro(""); setAviso(null);
    try {
      const lidos = lerPlanilha(t);
      if (!lidos.length) throw new Error("Nenhum pedido encontrado abaixo dos títulos.");
      const novos = []; let iguais = 0;
      for (const { linha, erros, ...p } of lidos) { if (!erros.length && repetido(p, [...fila, ...novos])) { iguais++; continue; } novos.push({ ...p, id: novoId() }); }
      const rev = novos.filter(p => conferir(p).erros.length).length;
      setFila(f => [...f, ...novos]); setTexto(""); setTela("fila"); setFiltro("todos"); setNovo(false); setSelId(novos[0]?.id ?? null);
      setAviso({ texto: `${novos.length} pedido${novos.length === 1 ? "" : "s"} na fila${rev ? `, ${rev} para revisar` : ""}${iguais ? `. ${iguais} repetido${iguais > 1 ? "s" : ""} ficou de fora` : ""}.` });
    } catch (e) { setErro(e.message); }
  };

  const prontos = linhas.filter(l => estado(l) === "pronto").map(l => l.p), gerados = conta("gerado");
  const grupos = useMemo(() => MATERIAIS.map(([m, nome]) => { const ps = prontos.filter(p => p.material === m); return { m, nome, ps, folhas: ps.length ? montarFolhas(ps, aj) : [] }; }).filter(g => g.ps.length), [fila, fonte, aj]); // eslint-disable-line react-hooks/exhaustive-deps

  const gerar = async g => {
    setErro(""); setAviso(null); setGerando(true);
    try {
      const d = new Date(), n2 = v => String(v).padStart(2, "0");
      const nome = `Geladinho_${g.m === "branco" ? "Branco" : "Transparente"}_${n2(d.getDate())}${n2(d.getMonth() + 1)}_${n2(d.getHours())}${n2(d.getMinutes())}${n2(d.getSeconds())}.pdf`;
      const url = URL.createObjectURL(new Blob([await gerarPdf(g.folhas, await carregarFonte())], { type: "application/pdf" }));
      const a = document.createElement("a"); a.href = url; a.download = nome; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      // Só marca o que não mudou enquanto o PDF era gerado.
      const feitos = new Map(g.ps.map(p => [p.id, semPdf(p)]));
      setFila(f => f.map(p => (feitos.get(p.id) === semPdf(p) ? { ...p, pdf: nome } : p)));
      antes.current = null;
      setAviso({ texto: `${nome} gerado com ${g.ps.length} pedido${g.ps.length > 1 ? "s" : ""}.` });
    } catch (e) { setErro(`O PDF não foi gerado. ${e.message}`); } finally { setGerando(false); }
  };

  const nomesDe = c => c.sabores.map(s => (s.qtd ? `${s.nome} ×${s.qtd}` : s.nome)).join(", ");
  const amarelo = t => <span className="ld-sub" style={{ color: AMARELO }}>⚠ {t}</span>;
  const posicao = aberto ? visiveis.findIndex(l => l.p.id === aberto.id) : -1;
  const vizinho = d => { const alvo = aberto && visiveis[posicao + d]; return alvo ? () => escolher(alvo.p.id) : null; };
  const ampliar = () => previa && setAmpliada(true);
  const n1 = v => (v / 10).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  const kitProprio = !KITS.includes(Number(atual.qtd));

  return (
    <div className="ld mc-tela">
      <datalist id="gl-lojas">{LOJAS.map(l => <option key={l} value={l} />)}</datalist>
      {ampliada && previa && <PreviaAmpliada titulo={atual.codigo || "sem código"} inicial={1} onFechar={() => setAmpliada(false)}><Previa folha={previa} fonte={fonte} material={atual.material} /></PreviaAmpliada>}
      <section className="mc-fila" aria-label="Fila de impressão">
        <div className="mc-topo">
          <h2>Geladinho 3 × 1 cm</h2>
          <nav className="ld-abas" aria-label="Partes do Geladinho">
            {[["fila", "Fila"], ["ajustes", "Ajustes"]].map(([k, l]) => <button key={k} aria-current={tela === k ? "page" : undefined} onClick={() => setTela(k)}>{l}</button>)}
          </nav>
          <div className="mc-dupla"><button className="bs" onClick={() => setTela("importar")}>Importar CSV</button><button className="bs" onClick={abrirNovo}>+ Novo</button></div>
          {fila.length > 0 && <div className="ld-selecao"><select aria-label="Filtrar pedidos" value={filtro} onChange={e => { antes.current = null; setFiltro(e.target.value); setSelId(null); if (!temRascunho) setNovo(false); }}>
            {[["todos", "Todos", fila.length], ["revisar", "Para revisar", conta("revisar")], ["pronto", "Prontos", prontos.length], ["gerado", "PDF gerado", gerados]].map(([k, l, n]) => <option key={k} value={k}>{l} ({n})</option>)}
          </select></div>}
        </div>
        {erro && <p role="alert" className="mc-aviso" style={{ color: "#f87171" }}><span>{erro}</span><button className="mc-link" onClick={() => setErro("")}>Fechar</button></p>}
        <div role="status">{aviso && <p className="mc-aviso"><span>✓ {aviso.texto}</span>{aviso.volta && <button className="bs" style={mini} onClick={() => desfazer(aviso.volta)}>Desfazer</button>}</p>}</div>
        <div className="mc-lista">
          {(temRascunho || (novo && fila.length > 0)) && <div className={`ld-linha${!aberto && tela === "fila" ? " sel" : ""}`}><button className="ld-pedido" onClick={abrirNovo}><span><span className="ld-nomes">{nomesDe(conferir(form)) || "Novo pedido"}</span><span className="ld-sub">Ainda fora da fila</span></span></button></div>}
          {visiveis.map(l => { const { p, c, erros } = l, sel = aberto?.id === p.id && tela === "fila"; return (
            <div key={p.id} className={`ld-linha${sel ? " sel" : ""}`}>
              <button className="ld-pedido" aria-current={sel ? "true" : undefined} onClick={() => escolher(p.id)}>
                <span>
                  <span className="ld-nomes">{nomesDe(c) || "Sem sabores"}</span>
                  <span className="ld-sub">{p.codigo || "Sem código"} · {p.qtd || "?"} un{p.material ? ` · ${p.material === "branco" ? "Branco" : "Transparente"}` : ""}</span>
                  {estado(l) === "revisar" ? amarelo(`Revisar: ${erros.join("; ")}`) : <span className="ld-sub" style={{ color: p.pdf ? "var(--t2)" : "#4ade80" }}>{p.pdf ? "↓ PDF gerado" : "✓ Pronto"}</span>}
                  {p.leva && amarelo("Mais produto")}
                </span>
              </button>
            </div>); })}
          {!visiveis.length && <p className="mc-vazia">{fila.length ? "Nenhum pedido neste filtro." : "A fila está vazia. Importe o CSV ou preencha os campos ao lado."}</p>}
        </div>
        {fila.length > 0 && <div className="mc-gerar">
          {!grupos.length && <span><b>{gerados ? "Nada novo para imprimir" : "Nenhum pedido pronto"}</b></span>}
          {grupos.map(g => <div key={g.m} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span><b>{g.nome}</b>: {g.ps.length} pedido{g.ps.length > 1 ? "s" : ""}, {g.folhas.reduce((n, f) => n + cartelasDe(f), 0)} cartelas, {metros(g.folhas.reduce((n, f) => n + f.h, 0))} m × {n1(Math.max(...g.folhas.map(f => f.w)))} cm</span>
            <button className="bp" disabled={gerando || !fonte} onClick={() => gerar(g)}>{gerando ? "Gerando…" : `Gerar PDF ${g.m === "branco" ? "Branco" : "Transparente"}`}</button>
          </div>)}
          {gerados > 0 && <button className="mc-link" onClick={() => { if (window.confirm(`Tirar da fila ${gerados} pedido(s) com PDF gerado?`)) { setFila(f => f.filter(p => !p.pdf)); setSelId(null); setAviso(null); } }}>Limpar os que já têm PDF ({gerados})</button>}
        </div>}
      </section>

      {tela === "fila" && !aberto && !novo && fila.length > 0 && <p className="mc-vazia mc-resto">Nenhum pedido neste filtro.</p>}
      {tela === "fila" && (aberto || novo || !fila.length) && <>
        <div className="mc-meio ld-meio">
          <Setas chave={aberto?.id || "novo"} anterior={vizinho(-1)} proximo={vizinho(1)}>
            <div className="ld-previa gl-previa" role="button" tabIndex={0} title="Clique para ampliar" aria-label="Ampliar a prévia" onClick={ampliar} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ampliar(); } }}>
              {previa ? <Previa folha={previa} fonte={fonte} material={atual.material} /> : <p>{!fonte ? (erro ? "" : "Carregando a fonte…") : "Digite os sabores para ver as cartelas."}</p>}
            </div>
          </Setas>
          {previa && <p style={{ textAlign: "center" }}>Rosa: corte. Cinza: limite de cada cartela, {n1(previa.m.w)} × {n1(previa.m.h)} cm.</p>}
        </div>
        <aside className="ld-campos mc-campos" aria-label={aberto ? "Editar pedido" : "Novo pedido"}>
          <div className="mc-cabeca">
            <h3>{aberto ? `Pedido ${fila.findIndex(p => p.id === aberto.id) + 1} de ${fila.length}` : "Novo pedido"}</h3>
            {aberto ? <button className="bs" style={mini} onClick={() => remover(aberto)}>Remover</button> : (temRascunho || fila.length > 0) && <button className="bs" style={mini} onClick={descartar}>{temRascunho ? "Descartar" : "Fechar"}</button>}
          </div>
          <div className="ld-par">
            <label>Código do pedido<input id="gl-cod" style={{ fontFamily: "monospace" }} value={atual.codigo} onChange={e => mudar({ codigo: e.target.value.trimStart() })} /></label>
            <label>Loja<input list="gl-lojas" value={atual.loja || ""} onChange={e => mudar({ loja: e.target.value })} placeholder="Loja" /></label>
          </div>
          <div>Material<div className="ld-qtd ld-segmento">{MATERIAIS.map(([k, n]) => <button key={k} aria-pressed={atual.material === k} className={atual.material === k ? "bp" : "bs"} onClick={() => mudar({ material: k })}>{n}</button>)}</div></div>
          <div>Quantidade de etiquetas<div className="ld-qtd" style={{ marginTop: 4 }}>
            {KITS.map(k => <button key={k} aria-pressed={Number(atual.qtd) === k} className={Number(atual.qtd) === k ? "bp" : "bs"} onClick={() => mudar({ qtd: k })}>{k.toLocaleString("pt-BR")}</button>)}
            <input aria-label="Outra quantidade" type="number" min="100" step="100" style={{ borderColor: kitProprio ? "var(--accent)" : undefined }} value={atual.qtd ?? ""} onChange={e => mudar({ qtd: e.target.value })} />
          </div></div>
          <label className="ld-texto">Sabores, um por linha (até {Math.max(1, Math.floor(Number(atual.qtd) / 100) || 1)})
            <textarea value={atual.sabores || ""} onChange={e => mudar({ sabores: e.target.value })} placeholder={"Chocolate x300\nMorango x200"} />
          </label>
          {!!conf.sabores.length && !conf.erros.length && <p><b style={{ color: "#4ade80" }}>{conf.centos.length * 2} cartelas</b> · {conf.sabores.map(s => `${s.nome}: ${s.qtd}`).join(" · ")}</p>}
          <label><input type="checkbox" checked={!!atual.leva} onChange={e => mudar({ leva: e.target.checked ? "Sim" : "" })} /> Mais produto no pedido (aviso no cabeçalho)</label>
          <div className="mc-avisos">
            {!!problemas.length && (aberto || temRascunho) && <p style={{ color: AMARELO }}>Falta corrigir: {problemas.join("; ")}.</p>}
            {!!pequenos.length && <p style={{ color: AMARELO }}>Letra pequena, confira a leitura: {pequenos.join(", ")}.</p>}
            {igualNaFila && <p style={{ color: AMARELO }}>Já há um pedido igual na fila.</p>}
            {aberto?.pdf && <p>Já está num PDF. Se mudar, entra no próximo. <button className="mc-link" onClick={() => { antes.current = null; trocar(aberto.id, p => ({ ...p, pdf: undefined })); }}>Imprimir de novo</button></p>}
          </div>
          <ListaObs itens={fila.filter(p => p.obs).map(p => ({ id: p.id, nomes: conferir(p).sabores.map(s => s.nome).join(", "), codigo: p.codigo || "Sem código", texto: p.obs }))} atual={aberto?.id} onIr={escolher} />
          <div className="mc-acao">
            {aberto ? mudou && <button className="bs" onClick={() => trocar(aberto.id, () => antes.current)}>Desfazer mudanças</button>
              : <button className="bp" disabled={!!problemas.length || !fonte} onClick={adicionar}>Adicionar à fila</button>}
          </div>
        </aside>
      </>}

      {tela === "importar" && <div className="mc-resto" style={{ ...caixa, display: "grid", gap: 12 }}>
        <h3 style={{ fontSize: 16 }}>Importar pedidos</h3>
        <p style={{ fontSize: 13, color: "var(--t2)", lineHeight: 1.6 }}>Colunas: <b>ID</b>, <b>SKU</b> ou <b>Variação</b> (com 100, 200, 500 ou 1000 e branco ou transparente) e <b>Sabores</b> separados por vírgula, ou <b>Nome_1</b>, <b>Nome_2</b>… Também lê Quantidade, Material, Loja, Observação e Mais produtos no pedido.</p>
        <label className="bs" style={{ justifySelf: "start" }}>Abrir arquivo CSV<input type="file" accept=".csv,.tsv,.txt" style={{ display: "none" }} onChange={async e => { const f = e.target.files[0]; e.target.value = ""; if (f) importarTexto(decodificarCsv(await f.arrayBuffer())); }} /></label>
        <textarea aria-label="Linhas da planilha" rows={8} style={{ ...campo, fontFamily: "monospace", fontSize: 12 }} value={texto} onChange={e => setTexto(e.target.value)} placeholder={"Ou cole as linhas aqui:\nID\tVariação\tSabores\nPEDIDO1\t200 un, Branco\tChocolate, Morango"} />
        <button className="bs" style={{ justifySelf: "start" }} disabled={!texto.trim()} onClick={() => importarTexto(texto)}>Importar o texto colado</button>
      </div>}
      {tela === "ajustes" && <div className="mc-resto" style={{ ...caixa, display: "grid", gap: 12, justifyItems: "start" }}>
        <h3 style={{ fontSize: 16 }}>Bobina</h3>
        <label style={rotulo}>Largura da bobina (cm)<input key={aj.larguraMax} type="number" min="20" max="118" style={{ ...campo, marginTop: 4 }} defaultValue={aj.larguraMax / 10} onBlur={e => setAj(a => ({ ...a, larguraMax: Math.min(1180, Math.max(200, Number(e.target.value) * 10 || 1180)) }))} /></label>
        <label style={rotulo}>Página até (m)<input key={aj.comprimentoMax} type="number" min="0.3" max="5" step="0.5" style={{ ...campo, marginTop: 4 }} defaultValue={aj.comprimentoMax / 1000} onBlur={e => setAj(a => ({ ...a, comprimentoMax: Math.min(5000, Math.max(300, Number(e.target.value) * 1000 || 5000)) }))} /></label>
        <p style={{ fontSize: 13, color: "var(--t2)" }}>Vale para todos os pedidos da fila.</p>
      </div>}
    </div>
  );
}
