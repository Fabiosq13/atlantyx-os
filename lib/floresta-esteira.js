// lib/floresta-esteira.js — v3.746 · ESTEIRA AUTOMÁTICA da Floresta (regra pura)
// Pedido do fundador (14/12/2026): o funil tem de andar sozinho até a Abordagem por e-mail quando as etapas anteriores não dão resultado,
// em vez de o lead ficar parado em Contato frio, Frio qualificado ou Abordagem telefônica esperando alguém.
// O que esta regra faz: decide QUEM vai para a coluna "Abordagem por e-mail". Não envia nada — o envio do e-mail continua sendo um clique humano.
// v3.747 (fundador, 14/12): do Frio qualificado para o WhatsApp (IARA) em 6 HORAS. Pendência de briefing ("falta …") deixa de segurar; só seguram: sem nível, sem telefone, retirado da fila.
// v3.768: mesmo valor de MAX_TOQUES de lib/floresta-cadencia.js (não importa de lá para não fechar um ciclo de módulos; tests/floresta-esteira.test.js confere que são iguais)
export const MAX_CONTATOS = { 1: 5, 2: 4, 3: 4 };
const MAX_TOQUES = MAX_CONTATOS;
export const pendenciasDuras = c => ((c && c.pendencias_fq) || []).filter(p => !/^falta /i.test(String(p)));
export function prontoParaWhats(c, agoraMs = Date.now()) { if (!c || c.etapa !== 'frio_qualificado' || pendenciasDuras(c).length) return false; const t = Date.parse(c.desde || ''); return !(t > 0) || agoraMs - t >= ESTEIRA.fq_horas_whats * 3600000; }
export const ESTEIRA = { email_dias_remarketing: 15, fq_horas_whats: 24 /* v3.750: 1 dia (o fundador trocou as 6 horas por 1 dia em 14/12) */, frio_horas_qualificar: 1 /* v3.769 (fundador, 18/12): 1 hora (eram 12) */, apollo_horas_resposta: 2 /* v3.769: tempo para o telefone pedido ao Apollo chegar antes de mandar o lead sem telefone para o e-mail */, frio_dias: 3, fq_pendencia_dias: 2, fq_fila_dias: 10, lig_dias: 5 /* v3.770 (fundador, 18/12): teto de 5 dias úteis na ligação (cobre as 4 ligações do nível 1 com um dia de folga) · v3.768: dias úteis NA Abordagem telefônica sem esgotar as ligações antes de ir para o e-mail (antes eram 5 ou 7 contados desde a entrada no WhatsApp: o lead saía sem receber ligação) */, iara_dias_ate_ligacao: 3 };
// v3.747 (fundador, 14/12): Contato frio sobe para Frio qualificado em 12 HORAS; quem não tem telefone vai DIRETO para a Abordagem por e-mail.
// v3.771 (fundador, 18/12): tempo MÁXIMO de permanência em cada etapa automática, para aparecer ao lado do nome da coluna e ser comparado com o tempo do card
export const prazosEtapa = () => ({ frio: { texto: ESTEIRA.frio_horas_qualificar + ' h', horas: ESTEIRA.frio_horas_qualificar }, frio_qualificado: { texto: ESTEIRA.fq_horas_whats + ' h', horas: ESTEIRA.fq_horas_whats }, iara: { texto: ESTEIRA.iara_dias_ate_ligacao + ' dias úteis', dias_uteis: ESTEIRA.iara_dias_ate_ligacao },
  ligacao: { texto: ESTEIRA.lig_dias + ' dias úteis', dias_uteis: ESTEIRA.lig_dias }, abordagem_email: { texto: ESTEIRA.email_dias_remarketing + ' dias úteis após o envio', dias_uteis: null } });
export const temTelefone = c => String((c && c.telefone) || '').replace(/\D/g, '').length >= 10;
export function frioParaQualificar(c, agoraMs = Date.now(), { excluido = false } = {}) {
  if (!c || c.etapa !== 'frio' || c.tipo !== 'contato' || c.manual || excluido || c.nivel === 0) return false;   // v3.769: com ou sem telefone — o telefone é buscado no Apollo já no Frio qualificado
  const t = Date.parse(c.desde || ''); return !(t > 0) || agoraMs - t >= ESTEIRA.frio_horas_qualificar * 3600000;
}
const temEmail = c => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c.email || '').trim());
const temFone = c => temTelefone(c);
const NAO_INSISTIR = ['nao_e_a_pessoa'];
// v3.748 (fundador, 14/12): quem a IARA marcou como SEM INTERESSE ou que SAIU DA EMPRESA vai direto para a Abordagem por e-mail
const DESFECHO_EMAIL = { sem_interesse: 'a IARA registrou que não tem interesse', saiu_empresa: 'a IARA registrou que saiu da empresa' };

