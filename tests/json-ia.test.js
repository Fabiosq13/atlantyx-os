// v3.704 — leitura do JSON da IA com pesquisa na web (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { textoDosBlocos, jsonDaIA } from '../lib/json-ia.js';

test('blocos partidos por citação são colados sem quebra de linha', () => {
  const content = [{ type: 'server_tool_use' }, { type: 'text', text: '{"empresa":"Empresa Exemplo","resumo":"Atua em ' }, { type: 'text', text: 'bebidas', citations: [{}] }, { type: 'text', text: ' no Brasil.","oportunidades":[{"solucao":"Painel"}]}' }];
  const a = jsonDaIA(textoDosBlocos(content)); assert.equal(a.resumo, 'Atua em bebidas no Brasil.'); assert.equal(a.oportunidades.length, 1);
});
test('quebra de linha dentro de um texto é consertada; texto antes e depois do JSON é ignorado', () => {
  const a = jsonDaIA('Segue a análise:\n```json\n{"empresa":"X","resumo":"linha 1\nlinha 2","dores":["a \\"b\\" c"]}\n```\nfim');
  assert.equal(a.resumo, 'linha 1 linha 2'); assert.equal(a.dores[0], 'a "b" c');
});
test('sem JSON devolve nulo', () => { assert.equal(jsonDaIA('não achei nada'), null); assert.equal(jsonDaIA(''), null); assert.equal(jsonDaIA('{"a":'), null); });
