// v3.759 — GOVERNANÇA DE IA · tela única com os quatro blocos da governança (api/governanca.js · lib/governanca.js)
// Abas: Visão geral · Inventário e observabilidade · FinOps de IA · Segurança e acessos · Políticas e aprovações. Só administrador.
(function () {
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const nota = (m, t) => { try { toast(m, t || 'success'); } catch (_) {} };
  const nf = (n, d = 0) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const usd = v => v == null ? '—' : 'US$ ' + nf(v, 2);
  const tok = v => { const a = Number(v) || 0; return a >= 1e6 ? nf(a / 1e6, 1) + ' mi' : a >= 1e3 ? nf(a / 1e3) + ' mil' : nf(a); };
  const dh = s => s ? new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  const ha = s => { if (!s) return 'nunca'; const h = (Date.now() - Date.parse(s)) / 3600e3; return h < 1 ? 'há ' + Math.max(1, Math.round(h * 60)) + ' min' : h < 48 ? 'há ' + Math.round(h) + ' h' : 'há ' + Math.round(h / 24) + ' dias'; };
  const S = { aba: 'geral', D: null, carregando: false, erro: '', f: { tipo: '', area: '', saude: '', busca: '' }, t: { dias: 7, usuario: '', tipo: '', busca: '' }, trilha: null, mes: '' };
  // saúde: sempre ícone + palavra (não depende só de cor)
  const SAUDE = { ok: ['●', 'Rodando', 'var(--green,#19a974)'], falhou: ['■', 'Falhou', 'var(--red,#e5484d)'], parado: ['▲', 'Parado', 'var(--gold,#d9a400)'], atencao: ['▲', 'Atenção', 'var(--gold,#d9a400)'], rascunho: ['○', 'Rascunho', 'var(--t3)'], manual: ['◇', 'Sob pedido', 'var(--t2)'], desligado: ['○', 'Desligado', 'var(--t3)'] };
  const NIVEL = { grave: ['■', 'Grave', 'var(--red,#e5484d)'], aviso: ['▲', 'Atenção', 'var(--gold,#d9a400)'], info: ['●', 'Aviso', 'var(--t2)'] };
  const TIPO_EV = { acao: 'Ação', login: 'Entrou', login_falhou: 'Senha errada', acesso: 'Acesso', politica: 'Política', ia: 'IA' };
  const selo = (m, k) => { const s = m[k] || ['○', k || '—', 'var(--t3)']; return `<span style="color:${s[2]};white-space:nowrap;font-weight:600;">${s[0]} ${esc(s[1])}</span>`; };

  async function api(action, body = {}) {
    const r = await fetch('/api/governanca', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
    const d = await r.json().catch(() => ({ success: false, error: r.status === 504 ? 'Demorou demais — tente de novo' : 'HTTP ' + r.status }));
    if (d.success === false || !r.ok) throw new Error(d.error || 'falha'); return d;
  }
  function css() {
    if ($('govCss')) return; const st = document.createElement('style'); st.id = 'govCss';
    st.textContent = `.gov{font-size:12px;min-width:0;}.gov-abas{display:flex;gap:2px;overflow-x:auto;border-bottom:1px solid var(--bd);margin-bottom:14px;scrollbar-width:thin;}
.gov-aba{flex:0 0 auto;background:none;border:0;border-bottom:3px solid transparent;color:var(--t2);font:600 12px Montserrat,var(--B),sans-serif;padding:9px 13px;cursor:pointer;white-space:nowrap;}.gov-aba.on{color:var(--t1);border-bottom-color:var(--acc,#4f7cff);}.gov-aba:focus-visible,.gov button:focus-visible,.gov a:focus-visible{outline:2px solid var(--acc,#4f7cff);outline-offset:2px;}
.gov-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:10px;margin-bottom:14px;}.gov-tile{background:var(--bg2);border:1px solid var(--bd);border-radius:10px;padding:11px 13px;min-width:0;}.gov-tile i{font-style:normal;font-size:10.5px;color:var(--t2);display:block;}.gov-tile b{font-size:21px;font-family:var(--H);display:block;margin:3px 0 1px;}.gov-tile span{font-size:10.5px;color:var(--t3);}
.gov-bl{background:var(--bg2);border:1px solid var(--bd);border-radius:10px;padding:13px 15px;margin-bottom:14px;min-width:0;}.gov-bl h3{font:700 13px var(--H);margin:0 0 3px;}.gov-bl .sub{font-size:10.5px;color:var(--t3);margin-bottom:9px;}
.gov-rol{overflow-x:auto;}.gov-t{width:100%;border-collapse:collapse;font-size:11.5px;}.gov-t th{text-align:left;font-weight:700;color:var(--t2);padding:6px 8px;border-bottom:1px solid var(--bd);white-space:nowrap;font-size:10.5px;}.gov-t td{padding:6px 8px;border-bottom:1px solid var(--bd);vertical-align:top;}.gov-t td.n,.gov-t th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;}.gov-t tr:last-child td{border-bottom:0;}
.gov-fil{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center;}.gov-fil select,.gov-fil input{font-size:11.5px;width:auto;margin:0;}
.gov-al{display:flex;gap:10px;padding:8px 0;border-bottom:1px solid var(--bd);align-items:flex-start;}.gov-al:last-child{border-bottom:0;}.gov-al div{flex:1;min-width:0;line-height:1.5;}.gov-al small{color:var(--t3);display:block;}
.gov-bar{height:10px;background:var(--bg3,rgba(127,127,127,.18));border-radius:5px;overflow:hidden;margin:6px 0;}.gov-bar i{display:block;height:100%;border-radius:5px;}
.gov-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;}.gov-2 .gov-bl{margin-bottom:0;}.gov-2{margin-bottom:14px;}
.gov-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;}.gov-form label{display:block;font-size:11px;font-weight:600;margin-bottom:4px;}.gov-form small{display:block;color:var(--t3);font-size:10px;margin-top:3px;line-height:1.4;}.gov-form input,.gov-form select{width:100%;margin:0;}
.gov-vz{color:var(--t3);padding:16px 4px;font-size:11.5px;}.gov-pill{display:inline-block;border:1px solid var(--bd);border-radius:20px;padding:1px 8px;font-size:10px;color:var(--t2);white-space:nowrap;}
.gov svg{display:block;width:100%;height:auto;}`;
    document.head.appendChild(st);
  }
  const ABAS = [['geral', 'Visão geral'], ['processos', 'Processos'], ['dados', 'Dados'], ['lgpd', 'LGPD'], ['priv', 'Privacidade (documentos)'], ['iaresp', 'IA responsável'], ['seguranca', 'Segurança e ameaças'], ['logs', 'Logs e erros'], ['inventario', 'Inventário'], ['finops', 'FinOps de IA'], ['politicas', 'Políticas e alertas'], ['chat', '🤖 IA de Governança']];
  const vz = t => `<div class="gov-vz">${esc(t)}</div>`;
  const tabela = (cab, linhas, vazio) => linhas.length ? `<div class="gov-rol"><table class="gov-t"><thead><tr>${cab.map(c => `<th${c[1] ? ' class="n"' : ''}>${esc(c[0])}</th>`).join('')}</tr></thead><tbody>${linhas.join('')}</tbody></table></div>` : vz(vazio || 'Nada para mostrar.');

  // ── VISÃO GERAL ──
  function geral(D) {
    const r = D.resumo, f = D.finops, ia = D.ia;
    const tile = (i, b, s) => `<div class="gov-tile"><i>${esc(i)}</i><b>${b}</b><span>${s}</span></div>`;
    return `<div class="gov-tiles">
      ${tile('Chave geral da IA', ia ? (ia.ligada ? 'Ligada' : 'Desligada') : '—', ia && ia.desde ? 'desde ' + dh(ia.desde) + (ia.por ? ' · ' + esc(ia.por) : '') : 'estado não lido')}
      ${tile('Agentes publicados', r.publicados + ' de ' + r.agentes, r.robos + ' robôs · ' + r.rotinas + ' rotinas agendadas')}
      ${tile('Falhas e parados', r.falhas + ' · ' + r.parados, 'falharam · estão parados')}
      ${tile('Gasto de IA no mês', usd(r.gasto_mes), r.orcamento > 0 ? nf(r.pct_orcamento, 1) + '% do orçamento de ' + usd(r.orcamento) : 'sem orçamento definido')}
      ${D.logs ? tile('Erros no log', D.logs.total, D.logs.graves + ' tipo(s) grave(s) · ' + D.logs.hoje + ' hoje · 14 dias') : ''}
      ${D.invasao ? tile('Análise de invasão', ({ normal: '● Normal', atencao: '▲ Atenção', ataque_em_curso: '■ Ataque em curso', invasao_provavel: '■ Invasão provável' })[D.invasao.nivel] || '—', D.invasao.graves + ' grave(s) e ' + D.invasao.avisos + ' aviso(s) em 14 dias') : ''}
      ${tile('Postura de segurança', r.postura + '%', D.seguranca.postura.ok + ' de ' + D.seguranca.postura.total + ' checagens em ordem')}
      ${tile('Aprovações pendentes', r.aprovacoes, r.usuarios_ativos + ' usuário(s) ativo(s)')}
      ${tile('Processos com problema', (r.processos_problema ?? 0) + ' de ' + (r.processos_total ?? 0), 'erro, parada ou emergência')}
      ${tile('Dados com sujeira', r.dados_sujos ?? 0, 'cargas e tabelas fora das regras')}
      ${tile('LGPD', (r.lgpd_nota ?? 0) + '%', 'checagens de adequação em ordem')}
      ${tile('IA responsável', r.ia_achados ?? 0, 'achados de alucinação, ética ou vazamento (30 dias)')}
      ${tile('Nível de ameaça', ({ baixo: 'Baixo', moderado: 'Moderado', alto: 'Alto' })[r.ameaca_nivel] || '—', 'acessos negados e tentativas de invasão')}</div>
      <div class="gov-bl"><h3>O que pede atenção agora</h3><div class="sub">Do mais grave ao mais leve. Cada linha diz onde resolver.</div>
        ${D.alertas.length ? D.alertas.map(a => `<div class="gov-al">${selo(NIVEL, a.nivel)}<div>${esc(a.texto)}${a.acao ? `<small>Onde: ${esc(a.acao)}</small>` : ''}</div></div>`).join('') : vz('Nenhum alerta: agentes rodando, gasto dentro do orçamento e checagens de segurança em ordem.')}</div>
      ${D.erros.length ? `<div class="gov-bl"><h3>Leituras que falharam</h3><div class="sub">Estes blocos ficaram incompletos nesta carga.</div>${D.erros.map(e => `<div class="gov-al"><div>${esc(e)}</div></div>`).join('')}</div>` : ''}`;
  }
  // ── INVENTÁRIO ──
  function inventario(D) {
    const I = D.inventario, F = S.f, b = F.busca.toLowerCase();
    const L = I.filter(i => (!F.tipo || i.tipo === F.tipo) && (!F.area || i.area === F.area) && (!F.saude || i.saude === F.saude) && (!b || (i.nome + ' ' + i.dono + ' ' + i.area).toLowerCase().includes(b)));
    const areas = [...new Set(I.map(i => i.area))].sort(), op = (v, t, sel) => `<option value="${esc(v)}"${sel === v ? ' selected' : ''}>${esc(t)}</option>`;
    const TP = { agente: 'ATLAS', robo: 'Robô', rotina: 'Rotina' };
    return `<div class="gov-bl"><h3>Tudo o que roda com IA ou sozinho no sistema</h3><div class="sub">${I.length} itens: agentes, relatórios e análises do ATLAS, robôs que gastam IA e rotinas agendadas. Um agente só roda sozinho depois de publicado.</div>
      <div class="gov-fil"><select class="fsel" aria-label="Tipo" onchange="GOV.filtro('tipo',this.value)">${op('', 'Todos os tipos', F.tipo)}${op('agente', 'Agentes do ATLAS', F.tipo)}${op('robo', 'Robôs', F.tipo)}${op('rotina', 'Rotinas agendadas', F.tipo)}</select>
        <select class="fsel" aria-label="Área" onchange="GOV.filtro('area',this.value)">${op('', 'Todas as áreas', F.area)}${areas.map(a => op(a, a, F.area)).join('')}</select>
        <select class="fsel" aria-label="Saúde" onchange="GOV.filtro('saude',this.value)">${op('', 'Qualquer saúde', F.saude)}${Object.keys(SAUDE).map(k => op(k, SAUDE[k][1], F.saude)).join('')}</select>
        <input class="fi" type="search" aria-label="Buscar" placeholder="Buscar por nome ou dono" value="${esc(F.busca)}" oninput="GOV.filtro('busca',this.value,true)">
        <span style="color:var(--t3);font-size:10.5px;">${L.length} de ${I.length}</span></div>
      <div id="govInvT">${invTabela(L, TP)}</div>
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;"><button class="btn btn-g" onclick="nav('s0assuntos')">Abrir o ATLAS (agentes)</button><button class="btn btn-g" onclick="nav('s1robos')">Abrir Robôs e custo de IA</button></div></div>`;
  }
  function invTabela(L, TP) {
    return tabela([['Nome'], ['Tipo'], ['Área'], ['Dono'], ['Estado'], ['Quando roda'], ['Última execução'], ['Saúde']], L.map(i => `<tr><td style="max-width:320px;">${esc(i.nome)}${i.modelo ? `<div style="color:var(--t3);font-size:10px;">${esc(i.modelo)}${i.custo_7d_dia ? ' · ' + usd(i.custo_7d_dia) + '/dia (7 dias)' : ''}</div>` : ''}</td><td><span class="gov-pill">${esc(TP[i.tipo])}</span></td><td>${esc(i.area)}</td><td>${esc(i.dono)}</td><td>${esc(i.estado)}</td><td>${esc(i.agenda || '—')}</td><td title="${esc(dh(i.ultima))}">${i.tipo === 'rotina' ? '<span style="color:var(--t3)">não registrada</span>' : esc(ha(i.ultima))}</td><td>${i.tipo === 'rotina' ? '<span style="color:var(--t3)">—</span>' : selo(SAUDE, i.saude)}${i.motivo ? `<div style="color:var(--t3);font-size:10px;max-width:260px;">${esc(i.motivo)}</div>` : ''}</td></tr>`), 'Nenhum item com esses filtros.');
  }
  // ── FINOPS ──
  function barrasDia(dias) {
    if (!dias.length) return vz('Sem chamadas de IA registradas neste mês.');
    const W = 760, H = 170, L = 46, B = 22, T = 14, pw = W - L - 8, ph = H - T - B, mx = Math.max(0.01, ...dias.map(d => d.custo)), gw = pw / dias.length, bw = Math.max(3, Math.min(26, gw - 3));
    const y = v => T + ph - v / mx * ph; let g = '';
    [0, mx / 2, mx].forEach(v => { g += `<line x1="${L}" x2="${W - 8}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--bd)" stroke-width="1"/><text x="${L - 5}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--t3)">${nf(v, 2)}</text>`; });
    dias.forEach((d, i) => { const x = L + gw * i + (gw - bw) / 2; g += `<rect x="${x.toFixed(1)}" y="${y(d.custo).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, T + ph - y(d.custo)).toFixed(1)}" rx="2" fill="var(--acc,#4f7cff)"><title>${esc(d.dia.split('-').reverse().join('/') + ': ' + usd(d.custo) + ' · ' + d.n + ' chamadas')}</title></rect>`;
      if (dias.length <= 16 || i % Math.ceil(dias.length / 16) === 0) g += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="var(--t3)">${d.dia.slice(8)}</text>`; });
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Custo de IA por dia, em dólares">${g}</svg>`;
  }
  function finops(D) {
    const f = D.finops, cor = f.estado === 'estourado' ? 'var(--red,#e5484d)' : f.estado === 'alerta' || f.estado === 'vai_estourar' ? 'var(--gold,#d9a400)' : 'var(--green,#19a974)';
    const EST = { sem_orcamento: 'Sem orçamento definido: não há alerta nem teto. Defina em Políticas.', ok: 'Dentro do orçamento.', vai_estourar: 'No ritmo atual o mês fecha acima do orçamento (' + nf(f.pct_previsto, 1) + '%).', alerta: 'Passou do nível de alerta (' + f.alerta_pct + '% do orçamento).', estourado: f.bloqueando ? 'Orçamento atingido: as chamadas de IA estão BLOQUEADAS.' : 'Orçamento ultrapassado (a política está em "só avisar").' };
    const lin = (nome, o, extra) => `<tr><td>${esc(nome)}${extra || ''}</td><td class="n">${nf(o.n)}</td><td class="n">${tok(o.tokens)}</td><td class="n">${o.parcial && !o.custo ? 'sem preço' : usd(o.custo) + (o.parcial ? ' *' : '')}</td></tr>`;
    const cab = n => [[n], ['Chamadas', 1], ['Tokens', 1], ['Custo', 1]];
    return `<div class="gov-fil"><label for="govMes" style="font-weight:600;">Mês</label><select class="fsel" id="govMes" onchange="GOV.mes(this.value)">${(f.meses.length ? f.meses : [f.mes]).map(m => `<option value="${esc(m)}"${m === f.mes ? ' selected' : ''}>${esc(String(m).split('-').reverse().join('/'))}</option>`).join('')}</select></div>
      <div class="gov-tiles">
        <div class="gov-tile"><i>Gasto no mês</i><b>${usd(f.gasto)}</b><span>${nf(f.chamadas)} chamadas · ${tok(f.tokens)} tokens</span></div>
        <div class="gov-tile"><i>Previsão de fechamento</i><b>${f.previsao == null ? '—' : usd(f.previsao)}</b><span>${f.previsao == null ? 'só para o mês corrente' : 'mantendo o ritmo dos dias já passados'}</span></div>
        <div class="gov-tile"><i>Orçamento do mês</i><b>${f.orcamento > 0 ? usd(f.orcamento) : 'não definido'}</b><span>${f.orcamento > 0 ? nf(f.pct, 1) + '% usado · ao estourar: ' + (f.ao_estourar === 'bloquear' ? 'bloquear a IA' : 'só avisar') : 'defina em Políticas'}</span></div></div>
      <div class="gov-bl"><h3>Orçamento</h3><div class="gov-bar"><i style="width:${Math.min(100, f.pct || 0)}%;background:${cor};"></i></div><div style="color:var(--t2);">${esc(EST[f.estado])}</div>
        <div class="sub" style="margin:6px 0 0;">Custo estimado pela tabela de preços dos modelos, em dólares. ${f.parcial ? 'Linhas com * incluem modelo sem preço cadastrado: só os tokens foram contados.' : ''}</div></div>
      <div class="gov-bl"><h3>Custo por dia (US$)</h3>${barrasDia(f.por_dia)}</div>
      <div class="gov-2"><div class="gov-bl"><h3>Por área</h3>${tabela([['Área'], ['Chamadas', 1], ['Tokens', 1], ['Custo', 1], ['% do mês', 1]], f.por_area.map(a => `<tr><td>${esc(a.area)}</td><td class="n">${nf(a.n)}</td><td class="n">${tok(a.tokens)}</td><td class="n">${usd(a.custo)}</td><td class="n">${a.pct == null ? '—' : nf(a.pct, 1) + '%'}</td></tr>`), 'Sem uso no mês.')}</div>
        <div class="gov-bl"><h3>Por modelo</h3>${tabela(cab('Modelo'), f.por_modelo.map(m => lin(m.modelo, m)), 'Sem uso no mês.')}</div></div>
      <div class="gov-bl"><h3>As 15 origens que mais gastam</h3><div class="sub">Origem = tela ou rotina que fez a chamada.</div>${tabela(cab('Origem'), f.por_origem.map(o => lin(o.origem, o, ` <span class="gov-pill">${esc(o.area)}</span>`)), 'Sem uso no mês.')}
        <div style="margin-top:10px;"><button class="btn btn-g" onclick="nav('s1robos')">Ligar, desligar ou trocar o modelo dos robôs</button></div></div>`;
  }
  // ── SEGURANÇA ──
  function trilhaTabela(T) {
    return tabela([['Quando'], ['Quem'], ['O quê'], ['Rota e ação'], ['Detalhe']], T.eventos.map(e => `<tr><td style="white-space:nowrap;">${esc(dh(e.em))}</td><td>${esc(e.u)}</td><td>${e.t === 'login_falhou' ? selo(NIVEL, 'aviso').replace('Atenção', TIPO_EV[e.t]) : esc(TIPO_EV[e.t] || e.t)}</td><td style="font-family:var(--M,monospace);font-size:10.5px;">${esc(e.o)}</td><td>${esc(e.d || '')}</td></tr>`), 'Nenhum evento registrado neste período. A trilha começou a gravar na versão 3.759.');
  }
  function seguranca(D) {
    const s = D.seguranca, p = s.postura, A = s.acessos, T = S.trilha || s.trilha, t = S.t;
    const op = (v, x, sel) => `<option value="${esc(v)}"${String(sel) === String(v) ? ' selected' : ''}>${esc(x)}</option>`;
    return (window.GOVX ? GOVX.ameacas(D) : '') + `<div class="gov-2"><div class="gov-bl"><h3>Postura: ${p.nota}%</h3><div class="sub">${p.ok} de ${p.total} checagens de configuração em ordem.</div>
        ${p.itens.map(c => `<div class="gov-al">${c.ok ? '<span style="color:var(--green,#19a974);font-weight:700;">✓ Em ordem</span>' : selo(NIVEL, c.grave ? 'grave' : 'aviso')}<div>${esc(c.nome)}${c.fazer ? `<small>${esc(c.fazer)}</small>` : ''}</div></div>`).join('')}
        <div style="margin-top:10px;"><button class="btn btn-g" onclick="nav('qa')">Abrir o Agente de QA e Segurança</button></div></div>
      <div class="gov-bl"><h3>Integrações conectadas</h3><div class="sub">Mostra só se a chave existe nas variáveis de ambiente. O valor nunca aparece aqui.</div>
        ${tabela([['Integração'], ['Tipo'], ['Situação']], s.integracoes.map(i => `<tr><td>${esc(i.nome)}</td><td>${esc(i.tipo)}</td><td>${i.conectada ? '<span style="color:var(--green,#19a974);font-weight:600;">✓ Conectada</span>' : i.parcial ? selo(NIVEL, 'aviso').replace('Atenção', 'Incompleta') : '<span style="color:var(--t3);">○ Não configurada</span>'}</td></tr>`))}</div></div>
      <div class="gov-bl"><h3>Quem acessa o quê</h3><div class="sub">${A.ativos} usuário(s) ativo(s), ${A.admins} administrador(es). O que cada perfil enxerga é definido em Perfis.</div>
        ${tabela([['Login'], ['Nome'], ['Perfil'], ['Telas', 1], ['Último acesso'], ['Sinal']], A.usuarios.map(u => `<tr><td>${esc(u.login)}</td><td>${esc(u.nome)}</td><td>${esc(u.perfil)}${u.admin ? ' <span class="gov-pill">admin</span>' : ''}</td><td class="n">${esc(u.telas)}</td><td title="${esc(dh(u.ultimo_login))}">${esc(ha(u.ultimo_login))}</td><td>${u.sinal ? selo(NIVEL, 'aviso').replace('Atenção', esc(u.sinal)) : ''}${u.trocar_senha ? ' <span class="gov-pill">senha provisória</span>' : ''}</td></tr>`), 'Nenhum usuário cadastrado (login desligado).')}
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;"><button class="btn btn-g" onclick="nav('s0usuarios')">Gerir usuários</button><button class="btn btn-g" onclick="nav('s0perfis')">Gerir perfis e telas</button></div></div>
      <div class="gov-bl"><h3>Trilha de auditoria</h3><div class="sub">Quem fez o quê: ações que mudam algo, logins e senhas erradas. Guarda hora, usuário e a rota com a ação; nunca o conteúdo, senha ou IP.</div>
        <div class="gov-fil"><select class="fsel" aria-label="Período" onchange="GOV.trilha('dias',this.value)">${[1, 7, 30, 90].map(d => op(d, d === 1 ? 'Hoje' : 'Últimos ' + d + ' dias', t.dias)).join('')}</select>
          <select class="fsel" aria-label="Usuário" onchange="GOV.trilha('usuario',this.value)">${op('', 'Todos os usuários', t.usuario)}${A.usuarios.map(u => op(u.login, u.login, t.usuario)).join('')}</select>
          <select class="fsel" aria-label="Tipo de evento" onchange="GOV.trilha('tipo',this.value)">${op('', 'Todos os tipos', t.tipo)}${Object.keys(TIPO_EV).map(k => op(k, TIPO_EV[k], t.tipo)).join('')}</select>
          <input class="fi" type="search" aria-label="Buscar na trilha" placeholder="Buscar rota ou ação" value="${esc(t.busca)}" onchange="GOV.trilha('busca',this.value)">
          <button class="btn btn-g" onclick="GOV.csv()">Baixar CSV</button><span style="color:var(--t3);font-size:10.5px;">${T.total ?? T.eventos.length} evento(s)${(T.resumo || T).login_falhou ? ' · ' + (T.resumo || T).login_falhou + ' senha(s) errada(s)' : ''}</span></div>
        <div id="govTrT">${trilhaTabela(T)}</div></div>`;
  }
  // ── POLÍTICAS ──
  function politicas(D) {
    const P = D.politicas, e = P.editavel;
    return (window.GOVX ? GOVX.politicaObs(D) : '') + `<div class="gov-bl"><h3>Limites de gasto e de inatividade</h3><div class="sub">Valem para todo o sistema assim que salvar.${e.em ? ' Última mudança: ' + dh(e.em) + (e.por ? ' por ' + esc(e.por) : '') + '.' : ''}</div>
        <div class="gov-form">
          <div><label for="govOrc">Orçamento mensal de IA (US$)</label><input class="fi" id="govOrc" type="number" min="0" step="10" value="${e.orcamento_usd}"><small>0 = sem orçamento (sem alerta e sem teto).</small></div>
          <div><label for="govAl">Avisar ao chegar em (%)</label><input class="fi" id="govAl" type="number" min="10" max="100" step="5" value="${e.alerta_pct}"><small>Vira alerta na Visão geral.</small></div>
          <div><label for="govEst">Ao atingir o orçamento</label><select class="fsel" id="govEst"><option value="avisar"${e.ao_estourar === 'avisar' ? ' selected' : ''}>Só avisar</option><option value="bloquear"${e.ao_estourar === 'bloquear' ? ' selected' : ''}>Bloquear as chamadas de IA</option></select><small>Bloquear para todos os agentes e telas que usam IA até o mês virar ou o orçamento subir. Leva até 5 minutos para valer.</small></div>
          <div><label for="govPar">Agente diário "parado" depois de (horas)</label><input class="fi" id="govPar" type="number" min="6" max="720" value="${e.agente_parado_horas}"><small>Sem rodar por esse tempo, aparece como parado.</small></div>
          <div><label for="govIn">Usuário "inativo" depois de (dias)</label><input class="fi" id="govIn" type="number" min="7" max="365" value="${e.inativo_dias}"><small>Sem entrar por esse tempo, aparece em Segurança.</small></div>
        </div><div style="margin-top:12px;"><button class="btn btn-p" id="govSalvar" onclick="GOV.salvar()">Salvar limites</button></div></div>
      <div class="gov-bl"><h3>Aguardando a sua aprovação</h3><div class="sub">Ações que a IA propôs. Nada acontece sem aprovação; aprovar ou rejeitar é no Kanban de Ações do sistema.</div>
        ${tabela([['Ação'], ['O que executa'], ['Impacto'], ['Proposta em'], ['Por quê']], P.pendentes.map(a => `<tr><td>${esc(a.titulo)}</td><td>${esc(a.tipo)}</td><td>${esc(a.impacto)}</td><td style="white-space:nowrap;">${esc(dh(a.criado_em))}</td><td style="max-width:340px;">${esc(a.porque)}</td></tr>`), 'Nenhuma ação aguardando aprovação.')}
        <div style="margin-top:10px;"><button class="btn btn-g" onclick="nav('${ACOES_PG}')">Abrir o Kanban de Ações do sistema</button></div></div>
      <div class="gov-2"><div class="gov-bl"><h3>O que o sistema pode executar depois de aprovado</h3><div class="sub">Lista fechada: a IA não executa nada fora dela.</div>
          ${tabela([['Tipo de ação'], ['O que faz'], ['Quem executa']], P.executores.map(x => `<tr><td>${esc(x.nome)}</td><td>${esc(x.ajuda)}</td><td>${x.auto ? 'o sistema, após aprovação' : 'uma pessoa (vira tarefa)'}</td></tr>`))}</div>
        <div class="gov-bl"><h3>Decisões recentes</h3><div class="sub">Registro do que foi aprovado, rejeitado ou falhou.</div>
          ${tabela([['Ação'], ['Resultado'], ['Quem'], ['Quando']], P.decisoes.map(a => `<tr><td>${esc(a.titulo)}${a.erro ? `<div style="color:var(--red,#e5484d);font-size:10px;">${esc(a.erro)}</div>` : ''}</td><td>${esc(a.status)}</td><td>${esc(a.por)}</td><td style="white-space:nowrap;">${esc(dh(a.em))}</td></tr>`), 'Ainda não há decisões registradas.')}</div></div>
      <div class="gov-bl"><h3>Regras que o código garante</h3><div class="sub">Não são configuráveis nesta tela: só mudam com uma nova versão do sistema.</div>
        ${tabela([['Área'], ['Regra'], ['Onde é garantida']], P.fixas.map(r => `<tr><td style="white-space:nowrap;">${esc(r.area)}</td><td>${esc(r.regra)}</td><td style="color:var(--t2);">${esc(r.onde)}</td></tr>`))}</div>`;
  }
  const ACOES_PG = 's1acoessis';
  const X = k => D => window.GOVX ? GOVX[k](D) : vz('Carregando…');
  const VISTA = { geral, inventario, finops, seguranca, politicas, processos: X('processos'), dados: X('dados'), lgpd: X('lgpd'), iaresp: X('iaresp'), chat: X('chat'), logs: X('logs'), priv: D => window.GOVP ? GOVP.vista(D) : vz('Carregando…') };

  function desenhar() {
    const box = $('govApp'); if (!box) return; css();
    const abas = `<div class="gov-abas" role="tablist">${ABAS.map(a => `<button class="gov-aba${S.aba === a[0] ? ' on' : ''}" role="tab" aria-selected="${S.aba === a[0]}" onclick="GOV.aba('${a[0]}')">${a[1]}</button>`).join('')}<span style="flex:1;"></span><button class="gov-aba" onclick="GOV.abrir(true)" title="Ler tudo de novo">↻ Atualizar</button></div>`;
    let corpo;
    if (S.erro) corpo = `<div class="gov-bl"><h3>Não consegui carregar a Governança</h3><div style="color:var(--red,#e5484d);margin:6px 0 10px;">${esc(S.erro)}</div><button class="btn btn-p" onclick="GOV.abrir(true)">Tentar de novo</button></div>`;
    else if (!S.D) corpo = vz('Lendo agentes, gasto de IA, acessos e políticas…');
    else corpo = VISTA[S.aba](S.D) + `<div style="color:var(--t3);font-size:10px;">Lido em ${dh(S.D.gerado_em)}.</div>`;
    box.innerHTML = `<div class="gov">${abas}${corpo}</div>`;
  }
  // v3.785: aba Privacidade (documentos) — public/governanca-priv-ui.js
  function carregarP() { return new Promise(ok => { if (window.GOVP) return ok(); const s = document.createElement('script'); s.src = '/governanca-priv-ui.js?v=' + encodeURIComponent(window.__ATX_BUILD_ID__ || Date.now()); s.onload = ok; s.onerror = () => { s.remove(); ok(); }; document.head.appendChild(s); }); }
  function carregarX() { return new Promise(ok => { if (window.GOVX) return ok(); const s = document.createElement('script'); s.src = '/governanca-obs-ui.js?v=' + encodeURIComponent(window.__ATX_BUILD_ID__ || Date.now()); s.onload = ok; s.onerror = () => { s.remove(); ok(); }; document.head.appendChild(s); }); }
  async function abrir(forcar) {
    desenhar(); if (S.carregando || (S.D && !forcar)) return; S.carregando = true; S.erro = ''; await carregarX(); await carregarP();
    try { const d = await api('painel', { mes: S.mes || undefined, dias: S.t.dias }); S.D = d.governanca; S.trilha = null; if (forcar && S.D) nota('Governança atualizada'); }
    catch (e) { S.erro = e.message; if (!S.D) S.D = null; }
    S.carregando = false; desenhar();
  }
  function aba(k) { S.aba = k; desenhar(); }
  function filtro(k, v, soTabela) { S.f[k] = v; if (!soTabela) return desenhar(); const F = S.f, b = F.busca.toLowerCase(), e = $('govInvT');
    if (e) e.innerHTML = invTabela(S.D.inventario.filter(i => (!F.tipo || i.tipo === F.tipo) && (!F.area || i.area === F.area) && (!F.saude || i.saude === F.saude) && (!b || (i.nome + ' ' + i.dono + ' ' + i.area).toLowerCase().includes(b))), { agente: 'ATLAS', robo: 'Robô', rotina: 'Rotina' }); }
  async function mes(m) { S.mes = m; S.D = null; await abrir(true); }
  async function trilha(k, v) { S.t[k] = v; try { const d = await api('trilha', S.t); S.trilha = d.trilha; desenhar(); } catch (e) { nota(e.message, 'error'); } }
  function csv() {
    const T = S.trilha || S.D?.seguranca.trilha; if (!T || !T.eventos.length) return nota('Não há eventos para baixar', 'error');
    const q = v => '"' + String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1") + '"';
    const txt = '\ufeff' + ['quando;usuario;tipo;rota_acao;detalhe', ...T.eventos.map(e => [e.em, e.u, TIPO_EV[e.t] || e.t, e.o, e.d || ''].map(q).join(';'))].join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.download = 'trilha-auditoria-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  async function salvar() {
    const v = id => $(id)?.value, b = { orcamento_usd: v('govOrc'), alerta_pct: v('govAl'), ao_estourar: v('govEst'), agente_parado_horas: v('govPar'), inativo_dias: v('govIn') };
    if (b.ao_estourar === 'bloquear' && !(Number(b.orcamento_usd) > 0)) return nota('Para bloquear, defina um orçamento maior que zero', 'error');
    if (b.ao_estourar === 'bloquear' && S.D.politicas.editavel.ao_estourar !== 'bloquear' && !confirm('Com "Bloquear", ao atingir US$ ' + b.orcamento_usd + ' no mês TODAS as chamadas de IA param (agentes, campanhas, chats) até o mês virar ou você aumentar o orçamento. Confirmar?')) return;
    const bt = $('govSalvar'); if (bt) { bt.disabled = true; bt.textContent = 'Salvando…'; }
    try { await api('politica_salvar', b); nota('Limites salvos'); S.D = null; await abrir(); } catch (e) { nota(e.message, 'error'); if (bt) { bt.disabled = false; bt.textContent = 'Salvar limites'; } }
  }
  // v3.763: ferramentas compartilhadas com as vistas novas (public/governanca-obs-ui.js)
  window.GOV = { abrir, aba, filtro, mes, trilha, csv, salvar, _h: { $, esc, nota, nf, usd, tok, dh, ha, vz, tabela, selo, SAUDE, NIVEL, api, S, desenhar, recarregar: async () => { S.D = null; S.carregando = false; await abrir(); } } };
})();
