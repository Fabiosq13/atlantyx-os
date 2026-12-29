// Estratégia › Mapa estratégico (v3.791) — regras puras.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAPA_PADRAO, TIPOS, LARG, ALT, mapaLimpo, mapaOuPadrao, vizinhos, lacunas, resumoTexto, respostaIA, aplicarSugestao, MAX_NOS } from '../lib/mapa-estrategico.js';

test('desenho inicial: ids únicos, tudo dentro da folha, ligações válidas e nenhuma caixa sobreposta', () => {
  const m = MAPA_PADRAO, ids = m.nos.map(n => n.id); assert.equal(new Set(ids).size, ids.length); assert.ok(m.nos.length >= 15 && m.ligacoes.length >= 30);
  for (const n of m.nos) { assert.ok(TIPOS[n.tipo], n.id); assert.ok(n.x >= 60 && n.x <= LARG - 60 && n.y >= 40 && n.y <= ALT - 40, n.id + ' fora da folha'); }
  for (const l of m.ligacoes) { assert.ok(ids.includes(l.de) && ids.includes(l.para) && l.de !== l.para, l.de + '>' + l.para); assert.ok(l.texto.length <= 70); }
  assert.equal(new Set(m.ligacoes.map(l => l.de + '>' + l.para)).size, m.ligacoes.length);
  for (let i = 0; i < m.nos.length; i++) for (let j = i + 1; j < m.nos.length; j++) { const a = m.nos[i], b = m.nos[j]; assert.ok(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) >= 70, a.id + ' sobre ' + b.id); }
  assert.deepEqual(mapaLimpo(m).nos.length, m.nos.length); assert.equal(mapaLimpo(m).ligacoes.length, m.ligacoes.length);
  assert.equal(m.nos.filter(n => n.tipo === 'nucleo').length, 1); assert.ok(m.nos.some(n => n.tipo === 'meta'));
});

test('desenho inicial: todo bloco entrega ou recebe algo e as telas ligadas existem no menu', () => {
  const m = mapaLimpo(MAPA_PADRAO); const soltos = lacunas(m).filter(x => x.tipo === 'solto'); assert.deepEqual(soltos, []);
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const n of m.nos) if (n.tela) assert.ok(html.includes("nav('" + n.tela + "'"), n.id + ' aponta para a tela ' + n.tela + ', que não está no menu');
});

test('limpeza: descarta lixo, corta tamanhos, prende coordenadas e ignora ligação inválida ou repetida', () => {
  const m = mapaLimpo({ nos: [{ id: 'a', nome: '  Bloco <b>A</b>  ', tipo: 'xyz', x: -50, y: 99999, tela: 'nav(1)', nota: 'n'.repeat(999) }, { id: 'a', nome: 'repetido' }, { id: 'B!', nome: 'id ruim' }, { id: 'b', nome: '' }, { id: 'c', nome: 'C', tipo: 'meta', x: 300, y: 300, tela: 's1placar' }],
    ligacoes: [{ de: 'a', para: 'c', texto: 'entrega' }, { de: 'a', para: 'c', texto: 'de novo' }, { de: 'a', para: 'a', texto: 'x' }, { de: 'a', para: 'zz', texto: 'x' }, { de: 'c', para: 'a', texto: '' }] });
  assert.deepEqual(m.nos.map(n => n.id), ['a', 'c']); assert.equal(m.nos[0].nome, 'Bloco b A /b'); assert.equal(m.nos[0].tipo, 'ativo'); assert.equal(m.nos[0].x, 60); assert.equal(m.nos[0].y, ALT - 40);
  assert.equal(m.nos[0].tela, ''); assert.equal(m.nos[0].nota.length, 240); assert.equal(m.nos[1].tela, 's1placar'); assert.deepEqual(m.ligacoes, [{ de: 'a', para: 'c', texto: 'entrega' }]);
  assert.equal(mapaOuPadrao(null).nos.length, MAPA_PADRAO.nos.length); assert.equal(mapaOuPadrao({ nos: [] }).nos.length, MAPA_PADRAO.nos.length); assert.equal(mapaOuPadrao(m).nos.length, 2);
  assert.equal(mapaLimpo({ nos: Array.from({ length: 90 }, (_, i) => ({ id: 'n' + i, nome: 'N' + i })) }).nos.length, MAX_NOS);
});

