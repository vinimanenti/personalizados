import { useMemo, useState } from "react";
import { CATEGORIAS, filtrarTemas, idPersonagemPadrao, opcoesPersonagens, urlRecurso } from "../../lib/etiquetas-catalogo.mjs";
import { skuTema, varianteTema } from "../../lib/etiquetas-importacao.mjs";
import { Icone, Segmentos } from "./comum";

const capa = variante => { const o = opcoesPersonagens(variante), p = o.find(x => x.id === idPersonagemPadrao(variante)); return p && urlRecurso(p.miniatura || p.arquivo); };

export default function SeletorTemas({ temas, varianteId, favoritos, recentes, onSelecionar, onFavorito }) {
  const [busca, setBusca] = useState(""), [categoria, setCategoria] = useState("todos"), [lista, setLista] = useState("todos");
  const visiveis = useMemo(() => {
    const filtrados = filtrarTemas(temas, { busca, categoria, favoritos: lista === "favoritos" ? favoritos : null });
    return lista === "recentes" ? recentes.map(id => filtrados.find(t => t.id === id)).filter(Boolean) : filtrados;
  }, [temas, busca, categoria, lista, favoritos, recentes]);
  const atual = temas.find(t => t.variantes.some(v => v.id === varianteId));
  const escolher = tema => onSelecionar(varianteTema(tema).id);

  return <div className="ee-painel-corpo">
    <label className="ee-busca"><Icone n="busca" /><input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder={`Buscar entre ${temas.length} temas`} aria-label="Buscar tema" /></label>
    <Segmentos rotulo="Categoria" opcoes={CATEGORIAS} valor={categoria} onChange={setCategoria} />
    <Segmentos rotulo="Lista" opcoes={[["todos", "Todos os temas"], ["favoritos", `Favoritos (${favoritos.length})`], ["recentes", "Recentes"]]} valor={lista} onChange={setLista} />

    <div className="ee-rolagem"><div className="ee-grade temas">
      {visiveis.map(tema => {
        const v = varianteTema(tema), fav = favoritos.includes(tema.id);
        return <div key={tema.id} className={`ee-opcao${tema === atual ? " ativo" : ""}`}>
          <button type="button" className="ee-opcao-area" aria-pressed={tema === atual} onClick={() => escolher(tema)} title={skuTema(tema)}>
            <img src={capa(v)} alt="" loading="lazy" decoding="async" /><b>{tema.nome}</b><small>{skuTema(tema)}</small>
          </button>
          <button type="button" className={`ee-fav${fav ? " ativo" : ""}`} aria-pressed={fav} title={fav ? "Tirar dos favoritos" : "Favoritar"} aria-label={`${fav ? "Tirar dos favoritos" : "Favoritar"} ${tema.nome}`} onClick={() => onFavorito(tema.id)}><Icone n="estrela" s={14} cheio={fav} /></button>
        </div>;
      })}
    </div>
    {!visiveis.length && <p className="ee-vazio">{lista === "favoritos" && !favoritos.length ? "Clique na estrela de um tema para guardá-lo aqui." : lista === "recentes" && !recentes.length ? "Os temas que você usar aparecem aqui." : "Nenhum tema encontrado."}</p>}</div>
  </div>;
}
