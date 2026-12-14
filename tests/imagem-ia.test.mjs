import test from 'node:test';
import assert from 'node:assert/strict';
import { createImagemIaHandler, validateImageRequest } from '../server/imagem-ia.mjs';

const ORIGIN = 'https://vinimanenti.github.io';
const env = { STICKER_ALLOWED_ORIGINS: ORIGIN, STICKER_AI_ACCESS_CODE: 'codigo', OPENAI_API_KEY: 'sk-teste' };
const png = 'data:image/png;base64,' + Buffer.alloc(300, 7).toString('base64');
const req = (body, headers = {}) => new Request('https://x.supabase.co/functions/v1/imagem-ia', {
  method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-sticker-access-code': 'codigo', ...headers }, body: JSON.stringify(body),
});
const ok = b64 => new Response(JSON.stringify({ data: [{ b64_json: b64 }] }), { status: 200 });

test('recusa origem e código errados sem chamar a OpenAI', async () => {
  let calls = 0;
  const h = createImagemIaHandler({ env, fetchImpl: async () => { calls++; return ok('x'); } });
  assert.equal((await h(req({ image: png, prompt: 'a' }, { origin: 'https://outro.site' }))).status, 403);
  assert.equal((await h(req({ image: png, prompt: 'a' }, { 'x-sticker-access-code': 'errado' }))).status, 401);
  assert.equal(calls, 0);
});

test('envia a imagem para /images/edits com fundo transparente e devolve PNG', async () => {
  let sent;
  const h = createImagemIaHandler({ env, fetchImpl: async (url, init) => { sent = { url, init }; return ok('QUJD'); } });
  const res = await h(req({ image: png, prompt: 'Redesenhe', quality: 'high' }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.image, 'data:image/png;base64,QUJD');
  assert.equal(body.transparent, true);
  assert.equal(sent.url, 'https://api.openai.com/v1/images/edits');
  assert.equal(sent.init.headers.Authorization, 'Bearer sk-teste');
  const f = sent.init.body;
  assert.equal(f.get('model'), 'gpt-image-2.6-flare');
  assert.equal(f.get('size'), '1024x1024');
  assert.equal(f.get('n'), '1');
  assert.equal(f.get('output_format'), 'png');
  assert.ok(f.get('image[]') instanceof Blob);
  assert.equal(f.get('background'), 'transparent');
  assert.equal(f.get('quality'), 'high');
  assert.equal(f.get('prompt'), 'Redesenhe');
  assert.equal(f.get('input_fidelity'), null); // gpt-image-2.x não aceita input_fidelity
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
});

test('modelo sem fundo transparente: tenta de novo sem e avisa', async () => {
  const forms = [];
  const h = createImagemIaHandler({ env: { ...env, OPENAI_IMAGE_MODEL: 'gpt-image-2' }, fetchImpl: async (_u, init) => {
    forms.push(init.body);
    return forms.length === 1
      ? new Response(JSON.stringify({ error: { message: 'Transparent background is not supported for this model.' } }), { status: 400 })
      : ok('QUJD');
  } });
  const body = await (await h(req({ image: png, prompt: 'x' }))).json();
  assert.equal(forms.length, 2);
  assert.equal(forms[1].get('background'), null);
  assert.equal(forms[0].get('input_fidelity'), null); // gpt-image-2 não aceita input_fidelity
  assert.equal(body.transparent, false);
});

test('erros da OpenAI viram mensagens claras', async () => {
  const h = createImagemIaHandler({ env, fetchImpl: async () => new Response('{}', { status: 429 }) });
  const res = await h(req({ image: png, prompt: 'x' }));
  assert.equal(res.status, 429);
  assert.match((await res.json()).error, /créditos/);
  const semChave = createImagemIaHandler({ env: { ...env, OPENAI_API_KEY: '' } });
  assert.equal((await semChave(req({ image: png, prompt: 'x' }))).status, 503);
});

test('valida imagem e texto', () => {
  assert.throws(() => validateImageRequest({ image: 'data:image/gif;base64,AAAA', prompt: 'x' }));
  assert.throws(() => validateImageRequest({ image: png, prompt: '  ' }));
  assert.equal(validateImageRequest({ image: png, prompt: 'x', quality: 'ultra' }).quality, 'medium');
});
