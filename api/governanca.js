import { comGuarda, iaEstado, iaUsoResumo, authAtiva } from '../lib/qa-guard.js';
import * as G from '../lib/governanca.js';
import * as TR from '../lib/governanca-trilha.js';
import * as RB from '../lib/robos.js';
import { ROBOS } from '../lib/robos-catalogo.js';
import { carregar as acessoCarregar } from '../lib/acesso.js';
import * as ATLAS from '../lib/atlas-itens.js';
import * as ACOES from '../lib/acoes-sistema.js';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import * as O from '../lib/governanca-obs.js';
import * as SN from '../lib/governanca-sensor.js';
import { analisarInvasao } from '../lib/governanca-invasao.js';
import * as PV from '../lib/governanca-privacidade.js'; // v3.785: Privacidade (documentos, matrizes e plano de ação do questionário)
import { analisarLogs, K_LOG, mascarar } from '../lib/governanca-logs.js';   // v3.782: análise de logs com interpretação e sugestão de solução   // v3.779: análise de invasão por etapa
// api/governanca.js — v3.759 · GOVERNANÇA DE IA (só administrador)
// POST painel {mes?, dias?}      → os quatro blocos de uma vez: inventário/observabilidade, FinOps, segurança e políticas + alertas
// POST trilha {dias, usuario?, tipo?, busca?} → trilha de auditoria filtrada
// POST politica_salvar {orcamento_usd, alerta_pct, ao_estourar, agente_parado_horas, inativo_dias}
// Só lê o que o sistema já registra (ia:uso, robôs, ATLAS, usuários, ações) e guarda a política em kv_store ('gov:politica').
// Nenhum valor de segredo sai daqui: das variáveis de ambiente vai só "existe / não existe".

