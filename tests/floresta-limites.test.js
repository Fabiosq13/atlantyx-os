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
