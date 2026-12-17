// lib/governanca.js — v3.759 · GOVERNANÇA DE IA do Atlantyx OS: contas e catálogos (sem banco, sem rede — testado em tests/governanca.test.js)
// Quatro blocos, como na arquitetura do fundador (governança = observabilidade + segurança + FinOps) mais políticas:
//   1) Inventário e observabilidade — todo agente, robô e rotina agendada: estado, última execução, falha, agenda parada
//   2) FinOps de IA — custo e tokens por área, origem, modelo e dia; orçamento mensal com alerta e teto
//   3) Segurança e acessos — usuários, perfis, integrações conectadas, postura e trilha de auditoria
//   4) Políticas e aprovações — o que a IA faz sozinha, o que exige aprovação humana e as regras que o código garante
export const K_POLITICA = 'gov:politica';
const num = (v, min, max, pad) => { const n = Number(v); return isFinite(n) ? Math.max(min, Math.min(max, n)) : pad; };
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const br = n => String(n).replace('.', ',');

// ── POLÍTICA EDITÁVEL ─────────────────────────────────────────────────────────────────────────────────────────────
export const POLITICA_PADRAO = { orcamento_usd: 0, alerta_pct: 80, ao_estourar: 'avisar', agente_parado_horas: 36, inativo_dias: 60 };
export function politicaNormalizar(p) {
  p = p && typeof p === 'object' ? p : {};
  return { orcamento_usd: r2(num(p.orcamento_usd, 0, 100000, POLITICA_PADRAO.orcamento_usd)), alerta_pct: Math.round(num(p.alerta_pct, 10, 100, POLITICA_PADRAO.alerta_pct)),
    ao_estourar: p.ao_estourar === 'bloquear' ? 'bloquear' : 'avisar', agente_parado_horas: Math.round(num(p.agente_parado_horas, 6, 720, POLITICA_PADRAO.agente_parado_horas)),
    inativo_dias: Math.round(num(p.inativo_dias, 7, 365, POLITICA_PADRAO.inativo_dias)), ...(p.por ? { por: String(p.por).slice(0, 80) } : {}), ...(p.em ? { em: String(p.em).slice(0, 30) } : {}) };
}
// o teto do mês está valendo e foi atingido? (usado pela guarda das chamadas de IA; sem orçamento definido, nunca bloqueia)
export function tetoAtingido(politica, gastoMes) { const p = politicaNormalizar(politica); return p.ao_estourar === 'bloquear' && p.orcamento_usd > 0 && (Number(gastoMes) || 0) >= p.orcamento_usd; }

// ── REGRAS QUE O CÓDIGO GARANTE (não são editáveis na tela: mudam só com nova versão do sistema) ─────────────────────
export const REGRAS_FIXAS = [
  { id: 'ia_chave', area: 'Toda a IA', regra: 'Chave geral da IA: desligada, nenhuma chamada a provedor de IA sai do sistema', onde: 'Guarda das APIs (toda chamada externa passa por ela)' },
  { id: 'teto', area: 'Toda a IA', regra: 'Teto mensal de gasto: com "bloquear" ligado, as chamadas de IA param ao atingir o orçamento do mês', onde: 'Guarda das APIs + política desta tela' },
  { id: 'acoes', area: 'Ações do sistema', regra: 'A IA só PROPÕE ações de uma lista fechada; nada executa sem aprovação de uma pessoa', onde: 'Kanban de Ações do sistema' },
  { id: 'email', area: 'E-mail', regra: 'E-mail de abordagem e cobrança nasce como rascunho; o envio é um clique humano', onde: 'Floresta de Vendas, Financeiro' },
  { id: 'anuncio', area: 'Mídia paga', regra: 'Anúncio pago é sempre criado PAUSADO', onde: 'Campanhas e anúncios' },
  { id: 'whats', area: 'WhatsApp', regra: 'Limite diário de primeiros contatos por WhatsApp, com rampa de aquecimento', onde: 'Floresta de Vendas → limites' },
  { id: 'cliente', area: 'Dados', regra: 'Nome e dado real de cliente não entram em prompt de agente criado no ATLAS', onde: 'ATLAS (filtro no pedido)' },
  { id: 'social', area: 'Redes sociais', regra: 'Robôs de teste nunca fazem ação social real (curtir, seguir, enviar, comprar)', onde: 'Agente de QA (modo simulado)' },
  { id: 'agente', area: 'Agentes', regra: 'Agente novo nasce em rascunho; só roda sozinho depois de publicado por quem pode aprovar a área', onde: 'ATLAS → estados rascunho, teste, publicado' },
  { id: 'login', area: 'Acesso', regra: 'Toda API exige login (ou segredo de rotina agendada); 8 tentativas erradas bloqueiam por 15 minutos', onde: 'Guarda das APIs e tela de login' },
  { id: 'segredo', area: 'Segredos', regra: 'Chaves e senhas ficam só nas variáveis de ambiente; esta tela mostra apenas se existem, nunca o valor', onde: 'Vercel → variáveis de ambiente' }
];

