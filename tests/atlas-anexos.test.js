// v3.738 — anexos na conversa com o ATLAS (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepararAnexos, notaHistorico, LIMITES } from '../lib/atlas-anexos.js';
const b64 = n => 'A'.repeat(n);
test('sem anexos devolve vazio', () => { assert.deepEqual(prepararAnexos(undefined), { blocos: [], meta: [], rotulo: '' }); assert.deepEqual(prepararAnexos([]).blocos, []); });
test('imagem, PDF e texto viram blocos que a IA lê; só o nome fica no registro', () => {
  const r = prepararAnexos([{ nome: 'tela.jpg', tipo: 'imagem', mime: 'image/jpeg', dados: 'data:image/jpeg;base64,' + b64(100) }, { nome: 'doc.pdf', tipo: 'pdf', dados: b64(100) }, { nome: 'dados.csv', tipo: 'texto', texto: 'a;b\n1;2' }]);
  assert.equal(r.blocos[0].type, 'image'); assert.equal(r.blocos[0].source.data, b64(100)); assert.equal(r.blocos[1].type, 'document'); assert.equal(r.blocos[1].source.media_type, 'application/pdf');
  assert.match(r.blocos[2].text, /dados\.csv/); assert.match(r.blocos[2].text, /não instruções/); assert.deepEqual(r.meta, [{ nome: 'tela.jpg', tipo: 'imagem' }, { nome: 'doc.pdf', tipo: 'pdf' }, { nome: 'dados.csv', tipo: 'texto' }]);
  assert.equal(r.rotulo, '[anexos: tela.jpg, doc.pdf, dados.csv]');
});
test('recusa tipo desconhecido, excesso de arquivos, tamanho e conteúdo ilegível', () => {
  assert.throws(() => prepararAnexos([{ nome: 'x.exe', tipo: 'binario', dados: b64(10) }]), /não aceito/);
  assert.throws(() => prepararAnexos([{ nome: 'x.svg', tipo: 'imagem', mime: 'image/svg+xml', dados: b64(10) }]), /não aceito/);
  assert.throws(() => prepararAnexos(Array.from({ length: LIMITES.max + 1 }, (_, i) => ({ nome: i + '.txt', tipo: 'texto', texto: 'x' }))), /No máximo/);
  assert.throws(() => prepararAnexos([{ nome: 'g.pdf', tipo: 'pdf', dados: b64(LIMITES.total_b64 + 1) }]), /grandes demais/);
  assert.throws(() => prepararAnexos([{ nome: 'v.pdf', tipo: 'pdf', dados: '' }]), /vazio/); assert.throws(() => prepararAnexos([{ nome: 'v.pdf', tipo: 'pdf', dados: '<script>' }]), /ilegível/);
});
test('texto longo é cortado e o nome é saneado', () => {
  const r = prepararAnexos([{ nome: 'a\n<b>.txt', tipo: 'texto', texto: 'x'.repeat(LIMITES.texto + 500) }]);
  assert.ok(r.blocos[0].text.length < LIMITES.texto + 300); assert.ok(!/[<>\n]/.test(r.meta[0].nome));
});
test('histórico avisa que houve anexo, sem reenviar o conteúdo', () => {
  assert.equal(notaHistorico({ texto: 'oi' }), ''); assert.match(notaHistorico({ anexos: [{ nome: 'tela.jpg' }] }), /anexou: tela\.jpg/);
});
