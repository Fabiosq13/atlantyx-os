// lib/atlas-vendas.js — v3.721: o ATLAS passa a ENXERGAR o dia da Floresta de Vendas (quem foi abordado, por qual canal, o que mudou de etapa)
// e os leads novos da captura. Antes só recebia o total de leads por campanha e respondia "não tenho o log diário".
// Função pura: recebe o que está gravado (cache da Floresta, registro de movimentos, toques, ligações, WhatsApp, e-mails, fila) e devolve texto.
const NOME_ETAPA = { frio: 'Frio', iara: 'Atendimento IARA', abordagem_email: 'Abordagem por e-mail', ligacao: 'Abordagem telefônica', abordado: 'Abordado', engajado: 'Engajado', frio_qualificado: 'Qualificado (frio)', qualificado: 'Qualificado', reuniao: 'Reunião', proposta: 'Proposta', negociacao: 'Negociação', cliente: 'Cliente', remarketing: 'Remarketing', congelado: 'Congelado', perdido: 'Perdido' };
const et = e => NOME_ETAPA[e] || e || '—';
export const diaSP = iso => { const t = Date.parse(iso); return isFinite(t) ? new Date(t - 3 * 3600000).toISOString().slice(0, 10) : ''; };
const horaSP = iso => { const t = Date.parse(iso); return isFinite(t) ? new Date(t - 3 * 3600000).toISOString().slice(11, 16) : '--:--'; };
const cur = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

