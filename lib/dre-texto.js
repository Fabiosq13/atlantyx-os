// lib/dre-texto.js — v3.720: o ATLAS das telas financeiras passa a receber a DRE DETALHADA (receitas e despesas conta a conta,
// direto do QuickBooks) e responde com os números no próprio chat, em vez de dizer que não tem acesso ou mandar puxar relatório.
const fmt = n => 'R$ ' + Math.round(Number(n) || 0).toLocaleString('pt-BR');
// a pergunta (ou a tela aberta) é de finanças?
export const pedeFinanceiro = (msg, titulo = '') => /despesa|custo|gasto|extrato|\bdre\b|categoria|fornecedor|folha|sal[aá]rio|imposto|tribut|margem|lucro|preju[ií]zo|resultado|faturamento|receita|caixa|pagamento|or[cç]amento|ebitda|financeir/i.test(String(msg || ''))
  || /financ|investimento|retirada|or[cç]amento|caixa|resultado/i.test(String(titulo || ''));
// ano citado na pergunta ("2025", "ano passado"); sem citação, o ano atual. Só aceita de 5 anos atrás até o ano atual.
export function anoPedido(msg, anoAtual) {
  const t = String(msg || ''), m = t.match(/\b(20\d\d)\b/); let a = m ? Number(m[1]) : /ano passado|ano anterior/i.test(t) ? anoAtual - 1 : anoAtual;
  if (!(a >= anoAtual - 5 && a <= anoAtual)) a = anoAtual; return a;
}
// árvore da DRE (dreArvore) → texto enxuto: grupo, seção e conta com total e % da receita; grupos trazem também os meses
export function dreParaTexto(dre, { lim = 9000, maxNivel = 3 } = {}) {
  if (!dre || !Array.isArray(dre.arvore) || !dre.arvore.length) return '';
  const R = Number(dre.receita_total) || 0, pct = v => R > 0 ? ` (${Math.round(Math.abs(v) / R * 1000) / 10}% da receita)` : '', cols = (dre.colunas || []).filter(c => c !== 'Total');
  const L = [`DRE DETALHADA do QuickBooks, de ${dre.de} a ${dre.ate}, regime de ${dre.metodo} — receita total ${fmt(R)}:`];
  const andar = n => { if (!n || (!n.nome && !n.filhos?.length)) return;
    if (n.nivel === 0) { const meses = cols.length > 1 && (n.valores || []).length > cols.length ? ' · por mês: ' + cols.map((c, i) => `${c} ${fmt(n.valores[i])}`).join(', ') : '';
      L.push(`\n${String(n.nome || '').toUpperCase()}: ${fmt(n.total)}${n.grupo === 'Income' ? '' : pct(n.total)}${meses}`); }
    else if (Math.abs(n.total) >= 1) L.push(`${'  '.repeat(n.nivel - 1)}- ${n.nome}: ${fmt(n.total)}${pct(n.total)}`);
    if (n.nivel < maxNivel) (n.filhos || []).slice().sort((a, b) => Math.abs(b.total) - Math.abs(a.total)).forEach(andar); };
  dre.arvore.forEach(andar);
  let t = L.join('\n'); if (t.length > lim && maxNivel > 1) return dreParaTexto(dre, { lim, maxNivel: maxNivel - 1 });
  return t.length > lim ? t.substring(0, lim) + '\n(lista cortada por tamanho)' : t;
}
export const REGRA_DETALHE = `DETALHE FINANCEIRO: quando houver o bloco "DRE DETALHADA" abaixo, você TEM o extrato de receitas e despesas conta a conta. Responda com esses números aqui mesmo, no chat (lista ou tabela curta, maiores primeiro, com o total e o % da receita). NUNCA diga que não tem acesso às despesas detalhadas, nunca mande o fundador puxar relatório, planilha ou anexo em outro lugar, e não ofereça criar tarefa para alguém buscar um dado que está no bloco. Se o bloco não veio, diga em uma linha o motivo informado e responda com o que há.`;
