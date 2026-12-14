// Recria imagens com a OpenAI para a aba Montar Adesivos (mesmo handler testado em tests/imagem-ia.test.mjs).
// Segredos: OPENAI_API_KEY (obrigatório), OPENAI_IMAGE_MODEL (opcional, padrão gpt-image-2.6-flare),
// OPENAI_IMAGE_SIZE (opcional, padrão 1024x1024),
// e os já usados pela extração: STICKER_AI_ACCESS_CODE e STICKER_ALLOWED_ORIGINS.
import { createImagemIaHandler } from '../../../server/imagem-ia.mjs';

Deno.serve(createImagemIaHandler({ env: (name: string) => Deno.env.get(name) }));
