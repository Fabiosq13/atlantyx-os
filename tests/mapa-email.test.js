// v3.701 — Mapa de Oportunidades por e-mail (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapaParaEmail, emailValido } from '../lib/mapa-email.js';

test('converte o mapa de WhatsApp em e-mail formal', () => {
  const zap = 'Olá Maria, aqui é da Atlantyx. Segue o seu *Mapa de Oportunidades com IA* para a Empresa Exemplo:\n\n*1. Painel de indicadores*\nPonto de atenção: dado espalhado\nComo ajuda: junta tudo\n\nQuer que eu reserve um horário?';
  const r = mapaParaEmail(zap, { name: 'Maria Silva', company: 'Empresa Exemplo' });
  assert.equal(r.assunto, 'Seu Mapa de Oportunidades com IA — Empresa Exemplo');
  assert.ok(r.corpo.startsWith('Prezado(a) Maria,\n\nConforme solicitado em nosso site, segue o seu Mapa de Oportunidades com IA para a Empresa Exemplo:'));
  assert.ok(!r.corpo.includes('*')); assert.ok(/1\. Painel de indicadores/.test(r.corpo)); assert.ok(/Atenciosamente,$/.test(r.corpo));   // a assinatura (imagem padrão) é anexada no envio
});
test('sem texto não gera e-mail; valida endereço', () => {
  assert.equal(mapaParaEmail('', {}), null);
  assert.ok(emailValido('a@exemplo.com')); assert.ok(!emailValido('sem-arroba')); assert.ok(!emailValido(''));
});
test('v3.708: a imagem da assinatura padrão é um PNG válido', async () => {
  const { ASSINATURA_PNG_BASE64, ASSINATURA_LARGURA } = await import('../lib/assinatura-img.js'); const b = Buffer.from(ASSINATURA_PNG_BASE64, 'base64');
  assert.equal(b.subarray(1, 4).toString(), 'PNG'); assert.ok(b.length > 5000 && b.length < 80000); assert.equal(ASSINATURA_LARGURA, 520);
});
test('v3.710: com apresentação, o e-mail do Mapa leva o link dela', () => {
  const r = mapaParaEmail('Olá Ana, aqui é da Atlantyx. Segue o seu *Mapa de Oportunidades com IA* para a Beta:\n\n*1. Painel*\nComo ajuda: x', { name: 'Ana' }, 'Beta', 'https://exemplo.app/a/abc123456789');
  assert.match(r.corpo, /apresentação curta da Atlantyx para a Beta[^\n]*\nhttps:\/\/exemplo\.app\/a\/abc123456789/); assert.ok(/Atenciosamente,$/.test(r.corpo));
});
