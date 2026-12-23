import { useEffect, useMemo, useRef, useState } from "react";
import PreviewFaca from "./PreviewFaca";
import HistoricoLotes from "./HistoricoLotes";
import { BotaoConfirmar, Segmentos, baixar } from "./comum";
import { urlRecurso } from "../../lib/etiquetas-catalogo.mjs";
import { KITS_POR_LOTE } from "../../lib/etiquetas-faca.mjs";
import { BORDA_MM, copiar, nomePlano } from "../../lib/etiquetas-layout.mjs";
import { dataArquivo, novoId, numeroLote } from "../../lib/etiquetas-fila.mjs";
import { apagarLote, listarLotes, salvarLote } from "../../lib/etiquetas-storage.mjs";
import { csvBlob, juntarZip, produzirLote, relatorioPdf } from "../../lib/etiquetas-producao.mjs";

const preencher = kits => Array.from({ length: KITS_POR_LOTE }, (_, i) => kits[i] || null);

export default function MontagemImpressao({ recursos, lotes, loteAberto, setLoteAberto, onEditar, onProduzidos, onDevolver, escala, setEscala, trabalho, setTrabalho, problemaFaca }) {
  const { catalogo, mapa, faca } = recursos;
  const [aba, setAba] = useState("atuais"), [historico, setHistorico] = useState([]), [antigo, setAntigo] = useState(null), [kitSel, setKitSel] = useState(null);
  const [erro, setErro] = useState(""), [aviso, setAviso] = useState("");
  const cancelar = useRef(null);
  const recarregar = () => listarLotes().then(setHistorico).catch(() => setErro("Não foi possível abrir o histórico de lotes neste navegador."));
  useEffect(() => { recarregar(); return () => cancelar.current?.abort(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const atual = aba === "atuais" ? lotes.find(l => l.numero === loteAberto) || lotes[0] : historico.find(l => l.id === antigo) || historico[0];
  const kits = useMemo(() => preencher(atual?.kits || []), [atual]);
  const ocupado = Boolean(trabalho), completos = lotes.filter(l => l.completo);

  const trabalhar = async (texto, fn) => {
    if (ocupado) return;
    const controle = new AbortController(); cancelar.current = controle;
    setErro(""); setAviso(""); setTrabalho({ texto, feito: 0, total: 1 });
    try { await fn(controle.signal); }
    catch (e) { if (e.name === "AbortError") setAviso("Geração cancelada. Nada foi retirado da fila."); else setErro(e.message || "Não foi possível gerar o arquivo."); }
    finally { cancelar.current = null; setTrabalho(null); }
  };
  const progresso = (texto, i, n) => (feito, total) => setTrabalho({ texto, feito: i * total + feito, total: n * total });

  // Primeiro todos os PDFs; só depois o histórico e a saída da fila.
  const produzir = lista => trabalhar("Preparando…", async sinal => {
    const agora = Date.now(), prontos = [];
    for (let i = 0; i < lista.length; i++) {
      const lote = { id: novoId(), numero: lista[i].numero, criadoEm: agora, kits: copiar(lista[i].kits), reimpressoes: 0 };
      const arquivo = await produzirLote(recursos, lote, { escala, sinal, progresso: progresso(`Gerando o lote ${numeroLote(lote.numero)}`, i, lista.length) });
      prontos.push({ lote, arquivo });
    }
    const feitos = prontos.map(p => p.lote);
    const entrega = prontos.length === 1 ? { blob: prontos[0].arquivo.blob, nome: prontos[0].arquivo.nome }
      : { blob: await juntarZip([...prontos.map(p => p.arquivo), { nome: "RELATORIO.pdf", blob: await relatorioPdf(feitos) }, { nome: "RELATORIO.csv", blob: csvBlob(feitos) }]), nome: `ESCOLARES_${dataArquivo()}_${prontos.length}-LOTES.zip` };
    for (const l of feitos) await salvarLote(l);
    onProduzidos(feitos);
    baixar(entrega.blob, entrega.nome);
    await recarregar();
    setAviso(`${entrega.nome} gerado (${(entrega.blob.size / 1048576).toFixed(1).replace(".", ",")} MB). ${feitos.length === 1 ? "O lote foi" : "Os lotes foram"} para o histórico, de onde dá para reimprimir.`);
  });
  const conferencia = () => trabalhar("Gerando a conferência", async sinal => {
    const a = await produzirLote(recursos, { ...atual, criadoEm: atual.criadoEm || Date.now(), kits }, { escala: 12, tecnico: true, sinal, progresso: progresso("Gerando a conferência", 0, 1) });
    baixar(a.blob, a.nome); setAviso(`${a.nome} gerado só para conferência: ele mostra a faca e não deve ser impresso na produção.`);
  });
  const reimprimir = lote => trabalhar(`Reimprimindo o lote ${numeroLote(lote.numero)}`, async sinal => {
    const a = await produzirLote(recursos, lote, { escala, sinal, progresso: progresso(`Gerando o lote ${numeroLote(lote.numero)}`, 0, 1) });
    baixar(a.blob, a.nome); await salvarLote({ ...lote, reimpressoes: (lote.reimpressoes || 0) + 1 }); await recarregar(); setAviso(`${a.nome} gerado de novo, com a personalização da época.`);
  });
  const relatorio = async lista => {
    try { const comData = lista.map(l => ({ ...l, criadoEm: l.criadoEm || Date.now() })), base = `ESCOLARES_${dataArquivo(new Date(comData[0].criadoEm))}_LOTE-${numeroLote(comData[0].numero)}_RELATORIO`; baixar(await relatorioPdf(comData), `${base}.pdf`); baixar(csvBlob(comData), `${base}.csv`); }
    catch (e) { setErro(`Relatório: ${e.message}`); }
  };

  return <div className="ee-montagem">
    <aside className="ee-cartao">
      <Segmentos rotulo="Lotes" opcoes={[["atuais", `Na fila (${lotes.length})`], ["historico", `Histórico (${historico.length})`]]} valor={aba} onChange={v => { setAba(v); setKitSel(null); }} />
      {aba === "atuais" ? <div className="ee-rolagem">{lotes.map(l => <div key={l.numero} className={`ee-item-lote${l === atual ? " ativo" : ""}`}>
        <button type="button" className="ee-item-topo" onClick={() => { setLoteAberto(l.numero); setKitSel(null); }}><b>Lote {numeroLote(l.numero)}</b><span>{l.kits.length}/6 kits · {l.etiquetas.toLocaleString("pt-BR")} etiquetas</span></button>
        <div className="ee-vagas">{preencher(l.kits).map((k, i) => <span key={k?.id || i} className={k ? "" : "livre"} title={k ? nomePlano(k.dados) : "Livre"}>{k ? nomePlano(k.dados).split(" ")[0] : "Livre"}</span>)}</div>
        <small className={l.completo ? "bom" : "ee-dica"}>{l.completo ? "Pronto para impressão" : `Aguardando ${l.livres} ${l.livres === 1 ? "kit" : "kits"}`}</small>
      </div>)}{!lotes.length && <p className="ee-vazio">Nenhum kit selecionado na fila.</p>}</div>
        : <HistoricoLotes lotes={historico} selecionado={atual?.id} onSelecionar={id => { setAntigo(id); setKitSel(null); }} bloqueado={ocupado} onReimprimir={reimprimir} onRelatorio={relatorio} onDevolver={l => { onDevolver(l); setAviso(`Uma cópia dos ${l.kits.length} kits do lote ${numeroLote(l.numero)} voltou para o fim da fila.`); }} onApagar={l => apagarLote(l.id).then(recarregar, () => setErro("Não foi possível apagar o lote."))} />}
      <div className="ee-acoes-pdf">
        <small className="ee-dica">Cada etiqueta tem uma borda interna de {BORDA_MM.toLocaleString("pt-BR")} mm sem tinta. Imprima em escala de 100%.</small>
        <label className="ee-campo-linha">Resolução<select value={escala} disabled={ocupado} onChange={e => setEscala(Number(e.target.value))}><option value={24}>610 DPI (textos mais nítidos)</option><option value={12}>305 DPI (arquivo menor)</option></select></label>
        {aba === "atuais" && <>
          {atual && !atual.completo ? <BotaoConfirmar className="ee-btn largo" disabled={ocupado || problemaFaca} confirmar={`Confirmar: gerar com ${atual.livres} ${atual.livres === 1 ? "coluna vazia" : "colunas vazias"}`} onClick={() => produzir([atual])}>Gerar mesmo incompleto</BotaoConfirmar>
            : <button type="button" className="ee-btn forte largo" disabled={!atual || ocupado || problemaFaca} onClick={() => produzir([atual])}>Gerar PDF do lote {atual ? numeroLote(atual.numero) : ""}</button>}
          <button type="button" className="ee-btn largo" disabled={ocupado || problemaFaca || !completos.length} onClick={() => produzir(completos)}>Gerar todos os completos ({completos.length}){completos.length > 1 ? " em ZIP" : ""}</button>
          <button type="button" className="ee-btn largo" disabled={!atual || ocupado} onClick={() => relatorio([atual])}>Relatório de separação</button></>}
        <button type="button" className="ee-btn largo" disabled={!atual || ocupado || problemaFaca} onClick={conferencia}>PDF de conferência com a faca</button>
        <a className="ee-btn largo" href={urlRecurso("faca/faca.svg")} download="faca.svg">Baixar a faca original (SVG)</a>
      </div>
    </aside>
    <div className="ee-montagem-centro">
      {trabalho && <div className="ee-progresso" role="status"><span>{trabalho.texto}</span><progress max={trabalho.total} value={trabalho.feito} /><button type="button" className="ee-btn" onClick={() => cancelar.current?.abort()}>Cancelar</button></div>}
      {erro && <p className="ee-erro" role="alert">{erro}</p>}{aviso && <p className="ee-aviso" role="status">{aviso}</p>}
      <PreviewFaca catalogo={catalogo} mapa={mapa} faca={faca} kits={kits} kitSelecionado={kitSel} onSelecionarKit={setKitSel} onEditarKit={aba === "atuais" && !ocupado ? onEditar : null} />
    </div>
  </div>;
}
