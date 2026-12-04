// v3.694 — DRE: conta de imposto e faturamento novo realista · Gantt financeiro (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { _odEhImposto, _odNovoRealista, _ltMontar, _ltSituacao } from '../api/financeiro.js';

test('conta de imposto sobre a receita: reconhece as de receita e deixa de fora folha e taxas', () => {
  for (const n of ['Income Tax Expense', 'Taxes', 'Impostos sobre faturamento', 'ISS', 'PIS', 'COFINS', 'IRPJ', 'CSLL', 'Simples Nacional - DAS']) assert.equal(_odEhImposto(n), true, n);
  for (const n of ['Payroll Taxes', 'Encargos da folha (INSS/FGTS)', 'Taxas bancárias', 'IPTU', 'Salários', 'Aluguel', 'Bank fees']) assert.equal(_odEhImposto(n), false, n);
});
test('faturamento novo realista: lacuna × rampa × realismo, só depois do mês atual e com meta', () => {
  const t = _odNovoRealista({ meses: ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'], mesHoje: '2026-12', metaAno: { 2027: 1200000 }, jaNaDre: { '2027-01': 40000, '2027-02': 130000 }, realismo_pct: 50, rampa_meses: 4 });
  assert.deepEqual(t.map(x => x.mes), ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
  assert.deepEqual(t[0], { mes: '2027-01', meta: 100000, ja_na_dre: 40000, lacuna: 60000, rampa_pct: 25, realista: 7500 });
  assert.equal(t[1].lacuna, 0); assert.equal(t[1].realista, 0);          // já acima da meta: nada de receita nova
  assert.equal(t[3].realista, 50000); assert.equal(t[4].realista, 50000); // rampa cheia: 100 mil × 50%
  assert.deepEqual(_odNovoRealista({ meses: ['2027-01'], mesHoje: '2026-12', metaAno: {}, jaNaDre: {} }), []);
});
test('situação do marco', () => {
  const H = '2026-12-03';
  assert.equal(_ltSituacao({ data_pagamento: '2026-11-01' }, H), 'pago');
  assert.equal(_ltSituacao({ nota_fiscal: '12', data_entrega: '2026-11-01' }, H), 'faturado');
  assert.equal(_ltSituacao({ data_entrega: '2026-11-01', status_kanban: 'aguardando_entrega' }, H), 'atrasado');
  assert.equal(_ltSituacao({ data_entrega: '2026-11-01', status_kanban: 'elaborando_termo' }, H), 'andamento');
  assert.equal(_ltSituacao({ data_entrega: '2027-02-01', status_kanban: 'aguardando_entrega' }, H), 'previsto');
});
test('linha do tempo: agrupa por projeto, soma por situação e acha início e fim', () => {
  const r = (o) => ({ projeto_id: 'p1', projeto_nome: 'Projeto Sintético', projeto_cliente: 'Cliente', status_kanban: 'aguardando_entrega', ...o });
  const D = _ltMontar([r({ id: 'm1', descricao: 'Marco 1', data_entrega: '2026-10-10', valor: 100, data_pagamento: '2026-11-05' }), r({ id: 'm2', descricao: 'Marco 2', data_entrega: '2026-11-10', valor: 200 }), r({ id: 'm3', descricao: 'Marco 3', data_entrega: '2027-03-10', valor: 0 }),
    { projeto_id: 'p2', projeto_nome: 'Sem marcos', id: null }], '2026-12-03');
  assert.equal(D.projetos.length, 1); const p = D.projetos[0];
  assert.equal(p.inicio, '2026-10-10'); assert.equal(p.fim, '2027-03-10');
  assert.equal(p.recebido, 100); assert.equal(p.atrasado, 200); assert.equal(p.a_faturar, 200); assert.equal(p.sem_valor, 1);
  assert.equal(D.resumo.total, 300); assert.equal(D.resumo.marcos, 3);
});
