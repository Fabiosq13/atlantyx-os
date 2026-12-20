// public/email-ui.js — v3.783: Diretoria › Busca de e-mails e Agente de e-mails.
// Busca: uma palavra ou frase, procurada no assunto e no corpo; lista os e-mails e abre com um clique.
// Agente: guarda palavras-chave e procura sozinho 4 vezes ao dia (8h, 12h, 16h e 20h), na mesma lógica.
// Só leitura (não marca como lido, não move, não responde). API: /api/rfp-monitor (ações email_*), só administrador.
(function () {
  'use strict';
  const nav0 = document.querySelector('.sb-nav'); if (!nav0 || window.EMAILS) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const base = c => ((c.normalize('NFD')[0] || c).toLowerCase()[0] || c);
  const plano = s => Array.from(String(s ?? ''), base).join('');
  // destaca o termo no texto, sem diferenciar acento nem maiúscula
  function marca(texto, termos) {
    const t = String(texto ?? ''); const ch = Array.from(t); const n = ch.map(base).join(''); const ks = (termos || []).map(plano).filter(k => k.length >= 2); if (!ks.length) return esc(t);
    const corte = []; for (const k of ks) { let i = 0; while ((i = n.indexOf(k, i)) >= 0) { corte.push([i, i + k.length]); i += k.length; } }
    if (!corte.length) return esc(t); corte.sort((a, b) => a[0] - b[0]); let out = '', p = 0;
    for (const [a, b] of corte) { if (a < p) continue; out += esc(ch.slice(p, a).join('')) + '<mark>' + esc(ch.slice(a, b).join('')) + '</mark>'; p = b; }
    return out + esc(ch.slice(p).join(''));
  }
  const dh = iso => { if (!iso) return '—'; const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); };
  const kb = n => (n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : n > 0 ? Math.max(1, Math.round(n / 1024)) + ' KB' : '');
  async function api(acao, dados) { const r = await fetch('/api/rfp-monitor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao, ...(dados || {}) }) });
    const j = await r.json().catch(() => ({})); if (!r.ok || j.success === false) throw new Error(j.error || ('Erro ' + r.status)); return j; }

  const B = { termo: '', dias: 90, caixa: 'todas', lista: null, caixas: null, buscando: false, erro: '', aberto: null, abrindo: '', erroAbrir: '' };
  const A = { D: null, erro: '', carregando: false, rodando: false, salvando: false, filtro: '', aberto: null, abrindo: '', erroAbrir: '', aviso: '' };

  // ── menu: dois itens no grupo Diretoria, depois da Tela principal ──
  function menu() {
    const g = document.getElementById('gDiretoria'); if (!g || g.querySelector('.sbi[onclick*="s0emails"]')) return;
    const novo = (id, rot) => { const d = document.createElement('div'); d.className = 'sbi'; d.setAttribute('onclick', "nav('" + id + "',this)"); d.textContent = rot; d.title = rot; return d; };
    const ref = g.querySelector('.sbi[onclick*="s0diretoria"]'); const a = novo('s0emails', '🔎 Busca de e-mails'), b = novo('s0emailag', '📧 Agente de e-mails');
    if (ref && ref.nextSibling) { g.insertBefore(a, ref.nextSibling); g.insertBefore(b, a.nextSibling); } else { g.appendChild(a); g.appendChild(b); }
  }
  function pagina(id, app) { let pg = document.getElementById('page-' + id); if (pg) return pg; const ref = document.getElementById('page-s0assuntos') || document.querySelector('.page'); if (!ref) return null;
    pg = document.createElement('div'); pg.className = 'page'; pg.id = 'page-' + id; pg.innerHTML = '<div id="' + app + '" class="dr em"></div>'; ref.parentNode.appendChild(pg); return pg; }

  // ── peças comuns ──
  const avisoCaixas = cs => (cs || []).filter(c => c.ok === false || c.pronta === false).map(c => `<div class="dr-aviso dr-al" role="status"><b>${esc(c.nome || c.id)}</b>: ${esc(c.erro || c.falta || 'não foi possível ler esta caixa.')}</div>`).join('');
  function linha(it, termos, sel, extra) {
    return `<button type="button" class="em-li${sel ? ' em-sel' : ''}${it.visto === false ? ' em-novo' : ''}" data-em-abrir="${esc(it.chave)}" aria-pressed="${sel ? 'true' : 'false'}">
      <span class="em-l1"><b>${marca(it.assunto, termos)}</b><time>${esc(dh(it.data))}</time></span>
      <span class="em-l2">${esc(it.de || '(sem remetente)')}</span>
      <span class="em-l3">${it.visto === false ? '<i class="em-tag em-tn">novo</i>' : ''}<i class="em-tag">${esc(it.caixa === 'gmail' ? 'Gmail' : 'contato@')} · ${esc(it.pasta_rotulo || it.pasta || '')}</i><i class="em-tag">achado no ${it.onde === 'assunto' ? 'assunto' : 'corpo'}</i>${extra || ''}</span></button>`;
  }
  function leitor(S, termos, voltar) {
    if (S.abrindo) return `<div class="em-le"><div class="dr-vazio" role="status">Abrindo o e-mail…</div></div>`;
    if (S.erroAbrir) return `<div class="em-le"><div class="dr-erro" role="alert">${esc(S.erroAbrir)}</div></div>`;
    const e = S.aberto; if (!e) return `<div class="em-le em-le-vazio"><div class="dr-vazio">Clique em um e-mail da lista para ler aqui.</div></div>`;
    return `<article class="em-le" aria-label="E-mail aberto">
      <button type="button" class="dr-bt em-voltar" data-em-voltar="${voltar}">← Voltar à lista</button>
      <h3 class="em-as">${marca(e.assunto, termos)}</h3>
      <dl class="em-cab"><dt>De</dt><dd>${esc(e.de || '—')}</dd><dt>Para</dt><dd>${esc((e.para || []).join('; ') || '—')}</dd>${(e.cc || []).length ? `<dt>Cópia</dt><dd>${esc(e.cc.join('; '))}</dd>` : ''}<dt>Data</dt><dd>${esc(dh(e.data))}</dd><dt>Caixa</dt><dd>${esc(e.caixa_nome || e.caixa)}</dd></dl>
      ${(e.anexos || []).length ? `<div class="em-anx"><b>Anexos (${e.anexos.length})</b> ${e.anexos.map(a => `<i class="em-tag">📎 ${esc(a.nome)}${a.tamanho ? ' · ' + kb(a.tamanho) : ''}</i>`).join('')}<small>Os anexos aparecem só pelo nome; para baixar, abra o e-mail na caixa.</small></div>` : ''}
      <div class="em-txt">${marca(e.texto, termos)}</div>
      ${e.cortado ? '<div class="dr-nota">E-mail muito longo: o texto foi cortado aqui.</div>' : ''}</article>`;
  }
  async function abrir(S, lista, chave, redesenha) {
    const it = (lista || []).find(x => x.chave === chave); if (!it) return;
    S.abrindo = chave; S.aberto = null; S.erroAbrir = ''; redesenha();
    try { const r = await api('email_abrir', { caixa: it.caixa, pasta: it.pasta, uid: it.uid }); if (S.abrindo !== chave) return; S.aberto = { ...r.email, chave }; }
    catch (e) { if (S.abrindo !== chave) return; S.erroAbrir = e.message; }
    S.abrindo = ''; redesenha();
    try { const le = document.querySelector('.page.active .em-le, #' + (S === B ? 'emApp' : 'eaApp') + ' .em-le'); if (le && window.matchMedia('(max-width:900px)').matches) le.scrollIntoView({ block: 'start' }); } catch (_) {}
  }

  // ── tela 1: busca ──
  function telaBusca() {
    const box = document.getElementById('emApp'); if (!box) return;
    const foco = document.activeElement && document.activeElement.id === 'emTermo'; const pos = foco ? document.activeElement.selectionStart : null;
    const l = B.lista; const lendo = !!(B.aberto || B.abrindo || B.erroAbrir);
    box.innerHTML = `<div class="dr-topo"><div><h2 class="dr-tit">Busca de e-mails</h2><div class="dr-sub">Procura a palavra ou a frase no assunto e no corpo dos e-mails da empresa. Só leitura.</div></div>
        <div class="dr-bts"><button type="button" class="dr-bt" data-em-ir="s0emailag">📧 Agente de e-mails</button></div></div>
      <form class="em-form" data-em-form="1" role="search">
        <label class="em-campo em-cresce"><span>Palavra ou frase</span><input id="emTermo" type="search" value="${esc(B.termo)}" placeholder="Ex.: proposta, nota fiscal, nome do cliente" maxlength="120" autocomplete="off" enterkeyhint="search"></label>
        <label class="em-campo"><span>Período</span><select id="emDias">${[[7, 'Últimos 7 dias'], [30, 'Últimos 30 dias'], [90, 'Últimos 3 meses'], [180, 'Últimos 6 meses'], [365, 'Último ano'], [730, 'Últimos 2 anos']].map(o => `<option value="${o[0]}"${B.dias === o[0] ? ' selected' : ''}>${o[1]}</option>`).join('')}</select></label>
        <label class="em-campo"><span>Caixa</span><select id="emCaixa">${[['todas', 'Todas as caixas'], ['contato', 'contato@'], ['gmail', 'Gmail']].map(o => `<option value="${o[0]}"${B.caixa === o[0] ? ' selected' : ''}>${o[1]}</option>`).join('')}</select></label>
        <button type="submit" class="em-buscar"${B.buscando ? ' disabled' : ''}>${B.buscando ? 'Buscando…' : 'Buscar'}</button></form>
      ${B.erro ? `<div class="dr-erro" role="alert">${esc(B.erro)}</div>` : ''}${avisoCaixas(B.caixas)}
      ${B.buscando ? '<div class="dr-vazio" role="status">Procurando nas caixas… a busca no corpo dos e-mails pode levar até um minuto.</div>'
        : l === null ? '<div class="dr-vazio">Digite uma palavra ou frase e toque em Buscar.</div>'
        : !l.length ? `<div class="dr-vazio">Nenhum e-mail com “${esc(B.feito || '')}” neste período. Tente outra palavra ou aumente o período.</div>`
        : `<div class="em-cont" role="status">${l.length} e-mail(s) com “${esc(B.feito || '')}”${l.length >= (B.limite || 60) ? ' · mostrando os ' + l.length + ' mais recentes' : ''}</div>
           <div class="em-dois${lendo ? ' em-lendo' : ''}"><div class="em-lista">${l.map(it => linha(it, [B.feito], B.aberto && B.aberto.chave === it.chave || B.abrindo === it.chave)).join('')}</div>${leitor(B, [B.feito], 'b')}</div>`}`;
    if (foco) { const i = document.getElementById('emTermo'); if (i) { i.focus(); try { i.setSelectionRange(pos, pos); } catch (_) {} } }
  }
  async function buscar() {
    const i = document.getElementById('emTermo'), d = document.getElementById('emDias'), c = document.getElementById('emCaixa');
    B.termo = i ? i.value.trim() : B.termo; B.dias = d ? +d.value : B.dias; B.caixa = c ? c.value : B.caixa; B.erro = '';
    if (B.termo.length < 2) { B.erro = 'Digite pelo menos 2 letras para buscar.'; return telaBusca(); }
    B.buscando = true; B.aberto = null; B.abrindo = ''; B.erroAbrir = ''; telaBusca();
    try { const r = await api('email_buscar', { termo: B.termo, dias: B.dias, caixa: B.caixa }); B.lista = r.lista || []; B.caixas = r.caixas || []; B.feito = r.termo; B.limite = r.limite; }
    catch (e) { B.erro = e.message; B.lista = null; B.caixas = null; }
    B.buscando = false; telaBusca();
  }

  // ── tela 2: agente ──
  function telaAgente() {
    const box = document.getElementById('eaApp'); if (!box) return;
    if (A.erro && !A.D) { box.innerHTML = `<div class="dr-topo"><div><h2 class="dr-tit">Agente de e-mails</h2></div></div><div class="dr-erro" role="alert">${esc(A.erro)} <button type="button" data-em-ag="recarregar">Tentar de novo</button></div>`; return; }
    if (!A.D) { box.innerHTML = '<div class="dr-vazio" role="status">Carregando o agente…</div>'; return; }
    const D = A.D, cfg = D.cfg, u = D.ultima, R = D.resumo || { total: 0, nao_vistos: 0, por_palavra: [] };
    const lista = (D.achados || []).filter(a => !A.filtro || (a.palavras || []).some(p => plano(p) === plano(A.filtro)));
    const lendo = !!(A.aberto || A.abrindo || A.erroAbrir);
    box.innerHTML = `<div class="dr-topo"><div><h2 class="dr-tit">Agente de e-mails</h2><div class="dr-sub">Procura as palavras-chave no assunto e no corpo dos e-mails, sozinho, 4 vezes ao dia: ${esc((D.horarios || []).join(', '))} (horário de Brasília).</div></div>
        <div class="dr-bts"><button type="button" class="dr-bt" data-em-ir="s0emails">🔎 Busca de e-mails</button><button type="button" class="dr-bt" data-em-ag="rodar"${A.rodando || !cfg.palavras.length ? ' disabled' : ''}>${A.rodando ? 'Procurando…' : '▶ Procurar agora'}</button></div></div>
      ${A.erro ? `<div class="dr-erro" role="alert">${esc(A.erro)}</div>` : ''}${A.aviso ? `<div class="dr-aviso" role="status">${esc(A.aviso)}</div>` : ''}
      <div class="dr-cont"><div class="dr-c" style="border-left-color:${cfg.ligado ? '#16a34a' : '#64748b'}"><b>${cfg.ligado ? 'Ligado' : 'Desligado'}</b><span><button type="button" class="dr-lk" data-em-ag="${cfg.ligado ? 'desligar' : 'ligar'}"${A.salvando ? ' disabled' : ''}>${cfg.ligado ? 'Desligar o agente' : 'Ligar o agente'}</button></span></div>
        <div class="dr-c" style="border-left-color:#d97706"><b>${R.nao_vistos}</b><span>e-mails novos, ainda não vistos</span></div>
        <div class="dr-c" style="border-left-color:var(--d-pet)"><b>${R.total}</b><span>e-mails achados e guardados</span></div>
        <div class="dr-c" style="border-left-color:var(--d-line)"><b class="em-peq">${u ? esc(dh(u.em)) : 'Ainda não rodou'}</b><span>${u ? 'última rodada (' + esc(u.origem || '') + ') · ' + (u.novos || 0) + ' novo(s)' : 'a primeira rodada é no próximo horário'}</span></div></div>
      ${avisoCaixas(u ? u.caixas : D.caixas)}
      <section class="dr-sec"><h3 class="dr-h">Palavras-chave <span>${cfg.palavras.length} de ${D.max_palavras || 20}</span></h3>
        <form class="em-form" data-em-pal="1"><label class="em-campo em-cresce"><span>Nova palavra ou frase</span><input id="eaNova" type="text" maxlength="80" placeholder="Ex.: licitação, contrato, nome de um cliente" autocomplete="off"></label><button type="submit" class="em-buscar"${A.salvando ? ' disabled' : ''}>Adicionar</button></form>
        ${cfg.palavras.length ? `<div class="em-chips">${cfg.palavras.map(p => { const n = (R.por_palavra.find(x => x.palavra === p) || {}).total || 0; const on = A.filtro && plano(A.filtro) === plano(p);
          return `<span class="em-chip${on ? ' em-on' : ''}"><button type="button" data-em-fil="${esc(p)}" aria-pressed="${on ? 'true' : 'false'}" title="Ver só os e-mails desta palavra">${esc(p)} <b>${n}</b></button><button type="button" class="em-x" data-em-rem="${esc(p)}" aria-label="Remover a palavra ${esc(p)}" title="Remover">×</button></span>`; }).join('')}</div>`
          : '<div class="dr-vazio">Nenhuma palavra cadastrada. Adicione a primeira acima: o agente começa a procurar no próximo horário.</div>'}</section>
      <section class="dr-sec"><h3 class="dr-h">E-mails achados ${A.filtro ? `<span>só “${esc(A.filtro)}”</span><button type="button" class="dr-lk" data-em-fil="">Ver todos</button>` : ''}${R.nao_vistos ? '<button type="button" class="dr-lk" data-em-ag="vistos">Marcar todos como vistos</button>' : ''}</h3>
        ${!lista.length ? `<div class="dr-vazio">${D.achados && D.achados.length ? 'Nenhum e-mail achado com esta palavra.' : 'O agente ainda não achou e-mails. Cada rodada olha os últimos 3 dias.'}</div>`
          : `<div class="em-dois${lendo ? ' em-lendo' : ''}"><div class="em-lista">${lista.map(it => linha(it, it.palavras, A.aberto && A.aberto.chave === it.chave || A.abrindo === it.chave, (it.palavras || []).map(p => `<i class="em-tag em-tp">${esc(p)}</i>`).join(''))).join('')}</div>${leitor(A, A.aberto ? A.aberto.palavras : [], 'a')}</div>`}</section>
      <div class="dr-nota">O agente só lê: não marca e-mail como lido, não move, não responde e não usa IA (sem custo de tokens). Guarda os ${'400'} e-mails achados mais recentes.</div>`;
  }
  async function carregarAgente() { A.carregando = true; try { A.D = await api('email_agente_ver'); A.erro = ''; } catch (e) { A.erro = e.message; } A.carregando = false; telaAgente(); }
  async function salvarAgente(dados, aviso) { A.salvando = true; A.erro = ''; telaAgente();
    try { await api('email_agente_salvar', dados); A.aviso = aviso || ''; await carregarAgente(); } catch (e) { A.erro = e.message; }
    A.salvando = false; telaAgente(); }
  async function rodarAgente() { A.rodando = true; A.erro = ''; A.aviso = ''; telaAgente();
    try { const r = await api('email_agente'); A.aviso = r.pulado ? 'Não rodou: ' + r.pulado + '.' : (r.novos ? r.novos + ' e-mail(s) novo(s) encontrado(s).' : 'Rodada feita: nenhum e-mail novo.'); await carregarAgente(); } catch (e) { A.erro = e.message; }
    A.rodando = false; telaAgente(); }

  // ── eventos ──
  document.addEventListener('submit', e => { const f = e.target; if (!f || !f.matches) return;
    if (f.matches('[data-em-form]')) { e.preventDefault(); buscar(); }
    if (f.matches('[data-em-pal]')) { e.preventDefault(); const i = document.getElementById('eaNova'); const v = i ? i.value.trim() : ''; if (v.length < 2 || !A.D) return;
      if (A.D.cfg.palavras.some(p => plano(p) === plano(v))) { A.aviso = 'Essa palavra já está na lista.'; return telaAgente(); }
      salvarAgente({ palavras: A.D.cfg.palavras.concat(v) }, 'Palavra adicionada. Toque em “Procurar agora” ou aguarde o próximo horário.'); } });
  document.addEventListener('click', e => { const t = e.target && e.target.closest ? e.target.closest('[data-em-abrir],[data-em-voltar],[data-em-ir],[data-em-ag],[data-em-fil],[data-em-rem]') : null; if (!t) return;
    const naBusca = !!t.closest('#emApp');
    if (t.dataset.emAbrir) { if (naBusca) abrir(B, B.lista, t.dataset.emAbrir, telaBusca);
      else { const ch = t.dataset.emAbrir; const it = (A.D.achados || []).find(x => x.chave === ch); abrir(A, A.D.achados, ch, telaAgente).then(() => { if (A.aberto && it) A.aberto.palavras = it.palavras; if (it && it.visto === false) { it.visto = true; if (A.D.resumo) A.D.resumo.nao_vistos = Math.max(0, A.D.resumo.nao_vistos - 1); api('email_agente_visto', { chaves: [ch] }).catch(() => {}); } telaAgente(); }); } return; }
    if (t.dataset.emVoltar) { const S = t.dataset.emVoltar === 'b' ? B : A; S.aberto = null; S.erroAbrir = ''; S.abrindo = ''; (S === B ? telaBusca : telaAgente)(); return; }
    if (t.dataset.emIr) { try { window.nav(t.dataset.emIr, nav0.querySelector('.sbi[onclick*="' + t.dataset.emIr + '"]')); } catch (_) {} return; }
    if ('emFil' in t.dataset) { A.filtro = A.filtro && plano(A.filtro) === plano(t.dataset.emFil) ? '' : t.dataset.emFil; A.aberto = null; A.erroAbrir = ''; telaAgente(); return; }
    if (t.dataset.emRem) { if (!A.D) return; salvarAgente({ palavras: A.D.cfg.palavras.filter(p => p !== t.dataset.emRem) }, 'Palavra removida. Os e-mails já achados continuam na lista.'); if (A.filtro === t.dataset.emRem) A.filtro = ''; return; }
    const ag = t.dataset.emAg; if (ag === 'rodar') rodarAgente(); if (ag === 'recarregar') carregarAgente(); if (ag === 'ligar') salvarAgente({ ligado: true }, 'Agente ligado.'); if (ag === 'desligar') salvarAgente({ ligado: false }, 'Agente desligado: não procura mais sozinho.');
    if (ag === 'vistos') { (A.D.achados || []).forEach(a => { a.visto = true; }); if (A.D.resumo) A.D.resumo.nao_vistos = 0; telaAgente(); api('email_agente_visto', {}).catch(() => {}); } });

  // ── navegação ──
  const navAnt = window.nav;
  if (typeof navAnt === 'function') window.nav = function (p) { if (p === 's0emails') pagina('s0emails', 'emApp'); if (p === 's0emailag') pagina('s0emailag', 'eaApp');
    const r = navAnt.apply(this, arguments);
    try { const c = document.getElementById('tbc'); if (p === 's0emails') { telaBusca(); if (c) c.textContent = '/ Diretoria · Busca de e-mails'; setTimeout(() => { const i = document.getElementById('emTermo'); if (i && !B.lista && window.matchMedia('(min-width:901px)').matches) i.focus(); }, 60); }
      if (p === 's0emailag') { telaAgente(); if (c) c.textContent = '/ Diretoria · Agente de e-mails'; carregarAgente(); } } catch (_) {}
    return r; };

  const st = document.createElement('style'); st.textContent = `
.em-form{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin:0 0 12px}
.em-campo{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:var(--d-mut);min-width:150px}.em-campo.em-cresce{flex:1 1 260px}
.em-campo input,.em-campo select{font:inherit;font-size:14px;padding:9px 11px;border-radius:9px;border:1px solid var(--d-line);background:var(--d-card);color:var(--d-ink);min-height:40px;width:100%}
.em-campo input:focus-visible,.em-campo select:focus-visible,.em-buscar:focus-visible,.em-li:focus-visible,.em-chip button:focus-visible{outline:2px solid var(--d-pet);outline-offset:1px;border-color:var(--d-pet)}
.em-buscar{font:inherit;font-size:14px;font-weight:700;padding:0 20px;min-height:40px;border-radius:9px;border:1px solid var(--d-pet);background:var(--d-pet);color:#04222a;cursor:pointer}.em-buscar[disabled]{opacity:.6;cursor:default}
.em-cont{font-size:12px;color:var(--d-mut);margin:0 0 8px}
.em-dois{display:grid;grid-template-columns:minmax(280px,420px) minmax(0,1fr);gap:12px;align-items:start}
.em-lista{display:flex;flex-direction:column;gap:6px;max-height:72vh;overflow-y:auto;padding:2px}
.em-li{display:flex;flex-direction:column;gap:3px;text-align:left;font:inherit;padding:10px 12px;border-radius:10px;border:1px solid var(--d-line);background:var(--d-card);color:var(--d-ink);cursor:pointer;min-width:0}
.em-li:hover{border-color:var(--d-pet)}.em-li.em-sel{border-color:var(--d-pet);box-shadow:inset 3px 0 0 var(--d-pet)}.em-li.em-novo .em-l1 b{font-weight:800}
.em-l1{display:flex;gap:10px;justify-content:space-between;align-items:baseline}.em-l1 b{font-size:13px;font-weight:600;overflow-wrap:anywhere}.em-l1 time{font-size:11px;color:var(--d-mut);white-space:nowrap;font-variant-numeric:tabular-nums}
.em-l2{font-size:12px;color:var(--d-mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.em-l3{display:flex;gap:5px;flex-wrap:wrap;margin-top:2px}
.em-tag{font-style:normal;font-size:10.5px;border:1px solid var(--d-line);border-radius:20px;padding:1px 8px;color:var(--d-mut)}.em-tn{border-color:#d97706;color:#d97706;font-weight:700}.em-tp{border-color:var(--d-pet);color:var(--d-pet)}
.em mark{background:#fde68a;color:#1f2937;border-radius:3px;padding:0 1px}
.em-le{border:1px solid var(--d-line);border-radius:12px;background:var(--d-card);padding:16px 18px;min-width:0;position:sticky;top:8px;max-height:82vh;overflow-y:auto}.em-le-vazio{padding:10px}
.em-voltar{display:none;margin-bottom:10px}.em-as{font-size:17px;font-weight:800;margin:0 0 10px;overflow-wrap:anywhere}
.em-cab{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;font-size:12px;margin:0 0 12px;padding-bottom:12px;border-bottom:1px solid var(--d-line)}.em-cab dt{color:var(--d-mut)}.em-cab dd{margin:0;overflow-wrap:anywhere}
.em-anx{display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:12px;margin:0 0 12px}.em-anx small{flex-basis:100%;font-size:11px;color:var(--d-mut)}
.em-txt{font-size:14px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;max-width:78ch}
.em-chips{display:flex;gap:8px;flex-wrap:wrap}.em-chip{display:inline-flex;border:1px solid var(--d-line);border-radius:20px;overflow:hidden;background:var(--d-card)}.em-chip.em-on{border-color:var(--d-pet)}
.em-chip button{font:inherit;font-size:12.5px;padding:6px 10px;border:0;background:none;color:var(--d-ink);cursor:pointer;min-height:34px}.em-chip b{font-variant-numeric:tabular-nums;color:var(--d-pet);margin-left:4px}.em-chip .em-x{border-left:1px solid var(--d-line);color:var(--d-mut);padding:6px 11px;font-size:15px;line-height:1}
.em-peq{font-size:15px!important;line-height:1.5!important}.em .dr-h .dr-lk{margin-left:4px}.em .dr-c .dr-lk{margin-top:4px}
@media (max-width:900px){.em-dois{grid-template-columns:1fr}.em-dois.em-lendo .em-lista{display:none}.em-dois:not(.em-lendo) .em-le{display:none}.em-voltar{display:inline-block}.em-le{position:static;max-height:none;padding:14px}.em-lista{max-height:none}.em-campo{flex:1 1 140px}.em-buscar{flex:1 1 100%}}`;
  document.head.appendChild(st);

  try { menu(); } catch (e) { console.warn('[emails] menu não montado:', e.message); }
  window.EMAILS = { buscar: t => { try { window.nav('s0emails', nav0.querySelector('.sbi[onclick*="s0emails"]')); } catch (_) {} if (t) { B.termo = String(t); telaBusca(); buscar(); } }, agente: () => { try { window.nav('s0emailag', nav0.querySelector('.sbi[onclick*="s0emailag"]')); } catch (_) {} } };
})();
