// lib/termo-periodo.js — v3.753 · mês de competência de um termo de faturamento (função pura)
// O "Período de Medição" é texto livre no modelo ("01/11/2026", "novembro/2026", "11/2026", "01/10/2026 a 31/10/2026", data do Excel em número).
// Serve para o termo RECORRENTE: o mesmo número de termo em meses diferentes NÃO é duplicado.
const MESES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
const ok = (a, m) => a >= 2000 && a <= 2100 && m >= 1 && m <= 12 ? a + '-' + String(m).padStart(2, '0') : null;
const ano4 = a => { const n = parseInt(a, 10); return String(a).length === 2 ? 2000 + n : n; };
export function mesDoPeriodo(txt) {
  const s = String(txt == null ? '' : txt).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); if (!s) return null;
  let m;
  if (/^\d{5}(\.\d+)?$/.test(s)) { const n = parseFloat(s); if (n > 36000 && n < 75000) { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000); return ok(d.getUTCFullYear(), d.getUTCMonth() + 1); } }
  if ((m = s.match(/(\d{4})-(\d{1,2})(?:-\d{1,2})?/))) return ok(+m[1], +m[2]);                       // 2026-11-01
  if ((m = s.match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4}|\d{2})(?!\d)/))) return ok(ano4(m[3]), +m[2]); // 01/11/2026 (dia/mês/ano)
  if ((m = s.match(/(?:^|[^\d])(\d{1,2})[\/.-](\d{4})(?!\d)/))) return ok(+m[2], +m[1]);               // 11/2026
  if ((m = s.match(/(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?\s*(?:\/|de|-)?\s*(\d{4}|\d{2})(?!\d)/))) return ok(ano4(m[2]), MESES[m[1]]);
  return null;
}
// duplicado de verdade = mesmo número e mesmo projeto E (mesmo mês, ou algum dos dois sem mês legível)
export function mesmoTermo(novoPeriodo, existentePeriodo) { const a = mesDoPeriodo(novoPeriodo), b = mesDoPeriodo(existentePeriodo); return !a || !b || a === b; }
