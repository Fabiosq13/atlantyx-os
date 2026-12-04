// v3.710 — apresentação automática antes da reunião (dados sintéticos, kv em memória)
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarApresentacoes, resumo, briefingTexto } from '../lib/apresentacao.js';

const mk = (t = '2026-12-04T13:00:00Z') => { const m = {}; let ag = new Date(t); const kv = async (k, v) => { if (v === undefined) return m[k] === undefined ? null : JSON.parse(JSON.stringify(m[k])); m[k] = JSON.parse(JSON.stringify(v)); return v; };
  return { A: criarApresentacoes({ kv, agora: () => ag, base: 'https://exemplo.app' }), m, vai: x => { ag = new Date(x); } }; };
const ops = [{ solucao: '*Painel* da loja', dor: 'dado espalhado', como_ajuda: 'junta tudo' }, { solucao: 'Agente analítico', como_ajuda: 'responde perguntas' }, { solucao: 'Agente operacional', como_ajuda: 'faz a rotina' }, { solucao: 'quarta (sobra)' }];

test('cria uma página por lead, sem duplicar, e a página pública só mostra o primeiro nome', async () => {
  const { A } = mk(); const a = await A.criar({ nome: 'Maria Silva', empresa: 'Empresa Exemplo', email: 'Maria@Exemplo.com', telefone: '(21) 90000-0001', oportunidades: ops, vendedor: 'Vendedor Teste' });
  assert.match(a.link, /^https:\/\/exemplo\.app\/a\/[A-Za-z0-9_-]{12}$/); assert.equal(a.novo, true);
  const b = await A.criar({ nome: 'Maria Silva', email: 'maria@exemplo.com', oportunidades: ops.slice(0, 1) }); assert.equal(b.k, a.k); assert.equal(b.novo, false);
  const p = await A.publico(a.k); assert.equal(p.primeiro, 'Maria'); assert.equal(p.oportunidades.length, 1); assert.equal(p.oportunidades[0].titulo, 'Painel da loja');
  assert.ok(!('email' in p) && !('telefone' in p) && !('nome' in p)); assert.equal(await A.publico('nao-existe-123'), null); assert.equal(await A.publico('../x'), null);
});
test('registra o que o lead abriu e monta o briefing do vendedor', async () => {
  const { A } = mk(); const { k } = await A.criar({ nome: 'João Teste', empresa: 'Beta SA', email: 'j@exemplo.com', oportunidades: ops });
  assert.match((await A.ler(k)).briefing, /Ainda NÃO abriu/);
  await A.registrar(k, { tipo: 'abriu' }); await A.registrar(k, { tipo: 'secao', secao: 'oportunidades', seg: 80 }); await A.registrar(k, { tipo: 'secao', secao: 'modelos', seg: 20 }); await A.registrar(k, { tipo: 'secao', secao: 'invalida', seg: 999 });
  await A.registrar(k, { tipo: 'oportunidade', n: 2 }); await A.registrar(k, { tipo: 'tempo', seg: 130 }); await A.registrar(k, { tipo: 'cta' }); assert.equal((await A.registrar(k, { tipo: 'hack' })).ok, false);
  const r = await A.ler(k); assert.equal(r.resumo.aberturas, 1); assert.equal(r.resumo.tempo_seg, 130); assert.deepEqual(r.resumo.oportunidades_vistas, [2]); assert.equal(r.resumo.secoes[0].id, 'oportunidades');
  assert.match(r.briefing, /Abriu a apresentação 1 vez/); assert.match(r.briefing, /As 3 oportunidades \(80 s\)/); assert.match(r.briefing, /2\. Agente analítico/); assert.match(r.briefing, /Quero conversar/); await A.registrar(k, { tipo: 'cta', n: 3 }); const r2 = await A.ler(k); assert.deepEqual(r2.resumo.quer_comecar_por, [3]); assert.match(r2.briefing, /PEDIU para começar por: 3\. Agente operacional/);
});
test('reunião marcada entra no envio da véspera uma única vez', async () => {
  const { A, vai } = mk('2026-12-04T13:00:00Z'); const { k } = await A.criar({ nome: 'Ana', email: 'a@exemplo.com', telefone: '21900000002', oportunidades: ops });
  assert.equal(await A.marcarReuniao({ email: 'nao@exemplo.com' }, '2026-12-08T10:30'), null);
  assert.equal((await A.marcarReuniao({ telefone: '+55 21 90000-0002' }, '2026-12-08T10:30')).k, k);
  assert.equal((await A.pendentesVespera()).length, 0);            // faltam 4 dias
  vai('2026-12-07T12:00:00Z'); const P = await A.pendentesVespera(); assert.equal(P.length, 1); assert.match(P[0].link, /\/a\//);
  await A.marcarLembrete(k, { email: 'ok' }); assert.equal((await A.pendentesVespera()).length, 0);
  await A.marcarReuniao({ email: 'a@exemplo.com' }, '2026-12-08T15:00'); assert.equal((await A.pendentesVespera()).length, 1, 'remarcou: lembrete sai de novo');
});
test('resumo de registro vazio não quebra', () => { assert.equal(resumo(null).aberturas, 0); assert.match(briefingTexto({ nome: 'X', oportunidades: [] }), /Ainda NÃO abriu/); });
test('v3.713: autoridade vem da configuração (clientes só os que o administrador escreveu)', async () => {
  const { A } = mk(); const { k } = await A.criar({ nome: 'Ana', email: 'a@exemplo.com', oportunidades: ops });
  let p = await A.publico(k); assert.deepEqual(p.autoridade, { anos: 17, seguro: true, clientes: [] });
  const c = await A.cfgSalvar({ anos: '18', seguro: false, clientes: 'Cliente Alfa | energia | Painéis e IA preditiva\n\n | sem nome | x\nCliente Beta', video_url: 'http://inseguro' });
  assert.equal(c.anos, 18); assert.equal(c.video_url, ''); assert.equal(c.clientes.length, 2); assert.equal(c.clientes_texto.split('\n')[0], 'Cliente Alfa | energia | Painéis e IA preditiva');
  p = await A.publico(k); assert.equal(p.autoridade.anos, 18); assert.equal(p.autoridade.seguro, false); assert.equal(p.autoridade.clientes[0].nome, 'Cliente Alfa'); assert.equal(p.autoridade.clientes[1].texto, '');
});
