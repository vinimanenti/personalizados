import { useEffect, useState } from "react";
import { carregarFonte, familiaCss } from "../../lib/etiquetas-render.mjs";
import { CAMPOS } from "../../lib/etiquetas-layout.mjs";
import { Cor, Faixa, Marcar, Segmentos } from "./comum";

function AmostraFonte({ fonte, texto, ativo, onClick }) {
  const [pronta, setPronta] = useState(false);
  useEffect(() => { let vivo = true; carregarFonte(fonte).then(() => vivo && setPronta(true), () => {}); return () => { vivo = false; }; }, [fonte.familia, fonte.peso]); // eslint-disable-line react-hooks/exhaustive-deps
  return <button type="button" className={`ee-fonte${ativo ? " ativo" : ""}`} aria-pressed={ativo} onClick={onClick}><span style={pronta ? familiaCss(fonte) : { opacity: 0.3 }}>{texto}</span><small>{fonte.familia}</small></button>;
}

export function SeletorFontes({ fontes, valor, recomendada, texto, onChange }) {
  const [aberto, setAberto] = useState(false);
  const atual = fontes.find(f => f.familia === valor.familia);
  const ordem = [...fontes].sort((a, b) => (b.familia === recomendada) - (a.familia === recomendada));
  return <div className="ee-fontes">
    <button type="button" className="ee-btn largo" aria-expanded={aberto} onClick={() => setAberto(a => !a)}>Fonte: <b>{valor.familia}</b>{valor.familia === recomendada ? " (recomendada)" : ""} {aberto ? "▴" : "▾"}</button>
    {aberto && <div className="ee-fontes-lista">{ordem.map(f => <AmostraFonte key={f.familia} fonte={{ familia: f.familia, peso: f.recomendado }} texto={texto || "Ana Júlia"} ativo={f.familia === valor.familia} onClick={() => onChange({ familia: f.familia, peso: f.recomendado })} />)}</div>}
    {atual?.pesos.length > 1 && <label className="ee-campo-linha">Peso<select value={valor.peso} onChange={e => onChange({ familia: valor.familia, peso: Number(e.target.value) })}>{atual.pesos.map(p => <option key={p.peso} value={p.peso}>{p.peso}{p.peso === atual.recomendado ? " (recomendado)" : ""}</option>)}</select></label>}
  </div>;
}

// `unico` = um tamanho só está em edição: libera medidas em mm, que não fazem sentido para os três juntos.
export function ControlesTexto({ parte, estilo, onMudar, fontes, recomendada, texto, unico, tamanhoAtual, posicao }) {
  const m = (campo, chave = campo) => v => onMudar({ [campo]: v }, chave);
  return <div className="ee-controles">
    <SeletorFontes fontes={fontes} valor={estilo.fonte} recomendada={parte === "nome" ? recomendada : "Nunito"} texto={texto} onChange={m("fonte")} />
    {parte === "nome" && <Marcar rotulo="Ajustar o tamanho automaticamente" valor={estilo.auto} onChange={auto => onMudar(auto || !tamanhoAtual ? { auto } : { auto, tamanho: tamanhoAtual }, "auto")} />}
    {unico && (parte === "info" || !estilo.auto) && <Faixa rotulo="Tamanho" unidade="mm" min={0.8} max={parte === "nome" ? 20 : 8} valor={estilo.tamanho} onChange={m("tamanho")} />}
    <div className="ee-linha"><Cor rotulo="Letra" valor={estilo.cor} onChange={m("cor")} />
      <Marcar rotulo="Contorno" valor={estilo.contorno} onChange={m("contorno")} />{estilo.contorno && <Cor rotulo="" valor={estilo.contornoCor} onChange={m("contornoCor")} />}
      <Marcar rotulo="Sombra" valor={estilo.sombra} onChange={m("sombra")} />{estilo.sombra && <Cor rotulo="" valor={estilo.sombraCor} onChange={m("sombraCor")} />}</div>
    {estilo.contorno && <Faixa rotulo="Contorno" unidade="mm" min={0.05} max={1.5} passo={0.05} valor={estilo.contornoMm} onChange={m("contornoMm")} />}
    <Segmentos rotulo="Alinhamento" opcoes={[["esquerda", "Esquerda"], ["centro", "Centro"], ["direita", "Direita"]]} valor={estilo.alinhamento} onChange={m("alinhamento")} />
    <Faixa rotulo="Entre letras" unidade="%" min={-10} max={40} passo={1} casas={0} valor={estilo.espLetras * 100} onChange={v => onMudar({ espLetras: v / 100 }, "espLetras")} />
    <Faixa rotulo="Entre linhas" unidade="×" min={0} max={6} valor={estilo.espLinhas} onChange={m("espLinhas")} />
    {posicao}
  </div>;
}

export function ControlesPainel({ p, onMudar, unico, layout, posicao }) {
  const m = campo => v => onMudar({ [campo]: v }, campo);
  const rect = p.rect || (layout?.painel && { x: layout.painel.x, y: layout.painel.y, w: layout.painel.w, h: layout.painel.h });
  const medida = campo => v => onMudar({ rect: { ...rect, [campo]: v } }, `painel-${campo}`);
  return <div className="ee-controles">
    <Marcar rotulo="Usar área de contraste" valor={p.ativo} onChange={m("ativo")} />
    {p.ativo && <>
      <div className="ee-linha"><Cor rotulo="Cor" valor={p.cor} onChange={m("cor")} /><Marcar rotulo="Contorno" valor={p.contorno} onChange={m("contorno")} />{p.contorno && <Cor rotulo="" valor={p.contornoCor} onChange={m("contornoCor")} />}</div>
      <Faixa rotulo="Opacidade" unidade="%" min={0} max={100} passo={1} casas={0} valor={p.opacidade * 100} onChange={v => onMudar({ opacidade: v / 100 }, "painel-opacidade")} />
      {p.contorno && <Faixa rotulo="Contorno" unidade="mm" min={0.05} max={2} passo={0.05} valor={p.contornoMm} onChange={m("contornoMm")} />}
      <Faixa rotulo="Cantos" unidade="mm" min={0} max={12} valor={p.raio} onChange={m("raio")} />
      {unico && rect && <><Faixa rotulo="Largura" unidade="mm" min={3} max={60} valor={rect.w} onChange={medida("w")} /><Faixa rotulo="Altura" unidade="mm" min={2} max={40} valor={rect.h} onChange={medida("h")} />{posicao}</>}
      {p.rect && <button type="button" className="ee-btn" onClick={() => onMudar({ rect: null }, "painel-auto")}>Voltar a acompanhar o texto</button>}
    </>}
    <button type="button" className="ee-btn" onClick={() => onMudar({ ativo: false }, "so-contorno", true)}>Usar só contorno branco nas letras</button>
  </div>;
}

export const ControlesCampos = ({ campos, onMudar }) => <div className="ee-controles"><p className="ee-dica">O nome aparece sempre. Campo vazio não ocupa espaço.</p>
  {CAMPOS.map(([id, rotulo]) => <Marcar key={id} rotulo={rotulo} valor={campos[id]} onChange={v => onMudar({ [id]: v }, `campo-${id}`)} />)}</div>;
