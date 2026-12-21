// public/catalogo-ui.js — v3.772 · OBJETOS DO SISTEMA POR DEPARTAMENTO E POR TIPO (camada sobre o menu; não muda telas nem permissões)
// Pedido do fundador (19/12/2026): "em cada departamento temos telas, dashboards, relatórios, agentes e análises — separar esses objetos
// por tipo no menu e deixar acessíveis também na tela principal, assim como os agentes".
// O que faz: (1) dentro de cada grupo do menu, os itens ficam separados em Telas · Dashboards · Relatórios · Agentes · Análises
//            (chave "Agrupar por: Tipo | Assunto" volta à ordem antiga);
//            (2) página "Departamentos": escolhe o departamento e o tipo e abre o objeto;
//            (3) o mesmo quadro aparece na tela principal (Início), logo abaixo dos agentes.
// A fonte é o próprio menu: só aparece o que o perfil de quem está logado pode abrir.
(function () {
  if (window.CATALOGO) return;
  const nav0 = document.querySelector('.sb-nav'); if (!nav0) return;
  const E = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TIPOS = [['tela', '🖥', 'Telas', 'onde o trabalho é feito'], ['dashboard', '📊', 'Dashboards', 'números e indicadores'], ['relatorio', '📄', 'Relatórios', 'listas e documentos para ler ou exportar'],
    ['agente', '🤖', 'Agentes', 'IA que conversa ou executa'], ['analise', '🔎', 'Análises', 'diagnósticos e estudos']];
  const T_NOME = Object.fromEntries(TIPOS.map(t => [t[0], t[2]])), T_ICO = Object.fromEntries(TIPOS.map(t => [t[0], t[1]]));
  // onde o nome engana, o tipo é fixado aqui pela tela
  const FIXO = { s0dirprincipal: 'dashboard', s0dirop: 'dashboard', dash: 'dashboard', s1robos: 'agente', s0governanca: 'dashboard', s7floresta: 'tela', s2kanban: 'tela', s1central: 'tela', s3agenda: 'tela', s3agendarec: 'tela', s7mapa: 'dashboard', s0ritos: 'tela', s0demandas: 'tela', qa: 'agente', log: 'relatorio' };
  const RX = [
    ['agente', /\bagentes?\b|gerente .*\bia\b|rob[oô]|atlas|sala do conselho|sala com conselheiros|time de vendas virtual|whatsapp ia|autocampanha/i],
    ['analise', /an[aá]lis|diagn[oó]stico|raio-x|swot|riscos|cen[aá]rios|concorr[eê]ncia|moat|margem|custo por projeto|tend[eê]ncias|avalia[cç][aã]o 360|qualifica[cç][aã]o bant|dados reais|alavancas/i],
    ['dashboard', /dashboard|painel|kpis?|placar|gr[aá]ficos|vis[aã]o do portf|gest[aã]o [aà] vista|finops/i],
    ['relatorio', /relat[oó]rio|extrato|saldo|status report|fluxo|release notes|realizado|projetado|documenta[cç][aã]o|proje[cç][aã]o|or[cç]amento anual|business plan|leads esquecidos/i]];
  const telaDe = el => { const m = (el.getAttribute('onclick') || '').match(/nav\('([a-z0-9_]+)'/i); return m ? m[1] : ''; };
  const rotulo = el => Array.from(el.childNodes).filter(n => n.nodeType === 3 || (n.nodeType === 1 && !n.classList.contains('nbx'))).map(n => n.textContent).join('').replace(/\s+/g, ' ').trim();
  const limpo = r => String(r).replace(/^\d+(\.\d+)?[a-z]?\s+/i, '');
  const partes = r => { const l = limpo(r), p = l.split(' '), ic = p.length > 1 && !/^[A-Za-zÀ-ú0-9(]/.test(p[0]) ? p[0] : ''; return { icone: ic, nome: ic ? p.slice(1).join(' ') : l }; };
  function tipoDe(tela, rot) { if (FIXO[tela]) return FIXO[tela]; const n = partes(rot).nome; for (const [t, re] of RX) if (re.test(n)) return t; return 'tela'; }
  const visivel = el => el.style.display !== 'none' && !(el.closest('.sg-body') && el.closest('.sg-body').style.display === 'none');

  // ── departamentos: cada grupo do menu é um departamento; as 6 etapas do planejamento formam um só ──
  const PLAN = ['gEstrategia', 'gProposito', 'gPlanejamento', 'gMktPlan', 'gIdeias', 'gExecPlan'];
  const ORD = new Map();   // ordem original dos filhos de cada grupo (para a chave "por assunto")
  const corpos = () => Array.from(nav0.querySelectorAll('.sg-body')).filter(b => b.id);
  const cabDe = b => nav0.querySelector('.sg-hd[data-g="' + b.id + '"]');
  function departamentos() { const out = [], visto = {};
    for (const b of corpos()) { const plan = PLAN.includes(b.id), id = plan ? 'plan' : b.id, h = cabDe(b), lbl = h && h.querySelector('.sg-lbl'), ico = h && h.querySelector('.mn-ico');
      if (!visto[id]) { visto[id] = { id, nome: plan ? 'Planejamento e estratégia' : (lbl ? lbl.textContent.trim() : b.id), icone: plan ? '🧭' : (ico ? ico.textContent : '📁'), itens: [] }; out.push(visto[id]); }
      let assunto = plan && lbl ? lbl.textContent.trim() : '';
      for (const c of [...b.querySelectorAll(':scope > .dd-item'), ...(ORD.get(b) || Array.from(b.children).filter(x => !x.classList.contains('dd-item')))]) {   // v3.781: os dois dashboards do departamento vêm primeiro
        if (c.classList.contains('sg-sub') && !c.classList.contains('ct-tipo')) { assunto = c.textContent.trim(); continue; }
        if (!c.classList.contains('sbi')) continue; const tela = telaDe(c); if (!tela || !visivel(c)) continue; const r = rotulo(c), p = partes(r);
        visto[id].itens.push({ el: c, tela, nome: p.nome, icone: p.icone, tipo: tipoDe(tela, r), assunto }); } }
    return out.filter(d => d.itens.length); }

  // ── 1) menu: itens de cada grupo separados por tipo ──
  const K_MODO = 'atx_menu_modo_v1'; let modo = 'tipo'; try { modo = localStorage.getItem(K_MODO) === 'assunto' ? 'assunto' : 'tipo'; } catch (_) {}
  function agrupar() {
    for (const b of corpos()) {
      if (b.id === 'gDiretoria') continue;   // v3.774: o grupo Diretoria tem ordem própria (Início, Diretoria, dashboards)
      if (!ORD.has(b)) ORD.set(b, Array.from(b.children).filter(c => !c.classList.contains('mn-grupo-top') && !c.classList.contains('ct-hub') && !c.classList.contains('ct-tipo') && !c.classList.contains('dd-item')));   // v3.780: os dois dashboards do departamento não entram no agrupamento
      b.querySelectorAll(':scope > .ct-tipo').forEach(x => x.remove());
      const orig = ORD.get(b), itens = orig.filter(c => c.classList.contains('sbi') && telaDe(c)), subs = orig.filter(c => c.classList.contains('sg-sub'));
      const tipos = TIPOS.map(t => t[0]).filter(t => itens.some(c => tipoDe(telaDe(c), rotulo(c)) === t));
      if (modo === 'assunto' || tipos.length < 2) { subs.forEach(s => s.classList.remove('ct-oculto')); orig.forEach(c => b.appendChild(c)); }
      else { subs.forEach(s => s.classList.add('ct-oculto'));
        for (const t of tipos) { const h = document.createElement('div'); h.className = 'sg-sub ct-tipo'; h.dataset.tipo = t; h.textContent = T_ICO[t] + ' ' + T_NOME[t]; b.appendChild(h); itens.filter(c => tipoDe(telaDe(c), rotulo(c)) === t).forEach(c => b.appendChild(c)); }
        orig.filter(c => !itens.includes(c)).forEach(c => b.appendChild(c)); }
      // atalho para a página do departamento, no topo do grupo
      let hub = b.querySelector(':scope > .ct-hub'); if (!hub) { hub = document.createElement('div'); hub.className = 'sbm ct-hub'; hub.setAttribute('role', 'button'); hub.tabIndex = 0; hub.textContent = '🏠 Tela principal'; hub.title = 'Tela principal do departamento: dashboards, Power BI, agentes, relatórios e telas';
        const ir = () => principal(PLAN.includes(b.id) ? 'plan' : b.id); hub.addEventListener('click', ir); hub.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ir(); } }); }
      const topo = b.querySelector(':scope > .mn-grupo-top'); b.insertBefore(hub, topo ? topo.nextSibling : b.firstChild);
      b.querySelectorAll(':scope > .dd-item').forEach(x => b.insertBefore(x, hub));   // v3.780: Dashboard de gestão e operacional são sempre a 1ª e a 2ª opção do grupo
    }
    cabecalhos();
    document.querySelectorAll('.ct-modo button').forEach(x => x.classList.toggle('on', x.dataset.m === modo));
  }
  // título de tipo some quando o perfil não tem nenhum item daquele tipo
  function cabecalhos() { nav0.querySelectorAll('.ct-tipo').forEach(h => { let n = h.nextElementSibling, vis = false; while (n && !n.classList.contains('ct-tipo')) { if (n.classList.contains('sbi') && n.style.display !== 'none') { vis = true; break; } n = n.nextElementSibling; } h.style.display = vis ? '' : 'none'; });
    nav0.querySelectorAll('.ct-hub').forEach(h => { const b = h.closest('.sg-body'); h.style.display = b && Array.from(b.querySelectorAll(':scope > .sbi')).some(x => x.style.display !== 'none') ? '' : 'none'; }); }
  function trocarModo(m) { modo = m === 'assunto' ? 'assunto' : 'tipo'; try { localStorage.setItem(K_MODO, modo); } catch (_) {} agrupar(); try { window.MENU2 && window.MENU2.atualizar(); } catch (_) {} }

  // ── 2) quadro de objetos (usado na página Departamentos e na tela principal) ──
  const ESTADO = { pagina: { dep: 'todos', tipo: '', q: '' }, home: { dep: 'todos', tipo: 'dashboard', q: '' } };
  function quadro(onde) { const S = ESTADO[onde], D = departamentos(), todos = D.flatMap(d => d.itens.map(i => ({ ...i, dep: d })));
    const doDep = S.dep === 'todos' ? todos : todos.filter(i => i.dep.id === S.dep), q = S.q.trim().toLowerCase();
    const ordT = Object.fromEntries(TIPOS.map((t, k) => [t[0], k]));
    const lista = doDep.filter(i => (!S.tipo || i.tipo === S.tipo) && (!q || (i.nome + ' ' + i.assunto + ' ' + i.dep.nome).toLowerCase().includes(q))).map((i, k) => ({ i, k })).sort((a, b) => (S.tipo ? 0 : ordT[a.i.tipo] - ordT[b.i.tipo]) || a.k - b.k).map(x => x.i);   // sem tipo escolhido, os cartões vêm agrupados por tipo
    const depNome = S.dep === 'todos' ? 'todos os departamentos' : (D.find(d => d.id === S.dep) || {}).nome || '';
    return `<div class="ct" data-onde="${onde}">
      <div class="ct-topo"><div><div class="ct-tit">${onde === 'home' ? 'Tudo do sistema, por departamento e por tipo' : 'Departamentos'}</div><div class="ct-sub">${todos.length} objetos que o seu perfil pode abrir · mostrando ${lista.length} de ${E(depNome)}</div></div>
        <input type="search" class="ct-busca" placeholder="Buscar pelo nome…" aria-label="Buscar objeto pelo nome" value="${E(S.q)}"></div>
      <div class="ct-chips" role="tablist" aria-label="Departamento"><button class="ct-chip${S.dep === 'todos' ? ' on' : ''}" data-dep="todos">Todos <span>${todos.length}</span></button>${D.map(d => `<button class="ct-chip${S.dep === d.id ? ' on' : ''}" data-dep="${E(d.id)}">${E(d.icone)} ${E(d.nome)} <span>${d.itens.length}</span></button>`).join('')}</div>
      <div class="ct-tipos" role="tablist" aria-label="Tipo de objeto"><button class="ct-tp${!S.tipo ? ' on' : ''}" data-tipo="">Todos os tipos <span>${doDep.length}</span></button>${TIPOS.map(t => { const n = doDep.filter(i => i.tipo === t[0]).length; return `<button class="ct-tp${S.tipo === t[0] ? ' on' : ''}" data-tipo="${t[0]}" title="${E(t[3])}"${n ? '' : ' disabled'}>${t[1]} ${t[2]} <span>${n}</span></button>`; }).join('')}</div>
      ${lista.length ? `<div class="ct-grade">${lista.slice(0, onde === 'home' ? 24 : 400).map(i => `<button class="ct-card" data-tela="${E(i.tela)}" data-dep="${E(i.dep.id)}" title="Abrir ${E(i.nome)}"><span class="ct-ic" aria-hidden="true">${E(i.icone || T_ICO[i.tipo])}</span><span class="ct-tx"><b>${E(i.nome)}</b><small>${T_ICO[i.tipo]} ${T_NOME[i.tipo].replace(/s$/, '')} · ${E(S.dep === 'todos' ? i.dep.nome : (i.assunto || i.dep.nome))}</small></span></button>`).join('')}</div>${onde === 'home' && lista.length > 24 ? `<div class="ct-mais"><button class="ct-chip" data-abrir="1">Ver os ${lista.length} em Departamentos</button></div>` : ''}`
        : `<div class="ct-vazio">Nenhum objeto com esse filtro. Escolha outro tipo ou departamento, ou limpe a busca.</div>`}
      ${onde === 'pagina' && window.PAINELBI ? window.PAINELBI.secao(S.dep, S.tipo, q) : ''}
    </div>`; }
  function ligar(box, onde) { if (box._ctLigado) return; box._ctLigado = true;
    box.addEventListener('click', e => { const S = ESTADO[onde], b = e.target.closest('button'); if (!b || !box.contains(b)) return;
      if (b.dataset.abrir) return abrir(S.dep, S.tipo);
      if (b.classList.contains('ct-chip')) { S.dep = b.dataset.dep; if (S.tipo && !departamentos().flatMap(d => S.dep === 'todos' || d.id === S.dep ? d.itens : []).some(i => i.tipo === S.tipo)) S.tipo = ''; return desenhar(onde); }
      if (b.classList.contains('ct-tp')) { S.tipo = b.dataset.tipo; return desenhar(onde); }
      if (b.classList.contains('ct-card')) { const alvo = departamentos().flatMap(d => d.itens).find(i => i.tela === b.dataset.tela && (PLAN.includes((i.el.closest('.sg-body') || {}).id) ? 'plan' : (i.el.closest('.sg-body') || {}).id) === b.dataset.dep) || departamentos().flatMap(d => d.itens).find(i => i.tela === b.dataset.tela); if (alvo) alvo.el.click(); } });
    box.addEventListener('input', e => { if (!e.target.classList.contains('ct-busca')) return; ESTADO[onde].q = e.target.value; const p = e.target.selectionStart; desenhar(onde); const n = box.querySelector('.ct-busca'); if (n) { n.focus(); try { n.setSelectionRange(p, p); } catch (_) {} } }); }
  function desenhar(onde) { const box = onde === 'home' ? document.getElementById('ctHome') : document.getElementById('ctApp'); if (!box) return; ligar(box, onde); box.innerHTML = quadro(onde); }

  // página "Departamentos" (criada aqui; não entra no controle de telas: mostra só o que o perfil já pode abrir)
  function pagina() { let pg = document.getElementById('page-s0catalogo'); if (pg) return pg; const ref = document.getElementById('page-s0assuntos') || document.querySelector('.page'); if (!ref) return null;
    pg = document.createElement('div'); pg.className = 'page'; pg.id = 'page-s0catalogo'; pg.innerHTML = '<div id="ctApp"></div>'; ref.parentNode.appendChild(pg); return pg; }
  function abrir(dep, tipo) { if (!pagina()) return; ESTADO.pagina.dep = dep || 'todos'; ESTADO.pagina.tipo = tipo || ''; ESTADO.pagina.q = ''; try { window.nav('s0catalogo', null); } catch (_) {} desenhar('pagina'); try { window.scrollTo(0, 0); } catch (_) {} }

  // ── 3) tela principal: o quadro entra logo abaixo dos agentes, e volta sozinho quando o Início é redesenhado ──
  const HOME_LIGADO = false;   // v3.773 (fundador, 19/12): quadro retirado da tela principal; ficam o menu por tipo e a página Departamentos
  function home() { if (!HOME_LIGADO) return; const app = document.getElementById('asApp'); if (!app) return; let box = document.getElementById('ctHome');
    if (!box) { const esq = app.querySelector('.as-left'); if (!esq || !app.querySelector('.as-hero')) return; const banda = document.createElement('div'); banda.className = 'as-band'; banda.style.marginBottom = '14px'; banda.innerHTML = '<div id="ctHome"></div>';
      const ag = esq.querySelector('.as-band'); if (ag && ag.nextSibling) esq.insertBefore(banda, ag.nextSibling); else esq.appendChild(banda); box = banda.firstChild; }
    if (!box.firstChild) desenhar('home'); }
  // v3.777 (fundador, 19/12): no Início, no mesmo desenho da faixa de Agentes — Dashboards (primeira da tela), Agentes, Relatórios e Telas;
  // os cartões de cada faixa correm na HORIZONTAL (carrossel), não descem a tela.
  const FAIXAS = [['dashboard', '📊 Dashboards', 'antes'], ['relatorio', '📄 Relatórios', 'depois'], ['tela', '🖥 Telas', 'depois']];
  const SETAS = '<span class="ct-setas"><button type="button" data-ct-rolar="-1" aria-label="Anteriores">‹</button><button type="button" data-ct-rolar="1" aria-label="Próximos">›</button></span>';
  // v3.781: carrossel de dashboards em Power BI (cartões cadastrados em painel-bi-ui.js); depId vazio = todos os departamentos
  function faixaBi(depId) { const P = window.PAINELBI; if (!P) return ''; let L = []; try { L = P.lista().filter(c => !depId || c.dep === depId); } catch (_) {} const adm = P.podeEditar && P.podeEditar(); if (!L.length && !adm) return '';
    return '<div class="as-bh ct-fh"><span>📊 Dashboards em Power BI <span class="c">' + L.length + '</span></span><span class="ct-setas">' + (adm ? '<button type="button" class="ct-bi-novo" style="width:auto;border-radius:20px" data-bi-novo="' + E(depId || '') + '">+ Cadastrar</button>' : '') + (L.length ? '<button type="button" data-ct-rolar="-1" aria-label="Anteriores">‹</button><button type="button" data-ct-rolar="1" aria-label="Próximos">›</button>' : '') + '</span></div>'
      + (L.length ? '<div class="as-mini ct-carr" tabindex="0" role="list" aria-label="Dashboards em Power BI">' + L.map(c => '<div class="m ct-pbi" role="listitem" tabindex="0" data-bi-abrir="' + E(c.id) + '" title="' + (c.modo === 'embutido' ? 'Abrir dentro do sistema' : 'Abre o Power BI em nova aba') + '"><div class="tp">📊 ' + E(c.dep_nome) + '</div><b>' + E(c.titulo) + '</b><small>' + E(c.descricao || 'Power BI') + (c.modo === 'embutido' ? '' : ' · abre em nova aba') + '</small></div>').join('') + '</div>'
        : '<div class="dp-vz">Nenhum relatório do Power BI cadastrado' + (depId ? ' neste departamento' : '') + '. Use "+ Cadastrar".</div>'); }
  function faixaHtml(tipo, titulo, depId) { const tipos = [].concat(tipo), vistos = new Set(), L = departamentos().filter(d => !depId || d.id === depId).flatMap(d => d.itens.filter(i => tipos.includes(i.tipo)).map(i => ({ ...i, dep: d }))).filter(i => !vistos.has(i.tela) && vistos.add(i.tela));
    tipo = tipos[0]; if (!L.length) return depId ? '<div class="as-bh ct-fh"><span>' + titulo + ' <span class="c">0</span></span></div><div class="dp-vz">Nada deste tipo liberado para o seu perfil neste departamento.</div>' : '';
    return '<div class="as-bh ct-fh"><span>' + titulo + ' <span class="c">' + L.length + '</span></span><span class="ct-setas"><button type="button" data-ct-rolar="-1" aria-label="Anteriores">‹</button><button type="button" data-ct-rolar="1" aria-label="Próximos">›</button></span></div>'
      + '<div class="as-mini ct-carr" tabindex="0" role="list" aria-label="' + E(T_NOME[tipo]) + '">' + L.map(i => '<div class="m" role="listitem" tabindex="0" data-ct-tela="' + E(i.tela) + '" title="Abrir ' + E(i.nome) + '"><div class="tp">' + E(i.dep.icone) + ' ' + E(i.dep.nome) + '</div><b>' + E((i.icone ? i.icone + ' ' : '') + i.nome) + '</b><small>' + E(i.assunto && i.assunto !== i.dep.nome ? i.assunto : T_NOME[tipo].replace(/s$/, '')) + '</small></div>').join('') + '</div>'; }
  function faixas() { const app = document.getElementById('asApp'); if (!app || !app.querySelector('.as-hero')) return; const esq = app.querySelector('.as-left'); if (!esq) return;
    esq.querySelectorAll(':scope > .ct-faixa').forEach(x => x.remove());
    const ag = esq.querySelector(':scope > .as-band'); if (!ag) return;
    // a faixa de Agentes ganha o mesmo carrossel e as mesmas setas
    ag.classList.add('ct-ag'); const mini = ag.querySelector('.as-mini'); if (mini) { mini.classList.add('ct-carr'); mini.tabIndex = 0; const bh = ag.querySelector('.as-bh'); if (bh && !bh.querySelector('.ct-setas')) { bh.classList.add('ct-fh'); const t = document.createElement('span'); while (bh.firstChild) t.appendChild(bh.firstChild); bh.appendChild(t); bh.insertAdjacentHTML('beforeend', '<span class="ct-setas"><button type="button" data-ct-rolar="-1" aria-label="Anteriores">‹</button><button type="button" data-ct-rolar="1" aria-label="Próximos">›</button></span>'); } }
    let ref = ag;
    for (const [tipo, titulo, onde] of FAIXAS) { const h = faixaHtml(tipo, titulo); if (!h) continue; const b = document.createElement('div'); b.className = 'as-band ct-faixa'; b.style.marginBottom = '14px'; b.dataset.tipo = tipo; b.innerHTML = h;
      if (onde === 'antes') esq.insertBefore(b, ag); else { esq.insertBefore(b, ref.nextSibling); ref = b; } }
    { const hb = faixaBi(''); if (hb) { const b = document.createElement('div'); b.className = 'as-band ct-faixa'; b.style.marginBottom = '14px'; b.dataset.tipo = 'bi'; b.innerHTML = hb; esq.insertBefore(b, ag); } }   // Power BI logo depois de Dashboards
    if (!esq._ctFaixas) { esq._ctFaixas = true;
      const abre = el => { const t = el.dataset.ctTela, alvo = departamentos().flatMap(d => d.itens).find(i => i.tela === t); if (alvo) alvo.el.click(); };
      esq.addEventListener('click', e => { const r = e.target.closest('[data-ct-rolar]'); if (r) { const c = r.closest('.as-band').querySelector('.ct-carr'); if (c) c.scrollBy({ left: Number(r.dataset.ctRolar) * Math.max(240, c.clientWidth * .85), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); return; } const m = e.target.closest('[data-ct-tela]'); if (m) abre(m); });
      esq.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && e.target.dataset.ctTela) { e.preventDefault(); abre(e.target); } }); } }
  // v3.781 (fundador, 20/12): TELA PRINCIPAL de cada departamento, no mesmo desenho do Início — carrosséis de Dashboards, Dashboards em Power BI,
  // Agentes, Relatórios e Telas. Abre pelo item "🏠 Tela principal" de cada grupo do menu. painel() também serve à Diretoria (listas próprias).
  const rolar = r => { const c = r.closest('.as-band').querySelector('.ct-carr'); if (c) c.scrollBy({ left: Number(r.dataset.ctRolar) * Math.max(240, c.clientWidth * .85), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  const abreTela = t => { const el = nav0.querySelector('.sbi[onclick*="nav(\'' + t + '\'"]'); try { window.nav(t, el || null); window.scrollTo(0, 0); } catch (_) {} };
  function ligarPainel(box) { if (box._ctPainel) return; box._ctPainel = true;
    box.addEventListener('change', e => { const t = e.target; if (!t || !t.dataset || !t.dataset.ctSel) return; const v = t.value; if (v === '__ini') return abreTela('s0assuntos'); if (v === '__dir') { try { window.DIRETORIA.abrir(); } catch (_) {} return; } principal(v); });
    box.addEventListener('click', e => { const r = e.target.closest('[data-ct-rolar]'); if (r) return rolar(r); const m = e.target.closest('[data-ct-tela]'); if (m) return abreTela(m.dataset.ctTela); const d = e.target.closest('[data-ct-dep]'); if (d) return principal(d.dataset.ctDep); });
    box.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && (e.target.dataset.ctTela || e.target.dataset.biAbrir)) { e.preventDefault(); e.target.click(); } }); }
  const banda = h => h ? '<div class="as-band" style="margin-bottom:0">' + h + '</div>' : '';
  // cfg = { nome, icone, sub, faixas: [html de cada faixa], nums: [[n, rótulo]] }
  function painel(box, cfg) { ligarPainel(box);
    // v3.786: uma caixa de seleção de departamento no lugar das abas
    const deps = departamentos(), temDir = !!window.DIRETORIA && !deps.some(d => d.id === 'gDiretoria');
    box.innerHTML = '<div class="as-tabs as-sel"><label for="ctDepSel">Departamento</label><select id="ctDepSel" class="as-dep" data-ct-sel="1"><option value="__ini">🏠 Início (todos)</option>' + (temDir ? '<option value="__dir"' + (cfg.nome === 'Diretoria' ? ' selected' : '') + '>🏛 Diretoria</option>' : '')
      + deps.map(d => '<option value="' + E(d.id) + '"' + (d.nome === cfg.nome ? ' selected' : '') + '>' + E((d.icone ? d.icone + ' ' : '') + d.nome) + '</option>').join('') + '</select>' + (cfg.extra || '') + '</div>'
      + '<div class="as-hero"><div class="as-orb"></div><div><h1>' + E(cfg.nome) + ': <b>' + E(cfg.destaque) + '</b>.</h1>' + ''
      + '<div class="dp-nums">' + (cfg.nums || []).map(n => '<div><b>' + n[0] + '</b>' + E(n[1]) + '</div>').join('') + '</div></div></div>'
      + '<div class="as-body"><div class="as-left">' + cfg.faixas.map(banda).join('') + '</div></div>'; }
  function cartoesDe(L, rotulo) { return '<div class="as-mini ct-carr" tabindex="0" role="list" aria-label="' + E(rotulo) + '">' + L.map(i => '<div class="m" role="listitem" tabindex="0" data-ct-tela="' + E(i.tela) + '" title="Abrir ' + E(i.nome) + '"><div class="tp">' + E(i.tp || '') + '</div><b>' + E((i.icone ? i.icone + ' ' : '') + i.nome) + '</b><small>' + E(i.desc || '') + '</small></div>').join('') + '</div>'; }
  const faixaLista = (titulo, L, vazio) => '<div class="as-bh ct-fh"><span>' + titulo + ' <span class="c">' + L.length + '</span></span>' + (L.length ? SETAS : '') + '</div>' + (L.length ? cartoesDe(L, titulo) : '<div class="dp-vz">' + E(vazio) + '</div>');
  function paginaDep() { let pg = document.getElementById('page-s0dep'); if (pg) return pg; const ref = document.getElementById('page-s0assuntos') || document.querySelector('.page'); if (!ref) return null;
    pg = document.createElement('div'); pg.className = 'page dp-pg'; pg.id = 'page-s0dep'; pg.innerHTML = '<div id="dpDep"></div>'; ref.parentNode.appendChild(pg); return pg; }
  let DEP_ATUAL = null;
  function pintaDep() { const box = document.getElementById('dpDep'), d = departamentos().find(x => x.id === DEP_ATUAL); if (!box) return; if (!d) { box.innerHTML = '<div style="padding:40px;text-align:center;color:#5E7480;font-size:12px">Seu perfil não tem itens liberados neste departamento.</div>'; return; }
    const n = t => d.itens.filter(i => [].concat(t).includes(i.tipo)).length; let nBi = 0; try { nBi = window.PAINELBI.lista().filter(c => c.dep === d.id).length; } catch (_) {}
    painel(box, { nome: d.nome, icone: d.icone, destaque: d.itens.length + ' objeto(s) que o seu perfil pode abrir', sub: 'Tela principal do departamento: tudo o que existe nele, por tipo.',
      nums: [[n('dashboard') + nBi, 'Dashboards'], [n('agente'), 'Agentes'], [n(['relatorio', 'analise']), 'Relatórios e análises'], [n('tela'), 'Telas']],
      faixas: [faixaHtml('dashboard', '📊 Dashboards', d.id), faixaBi(d.id), faixaHtml('agente', '🤖 Agentes', d.id), faixaHtml(['relatorio', 'analise'], '📄 Relatórios e análises', d.id), faixaHtml('tela', '🖥 Telas', d.id)] }); }
  function principal(depId) { if (!paginaDep()) return; DEP_ATUAL = depId; try { window.nav('s0dep', null); } catch (_) {} pintaDep(); const d = departamentos().find(x => x.id === depId), c = document.getElementById('tbc'); if (c && d) c.textContent = '/ ' + d.nome + ' · Tela principal'; try { window.scrollTo(0, 0); } catch (_) {} }
  let tH = null; const agHome = () => { clearTimeout(tH); tH = setTimeout(() => { try { home(); } catch (_) {} try { faixas(); } catch (_) {} }, 150); };
  try { const app = document.getElementById('asApp'); if (app) new MutationObserver(agHome).observe(app, { childList: true }); } catch (_) {}

  // estilos (cores herdadas: claras no Início, do tema nas demais telas)
  const st = document.createElement('style'); st.textContent = `
.sg-sub.ct-oculto{display:none!important}.sb-nav.mn-buscando .ct-hub{display:none!important}
.sg-sub.ct-tipo{color:var(--t1,#e6edf2)!important;font-weight:700!important}
.sbm.ct-hub{display:block;margin:4px 0 2px 6px;padding:5px 10px;border-radius:6px;font-size:10.5px;color:var(--cy,#00c4cc);cursor:pointer;border:1px dashed rgba(0,196,204,.35)}.sbm.ct-hub:hover,.sbm.ct-hub:focus-visible{background:rgba(0,196,204,.1);outline:none}
.ct-modo{display:flex;align-items:center;gap:6px;padding:6px 14px 2px;font-size:10px;color:var(--t3,#7d8b95)}.ct-modo button{font:inherit;color:inherit;background:none;border:1px solid var(--bd,#334);border-radius:20px;padding:2px 9px;cursor:pointer}.ct-modo button.on{background:var(--cy,#00c4cc);border-color:var(--cy,#00c4cc);color:#04222a;font-weight:700}
.ct{--c-ink:var(--ink,var(--t1,#e6edf2));--c-mut:var(--mut,var(--t2,#b8c4cc));--c-line:var(--line,var(--bd,#2a3a44));--c-card:var(--ct-card,var(--bg2,#101a22));--c-pet:var(--pet,var(--cy,#00c4cc));color:var(--c-ink);font-family:inherit}
#ctHome{--ct-card:#fff}#ctApp{padding:6px 2px 30px}
.as-left{min-width:0}.as-left > .as-band{min-width:0;max-width:100%;overflow:hidden}
.as-mini.ct-carr{display:flex!important;flex-wrap:nowrap;gap:10px;overflow-x:auto;overflow-y:hidden;padding:2px 2px 10px;scroll-snap-type:x proximity;-webkit-overflow-scrolling:touch;grid-template-columns:none}
.as-mini.ct-carr > .m{flex:0 0 min(78vw,270px);scroll-snap-align:start;margin:0;cursor:pointer}
.as-mini.ct-carr > .m:focus-visible,.ct-carr:focus-visible{outline:2px solid #056f84;outline-offset:2px}
.dp-pg{--ink:#0B1B21;--mut:#5E7480;--line:#DCE8EB;--pet:#00708A;--cy:#00C4CC;--mint:#00FCA8;font-family:Montserrat,system-ui,sans-serif;color:var(--ink);background:#F1F7F8;border-radius:14px;min-height:calc(100vh - 80px);padding-bottom:24px;overflow:clip}
.dp-pg .as-body{grid-template-columns:1fr}.dp-nums{display:flex;gap:22px;flex-wrap:wrap;margin-top:10px}.dp-nums div{font-size:11.5px;color:var(--mut);font-weight:600}.dp-nums b{display:block;font-size:24px;font-weight:800;color:var(--ink);line-height:1.1}
.dp-vz{font-size:12px;color:var(--mut);padding:4px 2px 8px}.ct-bi-novo{font:inherit;font-size:11px;font-weight:700;border:1px solid #056f84;background:#fff;color:#056f84;border-radius:20px;padding:4px 11px;cursor:pointer}
.as-mini.ct-carr > .m.ct-pbi{border-left:4px solid #f2c811}
.ct-setas .ct-bi-novo{font-size:11px;height:30px;width:auto;padding:0 12px}
.ct-fh{display:flex;justify-content:space-between;align-items:center;gap:10px}.ct-setas{display:flex;gap:6px;flex-shrink:0}
.ct-setas button{font:inherit;font-size:16px;line-height:1;width:30px;height:30px;border-radius:50%;border:1px solid #DCE8EB;background:#fff;color:#0b1f28;cursor:pointer}.ct-setas button:hover,.ct-setas button:focus-visible{background:#EEF8FA;outline:none;border-color:#056f84}
.ct-topo{display:flex;gap:12px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;margin-bottom:10px}.ct-tit{font-weight:700;font-size:15px}.ct-sub{font-size:11px;color:var(--c-mut);margin-top:2px}
.ct-busca{font:inherit;font-size:12px;padding:7px 11px;border-radius:8px;border:1px solid var(--c-line);background:var(--c-card);color:var(--c-ink);min-width:200px;max-width:100%}
.ct-chips,.ct-tipos{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
.ct-chip,.ct-tp{font:inherit;font-size:11.5px;padding:6px 11px;border-radius:20px;border:1px solid var(--c-line);background:var(--c-card);color:var(--c-ink);cursor:pointer;white-space:nowrap}
.ct-chip span,.ct-tp span{opacity:.6;font-size:10.5px;margin-left:3px}.ct-chip.on,.ct-tp.on{background:var(--c-pet);border-color:var(--c-pet);color:#fff;font-weight:700}.ct-chip.on span,.ct-tp.on span{opacity:.85}
.ct-tp{border-radius:8px;font-weight:600}.ct-tp[disabled]{opacity:.4;cursor:default}
.ct-grade{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;margin-top:4px}
.ct-card{display:flex;gap:9px;align-items:flex-start;text-align:left;font:inherit;padding:10px 11px;border-radius:10px;border:1px solid var(--c-line);background:var(--c-card);color:var(--c-ink);cursor:pointer;min-width:0}
.ct-card:hover,.ct-card:focus-visible,.ct-chip:focus-visible,.ct-tp:focus-visible{border-color:var(--c-pet);outline:2px solid var(--c-pet);outline-offset:1px}
.ct-ic{font-size:17px;line-height:1.2;flex-shrink:0;width:22px;text-align:center}.ct-tx{min-width:0;display:flex;flex-direction:column;gap:2px}.ct-tx b{font-size:12.5px;font-weight:700;overflow-wrap:anywhere}.ct-tx small{font-size:10.5px;color:var(--c-mut)}
.ct-vazio{padding:18px;border:1px dashed var(--c-line);border-radius:10px;font-size:12px;color:var(--c-mut);text-align:center}.ct-mais{margin-top:10px;text-align:center}`;
  document.head.appendChild(st);

  // chave "Agrupar por" logo abaixo da busca do menu
  try { const b = nav0.querySelector('.mn-busca'); if (b) { const m = document.createElement('div'); m.className = 'ct-modo'; m.innerHTML = 'Agrupar por: <button type="button" data-m="tipo">Tipo</button><button type="button" data-m="assunto">Assunto</button>'; m.addEventListener('click', e => { const x = e.target.closest('button'); if (x) trocarModo(x.dataset.m); }); b.insertAdjacentElement('afterend', m); } } catch (_) {}

  try { agrupar(); } catch (e) { console.warn('[catálogo] não agrupou o menu:', e.message); }
  // o controle de acesso esconde telas depois do login: refaz os títulos de tipo e o quadro
  const ac = window._acessoAplicar; if (typeof ac === 'function') window._acessoAplicar = function () { const r = ac.apply(this, arguments); setTimeout(() => { try { cabecalhos(); faixas(); const h = document.getElementById('ctHome'); if (h) desenhar('home'); if (document.getElementById('ctApp')) desenhar('pagina'); } catch (_) {} }, 50); return r; };
  agHome();
  window.CATALOGO = { principal, painel, faixaBi, faixaLista, redesenhar: () => { if (document.getElementById('ctApp')) desenhar('pagina'); try { if (DEP_ATUAL && document.getElementById('dpDep')) pintaDep(); } catch (_) {} try { faixas(); } catch (_) {} }, abrir, home, agrupar, modo: trocarModo, tipoDe, departamentos: () => departamentos().map(d => ({ id: d.id, nome: d.nome, itens: d.itens.map(i => ({ tela: i.tela, nome: i.nome, tipo: i.tipo, assunto: i.assunto })) })) };
})();
