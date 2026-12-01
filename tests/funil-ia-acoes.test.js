// v3.682 — IA do funil: só ações conhecidas e com ids válidos chegam à tela
import test from 'node:test';
import assert from 'node:assert/strict';
import { _fnIaAcoes } from '../api/financeiro.js';

const ctx = { etapas: [{ id: 'm_reuniao' }, { id: 'm_proposta' }], pipelines: [{ id: 'v:ademir' }, { id: '123' }] };
test('ações de tela válidas passam; desconhecidas e ids fora da lista caem', () => {
  const r = _fnIaAcoes([{ tipo: 'periodo', periodo: 'trimestre', ref: '2026-T4' }, { tipo: 'periodo', periodo: 'mes', ref: '2026-13x' }, { tipo: 'visao', visao: 'agora' }, { tipo: 'modo', modo: 'qtd' },
    { tipo: 'pipeline', id: 'v:ademir' }, { tipo: 'pipeline', id: 'outro' }, { tipo: 'abrir_etapa', id: 'm_reuniao' }, { tipo: 'apagar_tudo' }, null], ctx);
  assert.deepEqual(r, [{ tipo: 'periodo', periodo: 'trimestre', ref: '2026-T4' }, { tipo: 'visao', visao: 'agora' }, { tipo: 'modo', modo: 'qtd' }, { tipo: 'pipeline', id: 'v:ademir' }, { tipo: 'abrir_etapa', id: 'm_reuniao' }]);
});
test('proposta de metas: só etapas existentes, números válidos e conversão até 100%', () => {
  const r = _fnIaAcoes([{ tipo: 'metas', motivo: 'pedido', etapas: { m_reuniao: { qtd_mes: 20, conv_pct: 150, x: 1 }, m_proposta: { conv_pct: null, valor_mes: -5 }, m_falsa: { qtd_mes: 9 } } }], ctx);
  assert.deepEqual(r, [{ tipo: 'metas', etapas: { m_reuniao: { qtd_mes: 20 }, m_proposta: { conv_pct: null } }, motivo: 'pedido' }]);
  assert.deepEqual(_fnIaAcoes([{ tipo: 'metas', etapas: { m_falsa: { qtd_mes: 1 } } }], ctx), []);
  assert.deepEqual(_fnIaAcoes('texto', ctx), []);
});
test('v3.683: proposta de metas leva a visão dona (vendedor); visão desconhecida é ignorada', () => {
  assert.deepEqual(_fnIaAcoes([{ tipo: 'metas', pipeline: 'v:ademir', etapas: { m_reuniao: { qtd_mes: 5 } } }, { tipo: 'metas', pipeline: 'xyz', etapas: { m_reuniao: { qtd_mes: 6 } } }], ctx),
    [{ tipo: 'metas', pipeline: 'v:ademir', etapas: { m_reuniao: { qtd_mes: 5 } }, motivo: '' }, { tipo: 'metas', etapas: { m_reuniao: { qtd_mes: 6 } }, motivo: '' }]);
});