// ── ÁREA DE CADA CHAMADA DE IA (a origem é "arquivo da API:ação") ────────────────────────────────────────────────────
const AREAS = [
  ['Marketing', /^(metricool|campanhas|campanha-disparo|s2-creative|media|media-upload|image-gen|higgsfield|analytics|lead-capture)\b/],
  ['Vendas', /^(vendas|vendas-outbound|prospeccao|prospect-scan|apollo|hubspot|crm|decisor-map|followup-cron|outreach-batch|wa-batch-generate|wa-response|rfp-monitor|phantom|meeting-schedule|portal-cadastro)\b/],
  ['Financeiro', /^(financeiro|faturamento|cnab|qb-oauth|termo-excel)\b/],
  ['Estratégia', /^(estrategia|business-plan|s1-strategy|s1-data|placar)\b/],
  ['Projetos', /^(pmo|projetos-tatico)\b/],
  ['Pessoas', /^(rh)\b/],
  ['Desenvolvimento e QA', /^(fabrica|dev-pipeline|qa|qa-externo|agente-ideias)\b/],
  ['Atlantyx TV', /^(atv|tv|tendencias)\b/],
  ['Gestão e ATLAS', /^(s1-intel|claude|reunioes|todo|briefing-cron|email-intel|mcp|health)\b/]
];
export function areaDaOrigem(origem) { const o = String(origem || '').toLowerCase(); for (const [nome, re] of AREAS) if (re.test(o)) return nome; return 'Outras'; }

// ── FINOPS ────────────────────────────────────────────────────────────────────────────────────────────────────────
// resumo = saída de iaUsoResumo(mes) (lib/qa-guard.js). Devolve o mês pronto para a tela, com orçamento e agrupamento por área.
export function finops(resumo, politica, { cambio = null } = {}) {
  const R = resumo || {}, P = politicaNormalizar(politica), gasto = r2(R.custo), prev = R.previsao == null ? null : r2(R.previsao), orc = P.orcamento_usd;
  const pct = orc > 0 ? Math.round(gasto / orc * 1000) / 10 : null, pctPrev = orc > 0 && prev != null ? Math.round(prev / orc * 1000) / 10 : null;
  const estado = orc <= 0 ? 'sem_orcamento' : gasto >= orc ? 'estourado' : pct >= P.alerta_pct ? 'alerta' : pctPrev != null && pctPrev > 100 ? 'vai_estourar' : 'ok';
  const A = {}; for (const o of R.por_origem || []) { const k = areaDaOrigem(o.origem), a = A[k] || (A[k] = { area: k, n: 0, tokens: 0, custo: 0, parcial: false }); a.n += o.n || 0; a.tokens += (o.in || 0) + (o.out || 0) + (o.cw || 0) + (o.cr || 0); a.custo += o.custo || 0; if (o.parcial) a.parcial = true; }
  const por_area = Object.values(A).map(a => ({ ...a, custo: r2(a.custo), pct: gasto > 0 ? Math.round(a.custo / gasto * 1000) / 10 : null })).sort((x, y) => y.custo - x.custo || y.tokens - x.tokens);
  const lin = o => ({ n: o.n || 0, tokens: (o.in || 0) + (o.out || 0) + (o.cw || 0) + (o.cr || 0), custo: r2(o.custo), parcial: !!o.parcial });
  return { mes: R.mes || null, meses: R.meses || [], gasto, previsao: prev, chamadas: R.chamadas || 0, tokens: (R.in || 0) + (R.out || 0) + (R.cw || 0) + (R.cr || 0), parcial: !!R.parcial,
    orcamento: orc, pct, pct_previsto: pctPrev, estado, alerta_pct: P.alerta_pct, ao_estourar: P.ao_estourar, bloqueando: tetoAtingido(P, gasto), cambio: cambio || null,
    por_area, por_origem: (R.por_origem || []).slice(0, 15).map(o => ({ origem: o.origem, area: areaDaOrigem(o.origem), ...lin(o) })),
    por_modelo: (R.por_modelo || []).map(o => ({ modelo: o.modelo, ...lin(o) })), por_dia: (R.por_dia || []).map(o => ({ dia: o.dia, ...lin(o) })).sort((a, b) => (a.dia < b.dia ? -1 : 1)) };
}

