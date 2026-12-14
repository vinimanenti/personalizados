// "Limpar sem IA": tira o fundo de cor sólida que encosta na borda da imagem, sem chamar API.
// Só some o que está ligado à borda e tem a cor do fundo (ou já é transparente); letras, cores e
// detalhes de dentro da arte ficam, mesmo se forem da mesma cor do fundo.
// data: RGBA (Uint8ClampedArray de ImageData), alterado no lugar. Devolve { removed, background }.
export function cleanPixels(data, width, height, tolerance = 30) {
  const n = width * height;
  // Cor do fundo: média dos cantos opacos. Cantos todos transparentes = só apara as bordas.
  const corners = [0, width - 1, (height - 1) * width, n - 1];
  const opaque = corners.filter(i => data[i * 4 + 3] >= 200);
  let bg = null;
  if (opaque.length) {
    bg = [0, 1, 2].map(c => Math.round(opaque.reduce((s, i) => s + data[i * 4 + c], 0) / opaque.length));
  }
  const dist = p => {
    if (!bg) return Infinity;
    const dr = data[p] - bg[0], dg = data[p + 1] - bg[1], db = data[p + 2] - bg[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };
  const isBg = i => data[i * 4 + 3] < 15 || dist(i * 4) <= tolerance;
  const seen = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const push = i => { if (!seen[i] && isBg(i)) { seen[i] = 1; queue[tail++] = i; } };
  for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { push(y * width); push(y * width + width - 1); }
  while (head < tail) {
    const i = queue[head++], x = i % width;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (i >= width) push(i - width);
    if (i < n - width) push(i + width);
  }
  let removed = 0;
  for (let i = 0; i < n; i++) if (seen[i] && data[i * 4 + 3] !== 0) { data[i * 4 + 3] = 0; removed++; }
  // Borda suave: pixel da arte encostado no fundo removido e com cor quase de fundo fica semitransparente.
  if (bg) {
    const soft = tolerance * 1.8;
    for (let i = 0; i < n; i++) {
      if (seen[i]) continue;
      const x = i % width;
      const touches = (x > 0 && seen[i - 1]) || (x < width - 1 && seen[i + 1]) || (i >= width && seen[i - width]) || (i < n - width && seen[i + width]);
      if (!touches) continue;
      const d = dist(i * 4);
      if (d < soft) data[i * 4 + 3] = Math.round(data[i * 4 + 3] * Math.max(0, (d - tolerance) / (soft - tolerance)));
    }
  }
  return { removed, background: bg };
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
