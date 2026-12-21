// ARR sem duplicidade (v3.784) — dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrSeparar, arrSomar, ehRecorrente } from '../lib/arr-recorrente.js';

const MESES = ['2026-12', '2027-01', '2027-02'];
const mensal = (mes, extra = {}) => ({ origem: 'manual', recorrencia: 'mensal', cliente: 'Sustentação Alfa', projeto: 'alocação de analistas', valor: 1000, data: mes + '-10', ...extra });

test('o que é recorrente: sustentação, modelo do QuickBooks, manual recorrente e termo de sustentação', () => {
  assert.ok(ehRecorrente({ origem: 'sustentacao' })); assert.ok(ehRecorrente({ origem: 'qb_recorrente' })); assert.ok(ehRecorrente({ origem: 'termo', _sus: true }));
  assert.ok(!ehRecorrente({ origem: 'manual', recorrencia: 'unica' })); assert.ok(!ehRecorrente({ origem: 'termo' })); assert.ok(!ehRecorrente({ origem: 'marco' }));
});

test('termo rateado em três empresas que substituiu a mensalidade do mês não soma de novo', () => {
  const oc = [
    mensal('2026-12', { status: 'coberta', coberta_por: { termo: '77', substituida_por: 'Termo 77' } }), mensal('2027-01'), mensal('2027-02'),
    { origem: 'termo', _sus: true, ref_id: '9', termo: '77', cliente: 'Empresa A', projeto: 'Sustentação Alfa', valor: 600, data: '2026-12-20', substitui: 'x' },
    { origem: 'termo', _sus: true, ref_id: '9', termo: '77', cliente: 'Empresa B', projeto: 'Sustentação Alfa', valor: 300, data: '2026-12-20' },
    { origem: 'termo', _sus: true, ref_id: '9', termo: '77', cliente: 'Empresa C', projeto: 'Sustentação Alfa', valor: 250, data: '2026-12-20' }];
  const r = arrSomar(oc, MESES);
  assert.equal(r.total, 3000); assert.equal(r.por_origem.recorrente, 3000); assert.equal(r.por_origem.sustentacao, 0);
  assert.equal(r.itens.length, 1); assert.deepEqual(r.itens[0].meses, MESES); assert.equal(r.itens[0].fonte, 'recorrente cadastrada');
  assert.equal(r.fora.length, 3); assert.equal(r.fora_total, 1150);
});

test('termo reconhecido só pelo nome guardado na mensalidade coberta também fica fora', () => {
  const oc = [mensal('2026-12', { status: 'coberta', coberta_por: { termo: '80' } }), { origem: 'termo', _sus: true, ref_id: '5', termo: '80', cliente: 'Empresa A', valor: 900, data: '2026-12-05' }];
  assert.equal(arrSomar(oc, MESES).total, 1000);
});

test('termo de sustentação que não substituiu nenhuma mensalidade continua contando, com um mês', () => {
  const r = arrSomar([{ origem: 'termo', _sus: true, ref_id: '3', termo: '12', cliente: 'Empresa D', projeto: 'Sustentação Beta', valor: 500, data: '2027-01-15' }], MESES);
  assert.equal(r.total, 500); assert.deepEqual(r.itens[0].meses, ['2027-01']); assert.equal(r.itens[0].fonte, 'termo 12'); assert.equal(r.fora.length, 0);
});

test('mensalidade coberta por fatura continua contando (a fatura não entra no ARR)', () => {
  const r = arrSomar([mensal('2026-12', { status: 'coberta', coberta_por: { fatura: '1001' } }), mensal('2027-01')], MESES);
  assert.equal(r.total, 2000);
});

test('sustentação coberta por modelo recorrente do QuickBooks sai; o modelo conta', () => {
  const oc = [{ origem: 'sustentacao', cliente: 'Empresa E', projeto: 'Sustentação Gama', valor: 700, data: '2027-01-10', status: 'coberta', coberta_por: { recorrente: 'Modelo Gama' } },
    { origem: 'qb_recorrente', cliente: 'Empresa E', projeto: 'Sustentação Gama', valor: 700, data: '2027-01-10' }];
  const r = arrSomar(oc, MESES); assert.equal(r.total, 700); assert.equal(r.por_origem.quickbooks, 700); assert.equal(r.fora.length, 1);
});

test('cancelada e fora da janela não entram; o que ficou fora só lista os meses da janela', () => {
  const oc = [mensal('2026-12', { status: 'cancelada' }), mensal('2027-06'), mensal('2027-01'),
    mensal('2027-07', { status: 'coberta', coberta_por: { termo: '90' } }), { origem: 'termo', _sus: true, ref_id: '8', termo: '90', cliente: 'Empresa A', valor: 400, data: '2027-07-02', substitui: 'x' }];
  const r = arrSomar(oc, MESES); assert.equal(r.total, 1000); assert.equal(r.fora.length, 0);
  assert.equal(arrSeparar(oc).fora.length, 1); assert.deepEqual(arrSeparar(null), { base: [], fora: [] });
});
