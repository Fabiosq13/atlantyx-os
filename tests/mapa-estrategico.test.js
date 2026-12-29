// Estratégia › Mapa estratégico (v3.791) — regras puras.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { numerosLimpos, farol, farolBloco, quadroNumeros, numerosEmpresa } from '../lib/mapa-estrategico.js';
import { faltantes, mesclarPadrao, ideiasLimpas } from '../lib/mapa-estrategico.js';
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

test('produtos e serviços: o desenho inicial traz as linhas pedidas pelo fundador, sem nome de cliente', () => {
  const m = mapaLimpo(MAPA_PADRAO); const prod = m.nos.filter(n => n.tipo === 'produto').map(n => n.nome), serv = m.nos.filter(n => n.tipo === 'servico').map(n => n.nome);
  assert.ok(prod.includes('Produtos baseados em IA') && prod.includes('Produtos sem IA') && prod.includes('OS para clientes (white label)')); assert.ok(serv.includes('Projetos sob medida para grandes empresas'));
  for (const n of m.nos.filter(x => x.tipo === 'produto' || x.tipo === 'servico')) { const v = lacunas(m).filter(x => x.id === n.id && x.tipo !== 'sem_tela'); assert.deepEqual(v, [], n.id + ' ficou solto'); }
  assert.ok(!/jelta|cpfl|enel|caixa capitaliza|serviplas/i.test(JSON.stringify(MAPA_PADRAO)));
});

test('quem já salvou o mapa recebe os blocos novos sem perder o que mudou', () => {
  const antigo = mapaLimpo({ nos: MAPA_PADRAO.nos.filter(n => !/^(s_|p_)/.test(n.id)).map(n => (n.id === 'os' ? { ...n, nome: 'Meu nome', x: 300, y: 300 } : n)), ligacoes: MAPA_PADRAO.ligacoes.concat({ de: 'aut', para: 'parc', texto: 'minha ligação' }) });
  assert.deepEqual(faltantes(antigo).map(n => n.id).sort(), ['p_ia', 'p_os', 'p_sem', 's_aloc', 's_sob']);
  const novo = mesclarPadrao(antigo); assert.equal(novo.nos.length, MAPA_PADRAO.nos.length); assert.equal(novo.nos.find(n => n.id === 'os').nome, 'Meu nome'); assert.equal(novo.nos.find(n => n.id === 'os').x, 300);
  assert.ok(novo.ligacoes.some(l => l.de === 'aut' && l.para === 'parc')); assert.ok(novo.ligacoes.some(l => l.de === 'os' && l.para === 'p_os')); assert.equal(novo.ligacoes.length, MAPA_PADRAO.ligacoes.length + 1);
  assert.deepEqual(faltantes(novo), []); assert.equal(mesclarPadrao(novo).ligacoes.length, novo.ligacoes.length);
  const semFab = mapaLimpo({ nos: MAPA_PADRAO.nos.filter(n => n.id !== 'iac'), ligacoes: [] }); assert.ok(mesclarPadrao(semFab).ligacoes.every(l => l.de === 'iac' || l.para === 'iac'));
});

test('ideias de alta margem: só passa o que tem nome e ainda não está no mapa; margem sem fonte é descartada', () => {
  const m = mapaLimpo(MAPA_PADRAO);
  const l = ideiasLimpas('Achei isto:\n```json\n' + JSON.stringify({ ideias: [
    { nome: 'Operação gerenciada de agentes', tipo: 'servico', porque: 'Contrato mensal com pouco esforço marginal.', margem: '40% a 60%', fonte: 'https://exemplo.com/estudo', liga_a: 'fab', texto: 'amplia o contrato mensal' },
    { nome: 'Produtos sem IA', tipo: 'produto', porque: 'já existe' }, { nome: 'Auditoria de custo de IA', tipo: 'produto', porque: 'Diagnóstico de preço fechado.', margem: '70%', fonte: 'sem link', liga_a: 'nao_existe' },
    { nome: '', tipo: 'produto' }, { nome: 'Outra <b>ideia</b>', tipo: 'xyz', fonte: 'javascript:alert(1)' }] }) + '\n```', m);
  assert.deepEqual(l.map(x => x.nome), ['Operação gerenciada de agentes', 'Auditoria de custo de IA', 'Outra b ideia /b']);
  assert.equal(l[0].margem, '40% a 60%'); assert.equal(l[0].liga_a, 'fab'); assert.equal(l[0].tipo, 'servico');
  assert.equal(l[1].margem, ''); assert.equal(l[1].fonte, ''); assert.equal(l[1].liga_a, 'meta'); assert.equal(l[1].texto, 'receita de alta margem'); assert.equal(l[2].tipo, 'produto'); assert.equal(l[2].fonte, '');
  assert.deepEqual(ideiasLimpas('nada de json', m), []); assert.deepEqual(ideiasLimpas('{"ideias":"x"}', m), []);
  const novo = aplicarSugestao(m, { acao: 'ideia', ...l[0] }), n = novo.nos[novo.nos.length - 1];
  assert.equal(n.id, 'ia1'); assert.equal(n.origem, 'ia'); assert.equal(n.fonte, 'https://exemplo.com/estudo'); assert.match(n.nota, /Margem citada: 40% a 60%/); assert.ok(novo.ligacoes.some(x => x.de === 'ia1' && x.para === 'fab'));
  assert.equal(mapaLimpo(novo).nos.find(x => x.id === 'ia1').origem, 'ia'); assert.ok(!('origem' in mapaLimpo(novo).nos[0]));
});

