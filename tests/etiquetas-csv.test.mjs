import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lerPedidosCsv, modeloCsv, montarCsv, skuTema, varianteTema, decodificarCsv } from "../src/lib/etiquetas-importacao.mjs";
import { dadosCabecalho, faixaKit } from "../src/lib/etiquetas-cabecalho.mjs";
import { configPadrao } from "../src/lib/etiquetas-layout.mjs";
import { montarLotes, relatorioCsv } from "../src/lib/etiquetas-fila.mjs";
import { code128Bars } from "../shared/barcode.mjs";

const json = nome => JSON.parse(readFileSync(new URL("../public/etiquetas-escolares/" + nome, import.meta.url), "utf8"));
const { temas } = json("catalogo.json");
const mapa = json("faca/mapa.json");

test("um SKU por tema, inclusive os que têm variantes arquivadas", async () => {
  assert.equal(temas.length, 60);
  assert.equal(new Set(temas.map(skuTema)).size, 60);
  const csv = modeloCsv + temas.map((t, i) => "00" + i + ";João;2;A;Escola;019;;" + skuTema(t)).join("\r\n");
  const rows = lerPedidosCsv(csv, temas);
  const kits = await montarCsv(rows, id => {
    const t = temas.find(t => t.variantePadrao === id);
    return configPadrao(t, varianteTema(t));
  }, async () => {});
  assert.equal(montarLotes(kits).length, 10);
  kits.forEach((k,i) => {
    const t = temas[i], local = json(t.id + "/tema.json");
    assert.equal(k.pedido.sku, "KIT-ESCOLAR-" + t.id.toUpperCase());
    assert.equal(k.pedido.sku, local.sku);
    assert.equal(k.config.varianteId, local.variantePadrao);
    assert.equal(k.config.tamanhos["30x11"].personagem.id, varianteTema(t).personagemPadrao);
    assert.equal(k.dados.telefone, "019");
    assert.equal(k.pedido.codigo, "00" + i);
    assert(!("cliente" in k.pedido));
  });
  assert(!relatorioCsv(montarLotes(kits)).includes('"Cliente"'));
});
test("sete colunas, acentos e aspas do Excel", () => {
  const [k] = lerPedidosCsv('Nome Completo;Série;Turma;Escola;Telefone;Texto adicional;SKU\r\nAna Júlia;3º;B;"C. ""Sol""; RJ";0123;Oi;kit-escolar-pokemon',temas,"TR");
  assert.equal(k.dados.escola, 'C. "Sol"; RJ');
  assert.equal(k.pedido.loja,"TR");
  assert.equal(k.pedido.sku, "KIT-ESCOLAR-POKEMON");
  assert.equal(dadosCabecalho(k).barras, null);
  assert.equal(decodificarCsv(Uint8Array.of(0xe9)), "é");
});
test("ID e aviso do Lápis, código sem sufixo de divisão", () => {
  const [k] = lerPedidosCsv('ID,Nome,Mais produtos no pedido,SKU\nABC123_1-2,Júlia,Sim,KIT-ESCOLAR-STITCH',temas);
  const cab = dadosCabecalho(k);
  assert.equal(cab.mais,true); assert.equal(cab.selo,"1 de 2");
  assert.deepEqual(cab.barras,code128Bars("ABC123"));
});
test("validação aponta linhas físicas, sem importação parcial", () => {
  assert.throws(()=>lerPedidosCsv('Nome;SKU\n"Ana\nRita";KIT-ESCOLAR-STITCH\n\nBia;X\n;KIT-ESCOLAR-SONIC',temas), /Linha 5.*SKU.*\nLinha 6.*nome/u);
  assert.throws(()=>lerPedidosCsv('Nome;Nome Completo;SKU\nA;B;C',temas), /repetidas/);
  assert.throws(()=>lerPedidosCsv('Nome;SKU\nA;B;C',temas), /colunas/);
});
test("cabeçalho de cada kit cabe na faixa livre sem tocar a faca", () => {
  mapa.kits.forEach((k,i)=>{
    const r = faixaKit(mapa,i);
    assert(r.x > mapa.limitesVerticaisMm[i] && r.x + r.largura < mapa.limitesVerticaisMm[i+1]);
    assert(r.y > mapa.limitesHorizontaisMm[0] && r.y + r.altura < k.cartelas[0].yMm[0]);
  });
});
