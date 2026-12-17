import test from 'node:test'; import assert from 'node:assert/strict';
import * as G from '../lib/governanca.js'; import * as T from '../lib/governanca-trilha.js';
// tudo sintético: nenhum usuário, cliente, chave ou valor real
const AGORA = Date.parse('2026-12-17T15:00:00Z');
test('política: normaliza, limita e nunca bloqueia sem orçamento', () => {
  const p = G.politicaNormalizar({ orcamento_usd: '250.456', alerta_pct: 500, ao_estourar: 'qualquer', agente_parado_horas: 1, inativo_dias: 'x' });
  assert.deepEqual([p.orcamento_usd, p.alerta_pct, p.ao_estourar, p.agente_parado_horas, p.inativo_dias], [250.46, 100, 'avisar', 6, 60]);
  assert.equal(G.tetoAtingido({ orcamento_usd: 0, ao_estourar: 'bloquear' }, 9999), false); assert.equal(G.tetoAtingido({ orcamento_usd: 100, ao_estourar: 'avisar' }, 9999), false);
  assert.equal(G.tetoAtingido({ orcamento_usd: 100, ao_estourar: 'bloquear' }, 99.99), false); assert.equal(G.tetoAtingido({ orcamento_usd: 100, ao_estourar: 'bloquear' }, 100), true); assert.equal(G.tetoAtingido(null, 5), false); });
test('área da origem da chamada de IA', () => { assert.equal(G.areaDaOrigem('metricool:cron=fila'), 'Marketing'); assert.equal(G.areaDaOrigem('vendas:floresta_rascunho'), 'Vendas'); assert.equal(G.areaDaOrigem('estrategia:roteiro_conversar'), 'Estratégia');
  assert.equal(G.areaDaOrigem('s1-intel:cron=agentes'), 'Gestão e ATLAS'); assert.equal(G.areaDaOrigem('fora de requisição'), 'Outras'); assert.equal(G.areaDaOrigem(null), 'Outras'); });
const USO = { mes: '2026-12', meses: ['2026-12'], custo: 84, previsao: 153.2, chamadas: 30, in: 1000, out: 500, cw: 0, cr: 0, parcial: false,
  por_origem: [{ origem: 'metricool:cron=fila', n: 20, in: 800, out: 400, cw: 0, cr: 0, custo: 60 }, { origem: 'vendas:floresta', n: 10, in: 200, out: 100, cw: 0, cr: 0, custo: 24 }], por_modelo: [{ modelo: 'anthropic · modelo-x', n: 30, in: 1000, out: 500, cw: 0, cr: 0, custo: 84 }],
  por_dia: [{ dia: '2026-12-02', n: 10, in: 1, out: 1, custo: 30 }, { dia: '2026-12-01', n: 20, in: 1, out: 1, custo: 54 }] };
test('FinOps: estados do orçamento, agrupamento por área e dias em ordem', () => {
  const sem = G.finops(USO, {}); assert.equal(sem.estado, 'sem_orcamento'); assert.equal(sem.pct, null);
  assert.equal(G.finops(USO, { orcamento_usd: 200 }).estado, 'ok'); assert.equal(G.finops(USO, { orcamento_usd: 120 }).estado, 'vai_estourar'); assert.equal(G.finops(USO, { orcamento_usd: 100 }).estado, 'alerta');
  const est = G.finops(USO, { orcamento_usd: 80, ao_estourar: 'bloquear' }); assert.equal(est.estado, 'estourado'); assert.equal(est.bloqueando, true); assert.equal(G.finops(USO, { orcamento_usd: 80 }).bloqueando, false);
  const f = G.finops(USO, { orcamento_usd: 200 }); assert.deepEqual(f.por_area.map(a => [a.area, a.custo, a.pct]), [['Marketing', 60, 71.4], ['Vendas', 24, 28.6]]); assert.deepEqual(f.por_dia.map(d => d.dia), ['2026-12-01', '2026-12-02']); assert.equal(f.tokens, 1500);
  assert.equal(G.finops(null, null).gasto, 0); });
