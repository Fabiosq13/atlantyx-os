// public/diretoria-ui.js — v3.774 · DIRETORIA (camada sobre o menu; não cria API nem tabela)
// Pedido do fundador (19/12/2026): opção de menu "Diretoria" com o Início (tela de abertura), a tela de Diretoria e o Dashboard;
// na tela de Diretoria: faixa horizontal com os dashboards de diretoria, abaixo os agentes e abaixo os relatórios, em cartões;
// nos dashboards: o Dashboard principal (compilado dos indicadores principais da empresa) e o Dashboard operacional de diretoria.
// Fontes (todas já existentes): /api/placar (indicadores e metas), /api/tv conferir (caixa e faturamento do mês),
// /api/projetos-tatico (portfólio), /api/todo (tarefas) e /api/vendas floresta_diagnostico (abordagens do dia).
// Acesso: os três itens novos entram no menu, então seguem Perfil × Telas; cada cartão só aparece se o perfil pode abrir a tela.
(function () {
  if (window.DIRETORIA) return;
  const nav0 = document.querySelector('.sb-nav'); if (!nav0) return;
  const E = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const nf = (n, d = 0) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const brl = v => v == null || isNaN(v) ? '—' : Math.abs(v) >= 1e6 ? 'R$ ' + nf(v / 1e6, 2) + ' mi' : Math.abs(v) >= 1e4 ? 'R$ ' + nf(v / 1e3) + ' mil' : 'R$ ' + nf(v);
  const pct = v => v == null || isNaN(v) ? '—' : nf(v, 1) + '%';
  const COR = { verde: '#16a34a', amarelo: '#d97706', vermelho: '#dc2626', cinza: '#8a97a0' };
  const TXT = { verde: 'no alvo', amarelo: 'atenção', vermelho: 'fora da meta', cinza: 'sem leitura' };

  // ── o que é de diretoria (id da tela · ícone · nome · para que serve) ──
  const DASH = [
    ['s0dirprincipal', '🧭', 'Dashboard principal', 'Todos os indicadores principais da empresa contra a meta'],
    ['s0dirop', '⚙️', 'Operacional de diretoria', 'Caixa, faturamento, projetos, tarefas e abordagens de hoje'],
    ['dash', '🟢', 'Dashboard ao vivo', 'Agentes, funil e resultado em tempo real'],
    ['s1placar', '🏁', 'Placar de Metas', 'Meta × realizado × projeção, com ações'],
    ['s3dashboard', '💰', 'Dashboard Financeiro', 'Receita, despesa e resultado'],
    ['s3kpis', '🩺', 'KPIs de Saúde', 'Saúde financeira da empresa'],
    ['s3graficos', '📈', 'Caixa e Orçamento', 'Gráficos de caixa e orçado × realizado'],
    ['s7painel', '🤝', 'Painel de Vendas', 'Pipeline, propostas e fechamento'],
    ['s7kpi', '🎯', 'Metas de Vendas', 'Metas e KPIs comerciais'],
    ['s2desempenho', '📣', 'Desempenho de Marketing', 'Campanhas, leads e custo'],
    ['s9portfolio', '📁', 'Visão do Portfólio', 'Todos os projetos, farol e risco'],
    ['s9painel', '📑', 'Painel Mestre', 'Projetos: prazo, horas e marcos'],
    ['s0governanca', '🛡', 'Governança', 'Regras, alertas e trilha'],
    ['s0tv', '📺', 'Gestão à vista (TV)', 'O que passa na TV da empresa']];
  const AGENTES = [
    ['s0estrategia', '🏛', 'ATLAS e Sala do Conselho', 'Estrategista-chefe e todos os conselheiros de IA'],
    ['s3gerente', '💰', 'Gerente Financeiro IA', 'Caixa, pagamentos e fluxo'],
    ['s2gerente', '📣', 'Gerente de Marketing IA', 'Campanhas e geração de leads'],
    ['s7time', '🤝', 'Time de Vendas Virtual', 'Vendedores de IA e a IARA'],
    ['s8gerente', '👥', 'Gerente de RH IA', 'Time, alocação e contratação'],
    ['s9conselho', '📁', 'Conselheiros de Projetos', 'Sala com conselheiros do portfólio'],
    ['s8conselho', '🏛', 'Sala do Conselho · Pessoas', 'Conselho de pessoas e organização'],
    ['s0emailag', '📧', 'Agente de e-mails', 'Procura palavras-chave nos e-mails 4 vezes ao dia'],
    ['qa', '🧪', 'Agente de QA e Segurança', 'Qualidade e segurança do sistema'],
    ['s1robos', '🤖', 'Robôs e custo de IA', 'O que cada robô faz e quanto gasta']];
  const RELAT = [
    ['s1relatorio', '📄', 'Relatório Executivo', 'Resumo estratégico para a diretoria'],
    ['s9status', '📊', 'Status Report', 'Situação de cada projeto'],
    ['s3fluxo', '📅', 'Fluxo Futuro 12 Meses', 'Caixa projetado mês a mês'],
    ['s3fluxodet', '🧾', 'Fluxo Detalhado', 'Extrato mais o que está por vir'],
    ['s3orcamento', '📊', 'Orçamento Anual', 'Orçado × realizado'],
    ['s1bp', '📈', 'Business Plan', 'Plano de negócios e cenários'],
    ['s3realizado', '🏦', 'Realizado QuickBooks', 'O que já entrou e saiu'],
    ['s3projetado', '▶', 'Projetado + Contratos', 'Receita contratada à frente'],
    ['s3mensal', '🗓', 'Saldo Mensal', 'Saldo de caixa por mês'],
    ['s1acoes', '✅', 'Plano de Ação 90 dias', 'Ações, donos e prazos'],
    ['s0ritos', '🗒', 'Reuniões Semanais', 'Pautas e atas das reuniões']];

  const item = id => nav0.querySelector('.sbi[onclick*="nav(\'' + id + '\'"]');
  const pode = id => { const el = item(id); if (!el || el.style.display === 'none') return false; try { return typeof window._telaPermitida !== 'function' || window._telaPermitida(id); } catch (_) { return true; } };
  const ir = id => { const el = item(id); try { window.nav(id, el || null); } catch (_) {} try { window.scrollTo(0, 0); } catch (_) {} };

  // ── 1) menu: grupo "Diretoria" no topo, com Início, Diretoria e os dashboards ──
  function menu() {
    if (document.getElementById('gDiretoria')) return;
    const hd = document.createElement('div'); hd.className = 'sg-hd sg-fundador dr-hd'; hd.dataset.g = 'gDiretoria'; hd.setAttribute('onclick', "toggleGrupo('gDiretoria')");
    hd.innerHTML = '<span class="mn-ico" aria-hidden="true">🏛</span><span class="sg-lbl">Diretoria</span><span class="sg-arr open" id="arr-gDiretoria">&#9660;</span>';
    const bd = document.createElement('div'); bd.className = 'sg-body'; bd.id = 'gDiretoria';
    const novo = (id, rot) => { const d = document.createElement('div'); d.className = 'sbi'; d.setAttribute('onclick', "nav('" + id + "',this)"); d.textContent = rot; d.title = rot; return d; };
    const ini = item('s0assuntos'), dash = item('dash');
    // v3.780: os dois dashboards são a 1ª e a 2ª opção do grupo; o Início fica FORA dos grupos, no topo do menu
    bd.appendChild(novo('s0dirprincipal', '📈 Dashboard principal (gestão)'));
    bd.appendChild(novo('s0dirop', '⚙️ Dashboard operacional'));
    bd.appendChild(novo('s0diretoria', '🏠 Tela principal'));
    if (dash) { dash.classList.remove('mn-fixo'); bd.appendChild(dash); }
    const ref = nav0.querySelector('.mn-busca') || nav0.firstChild; nav0.insertBefore(bd, ref); nav0.insertBefore(hd, bd);
    if (ini) { ini.classList.remove('mn-inicio-oculto'); ini.classList.add('mn-fixo', 'dr-inicio'); ini.textContent = '🏠 Início'; ini.title = 'Tela de abertura · IA central (ATLAS)'; nav0.insertBefore(ini, hd); }
  }

  // ── páginas (criadas aqui) ──
  function pagina(id, app) { let pg = document.getElementById('page-' + id); if (pg) return pg; const ref = document.getElementById('page-s0assuntos') || document.querySelector('.page'); if (!ref) return null;
    pg = document.createElement('div'); pg.className = 'page'; pg.id = 'page-' + id; pg.innerHTML = '<div id="' + app + '" class="dr"></div>'; ref.parentNode.appendChild(pg); return pg; }
  const topo = (tit, sub, extra) => '<div class="dr-topo"><div><h2 class="dr-tit">' + E(tit) + '</h2><div class="dr-sub">' + sub + '</div></div><div class="dr-bts">' + (extra || '') + '</div></div>';
  const cartao = ([id, ic, nome, desc], cls) => '<button type="button" class="dr-card ' + (cls || '') + '" data-ir="' + id + '" title="Abrir ' + E(nome) + '"><span class="dr-ic" aria-hidden="true">' + ic + '</span><b>' + E(nome) + '</b><small>' + E(desc) + '</small></button>';
  const faixa = (tit, L, cls, vazio) => { const V = L.filter(x => pode(x[0])); return '<section class="dr-sec"><h3 class="dr-h">' + E(tit) + ' <span>' + V.length + '</span></h3>' + (V.length ? '<div class="' + cls + '">' + V.map(x => cartao(x, cls === 'dr-linha' ? 'dr-caixa' : '')).join('') + '</div>' : '<div class="dr-vazio">' + E(vazio) + '</div>') + '</section>'; };
  function ligar(box) { if (box.dataset.ok) return; box.dataset.ok = '1'; box.addEventListener('click', e => { const b = e.target.closest('[data-ir]'); if (b) return ir(b.dataset.ir); const a = e.target.closest('[data-acao]'); if (a && ACOES[a.dataset.acao]) ACOES[a.dataset.acao](); }); }

  // ── 2) tela de Diretoria ──
  function telaDiretoria() { const pg = pagina('s0diretoria', 'drApp'); if (!pg) return; const b = document.getElementById('drApp'); ligar(b);
    // v3.781: mesma tela principal dos departamentos (desenho do Início, em carrosséis), com as listas da Diretoria
    const CT = window.CATALOGO; if (CT && CT.painel) { pg.classList.add('dp-pg'); b.classList.remove('dr'); const L = X => X.filter(x => pode(x[0])).map(x => ({ tela: x[0], icone: x[1], nome: x[2], desc: x[3], tp: '🏛 Diretoria' })), D = L(DASH), A = L(AGENTES), R = L(RELAT); let nBi = 0; try { nBi = window.PAINELBI.lista().filter(c => c.dep === 'gDiretoria').length; } catch (_) {}
      CT.painel(b, { nome: 'Diretoria', icone: '🏛', destaque: (D.length + A.length + R.length + nBi) + ' objeto(s) da direção da empresa', sub: 'Tela principal da Diretoria: dashboards, agentes e relatórios de todas as áreas que interessam à direção.',
        nums: [[D.length + nBi, 'Dashboards'], [A.length, 'Agentes'], [R.length, 'Relatórios']],
        faixas: [CT.faixaLista('📊 Dashboards', D, 'Seu perfil não tem dashboards de diretoria liberados.'), CT.faixaBi('gDiretoria'), CT.faixaLista('🤖 Agentes', A, 'Seu perfil não tem agentes de diretoria liberados.'), CT.faixaLista('📄 Relatórios', R, 'Seu perfil não tem relatórios de diretoria liberados.')] }); return; }
    b.innerHTML = topo('Diretoria', 'Dashboards, agentes e relatórios da direção da empresa, em um só lugar.')
      + faixa('Dashboards de diretoria', DASH, 'dr-linha', 'Seu perfil não tem dashboards de diretoria liberados.')
      + (window.PAINELBI ? window.PAINELBI.secao('gDiretoria', '', '') : '')
      + faixa('Agentes', AGENTES, 'dr-linha', 'Seu perfil não tem agentes de diretoria liberados.')
      + faixa('Relatórios', RELAT, 'dr-grade', 'Seu perfil não tem relatórios de diretoria liberados.'); }

  // ── leitura das fontes ──
  async function post(url, body) { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok || j.success === false) throw new Error(j.error || ('Erro ' + r.status)); return j; }
  const fmI = (i, v) => v == null ? '—' : i.unidade === 'R$' ? brl(v) : i.unidade === '%' ? pct(v) : i.unidade === 'dias' ? nf(v) + ' dias' : nf(v, 1);
  const metaI = i => i.faixa ? 'faixa ' + i.faixa[0] + '–' + i.faixa[1] + '%' : i.meta == null ? 'sem meta' : 'meta ' + fmI(i, i.meta);
  const selo = cor => '<span class="dr-selo" style="color:' + COR[cor] + ';border-color:' + COR[cor] + '">' + ({ verde: '✔', amarelo: '▲', vermelho: '✖', cinza: '○' }[cor] || '○') + ' ' + TXT[cor] + '</span>';
  const erroBox = (oque, msg, acao) => '<div class="dr-erro">Não consegui ler ' + E(oque) + ': ' + E(msg) + ' <button type="button" data-acao="' + acao + '">Tentar de novo</button></div>';

  // ── 3) Dashboard principal: todos os indicadores da empresa (os mesmos do Placar de Metas) ──
  const SP = { P: null, erro: null, carregando: false };
  function indicador(i) { const cor = COR[i.cor] ? i.cor : 'cinza', p = i.tipo === 'acumulado' && i.meta > 0 ? Math.max(0, Math.min(100, (i.real || 0) / i.meta * 100)) : null, t = i.tendencia || {};
    return '<button type="button" class="dr-ind" data-ir="s1placar" style="border-left-color:' + COR[cor] + '" title="Abrir no Placar de Metas"><span class="dr-in">' + E(i.nome) + '</span><span class="dr-iv">' + fmI(i, i.real) + (t.seta ? ' <i title="' + E(t.rotulo || '') + '">' + E(t.seta) + '</i>' : '') + '</span>'
      + (p != null ? '<span class="dr-bar"><span style="width:' + p + '%;background:' + COR[cor] + '"></span></span>' : '')
      + '<span class="dr-im">' + E(metaI(i)) + (i.projecao != null ? ' · projeção ' + fmI(i, i.projecao) : '') + '</span>' + selo(cor) + '</button>'; }
  function pintaPrincipal() { const b = document.getElementById('dpApp'); if (!b) return; ligar(b);
    const bt = '<button type="button" class="dr-bt" data-acao="principal">↻ Atualizar</button><button type="button" class="dr-bt" data-ir="s0diretoria">🏛 Diretoria</button>';
    if (SP.carregando && !SP.P) { b.innerHTML = topo('Dashboard principal', 'Lendo os indicadores da empresa…', bt) + '<div class="dr-vazio">Carregando…</div>'; return; }
    if (SP.erro || !SP.P) { b.innerHTML = topo('Dashboard principal', 'Indicadores principais da empresa', bt) + erroBox('os indicadores', SP.erro || 'sem resposta', 'principal'); return; }
    const P = SP.P, I = P.indicadores || [], R = P.resumo || {}, grupos = [...new Set(I.map(i => i.grupo))], pior = (R.piores || []).map(id => I.find(i => i.id === id)).filter(Boolean);
    b.innerHTML = topo('Dashboard principal', I.length + ' indicadores da empresa em ' + E(P.ano || '') + ' · lido em ' + E(new Date(P.gerado_em || Date.now()).toLocaleString('pt-BR')), bt)
      + '<div class="dr-cont">' + ['verde', 'amarelo', 'vermelho', 'cinza'].map(c => '<div class="dr-c" style="border-color:' + COR[c] + '"><b style="color:' + COR[c] + '">' + (R[c] ?? I.filter(i => i.cor === c).length) + '</b><span>' + TXT[c] + '</span></div>').join('') + '</div>'
      + (pior.length ? '<div class="dr-aviso"><b>Maiores desvios:</b> ' + pior.map(i => E(i.nome) + ' (' + TXT[i.cor] + ')').join(' · ') + '</div>' : '')
      + ((P.pendentes_acao || []).length ? '<div class="dr-aviso dr-al"><b>Ação pendente:</b> ' + P.pendentes_acao.map(x => E(x.nome)).join(' · ') + '. Registre no Placar de Metas.</div>' : '')
      + (I.length ? grupos.map(g => '<section class="dr-sec"><h3 class="dr-h">' + E(g || 'Indicadores') + '</h3><div class="dr-inds">' + I.filter(i => i.grupo === g).map(indicador).join('') + '</div></section>').join('') : '<div class="dr-vazio">Nenhum indicador cadastrado. Cadastre as metas em Planejamento → Visão e Metas.</div>')
      + '<div class="dr-nota">São os mesmos números do Placar de Metas: clique em um indicador para ver a composição e registrar ações. Sem meta ou com dado antigo o indicador fica cinza.</div>'; }
  async function principal(forcar) { if (!pagina('s0dirprincipal', 'dpApp')) return; SP.carregando = true; pintaPrincipal();
    try { SP.P = (await post('/api/placar', { action: 'status', params: { ano: new Date().getFullYear(), _forcar: !!forcar } })).placar; SP.erro = null; } catch (e) { SP.erro = e.message; }
    SP.carregando = false; pintaPrincipal(); }

  // ── 4) Dashboard operacional de diretoria: o que está acontecendo agora ──
  const SO = { fin: null, proj: null, todo: null, vend: null };
  const bloco = (tit, tela, corpo) => '<section class="dr-bl"><div class="dr-blh"><h3>' + tit + '</h3>' + (tela && pode(tela[0]) ? '<button type="button" class="dr-lk" data-ir="' + tela[0] + '">' + E(tela[1]) + '</button>' : '') + '</div>' + corpo + '</section>';
  const num = (v, rot, cor) => '<div class="dr-n"><b' + (cor ? ' style="color:' + cor + '"' : '') + '>' + v + '</b><span>' + E(rot) + '</span></div>';
  const estado = (x, oque) => !x ? '<div class="dr-vazio">Lendo ' + E(oque) + '…</div>' : x.erro ? '<div class="dr-erro">Não consegui ler ' + E(oque) + ': ' + E(x.erro) + '</div>' : null;
  function pintaOperacional() { const b = document.getElementById('doApp'); if (!b) return; ligar(b);
    const f = SO.fin, p = SO.proj, t = SO.todo, v = SO.vend; let h = topo('Dashboard operacional de diretoria', 'O que está acontecendo agora: dinheiro, projetos, tarefas e abordagens de hoje.', '<button type="button" class="dr-bt" data-acao="operacional">↻ Atualizar</button><button type="button" class="dr-bt" data-ir="s0diretoria">🏛 Diretoria</button>');
    h += '<div class="dr-bls">';
    h += bloco('💰 Caixa e faturamento do mês', ['s3dashboard', 'Dashboard Financeiro'], estado(f, 'o financeiro') || (() => { const C = f.d.caixa || {}, F = f.d.faturamento || {}, V = f.d.vendas || {};
      return '<div class="dr-ns">' + num(brl(C.saldo_hoje), 'caixa hoje') + num(brl(C.entradas), 'entradas no mês', COR.verde) + num(brl(C.saidas), 'saídas no mês', COR.vermelho) + num(brl(F.mes), 'faturamento do mês') + num(pct(V.pct_mes), 'da meta do mês') + num(pct(V.pct_ano), 'da meta do ano') + '</div>'
        + [C.erro, F.erro, V.erro].filter(Boolean).map(x => '<div class="dr-erro">' + E(x) + '</div>').join(''); })());
    h += bloco('📁 Projetos', ['s9portfolio', 'Visão do Portfólio'], estado(p, 'os projetos') || (() => { const R = p.d.resumo || {}, L = (p.d.linhas || []).filter(l => ['vermelho', 'amarelo'].includes((l.farol_calculado || {}).cor)).sort((a, c) => (c.dias_atraso || 0) - (a.dias_atraso || 0)).slice(0, 5);
      return '<div class="dr-ns">' + num(R.verde ?? 0, 'no prazo', COR.verde) + num(R.amarelo ?? 0, 'em atenção', COR.amarelo) + num(R.vermelho ?? 0, 'críticos', COR.vermelho) + num(R.dias_atraso ?? 0, 'dias de atraso (soma)') + num(brl(R.reais_risco), 'em risco') + num(R.acoes_vencidas ?? 0, 'ações vencidas') + '</div>'
        + (L.length ? '<ul class="dr-lst">' + L.map(l => '<li><i style="background:' + COR[(l.farol_calculado || {}).cor] + '"></i><span>' + E(l.projeto) + '</span><em>' + (l.dias_atraso > 0 ? l.dias_atraso + ' d de atraso' : E(((l.farol_calculado || {}).motivos || [])[0] || 'atenção')) + '</em></li>').join('') + '</ul>' : '<div class="dr-ok">Nenhum projeto em atenção.</div>'); })());
    h += bloco('✅ Tarefas da equipe', null, estado(t, 'as tarefas') || (() => { const R = t.d.resumo || {}, L = (t.d.itens || []).filter(x => x.atrasada && !x.concluido).slice(0, 5);
      return '<div class="dr-ns">' + num(R.abertas ?? 0, 'abertas') + num(R.atrasadas ?? 0, 'atrasadas', R.atrasadas ? COR.vermelho : '') + num(R.hoje ?? 0, 'para hoje') + '</div>'
        + (L.length ? '<ul class="dr-lst">' + L.map(x => '<li><i style="background:' + COR.vermelho + '"></i><span>' + E(x.texto) + '</span><em>' + E(x.responsavel || 'sem responsável') + '</em></li>').join('') + '</ul>' : '<div class="dr-ok">Nenhuma tarefa atrasada.</div>'); })());
    h += bloco('🌳 Abordagens de hoje (Floresta de Vendas)', ['s7floresta', 'Floresta de Vendas'], estado(v, 'as abordagens') || (() => { const T = v.d.total || {}, W = T.whatsapp || {}, Z = T.voz || {}, cor = (a, m) => !m ? '' : a >= m ? COR.verde : a > 0 ? COR.amarelo : COR.vermelho;
      return '<div class="dr-ns">' + num((W.feitas ?? 0) + ' de ' + (W.meta ?? 0), 'WhatsApp · feitas × meta', cor(W.feitas, W.meta)) + num(W.prontos ?? 0, 'prontos para WhatsApp') + num((Z.feitas ?? 0) + (Z.sem_limite ? '' : ' de ' + (Z.meta ?? 0)), 'ligações da IARA' + (Z.sem_limite ? ' · sem limite' : ' · feitas × meta'), cor(Z.feitas, Z.meta)) + num(Z.prontos ?? 0, 'prontos para ligação') + '</div>'
        + (v.d.automacao === false ? '<div class="dr-erro">A Automação da Floresta está desligada.</div>' : '') + ((v.d.causas || []).length ? '<ul class="dr-lst dr-txt">' + v.d.causas.slice(0, 3).map(c => '<li><i style="background:' + COR.amarelo + '"></i><span>' + E(c) + '</span></li>').join('') + '</ul>' : ''); })());
    b.innerHTML = h + '</div><div class="dr-nota">Cada bloco lê a sua fonte em separado: se uma falhar, as outras continuam. O raio-x das abordagens é calculado na hora e não altera nada.</div>'; }
  function operacional() { if (!pagina('s0dirop', 'doApp')) return; SO.fin = SO.proj = SO.todo = SO.vend = null; pintaOperacional();
    const ler = (k, pr, pega) => pr.then(j => { SO[k] = { d: pega(j) || {} }; }).catch(e => { SO[k] = { erro: e.message }; }).then(pintaOperacional);
    ler('fin', post('/api/tv', { action: 'conferir' }), j => j.conferir);
    ler('proj', post('/api/projetos-tatico', { action: 'portfolio', params: {} }), j => j.portfolio);
    ler('todo', post('/api/todo', { action: 'listar' }), j => j);
    ler('vend', post('/api/vendas', { action: 'floresta_diagnostico', payload: {} }), j => j); }
  const ACOES = { principal: () => principal(true), operacional };

  // ── navegação: abrir a tela certa quando o menu chama nav() ──
  const navAnt = window.nav;
  if (typeof navAnt === 'function') window.nav = function (p) { if (p === 's0diretoria') pagina('s0diretoria', 'drApp'); if (p === 's0dirprincipal') pagina('s0dirprincipal', 'dpApp'); if (p === 's0dirop') pagina('s0dirop', 'doApp');
    const r = navAnt.apply(this, arguments);
    try { const c = document.getElementById('tbc'); if (p === 's0diretoria') { telaDiretoria(); if (c) c.textContent = '/ Diretoria'; } if (p === 's0dirprincipal') { principal(false); if (c) c.textContent = '/ Diretoria · Dashboard principal'; } if (p === 's0dirop') { operacional(); if (c) c.textContent = '/ Diretoria · Dashboard operacional'; } } catch (_) {}
    return r; };
  // o controle de acesso roda depois do login: a tela de Diretoria é redesenhada com o que o perfil pode abrir
  const ac = window._acessoAplicar; if (typeof ac === 'function') window._acessoAplicar = function () { const r = ac.apply(this, arguments); setTimeout(() => { try { if (document.getElementById('drApp')) telaDiretoria(); } catch (_) {} }, 60); return r; };

  const st = document.createElement('style'); st.textContent = `
.dr{--d-ink:var(--t1,#e6edf2);--d-mut:var(--t2,#b8c4cc);--d-line:var(--bd,#2a3a44);--d-card:var(--bg2,#101a22);--d-pet:var(--cy,#00c4cc);color:var(--d-ink);padding:6px 2px 34px;max-width:1500px}
body.mn2 .sb-nav > .sbi.dr-inicio{display:flex;margin:0 0 8px;font-weight:700}
.dr-topo{display:flex;gap:12px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;margin-bottom:14px}.dr-tit{font-size:20px;font-weight:800;margin:0;letter-spacing:-.01em}.dr-sub{font-size:12px;color:var(--d-mut);margin-top:3px}
.dr-bts{display:flex;gap:6px;flex-wrap:wrap}.dr-bt,.dr-lk,.dr-erro button{font:inherit;font-size:11.5px;padding:6px 12px;border-radius:8px;border:1px solid var(--d-line);background:var(--d-card);color:var(--d-ink);cursor:pointer}.dr-lk{padding:4px 10px;font-size:11px;color:var(--d-pet)}
.dr-sec{margin:0 0 20px}.dr-h{font-size:13px;font-weight:700;margin:0 0 8px;display:flex;align-items:center;gap:8px}.dr-h span{font-size:10.5px;font-weight:600;color:var(--d-mut);border:1px solid var(--d-line);border-radius:20px;padding:1px 8px}
.dr-linha{display:flex;gap:10px;overflow-x:auto;padding:2px 2px 10px;scroll-snap-type:x proximity;-webkit-overflow-scrolling:touch}
.dr-grade{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.dr-card{display:grid;grid-template-columns:auto 1fr;column-gap:10px;row-gap:2px;align-items:start;text-align:left;font:inherit;padding:12px 13px;border-radius:12px;border:1px solid var(--d-line);background:var(--d-card);color:var(--d-ink);cursor:pointer;min-width:0}
.dr-card.dr-caixa{flex:0 0 212px;scroll-snap-align:start;min-height:96px}.dr-card b{font-size:13px;font-weight:700;overflow-wrap:anywhere}.dr-card small{grid-column:2;font-size:11px;line-height:1.35;color:var(--d-mut)}.dr-ic{grid-row:1 / span 2;font-size:20px;line-height:1.1;width:26px;text-align:center}
.dr-card:hover,.dr-card:focus-visible,.dr-ind:hover,.dr-ind:focus-visible,.dr-bt:focus-visible,.dr-lk:focus-visible{border-color:var(--d-pet);outline:2px solid var(--d-pet);outline-offset:1px}
.dr-cont{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}.dr-c{flex:1 1 120px;border:1px solid var(--d-line);border-left-width:4px;border-radius:10px;padding:9px 12px;background:var(--d-card)}.dr-c b{display:block;font-size:24px;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums}.dr-c span{font-size:11px;color:var(--d-mut)}
.dr-aviso{font-size:12px;padding:9px 12px;border-radius:10px;border:1px solid var(--d-line);background:var(--d-card);margin-bottom:10px}.dr-al{border-color:#d97706}
.dr-inds{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
.dr-ind{display:flex;flex-direction:column;gap:4px;align-items:flex-start;text-align:left;font:inherit;padding:11px 13px;border-radius:12px;border:1px solid var(--d-line);border-left-width:4px;background:var(--d-card);color:var(--d-ink);cursor:pointer;min-width:0}
.dr-in{font-size:11.5px;color:var(--d-mut);font-weight:600}.dr-iv{font-size:22px;font-weight:800;line-height:1.15;font-variant-numeric:tabular-nums}.dr-iv i{font-style:normal;font-size:13px;color:var(--d-mut)}.dr-im{font-size:11px;color:var(--d-mut)}
.dr-bar{display:block;width:100%;height:5px;border-radius:5px;background:var(--d-line);overflow:hidden}.dr-bar span{display:block;height:100%}
.dr-selo{font-size:10.5px;font-weight:700;border:1px solid;border-radius:20px;padding:1px 8px;margin-top:2px}
.dr-bls{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}.dr-bl{border:1px solid var(--d-line);border-radius:14px;background:var(--d-card);padding:13px 14px;min-width:0}
.dr-blh{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}.dr-blh h3{font-size:13.5px;font-weight:700;margin:0}
.dr-ns{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:10px 12px}.dr-n b{display:block;font-size:19px;font-weight:800;line-height:1.15;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.dr-n span{font-size:10.5px;color:var(--d-mut)}
.dr-lst{list-style:none;margin:12px 0 0;padding:0;border-top:1px solid var(--d-line)}.dr-lst li{display:flex;gap:8px;align-items:center;font-size:12px;padding:6px 0;border-bottom:1px solid var(--d-line)}.dr-lst i{flex:0 0 8px;height:8px;border-radius:50%}.dr-lst span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dr-lst.dr-txt span{white-space:normal}.dr-lst em{font-style:normal;font-size:11px;color:var(--d-mut);white-space:nowrap}
.dr-ok{font-size:12px;color:#16a34a;margin-top:10px}.dr-vazio{padding:16px;border:1px dashed var(--d-line);border-radius:10px;font-size:12px;color:var(--d-mut);text-align:center}
.dr-erro{font-size:12px;color:#ef4444;padding:8px 0}.dr-nota{font-size:11px;color:var(--d-mut);margin-top:14px}
@media (max-width:640px){.dr-card.dr-caixa{flex-basis:168px}.dr-bls{grid-template-columns:1fr}.dr-tit{font-size:17px}}`;
  document.head.appendChild(st);

  try { menu(); } catch (e) { console.warn('[diretoria] menu não montado:', e.message); }
  window.DIRETORIA = { redesenhar: () => { if (document.getElementById('drApp')) telaDiretoria(); }, abrir: () => ir('s0diretoria'), principal, operacional, listas: () => ({ dashboards: DASH.map(x => x[0]), agentes: AGENTES.map(x => x[0]), relatorios: RELAT.map(x => x[0]) }) };
})();
