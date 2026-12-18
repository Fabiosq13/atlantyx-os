// lib/floresta-voz-relatorio.js — v3.766 · RELATÓRIO DETALHADO DAS LIGAÇÕES DA IARA DE VOZ (regra pura, sem banco)
// Pedido do fundador (18/12/2026): "aumentar para 10 ligações por dia e monitorar essas 10 ligações detalhadamente".
// Para cada ligação do dia: hora, lead, funil, se discou, se atendeu, duração, motivo do fim, resultado, resumo e próximo passo.
// Para cada rodada (10h30 e 15h): o que ela fez ou por que não fez. Para quem ficou sem ligação: o motivo.
import { travaVoz, MOTIVO, FUNIS_ROTULO } from './floresta-diagnostico.js';

export const RES = { reuniao: 'Reunião marcada', interessado: 'Interessado', agora_nao: 'Agora não', sem_interesse: 'Sem interesse', nao_atendeu: 'Não atendeu', numero_errado: 'Número errado', nao_ligar: 'Pediu para não ligar' };
const FIM = [[/dial_no_answer/i, 'chamou e ninguém atendeu'], [/dial_busy/i, 'linha ocupada'], [/voicemail|machine/i, 'caiu na caixa postal'], [/dial_failed/i, 'a discagem falhou (número inválido ou operadora)'], [/user_hangup/i, 'o lead desligou'], [/agent_hangup/i, 'a IARA encerrou'], [/inactivity/i, 'silêncio na linha'], [/max_duration/i, 'tempo máximo atingido'], [/error/i, 'erro técnico na chamada']];
export const fimTexto = f => { const s = String(f || ''); if (!s) return ''; const m = FIM.find(([re]) => re.test(s)); return m ? m[1] : s.replace(/_/g, ' '); };
export const diaSP = d => { try { return new Date(d).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }); } catch (_) { return ''; } };
export const horaSP = d => { try { return new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
const esc = x => String(x ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dur = s => (s ? (s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60) + ' s' : s + ' s') : '—');

// situação de uma ligação: falhou | aguardando | nao_atendeu | atendeu
export function situacao(t, call) {
  if (!t.ok) return 'falhou';
  if (!call || (!call.fim && !call.resultado && !call.resultado_ia && !call.duracao_s && !call.resumo)) return 'aguardando';
  const r = call.resultado || String(call.resultado_ia || '').split(' ')[0];
  if (r === 'nao_atendeu' || (!call.resumo && !call.transcricao && /dial_|voicemail|machine/i.test(String(call.fim || '')))) return 'nao_atendeu';
  return 'atendeu';
}

// S: estado do módulo de voz { log, calls, rodadas, mes } · cards: cards da Floresta · dia: AAAA-MM-DD (Brasília)
export function relatorioVoz({ S = {}, cards = [], dia, limite = 0, limites_funil = null, config = {}, funilDe = () => 'padrao', minutos = null, whatsapp = [], raio_x = '', sem_limite = false, incluir_vendedor = false } = {}) {
  const porId = Object.fromEntries(cards.map(c => [c.id, c])), calls = S.calls || {};
  const ligs = (S.log || []).filter(t => diaSP(t.em) === dia && !t.teste).map(t => { const c = porId[t.card_id] || {}, k = t.call_id ? calls[t.call_id] : null, sit = situacao(t, k), r = k ? (k.resultado || String(k.resultado_ia || '').split(' ')[0]) : '';
    return { hora: horaSP(t.em), em: t.em, card_id: t.card_id, nome: t.nome || c.nome || '(sem nome)', empresa: c.empresa || '', funil: t.funil || funilDe(c), origem: t.auto ? 'rotina automática' : 'manual' + (t.por ? ' (' + t.por + ')' : ''), situacao: sit,
      motivo_falha: t.ok ? null : (t.motivo || 'sem motivo registrado'), duracao_s: k?.duracao_s || 0, fim: fimTexto(k?.fim), resultado: r && RES[r] ? RES[r] : (sit === 'atendeu' ? 'Atendeu, sem resultado classificado' : ''), resultado_cod: r || null, data_reuniao: k?.data_reuniao_ia || null,
      resumo: k?.resumo ? String(k.resumo).slice(0, 600) : '', etapa_agora: c.etapa || null, tentativas: c.ligacao ? (c.ligacao.tentativas || 0) + ' de ' + (c.ligacao.max || 3) : null }; }).sort((a, b) => String(a.em).localeCompare(String(b.em)));
  const n = s => ligs.filter(l => l.situacao === s).length, discadas = ligs.filter(l => l.situacao !== 'falhou');
  const rodadas = (S.rodadas || []).filter(r => diaSP(r.em) === dia).sort((a, b) => String(a.em).localeCompare(String(b.em))).map(r => ({ hora: horaSP(r.em), feitas: r.feitas || 0, limite: r.limite ?? null, candidatos: r.candidatos ?? null,
    texto: r.sem_limite && !r.erro ? `discou para ${r.feitas || 0} lead(s) (sem limite diário; até ${r.limite_rodada || 20} por rodada; ${r.restam ?? 0} pronto(s) ficaram para a próxima rodada)` : r.erro ? 'NÃO RODOU: ' + r.erro : r.desligado ? 'não rodou: limite de ligações do dia está em zero' : r.fora_do_horario ? 'não rodou: fora do horário permitido' : r.ja_rodou ? 'nada a fazer: o limite do dia já tinha sido atingido' : `discou para ${r.feitas || 0} lead(s) (limite da rodada ${r.limite_rodada ?? r.limite ?? '?'}; ${r.candidatos ?? 0} lead(s) prontos na fila)`, falhas: (r.resultados || []).filter(x => !x.ok).map(x => (x.nome || '') + ': ' + (x.motivo || '')) }));
  const ligados = new Set(ligs.map(l => l.card_id));
  const fora = cards.filter(c => c.etapa === 'ligacao' && !ligados.has(c.id)).map(c => { const m = travaVoz(c, { incluirVendedor: incluir_vendedor }); return { nome: c.nome, empresa: c.empresa || '', funil: funilDe(c), motivo: m ? (MOTIVO[m] || m) : 'estava pronto, mas ficou fora do limite do dia ou a rodada não rodou' }; });
  const prontosFora = fora.filter(f => /pronto/.test(f.motivo)).length; if (sem_limite) limite = discadas.length + prontosFora;   // v3.767: sem limite diário, a meta é ligar para todos os prontos
  const resumo = { dia, limite, sem_limite, incluir_vendedor, limites_funil, tentativas: ligs.length, discadas: discadas.length, atendidas: n('atendeu'), nao_atendidas: n('nao_atendeu'), aguardando: n('aguardando'), falhas: n('falhou'),
    reunioes: ligs.filter(l => l.resultado_cod === 'reuniao').length, interessados: ligs.filter(l => l.resultado_cod === 'interessado').length, tempo_total_s: ligs.reduce((t, l) => t + (l.duracao_s || 0), 0), na_fila_sem_ligacao: fora.length, minutos_mes: minutos, config_ok: config.ok !== false, faltando: config.faltando || [] };
  const alertas = [];
  if (config.ok === false) alertas.push('A IARA de voz NÃO está configurada na Vercel (faltam: ' + (config.faltando || []).join(', ') + '). Nenhuma ligação sai enquanto isso não for corrigido.');
  if (!rodadas.length) alertas.push('Nenhuma rodada automática rodou hoje até agora (rodam em dia útil às 10h30 e às 15h).');
  if (sem_limite) { if (prontosFora) alertas.push(`${prontosFora} lead(s) prontos ainda sem ligação hoje (as rodadas ligam até 20 por vez, às 10h30, 12h, 15h e 16h30).`); }
  else if (limite > 0 && discadas.length < limite) alertas.push(`Meta de ${limite} ligações: ${discadas.length} discada(s) até agora.` + (prontosFora ? '' : ' Não há mais lead pronto na Abordagem telefônica para completar a meta.'));
  if (resumo.falhas) alertas.push(resumo.falhas + ' tentativa(s) falharam antes de discar: ' + [...new Set(ligs.filter(l => l.situacao === 'falhou').map(l => l.motivo_falha))].slice(0, 3).join(' | '));
  if (minutos && minutos.limite && minutos.usados >= minutos.limite * 0.8) alertas.push(`Minutos do mês: ${String(minutos.usados).replace('.', ',')} de ${minutos.limite} — ao atingir o limite a IARA de voz para até o dia 1º (variável RETELL_MAX_MIN_MES na Vercel).`);
  if (discadas.length >= 3 && n('atendeu') === 0 && n('aguardando') === 0) alertas.push('Nenhum lead atendeu hoje: vale conferir o número de origem (pode estar marcado como spam) e os horários das rodadas.');
  const R = { resumo, alertas, rodadas, ligacoes: ligs, sem_ligacao: fora.slice(0, 40), whatsapp, raio_x };
  R.texto = textoRel(R); R.html = htmlRel(R); return R;
}

export function textoRel(R) { const s = R.resumo, L = [`LIGAÇÕES DA IARA DE VOZ em ${s.dia}: ${s.discadas} discada(s) de ${s.limite} da meta · ${s.atendidas} atendida(s) · ${s.nao_atendidas} não atendida(s) · ${s.aguardando} aguardando resultado · ${s.falhas} falha(s) ao discar · ${s.reunioes} reunião(ões) marcada(s) · ${s.interessados} interessado(s) · tempo total ${dur(s.tempo_total_s)}.`];
  if (R.alertas.length) L.push('ALERTAS: ' + R.alertas.join(' | '));
  for (const r of R.rodadas) L.push(`Rodada das ${r.hora}: ${r.texto}${r.falhas.length ? ' · falhas: ' + r.falhas.slice(0, 3).join('; ') : ''}`);
  for (const l of R.ligacoes) L.push(`- ${l.hora} ${l.nome}${l.empresa ? ' (' + l.empresa + ')' : ''} · ${FUNIS_ROTULO[l.funil] || l.funil} · ${l.situacao === 'falhou' ? 'NÃO DISCOU: ' + l.motivo_falha : l.situacao === 'aguardando' ? 'discada, aguardando o resultado' : l.situacao === 'nao_atendeu' ? 'não atendeu' + (l.fim ? ' (' + l.fim + ')' : '') : (l.resultado || 'atendeu') + ' · ' + dur(l.duracao_s) + (l.data_reuniao ? ' · reunião: ' + l.data_reuniao : '')}${l.resumo ? ' · ' + l.resumo.slice(0, 220) : ''}`);
  if (R.sem_ligacao.length) L.push(`Na Abordagem telefônica sem ligação hoje (${s.na_fila_sem_ligacao}): ` + R.sem_ligacao.slice(0, 8).map(f => `${f.nome}: ${f.motivo}`).join('; '));
  return L.join('\n'); }

export function htmlRel(R) { const s = R.resumo, td = 'padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:12px;vertical-align:top;', cor = { atendeu: '#047857', nao_atendeu: '#a16207', aguardando: '#475569', falhou: '#b91c1c' }, rot = { atendeu: 'Atendeu', nao_atendeu: 'Não atendeu', aguardando: 'Aguardando resultado', falhou: 'Não discou' };
  const caixa = (t, v) => `<td style="padding:8px 12px;border:1px solid #e5e7eb;text-align:center;"><div style="font-size:20px;font-weight:700;">${esc(v)}</div><div style="font-size:11px;color:#64748b;">${t}</div></td>`;
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;max-width:860px;">
<h2 style="font-size:16px;margin:0 0 4px;">IARA de voz — ligações de ${esc(s.dia.split('-').reverse().join('/'))}</h2>
<div style="font-size:12px;color:#64748b;margin-bottom:10px;">${s.sem_limite ? 'Sem limite diário: liga para todos os leads prontos da Abordagem telefônica' + (s.incluir_vendedor ? ', inclusive os do vendedor' : '') + ' (' + esc(s.limite) + ' hoje)' : 'Meta do dia: ' + esc(s.limite) + ' ligações'}${s.minutos_mes ? ' · minutos no mês: ' + esc(String(s.minutos_mes.usados).replace('.', ',')) + ' de ' + esc(s.minutos_mes.limite) : ''}</div>
<table style="border-collapse:collapse;margin-bottom:10px;"><tr>${caixa('discadas', s.discadas + ' de ' + s.limite)}${caixa('atendidas', s.atendidas)}${caixa('não atendidas', s.nao_atendidas)}${caixa('aguardando', s.aguardando)}${caixa('falhas ao discar', s.falhas)}${caixa('reuniões', s.reunioes)}${caixa('tempo total', dur(s.tempo_total_s))}</tr></table>
${R.alertas.length ? `<div style="border:1px solid #fca5a5;background:#fef2f2;padding:8px 12px;font-size:12px;margin-bottom:10px;"><b>Atenção</b><ul style="margin:4px 0 0 18px;padding:0;">${R.alertas.map(a => '<li>' + esc(a) + '</li>').join('')}</ul></div>` : ''}
<h3 style="font-size:13px;margin:12px 0 4px;">Rodadas automáticas</h3>${R.rodadas.length ? '<ul style="margin:0 0 0 18px;padding:0;font-size:12px;">' + R.rodadas.map(r => `<li><b>${esc(r.hora)}</b> — ${esc(r.texto)}${r.falhas.length ? '<br><span style="color:#b91c1c;">' + r.falhas.slice(0, 5).map(esc).join('<br>') + '</span>' : ''}</li>`).join('') + '</ul>' : '<div style="font-size:12px;color:#64748b;">Nenhuma rodada registrada hoje.</div>'}
<h3 style="font-size:13px;margin:12px 0 4px;">Ligação por ligação (${R.ligacoes.length})</h3>
${R.ligacoes.length ? `<table style="border-collapse:collapse;width:100%;"><tr style="background:#f1f5f9;text-align:left;"><th style="${td}">Hora</th><th style="${td}">Lead</th><th style="${td}">Funil</th><th style="${td}">Situação</th><th style="${td}">Duração</th><th style="${td}">Resultado e resumo</th><th style="${td}">Tentativas</th></tr>
${R.ligacoes.map(l => `<tr><td style="${td}">${esc(l.hora)}</td><td style="${td}"><b>${esc(l.nome)}</b>${l.empresa ? '<br><span style="color:#64748b;">' + esc(l.empresa) + '</span>' : ''}</td><td style="${td}">${esc(l.funil === 'wx' ? 'WX' : 'Padrão')}<br><span style="color:#64748b;">${esc(l.origem)}</span></td><td style="${td}color:${cor[l.situacao]};font-weight:700;">${rot[l.situacao]}${l.fim ? '<br><span style="font-weight:400;color:#64748b;">' + esc(l.fim) + '</span>' : ''}</td><td style="${td}">${dur(l.duracao_s)}</td><td style="${td}">${l.situacao === 'falhou' ? '<span style="color:#b91c1c;">' + esc(l.motivo_falha) + '</span>' : '<b>' + esc(l.resultado || '—') + '</b>' + (l.data_reuniao ? ' · ' + esc(l.data_reuniao) : '') + (l.resumo ? '<br>' + esc(l.resumo) : '')}</td><td style="${td}">${esc(l.tentativas || '—')}</td></tr>`).join('')}</table>` : '<div style="font-size:12px;color:#64748b;">Nenhuma ligação registrada hoje.</div>'}
${R.sem_ligacao.length ? `<h3 style="font-size:13px;margin:12px 0 4px;">Na Abordagem telefônica sem ligação hoje (${s.na_fila_sem_ligacao})</h3><ul style="margin:0 0 0 18px;padding:0;font-size:12px;">${R.sem_ligacao.slice(0, 25).map(f => `<li><b>${esc(f.nome)}</b>${f.empresa ? ' (' + esc(f.empresa) + ')' : ''} · ${esc(f.funil === 'wx' ? 'WX' : 'Padrão')} — ${esc(f.motivo)}</li>`).join('')}</ul>` : ''}
<h3 style="font-size:13px;margin:14px 0 4px;">WhatsApp da IARA hoje (${R.whatsapp.length} lead(s) liberados)</h3>${R.whatsapp.length ? '<ul style="margin:0 0 0 18px;padding:0;font-size:12px;">' + R.whatsapp.slice(0, 60).map(w => `<li>${esc(w.hora)} · <b>${esc(w.nome)}</b>${w.empresa ? ' (' + esc(w.empresa) + ')' : ''} · ${esc(w.funil === 'wx' ? 'WX' : 'Padrão')} · agora em: ${esc(w.etapa || '—')}</li>`).join('') + '</ul>' : '<div style="font-size:12px;color:#64748b;">Nenhum lead foi liberado para o WhatsApp hoje.</div>'}
${R.raio_x ? `<h3 style="font-size:13px;margin:14px 0 4px;">Raio-X das abordagens</h3><div style="font-size:12px;white-space:pre-wrap;">${esc(R.raio_x)}</div>` : ''}
<div style="font-size:11px;color:#94a3b8;margin-top:12px;">Atlantyx OS · Floresta de Vendas. A transcrição completa de cada ligação fica no card (bloco IARA de voz) e na nota do contato no HubSpot.</div></div>`; }
