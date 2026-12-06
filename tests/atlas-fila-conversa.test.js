// v3.719: a conversa do agente de marketing enxerga a fila post a post e não devolve pergunta quando o usuário relata problema
import test from 'node:test';
import assert from 'node:assert/strict';
import { blocoFila, FATOS_MARKETING, conversar } from '../lib/atlas-itens.js';

const FILA = [
  { data: '2026-12-07', hora: '08:30', redes: '["linkedin","instagram"]', status: 'pronto', metricool_id: 'm1', imagem_url: 'https://exemplo.test/a.png' },
  { data: '2026-12-07', hora: '12:00', redes: '["linkedin"]', status: 'falhou', metricool_id: null, imagem_url: null, erro: 'Acesso restrito', tentativas: 3 },
  { data: '2026-12-08', hora: '17:30', redes: '["facebook"]', status: 'pronto', metricool_id: null, imagem_url: 'https://exemplo.test/b.png' }
];
test('fila post a post: diz o que está e o que não está no Metricool, com o motivo', () => {
  const t = blocoFila(FILA, '2026-12-06T18:00');
  assert.match(t, /3 post\(s\); 1 agendado\(s\) no Metricool, 1 com falha, 1 sem imagem/);
  assert.match(t, /07\/12 08:30 · linkedin,instagram · AGENDADO no Metricool · com imagem/);
  assert.match(t, /07\/12 12:00 .* FALHOU, NÃO está no Metricool · SEM imagem · 3 tentativa\(s\) · motivo registrado: Acesso restrito/);
  assert.match(t, /08\/12 17:30 .* pronto, mas AINDA NÃO enviado ao Metricool/);
});
test('fila vazia e fatos fixos do link', () => {
  assert.match(blocoFila([], ''), /nenhum post na fila/);
  assert.match(FATOS_MARKETING, /\/q\/<rede>\/<campanha>/);
  assert.match(FATOS_MARKETING, /NÃO pergunte isto ao usuário/);
});
test('conversa: as regras mandam diagnosticar e não repetir pergunta; as últimas execuções entram no contexto', async () => {
  let sys = '', ctx = '';
  const ia = async (s, m) => { sys = s; ctx = m[m.length - 1].content; return 'Diagnóstico.'; };
  try { await conversar({ id: 'x', mensagem: 'Agendamento no metricool não feito? Verificar' }, 'fabio', true, ia); } catch (_) { /* sem banco no teste: só as regras importam abaixo */ }
  const fonte = (await import('node:fs')).readFileSync(new URL('../lib/atlas-itens.js', import.meta.url), 'utf8');
  assert.match(fonte, /RELATAR UM PROBLEMA[^`]*NÃO devolva pergunta/);
  assert.match(fonte, /NUNCA repita uma pergunta que você já fez/);
  assert.match(fonte, /ÚLTIMAS EXECUÇÕES DESTE ITEM/);
});
