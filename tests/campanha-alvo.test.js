// v3.736 — campanha → público do Apollo → etiqueta no lead → funil por campanha (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { alvoDaCampanha, verticalDaCampanha, tagDe, briefingDaTag, funilPorCampanha, SETOR_APOLLO } from '../lib/campanha-alvo.js';
import { VERTICAIS_BASE, ANGULOS, playbookInicial } from '../lib/playbook.js';

const pb = playbookInicial(null);
const camp = (o = {}) => ({ id: 'cmp_1', nome: 'Teste · dado atrasado', inicio: '2026-12-01', fim: '2026-12-31', utm: 'teste-dado', plano: { tipo: 'proprio', publico: 'Diretores', dor: 'dado que chega atrasado' }, ...o });

test('playbook base tem as verticais que o mapa de setores do Apollo conhece', () => {
  for (const v of VERTICAIS_BASE) assert.ok(SETOR_APOLLO[v.id]?.length, 'sem setor para ' + v.id);
});
test('vertical e ângulo escolhidos viram cargos, setor e etiqueta', () => {
  const v = pb.verticais.find(x => x.id === 'energia'), a = v.angulos[0];
  const al = alvoDaCampanha(camp({ vertical_id: 'energia', angulo_id: a.angulo_id }), pb, ANGULOS);
  assert.equal(al.vertical_id, 'energia'); assert.deepEqual(al.cargos, v.decisores.slice(0, 8)); assert.equal(al.setor, SETOR_APOLLO.energia[0]);
  assert.equal(al.angulo_id, a.angulo_id); assert.equal(al.completo, true); assert.deepEqual(al.falta, []);
  const t = tagDe(al, '2026-12-09T12:00:00Z'); assert.equal(t.campanha_id, 'cmp_1'); assert.equal(t.vertical_id, 'energia'); assert.equal(t.dor, 'dado que chega atrasado');
  const b = briefingDaTag(t); assert.match(b, /CAMPANHA DE ORIGEM/); assert.match(b, /dado que chega atrasado/); assert.match(b, /sem citar cliente/);
});
test('campanha do agente sem vertical_id: a vertical sai do público do plano', () => {
  const v = pb.verticais.find(x => x.id === 'varejo');
  assert.equal(verticalDaCampanha(camp({ plano: { tipo: 'proprio', publico: v.nome + ': CEO, CFO' } }), pb)?.id, 'varejo');
});
test('campanha sem vertical nem ângulo: cargos padrão e aviso do que falta', () => {
  const al = alvoDaCampanha(camp(), pb, ANGULOS);
  assert.equal(al.vertical_id, null); assert.ok(al.cargos.includes('CEO')); assert.equal(al.completo, false); assert.equal(al.falta.length, 2); assert.equal(al.setor, '');
  assert.equal(alvoDaCampanha(null, pb, ANGULOS), null); assert.equal(tagDe(null), null); assert.equal(briefingDaTag(null), '');
});
test('ângulo inexistente é ignorado; sem playbook não quebra', () => {
  assert.equal(alvoDaCampanha(camp({ vertical_id: 'energia', angulo_id: 'nao_existe' }), pb, ANGULOS).angulo_id, null);
  assert.equal(alvoDaCampanha(camp({ vertical_id: 'energia' }), null, ANGULOS).vertical_id, null);
});
test('funil por campanha: cada etapa conta quem chegou até ela', () => {
  const t1 = { campanha_id: 'cmp_1', campanha: 'A' }, t2 = { campanha_id: 'cmp_2', campanha: 'B' };
  const tags = { 1: t1, 2: t1, 3: t1, 4: t1, 5: t1, 6: t2, 7: t1 };
  const cards = [{ tipo: 'contato', hs_id: '1', contato_id: '1', etapa: 'frio' }, { tipo: 'contato', contato_id: '2', etapa: 'iara' }, { tipo: 'contato', contato_id: '3', etapa: 'engajado' },
    { tipo: 'negocio', contato_id: '4', etapa: 'reuniao' }, { tipo: 'negocio', contato_id: '5', etapa: 'proposta' }, { tipo: 'contato', contato_id: '6', etapa: 'perdido' },
    { tipo: 'negocio', contato_id: '5', etapa: 'cliente' }, { tipo: 'contato', contato_id: '99', etapa: 'frio' }];
  const F = funilPorCampanha(cards, tags), a = F.cmp_1, b = F.cmp_2;
  assert.equal(a.plantados, 6); assert.equal(a.na_fila, 1); assert.equal(a.em_abordagem, 1); assert.equal(a.abordados, 3); assert.equal(a.engajados, 3);
  assert.equal(a.qualificados, 2); assert.equal(a.reunioes, 2); assert.equal(a.propostas, 1);   // o contato 5 tem dois negócios: vale o mais avançado (cliente) assert.equal(a.clientes, 1); assert.equal(a.fora_da_floresta, 1);
  assert.equal(b.plantados, 1); assert.equal(b.perdidos, 1); assert.deepEqual(funilPorCampanha([], {}), {});
});

// v3.743 — prospecção por tema: público próprio, tema e cor no funil
import { limparProspeccao, CORES_CAMPANHA } from '../lib/campanha-alvo.js';
test('prospecção por tema: cargos, setor e cor da campanha valem no lugar dos da vertical', () => {
  const c = camp({ vertical_id: 'energia', plano: { tipo: 'proprio', publico: 'x', dor: 'cadastro desatualizado', oferta: 'Conversa sobre o projeto' }, prospeccao: { cargos: 'Gerente de Cadastro, Diretor Comercial; Gerente de Faturamento', setor: 'utilities', palavras: 'energia elétrica', local: 'Brazil', tema: 'higienização de cadastro', cor: '#E85D04' } });
  const al = alvoDaCampanha(c, pb, ANGULOS);
  assert.deepEqual(al.cargos, ['Gerente de Cadastro', 'Diretor Comercial', 'Gerente de Faturamento']); assert.equal(al.setor, 'utilities'); assert.equal(al.local, 'Brazil');
  assert.equal(al.tematica, true); assert.equal(al.completo, true); assert.deepEqual(al.falta, [], 'campanha temática não exige ângulo do Playbook'); assert.equal(al.cor, '#E85D04');
  const t = tagDe(al); assert.equal(t.cor, '#E85D04'); assert.equal(t.tema, 'higienização de cadastro'); assert.equal(t.oferta, 'Conversa sobre o projeto');
  const b = briefingDaTag(t); assert.match(b, /PROSPECÇÃO POR TEMA/); assert.match(b, /higienização de cadastro/); assert.match(b, /Conversa sobre o projeto/); assert.match(b, /nem número de resolução/);
});
test('limparProspeccao recusa cor fora da paleta e devolve null quando vazio', () => {
  assert.equal(limparProspeccao({}), null); assert.equal(limparProspeccao(null), null);
  assert.equal(limparProspeccao({ tema: 'x', cor: 'red;background:url(x)' }).cor, null); assert.equal(limparProspeccao({ tema: 'x', cor: CORES_CAMPANHA[1][0] }).cor, CORES_CAMPANHA[1][0]);
  assert.equal(limparProspeccao({ cargos: Array.from({ length: 30 }, (_, i) => 'Cargo ' + i) }).cargos.length, 14);
});
test('campanha sem prospecção por tema continua como antes', () => { const al = alvoDaCampanha(camp({ vertical_id: 'energia' }), pb, ANGULOS); assert.equal(al.tematica, false); assert.equal(al.cor, null); assert.equal(tagDe(al).cor, undefined); assert.match(briefingDaTag(tagDe(al)), /CAMPANHA DE ORIGEM/); });
