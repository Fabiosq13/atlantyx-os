// Repetir termo nos meses seguintes (v3.787) — dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mesesEntre, periodoDoMes, copiaDoMes, planejar, NAO_COPIA, mesBR } from '../lib/termo-repetir.js';
import { mesDoPeriodo } from '../lib/termo-periodo.js';

const TERMO = { id: 't1', projeto: 'Sustentação Exemplo', fase: 'Sustentação', contratante: 'Cliente Alfa', contratada: 'Fornecedora Ltda', cnpj_fornecedor: '00000000000100', periodo_medicao: '01/11/2026 a 30/11/2026', numero_termo: '57', parcela: '', marco_projeto: 'Mensalidade', valor_mensal_sustentacao: 1000, status: 'pago', nf_status: 'ok', aprovado_por: 'fulano', arquivo_nome: 'x.xlsx' };
const EMPS = [{ ordem: 1, empresa: 'Empresa B', valor_parcela: 400, percentual: 40, nf_numero: '123', nf_valor: 400, nf_data: '2026-12-05', pagamento_status: 'pago', pagamento_data: '2026-12-20', qb_invoice_id: '9', conciliado_em: 'x', cnpj: '11' },
  { ordem: 0, empresa: 'Empresa A', valor_parcela: 600, percentual: 60, nf_numero: '122', nf_valor: 600, nf_status: 'ok', qb_invoice_doc: 'F-1', contrato: 'C-1' }];

test('meses de dez/2026 a dez/2027 são 13; valida ordem, formato e limite', () => {
  const l = mesesEntre('2026-12', '2027-12'); assert.equal(l.length, 13); assert.equal(l[0], '2026-12'); assert.equal(l[1], '2027-01'); assert.equal(l[12], '2027-12');
  assert.deepEqual(mesesEntre('2027-03', '2027-03'), ['2027-03']);
  assert.throws(() => mesesEntre('2027-02', '2027-01'), /antes/); assert.throws(() => mesesEntre('12/2026', '2027-01'), /AAAA-MM/); assert.throws(() => mesesEntre('2026-01', '2029-01'), /No máximo/);
});

test('o período do mês novo sai no mesmo formato do termo de origem e é lido de volta como o mês certo', () => {
  assert.equal(periodoDoMes('01/11/2026 a 30/11/2026', '2026-12'), '01/12/2026 a 31/12/2026');
  assert.equal(periodoDoMes('01/11/2026 a 30/11/2026', '2027-02'), '01/02/2027 a 28/02/2027');
  assert.equal(periodoDoMes('01/01/2028 - 31/01/2028', '2028-02'), '01/02/2028 - 29/02/2028');
  assert.equal(periodoDoMes('31/10/2026', '2027-02'), '28/02/2027');
  assert.equal(periodoDoMes('11/2026', '2027-01'), '01/2027'); assert.equal(periodoDoMes('novembro/2026', '2027-03'), 'março/2027');
  assert.equal(periodoDoMes('2026-11', '2027-04'), '2027-04'); assert.equal(periodoDoMes('', '2027-05'), '05/2027'); assert.equal(periodoDoMes(null, '2027-05'), '05/2027');
  for (const modelo of ['01/11/2026 a 30/11/2026', '15/11/2026', '11/2026', 'novembro/2026', '2026-11', '']) for (const m of ['2026-12', '2027-03', '2027-12']) assert.equal(mesDoPeriodo(periodoDoMes(modelo, m)), m, modelo + ' → ' + m);
});

test('a cópia leva cabeçalho e rateio, e não leva nota fiscal, pagamento, QuickBooks nem aprovação', () => {
  const c = copiaDoMes(TERMO, EMPS, '2027-01');
  assert.equal(c.cabecalho.projeto, 'Sustentação Exemplo'); assert.equal(c.cabecalho.periodo_medicao, '01/01/2027 a 31/01/2027'); assert.equal(c.cabecalho.numero_termo, ''); assert.equal(c.cabecalho.valor_mensal_sustentacao, 1000);
  assert.equal(c.arquivo_nome, 'repetido do termo 57'); assert.deepEqual(c.empresas.map(e => e.empresa), ['Empresa A', 'Empresa B']);
  assert.deepEqual(c.empresas.map(e => e.valor_parcela), [600, 400]); assert.equal(c.empresas[0].contrato, 'C-1'); assert.equal(c.empresas[1].cnpj, '11');
  const tudo = JSON.stringify(c); for (const k of NAO_COPIA) assert.ok(!tudo.includes('"' + k + '"'), 'vazou ' + k);
  assert.ok(!('status' in c.cabecalho) && !('nf_status' in c.cabecalho));
  assert.throws(() => copiaDoMes(TERMO, [], '2027-01'), /rateio/); assert.throws(() => copiaDoMes(null, EMPS, '2027-01'), /origem/);
});

test('planejamento pula o mês que já tem termo do mesmo projeto e ignora cancelado e outros projetos', () => {
  const ex = [{ id: 't1', projeto: 'Sustentação Exemplo', periodo_medicao: '01/11/2026 a 30/11/2026', numero_termo: '57', status: 'pago' }, { id: 't2', projeto: 'sustentacao exemplo', periodo_medicao: '12/2026', numero_termo: '60', status: 'elaboracao' },
    { id: 't3', projeto: 'Sustentação Exemplo', periodo_medicao: '01/2027', numero_termo: '61', status: 'cancelado' }, { id: 't4', projeto: 'Outro Projeto', periodo_medicao: '02/2027', numero_termo: '62', status: 'pago' }];
  const p = planejar(TERMO, ex, '2026-12', '2027-12');
  assert.equal(p.criar.length, 12); assert.equal(p.criar[0], '2027-01'); assert.deepEqual(p.pular, [{ mes: '2026-12', motivo: 'já existe o termo nº 60 neste mês' }]);
  assert.equal(planejar(TERMO, [], '2026-12', '2027-12').criar.length, 13); assert.equal(mesBR('2027-03'), '03/2027');
});
