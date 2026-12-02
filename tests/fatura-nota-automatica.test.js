// v3.684 — fatura gerada ao importar a nota: retenção padrão de 6% e vencimento em 30 dias da emissão
import test from 'node:test';
import assert from 'node:assert/strict';
import { retencaoDe, vencimentoDe, PCT_PADRAO } from '../lib/retencao-fatura.js';

test('padrão de 6,15% quando não há valor informado, retenção lida da nota nem regra do cliente', () => {
  assert.equal(PCT_PADRAO, 6.15);
  assert.deepEqual(retencaoDe({ bruto: 1000, padrao: PCT_PADRAO }), { valor: 61.5, pct: 6.15, origem: 'padrão (6,15%)' });
  assert.deepEqual(retencaoDe({ bruto: 1403.76, padrao: PCT_PADRAO }), { valor: 86.33, pct: 6.15, origem: 'padrão (6,15%)' });
});
test('o mais específico vence o padrão: informado à mão, nota fiscal, regra do cliente', () => {
  assert.equal(retencaoDe({ bruto: 1000, padrao: 6, manual: { valor: 0 } }).valor, 0);
  assert.equal(retencaoDe({ bruto: 1000, padrao: 6, nf: { retido: 61.5 } }).origem, 'nota fiscal');
  assert.equal(retencaoDe({ bruto: 1000, padrao: 6, regra: { pct: 4.65 } }).valor, 46.5);
});
test('sem padrão (ajuste de faturas antigas) continua sem retenção', () => {
  assert.deepEqual(retencaoDe({ bruto: 1000 }), { valor: 0, origem: null });
  assert.deepEqual(retencaoDe({ bruto: 1000, padrao: 0 }), { valor: 0, origem: null });
});
test('vencimento = emissão + 30 dias, virando mês e ano', () => {
  assert.equal(vencimentoDe('2026-11-20'), '2026-12-20');
  assert.equal(vencimentoDe('2026-12-15'), '2027-01-14');
  assert.equal(vencimentoDe('2027-01-31'), '2027-03-02');
  assert.equal(vencimentoDe(''), null);
});
