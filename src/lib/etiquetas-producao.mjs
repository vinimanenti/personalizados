// Junta fila, desenho e PDF para produzir os lotes, e monta o relatório de separação.
import { chaveArte, compor } from "./etiquetas-render.mjs";
import { cabecalhoKit } from "./etiquetas-cabecalho.mjs";
import { gerarPdfLote } from "./etiquetas-pdf.mjs";
import { TAMANHOS, nomePlano } from "./etiquetas-layout.mjs";
import { linhasRelatorio, nomeArquivo, numeroLote, relatorioCsv } from "./etiquetas-fila.mjs";

// lote: { numero, criadoEm, kits }. Qualquer problema grave interrompe: nunca sai arquivo com etiqueta errada.
export async function produzirLote({ catalogo, mapa, faca }, lote, { escala, tecnico = false, progresso, sinal }) {
  const quantos = lote.kits.filter(Boolean).length;
  const nome = nomeArquivo(lote.numero, quantos, lote.criadoEm, tecnico ? "_CONFERENCIA-COM-FACA" : "");
  const { blob, etiquetas } = await gerarPdfLote({
    kits: lote.kits, mapa, faca, escala, tecnico, cabecalho: cabecalhoKit, progresso, sinal, titulo: nome,
    chave: (kit, id) => chaveArte(kit.config, kit.dados, id),
    compor: async (kit, id, px) => {
      const quem = `Lote ${numeroLote(lote.numero)}, ${nomePlano(kit.dados) || "kit sem nome"}, etiqueta ${TAMANHOS[id].nome.toLowerCase()}`;
      const r = await compor(catalogo, kit.config, kit.dados, id, px, sinal).catch(e => { throw e.name === "AbortError" ? e : new Error(`${quem}: ${e.message}`); });
      const grave = r.layout.avisos.find(a => a.grave);
      if (grave) throw new Error(`${quem}: ${grave.texto}`);
      return r;
    },
  });
  return { blob, etiquetas, nome: `${nome}.pdf` };
}

export async function relatorioPdf(lotes) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const colunas = [["posicao", "Kit", 12], ["aluno", "Aluno", 62], ["tema", "Tema", 40], ["codigo", "Pedido", 42], ["loja", "Loja", 32], ["sku", "SKU", 40], ["quantidade", "Kits", 12], ["obs", "Observações", 33]];
  lotes.forEach((lote, i) => {
    if (i) doc.addPage();
    const linhas = linhasRelatorio(lote);
    doc.setFont("helvetica", "bold").setFontSize(16).text(`Etiquetas escolares: lote ${numeroLote(lote.numero)}`, 12, 16);
    doc.setFont("helvetica", "normal").setFontSize(10).text(`${new Date(lote.criadoEm).toLocaleString("pt-BR")} · ${linhas.length} kits · ${linhas.length * 200} etiquetas · Kit 1 é a coluna da esquerda da folha`, 12, 23);
    let y = 32;
    const linha = (valores, negrito) => {
      doc.setFont("helvetica", negrito ? "bold" : "normal").setFontSize(10);
      const blocos = valores.map((v, c) => doc.splitTextToSize(String(v), colunas[c][2] - 2)), alto = Math.max(...blocos.map(b => b.length)) * 4.6 + 4;
      if (y + alto > 200) { doc.addPage(); y = 16; }
      let x = 12;
      blocos.forEach((b, c) => { doc.text(b, x + 1, y + 5); x += colunas[c][2]; });
      doc.setDrawColor(190).line(12, y + alto, x, y + alto);
      y += alto;
    };
    linha(colunas.map(c => c[1]), true);
    linhas.forEach(l => linha(colunas.map(c => l[c[0]])));
  });
  return doc.output("blob");
}

export async function juntarZip(arquivos) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const { nome, blob } of arquivos) zip.file(nome, blob);
  return zip.generateAsync({ type: "blob", compression: "STORE" }); // os PDFs já estão comprimidos
}
export const csvBlob = lotes => new Blob([relatorioCsv(lotes)], { type: "text/csv;charset=utf-8" });
