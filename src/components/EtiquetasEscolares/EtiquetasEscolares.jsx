import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SeletorTemas from "./SeletorTemas";
import { dadosKit, decodificarCsv, lerPedidosCsv, listaSku, modeloCsv, montarCsv, skuTema, varianteTema } from "../../lib/etiquetas-importacao.mjs";
import PreviewEtiquetas from "./PreviewEtiquetas";
import FilaProducao from "./FilaProducao";
import MontagemImpressao from "./MontagemImpressao";
import { BotaoIcone, Marcar, Segmentos } from "./comum";
import { TAMANHO_IDS, acharVariante, arquivoFundo, arquivoPersonagem, carregarRecursos, idFundoPadrao, idPersonagemPadrao } from "../../lib/etiquetas-catalogo.mjs";
import { DADOS_VAZIOS, TAMANHOS, configPadrao, copiar, nomePlano } from "../../lib/etiquetas-layout.mjs";
import { carregarImagem, configurarFontes, corDestaque, preparar } from "../../lib/etiquetas-render.mjs";
import { conferirFaca, lerFacaSvg } from "../../lib/etiquetas-faca.mjs";
import { criarKits, kitsDoPedido, montarLotes, novoId, resumoFila } from "../../lib/etiquetas-fila.mjs";
import { CHAVE_FILA, gravarFila, gravarLotesUsados, gravarPreferencias, gravarRascunho, lerFila, lerLotesUsados, lerPreferencias, lerRascunho } from "../../lib/etiquetas-storage.mjs";
import "./etiquetas-escolares.css";

