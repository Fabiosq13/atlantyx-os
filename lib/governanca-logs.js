// lib/governanca-logs.js — v3.782 · ANÁLISE DE LOGS (Governança → Logs e erros) · puro, sem banco
// Pedido do fundador (20/12/2026): "dashboards de análise de log e interpretações e sugestões de solução de linhas de log com erros".
// Cada linha de erro é mascarada (sem e-mail, telefone, chave ou endereço de banco), classificada por regra, interpretada em português
// simples e recebe uma sugestão de solução. Linhas iguais viram um grupo, com contagem, primeira e última vez.
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
export const K_LOG = 'gov:log:', MAX_DIA = 400;
export const diaSP = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);

// tira da mensagem o que não pode ficar guardado: endereço de banco, chaves, tokens, e-mails, telefones e documentos
export function mascarar(m) {
  return txt(m, 600).replace(/\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?):\/\/\S+/gi, '$1://***')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***').replace(/\b(sk|pk|rk|ghp|gho|xox[abp]|gov)[-_][A-Za-z0-9_-]{12,}/g, '$1-***')
    .replace(/([?&](?:token|key|apikey|api_key|secret|senha|password|access_token|code)=)[^&\s"']+/gi, '$1***')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/gi, '***@***').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '***')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '***').replace(/\+?\b\d{10,14}\b/g, '***').slice(0, 300);
}
// linha gravada pelo guarda das APIs: quando, rota:ação, código HTTP, mensagem mascarada, duração, tipo de chamada
export function linha({ o, cod, m, ms, tipo } = {}, agora = new Date()) {
  return { em: agora.toISOString(), o: txt(o, 90) || '?', c: Number(cod) || 500, m: mascarar(m) || 'sem mensagem', ...(ms != null ? { ms: Math.round(Number(ms) || 0) } : {}), t: ['api', 'rotina', 'processo'].includes(tipo) ? tipo : 'api' };
}

// ── regras: a primeira que casar vale. grave = para o trabalho de alguém ou perde dado; aviso = costuma se resolver ou tem contorno ──
const area = o => { const r = String(o || '').toLowerCase(); return /qb|quickbooks|financeiro|fatur|cnab|nfse/.test(r) ? 'QuickBooks/financeiro' : /hubspot/.test(r) ? 'HubSpot' : /zapi|wa-|whats/.test(r) ? 'WhatsApp (Z-API)' : /voz|retell/.test(r) ? 'voz (Retell)' : /apollo/.test(r) ? 'Apollo' : /metricool|marketing|s2-/.test(r) ? 'marketing (Metricool)' : /email|gmail|imap|smtp/.test(r) ? 'e-mail' : ''; };
export const REGRAS = [
  { id: 'ia_credito', nome: 'IA sem crédito', nivel: 'grave', re: /credit balance|insufficient (credit|quota|funds)|billing|payment required|\b402\b/i,
    oque: () => 'O provedor de IA recusou a chamada por falta de crédito ou problema de cobrança. Tudo que usa IA nessa rota fica parado.', fazer: () => 'Coloque crédito na conta do provedor (Anthropic ou o que estiver em uso) e confira o limite mensal. Em Governança → FinOps de IA veja o gasto do mês.' },
  { id: 'limite', nome: 'Limite de uso atingido', nivel: 'aviso', re: /\b429\b|rate.?limit|too many requests|quota|overloaded|\b529\b|limite de (requisi|uso)/i,
    oque: o => 'O serviço ' + (area(o) ? 'de ' + area(o) + ' ' : 'externo ') + 'recusou por excesso de chamadas em pouco tempo.', fazer: () => 'Costuma voltar sozinho em minutos. Se repetir todo dia, espace a rotina (menos itens por rodada ou horário diferente) ou contrate um limite maior no serviço.' },
  { id: 'credencial', nome: 'Credencial recusada', nivel: 'grave', re: /\b401\b|\b403\b|unauthori[sz]ed|forbidden|invalid.?(token|grant|api.?key|credentials?|signature)|token (expirad|expired|inv[aá]lid)|expired|autentica[cç][aã]o|authentication|permission denied|not allowed|acesso negado/i,
    oque: o => 'A chave, o token ou a senha ' + (area(o) ? 'de ' + area(o) + ' ' : 'de uma integração ') + 'foi recusada: venceu, foi trocada ou não tem a permissão necessária.', fazer: o => /quickbooks/i.test(area(o)) ? 'Reconecte o QuickBooks na tela de conexão do QuickBooks, no Financeiro: a autorização vence e precisa ser refeita.' : 'Gere uma chave nova no serviço e atualize a variável correspondente na Vercel; depois faça um novo deploy. Nunca cole a chave em chat ou e-mail.' },
  { id: 'config', nome: 'Configuração faltando', nivel: 'grave', re: /n[aã]o (est[aá] )?configurad|not configured|missing (env|api.?key|required|config)|env(ironment)? var|vari[aá]vel .{0,30}(ausente|faltando|n[aã]o definida)|is not set|DATABASE_URL|sem (chave|token)/i,
    oque: () => 'Falta uma configuração (variável de ambiente ou cadastro) que essa rota precisa para funcionar.', fazer: () => 'Veja na mensagem qual variável ou cadastro falta, cadastre na Vercel (Settings → Environment Variables) e faça um novo deploy. A lista está em Conexões e uso da IA.' },
  { id: 'tempo', nome: 'Tempo esgotado', nivel: 'aviso', re: /time.?out|timed out|ETIMEDOUT|FUNCTION_INVOCATION_TIMEOUT|\b504\b|aborted|AbortError|deadline|tempo (esgotado|limite)/i,
    oque: o => 'A operação demorou mais que o limite' + (area(o) ? ', provavelmente esperando ' + area(o) : '') + ' e foi cortada.', fazer: () => 'Se foi uma vez, repita. Se repete: reduza o lote que a rotina processa por rodada, ou aumente o tempo máximo da função no vercel.json (limite de 300 s).' },
  { id: 'rede', nome: 'Serviço externo fora do ar', nivel: 'aviso', re: /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|network|\b502\b|\b503\b|bad gateway|service unavailable|getaddrinfo|indispon[ií]vel/i,
    oque: o => 'O sistema não conseguiu falar com ' + (area(o) || 'um serviço externo') + ': ele estava fora do ar ou instável naquele momento.', fazer: () => 'Em geral volta sozinho. Confira a página de status do serviço. Se durar mais de uma hora, a rotina fica sem rodar: veja em Processos o que ficou parado.' },
  { id: 'banco_estrutura', nome: 'Banco: tabela ou coluna não existe', nivel: 'grave', re: /relation .* does not exist|column .* does not exist|no such (table|column)|undefined (table|column)|tabela .* n[aã]o existe/i,
    oque: () => 'O código procurou uma tabela ou coluna que não existe neste banco. Costuma acontecer logo depois de uma versão nova ou em ambiente recém-instalado.', fazer: () => 'Abra a tela ligada a essa rota uma vez (o sistema cria as tabelas no primeiro uso). Se persistir, é defeito da versão: abra uma demanda na Esteira com esta linha.' },
  { id: 'banco_conexao', nome: 'Banco de dados indisponível', nivel: 'grave', re: /too many connections|connection (terminated|refused|closed)|could not connect|remaining connection slots|neon|database .* (unavailable|is starting)|banco (de dados )?(indispon|fora)/i,
    oque: () => 'O banco de dados recusou ou derrubou a conexão: estava reiniciando, sem vagas de conexão ou fora do ar.', fazer: () => 'Confira o painel do Neon (projeto ativo, limite do plano). Se for excesso de conexões em horário de muitas rotinas, espalhe os horários das tarefas agendadas.' },
  { id: 'banco_duplicado', nome: 'Registro duplicado ou regra do banco', nivel: 'aviso', re: /duplicate key|unique constraint|violates .* constraint|not-null constraint|foreign key|valor nulo/i,
    oque: () => 'O banco recusou a gravação: o registro já existe ou falta um campo obrigatório.', fazer: () => 'Normalmente o dado já estava gravado (clique duplo ou rotina repetida) e nada se perdeu. Se o erro vem sempre da mesma rota, o cadastro de origem tem um campo vazio: revise-o.' },
  { id: 'tamanho', nome: 'Envio grande demais', nivel: 'aviso', re: /\b413\b|payload too large|body exceeded|request entity too large|too large|max(imum)? (size|tokens|length)|context length|prompt is too long/i,
    oque: () => 'O arquivo, texto ou lote enviado passou do tamanho que o servidor ou a IA aceitam.', fazer: () => 'Envie em partes menores (arquivo menor, menos linhas por vez). Em rotina, reduza o lote.' },
  { id: 'formato', nome: 'Resposta em formato inesperado', nivel: 'aviso', re: /unexpected token|is not valid JSON|JSON\.parse|unexpected end of (JSON|input)|invalid json|malformed|resposta inv[aá]lida/i,
    oque: o => 'O sistema recebeu ' + (area(o) ? 'de ' + area(o) + ' ' : '') + 'uma resposta que não estava no formato esperado (em geral uma página de erro no lugar dos dados, ou a IA respondeu fora do padrão).', fazer: () => 'Repita uma vez. Se repetir, o serviço mudou a resposta ou está devolvendo erro: confira a integração; se for resposta da IA, abra uma demanda na Esteira para endurecer a leitura.' },
  { id: 'memoria', nome: 'Memória esgotada', nivel: 'grave', re: /out of memory|heap|memory limit|ENOMEM|allocation failed/i,
    oque: () => 'A função usou mais memória do que tem disponível e foi encerrada.', fazer: () => 'Reduza o volume processado de uma vez (lote menor, arquivo menor). Se for rotina, abra demanda na Esteira para processar em partes.' },
  { id: 'codigo', nome: 'Defeito de código', nivel: 'grave', re: /TypeError|ReferenceError|RangeError|SyntaxError|cannot read propert|is not a function|is not defined|undefined is not|of undefined|of null|is not iterable|maximum call stack/i,
    oque: () => 'O programa encontrou um caso que não estava previsto (um dado veio vazio ou em formato diferente do esperado). É defeito do sistema, não do usuário.', fazer: () => 'Abra uma demanda na Esteira de Demandas com esta linha e a rota. Enquanto não corrige, veja se algum cadastro ligado a essa rota está incompleto: preencher costuma contornar.' },
  { id: 'nao_encontrado', nome: 'Item não encontrado', nivel: 'aviso', re: /\b404\b|not found|n[aã]o encontrad|inexistente|does not exist/i,
    oque: o => 'A rota procurou algo ' + (area(o) ? 'em ' + area(o) + ' ' : '') + 'que não existe mais (foi apagado, renomeado ou o identificador está errado).', fazer: () => 'Confira se o item ainda existe na origem. Se a rota aponta para um cadastro antigo (pipeline, lista, agente), atualize o identificador na configuração.' },
  { id: 'interno', nome: 'Erro interno sem detalhe', nivel: 'aviso', re: /^HTTP 5\d\d$|internal server error|\b500\b|sem mensagem/i,
    oque: () => 'A rota terminou em erro, mas não deixou mensagem que explique a causa.', fazer: () => 'Veja o registro completo em Vercel → Logs, no horário indicado. Se repetir, abra demanda na Esteira pedindo que essa rota registre a causa.' }];
const OUTRO = { id: 'outro', nome: 'Não classificado', nivel: 'aviso', oque: () => 'Erro que as regras ainda não reconhecem.', fazer: () => 'Leia a mensagem e a rota. Se repetir, peça à IA de Governança para interpretar esta linha ou abra demanda na Esteira.' };
export function classificar(m, o) { const s = String(m || ''), r = REGRAS.find(x => x.re.test(s)) || OUTRO; return { categoria: r.id, nome: r.nome, nivel: r.nivel, interpretacao: r.oque(o), solucao: r.fazer(o) }; }

// mensagens iguais a menos de números, datas e identificadores viram a mesma assinatura
export const assinatura = (o, m) => String(o || '').split('?')[0] + '|' + String(m || '').toLowerCase().replace(/\b[0-9a-f]{8}-[0-9a-f-]{20,}\b/g, '#').replace(/\d+/g, '#').replace(/"[^"]{0,60}"|'[^']{0,60}'/g, '"…"').slice(0, 160);

// linhas = [{ em, o, c, m, ms, t }] → painel: totais, por dia, por categoria, por rota e grupos em ordem de prioridade
export function analisarLogs(linhas = [], { agora = Date.now(), dias = 14 } = {}) {
  const ini = agora - dias * 864e5, L = linhas.filter(l => l && l.em && Date.parse(l.em) >= ini && Date.parse(l.em) <= agora + 60000), G = new Map(), porDia = {}, porCat = {}, porRota = {};
  for (let i = dias - 1; i >= 0; i--) porDia[diaSP(agora - i * 864e5)] = 0;
  for (const l of L) { const k = assinatura(l.o, l.m), c = classificar(l.m, l.o), d = diaSP(Date.parse(l.em)), rota = String(l.o || '?');
    if (d in porDia) porDia[d]++; porRota[rota] = (porRota[rota] || 0) + 1;
    const pc = porCat[c.categoria] || (porCat[c.categoria] = { categoria: c.categoria, nome: c.nome, nivel: c.nivel, n: 0, rotas: new Set() }); pc.n++; pc.rotas.add(rota);
    const g = G.get(k) || { id: k, rota, tipo: l.t || 'api', ...c, n: 0, primeiro: l.em, ultimo: l.em, exemplo: l.m, codigo: l.c, dias: new Set() };
    g.n++; g.dias.add(d); if (l.em < g.primeiro) g.primeiro = l.em; if (l.em >= g.ultimo) { g.ultimo = l.em; g.exemplo = l.m; g.codigo = l.c; } G.set(k, g); }
  const h = em => (agora - Date.parse(em)) / 3600e3, peso = g => (g.nivel === 'grave' ? 1000 : 0) + (h(g.ultimo) <= 24 ? 400 : h(g.ultimo) <= 72 ? 150 : 0) + Math.min(300, g.n * 10) + (g.dias.size >= 3 ? 100 : 0);
  const grupos = [...G.values()].map(g => ({ ...g, dias: g.dias.size, novo: h(g.primeiro) <= 24, ativo: h(g.ultimo) <= 24, recorrente: g.dias.size >= 3 || g.n >= 5, prioridade: peso(g) })).sort((a, b) => b.prioridade - a.prioridade || b.n - a.n);
  const hoje = porDia[diaSP(agora)] || 0, ant = Object.entries(porDia).filter(([d]) => d !== diaSP(agora)).map(x => x[1]), media = ant.length ? ant.reduce((s, x) => s + x, 0) / ant.length : 0;
  return { dias, total: L.length, hoje, media_dia: Math.round(media * 10) / 10, tendencia: hoje > Math.max(3, media * 2) ? 'subindo' : hoje < media / 2 && media >= 2 ? 'caindo' : 'estavel',
    graves: grupos.filter(g => g.nivel === 'grave').length, grupos_total: grupos.length, novos: grupos.filter(g => g.novo).length, rotas: Object.keys(porRota).length,
    por_dia: Object.entries(porDia).map(([dia, n]) => ({ dia, n })), por_categoria: Object.values(porCat).map(c => ({ ...c, rotas: c.rotas.size, pct: L.length ? Math.round(c.n / L.length * 1000) / 10 : 0 })).sort((a, b) => b.n - a.n),
    por_rota: Object.entries(porRota).map(([rota, n]) => ({ rota, n })).sort((a, b) => b.n - a.n).slice(0, 12), grupos: grupos.slice(0, 60),
    resumo: !L.length ? 'Nenhuma linha de erro registrada no período.' : grupos.filter(g => g.nivel === 'grave' && g.ativo).length ? grupos.filter(g => g.nivel === 'grave' && g.ativo).length + ' problema(s) grave(s) ativo(s) nas últimas 24 horas. Comece pelo primeiro da lista.' : 'Sem problema grave ativo. Há ' + grupos.length + ' tipo(s) de erro no período para acompanhar.' };
}
