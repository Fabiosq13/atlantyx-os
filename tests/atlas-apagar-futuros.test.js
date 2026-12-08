// v3.730: pedido de apagar os posts futuros do agente, pelo chat
import test from 'node:test';
import assert from 'node:assert/strict';
import { pedidoApagar, FATOS_MARKETING } from '../lib/atlas-itens.js';

test('reconhece o pedido, mesmo com erro de digitação, e lê o número de dias', () => {
  assert.deepEqual(pedidoApagar('Apaguentodas as camoanhas agendadas dosnproximos 14 dias'), { dias: 14 });
  assert.deepEqual(pedidoApagar('apague as campanhas agendadas dos próximos 7 dias'), { dias: 7 });
  assert.deepEqual(pedidoApagar('excluir todos os posts futuros'), { dias: 14 });
  assert.deepEqual(pedidoApagar('cancele as publicações da próxima semana'), { dias: 7 });
  assert.deepEqual(pedidoApagar('apagar posts agendados dos próximos 90 dias'), { dias: 60 });
});
test('confirmação exige a frase exata no começo', () => {
  assert.deepEqual(pedidoApagar('Confirmo apagar'), { confirmar: true }); assert.deepEqual(pedidoApagar('confirmo apagar.'), { confirmar: true });
  assert.equal(pedidoApagar('sim'), null); assert.equal(pedidoApagar('Rodar agora'), null);
});
test('não confunde com outros pedidos', () => {
  for (const m of ['Agendamento no metricool não feito? Verificar', 'deixe o texto das campanhas mais curto', 'apague o segundo parágrafo', 'quantas campanhas estão agendadas?']) assert.equal(pedidoApagar(m), null, m);
});
test('o agente sabe que a exclusão é feita pelo chat', () => { assert.match(FATOS_MARKETING, /confirmo apagar/); assert.match(FATOS_MARKETING, /NUNCA diga que isso tem de ser feito direto no Metricool/); });

// v3.731: pedido de criar campanhas para os próximos N dias
import { pedidoCriar } from '../lib/atlas-itens.js';
test('reconhece o pedido de criar campanhas e lê os dias (teto de 14)', () => {
  assert.deepEqual(pedidoCriar('crie novas campanhas para os próximos 7 dias'), { dias: 7 });
  assert.deepEqual(pedidoCriar('Gerar campanhas dos proximos 30 dias'), { dias: 14 });
  assert.deepEqual(pedidoCriar('faça os posts da próxima semana'), { dias: 7 });
  assert.deepEqual(pedidoCriar('criar campanhas para amanhã'), { dias: 2 });
});
test('criar não se confunde com apagar, pergunta ou ajuste de texto', () => {
  for (const m of ['apague as campanhas agendadas dos próximos 14 dias', 'você criou campanhas para os próximos 7 dias?', 'crie um título melhor', 'Rodar agora', 'deixe os posts mais curtos']) assert.equal(pedidoCriar(m), null, m);
  assert.deepEqual(pedidoApagar('apague as campanhas agendadas dos próximos 14 dias'), { dias: 14 });
});
test('criar exige verbo de ordem: relato ou consulta não dispara criação', () => {
  for (const m of ['quantas campanhas agendadas nos próximos 7 dias', 'as campanhas geradas para os próximos 7 dias ficaram ruins', 'o agente criou posts para os próximos 3 dias']) assert.equal(pedidoCriar(m), null, m);
  assert.deepEqual(pedidoCriar('gere campanhas para os próximos 5 dias'), { dias: 5 });
});
