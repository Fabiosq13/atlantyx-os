// v3.746 — esteira automática da Floresta: quem não avança vai para a Abordagem por e-mail (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { destinoEsteira, planoEsteira, ESTEIRA } from '../lib/floresta-esteira.js';
const c = (o = {}) => ({ id: 'c:1', tipo: 'contato', nome: 'Lead Sintético', email: 'lead@empresa-teste.com.br', telefone: '11999990000', etapa: 'frio', ...o });
test('contato frio parado vai para o e-mail; recém-chegado e fora do perfil ficam', () => {
  assert.equal(destinoEsteira(c(), ESTEIRA.frio_dias).para, 'abordagem_email'); assert.equal(destinoEsteira(c(), ESTEIRA.frio_dias - 1), null);
  assert.equal(destinoEsteira(c({ nivel: 0 }), 20).fica, true); assert.equal(destinoEsteira(c({ tipo: 'negocio' }), 20), null);
  const s = destinoEsteira(c({ email: '' }), 20); assert.equal(s.fica, true); assert.equal(s.sem_email, true);
});
test('frio qualificado: com pendência sai em 2 dias úteis; sem pendência espera a liberação do WhatsApp', () => {
  const p = c({ etapa: 'frio_qualificado', pendencias_fq: ['sem nível (fora do perfil ou ainda não calculado)'] });
  assert.match(destinoEsteira(p, 2).motivo, /sem nível/); assert.equal(destinoEsteira(p, 1), null);
  assert.equal(destinoEsteira(c({ etapa: 'frio_qualificado', nivel: 2, pendencias_fq: ['falta gancho público com link verificável'] }), 3), null, 'v3.747: pendência de briefing não desvia para o e-mail — vai para o WhatsApp');
  const ok = c({ etapa: 'frio_qualificado', nivel: 2, pendencias_fq: [] }); assert.equal(destinoEsteira(ok, 5), null); assert.equal(destinoEsteira(ok, ESTEIRA.fq_fila_dias).para, 'abordagem_email');
});
test('abordagem telefônica: prazo estourado ou ligações esgotadas → e-mail', () => {
  const l = (t, o = {}) => c({ etapa: 'ligacao', ligacao: { tentativas: t, max: 4, sla: 7 }, ...o });
  assert.equal(destinoEsteira(l(0), 4), null, 'ainda no prazo'); assert.equal(destinoEsteira(l(0), 5), null, 'v3.770: 5 dias úteis na ligação antes de desistir'); assert.match(destinoEsteira(l(0), 6).motivo, /0 de 4 ligações/); assert.match(destinoEsteira(l(0), 6).motivo, /prazo 5/);
  assert.equal(destinoEsteira(l(0, { ligacao: { tentativas: 0, max: 3, auto: true } }), 8), null, 'v3.768: quem veio sozinho do WhatsApp não sai da ligação com 5 dias contados desde o WhatsApp'); assert.equal(destinoEsteira(l(3, { ligacao: { tentativas: 3, max: 3 }, email: '' }), 1).para, 'abordagem_email', 'esgotou sem e-mail: vai para o e-mail, não congela');
  assert.equal(destinoEsteira(l(1, { nivel: 2, toques: [1, 2, 3, 4] }), 1).para, 'abordagem_email', 'máximo de contatos do nível'); assert.equal(destinoEsteira(l(1, { nivel: 1, toques: [1, 2, 3, 4] }), 1), null, 'nível 1 tem 5 contatos'); assert.match(destinoEsteira(l(4), 2).motivo, /4 ligações sem resultado/);
  assert.equal(destinoEsteira(l(0, { respondeu_whats: true }), 20).fica, true, 'quem respondeu no WhatsApp precisa de gente'); assert.equal(destinoEsteira(l(0, { iara_desfecho: 'nao_e_a_pessoa' }), 20).fica, true);
  assert.equal(destinoEsteira(l(0, { manual: { para: 'ligacao' } }), 20).fica, true, 'posição manual do fundador é respeitada');
});
test('IARA: só sai sozinho quem não tem telefone (com telefone a própria Floresta leva à ligação)', () => {
  assert.equal(destinoEsteira(c({ etapa: 'iara' }), 9), null); assert.equal(destinoEsteira(c({ etapa: 'iara', telefone: '' }), 0).para, 'abordagem_email');
});
test('etapas depois do e-mail não são tocadas; retirado da fila fica', () => {
  for (const e of ['abordagem_email', 'abordado', 'engajado', 'qualificado', 'reuniao', 'cliente', 'perdido']) assert.equal(destinoEsteira(c({ etapa: e }), 99), null);
  assert.equal(destinoEsteira(c(), 20, { excluido: true }).fica, true);
});
test('plano: soma por etapa e separa quem não tem e-mail', () => {
  const cards = [c({ id: 'a' }), c({ id: 'b', etapa: 'ligacao', ligacao: { tentativas: 0, max: 4, sla: 7 } }), c({ id: 'd', email: '' }), c({ id: 'e', etapa: 'engajado' }), c({ id: 'x' })];
  const P = planoEsteira(cards, () => 20, { x: { motivo: 'retirado' } });
  assert.deepEqual(P.mover.map(m => m.c.id), ['a', 'b']); assert.deepEqual(P.por_etapa, { frio: 1, ligacao: 1 }); assert.deepEqual(P.sem_email.map(s => s.card_id), ['d']);
});

