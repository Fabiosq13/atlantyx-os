// lib/email-busca.js — v3.783: regras puras da Busca de e-mails e do Agente de e-mails da Diretoria.
// Sem rede e sem banco: quem conecta na caixa (IMAP) é api/rfp-monitor.js. Aqui ficam a validação do termo,
// o critério de busca (assunto OU corpo), a montagem das linhas da lista, o trecho destacado e a junção dos achados do agente.
// Nunca devolve senha para a tela (paraTelaCaixas tira).

export const MAX_TERMO = 120;
export const MIN_TERMO = 2;
export const MAX_LISTA = 60;          // e-mails por busca
export const MAX_PALAVRAS = 20;       // palavras-chave do agente
export const MAX_ACHADOS = 400;       // achados guardados do agente
export const MAX_TEXTO = 60000;       // caracteres do corpo devolvidos ao abrir
export const DIAS_PADRAO = 90;
export const DIAS_MAX = 730;
export const DIAS_AGENTE = 3;         // cada rodada olha os últimos 3 dias (cobre uma rodada que falhou)
export const K_CFG = 'email_agente:cfg';
export const K_ACHADOS = 'email_agente:achados';

const semAcento = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const norm = semAcento;

export function limparTermo(t) {
  const s = String(t ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^"(.*)"$/, '$1').trim();
  if (s.length < MIN_TERMO) throw new Error('Digite pelo menos ' + MIN_TERMO + ' letras para buscar.');
  return s.slice(0, MAX_TERMO);
}

export function limparDias(d, padrao = DIAS_PADRAO) {
  const n = Math.round(Number(d)); if (!Number.isFinite(n) || n < 1) return padrao; return Math.min(n, DIAS_MAX);
}

// critério do IMAP: desde a data, com o termo no assunto OU no corpo
export function criterio(termo, dias, agora = new Date()) {
  const t = limparTermo(termo); const desde = new Date(agora.getTime() - limparDias(dias) * 864e5);
  return { since: desde, or: [{ subject: t }, { body: t }] };
}

// caixas configuradas (lidas das variáveis de ambiente, passadas pela API). pass fica só no servidor.
export function caixas(env = {}) {
  const lista = [];
  const uC = String(env.RFP_IMAP_USER || 'contato@atlanteam.com.br').trim();
  const uG = String(env.EMAIL_IMAP_USER || '').trim();
  const mesma = !!uG && uC.toLowerCase() === uG.toLowerCase();
  const hostDe = u => (/@gmail\.com$/i.test(u) ? 'imap.gmail.com' : 'mail.' + (u.split('@')[1] || ''));
  const passC = env.RFP_IMAP_PASS || (mesma ? env.EMAIL_IMAP_PASS : '') || '';
  lista.push({ id: 'contato', nome: uC, user: uC, host: env.RFP_IMAP_HOST || (mesma ? env.EMAIL_IMAP_HOST : '') || hostDe(uC), port: parseInt(env.RFP_IMAP_PORT || '993', 10) || 993, pass: passC,
    falta: passC ? '' : 'Falta a senha desta caixa: crie a variável RFP_IMAP_PASS na Vercel e faça Redeploy.' });
  if (uG && !mesma) { const passG = env.EMAIL_IMAP_PASS || '';
    lista.push({ id: 'gmail', nome: uG, user: uG, host: env.EMAIL_IMAP_HOST || hostDe(uG), port: parseInt(env.EMAIL_IMAP_PORT || '993', 10) || 993, pass: passG,
      falta: passG ? '' : 'Falta a senha desta caixa: crie a variável EMAIL_IMAP_PASS na Vercel e faça Redeploy.' }); }
  return lista;
}
export const paraTelaCaixas = lista => (lista || []).map(c => ({ id: c.id, nome: c.nome, pronta: !!c.pass, falta: c.falta || '' }));

// pastas onde procurar: "Todos os e-mails" quando existe (Gmail); senão Entrada + Enviados
export function pastasDaBusca(listaImap = []) {
  const l = Array.isArray(listaImap) ? listaImap : [];
  const todos = l.find(p => p && p.specialUse === '\\All'); if (todos) return [{ caminho: todos.path, rotulo: 'Todos' }];
  const out = [{ caminho: 'INBOX', rotulo: 'Entrada' }];
  const env = l.find(p => p && p.specialUse === '\\Sent') || l.find(p => p && /^(INBOX[./])?(sent|enviad[oa]s?|itens enviados|sent items|sent messages)$/i.test(String(p.path || '')));
  if (env && env.path && env.path !== 'INBOX') out.push({ caminho: env.path, rotulo: 'Enviados' });
  return out;
}

const pessoa = a => { if (!a) return ''; const n = String(a.name || '').trim(), e = String(a.address || '').trim(); return n && e ? n + ' <' + e + '>' : (n || e); };
export const pessoas = l => (Array.isArray(l) ? l : []).map(pessoa).filter(Boolean).slice(0, 12);

// linha da lista (a partir do envelope do IMAP). "onde" = assunto quando o termo aparece no assunto; senão corpo.
export function itemLista(msg, { caixa, pasta, rotulo, termo } = {}) {
  const env = (msg && msg.envelope) || {}; const assunto = String(env.subject || '(sem assunto)').slice(0, 300);
  const data = env.date ? new Date(env.date) : (msg && msg.internalDate ? new Date(msg.internalDate) : null);
  return { chave: caixa + '|' + (env.messageId || (pasta + ':' + msg.uid)), caixa, pasta, pasta_rotulo: rotulo || pasta, uid: msg.uid,
    data: data && !isNaN(data) ? data.toISOString() : null, assunto, de: pessoa((env.from || [])[0]), para: pessoas(env.to).slice(0, 4),
    onde: termo && semAcento(assunto).includes(semAcento(termo)) ? 'assunto' : 'corpo' };
}