const SEM_ESPACO = "O navegador recusou salvar (memória cheia ou bloqueada). Nada foi alterado; gere os lotes prontos ou libere espaço.";
// Só cópias idênticas podem ser alteradas juntas: irmãos no mesmo pedido têm etiquetas diferentes.
const mesmaArte = (a, b) => JSON.stringify([a.dados, a.config]) === JSON.stringify([b.dados, b.config]);
const pedidoVazio = loja => ({ codigo: "", loja, obs: "" });
function baixarCSV(nome, conteudo) {
  const a = document.createElement("a");
  a.download = nome;
  a.href = URL.createObjectURL(new Blob([conteudo], { type: "text/csv;charset=utf-8" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// Layout original do tema, com a cor de destaque tirada do personagem e do fundo recomendados.
async function configOriginal(catalogo, varianteId, sinal) {
  const { tema, variante } = acharVariante(catalogo, varianteId);
  const [p, f] = await Promise.all([carregarImagem(arquivoPersonagem(variante, idPersonagemPadrao(variante)), sinal), carregarImagem(arquivoFundo(variante, idFundoPadrao(variante), "45x30"), sinal)]);
  return configPadrao(tema, variante, { cor: corDestaque(p, f) });
}

export default function EtiquetasEscolares({ lojas }) {
  const [recursos, setRecursos] = useState(null), [falha, setFalha] = useState(""), [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    let vivo = true;
    setFalha("");
    carregarRecursos().then(r => { configurarFontes(r.fontes); const faca = lerFacaSvg(r.facaSvg); if (vivo) setRecursos({ ...r, faca, errosFaca: conferirFaca(r.mapa, faca) }); }).catch(e => vivo && setFalha(e.message));
    return () => { vivo = false; };
  }, [tentativa]);
  if (falha) return <div className="ee"><div className="ee-vazio grande"><b>Não foi possível abrir as Etiquetas Escolares</b><p>{falha}</p><button type="button" className="ee-btn forte" onClick={() => setTentativa(t => t + 1)}>Tentar de novo</button></div></div>;
  if (!recursos) return <div className="ee"><div className="ee-vazio grande">Carregando o catálogo…</div></div>;
  return <Modulo recursos={recursos} lojas={lojas} />;
}

function Modulo({ recursos, lojas }) {
  const { catalogo } = recursos;
  const [area, setArea] = useState("personalizar");
  const arquivo = useRef(null);
  const [importando, setImportando] = useState("");
  const [prefs, setPrefs] = useState(lerPreferencias), [usados, setUsados] = useState(lerLotesUsados), [fila, setFila] = useState(lerFila);
  const inicial = useRef(null); inicial.current ??= { ...(lerRascunho() || {}) };
  const [config, setConfig] = useState(null);
  const [dados, setDados] = useState({ ...DADOS_VAZIOS, ...inicial.current.dados }), [pedido, setPedido] = useState({ ...pedidoVazio(prefs.loja || lojas[0]), ...inicial.current.pedido });
  const [quantidade, setQuantidade] = useState(1), [editando, setEditando] = useState(null); // { id, antes }
  const [layouts, setLayouts] = useState({}), [mensagem, setMensagem] = useState(null), [carregandoTema, setCarregandoTema] = useState(false);
  const [loteAberto, setLoteAberto] = useState(null), [trabalho, setTrabalho] = useState(null);
  const pedidoTema = useRef(null), raiz = useRef(null);

  const avisar = (texto, erro = false) => setMensagem({ texto, erro });

  /* ─── Persistência ─── */
  const mudarPrefs = fn => setPrefs(p => { const n = { ...p, ...fn(p) }; gravarPreferencias(n); return n; });
  const mudarFila = useCallback(fn => {
    // Parte sempre do que está gravado: outra aba do Studio pode ter mexido na fila.
    const nova = fn(lerFila());
    if (!gravarFila(nova)) { setMensagem({ texto: SEM_ESPACO, erro: true }); return false; }
    setFila(nova); return true;
  }, []);
  useEffect(() => { const f = e => { if (e.key === CHAVE_FILA) setFila(lerFila()); }; window.addEventListener("storage", f); return () => window.removeEventListener("storage", f); }, []);
  useEffect(() => {
    if (!config || editando) return;
    const t = setTimeout(() => gravarRascunho({ config, dados, pedido }), 300);
    return () => clearTimeout(t);
  }, [config, dados, pedido, editando]);

  /* ─── Tema ─── */
  const selecionarTema = async varianteId => {
    pedidoTema.current?.abort();
    const controle = new AbortController(); pedidoTema.current = controle;
    setCarregandoTema(true);
    try {
      const cfg = await configOriginal(catalogo, varianteId, controle.signal);
      if (pedidoTema.current !== controle) return; // o operador já escolheu outro
      setConfig(cfg);
      const temaId = acharVariante(catalogo, varianteId).tema.id;
      mudarPrefs(p => ({ recentes: [temaId, ...p.recentes.filter(id => id !== temaId)].slice(0, 12) }));
    } catch (e) { if (e.name !== "AbortError") avisar(e.message, true); }
    finally { if (pedidoTema.current === controle) setCarregandoTema(false); }
  };
  useEffect(() => {
    const salvo = inicial.current.config?.temaId || prefs.recentes[0];
    const tema = catalogo.temas.find(t => t.id === salvo) || catalogo.temas[0];
    selecionarTema(varianteTema(tema).id);
    return () => pedidoTema.current?.abort();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const achado = config && acharVariante(catalogo, config.varianteId), variante = achado?.variante;
  const receberLayout = useCallback((id, layout) => setLayouts(l => ({ ...l, [id]: layout })), []);

  /* ─── Fila ─── */
  const graves = Object.values(layouts).flatMap(l => l.avisos || []).filter(a => a.grave);
  const montarKit = () => dadosKit(achado.tema, variante, pedido, dados, config);
  const importar = async e => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || importando || trabalho || editando) return;
    setImportando("Lendo CSV…"); setMensagem(null);
    try {
      const linhas = lerPedidosCsv(decodificarCsv(await file.arrayBuffer()), catalogo.temas, pedido.loja);
      const kits = await montarCsv(linhas, id => configOriginal(catalogo, id), async (cfg, aluno) => {
        for (const id of TAMANHO_IDS) {
          const { layout } = await preparar(catalogo, cfg, aluno, id);
          const erro = layout.avisos.find(a => a.grave);
          if (erro) throw new Error(TAMANHOS[id].nome + " — " + erro.texto);
        }
      }, async (n, total) => {
        setImportando("Montando " + n + " de " + total);
        if (n % 10 === 0) await new Promise(r => setTimeout(r, 0));
      });
      if (!mudarFila(f => [...f, ...kits])) return;
      const semId = kits.filter(k => !k.pedido.codigo).length;
      setArea("fila");
      avisar(kits.length + (kits.length === 1 ? " kit adicionado" : " kits adicionados") + " à fila." +
        (semId ? " Sem ID de pedido e sem código de barras: " + semId + "." : ""));
    } catch (erro) { avisar("Nenhum kit importado. " + erro.message, true); }
    finally { setImportando(""); }
  };
  const pronto = !importando && nomePlano(dados) && !graves.length && !carregandoTema;
  const adicionar = manterPedido => {
    if (!pronto) return;
    const kits = criarKits(montarKit(), quantidade);
    if (!mudarFila(f => [...f, ...kits])) return;
    const r = resumoFila(lerFila());
    avisar(`${nomePlano(dados)}: ${kits.length === 1 ? "kit adicionado" : `${kits.length} kits adicionados`} à fila. ${r.restantes ? `Faltam ${r.faltam} para completar o arquivo.` : "Arquivo completo, pronto para impressão."}`);
    mudarPrefs(() => ({ loja: pedido.loja }));
    setDados(d => ({ ...DADOS_VAZIOS, caixa: d.caixa, limparEspacos: d.limparEspacos })); setQuantidade(1);
    if (!manterPedido) setPedido(pedidoVazio(pedido.loja));
  };
  const editarKit = kit => {
    if (!acharVariante(catalogo, kit.config.varianteId)) return avisar("O tema deste kit não está mais no catálogo.", true);
    pedidoTema.current?.abort(); setCarregandoTema(false);
    setEditando(e => ({ id: kit.id, antes: e?.antes || { config, dados, pedido } }));
    setConfig(copiar(kit.config)); setDados({ ...DADOS_VAZIOS, ...kit.dados }); setPedido({ ...pedidoVazio(""), ...kit.pedido });  setMensagem(null); setArea("personalizar");
  };
  const encerrarEdicao = () => { const { antes } = editando; setEditando(null); setConfig(antes.config); setDados(antes.dados); setPedido(antes.pedido);  };
  const kitEditado = editando && fila.find(k => k.id === editando.id), irmaos = kitEditado ? kitsDoPedido(fila, kitEditado).filter(k => mesmaArte(k, kitEditado)) : [];
  const salvarEdicao = todos => {
    if (!pronto) return;
    const novo = montarKit(), alvos = new Set(todos ? irmaos.map(k => k.id) : [editando.id]);
    if (!lerFila().some(k => alvos.has(k.id))) return avisar("Este kit não está mais na fila.", true);
    if (!mudarFila(f => f.map(k => (alvos.has(k.id) ? { ...k, ...copiar(novo) } : k)))) return;
    encerrarEdicao(); avisar(todos ? `${alvos.size} kits iguais atualizados.` : "Kit atualizado."); setArea("fila");
  };
  const lotes = useMemo(() => montarLotes(fila, usados), [fila, usados]);
  const produzidos = feitos => {
    const novos = [...new Set([...lerLotesUsados(), ...feitos.map(l => l.numero)])]; gravarLotesUsados(novos); setUsados(novos);
    const saiu = new Set(feitos.flatMap(l => l.kits.map(k => k.id))); mudarFila(f => f.filter(k => !saiu.has(k.id)));
    if (editando && saiu.has(editando.id)) encerrarEdicao();
  };

  // Altura livre abaixo do cabeçalho do Studio, que muda conforme as abas quebram linha.
  useEffect(() => {
    const medir = () => raiz.current?.style.setProperty("--ee-topo", `${Math.round(raiz.current.getBoundingClientRect().top + window.scrollY)}px`);
    medir(); window.addEventListener("resize", medir); const obs = new ResizeObserver(medir); obs.observe(document.body);
    return () => { window.removeEventListener("resize", medir); obs.disconnect(); };
  }, []);
  useEffect(() => { if (!mensagem || mensagem.erro) return; const t = setTimeout(() => setMensagem(null), 7000); return () => clearTimeout(t); }, [mensagem]);

  const campo = (rotulo, id, extra = {}) => <label className="ee-campo">{rotulo}<input value={dados[id]} maxLength={120} onChange={e => setDados(d => ({ ...d, [id]: e.target.value }))} {...extra} /></label>;
  const campoPedido = (rotulo, id, extra = {}) => <label className="ee-campo">{rotulo}<input value={pedido[id]} maxLength={120} onChange={e => setPedido(p => ({ ...p, [id]: e.target.value }))} {...extra} /></label>;
  const r = resumoFila(fila);
  const listaLojas = pedido.loja && !lojas.includes(pedido.loja) ? [...lojas, pedido.loja] : lojas;

  return <div className="ee" ref={raiz}>
    <nav className="ee-nav"><Segmentos rotulo="Área" opcoes={[["personalizar", "Personalização"], ["fila", `Fila de produção (${fila.length})`], ["montagem", "Montagem e impressão"]]} valor={area} onChange={setArea} />
      <input ref={arquivo} hidden type="file" accept=".csv,text/csv" onChange={importar} aria-label="Arquivo CSV de kits" />
      <button className="ee-btn forte" type="button" disabled={!!(importando || editando || trabalho)} onClick={() => arquivo.current.click()}>{importando || "Importar CSV"}</button>
      <button className="ee-btn" type="button" onClick={() => baixarCSV("Modelo-escolares.csv", modeloCsv)}>Modelo CSV</button>
      <button className="ee-btn" type="button" onClick={() => baixarCSV("SKUs-escolares.csv", listaSku(catalogo.temas))}>Lista de SKUs</button>
      <span className="ee-nav-resumo">{r.arquivos ? <b>{r.arquivos} {r.arquivos === 1 ? "arquivo pronto" : "arquivos prontos"}</b> : null} {r.restantes ? `${r.restantes}/6 kits no próximo arquivo` : fila.length ? "" : "Nenhum kit na fila"}</span>
      {mensagem && <p className={mensagem.erro ? "ee-erro" : "ee-aviso"} role={mensagem.erro ? "alert" : "status"}>{mensagem.texto}<BotaoIcone n="fechar" titulo="Fechar aviso" onClick={() => setMensagem(null)} /></p>}</nav>
    {recursos.errosFaca.length > 0 && <p className="ee-erro" role="alert"><b>Geração de PDF bloqueada:</b> o mapa da faca não confere com o faca.svg. {recursos.errosFaca.slice(0, 3).join(" ")}</p>}

    {area === "personalizar" && config && variante && <div className="ee-personalizar">
      <aside className="ee-cartao ee-dados"><div className="ee-rolagem">
        <h4>{achado.tema.nome}</h4>
        <code className="ee-sku">{skuTema(achado.tema)}</code>
        <h4>Aluno</h4>
        <label className="ee-campo">Nome completo *<textarea rows={2} value={dados.nome} maxLength={120} placeholder="Ex.: Ana Júlia" onChange={e => setDados(d => ({ ...d, nome: e.target.value }))} /><small>Aperte Enter para escolher onde o nome quebra.</small></label>
        <div className="ee-dupla">{campo("Série", "serie", { placeholder: "3º ano" })}{campo("Turma", "turma", { placeholder: "B" })}</div>
        {campo("Escola", "escola")}<div className="ee-dupla">{campo("Telefone", "telefone", { inputMode: "tel" })}{campo("Texto adicional", "extra")}</div>
        <div className="ee-dupla"><label className="ee-campo">Letras<select value={dados.caixa} onChange={e => setDados(d => ({ ...d, caixa: e.target.value }))}><option value="original">Como digitado</option><option value="maiusculas">MAIÚSCULAS</option><option value="iniciais">Iniciais Maiúsculas</option></select></label>
          <label className="ee-campo">Linhas do nome<select value={dados.linhas} disabled={/\n\s*\S/u.test(dados.nome)} onChange={e => setDados(d => ({ ...d, linhas: e.target.value }))}><option value="auto">Automático</option><option value="uma">Uma linha</option><option value="duas">Duas linhas</option></select></label></div>
        <Marcar rotulo="Remover espaços duplicados" valor={dados.limparEspacos} onChange={v => setDados(d => ({ ...d, limparEspacos: v }))} />
        <h4>Pedido <small>não sai na etiqueta</small></h4>
        <div className="ee-dupla">{campoPedido("Código do pedido", "codigo")}<label className="ee-campo">Loja<select value={pedido.loja} onChange={e => setPedido(p => ({ ...p, loja: e.target.value }))}>{listaLojas.map(l => <option key={l}>{l}</option>)}</select></label></div>
        <div className="ee-dupla">{!editando && <label className="ee-campo">Quantidade de kits<input type="number" min={1} max={60} value={quantidade} onChange={e => setQuantidade(e.target.value === "" ? "" : Math.min(60, Math.max(1, parseInt(e.target.value, 10) || 1)))} onBlur={() => setQuantidade(q => q || 1)} /></label>}</div>
        <Marcar rotulo="Mais produtos no pedido" valor={!!pedido.maisProdutos} onChange={v => setPedido(p => ({ ...p, maisProdutos: v }))} />
        <label className="ee-campo">Observações internas<textarea rows={2} value={pedido.obs} maxLength={500} onChange={e => setPedido(p => ({ ...p, obs: e.target.value }))} /></label>
      </div></aside>

      <div className="ee-centro">
        {editando && <div className="ee-editando"><b>Editando um kit da fila</b><span>As mudanças valem só para ele até você salvar.</span></div>}
        <PreviewEtiquetas catalogo={catalogo} config={config} dados={dados} layouts={layouts} onLayout={receberLayout} />
        <div className="ee-acoes">
          <span className="ee-espaco">{!nomePlano(dados) ? "Digite o nome do aluno para continuar." : graves[0]?.texto || ""}</span>
          {editando ? <><button type="button" className="ee-btn" onClick={() => { encerrarEdicao(); setArea("fila"); }}>Cancelar</button>{irmaos.length > 1 && <button type="button" className="ee-btn" disabled={!pronto} onClick={() => salvarEdicao(true)}>Salvar nos {irmaos.length} kits iguais do pedido</button>}<button type="button" className="ee-btn forte grande" disabled={!pronto} onClick={() => salvarEdicao(false)}>Salvar este kit</button></>
            : <><button type="button" className="ee-btn" disabled={!pronto} title="Para outro kit diferente do mesmo pedido" onClick={() => adicionar(true)}>Adicionar e manter o pedido</button><button type="button" className="ee-btn forte grande" disabled={!pronto} onClick={() => adicionar(false)}>Adicionar à fila{quantidade > 1 ? ` (${quantidade} kits)` : ""}</button></>}
        </div>
      </div>

      <aside className="ee-cartao ee-escolhas">
        <h4>Escolha o tema <small>Uma arte por SKU</small></h4>
        <SeletorTemas temas={catalogo.temas} varianteId={config.varianteId} favoritos={prefs.favoritos} recentes={prefs.recentes} onSelecionar={selecionarTema} onFavorito={id => mudarPrefs(p => ({ favoritos: p.favoritos.includes(id) ? p.favoritos.filter(f => f !== id) : [...p.favoritos, id] }))} />
      </aside>
    </div>}

    {area === "fila" && <FilaProducao catalogo={catalogo} fila={fila} lotes={lotes} usados={usados} mudarFila={mudarFila} onEditar={editarKit} onNovo={() => setArea("personalizar")} onAbrirLote={n => { setLoteAberto(n); setArea("montagem"); }} bloqueado={Boolean(trabalho)} />}
    {/* Continua montada durante a geração, para trocar de área sem cancelar o PDF. */}
    {(area === "montagem" || trabalho) && <div hidden={area !== "montagem"}><MontagemImpressao recursos={recursos} lotes={lotes} loteAberto={loteAberto} setLoteAberto={setLoteAberto} onEditar={editarKit} onProduzidos={produzidos} trabalho={trabalho} setTrabalho={setTrabalho} problemaFaca={recursos.errosFaca.length > 0}
      onDevolver={l => mudarFila(f => [...f, ...l.kits.map(k => ({ ...copiar(k), id: novoId(), selecionado: true }))])} escala={prefs.escala} setEscala={v => mudarPrefs(() => ({ escala: v }))} /></div>}

  </div>;
}
