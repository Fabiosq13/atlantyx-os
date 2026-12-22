// lib/termo-repetir.js — v3.787: repetir um termo de faturamento nos meses seguintes (regras puras, com teste).
// Pedido do fundador (21/12/2026): criar os termos de um contrato mensal de dez/2026 a dez/2027, já na etapa de Elaboração,
// com os dados do termo pago, menos a nota fiscal. A cópia leva cabeçalho e rateio; NÃO leva nota, pagamento, fatura do QuickBooks nem conciliação.
import { mesDoPeriodo } from './termo-periodo.js';

const NOMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const p2 = n => String(n).padStart(2, '0');
export const mesValido = m => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
export const MAX_MESES = 24;

// lista de meses AAAA-MM, de "de" até "ate", os dois incluídos
export function mesesEntre(de, ate) {
  if (!mesValido(de) || !mesValido(ate)) throw new Error('Informe o mês inicial e o final no formato AAAA-MM.');
  if (ate < de) throw new Error('O mês final vem antes do mês inicial.');
  const out = []; let [a, m] = de.split('-').map(Number);
  while (true) { const k = a + '-' + p2(m); out.push(k); if (k === ate) break; if (out.length >= MAX_MESES) throw new Error('No máximo ' + MAX_MESES + ' meses por vez.'); m++; if (m > 12) { m = 1; a++; } }
  return out;
}
const ultimoDia = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();

// escreve o período do mês novo no MESMO formato do termo de origem
export function periodoDoMes(modelo, mes) {
  if (!mesValido(mes)) throw new Error('Mês inválido: ' + mes);
  const [a, m] = mes.split('-').map(Number), s = String(modelo == null ? '' : modelo).trim(), fim = ultimoDia(a, m);
  const datas = s.match(/\d{1,2}[\/.-]\d{1,2}[\/.-](?:\d{4}|\d{2})(?!\d)/g) || [];
  if (datas.length >= 2) { const sep = (s.match(/\d\s*(a|até|ate|-|–|—)\s*\d{1,2}[\/.-]/i) || [])[1] || 'a'; return '01/' + p2(m) + '/' + a + ' ' + sep + ' ' + p2(fim) + '/' + p2(m) + '/' + a; }
  if (datas.length === 1) { const dia = Math.min(parseInt(datas[0], 10) || 1, fim); return p2(dia) + '/' + p2(m) + '/' + a; }
  if (/(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/i.test(s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))) return NOMES[m - 1] + '/' + a;
  if (/^\d{4}-\d{1,2}/.test(s)) return a + '-' + p2(m);
  return p2(m) + '/' + a;
}

const CAB = ['projeto', 'fase', 'contratante', 'contratada', 'cnpj_fornecedor', 'parcela', 'marco_projeto', 'valor_mensal_sustentacao'];
const EMP = ['empresa', 'contrato', 'ncm', 'centro_custo', 'diferimento', 'valor_total_contrato', 'percentual', 'valor_ja_faturado', 'valor_parcela_anterior', 'valor_parcela', 'saldo_contrato', 'cnpj'];
// campos que NUNCA vão para a cópia: nota fiscal, pagamento, QuickBooks, conciliação, aprovação
export const NAO_COPIA = ['nf_numero', 'nf_valor', 'nf_data', 'nf_status', 'pagamento_status', 'pagamento_data', 'pagamento_obs', 'pagamento_valor', 'qb_invoice_id', 'qb_invoice_doc', 'qb_lancado_em', 'qb_erro', 'conciliado_em', 'conciliado_extrato_id', 'aprovado_em', 'aprovado_por'];

// monta o termo do mês (entrada de termoImportar). O número é dado pelo sistema na criação.
export function copiaDoMes(termo, empresas, mes) {
  if (!termo || !termo.id) throw new Error('Termo de origem não encontrado.');
  const L = (Array.isArray(empresas) ? empresas : []).slice().sort((x, y) => (x.ordem || 0) - (y.ordem || 0)); if (!L.length) throw new Error('O termo de origem não tem rateio por empresa para copiar.');
  const cabecalho = {}; for (const k of CAB) cabecalho[k] = termo[k] == null ? '' : termo[k];
  cabecalho.periodo_medicao = periodoDoMes(termo.periodo_medicao, mes); cabecalho.numero_termo = '';
  return { arquivo_nome: 'repetido do termo ' + (termo.numero_termo || termo.id), cabecalho, empresas: L.map(e => { const o = {}; for (const k of EMP) if (e[k] != null) o[k] = e[k]; return o; }) };
}

// meses que realmente serão criados: tira o mês do próprio termo de origem e os que já têm termo do mesmo projeto
export function planejar(termo, existentes, de, ate) {
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, ''), proj = norm(termo && termo.projeto);
  const ocupados = new Map(); for (const x of (Array.isArray(existentes) ? existentes : [])) { if (!x || x.status === 'cancelado' || norm(x.projeto) !== proj) continue; const m = mesDoPeriodo(x.periodo_medicao); if (m && !ocupados.has(m)) ocupados.set(m, x.numero_termo || x.id); }
  const criar = [], pular = []; for (const m of mesesEntre(de, ate)) { if (ocupados.has(m)) pular.push({ mes: m, motivo: 'já existe o termo nº ' + ocupados.get(m) + ' neste mês' }); else criar.push(m); }
  return { criar, pular };
}
export const mesBR = m => (mesValido(m) ? m.substring(5) + '/' + m.substring(0, 4) : String(m || ''));