// ── OBSERVABILIDADE ───────────────────────────────────────────────────────────────────────────────────────────────
const horasDesde = (iso, agora) => { const t = Date.parse(iso || ''); return isFinite(t) ? (agora - t) / 3600e3 : null; };
// agente/relatório/análise do ATLAS → linha do inventário com a saúde
export function saudeAgente(it, { agora = Date.now(), paradoHoras = 36 } = {}) {
  const a = it.agenda || null, ex = (Array.isArray(it.execucoes) ? [...it.execucoes].sort((x, y) => (String(x?.em || '') < String(y?.em || '') ? 1 : -1))[0] : null) || null;
  const temAgenda = !!(a && a.freq && a.ativa !== false), ultima = ex?.em || (a?.ultimo ? a.ultimo + 'T12:00:00Z' : null), h = horasDesde(ultima, agora);
  const limite = a?.freq === 'semanal' ? Math.max(paradoHoras, 8 * 24) : a?.freq === 'mensal' ? Math.max(paradoHoras, 33 * 24) : paradoHoras;
  let saude = 'ok', motivo = '';
  if (it.estado !== 'publicado') { saude = temAgenda ? 'parado' : 'rascunho'; motivo = temAgenda ? 'tem agenda mas não está publicado: não roda sozinho' : 'ainda não publicado'; }
  else if (!temAgenda) { saude = 'manual'; motivo = 'publicado, sem agenda (roda só quando pedem)'; }
  else if (ex?.erro) { saude = 'falhou'; motivo = String(ex.erro).slice(0, 160); }
  else if (h == null) { saude = 'atencao'; motivo = 'publicado com agenda, mas ainda sem execução registrada'; }
  else if (h > limite) { saude = 'parado'; motivo = 'sem rodar há ' + Math.round(h) + ' h (o esperado é até ' + limite + ' h)'; }
  return { id: it.id, tipo: 'agente', nome: String(it.titulo || it.pedido || 'Sem título').slice(0, 120), area: it.assunto || 'geral', classe: it.tipo || 'agente', dono: it.criado_por || '—', estado: it.estado || 'rascunho',
    agenda: temAgenda ? (a.freq === 'diaria' ? 'todo dia' : a.freq === 'semanal' ? 'toda semana' : 'todo mês') + (a.hora != null ? ' às ' + a.hora + 'h' : '') : null, ultima, saude, motivo };
}
// robô de custo (lib/robos.js listar().robos) → linha do inventário
export function saudeRobo(r, ultimoIso, { agora = Date.now() } = {}) {
  const h = horasDesde(ultimoIso, agora);
  const saude = !r.ligado ? 'desligado' : r.aviso ? 'atencao' : 'ok';
  return { id: r.id, tipo: 'robo', nome: r.nome, area: areaDaOrigem(String(r.origem || '')), classe: 'robô', dono: r.alterado_por || 'sistema', estado: r.ligado ? 'ligado' : 'desligado', agenda: r.quando || null,
    ultima: ultimoIso || null, horas: h == null ? null : Math.round(h), saude, motivo: !r.ligado ? 'desligado em Robôs e custo de IA' : r.aviso ? String(r.aviso.msg || '').slice(0, 160) : '', modelo: r.modelo, custo_7d_dia: r2(r.custo_7d_dia), chamadas_7d: r.chamadas_7d || 0 };
}
// rotina agendada (vercel.json) → linha do inventário, com o texto do horário em Brasília
export function rotina(c) {
  const path = String(c.path || ''), m = path.match(/^\/api\/([a-z0-9-]+)(?:\?(.*))?$/i), api = m ? m[1] : path, q = m && m[2] ? m[2] : '';
  return { id: path, tipo: 'rotina', nome: api + (q ? ' · ' + q.replace(/&/g, ' · ') : ''), area: areaDaOrigem(api), classe: 'rotina agendada', dono: 'sistema', estado: 'agendada', agenda: cronTexto(c.schedule), cron: c.schedule };
}
// "30 11 * * 1-5" (UTC) → "dias úteis, 08:30" (Brasília); o que não souber traduzir devolve a expressão original
export function cronTexto(expr) {
  const p = String(expr || '').trim().split(/\s+/); if (p.length !== 5) return String(expr || '');
  const [mi, ho, dm, , ds] = p;
  const dias = ds === '*' ? (dm === '*' ? 'todo dia' : 'dia ' + dm + ' do mês') : ds === '1-5' ? 'dias úteis' : 'dia da semana ' + ds;
  if (mi === '*' && ho === '*') return 'a cada minuto';
  if (/^\*\/\d+$/.test(mi) && ho === '*') return 'a cada ' + mi.slice(2) + ' min';
  if (ho === '*') return dias + ', de hora em hora (minuto ' + mi + ')';
  if (/^\*\/\d+$/.test(ho)) return dias + ', a cada ' + ho.slice(2) + ' h';
  const hs = ho.split(',').flatMap(x => { const r = x.match(/^(\d+)-(\d+)$/); return r ? [r[1] + '–' + r[2]] : [x]; });
  const br = h => { if (/–/.test(h)) { const [a, b] = h.split('–').map(Number); return String((a + 21) % 24).padStart(2, '0') + 'h às ' + String((b + 21) % 24).padStart(2, '0') + 'h'; } return String((Number(h) + 21) % 24).padStart(2, '0') + ':' + String(mi.split(',')[0]).padStart(2, '0'); };
  if (!hs.every(h => /^\d+(–\d+)?$/.test(h))) return String(expr);
  return dias + ', ' + hs.map(br).join(' · ') + (mi.includes(',') ? ' (minutos ' + mi + ')' : '');
}

