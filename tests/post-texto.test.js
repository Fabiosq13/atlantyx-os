// v3.752 — leitura segura do post escrito pela IA (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { extrairPost, limparVazamento, temVazamento, cortarFrase } from '../lib/post-texto.js';
import { defeitoDePublicacao, textoPuro, sanearTextoPost } from '../lib/post-texto.js';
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

// ── v3.789: trava de publicação ──
const POST_BOM = 'Seus sistemas antigos custam caro e deixam dinheiro na mesa 💰\n\nEu vejo muito isso: o ERP, o CRM e a planilha não conversam.\n\nOnde a sua empresa perde mais tempo hoje?';
const EMBRULHADO = JSON.stringify({ texto: POST_BOM }, null, 2);

test('trava: o defeito visto no LinkedIn ({ "texto": "…\\n\\n…") é reconhecido e desembrulhado', () => {
  assert.match(defeitoDePublicacao(EMBRULHADO), /chave ou colchete/);
  assert.equal(textoPuro(EMBRULHADO), POST_BOM); assert.equal(sanearTextoPost(EMBRULHADO), POST_BOM);
  assert.equal(defeitoDePublicacao(POST_BOM), ''); assert.equal(sanearTextoPost(POST_BOM), POST_BOM); assert.equal(textoPuro(POST_BOM), POST_BOM);
});

test('trava: JSON cortado no meio (sem fechar) também vira texto limpo', () => {
  const cortado = EMBRULHADO.slice(0, EMBRULHADO.length - 20);
  const t = sanearTextoPost(cortado); assert.ok(t.startsWith('Seus sistemas antigos')); assert.equal(defeitoDePublicacao(t), ''); assert.ok(t.includes('\n\nEu vejo'));
});

test('trava: outros embrulhos (cerca de código, campo com outro nome, um único campo) são desembrulhados', () => {
  assert.equal(sanearTextoPost('```json\n' + EMBRULHADO + '\n```'), POST_BOM);
  assert.equal(sanearTextoPost(JSON.stringify({ post: POST_BOM })), POST_BOM);
  assert.equal(sanearTextoPost(JSON.stringify({ reescrito: POST_BOM })), POST_BOM);
  assert.equal(sanearTextoPost(JSON.stringify({ texto: POST_BOM, angulo: 'custo', imagem: 'scene' })), POST_BOM);
});

test('trava: sinais de formato interno no meio do texto são defeito; o que não dá para consertar bloqueia', () => {
  assert.match(defeitoDePublicacao('Bom dia.\\n\\nSegue o post de hoje com mais de quarenta letras.'), /quebra de linha/);
  assert.match(defeitoDePublicacao('Um post normal de tamanho razoável.\n"oferta": "Mapa de Oportunidades"'), /campo interno/);
  assert.match(defeitoDePublicacao('Post que termina estranho com aspas e chave"}'), /fecha-chave/);
  assert.throws(() => sanearTextoPost('{"ok":true}'), /Publicação bloqueada/);
  assert.throws(() => sanearTextoPost('[1,2,3]'), /Publicação bloqueada/);
  assert.equal(defeitoDePublicacao('Texto com {{nome}} no meio e (parênteses), 100% normal: ok? #dados'), '');
  assert.equal(defeitoDePublicacao(''), '');
});