export function blocoVendasDia({ cache, movlog, toques, lig, iara, fila, fq, hoje, diag } = {}) {
  const cards = (cache && cache.cards) || [], porId = new Map(cards.map(c => [c.id, c]));
  const quem = id => { const c = porId.get(id); return c ? cur(c.nome, 60) + (c.empresa ? ' (' + cur(c.empresa, 50) + ')' : '') : 'card ' + id; };
  const L = [`FLORESTA DE VENDAS — DIA ${hoje} (horário de Brasília). Leads aparecem pelo nome; e-mail e telefone não entram aqui.`];
  if (!cards.length) L.push('Funil: sem leitura gravada agora (abra a Floresta de Vendas para atualizar). O que segue vem dos registros do sistema.');
  else { const n = {}; cards.forEach(c => { n[c.etapa] = (n[c.etapa] || 0) + 1; });
    L.push(`Funil agora (${cards.length} cards, lido em ${cur(cache.gerado_em, 16).replace('T', ' ')} UTC): ` + Object.entries(n).sort((a, b) => b[1] - a[1]).map(([e, q]) => `${et(e)} ${q}`).join(', ')); }
  // abordagens do dia, por canal
  const ab = [];
  for (const [id, T] of Object.entries(toques || {})) for (const t of T || []) if (diaSP(t.em) === hoje) ab.push({ em: t.em, txt: `${quem(id)} · ${t.canal || 'whatsapp'} (toque ${t.n || '?'}${t.resultado ? ', ' + cur(t.resultado, 60) : ''})` });
  for (const [id, z] of Object.entries(lig || {})) for (const t of (z && z.tentativas) || []) if (diaSP(t.em) === hoje) ab.push({ em: t.em, txt: `${quem(id)} · ligação: ${cur(t.resultado, 40) || 'sem resultado'}${t.nota ? ' — ' + cur(t.nota, 120) : ''}${t.por ? ' (por ' + t.por + ')' : ''}` });
  for (const [id, z] of Object.entries(iara || {})) if (z && diaSP(z.enviado_em) === hoje) ab.push({ em: z.enviado_em, txt: `${quem(id)} · WhatsApp enviado pelo sistema${z.por ? ' (por ' + z.por + ')' : ''}` });
  for (const f of fila || []) if (f && diaSP(f.email_enviado_em) === hoje) ab.push({ em: f.email_enviado_em, txt: `${cur(f.nome || quem(f.card_id), 80)} · e-mail enviado${f.email_enviado_por ? ' (por ' + f.email_enviado_por + ')' : ''}${f.assunto ? ': "' + cur(f.assunto, 70) + '"' : ''}` });
  ab.sort((a, b) => String(a.em).localeCompare(String(b.em)));
  L.push(ab.length ? `LEADS ABORDADOS HOJE (${ab.length} contato(s) registrados no sistema):\n` + ab.slice(0, 60).map(a => `- ${horaSP(a.em)} ${a.txt}`).join('\n') : 'LEADS ABORDADOS HOJE: nenhum contato registrado no sistema hoje (ligação, WhatsApp pelo sistema, e-mail ou toque).');
  // quem entrou hoje na etapa atual (data vinda do HubSpot / dos registros)
  const ent = cards.filter(c => diaSP(c.desde) === hoje);
  if (ent.length) L.push(`ENTRARAM HOJE NA ETAPA ATUAL (${ent.length}):\n` + ent.slice(0, 50).map(c => `- ${cur(c.nome, 60)}${c.empresa ? ' (' + cur(c.empresa, 50) + ')' : ''} → ${et(c.etapa)}`).join('\n'));
  // movimentos feitos na tela
  const mv = (movlog || []).filter(m => diaSP(m.em) === hoje);
  L.push(mv.length ? `MOVIMENTAÇÕES DO FUNIL HOJE, feitas na Floresta (${mv.length}):\n` + mv.slice(0, 60).map(m => `- ${horaSP(m.em)} ${cur(m.nome, 70)}: ${et(m.de)} → ${et(m.para)}${m.por ? ' (por ' + m.por + ')' : ''}${m.ok === false ? ' — NÃO concluída: ' + cur(m.texto, 100) : ''}`).join('\n')
    : 'MOVIMENTAÇÕES DO FUNIL HOJE, feitas na Floresta: nenhuma registrada.' + (ent.length ? '' : ' Nenhum card entrou em etapa nova hoje.'));
  // liberação automática do dia
  const h = ((fq && fq.historico) || []).filter(x => x.data === hoje);
  if (h.length) L.push('LIBERAÇÃO AUTOMÁTICA HOJE: ' + h.map(x => `${x.n} lead(s) liberado(s)${x.tentativa ? ' na tentativa ' + x.tentativa : ''}${x.por ? ' (' + x.por + ')' : ''}`).join('; '));
  else if (fq) L.push('LIBERAÇÃO AUTOMÁTICA HOJE: nenhuma liberação registrada' + (fq.automacao === false || fq.ativa === false ? ' (automação desligada).' : '.'));
  const pend = (fila || []).filter(f => f && f.status === 'pendente').length; if (pend) L.push(`Decisões aguardando aprovação na Floresta: ${pend}.`);
  // v3.742: os 2 dias anteriores também entram (para "o que foi movimentado nos últimos dois dias"), cada linha com a data
  const ant = [1, 2].map(k => new Date(Date.parse(hoje + 'T12:00:00Z') - k * 86400000).toISOString().slice(0, 10)), nos = d => ant.includes(diaSP(d)), dm = d => { const x = diaSP(d); return x.slice(8) + '/' + x.slice(5, 7); };
  const abA = [];
  for (const [id, T] of Object.entries(toques || {})) for (const t of T || []) if (nos(t.em)) abA.push({ em: t.em, txt: `${quem(id)} · ${t.canal || 'whatsapp'} (toque ${t.n || '?'})` });
  for (const [id, z] of Object.entries(lig || {})) for (const t of (z && z.tentativas) || []) if (nos(t.em)) abA.push({ em: t.em, txt: `${quem(id)} · ligação: ${cur(t.resultado, 40) || 'sem resultado'}` });
  for (const [id, z] of Object.entries(iara || {})) if (z && nos(z.enviado_em)) abA.push({ em: z.enviado_em, txt: `${quem(id)} · WhatsApp enviado pelo sistema` });
  for (const f of fila || []) if (f && nos(f.email_enviado_em)) abA.push({ em: f.email_enviado_em, txt: `${cur(f.nome || quem(f.card_id), 80)} · e-mail enviado` });
  abA.sort((a, b) => String(a.em).localeCompare(String(b.em)));
  const mvA = (movlog || []).filter(m => nos(m.em)), entA = cards.filter(c => nos(c.desde));
  L.push(`DOIS DIAS ANTERIORES (${ant[1].slice(8)}/${ant[1].slice(5, 7)} e ${ant[0].slice(8)}/${ant[0].slice(5, 7)}):`
    + '\n' + (abA.length ? `Abordados (${abA.length}):\n` + abA.slice(0, 50).map(a => `- ${dm(a.em)} ${horaSP(a.em)} ${a.txt}`).join('\n') : 'Abordados: nenhum contato registrado no sistema.')
    + '\n' + (mvA.length ? `Movimentações feitas na Floresta (${mvA.length}):\n` + mvA.slice(0, 50).map(m => `- ${dm(m.em)} ${horaSP(m.em)} ${cur(m.nome, 70)}: ${et(m.de)} → ${et(m.para)}${m.por ? ' (por ' + m.por + ')' : ''}${m.ok === false ? ' — NÃO concluída' : ''}`).join('\n') : 'Movimentações feitas na Floresta: nenhuma registrada.')
    + (entA.length ? `\nEntraram na etapa atual nesses dias (${entA.length}):\n` + entA.slice(0, 40).map(c => `- ${dm(c.desde)} ${cur(c.nome, 60)}${c.empresa ? ' (' + cur(c.empresa, 50) + ')' : ''} → ${et(c.etapa)}`).join('\n') : ''));
  // v3.765: o raio-x calculado pela rotina (meta do dia, feito, prontos e o que segura) — é a fonte para "por que não abordou"
  if (diag && diag.texto) L.push((diag.dia === hoje ? '' : '(raio-x do dia ' + diag.dia + ', o mais recente gravado) ') + cur(diag.texto, 2600));
  else L.push('RAIO-X DAS ABORDAGENS: ainda não calculado (roda nas rotinas das 8h30, 11h30 e 15h30, ou em Floresta → 🩺 Raio-X de hoje).');
  L.push('REGRA DESTA CONVERSA: por aqui você NÃO executa nada na Floresta — não dispara Apollo, não move card, não configura regra, não cria rascunho. Nunca escreva que "está sendo disparado", "foi configurado", "está rodando" ou "trago o resultado amanhã" para algo pedido nesta conversa. Explique o que o sistema já faz sozinho (liberação diária do WhatsApp, ligações da IARA de voz, busca de telefone no Apollo, esteira) e, quando o pedido for uma regra nova, diga que ela precisa ser criada no sistema e ofereça registrar o pedido. Para "por que não abordou", use as causas do RAIO-X, sem inventar motivo.');
  L.push('LIMITE: a conversa da IARA por WhatsApp acontece fora deste sistema; ela aparece aqui quando o card muda de etapa ou quando o HubSpot registra o atendimento. Este bloco cobre hoje e os 2 dias anteriores; para datas mais antigas, diga que não há registro aqui.');
  return L.join('\n');
}
// leads que chegaram pela página de captura (sem e-mail e sem telefone)
export function blocoLeadsNovos(linhas, hoje) {
  const R = (linhas || []).map(l => ({ ...l, dia: diaSP(l.criado_em) })), deHoje = R.filter(l => l.dia === hoje);
  const lin = l => `- ${l.dia.slice(8, 10)}/${l.dia.slice(5, 7)} ${horaSP(l.criado_em)} ${cur(l.nome, 50) || 'sem nome'}${l.empresa ? ' (' + cur(l.empresa, 50) + ')' : ''}${l.cargo ? ', ' + cur(l.cargo, 40) : ''} · campanha: ${cur(l.campanha, 40) || 'sem campanha'} · origem: ${cur(l.origem, 30) || '—'} · situação: ${cur(l.status, 20) || 'novo'}${l.reuniao_marcada_em ? ' · REUNIÃO MARCADA' : ''}`;
  if (!R.length) return 'LEADS NOVOS DA PÁGINA DE CAPTURA (14 dias): nenhum lead entrou.';
  return `LEADS NOVOS DA PÁGINA DE CAPTURA: ${deHoje.length} hoje, ${R.length} nos últimos 14 dias (mais recentes primeiro):\n` + R.slice(0, 40).map(lin).join('\n');
}
// a pergunta é sobre campanhas, leads ou funil?
export const pedeComercial = msg => /\b(leads?|funil|abord\w*|prospec\w*|floresta|campanhas?|an[uú]ncios?|posts?|publica\w*|metricool|engajamento|impress\w*|cliques?|marketing|redes? sociais?|instagram|linkedin|facebook|convers[aã]o|capta\w*|captura|iara|reuni(ão|ões) marcad\w*|moviment\w*|kanban|vendas?|vendedor\w*)\b/i.test(String(msg || ''));
