// lib/todo-cobranca.js — v3.725 · COBRANÇA AUTOMÁTICA DO TO-DO (funções puras)
// Cada pessoa da equipe recebe, por WhatsApp e e-mail, a sua lista: o que vence hoje e o que está atrasado. O fundador recebe o resumo de todos.
// Regra aprovada pelo fundador: manhã (08:30) para todos com tarefa vencendo hoje ou atrasada; tarde (16:00) só para quem tem atraso de mais de 2 dias.
// Nasce DESLIGADA; quem liga é o administrador. SMS ainda não existe (depende de habilitar o envio na operadora de voz).
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const br = d => d ? String(d).slice(8, 10) + '/' + String(d).slice(5, 7) : 'sem data';
export const diasEntre = (de, ate) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 864e5);
export const soDigitos = t => { let n = String(t || '').replace(/\D/g, ''); if (n.length === 10 || n.length === 11) n = '55' + n; return n.length >= 12 && n.length <= 13 ? n : ''; };
export const CFG_PADRAO = { ativa: false, canais: { whatsapp: true, email: true }, atraso_tarde_dias: 2, resumo_fundador: true, max_itens: 12 };
export function cfgNormalizar(c) { const x = c || {};
  return { ativa: x.ativa === true, canais: { whatsapp: x.canais?.whatsapp !== false, email: x.canais?.email !== false }, atraso_tarde_dias: Math.min(15, Math.max(1, Number(x.atraso_tarde_dias) || CFG_PADRAO.atraso_tarde_dias)),
    resumo_fundador: x.resumo_fundador !== false, max_itens: CFG_PADRAO.max_itens, pessoas: Array.isArray(x.pessoas) ? x.pessoas.map(String).slice(0, 40) : null, atualizado_em: x.atualizado_em || null, por: x.por || null }; }

