// v3.707 — o ATLAS enxerga os itens já criados (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { blocoItens } from '../lib/atlas-itens.js';

const L = [
  { id: 'a1', tipo: 'agente', titulo: 'Agente de campanhas', assunto: 'marketing', estado: 'publicado', criado_por: 'fabio', criado_em: '2026-11-24T10:00:00', agenda: { freq: 'diaria', hora: 7, ativa: true }, execucoes: [{ em: '2026-12-04T07:00:10', modo: 'agenda', saida: 'Criei 3 campanhas' }], pedido: 'criar campanhas todo dia' },
  { id: 'r1', tipo: 'relatorio', titulo: 'Rascunho privado', assunto: 'financeiro', estado: 'rascunho', criado_por: 'outra', criado_em: '2026-12-01T10:00:00' },
  { id: 'x1', tipo: 'analise', titulo: 'Descartada', assunto: 'vendas', estado: 'descartado', criado_por: 'fabio', criado_em: '2026-12-01T10:00:00' },
];
test('lista agentes com estado, agenda e última execução; esconde descartados e marca o item da conversa', () => {
  const b = blocoItens(L, { login: 'fabio', admin: true }, 'zz');
  assert.match(b, /Agente de campanhas/); assert.match(b, /estado: publicado/); assert.match(b, /todo dia/); assert.match(b, /última execução 2026-12-04 07:00/); assert.match(b, /Criei 3 campanhas/);
  assert.ok(!/Descartada/.test(b)); assert.match(blocoItens(L, { login: 'fabio', admin: true }, 'a1'), /Agente de campanhas" \(ESTE ITEM/);
});
test('rascunho de outra pessoa não aparece para quem não é administrador', () => {
  assert.ok(!/Rascunho privado/.test(blocoItens(L, { login: 'vendedor', admin: false }, null)));
  assert.equal(blocoItens([], { login: 'fabio', admin: true }), '');
});
