// "Recriar com IA": manda a arte para a função imagem-ia (Supabase), que chama a OpenAI com a
// chave guardada no servidor. Aqui só fica o código de acesso, salvo neste navegador.
const CODE_KEY = 'ss_ia_codigo';
// Manda o arquivo original; só reduz se passar do limite da OpenAI (16,7 milhões de pixels) ou do envio (~10 MB).
const MAX_PIXELS = 16_000_000, MAX_BYTES = 10 * 1024 * 1024;

export const DEFAULT_PROMPT =
  'Redesenhe esta arte em alta resolução, com traços limpos e cores fiéis, mantendo exatamente o mesmo desenho, ' +
  'proporções e textos (sem trocar nenhuma letra). Estilo adesivo, fundo transparente.';

export function getAccessCode(): string {
  try { return localStorage.getItem(CODE_KEY) || ''; } catch { return ''; }
}
export function saveAccessCode(code: string) {
  try { localStorage.setItem(CODE_KEY, code.trim()); } catch { /* sem storage */ }
}

function endpoint(): string {
  const env = import.meta.env as Record<string, string | undefined>;
  const base = env.VITE_SUPABASE_URL?.trim();
  if (!base) throw new Error('Supabase não configurado neste site (VITE_SUPABASE_URL).');
  return `${base.replace(/\/$/, '')}/functions/v1/imagem-ia`;
}

async function shrink(dataUrl: string): Promise<string> {
  const img = await new Promise<HTMLImageElement>((res, rej) => { const el = new Image(); el.onload = () => res(el); el.onerror = rej; el.src = dataUrl; });
  const px = img.naturalWidth * img.naturalHeight, bytes = dataUrl.length * 0.75;
  if (/^data:image\/(png|jpeg|webp);base64,/.test(dataUrl) && px <= MAX_PIXELS && bytes <= MAX_BYTES) return dataUrl;
  const k = Math.min(1, Math.sqrt(MAX_PIXELS / px), Math.sqrt(MAX_BYTES / bytes) * 0.9);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

export interface RecreateResult { image: string; transparent: boolean }

export async function recreateWithAI(
  dataUrl: string,
  opts: { prompt: string; quality: 'low' | 'medium' | 'high'; transparent: boolean; code: string },
): Promise<RecreateResult> {
  if (!opts.code.trim()) throw new Error('Preencha o código de acesso da IA.');
  const image = await shrink(dataUrl);
  let res: Response;
  try {
    res = await fetch(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sticker-access-code': opts.code.trim() },
      body: JSON.stringify({ image, prompt: opts.prompt, quality: opts.quality, transparent: opts.transparent }),
      signal: AbortSignal.timeout(190000),
    });
  } catch (e) {
    if ((e as Error)?.name === 'TimeoutError') throw new Error('A IA demorou demais. Tente de novo (qualidade menor é mais rápida).');
    throw new Error('Não consegui falar com o serviço de IA. Confira a internet e se a função imagem-ia foi publicada.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) throw new Error('Código de acesso da IA incorreto.');
    if (res.status === 404) throw new Error('A função imagem-ia ainda não foi publicada no Supabase.');
    throw new Error(body?.error || `Erro ${res.status} no serviço de IA.`);
  }
  if (typeof body?.image !== 'string') throw new Error('O serviço de IA não devolveu a imagem.');
  return { image: body.image, transparent: body.transparent !== false };
}
