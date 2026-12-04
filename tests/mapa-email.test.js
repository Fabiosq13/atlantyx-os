// v3.701 — Mapa de Oportunidades por e-mail (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapaParaEmail, emailValido } from '../lib/mapa-email.js';

test('converte o mapa de WhatsApp em e-mail formal', () => {
  const zap = 'Olá Maria, aqui é da Atlantyx. Segue o seu *Mapa de Oportunidades com IA* para a Empresa Exemplo:\n\n*1. Painel de indicadores*\nPonto de atenção: dado espalhado\nComo ajuda: junta tudo\n\nQuer que eu reserve um horário?';
  const r = mapaParaEmail(zap, { name: 'Maria Silva', company: 'Empresa Exemplo' });
  assert.equal(r.assunto, 'Seu Mapa de Oportunidades com IA — Empresa Exemplo');
  assert.ok(r.corpo.startsWith('Prezado(a) Maria,\n\nConforme solicitado em nosso site, segue o seu Mapa de Oportunidades com IA para a Empresa Exemplo:'));
  assert.ok(!r.corpo.includes('*')); assert.ok(/1\. Painel de indicadores/.test(r.corpo)); assert.ok(/Atenciosamente,\n\nEquipe Atlantyx\nwww\.atlantyx\.io$/.test(r.corpo));
});
test('sem texto não gera e-mail; valida endereço', () => {
  assert.equal(mapaParaEmail('', {}), null);
  assert.ok(emailValido('a@exemplo.com')); assert.ok(!emailValido('sem-arroba')); assert.ok(!emailValido(''));
});
