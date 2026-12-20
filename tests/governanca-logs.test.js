import test from 'node:test'; import assert from 'node:assert/strict';
import { mascarar, linha, classificar, assinatura, analisarLogs, REGRAS } from '../lib/governanca-logs.js';
const AGORA = Date.parse('2026-12-16T18:00:00Z'), em = h => new Date(AGORA - h * 3600e3).toISOString();

test('mascarar tira endereço de banco, chaves, tokens, e-mails, telefones e CPF', () => {
  const m = mascarar('falha em postgresql://usr:segredo@host/db com Bearer abc.def.ghi-123456 e sk-ant-api03-AAAABBBBCCCCDDDD para pessoa@exemplo.com.br tel 5521999990000 cpf 123.456.789-09 ?token=xyz123&a=1');
  for (const ruim of ['segredo', 'abc.def', 'AAAABBBB', 'pessoa@', '5521999990000', '123.456.789-09', 'xyz123']) assert.ok(!m.includes(ruim), ruim + ' ficou: ' + m);
  assert.match(m, /postgresql:\/\/\*\*\*/); assert.ok(m.length <= 300);
});
test('linha normaliza campos e nunca guarda a mensagem sem máscara', () => {
  const l = linha({ o: 'vendas:floresta_fq', cod: 500, m: 'erro de fulano@exemplo.com', ms: 1234.6, tipo: 'rotina' }, new Date(AGORA));
  assert.deepEqual(Object.keys(l).sort(), ['c', 'em', 'm', 'ms', 'o', 't']); assert.equal(l.m, 'erro de ***@***'); assert.equal(l.ms, 1235); assert.equal(linha({}).m, 'sem mensagem'); assert.equal(linha({ tipo: 'x' }).t, 'api');
});
test('classifica as causas mais comuns e sempre devolve interpretação e solução', () => {
  const casos = [['Your credit balance is too low to access the API', 'ia_credito'], ['HTTP 429 Too Many Requests', 'limite'], ['invalid_grant: Token expired', 'credencial'], ['RETELL_API_KEY não configurada', 'config'],
    ['FUNCTION_INVOCATION_TIMEOUT', 'tempo'], ['fetch failed', 'rede'], ['relation "leads" does not exist', 'banco_estrutura'], ['remaining connection slots are reserved', 'banco_conexao'], ['duplicate key value violates unique constraint', 'banco_duplicado'],
    ['Request Entity Too Large', 'tamanho'], ['Unexpected token < in JSON at position 0', 'formato'], ['JavaScript heap out of memory', 'memoria'], ["Cannot read properties of undefined (reading 'id')", 'codigo'], ['Lead não encontrado', 'nao_encontrado'], ['HTTP 500', 'interno'], ['algo estranho aconteceu', 'outro']];
  for (const [m, cat] of casos) { const c = classificar(m, 'vendas:x'); assert.equal(c.categoria, cat, m); assert.ok(c.interpretacao.length > 20 && c.solucao.length > 20, m); assert.ok(['grave', 'aviso'].includes(c.nivel)); }
  assert.match(classificar('401 Unauthorized', 'qb-oauth:sync').solucao, /Reconecte o QuickBooks/); assert.match(classificar('timeout', 'hubspot:sync').interpretacao, /HubSpot/);
  assert.equal(new Set(REGRAS.map(r => r.id)).size, REGRAS.length);
});
test('assinatura junta mensagens que só mudam em números e identificadores', () => {
  assert.equal(assinatura('vendas:a', 'Lead 123 não encontrado'), assinatura('vendas:a', 'Lead 9876 não encontrado')); assert.notEqual(assinatura('vendas:a', 'x'), assinatura('vendas:b', 'x'));
});
test('análise agrupa, conta por dia, categoria e rota e põe o grave e recente em primeiro', () => {
  const L = [...[1, 2, 3].map(h => ({ em: em(h), o: 'qb-oauth:sync', c: 500, m: 'invalid_grant: token expired', t: 'rotina' })), ...[30, 54, 78, 79, 80].map(h => ({ em: em(h), o: 'vendas:lead_obter', c: 500, m: 'Lead ' + h + ' não encontrado' })),
    { em: em(200), o: 'placar:status', c: 500, m: 'fetch failed' }, { em: em(24 * 20), o: 'velho:x', c: 500, m: 'fora do período' }];
  const R = analisarLogs(L, { agora: AGORA, dias: 14 });
  assert.equal(R.total, 9); assert.equal(R.grupos_total, 3); assert.equal(R.por_dia.length, 14); assert.equal(R.por_dia.reduce((s, d) => s + d.n, 0), 9);
  assert.equal(R.grupos[0].categoria, 'credencial'); assert.equal(R.grupos[0].n, 3); assert.equal(R.grupos[0].ativo, true); assert.equal(R.grupos[0].novo, true);
  const nf = R.grupos.find(g => g.categoria === 'nao_encontrado'); assert.equal(nf.n, 5); assert.equal(nf.recorrente, true); assert.equal(nf.novo, false);
  assert.equal(R.por_categoria[0].categoria, 'nao_encontrado'); assert.equal(R.por_rota[0].rota, 'vendas:lead_obter'); assert.equal(R.graves, 1); assert.match(R.resumo, /1 problema\(s\) grave\(s\) ativo/);
});
test('sem linhas: painel vazio e estável', () => { const R = analisarLogs([], { agora: AGORA }); assert.equal(R.total, 0); assert.equal(R.tendencia, 'estavel'); assert.match(R.resumo, /Nenhuma linha/); assert.equal(R.grupos.length, 0); });

