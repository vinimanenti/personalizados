// "Limpar sem IA": tira o fundo de cor sólida, sem chamar API.
// - Sempre: o fundo ligado à borda da imagem.
// - Opcional (inner): o fundo preso dentro das letras (miolo do "a", "e", "o"…), só as áreas pequenas
//   (até innerMaxFrac da imagem), para não apagar partes grandes da arte da mesma cor do fundo.
// - Bordas: tira o "halo" da cor do fundo nos contornos (as letras ficam sem a franja branca),
//   desmisturando a cor do fundo dos pixels de borda, só numa faixa estreita em volta do que saiu.
// data: RGBA (Uint8ClampedArray de ImageData), alterado no lugar.
export function cleanPixels(data, width, height, tolerance = 30, opts = {}) {
  const { inner = false, innerMaxFrac = 0.02, band = 2, bg: bgOverride = null } = typeof opts === 'object' ? opts : {};
  const n = width * height;
  // Cor do fundo: média dos cantos opacos. Cantos todos transparentes = só apara as bordas.
  const corners = [0, width - 1, (height - 1) * width, n - 1];
  const opaque = corners.filter(i => data[i * 4 + 3] >= 200);
  // bgOverride: cor do fundo já conhecida (ex.: depois da IA do navegador, os cantos já estão transparentes)
  const bg = bgOverride ? bgOverride : opaque.length ? [0, 1, 2].map(c => Math.round(opaque.reduce((s, i) => s + data[i * 4 + c], 0) / opaque.length)) : null;
  const dist = p => {
    if (!bg) return Infinity;
    const dr = data[p] - bg[0], dg = data[p + 1] - bg[1], db = data[p + 2] - bg[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };
  const isBg = i => data[i * 4 + 3] < 15 || dist(i * 4) <= tolerance;
  const seen = new Uint8Array(n), queue = new Int32Array(n);
  const flood = (starts, mark) => {
    let head = 0, tail = 0;
    for (const s of starts) if (!seen[s] && isBg(s)) { seen[s] = mark; queue[tail++] = s; }
    while (head < tail) {
      const i = queue[head++], x = i % width;
      const nb = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i >= width ? i - width : -1, i < n - width ? i + width : -1];
      for (const j of nb) if (j >= 0 && !seen[j] && isBg(j)) { seen[j] = mark; queue[tail++] = j; }
    }
    return tail; // tamanho da região
  };
  const border = [];
  for (let x = 0; x < width; x++) border.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) border.push(y * width, y * width + width - 1);
  flood(border, 1);

  // Fundo preso dentro das letras: regiões pequenas da cor do fundo, fechadas pela arte.
  let holes = 0;
  if (inner && bg) {
    const maxArea = Math.max(1, Math.floor(n * innerMaxFrac));
    for (let i = 0; i < n; i++) {
      if (seen[i] || !isBg(i)) continue;
      const area = flood([i], 3);
      // marca 3 = candidata; vira fundo (1) se for pequena, senão volta a ser arte (2)
      const keep = area > maxArea;
      for (let k = 0; k < area; k++) seen[queue[k]] = keep ? 2 : 1;
      if (!keep) holes++;
    }
  }

  let removed = 0;
  for (let i = 0; i < n; i++) if (seen[i] === 1 && data[i * 4 + 3] !== 0) { data[i * 4 + 3] = 0; removed++; }

  // Faixa de borda (até `band` px do que saiu): desmistura a cor do fundo dos contornos.
  if (bg && removed) {
    const d = new Int16Array(n).fill(-1);
    let head = 0, tail = 0;
    for (let i = 0; i < n; i++) if (seen[i] === 1) { d[i] = 0; queue[tail++] = i; }
    while (head < tail) {
      const i = queue[head++], x = i % width;
      if (d[i] >= band) continue;
      const nb = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i >= width ? i - width : -1, i < n - width ? i + width : -1];
      for (const j of nb) if (j >= 0 && d[j] < 0) { d[j] = d[i] + 1; queue[tail++] = j; }
    }
    // Para cada pixel da faixa: a "tinta" é o pixel mais longe da cor do fundo na vizinhança 5×5;
    // o pixel vira essa tinta com transparência proporcional à mistura com o fundo (sem franja).
    const R = band;
    const src = data.slice();
    for (let i = 0; i < n; i++) {
      if (d[i] < 1) continue; // 0 = já removido; -1 = longe da borda
      const x = i % width, y = (i - x) / width, p = i * 4;
      let best = -1, bestD = -1;
      for (let yy = Math.max(0, y - R); yy <= Math.min(height - 1, y + R); yy++)
        for (let xx = Math.max(0, x - R); xx <= Math.min(width - 1, x + R); xx++) {
          const j = yy * width + xx;
          if (seen[j] === 1 || src[j * 4 + 3] < 200) continue;
          const dr = src[j * 4] - bg[0], dg = src[j * 4 + 1] - bg[1], db = src[j * 4 + 2] - bg[2], dd = dr * dr + dg * dg + db * db;
          if (dd > bestD) { bestD = dd; best = j; }
        }
      if (best < 0 || bestD < (tolerance * 2) ** 2) continue;
      const v = [0, 1, 2].map(c => src[best * 4 + c] - bg[c]);
      const u = [0, 1, 2].map(c => src[p + c] - bg[c]);
      const a = Math.max(0, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / bestD));
      if (a >= 0.98) continue;
      for (let c = 0; c < 3; c++) data[p + c] = src[best * 4 + c];
      data[p + 3] = Math.round(src[p + 3] * a);
    }
  }
  return { removed, background: bg, holes };
}