// v3.747 e v3.747 — prazos pedidos pelo fundador em 14/12
import { frioParaQualificar, prontoParaWhats, pendenciasDuras } from '../lib/floresta-esteira.js';
test('v3.769: sem telefone sobe para o Frio qualificado, o Apollo tenta e só depois vai para o e-mail; no WhatsApp e na ligação vai direto', () => {
  for (const e of ['iara', 'ligacao']) assert.equal(destinoEsteira(c({ etapa: e, telefone: '' }), 0).para, 'abordagem_email', e);
  assert.equal(destinoEsteira(c({ etapa: 'frio', telefone: '' }), 0), null, 'Contato frio sem telefone espera a qualificação'); assert.equal(destinoEsteira(c({ etapa: 'frio_qualificado', telefone: '' }), 1), null, 'aguarda o Apollo');
  const t = Date.parse('2026-12-21T15:00:00Z'), fqs = o => c({ etapa: 'frio_qualificado', telefone: '', ...o });
  assert.equal(destinoEsteira(fqs(), 1, { apolloEm: '2026-12-21T14:00:00Z', agoraMs: t }), null, 'pedido há 1 h: ainda espera o número chegar');
  assert.match(destinoEsteira(fqs(), 1, { apolloEm: '2026-12-21T12:00:00Z', agoraMs: t }).motivo, /Apollo não encontrou telefone/); assert.equal(destinoEsteira(fqs({ email: '' }), 1, { apolloEm: '2026-12-21T12:00:00Z', agoraMs: t }).sem_email, true);
  assert.equal(destinoEsteira(fqs(), 10).para, 'abordagem_email', 'trava de segurança: 10 dias úteis sem o Apollo responder'); assert.equal(destinoEsteira(c({ etapa: 'iara', telefone: '1234' }), 0).para, 'abordagem_email', 'telefone inválido conta como sem telefone');
});
test('v3.769: Contato frio sobe para o Frio qualificado em 1 hora, com ou sem telefone', () => {
  const agora = Date.parse('2026-12-14T15:00:00Z'), ha = h => new Date(agora - h * 3600000).toISOString();
  assert.equal(frioParaQualificar(c({ desde: ha(1) }), agora), true); assert.equal(frioParaQualificar(c({ desde: ha(0.5) }), agora), false);
  assert.equal(frioParaQualificar(c({ desde: ha(40), telefone: '' }), agora), true, 'sem telefone também sobe: o Apollo busca o número no Frio qualificado');
  assert.equal(frioParaQualificar(c({ desde: ha(40), nivel: 0 }), agora), false); assert.equal(frioParaQualificar(c({ desde: ha(40), tipo: 'negocio' }), agora), false);
  assert.equal(frioParaQualificar(c({ desde: ha(40) }), agora, { excluido: true }), false); assert.equal(frioParaQualificar(c({ desde: ha(40), etapa: 'abordado' }), agora), false);
});
test('Frio qualificado vai para o WhatsApp em 1 dia; pendência de briefing não segura, sem nível segura', () => {
  const agora = Date.parse('2026-12-14T15:00:00Z'), ha = h => new Date(agora - h * 3600000).toISOString(), q = (o = {}) => c({ etapa: 'frio_qualificado', nivel: 2, pendencias_fq: [], ...o });
  assert.equal(prontoParaWhats(q({ desde: ha(24) }), agora), true); assert.equal(prontoParaWhats(q({ desde: ha(23) }), agora), false);
  assert.equal(prontoParaWhats(q({ desde: ha(30), pendencias_fq: ['falta gancho público com link verificável'] }), agora), true); assert.equal(prontoParaWhats(q({ desde: ha(30), pendencias_fq: ['falta a linha de setor do briefing'] }), agora), true);
  assert.equal(prontoParaWhats(q({ desde: ha(30), pendencias_fq: ['sem nível (fora do perfil ou ainda não calculado)'] }), agora), false);
  assert.deepEqual(pendenciasDuras(q({ pendencias_fq: ['falta gancho público', 'sem telefone válido'] })), ['sem telefone válido']);
});
import { paraRemarketing } from '../lib/floresta-esteira.js';
test('e-mail enviado sem resposta há 15 dias úteis → Remarketing; respondeu, devolvido ou não enviado ficam', () => {
  const e = c({ etapa: 'abordagem_email' });
  assert.equal(paraRemarketing(e, { enviado: true }, 15).para, 'remarketing'); assert.equal(paraRemarketing(e, { enviado: true }, 14), null);
  assert.equal(paraRemarketing(e, { enviado: true, respondeu: true }, 40), null); assert.equal(paraRemarketing(e, { enviado: true, devolvido: true }, 40), null);
  assert.equal(paraRemarketing(e, {}, 40), null); assert.equal(paraRemarketing(e, undefined, 40), null); assert.equal(paraRemarketing(c({ etapa: 'ligacao' }), { enviado: true }, 40), null);
});

