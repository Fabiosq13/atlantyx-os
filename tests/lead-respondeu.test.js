import test from 'node:test'; import assert from 'node:assert/strict';
import { leadRespondeu } from '../lib/floresta-resumo.js';
test('resumo da IARA sem conversa não conta como resposta', () => {
  assert.equal(leadRespondeu(''), false);
  assert.equal(leadRespondeu('[Resumo SDR Atlantyx]\nTemperatura: frio\nDor: \nDecisor: não\nInteresse: -\nPróximo passo: '), false);
  assert.equal(leadRespondeu('Temperatura: frio\nMotivo da última mudança de temperatura: mensagem enviada, lead não respondeu'), false);
  assert.equal(leadRespondeu('Primeiro contato enviado pelo WhatsApp. Aguardando resposta do lead.'), false);
  assert.equal(leadRespondeu('Temperatura: frio\nDor: não informado\nInteresse: não identificado\nPróximo passo: aguardando retorno'), false);
});
test('resumo com conteúdo de conversa conta como resposta', () => {
  assert.equal(leadRespondeu('Temperatura: morno\nDor: relatórios regulatórios montados à mão\nDecisor: sim\nInteresse: quer entender custo'), true);
  assert.equal(leadRespondeu('Temperatura: quente\nReunião: marcada\nData da reunião: 2026-12-03'), true);
  assert.equal(leadRespondeu('O lead respondeu que já tem fornecedor e pediu para falar no segundo semestre.'), true);
  assert.equal(leadRespondeu('Temperatura: frio\nObjeção: já tem fornecedor de dados\nPrazo: segundo semestre de 2027'), true);
});
