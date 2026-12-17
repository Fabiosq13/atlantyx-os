// lib/governanca-trilha.js — v3.759 · TRILHA DE AUDITORIA do Atlantyx OS (Governança de IA → Segurança e acessos)
// Quem fez o quê e quando: ações que MUDAM algo (salvar, excluir, enviar, publicar, aprovar, ligar/desligar…), logins e tentativas
// de login. Guarda só: hora, usuário, rota:ação e um detalhe curto. NUNCA guarda corpo da requisição, senha, token ou IP.
// Sem tabela nova: uma chave por dia no kv_store ('gov:trilha:AAAA-MM-DD' → lista), acrescentada de forma atômica.
// Arquivo sem dependência de qa-guard (é o qa-guard que importa este), para não criar ciclo.
export const K_TRILHA = 'gov:trilha:';
export const MAX_DIA = 3000;
const diaSP = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// ação que muda alguma coisa? (leituras ficam fora: seriam milhares por dia e não dizem nada)
const MUDA = /(^|[_:=-])(salvar|gravar|criar|novo|nova|excluir|apagar|remover|deletar|arquivar|enviar|disparar|publicar|agendar|aprovar|rejeitar|decidir|validar|definir|ligar|desligar|ativar|desativar|pausar|importar|mover|mudar|editar|atualizar|aplicar|executar|rodar|pagar|baixar_pagamento|conciliar|lancar|gerar|restaurar|trocar|sincronizar|conectar|desconectar|liberar|cancelar|encerrar|reabrir|forcar)(_|$)/i;
const LEITURA = /(^|[_:=-])(obter|listar|ler|ver|status|painel|resumo|detalhe|buscar|consultar|opcoes|simular|previa|preview|conversar|sugerir|carregar|diagnostico)(_|$)/i;
export function sensivel(origem) {
  if (/^governanca:/.test(String(origem || ''))) return false;   // a API da Governança registra as próprias mudanças, com o detalhe do que mudou
  const acao = String(origem || '').split(':').slice(1).join(':'); if (!acao || /^cron=/.test(acao)) return false;
  if (LEITURA.test(acao) && !MUDA.test(acao)) return false;
  return MUDA.test(acao);
}
export function evento({ u, o, t = 'acao', d = '' } = {}, agora = new Date()) {
  const tipo = ['acao', 'login', 'login_falhou', 'acesso', 'politica', 'ia'].includes(t) ? t : 'acao';
  return { em: agora.toISOString(), u: txt(u, 80) || '—', o: txt(o, 90), t: tipo, ...(d ? { d: txt(d, 160) } : {}) };
}

let _sql = null;
async function db() { if (!process.env.DATABASE_URL) return null; if (!_sql) { const { neon } = await import('@neondatabase/serverless'); _sql = neon(process.env.DATABASE_URL); } return _sql; }
const val = v => { try { const x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x : []; } catch (_) { return []; } };

// grava um evento; nunca lança (a trilha não pode derrubar a ação que está registrando)
export async function registrar(e) {
  try {
    const ev = evento(e), k = K_TRILHA + diaSP();
    const m = globalThis.__GOV_MEM; if (m) { const L = m[k] || (m[k] = []); if (L.length < MAX_DIA) L.push(ev); return true; }
    const s = await db(); if (!s) return false;
    try {
      await s`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify([ev])}, NOW())
        ON CONFLICT (key) DO UPDATE SET value = CASE WHEN jsonb_array_length(kv_store.value::jsonb) >= ${MAX_DIA} THEN kv_store.value::text
          ELSE (kv_store.value::jsonb || EXCLUDED.value::jsonb)::text END, updated_at = NOW()`;
    } catch (_) { // coluna em outro tipo: lê, acrescenta e regrava
      const r = (await s`SELECT value FROM kv_store WHERE key=${k}`)[0], L = val(r?.value); if (L.length >= MAX_DIA) return true; L.push(ev);
      await s`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(L)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
    }
    return true;
  } catch (_) { return false; }
}
// eventos dos últimos N dias (mais recente primeiro)
export async function ler(dias = 7) {
  const n = Math.max(1, Math.min(90, parseInt(dias) || 7)), chaves = Array.from({ length: n }, (_, i) => K_TRILHA + diaSP(Date.now() - i * 864e5));
  const m = globalThis.__GOV_MEM; let L = [];
  if (m) chaves.forEach(k => { L = L.concat(m[k] || []); });
  else { const s = await db(); if (!s) return []; const rows = await s`SELECT key, value FROM kv_store WHERE key = ANY(${chaves})`; rows.forEach(r => { L = L.concat(val(r.value)); }); }
  return L.filter(e => e && e.em).sort((a, b) => (a.em < b.em ? 1 : -1));
}