// Caixa das partes visíveis (alpha > 10) para aparar as bordas transparentes. null = imagem vazia.
export function opaqueBounds(data, width, height) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 10) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

// Modo "IA do navegador": junta o recorte da IA (bom para pelo/neve brancos encostando no fundo e para
// tirar sombra) com a limpeza pela cor (boa para letras e textos, que a IA às vezes apaga).
// Fica o que a IA manteve OU o que a limpeza pela cor manteve e é bem diferente do fundo
// (distância > strong) — assim textos e detalhes coloridos voltam, e sombra clara não.
// orig: RGBA original; byColor: resultado de cleanPixels no original; byAI: recorte da IA. Devolve RGBA novo.
// firm: deixa firme o que a IA marcou só pela metade (pelo/neve branco em fundo branco sai meio transparente).
export function mergeMasks(orig, byColor, byAI, bg, strong = 60, width = 0, height = 0, halo = 1, firm = true) {
  const n = orig.length / 4, out = new Uint8ClampedArray(orig.length);
  const far = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4, dr = orig[p] - bg[0], dg = orig[p + 1] - bg[1], db = orig[p + 2] - bg[2];
    far[i] = dr * dr + dg * dg + db * db > strong * strong && byColor[p + 3] > 0 ? 1 : 0;
  }
  // Perto (até `halo` px) do que a cor manteve: a IA costuma deixar uma franja clara aí; vale a cor.
  const near = new Uint8Array(n);
  if (width && height) {
    for (let i = 0; i < n; i++) if (far[i]) {
      const x = i % width, y = (i - x) / width;
      for (let yy = Math.max(0, y - halo); yy <= Math.min(height - 1, y + halo); yy++)
        for (let xx = Math.max(0, x - halo); xx <= Math.min(width - 1, x + halo); xx++) near[yy * width + xx] = 1;
    }
  }
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    // Contraste forte: vale a limpeza pela cor (sem franja)… a não ser que o vizinho que a cor tirou
    // tenha ficado na IA (ex.: borda do gorro encostada no pelo branco): aí a borda fica inteira.
    let useColor = far[i] || near[i];
    if (far[i] && byColor[p + 3] < byAI[p + 3] && width) {
      const x = i % width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (j >= 0 && j < n && byColor[j * 4 + 3] === 0 && byAI[j * 4 + 3] > 128) { useColor = false; break; }
      }
    }
    const src = useColor ? byColor : byAI;
    let a = src[p + 3];
    if (!useColor && firm) a = Math.round(255 * Math.min(1, Math.max(0, (a - 40) / 100)));
    out[p] = src[p]; out[p + 1] = src[p + 1]; out[p + 2] = src[p + 2]; out[p + 3] = a;
  }
  return out;
}