// itens: saída de listar() do To-do (com .membro, .data, .concluido). Devolve um plano por pessoa da equipe com tarefa aberta.
export function planoCobranca({ itens, membros, hoje, cfg, turno = 'manha' }) {
  const C = cfgNormalizar(cfg), out = [];
  for (const m of membros || []) {
    if (C.pessoas && !C.pessoas.includes(m.nome)) continue;
    const meus = (itens || []).filter(x => !x.concluido && x.membro === m.nome); if (!meus.length) continue;
    const atrasadas = meus.filter(x => x.data && x.data < hoje).map(x => ({ ...x, dias: diasEntre(x.data, hoje) })).sort((a, b) => b.dias - a.dias);
    const deHoje = meus.filter(x => x.data === hoje), semData = meus.filter(x => !x.data), proximas = meus.filter(x => x.data && x.data > hoje && diasEntre(hoje, x.data) <= 7).sort((a, b) => a.data.localeCompare(b.data));
    const graves = atrasadas.filter(x => x.dias > C.atraso_tarde_dias);
    const cobrar = turno === 'tarde' ? graves.length > 0 : (atrasadas.length + deHoje.length) > 0;
    out.push({ membro: m.nome, papel: m.papel, email: m.email || '', whatsapp: soDigitos(m.whatsapp), abertas: meus.length, atrasadas, hoje: deHoje, proximas, sem_data: semData.length, graves, cobrar });
  }
  return out;
}
const linha = x => `• ${String(x.texto || '').slice(0, 140)}${x.dias ? ` (venceu ${br(x.data)}, ${x.dias} dia${x.dias > 1 ? 's' : ''} de atraso)` : x.data ? ` (${br(x.data)})` : ''}`;
export function mensagemWhats(p, { turno = 'manha', max = 12, link = '', limite = 2 } = {}) {
  const pn = String(p.membro || '').split(' ')[0], L = [];
  if (turno === 'tarde') { L.push(`${pn}, segundo aviso do dia: ${p.graves.length} tarefa${p.graves.length > 1 ? 's' : ''} com mais de ${limite} dias de atraso no To-do da Atlantyx.`, '', ...p.graves.slice(0, max).map(linha)); }
  else { L.push(`Bom dia, ${pn}. Seu To-do na Atlantyx hoje:`);
    if (p.atrasadas.length) L.push('', `ATRASADAS (${p.atrasadas.length}):`, ...p.atrasadas.slice(0, max).map(linha));
    if (p.hoje.length) L.push('', `VENCEM HOJE (${p.hoje.length}):`, ...p.hoje.slice(0, max).map(linha));
    if (p.proximas.length) L.push('', `Próximos 7 dias: ${p.proximas.length} tarefa${p.proximas.length > 1 ? 's' : ''}.`); }
  L.push('', 'Ao concluir, marque a tarefa no To-do. Se o prazo mudou, ajuste a data lá.' + (link ? ' ' + link : ''), '— Aviso automático do Atlantyx OS');
  return L.join('\n');
}
export function emailPessoa(p, { turno = 'manha', max = 12, link = '', limite = 2 } = {}) {
  const pn = String(p.membro || '').split(' ')[0], li = L => '<ul style="margin:6px 0 12px 18px;padding:0;">' + L.slice(0, max).map(x => `<li style="margin:3px 0;">${esc(String(x.texto || '').slice(0, 200))} <span style="color:#6b7280;">${x.dias ? `venceu ${br(x.data)}, ${x.dias} dia${x.dias > 1 ? 's' : ''} de atraso` : br(x.data)}${x.contexto ? ' · ' + esc(String(x.contexto).slice(0, 80)) : ''}</span></li>`).join('') + '</ul>';
  const partes = turno === 'tarde' ? `<p><b>Segundo aviso do dia.</b> Tarefas com mais de ${limite} dias de atraso:</p>${li(p.graves)}`
    : `${p.atrasadas.length ? `<p style="color:#b91c1c;"><b>Atrasadas (${p.atrasadas.length})</b></p>${li(p.atrasadas)}` : ''}${p.hoje.length ? `<p><b>Vencem hoje (${p.hoje.length})</b></p>${li(p.hoje)}` : ''}${p.proximas.length ? `<p><b>Próximos 7 dias (${p.proximas.length})</b></p>${li(p.proximas)}` : ''}`;
  const n = turno === 'tarde' ? p.graves.length : p.atrasadas.length + p.hoje.length;
  return { assunto: `To-do Atlantyx: ${n} tarefa${n > 1 ? 's' : ''} ${turno === 'tarde' || !p.hoje.length ? 'em atraso' : 'para hoje ou em atraso'}`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111827;"><p>${esc(pn)}, este é o seu To-do na Atlantyx.</p>${partes}<p>Ao concluir, marque a tarefa no To-do. Se o prazo mudou, ajuste a data lá.${link ? ` <a href="${esc(link)}">Abrir o To-do</a>` : ''}</p><p style="color:#6b7280;font-size:12px;">Aviso automático do Atlantyx OS.</p></div>` };
}
export function resumoFundador(planos, { hoje, concluidasOntem = [] } = {}) {
  const P = (planos || []).filter(p => p.atrasadas.length || p.hoje.length).sort((a, b) => b.atrasadas.length - a.atrasadas.length);
  const tr = P.map(p => `<tr><td style="padding:4px 10px 4px 0;"><b>${esc(p.membro)}</b></td><td style="padding:4px 10px;text-align:right;">${p.abertas}</td><td style="padding:4px 10px;text-align:right;color:${p.atrasadas.length ? '#b91c1c' : '#111827'};">${p.atrasadas.length}</td><td style="padding:4px 10px;text-align:right;">${p.atrasadas[0]?.dias || 0}</td><td style="padding:4px 10px;text-align:right;">${p.hoje.length}</td><td style="padding:4px 0 4px 10px;color:#6b7280;">${p.whatsapp || p.email ? (p.cobrar ? 'cobrado' : 'sem cobrança hoje') : 'SEM contato cadastrado'}</td></tr>`).join('');
  const pior = P.flatMap(p => p.atrasadas.slice(0, 3).map(x => ({ ...x, quem: p.membro }))).sort((a, b) => b.dias - a.dias).slice(0, 10);
  return { assunto: `To-do da equipe em ${br(hoje)}: ${P.reduce((s, p) => s + p.atrasadas.length, 0)} em atraso, ${P.reduce((s, p) => s + p.hoje.length, 0)} para hoje`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111827;"><p>Resumo do To-do da equipe.</p>${P.length ? `<table style="border-collapse:collapse;font-size:13px;"><tr style="color:#6b7280;text-align:right;"><th style="text-align:left;padding:4px 10px 4px 0;">Pessoa</th><th style="padding:4px 10px;">Abertas</th><th style="padding:4px 10px;">Atrasadas</th><th style="padding:4px 10px;">Maior atraso (dias)</th><th style="padding:4px 10px;">Vencem hoje</th><th style="text-align:left;padding:4px 0 4px 10px;">Cobrança</th></tr>${tr}</table>` : '<p>Ninguém tem tarefa atrasada ou vencendo hoje.</p>'}${pior.length ? `<p style="margin-top:14px;"><b>Maiores atrasos</b></p><ul style="margin:6px 0 12px 18px;padding:0;">${pior.map(x => `<li>${esc(x.quem)}: ${esc(String(x.texto).slice(0, 160))} <span style="color:#b91c1c;">(${x.dias} dia${x.dias > 1 ? 's' : ''})</span></li>`).join('')}</ul>` : ''}${concluidasOntem.length ? `<p><b>Concluídas desde ontem (${concluidasOntem.length})</b></p><ul style="margin:6px 0 12px 18px;padding:0;">${concluidasOntem.slice(0, 15).map(x => `<li>${esc(x.membro || x.responsavel || '—')}: ${esc(String(x.texto).slice(0, 160))}</li>`).join('')}</ul>` : ''}<p style="color:#6b7280;font-size:12px;">Aviso automático do Atlantyx OS.</p></div>` };
}
// já foi enviado hoje neste turno para esta pessoa e canal? (evita aviso em dobro se o agendamento rodar duas vezes)
export const chaveLog = (hoje, turno, membro, canal) => `${hoje}|${turno}|${membro}|${canal}`;
