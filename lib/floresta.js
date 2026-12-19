import { calcularNivel, lerPorteInformado } from './floresta-nivel.js';
import { decidirContato, MAX_TOQUES } from './floresta-cadencia.js';
import { enviarAvisoVendedor, enviarEmailLead, blocoLead, vendedorDe, ehWX } from './floresta-email.js';
import { criarApresentacoes } from './apresentacao.js';
import { mapaMinimo } from './mapa-minimo.js';
import { leadRespondeu } from './floresta-resumo.js';
import * as LM from './floresta-limites.js';   // v3.670: limites dinâmicos por funil e canal
import { cardNoFunil, idsDoPayload } from './floresta-acesso.js'; // v3.569
import { limiteWhatsRampa, cotaDaTentativa, paraRemarketing, planoEsteira, frioParaQualificar, prontoParaWhats, pendenciasDuras, ESTEIRA, voltaComTelefone, voltaParaLigacao, temTelefone, prazosEtapa } from './floresta-esteira.js';
import { diagnosticar, resumoTexto, ordenarComReserva } from './floresta-diagnostico.js'; // v3.765: raio-x das abordagens do dia // v3.746: o funil anda sozinho até a Abordagem por e-mail
import { alvoDaCampanha, tagDe, briefingDaTag, funilPorCampanha, K_CAMP_TAG } from './campanha-alvo.js'; // v3.736: campanha → Apollo → Floresta
import { ANGULOS as PB_ANGULOS, K_PB } from './playbook.js';
// lib/floresta.js — v3.440 · FLORESTA DE VENDAS · trilha T3 (Vendas)
//
// Visão de floresta da venda: TODOS os contatos (com e sem negócio) e TODOS os negócios do HubSpot numa jornada única,
// do contato frio ao cliente, com etapas lógicas além do funil do HubSpot:
//   frio → abordado → engajado → qualificado → reuniao → proposta → negociacao → cliente   (+ congelado, perdido)
// Cada etapa tem um TEMPO LIMITE (SLA, dias). Estourou → a IA avisa e recomenda UMA decisão: AVANÇAR (com a ação que leva ao
// próximo passo), CONGELAR (etapa de espera com data para voltar) ou DESISTIR. A IA só PROPÕE: a fila de aprovação é do
// fundador. Aprovado → o sistema executa o que é interno (etapa no HubSpot, negócio, To-do, congelar) e deixa as mensagens
// prontas (WhatsApp/e-mail abrem preenchidos; nada é enviado sozinho — regra da casa).
// kv: vendas:floresta:cfg (SLA), :fila (decisões), :congelados, :insights, :cache.

export const ETAPAS = [
  { id: 'frio', nome: 'Contato frio', icone: '❄️', sla: 21, dica: 'na base, nunca abordado' },
  { id: 'frio_qualificado', nome: 'Frio qualificado', icone: '📋', sla: null, dica: 'fila de espera: frio já qualificado (nível + briefing), aguardando a liberação diária para a abordagem' },   // v3.531
  { id: 'iara', nome: 'Atendimento IARA (SDR)', icone: '🤖', sla: 10, dica: 'Fluxo IA = IA no HubSpot: a IARA aborda e conversa no WhatsApp' },   // v3.441
  { id: 'ligacao', nome: 'Abordagem telefônica', icone: '📞', sla: 5, dica: 'ligação: IARA de voz para volume (5 dias úteis, 3 tentativas) e Ademir para decisores (7 dias úteis, 4 tentativas)' },   // v3.463
  { id: 'abordagem_email', nome: 'Abordagem por e-mail', icone: '✉️', sla: 7, dica: 'sem telefone, com e-mail: abordagem por e-mail (o sistema só cria rascunho; envio é decisão sua)' },   // v3.558
  { id: 'abordado', nome: 'Abordado', icone: '📨', sla: 7, dica: 'recebeu contato, ainda sem resposta' },
  { id: 'engajado', nome: 'Lead engajado', icone: '🔥', sla: 7, dica: 'respondeu, baixou material, veio de campanha' },
  { id: 'qualificado', nome: 'Qualificado', icone: '🎯', sla: 5, dica: 'tem dor, verba e decisor — falta reunião' },
  { id: 'reuniao', nome: 'Reunião / diagnóstico', icone: '🤝', sla: 10, dica: 'negócio aberto, descoberta' },
  { id: 'proposta', nome: 'Proposta', icone: '📄', sla: 14, dica: 'proposta enviada' },
  { id: 'negociacao', nome: 'Negociação', icone: '⚖️', sla: 21, dica: 'preço, jurídico, contrato' },
  { id: 'cliente', nome: 'Cliente', icone: '🏆', sla: null, dica: 'ganho' },
  { id: 'remarketing', nome: 'Remarketing', icone: '📣', sla: null, dica: 'público de remarketing (anúncios, e-mail, conteúdo) até reaquecer' },   // v3.442
  { id: 'congelado', nome: 'Congelado (espera)', icone: '🧊', sla: null, dica: 'decidido esperar — volta na data marcada' },
  { id: 'perdido', nome: 'Perdido / desistido', icone: '🍂', sla: null, dica: 'perdido ou desistido' },
];
const ORD = Object.fromEntries(ETAPAS.map((e, i) => [e.id, i]));
const K = { rmk: 'vendas:floresta:remarketing', iara: 'vendas:floresta:iara', cfg: 'vendas:floresta:cfg', fila: 'vendas:floresta:fila', cong: 'vendas:floresta:congelados', ins: 'vendas:floresta:insights', cache: 'vendas:floresta:cache', lig: 'vendas:floresta:ligacao', morno: 'vendas:floresta:mornos', abtodo: 'vendas:floresta:abordagem_todo', aid: 'vendas:floresta:apollo_ids', nivel: 'vendas:floresta:nivel', brief: 'vendas:floresta:briefing', toq: 'vendas:floresta:toques', fq: 'vendas:floresta:fq', excl: 'vendas:floresta:exclusao', temp: 'vendas:floresta:temp', man: 'vendas:floresta:manual', eml: 'vendas:floresta:abordagem_email', movlog: 'vendas:floresta:movlog', camp: K_CAMP_TAG, diag: 'vendas:floresta:diag', enr: 'vendas:floresta:enriq_auto', volta: 'vendas:floresta:volta_telefone' };
const DECISOR = /\b(ceo|cfo|cio|cto|coo|cdo|cmo|diretor|diretora|director|head|presidente|vp|vice|s[oó]cio|owner|founder|fundador|superintendente|chief|gerente geral)\b/i;
const dia = 86400000, hojeISO = () => new Date().toISOString().slice(0, 10);
const nrm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// v3.463: etapa 📞 Abordagem telefônica (spec "Abordagem telefônica — especificação", 12/11/2026)
export const LIGACAO = { vendedor: 'Ademir Souza', vendedor_email: 'ademir.souza@atlanteam.com.br', agenda: 'quarta e quinta, 10h30–12h', entrar_apos_iara_dias_uteis: 3,
  A: { quem: 'Ademir + copiloto de IA', sla: 7, tentativas: 4 }, B: { quem: 'IARA voz', sla: 5, tentativas: 3 } };
