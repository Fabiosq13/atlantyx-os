// lib/post-texto.js — v3.752 · leitura segura da resposta da IA que escreve os posts (funções puras)
// Defeito corrigido: quando a IA devolvia o JSON com uma aspa ou quebra de linha fora do padrão, o sistema aproveitava a resposta inteira como texto
// e o post saía com os campos internos à mostra ("angulo":…, "oferta":…, "imagem":…).
const desescapar = s => String(s).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\t/g, ' ').replace(/\\\\/g, '\\');
const CAMPOS = '(?:angulo|ângulo|oferta|imagem|image|link|comentario)';
// tira do texto qualquer rabo de campos internos que tenha vazado
export function limparVazamento(texto) {
  let t = String(texto || '');
  const re = new RegExp('["”]?\\s*,\\s*\\n?\\s*["“]' + CAMPOS + '["”]\\s*:[\\s\\S]*?(?=\\n\\s*\\n\\s*👉|$)', 'i');
  t = t.replace(re, '');
  t = t.replace(new RegExp('^\\s*["“]' + CAMPOS + '["”]\\s*:.*$', 'gim'), '');          // linhas soltas "campo":"…"
  t = t.replace(/^\s*\{?\s*["“]texto["”]\s*:\s*["“]/i, '').replace(/["”]?\s*\}?\s*$/, m => /[}"”]/.test(m) ? '' : m);
  return t.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
}
export const temVazamento = texto => new RegExp('["“]' + CAMPOS + '["”]\\s*:', 'i').test(String(texto || ''));
// devolve { texto, angulo, oferta, imagem } a partir da resposta bruta; lança erro se não houver post
export function extrairPost(bruto) {
  const s = String(bruto || '').replace(/```json|```/g, '').trim();
  try { const j = JSON.parse(s); if (j && typeof j.texto === 'string' && j.texto.trim().length >= 40) return { ...j, texto: limparVazamento(j.texto) }; } catch (_) {}
  const campo = k => { const m = s.match(new RegExp('"' + k + '"\\s*:\\s*"([\\s\\S]*?)"\\s*(?:,\\s*\\n?\\s*"(?:texto|angulo|oferta|imagem)"\\s*:|\\}\\s*$)', 'i')); return m ? desescapar(m[1]).trim() : ''; };
  let texto = campo('texto');
  if (!texto) texto = limparVazamento(desescapar(s));
  texto = limparVazamento(texto);
  if (texto.length < 40 || /preciso de|não tenho|informa[çc]/i.test(texto.substring(0, 60))) throw new Error('modelo não escreveu o post (resposta: ' + texto.substring(0, 60) + '…)');
  return { texto, angulo: campo('angulo') || 'sem ângulo declarado', oferta: campo('oferta') || '', imagem: campo('imagem') || '' };
}
// corta em palavra inteira (para linhas curtas de arte), sem deixar preposição ou número solto no fim
export function cortarFrase(s, n) {
  let t = String(s || '').trim(); if (t.length <= n) return t;
  t = t.substring(0, n + 1).replace(/\s+\S*$/, '');
  for (let i = 0; i < 3; i++) t = t.replace(/[\s,;:.—–-]+$/, '').replace(/\s+(?:de|da|do|em|e|a|o|por|para|com|no|na|\d+)$/i, '');
  const p = t.lastIndexOf('. '); if (p > n * 0.35 && t.length - p - 2 < 16) t = t.substring(0, p);   // sobrou só um toco depois do ponto: fica a frase inteira anterior
  return t;
}

// ── v3.789: trava de publicação ─────────────────────────────────────────────────────────────────────
// Defeito corrigido (26/12/2026): o post do perfil pessoal do fundador saiu com o formato interno à mostra — { "texto": "…\n\n…" —
// porque a reescrita em 1ª pessoa usava a chamada de IA que sempre devolve JSON e o resultado era publicado como veio.
// defeitoDePublicacao diz o que há de errado num texto (vazio = pode publicar); textoPuro desembrulha; sanearTextoPost conserta ou BLOQUEIA.
export function defeitoDePublicacao(texto) {
  const t = String(texto == null ? '' : texto);
  if (/^\s*[{\[]/.test(t)) return 'começa com chave ou colchete (formato interno)';
  if (/["“](?:texto|text|post|legenda|titulo|título|conteudo|conteúdo|copy)["”]\s*:/i.test(t.substring(0, 300)) || temVazamento(t)) return 'tem nome de campo interno';
  if (/\\n|\\"|\\u[0-9a-f]{4}|\\t/i.test(t)) return 'tem código de quebra de linha ou de aspas à mostra';
  if (/```/.test(t)) return 'tem marcação de código';
  if (/["”]\s*\}\s*$/.test(t)) return 'termina com fecha-chave (formato interno)';
  return '';
}
// tira o texto de dentro de uma resposta que deveria ser só texto mas veio embrulhada em JSON (inteiro ou cortado)
export function textoPuro(bruto) {
  const s = String(bruto == null ? '' : bruto).replace(/```json|```/g, '').trim(); if (!s) return '';
  if (!defeitoDePublicacao(s)) return s;
  try { const j = JSON.parse(s); const v = j && [j.texto, j.text, j.post, j.legenda, j.conteudo, j.copy].find(x => typeof x === 'string' && x.trim()); if (v) return limparVazamento(v);
    const unicos = Object.values(j || {}).filter(x => typeof x === 'string' && x.trim().length >= 40); if (unicos.length === 1) return limparVazamento(unicos[0]); } catch (_) {}
  try { return extrairPost(s).texto; } catch (_) {}
  const m = s.match(/^\{\s*["“](?:texto|text|post|legenda|conteudo|copy)["”]\s*:\s*["“]([\s\S]*)$/i);
  return limparVazamento(desescapar(m ? m[1] : s).replace(/["”]\s*\}?\s*$/, '')).trim();
}
// usado em TODO envio de post: devolve o texto limpo, ou lança erro e a publicação não acontece
export function sanearTextoPost(texto) {
  const d = defeitoDePublicacao(texto); if (!d) return String(texto);
  const t = textoPuro(texto); if (t && t.length >= 20 && !defeitoDePublicacao(t)) return t;
  throw new Error('Publicação bloqueada: o texto do post ' + d + '. Abra o post, corrija o texto e publique de novo.');
}
