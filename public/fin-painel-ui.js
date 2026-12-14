// v3.757 — DASHBOARD FINANCEIRO · PAINEL BI (cópia do Dashboard Financeiro no padrão "painel": faixa de título, filtros à esquerda,
// grade de gráficos no centro e rankings à direita, sobre azul-escuro). Não substitui nenhuma aba: é a aba "🖥 Painel BI".
// Dados: os mesmos do Dashboard (api/financeiro.js fin_v2: executiva, caixa, clientes) + painel_despesas (lib/fin-painel.js).
// Os filtros da esquerda mexem nos filtros do topo da página (fonte única do período e do regime). Gráficos em SVG, sem biblioteca.
(function () {
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const nf = (n, d = 0) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const R = v => v == null || !isFinite(v) ? '—' : (v < 0 ? '−' : '') + 'R$ ' + nf(Math.abs(v));
  const K = v => { if (v == null || !isFinite(v)) return '—'; const a = Math.abs(v), s = v < 0 ? '−' : ''; return a >= 1e6 ? s + nf(a / 1e6, a >= 1e7 ? 0 : 1) + ' mi' : a >= 1e3 ? s + nf(a / 1e3) + ' mil' : s + nf(a); };
  const dt = x => x ? String(x).split('-').reverse().join('/') : '';
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'], mesTxt = m => m ? MES[parseInt(String(m).substring(5, 7)) - 1] + '/' + String(m).substring(2, 4) : '';
  const COR = { a: '#3b8be0', b: '#a9d2ff', c: '#37c8a0', linha: '#ffffff', ruim: '#ff6b6b', bom: '#37c8a0', aviso: '#f5b942', eixo: 'rgba(255,255,255,.16)', txt: 'rgba(255,255,255,.72)' };
  const SEM = { verde: ['●', 'No alvo', COR.bom], amarelo: ['▲', 'Atenção', COR.aviso], vermelho: ['■', 'Exige ação', COR.ruim], cinza: ['○', 'Sem meta', 'rgba(255,255,255,.5)'] };
  const S = { seq: 0, atalho: '', grupo: '', D: {}, erro: {}, box: null };

  function css() {
    if ($('finpCss')) return; const st = document.createElement('style'); st.id = 'finpCss';
    st.textContent = `.finp{--fp-bg:#0a1730;--fp-pn:#071127;--fp-bd:rgba(120,160,230,.28);--fp-t:#fff;--fp-t2:rgba(255,255,255,.72);--fp-t3:rgba(255,255,255,.5);background:linear-gradient(160deg,#10254d 0%,#0a1730 45%,#0c1d3f 100%);color:var(--fp-t);border:1px solid var(--fp-bd);border-radius:16px;padding:12px;font-family:Montserrat,var(--B),sans-serif;}
.finp:fullscreen{overflow:auto;border-radius:0;}
.finp-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:4px 6px 12px;}
.finp-logo{font-weight:800;font-size:17px;letter-spacing:.5px;line-height:1;}.finp-logo small{display:block;font-weight:500;font-size:9px;color:var(--fp-t3);letter-spacing:0;margin-top:3px;}
.finp-tit{flex:1;min-width:220px;text-align:center;}.finp-tit b{display:block;font-size:19px;font-weight:700;}.finp-tit span{font-size:13.5px;font-weight:600;color:var(--fp-t2);}
.finp-ic{display:flex;gap:8px;}.finp-ic button{width:40px;height:40px;border-radius:50%;border:1px solid var(--fp-bd);background:rgba(255,255,255,.08);color:#fff;font-size:17px;cursor:pointer;}.finp-ic button:hover{background:rgba(255,255,255,.18);}
.finp-ic button:focus-visible,.finp-f button:focus-visible,.finp-lnk:focus-visible{outline:2px solid #a9d2ff;outline-offset:2px;}
.finp-corpo{display:grid;grid-template-columns:190px minmax(0,1fr);gap:12px;}
.finp-f{background:rgba(255,255,255,.07);border-radius:10px;padding:12px 10px;align-self:start;}
.finp-f label{display:block;font-size:12.5px;font-weight:600;margin:12px 0 4px;}.finp-f label:first-child{margin-top:0;}
.finp-f input,.finp-f select{width:100%;box-sizing:border-box;background:#fff;color:#0a1730;border:1px solid #9db4d8;border-radius:3px;padding:5px 6px;font:500 12px Montserrat,sans-serif;}
.finp-f .finp-2{display:grid;grid-template-columns:minmax(0,1fr);gap:4px;}
.finp-f button{display:block;width:100%;margin-top:5px;padding:5px 6px;border-radius:4px;border:1px solid rgba(255,255,255,.55);background:rgba(255,255,255,.16);color:#fff;font:500 12px Montserrat,sans-serif;cursor:pointer;}
.finp-f button.on{background:#fff;color:#0a1730;font-weight:700;}
.finp-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-bottom:10px;}
.finp-kpi{background:var(--fp-pn);border:1px solid var(--fp-bd);border-radius:8px;padding:8px 10px;min-width:0;}.finp-kpi i{font-style:normal;font-size:10.5px;color:var(--fp-t2);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}.finp-kpi b{font-size:17px;font-weight:700;display:block;margin:2px 0;}.finp-kpi span{font-size:10px;}
.finp-grade{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.05fr);gap:10px;}
.finp-col{display:grid;gap:10px;align-content:start;min-width:0;}
.finp-pn{color:#fff;background:var(--fp-pn);border:1px solid rgba(255,255,255,.06);border-radius:6px;padding:8px 10px 10px;min-width:0;}
.finp-ph{display:flex;gap:8px;align-items:flex-start;}.finp-ph div{flex:1;min-width:0;}.finp-ph b{font-size:11.5px;font-weight:600;display:block;}.finp-ph span{font-size:9.5px;color:var(--fp-t2);}
.finp-lnk{background:none;border:0;color:#fff;font:500 9.5px Montserrat,sans-serif;cursor:pointer;text-align:center;padding:0 2px;line-height:1.1;}.finp-lnk em{display:block;font-style:normal;font-size:13px;}
.finp-pn svg{display:block;width:100%;height:auto;margin-top:4px;}
.finp-leg{display:flex;gap:10px;flex-wrap:wrap;font-size:9.5px;color:var(--fp-t2);margin-top:4px;}.finp-leg i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px;vertical-align:-1px;}
.finp-vz{font-size:11px;color:var(--fp-t3);padding:26px 8px;text-align:center;}.finp-er{font-size:11px;color:#ffb4b4;padding:18px 8px;text-align:center;}
.finp-t{width:100%;border-collapse:collapse;font-size:10.5px;margin-top:6px;color:#fff;}.finp-t th,.finp-t td{color:inherit;}.finp-t th{background:rgba(255,255,255,.06);font-weight:700;padding:5px 6px;text-align:left;white-space:nowrap;}.finp-t td{padding:5px 6px;border-top:1px solid rgba(255,255,255,.06);}
.finp-t td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;}.finp-t .bar{display:block;height:11px;background:#2f7fd6;border-radius:1px;min-width:2px;}
.finp-t td.nm{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}.finp-rol{max-height:232px;overflow:auto;scrollbar-width:thin;}
.finp-av{font-size:10px;color:var(--fp-t3);margin-top:8px;}
@media(max-width:1180px){.finp-grade{grid-template-columns:minmax(0,1fr) minmax(0,1fr);}.finp-col.d{grid-column:1/-1;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));}}
@media(max-width:760px){.finp-corpo{grid-template-columns:minmax(0,1fr);}.finp-grade{grid-template-columns:minmax(0,1fr);}.finp-f{display:grid;grid-template-columns:1fr 1fr;gap:0 8px;}.finp-f label,.finp-f .finp-w{grid-column:1/-1;}.finp-tit b{font-size:16px;}.finp-tit span{font-size:12px;}}`;
    document.head.appendChild(st);
  }

  // ── gráficos ──
  function eixo(mx) { if (!(mx > 0)) return [0, 1]; const br = mx / 4, e = Math.pow(10, Math.floor(Math.log10(br))), n = br / e, p = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * e, t = []; for (let v = 0; v < mx + p * 0.999; v += p) t.push(v); return t; }
  // barras verticais (lado a lado ou empilhadas) + linha opcional + marcador opcional + rótulo em cima da barra
  function barras({ cats, series, empilhar, linha, marcador, rotulos }) {
    if (!cats.length) return '<div class="finp-vz">Sem dados neste período.</div>';
    const W = 520, H = 220, L = 44, Rg = 8, T = rotulos ? 18 : 10, B = 34, pw = W - L - Rg, ph = H - T - B, n = cats.length;
    const tot = i => empilhar ? series.reduce((s, x) => s + Math.max(0, x.v[i] || 0), 0) : Math.max(0, ...series.map(x => x.v[i] || 0));
    const extra = [...(linha ? linha.v : []), ...(marcador ? marcador.v : [])].filter(v => v != null && isFinite(v));
    const mx = Math.max(1, ...cats.map((_, i) => tot(i)), ...extra), mn = Math.min(0, ...extra), tk = eixo(mx), topo = tk[tk.length - 1];
    const tkN = mn < 0 ? eixo(-mn).slice(1).map(v => -v) : [], base = tkN.length ? tkN[tkN.length - 1] : 0, y = v => T + ph - (v - base) / (topo - base) * ph;
    const gw = pw / n, bw = Math.max(3, Math.min(34, (gw - 6) / (empilhar ? 1 : series.length))), passo = Math.ceil(n / 13);
    let g = [...tkN, ...tk].map(v => `<line x1="${L}" x2="${W - Rg}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${v === 0 ? 'rgba(255,255,255,.45)' : COR.eixo}" stroke-width="1"/><text x="${L - 5}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${COR.txt}">${K(v)}</text>`).join('');
    cats.forEach((c, i) => { const cx = L + gw * i + gw / 2; let acc = 0;
      series.forEach((s, k) => { const v = Math.max(0, s.v[i] || 0); if (!v) return; const x = empilhar ? cx - bw / 2 : cx - bw * series.length / 2 + bw * k, y1 = y(empilhar ? acc + v : v), h = y(empilhar ? acc : 0) - y1; acc += v;
        g += `<rect x="${(x + .5).toFixed(1)}" y="${y1.toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" fill="${s.cor}"><title>${esc(c + ' · ' + s.nome + ': ' + R(s.v[i]))}</title></rect>`; });
      if (rotulos && tot(i)) g += `<text x="${cx.toFixed(1)}" y="${(y(tot(i)) - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="#fff">${K(tot(i))}</text>`;
      if (marcador && marcador.v[i] != null) g += `<line x1="${(cx - gw * .38).toFixed(1)}" x2="${(cx + gw * .38).toFixed(1)}" y1="${y(marcador.v[i]).toFixed(1)}" y2="${y(marcador.v[i]).toFixed(1)}" stroke="${COR.aviso}" stroke-width="2.5"><title>${esc(c + ' · ' + marcador.nome + ': ' + R(marcador.v[i]))}</title></line>`;
      if (i % passo === 0) g += `<text x="${cx.toFixed(1)}" y="${H - B + 13}" text-anchor="end" font-size="9.5" fill="${COR.txt}" transform="rotate(-38 ${cx.toFixed(1)} ${H - B + 13})">${esc(c)}</text>`; });
    if (linha) { const pts = linha.v.map((v, i) => v == null ? null : [L + gw * i + gw / 2, y(v), v, cats[i]]).filter(Boolean);
      g += `<polyline fill="none" stroke="${COR.linha}" stroke-width="2" stroke-linejoin="round" points="${pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"/>` + pts.map(p => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="${p[2] < 0 ? COR.ruim : COR.linha}" stroke="#071127" stroke-width="1"><title>${esc(p[3] + ' · ' + linha.nome + ': ' + R(p[2]))}</title></circle>`).join(''); }
    const leg = [...series.map(s => `<span><i style="background:${s.cor}"></i>${esc(s.nome)}</span>`), linha ? `<span><i style="background:${COR.linha};height:2px;vertical-align:3px;"></i>${esc(linha.nome)}</span>` : '', marcador ? `<span><i style="background:${COR.aviso};height:3px;vertical-align:3px;"></i>${esc(marcador.nome)}</span>` : ''].join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.nome).join(', '))}">${g}</svg>` + (series.length > 1 || linha || marcador ? `<div class="finp-leg">${leg}</div>` : '');
  }
  // ranking em tabela: nome, valor, barra, e uma coluna final (variação ou participação)
  function ranking(cab, itens, ultima) {
    if (!itens.length) return '<div class="finp-vz">Sem dados neste período.</div>';
    const mx = Math.max(1, ...itens.map(i => Math.abs(i.v)));
    return `<div class="finp-rol"><table class="finp-t"><thead><tr>${cab.map((c, i) => `<th${i === 1 || i === 3 ? ' style="text-align:right"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>` + itens.map(i => `<tr${i.clique ? ` style="cursor:pointer" onclick="${i.clique}"` : ''}><td class="nm" title="${esc(i.rot)}">${esc(i.rot)}</td><td class="n">${R(i.v)}</td><td style="width:38%"><span class="bar" style="width:${Math.max(1, Math.abs(i.v) / mx * 100).toFixed(1)}%"></span></td><td class="n">${ultima(i)}</td></tr>`).join('') + '</tbody></table></div>';
  }
  const varTxt = (v, nova, subirRuim) => nova ? '<span style="color:var(--fp-t3)">nova</span>' : v == null ? '—' : `<span style="color:${v === 0 ? 'var(--fp-t3)' : (v > 0) === !!subirRuim ? COR.ruim : COR.bom}">${v > 0 ? '▲' : v < 0 ? '▼' : '→'}</span> ${(v > 0 ? '+' : '') + nf(v, 1)}%`;

  const pn = (id, tit, sub, det) => `<div class="finp-pn"><div class="finp-ph"><div><b>${esc(tit)}</b><span id="${id}_s">${esc(sub)}</span></div>${det ? `<button class="finp-lnk" onclick="${det}" title="Abrir o detalhe"><em>▶</em>Detalhe</button>` : ''}</div><div id="${id}"><div class="finp-vz">Carregando…</div></div></div>`;
  const por = (id, html, sub) => { const e = $(id); if (e) e.innerHTML = html; if (sub != null) { const s = $(id + '_s'); if (s) s.textContent = sub; } };
  const falha = (ids, msg) => ids.forEach(id => por(id, `<div class="finp-er">Não consegui carregar: ${esc(msg)}</div>`));

  // ── filtros (escrevem nos filtros do topo da página, que são a fonte única) ──
  function intervalo() { try { return _dashIntervalo(); } catch (_) { const h = new Date(); return { de: iso(new Date(h.getFullYear(), h.getMonth(), 1)), ate: iso(new Date(h.getFullYear(), h.getMonth() + 1, 0)) }; } }
  function aplicar(de, ate, atalho) {
    if (!de || !ate) return; if (de > ate) [de, ate] = [ate, de]; S.atalho = atalho || '';
    const set = (id, v) => { const e = $(id); if (e) e.value = v; }; set('dashPeriodoTipo', 'custom'); set('dashDe', de); set('dashAte', ate);
    const c = $('dashPeriodoCustom'); if (c) c.style.display = 'inline-flex'; ['dashFiltroMes', 'dashFiltroAno'].forEach(id => { const e = $(id); if (e) e.style.display = 'none'; });
    render(S.box);
  }
  function atalho(k) {
    const h = new Date(), y = h.getFullYear(), m = h.getMonth();
    const P = { mes: [new Date(y, m, 1), new Date(y, m + 1, 0)], ant: [new Date(y, m - 1, 1), new Date(y, m, 0)], tri: [new Date(y, Math.floor(m / 3) * 3, 1), new Date(y, Math.floor(m / 3) * 3 + 3, 0)], ano: [new Date(y, 0, 1), new Date(y, 11, 31)], m12: [new Date(y, m - 11, 1), new Date(y, m + 1, 0)] }[k];
    if (P) aplicar(iso(P[0]), iso(P[1]), k);
  }
  function regime(v) { if (typeof _finMetodoSet === 'function') return _finMetodoSet(v); render(S.box); }   // _finMetodoSet grava o regime, acerta os outros seletores e recarrega o Dashboard (que redesenha este painel)
  function grupo(v) { S.grupo = v; despesas(); }
  function tela() { const e = $('finpRaiz'); if (!e) return; if (document.fullscreenElement) document.exitFullscreen(); else if (e.requestFullscreen) e.requestFullscreen().catch(() => {}); }

  function despesas() {
    const P = S.D.desp; if (!P) return; const iv = S.iv, per = 'Período: ' + dt(iv.de) + ' a ' + dt(iv.ate);
    const it = P.ranking.itens.filter(i => !S.grupo || i.grupo === S.grupo), tot = it.reduce((s, i) => s + i.valor, 0);
    por('finp_rk', ranking(['Conta', 'Valor', '', '% variação'], it.map(i => ({ rot: i.nome, v: i.valor, var_pct: i.var_pct, nova: i.nova, clique: i.conta_id ? `FINP.conta('${esc(i.conta_id)}')` : `FINP.conta(null,'${esc(String(i.nome).replace(/'/g, ''))}')` })), i => varTxt(i.var_pct, i.nova, true)),
      'Total: ' + R(tot) + (P.ranking.var_pct != null && !S.grupo ? ' · ' + (P.ranking.var_pct > 0 ? '+' : '') + nf(P.ranking.var_pct, 1) + '% vs. período anterior' : '') + ' | ' + dt(iv.de) + ' a ' + dt(iv.ate));
    const M = P.mensal || [];
    por('finp_dm', barras({ cats: M.map(m => m.mes), rotulos: true, series: [{ nome: S.grupo ? P.grupos[S.grupo] : 'Despesas', cor: COR.a, v: M.map(m => S.grupo ? (m.por_grupo[S.grupo] || 0) : m.despesas) }] }), M.length ? 'Últimos 12 meses até ' + dt(iv.ate) + ' · regime de ' + P.regime : per);
    const av = $('finp_av'); if (av) av.textContent = (P.avisos || []).join(' · ');
  }

  async function render(box) {
    css(); S.box = box || S.box; if (!S.box) return;
    const iv = S.iv = intervalo(), met = (typeof _finMetodo === 'function' ? _finMetodo() : 'Cash'), seq = ++S.seq, per = 'Período: ' + dt(iv.de) + ' a ' + dt(iv.ate), forcar = !!window._dfForcar; window._dfForcar = false;
    window._dfPeriodoAtual = { data_inicio: iv.de, data_fim: iv.ate };
    const bt = (k, t) => `<button class="${S.atalho === k ? 'on' : ''}" onclick="FINP.atalho('${k}')">${t}</button>`;
    S.box.innerHTML = `<div class="finp" id="finpRaiz">
      <div class="finp-top"><div class="finp-logo">ATLANTYX<small>Inovando em TI</small></div>
        <div class="finp-tit"><b>Atlantyx OS</b><span>Dashboard Financeiro · Todos os motores | ${per}</span></div>
        <div class="finp-ic"><button onclick="window._dfForcar=true;FINP.render()" title="Atualizar com o QuickBooks" aria-label="Atualizar">↻</button><button onclick="dreAbrir(window._dfPeriodoAtual||{})" title="Abrir a DRE do período" aria-label="Abrir a DRE">📑</button><button onclick="fv2IrAba('executiva')" title="Voltar para o dashboard original" aria-label="Dashboard original">🏠</button><button onclick="FINP.tela()" title="Tela cheia" aria-label="Tela cheia">⛶</button></div></div>
      <div class="finp-corpo">
        <div class="finp-f"><label for="finpDe">Período</label><div class="finp-2 finp-w"><input type="date" id="finpDe" value="${iv.de}" aria-label="Início do período" onchange="FINP.aplicar(this.value,document.getElementById('finpAte').value)"><input type="date" id="finpAte" value="${iv.ate}" aria-label="Fim do período" onchange="FINP.aplicar(document.getElementById('finpDe').value,this.value)"></div>
          <label for="finpReg">Regime</label><select id="finpReg" class="finp-w" onchange="FINP.regime(this.value)"><option value="Cash"${met === 'Cash' ? ' selected' : ''}>Caixa</option><option value="Accrual"${met === 'Accrual' ? ' selected' : ''}>Competência</option></select>
          <label for="finpGr">Tipo de despesa</label><select id="finpGr" class="finp-w" onchange="FINP.grupo(this.value)"><option value="">Todas</option><option value="COGS"${S.grupo === 'COGS' ? ' selected' : ''}>Custos diretos</option><option value="Expenses"${S.grupo === 'Expenses' ? ' selected' : ''}>Despesas operacionais</option><option value="OtherExpenses"${S.grupo === 'OtherExpenses' ? ' selected' : ''}>Outras despesas</option></select>
          <label>Atalhos de período</label><div class="finp-w">${bt('mes', 'Mês atual')}${bt('ant', 'Mês anterior')}${bt('tri', 'Trimestre')}${bt('ano', 'Ano')}${bt('m12', 'Últimos 12 meses')}</div></div>
        <div style="min-width:0;"><div class="finp-kpis" id="finp_kpis"></div>
          <div class="finp-grade">
            <div class="finp-col">${pn('finp_rec', 'Receita realizada × meta (R$)', 'Últimos 13 meses', "fv2IrAba('executiva')")}${pn('finp_fc', 'Forecast de caixa (R$)', 'Próximos 12 meses', "nav('s3fluxo')")}${pn('finp_agr', 'A receber por faixa de atraso (R$)', per, "cxDetalheAbrir('receber',window._dfPeriodoAtual)")}</div>
            <div class="finp-col">${pn('finp_mot', 'Receita por motor (R$)', 'Últimos 13 meses', "fv2IrAba('executiva')")}${pn('finp_13', 'Caixa: projeção de 13 semanas (R$)', 'Entradas, saídas e saldo', "fv2IrAba('caixa')")}${pn('finp_agp', 'A pagar por faixa de atraso (R$)', per, "cxDetalheAbrir('pagar',window._dfPeriodoAtual)")}</div>
            <div class="finp-col d">${pn('finp_rk', 'Despesas por conta · ranking', per, "dreAbrir(window._dfPeriodoAtual||{})")}${pn('finp_dm', 'Despesas por mês (R$)', per)}${pn('finp_cli', 'Clientes por receita · ranking', per, "fv2IrAba('clientes')")}</div>
          </div><div class="finp-av" id="finp_av"></div></div>
      </div></div>`;
    const pede = (acao, p) => finApi(acao, { ...p, data_inicio: iv.de, data_fim: iv.ate, metodo: met, ...(forcar ? { _forcar: true } : {}) }, { timeoutMs: 60000 });
    const vivo = () => seq === S.seq && $('finpRaiz');
    pede('fin_v2', { tela: 'executiva' }).then(d => { if (!vivo()) return; const D = d.fin_v2 || {}; if (D.erro) throw new Error(D.erro);
      $('finp_kpis').innerHTML = (D.kpis || []).slice(0, 6).map(k => { const s = SEM[k.semaforo] || SEM.cinza, v = k.valor_txt || (k.fmt === 'brl' ? R(k.valor) : k.fmt === 'pct' ? (k.valor == null ? '—' : nf(k.valor, 1) + '%') : k.fmt === 'meses' ? (k.valor == null ? '—' : nf(k.valor, 1) + ' meses') : k.valor == null ? '—' : nf(k.valor, 1)); return `<div class="finp-kpi" title="${esc(k.formula || '')}"><i>${esc(k.titulo)}</i><b>${esc(v)}</b><span style="color:${s[2]}">${s[0]} ${s[1]}</span></div>`; }).join('');
      const Sr = D.serie || [], cats = Sr.map(s => mesTxt(s.mes)), temMeta = Sr.some(s => s.meta), temOrc = Sr.some(s => s.orcado);
      por('finp_rec', barras({ cats, series: [{ nome: 'Receita realizada', cor: COR.a, v: Sr.map(s => s.receita) }], marcador: temMeta ? { nome: 'Meta', v: Sr.map(s => s.meta ?? s.orcado) } : temOrc ? { nome: 'Orçado', v: Sr.map(s => s.orcado) } : null }));
      por('finp_mot', barras({ cats, empilhar: true, series: [{ nome: 'Pessoas', cor: COR.a, v: Sr.map(s => s.pessoas) }, { nome: 'Projetos', cor: COR.b, v: Sr.map(s => s.projetos) }, { nome: 'Produtos', cor: COR.c, v: Sr.map(s => s.produtos) }] }));
      const F = D.forecast || [], neg = F.find(f => f.saldo < 0);
      por('finp_fc', barras({ cats: F.map(f => mesTxt(f.mes)), series: [{ nome: 'Entradas', cor: COR.a, v: F.map(f => f.entradas) }, { nome: 'Saídas', cor: COR.b, v: F.map(f => Math.abs(f.saidas)) }], linha: { nome: 'Saldo final', v: F.map(f => f.saldo) } }), neg ? 'Caixa fica negativo em ' + mesTxt(neg.mes) + ' (R$ ' + K(neg.saldo) + ')' : F.length ? 'Caixa positivo nos 12 meses · termina em R$ ' + K(F[F.length - 1].saldo) : 'Forecast indisponível');
    }).catch(e => { if (vivo()) { falha(['finp_rec', 'finp_mot', 'finp_fc'], e.message); $('finp_kpis').innerHTML = ''; } });
    pede('fin_v2', { tela: 'caixa' }).then(d => { if (!vivo()) return; const D = d.fin_v2 || {}; if (D.erro) throw new Error(D.erro);
      const W = D.semanas || [], semSaldo = W.length && W[0].saldo == null, mn = W.reduce((a, w) => (a == null || w.saldo < a.saldo ? w : a), null);
      por('finp_13', barras({ cats: W.map(w => 'S' + w.semana), series: [{ nome: 'Entradas', cor: COR.a, v: W.map(w => w.entradas) }, { nome: 'Saídas', cor: COR.b, v: W.map(w => w.saidas) }], linha: semSaldo ? null : { nome: 'Saldo projetado', v: W.map(w => w.saldo) } }), semSaldo ? 'Saldo de hoje indisponível — só entradas e saídas' : mn ? (mn.saldo < 0 ? 'Caixa fica negativo na semana ' + mn.semana + ' (R$ ' + K(mn.saldo) + ')' : 'Menor saldo: R$ ' + K(mn.saldo) + ' na semana ' + mn.semana) : null);
      [['finp_agr', D.aging_receber, 'Recebíveis'], ['finp_agp', D.aging_pagar, 'Pagáveis']].forEach(([id, A, rot]) => { A = A || []; const tot = A.reduce((s, a) => s + a.valor, 0), venc = tot - (A[0]?.valor || 0);
        por(id, barras({ cats: A.map(a => a.faixa === 'a vencer' ? 'a vencer' : a.faixa + ' d'), rotulos: true, series: [{ nome: rot, cor: COR.a, v: A.map(a => a.valor) }] }), rot + ': ' + (tot ? nf(venc / tot * 100, 1) + '% vencido · total ' + R(tot) : 'nada em aberto')); });
    }).catch(e => { if (vivo()) falha(['finp_13', 'finp_agr', 'finp_agp'], e.message); });
    pede('fin_v2', { tela: 'clientes' }).then(d => { if (!vivo()) return; const D = d.fin_v2 || {}; if (D.erro) throw new Error(D.erro); const C = D.clientes || [], tot = C.reduce((s, c) => s + (c.receita || 0), 0);
      por('finp_cli', ranking(['Cliente', 'Receita', '', '% do total'], C.slice(0, 12).map(c => ({ rot: c.cliente, v: c.receita, p: c.participacao_pct })), i => i.p == null ? '—' : nf(i.p, 1) + '%'), 'Total: ' + R(tot) + ' | ' + dt(iv.de) + ' a ' + dt(iv.ate));
    }).catch(e => { if (vivo()) falha(['finp_cli'], e.message); });
    pede('painel_despesas', {}).then(d => { if (!vivo()) return; if (d.erro || !d.painel_despesas) throw new Error(d.erro || 'sem resposta'); S.D.desp = d.painel_despesas; despesas(); })
      .catch(e => { if (vivo()) { S.D.desp = null; falha(['finp_rk', 'finp_dm'], e.message); } });
  }
  function conta(id, nome) { if (typeof dreAbrir === 'function') dreAbrir(window._dfPeriodoAtual || {}, undefined, id ? { conta_id: id } : { nome }); }
  window.FINP = { render: b => render(b), aplicar, atalho, regime, grupo, tela, conta };
})();
