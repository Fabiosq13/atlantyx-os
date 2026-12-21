// lib/arr-recorrente.js — v3.784: quais ocorrências da Agenda de Receitas entram no ARR (regra pura, com teste).
// Problema corrigido: o termo/fatura de sustentação SUBSTITUI a mensalidade do mês na agenda (a mensalidade fica "coberta"),
// mas o ARR somava os dois — a mensalidade coberta E o termo (inclusive cada empresa do rateio do termo).
// Regra: cada mês de contrato conta UMA vez. A mensalidade cadastrada conta os 12 meses; o termo que a substituiu fica fora
// (todas as empresas do rateio). Termo de sustentação que não substituiu nenhuma mensalidade continua contando.
// Sustentação coberta por modelo recorrente do QuickBooks fica fora (o modelo do QuickBooks já conta).

export const ehRecorrente = o => !!o && (o.origem === 'sustentacao' || o.origem === 'qb_recorrente' || (o.origem === 'manual' && !!o.recorrencia && o.recorrencia !== 'unica') || (o.origem === 'termo' && !!o._sus));
const mesDe = o => String(o.data_prevista || o.data || '').substring(0, 7);

// devolve { base, fora } — fora = o que deixou de somar, com o motivo (para a tela mostrar)
export function arrSeparar(ocorrencias) {
  const todas = (Array.isArray(ocorrencias) ? ocorrencias : []).filter(o => ehRecorrente(o) && o.status !== 'cancelada');
  const idsSubst = new Set(), nomesSubst = new Set();
  for (const o of todas) {
    if (o.origem === 'termo' && o.substitui) { if (o.ref_id != null) idsSubst.add(String(o.ref_id)); if (o.termo) nomesSubst.add(String(o.termo)); }
    if (o.origem !== 'termo' && o.coberta_por && o.coberta_por.termo) nomesSubst.add(String(o.coberta_por.termo));
  }
  const base = [], fora = [];
  for (const o of todas) {
    if (o.origem === 'termo' && ((o.ref_id != null && idsSubst.has(String(o.ref_id))) || (o.termo && nomesSubst.has(String(o.termo))))) {
      fora.push({ cliente: o.cliente || o.projeto || '—', nome: o.projeto || o.descricao || '', termo: o.termo || null, mes: mesDe(o), valor: Number(o.valor) || 0, motivo: 'termo que é a cobrança de uma mensalidade já contada' + (o.substitui ? ' (' + o.substitui + ')' : '') }); continue; }
    if (o.origem === 'sustentacao' && o.coberta_por && o.coberta_por.recorrente) {
      fora.push({ cliente: o.cliente || o.projeto || '—', nome: o.projeto || o.descricao || '', termo: null, mes: mesDe(o), valor: Number(o.valor) || 0, motivo: 'coberta pelo modelo recorrente do QuickBooks, que já conta' }); continue; }
    base.push(o);
  }
  return { base, fora };
}

// soma por origem, cliente e item, só nos meses pedidos. Cada item traz os meses em que tem valor e a fonte.
export function arrSomar(ocorrencias, meses) {
  const r2 = n => Math.round(n * 100) / 100; const set = new Set(meses || []); const { base, fora } = arrSeparar(ocorrencias);
  const por = { sustentacao: 0, recorrente: 0, quickbooks: 0 }, cli = {}, det = {};
  for (const o of base) { const m = mesDe(o); if (!set.has(m)) continue; const v = Number(o.valor) || 0; if (!v) continue;
    const k = o.origem === 'qb_recorrente' ? 'quickbooks' : o.origem === 'manual' ? 'recorrente' : 'sustentacao'; por[k] = r2(por[k] + v);
    const c = o.cliente || o.projeto || '—'; cli[c] = r2((cli[c] || 0) + v);
    const fonte = o.origem === 'termo' ? 'termo' + (o.termo ? ' ' + o.termo : '') : o.origem === 'manual' ? 'recorrente cadastrada' : o.origem === 'qb_recorrente' ? 'modelo do QuickBooks' : 'sustentação do projeto';
    const dk = c + '|' + (o.projeto || '') + '|' + (o.origem === 'termo' ? 't' : 'm'); const d = (det[dk] = det[dk] || { origem: k, cliente: c, nome: o.projeto || o.descricao || '', valor: 0, meses: [], fonte });
    d.valor = r2(d.valor + v); if (!d.meses.includes(m)) d.meses.push(m); }
  const itens = Object.values(det).map(d => ({ ...d, meses: d.meses.sort() })).sort((a, b) => b.valor - a.valor);
  const foraJanela = fora.filter(f => set.has(f.mes));
  return { total: r2(por.sustentacao + por.recorrente + por.quickbooks), por_origem: por, clientes: Object.entries(cli).map(([cliente, valor]) => ({ cliente, valor })).sort((a, b) => b.valor - a.valor), itens,
    fora: foraJanela, fora_total: r2(foraJanela.reduce((a, f) => a + f.valor, 0)) };
}
