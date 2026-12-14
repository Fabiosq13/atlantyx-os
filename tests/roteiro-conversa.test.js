import test from 'node:test'; import assert from 'node:assert/strict';
import { conversaLimpar, CONVERSA_MAX } from '../lib/estrategia-roteiro.js';
test('conversa: vazia ou inválida devolve lista vazia', () => { assert.deepEqual(conversaLimpar(null), []); assert.deepEqual(conversaLimpar([{ role: 'user', content: '  ' }]), []); assert.deepEqual(conversaLimpar([{ role: 'assistant', content: 'oi' }]), []); });
test('conversa: papel desconhecido vira fundador e falas seguidas do mesmo papel se juntam', () => {
  const c = conversaLimpar([{ role: 'system', content: 'a' }, { role: 'user', content: 'b' }, { role: 'assistant', content: 'c' }, { role: 'user', content: 'd' }]);
  assert.deepEqual(c.map(m => m.role), ['user', 'assistant', 'user']); assert.equal(c[0].content, 'a\n\nb'); });
test('conversa: termina sempre numa fala do fundador e começa por uma', () => {
  const c = conversaLimpar([{ role: 'assistant', content: 'x' }, { role: 'user', content: 'p' }, { role: 'assistant', content: 'r' }]);
  assert.deepEqual(c, [{ role: 'user', content: 'x'.length ? 'p' : '' }].slice(0, 1)); });
test('conversa: limita tamanho e quantidade de falas', () => {
  const L = []; for (let i = 0; i < 40; i++) L.push({ role: i % 2 ? 'assistant' : 'user', content: 'm' + i + 'z'.repeat(9000) }); L.push({ role: 'user', content: 'fim' });
  const c = conversaLimpar(L); assert.ok(c.length <= CONVERSA_MAX.falas); assert.equal(c[0].role, 'user'); assert.equal(c[c.length - 1].content, 'fim'); assert.ok(c.every(m => m.content.length <= CONVERSA_MAX.chars)); });
