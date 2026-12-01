// v3.677 — Agenda de Receitas: nota do termo × fatura do QuickBooks (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { _rpNotaDaFatura, _rpSituacaoFatura } from '../api/financeiro.js';

const HOJE = '2026-12-01';
const fat = (o = {}) => ({ id: '900', doc: '211', valor: 1400, saldo: 1400, data: '2026-11-20', ...o });

test('nota ligada pelo id da fatura vale só para essa fatura, mesmo com o nº da NF igual ao de outra', () => {
  assert.equal(_rpNotaDaFatura({ qb_invoice_id: '900', nf: '211' }, fat()), true);
  assert.equal(_rpNotaDaFatura({ qb_invoice_id: '777', qb_doc: '5246', nf: '211' }, fat()), false);
});
test('sem id da fatura no termo, casa pelo nº (doc da fatura ou nº da NF)', () => {
  assert.equal(_rpNotaDaFatura({ nf: '211' }, fat()), true);
  assert.equal(_rpNotaDaFatura({ qb_doc: '211' }, fat()), true);
  assert.equal(_rpNotaDaFatura({ nf: '208' }, fat()), false);
});
test('fatura aberta no QuickBooks com a nota paga no termo conta como recebida, com baixa pendente', () => {
  const r = _rpSituacaoFatura(fat(), [{ esta: true, pagamento: 'pago', pagamento_data: '2026-11-26', valor: 1400, emp_id: 1, valor_emp: 1400 }, { esta: false, pagamento: 'pendente', valor: 7000 }], HOJE);
  assert.deepEqual(r, { situacao: 'recebida', baixa_pendente: true, saldo_qb: 1400, pago_em: '2026-11-26' });
});
test('nota pendente no termo: a fatura continua vencida/em aberto', () => {
  assert.deepEqual(_rpSituacaoFatura(fat(), [{ esta: true, pagamento: 'pendente', valor: 1400 }], HOJE), { situacao: 'vencida' });
  assert.deepEqual(_rpSituacaoFatura(fat({ data: '2026-12-20' }), [{ esta: true, pagamento: 'pendente', valor: 1400 }], HOJE), { situacao: 'em_aberto' });
  assert.deepEqual(_rpSituacaoFatura(fat(), null, HOJE), { situacao: 'vencida' });
});
test('termo diz pago mas o valor não bate com a fatura: não dá a fatura como recebida', () => {
  const r = _rpSituacaoFatura(fat({ valor: 49000, saldo: 49000 }), [{ esta: true, pagamento: 'pago', valor: 2200, emp_id: 1, valor_emp: 2200 }], HOJE);
  assert.deepEqual(r, { situacao: 'vencida', pago_termo_diverge: true });
});
test('valor lido da nota errado, mas o valor da empresa no termo bate: vale o pagamento', () => {
  const r = _rpSituacaoFatura(fat({ valor: 49000, saldo: 49000 }), [{ esta: true, pagamento: 'pago', pagamento_data: '2026-11-25', valor: 2200, emp_id: 1, valor_emp: 49000 }], HOJE);
  assert.equal(r.situacao, 'recebida'); assert.equal(r.baixa_pendente, true);
});
test('fatura com várias notas: só recebida se todas pagas', () => {
  const N = p => [{ esta: true, pagamento: 'pago', valor: 700, emp_id: 1, valor_emp: 700 }, { esta: true, pagamento: p, valor: 700, emp_id: 2, valor_emp: 700 }];
  assert.equal(_rpSituacaoFatura(fat(), N('pendente'), HOJE).situacao, 'vencida');
  assert.equal(_rpSituacaoFatura(fat(), N('pago'), HOJE).situacao, 'recebida');
});
test('fatura já baixada no QuickBooks: recebida, sem aviso de baixa', () => {
  assert.deepEqual(_rpSituacaoFatura(fat({ saldo: 0 }), [{ esta: true, pagamento: 'pago', valor: 1400 }], HOJE), { situacao: 'recebida' });
});
