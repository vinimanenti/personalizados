// PDF de produção das etiquetas escolares: uma página no tamanho exato da faca.
// Escrito direto (sem jsPDF) por dois motivos: as coordenadas vão em milímetros com 5 casas,
// iguais às do mapa.json, e cada arte entra uma vez só no arquivo e é repetida por referência.
import { KITS_POR_LOTE, MAGENTA, posicoesDoKit } from "./etiquetas-faca.mjs";
import { faixaKit } from "./etiquetas-cabecalho.mjs";
import { TAMANHOS } from "./etiquetas-layout.mjs";

const PT = 72 / 25.4;
const n5 = v => { const t = v.toFixed(5).replace(/\.?0+$/u, ""); return t === "-0" ? "0" : t; };
const texto = s => new TextEncoder().encode(s);
const comprimir = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());

// RGBA → RGB com o filtro "Sub" do PNG (sem perda; só comprime melhor).
export function rgbFiltrado(rgba, w, h) {
  const saida = new Uint8Array(h * (w * 3 + 1));
  let o = 0;
  for (let y = 0; y < h; y++) {
    saida[o++] = 1;
    let r = 0, g = 0, b = 0, i = y * w * 4;
    for (let x = 0; x < w; x++, i += 4) {
      saida[o++] = rgba[i] - r; saida[o++] = rgba[i + 1] - g; saida[o++] = rgba[i + 2] - b;
      r = rgba[i]; g = rgba[i + 1]; b = rgba[i + 2];
    }
  }
  return saida;
}

const circulo = ({ cx, cy, raio: r }) => {
  const k = r * 0.5522847498;
  return `${n5(cx + r)} ${n5(cy)} m ${n5(cx + r)} ${n5(cy + k)} ${n5(cx + k)} ${n5(cy + r)} ${n5(cx)} ${n5(cy + r)} c ${n5(cx - k)} ${n5(cy + r)} ${n5(cx - r)} ${n5(cy + k)} ${n5(cx - r)} ${n5(cy)} c ` +
    `${n5(cx - r)} ${n5(cy - k)} ${n5(cx - k)} ${n5(cy - r)} ${n5(cx)} ${n5(cy - r)} c ${n5(cx + k)} ${n5(cy - r)} ${n5(cx + r)} ${n5(cy - k)} ${n5(cx + r)} ${n5(cy)} c f`;
};
const corRgb = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255].map(v => n5(v / 255)).join(" "); };

// Separação vetorial reconhecida pelo RIP. Magenta puro é a cor de exibição.
const recursosCorte = "/ColorSpace << /CS_CutContour [/Separation /CutContour /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>] >> " +
  "/ExtGState << /GS_Corte << /Type /ExtGState /OP true /OPM 1 >> >>";
const traco = l => `${n5(l.espessura)} w ${l.pontos.map(([x, y], i) => `${n5(x)} ${n5(y)} ${i ? "l" : "m"}`).join(" ")} ${l.fechado ? "s" : "S"}`;

