// lib/kanban-fila.js — v3.712: os posts que o AGENTE DE MARKETING gera (fila da autocampanha) viram cards no Kanban de marketing.
// Antes o agente cadastrava a campanha e agendava no Metricool, mas não criava card: o Kanban ficava "congelado".
// Card no mesmo formato dos posts automáticos da tela (id 'peca_auto_…', agente '🤖 Auto-IA'); o status só AVANÇA, nunca volta atrás.
const ORDEM = { Gerado: 0, 'Revisão': 1, Aprovado: 2, Agendado: 3, Publicado: 4 };
const REDE = { linkedin: 'LinkedIn', instagram: 'Instagram', facebook: 'Facebook' };
export const idCard = it => 'peca_auto_ag_' + it.id;
export function redesDe(r) { const L = Array.isArray(r) ? r : String(r || '').replace(/[{}"]/g, '').split(','); return L.map(x => String(x).trim().toLowerCase()).filter(Boolean); }
export function statusDaFila(it, agoraSP) {
  const quando = `${it.data}T${String(it.hora || '00:00').slice(0, 5)}`;
  if (it.metricool_id) return quando <= agoraSP ? 'Publicado' : 'Agendado';
  if (it.status === 'pronto' && it.texto) return 'Revisão';      // rascunho pronto, ainda não agendado
  return 'Gerado';
}
export function cardDaFila(it, { agoraSP, campanhaId = null, agoraIso = new Date().toISOString() } = {}) {
  const txt = String(it.texto || ''), l1 = (txt.split('\n').map(l => l.trim()).find(l => l.length > 3) || String(it.tema || 'Post do agente de marketing')).replace(/[*_#]/g, '').slice(0, 70);
  const redes = redesDe(it.redes), st = statusDaFila(it, agoraSP), quando = `${it.data}T${String(it.hora || '00:00').slice(0, 5)}:00`;
  const semImg = !it.imagem_url && (it.status === 'falhou' || it.status === 'pronto' || it.metricool_id), motivo = String(it.erro || '').slice(0, 200);   // v3.713: o card diz quando ficou sem imagem e por quê
  return { id: idCard(it), titulo: `${String(it.data || '').slice(8, 10)}/${String(it.data || '').slice(5, 7)} ${String(it.hora || '').slice(0, 5)} · ${l1}` + (it.status === 'falhou' ? ' · ⚠ falhou' : semImg ? ' · ⚠ sem imagem' : ''), canal: redes.length === 1 ? (REDE[redes[0]] || redes[0]) : 'Todos', agente: '🤖 Auto-IA', narrativa: [String(it.angulo || '').slice(0, 300), (semImg || it.status === 'falhou') ? 'Aviso do agente: ' + (motivo || 'a imagem não foi gerada (sem motivo registrado)') : ''].filter(Boolean).join(' — '),
    copy: txt, design: it.imagem_url || '', campanhaId, status: st, agendado_para: it.metricool_id ? quando : null, data_planejada: quando, origem: 'agente-marketing', fila_id: it.id,
    ...(it.status === 'falhou' || (it.erro && !it.imagem_url) ? { aviso: String(it.erro || 'falhou').slice(0, 200) } : {}),
    data: new Date(it.criado_em || agoraIso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }), criado_em: it.criado_em ? new Date(it.criado_em).toISOString() : agoraIso, atualizado_em: agoraIso };
}
// junta os itens da fila ao Kanban. Devolve { pecas, novos, atualizados }. Não rebaixa status nem apaga nada.
export function sincronizar(pecas, itens, { agoraSP, campanhaDoLote = {}, agoraIso } = {}) {
  const L = Array.isArray(pecas) ? pecas.slice() : [], pos = new Map(L.map((p, i) => [p && p.id, i])); let novos = 0, atualizados = 0;
  // v3.718: post que FALHOU e cuja data já passou não tem mais o que fazer — não vira card, e o card criado antes (ainda em "Gerado") sai do Kanban
  const vencido = it => it.status === 'falhou' && !it.metricool_id && `${it.data}T${String(it.hora || '00:00').slice(0, 5)}` < String(agoraSP || '');
  let removidos = 0; for (const it of itens || []) { if (!it || !it.id || !vencido(it)) continue; const i = L.findIndex(p => p && p.id === idCard(it)); if (i >= 0 && L[i].status === 'Gerado') { L.splice(i, 1); removidos++; } }
  if (removidos) { pos.clear(); L.forEach((p, i) => pos.set(p && p.id, i)); }
  for (const it of itens || []) { if (!it || !it.id || !it.texto || String(it.tipo || 'post') === 'story' || vencido(it)) continue;
    const c = cardDaFila(it, { agoraSP, campanhaId: campanhaDoLote[it.lote] || null, agoraIso }), i = pos.get(c.id);
    if (i == null) { L.push(c); pos.set(c.id, L.length - 1); novos++; continue; }
    // v3.761: post RETIRADO do Metricool e refeito (linha editorial, aprovação antes de publicar) — o card volta para Revisão com o texto e a arte novos.
    // Também atualiza o card ainda não aprovado quando o texto ou a arte mudaram. Card "Aprovado" (a caminho do agendamento) e "Publicado" ficam como estão.
    { const a0 = L[i], semAgenda = !it.metricool_id, retirado = semAgenda && a0.status === 'Agendado', mudouConteudo = semAgenda && (a0.status === 'Gerado' || a0.status === 'Revisão') && ((a0.copy || '') !== c.copy || (c.design && a0.design !== c.design));
      if (retirado || mudouConteudo) { L[i] = { ...a0, titulo: c.titulo, narrativa: c.narrativa, copy: c.copy, design: c.design, status: c.status, agendado_para: null, data_planejada: c.data_planejada, ...(c.aviso ? { aviso: c.aviso } : { aviso: undefined }), atualizado_em: c.atualizado_em }; atualizados++; continue; } }
    if (L[i].titulo !== c.titulo && /⚠/.test(L[i].titulo) !== /⚠/.test(c.titulo)) { L[i] = { ...L[i], titulo: c.titulo, narrativa: c.narrativa, atualizado_em: c.atualizado_em }; atualizados++; }
    const a = L[i], sobe = (ORDEM[c.status] ?? 0) > (ORDEM[a.status] ?? 0), mudou = sobe || (!a.design && c.design) || (!a.agendado_para && c.agendado_para) || (!a.campanhaId && c.campanhaId) || (c.aviso || '') !== (a.aviso || '');
    if (!mudou) continue;
    L[i] = { ...a, ...(sobe ? { status: c.status } : {}), design: a.design || c.design, agendado_para: a.agendado_para || c.agendado_para, campanhaId: a.campanhaId || c.campanhaId, ...(c.aviso ? { aviso: c.aviso } : { aviso: undefined }), atualizado_em: c.atualizado_em }; atualizados++; }
  return { pecas: L, novos, atualizados, removidos };
}
