// v3.752 — leitura segura do post escrito pela IA (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { extrairPost, limparVazamento, temVazamento, cortarFrase } from '../lib/post-texto.js';
const corpo = 'Após uma aquisição, o board cobra resultado rápido.\n\n✅ Ponto um\n✅ Ponto dois\n\nSua empresa já tem esse mapa de dados consolidado após uma aquisição?';
test('JSON correto: usa o texto e mantém os campos', () => { const j = extrairPost(JSON.stringify({ texto: corpo, angulo: 'a', oferta: 'o', imagem: 'i' })); assert.equal(j.texto, corpo); assert.equal(j.angulo, 'a'); });
test('JSON quebrado (quebra de linha crua dentro do texto): o post sai limpo, sem campos internos', () => {
  const bruto = '{"texto":"' + corpo + '",\n"angulo":"Sinergias pós-aquisição — visibilidade de dados",\n"oferta":"Mapa de Oportunidades com IA — 3 sinergias priorizadas",\n"imagem":"Aerial view of two adjacent office buildings."}';
  assert.throws(() => JSON.parse(bruto)); const j = extrairPost(bruto);
  assert.equal(j.texto, corpo); assert.ok(!temVazamento(j.texto)); assert.match(j.angulo, /Sinergias/); assert.match(j.oferta, /Mapa/); assert.match(j.imagem, /Aerial/);
});
test('texto já gravado com o vazamento é limpo e preserva a chamada final', () => {
  const sujo = corpo + '",\n"angulo":"Sinergias pós-aquisição — visibilidade de dados",\n"oferta":"Mapa de Oportunidades com IA — 3 sinergias priorizadas",\n"imagem":"Aerial view of two adjacent office buildings with parking lots."\n\n👉 Receba grátis o Mapa de Oportunidades com IA da sua empresa, por e-mail e WhatsApp: exemplo.app/q/social/x\n📲 No Instagram: toque no link da bio ou aponte a câmera para o QR code da imagem.';
  assert.equal(temVazamento(sujo), true); const l = limparVazamento(sujo);
  assert.ok(!temVazamento(l)); assert.ok(!/Aerial|"angulo"/.test(l)); assert.match(l, /consolidado após uma aquisição\?\n\n👉 Receba grátis/); assert.match(l, /📲 No Instagram/);
  assert.equal(limparVazamento(corpo), corpo, 'texto limpo não muda'); assert.equal(temVazamento(corpo), false);
});
test('sem post na resposta: erro', () => { assert.throws(() => extrairPost('preciso de mais informação sobre o tema'), /não escreveu/); assert.throws(() => extrairPost('{}'), /não escreveu/); });
test('corte de frase não deixa palavra pela metade nem preposição solta', () => {
  assert.equal(cortarFrase('3 sinergias priorizadas. Entrega por e-mail e WhatsApp em 1 dia útil', 60), '3 sinergias priorizadas. Entrega por e-mail e WhatsApp');
  assert.equal(cortarFrase('por e-mail e WhatsApp em 1 dia útil', 60), 'por e-mail e WhatsApp em 1 dia útil'); assert.equal(cortarFrase('3 oportunidades concretas em dados e automação. Entregue por e-mail e WhatsApp', 60), '3 oportunidades concretas em dados e automação');
});