// ── SEGURANÇA ─────────────────────────────────────────────────────────────────────────────────────────────────────
// integrações: só o NOME da variável e se existe (true/false). Nunca o valor.
export const INTEGRACOES = [
  { id: 'anthropic', nome: 'Claude (Anthropic)', tipo: 'IA', env: ['ANTHROPIC_API_KEY'] }, { id: 'openai', nome: 'OpenAI', tipo: 'IA', env: ['OPENAI_API_KEY'] }, { id: 'groq', nome: 'Groq', tipo: 'IA', env: ['GROQ_API_KEY'] },
  { id: 'ideogram', nome: 'Ideogram (imagens)', tipo: 'IA', env: ['IDEOGRAM_API_KEY'] }, { id: 'higgsfield', nome: 'Higgsfield (vídeo)', tipo: 'IA', env: ['HF_API_KEY_ID', 'HF_API_KEY_SECRET'] }, { id: 'retell', nome: 'Retell (IARA de voz)', tipo: 'IA', env: ['RETELL_API_KEY'] },
  { id: 'hubspot', nome: 'HubSpot', tipo: 'Vendas', env: ['HUBSPOT_TOKEN'] }, { id: 'apollo', nome: 'Apollo', tipo: 'Vendas', env: ['APOLLO_API_KEY'] }, { id: 'zapi', nome: 'Z-API (WhatsApp)', tipo: 'Vendas', env: ['ZAPI_INSTANCE', 'ZAPI_TOKEN'] },
  { id: 'metricool', nome: 'Metricool', tipo: 'Marketing', env: ['METRICOOL_USER_TOKEN', 'METRICOOL_USER_ID'] }, { id: 'quickbooks', nome: 'QuickBooks', tipo: 'Financeiro', env: ['QB_CLIENT_ID', 'QB_CLIENT_SECRET'] },
  { id: 'smtp', nome: 'E-mail (envio)', tipo: 'E-mail', env: ['EMAIL_SMTP_USER', 'EMAIL_SMTP_PASS'] }, { id: 'imap', nome: 'E-mail (leitura)', tipo: 'E-mail', env: ['EMAIL_IMAP_USER', 'EMAIL_IMAP_PASS'] },
  { id: 'github', nome: 'GitHub (Esteira de Demandas)', tipo: 'Desenvolvimento', env: ['GITHUB_TOKEN'] }, { id: 'livekit', nome: 'LiveKit (Atlantyx TV)', tipo: 'Vídeo', env: ['LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'] }
];
export function integracoes(env = {}) { return INTEGRACOES.map(i => ({ id: i.id, nome: i.nome, tipo: i.tipo, conectada: i.env.every(k => !!env[k]), parcial: i.env.some(k => !!env[k]) && !i.env.every(k => !!env[k]), variaveis: i.env })); }

