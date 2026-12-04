// lib/apresentacao.js — v3.710 · APRESENTAÇÃO AUTOMÁTICA ANTES DA REUNIÃO
// Página personalizada por lead (quem é a Atlantyx + as 3 oportunidades dele), registro do que o lead abriu e briefing para o vendedor.
// Tudo no kv_store (sem tabela nova): 'apres:<token>' = registro; 'apres:indice' = lista curta para achar por e-mail/telefone/card.
import { randomBytes } from 'node:crypto';

const K_IDX = 'apres:indice', MAX_IDX = 600, MAX_EV = 200;
export const SECOES = { abertura: 'Abertura', oportunidades: 'As 3 oportunidades', atlantyx: 'Quem é a Atlantyx', autoridade: 'Experiência e clientes', fazemos: 'O que fazemos', caminho: 'Do dado à decisão', modelos: 'Formas de trabalhar', garantias: 'Governança e segurança', proximo: 'Próximo passo' };
const limpa = (v, n) => String(v == null ? '' : v).replace(/<[^>]*>/g, '').replace(/\*/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const tel8 = t => String(t || '').replace(/\D/g, '').slice(-8);
const mail = e => String(e || '').trim().toLowerCase();
export const diaSP = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });   // AAAA-MM-DD em Brasília
export function oportunidadesLimpas(L) { return (L || []).filter(o => o && (o.solucao || o.como_ajuda)).slice(0, 3).map(o => ({ titulo: limpa(o.solucao || o.titulo, 140), atencao: limpa(o.dor || o.atencao, 320), ajuda: limpa(o.como_ajuda || o.ajuda, 320) })); }

// resumo do que o lead fez na página (puro — usado no briefing e nos testes)
export function resumo(rec) {
  const ev = rec?.eventos || [], ab = ev.filter(e => e.tipo === 'abriu'), sec = {}, ops = new Set(), quer = new Set(); let seg = 0, cta = null;
  for (const e of ev) { if (e.tipo === 'secao' && SECOES[e.secao]) sec[e.secao] = (sec[e.secao] || 0) + (Number(e.seg) || 0); if (e.tipo === 'tempo') seg = Math.max(seg, 0) + (Number(e.seg) || 0); if (e.tipo === 'oportunidade' && e.n) ops.add(Number(e.n)); if (e.tipo === 'cta') { cta = e.em; if (e.n) quer.add(Number(e.n)); } if (e.tipo === 'video') sec._video = (sec._video || 0) + 1; }
  const video = sec._video || 0; delete sec._video;
  return { aberturas: ab.length, primeira: ab[0]?.em || null, ultima: ab[ab.length - 1]?.em || null, tempo_seg: Math.round(seg), secoes: Object.entries(sec).sort((a, b) => b[1] - a[1]).map(([id, s]) => ({ id, nome: SECOES[id], seg: Math.round(s) })), oportunidades_vistas: [...ops].sort(), quer_comecar_por: [...quer].sort(), clicou_proximo_passo: cta, video };
}
const min = s => s >= 90 ? Math.round(s / 60) + ' min' : s + ' s';
export function briefingTexto(rec, agora = new Date()) {
  const r = resumo(rec), ops = rec.oportunidades || [], L = [];
  L.push(`Lead: ${rec.nome || '—'}${rec.empresa ? ' · ' + rec.empresa : ''}${rec.reuniao ? ' · reunião em ' + String(rec.reuniao).replace('T', ' às ').slice(0, 19) : ''}`);
  if (!r.aberturas) { L.push('Ainda NÃO abriu a apresentação. Vale abrir a reunião com 3 minutos sobre a Atlantyx e passar pelas oportunidades abaixo.'); }
  else { L.push(`Abriu a apresentação ${r.aberturas} vez(es); última em ${new Date(r.ultima).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}. Tempo total na página: ${min(r.tempo_seg)}.`);
    if (r.secoes.length) L.push('Onde ficou mais tempo: ' + r.secoes.slice(0, 4).map(s => `${s.nome} (${min(s.seg)})`).join(' · ') + '.');
    if (r.oportunidades_vistas.length) L.push('Oportunidades que abriu: ' + r.oportunidades_vistas.map(n => `${n}. ${ops[n - 1]?.titulo || ''}`).join(' · ') + '. Comece por elas.');
    else if (ops.length) L.push('Não abriu o detalhe de nenhuma oportunidade.');
    if (r.video) L.push('Assistiu ao vídeo de apresentação.');
    if (r.quer_comecar_por.length) L.push('PEDIU para começar por: ' + r.quer_comecar_por.map(n => `${n}. ${ops[n - 1]?.titulo || ''}`).join(' · ') + '. Abra a reunião por aí.');
    else if (r.clicou_proximo_passo) L.push('Clicou em "Quero conversar" — sinal de interesse.'); }
  if (ops.length) L.push('Oportunidades enviadas: ' + ops.map((o, i) => `${i + 1}. ${o.titulo}`).join(' · ') + '.');
  return L.join('\n');
}

