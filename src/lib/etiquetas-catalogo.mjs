// Catálogo das Etiquetas Escolares. Nenhum tema fica no código: tudo vem de
// public/etiquetas-escolares/catalogo.json, e tema novo no catálogo aparece sozinho na tela.
const RAIZ = import.meta.env?.BASE_URL || "/";
const codificar = caminho => caminho.split("/").map(encodeURIComponent).join("/");
export const urlRecurso = caminho => `${RAIZ}etiquetas-escolares/${codificar(caminho)}`;
export const urlFontePublica = arquivo => `${RAIZ}fonts/${codificar(arquivo)}`;

export const TAMANHO_IDS = ["60x40", "45x30", "30x11"];
export const CATEGORIAS = [["todos", "Todos"], ["meninas", "Meninas"], ["meninos", "Meninos"], ["unissex", "Unissex"]];
export const NOME_CATEGORIA = { meninas: "Meninas", meninos: "Meninos", unissex: "Unissex" };

export const semAcento = texto => String(texto || "").normalize("NFD").replace(/[\u0300-\u036f]/gu, "").toLowerCase().trim();

export function filtrarTemas(temas, { busca = "", categoria = "todos", favoritos = null } = {}) {
  const palavras = semAcento(busca).split(/\s+/u).filter(Boolean);
  return temas.filter(tema => {
    if (favoritos && !favoritos.includes(tema.id)) return false;
    if (categoria !== "todos" && !tema.variantes.some(v => v.categoria === categoria)) return false;
    const alvo = `${semAcento(tema.sku)} ${semAcento(tema.nome)} ${semAcento(tema.id)}`;
    return palavras.every(p => alvo.includes(p));
  });
}

export function acharVariante(catalogo, varianteId) {
  for (const tema of catalogo.temas) {
    const variante = tema.variantes.find(v => v.id === varianteId);
    if (variante) return { tema, variante };
  }
  return null;
}

// Personagem recomendado: `personagemPadrao`; em catálogo antigo, a imagem única `personagem`.
export function opcoesPersonagens(variante) {
  if (variante.opcoesPersonagens?.length) return variante.opcoesPersonagens;
  return variante.personagem ? [{ id: "padrao", nome: "Personagem", arquivo: variante.personagem, miniatura: variante.personagem }] : [];
}
export function idPersonagemPadrao(variante) {
  const opcoes = opcoesPersonagens(variante);
  return (opcoes.find(o => o.id === variante.personagemPadrao) || opcoes[0])?.id ?? null;
}
export function arquivoPersonagem(variante, id) {
  const opcao = opcoesPersonagens(variante).find(o => o.id === id);
  if (opcao) return opcao.arquivo;
  if (id === "padrao" && variante.personagem) return variante.personagem; // pedidos antigos
  throw new Error(`Personagem "${id}" não está mais no catálogo.`);
}

export function opcoesFundos(variante) {
  if (variante.opcoesFundos?.length) return variante.opcoesFundos;
  return variante.fundos ? [{ id: "01", fundos: variante.fundos }] : [];
}
export function idFundoPadrao(variante) {
  const opcoes = opcoesFundos(variante);
  return (opcoes.find(o => o.id === variante.fundoPadrao) || opcoes[0])?.id ?? null;
}
export function arquivoFundo(variante, id, tamanho) {
  const arquivo = opcoesFundos(variante).find(o => o.id === id)?.fundos?.[tamanho];
  if (!arquivo) throw new Error(`Fundo "${id}" (${tamanho}) não está mais no catálogo.`);
  return arquivo;
}

/* ─── Fontes ─── */
// Famílias = as que o catálogo recomenda; pesos extras = o que houver em public/fonts/google-fonts.css.
export function lerFacesCss(css) {
  return [...String(css).matchAll(/@font-face\s*\{([^}]*)\}/gu)].map(([, corpo]) => {
    const campo = nome => new RegExp(`${nome}\\s*:\\s*([^;]+)`, "u").exec(corpo)?.[1].trim() || "";
    const pesos = campo("font-weight").split(/\s+/u).map(Number);
    return { familia: campo("font-family").replace(/['"]/gu, ""), arquivo: /url\(['"]?(?:\.\/)?([^'")]+)/u.exec(corpo)?.[1] || "",
      italico: campo("font-style") === "italic", de: pesos[0] || 400, ate: pesos[1] || pesos[0] || 400 };
  }).filter(f => f.familia && f.arquivo && !f.italico);
}

export function listarFontes(catalogo, css = "") {
  const familias = new Map();
  const usos = new Map();
  for (const tema of catalogo.temas) for (const v of tema.variantes) {
    if (!v.fonte?.familia) continue;
    const { familia, peso = 400, arquivo } = v.fonte;
    if (!familias.has(familia)) familias.set(familia, { familia, recomendado: peso, pesos: new Map() });
    // Arquivo do tema já vem no peso certo (instância estática).
    if (!familias.get(familia).pesos.has(peso)) familias.get(familia).pesos.set(peso, { peso, url: urlRecurso(arquivo), variavel: null });
    const uso = usos.get(familia) || {}; uso[v.categoria] = (uso[v.categoria] || 0) + 1; usos.set(familia, uso);
  }
  for (const face of lerFacesCss(css)) {
    const f = familias.get(face.familia);
    if (!f) continue;
    for (let peso = Math.ceil(face.de / 100) * 100; peso <= Math.min(900, face.ate); peso += 100) {
      if (!f.pesos.has(peso)) f.pesos.set(peso, { peso, url: urlFontePublica(face.arquivo), variavel: face.ate > face.de ? [face.de, face.ate] : null });
    }
  }
  return [...familias.values()].map(f => ({ ...f, pesos: [...f.pesos.values()].sort((a, b) => a.peso - b.peso), usos: usos.get(f.familia) }))
    .sort((a, b) => a.familia.localeCompare(b.familia, "pt-BR"));
}

const obter = async (url, tipo) => {
  const r = await fetch(url);
  // O servidor devolve a página inicial (HTML) quando o arquivo não existe.
  if (!r.ok || /text\/html/u.test(r.headers.get("content-type") || "")) throw new Error(`Arquivo não encontrado: ${decodeURIComponent(url)}`);
  return r[tipo]();
};

let recursos = null;
// Só textos (catálogo, faca, mapa e lista de fontes); imagens e fontes vêm sob demanda.
export function carregarRecursos() {
  recursos ||= Promise.all([
    obter(urlRecurso("catalogo.json"), "json"), obter(urlRecurso("faca/mapa.json"), "json"), obter(urlRecurso("faca/faca.svg"), "text"),
    obter(urlFontePublica("google-fonts.css"), "text").catch(() => ""),
  ]).then(([catalogo, mapa, facaSvg, css]) => ({ catalogo, mapa, facaSvg, fontes: listarFontes(catalogo, css) }))
    .catch(erro => { recursos = null; throw erro; });
  return recursos;
}
