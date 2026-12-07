// Código de barras Code 128 do pedido, para bipar a cartela e abrir/imprimir a etiqueta
// de envio. Browser/Node; sem DOM. As medidas saem em módulos (largura da barra mais fina).

// Larguras barra/espaço de cada símbolo (0–105) e o Stop (106).
const PATTERNS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 ' +
  '122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 ' +
  '321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 ' +
  '211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 ' +
  '213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 ' +
  '121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 ' +
  '241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 ' +
  '412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 ' +
  '211214 211232 2331112'
).split(' ');
const START_B = 104, START_C = 105, CODE_B = 100, CODE_C = 99, STOP = 106;
export const QUIET = 10; // zona livre de cada lado, em módulos

// Texto que vai no código: só o número do pedido, sem o sufixo de cartela (" · 1/2 · material")
// nem o sufixo de nome/kit ("_1", "_2" do CSV de nomes, "-1" dos pedidos do site) ("ABC123 · 1/2 · DTF UV" → "ABC123").
export const barcodeText = pedido => String(pedido || '').split('·')[0].trim().replace(/[_-]\d{1,3}$/, '');

// Símbolos Code 128 (com start, checksum e stop). Usa o conjunto C (2 dígitos por símbolo) nos
// trechos de 4+ dígitos e o B no resto. null quando o texto tem caractere fora do ASCII 32–126.
export function code128Symbols(text) {
  const s = String(text ?? '');
  if (!s || s.length > 80 || !/^[\x20-\x7e]+$/.test(s)) return null;
  const digitsAt = i => { let n = 0; while (i + n < s.length && s[i + n] >= '0' && s[i + n] <= '9') n++; return n; };
  const out = [];
  let set = null, i = 0;
  while (i < s.length) {
    const run = digitsAt(i);
    // Trecho bom para o C: 4+ dígitos (ou o texto todo com 2+ dígitos, em número par).
    const useC = run >= 4 || (i === 0 && run === s.length && run >= 2 && run % 2 === 0);
    if (useC) {
      let n = run - (run % 2);
      if (set !== 'C') { out.push(set ? CODE_C : START_C); set = 'C'; }
      for (let k = 0; k < n; k += 2) out.push(Number(s.slice(i + k, i + k + 2)));
      i += n;
    } else {
      if (set !== 'B') { out.push(set ? CODE_B : START_B); set = 'B'; }
      out.push(s.charCodeAt(i) - 32);
      i++;
    }
  }
  const check = out.reduce((sum, v, k) => sum + v * (k || 1), 0) % 103;
  return [...out, check, STOP];
}

// Barras em módulos: { width, bars: [{ x, w }] }, já com a zona livre dos dois lados.
export function code128Bars(text) {
  const symbols = code128Symbols(text);
  if (!symbols) return null;
  const bars = [];
  let x = QUIET;
  for (const sym of symbols) {
    [...PATTERNS[sym]].forEach((c, k) => {
      const w = Number(c);
      if (k % 2 === 0) bars.push({ x, w });
      x += w;
    });
  }
  return { width: x + QUIET, bars };
}
