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
