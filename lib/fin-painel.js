// lib/fin-painel.js — v3.757 · PAINEL BI do Dashboard Financeiro (cópia no padrão "filtros à esquerda + grade de gráficos")
// Contas puras sobre a DRE em árvore do QuickBooks (api/financeiro.js dreArvore): ranking de despesas por conta, variação
// contra o período anterior e despesas mês a mês. Sem acesso a banco nem a rede — testado em tests/fin-painel.test.js.
export const GRUPOS_DESP = { COGS: 'Custos diretos', Expenses: 'Despesas operacionais', OtherExpenses: 'Outras despesas' };
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;

// período imediatamente anterior, com o mesmo número de dias (para a coluna "% variação")
export function periodoAnterior(de, ate) {
  const a = Date.parse(de + 'T12:00:00Z'), b = Date.parse(ate + 'T12:00:00Z'); if (!isFinite(a) || !isFinite(b) || b < a) return null;
  const dias = Math.round((b - a) / 864e5) + 1, iso = t => new Date(t).toISOString().slice(0, 10);
  return { de: iso(a - dias * 864e5), ate: iso(a - 864e5), dias };
}
// janela de 12 meses fechando no mês de "ate" (para as barras mês a mês)
export function janela12(ate) {
  const [y, m] = String(ate).split('-').map(Number); if (!y || !m) return null;
  const ini = new Date(Date.UTC(y, m - 12, 1)), fim = new Date(Date.UTC(y, m, 0));
  return { de: ini.toISOString().slice(0, 10), ate: fim.toISOString().slice(0, 10) };
}
// contas-folha de despesa da árvore (uma linha por conta do plano de contas)
export function folhasDespesa(arvore) {
  const out = [];
  const anda = (no, grupo) => { if (!no) return;
    if (no.tipo === 'conta') { if (no.nome) out.push({ nome: String(no.nome), conta_id: no.conta_id || null, grupo, total: r2(no.total), valores: (no.valores || []).map(r2) }); return; }
    (no.filhos || []).forEach(f => anda(f, grupo)); };
  for (const g of Array.isArray(arvore) ? arvore : []) if (g && GRUPOS_DESP[g.grupo]) anda(g, g.grupo);
  return out;
}
const chave = c => c.conta_id ? 'id:' + c.conta_id : 'n:' + c.nome.toLowerCase();
// ranking do período: valor, participação no total e variação contra o período anterior
export function rankingDespesas(arvoreAtual, arvoreAnterior) {
  const A = folhasDespesa(arvoreAtual).filter(c => c.total), ant = new Map(folhasDespesa(arvoreAnterior).map(c => [chave(c), c.total]));
  const total = r2(A.reduce((s, c) => s + c.total, 0));
  const itens = A.map(c => { const p = ant.get(chave(c)); return { nome: c.nome, conta_id: c.conta_id, grupo: c.grupo, grupo_nome: GRUPOS_DESP[c.grupo], valor: c.total,
    pct: total > 0 ? Math.round(c.total / total * 1000) / 10 : null, anterior: p == null ? null : p, var_pct: p ? Math.round((c.total / p - 1) * 1000) / 10 : null, nova: p == null || p === 0 }; })
    .sort((x, y) => y.valor - x.valor);
  const por_grupo = Object.keys(GRUPOS_DESP).map(g => ({ grupo: g, nome: GRUPOS_DESP[g], valor: r2(itens.filter(i => i.grupo === g).reduce((s, i) => s + i.valor, 0)) }));
  const totalAnt = r2([...ant.values()].reduce((s, v) => s + v, 0));
  return { total, total_anterior: totalAnt, var_pct: totalAnt ? Math.round((total / totalAnt - 1) * 1000) / 10 : null, itens, por_grupo };
}
// despesas mês a mês (soma dos grupos de despesa por coluna da DRE; a coluna "Total" fica de fora)
export function despesasPorMes(dre) {
  const cols = (dre && dre.colunas) || [], arv = (dre && dre.arvore) || [];
  const grupos = arv.filter(g => g && GRUPOS_DESP[g.grupo]), rec = arv.find(g => g && g.grupo === 'Income');
  return cols.map((c, i) => ({ c, i })).filter(x => !/^total$/i.test(String(x.c))).map(({ c, i }) => ({ mes: String(c), despesas: r2(grupos.reduce((s, g) => s + (Number(g.valores?.[i]) || 0), 0)), receita: r2(rec?.valores?.[i]),
    por_grupo: Object.fromEntries(grupos.map(g => [g.grupo, r2(g.valores?.[i])])) }));
}
