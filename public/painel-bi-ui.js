// public/painel-bi-ui.js — v3.775 · RELATÓRIOS POWER BI POR DEPARTAMENTO
// Pedido do fundador (19/12/2026): cadastrar cartões ligados a links externos de relatórios do Power BI, abertos dentro do sistema, por departamento.
// Onde aparecem: página Departamentos (no departamento do cartão) e tela de Diretoria (os cadastrados em "Diretoria").
// Dados: /api/placar (bi_listar · bi_salvar · bi_excluir) · regra em lib/painel-bi.js. Todos veem; só o administrador cadastra.
(function () {
  if (window.PAINELBI) return;
  const E = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const S = { cartoes: [], pode: false, lido: false, erro: null, atual: null };
  async function api(action, params) { const r = await fetch('/api/placar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, params: params || {} }) }); const j = await r.json().catch(() => ({})); if (!r.ok || j.success === false) throw new Error(j.error || ('Erro ' + r.status)); return j; }
  const aviso = (m, t) => { try { window.toast(m, t || 'success'); } catch (_) {} };
  const redesenhar = () => { try { window.CATALOGO && CATALOGO.redesenhar && CATALOGO.redesenhar(); } catch (_) {} try { window.DIRETORIA && DIRETORIA.redesenhar && DIRETORIA.redesenhar(); } catch (_) {} };
  async function carregar() { try { const j = await api('bi_listar'); S.cartoes = j.cartoes || []; S.pode = !!j.pode_editar; S.erro = null; } catch (e) { S.erro = e.message; } S.lido = true; redesenhar(); }
  const deps = () => { let D = []; try { D = CATALOGO.departamentos().map(d => ({ id: d.id, nome: d.nome })); } catch (_) {} if (!D.some(d => d.id === 'gDiretoria')) D.unshift({ id: 'gDiretoria', nome: 'Diretoria' }); return D; };

  // ── seção de cartões de um departamento ('todos' = todos) ──
  function cartao(c, comDep) { return '<div class="bi-card"><button type="button" class="bi-abre" data-bi-abrir="' + E(c.id) + '" title="' + (c.modo === 'embutido' ? 'Abrir dentro do sistema' : 'Abre o Power BI em nova aba') + '"><span class="bi-ic" aria-hidden="true">📊</span><span class="bi-tx"><b>' + E(c.titulo) + '</b><small>' + E(c.descricao || 'Relatório do Power BI') + '</small><em>Power BI' + (comDep ? ' · ' + E(c.dep_nome) : '') + (c.modo === 'embutido' ? '' : ' · abre em nova aba') + '</em></span></button>'
    + (S.pode ? '<button type="button" class="bi-ed" data-bi-editar="' + E(c.id) + '" aria-label="Editar ' + E(c.titulo) + '" title="Editar ou excluir">✎</button>' : '') + '</div>'; }
  function secao(dep, tipo, q) { if (tipo && tipo !== 'dashboard') return ''; const d = dep || 'todos', L = S.cartoes.filter(c => (d === 'todos' || c.dep === d) && (!q || (c.titulo + ' ' + c.descricao + ' ' + c.dep_nome).toLowerCase().includes(q)));
    if (!L.length && !S.pode) return '';
    return '<section class="bi-sec"><div class="bi-h"><h3>Relatórios do Power BI <span>' + L.length + '</span></h3>' + (S.pode ? '<button type="button" class="bi-novo" data-bi-novo="' + E(d === 'todos' ? '' : d) + '">+ Cadastrar relatório do Power BI</button>' : '') + '</div>'
      + (S.erro ? '<div class="bi-erro">Não consegui ler os cartões: ' + E(S.erro) + '</div>' : L.length ? '<div class="bi-grade">' + L.map(c => cartao(c, d === 'todos')).join('') + '</div>' : '<div class="bi-vazio">Nenhum relatório do Power BI cadastrado' + (d === 'todos' ? '' : ' neste departamento') + '. Use o botão acima para cadastrar o primeiro.</div>') + '</section>'; }

  // ── visualizador: o relatório abre dentro do sistema ──
  function pagina() { let pg = document.getElementById('page-s0bi'); if (pg) return pg; const ref = document.getElementById('page-s0assuntos') || document.querySelector('.page'); if (!ref) return null;
    pg = document.createElement('div'); pg.className = 'page'; pg.id = 'page-s0bi'; pg.innerHTML = '<div id="biApp" class="bi-ver"></div>'; ref.parentNode.appendChild(pg); return pg; }
  function abrir(id) { const c = S.cartoes.find(x => x.id === id); if (!c) return;
    if (c.modo !== 'embutido') { window.open(c.url, '_blank', 'noopener'); aviso('Este link só abre no próprio Power BI: abri em nova aba.', 'info'); return; }
    if (!pagina()) return; S.atual = c; try { window.nav('s0bi', null); } catch (_) {}
    const tb = document.getElementById('tbc'); if (tb) tb.textContent = '/ ' + c.dep_nome + ' · Power BI';
    const b = document.getElementById('biApp'); b.innerHTML = '<div class="bi-topo"><div><h2>' + E(c.titulo) + '</h2><div class="bi-sub">' + E(c.dep_nome) + (c.descricao ? ' · ' + E(c.descricao) : '') + '</div></div><div class="bi-bts"><button type="button" data-bi-voltar="1">‹ Voltar</button><a href="' + E(c.url) + '" target="_blank" rel="noopener">Abrir em nova aba</a></div></div>'
      + '<iframe class="bi-frame" title="' + E(c.titulo) + '" src="' + E(c.url) + '" allowfullscreen referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-popups-to-escape-sandbox"></iframe>'
      + '<div class="bi-sub" style="margin-top:8px">Se o relatório pedir login ou ficar em branco, use "Abrir em nova aba".</div>';
    try { window.scrollTo(0, 0); } catch (_) {} }
  function voltar() { const b = document.getElementById('biApp'); if (b) b.innerHTML = ''; const c = S.atual; S.atual = null; try { if (c && c.dep === 'gDiretoria' && window.DIRETORIA) return DIRETORIA.abrir(); if (window.CATALOGO) return CATALOGO.abrir(c ? c.dep : 'todos', ''); } catch (_) {} }

  // ── cadastro (só administrador) ──
  function fechar() { const m = document.getElementById('biModal'); if (m) m.remove(); }
  function form(c, depIni) { fechar(); const D = deps(), m = document.createElement('div'); m.id = 'biModal'; m.className = 'bi-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Relatório do Power BI');
    m.innerHTML = '<form class="bi-form"><h3>' + (c ? 'Editar relatório do Power BI' : 'Cadastrar relatório do Power BI') + '</h3>'
      + '<label>Nome do relatório<input name="titulo" maxlength="80" required value="' + E(c ? c.titulo : '') + '" placeholder="Ex.: Vendas do mês"></label>'
      + '<label>Departamento<select name="dep" required>' + D.map(d => '<option value="' + E(d.id) + '"' + ((c ? c.dep : depIni) === d.id ? ' selected' : '') + '>' + E(d.nome) + '</option>').join('') + '</select></label>'
      + '<label>Link do Power BI<input name="url" type="url" required value="' + E(c ? c.url : '') + '" placeholder="https://app.powerbi.com/view?r=..."></label>'
      + '<div class="bi-dica">Para abrir dentro do sistema, use o link de incorporação: no Power BI, Arquivo → Inserir relatório → "Site ou portal" (pede login do Power BI) ou "Publicar na Web" (qualquer pessoa com o link vê os dados — não use para dados confidenciais). O link comum da barra de endereços também é aceito, mas abre em nova aba.</div>'
      + '<label>Descrição (opcional)<input name="descricao" maxlength="160" value="' + E(c ? c.descricao : '') + '" placeholder="O que este relatório mostra"></label>'
      + '<div class="bi-msg" role="alert"></div><div class="bi-fb">' + (c ? '<button type="button" class="bi-del" data-bi-excluir="' + E(c.id) + '">Excluir</button>' : '') + '<span></span><button type="button" data-bi-fechar="1">Cancelar</button><button type="submit" class="bi-ok">Salvar</button></div></form>';
    document.body.appendChild(m); const f = m.querySelector('form'); f.titulo.focus();
    m.addEventListener('click', e => { if (e.target === m) fechar(); }); m.addEventListener('keydown', e => { if (e.key === 'Escape') fechar(); });
    f.addEventListener('input', () => { f.querySelector('.bi-msg').textContent = ''; });
    f.addEventListener('submit', async e => { e.preventDefault(); const msg = f.querySelector('.bi-msg'), ok = f.querySelector('.bi-ok'); ok.disabled = true; msg.textContent = '';
      try { const d = D.find(x => x.id === f.dep.value) || {}; const j = await api('bi_salvar', { id: c ? c.id : '', titulo: f.titulo.value, dep: f.dep.value, dep_nome: d.nome || '', url: f.url.value, descricao: f.descricao.value });
        S.cartoes = j.cartoes || S.cartoes; fechar(); redesenhar(); aviso(j.cartao && j.cartao.modo === 'embutido' ? 'Relatório salvo: abre dentro do sistema.' : 'Relatório salvo. Este link abre em nova aba.'); }
      catch (er) { msg.textContent = er.message; ok.disabled = false; } }); }
  async function excluir(id) { const c = S.cartoes.find(x => x.id === id); if (!c || !confirm('Excluir o cartão "' + c.titulo + '"? O relatório no Power BI não é afetado.')) return;
    try { S.cartoes = (await api('bi_excluir', { id })).cartoes || []; fechar(); redesenhar(); aviso('Cartão excluído.'); } catch (e) { aviso(e.message, 'error'); } }

  document.addEventListener('click', e => { const t = e.target.closest('[data-bi-abrir],[data-bi-editar],[data-bi-novo],[data-bi-voltar],[data-bi-fechar],[data-bi-excluir]'); if (!t) return; const d = t.dataset;
    if (d.biAbrir) return abrir(d.biAbrir); if (d.biEditar) return form(S.cartoes.find(x => x.id === d.biEditar)); if ('biNovo' in d) return form(null, d.biNovo); if (d.biVoltar) return voltar(); if (d.biFechar) return fechar(); if (d.biExcluir) return excluir(d.biExcluir); });

  const st = document.createElement('style'); st.textContent = `
.bi-sec,.bi-ver{--b-ink:var(--c-ink,var(--d-ink,var(--t1,#e6edf2)));--b-mut:var(--c-mut,var(--d-mut,var(--t2,#b8c4cc)));--b-line:var(--c-line,var(--d-line,var(--bd,#2a3a44)));--b-card:var(--c-card,var(--d-card,var(--bg2,#101a22)));--b-pet:var(--cy,#00c4cc);color:var(--b-ink)}
.bi-sec{margin:18px 0 20px}.bi-h{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}.bi-h h3{font-size:13px;font-weight:700;margin:0;display:flex;gap:8px;align-items:center}.bi-h h3 span{font-size:10.5px;font-weight:600;color:var(--b-mut);border:1px solid var(--b-line);border-radius:20px;padding:1px 8px}
.bi-novo,.bi-bts button,.bi-bts a{font:inherit;font-size:11.5px;padding:6px 12px;border-radius:8px;border:1px solid var(--b-pet);background:transparent;color:var(--b-pet);cursor:pointer;text-decoration:none}
.bi-grade{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}.bi-card{position:relative;display:flex;border:1px solid var(--b-line);border-left:4px solid #f2c811;border-radius:12px;background:var(--b-card);min-width:0}
.bi-abre{flex:1;display:flex;gap:10px;align-items:flex-start;text-align:left;font:inherit;padding:11px 12px;background:none;border:0;color:inherit;cursor:pointer;min-width:0;border-radius:12px}.bi-ic{font-size:19px;line-height:1.1}.bi-tx{display:flex;flex-direction:column;gap:2px;min-width:0}.bi-tx b{font-size:13px;font-weight:700;overflow-wrap:anywhere}.bi-tx small{font-size:11px;color:var(--b-mut)}.bi-tx em{font-style:normal;font-size:10.5px;color:var(--b-mut);opacity:.85}
.bi-ed{font:inherit;font-size:13px;background:none;border:0;border-left:1px solid var(--b-line);color:var(--b-mut);padding:0 11px;cursor:pointer;border-radius:0 12px 12px 0}
.bi-abre:hover,.bi-abre:focus-visible,.bi-ed:focus-visible,.bi-novo:focus-visible{outline:2px solid var(--b-pet);outline-offset:1px}
.bi-vazio{padding:14px;border:1px dashed var(--b-line);border-radius:10px;font-size:12px;color:var(--b-mut);text-align:center}.bi-erro{font-size:12px;color:#ef4444}
.bi-ver{padding:6px 2px 20px}.bi-topo{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:10px}.bi-topo h2{font-size:19px;font-weight:800;margin:0}.bi-sub{font-size:11.5px;color:var(--b-mut);margin-top:3px}.bi-bts{display:flex;gap:6px}
.bi-frame{display:block;width:100%;height:calc(100vh - 190px);min-height:420px;border:1px solid var(--b-line);border-radius:12px;background:#fff}
.bi-modal{position:fixed;inset:0;z-index:99990;background:rgba(4,12,18,.6);display:flex;align-items:center;justify-content:center;padding:16px}
.bi-form{width:min(520px,100%);max-height:92vh;overflow:auto;background:#fff;color:#0b1f28;border-radius:16px;padding:20px;display:flex;flex-direction:column;gap:11px;font-size:13px}.bi-form h3{margin:0 0 2px;font-size:16px}
.bi-form label{display:flex;flex-direction:column;gap:4px;font-weight:600;font-size:12px}.bi-form input,.bi-form select{font:inherit;font-size:13px;padding:9px 10px;border:1px solid #c6d4da;border-radius:8px;background:#fff;color:#0b1f28}
.bi-dica{font-size:11.5px;line-height:1.45;color:#48606b;background:#f1f7f9;border-radius:8px;padding:9px 11px}.bi-msg{font-size:12px;color:#b42318;min-height:1em}
.bi-fb{display:flex;gap:8px;align-items:center}.bi-fb span{flex:1}.bi-fb button{font:inherit;font-size:12.5px;padding:8px 14px;border-radius:8px;border:1px solid #c6d4da;background:#fff;color:#0b1f28;cursor:pointer}.bi-fb .bi-ok{background:#056f84;border-color:#056f84;color:#fff;font-weight:700}.bi-fb .bi-del{color:#b42318;border-color:#e6b5ae}`;
  document.head.appendChild(st);

  window.PAINELBI = { podeEditar: () => !!S.pode, secao, abrir, carregar, cadastrar: dep => form(null, dep || ''), lista: () => S.cartoes.slice() };
  // lê depois do login (o controle de acesso roda quando a sessão é conhecida) e também na carga, para o modo sem login
  const ac = window._acessoAplicar; if (typeof ac === 'function') window._acessoAplicar = function () { const r = ac.apply(this, arguments); setTimeout(carregar, 120); return r; };
  setTimeout(() => { if (!S.lido) carregar(); }, 1500);
})();
