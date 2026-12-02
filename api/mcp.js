// api/mcp.js — v3.692 · Atlantyx OS como servidor MCP (Model Context Protocol) · trilha T1
// Uma LLM externa (Claude, ChatGPT, …) se conecta a este endereço e CONSULTA o sistema — mais uma forma de usar o Atlantyx OS;
// o front-end continua igual. Versão 1: SÓ CONSULTA. Nenhuma ferramenta daqui grava, envia ou altera nada.
// • Acesso por chave pessoal (criada pelo administrador em Usuários × Perfil), limitada às áreas escolhidas e revogável.
//   A chave fica guardada só como hash; o texto aparece uma vez, na criação. Vai no cabeçalho x-api-key (ou Authorization: Bearer).
// • Cada ferramenta aponta para UMA ação de leitura que já existe nas APIs (lista fechada abaixo) — a LLM não escolhe a ação.
// • Toda chamada fica no registro (quem, qual ferramenta, quando).
import crypto from 'crypto';
import { comGuarda } from '../lib/qa-guard.js';
import { sql as acessoSql } from '../lib/acesso.js';

const VERSOES = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const K_CHAVES = 'mcp:chaves', K_LOG = 'mcp:log';
export const AREAS = { vendas: 'Vendas (funil)', financeiro: 'Financeiro (caixa, receitas, notas e faturas)', projetos: 'Projetos e marcos' };

const txt = (v, n) => String(v ?? '').slice(0, n);
const S = (props = {}, req = []) => ({ type: 'object', properties: props, required: req, additionalProperties: false });
// ferramenta → [área, módulo da API, ação de LEITURA, como montar os parâmetros, formato do corpo]
export const FERRAMENTAS = [
  { nome: 'funil_vendas', area: 'vendas', titulo: 'Funil de vendas', desc: 'Funil de vendas do HubSpot por etapa: entradas no período, estoque aberto, metas e conversões. Períodos: mes (AAAA-MM), trimestre (AAAA-Tn) ou ano (AAAA). Visão: todos, ademir ou patricia.',
    schema: S({ periodo: { type: 'string', enum: ['mes', 'trimestre', 'ano'], description: 'Tipo de período (padrão: mes)' }, referencia: { type: 'string', description: 'AAAA-MM, AAAA-Tn ou AAAA (padrão: período atual)' }, visao: { type: 'string', enum: ['todos', 'ademir', 'patricia'], description: 'Padrão: todos' } }),
    mod: 'financeiro', acao: 'funil_vendas', params: a => ({ tipo: a.periodo || 'mes', ...(a.referencia ? { ref: txt(a.referencia, 10) } : {}), ...(['ademir', 'patricia'].includes(a.visao) ? { vendedor: a.visao } : { pipeline: 'todos' }) }), enxugar: d => { const { negocios, ...r } = d; return r; } },
  { nome: 'painel_financeiro', area: 'financeiro', titulo: 'Painel financeiro', desc: 'Resumo financeiro do dia: saldos, contas a pagar e a receber, atrasos e alertas (QuickBooks).', schema: S(), mod: 'financeiro', acao: 'dashboard_financeiro', params: () => ({}) },
  { nome: 'fluxo_caixa_futuro', area: 'financeiro', titulo: 'Fluxo de caixa futuro', desc: 'Fluxo de caixa projetado dos próximos meses: entradas, saídas e saldo previsto.', schema: S(), mod: 'financeiro', acao: 'fluxo_futuro', params: () => ({}) },
  { nome: 'agenda_receitas', area: 'financeiro', titulo: 'Agenda de receitas', desc: 'Receitas previstas (marcos, termos, sustentações, avulsas) e faturas do QuickBooks em aberto, vencidas e recebidas.', schema: S(), mod: 'financeiro', acao: 'receitas_agenda', params: () => ({}) },
  { nome: 'indicadores_saude', area: 'financeiro', titulo: 'Indicadores de saúde', desc: 'Indicadores de saúde financeira da empresa com semáforo (verde, amarelo, vermelho).', schema: S(), mod: 'financeiro', acao: 'kpis_saude', params: () => ({}) },
  { nome: 'buscar_nota_ou_fatura', area: 'financeiro', titulo: 'Buscar nota ou fatura', desc: 'Busca notas fiscais, termos e faturas do QuickBooks pelo número, pelo nome da empresa pagante, pelo CNPJ ou pelo valor (até 6% acima ou abaixo).',
    schema: S({ busca: { type: 'string', description: 'Número, nome da empresa, CNPJ ou valor (ex.: 1.403,76)' } }, ['busca']), mod: 'faturamento', acao: 'busca_global', corpo: 'payload', params: a => ({ q: txt(a.busca, 80) }) },
  { nome: 'projetos', area: 'projetos', titulo: 'Projetos', desc: 'Lista dos projetos cadastrados, com cliente, valor e situação.', schema: S(), mod: 'financeiro', acao: 'projeto_list', params: () => ({}) },
  { nome: 'marcos_de_projeto', area: 'projetos', titulo: 'Marcos de projeto', desc: 'Kanban de marcos de faturamento dos projetos: etapa, valor, data de entrega e pagamento. Opcional: filtrar por projeto.',
    schema: S({ projeto_id: { type: 'string', description: 'Id do projeto (da ferramenta projetos)' } }), mod: 'financeiro', acao: 'marcos_kanban', params: a => (a.projeto_id ? { projeto_id: txt(a.projeto_id, 80) } : {}) },
  { nome: 'painel_de_projetos', area: 'projetos', titulo: 'Painel de projetos', desc: 'Painel mestre do portfólio: farol, avanço, riscos e bloqueios de cada projeto na semana.', schema: S(), mod: 'pmo', acao: 'painel_mestre', corpo: 'payload', params: () => ({}) },
];