// imagens: [{ w, h, dados }] já comprimidas; usos: [{ imagem, x, y, largura, altura }] em mm (origem no topo).
export async function montarPdf({ larguraMm, alturaMm, imagens, usos, registros, linhas = [], cortes = [], titulo = "" }) {
  const conteudo = [`q ${PT.toFixed(12)} 0 0 ${(-PT).toFixed(12)} 0 ${(alturaMm * PT).toFixed(8)} cm`];
  for (const u of usos) conteudo.push(`q ${n5(u.largura)} 0 0 ${n5(-u.altura)} ${n5(u.x)} ${n5(u.y + u.altura)} cm /A${u.imagem} Do Q`);
  conteudo.push("0 g", ...registros.map(circulo));
  for (const l of linhas) conteudo.push(`${corRgb(l.cor)} RG ${traco(l)}`);
  if (cortes.length) conteudo.push("q /GS_Corte gs /CS_CutContour CS 1 SCN", ...cortes.map(traco), "Q");
  conteudo.push("Q");
  const fluxo = await comprimir(texto(conteudo.join("\n")));

  const partes = [], posicoes = [];
  let tamanho = 0;
  const por = dado => { const b = typeof dado === "string" ? texto(dado) : dado; partes.push(b); tamanho += b.length; };
  const objeto = (dic, dados) => {
    posicoes.push(tamanho);
    por(`${posicoes.length} 0 obj\n`);
    if (dados) { por(`<< ${dic} /Length ${dados.length} >>\nstream\n`); por(dados); por("\nendstream\nendobj\n"); } else por(`${dic}\nendobj\n`);
  };
  por("%PDF-1.4\n"); por(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const caixa = `[0 0 ${(larguraMm * PT).toFixed(6)} ${(alturaMm * PT).toFixed(6)}]`;
  // Impressão sem ajuste de escala nos leitores que respeitam a preferência.
  objeto("<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>");
  objeto("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  objeto(`<< /Type /Page /Parent 2 0 R /MediaBox ${caixa} /TrimBox ${caixa} /Contents 4 0 R /Resources << ${cortes.length ? recursosCorte : ""} /XObject << ${imagens.map((_, i) => `/A${i} ${i + 6} 0 R`).join(" ")} >> >> >>`);
  objeto("/Filter /FlateDecode", fluxo);
  const utf16 = `<FEFF${[...`${titulo}`].flatMap(c => [...Array(c.length)].map((_, i) => c.charCodeAt(i).toString(16).padStart(4, "0"))).join("")}>`;
  objeto(`<< /Title ${utf16} /Producer (Sticker Studio) >>`);
  for (const im of imagens) objeto(`/Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${im.w} >>`, im.dados);
  const xref = tamanho;
  por(`xref\n0 ${posicoes.length + 1}\n0000000000 65535 f \n${posicoes.map(p => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${posicoes.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(partes, { type: "application/pdf" });
}

// kits: até seis { config, dados } na ordem das colunas; null = posição vazia.
// `compor(kit, tamanhoId, escala)` devolve { canvas, layout }.
export async function gerarPdfLote({ kits, mapa, faca, compor, cabecalho, chave, escala = 24, tecnico = false, titulo = "", progresso = () => {}, sinal }) {
  if (kits.length > KITS_POR_LOTE) throw new Error("Um arquivo tem no máximo seis kits.");
  // Cada traçado original entra uma vez, mesmo quando separa várias etiquetas.
  const cortes = tecnico ? [] : faca.linhas.filter(l => l.cor === MAGENTA);
  if (!tecnico && !cortes.length) throw new Error("A faca não contém linhas magenta para o CutContour.");
  const imagens = [], indices = new Map(), usos = [];
  const total = kits.filter(Boolean).length * 3;
  let feitas = 0;
  progresso(0, total);
  for (let i = 0; i < kits.length; i++) {
    const kit = kits[i];
    if (!kit) continue;
    const artes = {};
    for (const id of Object.keys(TAMANHOS)) {
      sinal?.throwIfAborted();
      const k = chave(kit, id);
      if (!indices.has(k)) {
        const { canvas } = await compor(kit, id, escala);
        const { width: w, height: h } = canvas;
        const dados = await comprimir(rgbFiltrado(canvas.getContext("2d").getImageData(0, 0, w, h).data, w, h));
        canvas.width = canvas.height = 0; // devolve a memória do canvas
        indices.set(k, imagens.push({ w, h, dados }) - 1);
      }
      artes[id] = indices.get(k);
      progresso(++feitas, total);
      await new Promise(r => setTimeout(r)); // deixa a tela respirar
    }
    for (const p of posicoesDoKit(mapa, i + 1)) usos.push({ imagem: artes[p.chave], x: p.x, y: p.y, largura: p.largura, altura: p.altura });
  }
  const esperado = kits.filter(Boolean).length * 200;
  if (usos.length !== esperado) throw new Error(`Montagem com ${usos.length} etiquetas; o esperado era ${esperado}.`);
  const artes = imagens.length;
  if (cabecalho) {
    for (const [i, kit] of kits.entries()) {
      if (!kit) continue;
      sinal?.throwIfAborted();
      const canvas = await cabecalho(kit);
      const { width: w, height: h } = canvas;
      const dados = await comprimir(rgbFiltrado(canvas.getContext("2d").getImageData(0, 0, w, h).data, w, h));
      canvas.width = canvas.height = 0;
      usos.push({ imagem: imagens.push({ w, h, dados }) - 1, ...faixaKit(mapa, i) });
    }
  }
  const blob = await montarPdf({ larguraMm: mapa.pagina.larguraMm, alturaMm: mapa.pagina.alturaMm, imagens, usos, registros: mapa.registros, linhas: tecnico ? faca.linhas : [], cortes, titulo });
  return { blob, etiquetas: esperado, artes };
}
