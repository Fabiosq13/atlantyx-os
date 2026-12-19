// public/busca-ui.js — v3.778 · BUSCA ÚNICA NA BARRA SUPERIOR (aparece em todas as telas)
// Pedido do fundador (19/12/2026): "campo de busca único em cada tela com seleção do tipo: relatório, dashboard, agentes, tudo".
// Busca única: o campo "Buscar tela…" do menu lateral fica escondido (o código dele continua em menu-ui.js).
// Procura em: objetos do menu (CATALOGO, só o que o perfil pode abrir), cartões de Power BI (PAINELBI) e itens criados pelo ATLAS
// (agentes, relatórios, análises…). Não cria API: lê o que já existe. Computador: campo na barra. Celular: botão 🔍 abre a busca no topo.
(function () {
  if (window.BUSCA) return;
  const topo = document.querySelector('header.topbar'), ref = document.getElementById('tbc'); if (!topo || !ref) return;
  const E = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const semAcento = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const TIPOS = [['', 'Tudo'], ['dashboard', 'Dashboards'], ['relatorio', 'Relatórios'], ['agente', 'Agentes']];
  const ROT = { tela: 'Tela', dashboard: 'Dashboard', relatorio: 'Relatório', agente: 'Agente', analise: 'Análise', bi: 'Power BI', criado: 'Criado no ATLAS' }, ICO = { tela: '🖥', dashboard: '📊', relatorio: '📄', agente: '🤖', analise: '🔎' };
  const S = { tipo: '', q: '', sel: 0, lista: [], atlas: null, atlasEm: 0 };
  try { const t = localStorage.getItem('atx_busca_tipo'); if (TIPOS.some(x => x[0] === t)) S.tipo = t; } catch (_) {}

  const box = document.createElement('div'); box.className = 'bq'; box.setAttribute('role', 'search');
  box.innerHTML = '<button type="button" class="bq-lupa" aria-label="Buscar no sistema" title="Buscar no sistema">🔍</button>'
    + '<div class="bq-campo"><label class="bq-so-leitor" for="bqTipo">Tipo</label><select id="bqTipo" aria-label="Tipo do que procurar">' + TIPOS.map(t => '<option value="' + t[0] + '">' + t[1] + '</option>').join('') + '</select>'
    + '<label class="bq-so-leitor" for="bqQ">Buscar</label><input id="bqQ" type="search" autocomplete="off" placeholder="Buscar dashboard, relatório, agente…" role="combobox" aria-expanded="false" aria-controls="bqRes" aria-autocomplete="list">'
    + '<button type="button" class="bq-fechar" aria-label="Fechar a busca">✕</button></div><div id="bqRes" class="bq-res" role="listbox" hidden></div>';
  ref.insertAdjacentElement('afterend', box);
  const sel = box.querySelector('#bqTipo'), inp = box.querySelector('#bqQ'), res = box.querySelector('#bqRes'); sel.value = S.tipo;

  // ── fontes ──
  function fontes() { const out = [], vistos = new Set();
    try { for (const d of window.CATALOGO.departamentos()) for (const i of d.itens) { if (vistos.has(i.tela)) continue; vistos.add(i.tela); out.push({ k: 'm:' + i.tela, nome: i.nome, tipo: i.tipo, onde: d.nome, extra: i.assunto || '', abrir: () => { const el = document.querySelector('.sb-nav .sbi[onclick*="nav(\'' + i.tela + '\'"]'); window.nav(i.tela, el || null); } }); } } catch (_) {}
    try { for (const c of window.PAINELBI.lista()) out.push({ k: 'b:' + c.id, nome: c.titulo, tipo: 'dashboard', selo: 'bi', onde: c.dep_nome, extra: c.descricao || '', abrir: () => window.PAINELBI.abrir(c.id) }); } catch (_) {}
    for (const i of (S.atlas || [])) out.push({ k: 'a:' + i.id, nome: i.titulo, tipo: ['agente', 'relatorio', 'dashboard', 'analise', 'tela'].includes(i.tipo) ? i.tipo : 'tela', selo: 'criado', onde: i.assunto_nome || i.assunto || '', extra: i.estado === 'publicado' ? 'em produção' : i.estado || '',
      abrir: () => { window.nav('s0assuntos', null); const t0 = Date.now(), t = setInterval(() => { if (window.ASSUNTOS && window.ASSUNTOS.ver) { clearInterval(t); window.ASSUNTOS.ver(i.id); } else if (Date.now() - t0 > 6000) clearInterval(t); }, 150); } });
    return out; }
  async function lerAtlas() { if (S.atlas && Date.now() - S.atlasEm < 120000) return; S.atlasEm = Date.now();
    try { const r = await fetch('/api/s1-intel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'atlas_listar' }) }); const j = await r.json(); if (j && j.success !== false) { S.atlas = (j.itens || []).filter(i => i && i.titulo && i.estado !== 'descartado'); if (!res.hidden) pinta(); } } catch (_) {} }

  // ── busca ──
  function procurar() { const q = semAcento(S.q).trim(), pal = q.split(/\s+/).filter(Boolean); let L = fontes().filter(x => !S.tipo || x.tipo === S.tipo);
    if (pal.length) L = L.map(x => { const n = semAcento(x.nome), t = n + ' ' + semAcento(x.onde + ' ' + x.extra + ' ' + ROT[x.tipo]); if (!pal.every(p => t.includes(p))) return null; return { x, p: (n.startsWith(q) ? 0 : n.includes(q) ? 1 : pal.every(p => n.includes(p)) ? 2 : 3) }; }).filter(Boolean).sort((a, b) => a.p - b.p || a.x.nome.localeCompare(b.x.nome, 'pt')).map(o => o.x);
    else L = L.sort((a, b) => a.nome.localeCompare(b.nome, 'pt'));
    S.total = L.length; S.lista = L.slice(0, 40); if (S.sel >= S.lista.length) S.sel = 0; }
  function pinta() { procurar(); const tn = (TIPOS.find(t => t[0] === S.tipo) || TIPOS[0])[1].toLowerCase();
    res.innerHTML = (S.lista.length ? S.lista.map((x, i) => '<button type="button" class="bq-it' + (i === S.sel ? ' on' : '') + '" role="option" id="bqo' + i + '" aria-selected="' + (i === S.sel) + '" data-i="' + i + '"><span class="bq-ic" aria-hidden="true">' + (ICO[x.tipo] || '•') + '</span><span class="bq-tx"><b>' + E(x.nome) + '</b><small>' + E(ROT[x.tipo]) + (x.selo ? ' · ' + E(ROT[x.selo]) : '') + (x.onde ? ' · ' + E(x.onde) : '') + (x.extra && x.extra !== x.onde ? ' · ' + E(x.extra) : '') + '</small></span></button>').join('')
      : '<div class="bq-vazio">Nada encontrado' + (S.q ? ' para "' + E(S.q) + '"' : '') + (S.tipo ? ' em ' + E(tn) + '. Tente em "Tudo".' : '.') + '</div>')
      + (S.total > S.lista.length ? '<div class="bq-mais">Mostrando 40 de ' + S.total + '. Digite mais para afinar.</div>' : '');
    inp.setAttribute('aria-activedescendant', S.lista.length ? 'bqo' + S.sel : ''); const on = res.querySelector('.bq-it.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' }); }
  function abrirLista() { res.hidden = false; inp.setAttribute('aria-expanded', 'true'); lerAtlas(); pinta(); }
  function fechar(tudo) { res.hidden = true; inp.setAttribute('aria-expanded', 'false'); if (tudo) { box.classList.remove('bq-aberta'); document.body.classList.remove('bq-trava'); } }
  function escolher(i) { const x = S.lista[i]; if (!x) return; fechar(true); inp.value = ''; S.q = ''; inp.blur(); try { x.abrir(); } catch (e) { console.warn('[busca]', e.message); } try { window.scrollTo(0, 0); } catch (_) {} }

  inp.addEventListener('focus', abrirLista);
  inp.addEventListener('input', () => { S.q = inp.value; S.sel = 0; abrirLista(); });
  inp.addEventListener('keydown', e => { if (e.key === 'ArrowDown') { e.preventDefault(); if (res.hidden) return abrirLista(); S.sel = Math.min(S.lista.length - 1, S.sel + 1); pinta(); } else if (e.key === 'ArrowUp') { e.preventDefault(); S.sel = Math.max(0, S.sel - 1); pinta(); } else if (e.key === 'Enter') { e.preventDefault(); escolher(S.sel); } else if (e.key === 'Escape') { if (inp.value) { inp.value = ''; S.q = ''; pinta(); } else { fechar(true); inp.blur(); } } });
  sel.addEventListener('change', () => { S.tipo = sel.value; S.sel = 0; try { localStorage.setItem('atx_busca_tipo', S.tipo); } catch (_) {} abrirLista(); inp.focus(); });
  res.addEventListener('mousedown', e => e.preventDefault());   // o clique no resultado não tira o foco do campo antes de abrir
  res.addEventListener('click', e => { const b = e.target.closest('.bq-it'); if (b) escolher(Number(b.dataset.i)); });
  box.querySelector('.bq-lupa').addEventListener('click', () => { box.classList.add('bq-aberta'); document.body.classList.add('bq-trava'); inp.focus(); });
  box.querySelector('.bq-fechar').addEventListener('click', () => { fechar(true); });
  document.addEventListener('mousedown', e => { if (!box.contains(e.target)) fechar(window.matchMedia('(max-width:900px)').matches ? false : true); });
  document.addEventListener('keydown', e => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') && !(document.activeElement || {}).isContentEditable) { e.preventDefault(); if (window.matchMedia('(max-width:900px)').matches) box.querySelector('.bq-lupa').click(); else inp.focus(); } });

  const st = document.createElement('style'); st.textContent = `
body.mn2 .sb-nav .mn-busca{display:none!important}
.bq{position:relative;flex:1 1 260px;max-width:460px;min-width:0;margin:0 8px}.bq-so-leitor{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.bq-campo{display:flex;align-items:center;border:1px solid #CFE0E4;border-radius:30px;background:#fff;overflow:hidden;height:36px}.bq-campo:focus-within{border-color:#056f84;box-shadow:0 0 0 3px rgba(5,111,132,.15)}
.bq select{font:inherit;font-size:12px;font-weight:700;border:0;border-right:1px solid #DCE8EB;background:#F1F7F8;color:#0B1B21;padding:0 8px 0 12px;height:100%;cursor:pointer;max-width:128px}
.bq input{font:inherit;font-size:13px;border:0;outline:0;background:transparent;color:#0B1B21;padding:0 12px;flex:1;min-width:0;height:100%}.bq select:focus-visible{outline:2px solid #056f84;outline-offset:-2px}
.bq-lupa,.bq-fechar{display:none;font:inherit;font-size:15px;border:1px solid #DCE8EB;background:#fff;color:#0B1B21;border-radius:50%;width:36px;height:36px;cursor:pointer;flex-shrink:0}
.bq-res{position:absolute;top:42px;left:0;right:0;z-index:300;background:#fff;color:#0B1B21;border:1px solid #CFE0E4;border-radius:14px;box-shadow:0 18px 40px rgba(0,50,60,.18);max-height:min(70vh,520px);overflow:auto;padding:6px}
.bq-it{display:flex;gap:10px;align-items:flex-start;width:100%;text-align:left;font:inherit;border:0;background:none;color:inherit;padding:8px 10px;border-radius:10px;cursor:pointer}.bq-it.on,.bq-it:hover{background:#EEF8FA}
.bq-ic{font-size:16px;width:22px;text-align:center;line-height:1.3}.bq-tx{display:flex;flex-direction:column;min-width:0}.bq-tx b{font-size:13px;font-weight:700;overflow-wrap:anywhere}.bq-tx small{font-size:11px;color:#5E7480}
.bq-vazio,.bq-mais{padding:12px;font-size:12px;color:#5E7480;text-align:center}
@media (max-width:900px){.bq{flex:0 0 auto;margin:0 2px}.bq-lupa{display:inline-block}.bq:not(.bq-aberta) .bq-campo,.bq:not(.bq-aberta) .bq-res{display:none}
.bq.bq-aberta{position:fixed;inset:0;z-index:99980;max-width:none;margin:0;background:rgba(4,12,18,.55);padding:10px;display:flex;flex-direction:column;gap:8px}.bq.bq-aberta .bq-lupa{display:none}.bq.bq-aberta .bq-campo{height:46px;flex-shrink:0}.bq.bq-aberta .bq-fechar{display:inline-block;border:0;border-radius:0;height:100%;width:46px}
.bq.bq-aberta .bq-res{position:static;max-height:none;flex:1;min-height:0}.bq.bq-aberta .bq-res[hidden]{display:none}.bq.bq-aberta input{font-size:16px}body.bq-trava{overflow:hidden}}`;
  document.head.appendChild(st);
  window.BUSCA = { abrir: () => { if (window.matchMedia('(max-width:900px)').matches) box.querySelector('.bq-lupa').click(); else inp.focus(); }, procurar: (q, tipo) => { S.q = q || ''; S.tipo = tipo || ''; procurar(); return S.lista.map(x => ({ nome: x.nome, tipo: x.tipo, onde: x.onde })); } };
})();
