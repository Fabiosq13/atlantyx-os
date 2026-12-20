// public/dash-dep-ui.js — v3.780 · DASHBOARD DE GESTÃO e DASHBOARD OPERACIONAL em cada departamento do menu
// Pedido do fundador (20/12/2026): "todas as opções de menu que são departamentos têm de ter um dashboard gestão e um operacional".
// Gestão = como a área está contra as metas e o que espera decisão. Operacional = o que está acontecendo hoje na área.
// Não cria API nem tabela: lê /api/placar (metas), /api/s1-intel (itens do ATLAS da área), /api/todo, /api/tv, /api/projetos-tatico e /api/vendas.
// Onde a área ainda não tem dado próprio, a tela diz isso — não inventa número. Carrega antes de catalogo-ui.js (que agrupa o menu por tipo).
(function () {
  if (window.DASHDEP) return;
  const nav0 = document.querySelector('.sb-nav'); if (!nav0) return;
  const E = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nf = (n, d = 0) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const brl = v => v == null || isNaN(v) ? '—' : Math.abs(v) >= 1e6 ? 'R$ ' + nf(v / 1e6, 2) + ' mi' : Math.abs(v) >= 1e4 ? 'R$ ' + nf(v / 1e3) + ' mil' : 'R$ ' + nf(v);
  const pct = v => v == null || isNaN(v) ? '—' : nf(v, 1) + '%';
  const COR = { verde: '#16a34a', amarelo: '#d97706', vermelho: '#dc2626', cinza: '#8a97a0' }, TXT = { verde: 'no alvo', amarelo: 'atenção', vermelho: 'fora da meta', cinza: 'sem leitura' };

  // ── departamentos: grupo(s) do menu · indicadores do Placar · assuntos do ATLAS · origens do To-do · bloco ao vivo ──
  const TODOS_IND = () => true, porId = (...ids) => i => ids.includes(i.id), porGrupo = rx => i => rx.test(i.grupo || '');
  const DEPS = [
    { id: 'plan', grupos: ['gEstrategia', 'gProposito', 'gPlanejamento', 'gMktPlan', 'gIdeias', 'gExecPlan'], nome: 'Planejamento e estratégia', ico: '🧭', ind: TODOS_IND, assuntos: ['estrategia'], origens: ['reunioes'] },
    { id: 'gFinanceiro', nome: 'Financeiro', ico: '💰', ind: i => porGrupo(/resultado/i)(i) || porId('dso', 'caixa_minimo')(i), assuntos: ['financeiro'], origens: [], vivo: 'fin' },
    { id: 'gMarketing', nome: 'Marketing', ico: '📣', ind: porGrupo(/origem da receita|marketing/i), assuntos: ['marketing'], origens: [] },
    { id: 'gVendas', nome: 'Vendas e CRM', ico: '🤝', ind: i => porGrupo(/comercial|origem da receita/i)(i) || porId('receita_ano')(i), assuntos: ['comercial', 'vendas'], origens: ['comercial'], vivo: 'vend' },
    { id: 'gInsideSales', nome: 'Inside Sales e voz', ico: '📞', ind: porGrupo(/comercial/i), assuntos: ['comercial'], origens: ['comercial'], vivo: 'voz' },
    { id: 'gAtend', nome: 'Atendimento', ico: '💬', ind: porGrupo(/atendimento/i), assuntos: ['atendimento'], origens: [] },
    { id: 'gProjetos', nome: 'Projetos', ico: '📁', ind: i => porId('entregas_prazo', 'capacidade')(i) || porGrupo(/projeto/i)(i), assuntos: ['projetos'], origens: ['projetos'], vivo: 'proj' },
    { id: 'gDev', nome: 'Desenvolvimento e QA', ico: '🛠', ind: porGrupo(/desenvolvimento|qualidade/i), assuntos: ['desenvolvimento'], origens: ['esteira'] },
    { id: 'gDE', nome: 'Engenharia de dados', ico: '🗄', ind: porGrupo(/dados/i), assuntos: ['dados'], origens: [] },
    { id: 'gDash', nome: 'Dashboard Studio', ico: '📊', ind: porGrupo(/dashboard/i), assuntos: ['dashboards'], origens: [] },
    { id: 'gRH', nome: 'Pessoas (RH e DP)', ico: '👥', ind: i => porId('capacidade', 'tempo_fundador')(i) || porGrupo(/pessoas|liberdade/i)(i), assuntos: ['pessoas'], origens: [] },
    { id: 'gJuridico', nome: 'Jurídico e compliance', ico: '⚖', ind: porGrupo(/jur[ií]dico|compliance/i), assuntos: ['juridico'], origens: [] }];
  const dep = id => DEPS.find(d => d.id === id), corpo = d => document.getElementById((d.grupos || [d.id])[0]);
  const telaG = d => 'dg_' + d.id, telaO = d => 'do_' + d.id, daTela = t => { const m = /^(dg|do)_(.+)$/.exec(t || ''); return m && dep(m[2]) ? { modo: m[1] === 'dg' ? 'gestao' : 'oper', d: dep(m[2]) } : null; };
  const item = id => nav0.querySelector('.sbi[onclick*="nav(\'' + id + '\'"]');
  const pode = id => { const el = item(id); if (!el || el.style.display === 'none') return false; try { return typeof window._telaPermitida !== 'function' || window._telaPermitida(id); } catch (_) { return true; } };
  const ir = id => { try { window.nav(id, item(id) || null); } catch (_) {} try { window.scrollTo(0, 0); } catch (_) {} };

  // ── 1) menu: os dois dashboards no topo de cada departamento ──
  function menu() { for (const d of DEPS) { const b = corpo(d); if (!b || b.querySelector('.dd-item')) continue;
      const novo = (id, rot, tit) => { const x = document.createElement('div'); x.className = 'sbi dd-item'; x.setAttribute('onclick', "nav('" + id + "',this)"); x.textContent = rot; x.title = tit; return x; };
      const o = novo(telaO(d), '⚙️ Dashboard operacional', 'Dashboard operacional · ' + d.nome), g = novo(telaG(d), '📈 Dashboard de gestão', 'Dashboard de gestão · ' + d.nome);
      b.insertBefore(o, b.firstChild); b.insertBefore(g, o); } }

  // ── leitura (cada fonte uma vez por minuto, compartilhada entre os dashboards) ──
  const C = {};
  async function post(url, body) { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok || j.success === false) throw new Error(j.error || ('Erro ' + r.status)); return j; }
  function fonte(k, forcar) { const c = C[k]; if (c && !forcar && Date.now() - c.em < 60000) return c.p;
    const F = { placar: () => post('/api/placar', { action: 'status', params: { ano: new Date().getFullYear() } }).then(j => j.placar || {}), atlas: () => post('/api/s1-intel', { action: 'atlas_listar' }).then(j => j.itens || []),
      todo: () => post('/api/todo', { action: 'listar' }), fin: () => post('/api/tv', { action: 'conferir' }).then(j => j.conferir || {}), proj: () => post('/api/projetos-tatico', { action: 'portfolio', params: {} }).then(j => j.portfolio || {}),
      vend: () => post('/api/vendas', { action: 'floresta_diagnostico', payload: {} }) };
    const p = F[k]().then(d => ({ d }), e => ({ erro: e.message })); C[k] = { em: Date.now(), p }; return p; }

  // ── peças de tela (usam o estilo .dr da tela de Diretoria) ──
  const topo = (tit, sub, bts) => '<div class="dr-topo"><div><h2 class="dr-tit">' + tit + '</h2><div class="dr-sub">' + sub + '</div></div><div class="dr-bts">' + bts + '</div></div>';
  const sec = (tit, n, corpoH) => '<section class="dr-sec"><h3 class="dr-h">' + tit + (n != null ? ' <span>' + n + '</span>' : '') + '</h3>' + corpoH + '</section>';
  const vazio = t => '<div class="dr-vazio">' + t + '</div>', lendo = o => vazio('Lendo ' + E(o) + '…'), falha = (o, m) => '<div class="dr-erro">Não consegui ler ' + E(o) + ': ' + E(m) + '</div>';
  const num = (v, rot, cor) => '<div class="dr-n"><b' + (cor ? ' style="color:' + cor + '"' : '') + '>' + v + '</b><span>' + E(rot) + '</span></div>';
  const fmI = (i, v) => v == null ? '—' : i.unidade === 'R$' ? brl(v) : i.unidade === '%' ? pct(v) : i.unidade === 'dias' ? nf(v) + ' dias' : nf(v, 1);
  const selo = cor => '<span class="dr-selo" style="color:' + COR[cor] + ';border-color:' + COR[cor] + '">' + ({ verde: '✔', amarelo: '▲', vermelho: '✖', cinza: '○' }[cor]) + ' ' + TXT[cor] + '</span>';
  function indicador(i) { const cor = COR[i.cor] ? i.cor : 'cinza', p = i.tipo === 'acumulado' && i.meta > 0 ? Math.max(0, Math.min(100, (i.real || 0) / i.meta * 100)) : null;
    return '<button type="button" class="dr-ind" data-ir="s1placar" style="border-left-color:' + COR[cor] + '" title="Abrir no Placar de Metas"><span class="dr-in">' + E(i.nome) + '</span><span class="dr-iv">' + fmI(i, i.real) + '</span>' + (p != null ? '<span class="dr-bar"><span style="width:' + p + '%;background:' + COR[cor] + '"></span></span>' : '')
      + '<span class="dr-im">' + (i.faixa ? 'faixa ' + i.faixa[0] + '–' + i.faixa[1] + '%' : i.meta == null ? 'sem meta' : 'meta ' + fmI(i, i.meta)) + (i.projecao != null ? ' · projeção ' + fmI(i, i.projecao) : '') + '</span>' + selo(cor) + '</button>'; }
  const cartao = (i, cls) => '<button type="button" class="dr-card ' + (cls || '') + '" data-ir="' + E(i.tela) + '" title="Abrir ' + E(i.nome) + '"><span class="dr-ic" aria-hidden="true">' + E(i.icone || { dashboard: '📊', relatorio: '📄', analise: '🔎', agente: '🤖', tela: '🖥' }[i.tipo] || '•') + '</span><b>' + E(i.nome) + '</b><small>' + E(i.assunto || '') + '</small></button>';
  function doCatalogo(d, tipos) { try { const cd = window.CATALOGO.departamentos().find(x => x.id === d.id); return (cd ? cd.itens : []).filter(i => tipos.includes(i.tipo) && !/^(dg|do)_/.test(i.tela)); } catch (_) { return []; } }
  const TIPO_AT = { agente: 'Agente', relatorio: 'Relatório', analise: 'Análise', tela: 'Tela', dashboard: 'Dashboard' }, EST_AT = { publicado: 'em produção', rascunho: 'rascunho', teste: 'em teste', pausado: 'pausado' };
  const abrirAtlas = id => { window.nav('s0assuntos', null); const t0 = Date.now(), t = setInterval(() => { if (window.ASSUNTOS && window.ASSUNTOS.ver) { clearInterval(t); window.ASSUNTOS.ver(id); } else if (Date.now() - t0 > 6000) clearInterval(t); }, 150); };
  const linhaAtlas = it => '<li><i style="background:' + (it.estado === 'publicado' ? COR.verde : it.aprovacao === 'pedida' ? COR.amarelo : COR.cinza) + '"></i><span><button type="button" class="dd-lk" data-atlas="' + E(it.id) + '">' + E(it.titulo) + '</button></span><em>' + E(TIPO_AT[it.tipo] || it.tipo || '') + ' · ' + E(it.aprovacao === 'pedida' ? 'espera aprovação' : EST_AT[it.estado] || it.estado || '') + '</em></li>';

  // ── blocos ao vivo ──
  const VIVO = {
    fin: { fonte: 'fin', tit: '💰 Caixa e faturamento do mês', tela: ['s3dashboard', 'Dashboard Financeiro'], h: d => { const X = d.caixa || {}, F = d.faturamento || {}, V = d.vendas || {};
      return '<div class="dr-ns">' + num(brl(X.saldo_hoje), 'caixa hoje') + num(brl(X.entradas), 'entradas no mês', COR.verde) + num(brl(X.saidas), 'saídas no mês', COR.vermelho) + num(brl(F.mes), 'faturamento do mês') + num(pct(V.pct_mes), 'da meta do mês') + num(pct(V.pct_ano), 'da meta do ano') + '</div>' + [X.erro, F.erro, V.erro].filter(Boolean).map(x => '<div class="dr-erro">' + E(x) + '</div>').join(''); } },
    proj: { fonte: 'proj', tit: '📁 Portfólio de projetos', tela: ['s9portfolio', 'Visão do Portfólio'], h: d => { const R = d.resumo || {}, L = (d.linhas || []).filter(l => ['vermelho', 'amarelo'].includes((l.farol_calculado || {}).cor)).sort((a, c) => (c.dias_atraso || 0) - (a.dias_atraso || 0)).slice(0, 6);
      return '<div class="dr-ns">' + num(R.verde ?? 0, 'no prazo', COR.verde) + num(R.amarelo ?? 0, 'em atenção', COR.amarelo) + num(R.vermelho ?? 0, 'críticos', COR.vermelho) + num(R.dias_atraso ?? 0, 'dias de atraso (soma)') + num(brl(R.reais_risco), 'em risco') + num(R.acoes_vencidas ?? 0, 'ações vencidas') + '</div>'
        + (L.length ? '<ul class="dr-lst">' + L.map(l => '<li><i style="background:' + COR[(l.farol_calculado || {}).cor] + '"></i><span>' + E(l.projeto) + '</span><em>' + (l.dias_atraso > 0 ? l.dias_atraso + ' d de atraso' : E(((l.farol_calculado || {}).motivos || [])[0] || 'atenção')) + '</em></li>').join('') + '</ul>' : '<div class="dr-ok">Nenhum projeto em atenção.</div>'); } },
    vend: { fonte: 'vend', tit: '🌳 Abordagens de hoje (Floresta de Vendas)', tela: ['s7floresta', 'Floresta de Vendas'], h: d => { const T = d.total || {}, W = T.whatsapp || {}, Z = T.voz || {}, cor = (a, m) => !m ? '' : a >= m ? COR.verde : a > 0 ? COR.amarelo : COR.vermelho;
      return '<div class="dr-ns">' + num((W.feitas ?? 0) + ' de ' + (W.meta ?? 0), 'WhatsApp · feitas × meta', cor(W.feitas, W.meta)) + num(W.prontos ?? 0, 'prontos para WhatsApp') + num((Z.feitas ?? 0) + (Z.sem_limite ? '' : ' de ' + (Z.meta ?? 0)), 'ligações da IARA', cor(Z.feitas, Z.meta)) + num(Z.prontos ?? 0, 'prontos para ligação') + '</div>'
        + (d.automacao === false ? '<div class="dr-erro">A Automação da Floresta está desligada.</div>' : '') + ((d.causas || []).length ? '<ul class="dr-lst dr-txt">' + d.causas.slice(0, 3).map(c => '<li><i style="background:' + COR.amarelo + '"></i><span>' + E(c) + '</span></li>').join('') + '</ul>' : ''); } },
    voz: { fonte: 'vend', tit: '📞 Ligações da IARA hoje', tela: ['s7floresta', 'Floresta de Vendas'], h: d => { const Z = (d.total || {}).voz || {}, F = d.funis || d.por_funil || [];
      return '<div class="dr-ns">' + num(Z.feitas ?? 0, 'ligações feitas hoje') + num(Z.sem_limite ? 'sem limite' : (Z.meta ?? 0), 'meta do dia') + num(Z.prontos ?? 0, 'leads prontos para ligar') + '</div>'
        + (Array.isArray(F) && F.length ? '<ul class="dr-lst">' + F.map(f => '<li><i style="background:' + COR.cinza + '"></i><span>' + E(f.rotulo || f.nome || f.funil || '') + '</span><em>' + ((f.voz || {}).feitas ?? 0) + ' feitas · ' + ((f.voz || {}).prontos ?? 0) + ' prontos</em></li>').join('') + '</ul>' : '') + (d.automacao === false ? '<div class="dr-erro">A Automação da Floresta está desligada.</div>' : ''); } } };

  // ── páginas ──
  function pagina(tela) { let pg = document.getElementById('page-' + tela); if (pg) return pg; const ref = document.getElementById('page-s0assuntos') || document.querySelector('.page'); if (!ref) return null;
    pg = document.createElement('div'); pg.className = 'page'; pg.id = 'page-' + tela; pg.innerHTML = '<div class="dr dd" data-tela="' + tela + '"></div>'; ref.parentNode.appendChild(pg);
    pg.addEventListener('click', e => { const b = e.target.closest('[data-ir]'); if (b) return ir(b.dataset.ir); const a = e.target.closest('[data-atlas]'); if (a) return abrirAtlas(a.dataset.atlas); const r = e.target.closest('[data-dd-atualizar]'); if (r) return abrir(tela, true); });
    return pg; }
  const botoes = (d, modo) => '<button type="button" class="dr-bt" data-dd-atualizar="1">↻ Atualizar</button>' + (pode(modo === 'gestao' ? telaO(d) : telaG(d)) ? '<button type="button" class="dr-bt" data-ir="' + (modo === 'gestao' ? telaO(d) : telaG(d)) + '">' + (modo === 'gestao' ? '⚙️ Ver o operacional' : '📈 Ver a gestão') + '</button>' : '');
  const doDep = (d, L) => L.filter(it => d.assuntos.includes(it.assunto));

  function gestao(d, R) { const P = R.placar, A = R.atlas; let h = topo(d.ico + ' Dashboard de gestão · ' + E(d.nome), 'Como a área está contra as metas, o que espera decisão e onde olhar em detalhe.', botoes(d, 'gestao'));
    if (!P) h += sec('Indicadores e metas', null, lendo('os indicadores')); else if (P.erro) h += sec('Indicadores e metas', null, falha('os indicadores', P.erro));
    else { const I = (P.d.indicadores || []).filter(d.ind), ct = c => I.filter(i => i.cor === c).length;
      h += sec('Indicadores e metas', I.length, I.length ? '<div class="dr-cont">' + ['verde', 'amarelo', 'vermelho', 'cinza'].map(c => '<div class="dr-c" style="border-color:' + COR[c] + '"><b style="color:' + COR[c] + '">' + ct(c) + '</b><span>' + TXT[c] + '</span></div>').join('') + '</div><div class="dr-inds">' + I.map(indicador).join('') + '</div>'
        : vazio('Esta área ainda não tem indicador com meta no Placar de Metas. Cadastre em Planejamento → Visão e Metas, com o grupo "' + E(d.nome) + '", e ele aparece aqui.')); }
    if (!A) h += sec('Esperando decisão', null, lendo('os itens do ATLAS')); else if (A.erro) h += sec('Esperando decisão', null, falha('os itens do ATLAS', A.erro));
    else { const L = doDep(d, A.d), pend = L.filter(it => it.aprovacao === 'pedida'), ag = L.filter(it => it.tipo === 'agente');
      h += sec('Esperando decisão', pend.length, pend.length ? '<ul class="dr-lst dd-lst">' + pend.slice(0, 8).map(linhaAtlas).join('') + '</ul>' : '<div class="dr-ok">Nada desta área esperando aprovação.</div>');
      h += sec('Entregas do ATLAS nesta área', L.length, L.length ? '<div class="dr-ns dd-ns">' + num(ag.filter(x => x.estado === 'publicado').length, 'agentes em produção', COR.verde) + num(ag.filter(x => x.estado !== 'publicado').length, 'agentes em rascunho ou teste') + num(L.filter(x => x.tipo === 'relatorio').length, 'relatórios') + num(L.filter(x => x.tipo === 'analise').length, 'análises') + '</div>' : vazio('Nenhum agente, relatório ou análise criado no ATLAS para esta área.')); }
    const D = doCatalogo(d, ['dashboard', 'relatorio', 'analise']);
    h += sec('Dashboards, relatórios e análises da área', D.length, D.length ? '<div class="dr-linha">' + D.map(i => cartao(i, 'dr-caixa')).join('') + '</div>' : vazio('Seu perfil não tem dashboards ou relatórios desta área liberados.'));
    try { if (window.PAINELBI) h += window.PAINELBI.secao(d.id, 'dashboard', ''); } catch (_) {}
    return h + '<div class="dr-nota">Os indicadores são os mesmos do Placar de Metas; clique em um para ver a composição. Sem meta ou com dado antigo o indicador fica cinza.</div>'; }

  function oper(d, R) { let h = topo(d.ico + ' Dashboard operacional · ' + E(d.nome), 'O que está acontecendo hoje na área: números do dia, tarefas e agentes.', botoes(d, 'oper')) + '<div class="dr-bls">';
    const bl = (tit, tela, corpoH) => '<section class="dr-bl"><div class="dr-blh"><h3>' + tit + '</h3>' + (tela && pode(tela[0]) ? '<button type="button" class="dr-lk" data-ir="' + tela[0] + '">' + E(tela[1]) + '</button>' : '') + '</div>' + corpoH + '</section>';
    const V = VIVO[d.vivo]; if (V) { const x = R[V.fonte]; h += bl(V.tit, V.tela, !x ? lendo('os números do dia') : x.erro ? falha('os números do dia', x.erro) : V.h(x.d)); }
    else h += bl('📌 Números do dia', null, vazio('Esta área ainda não tem uma fonte de números do dia ligada ao sistema. Quando houver uma integração ou tela que registre a operação, o bloco aparece aqui.'));
    const T = R.todo; h += bl('✅ Tarefas da área', null, !T ? lendo('as tarefas') : T.erro ? falha('as tarefas', T.erro) : (() => { if (!d.origens.length) return vazio('O To-do ainda não separa tarefas desta área. As tarefas de todas as áreas estão no To-do da equipe.');
      const L = (T.d.itens || []).filter(x => !x.concluido && d.origens.includes(x.origem)), at = L.filter(x => x.atrasada);
      return '<div class="dr-ns">' + num(L.length, 'abertas') + num(at.length, 'atrasadas', at.length ? COR.vermelho : '') + num(L.filter(x => x.hoje).length, 'para hoje') + '</div>' + (at.length ? '<ul class="dr-lst">' + at.slice(0, 6).map(x => '<li><i style="background:' + COR.vermelho + '"></i><span>' + E(x.texto) + '</span><em>' + E(x.responsavel || 'sem responsável') + '</em></li>').join('') + '</ul>' : '<div class="dr-ok">Nenhuma tarefa atrasada nesta área.</div>'); })());
    const A = R.atlas; h += bl('🤖 Agentes da área', null, !A ? lendo('os agentes') : A.erro ? falha('os agentes', A.erro) : (() => { const L = doDep(d, A.d).filter(it => it.tipo === 'agente');
      return L.length ? '<div class="dr-ns">' + num(L.filter(x => x.estado === 'publicado').length, 'em produção', COR.verde) + num(L.filter(x => x.estado !== 'publicado').length, 'em rascunho ou teste') + '</div><ul class="dr-lst dd-lst">' + L.slice(0, 8).map(linhaAtlas).join('') + '</ul>' : vazio('Nenhum agente criado no ATLAS para esta área.'); })());
    h += '</div>'; const Tl = doCatalogo(d, ['tela', 'agente']);
    h += sec('Telas de trabalho da área', Tl.length, Tl.length ? '<div class="dr-linha">' + Tl.map(i => cartao(i, 'dr-caixa')).join('') + '</div>' : vazio('Seu perfil não tem telas desta área liberadas.'));
    return h + '<div class="dr-nota">Cada bloco lê a sua fonte em separado: se uma falhar, as outras continuam. Os números valem para o momento da leitura.</div>'; }

  function abrir(tela, forcar) { const x = daTela(tela); if (!x) return; const pg = pagina(tela); if (!pg) return; const box = pg.querySelector('.dd'), d = x.d, R = {};
    const usa = x.modo === 'gestao' ? ['placar', 'atlas'] : ['todo', 'atlas'].concat(VIVO[d.vivo] ? [VIVO[d.vivo].fonte] : []);
    const pinta = () => { if (document.getElementById('page-' + tela)) box.innerHTML = (x.modo === 'gestao' ? gestao : oper)(d, R); };
    pinta(); usa.forEach(k => fonte(k, forcar).then(r => { R[k] = r; pinta(); })); }

  const navAnt = window.nav;
  if (typeof navAnt === 'function') window.nav = function (p) { const x = daTela(p); if (x) pagina(p); const r = navAnt.apply(this, arguments);
    if (x) { try { abrir(p, false); const c = document.getElementById('tbc'); if (c) c.textContent = '/ ' + x.d.nome + ' · Dashboard ' + (x.modo === 'gestao' ? 'de gestão' : 'operacional'); } catch (e) { console.warn('[dash-dep]', e.message); } } return r; };

  const st = document.createElement('style'); st.textContent = `.dd .dd-lst span{white-space:normal}.dd-lk{font:inherit;background:none;border:0;padding:0;color:inherit;text-align:left;cursor:pointer;text-decoration:underline;text-decoration-color:var(--d-line)}.dd-lk:hover,.dd-lk:focus-visible{color:var(--d-pet);outline:none}.dd .dd-ns{max-width:720px}`;
  document.head.appendChild(st);
  try { menu(); } catch (e) { console.warn('[dash-dep] menu não montado:', e.message); }
  window.DASHDEP = { departamentos: () => DEPS.map(d => ({ id: d.id, nome: d.nome, gestao: telaG(d), operacional: telaO(d) })), abrir: (id, modo) => { const d = dep(id); if (d) ir(modo === 'operacional' ? telaO(d) : telaG(d)); } };
})();
