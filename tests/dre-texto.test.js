// v3.720: DRE detalhada para o ATLAS (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { pedeFinanceiro, anoPedido, dreParaTexto, REGRA_DETALHE } from '../lib/dre-texto.js';

const DRE = { de: '2026-01-01', ate: '2026-03-31', metodo: 'caixa', colunas: ['Jan 2026', 'Fev 2026', 'Mar 2026', 'Total'], receita_total: 1000, arvore: [
  { nivel: 0, grupo: 'Income', nome: 'Receitas', valores: [300, 300, 400, 1000], total: 1000, filhos: [{ nivel: 1, nome: 'Serviços', total: 1000, valores: [300, 300, 400, 1000] }] },
  { nivel: 0, grupo: 'Expenses', nome: 'Despesas', valores: [200, 200, 300, 700], total: 700, filhos: [
    { nivel: 1, nome: 'Aluguel', total: 100, valores: [] },
    { nivel: 1, nome: 'Pessoal', total: 600, valores: [], filhos: [{ nivel: 2, nome: 'Salários', total: 500, valores: [] }, { nivel: 2, nome: 'Benefícios', total: 100, valores: [] }, { nivel: 2, nome: 'Zerada', total: 0, valores: [] }] }] }] };

test('reconhece pergunta ou tela de finanças', () => {
  assert.ok(pedeFinanceiro('gere este extrato aqui resumido de 2026'));
  assert.ok(pedeFinanceiro('quais despesas pesam mais?'));
  assert.ok(pedeFinanceiro('e agora?', '1.3 Análise financeira estratégica'));
  assert.ok(!pedeFinanceiro('como abordar o lead da indústria?', '1.4 Inteligência de mercado'));
});
test('ano pedido: citado, ano passado, padrão e fora da faixa', () => {
  assert.equal(anoPedido('extrato de 2025', 2026), 2025);
  assert.equal(anoPedido('como foi o ano passado', 2026), 2025);
  assert.equal(anoPedido('despesas', 2026), 2026);
  assert.equal(anoPedido('meta de 2030', 2026), 2026);
});
test('DRE em texto: contas com total e % da receita, maiores primeiro, sem conta zerada', () => {
  const t = dreParaTexto(DRE);
  assert.match(t, /de 2026-01-01 a 2026-03-31, regime de caixa — receita total R\$ 1\.000/);
  assert.match(t, /DESPESAS: R\$ 700 \(70% da receita\) · por mês: Jan 2026 R\$ 200, Fev 2026 R\$ 200, Mar 2026 R\$ 300/);
  assert.ok(t.indexOf('- Pessoal: R$ 600 (60% da receita)') < t.indexOf('- Aluguel: R$ 100 (10% da receita)'));
  assert.match(t, / {2}- Salários: R\$ 500 \(50% da receita\)/);
  assert.doesNotMatch(t, /Zerada/);
  assert.equal(dreParaTexto(null), '');
});
test('texto grande perde níveis antes de ser cortado; a regra proíbe mandar buscar relatório', () => {
  const t = dreParaTexto(DRE, { lim: 330 });
  assert.doesNotMatch(t, /Salários/); assert.match(t, /Pessoal/);
  assert.match(REGRA_DETALHE, /NUNCA diga que não tem acesso/);
});