// resposta cabe no contexto da LLM: listas longas são cortadas (com aviso) e o texto tem teto
export function compactar(v, n = 0) {
  if (Array.isArray(v)) { const L = v.slice(0, 80).map(x => compactar(x, n + 1)); if (v.length > 80) L.push('… mais ' + (v.length - 80) + ' item(ns) não mostrados'); return L; }
  if (v && typeof v === 'object') { if (n > 7) return '[…]'; const o = {}; for (const k in v) { if (/^_|token|senha|secret|segredo|authorization/i.test(k)) continue; o[k] = compactar(v[k], n + 1); } return o; }
  return typeof v === 'string' && v.length > 1500 ? v.slice(0, 1500) + '…' : v;
}
const TETO = 60000;
export const paraTexto = d => { const { success, action, _cache, ...r } = d || {}; const t = JSON.stringify(compactar(r)); return t.length > TETO ? t.slice(0, TETO) + '… [resposta cortada em ' + TETO + ' caracteres: peça um recorte menor]' : t; };

const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
async function kvLer(k) { const sql = await acessoSql(); const r = await sql`SELECT value FROM kv_store WHERE key = ${k} LIMIT 1`; const v = r[0]?.value; return typeof v === 'string' ? JSON.parse(v) : (v ?? null); }
async function kvGravar(k, v) { const sql = await acessoSql(); await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}::jsonb, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; }

// chama o handler de outra API dentro do mesmo processo (mesmo mecanismo que as APIs já usam entre si)
async function chamar(mod, body) {
  const m = await import('./' + mod + '.js'); let out = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(o) { out = o; return this; }, send(b) { try { out = JSON.parse(b); } catch (_) { out = { raw: b }; } return this; }, setHeader() {}, end() { return this; } };
  await m.default({ method: 'POST', body, query: {}, headers: {}, url: '/api/' + mod }, res);
  if (!out || out.success === false) throw new Error(out?.error || 'sem resposta'); return out;
}

export function chaveDaRequisicao(req) {
  const h = req.headers || {}, a = String(h.authorization || '');
  return String(h['x-api-key'] || h['x-auth-token'] || (/^Bearer\s+/i.test(a) ? a.replace(/^Bearer\s+/i, '') : '') || '').trim();
}
export function acharChave(lista, texto) {
  if (!texto || texto.length < 30) return null; const h = Buffer.from(hash(texto));
  return (lista || []).find(c => !c.revogada && c.hash && c.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(c.hash), h)) || null;
}
const ferramentasDe = c => FERRAMENTAS.filter(f => (c.areas || []).includes(f.area));

