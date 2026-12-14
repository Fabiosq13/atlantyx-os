// v3.670: LIMITES DINÂMICOS de abordagem da IA — quantos leads a IA aborda por dia em cada FUNIL (padrão / WX) e em cada CANAL (WhatsApp, voz, e-mail).
// Funções puras (sem banco): a base vem da configuração; o "efetivo do dia" = base × fator de resultado × fator de capacidade, dentro de mínimo e máximo.
// Sem grade salva (limites_funil nulo) vale o comportamento antigo: um limite geral por canal, sem separar por funil.
export const FUNIS = { padrao: 'Funil padrão (Ademir)', wx: 'Funil WX (Patricia)' };
export const CANAIS = { whatsapp: ['IARA WhatsApp', 100], voz: ['IARA de voz', 10], email: ['E-mail', 100] };
const n = (v, mn, mx, pad) => { const x = Math.round(Number(v)); return Number.isFinite(x) && v !== '' && v != null ? Math.max(mn, Math.min(mx, x)) : pad; };

export function normalizar(c = {}, legado = {}) { c = c || {};
  const base = { whatsapp: legado.whatsapp ?? 60, voz: legado.voz ?? 3, email: legado.email ?? 20 }, grade = c.grade && typeof c.grade === 'object' ? c.grade : null, out = { ativo: !!grade, grade: {}, auto: {}, capacidade: {} };
  for (const f of Object.keys(FUNIS)) { out.grade[f] = {}; for (const [k, [, mx]] of Object.entries(CANAIS)) out.grade[f][k] = n(grade?.[f]?.[k], 0, mx, grade ? 0 : base[k]); }
  const a = c.auto || {}; out.auto = { resultado: !!a.resultado, capacidade: !!a.capacidade, min_pct: n(a.min_pct, 0, 100, 50), max_pct: n(a.max_pct, 100, 300, 150), amostra_min: n(a.amostra_min, 3, 100, 10), resp_boa_pct: n(a.resp_boa_pct, 1, 100, 20), resp_ruim_pct: n(a.resp_ruim_pct, 0, 99, 8), recusa_alta_pct: n(a.recusa_alta_pct, 1, 100, 30) };
  const cp = c.capacidade || {}; for (const f of Object.keys(FUNIS)) out.capacidade[f] = n(cp[f], 1, 200, 15);
  return out;
}

// leads "na mão do vendedor": responderam ou estão em conversa/reunião e dependem de gente para andar
const NA_MAO = ['engajado', 'qualificado', 'reuniao'];
export function medir({ cards = [], ligacoes = [], emails = [], funilDe, agora = Date.now(), dias = 21 } = {}) {
  const M = {}; for (const f of Object.keys(FUNIS)) M[f] = { whatsapp: { abordados: 0, responderam: 0 }, voz: { ligacoes: 0, falou: 0, recusou: 0 }, email: { enviados: 0, responderam: 0, devolvidos: 0 }, na_mao: 0 };
  const porId = new Map();
  for (const c of cards) { const f = funilDe(c); if (!M[f]) continue; porId.set(String(c.id), f); if (c.contato_id) porId.set('ct:' + c.contato_id, f);
    if (NA_MAO.includes(c.etapa)) M[f].na_mao++;
    if (c.atendido_ia) { M[f].whatsapp.abordados++; if (c.respondeu_whats ?? !!String(c.resumo_sdr || '').trim()) M[f].whatsapp.responderam++; } }
  const corte = agora - dias * 864e5;
  for (const v of ligacoes) { if (!(Date.parse(v.em) >= corte)) continue; const f = porId.get(String(v.card_id)) || (v.contato_id ? porId.get('ct:' + v.contato_id) : null) || 'padrao'; if (!M[f]) continue;
    const res = v.resultado || v.resultado_ia || null; M[f].voz.ligacoes++; if (['reuniao', 'interessado', 'agora_nao'].includes(res)) M[f].voz.falou++; if (['sem_interesse', 'nao_ligar'].includes(res)) M[f].voz.recusou++; }
  for (const e of emails) { const m = M[e.funil === 'wx' ? 'wx' : 'padrao']; m.email.enviados++; if (e.respondeu) m.email.responderam++; if (e.devolvido) m.email.devolvidos++; }   // v3.671: resposta de e-mail (últimos 21 dias)
  return M;
}

