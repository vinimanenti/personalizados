// Função "imagem-ia" (Supabase Edge Function): recria uma imagem com a API de imagens da OpenAI
// para a aba Montar Adesivos. A chave da OpenAI fica só no servidor (segredo OPENAI_API_KEY).
// Proteção igual à da extração dos lápis: Origin na lista STICKER_ALLOWED_ORIGINS e o código
// STICKER_AI_ACCESS_CODE no cabeçalho x-sticker-access-code.

export const DEFAULT_IMAGE_MODEL = 'gpt-image-2.6-flare';
export const DEFAULT_IMAGE_SIZE = '1024x1024';
const SIZE_PATTERN = /^(auto|\d{3,4}x\d{3,4})$/u;
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // imagem já decodificada
const MAX_REQUEST_BYTES = 17 * 1024 * 1024; // JSON com a imagem em base64
const MODEL_PATTERN = /^[a-z0-9][a-z0-9._-]{1,63}$/u;
const QUALITIES = new Set(['low', 'medium', 'high']);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function equalCode(actual, expected) {
  const a = new TextEncoder().encode(actual || '');
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}

async function readBounded(body, limit) {
  if (!body) return '';
  const reader = body.getReader(), decoder = new TextDecoder();
  let text = '', bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) { await reader.cancel(); throw new HttpError(413, 'Imagem grande demais.'); }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally { reader.releaseLock(); }
}

// Valida o pedido do navegador: { image: "data:image/png;base64,...", prompt, quality, transparent }.
export function validateImageRequest(body) {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Pedido inválido.');
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(typeof body.image === 'string' ? body.image : '');
  if (!m) throw new HttpError(400, 'Envie a imagem em PNG, JPG ou WebP.');
  const bytes = Math.floor(m[2].length * 3 / 4);
  if (bytes < 100 || bytes > MAX_IMAGE_BYTES) throw new HttpError(413, 'Imagem grande demais (máx. 12 MB).');
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt || prompt.length > 4000) throw new HttpError(400, 'Escreva o que a IA deve fazer (até 4.000 caracteres).');
  const quality = QUALITIES.has(body.quality) ? body.quality : 'medium';
  return { type: m[1], base64: m[2], prompt, quality, transparent: body.transparent !== false };
}

export function createImagemIaHandler({ env = {}, fetchImpl = globalThis.fetch, timeoutMs = 170000 } = {}) {
  const get = name => typeof env === 'function' ? env(name) : env[name];
  return async function handler(request) {
    const origin = request.headers.get('origin');
    const cors = { 'Vary': 'Origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    const reply = (status, data) => new Response(data === null ? null : JSON.stringify(data), {
      status, headers: { ...cors, ...(data === null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }) },
    });
    try {
      const allowed = String(get('STICKER_ALLOWED_ORIGINS') || '').split(',').map(v => v.trim()).filter(Boolean);
      if (!allowed.length) throw new HttpError(503, 'Serviço de imagem não configurado.');
      if (!origin || !allowed.includes(origin)) throw new HttpError(403, 'Origem não autorizada.');
      cors['Access-Control-Allow-Origin'] = origin;
      if (request.method === 'OPTIONS') {
        cors['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
        cors['Access-Control-Allow-Headers'] = 'content-type, x-sticker-access-code, apikey, authorization';
        cors['Access-Control-Max-Age'] = '600';
        return reply(204, null);
      }
      if (request.method !== 'POST') throw new HttpError(405, 'Método não permitido.');
      const accessCode = get('STICKER_AI_ACCESS_CODE');
      if (typeof accessCode !== 'string' || !accessCode.trim()) throw new HttpError(503, 'Serviço de imagem não configurado.');
      const supplied = request.headers.get('x-sticker-access-code');
      if (!supplied || supplied.length > 256 || !equalCode(supplied, accessCode)) throw new HttpError(401, 'Código de acesso inválido.');
      const key = get('OPENAI_API_KEY'), model = get('OPENAI_IMAGE_MODEL') || DEFAULT_IMAGE_MODEL, size = get('OPENAI_IMAGE_SIZE') || DEFAULT_IMAGE_SIZE;
      if (typeof key !== 'string' || !key.trim() || !MODEL_PATTERN.test(model) || !SIZE_PATTERN.test(size)) throw new HttpError(503, 'Chave da OpenAI não configurada no servidor.');
      const declared = request.headers.get('content-length');
      if (declared !== null && Number(declared) > MAX_REQUEST_BYTES) throw new HttpError(413, 'Imagem grande demais.');
      let body;
      try { body = JSON.parse(await readBounded(request.body, MAX_REQUEST_BYTES)); }
      catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'JSON inválido.'); }
      const req = validateImageRequest(body);

      const bin = Uint8Array.from(atob(req.base64), c => c.charCodeAt(0));
      const send = async transparent => {
        const form = new FormData();
        form.append('model', model);
        form.append('image[]', new Blob([bin], { type: `image/${req.type}` }), `arte.${req.type === 'jpeg' ? 'jpg' : req.type}`);
        form.append('prompt', req.prompt);
        form.append('quality', req.quality);
        form.append('size', size);
        form.append('output_format', 'png');
        form.append('n', '1');
        if (transparent) form.append('background', 'transparent');
        if (model.startsWith('gpt-image-1')) form.append('input_fidelity', 'high'); // segura os detalhes da arte original
        const res = await fetchImpl('https://api.openai.com/v1/images/edits', {
          method: 'POST', headers: { Authorization: `Bearer ${key.trim()}` }, body: form, signal: AbortSignal.timeout(timeoutMs),
        });
        const data = await res.json().catch(() => null);
        return { res, data };
      };
      let transparent = req.transparent, { res, data } = await send(transparent);
      // Modelos que não fazem fundo transparente: tenta de novo sem, e o navegador avisa para remover o fundo.
      if (!res.ok && transparent && res.status === 400 && /background|transparen/iu.test(data?.error?.message || '')) {
        transparent = false;
        ({ res, data } = await send(false));
      }
      if (!res.ok) {
        const msg = String(data?.error?.message || '').slice(0, 300);
        if (res.status === 401) throw new HttpError(502, 'A OpenAI recusou a chave. Confira o segredo OPENAI_API_KEY.');
        if (res.status === 429) throw new HttpError(429, 'Limite ou créditos da OpenAI esgotados. Confira o saldo em platform.openai.com.');
        if (res.status === 400) throw new HttpError(400, `A OpenAI não aceitou o pedido${msg ? `: ${msg}` : '.'}`);
        throw new HttpError(502, 'A OpenAI não respondeu direito. Tente de novo.');
      }
      const b64 = data?.data?.[0]?.b64_json;
      if (typeof b64 !== 'string' || !b64) throw new HttpError(502, 'A OpenAI não devolveu a imagem.');
      return reply(200, { image: `data:image/png;base64,${b64}`, transparent, model, usage: data.usage || null });
    } catch (e) {
      if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return reply(504, { error: 'A OpenAI demorou demais. Tente de novo (qualidade menor é mais rápida).' });
      if (e instanceof HttpError) return reply(e.status, { error: e.message });
      return reply(500, { error: 'Erro inesperado no serviço de imagem.' });
    }
  };
}
