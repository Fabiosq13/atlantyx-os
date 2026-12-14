// v3.739 — conserto automático de post sem imagem (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { elegivel, candidatoReparo, planoReparo, registrar, limiteSP, REPARO } from '../lib/fila-reparo.js';
import { arteOrganicaSvg } from '../lib/arte-organica.js';
const L = '2026-12-09T21:00', r = (o = {}) => ({ id: 'a', data: '2026-12-14', hora: '09:00', texto: 'post', status: 'pronto', metricool_id: 'm1', imagem_url: null, com_imagem: true, tipo: null, ...o });
test('elegível: futuro, com texto, sem imagem e fora de produção', () => {
  assert.equal(elegivel(r(), L), true);
  assert.equal(elegivel(r({ imagem_url: 'https://x/y.jpg' }), L), false); assert.equal(elegivel(r({ texto: null }), L), false);
  assert.equal(elegivel(r({ com_imagem: false }), L), false); assert.equal(elegivel(r({ tipo: 'story' }), L), false);
  assert.equal(elegivel(r({ data: '2026-12-09', hora: '20:30' }), L), false, 'dentro da folga de 2 h não mexe');
  assert.equal(elegivel(r({ metricool_id: null, status: 'pendente' }), L), false, 'em produção: a fila cuida');
  assert.equal(elegivel(r({ metricool_id: null, status: 'falhou', erro: 'Instagram exige imagem e este post ficou sem imagem' }), L), true);
  assert.equal(elegivel(r({ metricool_id: null, status: 'falhou', erro: 'interrompido durante o agendamento' }), L), false, 'falha de agendamento não é reenviada (evita duplicar)');
});
test('escolhe o mais próximo e respeita tentativas e intervalo', () => {
  const rows = [r({ id: 'b', data: '2026-12-15' }), r({ id: 'a' }), r({ id: 'c', data: '2026-12-14', hora: '12:00' })], agora = Date.parse('2026-12-09T22:00:00Z');
  assert.equal(candidatoReparo(rows, { limite: L, agoraMs: agora }).id, 'a');
  assert.equal(candidatoReparo(rows, { limite: L, agoraMs: agora, tent: { a: { n: 1, em: '2026-12-09T21:50:00Z' } } }).id, 'c', 'tentou há 10 min: espera');
  assert.equal(candidatoReparo(rows, { limite: L, agoraMs: agora, tent: { a: { n: 1, em: '2026-12-09T21:00:00Z' } } }).id, 'a', 'passou 30 min: tenta de novo');
  assert.equal(candidatoReparo(rows, { limite: L, agoraMs: agora, tent: { a: { n: REPARO.max, em: '2026-12-01T00:00:00Z' }, c: { n: 3, em: '2026-12-01T00:00:00Z' }, b: { n: 3, em: '2026-12-01T00:00:00Z' } } }), null, 'esgotou as 3 tentativas');
  assert.equal(candidatoReparo([], { limite: L }), null);
});
test('plano: no Metricool reagenda; falhou volta a agendar; rascunho só ganha a imagem', () => {
  assert.equal(planoReparo(r()), 'reagendar'); assert.equal(planoReparo(r({ metricool_id: null, status: 'falhou' })), 'agendar');
  assert.equal(planoReparo(r({ metricool_id: null, apenas_rascunho: false })), 'agendar'); assert.equal(planoReparo(r({ metricool_id: null, apenas_rascunho: true })), 'so_imagem');
});
test('registro de tentativas soma e guarda o erro', () => {
  let t = registrar({}, 'a', 'falhou x', '2026-12-09T22:00:00Z'); assert.deepEqual(t.a, { n: 1, em: '2026-12-09T22:00:00Z', erro: 'falhou x' });
  t = registrar(t, 'a', null, '2026-12-09T23:00:00Z'); assert.equal(t.a.n, 2); assert.equal(t.a.ok, true);
});
test('limite de horário sai no fuso de São Paulo com a folga', () => { assert.equal(limiteSP(new Date('2026-12-09T22:00:00Z')), '2026-12-09T21:00'); });
test('arte não quebra com caractere de controle no texto', () => {
  const a = arteOrganicaSvg({ layout: 'oferta', titulo: 'Onde a \u0000**IA\u0008 gera** resultado?', apoio: 'x\u001F', itens: ['A\u0001', 'B', 'C'], cta: 'Receber', tag: 'IA' }, { variacao: 1 });
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(a.svg));
});