// c: card da Floresta · du: dias úteis na etapa atual · devolve { para, motivo } ou { fica, motivo } ou null (regra não se aplica)
// apolloEm: quando o telefone deste lead foi pedido ao Apollo (null = ainda não pedido) · agoraMs: relógio (para teste)
export function destinoEsteira(c, du, { excluido = false, apolloEm = null, agoraMs = Date.now() } = {}) {
  if (!c || !['frio', 'frio_qualificado', 'iara', 'ligacao'].includes(c.etapa)) return null;
  if (c.manual) return { fica: true, motivo: 'posição definida à mão pelo fundador' };
  if (excluido) return { fica: true, motivo: 'retirado da fila' };
  if (NAO_INSISTIR.includes(c.iara_desfecho)) return { fica: true, motivo: 'desfecho da IARA: ' + c.iara_desfecho };
  if (DESFECHO_EMAIL[c.iara_desfecho] && (c.etapa !== 'frio' || c.tipo === 'contato')) { const m = DESFECHO_EMAIL[c.iara_desfecho] + ': vai direto para o e-mail'; return temEmail(c) ? { para: 'abordagem_email', motivo: m } : { fica: true, sem_email: true, motivo: m + ' — mas não tem e-mail' }; }
  if (c.respondeu_whats) return { fica: true, motivo: 'o lead respondeu no WhatsApp: precisa de gente, não de e-mail' };
  if (c.nivel === 0) return { fica: true, motivo: 'fora do perfil (nível 0)' };
  const email = temEmail(c); let motivo = null, esgotou = false;
  if (c.etapa === 'frio' && c.tipo !== 'contato') return null;
  // v3.769 (fundador, 18/12): sem telefone NÃO vai mais direto para o e-mail a partir do Contato frio. O lead sobe para o Frio qualificado, o Apollo busca o telefone (10 por dia) e só então decide: com telefone → WhatsApp; sem telefone → e-mail.
  const semFone = !temFone(c), apolloT = Date.parse(apolloEm || ''), apolloTentou = apolloT > 0 && agoraMs - apolloT >= ESTEIRA.apollo_horas_resposta * 3600000;
  if (semFone && ['iara', 'ligacao'].includes(c.etapa)) motivo = 'sem telefone válido: vai direto para o e-mail';
  else if (semFone && c.etapa === 'frio_qualificado') { if (apolloTentou) motivo = 'o Apollo não encontrou telefone: vai para o e-mail'; else if (du >= ESTEIRA.fq_fila_dias) motivo = `${du} dias úteis no Frio qualificado sem telefone e sem resposta do Apollo`; }
  else if (c.etapa === 'frio') { if (du >= ESTEIRA.frio_dias) motivo = `${du} dias úteis em Contato frio sem conseguir entrar na fila do WhatsApp${[1, 2, 3].includes(c.nivel) ? '' : ' (sem nível calculado)'}`; }
  else if (!semFone && c.etapa === 'frio_qualificado') { const duras = pendenciasDuras(c), p = duras.length;
    if (p && du >= ESTEIRA.fq_pendencia_dias) motivo = `${du} dias úteis no Frio qualificado com pendência que impede o WhatsApp (${duras[0]})`;
    else if (!p && du >= ESTEIRA.fq_fila_dias) motivo = `${du} dias úteis esperando a liberação diária do WhatsApp`; }
  else if (c.etapa === 'ligacao') { const L = c.ligacao || {}, max = Number(L.max) || 3, naEtapa = L.auto ? Math.max(0, du - ESTEIRA.iara_dias_ate_ligacao) : du;   // v3.768: quem entrou sozinho traz a data do WhatsApp; o prazo da ligação conta da entrada na ligação
    if ((L.tentativas || 0) >= max) { motivo = `${L.tentativas} ligações sem resultado (limite ${max})`; esgotou = true; }
    else if (naEtapa > ESTEIRA.lig_dias) motivo = `${naEtapa} dias úteis na Abordagem telefônica (prazo ${ESTEIRA.lig_dias}) com ${L.tentativas || 0} de ${max} ligações feitas`; }
  // v3.768 (fundador, 18/12): estourou o máximo de contatos com o lead (WhatsApp + ligações do nível) → vai DIRETO para o e-mail
  if (!motivo && ['frio_qualificado', 'iara', 'ligacao'].includes(c.etapa) && MAX_TOQUES[c.nivel] && (c.toques || []).length >= MAX_TOQUES[c.nivel]) { motivo = `já recebeu os ${MAX_TOQUES[c.nivel]} contatos permitidos para o nível ${c.nivel} (WhatsApp e ligações)`; esgotou = true; }
  if (!motivo) return null;
  // v3.768 (fundador, 18/12, corrige a v3.765): quem esgotou os contatos vai para a Abordagem por e-mail MESMO sem e-mail cadastrado (lá a busca do Apollo procura o e-mail) — NÃO é congelado
  if (esgotou) return { para: 'abordagem_email', motivo: motivo + (email ? '' : ' — sem e-mail cadastrado: precisa buscar o e-mail'), ...(email ? {} : { falta_email: true }) };
  return email ? { para: 'abordagem_email', motivo } : { fica: true, sem_email: true, motivo: motivo + ' — mas não tem e-mail' };
}
// v3.768: quem a esteira tirou da Abordagem telefônica só por PRAZO (sem ter esgotado as ligações — o prazo contava desde o WhatsApp e o limite era de 3 ligações por dia) volta para a ligação, uma vez, se o e-mail ainda não saiu
export function voltaParaLigacao(c, z, em, jaVoltou = false) {
  if (!c || c.etapa !== 'abordagem_email' || !z || !z.esteira || jaVoltou || c.manual || !temTelefone(c)) return false;
  if (em && (em.enviado || em.respondeu)) return false;
  return /dias úteis na Abordagem telefônica/i.test(String(z.motivo || ''));
}
// v3.765 (fundador, 18/12): quem foi para a Abordagem por e-mail POR FALTA DE TELEFONE e depois ganhou telefone (Apollo) volta para a fila do WhatsApp.
// z: marcação da Abordagem por e-mail · em: situação do e-mail do card · jaVoltou: já voltou uma vez (não fica indo e voltando)
export function voltaComTelefone(c, z, em, jaVoltou = false) {
  if (!c || c.etapa !== 'abordagem_email' || !z || jaVoltou || c.manual || !temTelefone(c)) return false;
  if (em && (em.enviado || em.respondeu)) return false;   // já recebeu o e-mail: segue a linha do e-mail
  return !!z.lote && (!z.esteira || /^sem telefone/i.test(String(z.motivo || '')));
}
export function planoEsteira(cards, diasUteis, excluidos = {}, apollo = {}) {
  const mover = [], sem_email = [], congelar = []; const por = {};
  for (const c of cards || []) { const d = destinoEsteira(c, diasUteis(c.desde), { excluido: !!excluidos[c.id], apolloEm: apollo[c.id] || null }); if (!d) continue;
    if (d.para === 'congelado') congelar.push({ c, motivo: d.motivo });
    else if (d.para) { mover.push({ c, motivo: d.motivo }); por[c.etapa] = (por[c.etapa] || 0) + 1; } else if (d.sem_email) sem_email.push({ card_id: c.id, nome: c.nome, etapa: c.etapa }); }
  return { mover, por_etapa: por, sem_email, congelar };
}