const item = o => ({ id: 'i1', titulo: 'Agente de teste', assunto: 'marketing', tipo: 'agente', criado_por: 'ana', estado: 'publicado', agenda: { freq: 'diaria', hora: 8, ativa: true }, execucoes: [], ...o });
test('saúde do agente: ok, falhou, parado, rascunho com agenda, manual', () => {
  const s = (o, p) => G.saudeAgente(item(o), { agora: AGORA, paradoHoras: 36, ...p }).saude;
  assert.equal(s({ execucoes: [{ em: '2026-12-17T11:00:00Z' }] }), 'ok'); assert.equal(s({ execucoes: [{ em: '2026-12-10T11:00:00Z' }, { em: '2026-12-17T11:00:00Z', erro: 'falha sintética' }] }), 'falhou');
  assert.equal(s({ execucoes: [{ em: '2026-12-10T11:00:00Z' }] }), 'parado'); assert.equal(s({ estado: 'rascunho' }), 'parado'); assert.equal(s({ estado: 'rascunho', agenda: null }), 'rascunho');
  assert.equal(s({ agenda: null }), 'manual'); assert.equal(s({}), 'atencao'); assert.equal(s({ agenda: { freq: 'semanal', dia: 1, hora: 8 }, execucoes: [{ em: '2026-12-11T11:00:00Z' }] }), 'ok');
  assert.match(G.saudeAgente(item({ estado: 'rascunho' }), { agora: AGORA }).motivo, /não está publicado/); });
test('rotina agendada: horário em Brasília e área', () => { assert.equal(G.cronTexto('30 11 * * 1-5'), 'dias úteis, 08:30'); assert.equal(G.cronTexto('* * * * *'), 'a cada minuto'); assert.equal(G.cronTexto('*/15 * * * *'), 'a cada 15 min');
  assert.equal(G.cronTexto('0 * * * *'), 'todo dia, de hora em hora (minuto 0)'); assert.equal(G.cronTexto('0 11,15,20 * * *'), 'todo dia, 08:00 · 12:00 · 17:00'); assert.equal(G.cronTexto('0 2 * * *'), 'todo dia, 23:00'); assert.equal(G.cronTexto('xx'), 'xx');
  const r = G.rotina({ path: '/api/vendas?cron=floresta', schedule: '13 11 * * 1-5' }); assert.equal(r.area, 'Vendas'); assert.equal(r.nome, 'vendas · cron=floresta'); });
const USU = [{ id: 'u1', login: 'ana', nome: 'Ana', perfil_id: 'p1', ativo: true, senha_hash: 'NAO-PODE-SAIR', ultimo_login: '2026-12-16T10:00:00Z' }, { id: 'u2', login: 'beto', perfil_id: 'p2', ativo: true, ultimo_login: '2026-08-01T10:00:00Z', trocar_senha: true },
  { id: 'u3', login: 'caio', perfil_id: 'p2', ativo: true, ultimo_login: null }, { id: 'u4', login: 'dora', perfil_id: 'px', ativo: false }], PER = [{ id: 'p1', nome: 'Administrador', admin: true, telas: ['*'] }, { id: 'p2', nome: 'Vendas', admin: false, telas: ['a', 'b'] }];
test('acessos: sem hash de senha, com sinais de inatividade', () => { const A = G.acessos(USU, PER, { agora: AGORA, inativoDias: 60 });
  assert.ok(!JSON.stringify(A).includes('NAO-PODE-SAIR')); assert.equal(A.admins, 1); assert.equal(A.ativos, 3); assert.deepEqual(A.usuarios.map(u => [u.login, u.sinal]), [['ana', ''], ['beto', 'inativo há 138 dias'], ['caio', 'nunca entrou'], ['dora', 'desativado']]); assert.equal(A.perfis[1].usuarios, 2); });