// usuários e perfis → linhas sem dado sensível (sem hash de senha) + sinais
export function acessos(usuarios = [], perfis = [], { agora = Date.now(), inativoDias = 60 } = {}) {
  const P = new Map(perfis.map(p => [p.id, p]));
  const L = usuarios.map(u => { const p = P.get(u.perfil_id), dias = u.ultimo_login ? Math.floor((agora - Date.parse(u.ultimo_login)) / 864e5) : null;
    return { login: u.login, nome: u.nome || '', perfil: p?.nome || '(sem perfil)', admin: !!p?.admin, ativo: u.ativo !== false, telas: p?.admin ? 'todas' : (p?.telas || []).length, ultimo_login: u.ultimo_login || null, dias_sem_login: dias,
      trocar_senha: !!u.trocar_senha, sinal: u.ativo === false ? 'desativado' : !p ? 'sem perfil' : dias == null ? 'nunca entrou' : dias > inativoDias ? 'inativo há ' + dias + ' dias' : '' }; })
    .sort((a, b) => Number(b.admin) - Number(a.admin) || a.login.localeCompare(b.login));
  return { usuarios: L, ativos: L.filter(u => u.ativo).length, admins: L.filter(u => u.admin && u.ativo).length, perfis: perfis.map(p => ({ nome: p.nome, admin: !!p.admin, telas: p.admin ? 'todas' : (p.telas || []).length, usuarios: usuarios.filter(u => u.perfil_id === p.id).length })) };
}
// postura: checagens objetivas de configuração (cada uma: ok, o que é, o que fazer)
export function postura({ authAtiva, env = {}, acc, iaLigada, politica }) {
  const P = politicaNormalizar(politica), C = [];
  const add = (id, ok, nome, fazer, grave = false) => C.push({ id, ok: !!ok, nome, fazer: ok ? '' : fazer, grave: !ok && grave });
  add('login', authAtiva, 'Login obrigatório está ligado', 'Crie o usuário administrador: sem login, qualquer pessoa com o endereço entra no sistema', true);
  add('cron', !!env.CRON_SECRET, 'Rotinas agendadas têm segredo próprio (CRON_SECRET)', 'Defina CRON_SECRET na Vercel: sem ele as rotinas são aceitas só pelo identificador do navegador', true);
  add('sessao', !!env.ATX_SESSAO_SEGREDO, 'Segredo da sessão está nas variáveis de ambiente', 'Defina ATX_SESSAO_SEGREDO na Vercel; hoje o segredo está guardado no banco');
  add('zapi', !env.ZAPI_INSTANCE || !!env.ZAPI_WEBHOOK_TOKEN, 'Webhook do WhatsApp exige token', 'Defina ZAPI_WEBHOOK_TOKEN: hoje o webhook confere só o identificador da instância');
  add('admins', acc ? acc.admins >= 1 && acc.admins <= 3 : true, 'Número de administradores entre 1 e 3', acc && acc.admins > 3 ? 'Há ' + acc.admins + ' administradores ativos: reduza para quem precisa' : 'Não há administrador ativo');
  const parados = acc ? acc.usuarios.filter(u => u.ativo && /^inativo|nunca entrou/.test(u.sinal)).length : 0;
  add('inativos', parados === 0, 'Nenhum usuário ativo sem uso', parados + ' usuário(s) ativo(s) sem entrar há mais de ' + P.inativo_dias + ' dias (ou que nunca entraram): desative quem não usa');
  add('senha', acc ? !acc.usuarios.some(u => u.ativo && u.trocar_senha) : true, 'Ninguém com troca de senha pendente', 'Há usuário com senha provisória ainda não trocada');
  add('orcamento', P.orcamento_usd > 0, 'Orçamento mensal de IA definido', 'Defina o orçamento do mês em Políticas: sem ele não há alerta nem teto de gasto');
  add('ia', iaLigada !== undefined, 'Chave geral da IA lida com sucesso', 'Não consegui ler o estado da chave geral da IA');
  const ok = C.filter(c => c.ok).length;
  return { itens: C, ok, total: C.length, nota: Math.round(ok / C.length * 100), graves: C.filter(c => c.grave).length };
}
// trilha → resumo (por usuário, por tipo, falhas de login)
export function trilhaResumo(eventos = []) {
  const U = {}, T = {}; let falhas = 0;
  for (const e of eventos) { T[e.t] = (T[e.t] || 0) + 1; if (e.t === 'login_falhou') { falhas++; continue; } const u = U[e.u] || (U[e.u] = { usuario: e.u, n: 0, ultimo: e.em }); u.n++; if (e.em > u.ultimo) u.ultimo = e.em; }
  return { total: eventos.length, por_tipo: T, login_falhou: falhas, por_usuario: Object.values(U).sort((a, b) => b.n - a.n).slice(0, 20) };
}