// v3.747: fim da linha do e-mail — recebeu o e-mail, não respondeu em 15 dias úteis → Remarketing (aprovado pelo fundador em 14/12).
// em: { enviado, enviado_em, respondeu, devolvido } vindo da fila de e-mails do Time de Vendas · duEnvio: dias úteis desde o envio
export function paraRemarketing(c, em, duEnvio) {
  if (!c || c.etapa !== 'abordagem_email' || !em || !em.enviado || em.respondeu) return null;
  if (em.devolvido) return null;   // e-mail devolvido é endereço errado: precisa de correção, não de remarketing
  return duEnvio >= ESTEIRA.email_dias_remarketing ? { para: 'remarketing', motivo: `e-mail enviado há ${duEnvio} dias úteis, sem resposta` } : null;
}

// v3.751: LIMITE DIÁRIO DO WHATSAPP "confortável". A Meta não publica um número diário seguro: na API oficial o teto inicial é de 250 destinatários
// novos por 24 h; para número ligado por conexão não oficial, a recomendação dos provedores é subir aos poucos e ficar em torno de 40 envios ativos por dia.
// O que derruba um número é o salto brusco de volume e a denúncia de quem recebe. Por isso o padrão é uma RAMPA: 15 no primeiro dia útil, +5 por dia útil, até 40.
export const RAMPA_WHATS = { inicio: '2026-12-14', primeiro: 15, passo: 5, teto: 40 };
export function limiteWhatsRampa(hoje = new Date().toISOString().slice(0, 10), R = RAMPA_WHATS) {
  let n = 0; const fim = Date.parse(hoje + 'T12:00:00Z'); for (let t = Date.parse(R.inicio + 'T12:00:00Z') + 86400000; t <= fim; t += 86400000) { const w = new Date(t).getUTCDay(); if (w && w < 6) n++; }
  return Math.max(R.primeiro, Math.min(R.teto, R.primeiro + R.passo * n));
}
// envios espalhados no dia: cada uma das 3 liberações solta no máximo a sua parte do limite (só para limite de 10 ou mais)
export function cotaDaTentativa(capDia, tentativa, total, jaLiberados = 0) {
  if (capDia < 10) return Math.max(0, capDia - jaLiberados);
  return Math.max(0, Math.ceil(capDia * Math.min(total, Math.max(1, tentativa)) / total) - jaLiberados);
}
