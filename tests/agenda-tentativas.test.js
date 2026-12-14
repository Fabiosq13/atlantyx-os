// v3.742 — o agente agendado só fecha o dia quando termina bem (ou esgota 3 tentativas)
import test from 'node:test';
import assert from 'node:assert/strict';
import { vencido, marcarInicio, marcarFim, TENT_DIA } from '../lib/atlas-itens.js';
const item = () => ({ estado: 'publicado', agenda: { freq: 'diaria', hora: 7, ativa: true, ultimo: null } });
const as = h => new Date(`2026-12-11T${String(h + 3).padStart(2, '0')}:05:00Z`);   // hora de Brasília
test('falha ou corte no meio: tenta de novo na hora seguinte, até 3 vezes', () => {
  const it = item(); assert.equal(vencido(it, as(7)), true);
  assert.equal(marcarInicio(it, as(7)), 1); assert.equal(vencido(it, as(7)), false, 'acabou de começar: não dispara em paralelo');
  assert.equal(vencido(it, as(8)), true, 'execução cortada (sem desfecho) é refeita na hora seguinte');
  assert.equal(marcarInicio(it, as(8)), 2); assert.equal(marcarFim(it, { erro: 'a IA demorou' }, as(8)), false); assert.equal(vencido(it, as(9)), true);
  assert.equal(marcarInicio(it, as(9)), TENT_DIA); assert.equal(marcarFim(it, { erro: 'de novo' }, as(9)), true, '3ª falha fecha o dia'); assert.equal(vencido(it, as(10)), false);
});
test('sucesso fecha o dia na primeira', () => { const it = item(); marcarInicio(it, as(7)); assert.equal(marcarFim(it, {}, as(7)), true); assert.equal(vencido(it, as(8)), false); });
test('dia seguinte zera as tentativas', () => { const it = item(); for (const h of [7, 8, 9]) { marcarInicio(it, as(h)); marcarFim(it, { erro: 'x' }, as(h)); }
  const amanha = new Date('2026-12-12T10:05:00Z'); assert.equal(vencido(it, amanha), true); assert.equal(marcarInicio(it, amanha), 1); });

// v3.745 — ajuste de texto não tira mais o agente de produção; o que o defeito parou volta sozinho
import { reimplantarParados } from '../lib/atlas-itens.js';
test('v3.745: agente parado pelo defeito volta à produção; quem foi tirado por decisão de alguém fica como está', () => {
  const base = (o = {}) => ({ id: 'a', tipo: 'agente', estado: 'rascunho', titulo: 'Agente sintético', criado_por: 'fundador', agenda: { freq: 'diaria', hora: 7, ativa: true }, autocampanha: true,
    log: [{ em: '2026-11-20T10:00:00Z', por: 'fundador', acao: 'publicou', detalhe: 'implantado pelo chat' }, { em: '2026-12-06T19:00:00Z', por: 'ATLAS', acao: 'voltou a rascunho', detalhe: 'o texto mudou (era publicado); teste de novo antes de implantar' }, { em: '2026-12-06T19:00:00Z', por: 'ATLAS', acao: 'ajustou', detalhe: 'x' }], ...o });
  const L = [base(), base({ id: 'b', log: [...base().log, { em: '2026-12-07T10:00:00Z', por: 'fundador', acao: 'desfez', detalhe: 'voltou de publicado para rascunho' }] }), base({ id: 'c', agenda: { freq: 'diaria', hora: 7, ativa: false } }),
    base({ id: 'd', autocampanha: false, criado_por: 'analista' }), base({ id: 'e', autocampanha: false }), base({ id: 'f', log: [{ em: '2026-12-06T19:00:00Z', por: 'ATLAS', acao: 'voltou a rascunho', detalhe: 'o texto mudou (era teste)' }] })];
  const f = reimplantarParados(L, '2026-12-14T15:00:00Z');
  assert.deepEqual(f.map(x => x.id), ['a', 'e']); assert.equal(f[0].parado_desde, '2026-12-06');
  assert.equal(L[0].estado, 'publicado'); assert.equal(L[0].publicado_por, 'fundador'); assert.equal(L[0].log.at(-1).acao, 'reimplantado');
  assert.equal(L[1].estado, 'rascunho', 'tirado por decisão de alguém'); assert.equal(L[2].estado, 'rascunho', 'agenda desligada'); assert.equal(L[3].estado, 'rascunho', 'quem implantou não é quem criou'); assert.equal(L[5].estado, 'rascunho', 'nunca foi implantado');
  assert.deepEqual(reimplantarParados(L), [], 'idempotente');
});
