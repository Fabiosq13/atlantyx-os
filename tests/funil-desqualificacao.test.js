import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
test('"Desqualificação" não entra no funil e reunião tem coluna própria', async () => {
  const s = fs.readFileSync(new URL('../api/financeiro.js', import.meta.url), 'utf8');
  const corpo = s.slice(s.indexOf('const _FN_MACROS'), s.indexOf('async function funilVendas')).replace('export const _fnDescartada', 'const _fnDescartada');
  const { _fnMacroDe, _fnDescartada, _FN_MACROS } = new Function(corpo + '; return { _fnMacroDe, _fnDescartada, _FN_MACROS };')();
  assert.ok(_fnDescartada('Desqualificação') && _fnDescartada('Descartado') && !_fnDescartada('Qualificação (SQL)'));
  assert.equal(_fnMacroDe({ nome: 'Qualificação (SQL)' }, 1, 6), 'm_qualificado');
  assert.equal(_fnMacroDe({ nome: '1ª Reunião Agendada' }, 2, 6), 'm_reuniao');
  assert.equal(_fnMacroDe({ nome: '2ª Reunião de Apresentação' }, 3, 6), 'm_reuniao');
  assert.deepEqual(_FN_MACROS.map(m => m.id), ['m_prospeccao', 'm_qualificado', 'm_reuniao', 'm_proposta', 'm_negociacao', 'm_ganho']);
});
