// lib/floresta-resumo.js — leitura do "Resumo SDR Atlantyx" no formato padrão (linhas "Rótulo: valor").
// Válido = tem "Temperatura:" com um valor reconhecido. Fora disso o OS segue interpretando o texto livre com IA (caminho antigo).
export const TEMPERATURAS = ['quente', 'morno', 'frio', 'pausado', 'descartado'];
const ROTULOS = { temperatura: 'temperatura', dor: 'dor', decisor: 'decisor', prazo: 'prazo', interesse: 'interesse', objecao: 'objecao', retorno_em: 'retorno em', porte_informado: 'porte informado', proximo_passo: 'proximo passo', reuniao: 'reuniao', data_reuniao: 'data da reuniao', motivo: 'motivo da ultima mudanca de temperatura' };
const nrm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const iso = v => { const s = String(v || '').trim(); let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0]; m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; };
export function lerResumoSdr(texto) {
  const campos = {}; const mapa = Object.fromEntries(Object.entries(ROTULOS).map(([k, v]) => [v, k]));
  for (const linha of String(texto || '').split(/\r?\n/)) { const i = linha.indexOf(':'); if (i < 1 || i > 60) continue; const k = mapa[nrm(linha.slice(0, i))]; if (!k) continue; campos[k] = linha.slice(i + 1).trim(); }
  const temperatura = nrm(campos.temperatura).split(' ')[0] || ''; const valido = TEMPERATURAS.includes(temperatura);
  const retorno = iso(campos.retorno_em);
  const reuniao = /^(sim|marcad|agendad|confirmad)/.test(nrm(campos.reuniao)) || (/reuni/.test(nrm(campos.proximo_passo)) && /marcad|agendad|confirmad/.test(nrm(campos.proximo_passo)));
  return { valido, temperatura: valido ? temperatura : null, campos: { ...campos, retorno_em: retorno }, reuniao, erro: valido ? null : (campos.temperatura ? 'temperatura "' + campos.temperatura + '" não reconhecida' : 'sem o campo Temperatura') };
}

// v3.675: o lead RESPONDEU no WhatsApp? A IARA grava o resumo mesmo quando ninguém responde (modelo em branco ou "sem resposta"),
// então só conta como resposta quando o resumo traz conteúdo de conversa e não diz que o lead ficou em silêncio.
const SEM_RESPOSTA = /nao respondeu|nao responde|sem resposta|sem retorno|nao houve (resposta|retorno|interacao)|nao retornou|aguardando (resposta|retorno)|ainda nao (respondeu|interagiu)|nao interagiu|sem interacao|nao visualizou|visualizou e nao|mensagem enviada|primeiro contato enviado|abordagem enviada/;
const VAZIO = /^(nao|nao informado|nao identificado|nao se aplica|n a|na|nenhum|nenhuma|sem|sem informacao|desconhecido|indefinido|a confirmar|sim)?$/;
export function leadRespondeu(texto) {
  const t = nrm(String(texto || '').replace(/\[resumo sdr atlantyx\]/i, '')); if (t.length < 25) return false; if (SEM_RESPOSTA.test(t)) return false;
  const r = lerResumoSdr(texto), c = r.campos || {}, cheio = k => { const v = nrm(c[k]); return v.length >= 4 && !VAZIO.test(v); };
  if (r.reuniao) return true;
  const conteudo = ['dor', 'interesse', 'objecao', 'prazo', 'proximo_passo', 'porte_informado'].filter(cheio).length;
  if (r.valido) return ['quente', 'morno'].includes(r.temperatura) ? conteudo >= 1 : conteudo >= 2;   // frio/pausado/descartado só contam com conteúdo real em mais de um campo
  return conteudo >= 1 || /\b(respondeu|disse|informou|pediu|perguntou|confirmou|agradeceu|recusou|tem interesse|quer|prefere)\b/.test(t);   // resumo em texto livre
}