test('vizinhos e lacunas: o que entrega, o que recebe e os pontos soltos', () => {
  const m = mapaLimpo({ nos: [{ id: 'a', nome: 'A', tipo: 'canal', tela: 't1' }, { id: 'b', nome: 'B', tipo: 'oferta', tela: 't2' }, { id: 'c', nome: 'C', tipo: 'canal' }], ligacoes: [{ de: 'a', para: 'b', texto: 'leads' }] });
  assert.deepEqual(vizinhos(m, 'a'), { entrega: [{ id: 'b', nome: 'B', texto: 'leads' }], recebe: [] }); assert.deepEqual(vizinhos(m, 'b').recebe, [{ id: 'a', nome: 'A', texto: 'leads' }]);
  const l = lacunas(m).map(x => x.id + ':' + x.tipo); assert.deepEqual(l.sort(), [':sem_meta', 'a:sem_entrada', 'b:sem_saida', 'c:sem_tela', 'c:solto']);
  const r = resumoTexto(m); assert.ok(r.includes('A [a] → B [b]: leads')); assert.ok(r.includes('- c · Canal · C'));
});

test('IA: aceita JSON inteiro, embrulhado ou cortado, e só deixa passar sugestão que cabe no mapa', () => {
  const m = mapaLimpo(MAPA_PADRAO);
  const r = respostaIA('```json\n' + JSON.stringify({ resposta: 'A recorrência vem de dois lugares.', sugestoes: [{ acao: 'ligar', de: 'parc', para: 'iac', texto: 'revenda da assinatura' }, { acao: 'ligar', de: 'aloc', para: 'caixa', texto: 'já existe' }, { acao: 'ligar', de: 'x', para: 'iac', texto: 'bloco inexistente' }, { acao: 'criar', nome: 'Programa de indicação', tipo: 'canal', nota: 'n' }, { acao: 'apagar', id: 'os' }] }) + '\n```', m);
  assert.equal(r.resposta, 'A recorrência vem de dois lugares.'); assert.deepEqual(r.sugestoes.map(s => s.acao + ':' + (s.de || s.nome)), ['ligar:parc', 'criar:Programa de indicação']);
  assert.equal(respostaIA('Texto antes {"resposta":"ok","sugestoes":[]} depois', m).resposta, 'ok');
  const cortado = respostaIA('{"resposta":"Primeira linha.\\nSegunda linha com \\"aspas\\" e sem fim', m); assert.equal(cortado.resposta, 'Primeira linha.\nSegunda linha com "aspas" e sem fim'); assert.deepEqual(cortado.sugestoes, []);
  assert.equal(respostaIA('Resposta em texto simples.', m).resposta, 'Resposta em texto simples.'); assert.match(respostaIA('', m).resposta, /Não consegui/);
});

test('aplicar sugestão: liga dois blocos ou cria um bloco novo dentro da folha, sem mexer no original', () => {
  const m = mapaLimpo(MAPA_PADRAO), n0 = m.ligacoes.length;
  const a = aplicarSugestao(m, { acao: 'ligar', de: 'parc', para: 'iac', texto: 'revenda' }); assert.equal(a.ligacoes.length, n0 + 1); assert.equal(m.ligacoes.length, n0);
  assert.equal(aplicarSugestao(a, { acao: 'ligar', de: 'parc', para: 'iac', texto: 'de novo' }).ligacoes.length, n0 + 1);
  const b = aplicarSugestao(m, { acao: 'criar', nome: 'Programa de indicação', tipo: 'canal', nota: 'x' }); assert.equal(b.nos.length, m.nos.length + 1); const novo = b.nos[b.nos.length - 1];
  assert.equal(novo.id, 'novo1'); assert.ok(novo.x >= 60 && novo.x <= LARG - 60 && novo.y >= 40 && novo.y <= ALT - 40); assert.equal(aplicarSugestao(b, { acao: 'criar', nome: 'Outro', tipo: 'ativo' }).nos.pop().id, 'novo2');
  assert.equal(aplicarSugestao(m, null).nos.length, m.nos.length);
});
