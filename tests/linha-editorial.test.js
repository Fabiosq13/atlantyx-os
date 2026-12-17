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
// ── v3.760: várias linhas ao mesmo tempo ──
import { LINHAS_PADRAO, LINHA_OS, normalizarLinhas, linhaDoSlot, linhaDoTema, escolherFuturosMulti, aplicarMudanca } from '../lib/linha-editorial.js';
import { arteOrganicaSvg, TELAS_OS, telaParaTexto } from '../lib/arte-organica.js'; import fsT from 'node:fs';
const LS = normalizarLinhas(LINHAS_PADRAO);
test('padrão: um terço Barramento, um terço Atlantyx OS (com arte de tela), o resto Playbook', () => {
  assert.deepEqual(LS.map(l => [l.nome.split(' ')[0], l.pct, l.arte || '']), [['Barramento', 33, ''], ['Atlantyx', 34, 'tela']]);
  const c = { n: 0 }; for (let i = 0; i < 300; i++) { const l = linhaDoSlot(i, LS); const k = l ? l.nome : 'n'; c[k] = (c[k] || 0) + 1; }
  assert.equal(c[LS[0].nome], 99); assert.equal(c[LS[1].nome], 102); assert.equal(c.n, 99);
  const seq = [0, 1, 2, 3, 4, 5].map(i => (linhaDoSlot(i, LS) || { nome: 'N' }).nome[0]).join(''); assert.equal(new Set(seq.slice(0, 3)).size, 3, 'três posts seguidos = três linhas diferentes');
  assert.equal(linhaDoSlot(5, []), null); assert.equal(linhaDoSlot(-3, LS) === undefined, false); });
test('tema do post identifica a linha; briefing do Atlantyx OS fala do produto e dos limites', () => {
  const t = temaDaLinha(LINHA_OS, 2); assert.equal(linhaDoTema(t, LS).nome, 'Atlantyx OS'); assert.equal(linhaDoTema(temaDaLinha(LS[0], 1), LS).nome, LS[0].nome); assert.equal(linhaDoTema('tema do playbook', LS), null); assert.equal(linhaDoTema(MARCA + ' "linha que não existe mais"', LS), null);
  assert.match(t, /Atlantyx OS/); assert.match(t, /SEM números de resultado e SEM citar nome de cliente/); assert.ok(t.length <= 1900); });
test('normalizarLinhas: tira repetida e inativa, e a soma nunca passa de 100', () => {
  const r = normalizarLinhas([{ nome: 'A', pct: 70, briefing: 'x' }, { nome: 'a', pct: 10, briefing: 'y' }, { nome: 'B', pct: 50, briefing: 'z' }, { nome: 'C', pct: 20, briefing: 'w' }, { nome: 'D', pct: 0, briefing: 'v' }, { nome: 'E', pct: 10 }]);
  assert.deepEqual(r.map(l => [l.nome, l.pct]), [['A', 70], ['B', 30]]); assert.deepEqual(normalizarLinhas(null), []); });
test('posts futuros: de 50/50 para um terço cada, tirando o excesso da linha antiga e das normais', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: 'p' + i, data: '2026-12-' + (18 + Math.floor(i / 3)), hora: ['08:30', '12:15', '17:30'][i % 3], tema: i % 2 ? temaDaLinha(LS[0], i) : 'playbook' }));
  const E = escolherFuturosMulti(rows, LS); assert.equal(E.total, 12); assert.deepEqual(E.linhas.map(l => [l.ja, l.alvo]), [[6, 4], [0, 4]]); assert.equal(E.escolhidos.length, 4); assert.ok(E.escolhidos.every(e => e.linha.nome === 'Atlantyx OS'));
  const eram = E.escolhidos.map(e => linhaDoTema(e.row.tema, LS) ? 'B' : 'N').sort().join(''); assert.equal(eram, 'BBNN'); assert.equal(new Set(E.escolhidos.map(e => e.row.id)).size, 4);
  for (const e of E.escolhidos) e.row.tema = temaDaLinha(e.linha, 0); assert.equal(escolherFuturosMulti(rows, LS).escolhidos.length, 0, 'aplicado uma vez, não sobra nada a converter');
  assert.equal(escolherFuturosMulti([], LS).escolhidos.length, 0); assert.equal(escolherFuturosMulti(rows, []).escolhidos.length, 0); });
test('mudança pelo chat: altera a linha de mesmo nome, recusa soma acima de 100, desliga uma ou todas', () => {
  const a = aplicarMudanca(LS, { nome: 'Atlantyx OS', pct: 40, briefing: 'nova diretriz' }); assert.deepEqual(a.linhas.map(l => [l.nome.split(' ')[0], l.pct]), [['Barramento', 33], ['Atlantyx', 40]]); assert.equal(a.linhas[1].arte, 'tela', 'mantém a arte de tela');
  assert.throws(() => aplicarMudanca(LS, { nome: 'Terceira', pct: 50, briefing: 'x' }), /somariam 117%/); assert.equal(aplicarMudanca(LS, { nome: 'Terceira', pct: 30, briefing: 'x' }).linhas.length, 3);
  assert.deepEqual(aplicarMudanca(LS, { desligar: true, nome: 'atlantyx os' }).linhas.map(l => l.nome), [LS[0].nome]); assert.deepEqual(aplicarMudanca(LS, { desligar: true }).linhas, []);
  assert.throws(() => aplicarMudanca(LS, { nome: 'Sem texto', pct: 10 }), /diretriz/); assert.equal(extrairLinha('<linha_editorial nome="Atlantyx OS" pct="0"></linha_editorial>').linha.nome, 'Atlantyx OS'); });
test('arte "tela": devolve a área da tela dentro da moldura, acima da faixa do QR, para qualquer tamanho de manchete', () => {
  assert.ok(TELAS_OS.length >= 5); for (const t of TELAS_OS) assert.ok(fsT.existsSync(new URL('../api/fonts/telas/' + t + '.jpg', import.meta.url)), t); const qr = Array.from({ length: 25 }, () => Array(25).fill(true));
  for (const titulo of ['Atlantyx OS', 'Atlantyx OS: **sua empresa inteira** numa tela, com IA', 'Atlantyx OS: ' + 'agentes de IA que executam as rotinas da empresa '.repeat(4)]) for (const q of [qr, null]) {
    const a = arteOrganicaSvg({ layout: 'tela', titulo, qr: q }, { variacao: 1 }); assert.equal(a.layout, 'tela'); assert.ok(a.tela.w === 916 && a.tela.h >= 200 && a.tela.x === 82, JSON.stringify(a.tela)); assert.ok(a.tela.y + a.tela.h <= (q ? 880 : 950), 'não invade o rodapé'); assert.match(a.svg, /tela de demonstração/); }
  assert.equal(arteOrganicaSvg({ layout: 'oferta' }).tela, null); });
test('a tela da arte acompanha o assunto do post', () => { assert.equal(telaParaTexto('O funil de vendas anda sozinho'), 'os-funil'); assert.equal(telaParaTexto('Fluxo de caixa futuro sob controle'), 'os-caixa'); assert.equal(telaParaTexto('Atlantyx OS: agentes de IA que executam as rotinas'), 'os-inicio'); assert.equal(telaParaTexto('Decisão com os números do dia'), 'os-indicadores'); assert.ok(TELAS_OS.includes(telaParaTexto('texto sem assunto', 7))); assert.ok(TELAS_OS.includes(telaParaTexto(null))); });
