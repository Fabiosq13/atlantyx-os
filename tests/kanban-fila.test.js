// v3.712 — posts do agente de marketing viram cards no Kanban (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { sincronizar, statusDaFila, cardDaFila } from '../lib/kanban-fila.js';

const agoraSP = '2026-12-04T11:30', it = (o = {}) => ({ id: 7, lote: 'lt_a', data: '2026-12-04', hora: '17:30', tipo: 'post', redes: '{linkedin,instagram,facebook}', texto: 'Dado atrasado custa caro.\n\nTexto do post.', imagem_url: 'https://exemplo.app/m/1.jpg', metricool_id: '99', status: 'pronto', angulo: 'custo do atraso', criado_em: '2026-12-04T10:01:00Z', ...o });

test('status do card segue a fila', () => {
  assert.equal(statusDaFila(it(), agoraSP), 'Agendado'); assert.equal(statusDaFila(it({ hora: '08:30' }), agoraSP), 'Publicado');
  assert.equal(statusDaFila(it({ metricool_id: null }), agoraSP), 'Revisão'); assert.equal(statusDaFila(it({ metricool_id: null, status: 'pendente' }), agoraSP), 'Gerado');
});
test('card no formato dos posts automáticos do Kanban', () => {
  const c = cardDaFila(it(), { agoraSP, campanhaId: 'camp_1' });
  assert.equal(c.id, 'peca_auto_ag_7'); assert.equal(c.agente, '🤖 Auto-IA'); assert.equal(c.canal, 'Todos'); assert.equal(c.campanhaId, 'camp_1');
  assert.match(c.titulo, /^04\/12 17:30 · Dado atrasado custa caro\./); assert.equal(c.design, 'https://exemplo.app/m/1.jpg'); assert.equal(c.agendado_para, '2026-12-04T17:30:00');
  assert.equal(cardDaFila(it({ redes: ['linkedin'] }), { agoraSP }).canal, 'LinkedIn');
});
test('sincronizar cria, não duplica, avança o status e não rebaixa o que a pessoa moveu', () => {
  const a = sincronizar([{ id: 'peca_x', status: 'Revisão' }], [it({ metricool_id: null, status: 'pendente', imagem_url: null }), it({ id: 8, tipo: 'story' }), it({ id: 9, texto: null })], { agoraSP, campanhaDoLote: { lt_a: 'camp_1' } });
  assert.equal(a.novos, 1); assert.equal(a.pecas.length, 2); assert.equal(a.pecas[1].status, 'Gerado'); assert.equal(a.pecas[1].campanhaId, 'camp_1');
  const b = sincronizar(a.pecas, [it()], { agoraSP }); assert.equal(b.novos, 0); assert.equal(b.atualizados, 1); assert.equal(b.pecas[1].status, 'Agendado'); assert.equal(b.pecas[1].design, 'https://exemplo.app/m/1.jpg');
  const movido = b.pecas.map(p => p.id === 'peca_auto_ag_7' ? { ...p, status: 'Publicado' } : p);
  const c = sincronizar(movido, [it()], { agoraSP }); assert.equal(c.atualizados, 0); assert.equal(c.pecas[1].status, 'Publicado');
  assert.equal(sincronizar(null, [], { agoraSP }).pecas.length, 0);
});
test('v3.713: card sem imagem diz o motivo; quando a imagem chega o aviso sai', () => {
  const a = sincronizar([], [it({ imagem_url: null, erro: 'sem imagem: gerador sem crédito' })], { agoraSP });
  assert.match(a.pecas[0].titulo, /⚠ sem imagem$/); assert.match(a.pecas[0].narrativa, /Aviso do agente: sem imagem: gerador sem crédito/);
  const b = sincronizar(a.pecas, [it()], { agoraSP }); assert.ok(!/⚠/.test(b.pecas[0].titulo)); assert.equal(b.pecas[0].design, 'https://exemplo.app/m/1.jpg');
});
test('v3.718: post que falhou e já venceu não vira card e sai do Kanban se ainda estava em Gerado', () => {
  const velho = it({ id: 20, data: '2026-12-01', hora: '17:30', status: 'falhou', metricool_id: null, imagem_url: null, erro: 'Acesso restrito' });
  assert.equal(sincronizar([], [velho], { agoraSP }).pecas.length, 0);
  const antes = [{ id: 'peca_auto_ag_20', status: 'Gerado', titulo: 'x · ⚠ falhou' }, { id: 'peca_auto_ag_21', status: 'Aprovado', titulo: 'movido pela pessoa' }];
  const r = sincronizar(antes, [velho, it({ id: 21, data: '2026-12-01', status: 'falhou', metricool_id: null })], { agoraSP });
  assert.equal(r.removidos, 1); assert.deepEqual(r.pecas.map(p => p.id), ['peca_auto_ag_21']);
  const futuro = it({ id: 22, data: '2026-12-08', status: 'falhou', metricool_id: null, imagem_url: null }); assert.equal(sincronizar([], [futuro], { agoraSP }).pecas.length, 1);
});
// ── v3.761: aprovação antes de publicar ──
test('post retirado do Metricool e refeito volta para Revisão com texto e arte novos; aprovado e publicado não mudam', async () => {
  const { sincronizar, idCard } = await import('../lib/kanban-fila.js'); const agoraSP = '2026-12-17T08:00';
  const base = { id: 'f1', lote: 'l1', data: '2026-12-20', hora: '08:30', redes: ['linkedin'], texto: 'Texto antigo sintético', imagem_url: 'https://exemplo.invalid/a.jpg', metricool_id: 'm1', status: 'pronto', criado_em: '2026-12-16T10:00:00Z' };
  let r = sincronizar([], [base], { agoraSP }); assert.equal(r.pecas[0].status, 'Agendado');
  const refeito = { ...base, metricool_id: null, texto: 'Texto novo sintético da linha', imagem_url: 'https://exemplo.invalid/b.jpg' };
  r = sincronizar(r.pecas, [refeito], { agoraSP }); const c = r.pecas.find(p => p.id === idCard(base));
  assert.equal(c.status, 'Revisão'); assert.equal(c.copy, 'Texto novo sintético da linha'); assert.equal(c.design, 'https://exemplo.invalid/b.jpg'); assert.equal(c.agendado_para, null); assert.equal(r.atualizados, 1);
  const aprov = r.pecas.map(p => ({ ...p, status: 'Aprovado' })); const r2 = sincronizar(aprov, [{ ...refeito, texto: 'outro texto' }], { agoraSP }); assert.equal(r2.pecas[0].status, 'Aprovado'); assert.equal(r2.pecas[0].copy, 'Texto novo sintético da linha');
  const r3 = sincronizar(aprov, [{ ...refeito, metricool_id: 'm2' }], { agoraSP }); assert.equal(r3.pecas[0].status, 'Agendado', 'aprovado e agendado: o card avança');
  const r4 = sincronizar(r.pecas, [refeito], { agoraSP }); assert.equal(r4.atualizados, 0, 'sem mudança, não regrava'); });