// v3.695: RESULTADO DA MÁQUINA DE VENDAS — o que a Floresta tem em cada etapa, o desempenho dos três SDRs (WhatsApp, voz, e-mail)
// e os negócios por etapa do funil, para conferir com o Dashboard de funil. Só conta; não muda nada.
const _pc = (a, b) => (b > 0 ? Math.round(a / b * 1000) / 10 : null);
export function resultadoMaquina({ cards = [], ligacoes = [], emails = [], funilDe, etapas = [], agora = Date.now(), dias = 21 } = {}) {
  const M = medir({ cards, ligacoes, emails, funilDe, agora, dias }), n = id => cards.filter(c => c.etapa === id).length, soma = ids => ids.reduce((t, id) => t + n(id), 0);
  const porEtapa = etapas.map(e => ({ id: e.id, nome: e.nome, icone: e.icone, total: n(e.id), contatos: cards.filter(c => c.etapa === e.id && c.tipo !== 'negocio').length, negocios: cards.filter(c => c.etapa === e.id && c.tipo === 'negocio').length }));
  const T = { whatsapp: { abordados: 0, responderam: 0 }, voz: { ligacoes: 0, falou: 0, recusou: 0 }, email: { enviados: 0, responderam: 0, devolvidos: 0 } };
  for (const f of Object.keys(M)) for (const c of Object.keys(T)) for (const k of Object.keys(T[c])) T[c][k] += M[f][c][k] || 0;
  const canal = (m) => ({ whatsapp: { ...m.whatsapp, taxa_resposta_pct: _pc(m.whatsapp.responderam, m.whatsapp.abordados) }, voz: { ...m.voz, sem_conversa: Math.max(0, m.voz.ligacoes - m.voz.falou - m.voz.recusou), taxa_conversa_pct: _pc(m.voz.falou, m.voz.ligacoes), taxa_recusa_pct: _pc(m.voz.recusou, m.voz.ligacoes) },
    email: { ...m.email, entregues: Math.max(0, m.email.enviados - m.email.devolvidos), taxa_resposta_pct: _pc(m.email.responderam, Math.max(0, m.email.enviados - m.email.devolvidos)), taxa_devolucao_pct: _pc(m.email.devolvidos, m.email.enviados) } });
  const base = soma(['frio', 'frio_qualificado']), abordagem = soma(['iara', 'ligacao', 'abordagem_email', 'abordado']), engajados = n('engajado'), qualificados = n('qualificado'), reunioes = n('reuniao'), propostas = n('proposta'), negociacao = n('negociacao'), clientes = n('cliente');
  const adiante = engajados + qualificados + reunioes + propostas + negociacao + clientes;
  const neg = id => cards.filter(c => c.tipo === 'negocio' && c.etapa === id).length;
  return { dias, total_cards: cards.length, etapas: porEtapa,
    maquina: { base, abordagem, engajados, qualificados, reunioes, propostas, negociacao, clientes, fora: soma(['remarketing', 'congelado', 'perdido']),
      conv_engajamento_pct: _pc(adiante, adiante + abordagem), conv_reuniao_pct: _pc(reunioes + propostas + negociacao + clientes, adiante) },
    canais: canal(T), por_funil: Object.fromEntries(Object.keys(M).map(f => [f, { nome: FUNIS[f] || f, na_mao: M[f].na_mao, ...canal(M[f]) }])),
    negocios_funil: { m_prospeccao: cards.filter(c => c.tipo === 'negocio' && !['qualificado', 'reuniao', 'proposta', 'negociacao', 'cliente', 'perdido'].includes(c.etapa_real || c.etapa)).length, m_qualificado: neg('qualificado'), m_reuniao: neg('reuniao'), m_proposta: neg('proposta'), m_negociacao: neg('negociacao'),
      fora_do_kanban: cards.filter(c => c.tipo === 'negocio' && ['congelado', 'remarketing'].includes(c.etapa)).length } };
}