export const RESULTADOS_LIGACAO = [['reuniao', 'Reunião marcada'], ['interessado', 'Interessado, sem data'], ['agora_nao', 'Agora não (retornar depois)'], ['sem_interesse', 'Sem interesse'], ['nao_atendeu', 'Não atendeu'], ['numero_errado', 'Número errado'], ['nao_ligar', 'Pediu para não ligar']];
const _diasUteis = d => { if (!d) return 0; let n = 0, t = new Date(Date.parse(d)); const fim = new Date(); while (t < fim) { t = new Date(t.getTime() + dia); const w = t.getDay(); if (w && w < 6 && t <= fim) n++; } return n; };
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
// v3.531: rota por nível (N1 → Ademir/A · N2 e N3 → IARA voz/B); só vale com a Frio qualificado ligada e se o card tem nível. Sem nível: regra de antes.
const _caminhoPadrao = (c, ativo) => ativo && c.nivel === 1 ? 'A' : ativo && (c.nivel === 2 || c.nivel === 3) ? 'B' : (c.decisor ? 'A' : _sorteio(c.id));
const _sorteio = id => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h) % 2 ? 'B' : 'A'; };
const TENTATIVAS_DIA = 3;   // v3.698: quantas vezes por dia útil a rotina tenta liberar o Frio qualificado (dentro do limite do dia)
export function criarFloresta({ hs, getSql, claude, todoCriar, todoListar, todoConcluir, normTelefone, apolloBuscar, avisarVendedor = enviarAvisoVendedor, enviarLead = enviarEmailLead }) {
  async function kv(k, v) { const sql = await getSql();
    if (v === undefined) { const r = await sql`SELECT value FROM kv_store WHERE key = ${k} LIMIT 1`; const x = r[0]?.value; return typeof x === 'string' ? JSON.parse(x) : (x ?? null); }
    await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; return v; }
  async function cfg() { const c = (await kv(K.cfg)) || {}; return { sla: { ...Object.fromEntries(ETAPAS.map(e => [e.id, e.sla])), ...(c.sla || {}) }, meta_vendas_mes: c.meta_vendas_mes || 4,
    // v3.531: Frio qualificado — tudo DESLIGADO por padrão (a IARA atual segue como sempre até o fundador ligar)
    fq_ativo: !!c.fq_ativo, liberacao_limite_dia: { whatsapp: limiteWhatsRampa(hojeSP()), ...(c.lim_whats_60 ? (c.liberacao_limite_dia || {}) : {}) } /* v3.751: limite confortável em rampa (15 → 40, +5 por dia útil) a pedido do fundador (14/12); se ele salvar um número na Configuração, vale o dele */, limite_whats_rampa: !c.lim_whats_60, enriq_auto_dia: (c.enriq_auto_dia == null || (c.enriq_auto_dia === 15 && !c.enriq_auto_em)) ? 10 : c.enriq_auto_dia /* v3.769 (fundador, 18/12): 10 por dia ·  v3.765: quantos telefones a rotina pede por dia ao Apollo para leads sem telefone (0 = desligado; gasta créditos de celular) */, voz_sem_limite: c.voz_sem_limite !== false, voz_inclui_vendedor: c.voz_inclui_vendedor !== false, /* v3.767 (fundador, 18/12): a IARA de voz liga para TODOS os prontos da Abordagem telefônica, sem limite diário, inclusive os do vendedor */ voz_auto_dia: c.voz_auto_dia_em ? (c.voz_auto_dia ?? 10) : 10 /* v3.766 (fundador, 18/12): 10 ligações por dia; o valor salvo antes desta versão deixa de valer */ /* v3.669: ligações automáticas da IARA de voz por dia útil (0 = desligado) */, limites_funil: (c.limites_funil && c.limites_funil.grade && !c.lim_whats_60 ? { ...c.limites_funil, grade: { ...c.limites_funil.grade, padrao: { ...(c.limites_funil.grade.padrao || {}), whatsapp: limiteWhatsRampa(hojeSP()) } } } : c.limites_funil) || null /* v3.670: grade por funil × canal + ajuste automático (nulo = limite geral antigo) */, parado_alerta_dias: c.parado_alerta_dias ?? 5, parado_mover_dias: c.parado_mover_dias ?? 5,
    parado_mover_ativo: !!c.parado_mover_ativo, parado_limite_dia: { 1: null, 2: null, 3: null, ...(c.parado_limite_dia || {}) } }; }

  // ── etapa do negócio pela etapa do pipeline (rótulo primeiro, probabilidade depois)
  function etapaDeal(st) {
    if (!st) return 'qualificado'; const l = nrm(st.label);   // v3.674: sem etapa conhecida não é "reunião" — reunião só para quem tem reunião de fato
    if (st.closed) return st.prob >= 1 || /ganh|won|fechad.*ganh/.test(l) ? 'cliente' : 'perdido';
    if (/desqualif|descart|sem perfil|sem fit|nao qualific|fora do perfil/.test(l)) return 'perdido';   // v3.674: "Desqualificação" casava com "qualif" e caía em Qualificado
    if (/negoci|contrat|juridic|assinatura|compras/.test(l)) return 'negociacao';
    if (/propost|orcament|cotac/.test(l)) return 'proposta';
    if (/reuni|diagnost|discovery|apresenta|demo|poc|levantamento/.test(l)) return 'reuniao';
    if (/qualif|lead|contato|prospec/.test(l)) return 'qualificado';
    const p = st.prob; return p == null ? 'qualificado' : p >= 0.7 ? 'negociacao' : p >= 0.4 ? 'proposta' : p >= 0.15 ? 'reuniao' : 'qualificado';
  }
  // ── etapa do contato sem negócio (ciclo de vida + status do lead + sinais de contato)
  function etapaContato(p) {
    const lc = String(p.lifecyclestage || ''), ls = String(p.hs_lead_status || '').toUpperCase();
    if (lc === 'customer') return 'cliente';
    if (/UNQUALIFIED/.test(ls)) return 'perdido';
    if (lc === 'salesqualifiedlead' || lc === 'opportunity') return 'qualificado';
    if (lc === 'marketingqualifiedlead' || /CONNECTED|IN_PROGRESS|OPEN_DEAL/.test(ls)) return 'engajado';
    if (p.notes_last_contacted || /ATTEMPTED/.test(ls) || Number(p.num_contacted_notes || 0) > 0) return 'abordado';
    if (p.hs_analytics_source && /PAID|SOCIAL|ORGANIC|EMAIL_MARKETING|REFERRALS|DIRECT/.test(p.hs_analytics_source) && lc === 'lead') return 'engajado';
    return 'frio';
  }
  function desdeContato(p, e) {
    const d = { frio: p.createdate, abordado: p.notes_last_contacted || p.notes_last_updated, engajado: p.hs_lifecyclestage_marketingqualifiedlead_date || p.notes_last_updated || p.hs_lifecyclestage_lead_date,
      qualificado: p.hs_lifecyclestage_salesqualifiedlead_date || p.hs_lifecyclestage_opportunity_date, cliente: p.hs_lifecyclestage_customer_date, perdido: p.lastmodifieddate }[e];
    return d || p.createdate || null;
  }
  const dias = d => d ? Math.max(0, Math.floor((Date.now() - Date.parse(d)) / dia)) : null;
  function temperatura(c) { // 0–100: etapa, decisor, valor, contato recente, atraso
    let t = { abordagem_email: 18, remarketing: 12, frio: 10, frio_qualificado: 14, iara: 22, abordado: 20, engajado: 40, qualificado: 55, reuniao: 65, proposta: 75, negociacao: 85, cliente: 100, congelado: 15, perdido: 0 }[c.etapa] ?? 10;
    if (c.morno) t += 15; // v3.470: lead morno (empresa com intenção de compra / visitou o site, vindo de lista do Apollo)
    if (c.decisor) t += 8; if (c.valor > 0) t += Math.min(10, Math.log10(c.valor) * 2);
    const u = dias(c.ultimo_contato); if (u != null) t += u <= 7 ? 8 : u <= 30 ? 3 : -6; if (c.atrasado) t -= 10;
    return Math.max(0, Math.min(100, Math.round(t)));
  }

  // v3.445: campos da IARA no HubSpot (contatos) — achados pelo RÓTULO, porque o nome interno é do portal:
  // "Fluxo IA" (= IA → lead no atendimento da IARA), "Atendido pela IA" (IARA já mandou WhatsApp), "Resumo SDR Atlantyx"
  // (resumo da conversa) e "Abordagem" (tag com a forma de abordagem, preenchida pelo usuário).
  // v3.569: campo "Propriedade do Lead" (bizdev) do HubSpot — achado pelo rótulo (contato e negócio); sem ele, o card mostra o dono do HubSpot
  async function propLead(forcar) {
    const k = 'vendas:floresta:prop_lead'; const c = !forcar && await kv(k); if (c && Date.now() - Date.parse(c.em) < 24 * 3600000) return c;
    const n = x => nrm(x).replace(/[^a-z0-9]+/g, ' ').trim(), out = { em: new Date().toISOString(), contato: null, negocio: null, rotulo: null };
    for (const [obj, chave] of [['contacts', 'contato'], ['deals', 'negocio']]) { try { const L = (await hs('/crm/v3/properties/' + obj)).results || [];
      const p = L.find(x => /propriedade do lead/.test(n(x.label))) || L.find(x => /bizdev|biz dev/.test(n(x.label)) || /bizdev|biz dev/.test(n(x.name).replace(/_/g, ' ')));
      if (p) { out[chave] = { name: p.name, ops: (p.options || []).map(o => ({ v: o.value, l: o.label })), owner: p.externalOptions || p.referencedObjectType === 'OWNER' }; out.rotulo = out.rotulo || p.label; } } catch (_) {} }
    await kv(k, out); return out;
  }
  async function propsIA(forcar) {
    const k = 'vendas:floresta:props_ia'; const c = !forcar && await kv(k); if (c && c.v === 3 && Date.now() - Date.parse(c.em) < 24 * 3600000) return c;
    const L = (await hs('/crm/v3/properties/contacts')).results || []; const n = x => nrm(x).replace(/[^a-z0-9]+/g, ' ').trim();
    const ach = re => L.find(p => re.test(n(p.label)) || re.test(n(p.name).replace(/_/g, ' ')));
    const f = L.find(p => p.name === 'fluxo_de_atendimento') || ach(/^fluxo (da )?ia$/) || ach(/fluxo ia/) || ach(/fluxo de atendimento/), /* v3.458: nomes internos fluxo_de_atendimento e abordagem */ a = ach(/^atendid[oa] (pela|pelo|por) (a )?ia$/) || ach(/atendid[oa].*\bia\b/), r = ach(/resumo.*sdr/), ab = L.find(p => p.name === 'abordagem') || ach(/^abordagem$/) || ach(/^(forma de |tag de )?abordagem/);
    // v3.458: o campo que MARCA o lead para a IARA é "atendido_pela_ia" (nome interno, informado pelo fundador)
    const mc = L.find(p => p.name === 'atendido_pela_ia') || a;
    const out = { v: 3, abordagem_campo: ab?.fieldType || null, em: new Date().toISOString(), marca: mc?.name || null, marca_tipo: mc?.type || null, marca_campo: mc?.fieldType || null, marca_opcoes: (mc?.options || []).map(o => ({ v: o.value, l: o.label })), marca_rotulo: mc?.label || null,
      fluxo: f?.name || null, fluxo_tipo: f?.type || null, fluxo_opcoes: (f?.options || []).map(o => ({ v: o.value, l: o.label })), atendido: a?.name || null, atendido_tipo: a?.type || null,
      resumo: r?.name || null, abordagem: ab?.name || null, abordagem_tipo: ab?.type || null, abordagem_opcoes: (ab?.options || []).filter(o => !o.hidden).map(o => ({ v: o.value, l: o.label })),
      rotulos: { fluxo: f?.label || null, atendido: a?.label || null, resumo: r?.label || null, abordagem: ab?.label || null } };
    await kv(k, out); return out;
  }
  const _sim = v => /^(true|sim|yes|1|s)$/i.test(String(v ?? '').trim());
  const _marcado = (v, P) => { const t = String(v ?? '').trim(); if (!t) return false; if (/^(false|nao|não|no|0)$/i.test(t)) return false; const o = (P.marca_opcoes || []).find(x => x.v === t); return o ? !/^(n[aã]o|no|false)$/i.test(String(o.l).trim()) : true; };
  const _ehIA = (v, P) => { const t = String(v ?? '').trim(); if (!t) return false; if (/^ia$/i.test(t)) return true; const o = (P.fluxo_opcoes || []).find(x => x.v === t); return !!o && /^ia$/i.test(String(o.l).trim()); };
  // por que um card FRIO ainda não entra na fila "Frio qualificado" (null = pode entrar)
  function _pendFQ(c, EX) {
    const p = [];
    if (![1, 2, 3].includes(c.nivel)) p.push('sem nível (fora do perfil ou ainda não calculado)');
    if (EX?.cards?.[c.id]) p.push('fora da fila (' + (EX.cards[c.id].motivo || 'retirado') + ')');
    const b = c.briefing || {}; if ([1, 2, 3].includes(c.nivel) && (c.nivel === 3 ? !b.setor_linha : !(b.gancho && /^https?:\/\//i.test(String(b.fonte || ''))))) p.push(c.nivel === 3 ? 'falta a linha de setor do briefing' : 'falta gancho público com link verificável');
    if (!(normTelefone ? normTelefone(c.telefone) : String(c.telefone || '').replace(/\D/g, ''))) p.push('sem telefone válido');
    return p;
  }
  const _motivoFQ = (c, EX) => _pendFQ(c, EX)[0] || null;
  async function carregar({ forcar } = {}) {
    if (!forcar) { const c = await kv(K.cache); if (c && Date.now() - Date.parse(c.gerado_em) < 2 * 60000) return await _comFila(c); }
    const C = await cfg(), avisos = [];
    // pipelines e etapas (inclui fechadas)
    const pipes = (await hs('/crm/v3/pipelines/deals')).results || []; const stage = {};
    pipes.forEach(p => (p.stages || []).forEach(s => { stage[s.id] = { id: s.id, label: s.label, pipeline: p.id, pipeline_nome: p.label, ordem: s.displayOrder, closed: s.metadata?.isClosed === 'true', prob: s.metadata?.probability != null ? Number(s.metadata.probability) : null }; }));
    let owners = {}; try { ((await hs('/crm/v3/owners?limit=200')).results || []).forEach(o => { owners[o.id] = [o.firstName, o.lastName].filter(Boolean).join(' ') || o.email; }); } catch (_) {}
    // negócios (mais recentes primeiro; fechados só dos últimos 120 dias)
    let PL = {}; try { PL = await propLead(forcar); } catch (_) {}
    const dprops = ['dealname', 'amount', 'dealstage', 'pipeline', 'closedate', 'createdate', 'hubspot_owner_id', 'hs_lastmodifieddate', 'notes_last_contacted', 'hs_next_step', ...(PL.negocio ? [PL.negocio.name] : []), ...Object.keys(stage).slice(0, 60).map(id => 'hs_date_entered_' + id)];
    const deals = []; let after;
    do { const d = await hs('/crm/v3/objects/deals/search', 'POST', { filterGroups: [{ filters: [{ propertyName: 'hs_lastmodifieddate', operator: 'GTE', value: String(Date.now() - 365 * dia) }] }], sorts: [{ propertyName: 'hs_lastmodifieddate', direction: 'DESCENDING' }], properties: dprops, limit: 100, ...(after ? { after } : {}) });
      deals.push(...(d.results || [])); after = d.paging?.next?.after; } while (after && deals.length < 400);
    // contatos dos negócios
    const contDe = {}; for (let i = 0; i < deals.length; i += 100) { try { const r = await hs('/crm/v4/associations/deals/contacts/batch/read', 'POST', { inputs: deals.slice(i, i + 100).map(d => ({ id: d.id })) });
      (r.results || []).forEach(x => { contDe[String(x.from?.id)] = (x.to || []).map(t => String(t.toObjectId)); }); } catch (e) { avisos.push('Associações negócio×contato: ' + e.message); break; } }
    // contatos (mais recentes primeiro)
    const cprops = ['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'company', 'jobtitle', 'lifecyclestage', 'hs_lead_status', 'notes_last_contacted', 'notes_last_updated', 'num_contacted_notes', 'hs_analytics_source', 'hs_analytics_source_data_1', 'industry', 'createdate', 'lastmodifieddate', 'hubspot_owner_id', 'num_associated_deals',
      'hs_lifecyclestage_lead_date', 'hs_lifecyclestage_marketingqualifiedlead_date', 'hs_lifecyclestage_salesqualifiedlead_date', 'hs_lifecyclestage_opportunity_date', 'hs_lifecyclestage_customer_date'];
    if (PL.contato && !cprops.includes(PL.contato.name)) cprops.push(PL.contato.name);
    const _pl = (p, o) => { const d = o && p[o.name]; if (!d) return ''; const op = (o.ops || []).find(x => x.v === d); return op ? op.l : (owners[d] || d); };
    let PI = {}; try { PI = await propsIA(forcar); [PI.marca, PI.fluxo, PI.atendido, PI.resumo, PI.abordagem].filter(Boolean).forEach(x => { if (!cprops.includes(x)) cprops.push(x); }); } catch (e) { avisos.push('Campos da IARA no HubSpot: ' + e.message); }
    const _lbl = (v, ops) => { const o = (ops || []).find(x => x.v === v); return o ? o.l : v; };
    const iaDe = p => ({ fluxo_ia: PI.fluxo ? p[PI.fluxo] || '' : '', /* v3.468 (regra do fundador): fluxo_de_atendimento = IA é QUEM a IARA aborda; atendido_pela_ia = true/false diz se a IARA JÁ atendeu (padrão false) */ no_fluxo_ia: PI.fluxo ? _ehIA(p[PI.fluxo], PI) : (PI.marca ? _marcado(p[PI.marca], PI) : false), marca_ia: PI.fluxo ? p[PI.fluxo] || '' : '', atendido_ia: PI.marca ? _marcado(p[PI.marca], PI) : (PI.atendido ? _sim(p[PI.atendido]) : false), resumo_sdr: PI.resumo ? p[PI.resumo] || '' : '', abordagem: PI.abordagem ? String(p[PI.abordagem] || '').split(';').filter(Boolean).map(v => _lbl(v, PI.abordagem_opcoes)).join(', ') : '' });
    const contatos = {}; after = undefined;
    do { const d = await hs('/crm/v3/objects/contacts/search', 'POST', { sorts: [{ propertyName: 'lastmodifieddate', direction: 'DESCENDING' }], properties: cprops, limit: 100, ...(after ? { after } : {}) });
      (d.results || []).forEach(c => { contatos[c.id] = c; }); after = d.paging?.next?.after; } while (after && Object.keys(contatos).length < 600);
    const faltam = [...new Set(Object.values(contDe).flat())].filter(id => !contatos[id]);
    for (let i = 0; i < faltam.length; i += 100) { try { const r = await hs('/crm/v3/objects/contacts/batch/read', 'POST', { properties: cprops, inputs: faltam.slice(i, i + 100).map(id => ({ id })) }); (r.results || []).forEach(c => { contatos[c.id] = c; }); } catch (_) {} }
    const portal = await hs('/account-info/v3/details').then(d => d.portalId).catch(() => null);
    const cong = (await kv(K.cong)) || {}; const hoje = hojeISO(); const cards = []; const comNegocio = new Set();
    for (const d of deals) { const p = d.properties || {}; const st = stage[p.dealstage]; let e = etapaDeal(st);
      if ((e === 'cliente' || e === 'perdido') && dias(p.closedate || p.hs_lastmodifieddate) > 120) continue;
      const cids = contDe[d.id] || []; cids.forEach(id => comNegocio.add(id)); const c0 = contatos[cids[0]]?.properties || {};
      const desde = p['hs_date_entered_' + p.dealstage] || p.hs_lastmodifieddate || p.createdate;
      cards.push({ id: 'n:' + d.id, tipo: 'negocio', hs_id: d.id, nome: p.dealname || '(negócio)', empresa: c0.company || '', contato: [c0.firstname, c0.lastname].filter(Boolean).join(' '), cargo: c0.jobtitle || '', email: c0.email || '', telefone: c0.mobilephone || c0.phone || '', tel_tipo: c0.mobilephone ? 'celular' : c0.phone ? 'fixo' : '', campanha: c0.hs_analytics_source_data_1 || '', setor: c0.industry || '', origem: c0.hs_analytics_source || '',
        contatos: cids.slice(0, 5).map(id => { const q = contatos[id]?.properties || {}; return { id, nome: [q.firstname, q.lastname].filter(Boolean).join(' ') || q.email || id, cargo: q.jobtitle || '' }; }),
        etapa: e, etapa_hs: st ? st.pipeline_nome + ' · ' + st.label : p.dealstage, pipeline: p.pipeline, pipeline_nome: st?.pipeline_nome || (pipes.find(x => String(x.id) === String(p.pipeline))?.label) || '', valor: Number(p.amount) || 0, dono: owners[p.hubspot_owner_id] || '', desde, ultimo_contato: p.notes_last_contacted || null, proximo_passo: p.hs_next_step || '', fechamento: p.closedate || null,
        link: portal ? `https://app.hubspot.com/contacts/${portal}/record/0-3/${d.id}` : null, decisor: DECISOR.test(c0.jobtitle || ''), contato_id: cids[0] || null, prop_lead: _pl(p, PL.negocio) || _pl(c0, PL.contato) || '', ...iaDe(c0) }); }
    for (const [id, c] of Object.entries(contatos)) { if (comNegocio.has(id) || Number(c.properties?.num_associated_deals || 0) > 0) continue; const p = c.properties || {}; const e = etapaContato(p);
      if ((e === 'cliente' || e === 'perdido') && dias(p.lastmodifieddate) > 120) continue;
      cards.push({ id: 'c:' + id, tipo: 'contato', hs_id: id, nome: [p.firstname, p.lastname].filter(Boolean).join(' ') || p.email || '(contato)', empresa: p.company || '', cargo: p.jobtitle || '', email: p.email || '', telefone: p.mobilephone || p.phone || '', tel_tipo: p.mobilephone ? 'celular' : p.phone ? 'fixo' : '',
        etapa: e, etapa_hs: [p.lifecyclestage, p.hs_lead_status].filter(Boolean).join(' · '), valor: 0, dono: owners[p.hubspot_owner_id] || '', desde: desdeContato(p, e), ultimo_contato: p.notes_last_contacted || null, origem: p.hs_analytics_source || '', campanha: p.hs_analytics_source_data_1 || '', setor: p.industry || '',
        link: portal ? `https://app.hubspot.com/contacts/${portal}/record/0-1/${id}` : null, decisor: DECISOR.test(p.jobtitle || ''), contato_id: id, prop_lead: _pl(p, PL.contato) || '', ...iaDe(p) }); }
    // congelados: decisão do fundador vale até a data de volta
    for (const c of cards) { const z = cong[c.id]; if (z && z.ate >= hoje && c.etapa !== 'cliente') { c.etapa_real = c.etapa; c.etapa = 'congelado'; c.congelado = z; c.desde = z.em; } }
    // v3.442: remarketing — decisão do fundador vale até ele mover o card para outra etapa
    // v3.541: card recém-movido — a busca do HubSpot leva alguns segundos para refletir a etapa nova; por 3 minutos vale a etapa para onde o fundador moveu (senão o card "voltava")
    try { const MV = (await kv('vendas:floresta:mov_recente')) || {}; for (const c of cards) { const z = MV[c.id]; if (z && Date.now() - Date.parse(z.em) < 180000 && ORD[z.para] != null && !['congelado'].includes(c.etapa)) c.etapa = z.para; } } catch (_) {}
    const RM = (await kv(K.rmk)) || {};
    for (const c of cards) { const z = RM[c.id]; if (z && c.etapa !== 'cliente' && c.etapa !== 'congelado') { c.etapa_real = c.etapa; c.etapa = 'remarketing'; c.desde = z.em; c.remarketing = z; } }
    // v3.441: quem a IARA abordou fica na etapa "Abordagem IARA" até o HubSpot mostrar avanço (engajado em diante)
    const IA = (await kv(K.iara)) || {};
    // v3.445: campo "Fluxo IA" = IA no HubSpot → o lead está no atendimento da IARA (até avançar para qualificado em diante)
    // v3.539: marca local de quem acabou de ser mandado para a IARA (ou tirado) — a busca do HubSpot demora alguns segundos para refletir o campo,
    // e quem o fundador ARRASTOU para a IARA fica na etapa IARA vindo de qualquer etapa/funil (menos cliente e perdido), até ele mover de novo.
    const MI = (await kv('vendas:floresta:iara_marc')) || {};
    for (const c of cards) { const z = c.contato_id && MI[c.contato_id]; if (!z) continue; if (Date.now() - Date.parse(z.em) < 30 * 60000) c.no_fluxo_ia = !!z.entra; c.iara_forcado = !!(z.entra && z.forcado && c.no_fluxo_ia); }
    for (const c of cards) if (c.no_fluxo_ia && (['frio', 'abordado', 'engajado'].includes(c.etapa) || (c.iara_forcado && !['cliente', 'perdido', 'congelado', 'remarketing'].includes(c.etapa)))) { c.etapa_real = c.etapa; c.etapa = 'iara'; if (!IA[c.id]?.enviado_em) c.desde = (MI[c.contato_id]?.entra && MI[c.contato_id].em) || c.ultimo_contato || c.desde; }   // v3.539: o tempo na IARA conta de quando entrou
    for (const c of cards) { const z = IA[c.id]; if (z?.enviado_em && ['frio', 'abordado', 'iara'].includes(c.etapa)) { if (c.etapa === 'iara') { c.desde = z.enviado_em; c.iara = { enviado_em: z.enviado_em, mensagem: z.mensagem }; continue; } c.etapa_real = c.etapa; c.etapa = 'iara'; c.desde = z.enviado_em; c.iara = { enviado_em: z.enviado_em, mensagem: z.mensagem }; } else if (z?.enviado_em) c.iara = { enviado_em: z.enviado_em }; }
    // v3.463: 📞 Abordagem telefônica — quem foi mandado (manual ou arrastado) e quem ficou 3 dias úteis na IARA sem avançar (tem telefone)
    const LIG = (await kv(K.lig)) || {};
    // v3.500: o retorno da IARA (lib/iara-retorno.js) diz o desfecho da conversa — quem saiu/aposentou, não é a pessoa ou recusou NÃO entra sozinho na ligação
    let RT = {}; try { RT = (await kv('vendas:iara:retornos')) || {}; } catch (_) {}
    for (const c of cards) { const r = c.contato_id && RT[String(c.contato_id)]; if (r?.desfecho) c.iara_desfecho = r.desfecho; }
    for (const c of cards) { const z = LIG[c.id], podeEntrar = ['frio', 'iara', 'abordado', 'engajado'].includes(c.etapa) || ((z?.origem === 'parado' || z?.de === 'qualificado') && c.etapa === 'qualificado');   // v3.545: quem foi mandado de Qualificado para a ligação fica na ligação
      const dev = z?.status === 'devolvido' && Date.now() - Date.parse(z.devolvido_em || z.em) < 14 * dia, nao = z?.status === 'nao_ligar';
      let entra = z?.status === 'ativo' && podeEntrar, auto = false;
      if (!z && c.etapa === 'iara' && c.telefone && !['saiu_empresa', 'nao_e_a_pessoa', 'sem_interesse'].includes(c.iara_desfecho) && _diasUteis(c.desde) >= LIGACAO.entrar_apos_iara_dias_uteis) { entra = true; auto = true; }
      if (!entra || dev || nao) continue;
      const caminho = z?.caminho || _caminhoPadrao(c, C.fq_ativo), regra = LIGACAO[caminho];
      c.etapa_real = c.etapa_real || c.etapa; c.etapa = 'ligacao'; c.desde = z?.em || c.desde;
      c.ligacao = { caminho, quem: regra.quem, auto, tentativas: (z?.tentativas || []).length, max: regra.tentativas, sla: regra.sla, ultima: (z?.tentativas || []).slice(-1)[0] || null, historico: (z?.tentativas || []).slice(-6) }; }
    try { const MN = (await kv(K.morno)) || {}; for (const c of cards) { const m = c.contato_id && MN[String(c.contato_id)]; if (m) c.morno = m.sinal || 'morno'; } } catch (_) {}
    try { const CT = (await kv(K.camp)) || {}; for (const c of cards) { const t = c.contato_id && CT[String(c.contato_id)]; if (t) { c.camp_origem = t; if (!c.campanha) c.campanha = t.campanha; } } } catch (_) {}   // v3.736: campanha de origem do lead plantado (também alimenta o filtro "Todas as campanhas")
    // v3.531: nível, briefing, toques e temperatura de cada card + etapa 📋 Frio qualificado (só com a chave ligada; só para quem ainda está FRIO)
    try { const [NV, BR, TQ, EX, TP, FQ, NM] = await Promise.all([kv(K.nivel), kv(K.brief), kv(K.toq), kv(K.excl), kv(K.temp), kv(K.fq), kv('vendas:floresta:nivel_motivo')]); const ent = (FQ && FQ.entradas) || {}; let novas = false;
      for (const c of cards) { const n = NV?.[c.id]; if (n) { c.nivel = n.nivel; c.nivel_info = n; } else if (NM?.[c.id]) c.nivel_motivo = NM[c.id].motivo;   // v3.577: por que o nível não saiu
        if (BR?.[c.id]) c.briefing = BR[c.id]; if (TQ?.[c.id]) c.toques = TQ[c.id]; if (TP?.[c.id]) c.temp = TP[c.id]; c.respondeu_whats = !!(c.atendido_ia && leadRespondeu(c.resumo_sdr));   /* v3.675 */
        const forc = (FQ?.forcados || {})[c.id] && !EX?.cards?.[c.id];   // v3.553: arrastado de Abordado/Engajado também entra (qualquer lead de contato, instrução do fundador)
        if (!(c.etapa === 'frio' || (forc && c.tipo === 'contato' && ['abordado', 'engajado'].includes(c.etapa)))) continue;   // v3.532: arrastado pelo fundador entra na etapa mesmo com pendências
        if (!c.nivel_info && !forc) continue;
        const pend = _pendFQ(c, EX); c.pendencias_fq = forc ? pend : []; const m = pend[0] || null; if (!forc && (m || !C.fq_ativo)) { c.bloqueio_fq = m || null; continue; }
        c.etapa_real = c.etapa; c.etapa = 'frio_qualificado'; if (!ent[c.id]) { ent[c.id] = new Date().toISOString(); novas = true; } c.desde = ent[c.id]; }
      if (novas) await kv(K.fq, { ...(FQ || {}), entradas: ent }); } catch (e) { avisos.push('Frio qualificado: ' + e.message); }
    try { const EM = (await kv(K.eml)) || {}; for (const c of cards) { const z = EM[c.id]; if (z) { c.etapa_real = c.etapa_real || c.etapa; c.etapa = 'abordagem_email'; c.desde = z.em; c.abordagem_email = z; } } } catch (_) {}   // v3.558: decisão do fundador vale sobre as demais marcações (IARA, congelado, cliente…)
    // v3.553: MOVIMENTO MANUAL SEM RESTRIÇÃO — quando o HubSpot não tem a etapa para aquele tipo de card (ex.: negócio → Frio, cliente → IARA), a Floresta guarda a decisão do fundador
    // e mostra o card onde ele pôs. Vale enquanto a etapa calculada continuar a que era quando ele moveu; se o HubSpot mudar o card, a marcação some sozinha.
    try { const MAN = (await kv(K.man)) || {}; let mudou = false;
      for (const c of cards) { const z = MAN[c.id]; if (!z) continue; c.etapa_sem_manual = c.etapa; if (c.etapa === z.vista) { c.etapa_real = c.etapa_real || c.etapa; c.etapa = z.para; c.manual = z; c.desde = z.em; } else { delete MAN[c.id]; mudou = true; } }
      if (mudou) await kv(K.man, MAN); } catch (e) { avisos.push('Movimentos manuais: ' + e.message); }
    for (const c of cards) { c.dias = dias(c.desde); c.sla = c.ligacao && c.etapa === 'ligacao' ? c.ligacao.sla : C.sla[c.etapa] ?? null; c.atrasado = c.sla != null && c.dias != null && c.dias > c.sla; c.estouro = c.atrasado ? c.dias - c.sla : 0; c.temperatura = temperatura(c); }
    const out = { prazos_etapa: prazosEtapa(), prop_lead_rotulo: PL.rotulo || null, prop_lead_campo: !!(PL.contato || PL.negocio), props_ia: PI.rotulos ? { ...PI.rotulos, marca: PI.marca_rotulo || PI.marca, marca_interno: PI.marca, abordagem_opcoes: PI.abordagem_opcoes || [], abordagem_unica: ['radio', 'select', 'booleancheckbox'].includes(PI.abordagem_campo), tem_fluxo: !!(PI.marca || PI.fluxo) } : null, gerado_em: new Date().toISOString(), etapas: ETAPAS.map(e => ({ ...e, sla: C.sla[e.id] ?? null })), cards, meta_vendas_mes: C.meta_vendas_mes, avisos, portal, funis: pipes.map(x => ({ id: String(x.id), nome: x.label })), cfg_fq: { fq_ativo: C.fq_ativo, voz_auto_dia: C.voz_auto_dia, voz_sem_limite: C.voz_sem_limite, voz_inclui_vendedor: C.voz_inclui_vendedor, enriq_auto_dia: C.enriq_auto_dia, liberacao_limite_dia: C.liberacao_limite_dia, parado_alerta_dias: C.parado_alerta_dias, parado_mover_dias: C.parado_mover_dias, parado_mover_ativo: C.parado_mover_ativo, parado_limite_dia: C.parado_limite_dia } };
    await kv(K.cache, out); return await _comFila(out);
  }
  function estatisticas(cards) {
    const por = Object.fromEntries(ETAPAS.map(e => [e.id, { n: 0, valor: 0, atrasados: 0, dias: [] }]));
    cards.forEach(c => { const p = por[c.etapa]; if (!p) return; p.n++; p.valor += c.valor || 0; if (c.atrasado) p.atrasados++; if (c.dias != null) p.dias.push(c.dias); });
    const fluxo = ['frio', 'frio_qualificado', 'iara', 'ligacao', 'abordagem_email', 'abordado', 'engajado', 'qualificado', 'reuniao', 'proposta', 'negociacao', 'cliente'];
    const acum = fluxo.map((e, i) => fluxo.slice(i).reduce((t, k) => t + por[k].n, 0));
    const conversao = fluxo.map((e, i) => i === 0 ? null : (acum[i - 1] ? Math.round(acum[i] / acum[i - 1] * 100) : null));
    const mediana = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const previsao = Math.round((por.negociacao.n * 0.5 + por.proposta.n * 0.25 + por.reuniao.n * 0.1) * 10) / 10;
    const gargalo = fluxo.slice(1, 7).map((e, i) => ({ e, c: conversao[i + 1] })).filter(x => x.c != null).sort((a, b) => a.c - b.c)[0]?.e || null;
    return { por: Object.fromEntries(Object.entries(por).map(([k, v]) => [k, { n: v.n, valor: Math.round(v.valor), atrasados: v.atrasados, mediana_dias: mediana(v.dias) }])), conversao: Object.fromEntries(fluxo.map((e, i) => [e, conversao[i]])),
      atrasados: cards.filter(c => c.atrasado).length, contatos_sem_negocio: cards.filter(c => c.tipo === 'contato').length, negocios: cards.filter(c => c.tipo === 'negocio' && !['cliente', 'perdido'].includes(c.etapa)).length,
      pipeline_valor: Math.round(cards.filter(c => c.tipo === 'negocio' && ['reuniao', 'proposta', 'negociacao'].includes(c.etapa)).reduce((t, c) => t + c.valor, 0)), previsao_vendas: previsao, gargalo };
  }
  async function _comFila(out) { const fila = (await kv(K.fila)) || []; const ins = await kv(K.ins); return { ...out, stats: estatisticas(out.cards), fila: fila.filter(f => f.status === 'pendente'), decididas: fila.filter(f => f.status !== 'pendente').slice(0, 30), insights: ins }; }

  // ── IA: lê os que estouraram o tempo (e os mais quentes), decide AVANÇAR / CONGELAR / DESISTIR e propõe a ação
  async function analisarIA({ card_id, limite = 25 } = {}) {
    const F = await carregar({}); const st = F.stats;
    let alvo = card_id ? F.cards.filter(c => c.id === card_id) : F.cards.filter(c => c.atrasado && !['cliente', 'perdido', 'congelado'].includes(c.etapa)).sort((a, b) => (b.temperatura + b.estouro) - (a.temperatura + a.estouro)).slice(0, limite);
    const voltando = (F.cards || []).filter(c => c.etapa === 'congelado' && c.congelado?.ate && c.congelado.ate <= hojeISO()).slice(0, 5); if (!card_id) alvo = alvo.concat(voltando);
    const fila = (await kv(K.fila)) || []; const jaPend = new Set(fila.filter(f => f.status === 'pendente').map(f => f.card_id)); alvo = alvo.filter(c => card_id || !jaPend.has(c.id));
    const sys = `Você é o Diretor Comercial IA da Atlantyx (B2B: dados, IA e planejamento — Anaplan, Maestro, Atlantyx OS — para empresas médias e grandes; ciclo de venda consultivo, decisor C-level). Português do Brasil.
Para cada lead/negócio que ESTOUROU o tempo limite da etapa, decida UMA de três: "avancar" (com a ação concreta que leva ao próximo passo), "congelar" (etapa de espera, com data para voltar — use quando o timing é ruim mas o fit é bom) ou "desistir" (sem fit, sem resposta após várias tentativas, ou custo de insistir > valor). Seja duro: tempo do fundador é o recurso mais escasso.
Ações possíveis para "avancar": "abordar_iara" (coloca o lead no fluxo da IARA, a SDR de IA da Atlantyx no WhatsApp — ela aborda e conduz a conversa; use para contato frio/abordado COM telefone que ainda não está no fluxo; respeite a tag "abordagem" escolhida pelo fundador e o resumo da conversa, se houver), "mensagem_whatsapp", "email", "ligacao", "reuniao" (propor horários), "criar_negocio" (contato qualificado sem negócio), "mover_etapa", "tarefa". Mensagens: curtas, humanas, sem bajulação, 1 pergunta fácil no fim; nunca cite clientes nem invente fatos.
Depois traga a visão da floresta: insights do funil, gargalo, previsão de vendas do mês vs meta, e ideias inovadoras e práticas para vender mais com o que a Atlantyx já tem (webinars, Atlantyx TV, SDR IARA no WhatsApp, campanhas, indicações).
Responda SOMENTE JSON: {"decisoes":[{"card_id":"…","decisao":"avancar|congelar|desistir","acao":"mensagem_whatsapp|email|ligacao|reuniao|criar_negocio|mover_etapa|tarefa|congelar|desistir","para_etapa":"id da etapa ou vazio","congelar_ate":"AAAA-MM-DD ou vazio","titulo":"o que fazer em 1 linha","mensagem":"texto pronto (whatsapp/email) ou vazio","assunto":"assunto do e-mail ou vazio","motivo":"por que (1-2 frases, com os sinais do card)","prioridade":"alta|media|baixa","confianca":0-100}],
"insights":["…"],"gargalo":"etapa e por quê","previsao_mes":"quantas vendas neste mês e o que falta para a meta","ideias":["ideia inovadora e acionável"],"alerta":"o que o fundador precisa saber hoje (1 frase)"}`;
    const user = JSON.stringify({ hoje: hojeISO(), meta_vendas_mes: F.meta_vendas_mes, etapas: F.etapas.map(e => ({ id: e.id, nome: e.nome, sla_dias: e.sla })), stats: st,
      estourados: alvo.map(c => ({ card_id: c.id, tipo: c.tipo, nome: c.nome, empresa: c.empresa, cargo: c.cargo, decisor: c.decisor, etapa: c.etapa, etapa_hubspot: c.etapa_hs, dias_na_etapa: c.dias, sla: c.sla, valor: c.valor, ultimo_contato: c.ultimo_contato, origem: c.origem || '', proximo_passo: c.proximo_passo || '', temperatura: c.temperatura, congelado: c.congelado || null, no_fluxo_iara: !!c.no_fluxo_ia, iara_ja_mandou_whatsapp: !!c.atendido_ia, abordagem_tag: c.abordagem || '', resumo_conversa_iara: String(c.resumo_sdr || '').slice(0, 400) })) });
    const t = await claude(sys, [{ type: 'text', text: user }], 6000, 110000);
    const s = String(t || '').replace(/```json|```/g, ''); const a = s.indexOf('{'), b = s.lastIndexOf('}'); let j; try { j = JSON.parse(s.substring(a, b + 1)); } catch (_) { throw new Error('A IA não devolveu JSON válido — tente de novo'); }
    const porId = Object.fromEntries(F.cards.map(c => [c.id, c])); const agora = new Date().toISOString(); let novas = 0;
    for (const d of (j.decisoes || [])) { const c = porId[d.card_id]; if (!c) continue;
      fila.unshift({ id: 'fd_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), card_id: c.id, tipo_card: c.tipo, hs_id: c.hs_id, nome: c.nome, empresa: c.empresa, cargo: c.cargo, email: c.email, telefone: c.telefone, etapa: c.etapa, dias: c.dias, sla: c.sla, valor: c.valor, pipeline: c.pipeline,
        decisao: ['avancar', 'congelar', 'desistir'].includes(d.decisao) ? d.decisao : 'avancar', acao: String(d.acao || ''), para_etapa: ORD[d.para_etapa] != null ? d.para_etapa : '', congelar_ate: /^\d{4}-\d{2}-\d{2}$/.test(d.congelar_ate || '') ? d.congelar_ate : '',
        titulo: String(d.titulo || '').substring(0, 200), mensagem: String(d.mensagem || '').substring(0, 2000), assunto: String(d.assunto || '').substring(0, 200), motivo: String(d.motivo || '').substring(0, 600), prioridade: d.prioridade || 'media', confianca: Number(d.confianca) || null, status: 'pendente', criado_em: agora }); novas++; }
    await kv(K.fila, fila.slice(0, 400));
    const ins = { em: agora, insights: (j.insights || []).slice(0, 8), gargalo: j.gargalo || '', previsao_mes: j.previsao_mes || '', ideias: (j.ideias || []).slice(0, 8), alerta: j.alerta || '' };
    if (!card_id) await kv(K.ins, ins); return { novas, analisados: alvo.length, insights: card_id ? null : ins };
  }

  // ── executor (só depois da aprovação do fundador, ou quando ele mesmo arrasta o card)
  async function _voltarCiclo(c, ciclo) { // baixa o lifecyclestage do contato: limpa e regrava (regra do HubSpot)
    const atual = String(c.etapa_hs || '').split(' · ')[0]; if (!/salesqualifiedlead|opportunity|marketingqualifiedlead/.test(atual) || atual === ciclo) return;
    try { await hs('/crm/v3/objects/contacts/' + c.hs_id, 'PATCH', { properties: { lifecyclestage: '' } }); await hs('/crm/v3/objects/contacts/' + c.hs_id, 'PATCH', { properties: { lifecyclestage: ciclo } }); } catch (_) {} }
  async function _moverHubspot(c, para) {
    // v3.464: IARA e ligação não dependem de negócio — valem para contato frio (sem negócio) e para negócio (pelo contato dele)
    const cid = c.card_id || c.id;
    if (para === 'iara') { const r = await iaraFluxo({ card_ids: [cid], forcado: true }); const x = r.resultados[0];
      if (!x?.ok) throw new Error('IARA: ' + (x?.motivo || 'não marcado')); return 'no fluxo da IARA (HubSpot: ' + Object.entries(r.campos || {}).map(([k, v]) => k + ' = ' + v).join(', ') + ')'; }
    if (para === 'ligacao') { const x = await ligacao({ card_ids: [cid], acao: 'entrar' }); const y = x.resultados?.[0];
      if (!y?.ok) throw new Error('Ligação: ' + (y?.motivo || 'não entrou')); return 'na abordagem telefônica (caminho ' + y.caminho + ')'; }
    if (para === 'frio' && !(c.tipo_card === 'negocio' || String(cid).startsWith('n:'))) {
      try { await iaraFluxo({ card_ids: [cid], tirar: true }); } catch (_) {}
      await _voltarCiclo(c, 'lead'); await hs('/crm/v3/objects/contacts/' + c.hs_id, 'PATCH', { properties: { hs_lead_status: 'NEW' } }); return 'de volta a contato frio (fora da IARA) no HubSpot'; }
    if (c.tipo_card === 'negocio' || String(c.card_id || c.id).startsWith('n:')) {
      const pipes = (await hs('/crm/v3/pipelines/deals')).results || []; const p = pipes.find(x => String(x.id) === String(c.pipeline)) || pipes[0];
      const sts = (p?.stages || []).sort((a, b) => a.displayOrder - b.displayOrder).map(s => ({ id: s.id, closed: s.metadata?.isClosed === 'true', prob: s.metadata?.probability != null ? Number(s.metadata.probability) : null, label: s.label }));
      const alvo = (para === 'perdido' ? sts.find(s => s.closed && !(s.prob >= 1)) : null) /* v3.674: mover para Perdido usa a etapa FECHADA perdida, não a "Desqualificação" aberta */ || sts.find(s => etapaDeal(s) === para) || (para === 'perdido' ? sts.find(s => s.closed && !(s.prob >= 1)) : para === 'cliente' ? sts.find(s => s.closed && s.prob >= 1) : null);
      if (!alvo) throw new Error('Não há etapa no pipeline "' + (p?.label || '') + '" que corresponda a ' + para);
      await hs('/crm/v3/objects/deals/' + c.hs_id, 'PATCH', { properties: { dealstage: alvo.id } }); return 'negócio movido para "' + alvo.label + '" no HubSpot';
    }
    const props = { abordado: { hs_lead_status: 'ATTEMPTED_TO_CONTACT' }, engajado: { hs_lead_status: 'CONNECTED', lifecyclestage: 'marketingqualifiedlead' }, qualificado: { hs_lead_status: 'IN_PROGRESS', lifecyclestage: 'salesqualifiedlead' }, perdido: { hs_lead_status: 'UNQUALIFIED' }, cliente: { lifecyclestage: 'customer' } }[para];
    if (!props) throw new Error('Para levar um contato a "' + ((ETAPAS.find(e => e.id === para) || {}).nome || para) + '" crie um negócio para ele');
    // v3.541: mover um contato PARA TRÁS (ex.: Qualificado → Engajado/Abordado) — o HubSpot não deixa baixar o ciclo de vida direto; é preciso limpar e gravar de novo.
    // Sem isso o contato continuava como SQL no HubSpot e o card voltava para Qualificado.
    if (['abordado', 'engajado'].includes(para) && ORD[para] < ORD[c.etapa_real || c.etapa]) await _voltarCiclo(c, para === 'engajado' ? 'marketingqualifiedlead' : 'lead');
    try { await hs('/crm/v3/objects/contacts/' + c.hs_id, 'PATCH', { properties: props }); }
    catch (e) { if (props.lifecyclestage && /lifecycle|backward/i.test(e.message)) { const { lifecyclestage, ...resto } = props; await hs('/crm/v3/objects/contacts/' + c.hs_id, 'PATCH', { properties: resto }); } else throw e; }
    return 'contato atualizado no HubSpot (' + Object.values(props).join(', ') + ')';
  }
  // v3.549: contato movido para Reunião/Proposta/Negociação → o negócio nasce NA ETAPA ESCOLHIDA (antes nascia sempre na primeira etapa e o card "voltava" para Qualificado),
  // no funil certo (WX → funil da WX; demais → funil padrão), e se o contato já tem negócio aberto ele é movido em vez de criar outro (sem duplicar).
  async function _criarNegocio(c, para = 'reuniao') {
    const pipes = (await hs('/crm/v3/pipelines/deals')).results || []; if (!pipes.length) throw new Error('Nenhum funil de negócios no HubSpot');
    const stsDe = p => (p?.stages || []).slice().sort((a, b) => a.displayOrder - b.displayOrder), et = s => etapaDeal({ label: s.label, closed: s.metadata?.isClosed === 'true', prob: s.metadata?.probability != null ? Number(s.metadata.probability) : null });
    const alvoEm = p => stsDe(p).find(s => s.metadata?.isClosed !== 'true' && et(s) === para);
    // já tem negócio? move o primeiro aberto
    try { const as = (await hs('/crm/v3/objects/contacts/' + c.hs_id + '/associations/deals')).results || [];
      for (const a of as.slice(0, 5)) { const d = await hs('/crm/v3/objects/deals/' + a.id + '?properties=pipeline,dealstage,dealname'); const p = pipes.find(x => String(x.id) === String(d.properties?.pipeline)); const atual = stsDe(p).find(s => s.id === d.properties?.dealstage);
        if (!p || !atual || atual.metadata?.isClosed === 'true') continue; const alvo = alvoEm(p); if (!alvo) throw new Error('O funil "' + (p.label || '') + '" não tem etapa que corresponda a ' + para);
        await hs('/crm/v3/objects/deals/' + a.id, 'PATCH', { properties: { dealstage: alvo.id } }); try { const MV = (await kv('vendas:floresta:mov_recente')) || {}; MV['n:' + a.id] = { para, em: new Date().toISOString() }; MV['c:' + c.hs_id] = { para, em: new Date().toISOString() }; await kv('vendas:floresta:mov_recente', MV); } catch (_) {}
        return 'negócio já existente movido para "' + alvo.label + '" (' + (p.label || '') + ')'; } }
    catch (e) { if (/não tem etapa/.test(e.message)) throw e; }
    const wx = ehWX(c), p = (wx ? pipes.find(x => ehWX({ pipeline_nome: x.label })) : pipes.find(x => !ehWX({ pipeline_nome: x.label }))) || pipes[0];
    const st = alvoEm(p); if (!st) throw new Error('O funil "' + (p.label || '') + '" não tem etapa que corresponda a ' + ((ETAPAS.find(e => e.id === para) || {}).nome || para) + ' — crie a etapa no HubSpot ou escolha outro destino');
    const d = await hs('/crm/v3/objects/deals', 'POST', { properties: { dealname: (c.empresa || c.nome) + ' — oportunidade', pipeline: p.id, dealstage: st.id },
      associations: [{ to: { id: c.hs_id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }] });
    try { const MV = (await kv('vendas:floresta:mov_recente')) || {}; MV['n:' + d.id] = { para, em: new Date().toISOString() }; MV['c:' + c.hs_id] = { para, em: new Date().toISOString() }; await kv('vendas:floresta:mov_recente', MV); } catch (_) {}   // v3.613: o contato também fica em "para" até a busca do HubSpot enxergar o negócio novo (senão voltava para Abordado)
    return 'negócio criado no HubSpot (' + (p.label || '') + ' · ' + (st.label || '') + ') — id ' + d.id;
  }
  // v3.613: nota no HubSpot (contato do card) com texto livre — usada para gravar resumo e transcrição completos da IARA de voz
  async function notaContato({ card_id, contato_id, texto }) { let cid = contato_id || null; if (!cid) { const F = await carregar({}); const c = F.cards.find(x => x.id === card_id); cid = c && (c.contato_id || (c.tipo === 'contato' ? c.hs_id : null)); } if (!cid) throw new Error('contato do card não encontrado');
    await hs('/crm/v3/objects/notes', 'POST', { properties: { hs_timestamp: new Date().toISOString(), hs_note_body: String(texto).slice(0, 60000).replace(/\n/g, '<br>') }, associations: [{ to: { id: cid }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }] }); await kv(K.cache, null); return { ok: true }; }
  async function _congelar(card_id, ate, motivo, usuario) { const z = (await kv(K.cong)) || {}; z[card_id] = { ate, motivo: motivo || '', em: new Date().toISOString(), por: usuario || null }; await kv(K.cong, z); }
  async function decidir({ id, decisao, mensagem, assunto, congelar_ate, para_etapa }, usuario) {
    const fila = (await kv(K.fila)) || []; const f = fila.find(x => x.id === id); if (!f) throw new Error('Decisão não encontrada'); if (f.status !== 'pendente') throw new Error('Já decidida');
    f.decidido_em = new Date().toISOString(); f.decidido_por = usuario || null;
    if (decisao === 'rejeitar') { f.status = 'rejeitada'; await kv(K.fila, fila); await kv(K.cache, null); return { ok: true, status: f.status }; }
    if (mensagem != null) f.mensagem = String(mensagem).substring(0, 2000); if (assunto != null) f.assunto = String(assunto).substring(0, 200);
    if (congelar_ate) f.congelar_ate = congelar_ate; if (para_etapa) f.para_etapa = para_etapa;
    const feito = [];
    try {
      if (f.decisao === 'congelar' || f.acao === 'congelar') { const ate = f.congelar_ate || new Date(Date.now() + 30 * dia).toISOString().slice(0, 10); await _congelar(f.card_id, ate, f.motivo, usuario); feito.push('congelado até ' + ate.split('-').reverse().join('/')); }
      else if (f.decisao === 'desistir' || f.acao === 'desistir') feito.push(await _moverHubspot(f, 'perdido'));
      else {
        if (f.acao === 'abordar_iara') { const r = await iaraFluxo({ card_ids: [f.card_id] }); const x = r.resultados[0]; if (!x?.ok) throw new Error('IARA: ' + (x?.motivo || 'não marcado')); feito.push('colocado no fluxo da IARA (Fluxo IA = IA no HubSpot)'); }
        if (f.acao === 'criar_negocio') feito.push(await _criarNegocio(f));
        if (f.para_etapa && f.acao !== 'criar_negocio') feito.push(await _moverHubspot(f, f.para_etapa));
        if (f.todo_id && todoConcluir) { try { await todoConcluir(f.todo_id, usuario); feito.push('tarefa do To-do concluída'); } catch (e) { feito.push('To-do: ' + e.message); } }
        else if (['mensagem_whatsapp', 'email', 'ligacao', 'reuniao', 'tarefa'].includes(f.acao)) {
          const verbo = { mensagem_whatsapp: 'Enviar WhatsApp para', email: 'Enviar e-mail para', ligacao: 'Ligar para', reuniao: 'Marcar reunião com', tarefa: '' }[f.acao];
          try { await todoCriar([{ texto: (verbo ? verbo + ' ' : '') + f.nome + (f.empresa ? ' (' + f.empresa + ')' : '') + ' — ' + f.titulo, responsavel: 'Fabio', data: hojeISO(), notas: [f.assunto ? 'Assunto: ' + f.assunto : '', f.mensagem, f.telefone ? 'Tel: ' + f.telefone : '', f.email ? 'E-mail: ' + f.email : ''].filter(Boolean).join('\n') }], 'Floresta de Vendas'); feito.push('tarefa criada no To-do'); }
          catch (e) { feito.push('To-do: ' + e.message); }
        }
      }
      f.status = 'aprovada'; f.resultado = feito.join(' · ');
    } catch (e) { f.status = 'pendente'; f.erro = e.message; f.resultado = e.message; f.decidido_em = null; f.decidido_por = null; await kv(K.fila, fila); await kv(K.cache, null); return { ok: false, status: 'erro', resultado: e.message, decisao: f }; }   // v3.579: se falhar, a decisão continua PENDENTE (antes sumia como 'erro') e o motivo volta para a tela
    f.erro = null;
    await kv(K.fila, fila); await kv(K.cache, null); return { ok: f.status === 'aprovada', status: f.status, resultado: f.resultado, decisao: f };
  }
  const _RESTRICAO = /não vai para|não volta para|Entram no|Só lead|já está em|Não há etapa|não tem etapa|NEGÓCIO perdido|Para tirar da fila|crie um negócio|sem telefone|IARA: |Ligação: |não entrou|é CLIENTE/i;
  async function mover(a, usuario) { // v3.553: nenhum movimento manual é recusado — se o HubSpot não comporta a etapa, vale a marcação da Floresta
    const MAN0 = (await kv(K.man)) || {}; let args = a; if (MAN0[a.card_id]) { delete MAN0[a.card_id]; await kv(K.man, MAN0); await kv(K.cache, null); args = { ...a, _F: undefined }; }
    const _log = async (c0, ok, txt, extra = {}) => { try { let nome = c0?.nome || null, de = c0 ? (c0.etapa_sem_manual || c0.etapa) : null; if (!nome) { const ch = await kv(K.cache); const k = ch?.cards?.find(x => x.id === a.card_id); nome = k?.nome || a.card_id; de = de || k?.etapa; }
      const LG = (await kv(K.movlog)) || []; LG.unshift({ em: new Date().toISOString(), por: usuario || null, card_id: a.card_id, nome, de, para: a.para, ok, texto: String(txt || '').substring(0, 220), ...extra }); await kv(K.movlog, LG.slice(0, 150)); } catch (_) {} };   // v3.557: registro de movimentos
    try { const r0 = await _moverCore(args, usuario); await _log(a._c0, true, r0?.resultado); return r0; }
    catch (e) { if (!_RESTRICAO.test(e.message || '')) { await _log(a._c0, false, e.message); throw e; }
      const c = a._c0 || (await carregar({ forcar: true })).cards.find(x => x.id === a.card_id); if (!c) throw e;   // v3.555: no lote o card já veio da leitura única (sem reler o HubSpot por card)
      const MAN = (await kv(K.man)) || {}; MAN[a.card_id] = { para: a.para, vista: c.etapa_sem_manual || c.etapa, em: new Date().toISOString(), por: usuario || null, motivo: String(e.message || '').substring(0, 200) }; await kv(K.man, MAN); await kv(K.cache, null);
      await _log(c, true, e.message, { manual: true });
      return { ok: true, manual: true, resultado: 'movido na Floresta (marcação do sistema — o HubSpot não comporta esta etapa para este card: ' + String(e.message || '').substring(0, 140) + ')' }; } }
  async function _moverCore({ card_id, para, congelar_ate, motivo, _F, _semAviso }, usuario) { // arrastar o card = decisão do próprio fundador
    const F = _F || await carregar({}); const c = F.cards.find(x => x.id === card_id); if (!c) throw new Error('Card não encontrado — atualize a tela');
    if (para === 'frio_qualificado') { const r = await qualificar({ card_id, _F, _rapido: !!_F }, usuario); await kv(K.cache, null); return { ok: true, resultado: r }; }   // v3.532
    if (c.etapa === 'frio_qualificado' && para !== 'frio_qualificado' && para !== 'frio') { const FQ0 = (await kv(K.fq)) || {}; if (FQ0.forcados?.[card_id]) { delete FQ0.forcados[card_id]; await kv(K.fq, FQ0); } }   // v3.553: saiu da fila → solta a marca de entrada forçada
    if (c.etapa === 'abordagem_email' && para !== 'abordagem_email') { const EM0 = (await kv(K.eml)) || {}; if (EM0[card_id]) { delete EM0[card_id]; await kv(K.eml, EM0); await kv(K.cache, null); } if (c.etapa_real) c.etapa = c.etapa_real; }   // v3.558: saiu da abordagem por e-mail
    if (para === 'abordagem_email') { const EM = (await kv(K.eml)) || {}; EM[card_id] = { em: new Date().toISOString(), por: usuario || null, etapa_anterior: c.etapa_real || c.etapa }; await kv(K.eml, EM);
      const RMx = (await kv(K.rmk)) || {}; if (RMx[card_id]) { delete RMx[card_id]; await kv(K.rmk, RMx); }
      if (c.etapa === 'ligacao') { const L0 = (await kv(K.lig)) || {}; L0[card_id] = { ...(L0[card_id] || {}), status: 'concluido', saiu_em: new Date().toISOString(), saiu_para: 'abordagem_email' }; await kv(K.lig, L0); }
      await kv(K.cache, null); return { ok: true, resultado: 'na abordagem por e-mail' + (c.email ? '' : ' (atenção: este card não tem e-mail no HubSpot)') }; }
    if (c.etapa === 'frio_qualificado' && para === 'frio') throw new Error('Para tirar da fila use "Tirar da fila" na aba Qualificação.');   // cai na marcação manual da Floresta (v3.553): o card fica em Contato frio e não volta sozinho para a fila
    if (para !== 'iara' && c.contato_id) { try { const MI = (await kv('vendas:floresta:iara_marc')) || {}; if (MI[c.contato_id]?.forcado) { MI[c.contato_id].forcado = false; await kv('vendas:floresta:iara_marc', MI); } } catch (_) {} }   // saiu da IARA por decisão do fundador
    let r; const RM = (await kv(K.rmk)) || {};
    // v3.549: REVISÃO DOS MOVIMENTOS MANUAIS — todo movimento ou acontece de verdade ou é recusado com o motivo (nunca "volta calado")
    const base = c.etapa_real || c.etapa, nomeEt = id => (ETAPAS.find(e => e.id === id) || {}).nome || id;
    if (base === 'cliente' && (['iara', 'ligacao', 'remarketing', 'congelado'].includes(para) || (c.tipo === 'contato' && ['frio', 'abordado', 'engajado', 'qualificado', 'perdido'].includes(para))))
      throw new Error('Este card é CLIENTE' + (c.tipo === 'contato' ? ' (ciclo de vida "customer" no HubSpot)' : ' (negócio ganho)') + ' — não vai para ' + nomeEt(para) + '.' + (c.tipo === 'contato' ? ' Mude o ciclo de vida no HubSpot se ele deixou de ser cliente.' : ' Para reabrir, mova para Reunião, Proposta ou Negociação.'));
    if (c.tipo === 'negocio' && ['frio', 'abordado', 'engajado'].includes(para)) throw new Error('Negócio não volta para ' + nomeEt(para) + ' (etapa de contato sem negócio). Use Qualificado, Remarketing, Congelado ou Perdido.');
    if (['ligacao', 'iara', 'remarketing'].includes(para)) { // sai do congelamento / do remarketing antes de entrar
      if (c.etapa === 'congelado') { const z = (await kv(K.cong)) || {}; if (z[card_id]) { delete z[card_id]; await kv(K.cong, z); } }
      if (para !== 'remarketing' && RM[card_id]) { delete RM[card_id]; await kv(K.rmk, RM); } }
    if (para === 'ligacao') { // v3.544: lead PERDIDO pode ser reativado para a ligação (contato: volta o status no HubSpot); recusa vira erro na tela em vez de o card "voltar" calado
      let reativado = false;
      if (base === 'perdido') { if (c.tipo !== 'contato') throw new Error('Este card é um NEGÓCIO perdido. Reabra o negócio no HubSpot (mude a etapa) e depois mande para a ligação.');
        if (!c.telefone) throw new Error('sem telefone no HubSpot');
        await hs('/crm/v3/objects/contacts/' + c.hs_id, 'PATCH', { properties: { hs_lead_status: 'ATTEMPTED_TO_CONTACT' } }); reativado = true;
        try { const MV = (await kv('vendas:floresta:mov_recente')) || {}; MV[card_id] = { para: 'abordado', em: new Date().toISOString() }; await kv('vendas:floresta:mov_recente', MV); } catch (_) {} }
      const x = await ligacao({ card_ids: [card_id], acao: 'entrar', reativar: reativado, semAviso: _semAviso }, usuario);
      if (!x.ok) throw new Error(x.resultados[0]?.motivo || 'não entrou na ligação');
      return { ok: true, resultado: (reativado ? 'reativado (saiu de Perdido no HubSpot) · ' : '') + 'na abordagem telefônica (caminho ' + x.resultados[0].caminho + ')' }; }
    if (para === 'iara' && (c.etapa_real || c.etapa) === 'perdido') { // v3.544: perdido → IARA: reativa o contato antes (senão continuava Perdido e o card voltava)
      if (c.tipo !== 'contato') throw new Error('Este card é um NEGÓCIO perdido. Reabra o negócio no HubSpot (mude a etapa) e depois mande para a IARA.');
      await hs('/crm/v3/objects/contacts/' + c.hs_id, 'PATCH', { properties: { hs_lead_status: 'NEW' } });
      try { const MV = (await kv('vendas:floresta:mov_recente')) || {}; MV[card_id] = { para: 'frio', em: new Date().toISOString() }; await kv('vendas:floresta:mov_recente', MV); } catch (_) {} }
    if (c.etapa === 'ligacao') { const L = (await kv(K.lig)) || {}; L[card_id] = { ...(L[card_id] || {}), status: 'concluido', saiu_em: new Date().toISOString(), saiu_para: para }; await kv(K.lig, L); }
    if (para === 'remarketing') { RM[card_id] = { em: new Date().toISOString(), por: usuario || null, etapa_anterior: c.etapa_real || c.etapa }; await kv(K.rmk, RM); await kv(K.cache, null); return { ok: true, resultado: 'no remarketing' }; }
    if (RM[card_id]) { delete RM[card_id]; await kv(K.rmk, RM); }
    if (para === 'congelado') { const ate = congelar_ate || new Date(Date.now() + 30 * dia).toISOString().slice(0, 10); await _congelar(card_id, ate, motivo, usuario); r = 'congelado até ' + ate; }
    else { const z = (await kv(K.cong)) || {}; if (z[card_id]) { delete z[card_id]; await kv(K.cong, z); }
      // tirar da IARA por decisão do fundador: sai do fluxo de atendimento da IA no HubSpot (senão o card continuava na coluna IARA)
      let saiuIara = false; if (c.etapa === 'iara' && c.tipo === 'contato' && ['frio', 'abordado', 'engajado'].includes(para)) { await iaraFluxo({ card_ids: [card_id], tirar: true }); saiuIara = true; }
      r = para === base ? (c.etapa === 'congelado' ? 'descongelado' : saiuIara ? 'fora do fluxo da IARA (HubSpot: fluxo de atendimento = Manual)' : 'de volta a ' + nomeEt(para)) : (c.tipo === 'contato' && ['reuniao', 'proposta', 'negociacao'].includes(para)) ? await _criarNegocio({ ...c, tipo_card: 'contato' }, para) : await _moverHubspot({ ...c, tipo_card: c.tipo }, para);
      if (['abordado', 'engajado', 'qualificado', 'reuniao', 'proposta', 'negociacao', 'cliente', 'perdido', 'frio'].includes(para)) { try { const MV = (await kv('vendas:floresta:mov_recente')) || {}; for (const k of Object.keys(MV)) if (Date.now() - Date.parse(MV[k].em) > 600000) delete MV[k]; MV[card_id] = { para, em: new Date().toISOString() }; await kv('vendas:floresta:mov_recente', MV); } catch (_) {} } }
    if (['qualificado', 'reuniao'].includes(para) && (c.etapa_real || c.etapa) !== para) { try { const v = vendedorDe(c); const e = await avisarVendedor({ vendedorEmail: v.email, assunto: (para === 'reuniao' ? '📅 Reunião: ' : '✅ Lead qualificado: ') + c.nome + (c.empresa ? ' (' + c.empresa + ')' : ''), intro: 'Olá ' + v.nome.split(' ')[0] + ', ' + (usuario || 'a equipe') + ' moveu este lead para ' + (para === 'reuniao' ? 'Reunião' : 'Qualificado') + ' na Floresta.', blocos: [blocoLead(c, para === 'reuniao' ? { reuniao: 'data e hora a confirmar' } : {})] }); if (e?.ok) r += ' · e-mail enviado para ' + v.nome.split(' ')[0]; } catch (_) {} }   // v3.540
    await kv(K.cache, null); return { ok: true, resultado: r };
  }
  // v3.547: mover VÁRIOS cards marcados de uma vez (arrastar com mais de um marcado) — lê a Floresta uma vez só e move um a um; devolve o que deu certo e o motivo de cada falha
  async function moverLote({ card_ids = [], para, congelar_ate, motivo, avisar = true } = {}, usuario) {   // v3.555: 1 e-mail de aviso por lote (não 1 por card)
    const ids = [...new Set(card_ids)].slice(0, 60); if (!ids.length) throw new Error('Marque ao menos um card'); const F = await carregar({}); const out = [];
    for (const id of ids) { const c = F.cards.find(x => x.id === id);
      try { if (c && (c.etapa === para)) { out.push({ card_id: id, nome: c.nome, ok: true, resultado: 'já estava' }); continue; }
        const r = await mover({ card_id: id, para, congelar_ate, motivo, _c0: c, _semAviso: true, _F: ['iara', 'ligacao'].includes(para) ? undefined : F }, usuario); out.push({ card_id: id, nome: c?.nome, ok: true, resultado: r.resultado }); }
      catch (e) { out.push({ card_id: id, nome: c?.nome, ok: false, motivo: e.message }); } }
    let aviso = null; if (para === 'ligacao' && avisar !== false && out.some(x => x.ok && !x.manual)) { try { aviso = await avisarLigacao(); } catch (e) { aviso = { ok: false, erro: e.message }; } }
    await kv(K.cache, null); return { resultados: out, ok: out.filter(x => x.ok).length, total: ids.length, aviso };
  }
  async function cfgSalvar({ sla, meta_vendas_mes, fq_ativo, voz_auto_dia, voz_sem_limite, voz_inclui_vendedor, enriq_auto_dia, limites_funil, liberacao_limite_dia, parado_alerta_dias, parado_mover_dias, parado_mover_ativo, parado_limite_dia }) { const c = (await kv(K.cfg)) || {};
    const _n = (v, mn, mx) => v === '' || v == null ? null : Math.max(mn, Math.min(mx, Math.round(Number(v)) || 0)); // v3.531
    if (fq_ativo != null) c.fq_ativo = !!fq_ativo; if (parado_mover_ativo != null) c.parado_mover_ativo = !!parado_mover_ativo;
    if (parado_alerta_dias != null) c.parado_alerta_dias = _n(parado_alerta_dias, 1, 60) ?? 5; if (parado_mover_dias != null) c.parado_mover_dias = _n(parado_mover_dias, 1, 60) ?? 5;
    if (voz_auto_dia !== undefined && voz_auto_dia !== '') { c.voz_auto_dia = _n(voz_auto_dia, 0, 10) ?? 10; c.voz_auto_dia_em = new Date().toISOString(); }
    if (voz_sem_limite !== undefined) c.voz_sem_limite = !!voz_sem_limite; if (voz_inclui_vendedor !== undefined) c.voz_inclui_vendedor = !!voz_inclui_vendedor;
    if (enriq_auto_dia !== undefined && enriq_auto_dia !== '') { c.enriq_auto_dia = _n(enriq_auto_dia, 0, 50) ?? 10; c.enriq_auto_em = new Date().toISOString(); }
    if (limites_funil !== undefined) { if (limites_funil === null || limites_funil?.desligar) c.limites_funil = null; else { const L = LM.normalizar({ ...limites_funil, grade: limites_funil.grade || {} }); c.limites_funil = { grade: L.grade, auto: L.auto, capacidade: L.capacidade }; } }
    if (liberacao_limite_dia) c.liberacao_limite_dia = { ...(c.liberacao_limite_dia || {}), whatsapp: _n(liberacao_limite_dia.whatsapp, 0, 100) ?? 60 }; if (liberacao_limite_dia || limites_funil) c.lim_whats_60 = true;
    if (parado_limite_dia) c.parado_limite_dia = Object.fromEntries([1, 2, 3].map(n => [n, _n(parado_limite_dia[n], 0, 50)])); if (sla) c.sla = Object.fromEntries(Object.entries(sla).filter(([k, v]) => ORD[k] != null).map(([k, v]) => [k, v === '' || v == null ? null : Math.max(1, Math.min(365, Number(v) || 1))]));
    if (meta_vendas_mes) c.meta_vendas_mes = Math.max(1, Number(meta_vendas_mes) || 4); await kv(K.cfg, c); await kv(K.cache, null); return { cfg: await cfg() }; }
  // ══ v3.441: IARA (SDR de IA no WhatsApp) — o fundador seleciona contatos/negócios, revisa as 1ªs mensagens e aprova o envio.
  // Envio pelo WhatsApp da Atlantyx (Z-API), respeitando descadastro (LGPD) e sem repetir quem a IARA abordou nos últimos 7 dias.
  // As respostas chegam no webhook do WhatsApp (SDR que conversa, qualifica e marca reunião); o card fica em "Abordagem IARA".
  async function _optout() { try { const sql = await getSql(); return new Set((await sql`SELECT destino FROM disparo_optout`).map(r => r.destino)); } catch (_) { return new Set(); } }
  async function iaraPreparar({ card_ids = [] } = {}) {
    const F = await carregar({}); const porId = Object.fromEntries(F.cards.map(c => [c.id, c])); const IA = (await kv(K.iara)) || {}; const opt = await _optout();
    const L = card_ids.slice(0, 30).map(id => porId[id]).filter(Boolean).map(c => { const tel = normTelefone ? normTelefone(c.telefone) : String(c.telefone || '').replace(/\D/g, '');
      const rec = IA[c.id]?.enviado_em && (Date.now() - Date.parse(IA[c.id].enviado_em)) < 7 * dia;
      const motivo = !tel ? 'sem telefone no HubSpot' : opt.has(tel) ? 'pediu para sair (descadastro)' : rec ? 'a IARA já abordou nos últimos 7 dias' : ['cliente', 'perdido'].includes(c.etapa) ? 'já é ' + c.etapa : null;
      return { card_id: c.id, nome: c.nome, contato: c.contato || c.nome, empresa: c.empresa, cargo: c.cargo, etapa: c.etapa, telefone: tel, pode: !motivo, motivo }; });
    const ok = L.filter(x => x.pode);
    if (ok.length) {
      const sys = `Você é a IARA, SDR de IA da Atlantyx (17 anos em dados, IA e planejamento para empresas médias e grandes — Anaplan, Maestro, Atlantyx OS). Escreva a PRIMEIRA mensagem de WhatsApp para cada contato.
Regras: português do Brasil; até 45 palavras; tom humano, curioso e direto; apresente-se como IARA, da Atlantyx, em meia frase; 1 gancho ligado ao cargo/empresa (sem inventar fatos nem citar clientes); termine com UMA pergunta fácil (sim/não ou "faz sentido conversarmos?"); última linha: "Se preferir não receber, responda SAIR." Sem emojis em excesso (no máximo 1).
Responda SOMENTE JSON: {"mensagens":[{"card_id":"…","mensagem":"…"}]}`;
      const t = await claude(sys, [{ type: 'text', text: JSON.stringify(ok.map(x => ({ card_id: x.card_id, primeiro_nome: String(x.contato || '').split(' ')[0], cargo: x.cargo, empresa: x.empresa, etapa: x.etapa }))) }], 4000, 90000);
      const s = String(t || '').replace(/```json|```/g, ''); const a = s.indexOf('{'), b = s.lastIndexOf('}'); let j = {}; try { j = JSON.parse(s.substring(a, b + 1)); } catch (_) {}
      const M = Object.fromEntries((j.mensagens || []).map(m => [m.card_id, m.mensagem])); ok.forEach(x => { x.mensagem = String(M[x.card_id] || '').substring(0, 1000); });
    }
    return { itens: L, prontos: ok.length };
  }
  async function _zapi(phone, message) {
    if (!process.env.ZAPI_INSTANCE || !process.env.ZAPI_TOKEN) throw new Error('WhatsApp não configurado (ZAPI_INSTANCE / ZAPI_TOKEN)');
    const r = await fetch(`https://api.z-api.io/instances/${process.env.ZAPI_INSTANCE}/token/${process.env.ZAPI_TOKEN}/send-text`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.ZAPI_CLIENT_TOKEN ? { 'Client-Token': process.env.ZAPI_CLIENT_TOKEN } : {}) }, body: JSON.stringify({ phone, message }) });
    const t = await r.text(); if (!r.ok) throw new Error('Z-API ' + r.status + ': ' + t.substring(0, 140)); try { const d = JSON.parse(t); if (d.error) throw new Error('Z-API: ' + (d.message || d.error)); } catch (e) { if (/^Z-API/.test(e.message)) throw e; }
  }
  async function iaraEnviar({ itens = [] } = {}, usuario) {
    const F = await carregar({}); const porId = Object.fromEntries(F.cards.map(c => [c.id, c])); const IA = (await kv(K.iara)) || {}; const opt = await _optout(); const out = [];
    for (const it of itens.slice(0, 30)) { const c = porId[it.card_id]; const msg = String(it.mensagem || '').trim();
      if (!c) { out.push({ card_id: it.card_id, ok: false, motivo: 'card não encontrado' }); continue; }
      const tel = normTelefone ? normTelefone(c.telefone) : String(c.telefone || '').replace(/\D/g, '');
      const rec = IA[c.id]?.enviado_em && (Date.now() - Date.parse(IA[c.id].enviado_em)) < 7 * dia;
      const motivo = !tel ? 'sem telefone' : opt.has(tel) ? 'descadastrado' : rec ? 'já abordado nos últimos 7 dias' : msg.length < 10 ? 'mensagem vazia' : null;
      if (motivo) { out.push({ card_id: c.id, nome: c.nome, ok: false, motivo }); continue; }
      try { await _zapi(tel, msg); IA[c.id] = { enviado_em: new Date().toISOString(), mensagem: msg, telefone: tel, por: usuario || null, hs_id: c.hs_id, tipo: c.tipo };
        const cid = c.tipo === 'contato' ? c.hs_id : c.contatos?.[0]?.id;
        if (cid) { try { await hs('/crm/v3/objects/contacts/' + cid, 'PATCH', { properties: { hs_lead_status: 'ATTEMPTED_TO_CONTACT' } }); } catch (_) {}
          try { await hs('/crm/v3/objects/notes', 'POST', { properties: { hs_timestamp: new Date().toISOString(), hs_note_body: 'IARA (SDR IA) — 1ª mensagem no WhatsApp:\n' + msg }, associations: [{ to: { id: cid }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }] }); } catch (_) {} }
        out.push({ card_id: c.id, nome: c.nome, ok: true }); await new Promise(r => setTimeout(r, 1200)); }
      catch (e) { out.push({ card_id: c.id, nome: c.nome, ok: false, motivo: e.message }); }
    }
    await kv(K.iara, IA); await kv(K.cache, null); return { resultados: out, enviados: out.filter(x => x.ok).length };
  }
  // ══ v3.441: GERAR LEADS FRIOS (Apollo) direto da floresta — busca (sem crédito) e cria no HubSpot como contato frio
  async function apolloBuscarFl(params = {}) {
    if (!apolloBuscar) throw new Error('Apollo indisponível'); const d = await apolloBuscar(params);
    const F = await kv(K.cache); const ja = new Set((F?.cards || []).map(c => nrm(c.nome + '|' + c.empresa)));
    const pessoas = (d.people || []).map(p => { const o = p.organization || {}; const nome = [p.first_name, p.last_name || p.last_name_obfuscated].filter(Boolean).join(' ') || p.name || '';
      return { apollo_id: p.id, nome, primeiro_nome: p.first_name || '', sobrenome: p.last_name || '', cargo: p.title || '', empresa: o.name || p.organization_name || '', setor: o.industry || '', funcionarios: o.estimated_num_employees || null,
        cidade: p.city || '', estado: p.state || '', linkedin_url: p.linkedin_url || null, email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email || '') && !/not_unlocked/.test(p.email) ? p.email : null,
        telefone: p.phone_numbers?.[0]?.sanitized_number || null, decisor: DECISOR.test(p.title || ''), ja_na_floresta: ja.has(nrm(nome + '|' + (o.name || p.organization_name || ''))) }; });
    return { pessoas, total: d._stats?.total_apollo ?? d.pagination?.total_entries ?? null, empresas: d._stats?.empresas ?? null, aviso: d.aviso_chave || null };
  }
  // v3.503: ENRIQUECIMENTO (Apollo pago) — a busca de pessoas do Apollo NÃO devolve e-mail nem telefone (isso é "revelar",
  // que gasta crédito). Aqui: e-mail pelo /people/bulk_match (1 crédito de e-mail por pessoa) e celular pelo /people/match com
  // webhook (créditos de celular; o Apollo responde em alguns minutos e o número entra sozinho no HubSpot, campo celular).
  async function _revelarEmails(pessoas) {
    const sem = pessoas.filter(p => p.apollo_id && !p.email); const out = {};
    for (let i = 0; i < sem.length; i += 10) { try { const d = await apolloBuscar({ leads: sem.slice(i, i + 10).map(p => ({ apollo_id: p.apollo_id, nome: p.nome })) }, 'enrich_batch');
      (d.results || d.leads || []).forEach(r => { const id = r.apollo_id || r.id, em = r.email || r.person?.email; if (id && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em || '') && !/not_unlocked|domain\.com/.test(em)) out[id] = { email: String(em).toLowerCase(), linkedin_url: r.linkedin_url || r.person?.linkedin_url || null, first_name: r.first_name || null, last_name: r.last_name || null }; }); } catch (e) { out._erro = e.message; } }
    return out;
  }
  async function _pedirCelular({ hubspot_id, email, linkedin_url, nome, empresa }) {
    try { const d = await apolloBuscar({ ref: String(email || linkedin_url || (nome + '|' + empresa)).toLowerCase(), hubspot_id, email: email || undefined, linkedin_url: linkedin_url || undefined, name: email || linkedin_url ? undefined : nome, organization_name: empresa || undefined }, 'telefone_buscar');
      return { status: d.status, telefone: d.telefone || null, erro: d.erro || null }; } catch (e) { return { status: 'erro', erro: e.message }; }
  }
  // v3.527: o identificador do Apollo de cada pessoa é guardado na importação (kv aid: contato do HubSpot → apollo_id). Sem ele o Apollo
  // só acha a pessoa por nome, e o sobrenome vem MASCARADO ("Bo***i") até ser revelado — aí não há como achar.
  const _mascarado = n => /\*/.test(String(n || ''));
  const _gravarContato = async (id, props) => { // e-mail primeiro; LinkedIn à parte (se o HubSpot recusar o campo, o e-mail já entrou)
    if (props.email) await hs('/crm/v3/objects/contacts/' + id, 'PATCH', { properties: { email: props.email } });
    if (props.hs_linkedin_url) { try { await hs('/crm/v3/objects/contacts/' + id, 'PATCH', { properties: { hs_linkedin_url: props.hs_linkedin_url } }); } catch (_) {} } };
  const MOTIVO_SEM_ID = 'nome mascarado e sem identificador do Apollo — busque a pessoa de novo em 🧲 Gerar leads (Apollo) com "Revelar e-mail e celular" marcada';
  async function enriquecer({ card_ids = [], celular = true } = {}) {
    const F = await carregar({}); const cards = card_ids.map(id => F.cards.find(c => c.id === id)).filter(Boolean).slice(0, 25);
    const ids = [...new Set(cards.map(c => String(c.contato_id || (c.tipo === 'contato' ? c.hs_id : '')).trim()).filter(Boolean))];
    if (!ids.length) throw new Error('Marque cards com contato no HubSpot');
    const AID = (await kv(K.aid)) || {};
    const r = await hs('/crm/v3/objects/contacts/batch/read', 'POST', { properties: ['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'company', 'hs_linkedin_url'], inputs: ids.map(id => ({ id })) });
    const res = []; let emails = 0, cel = 0, semId = 0;
    for (const x of r.results || []) { const p = x.properties || {}, nome = [p.firstname, p.lastname].filter(Boolean).join(' '); let email = p.email || '', li = p.hs_linkedin_url || '';
      const aid = AID[x.id]?.a || null, mask = _mascarado(nome), o = { id: x.id, nome, email_antes: !!email, telefone_antes: !!(p.mobilephone || p.phone), via: aid ? 'apollo_id' : mask ? 'sem_id' : 'nome' };
      if (!email) { try {
          if (aid) { const E = await _revelarEmails([{ apollo_id: aid, nome }]), e = E[aid];
            if (e) { email = e.email; if (!li && e.linkedin_url) li = e.linkedin_url; await _gravarContato(x.id, { email, hs_linkedin_url: e.linkedin_url && !p.hs_linkedin_url ? e.linkedin_url : '' }); emails++; if (mask && e.last_name && !_mascarado(e.last_name)) { try { await hs('/crm/v3/objects/contacts/' + x.id, 'PATCH', { properties: { lastname: e.last_name } }); o.sobrenome_corrigido = true; } catch (_) {} } o.email = email; }
            else o.email_motivo = E._erro || 'o Apollo não tem e-mail desta pessoa'; }
          else if (mask) { o.email_motivo = MOTIVO_SEM_ID; semId++; }
          else { const m = await apolloBuscar({ linkedin_url: li || undefined, name: li ? undefined : nome, organization_name: p.company || undefined }, 'person_match'); const q = m.person;
            if (q?.email && !/not_unlocked|domain\.com/.test(q.email)) { email = String(q.email).toLowerCase(); await hs('/crm/v3/objects/contacts/' + x.id, 'PATCH', { properties: { email } }); emails++; o.email = email; } else o.email_motivo = m._descartado || 'o Apollo não tem e-mail desta pessoa';
            if (q?.linkedin_url) li = q.linkedin_url; }
        } catch (e) { o.email_motivo = e.message; } }
      if (celular && !(p.mobilephone || p.phone)) {
        if (email || li || (!mask && nome && p.company)) { const t = await _pedirCelular({ hubspot_id: x.id, email, linkedin_url: li, nome, empresa: p.company }); o.celular = t; if (t.status === 'encontrado' || t.status === 'aguardando') cel++; }
        else o.celular = { status: 'nao_pedido', erro: 'sem e-mail, LinkedIn ou nome completo para achar a pessoa no Apollo' }; }
      res.push(o); }
    try { await kv(K.cache, null); } catch (_) {}
    return { ok: true, contatos: res.length, emails_novos: emails, celulares_pedidos: cel, sem_identificador: semId, itens: res };
  }
  // v3.527: contato que JÁ EXISTIA no HubSpot e foi reimportado do Apollo com "revelar": completa e-mail/LinkedIn e pede o celular (antes era pulado)
  async function _completarExistente(id, p) {
    const r = await hs('/crm/v3/objects/contacts/' + id + '?properties=email,phone,mobilephone,hs_linkedin_url', 'GET'), c = r.properties || {}, out = {};
    if (!c.email && p.email) { await _gravarContato(id, { email: String(p.email).toLowerCase(), hs_linkedin_url: !c.hs_linkedin_url && p.linkedin_url ? p.linkedin_url : '' }); out.email = String(p.email).toLowerCase(); }
    else if (!c.hs_linkedin_url && p.linkedin_url) await _gravarContato(id, { hs_linkedin_url: p.linkedin_url });
    const em = c.email || out.email || '', li = c.hs_linkedin_url || p.linkedin_url || '';
    if (!(c.mobilephone || c.phone) && !p.telefone && (em || li)) out.celular = await _pedirCelular({ hubspot_id: id, email: em, linkedin_url: li, nome: p.nome, empresa: p.empresa });
    return out;
  }
  // v3.736: campanhas em andamento (ou recentes) com o público pronto para a busca no Apollo
  async function _campanhas() { const L = ((await kv('mkt:campanhas')) || {}).lista || []; let pb = null; try { pb = await kv(K_PB); } catch (_) {} return { L, pb: pb && Array.isArray(pb.verticais) ? pb : null }; }
  async function campanhasAlvo({ id } = {}) { const { L, pb } = await _campanhas(), corte = new Date(Date.now() - 30 * dia).toISOString().slice(0, 10);
    const T = (await kv(K.camp)) || {}, n = {}; Object.values(T).forEach(t => { if (t?.campanha_id) n[t.campanha_id] = (n[t.campanha_id] || 0) + 1; });
    return { campanhas: L.filter(c => !c.fechamento && (id ? c.id === id : String(c.fim || '') >= corte)).slice(0, 60).map(c => ({ ...alvoDaCampanha(c, pb, PB_ANGULOS), plantados: n[c.id] || 0 })), tem_playbook: !!pb }; }
  async function campanhaFunil() { const T = (await kv(K.camp)) || {}, ch = (await kv(K.cache)) || {}; return { funil: Object.values(funilPorCampanha(ch.cards || [], T)) }; }
  async function importar({ pessoas = [], enriquecer: enr = true, campanha_id = null } = {}) {
    let tagCamp = null; if (campanha_id) { const { L, pb } = await _campanhas(), cp = L.find(c => c.id === campanha_id); if (!cp) throw new Error('Campanha não encontrada — atualize a tela'); tagCamp = tagDe(alvoDaCampanha(cp, pb, PB_ANGULOS)); } // v3.527: sempre enriquece ao importar do Apollo (pedido do fundador, 16/11/2026)
    const out = []; const AID = (await kv(K.aid)) || {}; let aidSujo = false;
    // v3.503: com "enriquecer", revela o e-mail antes de criar no HubSpot e pede o celular depois
    if (enr) { const E = await _revelarEmails(pessoas.slice(0, 100)); pessoas.forEach(p => { const e = p.apollo_id && E[p.apollo_id]; if (e) { p.email = e.email; p.linkedin_url = p.linkedin_url || e.linkedin_url; if (e.last_name && !_mascarado(e.last_name)) { p.sobrenome = e.last_name; p.primeiro_nome = e.first_name || p.primeiro_nome; p.nome = [p.primeiro_nome, p.sobrenome].filter(Boolean).join(' '); } } }); }
    for (const p of pessoas.slice(0, 100)) {
      try { let id = null;
        if (p.email) { const r = await hs('/crm/v3/objects/contacts/search', 'POST', { filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: String(p.email).toLowerCase() }] }], limit: 1 }); id = r.results?.[0]?.id || null; }
        if (!id && p.primeiro_nome && p.empresa) { const r = await hs('/crm/v3/objects/contacts/search', 'POST', { filterGroups: [{ filters: [{ propertyName: 'firstname', operator: 'EQ', value: p.primeiro_nome }, { propertyName: 'company', operator: 'EQ', value: p.empresa }] }], limit: 1 }); id = r.results?.[0]?.id || null; }
        if (id) { if (p.apollo_id && AID[id]?.a !== p.apollo_id) { AID[id] = { a: p.apollo_id, em: hojeISO() }; aidSujo = true; }
          let comp = {}; if (enr) { try { comp = await _completarExistente(id, p); } catch (e) { comp = { erro: e.message }; } }
          out.push({ nome: p.nome, ok: true, ja_existia: true, id, card_id: 'c:' + id, fluxo_ia: !!p.fluxo_ia, morno: p.morno || null, completado: !!comp.email, email: comp.email || null, celular: comp.celular?.status || null, motivo_enriquecer: comp.erro || null }); continue; }
        const props = { firstname: p.primeiro_nome || String(p.nome || '').split(' ')[0], lastname: p.sobrenome || String(p.nome || '').split(' ').slice(1).join(' '), jobtitle: p.cargo, company: p.empresa, email: p.email ? String(p.email).toLowerCase() : '', phone: p.telefone || '', city: p.cidade, state: p.estado, lifecyclestage: 'lead', hs_lead_status: 'NEW' };
        Object.keys(props).forEach(k => { if (!props[k]) delete props[k]; });
        const c = await hs('/crm/v3/objects/contacts', 'POST', { properties: props });
        if (p.setor) { try { await hs('/crm/v3/objects/contacts/' + c.id, 'PATCH', { properties: { industry: p.setor } }); } catch (_) {} }
        if (p.apollo_id) { AID[c.id] = { a: p.apollo_id, em: hojeISO() }; aidSujo = true; }
        if (p.linkedin_url) { try { await _gravarContato(c.id, { hs_linkedin_url: p.linkedin_url }); } catch (_) {} }
        try { await hs('/crm/v3/objects/notes', 'POST', { properties: { hs_timestamp: new Date().toISOString(), hs_note_body: (p.morno ? 'Lead MORNO gerado no Apollo pela Floresta de Vendas — ' + p.morno : 'Lead frio gerado no Apollo pela Floresta de Vendas') + (p.linkedin_url ? '\nLinkedIn: ' + p.linkedin_url : '') + (p.setor ? '\nSetor: ' + p.setor : '') + (tagCamp ? '\nCampanha de origem: ' + tagCamp.campanha + (tagCamp.vertical ? ' · ' + tagCamp.vertical : '') + (tagCamp.angulo ? ' · ângulo ' + tagCamp.angulo : '') : '') }, associations: [{ to: { id: c.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }] }); } catch (_) {}
        let cel = null; if (enr && !p.telefone) cel = await _pedirCelular({ hubspot_id: c.id, email: p.email, linkedin_url: p.linkedin_url, nome: p.nome, empresa: p.empresa });
        out.push({ nome: p.nome, ok: true, id: c.id, card_id: 'c:' + c.id, fluxo_ia: !!p.fluxo_ia, morno: p.morno || null, email: p.email || null, celular: cel?.status || null }); }
      catch (e) { out.push({ nome: p.nome, ok: false, motivo: e.message }); }
    }
    if (aidSujo) { try { const chaves = Object.keys(AID); if (chaves.length > 5000) chaves.slice(0, chaves.length - 5000).forEach(k => delete AID[k]); await kv(K.aid, AID); } catch (_) {} }
    // v3.470: guarda quem veio como MORNO (lista do Apollo com intenção de compra / visitantes do site) → +temperatura e selo 🌡 no card
    // v3.736: etiqueta da campanha em quem foi plantado a partir dela (quem já tinha etiqueta de outra campanha mantém a primeira)
    let etiquetados = 0; if (tagCamp) { try { const CT = (await kv(K.camp)) || {}; out.filter(x => x.ok && x.id).forEach(x => { const a = CT[String(x.id)]; if (!a) { CT[String(x.id)] = tagCamp; etiquetados++; x.campanha = tagCamp.campanha; } else if (a.campanha_id === tagCamp.campanha_id) x.campanha = tagCamp.campanha; else x.campanha_outra = a.campanha; }); const ks = Object.keys(CT); if (ks.length > 8000) ks.slice(0, ks.length - 8000).forEach(k => delete CT[k]); if (etiquetados) await kv(K.camp, CT); } catch (_) {} }
    const mornos = out.filter(x => x.ok && x.morno && x.id); if (mornos.length) { const MN = (await kv(K.morno)) || {}; const em = new Date().toISOString(); mornos.forEach(x => { MN[String(x.id)] = { sinal: x.morno, em }; }); await kv(K.morno, MN); }
    // v3.446: os marcados com "IARA" já entram com Fluxo IA = IA (novos e os que já existiam no HubSpot)
    let iara = 0, iara_erro = null; const paraIA = out.filter(x => x.ok && x.fluxo_ia && x.id);
    if (paraIA.length) { try { const { val } = await _valorIA(); const { okIds, erros } = await _gravarFluxo(paraIA.map(x => x.id), val);
      paraIA.forEach(x => { x.no_fluxo_ia = okIds.has(String(x.id)); if (!x.no_fluxo_ia) x.motivo_iara = erros[String(x.id)]; }); iara = okIds.size; } catch (e) { iara_erro = e.message; } }
    try { const NV = (await kv(K.nivel)) || {}; let sujo = false; for (const x of out) { const p = pessoas.find(q => q.nome === x.nome); if (!p || !x.card_id || NV[x.card_id] || !p.funcionarios) continue; const r = calcularNivel({ funcionarios: p.funcionarios }); if (r.nivel != null) { NV[x.card_id] = { ...r, funcionarios: p.funcionarios, fonte: 'apollo', em: new Date().toISOString() }; sujo = true; } } if (sujo) await kv(K.nivel, NV); } catch (_) {}
    await kv(K.cache, null); return { resultados: out, emails: out.filter(x => x.ok && x.email && (!x.ja_existia || x.completado)).length, celulares: out.filter(x => x.celular === 'encontrado' || x.celular === 'aguardando').length, criados: out.filter(x => x.ok && !x.ja_existia).length, ja_existiam: out.filter(x => x.ja_existia).length, mornos: mornos.length, iara, iara_erro, campanha: tagCamp?.campanha || null, etiquetados };
  }
  // ══ v3.445: colocar no fluxo da IARA = gravar "Fluxo IA" = IA no contato do HubSpot (a IARA, sistema externo, assume dali)
  // v3.446: valor da opção "IA" do campo Fluxo IA (se o campo é lista, usa a opção cujo rótulo/valor é IA)
  // v3.459: atendido_pela_ia = true quando o usuário manda o lead para a IARA e false quando tira (pedido do fundador)
  async function _valorIA() {
    let P = await propsIA(); if (!P.marca) P = await propsIA(true);
    if (!P.marca) throw new Error('Não achei o campo "atendido_pela_ia" nos contatos do HubSpot');
    const ops = P.marca_opcoes || [], op = re => ops.find(x => re.test(String(x.v).trim()) || re.test(String(x.l).trim()));
    const t = ops.length ? (op(/^(true|sim|yes)$/i)?.v ?? 'true') : 'true', f = ops.length ? (op(/^(false|n[aã]o|no)$/i)?.v ?? 'false') : 'false';
    // v3.466: também grava fluxo_de_atendimento (IA / Manual) — o job da IARA lê os dois campos
    const fo = P.fluxo_opcoes || [], fop = re => fo.find(x => re.test(String(x.l).trim()) || re.test(String(x.v).trim()));
    const fIA = P.fluxo ? (fo.length ? fop(/^ia$/i)?.v : 'IA') : null, fMan = P.fluxo ? (fo.length ? fop(/^manual$/i)?.v : 'Manual') : null;
    return { P, campo: P.marca, val: t, val_nao: f, fluxo: P.fluxo, fluxo_ia: fIA || null, fluxo_manual: fMan || null };
  }
  // grava o campo em lote (100 por chamada); devolve { okIds:Set, erros:{id:motivo} }
  async function _gravarFluxo(contatoIds, val) {
    const V = await _valorIA(); const okIds = new Set(), erros = {}; const ids = [...new Set(contatoIds.map(String).filter(Boolean))];
    // v3.468: quem MARCA o lead para a IARA é fluxo_de_atendimento (IA / Manual). atendido_pela_ia = "a IARA já atendeu" (o job da IARA grava true);
    // ao mandar para a IARA zera para false (pendente de atendimento); ao tirar, não mexe nele.
    const entra = val === V.val, fv = entra ? V.fluxo_ia : V.fluxo_manual; let props;
    if (V.fluxo && fv) { props = { [V.fluxo]: fv }; if (entra && V.campo && V.campo !== V.fluxo) props[V.campo] = V.val_nao; }
    else props = { [V.campo]: val }; // sem o campo de fluxo no HubSpot: comportamento antigo
    // v3.467: ao entrar na IARA, abordagem = Geral (só para quem ainda não tem abordagem — não troca um FQ já escolhido)
    const abC = val === V.val ? V.P.abordagem : null, abG = abC ? ((V.P.abordagem_opcoes || []).find(o => /^geral$/i.test(String(o.l).trim()) || /^geral$/i.test(String(o.v).trim()))?.v || ((V.P.abordagem_opcoes || []).length ? null : 'Geral')) : null;
    const propsDe = {};
    for (let i = 0; i < ids.length; i += 100) { const parte = ids.slice(i, i + 100);
      if (abC && abG) { let atual = {}; try { ((await hs('/crm/v3/objects/contacts/batch/read', 'POST', { properties: [abC], inputs: parte.map(id => ({ id })) })).results || []).forEach(r => { atual[r.id] = r.properties?.[abC]; }); } catch (_) {}
        parte.forEach(id => { propsDe[id] = String(atual[id] ?? '').trim() ? props : { ...props, [abC]: abG }; }); }
      const pr = id => propsDe[id] || props;
      try { await hs('/crm/v3/objects/contacts/batch/update', 'POST', { inputs: parte.map(id => ({ id, properties: pr(id) })) }); parte.forEach(id => okIds.add(id)); }
      catch (e) { for (const id of parte) { try { await hs('/crm/v3/objects/contacts/' + id, 'PATCH', { properties: pr(id) }); okIds.add(id); }
        catch (e2) { erros[id] = e2.message; } } } }
    return { okIds, erros };
  }
  // ══ v3.445/3.446: colocar no fluxo da IARA = gravar "Fluxo IA" = IA no contato do HubSpot (a IARA, sistema externo, assume dali)
  // contatos: [{card_id, contato_id, nome}] vindos da tela (evita recarregar a floresta inteira); sem eles, usa o cache.
  async function iaraFluxo({ card_ids = [], contatos = [], tirar, forcado } = {}) {
    const { val: vIA, val_nao: vNao } = await _valorIA(); const val = tirar ? vNao : vIA;
    let L = (Array.isArray(contatos) ? contatos : []).filter(x => x && x.card_id).slice(0, 500);
    const faltam = card_ids.filter(id => !L.some(x => x.card_id === id && x.contato_id));
    if (faltam.length) { const F = await carregar({}); const porId = Object.fromEntries(F.cards.map(c => [c.id, c]));
      L = L.filter(x => x.contato_id).concat(faltam.map(id => ({ card_id: id, contato_id: porId[id]?.contato_id || (String(id).startsWith('c:') ? String(id).slice(2) : null), nome: porId[id]?.nome, telefone: porId[id]?.telefone }))); }
    const { okIds, erros } = await _gravarFluxo(L.map(x => x.contato_id), val);
    const out = L.map(x => !x.contato_id ? { card_id: x.card_id, nome: x.nome, ok: false, motivo: 'sem contato no HubSpot' }
      : okIds.has(String(x.contato_id)) ? { card_id: x.card_id, nome: x.nome, ok: true } : { card_id: x.card_id, nome: x.nome, ok: false, motivo: erros[String(x.contato_id)] || 'erro' });
    try { const MI = (await kv('vendas:floresta:iara_marc')) || {}, em = new Date().toISOString(); for (const k of Object.keys(MI)) if (!MI[k].forcado && Date.now() - Date.parse(MI[k].em) > 45 * 86400000) delete MI[k];
      for (const id of okIds) MI[id] = { em, entra: !tirar, forcado: !tirar && (!!forcado || !!MI[id]?.forcado) }; await kv('vendas:floresta:iara_marc', MI); } catch (_) {}
    await kv(K.cache, null); const V2 = await _valorIA(); return { resultados: out, ok: out.filter(x => x.ok).length, valor: val, campos: V2.fluxo ? { [V2.fluxo]: val === V2.val ? V2.fluxo_ia : V2.fluxo_manual, ...(val === V2.val ? { [V2.campo]: V2.val_nao, ...(V2.P.abordagem ? { [V2.P.abordagem]: 'Geral (se vazio)' } : {}) } : {}) } : { [V2.campo]: val } };
  }
  // tag "Abordagem" do contato (o usuário escolhe na floresta e grava no HubSpot)
  async function abordagemSalvar({ card_id, valores = [] } = {}) {
    const P = await propsIA(); if (!P.abordagem) throw new Error('Não achei o campo "Abordagem" nos contatos do HubSpot');
    const F = await carregar({}); const c = F.cards.find(x => x.id === card_id); if (!c?.contato_id) throw new Error('Card sem contato no HubSpot');
    const L0 = (Array.isArray(valores) ? valores : [valores]).filter(Boolean);
    // v3.461: "abordagem" é botão de opção (uma só: Geral, FQ…) — escolha única grava um valor; checkbox múltiplo junta com ";"
    const v = ['radio', 'select', 'booleancheckbox'].includes(P.abordagem_campo) ? (L0[0] || '') : L0.join(P.abordagem_tipo === 'enumeration' ? ';' : ', ');
    await hs('/crm/v3/objects/contacts/' + c.contato_id, 'PATCH', { properties: { [P.abordagem]: v } }); await kv(K.cache, null); return { ok: true };
  }
  // ══ v3.442: ações em lote nos cards marcados — remarketing, tirar do remarketing, excluir
  // Excluir = arquivar no HubSpot (contato ou negócio). O HubSpot guarda os arquivados por 90 dias (dá para restaurar lá).
  async function lote({ acao, card_ids = [] } = {}, usuario) {
    const F = await carregar({}); const porId = Object.fromEntries(F.cards.map(c => [c.id, c])); const ids = card_ids.slice(0, 200).filter(id => porId[id]); const out = [];
    if (acao === 'remarketing' || acao === 'tirar_remarketing') {
      const RM = (await kv(K.rmk)) || {}, CG = (await kv(K.cong)) || {}; const em = new Date().toISOString();
      for (const id of ids) { if (acao === 'remarketing') { RM[id] = { em, por: usuario || null, etapa_anterior: porId[id].etapa_real || porId[id].etapa }; delete CG[id]; } else delete RM[id]; out.push({ card_id: id, ok: true }); }
      await kv(K.rmk, RM); await kv(K.cong, CG);
    } else if (acao === 'excluir') {
      const RM = (await kv(K.rmk)) || {}, CG = (await kv(K.cong)) || {}, IA = (await kv(K.iara)) || {};
      for (const id of ids) { const c = porId[id];
        try { await hs('/crm/v3/objects/' + (c.tipo === 'negocio' ? 'deals' : 'contacts') + '/' + c.hs_id, 'DELETE'); delete RM[id]; delete CG[id]; delete IA[id]; out.push({ card_id: id, nome: c.nome, ok: true }); }
        catch (e) { out.push({ card_id: id, nome: c.nome, ok: false, motivo: e.message }); } }
      await kv(K.rmk, RM); await kv(K.cong, CG); await kv(K.iara, IA);
    } else throw new Error('ação inválida');
    await kv(K.cache, null); return { resultados: out, ok: out.filter(x => x.ok).length };
  }
  // lista do público de remarketing (para subir no Meta/LinkedIn/e-mail)
  async function remarketingLista() { const F = await carregar({}); return { pessoas: F.cards.filter(c => c.etapa === 'remarketing').map(c => ({ nome: c.contato || c.nome, empresa: c.empresa, cargo: c.cargo, email: c.email, telefone: c.telefone, tipo: c.tipo, desde: c.desde })) }; }
  // ══ v3.463: 📞 entrar / sair da abordagem telefônica
  async function ligacao({ card_ids = [], acao = 'entrar', caminho, reativar, semAviso } = {}, usuario) {
    const F = await carregar({}); const porId = Object.fromEntries(F.cards.map(c => [c.id, c])); const L = (await kv(K.lig)) || {}; const out = []; const em = new Date().toISOString();
    for (const id of card_ids.slice(0, 300)) { const c = porId[id]; if (!c) { out.push({ card_id: id, ok: false, motivo: 'card não encontrado' }); continue; }
      if (acao === 'sair') { L[id] = { ...(L[id] || {}), status: 'devolvido', devolvido_em: em, por: usuario || null }; out.push({ card_id: id, ok: true }); continue; }
      if (['cliente', 'perdido', 'reuniao', 'proposta', 'negociacao'].includes(c.etapa_real || c.etapa) && !(reativar && (c.etapa_real || c.etapa) === 'perdido')) { out.push({ card_id: id, nome: c.nome, ok: false, motivo: 'já está em ' + ((ETAPAS.find(e => e.id === (c.etapa_real || c.etapa)) || {}).nome || c.etapa) + ' — a abordagem telefônica é para quem ainda não chegou à reunião' }); continue; }
      if (!c.telefone) { out.push({ card_id: id, nome: c.nome, ok: false, motivo: 'sem telefone no HubSpot' }); continue; }
      if (L[id]?.status === 'nao_ligar') { out.push({ card_id: id, nome: c.nome, ok: false, motivo: 'pediu para não ligar' }); continue; }
      const cm = ['A', 'B'].includes(caminho) ? caminho : _caminhoPadrao(c, (await cfg()).fq_ativo);
      L[id] = { status: 'ativo', em, por: usuario || null, de: c.etapa_real || c.etapa, caminho: cm, tentativas: L[id]?.status === 'ativo' ? (L[id].tentativas || []) : [] };
      out.push({ card_id: id, nome: c.nome, ok: true, caminho: cm }); }
    await kv(K.lig, L); await kv(K.cache, null); let aviso = null; if (acao === 'entrar' && !semAviso && out.some(x => x.ok)) { try { aviso = await avisarLigacao(); } catch (e) { aviso = { ok: false, erro: e.message }; } }
    return { resultados: out, ok: out.filter(x => x.ok).length, aviso };
  }
  // v3.535: todo lead que ENTRA na abordagem telefônica (arrastado ou sozinho, após 3 dias úteis na IARA) vai por e-mail ao Ademir com todos os dados
  // (telefone, e-mail, cargo, empresa, caminho, resumo da IARA). Um e-mail por rodada; cada entrada é avisada uma vez só.
  async function avisarLigacao() {
    const F = await carregar({}); const AV = (await kv('vendas:floresta:lig_avisos')) || {}; const chave = c => String(c.ligacao?.em || c.desde || '').slice(0, 10);
    const novos = F.cards.filter(c => c.etapa === 'ligacao' && AV[c.id] !== chave(c)); if (!novos.length) return { ok: true, avisados: 0 };
    const lote = novos.slice(0, 40); let avisados = 0, ult = null; const grupos = {};   // v3.540: lead WX vai para a Patricia; os demais para o Ademir
    for (const c of lote) { const v = vendedorDe(c); (grupos[v.email] = grupos[v.email] || { v, L: [] }).L.push(c); }
    for (const { v, L } of Object.values(grupos)) { const r = await avisarVendedor({ vendedorEmail: v.email, assunto: '📞 ' + L.length + ' lead(s) na abordagem telefônica', intro: 'Olá ' + v.nome.split(' ')[0] + ', ' + L.length + ' lead(s) entraram na abordagem telefônica. Dados completos abaixo.',
        blocos: L.map(c => blocoLead(c, { caminho: c.ligacao ? (c.ligacao.caminho === 'A' ? 'A · ligação da equipe' : 'B · IARA de voz liga') : '', origem: c.ligacao?.auto ? 'entrou sozinho (3 dias úteis na IARA sem avanço)' : 'movido para a ligação' })) }); ult = r;
      if (r?.ok) { for (const c of L) AV[c.id] = chave(c); avisados += L.length; } }
    if (avisados) { const ks = Object.keys(AV); if (ks.length > 3000) ks.slice(0, ks.length - 3000).forEach(k => delete AV[k]); await kv('vendas:floresta:lig_avisos', AV); }
    return { ...(ult || {}), ok: !!avisados || !!ult?.ok, avisados };
  }
  // ══ v3.463: resultado de uma ligação → destino automático (spec: "Cada resultado da ligação tem um destino")
  async function ligacaoResultado({ card_id, resultado, nota, retornar_em, data_reuniao } = {}, usuario) {
    const nomes = Object.fromEntries(RESULTADOS_LIGACAO); if (!nomes[resultado]) throw new Error('Resultado inválido');
    const F = await carregar({}); const c = F.cards.find(x => x.id === card_id); if (!c) throw new Error('Card não encontrado — atualize a tela');
    const L = (await kv(K.lig)) || {}; const z = L[card_id] = L[card_id] || { status: 'ativo', em: new Date().toISOString(), caminho: c.ligacao?.caminho || (c.decisor ? 'A' : _sorteio(card_id)), tentativas: [] };
    z.tentativas = z.tentativas || []; z.tentativas.push({ em: new Date().toISOString(), resultado, nota: String(nota || '').substring(0, 1000), por: usuario || null });
    const regra = LIGACAO[z.caminho] || LIGACAO.B, feito = []; let destino = null;
    if (resultado === 'reuniao') { destino = 'reuniao'; z.status = 'concluido'; }
    else if (resultado === 'interessado') { destino = 'engajado'; z.status = 'concluido';
      try { await todoCriar([{ texto: 'Ligar para ' + c.nome + (c.empresa ? ' (' + c.empresa + ')' : '') + ' — interessado, marcar reunião', responsavel: vendedorDe(c).nome, data: new Date(Date.now() + 2 * dia).toISOString().slice(0, 10), notas: [nota, c.telefone ? 'Tel: ' + c.telefone : '', c.email ? 'E-mail: ' + c.email : ''].filter(Boolean).join('\n') }]); feito.push('tarefa para ' + vendedorDe(c).nome.split(' ')[0] + ' em 2 dias');
        { const v = vendedorDe(c); const r = await avisarVendedor({ vendedorEmail: v.email, assunto: '✅ Lead qualificado na ligação: ' + c.nome + (c.empresa ? ' (' + c.empresa + ')' : ''), intro: 'Olá ' + v.nome.split(' ')[0] + ', este lead mostrou interesse na ligação (' + (usuario || 'equipe') + ') e falta marcar a reunião.', blocos: [blocoLead(c, { nota })] }); if (r?.ok) feito.push('e-mail enviado para ' + v.nome.split(' ')[0]); } } catch (e) { feito.push('To-do: ' + e.message); } }
    else if (resultado === 'agora_nao') { z.status = 'concluido'; const ate = /^\d{4}-\d{2}-\d{2}$/.test(retornar_em || '') ? retornar_em : new Date(Date.now() + 60 * dia).toISOString().slice(0, 10); await _congelar(card_id, ate, 'Ligação: agora não. ' + (nota || ''), usuario); feito.push('congelado até ' + ate.split('-').reverse().join('/')); }
    else if (['sem_interesse', 'numero_errado'].includes(resultado)) { destino = 'perdido'; z.status = 'concluido'; }
    else if (resultado === 'nao_ligar') { destino = 'perdido'; z.status = 'nao_ligar';
      try { const sql = await getSql(); const tel = normTelefone(c.telefone); if (tel) await sql`INSERT INTO disparo_optout (destino, canal, motivo) VALUES (${tel}, 'telefone', 'pediu para não ligar (Floresta)') ON CONFLICT (destino) DO NOTHING`; feito.push('telefone no descadastro (LGPD)'); } catch (_) {} }
    else if (resultado === 'nao_atendeu') { const n = z.tentativas.filter(t => t.resultado === 'nao_atendeu').length;
      if (n >= regra.tentativas) { z.status = 'devolvido'; z.devolvido_em = new Date().toISOString(); feito.push(n + ' tentativas sem atender — volta para a IARA (WhatsApp "tentei te ligar…")'); }
      else feito.push('tentativa ' + n + ' de ' + regra.tentativas + ' — próxima em outro dia e horário'); }
    if (destino) { try { feito.push(destino === 'reuniao' && c.tipo === 'contato' ? await _criarNegocio({ ...c, tipo_card: 'contato' }) : await _moverHubspot({ ...c, tipo_card: c.tipo }, destino)); } catch (e) { feito.push('HubSpot: ' + e.message); } }
    if (resultado === 'reuniao') { try { await todoCriar([{ texto: 'Reunião com ' + c.nome + (c.empresa ? ' (' + c.empresa + ')' : '') + ' — ' + (data_reuniao ? 'em ' + String(data_reuniao).replace('T', ' ') : 'confirmar horário (' + LIGACAO.agenda + ')'), responsavel: vendedorDe(c).nome, data: String(data_reuniao || '').slice(0, 10) || hojeISO(), notas: [nota, c.email ? 'E-mail: ' + c.email : '', c.telefone ? 'Tel: ' + c.telefone : ''].filter(Boolean).join('\n') }]); feito.push('tarefa de reunião para o ' + LIGACAO.vendedor.split(' ')[0]); } catch (e) { feito.push('To-do: ' + e.message); }
      try { const v = vendedorDe(c); const r = await avisarVendedor({ vendedorEmail: v.email, assunto: '📅 Reunião marcada: ' + c.nome + (c.empresa ? ' (' + c.empresa + ')' : ''), intro: 'Olá ' + v.nome.split(' ')[0] + ', reunião marcada na ligação (' + (usuario || 'equipe') + ').', blocos: [blocoLead(c, { reuniao: data_reuniao ? String(data_reuniao).replace('T', ' às ').slice(0, 19) : 'horário a confirmar (' + LIGACAO.agenda + ')', nota })], convite: data_reuniao ? { data: data_reuniao, titulo: 'Reunião Atlantyx × ' + (c.empresa || c.nome), descricao: [c.nome, c.cargo, c.telefone, c.email, nota].filter(Boolean).join('\n'), leadEmail: c.email, uid: 'floresta-' + String(card_id).replace(/\W/g, '') + '-' + String(data_reuniao).replace(/\D/g, '') } : null }); feito.push(r?.ok ? 'e-mail da reunião' + (r.convite ? ' com convite de calendário' : ' (sem horário: sem convite)') + ' enviado para ' + vendedorDe(c).nome.split(' ')[0] : 'e-mail: ' + (r?.erro || 'não enviado')); } catch (e) { feito.push('e-mail: ' + e.message); } }
    // v3.710: reunião com data → a apresentação personalizada do lead fica pronta e entra no envio da véspera
    if (resultado === 'reuniao' && data_reuniao) { try { const ap = await apresentacaoDoCard(c, data_reuniao); if (ap) feito.push('apresentação pronta para a véspera: ' + ap.link); } catch (e) { feito.push('Apresentação: ' + e.message); } }
    const cid = c.contato_id || (c.tipo === 'contato' ? c.hs_id : null);
    if (cid) { try { await hs('/crm/v3/objects/notes', 'POST', { properties: { hs_timestamp: new Date().toISOString(), hs_note_body: '📞 Ligação (' + (z.caminho === 'A' ? LIGACAO.A.quem : LIGACAO.B.quem) + ') — ' + nomes[resultado] + (nota ? '\n' + nota : '') + (data_reuniao ? '\nReunião: ' + data_reuniao : '') }, associations: [{ to: { id: cid }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }] }); feito.push('nota no HubSpot'); } catch (_) {} }
    await kv(K.lig, L); await kv(K.cache, null); return { ok: true, resultado: nomes[resultado], feito, status: z.status, tentativas: z.tentativas.length };
  }
  async function ligacaoPlacar() { // placar do teste A × B
    const L = (await kv(K.lig)) || {}; const P = { A: { leads: 0, ligacoes: 0, falou: 0, reunioes: 0, nao_ligar: 0 }, B: { leads: 0, ligacoes: 0, falou: 0, reunioes: 0, nao_ligar: 0 } };
    for (const z of Object.values(L)) { const p = P[z.caminho]; if (!p) continue; p.leads++; const T = z.tentativas || []; p.ligacoes += T.length;
      if (T.some(t => !['nao_atendeu', 'numero_errado'].includes(t.resultado))) p.falou++; if (T.some(t => t.resultado === 'reuniao')) p.reunioes++; if (T.some(t => t.resultado === 'nao_ligar')) p.nao_ligar++; }
    return { placar: P, regras: LIGACAO, resultados: RESULTADOS_LIGACAO };
  }
  // v3.496: CONVERSA do card — tudo que o HubSpot tem dos contatos do card: resumo da IARA, notas (inclui o "Retorno da IARA")
  // e comunicações registradas (WhatsApp/SMS/LinkedIn), mais recentes primeiro. A conversa em si da IARA só aparece aqui se o
  // sistema dela registrar no HubSpot — o Atlantyx OS não recebe o WhatsApp da IARA.
  async function conversa({ card_id } = {}) {
    const F = await carregar({}); const c = F.cards.find(x => x.id === card_id); if (!c) throw new Error('Card não encontrado — atualize a tela');
    let ids = c.tipo === 'contato' ? [String(c.hs_id)] : [];
    if (c.tipo === 'negocio') { try { const r = await hs('/crm/v4/objects/deals/' + c.hs_id + '/associations/contacts'); ids = (r.results || []).map(x => String(x.toObjectId)); } catch (_) {} if (!ids.length && c.contato_id) ids = [String(c.contato_id)]; }
    return historico({ ids, deal_id: c.tipo === 'negocio' ? String(c.hs_id) : null });
  }
  // v3.501: RASCUNHO de e-mail ou WhatsApp para qualquer decisão da fila (inclusive DESISTIR = última tentativa educada).
  // A IA escreve; o fundador revisa e abre no e-mail/WhatsApp dele — nada é enviado sozinho.
  // v3.700: o e-mail escrito nas Decisões sai pela caixa de vendas (contato@), em nome do Fabio, só depois do clique de quem revisou
  async function filaEmailEnviar({ id, assunto, mensagem } = {}, usuario) {
    const fila = (await kv(K.fila)) || []; const f = fila.find(x => x.id === id); if (!f) throw new Error('Decisão não encontrada — atualize a tela');
    const para = String(f.email || '').trim(), ass = String(assunto ?? f.assunto ?? '').trim(), txt = String(mensagem ?? f.mensagem ?? '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(para)) throw Object.assign(new Error('Este lead não tem e-mail válido no HubSpot'), { status: 400 });
    if (!ass || txt.length < 20) throw Object.assign(new Error('Escreva o assunto e o texto do e-mail antes de enviar'), { status: 400 });
    if (f.email_enviado_em && Date.now() - Date.parse(f.email_enviado_em) < 600000) throw Object.assign(new Error('Este e-mail já foi enviado há poucos minutos'), { status: 409 });
    let c = null; try { c = (await carregar({})).cards.find(x => x.id === f.card_id) || null; } catch (_) {}
    const r = await enviarLead({ para, assunto: ass, corpo: txt, funil: c ? funilDe(c) : 'padrao', remetente: 'Fabio Quintanilha' });
    const F2 = (await kv(K.fila)) || [], g = F2.find(x => x.id === id); if (g) { g.assunto = ass; g.mensagem = txt; g.email_enviado_em = new Date().toISOString(); g.email_enviado_por = usuario || null; await kv(K.fila, F2); }
    return { ok: true, de: r.de, para, enviado_em: g?.email_enviado_em || new Date().toISOString() };
  }
  // ══ v3.710: APRESENTAÇÃO AUTOMÁTICA ANTES DA REUNIÃO — página por lead, envio na véspera (e-mail + WhatsApp) e briefing ao vendedor no dia
  const _apres = () => criarApresentacoes({ kv, base: (process.env.MEDIA_PUBLIC_BASE || 'https://atlantyx-os.vercel.app') });
  async function apresentacaoDoCard(c, data_reuniao) {
    const A = _apres(), ja = await A.achar({ card_id: c.id, email: c.email, telefone: c.telefone });
    const ops = ja ? undefined : mapaMinimo({ name: c.nome, company: c.empresa, setor: c.setor }).oportunidades;   // sem Mapa anterior: as 3 frentes padrão (barramento, agentes analíticos e operacionais)
    const r = await A.criar({ nome: c.nome, empresa: c.empresa, email: c.email, telefone: c.telefone, setor: c.setor, oportunidades: ops, vendedor: vendedorDe(c).nome, funil: funilDe(c), card_id: c.id, origem: 'floresta' });
    if (data_reuniao) await A.marcarReuniao({ k: r.k }, data_reuniao);
    return r;
  }
  async function apresentacaoCriar({ card_id, data_reuniao } = {}) { const c = (await carregar({})).cards.find(x => x.id === card_id); if (!c) throw new Error('Card não encontrado — atualize a tela'); const r = await apresentacaoDoCard(c, data_reuniao); return { ...r, ...(await _apres().ler(r.k)) }; }
  async function apresentacaoVer({ card_id, k } = {}) { const A = _apres(); let x = k ? { k } : null; if (!x && card_id) { const c = (await carregar({})).cards.find(y => y.id === card_id); x = c ? await A.achar({ card_id: c.id, email: c.email, telefone: c.telefone }) : null; } const r = x ? await A.ler(x.k) : null; return { existe: !!r, apresentacao: r }; }
  const _quando = d => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(d || '')); return m ? m[3] + '/' + m[2] + (m[4] ? ' às ' + m[4] + 'h' + (m[5] !== '00' ? m[5] : '') : '') : ''; };
  // roda nos dias úteis junto com a rotina do Frio qualificado: lembrete ao lead (véspera) e briefing ao vendedor (dia da reunião)
  async function apresentacaoRotina() {
    const A = _apres(), opt = await _optout(), E = (await kv(K.excl)) || {}, out = { lembretes: [], briefings: [] };
    for (const r of await A.pendentesVespera()) { const det = {}, pn = r.primeiro || '', vend = r.vendedor || 'Atlantyx', qd = _quando(r.reuniao);
      if (r.card_id && E.cards?.[r.card_id]) { await A.marcarLembrete(r.k, { pulado: 'lead excluído' }); continue; }
      const corpo = `${pn ? 'Prezado(a) ' + pn + ',' : 'Prezado(a),'}\n\nNossa conversa está marcada para ${qd || 'os próximos dias'}. Para aproveitarmos melhor o tempo, preparei uma apresentação curta da Atlantyx${r.empresa ? ' para a ' + r.empresa : ''}, com as oportunidades que pretendo mostrar:\n\n${r.link}\n\nA leitura leva cerca de 4 minutos.\n\nAtenciosamente,\n\n${vend}\nAtlantyx`;
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email || '')) { try { await enviarLead({ para: r.email, assunto: 'Nossa conversa' + (qd ? ' de ' + qd.split(' às ')[0] : '') + ': apresentação da Atlantyx', corpo, funil: r.funil, remetente: vend }); det.email = 'ok'; } catch (e) { det.email = 'falha: ' + String(e.message).slice(0, 120); } } else det.email = 'sem e-mail';
      const tel = normTelefone ? normTelefone(r.telefone) : String(r.telefone || '').replace(/\D/g, '');
      if (tel && !opt.has(tel)) { try { await _zapi(tel, `Olá${pn ? ' ' + pn : ''}, aqui é da Atlantyx. Nossa conversa está marcada para ${qd || 'os próximos dias'}. Preparei uma apresentação curta${r.empresa ? ' para a ' + r.empresa : ''}, leva uns 4 minutos: ${r.link}`); det.whatsapp = 'ok'; } catch (e) { det.whatsapp = 'falha: ' + String(e.message).slice(0, 120); } } else det.whatsapp = tel ? 'pulado: descadastrado' : 'sem telefone';
      await A.marcarLembrete(r.k, det); out.lembretes.push({ nome: r.nome, empresa: r.empresa, reuniao: r.reuniao, ...det }); }
    for (const r of await A.pendentesBriefing()) { let ok = false;
      try { const c = r.card_id ? (await carregar({})).cards.find(x => x.id === r.card_id) : null, vd = c ? vendedorDe(c) : null;
        const esc = t => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const bloco = `<tr><td style="padding:12px 14px;border-bottom:1px solid #e5e9f0;font-size:14px;line-height:1.55"><div style="white-space:pre-wrap">${esc(r.briefing)}</div><div style="margin-top:8px"><a href="${r.link}" style="color:#00708A">Abrir a apresentação que o lead recebeu</a></div></td></tr>`;
        const a = await avisarVendedor({ ...(vd ? { vendedorEmail: vd.email } : {}), assunto: '🧭 Briefing da reunião de hoje: ' + (r.nome || 'lead') + (r.empresa ? ' (' + r.empresa + ')' : ''), intro: 'Olá' + (vd ? ' ' + vd.nome.split(' ')[0] : '') + ', este é o resumo do que o lead viu na apresentação antes da reunião de hoje' + (_quando(r.reuniao).includes('às') ? ' (' + _quando(r.reuniao).split(' às ')[1] + ')' : '') + '.', blocos: [bloco, ...(c ? [blocoLead(c, {})] : [])] }); ok = !!a?.ok; } catch (e) { ok = false; }
      if (ok) { await A.marcarBriefing(r.k); out.briefings.push({ nome: r.nome, empresa: r.empresa }); } }
    return out;
  }
  async function rascunho({ id, canal = 'email' } = {}) {
    const fila = (await kv(K.fila)) || []; const f = fila.find(x => x.id === id); if (!f) throw new Error('Decisão não encontrada — atualize a tela');
    let c = null; try { c = (await carregar({})).cards.find(x => x.id === f.card_id) || null; } catch (_) {}
    const email = f.email || c?.email || '', tel = f.telefone || c?.telefone || '';
    let li = f.linkedin_url || '';
    if (canal === 'linkedin' && !li) { const cid = c ? (c.tipo === 'contato' ? c.hs_id : (c.contato_ids?.[0] || c.contatos?.[0]?.id || c.contato_id)) : null;
      if (cid) { try { const r = await hs('/crm/v3/objects/contacts/' + cid + '?properties=hs_linkedin_url', 'GET'); li = r.properties?.hs_linkedin_url || ''; } catch (_) {} }
      if (!li) throw new Error('Este lead não tem LinkedIn no HubSpot — use "📇 Buscar e-mail e celular" nos cards para o Apollo trazer o perfil'); }
    const objetivo = { desistir: 'ÚLTIMA TENTATIVA antes de encerrar: mensagem curta, respeitosa, sem pressão, que dá uma saída fácil ("se não for prioridade agora, sem problema") e deixa a porta aberta com UMA pergunta de sim/não', congelar: 'retomar o contato mais adiante: avisa que vai voltar a falar na data combinada e oferece algo útil agora', avancar: 'levar ao próximo passo indicado pela decisão (conversa de 20 a 30 minutos ou o material certo)' }[f.decisao] || 'retomar a conversa';
    const sys = `Você escreve mensagens comerciais do Fabio Quintanilha, CEO da Atlantyx (17 anos em dados, indicadores e IA para empresas médias e grandes). Português do Brasil, tom de executivo para executivo, FORMAL e respeitoso (correspondência executiva: frases completas, sem gíria, sem contração coloquial, sem exclamação, sem emoji), sem jargão técnico, sem promessa de resultado, sem citar outros clientes. Responde só JSON.`;
    const usr = `LEAD: ${f.nome}${f.cargo ? ' · ' + f.cargo : ''}${f.empresa ? ' · ' + f.empresa : ''}
SITUAÇÃO: etapa ${f.etapa}, ${f.dias ?? '?'} dias sem avanço. Decisão: ${f.decisao} — ${f.titulo}. Motivo: ${f.motivo || ''}
${c?.resumo_sdr ? 'RESUMO DA CONVERSA COM A IARA: ' + String(c.resumo_sdr).substring(0, 600) + '\n' : ''}OBJETIVO DA MENSAGEM: ${objetivo}.
${c?.camp_origem ? briefingDaTag(c.camp_origem) + '\n' : ''}CANAL: ${canal === 'linkedin' ? 'convite de conexão do LinkedIn — NO MÁXIMO 280 caracteres, 2 frases, sem link, sem assunto, tom humano, termine com "Fabio, Atlantyx"' : canal === 'whatsapp' ? 'WhatsApp — até 420 caracteres, 2 ou 3 frases, sem assunto, sem assinatura longa (termine com "Fabio, Atlantyx")' : 'e-mail — assunto curto (até 60 caracteres, sem caixa alta) e corpo de 60 a 120 palavras, registro formal: abre com "Prezado <primeiro nome>," ou "Prezada <primeiro nome>," ("Prezado(a)" se não der para saber; nunca "tudo bem?", "oi" ou "olá"), fecha com "Atenciosamente," e a assinatura "Fabio Quintanilha / CEO – Atlantyx"'}.
Se o nome parecer incompleto ou estranho, use só "${canal === 'email' ? 'Prezado(a),' : 'Olá'}". Devolva JSON: {"assunto":"…","mensagem":"…"}`;
    const t = await claude(sys, [{ type: 'text', text: usr }], 900, 60000);
    const x = String(t || '').replace(/```json|```/g, ''); let j; try { j = JSON.parse(x.substring(x.indexOf('{'), x.lastIndexOf('}') + 1)); } catch (_) { throw new Error('A IA não devolveu a mensagem — tente de novo'); }
    f.mensagem = String(j.mensagem || '').trim(); f.assunto = canal === 'email' ? String(j.assunto || '').trim() : f.assunto; f.canal_rascunho = canal; if (email) f.email = email; if (tel) f.telefone = tel; if (li) f.linkedin_url = li; if (canal === 'linkedin') f.mensagem = f.mensagem.substring(0, 295);
    await kv(K.fila, fila); return { id, canal, assunto: f.assunto || '', mensagem: f.mensagem, email, telefone: tel, linkedin_url: li };
  }
  // v3.504: envia o convite pelo PhantomBuster SÓ quando você clica em enviar (nunca automático); 1 por clique
  // v3.505: tarefas do To-do (criadas por você ou por outros robôs) que são abordagem de um lead do funil → a IA já escreve o rascunho
  // e ele cai na fila "Decisões" para você revisar, aprovar e enviar. NADA é enviado sozinho.
  const _nn = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  async function abordagemTodo({ max = 6, simular = false } = {}) {
    if (!todoListar) throw new Error('To-do indisponível');
    const [lista, F, jaFeito] = await Promise.all([todoListar(), carregar({}), kv(K.abtodo)]); const feitos = jaFeito || {};
    const ABORDA = /\b(enviar|mandar|responder|retomar|follow.?up|abordar|contatar|escrever|falar com|entrar em contato|e-?mail|whats|zap|linkedin|iara)\b/i, NAO = /^\s*(ligar|marcar reuni|reuni[aã]o|achar o novo)/i;
    const cards = (F.cards || []).filter(c => c.nome && _nn(c.nome).split(' ').length >= 2);
    const cand = (lista.itens || []).filter(t => !t.concluido && ['manual', 'comercial'].includes(t.origem) && ABORDA.test(t.texto) && !NAO.test(t.texto) && t.ia !== 'Floresta de Vendas' && String(t.notas || '').length < 40 && !feitos[t.id]);
    const out = []; const agora = new Date().toISOString();
    for (const t of cand.slice(0, 30)) {
      if (out.filter(x => x.ok).length >= max) break;
      const tx = _nn(t.texto + ' ' + (t.contexto || '')); let c = cards.filter(x => tx.includes(_nn(x.nome))).sort((a, b) => b.nome.length - a.nome.length)[0];
      if (!c) { const porEmp = (F.cards || []).filter(x => x.empresa && _nn(x.empresa).length >= 4 && tx.includes(_nn(x.empresa))); const emp = [...new Set(porEmp.map(x => _nn(x.empresa)))]; if (emp.length === 1 && porEmp.length === 1) c = porEmp[0]; }
      if (!c) { feitos[t.id] = { em: agora, status: 'sem_lead' }; out.push({ tarefa: t.texto, ok: false, motivo: 'não achei lead do funil nessa tarefa' }); continue; }
      const iara = /\biara\b/i.test(t.texto), canal = /linkedin/i.test(t.texto) ? 'linkedin' : /e-?mail/i.test(t.texto) ? 'email' : /whats|zap|mensagem/i.test(t.texto) ? 'whatsapp' : (c.email ? 'email' : c.telefone ? 'whatsapp' : 'email');
      if (simular) { out.push({ tarefa: t.texto, ok: true, lead: c.nome, canal: iara ? 'iara' : canal, simulado: true }); continue; }
      const f = { id: 'fd_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), card_id: c.id, tipo_card: c.tipo, hs_id: c.hs_id, nome: c.nome, empresa: c.empresa, cargo: c.cargo, email: c.email, telefone: c.telefone, etapa: c.etapa, dias: c.dias, sla: c.sla, valor: c.valor, pipeline: c.pipeline,
        decisao: 'avancar', acao: iara ? 'abordar_iara' : canal === 'whatsapp' ? 'mensagem_whatsapp' : canal === 'linkedin' ? 'linkedin' : 'email', para_etapa: '', congelar_ate: '', titulo: String(t.texto).substring(0, 200),
        mensagem: '', assunto: '', motivo: 'Tarefa do To-do' + (t.contexto ? ' (' + t.contexto + ')' : '') + ': "' + t.texto + '"' + (t.responsavel ? ' · responsável ' + t.responsavel : ''), prioridade: 'media', confianca: null, status: 'pendente', criado_em: agora, todo_id: t.id, origem_decisao: 'todo' };
      try { const fila = (await kv(K.fila)) || []; fila.unshift(f); await kv(K.fila, fila.slice(0, 400)); if (!iara) await rascunho({ id: f.id, canal }); feitos[t.id] = { em: agora, status: 'rascunho', fila_id: f.id, lead: c.nome }; out.push({ tarefa: t.texto, ok: true, lead: c.nome, canal: iara ? 'iara' : canal }); }
      catch (e) { feitos[t.id] = { em: agora, status: 'erro', motivo: e.message }; f.motivo += ' · rascunho não gerado: ' + e.message; out.push({ tarefa: t.texto, ok: true, lead: c.nome, canal, aviso: e.message }); }
    }
    if (!simular) { await kv(K.abtodo, feitos); await kv(K.cache, null); }
    return { analisadas: cand.length, rascunhos: out.filter(x => x.ok && !x.simulado).length, resultados: out };
  }
  async function linkedinEnviar({ id, mensagem, enviar }) {
    const fila = (await kv(K.fila)) || []; const f = fila.find(x => x.id === id); if (!f) throw new Error('Decisão não encontrada — atualize a tela');
    const msg = String(mensagem || f.mensagem || '').trim(); if (!f.linkedin_url) throw new Error('Gere o convite primeiro (💼 Escrever convite LinkedIn)'); if (!msg) throw new Error('Mensagem vazia'); if (msg.length > 300) throw new Error('O convite do LinkedIn aceita até 300 caracteres (tem ' + msg.length + ')');
    if (!enviar) throw new Error('Envio não confirmado');
    const m = await import('../api/phantom.js'); let out = null, st = 200; const res = { statusCode: 200, status(c) { st = c; return this; }, json(o) { out = o; return this; }, setHeader() {}, end() { return this; } };
    await m.default({ method: 'POST', body: { linkedin_url: f.linkedin_url, message: msg, send_invitation: true }, query: {}, headers: {} }, res);
    if (!out || out.success === false) throw new Error(String(out?.error || 'PhantomBuster sem resposta (' + st + ')'));
    f.mensagem = msg; f.linkedin_enviado_em = new Date().toISOString(); await kv(K.fila, fila); return { ok: true, container: out.containerId || null };
  }
  async function historico({ ids = [], deal_id = null } = {}) {
    ids = ids.map(String).slice(0, 5); let PI = {}; try { PI = await propsIA(); } catch (_) {}
    const props = ['firstname', 'lastname', 'email', 'phone', 'mobilephone', ...[PI.resumo, PI.fluxo, 'atendido_pela_ia'].filter(Boolean)];
    const contatos = []; if (ids.length) { try { const r = await hs('/crm/v3/objects/contacts/batch/read', 'POST', { properties: props, inputs: ids.map(id => ({ id })) });
      (r.results || []).forEach(x => { const p = x.properties || {}; contatos.push({ id: x.id, nome: [p.firstname, p.lastname].filter(Boolean).join(' ') || p.email || x.id, telefone: p.mobilephone || p.phone || '', email: p.email || '', resumo: PI.resumo ? p[PI.resumo] || '' : '', atendido: /^true$/i.test(String(p.atendido_pela_ia || '')), fluxo: PI.fluxo ? p[PI.fluxo] || '' : '' }); }); } catch (_) {} }
    const txt = h => String(h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();
    const itens = [];
    // v3.497: o analista confirmou que a conversa está no HubSpot — lê também e-mails, chamadas, tarefas, reuniões, a caixa de
    // Conversas (WhatsApp integrado ao HubSpot) e qualquer campo do contato com "conversa/resumo/sdr/iara/whatsapp" no nome
    try { const L = (await hs('/crm/v3/properties/contacts')).results || []; const extra = L.filter(p => /convers|resumo|sdr|iara|whats|transcri|historic/i.test(p.name + ' ' + p.label) && !['hs_whatsapp_phone_number'].includes(p.name)).slice(0, 25);
      if (extra.length && ids.length) { const r = await hs('/crm/v3/objects/contacts/batch/read', 'POST', { properties: extra.map(p => p.name), inputs: ids.map(id => ({ id })) });
        (r.results || []).forEach(x => extra.forEach(p => { const v = String(x.properties?.[p.name] || '').trim(); if (v.length > 15 && p.name !== PI.resumo) itens.push({ tipo: 'campo', origem: p.label || p.name, quando: x.properties?.lastmodifieddate || null, texto: txt(v).substring(0, 4000) }); })); } } catch (_) {}
    for (const id of ids) { try { const th = await hs('/conversations/v3/conversations/threads?associatedContactId=' + id + '&limit=10'); for (const t of (th.results || []).slice(0, 5)) {
        const ms = await hs('/conversations/v3/conversations/threads/' + t.id + '/messages?limit=50'); const L = (ms.results || []).filter(m => m.type === 'MESSAGE' && m.text);
        if (L.length) itens.push({ tipo: 'conversa', origem: 'Caixa de conversas do HubSpot' + (L[0].channelId ? '' : ''), quando: t.latestMessageTimestamp || L[0].createdAt, texto: L.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).map(m => (m.direction === 'INCOMING' ? '👤 ' : '🤖 ') + txt(m.text)).join('\n').substring(0, 6000) }); } } catch (e) { if (!itens.some(i => i.tipo === 'aviso_conv')) itens.push({ tipo: 'aviso_conv', quando: '', texto: 'Caixa de conversas do HubSpot não lida: ' + e.message + (/403/.test(e.message) ? ' — o token do HubSpot precisa do escopo "conversations.read"' : '') }); } }
    for (const [obj, campos] of [['notes', ['hs_note_body', 'hs_timestamp']], ['communications', ['hs_communication_body', 'hs_communication_channel_type', 'hs_timestamp']], ['emails', ['hs_email_subject', 'hs_email_text', 'hs_email_direction', 'hs_timestamp']], ['calls', ['hs_call_title', 'hs_call_body', 'hs_timestamp']], ['tasks', ['hs_task_subject', 'hs_task_body', 'hs_timestamp']], ['meetings', ['hs_meeting_title', 'hs_meeting_body', 'hs_timestamp']]]) {
      const assoc = new Set(); const objs = [...ids.map(id => ['contacts', id]), ...(deal_id ? [['deals', deal_id]] : [])];
      for (const [o, id] of objs) { try { const r = await hs(`/crm/v4/objects/${o}/${id}/associations/${obj}`); (r.results || []).slice(0, 40).forEach(x => assoc.add(String(x.toObjectId))); } catch (_) {} }
      if (!assoc.size) continue;
      try { const r = await hs(`/crm/v3/objects/${obj}/batch/read`, 'POST', { properties: campos, inputs: [...assoc].slice(0, 60).map(id => ({ id })) });
        (r.results || []).forEach(x => { const p = x.properties || {};
          const corpo = txt(obj === 'notes' ? p.hs_note_body : obj === 'communications' ? p.hs_communication_body : obj === 'emails' ? [p.hs_email_subject, p.hs_email_text].filter(Boolean).join('\n') : obj === 'calls' ? [p.hs_call_title, p.hs_call_body].filter(Boolean).join('\n') : obj === 'tasks' ? [p.hs_task_subject, p.hs_task_body].filter(Boolean).join('\n') : [p.hs_meeting_title, p.hs_meeting_body].filter(Boolean).join('\n')); if (!corpo) return;
          itens.push({ tipo: obj === 'notes' ? (/retorno da iara/i.test(corpo) ? 'iara' : 'nota') : obj === 'communications' ? String(p.hs_communication_channel_type || 'mensagem').toLowerCase() : { emails: 'email', calls: 'chamada', tasks: 'tarefa', meetings: 'reuniao' }[obj], quando: p.hs_timestamp || x.createdAt, texto: corpo.substring(0, 3000) }); }); } catch (_) {}
    }
    itens.sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
    return { contatos, ids_lidos: ids, itens: itens.slice(0, 30), aviso: !contatos.some(k => k.resumo) && !itens.length ? 'O HubSpot não tem resumo nem registro de conversa para este card. A conversa da IARA só aparece aqui se o sistema dela gravar no HubSpot (campo "Resumo SDR Atlantyx" ou como nota/comunicação no contato).' : null };
  }
  // ══ v3.531: QUALIFICAÇÃO (nível, briefing, toques, temperatura) + FRIO QUALIFICADO (liberação diária) + QUALIFICADOS PARADOS
  // Tudo opera sobre chaves vendas:floresta:* (sem tabela nova) e só age com cfg.fq_ativo ligado — a IARA atual não muda.
  const _hoje = () => hojeSP();
  async function _mapa(k, id, valor) { const M = (await kv(k)) || {}; if (valor === null) delete M[id]; else M[id] = valor; await kv(k, M); await kv(K.cache, null); return M; }
  async function nivelSalvar({ card_id, funcionarios, faturamento_mi, nivel, confirmado, fonte } = {}, usuario) {
    if (!card_id) throw new Error('card_id obrigatório');
    const ant = ((await kv(K.nivel)) || {})[card_id] || {};
    const manual = [0, 1, 2, 3].includes(Number(nivel)) && nivel !== '' && nivel != null;
    const f = funcionarios !== undefined && funcionarios !== '' ? funcionarios : ant.funcionarios, m = faturamento_mi !== undefined && faturamento_mi !== '' ? faturamento_mi : ant.faturamento_mi;
    const r = manual ? { nivel: Number(nivel), motivo: 'definido manualmente', conflito: false, confirmado: true } : calcularNivel({ funcionarios: f, faturamento_mi: m, confirmado: confirmado ?? ant.confirmado });
    if (r.nivel == null) throw new Error('Informe funcionários ou faturamento (R$ mi), ou escolha o nível');
    const reg = { ...r, funcionarios: f ?? null, faturamento_mi: m ?? null, fonte: fonte || (manual ? 'manual' : 'calculado'), em: new Date().toISOString(), por: usuario || null };
    await _mapa(K.nivel, card_id, reg); return { ok: true, ...reg };
  }
  // o lead disse o porte na conversa (campo "Porte informado" do Resumo SDR): recalcula com dado CONFIRMADO
  async function recalcularPorte(card_id, texto, usuario) {
    const p = lerPorteInformado(texto); if (p.funcionarios == null && p.faturamento_mi == null) return null;
    return nivelSalvar({ card_id, ...p, confirmado: true, fonte: 'conversa' }, usuario || 'IARA (retorno automático)');
  }
  async function briefingSalvar({ card_id, gancho, fonte, setor_linha } = {}, usuario) {
    if (!card_id) throw new Error('card_id obrigatório');
    const b = { gancho: String(gancho || '').trim().slice(0, 500), fonte: String(fonte || '').trim().slice(0, 400), setor_linha: String(setor_linha || '').trim().slice(0, 300), em: new Date().toISOString(), por: usuario || null };
    if (b.fonte && !/^https?:\/\//i.test(b.fonte)) throw new Error('A fonte do gancho precisa ser um link (http/https) verificável');
    await _mapa(K.brief, card_id, b); const F = await carregar({}); const c = F.cards.find(x => x.id === card_id);
    return { ok: true, briefing: b, bloqueio: c ? c.bloqueio_fq || null : null, etapa: c?.etapa || null };
  }
  async function exclusaoSalvar({ card_id, remover, motivo, pausa_ate } = {}, usuario) {
    const E = (await kv(K.excl)) || { cards: {}, pausa_ate: null }; E.cards = E.cards || {};
    if (pausa_ate !== undefined) E.pausa_ate = /^\d{4}-\d{2}-\d{2}$/.test(pausa_ate || '') ? pausa_ate : null;
    if (card_id) { if (remover) delete E.cards[card_id]; else E.cards[card_id] = { em: new Date().toISOString(), motivo: String(motivo || 'retirado manualmente').slice(0, 120), por: usuario || null }; }
    if (card_id && !remover) { const FQ = (await kv(K.fq)) || {}; if (FQ.forcados?.[card_id]) { delete FQ.forcados[card_id]; await kv(K.fq, FQ); } }
    await kv(K.excl, E); await kv(K.cache, null); return { ok: true, pausa_ate: E.pausa_ate };
  }
  async function registrarToque({ card_id, canal, resultado, nivel }) {
    const T = (await kv(K.toq)) || {}; const L = T[card_id] = T[card_id] || []; L.push({ em: new Date().toISOString(), canal: canal || 'whatsapp', resultado: resultado || null, nivel: nivel || null, n: L.length + 1 });
    if (L.length > 12) L.splice(0, L.length - 12); await kv(K.toq, T); return L.length;
  }
  async function registrarTemp(card_id, dados) { // dados: { temperatura, canal, dor, decisor, prazo, interesse, objecao, retorno_em, porte_informado, motivo }
    const TP = (await kv(K.temp)) || {}; const ant = TP[card_id] || { historico: [] }; const novo = { ...ant, ...dados, em: new Date().toISOString() };
    if (dados.temperatura && dados.temperatura !== ant.temperatura) novo.historico = [...(ant.historico || []), { temperatura: dados.temperatura, em: novo.em, motivo: dados.motivo || '' }].slice(-10);
    TP[card_id] = novo; await kv(K.temp, TP); return novo;
  }
  async function qualificacaoLer({ card_id } = {}) {
    const F = await carregar({}); const c = F.cards.find(x => x.id === card_id); if (!c) throw new Error('Card não encontrado — atualize a tela');
    return { card_id, nivel: c.nivel ?? null, nivel_info: c.nivel_info || null, briefing: c.briefing || null, toques: c.toques || [], max_toques: MAX_TOQUES[c.nivel] || null, temp: c.temp || null, bloqueio_fq: c.bloqueio_fq || null, etapa: c.etapa, resumo_sdr: c.resumo_sdr || '', ativo: !!(await cfg()).fq_ativo };
  }
  // v3.532: ARRASTAR um lead FRIO para a etapa Frio qualificado = efetuar a qualificação: nível (porte pelo Apollo do domínio do e-mail, sem crédito,
  // ou o que já está salvo), linha de setor do N3 (do setor do HubSpot) e entrada na fila. O que não dá para obter sozinho fica como pendência no card.
  async function qualificar({ card_id, _F, _rapido }, usuario) {   // v3.573: no lote (_F + _rapido) não relê o HubSpot por card — antes cada card fazia 2 leituras completas e o lote estourava o tempo
    const F = _F || await carregar({}); const c = F.cards.find(x => x.id === card_id); if (!c) throw new Error('Card não encontrado — atualize a tela');
    if (c.tipo !== 'contato' || !['frio', 'abordado', 'engajado', 'frio_qualificado'].includes(c.etapa_real && c.etapa === 'frio_qualificado' ? c.etapa_real : c.etapa)) throw new Error('Entram no Frio qualificado os contatos em Contato frio, Abordado ou Lead engajado (este está em "' + ((ETAPAS.find(e => e.id === c.etapa) || {}).nome || c.etapa) + '"' + (c.tipo !== 'contato' ? ', que já é um negócio' : '') + ')');
    const feito = []; let n = ((await kv(K.nivel)) || {})[card_id];
    // v3.574: por que o nível não saía — a busca por domínio trazia 1 pessoa e o filtro de cargo do Apollo a descartava (lista vazia → sem porte), e qualquer erro era engolido em silêncio.
    // Agora: 10 pessoas da empresa, SEM filtro de cargo, e o motivo aparece no resultado.
    let porque = null;
    if (!n) {
      const em = String(c.email || '').trim().toLowerCase();
      if (!apolloBuscar) porque = 'Apollo não está ligado';
      else if (!em || !em.includes('@')) porque = 'o contato não tem e-mail no HubSpot (sem domínio para consultar a empresa)';
      else if (/@(gmail|hotmail|outlook|yahoo|icloud|live|bol|uol|msn|terra|ig)\./i.test(em)) porque = 'e-mail pessoal (' + em.split('@')[1] + '): não dá para achar a empresa pelo domínio';
      else { const dom = em.split('@')[1];
        try { const d = await apolloBuscar({ q_organization_domains_list: [dom], per_page: 10, page: 1, sem_filtro_icp: true });
          const pes = d.people || [], o = pes.map(x => x.organization).find(x => x?.estimated_num_employees); const f = o?.estimated_num_employees;
          if (f) { n = await nivelSalvar({ card_id, funcionarios: f, fonte: 'apollo (domínio ' + dom + ')' }, usuario); feito.push('porte ' + f + ' funcionários (Apollo)'); }
          else porque = pes.length ? 'o Apollo achou ' + dom + ' mas sem número de funcionários' : 'o Apollo não tem pessoas cadastradas no domínio ' + dom;
        } catch (e) { porque = 'erro no Apollo: ' + String(e.message || e).substring(0, 120); } } }
    try { await _mapa('vendas:floresta:nivel_motivo', card_id, n || !porque ? null : { motivo: porque, em: new Date().toISOString() }); } catch (_) {}
    if (n) feito.push('nível ' + (n.nivel || 'fora do perfil')); else feito.push('nível NÃO calculado' + (porque ? ' — ' + porque : '') + ': informe funcionários ou faturamento na aba Qualificação');
    const b = (await kv(K.brief)) || {}; if (!b[card_id]?.setor_linha && c.setor) { await _mapa(K.brief, card_id, { ...(b[card_id] || {}), setor_linha: 'Setor: ' + c.setor, em: new Date().toISOString(), por: usuario || null }); feito.push('linha de setor'); }
    const FQ = (await kv(K.fq)) || {}; FQ.forcados = { ...(FQ.forcados || {}), [card_id]: { em: new Date().toISOString(), por: usuario || null } }; await kv(K.fq, FQ);
    const E = (await kv(K.excl)) || { cards: {} }; if (E.cards?.[card_id]) { delete E.cards[card_id]; await kv(K.excl, E); } await kv(K.cache, null);
    if (_rapido) return 'qualificado: ' + feito.join(' · ') + ' — na fila (as pendências aparecem no card)';
    const F2 = await carregar({ forcar: true }); const c2 = F2.cards.find(x => x.id === card_id); const pend = c2?.pendencias_fq || [];
    return 'qualificado: ' + feito.join(' · ') + (pend.length ? ' — pendências: ' + pend.join('; ') : ' — pronto para a liberação diária');
  }
  // liberação diária (dias úteis, antes da janela): do Frio qualificado para a IARA — N1 → N2 → N3, depois o mais antigo; limite por dia na configuração.
  // "Liberar" = marcar Fluxo de atendimento = IA no HubSpot (o mesmo mecanismo que já inicia a IARA hoje).
  // v3.670: limite EFETIVO de hoje por funil e canal (base × resultado × capacidade do vendedor). emailBase = limite diário de e-mail do Time de Vendas
  const funilDe = c => (ehWX(c) ? 'wx' : 'padrao');
  async function limitesHoje({ ligacoes = [], emails = [], emailBase = 20, cards = null } = {}) { const C = await cfg(), cs = cards || (await carregar({})).cards || [];
    return LM.efetivos({ limites_funil: C.limites_funil, _legado: { whatsapp: C.liberacao_limite_dia.whatsapp, voz: C.voz_auto_dia, email: emailBase } }, LM.medir({ cards: cs, ligacoes, emails, funilDe })); }
  async function resultado({ ligacoes = [], emails = [] } = {}) { const cs = (await carregar({})).cards || []; return LM.resultadoMaquina({ cards: cs, ligacoes, emails, funilDe, etapas: ETAPAS }); } // v3.695
  async function liberarDia({ simular = false, forcar = false } = {}, usuario) {
    const C = await cfg();   // v3.534: a liberação roda TODO dia útil de manhã, com a chave ligada ou não (5 por dia; limite 0 = não libera) — os MAIS QUENTES primeiro
    const FQ = (await kv(K.fq)) || {}, E = (await kv(K.excl)) || {}, hoje = _hoje();
    // v3.698: a rotina tenta até 3 vezes por dia útil (8h30, 11h30 e 15h30), sempre DENTRO do limite do dia — cada tentativa libera só o que ainda falta
    const LD = FQ.lib_dia?.data === hoje ? FQ.lib_dia : (FQ.ultima_liberacao === hoje ? { data: hoje, tentativas: TENTATIVAS_DIA, n: 0, nF: { padrao: 0, wx: 0 } } : { data: hoje, tentativas: 0, n: 0, nF: { padrao: 0, wx: 0 } });
    if (!simular && !forcar && LD.tentativas >= TENTATIVAS_DIA) return { ativo: true, ja_rodou: true, tentativas: LD.tentativas, liberados_hoje: LD.n, liberados: [] };
    if (!simular && !forcar && !C.limites_funil && (LD.n || 0) >= Math.min(100, Math.max(0, C.liberacao_limite_dia.whatsapp)) && LD.n > 0) return { ativo: true, ja_rodou: true, limite_atingido: true, tentativas: LD.tentativas, liberados_hoje: LD.n, liberados: [] };
    if (E.pausa_ate && E.pausa_ate >= hoje) return { ativo: true, pausa_geral: E.pausa_ate, liberados: [] };
    const dow = new Date(hoje + 'T12:00:00Z').getUTCDay(); if (!forcar && !simular && (dow === 0 || dow === 6)) return { ativo: true, fim_de_semana: true, liberados: [] };
    const F = await carregar({ forcar: !simular }); const opt = await _optout(); const capDia = Math.min(100, Math.max(0, C.liberacao_limite_dia.whatsapp)), cap = forcar ? capDia : Math.min(Math.max(0, capDia - (LD.n || 0)), cotaDaTentativa(capDia, (LD.tentativas || 0) + 1, TENTATIVAS_DIA, LD.n || 0));   // v3.751: cada liberação solta só a sua parte do limite do dia (envios espalhados)
    // v3.747: só entra na liberação quem está há 6 horas ou mais no Frio qualificado (a liberação manual, com forcar, não espera)
    const fila = F.cards.filter(c => c.etapa === 'frio_qualificado' && !c.manual && (forcar || prontoParaWhats({ ...c, pendencias_fq: [] }))).sort((a, b) => ((b.temperatura || 0) - (a.temperatura || 0)) || ((a.nivel || 9) - (b.nivel || 9)) || (Date.parse(a.desde) - Date.parse(b.desde)));
    const lib = [], bloq = [];
    const filaOrd = C.limites_funil ? fila : ordenarComReserva(fila.filter(c => !pendenciasDuras(c).length && (normTelefone ? normTelefone(c.telefone) : c.telefone)), funilDe, cap).concat(fila.filter(c => pendenciasDuras(c).length || !(normTelefone ? normTelefone(c.telefone) : c.telefone)));   // v3.765: sem grade, cada funil com lead pronto tem a sua parte do dia
    const LH = C.limites_funil ? await limitesHoje({ cards: F.cards }) : null, capF = LH ? (forcar ? { padrao: LH.funis.padrao.whatsapp.efetivo, wx: LH.funis.wx.whatsapp.efetivo } : { padrao: Math.max(0, LH.funis.padrao.whatsapp.efetivo - (LD.nF?.padrao || 0)), wx: Math.max(0, LH.funis.wx.whatsapp.efetivo - (LD.nF?.wx || 0)) }) : null, nF = { padrao: 0, wx: 0 };   // v3.670: com a grade ligada, cada funil tem o seu limite do dia
    for (const c of filaOrd) { if (capF ? (nF.padrao >= capF.padrao && nF.wx >= capF.wx) : lib.length >= cap) break;
      if (capF) { const f = funilDe(c); if (nF[f] >= capF[f]) continue; }
      const tel = normTelefone ? normTelefone(c.telefone) : String(c.telefone || '').replace(/\D/g, '');
      if (pendenciasDuras(c).length) { bloq.push({ card_id: c.id, nome: c.nome, motivo: 'pendências: ' + pendenciasDuras(c).join('; ') }); continue; }   // v3.747: pendência de briefing ("falta …") não segura mais o WhatsApp
      const d = decidirContato({ nivel: c.nivel, telefone: tel, toques: c.toques || [], excluido: !!E.cards?.[c.id] || opt.has(tel), pausa_ate: E.pausa_ate, ignorarJanela: true });
      if (d.pode) { lib.push(c); nF[funilDe(c)]++; } else bloq.push({ card_id: c.id, nome: c.nome, motivo: d.motivo }); }
    const res = lib.map(c => ({ card_id: c.id, nome: c.nome, nivel: c.nivel, temperatura: c.temperatura ?? null }));
    if (simular) return { ativo: true, simulado: true, liberados: res, bloqueados: bloq, na_fila: fila.length, limite: capF ? capF.padrao + capF.wx : cap, limite_por_funil: capF };
    const ok = []; if (lib.length) { const r = await iaraFluxo({ card_ids: lib.map(c => c.id), contatos: lib.map(c => ({ card_id: c.id, contato_id: c.contato_id, nome: c.nome })) });
      for (const x of r.resultados || []) { const c = lib.find(k => k.id === x.card_id); if (x.ok && c) { await registrarToque({ card_id: c.id, canal: 'whatsapp', resultado: 'liberado', nivel: c.nivel }); ok.push({ card_id: c.id, nome: c.nome, nivel: c.nivel }); } else bloq.push({ card_id: x.card_id, nome: x.nome, motivo: x.motivo || 'não marcado' }); } }
    const F2 = (await kv(K.fq)) || {}; F2.ultima_liberacao = hoje; const okF = { padrao: 0, wx: 0 }; ok.forEach(o => { const c = lib.find(k => k.id === o.card_id); if (c) okF[funilDe(c)]++; });
    F2.lib_dia = { data: hoje, tentativas: (LD.tentativas || 0) + (forcar ? 0 : 1), n: (LD.n || 0) + ok.length, nF: { padrao: (LD.nF?.padrao || 0) + okF.padrao, wx: (LD.nF?.wx || 0) + okF.wx } };
    F2.historico = [{ data: hoje, n: ok.length, por: usuario || 'rotina', ...(forcar ? {} : { tentativa: F2.lib_dia.tentativas }) }, ...(F2.historico || [])].slice(0, 60); await kv(K.fq, F2); await kv(K.cache, null);
    try { const mot = {}; bloq.forEach(b => { const m = String(b.motivo || '').split(':')[0]; mot[m] = (mot[m] || 0) + 1; }); const porq = !fila.length ? 'ninguém pronto no Frio qualificado (sem telefone, sem nível ou ainda dentro das ' + ESTEIRA.fq_horas_whats + ' h de espera)' : Object.entries(mot).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m, n]) => n + ' ' + m).join('; ');
      const LG = (await kv(K.movlog)) || []; LG.unshift({ em: new Date().toISOString(), por: usuario || 'rotina', card_id: '(liberação)', nome: 'Liberação do WhatsApp: ' + ok.length + ' lead(s) liberado(s) para a IARA' + (ok.length ? '' : ' — ' + (porq || 'limite do dia já usado')), de: 'frio_qualificado', para: 'iara', ok: true, texto: 'liberação diária do WhatsApp (tentativa ' + F2.lib_dia.tentativas + ' de ' + TENTATIVAS_DIA + '; limite desta rodada ' + (capF ? capF.padrao + capF.wx : cap) + '; ' + fila.length + ' pronto(s) na fila)' }); await kv(K.movlog, LG.slice(0, 150)); } catch (_) {}
    return { ativo: true, tentativa: F2.lib_dia.tentativas, tentativas_dia: TENTATIVAS_DIA, liberados_hoje: F2.lib_dia.n, liberados: ok, bloqueados: bloq, na_fila: fila.length, limite: capF ? capF.padrao + capF.wx : cap, limite_por_funil: capF };
  }
  // qualificado parado há mais de N dias úteis: ALERTA sempre; só MOVE se parado_mover_ativo e com limite diário por nível (nulo = não move).
  // Move 1 vez por ciclo (N1 → Ademir/A · N2 e N3 → IARA voz/B); na 2ª vez vai para o Remarketing.
  async function moverParados({ simular = false } = {}, usuario) {
    const C = await cfg(); const F = await carregar({ forcar: false }); const hoje = _hoje();
    const par = F.cards.filter(c => c.etapa === 'qualificado' && _diasUteis(c.desde) > C.parado_alerta_dias).sort((a, b) => (a.nivel || 9) - (b.nivel || 9) || Date.parse(a.desde) - Date.parse(b.desde));
    const alertados = par.map(c => ({ card_id: c.id, nome: c.nome, empresa: c.empresa, nivel: c.nivel ?? null, dias_uteis: _diasUteis(c.desde) }));
    if (simular || !C.parado_mover_ativo) return { alertados, movidos: [], mover_ativo: C.parado_mover_ativo, simulado: !!simular };
    const FQ = (await kv(K.fq)) || {}; const ciclos = FQ.ciclos || {}; const pd = FQ.parados_dia?.data === hoje ? FQ.parados_dia : { data: hoje, n: { 1: 0, 2: 0, 3: 0 } };
    const movidos = [], adiados = [];
    for (const c of par) { if (![1, 2, 3].includes(c.nivel) || _diasUteis(c.desde) <= C.parado_mover_dias) continue;
      const lim = C.parado_limite_dia[c.nivel]; if (!(lim > 0)) continue; if ((pd.n[c.nivel] || 0) >= lim) { adiados.push(c.id); continue; }
      try { const ciclo = ciclos[c.id] || 0;
        if (ciclo >= 1) await mover({ card_id: c.id, para: 'remarketing' }, usuario || 'rotina de parados');
        else { await ligacao({ card_ids: [c.id], acao: 'entrar', caminho: c.nivel === 1 ? 'A' : 'B' }, usuario || 'rotina de parados'); const L = (await kv(K.lig)) || {}; if (L[c.id]) { L[c.id].origem = 'parado'; await kv(K.lig, L); } }
        ciclos[c.id] = ciclo + 1; pd.n[c.nivel] = (pd.n[c.nivel] || 0) + 1; movidos.push({ card_id: c.id, nome: c.nome, nivel: c.nivel, para: ciclo >= 1 ? 'remarketing' : 'ligacao ' + (c.nivel === 1 ? 'A (Ademir)' : 'B (IARA voz)') });
      } catch (e) { adiados.push(c.id + ': ' + e.message); } }
    await kv(K.fq, { ...((await kv(K.fq)) || {}), ciclos, parados_dia: pd }); await kv(K.cache, null);
    return { alertados, movidos, adiados, mover_ativo: true };
  }

  // v3.558: quem NÃO tem telefone mas TEM e-mail vai para a Abordagem por e-mail (só etapas antes da reunião; sem HubSpot, só marcação da Floresta)
  async function semTelefoneParaEmail({ simular = true, etapas } = {}, usuario) {
    const F = await carregar({}); const todas = ['frio', 'frio_qualificado', 'iara', 'ligacao', 'abordado', 'engajado', 'qualificado'], ok = Array.isArray(etapas) && etapas.length ? todas.filter(x => etapas.includes(x)) : todas;   // etapas: limita a uma coluna
    const sel = F.cards.filter(c => ok.includes(c.etapa) && !String(c.telefone || '').replace(/\D/g, '') && /@/.test(c.email || ''));
    const por = {}; sel.forEach(c => { por[c.etapa] = (por[c.etapa] || 0) + 1; });
    if (simular) return { simulado: true, total: sel.length, por_etapa: por, exemplos: sel.slice(0, 8).map(c => c.nome) };
    const EM = (await kv(K.eml)) || {}, MAN = (await kv(K.man)) || {}, L = (await kv(K.lig)) || {}, RM = (await kv(K.rmk)) || {}, em = new Date().toISOString();
    for (const c of sel) { EM[c.id] = { em, por: usuario || null, etapa_anterior: c.etapa_sem_manual || c.etapa_real || c.etapa, lote: true }; delete MAN[c.id]; delete RM[c.id]; if (c.etapa === 'ligacao' && L[c.id]) L[c.id] = { ...L[c.id], status: 'concluido', saiu_em: em, saiu_para: 'abordagem_email' }; }
    await kv(K.eml, EM); await kv(K.man, MAN); await kv(K.lig, L); await kv(K.rmk, RM); await kv(K.cache, null);
    if (sel.length) try { const LG = (await kv(K.movlog)) || []; LG.unshift({ em, por: usuario || null, card_id: '(lote)', nome: sel.length + ' cards sem telefone', de: Object.keys(por).join('/'), para: 'abordagem_email', ok: true, texto: 'movidos em lote para Abordagem por e-mail' }); await kv(K.movlog, LG.slice(0, 150)); } catch (_) {}
    return { total: sel.length, por_etapa: por };
  }
  // v3.746: ESTEIRA — quem não avança em Contato frio, Frio qualificado, IARA (sem telefone) ou Abordagem telefônica vai sozinho para a Abordagem por e-mail.
  // Só marcação da Floresta (como o lote "sem telefone → e-mail"): nada é enviado; o e-mail continua saindo por clique. Roda com a Automação ligada.
  async function esteira({ simular = false, emails = null } = {}, usuario) {
    const C = await cfg(); if (!C.fq_ativo && !simular) return { desligada: true, movidos: 0 };
    const F = await carregar({ forcar: !simular }), EX = (await kv(K.excl)) || {}, ENR = (await kv(K.enr)) || {}, P = planoEsteira(F.cards, _diasUteis, EX.cards || {}, ENR.pedidos || {});   // v3.769: sem telefone só vai para o e-mail depois que o Apollo tentou
    const lista = P.mover.map(x => ({ card_id: x.c.id, nome: x.c.nome, empresa: x.c.empresa || '', de: x.c.etapa, motivo: x.motivo }));
    // fim da linha: e-mail enviado sem resposta há 15 dias úteis → Remarketing (emails = situação dos e-mails por card, vinda do Time de Vendas)
    const rmk = emails ? F.cards.map(c => ({ c, d: paraRemarketing(c, emails[c.id], _diasUteis(emails[c.id]?.enviado_em)) })).filter(x => x.d) : [];
    // v3.765: quem estava no e-mail por falta de telefone e ganhou telefone volta para a fila do WhatsApp (uma vez só); quem esgotou as ligações e não tem e-mail é congelado
    const EM0 = (await kv(K.eml)) || {}, VT = (await kv(K.volta)) || {}, voltam = F.cards.filter(c => voltaComTelefone(c, EM0[c.id], emails ? emails[c.id] : null, !!VT[c.id])), voltamLig = F.cards.filter(c => voltaParaLigacao(c, EM0[c.id], emails ? emails[c.id] : null, !!VT['lig:' + c.id]));   // v3.768
    if (simular || (!P.mover.length && !rmk.length && !voltam.length && !voltamLig.length && !P.congelar.length)) return { simulado: !!simular, movidos: 0, total: P.mover.length, por_etapa: P.por_etapa, sem_email: P.sem_email.length, exemplos: lista.slice(0, 12), remarketing: rmk.length, remarketing_exemplos: rmk.slice(0, 5).map(x => x.c.nome), voltam_whatsapp: voltam.length, voltam_ligacao: voltamLig.length, congelar: P.congelar.length };
    const EM = (await kv(K.eml)) || {}, MAN = (await kv(K.man)) || {}, L = (await kv(K.lig)) || {}, RM = (await kv(K.rmk)) || {}, em = new Date().toISOString();
    for (const { c, motivo } of P.mover) { EM[c.id] = { em, por: usuario || 'esteira', etapa_anterior: c.etapa_sem_manual || c.etapa_real || c.etapa, lote: true, esteira: true, motivo: String(motivo).slice(0, 200) }; delete MAN[c.id]; delete RM[c.id];
      if (c.etapa === 'ligacao') L[c.id] = { ...(L[c.id] || {}), status: 'concluido', saiu_em: em, saiu_para: 'abordagem_email' }; }
    for (const { c, d } of rmk) { RM[c.id] = { em, por: usuario || 'esteira', etapa_anterior: 'abordagem_email', esteira: true, motivo: d.motivo }; delete EM[c.id]; delete MAN[c.id]; }
    if (voltamLig.length) { for (const c of voltamLig) { delete EM[c.id]; VT['lig:' + c.id] = em; L[c.id] = { ...(L[c.id] || {}), status: 'ativo', em, por: 'esteira', origem: 'volta', de: 'iara', tentativas: (L[c.id] && Array.isArray(L[c.id].tentativas)) ? L[c.id].tentativas : [] }; delete L[c.id].saiu_em; delete L[c.id].saiu_para; } await kv(K.volta, VT); }
    if (voltam.length) { const FQv = (await kv(K.fq)) || {}; for (const c of voltam) { delete EM[c.id]; VT[c.id] = em; if (FQv.entradas) delete FQv.entradas[c.id]; } await kv(K.fq, FQv); await kv(K.volta, VT); }
    if (P.congelar.length) { const CG = (await kv(K.cong)) || {}, ate = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10); for (const { c, motivo } of P.congelar) { CG[c.id] = { ate, em, por: usuario || 'esteira', motivo: String(motivo).slice(0, 200), esteira: true }; L[c.id] = { ...(L[c.id] || {}), status: 'concluido', saiu_em: em, saiu_para: 'congelado' }; } await kv(K.cong, CG); }
    await kv(K.eml, EM); await kv(K.man, MAN); await kv(K.lig, L); await kv(K.rmk, RM); await kv(K.cache, null);
    try { const LG = (await kv(K.movlog)) || []; const nomes = { frio: 'Contato frio', frio_qualificado: 'Frio qualificado', iara: 'IARA', ligacao: 'Abordagem telefônica' };
      for (const [de, n] of Object.entries(P.por_etapa)) LG.unshift({ em, por: usuario || 'esteira', card_id: '(esteira)', nome: n + ' lead(s) parados em ' + (nomes[de] || de), de, para: 'abordagem_email', ok: true, texto: 'esteira automática: foram para a Abordagem por e-mail porque a etapa anterior não avançou' });
      if (voltamLig.length) LG.unshift({ em, por: usuario || 'esteira', card_id: '(esteira)', nome: voltamLig.length + ' lead(s) que saíram da ligação sem receber todas as ligações', de: 'abordagem_email', para: 'ligacao', ok: true, texto: 'esteira automática: voltaram para a Abordagem telefônica (tinham saído só por prazo, sem esgotar as ligações)' });
      if (voltam.length) LG.unshift({ em, por: usuario || 'esteira', card_id: '(esteira)', nome: voltam.length + ' lead(s) que ganharam telefone', de: 'abordagem_email', para: 'frio_qualificado', ok: true, texto: 'esteira automática: saíram da Abordagem por e-mail e voltaram para a fila do WhatsApp porque agora têm telefone' });
      if (P.congelar.length) LG.unshift({ em, por: usuario || 'esteira', card_id: '(esteira)', nome: P.congelar.length + ' lead(s) com ligações esgotadas e sem e-mail', de: 'ligacao', para: 'congelado', ok: true, texto: 'esteira automática: congelados por 90 dias' });
      if (rmk.length) LG.unshift({ em, por: usuario || 'esteira', card_id: '(esteira)', nome: rmk.length + ' lead(s) com e-mail enviado e sem resposta', de: 'abordagem_email', para: 'remarketing', ok: true, texto: 'esteira automática: 15 dias úteis sem resposta ao e-mail → Remarketing' });
      await kv(K.movlog, LG.slice(0, 150)); } catch (_) {}
    return { movidos: P.mover.length, por_etapa: P.por_etapa, sem_email: P.sem_email.length, exemplos: lista.slice(0, 12), remarketing: rmk.length, voltam_whatsapp: voltam.length, voltam_ligacao: voltamLig.length, congelados: P.congelar.length };
  }
  // v3.765: BUSCA AUTOMÁTICA DE TELEFONE (Apollo) — todo dia útil a rotina pede o celular dos leads sem telefone (os mais quentes primeiro, alternando os funis),
  // até o limite do dia da Configuração (0 = desligado). Cada lead é pedido uma vez só. O número chega depois, pelo Apollo, direto no HubSpot.
  async function enriquecerAuto({ simular = false, porRodada = 8 } = {}) {
    const C = await cfg(), hoje = _hoje(), lim = Math.max(0, Number(C.enriq_auto_dia) || 0); if (!lim) return { desligado: true, pedidos: 0 };
    if (!C.fq_ativo && !simular) return { desligado: true, motivo: 'Automação desligada', pedidos: 0 };
    const E = (await kv(K.enr)) || {}, ped = E.pedidos || {}, jaHoje = E.dia?.data === hoje ? (E.dia.n || 0) : 0; if (jaHoje >= lim && !simular) return { limite_atingido: true, pedidos: 0, hoje: jaHoje, limite: lim };
    const F = await carregar({}), EX = (await kv(K.excl)) || {}, ordEt = c => ({ frio_qualificado: 0, abordagem_email: 1, frio: 2 }[c.etapa] ?? 3);
    const cand = F.cards.filter(c => ['frio', 'frio_qualificado', 'abordagem_email'].includes(c.etapa) && c.tipo === 'contato' && !temTelefone(c) && !ped[c.id] && !EX.cards?.[c.id] && c.nivel !== 0 && !c.manual).sort((a, b) => (ordEt(a) - ordEt(b)) || (b.temperatura || 0) - (a.temperatura || 0));   // v3.769: primeiro quem está no Frio qualificado (é lá que o lead é qualificado no Apollo), depois o estoque da Abordagem por e-mail
    const alvo = ordenarComReserva(cand, funilDe, Math.min(porRodada, lim - jaHoje), 0.5).slice(0, Math.max(0, Math.min(porRodada, lim - jaHoje)));
    if (simular) return { simulado: true, candidatos: cand.length, pediria: alvo.map(c => c.nome), hoje: jaHoje, limite: lim };
    if (!alvo.length) return { pedidos: 0, candidatos: 0, hoje: jaHoje, limite: lim };
    let r = null, erro = null; try { r = await enriquecer({ card_ids: alvo.map(c => c.id), celular: true }); } catch (e) { erro = String(e.message || e).slice(0, 160); }
    const n = r ? (r.celulares_pedidos || 0) : 0, em = new Date().toISOString(); if (r) for (const c of alvo) ped[c.id] = em;
    const chaves = Object.keys(ped); if (chaves.length > 3000) for (const k of chaves.sort((a, b) => String(ped[a]).localeCompare(String(ped[b]))).slice(0, chaves.length - 3000)) delete ped[k];
    await kv(K.enr, { pedidos: ped, dia: { data: hoje, n: jaHoje + (r ? alvo.length : 0), celulares: (E.dia?.data === hoje ? (E.dia.celulares || 0) : 0) + n }, ultimo: { em, tentados: alvo.length, celulares_pedidos: n, emails_novos: r?.emails_novos || 0, erro } });
    try { const LG = (await kv(K.movlog)) || []; LG.unshift({ em, por: 'rotina', card_id: '(apollo)', nome: 'Busca de telefone no Apollo: ' + alvo.length + ' lead(s) sem telefone, ' + n + ' celular(es) pedido(s)' + (erro ? ' — ERRO: ' + erro : ''), de: 'abordagem_email', para: 'frio_qualificado', ok: !erro, texto: erro || 'o número chega em alguns minutos no HubSpot; quem ganhar telefone volta sozinho para a fila do WhatsApp' }); await kv(K.movlog, LG.slice(0, 150)); } catch (_) {}
    return { pedidos: alvo.length, celulares_pedidos: n, emails_novos: r?.emails_novos || 0, erro, hoje: jaHoje + (r ? alvo.length : 0), limite: lim };
  }
  // v3.765: RAIO-X DAS ABORDAGENS DO DIA — meta, feito, prontos e o que segura cada funil e canal. voz: { ok, faltando, hoje: { padrao, wx } } vem de quem chama.
  async function diagnostico({ voz = {}, gravar = false } = {}) {
    const C = await cfg(), hoje = _hoje(), F = await carregar({}), EX = (await kv(K.excl)) || {}, FQ = (await kv(K.fq)) || {}, E = (await kv(K.enr)) || {}, opt = await _optout();
    const LD = FQ.lib_dia?.data === hoje ? FQ.lib_dia : { n: 0, nF: { padrao: 0, wx: 0 } }, LH = C.limites_funil ? await limitesHoje({ cards: F.cards }) : null, vh = voz.hoje || {};
    const D = diagnosticar({ cards: F.cards, cfg: C, limites: LH, excl: { ...(EX.cards || {}), pausa_ate: EX.pausa_ate || null }, optout: opt, funilDe, normTel: normTelefone, dia: hoje, voz,
      feito: { whatsapp: { total: LD.n || 0, padrao: LD.nF?.padrao || 0, wx: LD.nF?.wx || 0 }, voz: { total: (vh.padrao || 0) + (vh.wx || 0), padrao: vh.padrao || 0, wx: vh.wx || 0 } },
      enriquecimento: { limite: C.enriq_auto_dia, pedidos: E.dia?.data === hoje ? (E.dia.n || 0) : 0, celulares: E.dia?.data === hoje ? (E.dia.celulares || 0) : 0, erro: E.ultimo?.erro || null, ultimo_em: E.ultimo?.em || null } });
    D.meta_vendas_mes = C.meta_vendas_mes; D.texto = resumoTexto(D) + (voz.relatorio_texto ? '\n' + String(voz.relatorio_texto).slice(0, 2200) : '');
    if (gravar) { try { await kv(K.diag, { dia: hoje, gerado_em: D.gerado_em, texto: D.texto, total: D.total, causas: D.causas }); } catch (_) {} }
    return D;
  }
  // v3.747: Contato frio com telefone há 12 horas ou mais sobe sozinho para o Frio qualificado (mesma qualificação do arrastar: porte pelo Apollo, linha de setor, entrada na fila).
  // As pendências aparecem no card; quem ficar travado por elas segue pela esteira para o e-mail. Com limite por rodada para caber no tempo da função.
  async function qualificarFrios({ simular = false, max = 25, limiteMs = 60000 } = {}, usuario) {
    const C = await cfg(); if (!C.fq_ativo && !simular) return { desligada: true, qualificados: 0 };
    const t0 = Date.now(), F = await carregar({ forcar: !simular }), EX = (await kv(K.excl)) || {}, FQ0 = (await kv(K.fq)) || {};
    const alvo = F.cards.filter(c => frioParaQualificar(c, t0, { excluido: !!EX.cards?.[c.id] }) && !(FQ0.forcados || {})[c.id]).sort((a, b) => Date.parse(a.desde || 0) - Date.parse(b.desde || 0));
    if (simular) return { simulado: true, total: alvo.length, exemplos: alvo.slice(0, 8).map(c => c.nome) };
    const ok = [], erros = [];
    for (const c of alvo.slice(0, max)) { if (Date.now() - t0 > limiteMs) break; try { await qualificar({ card_id: c.id, _F: F, _rapido: true }, usuario || 'esteira (1 h)'); ok.push(c.nome); } catch (e) { erros.push(c.nome + ': ' + String(e.message).slice(0, 80)); } }
    if (ok.length) { await kv(K.cache, null); try { const LG = (await kv(K.movlog)) || []; LG.unshift({ em: new Date().toISOString(), por: usuario || 'esteira', card_id: '(esteira)', nome: ok.length + ' contato(s) frio(s) com 1 h ou mais', de: 'frio', para: 'frio_qualificado', ok: true, texto: 'esteira automática: subiram para o Frio qualificado' }); await kv(K.movlog, LG.slice(0, 150)); } catch (_) {} }
    return { qualificados: ok.length, restam: Math.max(0, alvo.length - ok.length), erros: erros.slice(0, 5) };
  }
  // v3.563: CRIAR lead (contato) e negócio direto pela Floresta — com checagem de duplicidade por e-mail
  async function _acharContatoPorEmail(email) { const r = await hs('/crm/v3/objects/contacts/search', 'POST', { filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: String(email).trim().toLowerCase() }] }], properties: ['firstname', 'lastname', 'email', 'company'], limit: 1 }); return (r.results || [])[0] || null; }
  async function buscarContato({ q } = {}) { q = String(q || '').trim(); if (q.length < 2) return { contatos: [] };
    const r = await hs('/crm/v3/objects/contacts/search', 'POST', { query: q, properties: ['firstname', 'lastname', 'email', 'company', 'phone', 'mobilephone'], limit: 8 });
    return { contatos: (r.results || []).map(x => { const p = x.properties || {}; return { id: x.id, nome: [p.firstname, p.lastname].filter(Boolean).join(' ') || p.email || x.id, email: p.email || '', empresa: p.company || '', telefone: p.mobilephone || p.phone || '' }; }) }; }
  async function criar(d = {}, usuario) {
    const tipo = d.tipo === 'negocio' ? 'negocio' : 'lead', t = v => String(v ?? '').trim();
    const mkContato = async () => { const email = t(d.email).toLowerCase(), nome = t(d.nome); if (!nome && !email) throw new Error('Informe ao menos o nome ou o e-mail do contato');
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('E-mail inválido');
      if (email) { const ex = await _acharContatoPorEmail(email); if (ex) return { id: ex.id, existe: true, nome: [ex.properties?.firstname, ex.properties?.lastname].filter(Boolean).join(' ') || email }; }
      const [pn, ...rs] = nome.split(/\s+/); const props = { firstname: pn || '', lastname: rs.join(' '), email, phone: t(d.telefone), company: t(d.empresa), jobtitle: t(d.cargo), hs_lead_status: 'NEW', lifecyclestage: 'lead' }; Object.keys(props).forEach(k => { if (!props[k]) delete props[k]; });
      const c = await hs('/crm/v3/objects/contacts', 'POST', { properties: props });
      if (t(d.origem)) { try { await hs('/crm/v3/objects/notes', 'POST', { properties: { hs_timestamp: new Date().toISOString(), hs_note_body: 'Lead criado pela Floresta (' + (usuario || 'equipe') + ') · origem: ' + t(d.origem) }, associations: [{ to: { id: c.id }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }] }); } catch (_) {} }
      try { const MV = (await kv('vendas:floresta:mov_recente')) || {}; MV['c:' + c.id] = { para: 'frio', em: new Date().toISOString() }; await kv('vendas:floresta:mov_recente', MV); } catch (_) {}
      return { id: c.id, existe: false, nome: nome || email }; };
    if (tipo === 'lead') { const c = await mkContato(); await kv(K.cache, null); return { ok: true, tipo, contato_id: c.id, existe: c.existe, resultado: c.existe ? 'Já existe um contato com este e-mail (' + c.nome + ') — não criei duplicado' : 'Lead criado no HubSpot (Contato frio): ' + c.nome + ' — aparece na Floresta em alguns segundos' }; }
    // negócio
    const para = ['qualificado', 'reuniao', 'proposta', 'negociacao'].includes(d.etapa) ? d.etapa : 'qualificado', nomeNeg = t(d.nome_negocio); if (!nomeNeg) throw new Error('Informe o nome do negócio');
    const cid = t(d.contato_id) || (await mkContato()).id;
    const pipes = (await hs('/crm/v3/pipelines/deals')).results || []; if (!pipes.length) throw new Error('Nenhum funil de negócios no HubSpot');
    const stsDe = p => (p?.stages || []).slice().sort((a, b) => a.displayOrder - b.displayOrder), et = x => etapaDeal({ label: x.label, closed: x.metadata?.isClosed === 'true', prob: x.metadata?.probability != null ? Number(x.metadata.probability) : null });
    const p = d.funil === 'wx' ? (pipes.find(x => ehWX({ pipeline_nome: x.label })) || pipes[0]) : (pipes.find(x => String(x.id) === String(d.funil)) || pipes.find(x => !ehWX({ pipeline_nome: x.label })) || pipes[0]);
    const st = stsDe(p).find(x => x.metadata?.isClosed !== 'true' && et(x) === para); if (!st) throw new Error('O funil "' + (p.label || '') + '" não tem etapa que corresponda a ' + para + ' — escolha outra etapa ou outro funil');
    const props = { dealname: nomeNeg, pipeline: p.id, dealstage: st.id }; const v = Number(String(d.valor ?? '').replace(/\./g, '').replace(',', '.')); if (v > 0) props.amount = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(t(d.fechamento))) props.closedate = new Date(d.fechamento + 'T12:00:00Z').toISOString();
    const n = await hs('/crm/v3/objects/deals', 'POST', { properties: props, associations: [{ to: { id: String(cid) }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }] });
    try { const MV = (await kv('vendas:floresta:mov_recente')) || {}; MV['n:' + n.id] = { para, em: new Date().toISOString() }; await kv('vendas:floresta:mov_recente', MV); } catch (_) {}
    await kv(K.cache, null); return { ok: true, tipo, negocio_id: n.id, contato_id: cid, resultado: 'Negócio criado no HubSpot (' + (p.label || '') + ' · ' + st.label + ') — aparece na Floresta em alguns segundos' };
  }
  // v3.563: EDITAR lead/negócio pela Floresta (grava no HubSpot). Negócio: nome, valor, fechamento · contato (do card ou principal do negócio): nome, e-mail, telefone, empresa, cargo
  async function editar(d = {}, usuario) {
    const F = await carregar({}); const c = F.cards.find(x => x.id === d.card_id); if (!c) throw new Error('Card não encontrado — atualize a tela'); const t = v => String(v ?? '').trim(); const feito = [];
    if (c.tipo === 'negocio' && (d.nome_negocio !== undefined || d.valor !== undefined || d.fechamento !== undefined)) {
      const pr = {}; if (t(d.nome_negocio)) pr.dealname = t(d.nome_negocio);
      if (d.valor !== undefined) { const v = Number(t(d.valor).replace(/\./g, '').replace(',', '.')); if (t(d.valor) === '') pr.amount = ''; else if (v >= 0) pr.amount = String(v); else throw new Error('Valor inválido'); }
      if (d.fechamento !== undefined) { if (!t(d.fechamento)) pr.closedate = ''; else if (/^\d{4}-\d{2}-\d{2}$/.test(t(d.fechamento))) pr.closedate = new Date(d.fechamento + 'T12:00:00Z').toISOString(); else throw new Error('Data de fechamento inválida'); }
      if (Object.keys(pr).length) { await hs('/crm/v3/objects/deals/' + c.hs_id, 'PATCH', { properties: pr }); feito.push('negócio'); } }
    const cid = c.tipo === 'contato' ? c.hs_id : (c.contato_id || null);
    if (['nome', 'email', 'telefone', 'empresa', 'cargo'].some(k => d[k] !== undefined)) { if (!cid) throw new Error('Este card não tem contato associado para editar');
      const pr = {}; if (d.nome !== undefined) { const [pn, ...rs] = t(d.nome).split(/\s+/); pr.firstname = pn || ''; pr.lastname = rs.join(' '); }
      if (d.email !== undefined) { const e = t(d.email).toLowerCase(); if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('E-mail inválido'); pr.email = e; }
      if (d.telefone !== undefined) pr.phone = t(d.telefone); if (d.empresa !== undefined) pr.company = t(d.empresa); if (d.cargo !== undefined) pr.jobtitle = t(d.cargo);
      await hs('/crm/v3/objects/contacts/' + cid, 'PATCH', { properties: pr }); feito.push('contato'); }
    if (!feito.length) return { ok: true, resultado: 'Nada para alterar' };
    await kv(K.cache, null); try { const LG = (await kv(K.movlog)) || []; LG.unshift({ em: new Date().toISOString(), por: usuario || null, card_id: c.id, nome: c.nome, de: c.etapa, para: c.etapa, ok: true, texto: 'editado: ' + feito.join(' + ') }); await kv(K.movlog, LG.slice(0, 150)); } catch (_) {}
    return { ok: true, resultado: 'Atualizado no HubSpot (' + feito.join(' + ') + ')' };
  }
  async function movLog() { return { registros: (await kv(K.movlog)) || [] }; }
  // v3.569: acesso por funil (Ademir só o padrão, Patricia só o WX)
  // v3.578: CONSULTA LIVRE à IA dentro da Floresta — mesma IA da empresa (Claude + contexto Atlantyx), só LEITURA: responde sobre os leads/funil e indica o botão a usar; não move nem envia nada.
  async function perguntar({ mensagem, historico = [], funil_servidor = null } = {}) {
    const q = String(mensagem || '').trim().substring(0, 2000); if (!q) throw new Error('Escreva a pergunta');
    const F = await carregar({}); const cards = (F.cards || []).filter(c => cardNoFunil(c, funil_servidor)); const st = estatisticas(cards);
    const tel = c => !!String(c.telefone || '').replace(/\D/g, ''), vivo = c => !['cliente', 'perdido', 'congelado'].includes(c.etapa);
    const lista = cards.slice().sort((a, b) => (vivo(b) - vivo(a)) || ((b.temperatura || 0) - (a.temperatura || 0))).slice(0, 350).map(c => ({ id: c.id, tipo: c.tipo, nome: c.nome, empresa: c.empresa, cargo: c.cargo, etapa: c.etapa, dias_na_etapa: c.dias, sla: c.sla, atrasado: !!c.atrasado, nivel: c.nivel ?? null, temperatura: c.temperatura ?? null,
      tem_telefone: tel(c), tem_email: /@/.test(c.email || ''), valor: c.valor || null, origem: c.origem || null, dono: c.prop_lead || null, campanha_origem: c.camp_origem?.campanha || c.campanha || null, no_fluxo_iara: !!c.no_fluxo_ia, ultimo_contato: c.ultimo_contato || null, proximo_passo: c.proximo_passo || null }));
    const sys = `Você é a IA geral da Atlantyx (a mesma que atende a empresa toda: Diretor Comercial, Gerente Financeiro, Estratégia). A Atlantyx (antiga Atlanteam) é B2B, 17 anos, dados, IA, analytics e planejamento (Anaplan, Maestro, Atlantyx OS), com escritórios no Rio e em São Paulo, vendendo a empresas médias e grandes. Você está dentro da tela Floresta de Vendas, falando com o fundador (Fabio). Português do Brasil, direto, curto, sem bajulação.
REGRAS: responda SOMENTE com base nos DADOS abaixo (funil atual) e no que o fundador disser; se o dado não existe, diga qual falta — nunca invente lead, número, cliente ou fato. Você só CONSULTA: não move, envia nem altera nada; quando sugerir uma ação, diga qual botão ou etapa usar na Floresta (ex.: "marque e use 📇 Buscar e-mail e celular", "➡ no card", "Frio qualificado → liberação diária"). Cite nomes e empresas dos leads quando ajudar; use listas curtas e, se pedir tabela, markdown. Etapas: frio → frio_qualificado → iara → abordado → engajado → qualificado → reuniao → proposta → negociacao → cliente (+ congelado, perdido, remarketing). A lista traz até 350 cards (os mais ativos e quentes primeiro); os totais por etapa vêm em "stats".`;
    const hist = (Array.isArray(historico) ? historico : []).slice(-8).map(m => (m.role === 'user' ? 'Fabio: ' : 'IA: ') + String(m.content || '').substring(0, 1500)).join('\n');
    const user = 'DADOS (' + hojeISO() + '): ' + JSON.stringify({ meta_vendas_mes: F.meta_vendas_mes, etapas: (F.etapas || []).map(e => ({ id: e.id, nome: e.nome, sla_dias: e.sla })), stats: st, total_cards: cards.length, cards: lista }) + (hist ? '\n\nCONVERSA ATÉ AQUI:\n' + hist : '') + '\n\nPERGUNTA: ' + q;
    const t = await claude(sys, [{ type: 'text', text: user }], 2500, 90000);
    return { resposta: String(t || '').trim() || '(sem resposta)', cards_considerados: lista.length, total_cards: cards.length };
  }
  async function filtrarFunil(out, funil) {
    if (!funil) return out; const cards = (out.cards || []).filter(c => cardNoFunil(c, funil)), ids = new Set(cards.map(c => c.id));
    const fl = f => (f || []).filter(x => !x.card_id || ids.has(x.card_id));
    return { ...out, cards, stats: estatisticas(cards), fila: fl(out.fila), decididas: fl(out.decididas), insights: null, funis: (out.funis || []).filter(f => cardNoFunil({ pipeline_nome: f.nome || f.label || String(f) }, funil)) };
  }
  async function barrarFunil(payload, funil) { // devolve texto de recusa ou null
    const ids = idsDoPayload(payload); if (!funil || !ids.length) return null;
    const ch = (await kv(K.cache)) || await carregar({}); const m = new Map((ch.cards || []).map(c => [c.id, c]));
    for (const id of ids) { const c = m.get(id) || m.get('c:' + id) || m.get('n:' + id); if (c && !cardNoFunil(c, funil)) return 'Este card é de outro funil e não está liberado para o seu acesso'; } return null;
  }
  async function movLogFunil(funil) { const r = await movLog(); if (!funil) return r; const ch = (await kv(K.cache)) || { cards: [] }; const ids = new Set((ch.cards || []).filter(c => cardNoFunil(c, funil)).map(c => c.id)); return { registros: r.registros.filter(x => ids.has(x.card_id)) }; }
  return { esteira, enriquecerAuto, diagnostico, qualificarFrios, campanhasAlvo, campanhaFunil, cfgLer: cfg, limitesHoje, resultado, perguntar, propLead, filtrarFunil, barrarFunil, movLogFunil, editar, criar, buscarContato, semTelefoneParaEmail, movLog, moverLote, avisarLigacao, qualificar, nivelSalvar, recalcularPorte, briefingSalvar, exclusaoSalvar, registrarToque, registrarTemp, qualificacaoLer, liberarDia, moverParados, abordagemTodo, enriquecer, linkedinEnviar, rascunho, filaEmailEnviar, apresentacaoCriar, apresentacaoVer, apresentacaoRotina, apresentacaoCfg: p => _apres().cfgSalvar(p || {}), apresentacaoCfgLer: () => _apres().cfgLer(), apresentacaoListar: async () => ({ apresentacoes: await _apres().listar() }), conversa, historico, ligacao, ligacaoResultado, notaContato, ligacaoPlacar, iaraFluxo, abordagemSalvar, propsIA, lote, remarketingLista, carregar, analisarIA, decidir, mover, cfgSalvar, iaraPreparar, iaraEnviar, apolloBuscar: apolloBuscarFl, importar };
}