// junta as listas das caixas/pastas: sem repetição, da mais nova para a mais antiga
export function juntar(listas, max = MAX_LISTA) {
  const visto = new Set(); const out = [];
  for (const it of [].concat(...(listas || []))) { if (!it || visto.has(it.chave)) continue; visto.add(it.chave); out.push(it); }
  out.sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
  return out.slice(0, max);
}

export function textoDeHtml(h) {
  return String(h || '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<head[\s\S]*?<\/head>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|blockquote)>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&([a-zA-Z])(acute|grave|circ|tilde|cedil|uml);/g, (_, l, m) => (l + { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', uml: '\u0308' }[m]).normalize('NFC')).replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (e) { return ' '; } })
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
export const corpoTexto = bruto => { const s = String(bruto || ''); return (/<[a-z!][\s\S]*>/i.test(s) ? textoDeHtml(s) : s.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim()).slice(0, MAX_TEXTO); };

// trecho do texto em volta do termo (sem diferenciar acento/maiúscula); vazio se não achar
export function trecho(texto, termo, largura = 200) {
  const t = String(texto || ''), a = semAcento(t), k = semAcento(termo || ''); if (!k) return '';
  const i = a.indexOf(k); if (i < 0) return '';
  const ini = Math.max(0, i - Math.floor(largura / 2)), fim = Math.min(t.length, i + k.length + Math.floor(largura / 2));
  return (ini > 0 ? '…' : '') + t.slice(ini, fim).replace(/\s+/g, ' ').trim() + (fim < t.length ? '…' : '');
}

// partes do e-mail: a de texto a mostrar (html primeiro, senão texto puro) e os nomes dos anexos
export function partes(estrutura) {
  let html = null, plano = null; const anexos = [];
  (function anda(n) { if (!n) return;
    const tipo = String(n.type || '').toLowerCase(); const nome = (n.dispositionParameters && n.dispositionParameters.filename) || (n.parameters && n.parameters.name) || '';
    const anexo = String(n.disposition || '').toLowerCase() === 'attachment' || (!!nome && !/^text\//.test(tipo));
    if (anexo) { if (nome) anexos.push({ nome: String(nome).slice(0, 160), tamanho: Number(n.size) || 0 }); }
    else if (tipo === 'text/html' && !html) html = n.part || '1'; else if (tipo === 'text/plain' && !plano) plano = n.part || '1';
    (n.childNodes || []).forEach(anda); })(estrutura);
  return { parte: html || plano || '1', anexos: anexos.slice(0, 30) };
}

// ── agente: palavras-chave e achados ──
export function limparPalavras(lista) {
  const bruto = Array.isArray(lista) ? lista : String(lista ?? '').split(/[\n;,]+/);
  const visto = new Set(); const out = [];
  for (const p of bruto) { let s; try { s = limparTermo(p); } catch (_) { continue; } s = s.slice(0, 80); const k = semAcento(s); if (visto.has(k)) continue; visto.add(k); out.push(s); if (out.length >= MAX_PALAVRAS) break; }
  return out;
}
export function cfgLimpa(c = {}) {
  return { ligado: c.ligado !== false, palavras: limparPalavras(c.palavras), ...(c.alterado_em ? { alterado_em: String(c.alterado_em).slice(0, 30) } : {}), ...(c.alterado_por ? { alterado_por: String(c.alterado_por).slice(0, 80) } : {}) };
}

// junta os achados desta rodada aos guardados. Um e-mail achado por duas palavras vira uma linha com as duas.
// Devolve { lista, novos } — novos = e-mails que não estavam guardados.
export function juntarAchados(guardados, daRodada, agora = new Date(), max = MAX_ACHADOS) {
  const mapa = new Map(); for (const a of (Array.isArray(guardados) ? guardados : [])) if (a && a.chave) mapa.set(a.chave, { ...a, palavras: [...(a.palavras || [])] });
  let novos = 0; const em = agora.toISOString();
  for (const a of (Array.isArray(daRodada) ? daRodada : [])) { if (!a || !a.chave) continue; const palavra = a.palavra; const ja = mapa.get(a.chave);
    if (ja) { if (palavra && !ja.palavras.some(p => semAcento(p) === semAcento(palavra))) ja.palavras.push(palavra); if (a.onde === 'assunto') ja.onde = 'assunto'; continue; }
    const { palavra: _p, ...resto } = a; mapa.set(a.chave, { ...resto, palavras: palavra ? [palavra] : [], achado_em: em, visto: false }); novos++; }
  const lista = [...mapa.values()].sort((x, y) => String(y.data || '').localeCompare(String(x.data || ''))).slice(0, max);
  return { lista, novos };
}

export function marcarVistos(guardados, chaves) {
  const todas = !Array.isArray(chaves) || !chaves.length; const alvo = new Set(chaves || []);
  return (Array.isArray(guardados) ? guardados : []).map(a => (todas || alvo.has(a.chave) ? { ...a, visto: true } : a));
}

// resumo para a tela do agente: total, não vistos e quantos por palavra
export function resumoAchados(lista, palavras = []) {
  const l = Array.isArray(lista) ? lista : []; const por = palavras.map(p => ({ palavra: p, total: l.filter(a => (a.palavras || []).some(x => semAcento(x) === semAcento(p))).length }));
  return { total: l.length, nao_vistos: l.filter(a => !a.visto).length, por_palavra: por };
}

// horários das rodadas (o cron é em UTC): 8h, 12h, 16h e 20h de Brasília
export const HORARIOS = ['08:00', '12:00', '16:00', '20:00'];
export const CRON = '0 11,15,19,23 * * *';
