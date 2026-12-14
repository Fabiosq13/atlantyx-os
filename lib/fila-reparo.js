// lib/fila-reparo.js — v3.739 · conserto automático de post do agente que ficou SEM IMAGEM (funções puras)
// Regra: post futuro (com folga de 2 h), que deveria ter imagem, já tem texto e terminou a produção sem imagem.
// Até 3 tentativas por post, com 30 min entre elas. Story e rascunho em produção ficam de fora.
export const REPARO = { max: 3, intervalo_ms: 30 * 60000, folga_min: 120 };
const quando = r => `${r.data}T${String(r.hora || '').slice(0, 5)}`;
export function limiteSP(agora = new Date(), folgaMin = REPARO.folga_min) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(agora.getTime() + folgaMin * 60000)).replace(' ', 'T');
}
export function elegivel(r, limite) {
  if (!r || r.imagem_url || !r.texto || r.com_imagem === false) return false;
  if ((r.tipo || 'post') === 'story') return false;
  if (!(r.metricool_id || r.status === 'pronto' || r.status === 'falhou')) return false;   // ainda em produção: a fila cuida
  // falha que NÃO é de imagem (ex.: agendamento interrompido) fica de fora: reenviar poderia duplicar o post no Metricool
  if (!r.metricool_id && r.status === 'falhou' && !/imagem/i.test(String(r.erro || ''))) return false;
  return quando(r) > limite;
}
export function candidatoReparo(rows, { limite, tent = {}, agoraMs = Date.now() } = {}) {
  return (rows || []).filter(r => elegivel(r, limite)).sort((a, b) => quando(a).localeCompare(quando(b)))
    .find(r => { const t = tent[r.id]; return !t || ((t.n || 0) < REPARO.max && agoraMs - Date.parse(t.em || 0) >= REPARO.intervalo_ms); }) || null;
}
// o que fazer depois que a imagem nova existe
export function planoReparo(r) {
  if (r.metricool_id) return 'reagendar';                       // tira do Metricool e agenda de novo, agora com imagem (e com o Instagram)
  if (r.status === 'falhou' || !r.apenas_rascunho) return 'agendar';   // não chegou ao Metricool: volta para a etapa de agendar
  return 'so_imagem';                                            // rascunho: só ganha a imagem
}
export function registrar(tent = {}, id, erro, agoraIso = new Date().toISOString()) {
  const t = { ...tent }, a = t[id] || { n: 0 }; t[id] = { n: (a.n || 0) + 1, em: agoraIso, ...(erro ? { erro: String(erro).slice(0, 160) } : { ok: true }) };
  const ks = Object.keys(t); if (ks.length > 200) ks.sort((x, y) => String(t[x].em).localeCompare(String(t[y].em))).slice(0, ks.length - 200).forEach(k => delete t[k]);
  return t;
}

// ── v3.745: REVISÃO DE FORMATO dos posts que já estão PROGRAMADOS ──────────────────────────────────────────────────────────
// Post futuro cuja imagem não é a arte no modelo atual ("oferta", em vigor desde 08/12/2026) é refeito: arte nova, sai do Metricool e é reagendado.
export const FORMATO_DESDE = '2026-12-08T22:30:00Z';
export const LINHA_IG = '📲 No Instagram: toque no link da bio ou aponte a câmera para o QR code da imagem.';
import { limparVazamento, temVazamento } from './post-texto.js';
export const idMidia = url => (String(url || '').match(/\/m\/([A-Za-z0-9_-]+)/) || [])[1] || null;
// midias: { id: { origem, criado_em } } — imagem nossa que não aparece no mapa fica como "não sei" (não mexe)
export function formatoAntigo(r, midias = {}) {
  if (!r || !r.imagem_url) return false; const id = idMidia(r.imagem_url); if (!id) return true;   // imagem de fora (foto do gerador sem cópia): formato antigo
  const m = midias[id]; if (!m) return false;
  return m.origem !== 'arte-organica' || String(new Date(m.criado_em).toISOString()) < FORMATO_DESDE;
}
export function elegivelFormato(r, limite, midias) {
  if (!r || !r.texto || r.com_imagem === false || (r.tipo || 'post') === 'story') return false;
  if (!(r.metricool_id || r.status === 'pronto')) return false;
  return quando(r) > limite && (formatoAntigo(r, midias) || temVazamento(r.texto));   // v3.752: post programado com campos internos à mostra no texto também é refeito
}
// primeiro quem está sem imagem; depois quem está programado no formato antigo
export function candidatoRevisao(rows, { limite, tent = {}, midias = {}, agoraMs = Date.now() } = {}) {
  const pode = k => { const t = tent[k]; return !t || ((t.n || 0) < REPARO.max && agoraMs - Date.parse(t.em || 0) >= REPARO.intervalo_ms); };
  const a = candidatoReparo(rows, { limite, tent, agoraMs }); if (a) return { it: a, motivo: 'sem_imagem', chave: a.id };
  const b = (rows || []).filter(r => elegivelFormato(r, limite, midias)).sort((x, y) => quando(x).localeCompare(quando(y))).find(r => pode('f:' + r.id));
  return b ? { it: b, motivo: 'formato', chave: 'f:' + b.id } : null;
}
// texto no formato atual: post que vai para o Instagram precisa da linha do link na bio / QR code
export function textoNoFormato(texto, redes) {
  const t = limparVazamento(texto), ig = /instagram/i.test(String(redes || ''));
  return ig && !/link (da|na) bio/i.test(t) ? t.replace(/\s+$/, '') + '\n' + LINHA_IG : t;
}
