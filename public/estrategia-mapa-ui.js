// public/estrategia-mapa-ui.js — v3.791: Estratégia › 🕸 Mapa estratégico.
// A estratégia em uma folha: blocos (motores, ofertas, mercados, canais, ativos, metas) e setas que dizem o que cada um entrega ao outro.
// Um clique no ↗ do bloco abre a tela onde aquilo é preenchido. O fundador edita (arrasta, cria, liga, apaga) e salva.
// Embaixo, o ATLAS responde sobre o desenho que está na tela e sugere ajustes, que só entram se o fundador aplicar e salvar.
// Regras: lib/mapa-estrategico.js. API: /api/estrategia (mapa_obter, mapa_salvar, mapa_restaurar, mapa_ia).
(function () {
  'use strict';
  if (window.ESTMAPA) return;
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const nota = (m, t) => { try { toast(m, t || 'success'); } catch (_) {} };
  async function api(action, body = {}) {
    const r = await fetch('/api/estrategia', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
    const d = await r.json().catch(() => ({ success: false, error: r.status === 504 ? 'A IA demorou demais. Tente de novo.' : 'Erro ' + r.status }));
    if (!d.success) throw new Error(d.error || 'falha'); return d;
  }
  const S = { D: null, M: null, sel: '', edit: false, sujo: false, amplo: null, el: null, erro: '', salvando: false, chat: [], perguntando: false, arr: null, lac: false, novaLig: null };
  const mapa = () => S.M || (S.D && S.D.mapa) || { nos: [], ligacoes: [] };
  const no = id => mapa().nos.find(n => n.id === id);
  const TIPOS = () => (S.D && S.D.tipos) || {};
  const FOLHA = () => (S.D && S.D.folha) || { larg: 1200, alt: 780 };
  const dim = n => (n.tipo === 'nucleo' ? { w: 236, h: 72, c: 28 } : { w: 178, h: 56, c: 24 });

  // telas do menu, para ligar um bloco à tela onde ele é preenchido
  let _telas = null;
  function telas() { if (_telas) return _telas; const m = new Map();
    document.querySelectorAll('.sb-nav .sbi[onclick]').forEach(e => { const g = /nav\('([a-zA-Z0-9_]+)'/.exec(e.getAttribute('onclick') || ''); if (!g || m.has(g[1])) return; const r = (e.textContent || '').replace(/\s+/g, ' ').trim(); if (r) m.set(g[1], r.slice(0, 60)); });
    return (_telas = m); }
  const rotuloTela = id => telas().get(id) || id;
  function irTela(id) { if (!id) return; if (S.edit && S.sujo && !confirm('Há mudanças no mapa que ainda não foram salvas. Sair assim mesmo?')) return;
    const item = document.querySelector('.sb-nav .sbi[onclick*="nav(\'' + id + '\'"]'); try { window.nav(id, item); } catch (e) { nota('Não consegui abrir a tela: ' + e.message, 'error'); } }

  // ── geometria ──
  function quebra(nome, c, max) { const out = []; let l = ''; for (const p of String(nome).split(' ')) { if ((l + ' ' + p).trim().length > c && l) { out.push(l); l = p; } else l = (l + ' ' + p).trim(); } if (l) out.push(l);
    if (out.length > max) { out.length = max; out[max - 1] = out[max - 1].slice(0, c - 1) + '…'; } return out; }
  function borda(a, b) { const d = dim(a), dx = b.x - a.x, dy = b.y - a.y; if (!dx && !dy) return { x: a.x, y: a.y }; const t = Math.min((d.w / 2 + 3) / Math.abs(dx || 1e-9), (d.h / 2 + 3) / Math.abs(dy || 1e-9)); return { x: a.x + dx * t, y: a.y + dy * t }; }
  function seta(l) { const a = no(l.de), b = no(l.para); if (!a || !b) return null; const p = borda(a, b), q = borda(b, a), dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1, k = Math.min(26, len * 0.09);
    const cx = (p.x + q.x) / 2 - dy / len * k, cy = (p.y + q.y) / 2 + dx / len * k, f = v => Math.round(v * 10) / 10;
    const ida = `M${f(p.x)},${f(p.y)} Q${f(cx)},${f(cy)} ${f(q.x)},${f(q.y)}`, volta = `M${f(q.x)},${f(q.y)} Q${f(cx)},${f(cy)} ${f(p.x)},${f(p.y)}`;
    return { ida, rotulo: dx >= 0 ? ida : volta, len }; }

  function svg() {
    const m = mapa(), F = FOLHA(), T = TIPOS(), sel = S.sel; let defs = '', linhas = '', rotulos = '';
    m.ligacoes.forEach((l, i) => { const g = seta(l); if (!g) return; const on = sel && (l.de === sel || l.para === sel), cl = sel ? (on ? ' on' : ' off') : '';
      defs += `<path id="mpR${i}" d="${g.rotulo}"/>`;
      linhas += `<path class="mp-l${cl}" d="${g.ida}" marker-end="url(#mpSeta${on ? 'On' : ''})"/>`;
      if (g.len > 70) rotulos += `<text class="mp-t${cl}" dy="-4"><textPath href="#mpR${i}" startOffset="50%" text-anchor="middle">${esc(l.texto.length * 5.9 > g.len - 14 ? l.texto.slice(0, Math.max(6, Math.floor((g.len - 14) / 5.9) - 1)) + '…' : l.texto)}</textPath></text>`; });
    const viz = sel ? new Set([sel, ...m.ligacoes.filter(l => l.de === sel || l.para === sel).map(l => (l.de === sel ? l.para : l.de))]) : null;
    const caixas = m.nos.map(n => { const d = dim(n), cor = (T[n.tipo] || {}).cor || '#475569', ls = quebra(n.nome, d.c, n.tipo === 'nucleo' ? 3 : 2), cheio = n.tipo === 'nucleo', y0 = -(ls.length - 1) * 7.5 + 4.5;
      return `<g class="mp-n${n.id === sel ? ' sel' : ''}${viz && !viz.has(n.id) ? ' off' : ''}${S.edit ? ' ed' : ''}" data-mp-no="${n.id}" transform="translate(${n.x},${n.y})" tabindex="0" role="button" aria-label="${esc(n.nome)}">
        <rect x="${-d.w / 2}" y="${-d.h / 2}" width="${d.w}" height="${d.h}" rx="10" style="stroke:${cor};${cheio ? 'fill:' + cor : ''}"/>
        ${ls.map((t, i) => `<text class="mp-nm${cheio ? ' ch' : ''}" y="${y0 + i * 15}" text-anchor="middle">${esc(t)}</text>`).join('')}
        ${n.tela && !S.edit ? `<g class="mp-ir" data-mp-ir="${n.tela}" role="link" aria-label="Abrir a tela ${esc(rotuloTela(n.tela))}"><title>Abrir: ${esc(rotuloTela(n.tela))}</title><circle cx="${d.w / 2 - 4}" cy="${-d.h / 2 + 4}" r="11" style="fill:${cor}"/><text x="${d.w / 2 - 4}" y="${-d.h / 2 + 8.5}" text-anchor="middle">↗</text></g>` : ''}</g>`; }).join('');
    return `<svg id="mpSvg" viewBox="0 0 ${F.larg} ${F.alt}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Mapa estratégico da Atlantyx">
      <defs><marker id="mpSeta" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="mp-ms"/></marker><marker id="mpSetaOn" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="mp-ms on"/></marker>${defs}</defs>
      <rect class="mp-fundo" x="0" y="0" width="${F.larg}" height="${F.alt}" data-mp-fundo="1"/>${linhas}${rotulos}${caixas}</svg>`;
  }

  // ── painel do bloco selecionado ──
  function painel() {
    const n = no(S.sel), m = mapa(), T = TIPOS();
    if (!n) return `<div class="mp-pn"><div class="mp-vz">${S.edit ? 'Arraste os blocos para arrumar. Toque em um bloco para mudar nome, tipo, tela e ligações.' : 'Toque em um bloco para ver o que ele entrega e o que recebe. O ↗ no canto abre a tela onde aquilo é preenchido.'}</div></div>`;
    const nome = Object.fromEntries(m.nos.map(x => [x.id, x.nome])), ent = m.ligacoes.filter(l => l.de === n.id), rec = m.ligacoes.filter(l => l.para === n.id), cor = (T[n.tipo] || {}).cor || '#475569';
    if (!S.edit) return `<div class="mp-pn"><div class="mp-pt"><span class="mp-tp" style="border-color:${cor};color:${cor}">${esc((T[n.tipo] || {}).nome || '')}</span><b>${esc(n.nome)}</b></div>${n.nota ? `<p class="mp-nt">${esc(n.nota)}</p>` : ''}
      ${n.tela ? `<button class="btn btn-p mp-abrir" data-mp-ir="${n.tela}">↗ Abrir: ${esc(rotuloTela(n.tela))}</button>` : '<div class="mp-vz">Este bloco ainda não tem tela ligada.</div>'}
      <div class="mp-2"><div><h4>Entrega para (${ent.length})</h4>${ent.map(l => `<button class="mp-lk" data-mp-sel="${l.para}"><b>${esc(nome[l.para])}</b><span>${esc(l.texto)}</span></button>`).join('') || '<div class="mp-vz">Nada. O que este bloco devolve para o resto?</div>'}</div>
        <div><h4>Recebe de (${rec.length})</h4>${rec.map(l => `<button class="mp-lk" data-mp-sel="${l.de}"><b>${esc(nome[l.de])}</b><span>${esc(l.texto)}</span></button>`).join('') || '<div class="mp-vz">Nada. De onde este bloco vem?</div>'}</div></div></div>`;
    const ops = [...telas()].map(([id, r]) => `<option value="${id}"${n.tela === id ? ' selected' : ''}>${esc(r)}</option>`).join('');
    const lin = (l, outro, sentido) => `<div class="mp-el"><span>${sentido} <b>${esc(nome[outro])}</b></span><input data-mp-lt="${l.de}>${l.para}" value="${esc(l.texto)}" maxlength="70" aria-label="Texto da ligação"><button class="mp-x" data-mp-ldel="${l.de}>${l.para}" aria-label="Apagar ligação">✕</button></div>`;
    return `<div class="mp-pn"><div class="mp-fm"><label>Nome<input data-mp-c="nome" value="${esc(n.nome)}" maxlength="60"></label>
        <label>Tipo<select data-mp-c="tipo">${Object.entries(T).map(([k, v]) => `<option value="${k}"${n.tipo === k ? ' selected' : ''}>${esc(v.nome)}</option>`).join('')}</select></label>
        <label>Tela que abre com um clique<select data-mp-c="tela"><option value="">Nenhuma</option>${n.tela && !telas().has(n.tela) ? `<option value="${n.tela}" selected>${esc(n.tela)}</option>` : ''}${ops}</select></label>
        <label class="mp-lg">Nota<input data-mp-c="nota" value="${esc(n.nota)}" maxlength="240"></label></div>
      <h4>Ligações deste bloco</h4>${ent.map(l => lin(l, l.para, 'entrega para')).join('')}${rec.map(l => lin(l, l.de, 'recebe de')).join('') || (ent.length ? '' : '<div class="mp-vz">Sem ligações.</div>')}
      <div class="mp-bts"><button class="btn" data-mp-a="ligar">+ Ligação a partir daqui</button><button class="btn" style="color:var(--red)" data-mp-a="apagar">🗑 Apagar bloco</button></div></div>`;
  }
  function formLigacao() { const L = S.novaLig; if (!L) return ''; const o = sel => mapa().nos.map(n => `<option value="${n.id}"${n.id === sel ? ' selected' : ''}>${esc(n.nome)}</option>`).join('');
    return `<div class="mp-pn mp-nl"><h4>Nova ligação</h4><div class="mp-fm"><label>Quem entrega<select id="mpLde">${o(L.de)}</select></label><label>Quem recebe<select id="mpLpara">${o(L.para)}</select></label><label class="mp-lg">O que entrega (até 8 palavras)<input id="mpLtx" maxlength="70" value="${esc(L.texto || '')}" placeholder="Ex.: gera leads qualificados"></label></div>
      <div class="mp-bts"><button class="btn btn-p" data-mp-a="ligarok">Adicionar</button><button class="btn" data-mp-a="ligarnao">Cancelar</button></div></div>`; }

  // ── IA de apoio ──
  const PERG = ['Onde o mapa está mais fraco?', 'O que alimenta a recorrência?', 'Que ligação está faltando?', 'O que depende só do fundador?'];
  function ia() {
    const pode = S.D && S.D.pode_editar;
    return `<section class="mp-ia" aria-label="ATLAS, apoio ao mapa"><div class="mp-iah"><b>🧠 ATLAS · apoio ao mapa</b><span>Responde sobre o desenho que está na tela. Sugestões só entram se você aplicar e salvar.</span></div>
      <div class="mp-chat" id="mpChat" aria-live="polite">${S.chat.map((c, i) => c.papel === 'eu' ? `<div class="mp-eu">${esc(c.texto)}</div>` : `<div class="mp-at">${esc(c.texto).replace(/\n/g, '<br>')}${(c.sugestoes || []).length ? `<div class="mp-sg">${c.sugestoes.map((s, k) => { const tx = s.acao === 'ligar' ? `Ligar “${(no(s.de) || {}).nome || s.de}” a “${(no(s.para) || {}).nome || s.para}”: ${s.texto}` : `Criar o bloco “${s.nome}”${s.nota ? ': ' + s.nota : ''}`;
          return `<div class="mp-s1"><span>${esc(tx)}</span>${s.aplicada ? '<i>aplicada, falta salvar</i>' : pode ? `<button class="btn" data-mp-sug="${i}:${k}">Aplicar no mapa</button>` : ''}</div>`; }).join('')}</div>` : ''}</div>`).join('')}${S.perguntando ? '<div class="mp-at mp-esp">Pensando…</div>' : ''}</div>
      ${S.chat.length ? '' : `<div class="mp-chips">${PERG.map(p => `<button data-mp-perg="${esc(p)}">${esc(p)}</button>`).join('')}</div>`}
      <form class="mp-form" data-mp-form="1"><label class="mp-sr" for="mpPerg">Pergunta para o ATLAS</label><textarea id="mpPerg" rows="2" maxlength="600" placeholder="Pergunte sobre a estratégia desenhada acima"></textarea><button type="submit" class="btn btn-p"${S.perguntando ? ' disabled' : ''}>Perguntar</button></form></section>`;
  }

  function desenhar() {
    const el = S.el; if (!el) return; css();
    if (S.erro && !S.D) { el.innerHTML = `<div style="color:var(--red);padding:20px;">Não consegui carregar o mapa: ${esc(S.erro)} <button class="btn" data-mp-a="recarregar">Tentar de novo</button></div>`; return; }
    if (!S.D) { el.innerHTML = '<div style="padding:30px;text-align:center;color:var(--t3);font-size:12px;">Carregando o mapa…</div>'; return; }
    if (S.amplo === null) S.amplo = window.matchMedia('(max-width:900px)').matches;
    const D = S.D, T = TIPOS(), per = (document.getElementById('mpPerg') || {}).value || '', lac = (D.lacunas || []), m = mapa();
    el.innerHTML = `<div class="mp">
      <div class="mp-top"><div><h3>Mapa estratégico</h3><p>Como cada parte da Atlantyx alimenta a outra, em uma folha. ${m.nos.length} blocos e ${m.ligacoes.length} ligações${D.inicial && !S.edit ? ' · desenho inicial, ainda não revisado por você' : D.mapa.salvo_em ? ' · salvo em ' + new Date(D.mapa.salvo_em).toLocaleDateString('pt-BR') : ''}.</p></div>
        <div class="mp-acoes">${S.edit ? `<button class="btn" data-mp-a="novo">+ Bloco</button><button class="btn" data-mp-a="ligar">+ Ligação</button><button class="btn btn-p" data-mp-a="salvar"${S.salvando ? ' disabled' : ''}>${S.salvando ? 'Salvando…' : 'Salvar mapa'}</button><button class="btn" data-mp-a="cancelar">Cancelar</button>`
          : `<button class="btn" data-mp-a="zoom">${S.amplo ? 'Ajustar à tela' : 'Ampliar'}</button>${D.pode_editar ? '<button class="btn btn-p" data-mp-a="editar">✏️ Editar mapa</button>' : ''}`}</div></div>
      <div class="mp-leg">${Object.entries(T).map(([k, v]) => `<span><i style="border-color:${v.cor};${k === 'nucleo' ? 'background:' + v.cor : ''}"></i>${esc(v.nome)}</span>`).join('')}</div>
      <div class="mp-rol${S.amplo ? ' amplo' : ''}" id="mpRol">${svg()}</div>${S.amplo ? '<div class="mp-dica">Arraste para os lados para ver a folha inteira.</div>' : ''}
      ${formLigacao()}${painel()}
      ${lac.length && !S.edit ? `<div class="mp-lac"><button class="mp-lacb" data-mp-a="lac" aria-expanded="${S.lac}">${S.lac ? '▾' : '▸'} Pontos soltos do desenho (${lac.length})</button>${S.lac ? `<ul>${lac.map(x => `<li>${x.id ? `<button class="mp-lkt" data-mp-sel="${x.id}">${esc(x.texto)}</button>` : esc(x.texto)}</li>`).join('')}</ul>` : ''}</div>` : ''}
      ${S.edit ? `<div class="mp-rod"><button class="btn" data-mp-a="restaurar">Voltar ao desenho inicial</button></div>` : ''}
      ${ia()}</div>`;
    const p = document.getElementById('mpPerg'); if (p && per) p.value = per; const c = $('mpChat'); if (c) c.scrollTop = c.scrollHeight;
  }

  // ── edição ──
  const copia = () => JSON.parse(JSON.stringify(S.D.mapa));
  function entrarEdicao() { if (!S.edit) { S.M = copia(); S.edit = true; S.sujo = false; } }
  function novoId() { let k = 1; while (mapa().nos.some(n => n.id === 'b' + k)) k++; return 'b' + k; }
  function ponto(ev) { const s = $('mpSvg'), pt = s.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; const r = pt.matrixTransform(s.getScreenCTM().inverse()); return { x: r.x, y: r.y }; }
  async function salvar() { S.salvando = true; desenhar(); try { const r = await api('mapa_salvar', { mapa: S.M }); S.D = r; S.M = null; S.edit = false; S.sujo = false; S.novaLig = null; nota('Mapa salvo'); } catch (e) { nota('Não salvou: ' + e.message, 'error'); } S.salvando = false; desenhar(); }
  async function perguntar(texto) { const q = String(texto || '').trim(); if (q.length < 3 || S.perguntando) return; const hist = S.chat.map(c => ({ papel: c.papel === 'eu' ? 'eu' : 'ia', texto: c.texto }));
    S.chat.push({ papel: 'eu', texto: q }); S.perguntando = true; const p = $('mpPerg'); if (p) p.value = ''; desenhar();
    try { const r = await api('mapa_ia', { pergunta: q, mapa: mapa(), historico: hist }); S.chat.push({ papel: 'ia', texto: r.resposta, sugestoes: r.sugestoes || [] }); } catch (e) { S.chat.push({ papel: 'ia', texto: 'Não consegui responder agora: ' + e.message }); }
    S.perguntando = false; desenhar(); }
  function aplicar(i, k) { const s = S.chat[i] && S.chat[i].sugestoes && S.chat[i].sugestoes[k]; if (!s || s.aplicada) return; entrarEdicao(); const m = S.M;
    if (s.acao === 'ligar') { if (!no(s.de) || !no(s.para) || m.ligacoes.some(l => l.de === s.de && l.para === s.para)) return nota('Essa ligação já existe ou um dos blocos saiu do mapa', 'error'); m.ligacoes.push({ de: s.de, para: s.para, texto: s.texto }); S.sel = s.de; }
    else { const id = novoId(), usados = m.nos.filter(n => n.y > FOLHA().alt - 130).length; m.nos.push({ id, nome: s.nome, tipo: s.tipo, nota: s.nota || '', tela: '', x: 130 + ((usados * 190) % (FOLHA().larg - 260)), y: FOLHA().alt - 105 }); S.sel = id; }
    s.aplicada = true; S.sujo = true; desenhar(); nota('Aplicado. Confira no mapa e toque em Salvar.'); }

  function acao(a) {
    if (a === 'recarregar') { S.erro = ''; return carregar(); }
    if (a === 'zoom') { S.amplo = !S.amplo; return desenhar(); }
    if (a === 'lac') { S.lac = !S.lac; return desenhar(); }
    if (a === 'editar') { entrarEdicao(); return desenhar(); }
    if (a === 'cancelar') { if (S.sujo && !confirm('Descartar as mudanças que não foram salvas?')) return; S.M = null; S.edit = false; S.sujo = false; S.novaLig = null; S.chat.forEach(c => (c.sugestoes || []).forEach(s => { s.aplicada = false; })); return desenhar(); }
    if (a === 'salvar') return salvar();
    if (a === 'restaurar') { if (!confirm('Voltar ao desenho inicial apaga o mapa salvo. Continuar?')) return; return api('mapa_restaurar').then(r => { S.D = r; S.M = null; S.edit = false; S.sujo = false; S.sel = ''; nota('Desenho inicial de volta'); desenhar(); }).catch(e => nota(e.message, 'error')); }
    if (a === 'novo') { const id = novoId(); S.M.nos.push({ id, nome: 'Novo bloco', tipo: 'ativo', nota: '', tela: '', x: FOLHA().larg / 2, y: 130 }); S.sel = id; S.sujo = true; return desenhar(); }
    if (a === 'ligar') { const ns = mapa().nos; if (ns.length < 2) return; S.novaLig = { de: S.sel || ns[0].id, para: (ns.find(n => n.id !== (S.sel || ns[0].id)) || ns[1]).id, texto: '' }; return desenhar(); }
    if (a === 'ligarnao') { S.novaLig = null; return desenhar(); }
    if (a === 'ligarok') { const de = $('mpLde').value, para = $('mpLpara').value, texto = $('mpLtx').value.trim(); if (de === para) return nota('Escolha dois blocos diferentes', 'error'); if (!texto) return nota('Escreva o que é entregue', 'error');
      if (S.M.ligacoes.some(l => l.de === de && l.para === para)) return nota('Essa ligação já existe', 'error'); S.M.ligacoes.push({ de, para, texto: texto.slice(0, 70) }); S.novaLig = null; S.sel = de; S.sujo = true; return desenhar(); }
    if (a === 'apagar') { const n = no(S.sel); if (!n || !confirm('Apagar o bloco “' + n.nome + '” e as ligações dele?')) return; S.M.nos = S.M.nos.filter(x => x.id !== n.id); S.M.ligacoes = S.M.ligacoes.filter(l => l.de !== n.id && l.para !== n.id); S.sel = ''; S.sujo = true; return desenhar(); }
  }

  document.addEventListener('click', e => { if (!S.el || !S.el.contains(e.target)) return; const t = e.target.closest('[data-mp-ir],[data-mp-a],[data-mp-sel],[data-mp-sug],[data-mp-perg],[data-mp-ldel],[data-mp-no],[data-mp-fundo]'); if (!t) return;
    if (t.dataset.mpIr) { e.stopPropagation(); return irTela(t.dataset.mpIr); }
    if (t.dataset.mpA) return acao(t.dataset.mpA);
    if (t.dataset.mpSug) { const [i, k] = t.dataset.mpSug.split(':').map(Number); return aplicar(i, k); }
    if (t.dataset.mpPerg) return perguntar(t.dataset.mpPerg);
    if (t.dataset.mpLdel) { const [de, para] = t.dataset.mpLdel.split('>'); S.M.ligacoes = S.M.ligacoes.filter(l => !(l.de === de && l.para === para)); S.sujo = true; return desenhar(); }
    if (t.dataset.mpSel) { S.sel = t.dataset.mpSel; desenhar(); const g = S.el.querySelector('[data-mp-no="' + S.sel + '"]'); if (g && g.scrollIntoView) g.scrollIntoView({ block: 'nearest', inline: 'center' }); return; }
    if (t.dataset.mpNo) { if (S.arr && S.arr.moveu) return; S.sel = S.sel === t.dataset.mpNo && !S.edit ? '' : t.dataset.mpNo; return desenhar(); }
    if (t.dataset.mpFundo && S.sel) { S.sel = ''; return desenhar(); } });
  document.addEventListener('keydown', e => { if (!S.el || !S.el.contains(e.target)) return; const g = e.target.closest && e.target.closest('[data-mp-no]'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); S.sel = g.dataset.mpNo; desenhar(); const n = S.el.querySelector('[data-mp-no="' + S.sel + '"]'); if (n) n.focus(); }
    if (e.target.id === 'mpPerg' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); perguntar(e.target.value); } });
  document.addEventListener('submit', e => { if (e.target && e.target.matches && e.target.matches('[data-mp-form]')) { e.preventDefault(); perguntar(($('mpPerg') || {}).value); } });
  document.addEventListener('change', e => { const t = e.target; if (!S.edit || !S.el || !S.el.contains(t)) return;
    if (t.dataset.mpC) { const n = no(S.sel); if (!n) return; n[t.dataset.mpC] = t.value.slice(0, t.dataset.mpC === 'nota' ? 240 : 60); if (t.dataset.mpC === 'nome' && !n.nome.trim()) n.nome = 'Sem nome'; S.sujo = true; desenhar(); }
    if (t.dataset.mpLt) { const [de, para] = t.dataset.mpLt.split('>'); const l = S.M.ligacoes.find(x => x.de === de && x.para === para); if (l && t.value.trim()) { l.texto = t.value.trim().slice(0, 70); S.sujo = true; desenhar(); } } });
  // arrastar blocos (só em edição)
  document.addEventListener('pointerdown', e => { if (!S.edit || !S.el) return; const g = e.target.closest && e.target.closest('[data-mp-no]'); if (!g || !S.el.contains(g)) return; const n = no(g.dataset.mpNo); if (!n) return; const p = ponto(e);
    S.arr = { id: n.id, dx: n.x - p.x, dy: n.y - p.y, moveu: false, g }; try { g.setPointerCapture(e.pointerId); } catch (_) {} });
  document.addEventListener('pointermove', e => { const A = S.arr; if (!A) return; const n = no(A.id), p = ponto(e), F = FOLHA(), x = Math.round(Math.min(F.larg - 60, Math.max(60, p.x + A.dx))), y = Math.round(Math.min(F.alt - 40, Math.max(40, p.y + A.dy)));
    if (!A.moveu && Math.hypot(x - n.x, y - n.y) < 4) return; A.moveu = true; n.x = x; n.y = y; S.sujo = true; e.preventDefault(); const rol = $('mpRol'), sl = rol.scrollLeft; rol.innerHTML = svg(); rol.scrollLeft = sl; });
  document.addEventListener('pointerup', () => { const A = S.arr; if (!A) return; setTimeout(() => { S.arr = null; }, 0); if (A.moveu) { S.sel = A.id; desenhar(); } });

  function css() { if ($('mpCss')) return; const st = document.createElement('style'); st.id = 'mpCss';
    st.textContent = `.mp{font-size:13px}.mp-top{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;margin-bottom:8px}.mp-top h3{font:800 17px var(--H);margin:0}.mp-top p{font-size:12.5px;color:var(--t2);margin:3px 0 0;max-width:70ch}
.mp-acoes,.mp-bts{display:flex;gap:8px;flex-wrap:wrap}.mp-leg{display:flex;gap:14px;flex-wrap:wrap;font-size:11.5px;color:var(--t2);margin:0 0 8px}.mp-leg span{display:inline-flex;align-items:center;gap:6px}.mp-leg i{width:14px;height:10px;border:2px solid;border-radius:3px;display:inline-block}
.mp-rol{border:1px solid var(--bd);border-radius:12px;background:var(--bg2);overflow:auto;-webkit-overflow-scrolling:touch}.mp-rol svg{display:block;width:100%;height:auto;touch-action:pan-x pan-y}.mp-rol.amplo svg{width:1200px;max-width:none}.mp-dica{font-size:11px;color:var(--t3);margin-top:4px}
.mp-fundo{fill:transparent}.mp-l{fill:none;stroke:var(--t3);stroke-width:1.3;opacity:.75}.mp-l.on{stroke:var(--ac,#0E7490);stroke-width:2.4;opacity:1}.mp-l.off{opacity:.12}.mp-ms{fill:var(--t3)}.mp-ms.on{fill:var(--ac,#0E7490)}
.mp-t{font:500 11px var(--B,inherit);fill:var(--t1);opacity:.78;paint-order:stroke;stroke:var(--bg2);stroke-width:3.5px;stroke-linejoin:round;pointer-events:none}.mp-t.on{opacity:1;font-weight:700;font-size:12px}.mp-t.off{opacity:.1}
.mp-n{cursor:pointer;outline:none}.mp-n rect{fill:var(--bg);stroke-width:2.2}.mp-n:hover rect,.mp-n:focus-visible rect{stroke-width:3.4}.mp-n.sel rect{stroke-width:4;filter:drop-shadow(0 2px 6px rgba(0,0,0,.28))}.mp-n.off{opacity:.3}.mp-n.ed{cursor:grab;touch-action:none}
.mp-nm{font:700 12.5px var(--H,inherit);fill:var(--t1);pointer-events:none}.mp-nm.ch{fill:#fff;font-size:13.5px}.mp-ir{cursor:pointer}.mp-ir text{font:700 12px sans-serif;fill:#fff;pointer-events:none}.mp-ir:hover circle{stroke:var(--t1);stroke-width:2}
.mp-pn{border:1px solid var(--bd);border-radius:12px;background:var(--bg2);padding:14px 16px;margin-top:10px}.mp-pt{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.mp-pt b{font:800 15.5px var(--H)}.mp-tp{font-size:10.5px;font-weight:700;border:1.5px solid;border-radius:20px;padding:1px 9px}
.mp-nt{font-size:13px;color:var(--t2);margin:6px 0 10px}.mp-abrir{margin:4px 0 12px}.mp-2{display:grid;grid-template-columns:1fr 1fr;gap:16px}.mp-pn h4{font:700 11.5px var(--H);color:var(--t2);margin:10px 0 6px}.mp-2 h4{margin-top:0}
.mp-lk{display:flex;flex-direction:column;gap:1px;text-align:left;width:100%;font:inherit;padding:7px 10px;margin-bottom:5px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);color:var(--t1);cursor:pointer}.mp-lk:hover{border-color:var(--ac,#0E7490)}.mp-lk b{font-size:12.5px}.mp-lk span{font-size:12px;color:var(--t2)}
.mp-vz{font-size:12.5px;color:var(--t3)}.mp-fm{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px 12px}.mp-fm label{display:flex;flex-direction:column;gap:4px;font-size:11px;color:var(--t2)}.mp-fm .mp-lg{grid-column:1/-1}
.mp-fm input,.mp-fm select,.mp-el input,.mp-form textarea{font:inherit;font-size:13px;padding:8px 10px;border-radius:8px;border:1px solid var(--bd2,var(--bd));background:var(--bg);color:var(--t1);min-height:38px;width:100%;margin:0;box-sizing:border-box}
.mp-el{display:grid;grid-template-columns:minmax(120px,1fr) minmax(140px,2fr) auto;gap:8px;align-items:center;margin-bottom:6px;font-size:12px;color:var(--t2)}.mp-x{border:1px solid var(--bd);background:none;color:var(--red);border-radius:8px;min-width:38px;min-height:38px;cursor:pointer}.mp-bts{margin-top:12px}.mp-rod{margin-top:10px}
.mp-lac{margin-top:10px}.mp-lacb{font:inherit;font-size:12.5px;font-weight:700;background:none;border:0;color:var(--gold,#b45309);cursor:pointer;padding:6px 0}.mp-lac ul{margin:2px 0 0;padding-left:18px}.mp-lac li{margin-bottom:3px}.mp-lkt{font:inherit;font-size:12.5px;background:none;border:0;color:var(--t2);text-align:left;cursor:pointer;padding:2px 0}.mp-lkt:hover{color:var(--t1);text-decoration:underline}
.mp-ia{border:1px solid var(--bd);border-radius:12px;background:var(--bg2);padding:14px 16px;margin-top:14px}.mp-iah{display:flex;gap:4px 12px;flex-wrap:wrap;align-items:baseline;margin-bottom:10px}.mp-iah b{font:800 14px var(--H)}.mp-iah span{font-size:12px;color:var(--t2)}
.mp-chat{display:flex;flex-direction:column;gap:8px;max-height:420px;overflow-y:auto}.mp-eu{align-self:flex-end;max-width:85%;background:var(--ac,#0E7490);color:#fff;border-radius:12px 12px 2px 12px;padding:8px 12px;font-size:13px}.mp-at{align-self:flex-start;max-width:92%;background:var(--bg);border:1px solid var(--bd);border-radius:12px 12px 12px 2px;padding:10px 13px;font-size:13.5px;line-height:1.55}.mp-esp{color:var(--t3)}
.mp-sg{margin-top:10px;display:flex;flex-direction:column;gap:6px}.mp-s1{display:flex;gap:10px;justify-content:space-between;align-items:center;border:1px dashed var(--bd2,var(--bd));border-radius:8px;padding:7px 10px;font-size:12.5px}.mp-s1 i{font-style:normal;font-size:11.5px;color:var(--green);white-space:nowrap}
.mp-chips{display:flex;gap:8px;flex-wrap:wrap;margin:2px 0 10px}.mp-chips button{font:inherit;font-size:12.5px;padding:7px 12px;border-radius:20px;border:1px solid var(--bd);background:var(--bg);color:var(--t1);cursor:pointer;min-height:36px}.mp-chips button:hover{border-color:var(--ac,#0E7490)}
.mp-form{display:flex;gap:8px;align-items:flex-end;margin-top:10px}.mp-form textarea{resize:vertical;flex:1}.mp-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.mp :is(button,input,select,textarea):focus-visible{outline:2px solid var(--ac,#0E7490);outline-offset:2px}
@media (max-width:760px){.mp-2{grid-template-columns:1fr}.mp-el{grid-template-columns:1fr auto}.mp-el span{grid-column:1/-1}.mp-form{flex-direction:column;align-items:stretch}.mp-s1{flex-direction:column;align-items:flex-start}}
@media (prefers-reduced-motion:no-preference){.mp-l,.mp-n rect{transition:opacity .15s,stroke-width .15s}}`; document.head.appendChild(st); }

  async function carregar() { try { S.D = await api('mapa_obter'); S.erro = ''; } catch (e) { S.erro = e.message; } desenhar(); }
  function render(box) { S.el = box || S.el || $('estCorpo'); if (!S.el) return; desenhar(); if (!S.D) carregar(); }
  window.ESTMAPA = { render, perguntar, recarregar: carregar, _S: S };
})();
