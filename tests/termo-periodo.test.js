// v3.753 — termo recorrente: mesmo número em meses diferentes não é duplicado (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mesDoPeriodo, mesmoTermo } from '../lib/termo-periodo.js';
test('lê o mês nos formatos usados no Período de Medição', () => {
  assert.equal(mesDoPeriodo('01/11/2026'), '2026-11'); assert.equal(mesDoPeriodo('01/11/2026\n'), '2026-11'); assert.equal(mesDoPeriodo('01/10/2026 a 31/10/2026'), '2026-10');
  assert.equal(mesDoPeriodo('novembro/2026'), '2026-11'); assert.equal(mesDoPeriodo('Nov/26'), '2026-11'); assert.equal(mesDoPeriodo('Outubro de 2026'), '2026-10'); assert.equal(mesDoPeriodo('11/2026'), '2026-11');
  assert.equal(mesDoPeriodo('2026-11-01'), '2026-11'); assert.equal(mesDoPeriodo('46327'), '2026-11', 'data do Excel em número'); assert.equal(mesDoPeriodo('março 2027'), '2027-03');
  assert.equal(mesDoPeriodo(''), null); assert.equal(mesDoPeriodo('a definir'), null); assert.equal(mesDoPeriodo(null), null); assert.equal(mesDoPeriodo('13/26'), null, 'parcela não é período');
});
test('mesmo número: meses diferentes = termos diferentes; mesmo mês ou mês ilegível = possível duplicado', () => {
  assert.equal(mesmoTermo('01/11/2026', '01/10/2026'), false); assert.equal(mesmoTermo('01/11/2026', 'novembro/2026'), true);
  assert.equal(mesmoTermo('01/11/2026', ''), true); assert.equal(mesmoTermo('', '01/10/2026'), true); assert.equal(mesmoTermo('01/11/2026', '01/11/2025'), false);
});