// v3.745 — revisão de formato dos posts já programados
import { formatoAntigo, elegivelFormato, candidatoRevisao, textoNoFormato, idMidia, LINHA_IG } from '../lib/fila-reparo.js';
test('v3.745: formato antigo = foto do gerador, imagem de fora ou arte anterior ao modelo de oferta', () => {
  const M = { nova: { origem: 'arte-organica', criado_em: '2026-12-10T12:00:00Z' }, velha: { origem: 'arte-organica', criado_em: new Date('2026-12-05T12:00:00Z') }, foto: { origem: 'autocampanha', criado_em: '2026-12-10T12:00:00Z' } };
  assert.equal(idMidia('https://x.app/m/abc123.jpg'), 'abc123');
  assert.equal(formatoAntigo(r({ imagem_url: 'https://x/m/nova.jpg' }), M), false); assert.equal(formatoAntigo(r({ imagem_url: 'https://x/m/velha.jpg' }), M), true);
  assert.equal(formatoAntigo(r({ imagem_url: 'https://x/m/foto.jpg' }), M), true); assert.equal(formatoAntigo(r({ imagem_url: 'https://ideogram.ai/img/1.png' }), M), true);
  assert.equal(formatoAntigo(r({ imagem_url: 'https://x/m/sumiu.jpg' }), M), false, 'sem informação da mídia: não mexe'); assert.equal(formatoAntigo(r(), M), false);
  assert.equal(elegivelFormato(r({ imagem_url: 'https://x/m/foto.jpg' }), L, M), true); assert.equal(elegivelFormato(r({ imagem_url: 'https://x/m/foto.jpg', tipo: 'story' }), L, M), false);
  assert.equal(elegivelFormato(r({ imagem_url: 'https://x/m/foto.jpg', metricool_id: null, status: 'pendente' }), L, M), false, 'ainda em produção');
  assert.equal(elegivelFormato(r({ imagem_url: 'https://x/m/foto.jpg', data: '2026-12-09', hora: '20:00' }), L, M), false, 'em cima da hora não mexe');
});
test('v3.745: sem imagem vem antes; depois o programado no formato antigo, com tentativas próprias', () => {
  const M = { foto: { origem: 'autocampanha', criado_em: '2026-12-10T12:00:00Z' } }, agora = Date.parse('2026-12-09T22:00:00Z');
  const rows = [r({ id: 'f1', imagem_url: 'https://x/m/foto.jpg', data: '2026-12-13' }), r({ id: 's1', data: '2026-12-16' })];
  assert.deepEqual((({ it, motivo, chave }) => [it.id, motivo, chave])(candidatoRevisao(rows, { limite: L, midias: M, agoraMs: agora })), ['s1', 'sem_imagem', 's1']);
  assert.deepEqual((({ it, motivo, chave }) => [it.id, motivo, chave])(candidatoRevisao([rows[0]], { limite: L, midias: M, agoraMs: agora })), ['f1', 'formato', 'f:f1']);
  assert.equal(candidatoRevisao([rows[0]], { limite: L, midias: M, agoraMs: agora, tent: { 'f:f1': { n: 3, em: '2026-12-01T00:00:00Z' } } }), null);
});
test('v3.745: texto ganha a linha do Instagram só quando falta e o post vai para o Instagram', () => {
  assert.equal(textoNoFormato('Post.\n', '{linkedin,instagram}'), 'Post.\n' + LINHA_IG); assert.equal(textoNoFormato('Post', 'linkedin'), 'Post');
  assert.equal(textoNoFormato('Post\n' + LINHA_IG, 'instagram'), 'Post\n' + LINHA_IG);
});
test('v3.752: post programado com campos internos no texto é refeito e o texto sai limpo', () => {
  const M = { nova: { origem: 'arte-organica', criado_em: '2026-12-10T12:00:00Z' } }, sujo = 'Texto do post que termina aqui?",\n"angulo":"x",\n"oferta":"y",\n"imagem":"Aerial view."\n\n👉 Receba grátis: exemplo.app/q';
  assert.equal(elegivelFormato(r({ imagem_url: 'https://x/m/nova.jpg', texto: sujo }), L, M), true); assert.equal(elegivelFormato(r({ imagem_url: 'https://x/m/nova.jpg', texto: 'Texto limpo' }), L, M), false);
  assert.equal(textoNoFormato(sujo, 'linkedin'), 'Texto do post que termina aqui?\n\n👉 Receba grátis: exemplo.app/q');
});
