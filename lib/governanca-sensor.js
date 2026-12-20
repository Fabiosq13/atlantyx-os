// lib/governanca-sensor.js — v3.763 · SENSORES da Governança: pequenos registros que a guarda das APIs (lib/qa-guard.js) e a porta de
// ingestão gravam no kv_store. Nunca lançam (um sensor não pode derrubar o que está medindo) e nunca guardam conteúdo: só contagens,
// estados e, na amostra para o avaliador de IA, um trecho temporário que é apagado depois de avaliado. Sem dependência de qa-guard.
import crypto from 'node:crypto';
import { K_POL_OBS, polObs } from './governanca-obs.js';
import { K_LOG, MAX_DIA as LOG_MAX, linha as logLinha, diaSP as logDia } from './governanca-logs.js';   // v3.782: log de erros das APIs e rotinas
const diaSP = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
let _sql = null;
async function db() { if (globalThis.__GOV_MEM) return null; if (!process.env.DATABASE_URL) return null; if (!_sql) { const { neon } = await import('@neondatabase/serverless'); _sql = neon(process.env.DATABASE_URL); } return _sql; }
const val = v => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (_) { return null; } };
export const K = { cnt: 'gov:cnt:', cron: 'gov:cron:', proc: 'gov:proc:', amostras: 'gov:ia:amostras', aval: 'gov:ia:aval:' };

