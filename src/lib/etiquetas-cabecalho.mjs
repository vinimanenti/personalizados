// Faixa de separação da aba Lápis, reduzida para os 180 mm livres acima do kit.
import { barcodeText, code128Bars } from "../../shared/barcode.mjs";
import { QR_ESCOLAR, qrRetangulos } from "../../shared/qr-escolar.mjs";

const raiz = import.meta.env?.BASE_URL || "/";
const W = 180, H = 13, px = 24;
const qr = qrRetangulos();
let recursos;

export function faixaKit(mapa, indice) {
  const primeira = mapa.kits[indice].cartelas[0];
  const topo = mapa.limitesHorizontaisMm[0], livre = primeira.yMm[0] - topo;
  const largura = primeira.xMm.at(-1) - primeira.xMm[0];
  if (livre < H || Math.abs(largura - W) > 0.01) throw new Error("Faca incompatível com o cabeçalho de Lápis.");
  return { x: primeira.xMm[0], y: topo + (livre - H) / 2, largura, altura: H };
}

async function carregar() {
  const arte = await fetch(raiz + "templates/cabecalho-lapis-fundo.png");
  if (!arte.ok) throw new Error("Falha ao carregar o cabeçalho de Lápis.");
  const [fundo, ...fontes] = await Promise.all([createImageBitmap(await arte.blob()),
    ...["montserrat-regular", "montserrat-black", "arial"].map(nome =>
      new FontFace("EE-" + nome, 'url("' + raiz + 'fonts/' + nome + '.ttf")').load())]);
  fontes.forEach(f => document.fonts.add(f));
  return fundo;
}

export function dadosCabecalho(kit) {
  const codigo = (kit.pedido.codigo || "").trim();
  const barras = code128Bars(barcodeText(codigo));
  if (codigo && !barras) throw new Error("Código do pedido inválido para o código de barras.");
  const parte = /_(\d+)-(\d+)$/u.exec(codigo);
  return { codigo, barras, mais: kit.pedido.maisProdutos, selo: parte ? parte[1] + " de " + parte[2] : "" };
}

// A prévia e o PDF usam os mesmos pixels. Módulos inteiros evitam borrões nos leitores.
export async function cabecalhoKit(kit) {
  const { codigo, barras, mais, selo } = dadosCabecalho(kit);
  recursos ||= carregar().catch(e => { recursos = null; throw e; });
  const fundo = await recursos;
  const canvas = document.createElement("canvas");
  canvas.width = W * px; canvas.height = H * px;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const s = 165 / 256.963, altura = 13.335 * s, top = (H - altura) / 2;
  // Recortes fixos do arquivo oficial, sem o antigo campo de data.
  for (const [a,b] of [[0,11],[58,60.3],[224,256.963]]) {
    ctx.drawImage(fundo, fundo.width*a/256.963, 0, fundo.width*(b-a)/256.963, fundo.height,
      a*s*px, top*px, (b-a)*s*px, altura*px);
  }
  const tinta = "#231f20";
  const texto = (str, x, y, tam, max, familia="montserrat-regular", cor=tinta, alinhar="center") => {
    ctx.font = (tam*px) + "px EE-" + familia;
    ctx.fillStyle = cor; ctx.textAlign = alinhar;
    ctx.fillText(str, x*px, y*px, max*px);
  };
  texto("Adesivo", 21, 5.6, 3.5, 26);
  texto("Escolar", 21, 9.3, 3.5, 26);
  if (mais) {
    ctx.fillStyle = "#ffdf00"; ctx.fillRect(39*px, 3*px, 18*px, 7*px);
    texto("Atenção!",48,5.9,2,16,"montserrat-black");
    texto("Mais produto no pedido",48,8.4,1.6,16,"montserrat-black");
  }
  if (selo) {
    ctx.fillStyle = "#d71725"; ctx.fillRect(58*px,3*px,10*px,7*px);
    texto(selo,63,7.3,2.5,9,"montserrat-black","#fff");
  }
  if (barras) {
    const left = selo ? 68 : mais ? 57 : 40, right = 110;
    const modulo = Math.min(9, Math.floor((right-left)*px / barras.width));
    if (modulo < 3) throw new Error("ID muito longo para o código de barras do kit.");
    const x0 = Math.round(((left+right)*px - barras.width*modulo)/2);
    ctx.fillStyle = "#000";
    for (const b of barras.bars) ctx.fillRect(x0 + b.x*modulo, 2*px, b.w*modulo, 9*px);
    texto(codigo,110,7.6,3.25,33,"arial",tinta,"left");
  }
  const m = Math.floor(canvas.height/(QR_ESCOLAR.length+8)), lado = m*QR_ESCOLAR.length;
  const x = Math.round(172.5*px - lado/2), y = Math.round((canvas.height-lado)/2);
  ctx.fillStyle = tinta;
  for (const r of qr) ctx.fillRect(x+r.x*m,y+r.y*m,r.w*m,m);
  return canvas;
}
