// v3.711: separa o corpo do e-mail da assinatura em TEXTO que vem depois do "Atenciosamente" — no HTML ela dá lugar à imagem da assinatura.
// Só corta quando o que vem depois do fecho é curto e tem cara de assinatura (nome, e-mail, site, cargo); senão devolve o corpo inteiro.
export function separarAssinatura(corpo) {
  const t = String(corpo || '').replace(/\r/g, ''), m = /\n[ \t]*(Atenciosamente|Cordialmente|Abra[çc]os?|Sauda[çc][õo]es)[,.]?[ \t]*(\n|$)/i.exec(t);
  if (!m) return { cabeca: t.trimEnd(), tinhaAssinatura: false };
  const fim = m.index + m[0].length, resto = t.slice(fim).trim(), linhas = resto ? resto.split('\n').map(l => l.trim()).filter(Boolean) : [];
  if (linhas.length > 6 || resto.length > 320 || linhas.some(l => l.length > 90 || /[.?!]$/.test(l) && l.split(' ').length > 8)) return { cabeca: t.trimEnd(), tinhaAssinatura: false };
  return { cabeca: t.slice(0, m.index + m[0].length).trimEnd(), tinhaAssinatura: linhas.length > 0 };
}
