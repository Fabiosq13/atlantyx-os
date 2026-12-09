// public/menu-ui.js — v3.732 · MENU LATERAL REORGANIZADO (camada sobre o menu existente; não muda telas nem permissões)
// O que faz: (1) busca de telas no topo; (2) "Mais usados" — as telas que ESTE usuário mais abre, no topo do menu e no topo de cada grupo;
// (3) grupos reunidos em 5 seções (Estratégia e finanças · Marketing e vendas · Projetos e tecnologia · Pessoas e jurídico · Sistema);
// (4) só um grupo aberto por vez; (5) visual mais limpo (etiquetas decorativas saem, contadores ficam).
// Os divisores antigos ("S7 · VENDAS ATIVO"…) continuam no HTML, só escondidos: o controle de acesso lê o nome deles.
(function () {
  if (window.MENU2) return;
  const nav0 = document.querySelector('.sb-nav'); if (!nav0) return;
  const K_USO = 'atx_menu_uso_v1', $ = s => nav0.querySelector(s), E = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tela = el => { const m = (el.getAttribute('onclick') || '').match(/nav\('([a-z0-9_]+)'/i); return m ? m[1] : ''; };
  const rotulo = el => Array.from(el.childNodes).filter(n => n.nodeType === 3 || (n.nodeType === 1 && !n.classList.contains('nbx'))).map(n => n.textContent).join('').replace(/\s+/g, ' ').trim();
  const visivel = el => el.style.display !== 'none' && !el.closest('[style*="display: none"]') && !el.closest('[style*="display:none"]');
  let uso = {}; try { uso = JSON.parse(localStorage.getItem(K_USO) || '{}') || {}; } catch (_) { uso = {}; }
  const gravar = () => { try { localStorage.setItem(K_USO, JSON.stringify(uso)); } catch (_) {} };
  const PADRAO = ['s7floresta', 's2kanban', 's3dashboard', 's3agenda', 's9painel', 's1central'];   // antes de haver histórico de uso
  const FIXOS = ['s0assuntos', 'dash'];

  // ── 1) conta cada tela aberta (por qualquer caminho: menu, atalhos, botões) ──
  const navOriginal = window.nav;
  if (typeof navOriginal === 'function') window.nav = function (p) { try { if (p && !FIXOS.includes(p)) { uso[p] = (uso[p] || 0) + 1; gravar(); agendar(); } } catch (_) {} return navOriginal.apply(this, arguments); };

  // ── 2) estrutura: seções, grupo "Sistema", busca e mais usados ──
  const SECOES = [
    { nome: 'Estratégia e finanças', s: [0, 1] }, { nome: 'Marketing e vendas', s: [2, 7, 11, 10] },
    { nome: 'Projetos e tecnologia', s: [9, 6, 12, 13] }, { nome: 'Pessoas e jurídico', s: [8, 5] }];
  const ICONE = { gEstrategia: '🔎', gProposito: '🧭', gPlanejamento: '🚀', gMktPlan: '📣', gIdeias: '🎯', gExecPlan: '✅', gFinanceiro: '💰', gMarketing: '📣', gVendas: '🤝', gInsideSales: '📞', gAtend: '💬',
    gProjetos: '📁', gDev: '🛠', gDE: '🗄', gDash: '📊', gRH: '👥', gJuridico: '⚖', gSistema: '⚙' };
  const NOME = { gMarketing: 'Marketing', gVendas: 'Vendas e CRM', gInsideSales: 'Inside Sales e voz', gAtend: 'Atendimento', gProjetos: 'Projetos', gDev: 'Desenvolvimento e QA', gDE: 'Engenharia de dados', gDash: 'Dashboard Studio',
    gRH: 'Pessoas (RH e DP)', gJuridico: 'Jurídico e compliance', gFinanceiro: 'Financeiro' };
  function montar() {
    const filhos = Array.from(nav0.children), blocos = {}; let atual = null; const soltos = [];
    for (const c of filhos) {
      if (c.id === 'menuAcesso') continue;
      if (c.classList.contains('sg-divisor')) { const m = c.textContent.trim().match(/^S(\d+)/); atual = m ? Number(m[1]) : 'x' + Object.keys(blocos).length; blocos[atual] = [c]; c.classList.add('mn-antigo'); continue; }
      if (atual == null) { if (c.classList.contains('sbi')) soltos.push(c); continue; }
      blocos[atual].push(c);
    }
    const frag = document.createDocumentFragment(), el = (tag, cls, html) => { const d = document.createElement(tag); d.className = cls; if (html != null) d.innerHTML = html; return d; };
    // topo: Início e Dashboard, busca e mais usados
    soltos.filter(x => FIXOS.includes(tela(x))).sort((a, b) => FIXOS.indexOf(tela(a)) - FIXOS.indexOf(tela(b))).forEach(x => { x.classList.add('mn-fixo'); if (tela(x) === 's0assuntos') x.classList.add('mn-inicio-oculto'); frag.appendChild(x); });   // v3.734: o Início abre sozinho e tem botão no topo e no rodapé — sai da lista do menu (o elemento fica, escondido, para o controle de acesso)
    const busca = el('div', 'mn-busca', '<input type="search" id="mnBusca" placeholder="Buscar tela…" aria-label="Buscar tela no menu" autocomplete="off"><div id="mnBuscaVazio" class="mn-vazio" style="display:none;">Nenhuma tela com esse nome.</div>'); frag.appendChild(busca);
    frag.appendChild(el('div', 'mn-fav', '')).id = 'mnFav';
    // seções
    for (const sec of SECOES) { const t = el('div', 'mn-secao', E(sec.nome)); t.dataset.sec = sec.nome; frag.appendChild(t); sec.s.forEach(n => (blocos[n] || []).forEach(x => frag.appendChild(x))); delete sec._; sec.s.forEach(n => delete blocos[n]); }
    // seção Sistema: os itens soltos viram um grupo; o que sobrou de bloco desconhecido vem junto; Acesso por último
    const tS = el('div', 'mn-secao', 'Sistema'); tS.dataset.sec = 'Sistema'; frag.appendChild(tS);
    Object.values(blocos).forEach(B => B.forEach(x => frag.appendChild(x)));
    const hd = el('div', 'sg-hd sg-front', '<span class="sg-lbl">Ferramentas e sistema</span><span class="sg-arr" id="arr-gSistema">&#9660;</span>'); hd.dataset.g = 'gSistema'; hd.setAttribute('onclick', "toggleGrupo('gSistema')");
    const bd = el('div', 'sg-body closed', ''); bd.id = 'gSistema'; soltos.filter(x => !FIXOS.includes(tela(x))).forEach(x => bd.appendChild(x)); frag.appendChild(hd); frag.appendChild(bd);
    const ma = document.getElementById('menuAcesso'); if (ma) frag.appendChild(ma);
    nav0.appendChild(frag);
    // cabeçalhos de grupo: ícone e nome limpo
    nav0.querySelectorAll('.sg-hd').forEach(h => { const g = h.dataset.g, l = h.querySelector('.sg-lbl'); if (!l) return; if (NOME[g]) l.textContent = NOME[g]; if (ICONE[g] && !h.querySelector('.mn-ico')) { const i = el('span', 'mn-ico', ICONE[g]); i.setAttribute('aria-hidden', 'true'); h.insertBefore(i, l); } });
    // as 6 etapas do planejamento ficam atrás de um único cabeçalho, para a seção não tomar o menu inteiro
    const PLAN = ['gEstrategia', 'gProposito', 'gPlanejamento', 'gMktPlan', 'gIdeias', 'gExecPlan'], p0 = nav0.querySelector('.sg-hd[data-g="gEstrategia"]');
    if (p0) { const sup = el('div', 'sg-hd mn-super', '<span class="mn-ico" aria-hidden="true">🧭</span><span class="sg-lbl">Planejamento</span><span class="mn-qt">6 etapas</span><span class="sg-arr" id="arr-mnPlan">&#9660;</span>'); sup.id = 'mnPlanHd';
      sup.addEventListener('click', () => { const ab = nav0.classList.toggle('mn-plan-aberto'); sup.querySelector('.sg-arr').classList.toggle('open', ab); }); nav0.insertBefore(sup, p0);
      PLAN.forEach(g => { const h = nav0.querySelector('.sg-hd[data-g="' + g + '"]'), b = document.getElementById(g); if (h) h.classList.add('mn-plan'); if (b) b.classList.add('mn-plan'); }); }
    // subtítulos em caixa normal e dica com o nome completo em cada item
    const ACENTO = { inteligencia: 'inteligência', criacao: 'criação', gestao: 'gestão', 'outras opcoes': 'outras opções' };
    nav0.querySelectorAll('.sg-sub').forEach(x => { let t = x.textContent.trim().toLowerCase(); t = ACENTO[t] || t; t = t.charAt(0).toUpperCase() + t.slice(1); x.textContent = t.replace(/\b(ia|qa|rh|crm|kpis?|seo|dm)\b/g, m => m.toUpperCase()).replace(/ia-first/i, 'IA-first'); });
    nav0.querySelectorAll('.sbi').forEach(x => { if (!x.title) x.title = rotulo(x); });
    // rodapé: versão e chave da IA à vista; as conexões ficam recolhidas
    try { const ft = document.querySelector('.sb .sb-foot'), sf = ft ? Array.from(ft.querySelectorAll(':scope > .sf')) : []; if (sf.length > 3) { const d = document.createElement('details'); d.className = 'mn-conex'; d.innerHTML = '<summary>Conexões e uso da IA</summary>'; ft.insertBefore(d, sf[1]); sf.slice(1).forEach(x => d.appendChild(x)); } } catch (_) {}
    const sub = document.querySelector('.sb .sb-sub'); if (sub) sub.textContent = 'Sistema operacional da Atlantyx';
    document.body.classList.add('mn2');
    busca.querySelector('input').addEventListener('input', e => filtrar(e.target.value));
    busca.querySelector('input').addEventListener('keydown', e => { if (e.key === 'Escape') { e.target.value = ''; filtrar(''); } if (e.key === 'Enter') { const p = Array.from(nav0.querySelectorAll('.sg-body .sbi, .sbi.mn-fixo')).find(x => !x.classList.contains('mn-fora') && visivel(x)); if (p) p.click(); } });
  }

  // ── 3) um grupo aberto por vez (fora da busca) ──
  let buscando = false;
  const tgOriginal = window.toggleGrupo;
  if (typeof tgOriginal === 'function') window.toggleGrupo = function (id) { const b = document.getElementById(id), abrindo = b && b.classList.contains('closed'); const r = tgOriginal.apply(this, arguments);
    if (abrindo && !buscando && !window._mnVarios) nav0.querySelectorAll('.sg-body:not(.closed)').forEach(o => { if (o.id !== id && !o.contains(b) && !b.contains(o)) { o.classList.add('closed'); const a = document.getElementById('arr-' + o.id); if (a) a.classList.remove('open'); } });
    return r; };

  // ── 4) mais usados: no topo do menu e no topo de cada grupo ──
  const itens = () => Array.from(nav0.querySelectorAll('.sg-body .sbi')).filter(x => tela(x) && visivel(x));
  function atalho(orig, cls) { const a = document.createElement('div'); a.className = 'sbm ' + cls; a.setAttribute('role', 'button'); a.tabIndex = 0; a.textContent = rotulo(orig).replace(/^\d+(\.\d+)?[a-z]?\s+/i, ''); a.title = a.textContent;
    const ir = () => { const b = orig.closest('.sg-body'); orig.click(); if (b && b.classList.contains('closed') && !buscando) { /* mantém o grupo fechado: o atalho já levou à tela */ } };
    a.addEventListener('click', ir); a.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ir(); } }); return a; }
  function maisUsados() {
    const L = itens(), porTela = new Map(); L.forEach(x => { const t = tela(x); if (!porTela.has(t)) porTela.set(t, x); });
    let top = Array.from(porTela.keys()).filter(t => (uso[t] || 0) > 0).sort((a, b) => uso[b] - uso[a]).slice(0, 6); const semHist = top.length < 3;
    if (semHist) top = [...top, ...PADRAO.filter(t => porTela.has(t) && !top.includes(t))].slice(0, 6);
    const fav = document.getElementById('mnFav'); if (fav) { fav.innerHTML = top.length ? `<div class="mn-rot">${semHist ? 'Atalhos' : 'Mais usados por você'}</div>` : ''; top.forEach(t => fav.appendChild(atalho(porTela.get(t), 'mn-top'))); }
    // topo de cada grupo: até 3 telas mais abertas daquele grupo (só em grupo com mais de 6 telas e com uso real)
    nav0.querySelectorAll('.mn-grupo-top').forEach(x => x.remove());
    nav0.querySelectorAll('.sg-body').forEach(b => { const meus = Array.from(b.querySelectorAll(':scope > .sbi')).filter(x => tela(x) && visivel(x)); if (meus.length <= 6) return;
      const vistos = new Set(), usados = meus.filter(x => { const t = tela(x); if (vistos.has(t) || (uso[t] || 0) < 2) return false; vistos.add(t); return true; }).sort((a, b) => uso[tela(b)] - uso[tela(a)]).slice(0, 3); if (!usados.length) return;
      const box = document.createElement('div'); box.className = 'mn-grupo-top'; box.innerHTML = '<div class="mn-rot">Mais usados</div>'; usados.forEach(x => box.appendChild(atalho(x, 'mn-g'))); b.insertBefore(box, b.firstChild); });
    const sup = document.getElementById('mnPlanHd'); if (sup) sup.style.display = Array.from(nav0.querySelectorAll('.sg-body.mn-plan')).some(b => b.style.display !== 'none' && Array.from(b.querySelectorAll('.sbi')).some(x => x.style.display !== 'none')) ? '' : 'none';
    // seção sem nenhum grupo visível (perfil restrito) some
    nav0.querySelectorAll('.mn-secao').forEach(s => { let n = s.nextElementSibling, vis = false; while (n && !n.classList.contains('mn-secao')) { if ((n.classList.contains('sbi') || n.classList.contains('sg-body') || n.id === 'menuAcesso') && n.style.display !== 'none' && (n.classList.contains('sbi') || n.querySelector('.sbi'))) { if (n.classList.contains('sbi') || Array.from(n.querySelectorAll('.sbi')).some(x => x.style.display !== 'none')) { vis = true; break; } } n = n.nextElementSibling; } s.style.display = vis ? '' : 'none'; });
  }
  let tAg = null; function agendar() { clearTimeout(tAg); tAg = setTimeout(() => { try { maisUsados(); } catch (_) {} }, 400); }

  // ── 5) busca ──
  const semAcento = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  let abertosAntes = null;
  function filtrar(q) {
    const t = semAcento(q).trim(), fav = document.getElementById('mnFav'), vazio = document.getElementById('mnBuscaVazio');
    if (!t) { buscando = false; nav0.classList.remove('mn-buscando'); nav0.querySelectorAll('.mn-fora').forEach(x => x.classList.remove('mn-fora'));
      if (abertosAntes) { nav0.querySelectorAll('.sg-body').forEach(b => { const ab = abertosAntes.has(b.id); b.classList.toggle('closed', !ab); const a = document.getElementById('arr-' + b.id); if (a) a.classList.toggle('open', ab); }); abertosAntes = null; }
      if (fav) fav.style.display = ''; if (vazio) vazio.style.display = 'none'; return; }
    if (!buscando) abertosAntes = new Set(Array.from(nav0.querySelectorAll('.sg-body:not(.closed)')).map(b => b.id));
    buscando = true; nav0.classList.add('mn-buscando'); if (fav) fav.style.display = 'none'; let n = 0;
    nav0.querySelectorAll('.sbi').forEach(x => { const ok = semAcento(rotulo(x)).includes(t); x.classList.toggle('mn-fora', !ok); if (ok && x.style.display !== 'none') n++; });
    nav0.querySelectorAll('.sg-body').forEach(b => { const tem = Array.from(b.querySelectorAll('.sbi')).some(x => !x.classList.contains('mn-fora') && x.style.display !== 'none'); b.classList.toggle('closed', !tem); b.classList.toggle('mn-fora', !tem);
      const h = nav0.querySelector('.sg-hd[data-g="' + b.id + '"]'); if (h) h.classList.toggle('mn-fora', !tem); const a = document.getElementById('arr-' + b.id); if (a) a.classList.toggle('open', tem); });
    if (vazio) vazio.style.display = n ? 'none' : '';
  }

  // ── início ──
  try { montar(); } catch (e) { console.warn('[menu] não reorganizou:', e.message); return; }
  // começa enxuto: só fica aberto o grupo da tela atual
  try { const at = nav0.querySelector('.sg-body .sbi.active'), dono = at ? at.closest('.sg-body') : null; if (dono && dono.classList.contains('mn-plan')) { nav0.classList.add('mn-plan-aberto'); const a = document.getElementById('arr-mnPlan'); if (a) a.classList.add('open'); } nav0.querySelectorAll('.sg-body').forEach(b => { const ab = !!dono && (b === dono || b.contains(dono)); b.classList.toggle('closed', !ab); const a = document.getElementById('arr-' + b.id); if (a) a.classList.toggle('open', ab); }); } catch (_) {}
  maisUsados();
  // o controle de acesso esconde telas depois do login: refaz os atalhos em seguida
  const acOriginal = window._acessoAplicar; if (typeof acOriginal === 'function') window._acessoAplicar = function () { const r = acOriginal.apply(this, arguments); agendar(); return r; };
  window.MENU2 = { atualizar: maisUsados, filtrar, uso: () => ({ ...uso }), zerar: () => { uso = {}; gravar(); maisUsados(); } };
})();
