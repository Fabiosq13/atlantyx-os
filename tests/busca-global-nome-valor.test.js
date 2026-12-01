// v3.679 — busca geral do faturamento por nome da empresa pagante e por valor (±6%)
import test from 'node:test';
import assert from 'node:assert/strict';
import { _bgNorm, _bgEhNome, _bgValor } from '../api/faturamento.js';

test('nome: sem acento e sem maiúscula', () => {
  assert.equal(_bgNorm('  Companhia  Sintética de FORÇA e Luz '), 'companhia sintetica de forca e luz');
  assert.ok(_bgEhNome('COMPANHIA SINTETICA')); assert.ok(!_bgEhNome('211')); assert.ok(!_bgEhNome('R$ 1.403,76'));
});
test('valor: formatos brasileiros e faixa de 6%', () => {
  assert.deepEqual(_bgValor('1.403,76'), { v: 1403.76, min: 1319.53, max: 1487.99, certo: true });
  assert.equal(_bgValor('R$ 49400').v, 49400); assert.equal(_bgValor('R$ 49400').certo, true);
  assert.equal(_bgValor('49.400').v, 49400); assert.equal(_bgValor('1403.76').v, 1403.76);
  assert.equal(_bgValor('211').certo, false);
  assert.equal(_bgValor('Empresa 12'), null); assert.equal(_bgValor('0'), null);
});