// ── ALERTAS (o que pede atenção agora, do mais grave ao mais leve) ───────────────────────────────────────────────────
export function alertas({ inventario = [], fin, post, trilha, iaLigada, pendentes = 0 }) {
  const A = [], add = (nivel, bloco, texto, acao) => A.push({ nivel, bloco, texto, acao: acao || '' });
  if (iaLigada === false) add('aviso', 'observabilidade', 'A chave geral da IA está DESLIGADA: nenhum agente ou robô que usa IA está rodando', 'Religue em "IA · desligada" na barra lateral');
  if (fin?.bloqueando) add('grave', 'finops', 'Teto de gasto de IA atingido: as chamadas de IA estão bloqueadas até o fim do mês ou até o orçamento subir', 'Políticas → orçamento mensal');
  else if (fin?.estado === 'estourado') add('grave', 'finops', 'O gasto de IA do mês (US$ ' + br(fin.gasto) + ') passou do orçamento (US$ ' + br(fin.orcamento) + ')', 'FinOps → veja por área e origem');
  else if (fin?.estado === 'alerta') add('aviso', 'finops', 'O gasto de IA chegou a ' + br(fin.pct) + '% do orçamento do mês', 'FinOps');
  else if (fin?.estado === 'vai_estourar') add('aviso', 'finops', 'No ritmo atual o mês fecha em ' + br(fin.pct_previsto) + '% do orçamento de IA', 'FinOps');
  for (const i of inventario) { if (i.saude === 'falhou') add('grave', 'observabilidade', 'Agente "' + i.nome + '" falhou na última execução: ' + i.motivo, 'Inventário');
    else if (i.saude === 'parado') add('aviso', 'observabilidade', (i.tipo === 'agente' ? 'Agente' : 'Robô') + ' "' + i.nome + '": ' + i.motivo, 'Inventário'); }
  for (const c of post?.itens || []) if (!c.ok) add(c.grave ? 'grave' : 'aviso', 'seguranca', c.fazer, 'Segurança');
  if (trilha?.login_falhou >= 5) add('aviso', 'seguranca', trilha.login_falhou + ' tentativas de login com senha errada nos últimos dias', 'Segurança → trilha');
  if (pendentes > 0) add('info', 'politicas', pendentes + ' ação(ões) proposta(s) pela IA aguardando a sua aprovação', 'Políticas → aprovações');
  const peso = { grave: 0, aviso: 1, info: 2 }; return A.sort((a, b) => peso[a.nivel] - peso[b.nivel]);
}
