import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
// uma ação repetida no mapa de ações faz a última vencer em silêncio (foi o que escondeu as marcas e os rascunhos da Floresta)
for (const arq of ['api/vendas.js', 'api/estrategia.js', 'api/financeiro.js']) test('sem ação repetida em ' + arq, () => {
  const s = fs.readFileSync(new URL('../' + arq, import.meta.url), 'utf8'), vistos = new Map(), rep = [];
  for (const m of s.matchAll(/^\s{4,6}([a-z][a-z0-9_]{3,}): (?:async )?\(\) =>/gm)) { if (vistos.has(m[1])) rep.push(m[1]); vistos.set(m[1], 1); }
  assert.deepEqual(rep, []);
});
test('e-mail padrão segue o modelo e propõe dia e horário', async () => { const TV = await import('../lib/time-vendas.js');
  const r = TV.emailPadrao({ card: { nome: 'Maria Silva', setor: 'Saneamento' }, vendedor: 'Ademir Souza', vendedor_email: 'v@exemplo.com.br' }, { janela_reuniao: 'quartas e quintas, entre 10h30 e 12h' });
  assert.ok(/^Prezado\(a\) Maria,/.test(r.corpo)); assert.ok(/Empresas de saneamento/.test(r.corpo)); assert.ok(/15 minutos/.test(r.corpo) && /quarta ou quinta-feira/.test(r.corpo)); assert.ok(/www\.atlanteam\.com\.br$/.test(r.corpo)); assert.ok(!/whats/i.test(r.corpo));
});