test('números por bloco: aceita vírgula, descarta lixo, prende a margem em ±100 e sobrevive à limpeza do mapa', () => {
  assert.deepEqual(numerosLimpos({ ticket_real: '56000', ticket_meta: 356000, margem_real: '18,5', margem_meta: 350, lucro_real: 'abc', lucro_meta: '', outro: 9 }), { ticket_real: 56000, ticket_meta: 356000, margem_real: 18.5, margem_meta: 100 });
  assert.deepEqual(numerosLimpos(null), {}); assert.equal(numerosLimpos({ lucro_real: -1200.6 }).lucro_real, -1201);
  const m = mapaLimpo({ nos: [{ id: 'a', nome: 'A', tipo: 'produto', num: { ticket_real: 10, hack: 1 } }, { id: 'b', nome: 'B', num: {} }], ligacoes: [] });
  assert.deepEqual(m.nos[0].num, { ticket_real: 10 }); assert.ok(!('num' in m.nos[1])); assert.match(resumoTexto(m), /NÚMEROS: ticket médio real 10 \/ meta — R\$/);
});

test('farol: verde na meta, amarelo a partir de 80%, vermelho abaixo; o bloco fica com o pior dos três', () => {
  assert.equal(farol(100, 100), 'verde'); assert.equal(farol(80, 100), 'amarelo'); assert.equal(farol(79, 100), 'vermelho'); assert.equal(farol(null, 100), null); assert.equal(farol(10, null), null); assert.equal(farol(-5, 0), 'vermelho'); assert.equal(farol(0, 0), 'verde');
  assert.equal(farolBloco({ num: { ticket_real: 120, ticket_meta: 100, margem_real: 28, margem_meta: 35, lucro_real: 10, lucro_meta: 50 } }), 'vermelho');
  assert.equal(farolBloco({ num: { ticket_real: 120, ticket_meta: 100, margem_real: 30, margem_meta: 35 } }), 'amarelo'); assert.equal(farolBloco({ num: { ticket_real: 1 } }), null); assert.equal(farolBloco({}), null);
});

test('quadro real × meta: só blocos com número, total de lucro e lista do que falta preencher', () => {
  const m = mapaLimpo({ nos: [{ id: 'a', nome: 'Produto A', tipo: 'produto', num: { lucro_real: 100, lucro_meta: 200, margem_real: 40, margem_meta: 35 } }, { id: 'b', nome: 'Serviço B', tipo: 'servico', num: { lucro_real: 300, lucro_meta: 250 } }, { id: 'c', nome: 'Produto C', tipo: 'produto' }, { id: 'd', nome: 'Canal D', tipo: 'canal' }], ligacoes: [] });
  const q = quadroNumeros(m); assert.deepEqual(q.linhas.map(l => l.id), ['a', 'b']); assert.equal(q.linhas[0].farol, 'vermelho'); assert.deepEqual(q.linhas[0].farois, { ticket: null, margem: 'verde', lucro: 'vermelho' });
  assert.deepEqual(q.total, { lucro_real: 400, lucro_meta: 450, farol: 'amarelo' }); assert.deepEqual(q.sem_numero, ['Produto C']);
  assert.deepEqual(quadroNumeros(mapaLimpo(MAPA_PADRAO)).linhas, []); assert.equal(quadroNumeros(mapaLimpo(MAPA_PADRAO)).total.lucro_real, null);
});

test('números da empresa vêm do Placar; o lucro é receita × margem, no real e na meta', () => {
  const e = numerosEmpresa([{ id: 'ticket_medio', real: 56000, meta: 356000 }, { id: 'margem_liquida', real: 18, meta: 35 }, { id: 'receita_ano', real: 2850000, meta: 2850000 }]);
  assert.deepEqual(e.ticket, { real: 56000, meta: 356000, farol: 'vermelho' }); assert.equal(e.margem.farol, 'vermelho'); assert.equal(e.lucro.real, 513000); assert.equal(e.lucro.meta, 997500); assert.equal(e.lucro.calculado, true); assert.equal(e.receita.farol, 'verde');
  const v = numerosEmpresa([{ id: 'ticket_medio', real: null, meta: 10 }]); assert.equal(v.ticket.real, null); assert.equal(v.ticket.farol, null); assert.equal(v.lucro.real, null); assert.equal(numerosEmpresa(null).margem.meta, null);
});