// ── registro: o guarda das APIs grava uma linha mascarada quando a resposta é 500 ou o handler lança ──
test('guarda das APIs: resposta 500 e exceção viram linha de log; resposta 200 e a própria Governança não', async () => {
  const antes = process.env.CRON_SECRET; process.env.CRON_SECRET = 'segredo-de-teste'; globalThis.__GOV_MEM = {};
  try {
    const { comGuarda } = await import('../lib/qa-guard.js'); const { K_LOG, diaSP } = await import('../lib/governanca-logs.js');
    const resFalso = () => { const r = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; return this; }, status(c) { this.statusCode = c; return this; }, json(b) { this.corpo = b; return this; }, send(b) { this.corpo = b; return this; }, end() { return this; } }; return r; };
    const req = (url, extra = {}) => ({ method: 'GET', url, query: { cron: 'x' }, headers: { authorization: 'Bearer segredo-de-teste' }, ...extra });
    await comGuarda(async (rq, rs) => rs.status(500).json({ success: false, error: 'falha ao falar com pessoa@exemplo.com: fetch failed' }), 'vendas')(req('/api/vendas?cron=x'), resFalso());
    await assert.rejects(comGuarda(async () => { throw new TypeError("Cannot read properties of undefined (reading 'id')"); }, 'todo')(req('/api/todo?cron=x'), resFalso()));
    await comGuarda(async (rq, rs) => rs.status(200).json({ success: true }), 'placar')(req('/api/placar?cron=x'), resFalso());
    await comGuarda(async (rq, rs) => rs.status(500).json({ error: 'x' }), 'governanca')(req('/api/governanca?cron=x'), resFalso());
    const L = globalThis.__GOV_MEM[K_LOG + diaSP()] || [];
    assert.equal(L.length, 2); assert.deepEqual(L.map(l => l.o), ['vendas:cron=x', 'todo:cron=x']); assert.ok(L.every(l => l.t === 'rotina' && l.c === 500));
    assert.equal(L[0].m, 'falha ao falar com ***@***: fetch failed'); assert.match(L[1].m, /Cannot read properties/);
    const { analisarLogs } = await import('../lib/governanca-logs.js'), R = analisarLogs(L); assert.equal(R.total, 2); assert.equal(R.grupos[0].categoria, 'codigo');
  } finally { delete globalThis.__GOV_MEM; if (antes === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = antes; }
});