let _sql = null;
async function db() { if (!process.env.DATABASE_URL) return null; if (!_sql) { const { neon } = await import('@neondatabase/serverless'); _sql = neon(process.env.DATABASE_URL); } return _sql; }
const val = v => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (_) { return null; } };
async function kv(k, v) {
  const s = await db(); if (!s) { if (v === undefined) return null; throw new Error('Banco indisponível'); }
  if (v === undefined) { const r = (await s`SELECT value FROM kv_store WHERE key=${k}`)[0]; return r ? val(r.value) : null; }
  await s`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; return v;
}
const quem = req => req.sessao?.login || req.usuario || '';
function soAdmin(req) { if (req.sessao && !req.sessao.admin && !req.sessao.perfil?.admin) throw Object.assign(new Error('A Governança de IA é só do perfil administrador.'), { status: 403 }); }
const tenta = async (f, pad, erros, rot) => { try { return await f(); } catch (e) { erros.push(rot + ': ' + String(e.message || e).slice(0, 140)); return pad; } };

let _crons = null;
function crons() { if (_crons) return _crons; for (const p of [new URL('../vercel.json', import.meta.url), process.cwd() + '/vercel.json']) { try { _crons = JSON.parse(readFileSync(p, 'utf8')).crons || []; break; } catch (_) {} } if (!_crons) _crons = []; return _crons; }

async function painel({ mes, dias } = {}) {
  const erros = [], agora = Date.now();
  const politica = G.politicaNormalizar(await tenta(() => kv(G.K_POLITICA), null, erros, 'política'));
  const [ia, uso, robos, itens, acc, acoes, eventos, ultimos, ativa] = await Promise.all([
    tenta(() => iaEstado(true), null, erros, 'chave da IA'), tenta(() => iaUsoResumo(mes), null, erros, 'uso de IA'), tenta(() => RB.listar(), { robos: [] }, erros, 'robôs'),
    tenta(async () => (await ATLAS.listar({}, '', true)).itens, [], erros, 'agentes do ATLAS'), tenta(() => acessoCarregar(true), { usuarios: [], perfis: [] }, erros, 'usuários'),
    tenta(() => ACOES.listar(), [], erros, 'ações do sistema'), tenta(() => TR.ler(dias || 7), [], erros, 'trilha'),
    tenta(async () => { const s = await db(); if (!s) return {}; const o = {}; (await s`SELECT key, value FROM kv_store WHERE key LIKE 'robos:ultimo:%'`).forEach(r => { const id = r.key.slice(13).split(':')[0], em = val(r.value)?.em; if (em && (!o[id] || em > o[id])) o[id] = em; }); return o; }, {}, erros, 'última execução dos robôs'),
    tenta(() => authAtiva(), false, erros, 'login')]);
  const origem = Object.fromEntries(ROBOS.map(r => [r.id, r.origens[0] || '']));
  const inventario = [
    ...itens.map(it => G.saudeAgente(it, { agora, paradoHoras: politica.agente_parado_horas })).map(l => ({ ...l, area: ATLAS.ASSUNTOS[l.area] || l.area, classe: ATLAS.TIPOS[l.classe] || l.classe })),
    ...(robos.robos || []).map(r => G.saudeRobo({ ...r, origem: origem[r.id] }, ultimos[r.id], { agora })),
    ...crons().map(G.rotina)];
  const fin = G.finops(uso, politica);
  const A = G.acessos(acc.usuarios, acc.perfis, { agora, inativoDias: politica.inativo_dias });
  const post = G.postura({ authAtiva: ativa, env: process.env, acc: A, iaLigada: ia ? ia.ligada : undefined, politica });
  const trilha = G.trilhaResumo(eventos), pend = acoes.filter(a => a.status === 'proposta');
  const obs = await obsLer({ fin, eventosTrilha: eventos, erros, agora });
  // v3.779: análise de invasão por etapa, sempre sobre 14 dias de trilha (a tela pode estar filtrando menos)
  const ev14 = (dias || 7) >= 14 ? eventos : await tenta(() => TR.ler(14), eventos, erros, 'trilha de 14 dias');
  const invasao = analisarInvasao({ trilha: ev14, ameacas: obs.ameacas, usuarios: acc.usuarios, agora, dias: 14 });
  const alInv = invasao.etapas.flatMap(e => e.achados.filter(a => a.nivel === 'grave').map(a => ({ nivel: 'grave', bloco: 'seguranca', texto: 'Invasão · ' + e.nome + ' — ' + a.titulo + ': ' + a.texto, acao: 'Segurança e ameaças' })));   // v3.763: processos, dados, LGPD, IA responsável, ameaças
  // v3.782: análise de logs — erros das APIs e rotinas (gov:log), rotinas em erro agora (gov:cron) e avisos de erro das ferramentas externas (gov:proc)
  const logs = await tenta(async () => { const D14 = new Set(Array.from({ length: 14 }, (_, i) => diaSP(agora - i * 864e5))), L = [];
    for (const r of await SN.kvPrefixo(K_LOG)) if (D14.has(r.key.slice(K_LOG.length)) && Array.isArray(r.value)) L.push(...r.value);
    const jaTem = new Set(L.map(l => String(l.o || '')));
    for (const r of await SN.kvPrefixo(SN.K.cron)) { const v = r.value || {}, rota = r.key.slice(SN.K.cron.length).replace(/^\/api\//, '').replace('?cron=', ':cron=').replace('?', ':'); if (v.s === 'erro' && v.em && !jaTem.has(rota)) L.push({ em: v.em, o: rota, c: 500, m: mascarar(v.m) || 'sem mensagem', ms: v.ms, t: 'rotina' }); }
    for (const E of Object.values(await eventosProc(14))) for (const e of E) if (e.s === 'erro' || e.s === 'emergencia') L.push({ em: e.em, o: 'externo:' + e.p, c: 500, m: mascarar(e.m) || (e.s === 'emergencia' ? 'emergência sem mensagem' : 'erro sem mensagem'), t: 'processo' });
    return analisarLogs(L, { agora, dias: 14 }); }, analisarLogs([], { agora, dias: 14 }), erros, 'log de erros');
  const cont = k => inventario.filter(i => i.tipo === k).length, saude = s => inventario.filter(i => i.saude === s).length;
  return { governanca: { gerado_em: new Date(agora).toISOString(), erros,
    ia: ia ? { ligada: !!ia.ligada, por: ia.por || null, desde: ia.desde || null } : null,
    invasao, logs,
    alertas: [...alInv, ...obs.ativos.map(a => ({ nivel: a.nivel === 'parada' || a.nivel === 'dados' || a.nivel === 'lgpd' ? 'aviso' : 'grave', bloco: a.nivel, texto: a.titulo + ': ' + a.texto, acao: ({ emergencia: 'Processos', erro: 'Processos', parada: 'Processos', dados: 'Dados', lgpd: 'LGPD', seguranca: 'Segurança → ameaças' })[a.nivel] })), ...G.alertas({ inventario, fin, post, trilha, iaLigada: ia ? ia.ligada : undefined, pendentes: pend.length })].sort((a, b) => ({ grave: 0, aviso: 1, info: 2 })[a.nivel] - ({ grave: 0, aviso: 1, info: 2 })[b.nivel]),
    processos: obs.processos, dados: obs.dados, lgpd: obs.lgpd, ia_resp: obs.ia_resp, ameacas: obs.ameacas, politica_obs: obs.politica, canais: obs.canais,
    resumo: { agentes: cont('agente'), robos: cont('robo'), rotinas: cont('rotina'), publicados: inventario.filter(i => i.tipo === 'agente' && i.estado === 'publicado').length, falhas: saude('falhou'), parados: saude('parado'),
      gasto_mes: fin.gasto, orcamento: fin.orcamento, pct_orcamento: fin.pct, postura: post.nota, usuarios_ativos: A.ativos, aprovacoes: pend.length,
      processos_problema: obs.processos.resumo.problema, processos_total: obs.processos.resumo.total, dados_sujos: obs.dados.resumo.sujos, lgpd_nota: obs.lgpd.resumo.nota, ia_achados: obs.ia_resp.resumo.alucinacao + obs.ia_resp.resumo.etica + obs.ia_resp.resumo.vazamento_resposta, ameaca_nivel: obs.ameacas.nivel },
    inventario, finops: fin,
    seguranca: { acessos: A, integracoes: G.integracoes(process.env), postura: post, trilha: { ...trilha, dias: dias || 7, eventos: eventos.slice(0, 200) } },
    politicas: { editavel: politica, fixas: G.REGRAS_FIXAS, executores: ACOES.catalogo(), pendentes: pend.slice(0, 30).map(a => ({ id: a.id, titulo: a.titulo, tipo: a.executor, impacto: a.impacto, porque: a.porque, criado_em: a.criado_em, fonte: a.origem?.fonte || '' })),
      decisoes: acoes.filter(a => a.status !== 'proposta').slice(0, 40).map(a => ({ id: a.id, titulo: a.titulo, tipo: a.executor, status: a.status, por: a.aprovada_por || (a.log || []).slice(-1)[0]?.por || '', em: a.concluida_em || a.aprovada_em || (a.log || []).slice(-1)[0]?.em || a.criado_em, erro: a.erro || '' })) } } };
}

// ══ v3.763: OBSERVABILIDADE DE PROCESSOS E DE DADOS · LGPD · IA RESPONSÁVEL · AMEAÇAS · ALERTA ATIVO · IA DE GOVERNANÇA ══════════════
const diaSP = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
const K_FONTES = 'gov:fontes', K_PERFIL = 'gov:dados:perfil', K_ATV = 'gov:lgpd:atividades', K_PED = 'gov:lgpd:pedidos', K_INC = 'gov:lgpd:incidentes', K_ENVIADOS = 'gov:alertas_enviados';
const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const fontesLer = async () => ((await SN.kvLer(K_FONTES)) || []).map(O.fonteNormalizar).filter(Boolean);
const semToken = f => { const { token_hash, ...r } = f; return { ...r, tem_token: !!token_hash }; };
async function eventosProc(dias = 7) { const D = new Set(Array.from({ length: dias }, (_, i) => diaSP(Date.now() - i * 864e5))), por = {};
  for (const r of await SN.kvPrefixo(SN.K.proc)) { const [, , fonte, dia] = r.key.match(/^gov:(proc):(.+):(\d{4}-\d{2}-\d{2})$/) || []; if (!fonte || !D.has(dia) || !Array.isArray(r.value)) continue; (por[fonte] = por[fonte] || []).push(...r.value.map(e => ({ ...e, f: fonte }))); }
  return por; }
async function contadores(prefixo, dias = 14) { const D = new Set(Array.from({ length: dias }, (_, i) => diaSP(Date.now() - i * 864e5))), out = [];
  for (const r of await SN.kvPrefixo(SN.K.cnt + prefixo + ':')) { const [dia, a, b] = r.key.slice((SN.K.cnt + prefixo + ':').length).split('|'); if (D.has(dia)) out.push({ dia, a, b, n: Number(r.value?.n) || 0 }); } return out; }
async function obsLer({ fin, eventosTrilha = [], erros = [], agora = Date.now() } = {}) {
  const t = (f, pad, rot) => tenta(f, pad, erros, rot);
  const politica = O.polObs(await t(() => SN.kvLer(O.K_POL_OBS), null, 'política de observabilidade'));
  const [fontes, evs, cronsE, perfil, atv, ped, inc, neg, vaz, avals] = await Promise.all([t(fontesLer, [], 'fontes'), t(() => eventosProc(7), {}, 'eventos de processos'),
    t(async () => Object.fromEntries((await SN.kvPrefixo(SN.K.cron)).map(r => [r.key.slice(SN.K.cron.length), r.value])), {}, 'estado das rotinas'), t(() => SN.kvLer(K_PERFIL), null, 'perfil dos dados'),
    t(() => SN.kvLer(K_ATV), null, 'LGPD atividades'), t(() => SN.kvLer(K_PED), [], 'LGPD pedidos'), t(() => SN.kvLer(K_INC), [], 'LGPD incidentes'), t(() => contadores('neg', 14), [], 'acessos negados'), t(() => contadores('vaz', 30), [], 'vazamentos'),
    t(async () => (await SN.kvPrefixo(SN.K.aval)).flatMap(r => Array.isArray(r.value) ? r.value : []).filter(x => Date.parse(x.em) > agora - 30 * 864e5), [], 'avaliações de IA')]);
  const lista = O.estadoProcessos(fontes, evs, { agora }), rotinas = O.estadoRotinas(crons(), cronsE, { agora }), todosEv = Object.values(evs).flat();
  const cargas = O.avaliarCargas(todosEv, politica).map(c => ({ ...c, fonte_nome: (fontes.find(f => f.id === c.fonte) || {}).nome || c.fonte })), tabelas = O.diagnosticoTabelas(perfil?.linhas || [], politica);
  const atividades = (Array.isArray(atv) ? atv : O.ATIVIDADES_PADRAO).map(O.atividadeNormalizar).filter(Boolean), pedidos = (ped || []).map(p => O.pedidoNormalizar(p, politica.lgpd_prazo_dias)).filter(Boolean), incidentes = (inc || []).map(O.incidenteNormalizar).filter(Boolean), mapa = O.mapaPessoal(perfil?.colunas || []);
  const lgpdR = O.lgpdResumo({ atividades, pedidos, incidentes, mapa, politica });
  const iaR = O.iaResumo(avals, vaz.map(v => ({ origem: v.a, tipo: v.b, n: v.n })));
  const amea = O.ameacas(neg.map(n => ({ dia: n.dia, rota: n.a, origem: n.b, n: n.n })), eventosTrilha, politica, { agora });
  const prob = s => lista.filter(p => p.status === s).length + rotinas.filter(r => r.status === s).length;
  const ativos = O.alertasAtivos({ processos: lista, rotinas, cargas, tabelas, ameaca: amea, lgpd: lgpdR, ia: iaR, fin });
  return { politica, ativos, canais: { teams: !!process.env.TEAMS_WEBHOOK_URL, email: !!(politica.alertas_email || process.env.ALERTA_SISTEMA_PARA), ligado: politica.alertas_ligado },
    processos: { fontes: fontes.map(semToken), lista, rotinas, eventos: todosEv.sort((a, b) => (a.em < b.em ? 1 : -1)).slice(0, 120).map(e => ({ ...e, fonte_nome: (fontes.find(f => f.id === e.f) || {}).nome || e.f })),
      resumo: { total: lista.length + rotinas.length, fontes: fontes.length, emergencia: prob('emergencia'), erro: prob('erro'), parado: prob('parado'), problema: prob('emergencia') + prob('erro') + prob('parado'), ok: prob('ok'), sem_dados: prob('sem_dados') } },
    dados: { cargas, tabelas, perfil_em: perfil?.em || null, perfil_aviso: perfil?.aviso || '', resumo: { conjuntos: cargas.length, tabelas: tabelas.length, sujos: cargas.filter(c => c.situacao === 'sujo').length + tabelas.filter(x => x.situacao === 'sujo').length, atencao: cargas.filter(c => c.situacao === 'atencao').length + tabelas.filter(x => x.situacao === 'atencao').length, linhas: tabelas.reduce((s, x) => s + x.linhas, 0) } },
    lgpd: { resumo: lgpdR, atividades, pedidos: pedidos.sort((a, b) => (a.prazo < b.prazo ? -1 : 1)), incidentes: incidentes.sort((a, b) => (a.data < b.data ? 1 : -1)), mapa, bases: O.BASES_LEGAIS, tipos_pedido: O.TIPOS_PEDIDO, atividades_padrao: !Array.isArray(atv) },
    ia_resp: { resumo: iaR, tipos: O.TIPOS_VAZ, avaliando: politica.ia_avaliar, amostra_pct: politica.ia_amostra_pct, max_dia: politica.ia_max_dia }, ameacas: amea };
}

// ── FONTES e PORTA DE INGESTÃO (as ferramentas avisam o Atlantyx OS a cada execução) ──
async function fonteSalvar(b, login) {
  const L = (await SN.kvLer(K_FONTES)) || [], ant = L.find(f => f.id === b.id), f = O.fonteNormalizar({ ...ant, ...b, id: ant ? ant.id : 'f' + crypto.randomBytes(5).toString('hex'), criada_em: ant?.criada_em, token_hash: ant?.token_hash }); if (!f) throw Object.assign(new Error('Dê um nome à fonte'), { status: 400 });
  let token = null; if (!ant || b.novo_token) { token = 'gov_' + crypto.randomBytes(24).toString('base64url'); f.token_hash = hashToken(token); }
  await SN.kvGravar(K_FONTES, [...L.filter(x => x.id !== f.id), f].slice(-60)); await TR.registrar({ u: login, o: 'governanca:fonte_salvar', t: 'politica', d: f.nome + (token ? ' (token novo)' : '') });
  return { fonte: semToken(f), token, como_usar: token ? { url: '/api/governanca?ingest=1', cabecalho: 'x-gov-token: ' + token, corpo: { processo: 'nome da carga ou do job', status: 'ok | erro | alerta | emergencia', mensagem: 'texto do erro (opcional)', duracao_s: 120, metricas: { linhas: 1000, rejeitadas: 0, duplicadas: 0, nulos_pct: 1.5 } } } : null };
}
async function fonteExcluir({ id }, login) { const L = (await SN.kvLer(K_FONTES)) || [], f = L.find(x => x.id === id); if (!f) throw Object.assign(new Error('Fonte não encontrada'), { status: 404 }); await SN.kvGravar(K_FONTES, L.filter(x => x.id !== id)); await TR.registrar({ u: login, o: 'governanca:fonte_excluir', t: 'politica', d: f.nome }); return { excluida: id }; }
async function ingerir(req) {
  const token = String(req.headers?.['x-gov-token'] || req.query?.token || '').trim(), ip = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  const fonte = token.length >= 20 ? ((await SN.kvLer(K_FONTES)) || []).find(f => f.token_hash && f.token_hash === hashToken(token) && f.ativa !== false) : null;
  if (!fonte) { await SN.negado('governanca:token_invalido', ip); throw Object.assign(new Error('Token inválido'), { status: 401 }); }
  const itens = (Array.isArray(req.body) ? req.body : Array.isArray(req.body?.eventos) ? req.body.eventos : [req.body]).slice(0, 50), ok = [];
  for (const b of itens) { const e = O.eventoNormalizar(b); if (!e) continue; await SN.anexar(SN.K.proc + fonte.id + ':' + diaSP(), e, 1500); ok.push(e); }
  if (!ok.length) throw Object.assign(new Error('Nenhum evento válido: informe ao menos "processo" e "status"'), { status: 400 });
  const graves = ok.filter(e => e.s === 'erro' || e.s === 'emergencia'); let avisado = 0;
  if (graves.length) { try { avisado = (await despachar(graves.map(e => ({ nivel: e.s === 'emergencia' ? 'emergencia' : 'erro', chave: 'proc:' + fonte.id + ':' + e.p, titulo: (e.s === 'emergencia' ? 'EMERGÊNCIA em ' : 'Erro em ') + fonte.nome + ' · ' + e.p, texto: e.m || 'sem mensagem' })))).enviados; } catch (_) {} }
  return { recebidos: ok.length, fonte: fonte.nome, avisado };
}

// ── ALERTA ATIVO: e-mail e Teams, com controle de repetição ──
async function despachar(alertas, { teste = false } = {}) {
  const P = await SN.polObsLer(true); if (!P.alertas_ligado && !teste) return { enviados: 0, motivo: 'alertas desligados em Políticas' };
  const env = (await SN.kvLer(K_ENVIADOS)) || {}, L = teste ? alertas : O.filtrarEnvio(alertas, env, { reenviarHoras: P.reenviar_horas }); if (!L.length) return { enviados: 0, motivo: 'nada novo para avisar' };
  const base = (process.env.MEDIA_PUBLIC_BASE || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '')).replace(/\/$/, ''), M = O.mensagemAlerta(L, base), canais = [], falhas = [];
  const para = (P.alertas_email || process.env.ALERTA_SISTEMA_PARA || '').split(/[;,\s]+/).filter(Boolean);
  if (para.length) { try { const { enviarEmailGmail } = await import('./financeiro.js'); await enviarEmailGmail({ para, assunto: M.assunto, html: M.html }); canais.push('e-mail'); } catch (e) { falhas.push('e-mail: ' + String(e.message).slice(0, 120)); } }
  if (P.alertas_teams && process.env.TEAMS_WEBHOOK_URL) { try { const r = await fetch(process.env.TEAMS_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'message', text: M.teams, attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', version: '1.4', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', body: [{ type: 'TextBlock', text: M.teams, wrap: true }] } }] }) }); if (!r.ok) throw new Error('HTTP ' + r.status); canais.push('Teams'); } catch (e) { falhas.push('Teams: ' + String(e.message).slice(0, 120)); } }
  if (canais.length && !teste) { const agoraIso = new Date().toISOString(), novo = Object.fromEntries(Object.entries(env).filter(([, v]) => Date.parse(v) > Date.now() - 7 * 864e5)); L.forEach(a => { novo[a.chave] = agoraIso; }); await SN.kvGravar(K_ENVIADOS, novo); }
  return { enviados: canais.length ? L.length : 0, canais, falhas, ...(canais.length || falhas.length ? {} : { motivo: 'nenhum canal configurado: informe o e-mail em Políticas ou defina TEAMS_WEBHOOK_URL na Vercel' }) };
}

// ── DADOS: perfil da base do próprio Atlantyx OS (só leitura; nomes de tabela e coluna vêm do catálogo do banco e são conferidos) ──
async function dadosPerfilar({ limiteMs = 25000 } = {}) {
  const s = await db(); if (!s) throw new Error('Banco indisponível'); const t0 = Date.now();
  const cols = (await s`SELECT c.table_name AS tabela, c.column_name AS coluna, c.data_type AS tipo, COALESCE(k.reltuples, 0)::bigint AS est FROM information_schema.columns c LEFT JOIN pg_class k ON k.relname = c.table_name AND k.relkind = 'r' WHERE c.table_schema = 'public' ORDER BY c.table_name, c.ordinal_position`)
    .filter(c => O.identSeguro(c.tabela) && O.identSeguro(c.coluna) && !['kv_store', 'media_arquivos'].includes(c.tabela));
  const porT = new Map(); cols.forEach(c => { if (!porT.has(c.tabela)) porT.set(c.tabela, []); porT.get(c.tabela).push(c); });
  const linhas = [], colunas = [], puladas = []; let aviso = '';
  const COND = { vazio: (c, txtc) => txtc ? `"${c}" IS NULL OR btrim("${c}"::text) = ''` : `"${c}" IS NULL`, email_invalido: c => `"${c}" IS NOT NULL AND btrim("${c}") <> '' AND "${c}" !~* '^[^@[:space:]]+@[^@[:space:]]+[.][a-z]{2,}$'`,
    telefone_invalido: c => `"${c}" IS NOT NULL AND btrim("${c}") <> '' AND length(regexp_replace("${c}", '[^0-9]', '', 'g')) NOT BETWEEN 10 AND 13`, documento_invalido: c => `"${c}" IS NOT NULL AND btrim("${c}") <> '' AND length(regexp_replace("${c}", '[^0-9]', '', 'g')) NOT IN (11, 14)`,
    data_absurda: c => `"${c}" < DATE '2000-01-01' OR "${c}" > NOW() + INTERVAL '2 years'` };
  for (const [tab, C] of [...porT].slice(0, 60)) {
    if (Date.now() - t0 > limiteMs) { aviso = 'Tempo esgotado: ' + (porT.size - linhas.reduce((set, l) => set.add(l.tabela), new Set()).size) + ' tabela(s) ficaram para a próxima leitura.'; break; }
    if (Number(C[0].est) > 300000) { puladas.push(tab); continue; }
    const chec = []; for (const c of C) for (const k of O.checagensDaColuna(c.coluna, c.tipo)) if (k !== 'duplicado' && chec.length < 24) chec.push({ col: c.coluna, k, txtc: /char|text/.test(c.tipo) });
    try { const sel = ['count(*)::bigint AS total', ...chec.map((x, i) => `count(*) FILTER (WHERE ${COND[x.k](x.col, x.txtc)})::bigint AS c${i}`)].join(', '), r = (await s(`SELECT ${sel} FROM "${tab}"`, []))[0] || {}, total = Number(r.total) || 0;
      C.forEach(c => colunas.push({ tabela: tab, coluna: c.coluna, linhas: total }));
      if (!chec.length) linhas.push({ tabela: tab, coluna: '', checagem: '', n: 0, total }); chec.forEach((x, i) => linhas.push({ tabela: tab, coluna: x.col, checagem: x.k, n: Number(r['c' + i]) || 0, total }));
      const em = C.find(c => O.checagensDaColuna(c.coluna, c.tipo).includes('duplicado')); if (em && total > 1) { const d = (await s(`SELECT COALESCE(SUM(n - 1), 0)::bigint AS dup FROM (SELECT count(*) AS n FROM "${tab}" WHERE "${em.coluna}" IS NOT NULL AND btrim("${em.coluna}") <> '' GROUP BY lower(btrim("${em.coluna}")) HAVING count(*) > 1) x`, []))[0]; linhas.push({ tabela: tab, coluna: em.coluna, checagem: 'duplicado', n: Number(d?.dup) || 0, total }); }
    } catch (e) { puladas.push(tab + ' (' + String(e.message).slice(0, 50) + ')'); }
  }
  if (puladas.length) aviso = (aviso ? aviso + ' ' : '') + 'Fora da leitura: ' + puladas.slice(0, 8).join(', ') + '.';
  const perfil = { em: new Date().toISOString(), linhas, colunas, aviso, ms: Date.now() - t0 }; await SN.kvGravar(K_PERFIL, perfil); return { tabelas: new Set(linhas.map(l => l.tabela)).size, ms: perfil.ms, aviso };
}

// ── LGPD: registros (atividades de tratamento, pedidos de titulares, incidentes) ──
async function lgpdSalvar({ tipo, item, excluir }, login) {
  const P = await SN.polObsLer(true), MAPA = { atividade: [K_ATV, O.atividadeNormalizar], pedido: [K_PED, x => O.pedidoNormalizar(x, P.lgpd_prazo_dias)], incidente: [K_INC, O.incidenteNormalizar] }[tipo]; if (!MAPA) throw Object.assign(new Error('Tipo inválido'), { status: 400 });
  let L = await SN.kvLer(MAPA[0]); if (!Array.isArray(L)) L = tipo === 'atividade' ? O.ATIVIDADES_PADRAO.slice() : [];
  if (excluir) { L = L.filter(x => x.id !== excluir); } else { const ant = L.find(x => x.id === item?.id), n = MAPA[1]({ ...ant, ...item, id: ant ? ant.id : (tipo.slice(0, 3) + '_' + crypto.randomBytes(4).toString('hex')), ...(tipo === 'pedido' && /atendido|negado/.test(item?.status || '') && !ant?.concluido_em ? { concluido_em: new Date().toISOString() } : {}) });
    if (!n) throw Object.assign(new Error(tipo === 'pedido' ? 'Informe o titular' : tipo === 'incidente' ? 'Descreva o incidente' : 'Dê um nome à atividade'), { status: 400 }); L = [...L.filter(x => x.id !== n.id), n].slice(-300); }
  await SN.kvGravar(MAPA[0], L); await TR.registrar({ u: login, o: 'governanca:lgpd_' + tipo, t: 'politica', d: excluir ? 'excluiu ' + excluir : 'gravou' }); return { ok: true, total: L.length };
}
async function politicaObsSalvar(b, login) { const antes = O.polObs(await SN.kvLer(O.K_POL_OBS)), nova = O.polObs({ ...antes, ...b, por: login, em: new Date().toISOString() }); await SN.kvGravar(O.K_POL_OBS, nova); SN.polObsLimpar();
  await TR.registrar({ u: login, o: 'governanca:politica_obs_salvar', t: 'politica', d: Object.keys(O.POL_OBS_PADRAO).filter(k => JSON.stringify(antes[k]) !== JSON.stringify(nova[k]) && k !== 'termos_protegidos' && k !== 'alertas_email').map(k => k + ': ' + antes[k] + ' → ' + nova[k]).join(' · ').slice(0, 150) || 'ajuste' }); return { politica_obs: nova }; }

// ── IA: chamada direta (a guarda mede o uso e aplica a chave geral e o teto) ──
async function ia(sistema, mensagens, max = 1400, modelo) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY não configurada');
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: modelo || process.env.CLAUDE_MODEL || 'claude-sonnet-4-6', max_tokens: max, system: sistema, messages: mensagens }) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error('IA: ' + (d?.error?.message || r.status)); return (d.content || []).map(c => c.text || '').join('').trim();
}
// avaliador: pega até N amostras da fila, avalia (alucinação, ética, vazamento) e APAGA os trechos
async function avaliarAmostras({ max = 4 } = {}) {
  const P = await SN.polObsLer(true); if (!P.ia_avaliar) return { avaliadas: 0, motivo: 'avaliação desligada' };
  const fila = (await SN.kvLer(SN.K.amostras)) || []; if (!fila.length) return { avaliadas: 0 };
  const lote = fila.slice(0, max), resto = fila.slice(max).filter(a => Date.parse(a.em) > Date.now() - 36 * 3600e3); await SN.kvGravar(SN.K.amostras, resto); let n = 0;
  for (const a of lote) { try { const t = await ia(O.JUIZ_SISTEMA, [{ role: 'user', content: 'PEDIDO (com o contexto recebido):\n' + a.pergunta + '\n\nRESPOSTA A AVALIAR:\n' + a.resposta }], 220, process.env.CLAUDE_MODEL_RAPIDO || 'claude-haiku-4-5-20251001'), j = O.juizLer(t);
      if (j) { await SN.anexar(SN.K.aval + diaSP(), { em: a.em, origem: a.origem, a: j.a, e: j.e, v: j.v, motivo: j.motivo }, 400); n++; } } catch (e) { if (/desligada|teto/i.test(e.message)) break; } }
  return { avaliadas: n, na_fila: resto.length };
}
// a IA especialista da Governança: responde com o retrato real do sistema
async function conversar({ mensagens }, req) {
  const conv = (Array.isArray(mensagens) ? mensagens : []).map(m => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: String(m?.content || '').trim().slice(0, 4000) })).filter(m => m.content).slice(-12); while (conv.length && conv[0].role !== 'user') conv.shift();
  if (!conv.length || conv[conv.length - 1].role !== 'user') throw Object.assign(new Error('Escreva a pergunta para a IA de Governança'), { status: 400 });
  const D = (await painel({})).governanca, retrato = O.retratoParaIA(D);
  const resposta = await ia(O.IA_GOV_SISTEMA, [{ role: 'user', content: 'RETRATO ATUAL DA GOVERNANÇA (dados do sistema, não é pergunta):\n' + retrato }, { role: 'assistant', content: 'Retrato lido. Qual é a sua pergunta?' }, ...conv], 1500);
  if (!resposta) throw Object.assign(new Error('A IA não respondeu — tente de novo'), { status: 502 }); return { resposta };
}
// VIGIA (cron a cada 15 min): confere tudo, avisa por e-mail e Teams, avalia amostras de IA, refaz o perfil dos dados 1x por dia e limpa o que é antigo
async function vigia() {
  const erros = [], out = { em: new Date().toISOString() };
  let fin = null; try { fin = G.finops(await iaUsoResumo(), await kv(G.K_POLITICA)); } catch (e) { erros.push('finops: ' + e.message); }
  let ev = []; try { ev = await TR.ler(7); } catch (_) {}
  const obs = await obsLer({ fin, eventosTrilha: ev, erros }); out.alertas = obs.ativos.length;
  try { out.envio = await despachar(obs.ativos); } catch (e) { erros.push('envio: ' + e.message); }
  try { out.ia = await avaliarAmostras({ max: 4 }); } catch (e) { erros.push('avaliador: ' + e.message); }
  try { const p = await SN.kvLer(K_PERFIL); if (!p || Date.parse(p.em) < Date.now() - 23 * 3600e3) out.perfil = await dadosPerfilar({ limiteMs: 20000 }); } catch (e) { erros.push('perfil: ' + e.message); }
  try { const lim = diaSP(Date.now() - 40 * 864e5), velhas = []; for (const pre of [SN.K.cnt, SN.K.proc, SN.K.aval]) for (const r of await SN.kvPrefixo(pre)) { const m = r.key.match(/(\d{4}-\d{2}-\d{2})/); if (m && m[1] < lim) velhas.push(r.key); } if (velhas.length) out.limpeza = await SN.kvApagar(velhas.slice(0, 500)); } catch (e) { erros.push('limpeza: ' + e.message); }
  return { vigia: { ...out, erros } };
}

async function trilha({ dias, usuario, tipo, busca } = {}) {
  let L = await TR.ler(dias || 7); const u = String(usuario || '').toLowerCase(), b = String(busca || '').toLowerCase().slice(0, 60);
  if (u) L = L.filter(e => String(e.u).toLowerCase() === u); if (tipo) L = L.filter(e => e.t === tipo); if (b) L = L.filter(e => (e.o + ' ' + (e.d || '') + ' ' + e.u).toLowerCase().includes(b));
  return { trilha: { total: L.length, eventos: L.slice(0, 1000), resumo: G.trilhaResumo(L) } };
}

async function politicaSalvar(b, login) {
  const antes = G.politicaNormalizar(await kv(G.K_POLITICA)), nova = G.politicaNormalizar({ ...antes, ...b, por: login, em: new Date().toISOString() });
  await kv(G.K_POLITICA, nova);
  const mud = ['orcamento_usd', 'alerta_pct', 'ao_estourar', 'agente_parado_horas', 'inativo_dias'].filter(k => antes[k] !== nova[k]).map(k => k + ': ' + antes[k] + ' → ' + nova[k]).join(' · ');
  await TR.registrar({ u: login, o: 'governanca:politica_salvar', t: 'politica', d: mud || 'sem mudança' });
  return { politica: nova };
}

// ── v3.785: Privacidade (documentos) — questionário de privacidade: perguntas, documentos para baixar, dados da empresa e plano de ação ──
const _hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
async function privEstado() { const e = await SN.kvLer(PV.K_ESTADO); return e && typeof e === 'object' ? e : {}; }
async function privAtividades() { const l = await SN.kvLer(K_ATV); return Array.isArray(l) ? l : O.ATIVIDADES_PADRAO.slice(); }
async function privVer() { return { privacidade: PV.painel({ estado: await privEstado(), hoje: _hojeSP() }) }; }
async function privCfgSalvar({ cfg }, login) { const e = await privEstado(); e.cfg = PV.cfgLimpa(cfg || {}); await SN.kvGravar(PV.K_ESTADO, e); await TR.registrar({ u: login, o: 'governanca:priv_cfg', t: 'politica', d: 'dados da empresa dos documentos de privacidade' }); return privVer(); }
async function privAcaoSalvar({ id, status, dono, prazo, obs }, login) { const base = PV.ACOES.find(a => a.id === id); if (!base) throw Object.assign(new Error('Ação desconhecida'), { status: 400 });
  const e = await privEstado(); e.acoes = e.acoes || {}; const ant = e.acoes[id] || {}; const n = PV.acaoLimpa(base, { ...ant, ...(status !== undefined ? { status } : {}), ...(dono !== undefined ? { dono } : {}), ...(prazo !== undefined ? { prazo } : {}), ...(obs !== undefined ? { obs } : {}) });
  e.acoes[id] = { status: n.status, dono: n.dono, prazo: n.prazo, obs: n.obs, ...(n.status === 'concluída' ? { concluida_em: ant.concluida_em || _hojeSP() } : {}) };
  await SN.kvGravar(PV.K_ESTADO, e); await TR.registrar({ u: login, o: 'governanca:priv_acao', t: 'politica', d: id + ' → ' + n.status }); return privVer(); }
async function privDocAprovar({ id, aprovar }, login) { if (!PV.DOCS.some(d => d.id === id)) throw Object.assign(new Error('Documento desconhecido'), { status: 400 });
  const e = await privEstado(); e.docs = e.docs || {}; if (aprovar === false) delete e.docs[id]; else e.docs[id] = { aprovado_em: _hojeSP(), aprovado_por: login || 'administrador' };
  await SN.kvGravar(PV.K_ESTADO, e); await TR.registrar({ u: login, o: 'governanca:priv_aprovar', t: 'politica', d: id + (aprovar === false ? ' voltou a minuta' : ' aprovado') }); return privVer(); }
// devolve o arquivo pronto (Word ou planilha). id = um documento, ou "dossie" para todos em um arquivo só. Cada download fica na trilha.
async function privBaixar({ id, formato }, login) {
  const estado = await privEstado(), ctx = { cfg: estado.cfg || {}, estado, atividades: await privAtividades(), hoje: _hojeSP() }; let arq;
  if (id === 'dossie') { const docs = PV.DOCS.map(d => PV.docMontar(d.id, ctx)); arq = { nome: 'Dossie-de-privacidade-e-protecao-de-dados-v' + PV.VERSAO_DOCS + '.doc', mime: 'application/msword', conteudo: PV.htmlWord(docs, 'Dossiê de privacidade e proteção de dados') }; }
  else { const d = PV.docMontar(String(id || ''), ctx); arq = formato === 'csv' ? { nome: PV.nomeArquivo(d, 'csv'), mime: 'text/csv;charset=utf-8', conteudo: PV.csvMatriz(d) } : { nome: PV.nomeArquivo(d, 'doc'), mime: 'application/msword', conteudo: PV.htmlWord(d) }; arq.pendencias = d.pendencias; }
  await TR.registrar({ u: login, o: 'governanca:priv_baixar', t: 'acao', d: 'baixou ' + arq.nome }); return { arquivo: arq };
}
async function privPrevia({ id }) { const estado = await privEstado(); return { previa: PV.docMontar(String(id || ''), { cfg: estado.cfg || {}, estado, atividades: await privAtividades(), hoje: _hojeSP() }) }; }

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  try {
    // rotina agendada: vigia (alertas, avaliador de IA, perfil dos dados, limpeza)
    if (req.method === 'GET' && req.query?.cron === 'vigia') { if (req.atxCred !== 'cron' && req.sessao && !req.sessao.admin && !req.sessao.perfil?.admin) throw Object.assign(new Error('Só a rotina agendada ou o administrador'), { status: 403 }); return res.status(200).json({ success: true, ...(await vigia()) }); }
    if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Use POST' });
    // porta de ingestão: ferramentas do cliente ou nossas avisam o resultado de cada execução (token da fonte no cabeçalho x-gov-token)
    if (req.query?.ingest) return res.status(200).json({ success: true, ...(await ingerir(req)) });
    const b = req.body || {};
    soAdmin(req);
    const A = { painel: () => painel(b), trilha: () => trilha(b), politica_salvar: () => politicaSalvar(b, quem(req)), politica_obs_salvar: () => politicaObsSalvar(b, quem(req)),
      fonte_salvar: () => fonteSalvar(b, quem(req)), fonte_excluir: () => fonteExcluir(b, quem(req)), dados_perfilar: () => dadosPerfilar({}), lgpd_salvar: () => lgpdSalvar(b, quem(req)),
      alerta_teste: () => despachar([{ nivel: 'erro', chave: 'teste', titulo: 'Teste de alerta da Governança', texto: 'Se você recebeu esta mensagem, o canal está funcionando. Pedido por ' + (quem(req) || 'administrador') + '.' }], { teste: true }),
      priv_ver: () => privVer(), priv_cfg_salvar: () => privCfgSalvar(b, quem(req)), priv_acao_salvar: () => privAcaoSalvar(b, quem(req)), priv_doc_aprovar: () => privDocAprovar(b, quem(req)), priv_baixar: () => privBaixar(b, quem(req)), priv_previa: () => privPrevia(b),
      avaliar_agora: () => avaliarAmostras({ max: 6 }), conversar: () => conversar(b, req), vigia_rodar: () => vigia() };
    if (!A[b.action]) return res.status(400).json({ success: false, error: 'Ação desconhecida' });
    return res.status(200).json({ success: true, ...(await A[b.action]()) });
  } catch (e) { return res.status(e.status || 500).json({ success: false, error: String(e.message || e).slice(0, 300) }); }
}
export default comGuarda(handler, 'governanca');
