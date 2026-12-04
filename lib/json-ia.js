// v3.704: lê o JSON devolvido pela IA quando ela usa pesquisa na web. Com citações, a resposta chega PARTIDA em vários blocos de
// texto; juntar os blocos com quebra de linha punha um "enter" no meio de uma frase do JSON e a leitura falhava (a análise caía no
// texto padrão). Aqui os blocos são colados sem separador e, se ainda houver caractere de controle dentro de um texto, ele vira espaço.
export function textoDosBlocos(content) { return (content || []).filter(x => x && x.type === 'text').map(x => x.text || '').join(''); }
export function jsonDaIA(texto) {
  const s = String(texto || '').replace(/```json|```/g, ''), i = s.indexOf('{'), j = s.lastIndexOf('}'); if (i < 0 || j <= i) return null;
  const bruto = s.slice(i, j + 1);
  try { return JSON.parse(bruto); } catch (_) {}
  // conserta quebras de linha e tabulações DENTRO de textos entre aspas
  let out = '', dentro = false, esc = false;
  for (const ch of bruto) { if (dentro) { if (esc) { esc = false; out += ch; } else if (ch === '\\') { esc = true; out += ch; } else if (ch === '"') { dentro = false; out += ch; } else out += ch < ' ' ? ' ' : ch; }
    else { if (ch === '"') dentro = true; out += ch; } }
  try { return JSON.parse(out); } catch (_) { return null; }
}
