// v3.755 — linha editorial das campanhas (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { LINHA_PADRAO, normalizarLinha, usaLinha, temaDaLinha, escolherFuturos, extrairLinha, jaNaLinha, MARCA } from '../lib/linha-editorial.js';
test('50% = um sim, um não; outras porcentagens se espalham', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => usaLinha(i, 50)), [false, true, false, true, false, true]);
  assert.equal([...Array(100).keys()].filter(i => usaLinha(i, 30)).length, 30); assert.equal([...Array(9).keys()].filter(i => usaLinha(i, 100)).length, 9); assert.equal(usaLinha(3, 0), false);
});
test('tema da linha traz a diretriz, gira setor e assunto, e é reconhecível', () => {
  const t0 = temaDaLinha(LINHA_PADRAO, 0), t1 = temaDaLinha(LINHA_PADRAO, 1);
  assert.ok(t0.startsWith(MARCA)); assert.match(t0, /BARRAMENTO DE IA/); assert.match(t0, /Energia elétrica/); assert.match(t1, /farmacêutica/); assert.notEqual(t0, t1);
  assert.match(t0, /SEM números e SEM citar nome de cliente/); assert.ok(t0.length <= 1900); assert.equal(jaNaLinha({ tema: t0 }), true); assert.equal(jaNaLinha({ tema: 'outro' }), false);
});
test('posts futuros: converte só o que falta para chegar na porcentagem, espalhado', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ id: 'p' + i, data: '2026-12-' + (15 + Math.floor(i / 3)), hora: ['08:30', '12:15', '17:30'][i % 3], tema: 'playbook' }));
  const e = escolherFuturos(rows, 50); assert.equal(e.total, 10); assert.equal(e.alvo, 5); assert.equal(e.escolhidos.length, 5); assert.equal(new Set(e.escolhidos.map(r => r.id)).size, 5);
  rows[0].tema = MARCA + ' x'; rows[1].tema = MARCA + ' x'; const e2 = escolherFuturos(rows, 50); assert.equal(e2.ja, 2); assert.equal(e2.escolhidos.length, 3); assert.ok(e2.escolhidos.every(r => !jaNaLinha(r)));
  assert.equal(escolherFuturos(rows, 0).escolhidos.length, 0); assert.equal(escolherFuturos([], 50).escolhidos.length, 0);
});
test('bloco emitido pelo chat vira linha e some do texto', () => {
  const r = extrairLinha('Feito, vou aplicar.\n<linha_editorial pct="40" nome="IA no financeiro" setores="Bancos; Seguradoras" publico="CFO">Fale de fechamento contábil com IA.</linha_editorial>\nAviso quando terminar.');
  assert.equal(r.linha.pct, 40); assert.equal(r.linha.nome, 'IA no financeiro'); assert.deepEqual(r.linha.setores, ['Bancos', 'Seguradoras']); assert.match(r.linha.briefing, /fechamento/); assert.ok(!/linha_editorial/.test(r.limpo)); assert.match(r.limpo, /Feito, vou aplicar\./);
  assert.equal(extrairLinha('sem bloco').linha, null); assert.equal(extrairLinha('<linha_editorial pct="0"></linha_editorial>').linha.desligar, true);
  assert.equal(extrairLinha('<linha_editorial pct="50"></linha_editorial>').linha, null, 'sem diretriz não grava');
});
test('normalização limita a porcentagem e exige diretriz', () => { assert.equal(normalizarLinha({ pct: 250, briefing: 'x' }).pct, 100); assert.equal(normalizarLinha({ pct: 50 }), null); assert.equal(normalizarLinha(LINHA_PADRAO).ativa, true); assert.equal(normalizarLinha({ pct: 0, briefing: 'x' }).ativa, false); });
