import { comGuarda, iaEstado, iaUsoResumo, authAtiva } from '../lib/qa-guard.js';
import * as G from '../lib/governanca.js';
import * as TR from '../lib/governanca-trilha.js';
import * as RB from '../lib/robos.js';
import { ROBOS } from '../lib/robos-catalogo.js';
import { carregar as acessoCarregar } from '../lib/acesso.js';
import * as ATLAS from '../lib/atlas-itens.js';
import * as ACOES from '../lib/acoes-sistema.js';
import { readFileSync } from 'node:fs';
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
  const cont = k => inventario.filter(i => i.tipo === k).length, saude = s => inventario.filter(i => i.saude === s).length;
  return { governanca: { gerado_em: new Date(agora).toISOString(), erros,
    ia: ia ? { ligada: !!ia.ligada, por: ia.por || null, desde: ia.desde || null } : null,
    alertas: G.alertas({ inventario, fin, post, trilha, iaLigada: ia ? ia.ligada : undefined, pendentes: pend.length }),
    resumo: { agentes: cont('agente'), robos: cont('robo'), rotinas: cont('rotina'), publicados: inventario.filter(i => i.tipo === 'agente' && i.estado === 'publicado').length, falhas: saude('falhou'), parados: saude('parado'),
      gasto_mes: fin.gasto, orcamento: fin.orcamento, pct_orcamento: fin.pct, postura: post.nota, usuarios_ativos: A.ativos, aprovacoes: pend.length },
    inventario, finops: fin,
    seguranca: { acessos: A, integracoes: G.integracoes(process.env), postura: post, trilha: { ...trilha, dias: dias || 7, eventos: eventos.slice(0, 200) } },
    politicas: { editavel: politica, fixas: G.REGRAS_FIXAS, executores: ACOES.catalogo(), pendentes: pend.slice(0, 30).map(a => ({ id: a.id, titulo: a.titulo, tipo: a.executor, impacto: a.impacto, porque: a.porque, criado_em: a.criado_em, fonte: a.origem?.fonte || '' })),
      decisoes: acoes.filter(a => a.status !== 'proposta').slice(0, 40).map(a => ({ id: a.id, titulo: a.titulo, tipo: a.executor, status: a.status, por: a.aprovada_por || (a.log || []).slice(-1)[0]?.por || '', em: a.concluida_em || a.aprovada_em || (a.log || []).slice(-1)[0]?.em || a.criado_em, erro: a.erro || '' })) } } };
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

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Use POST' });
  const b = req.body || {};
  try {
    soAdmin(req);
    const A = { painel: () => painel(b), trilha: () => trilha(b), politica_salvar: () => politicaSalvar(b, quem(req)) };
    if (!A[b.action]) return res.status(400).json({ success: false, error: 'Ação desconhecida' });
    return res.status(200).json({ success: true, ...(await A[b.action]()) });
  } catch (e) { return res.status(e.status || 500).json({ success: false, error: String(e.message || e).slice(0, 300) }); }
}
export default comGuarda(handler, 'governanca');