export async function kvLer(k) { const m = globalThis.__GOV_MEM; if (m) return m[k] ?? null; const s = await db(); if (!s) return null; const r = (await s`SELECT value FROM kv_store WHERE key=${k}`)[0]; return r ? val(r.value) : null; }
export async function kvGravar(k, v) { const m = globalThis.__GOV_MEM; if (m) { m[k] = JSON.parse(JSON.stringify(v)); return; } const s = await db(); if (!s) throw new Error('Banco indisponível'); await s`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; }
export async function kvPrefixo(prefixo) { const m = globalThis.__GOV_MEM; if (m) return Object.keys(m).filter(k => k.startsWith(prefixo)).map(k => ({ key: k, value: m[k] })); const s = await db(); if (!s) return []; return (await s`SELECT key, value FROM kv_store WHERE key LIKE ${prefixo.replace(/[%_]/g, x => '\\' + x) + '%'}`).map(r => ({ key: r.key, value: val(r.value) })); }
export async function kvApagar(chaves) { if (!chaves.length) return 0; const m = globalThis.__GOV_MEM; if (m) { chaves.forEach(k => delete m[k]); return chaves.length; } const s = await db(); if (!s) return 0; await s`DELETE FROM kv_store WHERE key = ANY(${chaves}) AND key LIKE 'gov:%'`; return chaves.length; }

// soma atômica num contador
export async function contar(chave, n = 1) {
  try { const k = K.cnt + String(chave).slice(0, 200), m = globalThis.__GOV_MEM; if (m) { m[k] = { n: ((m[k] && m[k].n) || 0) + n }; return true; }
    const s = await db(); if (!s) return false;
    await s`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify({ n })}, NOW()) ON CONFLICT (key) DO UPDATE SET value = jsonb_build_object('n', COALESCE((kv_store.value::jsonb->>'n')::bigint, 0) + ${n}::bigint)::text, updated_at = NOW()`; return true;
  } catch (_) { return false; }
}
// acrescenta um item a uma lista, de forma atômica, até um máximo
export async function anexar(k, item, max = 2000) {
  try { const m = globalThis.__GOV_MEM; if (m) { const L = m[k] || (m[k] = []); if (L.length < max) L.push(item); return true; }
    const s = await db(); if (!s) return false;
    try { await s`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify([item])}, NOW()) ON CONFLICT (key) DO UPDATE SET value = CASE WHEN jsonb_array_length(kv_store.value::jsonb) >= ${max} THEN kv_store.value::text ELSE (kv_store.value::jsonb || EXCLUDED.value::jsonb)::text END, updated_at = NOW()`; }
    catch (_) { const L = (await kvLer(k)) || []; if (Array.isArray(L) && L.length < max) { L.push(item); await kvGravar(k, L); } }
    return true;
  } catch (_) { return false; }
}

// política destes blocos, com 60 s de memória (a guarda consulta a cada chamada de IA)
let _pol = { em: 0, v: polObs(null) };
export async function polObsLer(forcar) { if (!forcar && Date.now() - _pol.em < 60000) return _pol.v; try { _pol = { em: Date.now(), v: polObs(await kvLer(K_POL_OBS)) }; } catch (_) { _pol = { em: Date.now(), v: _pol.v }; } return _pol.v; }
export function polObsLimpar() { _pol = { em: 0, v: polObs(null) }; }

// ── rotinas nossas (crons): estado da última execução. Rotina de minuto em minuto grava no máximo a cada 10 min enquanto estiver ok. ──
const _ultCron = new Map();
// v3.782: uma linha por resposta com erro (HTTP 500 ou exceção). Mensagem mascarada, no máximo ${LOG_MAX} linhas por dia. Nunca lança.
export async function logErro(e) { try { return await anexar(K_LOG + logDia(), logLinha(e), LOG_MAX); } catch (_) { return false; } }
export async function cronEstado(path, { s = 'ok', ms = null, m = '' } = {}) {
  try { const p = String(path || '').slice(0, 140); if (!p) return false; const u = _ultCron.get(p);
    if (u && u.s === s && s === 'ok' && Date.now() - u.em < 10 * 60000) return true; _ultCron.set(p, { s, em: Date.now() });
    const k = K.cron + p, v = { em: new Date().toISOString(), s, ms, m: String(m || '').slice(0, 200) }, mem = globalThis.__GOV_MEM;
    if (mem) { mem[k] = { ...v, f: s === 'erro' ? ((mem[k] && mem[k].f) || 0) + 1 : 0 }; return true; }
    const sq = await db(); if (!sq) return false;
    await sq`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify({ ...v, f: s === 'erro' ? 1 : 0 })}, NOW()) ON CONFLICT (key) DO UPDATE SET value = (${JSON.stringify(v)}::jsonb || jsonb_build_object('f', CASE WHEN ${s} = 'erro' THEN COALESCE((kv_store.value::jsonb->>'f')::int, 0) + 1 ELSE 0 END))::text, updated_at = NOW()`; return true;
  } catch (_) { return false; }
}

// ── acessos negados. A origem é um código embaralhado que muda todo dia: serve para contar "a mesma origem", não para identificar o IP. ──
export function origemDoIp(ip, dia = diaSP()) { const seg = process.env.ATX_SESSAO_SEGREDO || process.env.CRON_SECRET || 'atlantyx-os'; return crypto.createHmac('sha256', seg + '|' + dia).update(String(ip || 'sem-ip')).digest('hex').slice(0, 8); }
let _negJanela = { em: 0, n: 0 };
export async function negado(rota, ip) {
  if (Date.now() - _negJanela.em > 60000) _negJanela = { em: Date.now(), n: 0 }; if (++_negJanela.n > 40) return false;   // sob enxurrada, não vira carga no banco
  const d = diaSP(); return contar('neg:' + d + '|' + String(rota || '?').replace(/[|]/g, ' ').slice(0, 60) + '|' + origemDoIp(ip, d));
}
// ── vazamento: tipos encontrados no texto enviado a um provedor de IA (só contagem, por origem) ──
export async function vazamento(origem, achados) { const d = diaSP(), o = String(origem || '?').replace(/[|]/g, ' ').slice(0, 80); for (const [tipo, n] of Object.entries(achados || {})) if (n > 0) await contar('vaz:' + d + '|' + o + '|' + tipo, n); }
// ── amostra para o avaliador (alucinação, ética, vazamento): respeita o máximo do dia; o trecho é apagado depois de avaliado ──
export async function amostra(a, maxDia = 20) {
  try { if (!a) return false; const d = diaSP(), c = await kvLer(K.cnt + 'amo:' + d); if (((c && c.n) || 0) >= maxDia) return false; await contar('amo:' + d); return anexar(K.amostras, a, 30); } catch (_) { return false; }
}
