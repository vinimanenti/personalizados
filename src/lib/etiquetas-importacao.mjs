import { readCsv } from "../../shared/lapis.mjs";
import { semAcento, opcoesPersonagens } from "./etiquetas-catalogo.mjs";
import { DADOS_VAZIOS, nomePlano } from "./etiquetas-layout.mjs";
import { criarKits } from "./etiquetas-fila.mjs";

export const skuTema = tema => tema.sku || "KIT-ESCOLAR-" + tema.id.toUpperCase();
export const varianteTema = tema => tema.variantes.find(v => v.id === tema.variantePadrao) || tema.variantes[0];
export const modeloCsv = "\uFEFFID;Nome Completo;Série;Turma;Escola;Telefone;Texto adicional;SKU\r\n";
export const listaSku = temas => "\uFEFFTema;SKU\r\n" + temas.map(t => '"' + t.nome.replaceAll('"','""') + '";' + skuTema(t)).join("\r\n") + "\r\n";

export function decodificarCsv(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

const campos = new Map(Object.entries({
  id:"codigo", pedido:"codigo", codigodopedido:"codigo", iddopedido:"codigo",
  nome:"nome", nomecompleto:"nome", serie:"serie", turma:"turma", escola:"escola",
  telefone:"telefone", textoadicional:"extra", sku:"sku", loja:"loja", obs:"obs", observacoes:"obs",
  maisprodutosnopedido:"mais", maisprodutonopedido:"mais",
}));
const normalizar = valor => semAcento(valor).replace(/[\s_-]/gu, "");
export function lerPedidosCsv(texto, temas, lojaPadrao = "") {
  const numeros = [];
  const [titulos, ...linhas] = readCsv(texto, numeros);
  if (!titulos || !linhas.length) throw new Error("CSV sem pedidos. Use uma linha por kit.");
  const chaves = titulos.map(t => campos.get(normalizar(t)));
  if (!chaves.includes("nome") || !chaves.includes("sku")) throw new Error("O CSV precisa das colunas Nome Completo e SKU.");
  const conhecidos = chaves.filter(Boolean);
  if (new Set(conhecidos).size !== conhecidos.length) throw new Error("Há colunas repetidas no cabeçalho.");
  const porSku = new Map(temas.map(t => [skuTema(t), t]));
  if (porSku.size !== temas.length) throw new Error("O catálogo contém SKUs repetidos.");
  const erros = [], pedidos = [];
  linhas.forEach((cols, i) => {
    const linha = numeros[i + 1];
    const erro = motivo => erros.push("Linha " + linha + " — " + motivo);
    if (cols.length !== chaves.length) return erro("a quantidade de colunas difere do cabeçalho.");
    const row = {};
    chaves.forEach((chave, j) => { if (chave) row[chave] = cols[j].trim().replace(/^'(?=[+@=-])/u, ""); });
    const tema = porSku.get(row.sku.toUpperCase());
    if (!tema) return erro(row.sku ? "SKU desconhecido: " + row.sku : "SKU ausente.");
    const dados = { ...DADOS_VAZIOS };
    for (const campo of ["nome","serie","turma","escola","telefone","extra"]) {
      dados[campo] = row[campo] || "";
      if (dados[campo].length > 120) return erro("campo " + campo + " com mais de 120 caracteres.");
    }
    if (!nomePlano(dados)) return erro("nome ausente.");
    if (row.codigo && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/u.test(row.codigo)) return erro("ID de pedido inválido.");
    const pedido = { codigo: row.codigo || "", loja: row.loja || lojaPadrao, obs: row.obs || "", sku: skuTema(tema),
      maisProdutos: /^(sim|s|yes|y|x|1|true|verdadeiro)$/iu.test(row.mais || "") };
    pedidos.push({ linha, tema, pedido, dados });
  });
  if (erros.length) throw new Error(erros.slice(0, 8).join("\n") + (erros.length > 8 ? "\nMais " + (erros.length - 8) + " erros." : ""));
  return pedidos;
}

export function dadosKit(tema, variante, pedido, dados, config) {
  const c = config.tamanhos["60x40"];
  const p = opcoesPersonagens(variante).find(o => o.id === c.personagem.id);
  return {
    pedido: { codigo: pedido.codigo.trim(), loja: pedido.loja, obs: pedido.obs.trim(), sku: skuTema(tema), maisProdutos: !!pedido.maisProdutos },
    dados, config,
    descricao: { tema: tema.nome, personagem: c.personagem.visivel ? p?.nome || "—" : "Oculto",
      fundo: c.fundo.tipo === "imagem" ? "Fundo " + c.fundo.id : c.fundo.tipo === "branco" ? "Branco" : "Cor " + c.fundo.cor },
  };
}

// Só se grava a fila depois de validar e montar todos os pedidos.
export async function montarCsv(pedidos, configurar, validar, progresso = () => {}) {
  const configs = new Map(), kits = [];
  for (const { linha, tema, dados, pedido } of pedidos) {
    const variante = varianteTema(tema);
    try {
      if (!configs.has(tema.id)) configs.set(tema.id, await configurar(variante.id));
      const config = configs.get(tema.id);
      await validar(config, dados);
      kits.push(...criarKits(dadosKit(tema, variante, pedido, dados, config)));
      await progresso(kits.length, pedidos.length);
    } catch (e) { throw new Error("Linha " + linha + " — " + pedido.sku + " — " + e.message); }
  }
  return kits;
}
