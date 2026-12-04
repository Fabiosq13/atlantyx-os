// v3.696 — busca por texto na caixa de e-mail: preparo dos termos (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { termosBusca } from '../lib/floresta-respostas.js';

test('frase única não gera busca por palavras', () => {
  assert.deepEqual(termosBusca('  proposta  '), { frase: 'proposta', palavras: [] });
});
test('várias palavras: frase inteira + até 4 palavras de 3+ letras, das mais longas', () => {
  const t = termosBusca('nota 1234 da Empresa Exemplo de Teste Ltda');
  assert.equal(t.frase, 'nota 1234 da Empresa Exemplo de Teste Ltda');
  assert.equal(t.palavras.length, 4);
  assert.ok(t.palavras.includes('Empresa') && t.palavras.includes('Exemplo'));
  assert.ok(!t.palavras.includes('da') && !t.palavras.includes('de'));
});
test('texto vazio ou curto', () => {
  assert.equal(termosBusca('').frase, '');
  assert.equal(termosBusca(null).frase, '');
  assert.equal(termosBusca('x'.repeat(500)).frase.length, 200);
});
