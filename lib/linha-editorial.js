// lib/linha-editorial.js — v3.755 · LINHA EDITORIAL das campanhas do agente de marketing (funções puras)
// Uma linha editorial é uma diretriz do fundador que vale para uma PARTE das campanhas (ex.: 50%): tema, setores, o que pode ser afirmado.
// Antes o chat do agente dizia "mudei" mas só reescrevia o texto descritivo do agente — nada chegava ao ciclo nem aos posts programados.
// Agora a linha é dado do sistema (kv 'mkt:linha_editorial'): o ciclo diário usa nela a parte pedida e os posts futuros são refeitos.
export const K_LINHA = 'mkt:linha_editorial', MARCA = 'LINHA EDITORIAL';
// linha pedida pelo fundador em 14/12/2026 (vale enquanto ele não gravar outra ou desligar pelo chat)
export const LINHA_PADRAO = { id: 'barramento_ia_2026_12', ativa: true, pct: 50, nome: 'Barramento de IA e benefícios da IA nas empresas', criada_em: '2026-12-14',
  briefing: 'Marketing digital direto e objetivo sobre os benefícios da IA nas empresas. Explique em linguagem de diretoria o que é um BARRAMENTO DE IA: a camada que liga os sistemas que a empresa já tem (ERP, financeiro, CRM, atendimento, planilhas e bases antigas) a agentes de IA, com governança e segurança, para que a IA trabalhe com os dados e os processos reais da empresa — sem trocar os sistemas. Mostre as vantagens da integração pelo barramento: um ponto único de conexão em vez de várias integrações soltas, agentes que conversam entre áreas, controle de acesso e de custo, e ganho de escala a cada novo agente.',
  pode_afirmar: 'Pode afirmar, de forma geral, SEM números e SEM citar nome de cliente, que clientes da Atlantyx reduzem custo e aumentam o lucro ao implantar soluções de IA em processos e na tomada de decisão.',
  setores: ['Energia elétrica', 'Indústria farmacêutica', 'Setor financeiro'], publico: 'C-levels (CEO, CFO, COO, CIO)',
  subtemas: ['o que é um barramento de IA e por que a empresa precisa de um', 'as vantagens de integrar os sistemas da empresa por um barramento de IA', 'os benefícios que a IA gera nos processos da empresa', 'IA na tomada de decisão da diretoria', 'redução de custo e aumento de lucro com IA em processos e decisão'] };
const txt = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().substring(0, n);
export function normalizarLinha(x) {
  if (!x || typeof x !== 'object') return null;
  const pct = Math.max(0, Math.min(100, Math.round(Number(x.pct)) || 0)), briefing = txt(x.briefing, 1400); if (!briefing) return null;
  const lista = (v, n, t) => (Array.isArray(v) ? v : String(v || '').split(/[;\n]|,(?!\s*\d)/)).map(s => txt(s, t)).filter(Boolean).slice(0, n);
  return { id: txt(x.id, 60) || 'linha_' + Date.now().toString(36), ativa: x.ativa !== false && pct > 0, pct, nome: txt(x.nome, 90) || 'Linha editorial', briefing, pode_afirmar: txt(x.pode_afirmar, 400),
    setores: lista(x.setores, 8, 60), publico: txt(x.publico, 120), subtemas: lista(x.subtemas, 10, 160), criada_em: txt(x.criada_em, 30) || new Date().toISOString().slice(0, 10), por: txt(x.por, 60) };
}
// quais posições recebem a linha: espalha a porcentagem de forma regular (50% = um sim, um não)
export const usaLinha = (i, pct) => pct > 0 && Math.floor((i + 1) * pct / 100) > Math.floor(i * pct / 100);
// tema que vai para o redator: gira setor e subtema para os posts não saírem iguais
export function temaDaLinha(L, i = 0) {
  const s = (L.setores || []).length ? L.setores[i % L.setores.length] : '', st = (L.subtemas || []).length ? L.subtemas[i % L.subtemas.length] : '';
  return [`${MARCA} "${L.nome}" (diretriz do fundador — siga à risca, ela vale sobre o tema padrão).`, st ? 'ASSUNTO DESTE POST: ' + st + '.' : '', s ? 'SETOR E LEITOR DESTE POST: ' + s + (L.publico ? ' — ' + L.publico : '') + '.' : (L.publico ? 'LEITOR: ' + L.publico + '.' : ''),
    'DIRETRIZ: ' + L.briefing, L.pode_afirmar || '', 'Tom: objetivo, de marketing digital, benefício claro na primeira linha. Sem jargão técnico.'].filter(Boolean).join(' ').substring(0, 1900);
}
export const rotuloDaLinha = (L, i = 0) => txt(`${L.nome.split(' e ')[0]} · ${(L.subtemas || [])[i % Math.max(1, (L.subtemas || []).length)] || L.nome}`, 55);
export const jaNaLinha = r => String((r && r.tema) || '').startsWith(MARCA);
// dos posts futuros, quais converter para chegar na porcentagem pedida (conta os que já estão na linha)
export function escolherFuturos(rows, pct) {
  const todos = (rows || []).slice().sort((a, b) => `${a.data}T${a.hora}`.localeCompare(`${b.data}T${b.hora}`)), ja = todos.filter(jaNaLinha).length, alvo = Math.round(todos.length * pct / 100), faltam = Math.max(0, alvo - ja);
  const livres = todos.filter(r => !jaNaLinha(r)); if (!faltam || !livres.length) return { total: todos.length, ja, alvo, escolhidos: [] };
  const passo = livres.length / faltam, esc = []; for (let k = 0; k < faltam && k < livres.length; k++) { const r = livres[Math.min(livres.length - 1, Math.floor(k * passo + passo / 2))]; if (!esc.includes(r)) esc.push(r); }
  return { total: todos.length, ja, alvo, escolhidos: esc };
}
// bloco que a IA do chat emite quando o fundador manda mudar a linha: <linha_editorial pct="50" nome="…" setores="a; b">briefing</linha_editorial>
export function extrairLinha(resposta) {
  const s = String(resposta || ''), m = s.match(/<linha_editorial([^>]*)>([\s\S]*?)<\/linha_editorial>/i); if (!m) return { linha: null, limpo: s };
  const at = k => { const x = m[1].match(new RegExp(k + '\\s*=\\s*"([^"]*)"', 'i')); return x ? x[1] : ''; }, desligar = /^(0|nao|não|off|desligar)$/i.test(at('pct').trim()) || /desligar\s*=\s*"?(sim|true|1)/i.test(m[1]);
  const limpo = (s.slice(0, m.index) + s.slice(m.index + m[0].length)).replace(/\n{3,}/g, '\n\n').trim();
  if (desligar) return { linha: { desligar: true }, limpo };
  return { linha: normalizarLinha({ pct: at('pct') || 50, nome: at('nome'), setores: at('setores'), publico: at('publico'), subtemas: at('subtemas'), pode_afirmar: at('pode_afirmar'), briefing: m[2] }), limpo };
}
