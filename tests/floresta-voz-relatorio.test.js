import test from 'node:test'; import assert from 'node:assert/strict';
import { relatorioVoz, situacao, fimTexto } from '../lib/floresta-voz-relatorio.js';
// Dados sintéticos: nenhum lead, empresa ou telefone real.
const dia = '2026-12-21', em = h => `2026-12-21T${h}:00Z`;   // 13:30Z = 10h30 em Brasília
const cards = [1, 2, 3, 4, 5, 6].map(i => ({ id: 'c:' + i, nome: 'Lead ' + i, empresa: 'Empresa Fictícia ' + i, etapa: 'ligacao', telefone: '552198888000' + i, wx: i > 4, ligacao: { caminho: i === 6 ? 'A' : 'B', tentativas: 1, max: 3 }, toques: i === 1 ? [{ canal: 'whatsapp', em: em('11:30') }] : [] }));
const S = { log: [
  { em: em('13:30'), auto: true, funil: 'padrao', card_id: 'c:1', nome: 'Lead 1', ok: true, call_id: 'k1' },
  { em: em('13:31'), auto: true, funil: 'padrao', card_id: 'c:2', nome: 'Lead 2', ok: true, call_id: 'k2' },
  { em: em('13:32'), auto: true, funil: 'padrao', card_id: 'c:3', nome: 'Lead 3', ok: true, call_id: 'k3' },
  { em: em('13:33'), auto: true, funil: 'padrao', card_id: 'c:4', nome: 'Lead 4', ok: false, motivo: 'Retell 402: saldo insuficiente' },
  { em: '2026-12-18T13:30:00Z', auto: true, card_id: 'c:5', nome: 'Lead 5', ok: true, call_id: 'k0' }],
  calls: { k1: { card_id: 'c:1', duracao_s: 95, fim: 'user_hangup', resultado: 'reuniao', data_reuniao_ia: '2026-12-23 10:00', resumo: 'Aceitou conversar na quarta.' }, k2: { card_id: 'c:2', fim: 'dial_no_answer', resultado: 'nao_atendeu' }, k3: { card_id: 'c:3' } },
  rodadas: [{ em: em('13:30'), feitas: 3, limite: 10, limite_rodada: 5, candidatos: 5, resultados: [{ nome: 'Lead 4', ok: false, motivo: 'Retell 402: saldo insuficiente' }] }] };
const funilDe = c => (c.wx ? 'wx' : 'padrao');

test('situação de cada ligação e motivo do fim em português', () => {
  assert.equal(situacao({ ok: false }, null), 'falhou'); assert.equal(situacao({ ok: true }, {}), 'aguardando'); assert.equal(situacao({ ok: true }, { fim: 'dial_busy' }), 'nao_atendeu');
  assert.equal(situacao({ ok: true }, { resultado: 'interessado', duracao_s: 40 }), 'atendeu'); assert.equal(fimTexto('voicemail_reached'), 'caiu na caixa postal');
});
test('relatório do dia: conta, detalha cada ligação, explica quem ficou sem e alerta a meta', () => {
  const R = relatorioVoz({ S, cards, dia, limite: 10, funilDe, config: { ok: true }, minutos: { usados: 100, limite: 120 }, whatsapp: [{ hora: '08:30', nome: 'Lead 1', empresa: 'Empresa Fictícia 1', funil: 'padrao', etapa: 'iara' }] });
  const s = R.resumo; assert.equal(s.tentativas, 4, 'só as de hoje'); assert.equal(s.discadas, 3); assert.equal(s.atendidas, 1); assert.equal(s.nao_atendidas, 1); assert.equal(s.aguardando, 1); assert.equal(s.falhas, 1); assert.equal(s.reunioes, 1); assert.equal(s.tempo_total_s, 95);
  assert.equal(R.ligacoes[0].hora, '10:30'); assert.equal(R.ligacoes[0].resultado, 'Reunião marcada'); assert.equal(R.ligacoes[1].fim, 'chamou e ninguém atendeu'); assert.match(R.ligacoes[3].motivo_falha, /saldo/);
  assert.equal(R.sem_ligacao.length, 2); assert.match(R.sem_ligacao.find(f => f.nome === 'Lead 6').motivo, /vendedor/); assert.match(R.sem_ligacao.find(f => f.nome === 'Lead 5').motivo, /pronto/);
  assert.ok(R.alertas.some(a => /Meta de 10 ligações: 3 discada/.test(a))); assert.ok(R.alertas.some(a => /falharam antes de discar/.test(a))); assert.ok(R.alertas.some(a => /Minutos do mês: 100 de 120/.test(a)));
  assert.match(R.rodadas[0].texto, /discou para 3 lead/); assert.match(R.texto, /LIGAÇÕES DA IARA DE VOZ em 2026-12-21: 3 discada\(s\) de 10/);
  assert.match(R.html, /Reunião marcada/); assert.match(R.html, /WhatsApp da IARA hoje \(1 lead/); assert.ok(!/<script/i.test(R.html));
});
test('relatório: sem configuração e sem rodada viram alerta; HTML escapa o que vem do lead', () => {
  const R = relatorioVoz({ S: { log: [{ em: em('13:30'), card_id: 'x', nome: '<img src=x onerror=1>', ok: true, call_id: 'z' }], calls: { z: { resumo: '<b>oi</b>', duracao_s: 5 } } }, cards: [], dia, limite: 10, config: { ok: false, faltando: ['RETELL_API_KEY'] } });
  assert.ok(R.alertas.some(a => /RETELL_API_KEY/.test(a))); assert.ok(R.alertas.some(a => /Nenhuma rodada automática/.test(a)));
  assert.ok(!R.html.includes('<img src=x')); assert.ok(R.html.includes('&lt;b&gt;oi&lt;/b&gt;'));
});
