// v3.727: layout "oferta" da arte orgânica — manchete apoiada na oferta, painel ilustrativo por área (sem número) e botão de chamada
import test from 'node:test';
import assert from 'node:assert/strict';
import { arteOrganicaSvg, LAYOUTS } from '../lib/arte-organica.js';

const qr = Array.from({ length: 25 }, (_, i) => Array.from({ length: 25 }, (_, j) => (i + j) % 2 === 0));
test('oferta é o primeiro layout e desenha manchete, painel, botão e o rodapé com QR', () => {
  assert.equal(LAYOUTS[0], 'oferta');
  const a = arteOrganicaSvg({ layout: 'oferta', titulo: 'Onde a **IA gera resultado** na sua empresa?', apoio: 'Descubra as oportunidades na **sua empresa**.', itens: ['Vendas', 'Financeiro', 'Operações'], cta: 'Receber meu mapa', qr }, { variacao: 1 });
  assert.equal(a.layout, 'oferta');
  for (const t of ['gera', 'Oportunidades de IA por área', 'ilustração', 'Vendas', 'Financeiro', 'Operações', 'Prioritárias', 'Mapeadas', 'RECEBER MEU MAPA', 'APONTE A CÂMERA OU TOQUE NO LINK DA BIO']) assert.ok(a.svg.includes(t), 'falta: ' + t);
  assert.doesNotMatch(a.svg.replace(/<[^>]+>/g, ' '), /\b\d{2,}\b\s*(iniciativas|oportunidades)/i);   // nenhuma contagem inventada
});
test('sem campos e sem QR usa os padrões e não quebra', () => {
  const a = arteOrganicaSvg({ layout: 'oferta' }, { variacao: 2 });
  assert.ok(a.svg.includes('RECEBER MEU MAPA DE OPORTUNIDADES')); assert.ok(a.svg.includes('Atendimento')); assert.ok(!a.svg.includes('NaN'));
});
