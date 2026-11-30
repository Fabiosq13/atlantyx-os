import test from 'node:test'; import assert from 'node:assert/strict';
import { casarRespostas, trechoResposta } from '../lib/floresta-respostas.js';
const env = [{ id: 'tv_1', card_id: 'c:1', enviado_para: 'lead@exemplo.com.br', enviado_em: '2026-11-30T12:00:00Z' }, { id: 'tv_2', card_id: 'c:2', enviado_para: 'outro@exemplo.com.br', enviado_em: '2026-11-30T12:00:00Z' }];
test('reconhece resposta, resposta automática e devolução; ignora o resto', () => {
  const r = casarRespostas([
    { id: 'm1', de: 'Lead@Exemplo.com.br', assunto: 'RE: Dado que chega atrasado', data: '2026-11-30T15:00:00Z', texto: 'Podemos falar na quinta.' },
    { id: 'm2', de: 'outro@exemplo.com.br', assunto: 'Resposta automática: férias', data: '2026-11-30T15:00:00Z', texto: 'Estou fora.' },
    { id: 'm3', de: 'MAILER-DAEMON@servidor.com', assunto: 'Mail delivery failed', data: '2026-11-30T15:00:00Z', texto: 'could not deliver to outro@exemplo.com.br' },
    { id: 'm4', de: 'estranho@exemplo.com.br', assunto: 'Oi', data: '2026-11-30T15:00:00Z', texto: 'x' },
    { id: 'm5', de: 'lead@exemplo.com.br', assunto: 'antiga', data: '2026-11-01T15:00:00Z', texto: 'antes do envio' },
    { id: 'm6', de: 'lead@exemplo.com.br', assunto: 'já vista', data: '2026-11-30T16:00:00Z', texto: 'x' }], env, { m6: 1 });
  assert.deepEqual(r.map(x => [x.msg.id, x.tipo, x.item.id]), [['m1', 'respondeu', 'tv_1'], ['m2', 'automatica', 'tv_2'], ['m3', 'devolvido', 'tv_2']]);
});
test('guarda só o que o lead escreveu, sem a citação', () => {
  assert.equal(trechoResposta('Podemos falar na quinta, às 11h.\n\nEm seg., 30 de nov. de 2026 às 09:00, Ademir Souza <contato@exemplo.com.br> escreveu:\n> Maria, tudo bem?'), 'Podemos falar na quinta, às 11h.');
});