test('integrações: só existe/não existe, nunca o valor', () => { const I = G.integracoes({ HUBSPOT_TOKEN: 'segredo-sintetico-123', ZAPI_INSTANCE: 'x' }); assert.ok(!JSON.stringify(I).includes('segredo-sintetico')); assert.equal(I.find(i => i.id === 'hubspot').conectada, true); assert.equal(I.find(i => i.id === 'zapi').parcial, true); assert.equal(I.find(i => i.id === 'apollo').conectada, false); });
test('postura: nota e itens graves', () => { const A = G.acessos(USU, PER, { agora: AGORA });
  const ruim = G.postura({ authAtiva: false, env: {}, acc: A, iaLigada: true, politica: {} }); assert.equal(ruim.graves, 2); assert.ok(ruim.nota < 60); assert.ok(ruim.itens.find(i => i.id === 'inativos').fazer.startsWith('2 usuário'));
  const bom = G.postura({ authAtiva: true, env: { CRON_SECRET: '1', ATX_SESSAO_SEGREDO: '1' }, acc: G.acessos([USU[0]], PER, { agora: AGORA }), iaLigada: true, politica: { orcamento_usd: 100 } }); assert.equal(bom.nota, 100); assert.ok(!JSON.stringify(bom).includes('"fazer":"D')); });
test('trilha: o que é ação sensível', () => { for (const o of ['estrategia:roteiro_salvar', 'campanhas:excluir', 'health:ia_definir', 'vendas:floresta_importar', 's1-intel:robos_salvar']) assert.equal(T.sensivel(o), true, o); assert.equal(T.sensivel('governanca:politica_salvar'), false, 'a Governança registra as próprias mudanças');
  for (const o of ['financeiro:fin_v2', 's1-intel:robos_listar', 'metricool:cron=fila', 'estrategia:roteiro_conversar', 'governanca:painel', 'vendas', '']) assert.equal(T.sensivel(o), false, o); });
test('trilha: grava, lê do mais recente, limpa texto e respeita o limite do dia', async () => { globalThis.__GOV_MEM = {};
  try { await T.registrar({ u: 'ana', o: 'campanhas:salvar' }); await T.registrar({ u: 'x<script>', o: 'auth:login', t: 'login_falhou', d: 'tentativa 1\nlinha' }); await T.registrar({ u: '', o: 'a:b', t: 'tipo-invalido' });
    const L = await T.ler(2); assert.equal(L.length, 3); assert.ok(L[0].em >= L[2].em); assert.ok(!JSON.stringify(L).includes('<script>')); assert.equal(L.find(e => e.t === 'login_falhou').d, 'tentativa 1 linha'); assert.ok(L.some(e => e.u === '—' && e.t === 'acao'));
    const R = G.trilhaResumo(L); assert.equal(R.login_falhou, 1); assert.equal(R.por_usuario[0].n, 1);
    const k = Object.keys(globalThis.__GOV_MEM)[0]; globalThis.__GOV_MEM[k] = Array.from({ length: T.MAX_DIA }, () => T.evento({ u: 'a', o: 'b:salvar' })); await T.registrar({ u: 'z', o: 'c:salvar' }); assert.equal(globalThis.__GOV_MEM[k].length, T.MAX_DIA);
  } finally { delete globalThis.__GOV_MEM; } });
test('alertas: ordem por gravidade e conteúdo', () => { const inv = [G.saudeAgente(item({ execucoes: [{ em: '2026-12-17T11:00:00Z', erro: 'falha sintética' }] }), { agora: AGORA }), G.saudeAgente(item({ id: 'i2', estado: 'rascunho' }), { agora: AGORA })];
  const A = G.alertas({ inventario: inv, fin: G.finops(USO, { orcamento_usd: 100 }), post: G.postura({ authAtiva: true, env: { CRON_SECRET: '1', ATX_SESSAO_SEGREDO: '1' }, acc: null, iaLigada: true, politica: { orcamento_usd: 100 } }), trilha: { login_falhou: 6 }, iaLigada: false, pendentes: 2 });
  assert.equal(A[0].nivel, 'grave'); assert.equal(A[A.length - 1].nivel, 'info'); assert.ok(A.some(a => /DESLIGADA/.test(a.texto))); assert.ok(A.some(a => /84% do orçamento/.test(a.texto))); assert.ok(A.some(a => /6 tentativas/.test(a.texto)));
  assert.deepEqual(G.alertas({}), []); });
test('regras fixas: todas têm área, regra e onde é garantida', () => { assert.ok(G.REGRAS_FIXAS.length >= 8); for (const r of G.REGRAS_FIXAS) assert.ok(r.id && r.area && r.regra && r.onde); });
