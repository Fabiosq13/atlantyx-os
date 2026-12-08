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
