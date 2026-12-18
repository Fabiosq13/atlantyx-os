// v3.764: a Vercel recusa o deploy quando "functions" do vercel.json passa de 50 entradas (foi o que travou os deploys da v3.759 à v3.763).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const apis = readdirSync(new URL('../api/', import.meta.url)).filter(f => f.endsWith('.js')).map(f => 'api/' + f);
const casa = (padrao, arq) => new RegExp('^' + padrao.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$').test(arq);

test('vercel.json: no máximo 50 entradas em functions', () => {
  assert.ok(Object.keys(cfg.functions).length <= 50, 'junte funções de mesma configuração num padrão com * antes de criar outra entrada');
});
test('vercel.json: toda entrada de functions aponta para arquivo que existe', () => {
  for (const k of Object.keys(cfg.functions)) assert.ok(apis.some(a => casa(k, a)), k + ' não casa com nenhum arquivo de api/');
});
test('vercel.json: as três APIs s1 continuam com 300 s', () => {
  for (const a of ['api/s1-data.js', 'api/s1-intel.js', 'api/s1-strategy.js']) {
    const k = Object.keys(cfg.functions).find(p => casa(p, a)); assert.equal(cfg.functions[k]?.maxDuration, 300, a);
  }
});
test('vercel.json: toda rotina agendada aponta para uma API que existe', () => {
  for (const c of cfg.crons) assert.ok(apis.includes(c.path.split('?')[0].replace(/^\//, '') + '.js'), c.path);
});
