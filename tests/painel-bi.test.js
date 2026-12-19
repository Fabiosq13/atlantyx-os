import test from 'node:test'; import assert from 'node:assert/strict';
import { analisarLink, validarCartao, salvarNaLista, excluirDaLista, paraTela, MAX_CARTOES } from '../lib/painel-bi.js';
const EMB = 'https://app.powerbi.com/view?r=abc123ficticio', COMUM = 'https://app.powerbi.com/groups/me/reports/0000-ficticio/ReportSection';

test('link de incorporação abre dentro do sistema; página comum abre em nova aba', () => {
  assert.equal(analisarLink(EMB).modo, 'embutido'); assert.equal(analisarLink(EMB).publico, true);
  assert.equal(analisarLink('https://app.powerbi.com/reportEmbed?reportId=1&autoAuth=true').modo, 'embutido');
  assert.equal(analisarLink(COMUM).modo, 'nova_aba');
  assert.equal(analisarLink('https://app.fabric.microsoft.com/groups/x/reports/y').modo, 'nova_aba');
});
test('recusa o que não é Power BI, http e endereços que imitam o domínio', () => {
  for (const u of ['http://app.powerbi.com/view?r=1', 'https://exemplo.com/relatorio', 'https://powerbi.com.exemplo.com/view', 'https://falsopowerbi.com/view', 'javascript:alert(1)', '', 'texto'])
    assert.ok(analisarLink(u).erro, u);
});
test('cartão exige nome, departamento e link válido; limpa marcação', () => {
  assert.match(validarCartao({ dep: 'gVendas', url: EMB }).erro, /nome/);
  assert.match(validarCartao({ titulo: 'x', dep: 'g Vendas!', url: EMB }).erro, /departamento/);
  assert.ok(validarCartao({ titulo: 'x', dep: 'gVendas', url: 'https://exemplo.com' }).erro);
  const c = validarCartao({ titulo: ' <b>Vendas</b>  do mês ', dep: 'gVendas', dep_nome: 'Vendas e CRM', url: EMB, descricao: 'x'.repeat(300) }).cartao;
  assert.equal(c.titulo, 'bVendas/b do mês'); assert.equal(c.descricao.length, 160); assert.equal(c.dep_nome, 'Vendas e CRM');
});
test('salvar cria, edita sem trocar o id e respeita o limite; excluir remove', () => {
  const a = salvarNaLista([], { titulo: 'A', dep: 'gVendas', url: EMB }, { por: 'teste' }); assert.equal(a.lista.length, 1); assert.equal(a.cartao.criado_por, 'teste');
  const b = salvarNaLista(a.lista, { id: a.cartao.id, titulo: 'A2', dep: 'gFinanceiro', url: COMUM }, { por: 'outro' });
  assert.equal(b.lista.length, 1); assert.equal(b.cartao.id, a.cartao.id); assert.equal(b.cartao.titulo, 'A2'); assert.equal(b.cartao.criado_por, 'teste'); assert.equal(a.lista[0].titulo, 'A');
  assert.ok(salvarNaLista(a.lista, { id: 'nao-existe', titulo: 'x', dep: 'gVendas', url: EMB }).erro);
  const cheia = Array.from({ length: MAX_CARTOES }, (_, i) => ({ id: 'c' + i, titulo: 't', dep: 'g', url: EMB }));
  assert.match(salvarNaLista(cheia, { titulo: 'x', dep: 'gVendas', url: EMB }).erro, /Limite/);
  assert.equal(excluirDaLista(b.lista, a.cartao.id).lista.length, 0); assert.ok(excluirDaLista(b.lista, 'zzz').erro);
});
test('paraTela devolve o modo de abertura e descarta link gravado inválido', () => {
  const T = paraTela([{ id: '1', titulo: 'A', dep: 'gVendas', dep_nome: 'Vendas', url: EMB, criado_por: 'x' }, { id: '2', titulo: 'B', dep: 'gVendas', url: 'https://exemplo.com' }]);
  assert.equal(T.length, 1); assert.equal(T[0].modo, 'embutido'); assert.equal(T[0].criado_por, undefined);
});