export async function _rpc(msg, chave) { return rpc(msg, chave); }
async function rpc(msg, chave) {
  const { id, method, params = {} } = msg || {}, ok = result => ({ jsonrpc: '2.0', id, result }), erro = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  if (!method) return erro(-32600, 'Requisição inválida');
  if (id === undefined) return null; // notificação (ex.: notifications/initialized): sem resposta
  if (method === 'initialize') return ok({ protocolVersion: VERSOES.includes(params.protocolVersion) ? params.protocolVersion : VERSOES[0], capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'atlantyx-os', title: 'Atlantyx OS', version: '1.0.0' },
    instructions: 'Atlantyx OS — sistema de gestão da Atlantyx. Esta conexão é SÓ DE CONSULTA: as ferramentas leem dados (vendas, financeiro, projetos) e não alteram nada. Valores em reais (R$); datas em AAAA-MM-DD. Não invente número: se a ferramenta não trouxer o dado, diga que não está disponível. Para alterar algo, oriente a pessoa a usar o próprio Atlantyx OS.' });
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: ferramentasDe(chave).map(f => ({ name: f.nome, title: f.titulo, description: f.desc, inputSchema: f.schema, annotations: { title: f.titulo, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } })) });
  if (method === 'tools/call') {
    const f = ferramentasDe(chave).find(x => x.nome === params.name);
    if (!f) return erro(-32602, 'Ferramenta desconhecida ou fora das áreas desta chave: ' + txt(params.name, 60));
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {}, t0 = Date.now(); let texto, falhou = false;
    try { const p = f.params(args); const d = await chamar(f.mod, f.corpo === 'payload' ? { action: f.acao, payload: p } : { action: f.acao, params: p }); texto = paraTexto(f.enxugar ? f.enxugar(d) : d); }
    catch (e) { falhou = true; texto = 'Não consegui consultar: ' + txt(e.message, 300); }
    registrar(chave, f.nome, falhou, Date.now() - t0).catch(() => {});
    return ok({ content: [{ type: 'text', text: texto }], isError: falhou });
  }
  if (['resources/list', 'prompts/list', 'resources/templates/list'].includes(method)) return ok({ [method.split('/')[0] === 'resources' ? (method.endsWith('templates/list') ? 'resourceTemplates' : 'resources') : 'prompts']: [] });
  return erro(-32601, 'Método não suportado: ' + txt(method, 60));
}
async function registrar(chave, ferramenta, falhou, ms) {
  const L = (await kvLer(K_LOG)) || []; L.push({ em: new Date().toISOString(), chave: chave.id, de: chave.nome, login: chave.login, ferramenta, ok: !falhou, ms });
  await kvGravar(K_LOG, L.slice(-400));
  const C = (await kvLer(K_CHAVES)) || [], c = C.find(x => x.id === chave.id); if (c) { c.ultimo_uso = new Date().toISOString(); c.usos = (c.usos || 0) + 1; await kvGravar(K_CHAVES, C); }
}

// ── gestão das chaves (só administrador, com a sessão normal do sistema) ──
async function gestao(req, res) {
  const s = req.sessao, b = req.body || {};
  if (req.atxCred === 'sessao' && !(s?.admin || s?.perfil?.admin)) return res.status(403).json({ success: false, error: 'Só o administrador gerencia as conexões de IA externas.' });
  const C = (await kvLer(K_CHAVES)) || [], pub = c => ({ id: c.id, nome: c.nome, login: c.login, areas: c.areas, final: c.final, criada_em: c.criada_em, criada_por: c.criada_por, ultimo_uso: c.ultimo_uso || null, usos: c.usos || 0, revogada: !!c.revogada });
  if (b.action === 'chaves_listar') return res.status(200).json({ success: true, chaves: C.map(pub), areas: AREAS, ferramentas: FERRAMENTAS.map(f => ({ nome: f.nome, titulo: f.titulo, area: f.area, desc: f.desc })), log: ((await kvLer(K_LOG)) || []).slice(-60).reverse() });
  if (b.action === 'chave_criar') {
    const nome = txt(b.nome, 60).trim(), areas = (Array.isArray(b.areas) ? b.areas : []).filter(a => AREAS[a]);
    if (!nome) return res.status(400).json({ success: false, error: 'Dê um nome à conexão (ex.: Claude do Fabio).' });
    if (!areas.length) return res.status(400).json({ success: false, error: 'Escolha pelo menos uma área.' });
    const texto = 'atx_' + crypto.randomBytes(32).toString('base64url');
    const c = { id: 'mcp_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), nome, login: txt(b.login || s?.login || '', 60), areas, hash: hash(texto), final: texto.slice(-4), criada_em: new Date().toISOString(), criada_por: s?.login || '' };
    C.push(c); await kvGravar(K_CHAVES, C);
    return res.status(200).json({ success: true, chave: pub(c), texto }); // o texto da chave só sai aqui, uma vez
  }
  if (b.action === 'chave_revogar') { const c = C.find(x => x.id === b.id); if (!c) return res.status(404).json({ success: false, error: 'Conexão não encontrada' }); c.revogada = true; c.revogada_em = new Date().toISOString(); c.revogada_por = s?.login || ''; await kvGravar(K_CHAVES, C); return res.status(200).json({ success: true, chave: pub(c) }); }
  return res.status(400).json({ success: false, error: 'Ação desconhecida' });
}

async function handler(req, res) {
  if (req.method === 'POST' && req.body && typeof req.body === 'object' && !Array.isArray(req.body) && req.body.action) return gestao(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST (MCP por HTTP).' } }); }
  let chave = null; try { chave = acharChave(await kvLer(K_CHAVES), chaveDaRequisicao(req)); } catch (_) {}
  if (!chave) { res.setHeader('WWW-Authenticate', 'Bearer realm="Atlantyx OS"'); return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Chave de acesso ausente, inválida ou revogada. Envie no cabeçalho x-api-key.' } }); }
  const corpo = req.body;
  if (Array.isArray(corpo)) { const R = (await Promise.all(corpo.slice(0, 20).map(m => rpc(m, chave)))).filter(Boolean); return R.length ? res.status(200).json(R) : res.status(202).end(); }
  const r = await rpc(corpo, chave); return r ? res.status(200).json(r) : res.status(202).end();
}
export default comGuarda(handler, 'mcp');