test('v3.748: sem interesse e saiu da empresa vão direto para o e-mail; pessoa errada fica', () => {
  for (const d of ['sem_interesse', 'saiu_empresa']) for (const e of ['iara', 'ligacao', 'frio_qualificado', 'frio']) { const r = destinoEsteira(c({ etapa: e, iara_desfecho: d, respondeu_whats: true }), 0); assert.equal(r.para, 'abordagem_email', d + '/' + e); assert.match(r.motivo, /IARA registrou/); }
  assert.equal(destinoEsteira(c({ etapa: 'iara', iara_desfecho: 'sem_interesse', email: '' }), 0).sem_email, true);
  assert.equal(destinoEsteira(c({ etapa: 'iara', iara_desfecho: 'nao_e_a_pessoa' }), 9).fica, true);
  assert.equal(destinoEsteira(c({ etapa: 'iara', iara_desfecho: 'sem_interesse', manual: { para: 'iara' } }), 9).fica, true, 'posição manual continua respeitada');
});
import { limiteWhatsRampa, cotaDaTentativa } from '../lib/floresta-esteira.js';
test('v3.751: limite do WhatsApp em rampa — 15 no primeiro dia, +5 por dia útil, teto 40', () => {
  assert.equal(limiteWhatsRampa('2026-12-14'), 15); assert.equal(limiteWhatsRampa('2026-12-15'), 20); assert.equal(limiteWhatsRampa('2026-12-18'), 35);
  assert.equal(limiteWhatsRampa('2026-12-20'), 35, 'fim de semana não conta'); assert.equal(limiteWhatsRampa('2026-12-21'), 40); assert.equal(limiteWhatsRampa('2027-03-01'), 40); assert.equal(limiteWhatsRampa('2026-12-01'), 15);
});
test('v3.751: cada uma das 3 liberações solta só a sua parte do limite', () => {
  assert.equal(cotaDaTentativa(40, 1, 3, 0), 14); assert.equal(cotaDaTentativa(40, 2, 3, 14), 13); assert.equal(cotaDaTentativa(40, 3, 3, 27), 13);
  assert.equal(cotaDaTentativa(40, 2, 3, 0), 27, 'se a 1ª não liberou ninguém, a 2ª recupera'); assert.equal(cotaDaTentativa(5, 1, 3, 0), 5, 'limite pequeno sai de uma vez'); assert.equal(cotaDaTentativa(40, 3, 3, 40), 0);
});

test('v3.768: o máximo de contatos da esteira é o mesmo da cadência', async () => {
  const { MAX_TOQUES } = await import('../lib/floresta-cadencia.js'), { MAX_CONTATOS } = await import('../lib/floresta-esteira.js'); assert.deepEqual(MAX_CONTATOS, MAX_TOQUES);
});
test('v3.768: volta para a ligação quem saiu só por prazo, tem telefone e ainda não recebeu o e-mail', async () => {
  const { voltaParaLigacao } = await import('../lib/floresta-esteira.js'); const k = { id: 1, etapa: 'abordagem_email', telefone: '5521988887777' }, z = { lote: true, esteira: true, motivo: '6 dias úteis na Abordagem telefônica (prazo 5) com 0 de 3 ligações feitas' };
  assert.equal(voltaParaLigacao(k, z, null), true); assert.equal(voltaParaLigacao(k, z, { enviado: true }), false); assert.equal(voltaParaLigacao(k, z, null, true), false);
  assert.equal(voltaParaLigacao(k, { ...z, motivo: '3 ligações sem resultado (limite 3)' }, null), false, 'quem esgotou as ligações fica no e-mail'); assert.equal(voltaParaLigacao({ ...k, telefone: '' }, z, null), false);
});
