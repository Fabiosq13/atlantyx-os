// v3.591: item = conversa em fluxo (ajustar, testar e implantar pelo chat) · v3.564 — ASSUNTOS · tela do ATLAS por assunto (abas, opções numeradas, "Precisa de você", biblioteca do que o ATLAS criou, barra embaixo)
// Dados reais: só o que o ATLAS criou (api/s1-intel atlas_*). Rascunho (só você) → Em teste → Publicado no assunto. Agente/tela exigem aprovação do dono.
(function () {
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const nota = (m, t) => { try { toast(m, t || 'success'); } catch (_) {} };
  const dt = s => s ? new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  async function api(action, payload = {}) {
    const r = await fetch('/api/s1-intel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...payload }) });
    const d = await r.json().catch(() => ({ success: false, error: r.status === 504 ? 'Demorou demais — tente de novo' : 'HTTP ' + r.status }));
    if (d.success === false || !r.ok) throw new Error(d.error || 'falha'); return d;
  }
  // v3.776: aba Diretoria logo depois do Início (abre a tela de Diretoria; só aparece para quem tem a tela liberada)
  const abaDir = () => { try { return window.DIRETORIA && (typeof window._telaPermitida !== 'function' || window._telaPermitida('s0diretoria')) ? '<button class="as-tab" onclick="DIRETORIA.abrir()">🏛 Diretoria</button>' : ''; } catch (_) { return ''; } };
  const TABS = ['comercial', 'vendas', 'marketing', 'financeiro', 'projetos', 'estrategia', 'pessoas', 'juridico', 'dados', 'produtos', 'atendimento', 'desenvolvimento', 'email', 'dashboards', 'integracoes'];   // v3.578: todas as áreas de atuação do menu
  const ICO = { comercial: '🤝', marketing: '📣', financeiro: '💰', projetos: '🗂️', estrategia: '🧭', integracoes: '🔌', pessoas: '👥', juridico: '⚖️', dados: '🗄️', produtos: '📦' };
  Object.assign(ICO, { atendimento: '🎧', desenvolvimento: '🛠️', email: '📬', dashboards: '📊' });
  const TICO = { agente: '🤖', relatorio: '📄', analise: '🔎', tela: '🖥️' };
  const EST = { rascunho: ['Rascunho · só você', 'pe'], teste: ['Em teste', 'te'], publicado: ['Publicado', 'ok'] };
  // Opções numeradas (teclas 1–9 e 0): "ir" abre uma tela que já existe; "pedir" pede algo novo ao ATLAS.
  const OPC = {
    marketing: [
      ['Ver', 'Análise de Marketing', 'Leitura dos dados e plano', { ir: 's1marketing' }], ['Ver', 'Campanhas de Marketing', 'Orgânico e pago', { ir: 's2macro' }], ['Ver', 'Kanban de posts', 'Calendário e aprovação', { ir: 's2kanban' }],
      ['Criar', 'Post com imagem', 'O ATLAS escreve, você aprova', { pedir: ['agente', 'Agente que prepara toda semana 3 rascunhos de posts sobre IA para empresas de energia, para eu aprovar'] }], ['Criar', 'Campanha paga', 'Nasce sempre pausada', { ir: 's2campanha' }], ['Criar', 'Página de captura', 'Para webinar ou oferta', { pedir: ['tela', 'Página de captura simples para um webinar, com formulário e confirmação'] }],
      ['Gerar', 'Relatório de custo por lead', 'Por campanha e canal', { pedir: ['relatorio', 'Relatório semanal de Marketing: leads por origem, custo por lead por campanha e reuniões geradas'] }], ['Gerar', 'Resumo para o conselho', 'Leads, reuniões e investimento', { pedir: ['analise', 'Resumo de Marketing para o conselho de segunda: o que funcionou, o que está caro e o que fazer'] }],
      ['Conectar', 'Metricool e Ideogram', 'Agenda, métricas e imagens', { ir: 's2social' }], ['Conectar', 'Ações do sistema', 'Aprovar o que a IA propõe', { ir: 's1acoessis' }]],
    financeiro: [
      ['Ver', 'Realizado QuickBooks', 'O que já aconteceu', { ir: 's3realizado' }], ['Ver', 'Fluxo futuro 12 meses', 'Caixa e competência', { ir: 's3fluxo' }], ['Ver', 'Agenda de despesas', 'Pagamentos do mês', { ir: 's3agenda' }],
      ['Criar', 'Agente de cobrança', 'Só gera rascunho', { pedir: ['agente', 'Agente que lista toda manhã os recebíveis vencidos e prepara rascunhos de cobrança, sem enviar nada'] }], ['Criar', 'Gerente Financeiro IA', 'Pergunte com os números reais', { ir: 's3gerente' }],
      ['Gerar', 'Relatório de caixa da semana', 'Saldo, a pagar e a receber', { pedir: ['relatorio', 'Relatório semanal de caixa: saldo, contas a pagar e a receber dos próximos 15 dias e alertas'] }], ['Gerar', 'Análise de margem', 'Por projeto e por mês', { pedir: ['analise', 'Análise de margem por projeto e onde estamos abaixo da meta de 35%'] }],
      ['Conectar', 'Conciliação bancária', 'Status no QuickBooks', { ir: 's3conciliacao' }], ['Conectar', 'Remessa de pagamentos', 'CNAB', { ir: 's3cnab' }]],
    comercial: [
      ['Ver', 'Floresta de vendas', 'Kanban de leads e negócios', { ir: 's7floresta' }], ['Ver', 'Painel de vendas IA', 'Funil e metas', { ir: 's7painel' }], ['Ver', 'Leads esquecidos', 'Quem parou de ser trabalhado', { ir: 's7esquecidos' }],
      ['Criar', 'Proposta', 'Elaboração com IA', { ir: 's7propostas' }], ['Criar', 'Agente de follow-up', 'Só gera rascunho de e-mail', { pedir: ['agente', 'Agente que identifica leads sem contato há 7 dias e prepara rascunhos de follow-up, sem enviar'] }],
      ['Gerar', 'Relatório do funil', 'Etapas, conversão e ticket', { pedir: ['relatorio', 'Relatório semanal do funil comercial: leads por etapa, conversão, ticket médio e negócios parados'] }], ['Gerar', 'Análise de perdas', 'Por que não fechamos', { pedir: ['analise', 'Análise dos motivos de perda de negócios e o que mudar na abordagem'] }],
      ['Conectar', 'HubSpot', 'Atualizar do CRM', { ir: 's7clientes' }]]
  };
  // v3.578: cada área abre as telas que já existem dela (tecla = número) e mantém os pedidos ao ATLAS
  const TELAS = {
    vendas: [['Floresta de Vendas', 's7floresta'], ['Painel de Vendas IA', 's7painel'], ['Elaboração de Propostas', 's7propostas'], ['Pipeline HubSpot', 's7pipe'], ['Leads esquecidos', 's7esquecidos'], ['Metas + KPIs', 's7kpi'], ['Feed de Prospecção', 's7feed'], ['Clientes do CRM', 's7clientes'], ['Reuniões + Briefings', 's7meet'], ['Outreach em lote', 's7outreach']],
    projetos: [['Status Report', 's9status'], ['Painel Mestre', 's9painel'], ['Raio-X do projeto', 's9raiox'], ['Agenda do GP', 's9agenda']],
    estrategia: [['Plano estratégico', 's1plano'], ['Visão e Metas', 's1metas'], ['Placar de Metas', 's1placar'], ['OKRs', 's1okr'], ['Business Plan', 's1bp']],
    pessoas: [['Departamento Pessoal', 's8rh'], ['Cadastro de funcionários', 's8funcionarios'], ['Organograma', 's8organograma'], ['Papéis e responsabilidades', 's8papeis']],
    juridico: [['Jurídico e Compliance', 's5juridico'], ['Análise de contratos', 's5contratos']],
    dados: [['Engenharia de Dados', 's12hub'], ['Novo projeto de dados', 's12novo'], ['Modelagem DW', 's12modelagem']],
    atendimento: [['Atendimento omnichannel', 's10atend'], ['Inside Sales + SDR', 's11sales']],
    desenvolvimento: [['Desenvolvimento, QA e versões', 's6dev'], ['Esteira de entrega', 's6fabrica'], ['QA de produtos', 's6qaprod'], ['Linha de produção', 's6pipeline']],
    email: [['Caixa de entrada', 'email'], ['RFPs', 'emailrfp'], ['Respostas de vendas', 'emailvendas'], ['Projetos', 'emailprojetos']],
    dashboards: [['Dashboard Studio', 's13hub'], ['Novo dashboard', 's13novo'], ['Mockup interativo', 's13mockup'], ['Dashboard financeiro', 's1dash']],
    integracoes: [['Ações do sistema', 's1acoessis'], ['Metricool e Ideogram', 's2social'], ['HubSpot (clientes)', 's7clientes']]
  };
  const GENERICO = a => [
    ['Gerar', 'Relatório de ' + a, 'O ATLAS monta com o que você pedir', { pedir: ['relatorio', 'Relatório semanal de ' + a + ' com os pontos que precisam de atenção'] }],
    ['Gerar', 'Análise de ' + a, 'Situação, riscos e recomendações', { pedir: ['analise', 'Análise da situação atual de ' + a + ' com riscos e recomendações'] }],
    ['Criar', 'Agente de ' + a, 'Roda sozinho, só com ações seguras', { pedir: ['agente', 'Agente que acompanha ' + a + ' toda semana e me avisa o que exige decisão'] }],
    ['Criar', 'Tela nova de ' + a, 'Vai para revisão antes de entrar no menu', { pedir: ['tela', 'Tela com o resumo de ' + a + ' e os itens que precisam de ação'] }]];

  // v3.691: sem assunto escolhido (assunto = '') a tela fica em FEED — o que aconteceu e o que espera decisão, de todos os assuntos
  const S = { cat: null, assunto: '', salvarEm: 'estrategia', acoes: [], itens: [], aguardando: 0, atividade: null, sel: 0, tipo: 'analise', ocupado: false };
  const nomeA = k => (S.cat?.assuntos || {})[k] || k;
  const opcoes = () => (OPC[S.assunto] || (TELAS[S.assunto] || []).map(t => ['Ver', t[0], 'Abre a tela', { ir: t[1] }]).concat(GENERICO(nomeA(S.assunto))).slice(0, 10)).map((o, i) => ({ g: o[0], t: o[1], s: o[2], a: o[3], n: (i + 1) % 10 }));

  async function abrir() {
    const box = $('asApp'); if (!box) return;
    try { if (!S.cat) S.cat = await api('atlas_catalogo'); await carregar(); } catch (e) { box.innerHTML = '<div style="padding:30px;color:#B42318;">Erro: ' + esc(e.message) + '</div>'; }
  }
  async function carregar() {
    const d = await api('atlas_listar', S.assunto ? { assunto: S.assunto } : {}); S.itens = d.itens || []; S.aguardando = d.aguardando || 0; S.atividade = d.atividade; render();
    if (!S.assunto) api('acoes_listar').then(r => { S.acoes = r.itens || []; if (!S.assunto) render(); }).catch(() => {});
  }
  function trocar(a) { S.assunto = a; S.sel = 0; carregar().catch(e => nota(e.message, 'error')); }

  // ── FEED (tela inicial, sem assunto) ──
  const haQuanto = iso => { const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : m < 1440 ? 'há ' + Math.round(m / 60) + ' h' : m < 2880 ? 'ontem' : 'há ' + Math.round(m / 1440) + ' dias'; };
  function feedItens() {
    const F = [];
    S.itens.forEach(i => { const a = nomeA(i.assunto), ic = ICO[i.assunto] || '📁', tp = S.cat.tipos[i.tipo] || i.tipo;
      if (i.aprovacao === 'pedida' && i.pode_aprovar && i.estado !== 'publicado') F.push({ fixo: 1, em: i.atualizado_em || i.criado_em, ic: '🔔', a, k: i.assunto, t: 'Aprovação pedida: ' + i.titulo, p: tp + ' criado por ' + (i.criado_por || '—') + '. Revise e publique ou devolva.', b: 'Revisar', f: "ASSUNTOS.ver('" + i.id + "')", hot: 1 });
      else if (i.estado === 'publicado') F.push({ em: i.publicado_em || i.atualizado_em || i.criado_em, ic, a, k: i.assunto, t: tp + ' publicado: ' + i.titulo, p: 'Disponível em ' + a + ' › ' + (S.cat.pastas[i.tipo] || '') + '.', b: 'Abrir', f: "ASSUNTOS.ver('" + i.id + "')" });
      else if (i.meu) F.push({ em: i.atualizado_em || i.criado_em, ic, a, k: i.assunto, t: (i.estado === 'teste' ? 'Em teste: ' : 'Rascunho seu: ') + i.titulo, p: tp + ' — ' + (i.estado === 'teste' ? 'confira o resultado e publique quando estiver bom.' : 'só você vê. Teste e publique quando estiver bom.'), b: 'Continuar', f: "ASSUNTOS.ver('" + i.id + "')" });
      else F.push({ em: i.atualizado_em || i.criado_em, ic, a, k: i.assunto, t: tp + ' em preparo: ' + i.titulo, p: 'Criado por ' + (i.criado_por || '—') + '.', b: 'Ver', f: "ASSUNTOS.ver('" + i.id + "')" }); });
    (S.acoes || []).filter(x => x.tipo !== 'todo').forEach(x => { const ir =   /* v3.741: tarefa do To-do não entra mais no feed — o To-do tem link próprio em Assuntos */ "nav('s1acoessis',document.querySelector('.sbi[onclick*=s1acoessis]'))";
      if (x.status === 'proposta') F.push({ fixo: 1, em: x.criado_em, ic: '⚡', a: 'Ações do sistema', t: 'A IA propõe: ' + x.titulo, p: (x.executor || x.tipo) + ' — nada é executado antes da sua aprovação.', b: 'Decidir', f: ir, hot: 1 });
      else if (['executada', 'concluida', 'falhou', 'erro'].includes(x.status)) F.push({ em: (x.log && x.log.length && x.log[x.log.length - 1].em) || x.criado_em, ic: /falh|erro/.test(x.status) ? '⚠️' : '✅', a: 'Ações do sistema', t: (/falh|erro/.test(x.status) ? 'Ação falhou: ' : 'Ação executada: ') + x.titulo, p: (x.log && x.log.length && x.log[x.log.length - 1].t) || '', b: 'Ver', f: ir }); });
    return F.filter(x => x.em).sort((x, y) => (y.fixo || 0) - (x.fixo || 0) || String(y.em).localeCompare(String(x.em)));
  }
  // v3.786: uma caixa de seleção no lugar da fileira de abas de departamento
  function seletor(atual) { const ks = Object.keys(S.cat.assuntos), ord = TABS.filter(k => S.cat.assuntos[k]).concat(ks.filter(k => !TABS.includes(k)));
    return '<div class="as-tabs as-sel"><label for="asDep">Departamento</label><select id="asDep" class="as-dep" onchange="ASSUNTOS.irDep(this.value)"><option value=""' + (atual ? '' : ' selected') + '>🏠 Início (todos)</option>' + (abaDir() ? '<option value="__dir">🏛 Diretoria</option>' : '')
      + ord.map(k => '<option value="' + k + '"' + (k === atual ? ' selected' : '') + '>' + (ICO[k] || '📁') + ' ' + esc(nomeA(k)) + '</option>').join('') + '</select></div>'; }
  function irDep(v) { if (v === '__dir') { try { window.DIRETORIA.abrir(); } catch (_) {} return; } trocar(v); }
  function renderFeed(box) {
    const ordE = { publicado: 0, teste: 1, rascunho: 2 }, AG = S.itens.filter(i => i.tipo === 'agente' && i.estado in ordE).sort((a, b) => ordE[a.estado] - ordE[b.estado] || String(b.atualizado_em || b.criado_em).localeCompare(String(a.atualizado_em || a.criado_em)));   // v3.741
    const nTodo = (S.acoes || []).filter(x => x.tipo === 'todo' && x.status === 'proposta').length;
    const F = feedItens(), prec = F.filter(x => x.fixo), outros = Object.keys(S.cat.assuntos).filter(k => !TABS.includes(k)), hoje = new Date().toISOString().slice(0, 10), deHoje = F.filter(x => String(x.em).slice(0, 10) === hoje).length;
    box.innerHTML = seletor('')
      + '<div class="as-hero"><div class="as-orb"></div><div><h1>Atlantyx OS: <b>' + (prec.length ? prec.length + ' item(ns) esperando a sua decisão' : 'nada esperando a sua decisão') + '</b>.</h1>'
      + '<div class="as-kp"><div><small>Precisam de você</small><b>' + prec.length + '</b></div><div><small>Movimentos hoje</small><b>' + deHoje + '</b></div></div></div></div>'
      + '<div class="as-body"><div class="as-left">'
      + '<div class="as-band" style="margin-bottom:14px;"><div class="as-bh">🤖 Agentes <span class="c">' + AG.length + '</span></div>'
      + (AG.length ? '<div class="as-mini">' + AG.map(i => '<div class="m" onclick="ASSUNTOS.ver(\'' + i.id + '\')"><div class="tp">' + (ICO[i.assunto] || '📁') + ' ' + esc(nomeA(i.assunto)) + ' <span class="as-st ' + (i.estado === 'publicado' ? 'ok' : EST[i.estado][1]) + '">' + (i.estado === 'publicado' ? 'Em produção' : i.estado === 'teste' ? 'Em teste' : 'Rascunho') + '</span></div><b>' + esc(i.titulo) + '</b><small>' + (i.agenda && i.agenda.freq ? (i.estado === 'publicado' ? '⏰ roda sozinho' : '<span style="color:#B45309;font-weight:700;">⚠ agenda parada: só roda em produção</span>') : 'sem agenda') + ' · ' + (i.criado_por ? 'por ' + esc(i.criado_por) + ' · ' : '') + dt(i.atualizado_em || i.criado_em) + '</small></div>').join('') + '</div>'
        : '<div class="as-vazio">Nenhum agente criado ainda. Peça um na barra de baixo (“Agente que…”) ou entre em um assunto.</div>') + '</div>'
      + '<div class="as-band"><div class="as-bh">O que aconteceu e o que espera você <span class="c">' + F.length + '</span></div>'
      + (F.length ? '<div style="display:flex;flex-direction:column;gap:8px;">' + F.slice(0, S.feedTudo ? 40 : 10).map(x => '<div class="as-d' + (x.hot ? ' hot' : '') + '" style="flex-direction:row;align-items:flex-start;gap:10px;"><div style="font-size:20px;line-height:1.2;">' + x.ic + '</div><div style="flex:1;min-width:0;"><b>' + esc(x.t) + '</b><p style="margin:2px 0 0;">' + esc(x.p) + '</p><small style="color:var(--mut);font-size:12px;">' + (x.k ? '<a href="#" style="color:var(--pet);" onclick="event.preventDefault();ASSUNTOS.trocar(\'' + x.k + '\')">' + esc(x.a) + '</a>' : esc(x.a)) + ' · ' + haQuanto(x.em) + '</small></div><button class="as-bt' + (x.hot ? ' p' : '') + '" style="flex-shrink:0;" onclick="' + x.f + '">' + x.b + '</button></div>').join('') + '</div>' + (F.length > 10 ? '<button class="as-bt as-mais" onclick="ASSUNTOS.feedTudo()">' + (S.feedTudo ? 'Mostrar só os 10 mais recentes' : 'Mostrar mais (' + Math.min(F.length, 40) + ')') + '</button>' : '')
        : '<div class="as-vazio">O feed está vazio. Peça algo ao ATLAS na barra de baixo ou entre em um assunto pelas abas — tudo o que for criado, testado, publicado ou proposto pela IA aparece aqui.</div>') + '</div></div>'
      + '</div>'
      + '<div class="as-comp"><div class="as-ac" id="asAc"></div><div class="as-sug">' + ['Resumir a semana da empresa', 'O que exige decisão hoje?', 'Criar relatório avulso', 'Criar agente avulso'].map(t => '<span onclick="ASSUNTOS.sugerirFeed(this.textContent.slice(2))">✨ ' + t + '</span>').join('') + '</div>'
      + '<div class="as-anx" style="display:' + (ANX.length ? 'flex' : 'none') + '">' + anxHtml() + '</div>'
      + '<div class="as-bar"><span class="as-ctx">✨ Salva em <select class="as-tipo" style="margin-left:4px;" onchange="ASSUNTOS.salvarEm(this.value)">' + Object.keys(S.cat.assuntos).map(k => '<option value="' + k + '"' + (k === S.salvarEm ? ' selected' : '') + '>' + esc(nomeA(k)) + '</option>').join('') + '</select></span><select id="asTipo" class="as-tipo">' + Object.entries(S.cat.tipos).map(([k, v]) => '<option value="' + k + '"' + (k === S.tipo ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>'
      + '<input id="asIn" placeholder="Peça ao ATLAS: uma análise, um relatório, um agente ou uma tela…" autocomplete="off" onkeydown="if(event.key===\'Enter\'){event.preventDefault();ASSUNTOS.enviar()}"/><button class="as-clip" style="border:0;background:transparent;padding:4px 6px;" onclick="ASSUNTOS.anxEscolher()" title="Anexar imagem, PDF, planilha ou texto (ou cole uma imagem com Ctrl+V)">📎</button><kbd>⌘K</kbd><button class="as-send" onclick="ASSUNTOS.enviar()">' + (S.ocupado ? 'Criando…' : 'Enviar') + '</button></div></div>';
  }
  function sugerirFeed(t) { const m = { 'Resumir a semana da empresa': ['analise', 'Resuma a semana da Atlantyx: vendas, financeiro, projetos e marketing, com o que exige decisão'], 'O que exige decisão hoje?': ['analise', 'Liste o que exige decisão minha hoje na Atlantyx, por ordem de urgência, com a recomendação para cada item'], 'Criar relatório avulso': ['relatorio', 'Relatório de '], 'Criar agente avulso': ['agente', 'Agente que '] }[t.trim()]; if (!m) return; S.tipo = m[0]; render(); const inp = $('asIn'); if (inp) { inp.value = m[1]; inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }
  function render() {
    const box = $('asApp'); if (!box) return;
    if (!S.assunto) return renderFeed(box);
    const outros = Object.keys(S.cat.assuntos).filter(k => !TABS.includes(k));   // (assuntos criados depois e ainda sem aba)
    const O = opcoes(), grupos = ['Ver', 'Criar', 'Gerar', 'Conectar'].map(g => [g, O.filter(o => o.g === g)]).filter(x => x[1].length);
    const meus = S.itens.filter(i => i.meu && i.estado !== 'publicado'), aprov = S.itens.filter(i => i.aprovacao === 'pedida' && i.pode_aprovar && i.estado !== 'publicado');
    const pub = S.itens.filter(i => i.estado === 'publicado'), at = S.atividade || {};
    const prec = []; aprov.forEach(i => prec.push([i, 'Pedido de aprovação: ' + i.titulo, 'Quem pediu: ' + esc(i.criado_por) + '. Revise e publique ou devolva.', 'Revisar']));
    meus.filter(i => i.estado === 'rascunho' && !aprov.includes(i)).slice(0, 3).forEach(i => prec.push([i, 'Rascunho seu: ' + i.titulo, 'Só você vê. Teste e publique quando estiver bom.', 'Abrir']));
    box.innerHTML = seletor(S.assunto)
      + '<div class="as-hero"><div class="as-orb"></div><div><h1>' + esc(nomeA(S.assunto)) + ': <b>' + (pub.length ? pub.length + ' publicado(s)' : S.itens.length ? S.itens.length + ' item(ns) ainda não publicado(s)' : 'nada criado ainda') + '</b>' + (S.aguardando ? ' e <mark>' + S.aguardando + ' aguardando sua aprovação</mark>' : '') + '.</h1>'
      + '<div class="as-kp"><div><small>Publicados</small><b>' + pub.length + '</b></div><div><small>Em teste</small><b>' + S.itens.filter(i => i.estado === 'teste').length + '</b></div><div><small>Rascunhos</small><b>' + S.itens.filter(i => i.estado === 'rascunho').length + '</b></div></div></div></div>'
      + '<div class="as-body"><div class="as-left">'
      + (prec.length ? '<div class="as-band as-prec"><div class="as-bh">Precisa de você <span class="c">' + prec.length + '</span></div><div class="as-precl">' + prec.map(([i, t, p, b]) => '<div class="as-d' + (i.aprovacao === 'pedida' ? ' hot' : '') + '"><b>' + esc(t) + '</b><p>' + p + '</p><button class="as-bt p" onclick="ASSUNTOS.ver(\'' + i.id + '\')">' + b + '</button></div>').join('') + '</div></div>' : '')
      + (S.assunto === 'marketing' && !S.itens.some(i => i.tipo === 'agente' && i.autocampanha && i.estado !== 'descartado') ? '<div class="as-band as-prec"><div class="as-d hot"><b>🤖 Agente de marketing diário</b><p>3 campanhas por dia, com anúncio sempre pausado e dentro do teto.</p><button class="as-bt p" onclick="ASSUNTOS.agenteMarketing()">Criar agente de marketing pronto</button></div></div>' : '')
      + '<div class="as-groups">' + grupos.map(([g, L]) => '<div class="as-gc"><div class="as-gh">' + ({ Ver: '👁️', Criar: '➕', Gerar: '📄', Conectar: '🔌' }[g]) + ' ' + g + '</div>' + L.map(o => '<div class="as-o' + (O.indexOf(o) === S.sel ? ' sel' : '') + '" onclick="ASSUNTOS.exec(' + O.indexOf(o) + ')"><div class="n">' + o.n + '</div><div>' + esc(o.t) + '<small>' + esc(o.s) + '</small></div></div>').join('') + '</div>').join('') + '</div>'
      + '<div class="as-band"><div class="as-bh">Criado pelo ATLAS em ' + esc(nomeA(S.assunto)) + ' <span class="c">' + S.itens.length + '</span></div>'
      + (S.itens.length ? '<div class="as-mini">' + S.itens.slice(0, 8).map(i => '<div class="m" onclick="ASSUNTOS.ver(\'' + i.id + '\')"><div class="tp">' + TICO[i.tipo] + ' ' + esc(S.cat.tipos[i.tipo]) + ' <span class="as-st ' + EST[i.estado][1] + '">' + EST[i.estado][0] + '</span></div><b>' + esc(i.titulo) + '</b><small>Salvo em ' + esc(nomeA(S.assunto)) + ' › ' + esc(S.cat.pastas[i.tipo]) + ' · ' + dt(i.criado_em) + '</small></div>').join('') + '</div>' : '<div class="as-vazio">Nada ainda. Peça um relatório, uma análise, um agente ou uma tela na barra de baixo — tudo fica salvo aqui.</div>')
      + (at.total ? '<div class="as-act">No assunto: ' + at.total + ' item(ns) no total · ' + at.publicados + ' publicado(s)</div>' : '') + '</div></div>'
      + '</div>'
      + '<div class="as-comp"><div class="as-ac" id="asAc"></div><div class="as-sug">' + ['Resumir a semana', 'Criar relatório avulso', 'Criar agente avulso', 'Analisar um tema', 'Criar uma tela nova'].map(t => '<span onclick="ASSUNTOS.sugerir(this.textContent)">✨ ' + t + '</span>').join('') + '</div>'
      + '<div class="as-anx" style="display:' + (ANX.length ? 'flex' : 'none') + '">' + anxHtml() + '</div>'
      + '<div class="as-bar"><span class="as-ctx">✨ Salva em ' + esc(nomeA(S.assunto)) + '</span><select id="asTipo" class="as-tipo">' + Object.entries(S.cat.tipos).map(([k, v]) => '<option value="' + k + '"' + (k === S.tipo ? ' selected' : '') + '>' + v + '</option>').join('') + '</select>'
      + '<input id="asIn" placeholder="Digite um número, um assunto ou peça ao ATLAS…" autocomplete="off" oninput="ASSUNTOS.digitando(this.value)" onkeydown="ASSUNTOS.tecla(event)"/><button class="as-clip" style="border:0;background:transparent;padding:4px 6px;" onclick="ASSUNTOS.anxEscolher()" title="Anexar imagem, PDF, planilha ou texto (ou cole uma imagem com Ctrl+V)">📎</button><kbd>⌘K</kbd><button class="as-send" onclick="ASSUNTOS.enviar()">' + (S.ocupado ? 'Criando…' : 'Enviar') + '</button></div></div>';
  }
  function exec(i) {
    const o = opcoes()[i]; if (!o) return; S.sel = i;
    if (o.a.ir) return nav(o.a.ir, document.querySelector(`.sbi[onclick*="'${o.a.ir}'"]`));
    const [t, p] = o.a.pedir; S.tipo = t; render(); const inp = $('asIn'); if (inp) { inp.value = p; inp.focus(); }
  }
  function sugerir(t) {
    const m = { 'Criar relatório avulso': ['relatorio', 'Relatório de ' + nomeA(S.assunto) + ': '], 'Criar agente avulso': ['agente', 'Agente que '], 'Analisar um tema': ['analise', 'Analise '], 'Criar uma tela nova': ['tela', 'Tela que mostre '], 'Resumir a semana': ['analise', 'Resuma a semana de ' + nomeA(S.assunto) + ' com o que exige decisão'] }[t];
    avulso(m[0], m[1]);
  }
  function avulso(tipo, texto) { S.tipo = tipo; const v = $('asIn')?.value; render(); const inp = $('asIn'); if (inp) { inp.value = texto || v || ''; inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }
  function digitando(v) {
    const ac = $('asAc'); if (!ac) return; const q = v.trim().toLowerCase();
    if (!q || /^\d$/.test(q)) { ac.style.display = 'none'; return; }
    const O = opcoes().map((o, i) => [o, i]).filter(([o]) => (o.t + ' ' + o.s).toLowerCase().includes(q)).slice(0, 4);
    ac.innerHTML = '<div class="h">Sugestões para “' + esc(v) + '”</div>' + O.map(([o, i]) => '<div class="r" onclick="ASSUNTOS.exec(' + i + ')"><b>' + esc(o.t) + '</b><small>' + esc(o.s) + '</small><kbd>' + o.n + '</kbd></div>').join('')
      + '<div class="r" onclick="ASSUNTOS.enviar()"><b>✨ Pedir ao ATLAS: ' + esc(v.substring(0, 60)) + '</b><small>Cria ' + esc(S.cat.tipos[$('asTipo')?.value || S.tipo]).toLowerCase() + ' em rascunho, só você vê</small><kbd>↵</kbd></div>';
    ac.style.display = 'block';
  }
  function tecla(e) {
    if (e.key === 'Enter') { e.preventDefault(); const v = e.target.value.trim(); if (/^\d$/.test(v)) { const i = opcoes().findIndex(o => String(o.n) === v); e.target.value = ''; if (i >= 0) return exec(i); } return enviar(); }
    if (e.key === 'Escape') { const ac = $('asAc'); if (ac) ac.style.display = 'none'; }
  }
  async function enviar() {
    const inp = $('asIn'); const p = (inp?.value || '').trim() || (ANX.length ? 'Analise o que anexei e me diga o que importa.' : ''); if (!p || S.ocupado) return; S.tipo = $('asTipo')?.value || S.tipo;
    S.ocupado = true; render();
    try { const d = await api('atlas_iniciar', { assunto: S.assunto || S.salvarEm, tipo: S.tipo, pedido: p }); S.ocupado = false; await carregar(); await ver(d.item.id, p); }
    catch (e) { S.ocupado = false; nota(e.message, 'error'); render(); const i2 = $('asIn'); if (i2) i2.value = p; }
  }
  function md(t) { // markdown mínimo e seguro: escapa tudo antes (títulos, negrito, listas, tabelas)
    const linhas = esc(t).split('\n'), out = []; let tab = null, lista = false;
    const fechaLista = () => { if (lista) { out.push('</ul>'); lista = false; } };
    const fechaTab = () => { if (tab) { out.push('<table class="as-tb">' + tab.map((r, i) => '<tr>' + r.map(c => (i === 0 ? '<th>' : '<td>') + c + (i === 0 ? '</th>' : '</td>')).join('') + '</tr>').join('') + '</table>'); tab = null; } };
    const inl = x => x.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
    for (const l of linhas) {
      if (/^\s*\|.*\|\s*$/.test(l)) { fechaLista(); if (/^\s*\|[\s:|-]+\|\s*$/.test(l)) continue; (tab = tab || []).push(l.trim().replace(/^\||\|$/g, '').split('|').map(c => inl(c.trim()))); continue; }
      fechaTab();
      let m;
      if ((m = l.match(/^(#{1,3}) (.*)$/))) { fechaLista(); out.push('<h' + (m[1].length + 1) + '>' + inl(m[2]) + '</h' + (m[1].length + 1) + '>'); }
      else if ((m = l.match(/^\s*(?:[-*]|\d+\.) (.*)$/))) { if (!lista) { out.push('<ul>'); lista = true; } out.push('<li>' + inl(m[1]) + '</li>'); }
      else if (!l.trim()) { fechaLista(); out.push('<div class="sp"></div>'); }
      else { fechaLista(); out.push('<p>' + inl(l) + '</p>'); }
    }
    fechaLista(); fechaTab(); return out.join('');
  }
  // ── v3.738: anexos — colar imagem (Ctrl+V), arrastar ou escolher arquivo (imagem, PDF, planilha, CSV, texto) ─────────────────────
  const ANX = [], ANX_MAX = 6, ANX_TOTAL = 3400000;
  const anxPeso = () => ANX.reduce((s, a) => s + (a.dados ? a.dados.length : 0), 0);
  const anxHtml = () => ANX.map((a, i) => '<span class="as-anx-i" title="' + esc(a.nome) + '">' + (a.mini ? '<img src="' + a.mini + '" alt="">' : (a.tipo === 'pdf' ? '📄' : '📊')) + '<em>' + esc(a.nome.length > 22 ? a.nome.slice(0, 20) + '…' : a.nome) + '</em><b onclick="ASSUNTOS.anxTirar(' + i + ')" title="Remover">✕</b></span>').join('');
  function anxDesenhar() { document.querySelectorAll('.as-anx').forEach(e => { e.innerHTML = anxHtml(); e.style.display = ANX.length ? 'flex' : 'none'; }); }
  function anxTirar(i) { ANX.splice(i, 1); anxDesenhar(); }
  const lerComo = (f, modo) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('não consegui ler ' + f.name)); r[modo](f); });
  async function anxImagem(f) { // reduz para no máximo 1568 px e JPEG: a IA lê igual e a mensagem fica leve
    const url = await lerComo(f, 'readAsDataURL'), img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('imagem ilegível')); i.src = url; });
    const esc2 = Math.min(1, 1568 / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * esc2)), h = Math.max(1, Math.round(img.height * esc2));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); cx.drawImage(img, 0, 0, w, h);
    const jpg = cv.toDataURL('image/jpeg', 0.82), mn = document.createElement('canvas'), k = 44 / Math.max(w, h); mn.width = Math.max(1, Math.round(w * k)); mn.height = Math.max(1, Math.round(h * k)); mn.getContext('2d').drawImage(cv, 0, 0, mn.width, mn.height);
    return { nome: f.name && f.name !== 'image.png' ? f.name : 'imagem colada ' + (ANX.filter(a => a.tipo === 'imagem').length + 1) + '.jpg', tipo: 'imagem', mime: 'image/jpeg', dados: jpg.split(',')[1], mini: mn.toDataURL('image/jpeg', 0.7) };
  }
  async function anxArquivos(lista) {
    for (const f of Array.from(lista || [])) {
      if (ANX.length >= ANX_MAX) { nota('No máximo ' + ANX_MAX + ' anexos por mensagem', 'error'); break; }
      try { let a = null; const n = f.name || '', t = f.type || '';
        if (/^image\//.test(t)) a = await anxImagem(f);
        else if (t === 'application/pdf' || /\.pdf$/i.test(n)) a = { nome: n, tipo: 'pdf', mime: 'application/pdf', dados: String(await lerComo(f, 'readAsDataURL')).split(',')[1] };
        else if (/\.(xlsx?|xlsm)$/i.test(n) || /sheet|excel/i.test(t)) { if (!window.XLSX) throw new Error('planilha Excel não pôde ser lida aqui — salve como CSV ou PDF e envie de novo'); const wb = window.XLSX.read(new Uint8Array(await lerComo(f, 'readAsArrayBuffer')), { type: 'array' }); a = { nome: n, tipo: 'texto', texto: wb.SheetNames.slice(0, 6).map(s => '[aba ' + s + ']\n' + window.XLSX.utils.sheet_to_csv(wb.Sheets[s]).substring(0, 15000)).join('\n').substring(0, 60000) }; }
        else if (/^text\//.test(t) || /\.(csv|txt|md|json|tsv|log|xml|html?)$/i.test(n)) a = { nome: n, tipo: 'texto', texto: String(await lerComo(f, 'readAsText')).substring(0, 60000) };
        else throw new Error('tipo não aceito — envie imagem, PDF, planilha, CSV ou texto (Word: salve como PDF)');
        if (a.dados && anxPeso() + a.dados.length > ANX_TOTAL) throw new Error('passa do limite de cerca de 2,5 MB por mensagem — envie menos arquivos ou um PDF menor');
        ANX.push(a);
      } catch (e) { nota((f.name || 'Anexo') + ': ' + e.message, 'error'); }
    }
    anxDesenhar();
  }
  function anxEscolher() { let i = $('asAnxFile'); if (!i) { i = document.createElement('input'); i.type = 'file'; i.id = 'asAnxFile'; i.multiple = true; i.accept = 'image/*,.pdf,.csv,.txt,.md,.json,.xlsx,.xls'; i.style.display = 'none'; i.onchange = () => { anxArquivos(i.files); i.value = ''; }; document.body.appendChild(i); } i.click(); }
  const anxAtivo = () => !!$('asModal') || !!$('page-s0assuntos')?.classList.contains('active');
  document.addEventListener('paste', e => { if (!anxAtivo()) return; const fs = Array.from(e.clipboardData?.files || []); if (!fs.length) return; e.preventDefault(); anxArquivos(fs); });
  document.addEventListener('dragover', e => { if (anxAtivo() && e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', e => { if (!anxAtivo() || !e.dataTransfer?.files?.length) return; e.preventDefault(); anxArquivos(e.dataTransfer.files); });
  (function () { if ($('asAnxCss')) return; const st = document.createElement('style'); st.id = 'asAnxCss'; st.textContent = '.as-anx{display:none;flex-wrap:wrap;gap:6px;padding:8px 14px 0;background:#fff}.as-comp .as-anx{background:transparent;padding:0 4px 8px}.as-anx-i{display:inline-flex;align-items:center;gap:6px;background:#EEF8FA;border:1px solid #CFE0E4;border-radius:12px;padding:4px 8px;font:600 11px Montserrat,sans-serif;color:#0B1B21}.as-anx-i img{width:26px;height:26px;object-fit:cover;border-radius:6px}.as-anx-i em{font-style:normal}.as-anx-i b{cursor:pointer;color:#5E7480;padding:0 2px}.as-clip{background:#fff;border:1.5px solid #DCE8EB;border-radius:16px;padding:9px 11px;cursor:pointer;font-size:15px;line-height:1}.as-clip:hover{background:#EEF8FA}.as-m.u .as-anx-n{display:block;margin-top:5px;font-size:11px;opacity:.8}.as-in textarea{background:#fff;color:#0B1B21}.as-in textarea::placeholder{color:#8AA0A8}.as-docin{margin-top:10px;padding-top:10px;border-top:1px solid #DCE8EB}.as-docin table{display:block;overflow-x:auto;max-width:100%}'; document.head.appendChild(st); })();
  // ── Conversa com o item (estilo chat) ─────────────────────────────────────────────────────────────────────────────
  const W = { id: null, item: null, vendo: null, ocupado: false, parcial: '', aba: 'chat' };
  const sep = t => { t = String(t || '').replace(/<linha_editorial[\s\S]*?(<\/linha_editorial>|$)/i, '');   /* v3.755: o comando interno da linha editorial não aparece no chat */ const i = t.indexOf('<documento>'); if (i < 0) return { chat: t.trim(), doc: null, aberto: false }; const f = t.indexOf('</documento>', i);
    return { chat: (t.slice(0, i) + (f < 0 ? '' : t.slice(f + 12))).trim(), doc: t.slice(i + 11, f < 0 ? undefined : f).replace(/^\s*\n/, ''), aberto: f < 0 }; };
  const SUG = it => it.conteudo ? ['Deixe mais curto', 'Acrescente o que ele NUNCA faz'].concat(it.tipo === 'agente' || it.tipo === 'relatorio' ? ['Agende toda segunda às 7h'] : []) : [];
  async function ver(id, primeira) {
    $('asModal')?.remove(); W.id = id; W.vendo = null; W.parcial = ''; W.aba = 'chat';
    try { W.item = (await api('atlas_obter', { id })).item; } catch (e) { return nota(e.message, 'error'); }
    const m = document.createElement('div'); m.id = 'asModal'; m.className = 'as-modal'; document.body.appendChild(m); desenhar();
    if (primeira && !W.item.conteudo && !(W.item.conversa || []).length) enviarMsg(primeira);
  }
  function bolha(c) {
    if (c.papel === 'user') return '<div class="as-m u"><div class="b">' + esc(c.texto).replace(/\n/g, '<br>') + ((c.anexos || []).length ? '<span class="as-anx-n">📎 ' + c.anexos.map(a => esc(a.nome)).join(', ') + '</span>' : '') + '</div></div>';
    return '<div class="as-m a"><div class="av">✨</div><div class="b' + (c.teste || c.execucao ? ' tst' : '') + '">' + (c.teste ? '<div class="tt">🧪 Resultado do teste — simulação, nada saiu para fora</div>' : '') + (c.execucao ? '<div class="tt">▶ Execução valendo — nada saiu para fora, só relatório e rascunhos</div>' : '') + md(c.texto) + (c.versao ? docNaConversa(c) : '') + '</div></div>';
  }
  // v3.740: em Análise e Relatório a resposta É o texto gerado — ele aparece na própria conversa (antes ficava só na outra aba e o chat mostrava um resumo solto)
  const respostaNoChat = i => !!i && (i.tipo === 'analise' || i.tipo === 'relatorio');
  function docNaConversa(c) { const i = W.item, vs = (i && i.versoes) || [], ult = vs.length ? vs[vs.length - 1].n : 0, v = vs.find(x => x.n === c.versao), txt = v && v.conteudo ? v.conteudo : (c.versao === ult ? i.conteudo : '');
    if (!respostaNoChat(i) || !txt) return '<div class="vv">Texto atualizado → versão ' + c.versao + '</div>';
    return '<div class="as-docin">' + md(txt) + '</div><div class="vv">Também fica guardado na aba ' + (i.tipo === 'relatorio' ? 'Relatório' : 'Análise') + ' · versão ' + c.versao + '</div>'; }
  function desenhar(manter) {
    const m = $('asModal'), i = W.item; if (!m || !i) return;
    const vend = W.vendo, doc = W.ocupado && W.parcialDoc != null ? W.parcialDoc : (vend ? vend.conteudo : i.conteudo), vs = i.versoes || [], ult = vs.length ? vs[vs.length - 1].n : 0;
    const feed = (i.conversa || []).map(bolha).join('') + (W.ocupado ? '<div class="as-m a"><div class="av">✨</div><div class="b" id="asLive">' + (W.parcial || (respostaNoChat(i) && W.parcialDoc) ? md(W.parcial || '') + (respostaNoChat(i) && W.parcialDoc ? '<div class="as-docin">' + md(W.parcialDoc) + '</div>' : '') : '<span class="as-dots"><i></i><i></i><i></i></span>') + '</div></div>' : '');
    const ac = (i.acoes || []).map(a => '<button class="as-bt' + (a.forte ? ' p' : '') + '" ' + (W.ocupado ? 'disabled ' : '') + 'onclick="ASSUNTOS.chip(\'' + a.id + '\')">' + esc(a.rotulo) + '</button>').join('');
    const sug = SUG(i).map(t => '<span onclick="ASSUNTOS.msgRapida(this.textContent)">' + esc(t) + '</span>').join('');
    const antes = manter ? m.querySelector('.as-feed')?.scrollTop : null, ta = manter ? m.querySelector('#asMsg')?.value : '';
    m.innerHTML = '<div class="as-w ' + (W.aba === 'doc' ? 'ver-doc' : 'ver-chat') + '"><div class="as-wh"><b>' + TICO[i.tipo] + ' ' + esc(i.titulo) + '</b><span class="as-st ' + EST[i.estado][1] + '">' + EST[i.estado][0] + '</span>'
      + '<button class="as-x" title="Fechar" onclick="ASSUNTOS.fechar()">✕</button></div>'
      + '<div class="as-wtabs"><button class="' + (W.aba === 'chat' ? 'on' : '') + '" onclick="ASSUNTOS.aba(\'chat\')">💬 Conversa</button><button class="' + (W.aba === 'doc' ? 'on' : '') + '" onclick="ASSUNTOS.aba(\'doc\')">📄 ' + esc(S.cat.tipos[i.tipo]) + '</button></div>'
      + '<div class="as-wb"><div class="as-wd"><div class="as-wdh"><span>' + esc(S.cat.tipos[i.tipo]) + ' · ' + esc(nomeA(i.assunto)) + '</span>'
      + (vs.length > 1 ? '<select onchange="ASSUNTOS.versao(this.value)">' + vs.slice().reverse().map(v => '<option value="' + v.n + '"' + ((vend ? vend.n : ult) === v.n ? ' selected' : '') + '>Versão ' + v.n + (v.n === ult ? ' (atual)' : '') + ' · ' + dt(v.em) + '</option>').join('') + '</select>' : '')
      + (vend && vend.n !== ult ? '<button class="as-bt" onclick="ASSUNTOS.restaurar(' + vend.n + ')">Voltar a esta versão</button>' : '') + '</div>'
      + (i.aviso ? '<div class="as-aviso">⚠ ' + esc(i.aviso) + '</div>' : '') + (i.ajuste_tipo ? '<div class="as-meta">' + esc(i.ajuste_tipo) + '</div>' : '')
      + agendaBox(i) + '<div class="as-txt as-doc" id="asDoc">' + (doc ? md(doc) : '<div class="as-vazio">O texto aparece aqui enquanto o ATLAS escreve. Peça ajustes na conversa ao lado.</div>') + '</div>'
      + '<div class="as-meta">Pedido por ' + esc(i.criado_por) + ' em ' + dt(i.criado_em) + (i.publicado_por ? ' · implantado por ' + esc(i.publicado_por) : '') + '</div>'
      + execBox(i) + '<details class="as-log"><summary>Registro (' + (i.log || []).length + ')</summary>' + (i.log || []).map(l => '<div>' + dt(l.em) + ' · <b>' + esc(l.por) + '</b> ' + esc(l.acao) + (l.detalhe ? ' — ' + esc(l.detalhe) : '') + '</div>').join('') + '</details>'
      + ((i.meu || i.pode_aprovar) && i.estado !== 'descartado' ? '<button class="as-bt as-desc" onclick="ASSUNTOS.descartar()">Descartar</button>' : '') + '</div>'
      + '<div class="as-wc"><div class="as-feed" id="asFeed">' + (feed || '<div class="as-vazio">Conte o que você quer. Eu escrevo, você ajusta, testa e implanta aqui mesmo.</div>') + '</div>'
      + '<div class="as-chips">' + ac + '</div>' + (sug ? '<div class="as-sug2">' + sug + '</div>' : '')
      + '<div class="as-anx" style="display:' + (ANX.length ? 'flex' : 'none') + '">' + anxHtml() + '</div>'
      + '<div class="as-in"><button class="as-clip" onclick="ASSUNTOS.anxEscolher()" title="Anexar imagem, PDF, planilha ou texto (ou cole uma imagem com Ctrl+V)">📎</button><textarea id="asMsg" rows="1" placeholder="Escreva, ou cole uma imagem (Ctrl+V)…" onkeydown="ASSUNTOS.teclaMsg(event)" oninput="this.style.height=\'auto\';this.style.height=Math.min(this.scrollHeight,140)+\'px\'"></textarea>'
      + '<button class="as-send" ' + (W.ocupado ? 'disabled' : '') + ' onclick="ASSUNTOS.enviarMsg()">' + (W.ocupado ? '…' : 'Enviar') + '</button></div></div></div></div>';
    const f = $('asFeed'); if (f) f.scrollTop = antes != null && !W.ocupado ? antes : f.scrollHeight; const t = $('asMsg'); if (t) { if (ta) t.value = ta; if (!W.ocupado && window.innerWidth > 700) t.focus(); }
  }
  const DIASN = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const txtAg = a => !a || !a.freq ? '' : (a.freq === 'diaria' ? 'Todo dia' : a.freq === 'semanal' ? 'Toda ' + DIASN[a.dia] : 'Todo dia ' + a.dia + ' do mês') + ' às ' + String(a.hora).padStart(2, '0') + ':00' + (a.ativa === false ? ' · pausada' : '');
  function agendaBox(i) {
    if (i.tipo !== 'agente' && i.tipo !== 'relatorio') return ''; const a = i.agenda || {}, pode = i.meu || i.pode_aprovar;
    const opt = (v, r, sel) => '<option value="' + v + '"' + (String(sel) === String(v) ? ' selected' : '') + '>' + r + '</option>', fr = a.freq || 'semanal';
    const diaSel = fr === 'semanal' ? '<select id="agDia">' + DIASN.map((d, k) => opt(k, d, a.dia ?? 1)).join('') + '</select>' : fr === 'mensal' ? '<select id="agDia">' + Array.from({ length: 28 }, (_, k) => opt(k + 1, 'dia ' + (k + 1), a.dia ?? 1)).join('') + '</select>' : '';
    const prox = i.estado === 'publicado' ? '' : ' · só roda depois de implantado';
    return '<div class="as-ag"><div class="as-agh"><b>⏰ Agenda</b><span>' + (a.freq ? esc(txtAg(a)) + prox : 'Não agendado') + '</span>' + (a.freq && pode ? '<button class="as-bt" onclick="ASSUNTOS.agendaAtiva(' + (a.ativa === false ? 'true' : 'false') + ')">' + (a.ativa === false ? 'Retomar' : 'Pausar') + '</button>' : '') + '</div>'
      + (pode ? '<div class="as-agf"><select id="agFreq" onchange="ASSUNTOS.agendaFreq()">' + opt('diaria', 'Todo dia', fr) + opt('semanal', 'Toda semana', fr) + opt('mensal', 'Todo mês', fr) + '</select>' + diaSel + '<select id="agHora">' + Array.from({ length: 24 }, (_, h) => opt(h, String(h).padStart(2, '0') + ':00', a.hora ?? 7)).join('') + '</select><button class="as-bt p" onclick="ASSUNTOS.agendaSalvar()">' + (a.freq ? 'Atualizar' : 'Agendar') + '</button></div>'
        + (i.assunto === 'marketing' ? '<label class="as-agc"><input type="checkbox" id="agAuto"' + (i.autocampanha ? ' checked' : '') + ' onchange="ASSUNTOS.agendaAuto(this.checked)"> Ciclo diário de marketing: analisa TODAS as campanhas publicadas e TODAS as futuras, corrige o que estiver errado, aprende com os resultados, pesquisa a concorrência (1x por semana), realinha o ICP, gera 3 campanhas do dia em horários livres e avisa se cada uma publicou ou deu erro</label>' + (i.autocampanha ? '<label class="as-agc"><input type="checkbox" id="agAds"' + (i.ativar_anuncio ? ' checked' : '') + (i.pode_aprovar ? '' : ' disabled') + ' onchange="ASSUNTOS.agendaAds(this.checked)"> Pode ATIVAR o anúncio pago sozinho (sempre dentro do teto mensal; só o CEO liga). Desligado, ele cria o anúncio pausado.</label>' : '') : '') + '<div class="as-meta">Horário de Brasília. Você recebe um e-mail com o resumo a cada execução. Posts são agendados no Metricool (dá para cancelar lá); anúncio pago nasce pausado, salvo se você autorizar ativar.</div>' : '') + '</div>';
  }
  function execBox(i) {
    const E = i.execucoes || []; if (!E.length) return '';
    return '<details class="as-log as-ex"><summary>Execuções (' + E.length + ')</summary>' + E.map(x => '<details><summary>' + dt(x.em) + ' · ' + ({ teste: '🧪 teste', manual: '▶ valendo', agenda: '⏰ agenda', status: '📋 status de publicação' }[x.modo] || x.modo) + ' · ' + esc(x.por) + (x.erro ? ' · <span style="color:#B42318">falhou</span>' : '') + '</summary><div class="as-txt" style="font-size:12px">' + (x.erro ? esc(x.erro) : md(x.saida || '')) + (x.autocampanha ? '<div class="as-meta">Autocampanha: ' + esc(x.autocampanha.erro ? 'erro — ' + x.autocampanha.erro : x.autocampanha.pulado ? 'já tinha rodado hoje' : (x.autocampanha.enfileirados ?? 0) + ' post(s) na fila' + (x.autocampanha.anuncio ? ' · anúncio ' + ({ ACTIVE: 'ativo', PAUSED: 'pausado', kit: 'em kit' }[x.autocampanha.anuncio.estado] || '') : '')) + '</div>' : '') + '</div></details>').join('') + '</details>';
  }
  function agendaFreq() { const f = $('agFreq')?.value; W.item.agenda = { ...(W.item.agenda || {}), freq: f, dia: f === 'diaria' ? null : 1, hora: Number($('agHora')?.value || 7) }; desenhar(true); }
  async function agendaSalvar() {
    const freq = $('agFreq')?.value, dia = $('agDia')?.value, hora = $('agHora')?.value;
    try { W.item = (await api('atlas_agendar', { id: W.id, freq, dia, hora, ativa: true })).item; nota('Agendado: ' + txtAg(W.item.agenda)); desenhar(true); carregar().catch(() => {}); } catch (e) { nota(e.message, 'error'); }
  }
  async function agendaAtiva(v) { try { W.item = (await api('atlas_agendar', { id: W.id, ativa: v })).item; nota(v ? 'Agenda retomada' : 'Agenda pausada'); desenhar(true); } catch (e) { nota(e.message, 'error'); } }
  async function agendaAds(v) { try { W.item = (await api('atlas_agendar', { id: W.id, ativar_anuncio: v })).item; nota(v ? 'O agente pode ativar anúncio dentro do teto' : 'O agente só cria o anúncio pausado'); desenhar(true); } catch (e) { nota(e.message, 'error'); desenhar(true); } }
  async function agendaAuto(v) { try { W.item = (await api('atlas_agendar', { id: W.id, autocampanha: v })).item; nota(v ? 'Ciclo diário de marketing ligado (agenda diária às 07:00)' : 'Ciclo diário de marketing desligado'); desenhar(true); } catch (e) { nota(e.message, 'error'); desenhar(true); } }
  function teclaMsg(e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviarMsg(); } }
  function msgRapida(t) { enviarMsg(t); }
  function chip(id) { if (id === 'testar') return enviarMsg('Rodar teste agora', 'testar'); if (id === 'executar') { if (!confirm('Rodar o agente valendo agora? Ele só gera relatório e rascunhos; nada é enviado nem publicado fora.')) return; return enviarMsg('Rodar agora (valendo)', 'executar'); } return acao(id); }
  async function enviarMsg(texto, acaoId) {
    if (W.ocupado) return; const ta = $('asMsg'); const anx = acaoId ? [] : ANX.splice(0); const msg = String(texto || ta?.value || '').trim() || (anx.length ? 'Analise o que anexei e me diga o que importa.' : ''); if (!msg) return; anxDesenhar(); if (ta) { ta.value = ''; ta.style.height = 'auto'; }
    const i = W.item; i.conversa = (i.conversa || []).concat({ papel: 'user', texto: msg, em: new Date().toISOString(), ...(anx.length ? { anexos: anx.map(a => ({ nome: a.nome, tipo: a.tipo })) } : {}) }); W.ocupado = true; W.parcial = ''; W.parcialDoc = null; W.vendo = null; desenhar();
    let acum = '', fimItem = null, erro = null, caiu = false; const n0 = i.conversa.length - 1;
    try {
      const r = await fetch('/api/s1-intel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'atlas_conversar', id: W.id, mensagem: msg, acao: acaoId || undefined, anexos: anx.length ? anx.map(a => ({ nome: a.nome, tipo: a.tipo, mime: a.mime, dados: a.dados, texto: a.texto })) : undefined }) });
      if (!r.ok || !/event-stream/.test(r.headers.get('content-type') || '')) { const d = await r.json().catch(() => ({})); throw new Error(d.error || (r.status === 504 ? 'Demorou demais — tente de novo' : 'HTTP ' + r.status)); }
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true }); let k;
        while ((k = buf.indexOf('\n\n')) >= 0) { const bloco = buf.slice(0, k).trim(); buf = buf.slice(k + 2); if (!bloco.startsWith('data:')) continue; let ev; try { ev = JSON.parse(bloco.slice(5)); } catch (_) { continue; }
          if (ev.tipo === 'texto') { acum += ev.d; const p = sep(acum); W.parcial = p.chat; W.parcialDoc = p.doc; vivo(p); }
          else if (ev.tipo === 'fim') fimItem = ev.item; else if (ev.tipo === 'erro') erro = ev.erro; }
      }
    } catch (e) { erro = e.message; caiu = /network|failed to fetch|load failed|aborted|terminated/i.test(String(e.message)); }
    // v3.729: a conexão caiu no meio (rede do celular, tela bloqueada, troca de aplicativo) — o ATLAS continua escrevendo no servidor.
    // Em vez de mostrar erro, a tela busca a resposta pronta por até 3 minutos.
    if (caiu && !fimItem) { const idP = W.id; W.parcial = (acum ? sep(acum).chat + '\n\n' : '') + '⏳ A conexão caiu. O ATLAS continua escrevendo; estou buscando a resposta…'; try { vivo({ chat: W.parcial, doc: W.parcialDoc }); } catch (_) {}
      for (let t = 0; t < 36 && !fimItem && W.id === idP; t++) { await new Promise(r => setTimeout(r, 5000));
        try { const it = (await api('atlas_obter', { id: idP })).item, c = (it && it.conversa) || []; if (c.length >= n0 + 2 && c[c.length - 1].papel === 'atlas') { fimItem = it; erro = null; } } catch (_) {} }
      if (!fimItem) erro = 'a conexão caiu e a resposta não chegou em 3 minutos.'; }
    W.ocupado = false; W.parcial = ''; W.parcialDoc = null;
    if (fimItem) W.item = fimItem; else { try { W.item = (await api('atlas_obter', { id: W.id })).item; } catch (_) {} }
    if (erro) { nota(erro, 'error'); const it = W.item; if (it && it.conversa) it.conversa = it.conversa.concat({ papel: 'atlas', texto: 'Não consegui responder: ' + erro + ' Tente de novo.', em: new Date().toISOString() }); }
    if ($('asModal')) desenhar(); carregar().catch(() => {});
  }
  function vivo(p) { // atualiza só os pedaços que mudam (sem redesenhar o modal inteiro a cada trecho)
    const l = $('asLive'), d = $('asDoc'), f = $('asFeed'), perto = f && f.scrollHeight - f.scrollTop - f.clientHeight < 80;
    if (l && respostaNoChat(W.item) && p.doc) l.innerHTML = (p.chat ? md(p.chat) : '') + '<div class="as-docin">' + md(p.doc) + (p.aberto ? '<span class="as-cur"></span>' : '') + '</div>';   // v3.740: a análise aparece na conversa enquanto é escrita
    else if (l) l.innerHTML = p.chat ? md(p.chat) : (p.doc != null ? '<span class="as-dots"><i></i><i></i><i></i></span> escrevendo o texto…' : '<span class="as-dots"><i></i><i></i><i></i></span>');
    if (d && p.doc != null) { d.innerHTML = md(p.doc) + (p.aberto ? '<span class="as-cur"></span>' : ''); if (W.aba === 'doc') d.scrollTop = d.scrollHeight; }
    if (f && perto) f.scrollTop = f.scrollHeight;
  }
  async function acao(para) {
    if (W.ocupado) return;
    try { await api('atlas_mudar', { id: W.id, para, motivo: '' }); W.item = (await api('atlas_obter', { id: W.id })).item;
      const t = { teste: 'Marcado como em teste.', pedir_aprovacao: 'Pedi a aprovação ao dono do assunto.', publicado: 'Implantado em ' + nomeA(W.item.assunto) + '.', rascunho: 'Voltou a rascunho.' }[para] || 'Feito.';
      W.item.conversa = (W.item.conversa || []).concat({ papel: 'atlas', texto: '✅ ' + t, em: new Date().toISOString() }); nota(t); desenhar(); carregar().catch(() => {}); }
    catch (e) { nota(e.message, 'error'); }
  }
  async function descartar() { if (!confirm('Descartar este item?')) return; try { await api('atlas_mudar', { id: W.id, para: 'descartado', motivo: '' }); nota('Descartado'); fechar(); await carregar(); } catch (e) { nota(e.message, 'error'); } }
  async function agenteMarketing() { try { const d = await api('atlas_agente_marketing', {}); await carregar(); ver(d.item.id); } catch (e) { nota(e.message, 'error'); } }
  async function versao(n) { try { const d = await api('atlas_versao', { id: W.id, n }); const vs = W.item.versoes || [], ult = vs.length ? vs[vs.length - 1].n : 0; W.vendo = Number(n) === ult ? null : d.versao; desenhar(true); } catch (e) { nota(e.message, 'error'); } }
  async function restaurar(n) { try { W.item = (await api('atlas_restaurar', { id: W.id, n })).item; W.vendo = null; nota('Texto voltou à versão ' + n); desenhar(); carregar().catch(() => {}); } catch (e) { nota(e.message, 'error'); } }
  function aba(a) { W.aba = a; desenhar(true); }
  function fechar() { $('asModal')?.remove(); }
  async function mudar(id, para) { W.id = id; return acao(para); }
  document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && $('page-s0assuntos')?.classList.contains('active')) { e.preventDefault(); $('asIn')?.focus(); } });
  // v3.786: leitura — letras maiores, mais contraste, uma coluna só e seletor de departamento
  (function () { if ($('asClaroCss')) return; const st = document.createElement('style'); st.id = 'asClaroCss'; const P = ':is(#asApp,.dp-pg,.dr)';
    st.textContent = '#asApp,.dp-pg{--mut:#3F5560}' + P + ' .as-body{grid-template-columns:1fr}'
      + '.as-sel{gap:12px;align-items:center}.as-sel label{font:700 14px Montserrat,sans-serif;color:var(--ink,#0B1B21)}.as-dep{font:700 15px Montserrat,sans-serif;padding:10px 14px;border-radius:12px;border:1.5px solid #8FA7B0;background:#fff;color:#0B1B21;min-height:46px;min-width:280px;max-width:100%;cursor:pointer}.as-dep:focus-visible{outline:3px solid #0E7490;outline-offset:2px}'
      + P + ' .as-bh{font-size:17px;padding-bottom:10px}' + P + ' .as-mini .m{font-size:14px;padding:12px 14px}' + P + ' .as-mini .m b{font-size:15px}' + P + ' .as-mini .m small{font-size:12.5px;color:var(--mut)}' + P + ' .as-mini .m .tp{font-size:12px}'
      + P + ' .as-d b{font-size:15px}' + P + ' .as-d p{font-size:13.5px;line-height:1.5}' + P + ' .as-kp small{font-size:13px}' + P + ' .as-o{font-size:14.5px}' + P + ' .as-o small{font-size:12.5px}' + P + ' .as-gh{font-size:14px}'
      + P + ' .as-vazio,' + P + ' .dp-vz{font-size:14px}' + P + ' .as-bt{font-size:13.5px;min-height:38px}' + P + ' .as-sug span{font-size:13px}' + P + ' .as-st{font-size:11.5px}' + P + ' .as-act{font-size:13px}'
      + '.as-mais{display:block;margin:12px auto 0}.as-precl{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}.as-prec{margin-bottom:14px}'
      + '@media(max-width:900px){.as-dep{min-width:0;width:100%}.as-sel{flex-direction:column;align-items:stretch;gap:6px}}';
    document.head.appendChild(st); })();
  window.ASSUNTOS = { irDep, feedTudo: () => { S.feedTudo = !S.feedTudo; render(); }, irTodo: () => { if (typeof window.nav !== 'function') return; window.nav('dash', document.querySelector('.sbi[onclick*="\'dash\'"]')); setTimeout(() => { try { window.dashAba('todo'); } catch (_) {} }, 250); }, anxEscolher, anxTirar, sugerirFeed, salvarEm: v => { S.salvarEm = v; }, agenteMarketing, abrir, trocar, exec, ver, mudar, sugerir, avulso, digitando, tecla, enviar, enviarMsg, agendaSalvar, agendaAtiva, agendaAuto, agendaAds, agendaFreq, msgRapida, teclaMsg, chip, aba, fechar, descartar, versao, restaurar };
})();
