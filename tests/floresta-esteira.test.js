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
  const p = c({ etapa: 'frio_qualificado', nivel: 2, pendencias_fq: ['falta gancho público com link verificável'] });
  assert.match(destinoEsteira(p, 2).motivo, /falta gancho/); assert.equal(destinoEsteira(p, 1), null);
  const ok = c({ etapa: 'frio_qualificado', nivel: 2, pendencias_fq: [] }); assert.equal(destinoEsteira(ok, 5), null); assert.equal(destinoEsteira(ok, ESTEIRA.fq_fila_dias).para, 'abordagem_email');
});
test('abordagem telefônica: prazo estourado ou ligações esgotadas → e-mail', () => {
  const l = (t, o = {}) => c({ etapa: 'ligacao', ligacao: { tentativas: t, max: 4, sla: 7 }, ...o });
  assert.equal(destinoEsteira(l(0), 7), null, 'ainda no prazo'); assert.match(destinoEsteira(l(0), 8).motivo, /0 de 4 ligações/); assert.match(destinoEsteira(l(4), 2).motivo, /4 ligações sem resultado/);
  assert.equal(destinoEsteira(l(0, { respondeu_whats: true }), 20).fica, true, 'quem respondeu no WhatsApp precisa de gente'); assert.equal(destinoEsteira(l(0, { iara_desfecho: 'sem_interesse' }), 20).fica, true);
  assert.equal(destinoEsteira(l(0, { manual: { para: 'ligacao' } }), 20).fica, true, 'posição manual do fundador é respeitada');
});
test('IARA: só sai sozinho quem não tem telefone (com telefone a própria Floresta leva à ligação)', () => {
  assert.equal(destinoEsteira(c({ etapa: 'iara' }), 9), null); assert.equal(destinoEsteira(c({ etapa: 'iara', telefone: '' }), 1).para, 'abordagem_email');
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
