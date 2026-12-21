// public/governanca-priv-ui.js — v3.785: Governança › Privacidade (documentos).
// Questionário de privacidade e proteção de dados: cada pergunta com a resposta dada, o documento que a comprova e o que falta;
// documentos e matrizes para baixar (Word e planilha); dados da empresa que preenchem os documentos; e o plano de ação.
// Empresta as ferramentas de public/governanca-ui.js (GOV._h). Regras e conteúdo: lib/governanca-privacidade.js. API: /api/governanca (priv_*).
(function () {
  'use strict';
  if (window.GOVP || !window.GOV || !window.GOV._h) return;
  const H = window.GOV._h, { esc, nota, vz, tabela, api } = H;
  const P = { D: null, erro: '', carregando: false, parte: 'perguntas', filtro: 'todas', previa: null, previaErro: '', baixando: '', cfgAberto: false, salvando: false };
  const redesenhar = () => { try { H.desenhar(); } catch (_) {} };
  const br = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
  const COR = { sim: 'var(--green,#19a974)', andamento: 'var(--gold,#d9a400)', pendente: 'var(--red,#e5484d)', nao: 'var(--t2)', na: 'var(--t3)' }, SIMB = { sim: '●', andamento: '▲', pendente: '■', nao: '○', na: '○' };
  const selo = q => `<span style="color:${COR[q.resposta]};font-weight:700;white-space:nowrap;">${SIMB[q.resposta]} ${esc(q.resposta_rotulo)}</span>`;

  async function carregar() { if (P.carregando) return; P.carregando = true; try { P.D = (await api('priv_ver')).privacidade; P.erro = ''; } catch (e) { P.erro = e.message; } P.carregando = false; redesenhar(); }
  function css() { if (document.getElementById('govp-css')) return; const st = document.createElement('style'); st.id = 'govp-css';
    st.textContent = `.gp-sub{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px}.gp-sub button{font:inherit;font-size:11.5px;padding:6px 12px;border-radius:20px;border:1px solid var(--bd);background:none;color:var(--t2);cursor:pointer;min-height:32px}.gp-sub button.on{background:var(--ac,#0e7490);border-color:var(--ac,#0e7490);color:#fff;font-weight:700}
.gp-q{border-bottom:1px solid var(--bd);padding:11px 0}.gp-q:last-child{border-bottom:0}.gp-q1{display:flex;gap:10px;justify-content:space-between;align-items:flex-start}.gp-q1 b{font-size:12.5px;font-weight:600;line-height:1.4}
.gp-j{font-size:11.5px;color:var(--t2);margin:4px 0 0}.gp-al{font-size:11.5px;margin:6px 0 0;padding:6px 9px;border-left:3px solid var(--gold,#d9a400);background:rgba(217,164,0,.09);border-radius:0 6px 6px 0}
.gp-dl{display:flex;gap:6px;flex-wrap:wrap;margin-top:7px}.gp-b{font:inherit;font-size:11px;padding:5px 10px;border-radius:7px;border:1px solid var(--bd);background:var(--bg2);color:var(--t1);cursor:pointer;min-height:30px}.gp-b:hover{border-color:var(--ac,#0e7490)}.gp-b[disabled]{opacity:.55;cursor:default}.gp-b.p{background:var(--ac,#0e7490);border-color:var(--ac,#0e7490);color:#fff;font-weight:700}
.gp-bloco{font:700 11px var(--H);color:var(--t2);margin:14px 0 2px;letter-spacing:.02em}.gp-bloco:first-child{margin-top:0}
.gp-docs{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:10px}.gp-doc{border:1px solid var(--bd);border-radius:10px;padding:11px 13px;background:var(--bg2);display:flex;flex-direction:column;gap:5px;min-width:0}.gp-doc b{font-size:12.5px;line-height:1.35}.gp-doc small{font-size:11px;color:var(--t2);flex:1}
.gp-st{font-size:10.5px;font-weight:700}.gp-cfg{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:9px 12px}.gp-cfg label{display:flex;flex-direction:column;gap:3px;font-size:10.5px;color:var(--t2)}.gp-cfg input,.gp-ac input,.gp-ac select{font:inherit;font-size:12px;padding:6px 8px;border-radius:7px;border:1px solid var(--bd);background:var(--bg1,transparent);color:var(--t1);min-height:32px;width:100%;margin:0}
.gp-ac td{vertical-align:top}.gp-ac .at{color:var(--red,#e5484d);font-weight:700}
.gp-pv{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9000;display:flex;align-items:flex-start;justify-content:center;padding:3vh 12px;overflow-y:auto}.gp-pv>div{background:#fff;color:#1a1a1a;max-width:860px;width:100%;border-radius:10px;padding:22px 26px 26px;font-size:13px;line-height:1.5}
.gp-pv h2{font-size:18px;margin:0 0 2px;color:#111}.gp-pv h3{font-size:14px;margin:16px 0 4px;color:#111}.gp-pv p{margin:0 0 8px}.gp-pv table{border-collapse:collapse;width:100%;margin:6px 0 10px;font-size:11.5px}.gp-pv th,.gp-pv td{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}.gp-pv th{background:#e8eef2}.gp-pv mark{background:#fff3a3}.gp-pv .tp{display:flex;gap:8px;justify-content:space-between;align-items:flex-start;margin-bottom:10px}.gp-pv .rol{overflow-x:auto}
@media (max-width:700px){.gp-q1{flex-direction:column;gap:4px}.gp-pv>div{padding:16px}}`; document.head.appendChild(st); }

  const botoesDoc = (d, curto) => `<button class="gp-b" onclick="GOVP.previa('${d.id}')">Ver</button>` + d.formatos.map(f => `<button class="gp-b" ${P.baixando === d.id + f ? 'disabled' : ''} onclick="GOVP.baixar('${d.id}','${f}')">⬇ ${f === 'csv' ? 'Planilha' : 'Word'}${curto ? '' : ''}</button>`).join('');

  function perguntas(D) {
    const F = P.filtro, L = D.questoes.filter(q => F === 'todas' || (F === 'alerta' ? !!q.alerta : q.resposta === F)); let bloco = '';
    const fil = [['todas', 'Todas (' + D.resumo.perguntas + ')'], ['sim', 'Sim (' + D.resumo.sim + ')'], ['andamento', 'Em andamento (' + D.resumo.andamento + ')'], ['pendente', 'Sem resposta (' + D.resumo.pendente + ')'], ['alerta', 'Com ponto de atenção (' + D.resumo.alertas + ')']];
    return `<div class="gov-bl"><h3>Perguntas do questionário</h3><div class="sub">A resposta é a que foi dada no questionário. Cada pergunta traz o documento que a comprova e, quando há, o ponto a rever antes de enviar.</div>
      <div class="gp-sub">${fil.map(f => `<button class="${F === f[0] ? 'on' : ''}" aria-pressed="${F === f[0]}" onclick="GOVP.filtrar('${f[0]}')">${esc(f[1])}</button>`).join('')}</div>
      ${L.length ? L.map(q => { const cab = q.bloco !== bloco ? `<div class="gp-bloco">${esc(bloco = q.bloco)}</div>` : ''; const docs = q.docs.map(id => D.docs.find(d => d.id === id));
        return cab + `<div class="gp-q"><div class="gp-q1"><b>${esc(q.pergunta)}</b>${selo(q)}</div>${q.justificativa ? `<div class="gp-j">Justificativa dada: ${esc(q.justificativa)}</div>` : ''}${q.alerta ? `<div class="gp-al"><b>Ponto de atenção:</b> ${esc(q.alerta)}</div>` : ''}
          ${docs.map(d => `<div class="gp-dl"><span style="font-size:11.5px;align-self:center;flex:1 1 200px;">📄 ${esc(d.titulo)} <span class="gp-st" style="color:${d.aprovado_em ? COR.sim : COR.andamento}">${d.aprovado_em ? '· aprovado' : '· minuta'}</span></span>${botoesDoc(d, 1)}</div>`).join('')}</div>`; }).join('') : vz('Nenhuma pergunta neste filtro.')}</div>`;
  }
  function documentos(D) {
    return `<div class="gov-bl"><h3>Documentos e matrizes</h3><div class="sub">${D.resumo.docs} documentos, ${D.resumo.docs_aprovados} aprovados. São minutas preenchidas com os dados da empresa; o que falta sai destacado em amarelo. Aprovar grava a data e quem aprovou no cabeçalho.</div>
      <div class="gp-dl" style="margin:0 0 12px"><button class="gp-b p" ${P.baixando === 'dossiedoc' ? 'disabled' : ''} onclick="GOVP.baixar('dossie','doc')">⬇ Baixar o dossiê completo (um arquivo Word)</button></div>
      <div class="gp-docs">${D.docs.map(d => `<div class="gp-doc"><b>${esc(d.titulo)}</b><small>${esc(d.resumo)}</small><span class="gp-st" style="color:${d.aprovado_em ? COR.sim : COR.andamento}">${d.aprovado_em ? '● Aprovado em ' + br(d.aprovado_em) + (d.aprovado_por ? ' por ' + esc(d.aprovado_por) : '') : '▲ Minuta, pendente de aprovação'}</span>
        <div class="gp-dl">${botoesDoc(d)}<button class="gp-b" onclick="GOVP.aprovar('${d.id}',${d.aprovado_em ? 'false' : 'true'})">${d.aprovado_em ? 'Voltar a minuta' : 'Aprovar'}</button></div></div>`).join('')}</div></div>`;
  }
  function empresa(D) {
    return `<div class="gov-bl"><h3>Dados da empresa nos documentos</h3><div class="sub">${D.cfg_faltando.length ? 'Faltam ' + D.cfg_faltando.length + ' campos. Enquanto estiverem vazios, os documentos saem com “[preencher: …]” no lugar.' : 'Todos os campos preenchidos.'} Preencha só o que for verdade hoje: datas de treinamento e de teste de invasão entram nos documentos como evidência.</div>
      <div class="gp-cfg">${D.cfg_campos.map(c => `<label>${esc(c.rotulo)}<input data-gp-cfg="${c.campo}" value="${esc(D.cfg[c.campo] || '')}" placeholder="${esc(c.padrao || '')}" maxlength="200"></label>`).join('')}</div>
      <div class="gp-dl" style="margin-top:12px"><button class="gp-b p" ${P.salvando ? 'disabled' : ''} onclick="GOVP.cfgSalvar()">${P.salvando ? 'Salvando…' : 'Salvar dados'}</button></div></div>`;
  }
  function acoes(D) {
    return `<div class="gov-bl"><h3>Plano de ação</h3><div class="sub">${D.resumo.acoes} ações: ${D.resumo.acoes_concluidas} concluídas${D.resumo.acoes_atrasadas ? ', ' + D.resumo.acoes_atrasadas + ' atrasadas' : ''}. Os prazos são sugestão: ajuste responsável, prazo e situação; cada mudança é salva na hora.</div>
      <div class="gp-ac">${tabela([['#'], ['Ação'], ['Responsável'], ['Prazo'], ['Situação'], ['Observação']], D.acoes.map(a => `<tr><td>${esc(a.id.toUpperCase())}</td><td style="min-width:230px">${esc(a.titulo)}${a.atrasada ? ' <span class="at">· atrasada</span>' : ''}<div style="font-size:10.5px;color:var(--t3)">prioridade ${esc(a.prioridade)}${a.concluida_em ? ' · concluída em ' + br(a.concluida_em) : ''}</div></td>
        <td style="min-width:130px"><input aria-label="Responsável da ação ${a.id}" value="${esc(a.dono)}" maxlength="80" onchange="GOVP.acao('${a.id}','dono',this.value)"></td><td><input aria-label="Prazo da ação ${a.id}" type="date" value="${esc(a.prazo)}" onchange="GOVP.acao('${a.id}','prazo',this.value)"></td>
        <td style="min-width:120px"><select aria-label="Situação da ação ${a.id}" onchange="GOVP.acao('${a.id}','status',this.value)">${['a fazer', 'em andamento', 'concluída'].map(s => `<option${a.status === s ? ' selected' : ''}>${s}</option>`).join('')}</select></td>
        <td style="min-width:150px"><input aria-label="Observação da ação ${a.id}" value="${esc(a.obs)}" maxlength="300" onchange="GOVP.acao('${a.id}','obs',this.value)"></td></tr>`))}</div>
      <div class="gp-dl" style="margin-top:10px"><button class="gp-b" onclick="GOVP.baixar('plano','doc')">⬇ Plano em Word</button><button class="gp-b" onclick="GOVP.baixar('plano','csv')">⬇ Plano em planilha</button></div></div>`;
  }
  function previaHtml() {
    const d = P.previa; if (!d) return ''; const mk = s => esc(s).replace(/\[preencher: [^\]]+\]/g, m => '<mark>' + m + '</mark>');
    const bl = b => { const [k, v] = b; return k === 'h' ? '<h3>' + esc(v) + '</h3>' : k === 'p' ? '<p>' + mk(v) + '</p>' : k === 'ul' || k === 'ol' ? '<' + k + '>' + v.map(i => '<li>' + mk(i) + '</li>').join('') + '</' + k + '>'
      : '<div class="rol"><table><thead><tr>' + v.cab.map(x => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' + v.linhas.map(l => '<tr>' + l.map(x => '<td>' + mk(x) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>'; };
    return `<div class="gp-pv" role="dialog" aria-modal="true" aria-label="${esc(d.titulo)}" onclick="if(event.target===this)GOVP.fechar()"><div><div class="tp"><div><h2>${esc(d.titulo)}</h2><div style="font-size:11.5px;color:#555">${esc(d.empresa)} · versão ${esc(d.versao)} · <b>${esc(d.situacao)}</b></div></div><button class="gp-b" style="color:#111;background:#f1f1f1" onclick="GOVP.fechar()">Fechar ✕</button></div>
      ${d.pendencias.length ? `<p style="background:#fff3a3;padding:6px 9px;border-radius:6px;font-size:12px"><b>Falta preencher ${d.pendencias.length} ponto(s)</b> destacados em amarelo. Preencha em “Dados da empresa”.</p>` : ''}${d.blocos.map(bl).join('')}</div></div>`;
  }
  function vista() {
    css(); if (P.erro && !P.D) return `<div class="gov-bl"><h3>Não consegui carregar os documentos de privacidade</h3><div style="color:var(--red,#e5484d);margin:6px 0 10px;">${esc(P.erro)}</div><button class="btn btn-p" onclick="GOVP.recarregar()">Tentar de novo</button></div>`;
    if (!P.D) { carregar(); return vz('Lendo perguntas, documentos e ações…'); }
    const D = P.D, r = D.resumo, parte = { perguntas, documentos, acoes, empresa }[P.parte] || perguntas;
    const sub = [['perguntas', 'Perguntas e respostas'], ['documentos', 'Documentos para baixar'], ['acoes', 'Plano de ação'], ['empresa', 'Dados da empresa' + (D.cfg_faltando.length ? ' (' + D.cfg_faltando.length + ' em branco)' : '')]];
    return `<div class="gov-tiles"><div class="gov-tile"><i>Perguntas</i><b>${r.perguntas}</b><span>${r.sim} sim · ${r.andamento} em andamento</span></div>
      <div class="gov-tile"><i>Sem resposta</i><b style="color:${r.pendente ? COR.pendente : 'inherit'}">${r.pendente}</b><span>responder antes de enviar</span></div>
      <div class="gov-tile"><i>Pontos de atenção</i><b style="color:${r.alertas ? COR.andamento : 'inherit'}">${r.alertas}</b><span>respostas a rever</span></div>
      <div class="gov-tile"><i>Documentos</i><b>${r.docs_aprovados}/${r.docs}</b><span>aprovados pela Diretoria</span></div>
      <div class="gov-tile"><i>Ações</i><b>${r.acoes_concluidas}/${r.acoes}</b><span>${r.acoes_atrasadas ? r.acoes_atrasadas + ' atrasadas' : 'concluídas'}</span></div></div>
      <div class="gp-sub" role="tablist">${sub.map(s => `<button role="tab" aria-selected="${P.parte === s[0]}" class="${P.parte === s[0] ? 'on' : ''}" onclick="GOVP.ir('${s[0]}')">${esc(s[1])}</button>`).join('')}</div>
      ${parte(D)}<div style="font-size:10.5px;color:var(--t3);margin-bottom:8px">As minutas são um ponto de partida e não substituem a revisão do encarregado e da assessoria jurídica. Cada download fica registrado na trilha da Governança.</div>${previaHtml()}`;
  }

  async function baixar(id, formato) {
    P.baixando = id + formato; redesenhar();
    try { const a = (await api('priv_baixar', { id, formato })).arquivo; const blob = new Blob([a.conteudo], { type: a.mime }), url = URL.createObjectURL(blob), el = document.createElement('a');
      el.href = url; el.download = a.nome; document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      nota('Baixado: ' + a.nome + ((a.pendencias || []).length ? ' — ' + a.pendencias.length + ' ponto(s) a preencher' : '')); }
    catch (e) { nota('Não baixou: ' + e.message, 'error'); }
    P.baixando = ''; redesenhar();
  }
  async function previa(id) { try { P.previa = (await api('priv_previa', { id })).previa; redesenhar(); } catch (e) { nota('Não abriu: ' + e.message, 'error'); } }
  async function gravar(acao, dados, ok) { try { P.D = (await api(acao, dados)).privacidade; if (ok) nota(ok); } catch (e) { nota('Não salvou: ' + e.message, 'error'); } redesenhar(); }
  async function cfgSalvar() { const cfg = {}; document.querySelectorAll('[data-gp-cfg]').forEach(i => { cfg[i.dataset.gpCfg] = i.value; }); P.salvando = true; redesenhar(); await gravar('priv_cfg_salvar', { cfg }, 'Dados salvos: os documentos já saem preenchidos'); P.salvando = false; redesenhar(); }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && P.previa) { P.previa = null; redesenhar(); } });

  window.GOVP = { vista, baixar, previa, cfgSalvar, fechar: () => { P.previa = null; redesenhar(); }, ir: k => { P.parte = k; redesenhar(); }, filtrar: f => { P.filtro = f; redesenhar(); },
    recarregar: () => { P.D = null; P.erro = ''; redesenhar(); }, aprovar: (id, aprovar) => gravar('priv_doc_aprovar', { id, aprovar }, aprovar ? 'Documento aprovado' : 'Documento voltou a minuta'), acao: (id, campo, valor) => gravar('priv_acao_salvar', { id, [campo]: valor }, 'Ação atualizada') };
})();
