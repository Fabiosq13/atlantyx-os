import test from 'node:test'; import assert from 'node:assert/strict';
import { diagnosticar, resumoTexto, ordenarComReserva, travaWhats, travaVoz } from '../lib/floresta-diagnostico.js';
import { destinoEsteira, planoEsteira, voltaComTelefone } from '../lib/floresta-esteira.js';
import { blocoVendasDia } from '../lib/atlas-vendas.js';
// Dados sintéticos: nenhum lead, empresa ou telefone real.
const agora = new Date('2026-12-16T15:00:00Z'), velho = '2026-12-10T12:00:00Z', funilDe = c => (c.wx ? 'wx' : 'padrao');
const fq = (id, x = {}) => ({ id, nome: 'Lead ' + id, tipo: 'contato', etapa: 'frio_qualificado', nivel: 2, telefone: '5521988880' + id, desde: velho, toques: [], ...x });
const lig = (id, x = {}) => ({ id, nome: 'Lig ' + id, tipo: 'contato', etapa: 'ligacao', telefone: '5521977770' + id, ligacao: { caminho: 'B', tentativas: 0, max: 3 }, ...x });
const cfg = { fq_ativo: true, liberacao_limite_dia: { whatsapp: 20 }, voz_auto_dia: 3 };

test('trava do WhatsApp: pronto, espera de 24 h, sem telefone, sem nível, pendência, manual', () => {
  assert.equal(travaWhats(fq(1), { agora }), null);
  assert.equal(travaWhats(fq(2, { desde: '2026-12-16T10:00:00Z' }), { agora }), 'espera');
  assert.equal(travaWhats(fq(3, { telefone: '' }), { agora }), 'sem_telefone');
  assert.equal(travaWhats(fq(4, { nivel: null }), { agora }), 'sem_nivel');
  assert.equal(travaWhats(fq(5, { pendencias_fq: ['retirado da fila'] }), { agora }), 'pendencia');
  assert.equal(travaWhats(fq(6, { pendencias_fq: ['falta briefing'] }), { agora }), null, 'pendência de briefing não segura');
  assert.equal(travaWhats(fq(7, { manual: true }), { agora }), 'manual');
  assert.equal(travaWhats(fq(8), { agora, excl: { 8: true } }), 'excluido');
});
test('trava da voz: caminho do vendedor, ligações esgotadas, sem telefone', () => {
  assert.equal(travaVoz(lig(1)), null);
  assert.equal(travaVoz(lig(2, { ligacao: { caminho: 'A', tentativas: 0, max: 4 } })), 'vendedor');
  assert.equal(travaVoz(lig(3, { ligacao: { caminho: 'B', tentativas: 3, max: 3 } })), 'max_ligacoes');
  assert.equal(travaVoz(lig(4, { telefone: '' })), 'sem_telefone');
});
test('raio-x: fila vazia aponta falta de telefone como causa e conta por funil', () => {
  const cards = [{ id: 'e1', tipo: 'contato', etapa: 'abordagem_email', telefone: '' }, { id: 'e2', tipo: 'contato', etapa: 'abordagem_email', telefone: '', wx: true }, { id: 'f1', tipo: 'contato', etapa: 'frio', telefone: '' }];
  const D = diagnosticar({ cards, cfg, funilDe, agora, dia: '2026-12-16', voz: { ok: true } });
  assert.equal(D.total.whatsapp.meta, 20); assert.equal(D.total.whatsapp.prontos, 0); assert.equal(D.funis.wx.base.email_sem_telefone, 1); assert.equal(D.funis.padrao.base.frio_sem_telefone, 1);
  assert.ok(D.causas.some(c => /sem telefone/.test(c) && /3 lead/.test(c)), D.causas.join('|'));
  assert.ok(D.causas.some(c => /Abordagem telefônica/.test(c)));
  assert.ok(D.causas.some(c => /Funil WX/.test(c)) && D.causas.some(c => /Funil padrão/.test(c)));
  assert.match(resumoTexto(D), /WhatsApp: 0 de 20/);
});
test('raio-x: automação desligada, voz sem configuração e meta zero viram causas', () => {
  const D = diagnosticar({ cards: [fq(1), lig(2)], cfg: { fq_ativo: false, liberacao_limite_dia: { whatsapp: 0 }, voz_auto_dia: 3 }, funilDe, agora, voz: { ok: false, faltando: ['RETELL_API_KEY'] } });
  assert.ok(D.causas.some(c => /Automação da Floresta está DESLIGADA/.test(c))); assert.ok(D.causas.some(c => /meta diária de WhatsApp está em zero/.test(c)));
  assert.ok(D.causas.some(c => /RETELL_API_KEY/.test(c))); assert.equal(D.total.voz.prontos, 1); assert.equal(D.total.whatsapp.prontos, 1);
});
test('raio-x: com grade por funil a meta vem de cada funil', () => {
  const limites = { ativo: true, funis: { padrao: { whatsapp: { efetivo: 10, motivos: [] }, voz: { efetivo: 2, motivos: [] } }, wx: { whatsapp: { efetivo: 5, motivos: [] }, voz: { efetivo: 1, motivos: [] } } } };
  const D = diagnosticar({ cards: [fq(1), fq(2, { wx: true }), fq(3, { wx: true, telefone: '' })], cfg, limites, funilDe, agora, feito: { whatsapp: { total: 3, padrao: 3, wx: 0 } }, voz: { ok: true } });
  assert.equal(D.total.whatsapp.meta, 15); assert.equal(D.funis.wx.whatsapp.meta, 5); assert.equal(D.funis.wx.whatsapp.prontos, 1); assert.equal(D.funis.wx.whatsapp.travas[0].motivo, 'sem_telefone'); assert.equal(D.funis.padrao.whatsapp.feitas, 3);
});
test('reserva por funil: os dois funis entram no limite do dia', () => {
  const fila = [1, 2, 3, 4, 5, 6].map(i => fq(i)).concat([fq(7, { wx: true }), fq(8, { wx: true })]);
  const o = ordenarComReserva(fila, funilDe, 4).slice(0, 4);
  assert.ok(o.some(c => c.wx), 'o funil WX tem pelo menos uma vaga'); assert.equal(o.filter(c => !c.wx).length, 3); assert.equal(o[0].id, 1);
  assert.deepEqual(ordenarComReserva(fila.slice(0, 3), funilDe, 4).map(c => c.id), [1, 2, 3], 'um funil só: ordem intacta');
});
test('esteira: ligações esgotadas → Abordagem por e-mail, com ou sem e-mail cadastrado (v3.768: não congela)', () => {
  const c = lig(1, { ligacao: { caminho: 'B', tentativas: 3, max: 3 }, email: '' });
  assert.equal(destinoEsteira(c, 1).para, 'abordagem_email'); assert.equal(destinoEsteira(c, 1).falta_email, true); assert.equal(destinoEsteira({ ...c, email: 'pessoa@exemplo.com.br' }, 1).para, 'abordagem_email');
  const P = planoEsteira([c, { ...c, id: 2, email: 'pessoa@exemplo.com.br' }], () => 1); assert.equal(P.congelar.length, 0); assert.equal(P.mover.length, 2);
  assert.equal(destinoEsteira(lig(3, { ligacao: { caminho: 'B', tentativas: 1, max: 3 }, email: '' }), 9), null, 'ainda dentro dos 15 dias úteis da ligação: fica para receber as ligações');
});
test('volta para o WhatsApp: só quem foi ao e-mail por falta de telefone, ganhou telefone e ainda não recebeu o e-mail', () => {
  const c = { id: 9, etapa: 'abordagem_email', telefone: '5521988887777' }, z = { lote: true, esteira: true, motivo: 'sem telefone válido: vai direto para o e-mail' };
  assert.equal(voltaComTelefone(c, z, null), true); assert.equal(voltaComTelefone(c, { lote: true }, null), true, 'lote "sem telefone → e-mail"');
  assert.equal(voltaComTelefone(c, z, { enviado: true }), false); assert.equal(voltaComTelefone(c, z, null, true), false, 'volta uma vez só');
  assert.equal(voltaComTelefone({ ...c, telefone: '' }, z, null), false); assert.equal(voltaComTelefone(c, { lote: true, esteira: true, motivo: '3 ligações sem resultado (limite 3)' }, null), false);
  assert.equal(voltaComTelefone(c, { por: 'fundador' }, null), false, 'movido à mão fica onde está');
});
test('IA central recebe o raio-x e a regra de não afirmar ação que não executou', () => {
  const t = blocoVendasDia({ cache: { cards: [] }, hoje: '2026-12-16', diag: { dia: '2026-12-16', texto: 'RAIO-X DAS ABORDAGENS (teste) — WhatsApp: 0 de 20' } });
  assert.match(t, /WhatsApp: 0 de 20/); assert.match(t, /NÃO executa nada na Floresta/);
  assert.match(blocoVendasDia({ cache: { cards: [] }, hoje: '2026-12-16' }), /ainda não calculado/);
});