// devolve, por funil e canal: { base, efetivo, fator, motivos[] }
export function efetivos(cfg, M) { const L = normalizar(cfg?.limites_funil || cfg, cfg?._legado), out = {};
  for (const f of Object.keys(FUNIS)) { out[f] = {}; const m = M?.[f] || { whatsapp: {}, voz: {}, na_mao: 0 }, cap = L.capacidade[f];
    let fCap = 1, mCap = null; if (L.auto.capacidade) { if (m.na_mao >= cap * 2) { fCap = 0; mCap = 'vendedor com ' + m.na_mao + ' leads na mão (o dobro da capacidade de ' + cap + '): novas abordagens pausadas'; } else if (m.na_mao > cap) { fCap = 0.5; mCap = 'vendedor com ' + m.na_mao + ' leads na mão (capacidade ' + cap + '): metade do ritmo'; } }
    for (const [k, [, mx]] of Object.entries(CANAIS)) { const base = L.grade[f][k], motivos = []; let fRes = 1;
      if (L.auto.resultado && base > 0) {
        if (k === 'whatsapp' && (m.whatsapp.abordados || 0) >= L.auto.amostra_min) { const t = Math.round(m.whatsapp.responderam / m.whatsapp.abordados * 100); if (t >= L.auto.resp_boa_pct) { fRes = L.auto.max_pct / 100; motivos.push('resposta no WhatsApp em ' + t + '% (boa): ritmo maior'); } else if (t <= L.auto.resp_ruim_pct) { fRes = L.auto.min_pct / 100; motivos.push('resposta no WhatsApp em ' + t + '% (baixa): ritmo menor'); } }
        if (k === 'email' && (m.email?.enviados || 0) >= L.auto.amostra_min) { const entregues = Math.max(1, m.email.enviados - m.email.devolvidos), t = Math.round(m.email.responderam / entregues * 100), dv = Math.round(m.email.devolvidos / m.email.enviados * 100); if (dv >= 10) { fRes = L.auto.min_pct / 100; motivos.push('devolução em ' + dv + '% dos e-mails (lista ruim): ritmo menor'); } else if (t >= Math.max(3, Math.round(L.auto.resp_boa_pct / 2))) { fRes = L.auto.max_pct / 100; motivos.push('resposta de e-mail em ' + t + '% (boa): ritmo maior'); } }
        if (k === 'voz' && (m.voz.ligacoes || 0) >= L.auto.amostra_min) { const tf = Math.round(m.voz.falou / m.voz.ligacoes * 100), tr = Math.round(m.voz.recusou / m.voz.ligacoes * 100); if (tr >= L.auto.recusa_alta_pct) { fRes = L.auto.min_pct / 100; motivos.push('recusa em ' + tr + '% das ligações: ritmo menor'); } else if (tf >= L.auto.resp_boa_pct) { fRes = L.auto.max_pct / 100; motivos.push('conversa em ' + tf + '% das ligações (boa): ritmo maior'); } else if (tf <= L.auto.resp_ruim_pct) { fRes = L.auto.min_pct / 100; motivos.push('conversa em ' + tf + '% das ligações (baixa): ritmo menor'); } }
      }
      if (mCap && base > 0) motivos.push(mCap);
      const fator = fRes * fCap; let efetivo = Math.min(mx, Math.round(base * fator)); if (base > 0 && fator > 0 && efetivo < 1) efetivo = 1;
      out[f][k] = { base, efetivo, fator: Math.round(fator * 100) / 100, motivos }; } }
  return { ativo: L.ativo, auto: L.auto, capacidade: L.capacidade, funis: out, medidas: M || null };
}
