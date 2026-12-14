// lib/floresta-esteira.js — v3.746 · ESTEIRA AUTOMÁTICA da Floresta (regra pura)
// Pedido do fundador (14/12/2026): o funil tem de andar sozinho até a Abordagem por e-mail quando as etapas anteriores não dão resultado,
// em vez de o lead ficar parado em Contato frio, Frio qualificado ou Abordagem telefônica esperando alguém.
// O que esta regra faz: decide QUEM vai para a coluna "Abordagem por e-mail". Não envia nada — o envio do e-mail continua sendo um clique humano.
export const ESTEIRA = { frio_dias: 3, fq_pendencia_dias: 2, fq_fila_dias: 10, iara_sem_telefone_dias: 1 };
const temEmail = c => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c.email || '').trim());
const temFone = c => String(c.telefone || '').replace(/\D/g, '').length >= 10;
const NAO_INSISTIR = ['saiu_empresa', 'nao_e_a_pessoa', 'sem_interesse'];

// c: card da Floresta · du: dias úteis na etapa atual · devolve { para, motivo } ou { fica, motivo } ou null (regra não se aplica)
export function destinoEsteira(c, du, { excluido = false } = {}) {
  if (!c || !['frio', 'frio_qualificado', 'iara', 'ligacao'].includes(c.etapa)) return null;
  if (c.manual) return { fica: true, motivo: 'posição definida à mão pelo fundador' };
  if (excluido) return { fica: true, motivo: 'retirado da fila' };
  if (NAO_INSISTIR.includes(c.iara_desfecho)) return { fica: true, motivo: 'desfecho da IARA: ' + c.iara_desfecho };
  if (c.respondeu_whats) return { fica: true, motivo: 'o lead respondeu no WhatsApp: precisa de gente, não de e-mail' };
  if (c.nivel === 0) return { fica: true, motivo: 'fora do perfil (nível 0)' };
  const email = temEmail(c); let motivo = null;
  if (c.etapa === 'frio') { if (c.tipo !== 'contato') return null; if (du >= ESTEIRA.frio_dias) motivo = `${du} dias úteis em Contato frio sem conseguir entrar na fila do WhatsApp${[1, 2, 3].includes(c.nivel) ? '' : ' (sem nível calculado)'}`; }
  else if (c.etapa === 'frio_qualificado') { const p = (c.pendencias_fq || []).length;
    if (p && du >= ESTEIRA.fq_pendencia_dias) motivo = `${du} dias úteis no Frio qualificado com pendência que impede o WhatsApp (${c.pendencias_fq[0]})`;
    else if (!p && du >= ESTEIRA.fq_fila_dias) motivo = `${du} dias úteis esperando a liberação diária do WhatsApp`; }
  else if (c.etapa === 'iara') { if (!temFone(c) && du >= ESTEIRA.iara_sem_telefone_dias) motivo = 'está na IARA sem telefone válido'; }
  else if (c.etapa === 'ligacao') { const L = c.ligacao || {}, sla = Number(L.sla) || 5, max = Number(L.max) || 3;
    if ((L.tentativas || 0) >= max) motivo = `${L.tentativas} ligações sem resultado (limite ${max})`;
    else if (du > sla) motivo = `${du} dias úteis na Abordagem telefônica (prazo ${sla}) com ${L.tentativas || 0} de ${max} ligações feitas`; }
  if (!motivo) return null;
  return email ? { para: 'abordagem_email', motivo } : { fica: true, sem_email: true, motivo: motivo + ' — mas não tem e-mail' };
}
export function planoEsteira(cards, diasUteis, excluidos = {}) {
  const mover = [], sem_email = []; const por = {};
  for (const c of cards || []) { const d = destinoEsteira(c, diasUteis(c.desde), { excluido: !!excluidos[c.id] }); if (!d) continue;
    if (d.para) { mover.push({ c, motivo: d.motivo }); por[c.etapa] = (por[c.etapa] || 0) + 1; } else if (d.sem_email) sem_email.push({ card_id: c.id, nome: c.nome, etapa: c.etapa }); }
  return { mover, por_etapa: por, sem_email };
}
