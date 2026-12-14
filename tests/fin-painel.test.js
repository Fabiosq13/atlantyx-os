import test from 'node:test'; import assert from 'node:assert/strict';
import { periodoAnterior, janela12, folhasDespesa, rankingDespesas, despesasPorMes } from '../lib/fin-painel.js';
// dados sintéticos — nenhuma conta, valor ou cliente real
const conta = (nome, id, v) => ({ tipo: 'conta', nome, conta_id: id, valores: v, total: v[v.length - 1] });
const arv = (aluguel, folha, soft) => [
  { tipo: 'grupo', grupo: 'Income', nome: 'Receitas', valores: [1000, 1200, 2200], total: 2200, filhos: [conta('Serviços', '1', [1000, 1200, 2200])] },
  { tipo: 'grupo', grupo: 'COGS', nome: 'Custos', valores: [100, folha - 100, folha], total: folha, filhos: [conta('Folha direta', '10', [100, folha - 100, folha])] },
  { tipo: 'grupo', grupo: 'Expenses', nome: 'Despesas', valores: [50, aluguel + soft - 50, aluguel + soft], total: aluguel + soft, filhos: [
    { tipo: 'secao', nome: 'Ocupação', valores: [0, aluguel, aluguel], total: aluguel, filhos: [conta('Aluguel', '20', [0, aluguel, aluguel])] }, conta('Software', null, [50, soft - 50, soft]), conta('Zerada', '30', [0, 0, 0])] },
  { tipo: 'resultado', grupo: 'NetIncome', nome: 'Lucro', valores: [0, 0, 0], total: 0 }];
test('período anterior tem o mesmo número de dias e termina na véspera', () => { assert.deepEqual(periodoAnterior('2026-03-01', '2026-03-31'), { de: '2026-01-29', ate: '2026-02-28', dias: 31 }); assert.equal(periodoAnterior('2026-03-10', '2026-03-01'), null); });
test('janela de 12 meses fecha no mês do fim do período', () => { assert.deepEqual(janela12('2026-03-15'), { de: '2025-04-01', ate: '2026-03-31' }); assert.equal(janela12(''), null); });
test('folhas: só contas dos grupos de despesa, inclusive as que estão dentro de seção', () => { const f = folhasDespesa(arv(300, 500, 200)); assert.deepEqual(f.map(c => c.nome), ['Folha direta', 'Aluguel', 'Software', 'Zerada']); assert.equal(f[1].grupo, 'Expenses'); });
test('ranking: ordena por valor, calcula participação e variação; conta zerada some; conta sem histórico é nova', () => {
  const ant = arv(200, 400, 0); ant[2].filhos = ant[2].filhos.filter(c => c.nome !== 'Software');
  const R = rankingDespesas(arv(300, 500, 200), ant);
  assert.equal(R.total, 1000); assert.deepEqual(R.itens.map(i => i.nome), ['Folha direta', 'Aluguel', 'Software']);
  assert.equal(R.itens[0].pct, 50); assert.equal(R.itens[0].var_pct, 25); assert.equal(R.itens[1].var_pct, 50); assert.equal(R.itens[2].nova, true); assert.equal(R.itens[2].var_pct, null);
  assert.equal(R.total_anterior, 600); assert.equal(R.var_pct, 66.7); assert.deepEqual(R.por_grupo.map(g => g.valor), [500, 500, 0]); });
test('ranking sem dados não quebra', () => { const R = rankingDespesas(null, undefined); assert.equal(R.total, 0); assert.deepEqual(R.itens, []); assert.equal(R.var_pct, null); });
test('despesas por mês: soma os grupos de despesa por coluna e ignora a coluna Total', () => {
  const M = despesasPorMes({ colunas: ['jan 2026', 'fev 2026', 'Total'], arvore: arv(300, 500, 200) });
  assert.deepEqual(M.map(m => [m.mes, m.despesas, m.receita]), [['jan 2026', 150, 1000], ['fev 2026', 850, 1200]]); assert.deepEqual(despesasPorMes(null), []); });
