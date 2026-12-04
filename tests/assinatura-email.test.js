// v3.711 — assinatura em imagem: separa o texto da assinatura do corpo (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { separarAssinatura } from '../lib/assinatura-email.js';
import { ASSINATURAS } from '../lib/assinatura-img.js';

test('corta a assinatura em texto depois do fecho', () => {
  const r = separarAssinatura('Prezada Maria,\n\nTexto do e-mail.\n\nAtenciosamente,\n\nVendedor Teste\nvendedor@exemplo.com.br\nwww.exemplo.com.br');
  assert.equal(r.cabeca, 'Prezada Maria,\n\nTexto do e-mail.\n\nAtenciosamente,'); assert.equal(r.tinhaAssinatura, true);
});
test('fecho sem assinatura e corpo sem fecho ficam inteiros', () => {
  assert.deepEqual(separarAssinatura('Olá.\n\nAtenciosamente,'), { cabeca: 'Olá.\n\nAtenciosamente,', tinhaAssinatura: false });
  assert.deepEqual(separarAssinatura('Olá.\nSem fecho.'), { cabeca: 'Olá.\nSem fecho.', tinhaAssinatura: false });
});
test('não corta quando depois do fecho vem texto de verdade', () => {
  const c = 'Olá.\n\nAtenciosamente,\n\nPS: aproveito para dizer que na próxima semana estarei em viagem e respondo com atraso.'; assert.equal(separarAssinatura(c).cabeca, c);
});
test('há uma imagem para o Fabio e outra para o vendedor', () => {
  for (const k of ['fabio', 'ademir']) { const b = Buffer.from(ASSINATURAS[k].png, 'base64'); assert.equal(b.subarray(1, 4).toString(), 'PNG'); assert.ok(ASSINATURAS[k].texto.includes('atlanteam.com.br')); }
  assert.notEqual(ASSINATURAS.fabio.png, ASSINATURAS.ademir.png);
});
