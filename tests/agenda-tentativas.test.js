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