// clientes: lista de objetos ou texto com uma linha por cliente no formato "Nome | setor | o que foi feito"
export function clientesDe(v) {
  const L = Array.isArray(v) ? v : String(v || '').split('\n').map(l => { const p = l.split('|').map(x => x.trim()); return { nome: p[0], setor: p[1] || '', texto: p.slice(2).join(' | ') }; });
  return L.map(c => ({ nome: limpa(c && c.nome, 60), setor: limpa(c && c.setor, 60), texto: limpa(c && c.texto, 240) })).filter(c => c.nome).slice(0, 8);
}
export function autoridadeDe(cfg = {}) { return { anos: cfg.anos == null ? 17 : cfg.anos, seguro: cfg.seguro !== false, clientes: clientesDe(cfg.clientes || []) }; }
const cfgLerDe = c => ({ video_url: c.video_url || '', ...autoridadeDe(c), clientes_texto: clientesDe(c.clientes || []).map(x => [x.nome, x.setor, x.texto].join(' | ')).join('\n') });
export function criarApresentacoes({ kv, agora = () => new Date(), base = 'https://atlantyx-os.vercel.app' }) {
  const idx = async () => (await kv(K_IDX)) || [];
  const link = k => base.replace(/\/$/, '') + '/a/' + k;
  async function achar({ email, telefone, card_id, k } = {}) {
    const I = await idx(), e = mail(email), t = tel8(telefone);
    return I.find(x => (k && x.k === k) || (card_id && x.card_id === card_id) || (e && x.email === e) || (t.length === 8 && x.tel8 === t)) || null; }
  // cria (ou atualiza a do mesmo lead) e devolve { k, link }
  async function criar({ nome, empresa, email, telefone, setor, oportunidades, vendedor, funil, lead_id, card_id, origem } = {}) {
    const ops = oportunidadesLimpas(oportunidades), ja = await achar({ email, telefone, card_id }), em = agora().toISOString();
    if (ja) { const rec = (await kv('apres:' + ja.k)) || {}; if (ops.length) rec.oportunidades = ops; if (empresa) rec.empresa = limpa(empresa, 120); if (setor) rec.setor = limpa(setor, 80); rec.atualizado_em = em; if (card_id) rec.card_id = card_id; await kv('apres:' + ja.k, rec);
      if (card_id && !ja.card_id) { const I = await idx(), y = I.find(x => x.k === ja.k); if (y) { y.card_id = card_id; await kv(K_IDX, I); } }
      return { k: ja.k, link: link(ja.k), novo: false }; }
    const k = randomBytes(9).toString('base64url'), n = limpa(nome, 120);
    const rec = { k, nome: n, primeiro: n.split(' ')[0] || '', empresa: limpa(empresa, 120), setor: limpa(setor, 80), email: mail(email), telefone: String(telefone || '').replace(/\D/g, ''), oportunidades: ops, vendedor: limpa(vendedor, 80), funil: funil || 'padrao', lead_id: lead_id || null, card_id: card_id || null, origem: origem || null, criado_em: em, reuniao: null, lembrete_em: null, eventos: [] };
    await kv('apres:' + k, rec);
    const I = await idx(); I.unshift({ k, email: rec.email, tel8: tel8(telefone), card_id: rec.card_id, nome: rec.nome, empresa: rec.empresa, criado_em: em, reuniao: null, lembrete_em: null }); await kv(K_IDX, I.slice(0, MAX_IDX));
    return { k, link: link(k), novo: true };
  }
  // o que a página pública pode ver: só primeiro nome, empresa e as oportunidades
  async function publico(k) { if (!/^[A-Za-z0-9_-]{8,24}$/.test(String(k || ''))) return null; const r = await kv('apres:' + k); if (!r) return null;
    const cfg = (await kv('apres:cfg')) || {};
    return { autoridade: autoridadeDe(cfg), primeiro: r.primeiro || '', empresa: r.empresa || '', setor: r.setor || '', oportunidades: r.oportunidades || [], vendedor: r.vendedor || '', reuniao: r.reuniao || null, video_url: /^https:\/\//.test(cfg.video_url || '') ? cfg.video_url : null }; }
  async function registrar(k, { tipo, secao, seg, n } = {}) {
    if (!/^[A-Za-z0-9_-]{8,24}$/.test(String(k || '')) || !['abriu', 'secao', 'tempo', 'oportunidade', 'cta', 'video'].includes(tipo)) return { ok: false };
    const r = await kv('apres:' + k); if (!r) return { ok: false };
    r.eventos = r.eventos || []; if (r.eventos.length >= MAX_EV) return { ok: true, cheio: true };
    r.eventos.push({ em: agora().toISOString(), tipo, ...(SECOES[secao] ? { secao } : {}), ...(seg != null ? { seg: Math.max(0, Math.min(1800, Math.round(Number(seg) || 0))) } : {}), ...(n ? { n: Math.max(1, Math.min(3, Number(n) || 1)) } : {}) });
    await kv('apres:' + k, r); return { ok: true };
  }
  async function marcarReuniao(quem, data) {
    const x = await achar(quem); if (!x || !/^\d{4}-\d{2}-\d{2}/.test(String(data || ''))) return null;
    const r = await kv('apres:' + x.k); if (!r) return null; const mudou = r.reuniao !== String(data); r.reuniao = String(data).slice(0, 19); if (mudou) { r.lembrete_em = null; r.briefing_em = null; } await kv('apres:' + x.k, r);
    const I = await idx(), y = I.find(i => i.k === x.k); if (y) { y.reuniao = r.reuniao; if (mudou) { y.lembrete_em = null; y.briefing_em = null; } await kv(K_IDX, I); }
    return { k: x.k, link: link(x.k) };
  }
  // reuniões de AMANHÃ (ou de hoje, se o lembrete ainda não saiu) — para o envio da véspera
  async function pendentesVespera() {
    // sexta-feira cobre também sábado, domingo e segunda (a rotina só roda em dia útil)
    const hoje = diaSP(agora()), sexta = new Date(hoje + 'T12:00:00Z').getUTCDay() === 5, dias = new Set([0, 1, ...(sexta ? [2, 3] : [])].map(n => diaSP(new Date(agora().getTime() + n * 864e5)))), out = [];
    for (const x of await idx()) { if (!x.reuniao || x.lembrete_em) continue; const d = String(x.reuniao).slice(0, 10); if (!dias.has(d)) continue; const r = await kv('apres:' + x.k); if (r && !r.lembrete_em) out.push({ ...r, link: link(x.k) }); }
    return out;
  }
  async function marcarLembrete(k, detalhe) { const r = await kv('apres:' + k); if (!r) return; r.lembrete_em = agora().toISOString(); r.lembrete = detalhe || null; await kv('apres:' + k, r); const I = await idx(), y = I.find(i => i.k === k); if (y) { y.lembrete_em = r.lembrete_em; await kv(K_IDX, I); } }
  // briefing do vendedor: sai NO DIA da reunião (o lead teve a véspera para abrir a página)
  async function pendentesBriefing() { const hoje = diaSP(agora()), out = [];
    for (const x of await idx()) { if (!x.reuniao || x.briefing_em || String(x.reuniao).slice(0, 10) !== hoje) continue; const r = await kv('apres:' + x.k); if (r && !r.briefing_em) out.push({ ...r, link: link(x.k), briefing: briefingTexto(r, agora()) }); }
    return out; }
  async function marcarBriefing(k) { const r = await kv('apres:' + k); if (!r) return; r.briefing_em = agora().toISOString(); await kv('apres:' + k, r); const I = await idx(), y = I.find(i => i.k === k); if (y) { y.briefing_em = r.briefing_em; await kv(K_IDX, I); } }
  async function ler(k) { const r = await kv('apres:' + k); return r ? { ...r, link: link(k), resumo: resumo(r), briefing: briefingTexto(r, agora()) } : null; }
  async function listar() { return (await idx()).slice(0, 100); }
  // v3.713: bloco de AUTORIDADE (tempo de mercado, clientes que podem ser citados, seguro) — os nomes de clientes ficam SÓ nesta configuração, nunca no código
  async function cfgSalvar({ video_url, anos, seguro, clientes } = {}) { const c = (await kv('apres:cfg')) || {};
    if (video_url !== undefined) c.video_url = /^https:\/\//.test(String(video_url || '')) ? String(video_url).slice(0, 400) : '';
    if (anos !== undefined) c.anos = Math.max(0, Math.min(99, parseInt(anos, 10) || 0));
    if (seguro !== undefined) c.seguro = !!seguro;
    if (clientes !== undefined) c.clientes = clientesDe(clientes);
    await kv('apres:cfg', c); return cfgLerDe(c); }
  async function cfgLer() { return cfgLerDe((await kv('apres:cfg')) || {}); }
  return { criar, publico, registrar, marcarReuniao, pendentesVespera, marcarLembrete, pendentesBriefing, marcarBriefing, cfgLer, ler, listar, achar, link, cfgSalvar };
}
