import test from 'node:test'; import assert from 'node:assert/strict';
import * as LM from '../lib/floresta-limites.js';
const funilDe = c => c.wx ? 'wx' : 'padrao';
test('sem grade salva: vale o limite geral antigo e nada é ajustado', () => {
  const r = LM.efetivos({ limites_funil: null, _legado: { whatsapp: 5, voz: 3, email: 20 } }, null);
  assert.equal(r.ativo, false); assert.equal(r.funis.padrao.whatsapp.efetivo, 5); assert.equal(r.funis.wx.email.efetivo, 20);
});
test('grade por funil e canal; ajuste por resultado e por capacidade', () => {
  const cards = [...Array.from({ length: 20 }, (_, i) => ({ id: 'a' + i, atendido_ia: true, resumo_sdr: i < 6 ? 'conversou' : '' })), ...Array.from({ length: 20 }, (_, i) => ({ id: 'w' + i, wx: true, atendido_ia: true, resumo_sdr: i < 1 ? 'x' : '' })), ...Array.from({ length: 18 }, (_, i) => ({ id: 'q' + i, wx: true, etapa: 'engajado' }))];
  const M = LM.medir({ cards, ligacoes: [], funilDe });
  assert.equal(M.padrao.whatsapp.responderam, 6); assert.equal(M.wx.na_mao, 18);
  const cfg = { limites_funil: { grade: { padrao: { whatsapp: 6, voz: 3, email: 20 }, wx: { whatsapp: 4, voz: 0, email: 10 } }, auto: { resultado: true, capacidade: true }, capacidade: { padrao: 15, wx: 15 } } };
  const r = LM.efetivos(cfg, M);
  assert.equal(r.funis.padrao.whatsapp.efetivo, 9);            // 30% de resposta → 150%
  assert.equal(r.funis.wx.whatsapp.efetivo, 1);                // 5% de resposta (50%) × capacidade estourada (50%) = 25% de 4
  assert.equal(r.funis.wx.voz.efetivo, 0);                     // base 0 continua 0
  assert.equal(r.funis.wx.email.efetivo, 5);                   // só capacidade
  const M2 = LM.medir({ cards: Array.from({ length: 31 }, (_, i) => ({ id: 'z' + i, etapa: 'reuniao' })), funilDe });
  assert.equal(LM.efetivos(cfg, M2).funis.padrao.email.efetivo, 0);   // dobro da capacidade → pausa
});

// v3.695 — resultado da máquina de vendas (painel do Dashboard)
import { resultadoMaquina } from '../lib/floresta-limites.js';
test('resultado da máquina: etapas, canais com taxa e negócios por etapa do funil', () => {
  const cards = [{ id: 'c:1', tipo: 'contato', etapa: 'frio' }, { id: 'c:2', tipo: 'contato', etapa: 'iara', atendido_ia: true, respondeu_whats: false }, { id: 'c:3', tipo: 'contato', etapa: 'engajado', atendido_ia: true, respondeu_whats: true },
    { id: 'n:1', tipo: 'negocio', etapa: 'reuniao' }, { id: 'n:2', tipo: 'negocio', etapa: 'proposta' }, { id: 'n:3', tipo: 'negocio', etapa: 'congelado', etapa_real: 'reuniao' }, { id: 'n:4', tipo: 'negocio', etapa: 'abordado' }];
  const agora = Date.parse('2026-12-03T12:00:00Z'), em = '2026-12-01T12:00:00Z';
  const R = resultadoMaquina({ cards, funilDe: () => 'padrao', etapas: [{ id: 'frio', nome: 'Contato frio' }, { id: 'reuniao', nome: 'Reunião' }], agora,
    ligacoes: [{ em, card_id: 'c:2', resultado: 'interessado' }, { em, card_id: 'c:2', resultado: 'sem_interesse' }, { em, card_id: 'c:2' }, { em: '2026-10-01T12:00:00Z', card_id: 'c:2', resultado: 'reuniao' }],
    emails: [{ funil: 'padrao', respondeu: true }, { funil: 'padrao', devolvido: true }, { funil: 'padrao' }] });
  assert.equal(R.total_cards, 7); assert.deepEqual(R.etapas[1], { id: 'reuniao', nome: 'Reunião', icone: undefined, total: 1, contatos: 0, negocios: 1 });
  assert.equal(R.maquina.base, 1); assert.equal(R.maquina.abordagem, 2); assert.equal(R.maquina.engajados, 1); assert.equal(R.maquina.reunioes, 1); assert.equal(R.maquina.fora, 1);
  assert.deepEqual(R.canais.whatsapp, { abordados: 2, responderam: 1, taxa_resposta_pct: 50 });
  assert.equal(R.canais.voz.ligacoes, 3); assert.equal(R.canais.voz.falou, 1); assert.equal(R.canais.voz.recusou, 1); assert.equal(R.canais.voz.sem_conversa, 1);
  assert.equal(R.canais.email.entregues, 2); assert.equal(R.canais.email.taxa_resposta_pct, 50);
  assert.deepEqual(R.negocios_funil, { m_prospeccao: 1, m_qualificado: 0, m_reuniao: 1, m_proposta: 1, m_negociacao: 0, fora_do_kanban: 1 });
});
