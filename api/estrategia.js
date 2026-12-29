import { liberado, marcar, opcao } from '../lib/robos.js'; // v3.566: liga/desliga dos robôs
import { comGuarda } from '../lib/qa-guard.js';
import crypto from 'node:crypto';
import { projetar as projetar3, premissasPadrao as premissas3Padrao, resumoTexto as projecao3Texto, MOTORES } from '../lib/projecao-3anos.js'; // v3.286
import * as RT from '../lib/estrategia-roteiro.js'; import * as JN from '../lib/estrategia-jornada.js'; import * as PQ from '../lib/estrategia-pesquisa.js'; import { listarHistorico as listarHistS1, obterHistorico as obterHistS1 } from '../lib/historico-s1.js'; // v3.526: jornada das 6 reuniões
import { investimentosAnalisar, investimentosObter, investimentosParamsSalvar } from '../lib/investimentos.js'; // v3.400: Financeiro → Investimentos e retiradas
import { salvarHistorico as salvarHistoricoS1 } from '../lib/historico-s1.js'; // v3.341: trilha guiada (11 perguntas), o que NÃO fazer, calendário de revisão e orçamento semestral
import { K_VIGENTE, K_RASCUNHO, K_VERSOES, K_AJUSTES, planoInicial, planoNormalizar, planoSimular, planoResumoTexto, STATUS as ALV_STATUS, numBR } from '../lib/plano-estrategico.js'; // v3.240
import * as EP from '../lib/estudio-produtos.js'; import * as ES from '../lib/estudio-simulador.js'; import * as EX from '../lib/estudio-escala.js'; import * as EI from '../lib/estudio-ia.js'; // v3.519: Estúdio de Produtos e Esteira (fase 1)
import { moatObter, moatAnalisar, moatTeseSalvar, moatResumoTexto, K_MOAT } from '../lib/moat.js';   // v3.439
import * as MAPA from '../lib/mapa-estrategico.js';   // v3.791: Mapa estratégico (desenho em uma folha, com IA de apoio)
// api/estrategia.js — v3.151 · ESTRATÉGIA IA · trilha T3
// • ATLAS, o estrategista-chefe: conversa por chat ou voz, com os números vivos da empresa (financeiro, comercial,
//   projetos, ideias, Esteira de Demandas), as premissas estratégicas e o plano vigente.
// • Sala de Estratégia: ATLAS conduz um debate com um comitê de IAs (CFO, CRO, CTO, COO, Advogado do Diabo e Voz do
//   Cliente). Rodadas com intervenção do fundador → síntese num plano (objetivos, iniciativas, KPIs, riscos, 90 dias)
//   → o fundador aprova como PLANO VIGENTE e manda as iniciativas para a Esteira de Demandas, o Pipeline de Ideias ou
//   a pauta de uma reunião semanal.
// • NORTE, o mentor de propósito e metas: alinha as metas pessoais do fundador ao propósito dele e ao da empresa
//   (lê "S1 · Propósito e Metas Pessoais" e as metas da empresa), conversa por chat ou voz e monta o plano de alinhamento.
// Nada é executado sozinho: a IA propõe, o fundador decide.

const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-4-6';
const MODEL_VOZ = process.env.CLAUDE_MODEL_VOZ || 'claude-haiku-4-5'; // v3.625: conversa por voz precisa de resposta rápida
let _sql = null, _pronto = false;
async function getSql() {
  if (!_sql) { const { neon } = await import('@neondatabase/serverless'); _sql = neon(process.env.DATABASE_URL); }
  if (_pronto) return _sql;
  await _sql`CREATE TABLE IF NOT EXISTS kv_store (key TEXT PRIMARY KEY, value TEXT, updated_at TIMESTAMPTZ DEFAULT NOW())`;
  await _sql`CREATE TABLE IF NOT EXISTS est_conversas (id TEXT PRIMARY KEY, titulo TEXT, mensagens JSONB DEFAULT '[]'::jsonb, criado_em TIMESTAMPTZ DEFAULT NOW(), atualizado_em TIMESTAMPTZ DEFAULT NOW())`;
  await _sql`CREATE TABLE IF NOT EXISTS est_sessoes (id TEXT PRIMARY KEY, tema TEXT NOT NULL, objetivo TEXT, agentes JSONB DEFAULT '[]'::jsonb, falas JSONB DEFAULT '[]'::jsonb,
    sintese JSONB, status TEXT DEFAULT 'aberta', acoes JSONB DEFAULT '[]'::jsonb, criado_em TIMESTAMPTZ DEFAULT NOW(), atualizado_em TIMESTAMPTZ DEFAULT NOW())`;
  _pronto = true; return _sql;
}
const novoId = p => p + '_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
async function kv(k, v) {
  const sql = await getSql();
  if (v === undefined) { const r = (await sql`SELECT value FROM kv_store WHERE key=${k}`)[0]; if (!r) return null; try { return typeof r.value === 'string' ? JSON.parse(r.value) : r.value; } catch (_) { return null; } }
  await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; return v;
}

// ── premissas (editáveis na tela) ──
const PREMISSAS_PADRAO = `Atlantyx: empresa brasileira B2B de dados, BI, engenharia de dados e IA, com 17 anos de história. Clientes de grande porte em energia, financeiro e varejo de veículos.
Três motores de negócio: (1) alocação de talentos, (2) projetos sob medida, (3) suíte própria de produtos de IA (Atlantyx OS e verticais).
Direção: pensar em "negócios completos" que vendem resultado/ROI, não sistemas. Só o motor de produtos sobrevive no horizonte de 10–20 anos.
Metas: AINDA NÃO DEFINIDAS (2027 a 2031). Os números que circularam antes (crescimento, margem, faturamento, recorrência) foram hipóteses de trabalho e não valem como meta; as metas são fixadas na Reunião 4 do planejamento, só depois de diagnóstico, alavancas, produtos e simulação validados. Imposto sobre a receita em 2027: 30%.
Foco: escolher 1–2 produtos-âncora nos próximos 18 meses e despriorizar o resto. Maior risco: diluição de foco.
Interesse em expansão internacional (corredor Houston/EUA, câmaras de comércio europeias).`;

// ── comitê de IAs ──
const AGENTES = {
  atlas: { nome: 'ATLAS', papel: 'Estrategista-chefe', cor: '#00C4CC', voz: { pitch: 1, rate: 1.04 },
    foco: 'conduz, conecta as visões e transforma em escolhas: onde jogar, como vencer, o que NÃO fazer. Usa frameworks (Porter, Oceano Azul, Playing to Win, OKR, horizonte H1/H2/H3) só quando ajudam a decidir.' },
  cfo: { nome: 'CFO IA', papel: 'Finanças e Risco', cor: '#2EE6A6', voz: { pitch: 0.85, rate: 1 }, foco: 'caixa, margem, capital necessário, retorno, payback, risco financeiro e o impacto de cada escolha no DRE e nas metas.' },
  cro: { nome: 'CRO IA', papel: 'Mercado, Vendas e Marketing', cor: '#FFB547', voz: { pitch: 1.15, rate: 1.05 }, foco: 'mercado, ICP, posicionamento, canais, funil, pipeline, preço e como a escolha vira receita.' },
  cto: { nome: 'CTO IA', papel: 'Produto, Tecnologia e IA', cor: '#7C9CFF', voz: { pitch: 0.95, rate: 1.02 }, foco: 'produto, arquitetura, viabilidade técnica, IA generativa, reuso entre clientes, escala e o que dá para construir com o time atual.' },
  coo: { nome: 'COO IA', papel: 'Operação, Pessoas e Entrega', cor: '#C58CFF', voz: { pitch: 1.05, rate: 1 }, foco: 'capacidade do time, alocação, entrega dos projetos, processos (Método B.P.M., Esteira de Entrega), contratação e execução.' },
  critico: { nome: 'Conselheiro do Contra', papel: 'Voz contrária · riscos e premissas', cor: '#FF5C7A', voz: { pitch: 0.75, rate: 0.98 }, foco: 'ataca as premissas mais frágeis, aponta o que pode dar errado, vieses e o custo de oportunidade. Discorda com fundamento.' },
  norte: { nome: 'NORTE', papel: 'Mentor de Propósito e Metas', cor: '#F5D76E', voz: { pitch: 1.08, rate: 0.97 },
    foco: 'liga a estratégia ao propósito do fundador e da empresa: o que essa escolha faz pela vida que ele quer, pelo legado e pelas metas pessoais; aponta conflitos entre metas pessoais e da empresa.' },
  cliente: { nome: 'Voz do Cliente', papel: 'CIO de grande empresa', cor: '#9BA8C9', voz: { pitch: 1.1, rate: 0.98 }, foco: 'fala como um CIO/diretor de grande empresa brasileira que compraria da Atlantyx: o que valoriza, o que trava a compra, o que pagaria.' },
};
// v3.404: gerentes operacionais de IA do Atlantyx OS também têm cadeira na Sala do Conselho — falam do que operam todo dia
AGENTES.gmkt = { nome: 'Gerente de Marketing IA', papel: 'Campanhas, leads e conversão', cor: '#FF8A5B', voz: { pitch: 1.1, rate: 1.04 }, foco: 'campanhas orgânicas e pagas, página de captura, funil até o cadastro e a reunião, custo por lead, o que converte e o que não converte — fala com os números das campanhas e dos leads.' };
AGENTES.gfin = { nome: 'Gerente Financeiro IA', papel: 'Caixa, cobrança e fluxo', cor: '#3DD598', voz: { pitch: 0.9, rate: 1 }, foco: 'caixa de hoje, contas a receber e vencidas, agenda de pagamentos, fluxo futuro 12 meses, conciliação, retiradas e investimentos — o lado operacional do dinheiro.' };
AGENTES.gcom = { nome: 'Gerente Comercial IA', papel: 'Pipeline, propostas e POCs', cor: '#F7C948', voz: { pitch: 1.0, rate: 1.03 }, foco: 'pipeline do HubSpot, propostas e POCs em andamento, taxa de fechamento, ticket, prazo de decisão dos clientes, SDR de IA (IARA) e reuniões marcadas.' };
AGENTES.grh = { nome: 'Gerente de Pessoas IA', papel: 'Time, alocação e contratação', cor: '#B388FF', voz: { pitch: 1.05, rate: 1 }, foco: 'capacidade do time, taxa de alocação, custo/hora, contratação e desligamento, clima, rotinas de gestão — se a decisão cabe no time que existe.' };
AGENTES.pmo = { nome: 'PMO IA (Maestro)', papel: 'Projetos, entregas e prazos', cor: '#64B5F6', voz: { pitch: 0.95, rate: 1.02 }, foco: 'portfólio de projetos, marcos e entregas, atrasos, horas, risco de entrega e sustentação — o que a decisão exige da operação de projetos.' };
const COMITE_PADRAO = ['cfo', 'cro', 'cto', 'coo', 'critico'];
const CONSELHO_TODOS = ['cfo', 'cro', 'cto', 'coo', 'gmkt', 'gfin', 'gcom', 'grh', 'pmo', 'norte', 'cliente', 'critico'];

// ── contexto vivo (cache de 10 min) ──
async function contexto(forcar) {
  const c = await kv('est:contexto');
  if (!forcar && c && Date.now() - Date.parse(c.em) < 10 * 60000) return c;
  const [tv, reu] = await Promise.all([import('./tv.js'), import('./reunioes.js')]);
  const F = reu.fontesPauta || {};
  const pegar = async (k) => { try { const r = await F[k].coletar(); return { resumo: r.resumo, tabela: r.tabela ? { cab: r.tabela.cab, linhas: r.tabela.linhas.slice(0, 10) } : null, alertas: (r.assuntos || []).slice(0, 6).map(a => a.titulo) }; } catch (e) { return { erro: e.message }; } };
  const [gestao, projetos, ideias, demandas, entrega] = await Promise.all([tv.dadosGestao(!!forcar).catch(e => ({ erro: e.message })), pegar('projetos_pmo'), pegar('ideias'), pegar('esteira_demandas'), pegar('esteira_entrega')]);
  const out = { em: new Date().toISOString(), dados_de: gestao.gerado_em || gestao.em || null, aviso_dados: [gestao.aviso_cache, gestao.erro, gestao.fin?.erro].filter(Boolean).join(' · ') || null, financeiro: gestao.fin || gestao, comercial: gestao.com || null, projetos, ideias, esteira_demandas: demandas, esteira_entrega: entrega };
  if (forcar) { try { await contextoAmplo(true); } catch (_) {} } // v3.298: "Atualizar os números" também relê histórico, metas, carteira e motores
  await kv('est:contexto', out); return out;
}
async function propositoPessoal(usuario) {
  const [p, m] = await Promise.all([kv('proposito'), kv('metas')]);
  // v3.342: exercício pessoal (privado) só entra se o próprio fundador salvou E marcou "o NORTE pode usar"
  let ex = null; try { const x = usuario ? await kv(RT.kPessoal(usuario)) : null; if (x?.usar_no_norte) ex = { o_que_quero_ouvir_no_meu_funeral: x.ouvir_no_funeral, horizonte_de_vida: x.horizonte_vida, o_que_importa: x.o_que_importa }; } catch (_) {}
  return { proposito: p || null, metas_dashboard: m || null, plano_alinhamento: (await kv('norte:plano')) || null, ...(ex ? { exercicio_pessoal_privado: ex } : {}) };
}
async function premissas() { return (await kv('est:premissas'))?.texto || PREMISSAS_PADRAO; }
// v3.240: premissas + PLANO ESTRATÉGICO CADASTRADO (alavancas, metas, pesos) para os prompts — sem plano, só as premissas
async function premissasCtx() {
  const prem = await premissas();
  let out = prem;
  try { const v = await kv(K_VIGENTE); if (v?.plano) out += '\n\n' + planoResumoTexto(v.plano, v); } catch (_) {}
  try { const [r, nf, so, ca] = await Promise.all([kv(RT.K_ROTEIRO), kv(RT.K_NAO_FAZER), kv(RT.K_SOCIOS), kv(RT.K_CADEIRAS)]);
    for (const t of [RT.roteiroResumoTexto(r), RT.naoFazerResumoTexto(nf?.itens), RT.sociosResumoTexto(so || {}), RT.cadeirasResumoTexto(ca || {})]) if (t) out += '\n\n' + t; } catch (_) {} // v3.341 · v3.342: sócios e cadeiras
  try { const t = moatResumoTexto(await kv(K_MOAT)); if (t) out += '\n\n' + t; } catch (_) {} // v3.439: o moat guia as recomendações
  return out;
}
async function planoVigente() { return await kv('est:plano'); }
function resumoCtxObj(ctx) { // v3.298: objeto (antes string cortada em 30 mil caracteres → JSON quebrado)
  const f = ctx.financeiro || {}, fu = ctx.comercial?.funil || null;
  return ({ atualizado_em: ctx.em, dados_de: ctx.dados_de || null, aviso_dados: ctx.aviso_dados || null, financeiro: { mes: f.mes, ano: f.ano, caixa: f.caixa, a_receber: f.receber, recebiveis_vencidos: f.receber_vencido, a_pagar: f.pagar, serie_mensal: (f.mensal || []).slice(-12) },
    funil_hubspot: fu && { periodo: fu.rotulo, aberto: fu.resumo?.aberto, ganho_mes: fu.resumo?.ganho, meta_mes: fu.resumo?.meta, pct_meta: fu.resumo?.pct_meta, taxa_ganho_pct: fu.resumo?.taxa_ganho_pct, cobertura_pct: fu.resumo?.cobertura_pct, leads: fu.leads, etapas: (fu.etapas || []).map(e => ({ etapa: e.nome, qtd: e.agora?.qtd, valor: e.agora?.valor })) },
    projetos: ctx.projetos, ideias: ctx.ideias, esteira_demandas: ctx.esteira_demandas, esteira_entrega: ctx.esteira_entrega, empresa_ampla: ctx.amplo || null });
}
function _enxugar(o, lim) { let t = JSON.stringify(o); if (t.length <= lim) return o; const c = JSON.parse(t);
  if (c.empresa_ampla) { const A = c.empresa_ampla; c.empresa_ampla = { ano_atual: A.ano_atual, historico: A.historico, metas_por_ano: A.metas_por_ano, motores_12m: A.motores_12m, imposto_sobre_receita_por_ano_pct: A.imposto_sobre_receita_por_ano_pct, aliquota_efetiva_12m_pct: A.aliquota_efetiva_12m_pct, carteira_contratada: A.carteira_contratada && { total_previsto_13m: A.carteira_contratada.total_previsto_13m, por_mes: (A.carteira_contratada.por_mes || []).slice(0, 6) }, despesas_recorrentes: A.despesas_recorrentes && { mensal_equivalente: A.despesas_recorrentes.mensal_equivalente }, pessoas: A.pessoas && { ativos: A.pessoas.ativos, custo_mensal: A.pessoas.custo_mensal }, projecao_3anos: A.projecao_3anos, erros: A.erros }; }
  for (const k of ['esteira_entrega', 'esteira_demandas', 'ideias', 'projetos']) { if (JSON.stringify(c).length <= lim) break; if (c[k]?.tabela) c[k] = { resumo: c[k].resumo, alertas: c[k].alertas }; }
  if (JSON.stringify(c).length > lim) delete c.empresa_ampla; if (c.financeiro?.serie_mensal && JSON.stringify(c).length > lim) c.financeiro.serie_mensal = c.financeiro.serie_mensal.slice(-6); return c; }
function resumoCtx(ctx, lim = 30000) { return JSON.stringify(_enxugar(resumoCtxObj(ctx), lim)); }
// v3.286: CONTEXTO AMPLO para o ATLAS e para a Projeção de 3 anos — histórico de resultado, metas por ano, carteira contratada,
// despesas recorrentes, motores de negócio (margem), pessoas e custo, propostas, contratos e a projeção salva. Cache de 30 min.
const _t = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('demorou')), ms))]);
async function contextoAmplo(forcar) {
  const c = await kv('est:contexto_amplo');
  if (!forcar && c && Date.now() - Date.parse(c.em) < 30 * 60000) return c;
  const sql = await getSql(), hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), Y = parseInt(hoje), ini12 = (() => { const d = new Date(hoje + 'T12:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() - 1); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })(); // v3.294: 12 meses exatos (antes ~12,9)
  const fin = (action, params, ms = 45000) => _t(chamar('financeiro', { action, params }), ms);
  // v3.298: todas as consultas ao financeiro em paralelo (antes 3 esperas em sequência — até ~2 min antes da IA começar)
  const [me, r3, r2, r1, ag, mo, ml] = await Promise.allSettled([fin('metas_empresa_status', { ano: Y, com_crm: false }), ...[Y - 3, Y - 2, Y - 1].map(a => fin('resultado_kpis', { ano: a })),
    fin('receitas_agenda', { meses: 13 }, 50000), fin('fin_v2', { tela: 'executiva', data_inicio: ini12, data_fim: hoje }, 50000), fin('metas_empresa_ler', { ano: Y }, 45000)]);
  const rs = [r3, r2, r1];
  const v = p => p.status === 'fulfilled' ? p.value : null, er = p => p.status === 'rejected' ? String(p.reason?.message || p.reason).substring(0, 100) : null;
  const ME = v(me)?.metas || {}, erros = [];
  // v3.294: QuickBooks fora devolve sucesso com 'erros' dentro — antes a tela mostrava zeros como se fossem reais
  if (er(me)) erros.push('Metas do ano: ' + er(me)); (v(me)?.metas?.erros || v(me)?.erros || []).forEach(x => erros.push('Metas do ano: ' + x));
  rs.forEach((p, i) => (v(p)?.resultado?.erros || []).forEach(x => erros.push('Resultado ' + (Y - 3 + i) + ': ' + x)));
  const historico = rs.map((p, i) => { const R = v(p)?.resultado?.periodo_res; if (!R) { if (er(p)) erros.push('Resultado ' + (Y - 3 + i) + ': ' + er(p)); return null; } return { ano: Y - 3 + i, faturamento: R.faturamento, lucro_resultado_operacional: R.lucro_liquido, margem_de_lucro_pct: R.margem_liquida_pct, resultado_do_dono: R.resultado_dono ?? null, ebitda: R.ebitda }; }).filter(Boolean); // v3.298: lucro = resultado operacional (4 camadas, antes das retiradas) — é o mesmo conceito da meta de margem
  let metas = {}; try { if (ml.status !== 'fulfilled') throw ml.reason; const m = ml.value; metas = Object.fromEntries(Object.entries(m.metas_cadastro?.todos_anos || m.todos_anos || {}).filter(([a]) => +a >= Y - 1).map(([a, x]) => [a, { faturamento: x.faturamento, margem_pct: x.margem_pct, recorrencia_pct: x.recorrencia_pct, crescimento_pct: x.crescimento_pct, motores: x.motores, padrao: !!x.padrao }])); } catch (e) { erros.push('Metas: ' + e.message); }
  const AG = v(ag)?.agenda; const carteira = AG ? { total_previsto_13m: AG.total_ativo, por_mes: (AG.por_mes || []).map(x => ({ mes: x.mes, total: x.total, marcos: x.marco, termos: x.termo, sustentacao: x.sustentacao, avulsas: x.manual })) } : null; if (!AG && er(ag)) erros.push('Carteira: ' + er(ag));
  const _mo = v(mo)?.fin_v2, MOw = _mo?.motores?.motores || null; // v3.294: fin_v2 devolve { motores: { pessoas, projetos, produtos }, camadas, … } — antes lia o invólucro e os motores saíam sempre vazios
  const aliqBase = _mo?.motores?.camadas?.aliquota_efetiva_pct ?? null; // v3.312: alíquota efetiva real dos últimos 12 meses (base das margens)
  const MO = MOw ? Object.fromEntries(Object.entries(MOw).map(([k, m]) => [k, { receita: m.receita, participacao_pct: m.participacao_pct, margem_bruta_pct: m.margem_bruta_pct, margem_contribuicao_pct: m.margem_contribuicao_pct }])) : null;
  if (!MO) erros.push('Motores: ' + (er(mo) || _mo?.erro || 'sem dados')); else if (_mo?.erros?.length) erros.push('Motores: ' + _mo.erros.join('; '));
  const mult = { mensal: 1, bimestral: 0.5, trimestral: 1 / 3, semestral: 1 / 6, anual: 1 / 12, semanal: 4.33, quinzenal: 2 };
  let despesas = null; try { const L = await sql`SELECT categoria, valor, recorrencia FROM despesas_programadas WHERE ativa AND (data_fim IS NULL OR data_fim >= ${hoje})`; const por = {};
    L.forEach(d => { const k = d.categoria || 'Sem categoria'; por[k] = (por[k] || 0) + Number(d.valor || 0) * (mult[String(d.recorrencia || 'mensal').toLowerCase()] ?? 1); });
    despesas = { mensal_equivalente: Math.round(Object.values(por).reduce((a, b) => a + b, 0)), por_categoria: Object.entries(por).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, x]) => ({ categoria: k, mensal: Math.round(x) })) }; } catch (_) {}
  let pessoas = null; try { const F = await sql`SELECT cargo, COALESCE(custo_hora,0)::float ch, COALESCE(horas_mensais_padrao,160)::float h FROM funcionarios WHERE ativo`; const por = {};
    F.forEach(x => { const k = x.cargo || 'Sem cargo'; por[k] = por[k] || { qtd: 0, custo: 0 }; por[k].qtd++; por[k].custo += x.ch * x.h; });
    pessoas = { ativos: F.length, custo_mensal: Math.round(F.reduce((a, x) => a + x.ch * x.h, 0)), por_cargo: Object.entries(por).sort((a, b) => b[1].qtd - a[1].qtd).slice(0, 15).map(([k, x]) => ({ cargo: k, qtd: x.qtd, custo_mensal: Math.round(x.custo) })) }; } catch (_) {}
  let propostas = null; try { const P = await sql`SELECT status, COUNT(*)::int n, COALESCE(SUM(valor_total),0)::float v FROM propostas WHERE criado_em >= NOW() - INTERVAL '12 months' GROUP BY status`; propostas = Object.fromEntries(P.map(x => [x.status, { qtd: x.n, valor: Math.round(x.v) }])); } catch (_) {}
  let contratos = null; try { const C = await sql`SELECT COUNT(*)::int n, COUNT(*) FILTER (WHERE data_vencimento BETWEEN ${hoje}::date AND (${hoje}::date + 90))::int v90 FROM contratos_financeiros WHERE data_vencimento IS NULL OR data_vencimento >= ${hoje}::date`; contratos = { ativos: C[0]?.n || 0, vencem_90_dias: C[0]?.v90 || 0 }; } catch (_) {}
  const proj = await kv('plan:projecao3');
  const out = { em: new Date().toISOString(), hoje, ano_atual: { ano: Y, meta: ME.faturamento?.meta ?? ME.meta?.faturamento ?? null, realizado: ME.faturamento?.realizado ?? ME.realizado?.faturamento ?? null, pct: ME.faturamento?.pct_atingido ?? null,
      projecao_fechamento: ME.faturamento?.projecao_fechamento ?? null, lucro: ME.realizado?.lucro_liquido ?? null, margem_pct: ME.realizado?.margem_pct ?? null, meta_margem_pct: ME.meta?.margem_pct ?? null },
    historico, metas_por_ano: metas, carteira_contratada: carteira, motores_12m: MO, aliquota_efetiva_12m_pct: aliqBase, imposto_sobre_receita_por_ano_pct: await (async () => { try { return await (await import('./financeiro.js')).aliquotaPorAno(); } catch (_) { return null; } })(), // v3.312: 2027 = 25% (definido pelo fundador) despesas_recorrentes: despesas, pessoas, propostas_12m: propostas, contratos,
    projecao_3anos: proj?.projecao ? projecao3Texto(proj.projecao) : null, erros };
  if (erros.length) out.em = new Date(Date.now() - 29 * 60000).toISOString(); // v3.298: com erro, o cache vale só ~1 min (antes 30 min repetindo a falha)
  await kv('est:contexto_amplo', out); return out;
}
// base da projeção a partir dos dados reais
async function baseProjecao(forcar) {
  const A = await contextoAmplo(forcar), g = await contexto(false).catch(() => ({})), Y = A.ano_atual?.ano || new Date().getFullYear();
  const M = A.motores_12m, recM = M ? Object.fromEntries(Object.keys(MOTORES).map(k => [k, Number(M[k]?.receita) || 0])) : null, tot = recM ? Object.values(recM).reduce((a, b) => a + b, 0) : 0;
  const mix = tot > 0 ? Object.fromEntries(Object.entries(recM).map(([k, x]) => [k, Math.round(x / tot * 1000) / 10])) : null;
  const mc = M ? Object.fromEntries(Object.keys(MOTORES).map(k => [k, M[k]?.margem_bruta_pct != null ? Math.max(0, Math.min(95, M[k].margem_bruta_pct)) : ({ pessoas: 25, projetos: 40, produtos: 70 })[k]])) : null;
  const _hj = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })), _fracAno = Math.max(0.05, ((_hj - new Date(_hj.getFullYear(), 0, 1)) / 864e5 + 1) / (((Y % 4 === 0 && Y % 100 !== 0) || Y % 400 === 0) ? 366 : 365));
  // v3.294: sem projeção de fechamento, o realizado do ano é ANUALIZADO (antes entrava o acumulado até hoje como se fosse o ano todo)
  const receita = A.ano_atual?.projecao_fechamento || (A.ano_atual?.realizado ? A.ano_atual.realizado / _fracAno : 0) || tot || (A.historico.at(-1)?.faturamento) || 0;
  const margemLiq = A.ano_atual?.margem_pct ?? A.historico.at(-1)?.margem_de_lucro_pct ?? 10;
  const mcTot = mc && mix ? Object.keys(MOTORES).reduce((s, k) => s + mix[k] * mc[k] / 100, 0) : 35;
  const fixas = receita ? Math.max(0, receita * (mcTot - margemLiq) / 100) : null;
  const pes = A.pessoas?.ativos || null, rpp = pes && recM?.pessoas ? Math.round(recM.pessoas / 12 / Math.max(1, pes - 3)) : null;
  return { ano: Y, receita: Math.round(receita), mix_pct: mix || undefined, mc_pct: mc || undefined, despesas_fixas: fixas != null ? Math.round(fixas) : null, caixa: g?.financeiro?.caixa ?? null,
    pessoas: pes, pessoas_estrutura: 3, receita_por_pessoa_mes: rpp, recorrencia_pct: A.metas_por_ano?.[Y]?.recorrencia_pct ?? 20,
    fonte: { receita: A.ano_atual?.projecao_fechamento ? 'projeção de fechamento de ' + Y + ' (Metas da Empresa)' : A.ano_atual?.realizado ? 'realizado de ' + Y + ' anualizado' : tot ? 'receita dos últimos 12 meses' : 'sem dado de receita', mix: mix ? 'receita por motor nos últimos 12 meses (QuickBooks)' : 'padrão (motores sem classificação)', margem_liquida_pct: margemLiq },
    historico: A.historico, metas_por_ano: A.metas_por_ano, erros: A.erros, ...(await (async () => { try { const F = await import('./financeiro.js'); return { aliquota_ano: await F.aliquotaPorAno(), aliquota_base_pct: A.aliquota_efetiva_12m_pct ?? null }; } catch (_) { return {}; } })()) };
}
async function projecaoObter({ forcar } = {}) {
  const base = await baseProjecao(!!forcar), salvo = await kv('plan:projecao3');
  const prem = salvo?.premissas && salvo.premissas.ano_base === base.ano ? salvo.premissas : premissas3Padrao(base);
  if (!(salvo?.premissas?.ano_base === base.ano)) { prem.receita_base = base.receita; if (base.despesas_fixas != null) prem.despesas_fixas_base = base.despesas_fixas; }
  // v3.294: "↻ Dados" com projeção salva — mostra o que mudou nos dados reais (antes os números salvos ficavam e nada indicava a diferença)
  const difBase = salvo?.premissas?.ano_base === base.ano ? { receita_base: { salvo: salvo.premissas.receita_base, dados: base.receita }, despesas_fixas_base: { salvo: salvo.premissas.despesas_fixas_base, dados: base.despesas_fixas }, caixa_inicial: { salvo: salvo.premissas.caixa_inicial, dados: base.caixa } } : null;
  if (!base.receita) base.erros = [...(base.erros || []), 'Receita-base zerada: os dados do QuickBooks não vieram — a projeção não é confiável até atualizar.'];
  return { base, premissas: prem, projecao: projetar3(prem, base), salvo_em: salvo?.em || null, ia: salvo?.ia || null, dif_base: difBase };
}
async function projecaoSalvar({ premissas: p, ia }, usuario) {
  const base = await baseProjecao(false), proj = projetar3(p || {}, base);
  await kv('plan:projecao3', { em: new Date().toISOString(), por: usuario || null, premissas: proj.premissas, projecao: proj, ia: ia || null });
  try { const c = await kv('est:contexto_amplo'); if (c) { c.projecao_3anos = projecao3Texto(proj); await kv('est:contexto_amplo', c); } } catch (_) {}
  return { projecao: proj };
}
async function projecaoIA({ premissas: p, pedido } = {}) {
  const [A, prem, plano] = await Promise.all([contextoAmplo(false), premissasCtx(), planoVigente()]);
  const base = await baseProjecao(false), atual = projetar3(p || premissas3Padrao(base), base);
  const sys = `Você é ATLAS, estrategista-chefe e CFO de IA da Atlantyx (dados, BI, engenharia de dados e IA; três motores: alocação de pessoas, projetos e produtos próprios). Monte premissas REALISTAS para a projeção de 5 anos (2027 é o primeiro degrau, até 2031; o array "anos" tem 5 itens), coerentes com o histórico, a carteira contratada, o funil, as metas e o plano estratégico. Justifique cada número com os dados. Responda SÓ JSON válido:
{"premissas":{"mix_pct":{"pessoas":0,"projetos":0,"produtos":0},"conversao_caixa_pct":85,"anos":[{"crescimento_pct":{"pessoas":0,"projetos":0,"produtos":0},"mc_pct":{"pessoas":0,"projetos":0,"produtos":0},"despesas_fixas_cresc_pct":0,"recorrencia_pct":0},{…},{…},{…},{…}]},"comentario":"até 10 linhas: leitura do cenário, riscos e as 3 alavancas que mais mudam o resultado","alavancas":["..."]}`;
  const usr = `PEDIDO DO FUNDADOR: ${String(pedido || 'proponha o cenário base mais provável').substring(0, 1500)}\n\nPREMISSAS ESTRATÉGICAS: ${prem}\nPLANO VIGENTE: ${plano ? JSON.stringify(plano.sintese).substring(0, 2500) : '(nenhum)'}\nBASE CALCULADA DOS DADOS: ${JSON.stringify(base).substring(0, 5000)}\nPROJEÇÃO COM AS PREMISSAS ATUAIS: ${projecao3Texto(atual)}\nDADOS DA EMPRESA: ${JSON.stringify(A).substring(0, 16000)}`;
  const txt = await claude(sys, [{ role: 'user', content: usr }], 2200);
  let j; try { const t = txt.replace(/```json|```/g, ''); j = JSON.parse(t.substring(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch (_) { throw new Error('O ATLAS não devolveu premissas legíveis — tente de novo'); }
  const novo = { ...(p || premissas3Padrao(base)), ...(j.premissas || {}), anos: (j.premissas?.anos || []).map((x, i) => ({ ...((p || premissas3Padrao(base)).anos || [])[i], ...x })) };
  const pj = projetar3(novo, base); // v3.294: premissas da IA normalizadas (texto como "25%" virava 0)
  return { premissas: pj.premissas, projecao: pj, comentario: String(j.comentario || '').substring(0, 3000), alavancas: (j.alavancas || []).slice(0, 6) };
}
async function projecaoParaMetas({ anos = [], substituir = [] } = {}) {
  // v3.297: ano com meta cadastrada à mão ou definida pelo CEO (ex.: 2027 = R$ 6,5 mi / 35%) NÃO é sobrescrito sem confirmação
  // (vem em "protegidos" e a tela pergunta); margem ausente não vira 0%; a distribuição mês a mês existente é mantida (proporcional)
  const salvo = await kv('plan:projecao3'); if (!salvo?.projecao) throw new Error('Salve a projeção antes');
  const L = salvo.projecao.cenarios.base.filter(l => !anos.length || anos.includes(l.ano)), feitos = [], protegidos = [];
  let todos = {}; try { const _ml = await chamar('financeiro', { action: 'metas_empresa_ler', params: {} }); todos = _ml.metas_cadastro?.todos_anos || _ml.todos_anos || {}; } catch (_) {}
  for (const l of L) { const ex = todos[String(l.ano)] && !todos[String(l.ano)].padrao ? todos[String(l.ano)] : {};
    const doUsuario = ex.faturamento && !/^Projeção [35] anos/.test(String(ex.fonte || ''));
    if (doUsuario && !substituir.includes(l.ano)) { protegidos.push({ ano: l.ano, faturamento_atual: ex.faturamento, margem_atual: ex.margem_pct ?? null, fonte: ex.fonte || 'manual', faturamento_projecao: l.receita, margem_projecao: l.margem_pct }); continue; }
    const mot = { pessoas: l.por_motor.pessoas, projetos: l.por_motor.projetos, produtos: l.por_motor.produtos };
    const mensal = Array.isArray(ex.mensal) && ex.mensal.length === 12 && ex.faturamento ? ex.mensal.map(v => v == null ? null : Math.round(v / ex.faturamento * l.receita)) : null;
    const r = await chamar('financeiro', { action: 'metas_empresa_salvar', params: { ano: l.ano, faturamento: l.receita, margem_pct: l.margem_pct ?? ex.margem_pct ?? null, recorrencia_pct: l.recorrencia_pct, motores: mot, mensal,
      margem_ebitda_pct: ex.margem_ebitda_pct ?? null, caixa_minimo: ex.caixa_minimo ?? null, crescimento_pct: ex.crescimento_pct ?? null, fonte: 'Projeção 5 anos (Planejamento)' } });
    feitos.push({ ano: l.ano, faturamento: l.receita, margem_pct: l.margem_pct, ok: !!r }); }
  return { feitos, protegidos };
}
// v3.625: `modelo` opcional (voz usa o modelo rápido) e cache do prompt (o contexto grande só é "lido" uma vez por conversa → respostas bem mais rápidas)
async function claude(system, messages, maxTokens = 1500, modelo) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY não configurada');
  const chamarIA = m => fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: m, max_tokens: maxTokens, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages }) });
  let r = await chamarIA(modelo || MODEL);
  if (!r.ok && modelo && modelo !== MODEL) r = await chamarIA(MODEL); // modelo rápido indisponível → volta ao padrão
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error('IA: ' + (d?.error?.message || r.status));
  return (d.content || []).map(c => c.text || '').join('').trim();
}
// v3.400: chamada com ferramentas (busca na web) — devolve só o texto final
async function claudeTools(system, content, maxTokens = 4000, tools) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY não configurada');
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content }], ...(tools ? { tools } : {}) }) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error('IA [' + r.status + ']: ' + (d.error?.message || 'erro'));
  return (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
}
const json = t => { const s = String(t || '').replace(/```json|```/g, ''); const a = s.indexOf('{'), b = s.lastIndexOf('}'); try { return JSON.parse(s.substring(a, b + 1)); } catch (_) { return null; } };
const REGRAS = `Regras: português do Brasil; use os números do CONTEXTO quando existirem e diga quando um dado falta — nunca invente número, cliente ou fato; seja específico para a Atlantyx (nada de conselho genérico); prefira poucas escolhas claras com o porquê e o próximo passo.`;

// ── chat com o ATLAS ──
// ═══ v3.410: IAs de estratégia criam tarefas no To-do do dashboard ═══
// A IA devolve um bloco ```tarefas [...]``` no fim da resposta. Se o fundador PEDIU para criar tarefas, grava direto
// (api/todo → criar_lote, com a origem registrada); senão devolve como sugestão para a tela mostrar "Criar N tarefas".
const PEDE_TAREFA = /\b(cri[ae]r?|cria|adicion[ae]r?|coloc[ae]r?|lan[cç][ae]r?|ponha|p[oõ]e|gere|gerar|inclu[ai]r?|mand[ae]r?|jog[ae]r?|registr[ae]r?|transform[ae]r?|vir[ae]r?)\b[^.?!\n]{0,80}\b(tarefas?|to-?do|pend[eê]ncias?|checklist)\b|\b(tarefas?|to-?do)\b[^.?!\n]{0,30}\b(cri[ae]|adicion[ae]|coloc[ae])/i;
const INSTR_TAREFAS = (hoje) => `
TAREFAS NO TO-DO (você tem essa ferramenta): o dashboard tem um To-do da empresa. Quando o fundador pedir para criar tarefas (de uma lista que ele colou, de ações que você recomendou ou dos itens que ele está olhando) OU quando sua resposta recomendar ações concretas, termine a resposta com um bloco exatamente assim (não comente o bloco no texto):
\`\`\`tarefas
[{"texto":"verbo no infinitivo, ação específica e verificável","responsavel":"nome ou papel (Fabio/Fundador, CTO, GP, Comercial, Marketing…) ou vazio","data":"AAAA-MM-DD ou vazio"}]
\`\`\`
Hoje é ${hoje}. Converta prazos relativos em data. Quebre listas numeradas em tarefas separadas. Máximo 15. Se o pedido foi criar tarefas, no texto diga só em 1 frase o que vai para o To-do.`;
function _extrairBlocoTarefas(t) {
  const m = String(t || '').match(/```\s*tarefas\s*([\s\S]*?)```/i); if (!m) return { texto: String(t || '').trim(), tarefas: [] };
  let L = []; try { const a = m[1].indexOf('['), b = m[1].lastIndexOf(']'); L = JSON.parse(m[1].substring(a, b + 1)); } catch (_) {}
  L = (Array.isArray(L) ? L : []).map(x => ({ texto: String(x?.texto || '').trim().substring(0, 300), responsavel: String(x?.responsavel || '').trim().substring(0, 80), data: String(x?.data || '').trim().substring(0, 10) })).filter(x => x.texto).slice(0, 25);
  return { texto: String(t).replace(m[0], '').trim(), tarefas: L };
}
async function _tarefasResolver(pedido, tarefas, origem_ia, contexto, usuario) {
  if (!tarefas.length) return {};
  if (!PEDE_TAREFA.test(String(pedido || ''))) return { tarefas_sugeridas: tarefas };
  try { const r = await chamar('todo', { action: 'criar_lote', itens: tarefas, origem_ia, contexto: String(contexto || '').substring(0, 120), por: usuario });
    return { tarefas_criadas: r.criadas || [], tarefas_duplicadas: r.ignoradas_duplicadas || 0 }; }
  catch (e) { return { tarefas_sugeridas: tarefas, tarefas_erro: e.message }; }
}
async function tarefasCriar({ itens, origem_ia, contexto, _usuario }) { // ação direta (botão "Criar tarefas" das telas de estratégia)
  const r = await chamar('todo', { action: 'criar_lote', itens, origem_ia: origem_ia || 'ATLAS', contexto, por: _usuario }); return { criadas: r.criadas || [], ignoradas_duplicadas: r.ignoradas_duplicadas || 0 };
}
// v3.506: o ATLAS enxerga os LEADS DO FUNIL (Floresta de Vendas), com nome, para ajudar a montar a abordagem. Só nome, empresa, cargo, etapa e
// sinais (tem e-mail/telefone/LinkedIn, IARA, resumo) — e-mail e telefone em si NÃO vão para o prompt. Cache de 5 min.
const _nrm = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const PEDE_LEADS = /\b(leads?|funil|abord\w*|prospec\w*|contato|contatos|floresta|oportunidade|negoci\w*|iara|decisor\w*|follow.?up|cad[eê]ncia|e-?mail para|whatsapp|linkedin|cold|morno|frio|quente)\b/i;
let _cacheLeads = null;
async function leadsFunil(mensagem) {
  const m = String(mensagem || '');
  if (!_cacheLeads || Date.now() - _cacheLeads.em > 5 * 60000) { const r = await chamar('vendas', { action: 'floresta', payload: {} }); _cacheLeads = { em: Date.now(), cards: r.cards || r.floresta?.cards || [], etapas: r.etapas || r.floresta?.etapas || [] }; }
  const C = _cacheLeads.cards.filter(c => c.nome && c.etapa !== 'cliente'), tx = _nrm(m);
  const citado = c => { const n = _nrm(c.nome); return n.split(' ').length >= 2 && tx.includes(n); };
  const itens = [...C.filter(citado), ...C.filter(c => !citado(c)).sort((a, b) => (b.valor || 0) - (a.valor || 0) || (a.dias ?? 999) - (b.dias ?? 999))].slice(0, 120);
  const f = c => ({ nome: c.nome, empresa: c.empresa || undefined, cargo: c.cargo || undefined, tipo: c.tipo === 'negocio' ? 'negócio' : 'contato', etapa: c.etapa, dias_na_etapa: c.dias ?? undefined, valor: c.valor || undefined, ultimo_contato: c.ultimo_contato || undefined, origem: c.origem || undefined,
    decisor: c.decisor || undefined, tem_email: !!c.email, tem_telefone: !!c.telefone, no_fluxo_iara: !!c.no_fluxo_ia, desfecho_iara: c.iara_desfecho || undefined, resumo_conversa: c.resumo_sdr ? String(c.resumo_sdr).substring(0, citado(c) ? 700 : 160) : undefined, dono: c.dono || undefined });
  const porEtapa = {}; C.forEach(c => { porEtapa[c.etapa] = (porEtapa[c.etapa] || 0) + 1; });
  return { total: C.length, por_etapa: porEtapa, mostrados: itens.length, leads: itens.map(f) };
}
// v3.720: DRE detalhada (conta a conta) para o ATLAS responder sobre despesas no próprio chat. Cache de 20 min por ano; espera no máximo 25 s.
async function dreDetalhe(ano) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), Y = parseInt(hoje), k = 'est:dre_detalhe:' + ano;
  const c = await kv(k); if (c && c.texto && Date.now() - Date.parse(c.em) < 20 * 60000) return c.texto;
  const { dreParaTexto } = await import('../lib/dre-texto.js');
  const r = await _t(chamar('financeiro', { action: 'dre_arvore', params: { data_inicio: ano + '-01-01', data_fim: ano < Y ? ano + '-12-31' : hoje } }), 25000);
  if (r?.erro || r?.dre?.erro) throw new Error(r.erro || r.dre.erro);
  const texto = dreParaTexto(r?.dre); if (!texto) throw new Error('o QuickBooks não devolveu a DRE do período');
  await kv(k, { em: new Date().toISOString(), texto }); return texto;
}
async function chat({ conversa_id, mensagem, voz, persona, contexto_extra, titulo_extra, _usuario }) {
  const sql = await getSql(); const m = String(mensagem || '').trim(); if (!m) throw new Error('Escreva ou fale a sua pergunta');
  let conv = conversa_id ? (await sql`SELECT * FROM est_conversas WHERE id=${conversa_id}`)[0] : null;
  const quem = persona === 'norte' ? 'norte' : 'atlas';
  if (!conv) { const id = novoId('conv'); await sql`INSERT INTO est_conversas (id, titulo) VALUES (${id}, ${(quem === 'norte' ? '🧭 ' : '') + m.substring(0, 80)})`; conv = { id, mensagens: [] }; }
  // v3.625: no chat nunca espera reconstruir o contexto — usa o último gravado (mesmo velho) e atualiza em segundo plano
  const velho = async (chave, fn) => { const c = await kv(chave); if (c) { if (!c.em || Date.now() - Date.parse(c.em) > 10 * 60000) fn(true).catch(() => {}); return c; } return await fn(false); };
  const [ctx, prem, plano] = await Promise.all([velho('est:contexto', contexto), premissasCtx(), planoVigente()]);
  try { ctx.amplo = ctx.amplo || await velho('est:contexto_amplo', contextoAmplo); } catch (_) {}
  const hist = (conv.mensagens || []).slice(voz ? -8 : -16).map(x => ({ role: x.role, content: x.content }));
  const system = `Você é ATLAS, o estrategista-chefe de IA da Atlantyx, conversando com o fundador e CEO (Fabio). Papel: ${AGENTES.atlas.foco}
${REGRAS}
${voz ? 'A resposta será LIDA EM VOZ ALTA: frases curtas, sem markdown, sem tabelas, sem listas longas — no máximo 120 palavras, termine com uma pergunta ou próximo passo.' : 'Formato: markdown leve (negrito, listas curtas). Até 250 palavras, salvo se pedirem detalhe.'}
Se o fundador quiser aprofundar com várias visões, sugira levar o tema à Sala de Estratégia.
Você enxerga a empresa inteira em empresa_ampla: histórico de resultado por ano, metas por ano, carteira contratada (marcos, termos e sustentações dos próximos 13 meses), despesas recorrentes, margem por motor de negócio (alocação, projetos, produtos), pessoas e custo, propostas, contratos e a Projeção 3 anos salva. Use esses números ao recomendar estratégia ou projetar; para mudar a projeção, oriente a usar Planejamento › Projeção 3 anos (botão "ATLAS sugere premissas").

PREMISSAS ESTRATÉGICAS (definidas pelo fundador):
${prem}

PLANO VIGENTE: ${plano ? JSON.stringify({ aprovado_em: plano.aprovado_em, tema: plano.tema, sintese: plano.sintese }).substring(0, 3500) : '(nenhum aprovado ainda)'}

CONTEXTO VIVO DO ATLANTYX OS (JSON): ${resumoCtx(ctx)}${contexto_extra ? `\n\nO FUNDADOR ESTÁ OLHANDO AGORA ${titulo_extra ? '(' + String(titulo_extra).substring(0, 80) + ')' : ''} — responda sobre isto, confrontando com os números acima e apontando se algo da análise não bate com os dados:\n${String(contexto_extra).substring(0, 9000)}` : ''}`;
  const sysNorte = quem === 'norte' ? `Você é NORTE, o mentor de propósito e metas do fundador e CEO da Atlantyx (Fabio). Seu trabalho: ajudar a viver o propósito dele e a alinhar as METAS PESSOAIS (vida, família, saúde, finanças pessoais, legado, causa social) com as METAS DA EMPRESA e o propósito da Atlantyx.
Como você age: escuta antes de aconselhar; faz uma pergunta poderosa por vez quando faltar clareza; transforma propósito em metas concretas (SMART), hábitos e rituais (revisão semanal, trimestral); aponta com respeito quando uma meta pessoal e uma da empresa competem (tempo, energia, dinheiro) e propõe a troca consciente; celebra avanço real.
Limites: você não é terapeuta nem médico — em temas de saúde ou emocionais, acolha e sugira um profissional. Não invente dados; use os do contexto. Português do Brasil, tom humano e direto.
${voz ? 'A resposta será LIDA EM VOZ ALTA: frases curtas, sem markdown, no máximo 110 palavras, termine com uma pergunta.' : 'Formato: markdown leve. Até 220 palavras, salvo se pedirem detalhe.'}

PROPÓSITO E METAS PESSOAIS (cadastrados em S1 · Propósito e Metas Pessoais) + metas do painel + último plano de alinhamento: ${JSON.stringify(await propositoPessoal(_usuario)).substring(0, 6000)}

PREMISSAS E METAS DA EMPRESA: ${prem}
PLANO ESTRATÉGICO VIGENTE: ${plano ? JSON.stringify(plano.sintese).substring(0, 2000) : '(nenhum)'}
RESULTADO DA EMPRESA (financeiro e comercial): ${JSON.stringify({ financeiro: { mes: ctx.financeiro?.mes, ano: ctx.financeiro?.ano }, comercial: { meta_mes_pct: ctx.financeiro?.mes?.pct ?? null, meta_ano_pct: ctx.financeiro?.ano?.pct ?? null } })}` : null;
  const hojeBR = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  let blocoLeads = ''; if (quem === 'atlas' && (PEDE_LEADS.test(m) || PEDE_LEADS.test(String(contexto_extra || '').substring(0, 400)))) { try { const L = await leadsFunil(m + ' ' + String(contexto_extra || '').substring(0, 600));
    blocoLeads = `\n\nLEADS DO FUNIL DE VENDAS (Floresta/HubSpot — ${L.total} no funil, ${L.mostrados} abaixo, os citados pelo nome primeiro; por etapa: ${JSON.stringify(L.por_etapa)}): ${JSON.stringify(L.leads)}\nUse esses leads, pelo NOME, para ajudar a montar a abordagem (canal, ângulo, mensagem, ordem de prioridade), com o contexto do negócio e do que a Atlantyx vende. Não invente dados do lead: se faltar, diga. Se o lead citado não estiver na lista, avise. E-mail e telefone não estão aqui por privacidade — o sistema os usa no envio. Se recomendar uma abordagem e criar tarefa, escreva o NOME COMPLETO do lead no texto (ex.: "Enviar e-mail para Fulano de Tal (Empresa) — retomar a proposta"): o sistema liga a tarefa ao lead e já deixa o rascunho pronto para você aprovar na Floresta.`; } catch (e) { blocoLeads = '\n\n(Os leads do funil não puderam ser lidos agora: ' + String(e.message).substring(0, 80) + ')'; } }
  let blocoDre = ''; if (quem === 'atlas' && !voz) { try { const D = await import('../lib/dre-texto.js');
      if (D.pedeFinanceiro(m, titulo_extra)) { const ano = D.anoPedido(m, parseInt(hojeBR));
        try { blocoDre = '\n\n' + D.REGRA_DETALHE + '\n\n' + await dreDetalhe(ano); } catch (e) { blocoDre = '\n\n' + D.REGRA_DETALHE + '\n\n(A DRE detalhada de ' + ano + ' não pôde ser lida agora: ' + String(e.message).substring(0, 100) + ')'; } } } catch (_) {} }
  // v3.721: pergunta sobre campanhas, leads ou funil → o ATLAS geral recebe os mesmos dados reais do ATLAS de Marketing e de Vendas
  let blocoCom = ''; if (quem === 'atlas' && !voz) { try { const V = await import('../lib/atlas-vendas.js');
      if (V.pedeComercial(m) || V.pedeComercial(titulo_extra)) { const AT = await import('../lib/atlas-itens.js'); const d = await _t(AT.contextoDados('comercial'), 20000);
        if (d) blocoCom = '\n\nMARKETING E VENDAS — ' + d + '\nResponda sobre campanhas, publicações, leads novos e movimentação do funil com ESTES dados, aqui no chat. Não diga que não tem acesso a eles nem peça para conectar o HubSpot: o que o sistema registra está acima.'; } } catch (_) {} }
  const bruto = await claude((sysNorte || system) + blocoLeads + blocoDre + blocoCom + INSTR_TAREFAS(hojeBR), [...hist, { role: 'user', content: m }], voz ? 450 : 2200, voz ? MODEL_VOZ : undefined);
  const X = _extrairBlocoTarefas(bruto); let resposta = X.texto; // v3.410
  const T = await _tarefasResolver(m, X.tarefas, quem === 'norte' ? 'NORTE' : 'ATLAS', titulo_extra ? 'tela ' + titulo_extra : 'chat', _usuario);
  if (T.tarefas_criadas?.length) resposta += '\n\n✅ **' + T.tarefas_criadas.length + ' tarefa(s) criada(s) no To-do:**\n' + T.tarefas_criadas.map(x => '- ' + x.texto + (x.responsavel ? ' — ' + x.responsavel : '') + (x.data ? ' · ' + x.data.split('-').reverse().join('/') : '')).join('\n') + (T.tarefas_duplicadas ? '\n(' + T.tarefas_duplicadas + ' já existia(m) e não foi(ram) duplicada(s))' : '');
  const msgs = [...(conv.mensagens || []), { role: 'user', content: m, em: new Date().toISOString(), voz: !!voz }, { role: 'assistant', content: resposta, em: new Date().toISOString(), ...(T.tarefas_sugeridas ? { tarefas_sugeridas: T.tarefas_sugeridas } : {}) }].slice(-60);
  await sql`UPDATE est_conversas SET mensagens=${JSON.stringify(msgs)}, atualizado_em=NOW() WHERE id=${conv.id}`;
  return { conversa_id: conv.id, resposta, contexto_em: ctx.em, persona: quem, ...T };
}
// plano de alinhamento propósito × metas (NORTE)
async function nortePlano(usuario) {
  const [pp, prem, plano, ctx] = await Promise.all([propositoPessoal(usuario), premissasCtx(), planoVigente(), contexto()]);
  if (!pp.proposito) throw new Error('Preencha primeiro "S1 · Propósito e Metas Pessoais" (propósito de vida, legado, metas) — o NORTE parte dele');
  const t = await claude(`Você é NORTE, mentor de propósito e metas do fundador da Atlantyx. Monte o PLANO DE ALINHAMENTO entre o propósito pessoal, as metas pessoais e as metas da empresa. Use só o que foi cadastrado; onde faltar, deixe a pergunta. Português do Brasil.
Responda SOMENTE JSON: {"proposito_em_uma_frase":"...","como_a_atlantyx_serve_ao_proposito":"2-3 frases","metas_pessoais":[{"meta":"SMART com número e prazo","area":"vida|família|saúde|finanças|legado|social|desenvolvimento","liga_ao_proposito":"por quê"}],"metas_empresa_que_importam":[{"meta":"...","por_que_importa_pra_voce":"..."}],"tensoes":[{"entre":"meta pessoal × meta da empresa","troca_sugerida":"..."}],"rituais":[{"ritual":"...","frequencia":"semanal|mensal|trimestral"}],"proximos_30_dias":["..."],"perguntas_em_aberto":["..."]}`,
    [{ role: 'user', content: JSON.stringify({ proposito_e_metas_pessoais: pp, premissas_empresa: prem, plano_estrategico: plano?.sintese || null, resultado_empresa: { mes: ctx.financeiro?.mes, ano: ctx.financeiro?.ano } }).substring(0, 16000) }], 3000);
  const j = json(t); if (!j?.proposito_em_uma_frase) throw new Error('A IA não devolveu o plano no formato esperado — tente de novo');
  const out = { ...j, gerado_em: new Date().toISOString() }; await kv('norte:plano', out); return { plano: out };
}


// ═══ v3.240: PLANO ESTRATÉGICO CADASTRADO — rascunho → aprovação → vigente (com histórico) e ajuste fino ═══
const _hoje = () => new Date().toISOString();
async function planoEstrObter() {
  const [vig, ras, vers, aj] = await Promise.all([kv(K_VIGENTE), kv(K_RASCUNHO), kv(K_VERSOES), kv(K_AJUSTES)]);
  const rascunho = ras?.plano ? ras : { plano: vig?.plano || planoInicial(), nao_salvo: true, base_versao: vig?.versao || null };
  if (rascunho.plano?.visao && !rascunho.plano.visao.a5 && rascunho.plano.visao.a3) rascunho.plano.visao.a5 = rascunho.plano.visao.a3; // v3.341: visão 3 anos → 5 anos (2031)
  let realizado = null; try { realizado = await planoEstrRealizado(vig?.plano || rascunho.plano); } catch (e) { realizado = { erro: e.message }; }
  return { vigente: vig || null, rascunho, versoes: (vers || []).map(v => ({ versao: v.versao, aprovado_em: v.aprovado_em, aprovado_por: v.aprovado_por, comentario: v.comentario, nome: v.plano?.nome })),
    ajustes: (aj || []).slice(0, 30), sim_rascunho: planoSimular(rascunho.plano), sim_vigente: vig?.plano ? planoSimular(vig.plano) : null, realizado, status_opcoes: ALV_STATUS };
}
async function planoEstrSalvar({ plano, comentario }, usuario) {
  if (!plano || !Array.isArray(plano.alavancas)) throw Object.assign(new Error('Plano inválido'), { status: 400 });
  const vig = await kv(K_VIGENTE);
  const v = { plano: planoNormalizar(plano), salvo_em: _hoje(), salvo_por: usuario || 'fundador', comentario: String(comentario || '').substring(0, 500), base_versao: vig?.versao || null };
  await kv(K_RASCUNHO, v); return { rascunho: v, sim: planoSimular(v.plano) };
}
async function _vigenteNovo(plano, usuario, comentario, origem) {
  const vig = await kv(K_VIGENTE);
  if (vig?.plano) { const h = (await kv(K_VERSOES)) || []; await kv(K_VERSOES, [vig, ...h].slice(0, 24)); }
  const novo = { plano: planoNormalizar(plano), versao: (vig?.versao || 0) + 1, aprovado_em: _hoje(), aprovado_por: usuario || 'fundador', comentario: String(comentario || '').substring(0, 500), origem: origem || 'tela' };
  await kv(K_VIGENTE, novo); return novo;
}
async function planoEstrAprovar({ comentario, plano }, usuario) {
  let ras = await kv(K_RASCUNHO);
  if (plano) ras = { plano: planoNormalizar(plano) }; // aprova o que está na tela (salva e aprova de uma vez)
  if (!ras?.plano) { const vig = await kv(K_VIGENTE); if (vig) throw Object.assign(new Error('Não há rascunho com mudanças para aprovar'), { status: 400 }); ras = { plano: planoInicial() }; }
  const novo = await _vigenteNovo(ras.plano, usuario, comentario, 'aprovação do rascunho');
  await kv(K_RASCUNHO, { plano: novo.plano, salvo_em: _hoje(), base_versao: novo.versao, nao_salvo: true });
  return { vigente: novo, sim: planoSimular(novo.plano) };
}
async function planoEstrRestaurar({ versao }) {
  const vers = (await kv(K_VERSOES)) || []; const v = vers.find(x => Number(x.versao) === Number(versao));
  if (!v) throw Object.assign(new Error('Versão não encontrada'), { status: 404 });
  const r = { plano: v.plano, salvo_em: _hoje(), comentario: 'Restaurado da versão ' + v.versao, base_versao: v.versao };
  await kv(K_RASCUNHO, r); return { rascunho: r, sim: planoSimular(r.plano) };
}
// REALIZADO por alavanca: leads e reuniões que vieram das trilhas (utm_campaign começa com "alv-<id>") e a receita
// informada na tela. (Receita automática por alavanca depende de classificar cliente/projeto no QuickBooks — próximo passo.)
async function planoEstrRealizado(plano) {
  const sql = await getSql(); const P = planoNormalizar(plano || {});
  let rows = [];
  try { rows = await sql`SELECT substring(utm->>'campaign' from '^alv-([a-z0-9-]+?)_') AS alv, COUNT(*)::int AS leads, COUNT(reuniao_marcada_em)::int AS reunioes,
      COUNT(*) FILTER (WHERE criado_em > NOW() - INTERVAL '30 days')::int AS leads_30d
    FROM leads WHERE criado_em > NOW() - INTERVAL '90 days' AND COALESCE(status,'') <> 'qa_teste' AND utm->>'campaign' LIKE 'alv-%' GROUP BY 1`; }
  catch (_) { rows = []; } // tabela de leads ainda não existe — sem realizado, sem erro
  const por = Object.fromEntries(rows.filter(r => r.alv).map(r => [r.alv, r]));
  // v3.300: leads de CAMPANHAS DE MARKETING ligadas ao plano (utm "cm_…" + utms das ações) também contam para as alavancas
  // da campanha — antes só "alv-…" contava e as trilhas trabalhadas por campanha apareciam com zero leads
  const viaCamp = {};
  try { const C = ((await kv('mkt:campanhas')) || {}).lista || [];
    for (const c of C) { const alvs = c.plano?.tipo === 'estrategico' ? (c.plano.alavancas || []) : []; if (!alvs.length) continue;
      const utms = [c.utm, ...((c.acoes || []).map(x => x.utm || x.utm_campaign))].filter(Boolean).map(x => String(x).toLowerCase()); if (!utms.length) continue;
      const r = await sql`SELECT COUNT(*)::int AS leads, COUNT(reuniao_marcada_em)::int AS reunioes FROM leads WHERE criado_em > NOW() - INTERVAL '90 days' AND COALESCE(status,'') <> 'qa_teste' AND lower(utm->>'campaign') = ANY(${utms})`;
      for (const a of alvs) { const v = viaCamp[a] = viaCamp[a] || { leads: 0, reunioes: 0, campanhas: [] }; v.leads += r[0]?.leads || 0; v.reunioes += r[0]?.reunioes || 0; v.campanhas.push(c.nome + (alvs.length > 1 ? ' (dividida com ' + (alvs.length - 1) + ' trilha(s))' : '')); } } } catch (_) {}
  return { janela: '90 dias', alavancas: P.alavancas.map(a => ({ id: a.id, leads_90d: (por[a.id]?.leads || 0) + (viaCamp[a.id]?.leads || 0), leads_30d: por[a.id]?.leads_30d || 0, reunioes_90d: (por[a.id]?.reunioes || 0) + (viaCamp[a.id]?.reunioes || 0),
    leads_via_campanhas_90d: viaCamp[a.id]?.leads || 0, campanhas: viaCamp[a.id]?.campanhas || [], receita_realizada: a.receita_realizada })),
    sem_trilha_aviso: rows.length ? null : 'Nenhum lead com trilha ainda — os posts e anúncios passam a marcar a trilha (utm_campaign "alv-…") a partir desta versão.' };
}
// ATLAS sugere o AJUSTE FINO (pesos, metas, status) a partir do realizado — fica PENDENTE até o fundador aprovar
async function planoEstrSugerir({ automatico = false } = {}) {
  const vig = await kv(K_VIGENTE); if (!vig?.plano) throw Object.assign(new Error('Aprove um plano primeiro — a sugestão de ajuste parte do plano vigente'), { status: 400 });
  const [ctx, real] = await Promise.all([contexto(), planoEstrRealizado(vig.plano)]);
  const P = vig.plano;
  const t = await claude(`Você é ATLAS, estrategista-chefe da Atlantyx. Faça o AJUSTE FINO do plano estratégico vigente comparando o planejado com o realizado. ${REGRAS}
Proponha no máximo 5 mudanças, só onde o dado justifica (ex.: trilha com muitos leads e nenhuma reunião → revisar oferta; trilha sem lead em 60 dias → baixar peso; meta fora do alcance → ajustar). Campos que pode mudar por alavanca: peso_campanha (0–100), status (${Object.keys(ALV_STATUS).join('|')}), receita_meta, margem_pct, taxa_fechamento, oferta. Se faltar dado para decidir, diga isso em vez de mudar.
Responda SOMENTE JSON: {"resumo":"2 frases","mudancas":[{"alavanca":"id","campo":"...","de":"valor atual","para":"novo valor (número simples sem R$ nem %, ex.: 400000 ou 35; texto só em status/oferta)","por_que":"1 frase com o dado"}],"faltam_dados":["..."]}`,
    [{ role: 'user', content: JSON.stringify({ plano_vigente: { versao: vig.versao, ...P }, simulacao: planoSimular(P), realizado: real, contexto: _enxugar(resumoCtxObj(ctx), 12000) }) }], 1800);
  const j = json(t); if (!j || !Array.isArray(j.mudancas)) throw new Error('A IA não devolveu a sugestão no formato esperado — tente de novo');
  const ids = new Set(P.alavancas.map(a => a.id)), CAMPOS = ['peso_campanha', 'status', 'receita_meta', 'margem_pct', 'taxa_fechamento', 'oferta'];
  const mud = j.mudancas.filter(m => ids.has(m.alavanca) && CAMPOS.includes(m.campo)).slice(0, 5)
    .map(m => ({ alavanca: m.alavanca, nome: P.alavancas.find(a => a.id === m.alavanca)?.nome, campo: m.campo, de: P.alavancas.find(a => a.id === m.alavanca)?.[m.campo], para: m.para, por_que: String(m.por_que || '').substring(0, 300) }));
  mud.forEach(m => { if (m.campo === 'status' && !ALV_STATUS[m.para]) { const k = Object.keys(ALV_STATUS).find(k => String(m.para || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').startsWith(k.slice(0, 5))); m.para_original = m.para; m.para = k || null; } }); // v3.298: "Pausada"/"pausar" → chave válida
  for (let i = mud.length - 1; i >= 0; i--) if (mud[i].campo === 'status' && !mud[i].para) mud.splice(i, 1);
  const aj = { id: novoId('aj'), em: _hoje(), base_versao: vig.versao, resumo: String(j.resumo || '').substring(0, 600), mudancas: mud, faltam_dados: (j.faltam_dados || []).slice(0, 5), status: 'pendente', automatico: !!automatico };
  const L = (await kv(K_AJUSTES)) || []; await kv(K_AJUSTES, [aj, ...L].slice(0, 40)); return { ajuste: aj };
}
async function planoEstrAjusteDecidir({ id, decisao }, usuario) {
  const L = (await kv(K_AJUSTES)) || []; const aj = L.find(x => x.id === id);
  if (!aj || aj.status !== 'pendente') throw Object.assign(new Error('Sugestão não encontrada ou já decidida'), { status: 400 });
  // v3.294: sugestão feita sobre uma versão antiga não é aplicada por cima da versão nova (desfazia mudanças manuais)
  if (decisao === 'aprovar') { const vg = await kv(K_VIGENTE); if (vg?.versao != null && aj.base_versao != null && vg.versao !== aj.base_versao) { aj.status = 'desatualizado'; await kv(K_AJUSTES, L);
    throw Object.assign(new Error('Esta sugestão foi feita sobre a versão ' + aj.base_versao + ' e o plano vigente já é a versão ' + vg.versao + '. Peça um novo ajuste fino.'), { status: 409 }); }
    for (const m of aj.mudancas) if (!['status', 'oferta'].includes(m.campo) && !Number.isFinite(numBR(m.para, NaN))) throw Object.assign(new Error('Valor sugerido ilegível em "' + m.campo + '" (' + m.para + ') — recuse e peça um novo ajuste'), { status: 400 }); }
  aj.status = decisao === 'aprovar' ? 'aprovado' : 'recusado'; aj.decidido_em = _hoje(); aj.decidido_por = usuario || 'fundador';
  let novo = null;
  if (aj.status === 'aprovado') {
    const aplicar = pl => { const p = JSON.parse(JSON.stringify(pl)); for (const m of aj.mudancas) { const a = (p.alavancas || []).find(x => x.id === m.alavanca); if (a) a[m.campo] = ['status', 'oferta'].includes(m.campo) ? m.para : numBR(m.para, a[m.campo]); } return p; };
    const vig = await kv(K_VIGENTE); novo = await _vigenteNovo(aplicar(vig.plano), usuario, 'Ajuste fino da ATLAS: ' + aj.resumo.substring(0, 200), 'ajuste ' + aj.id);
    const ras = await kv(K_RASCUNHO); await kv(K_RASCUNHO, { ...(ras || {}), plano: aplicar(ras?.plano || vig.plano), base_versao: novo.versao, salvo_em: _hoje() });
    aj.virou_versao = novo.versao;
  }
  await kv(K_AJUSTES, L); return { ajuste: aj, vigente: novo };
}

// ═══ v3.404: SALA DO CONSELHO — todos os agentes numa conversa (chat) ou em reunião por rodadas (Sala de Estratégia) ═══
let _opCache = { em: 0, dados: null };
async function contextoOperacional() {
  if (_opCache.dados && Date.now() - _opCache.em < 10 * 60e3) return _opCache.dados;
  const sql = await getSql(); const o = {};
  try { const r = await sql`SELECT COUNT(*)::int AS leads_30d, COUNT(reuniao_marcada_em)::int AS reunioes_30d FROM leads WHERE criado_em > NOW() - INTERVAL '30 days' AND COALESCE(status,'') <> 'qa_teste'`; o.leads = r[0]; } catch (_) {}
  try { const r = await sql`SELECT COALESCE(utm->>'source', origem, '?') AS origem, COUNT(*)::int AS n FROM leads WHERE criado_em > NOW() - INTERVAL '90 days' AND COALESCE(status,'') <> 'qa_teste' GROUP BY 1 ORDER BY 2 DESC LIMIT 6`; o.leads_por_origem_90d = r; } catch (_) {}
  try { const C = ((await kv('mkt:campanhas')) || {}).lista || []; o.campanhas = C.slice(0, 10).map(c => ({ nome: c.nome, status: c.status, tipo: c.plano?.tipo, acoes: (c.acoes || []).length })); } catch (_) {}
  try { const Pt = (await kv('mkt:patrocinados')) || {}; const L = Pt.lista || Pt.campanhas || []; o.anuncios_pagos = (Array.isArray(L) ? L : []).slice(0, 8).map(c => ({ nome: c.nome, estado: c.estado_meta || c.status, orcamento_dia: c.orcamento_diario || c.orcamento })); } catch (_) {}
  try { const r = await sql`SELECT status, COUNT(*)::int AS n, COALESCE(SUM(valor_total),0)::float AS valor FROM projetos_financeiros GROUP BY 1 ORDER BY 2 DESC LIMIT 8`; o.projetos_por_status = r; } catch (_) {}
  // v3.405: base do MAESTRO (módulo de projetos, banco separado) — o PMO IA fala com o portfólio real: farol, avanço × planejado, atraso, marcos
  try { const M = await _t(chamar('pmo', { action: 'maestro_painel', payload: {} }), 25000); if (M?.projetos) o.maestro = { fonte: M.fonte, em: M.em, resumo: M.resumo, projetos: M.projetos.filter(p => p.ativo).slice(0, 15).map(p => ({ nome: p.nome, cliente: p.cliente, gerente: p.gerente, status: p.status, farol: p.farol, farol_prazo: p.farol_prazo, prazo_motivo: p.prazo_motivo, inicio: p.inicio, prazo_fonte: p.prazo_fonte, pct: p.pct, planejado: p.planejado, desvio: p.desvio, conclusao: p.conclusao, dias_atraso: p.dias_atraso, motivos: (p.motivos || []).slice(0, 2), ultimo_report: p.ultimo_report })) }; } catch (e) { o.maestro = { erro: 'Maestro não respondeu: ' + String(e.message).substring(0, 100) }; }
  try { const r = await sql`SELECT COUNT(*)::int AS ativos FROM funcionarios WHERE ativo = true`; o.pessoas = r[0]; } catch (_) {}
  try { const r = await sql`SELECT cliente, titulo, status, valor_total, atualizado_em FROM propostas ORDER BY atualizado_em DESC NULLS LAST LIMIT 10`; o.propostas = r; } catch (_) {}
  // v3.406: PIPELINE DO HUBSPOT ao vivo — o Gerente Comercial IA fala dos negócios com nome, valor, etapa e data prevista
  try { const F = await _t(chamar('financeiro', { action: 'funil_vendas', params: { tipo: 'mes', pipeline: 'todos' } }), 55000); const fv = F?.funil_vendas || F;
    if (fv?.indisponivel) o.hubspot = { indisponivel: fv.indisponivel };
    else if (fv?.resumo) { const neg = Object.values(fv.negocios || {}); const abertos = neg.filter(n => !/ganh|perd|fechad/i.test(String(n.etapa || ''))).sort((a, b) => (b.valor || 0) - (a.valor || 0));
      o.hubspot = { fonte: 'HubSpot (ao vivo)', periodo: fv.periodo?.rotulo, resumo: fv.resumo, etapas: (fv.etapas || []).map(e => ({ etapa: e.nome, qtd: e.qtd ?? e.abertos ?? e.n, valor: e.valor })), por_pipeline: fv.por_pipeline,
        negocios_abertos: abertos.slice(0, 25).map(n => ({ nome: n.nome, valor: n.valor, etapa: n.etapa, pipeline: n.pipeline, criado: n.criado, fechamento_previsto: n.fechamento })),
        total_abertos: abertos.length, pendencias: (fv.pendencias || []).slice(0, 10), leads_periodo: fv.leads || null }; } }
  catch (e) { o.hubspot = { erro: 'HubSpot não respondeu: ' + String(e.message).substring(0, 100) }; }
  _opCache = { em: Date.now(), dados: o }; return o;
}
async function conselhoChat({ conversa_id, mensagem, agentes, _usuario }) {
  const sql = await getSql(); const m = String(mensagem || '').trim(); if (!m) throw new Error('Escreva a pauta ou a pergunta para o conselho');
  const ag = (Array.isArray(agentes) && agentes.length ? agentes : CONSELHO_TODOS).filter(a => AGENTES[a] && a !== 'atlas'); if (!ag.includes('critico')) ag.push('critico'); // o Conselheiro do Contra sempre fala
  let conv = conversa_id ? (await sql`SELECT * FROM est_conversas WHERE id=${conversa_id}`)[0] : null;
  if (!conv) { const id = novoId('conv'); await sql`INSERT INTO est_conversas (id, titulo) VALUES (${id}, ${'🏛️ ' + m.substring(0, 80)})`; conv = { id, mensagens: [] }; }
  const [ctx, prem, plano, op, pp] = await Promise.all([contexto(), premissasCtx(), planoVigente(), contextoOperacional().catch(() => ({})), propositoPessoal(_usuario).catch(() => ({}))]);
  try { ctx.amplo = ctx.amplo || await contextoAmplo(false); } catch (_) {}
  const hist = (conv.mensagens || []).slice(-10).map(x => ({ role: x.role, content: x.role === 'assistant' && x.falas ? JSON.stringify({ falas: x.falas.map(f => ({ autor: f.autor, texto: f.texto.substring(0, 500) })), atlas: x.atlas }) : x.content }));
  const cadeiras = ag.map(a => `- ${a} = ${AGENTES[a].nome} (${AGENTES[a].papel}): ${AGENTES[a].foco}`).join('\n');
  const system = `Você simula a SALA DO CONSELHO da Atlantyx: o fundador e CEO (Fabio) traz uma pauta e cada conselheiro de IA responde pela SUA lente, com os números do contexto. ATLAS conduz e fecha.
${REGRAS}
CADEIRAS NESTA SESSÃO:
${cadeiras}
- atlas = ATLAS (Estrategista-chefe): abre em 1 frase e FECHA com a síntese.
Como funciona: cada conselheiro fala UMA vez por pauta (60–110 palavras, posição clara, cita número do contexto, concorda ou discorda nominalmente de outro conselheiro, termina com 1 recomendação). Só falam os conselheiros cuja lente é relevante para a pauta (mínimo 3), mas o Conselheiro do Contra SEMPRE fala por último antes do ATLAS: ataca a premissa mais frágil do que foi dito, aponta o que pode dar errado e o que precisaria ser verdade para a decisão valer. ATLAS fecha: síntese em 3–5 frases, a decisão recomendada, os pontos do Contra que ficaram em pé e os próximos passos com dono e prazo.
Responda SOMENTE JSON: {"abertura":"1 frase do ATLAS enquadrando a pauta","falas":[{"autor":"cfo|cro|cto|coo|gmkt|gfin|gcom|grh|pmo|norte|cliente|critico","texto":"..."}],"atlas":{"sintese":"...","decisao":"...","contra_ficou_em_pe":["..."],"proximos_passos":[{"acao":"verbo no infinitivo","dono":"nome ou papel","prazo":"AAAA-MM-DD"}],"pergunta_ao_fundador":"1 pergunta que destrava a decisão (ou vazio)"}}

PREMISSAS ESTRATÉGICAS: ${prem}
PLANO VIGENTE: ${plano ? JSON.stringify({ tema: plano.tema, sintese: plano.sintese }).substring(0, 3000) : '(nenhum aprovado)'}
PROPÓSITO E METAS PESSOAIS DO FUNDADOR (para NORTE): ${JSON.stringify(pp).substring(0, 2500)}
OPERAÇÃO (marketing, leads, campanhas, projetos do financeiro, PORTFÓLIO DO MAESTRO em "maestro", PIPELINE DO HUBSPOT ao vivo em "hubspot" — negócios abertos com nome, valor, etapa e previsão; use-os nominalmente —, pessoas, propostas): ${JSON.stringify(op).substring(0, 14000)}
CONTEXTO VIVO (JSON): ${resumoCtx(ctx, 26000)}`;
  const t = await claude(system, [...hist, { role: 'user', content: m }], 6000);
  const j = json(t); if (!j || !Array.isArray(j.falas)) throw new Error('O conselho não devolveu a resposta no formato esperado — tente de novo');
  const falas = j.falas.filter(f => AGENTES[f.autor] && f.autor !== 'atlas').map(f => ({ autor: f.autor, texto: String(f.texto || '').substring(0, 1500) }));
  const resp = { abertura: String(j.abertura || '').substring(0, 400), falas, atlas: j.atlas || {} };
  // v3.410: próximos passos do conselho viram tarefas — direto se a pauta pediu; senão ficam sugeridos (botão na tela)
  const passos = (resp.atlas.proximos_passos || []).map(p => typeof p === 'string' ? { texto: p } : { texto: p.acao, responsavel: p.dono, data: /^\d{4}-\d{2}-\d{2}$/.test(String(p.prazo || '')) ? p.prazo : '', notas: p.prazo && !/^\d{4}-/.test(String(p.prazo)) ? 'Prazo: ' + p.prazo : '' }).filter(x => x.texto);
  Object.assign(resp, await _tarefasResolver(m, passos, 'Sala do Conselho', 'pauta: ' + m.substring(0, 80), _usuario));
  const msgs = [...(conv.mensagens || []), { role: 'user', content: m, em: new Date().toISOString() }, { role: 'assistant', content: resumoConselho(resp), ...resp, em: new Date().toISOString() }].slice(-40);
  await sql`UPDATE est_conversas SET mensagens=${JSON.stringify(msgs)}, atualizado_em=NOW() WHERE id=${conv.id}`;
  try { await salvarHistoricoS1('conselho', { conselho: { headline: resp.atlas?.decisao || m.substring(0, 120), pauta: m, ...resp, conversa_id: conv.id } }, _usuario); } catch (_) {}
  return { conversa_id: conv.id, ...resp };
}
function resumoConselho(r) { return (r.abertura ? r.abertura + '\n\n' : '') + r.falas.map(f => '**' + (AGENTES[f.autor]?.nome || f.autor) + ':** ' + f.texto).join('\n\n') + (r.atlas?.sintese ? '\n\n**ATLAS — síntese:** ' + r.atlas.sintese + (r.atlas.decisao ? '\n**Decisão recomendada:** ' + r.atlas.decisao : '') : ''); }

// ── Sala de Estratégia ──
async function salaAbrir({ tema, objetivo, agentes }) {
  const sql = await getSql(); if (!String(tema || '').trim()) throw new Error('Diga qual é o tema estratégico');
  const ag = (Array.isArray(agentes) ? agentes : COMITE_PADRAO).filter(a => AGENTES[a] && a !== 'atlas');
  const id = novoId('sala');
  await sql`INSERT INTO est_sessoes (id, tema, objetivo, agentes) VALUES (${id}, ${String(tema).substring(0, 300)}, ${objetivo || null}, ${JSON.stringify(ag.length ? ag : COMITE_PADRAO)})`;
  return { sessao_id: id };
}
// v3.298: guarda o FIM do debate (rodada atual e a intervenção do fundador) — antes cortava os primeiros 16 mil caracteres e,
// da 2ª/3ª rodada em diante, os agentes e a síntese não viam as posições novas nem a intervenção
const fmtFalas = (F, lim = 16000) => { const L = F.map(f => `[rodada ${f.rodada}] ${f.autor === 'fundador' ? 'FUNDADOR (Fabio)' : (AGENTES[f.autor]?.nome || f.autor)}: ${f.texto}`);
  const out = []; let n = 0; for (let i = L.length - 1; i >= 0; i--) { if (n + L[i].length + 2 > lim) { out.unshift(`(… ${i + 1} fala(s) mais antigas omitidas por espaço)`); break; } out.unshift(L[i]); n += L[i].length + 2; }
  return out.join('\n\n'); };
async function salaRodada({ sessao_id, intervencao }) {
  const sql = await getSql(); const s = (await sql`SELECT * FROM est_sessoes WHERE id=${sessao_id}`)[0]; if (!s) throw new Error('Sessão não encontrada');
  const F = s.falas || []; const rodada = F.reduce((m, f) => Math.max(m, f.rodada || 0), 0) + 1;
  if (String(intervencao || '').trim()) F.push({ autor: 'fundador', texto: String(intervencao).trim().substring(0, 2000), rodada, em: new Date().toISOString() });
  const [ctx, prem, plano] = await Promise.all([contexto(), premissasCtx(), planoVigente()]);
  try { ctx.amplo = ctx.amplo || await contextoAmplo(false); } catch (_) {}
  const base = `SALA DE ESTRATÉGIA DA ATLANTYX — tema: "${s.tema}"${s.objetivo ? '\nObjetivo da sessão: ' + s.objetivo : ''}

PREMISSAS ESTRATÉGICAS: ${prem}
PLANO VIGENTE: ${plano ? JSON.stringify(plano.sintese).substring(0, 2500) : '(nenhum)'}
CONTEXTO VIVO (JSON): ${resumoCtx(ctx)}`;
  // abertura do ATLAS na 1ª rodada (enquadra o problema)
  const novas = [];
  if (rodada === 1) {
    const t = await claude(`Você é ATLAS, estrategista-chefe da Atlantyx, e CONDUZ esta sala. ${REGRAS}\nAbra a sessão em até 120 palavras: enquadre a decisão em jogo, os 2–3 números do contexto que mais pesam e as perguntas que cada membro do comitê deve responder.`, [{ role: 'user', content: base }], 700);
    novas.push({ autor: 'atlas', texto: t, rodada, em: new Date().toISOString() });
  }
  const hist = fmtFalas([...F, ...novas]);
  const resp = await Promise.allSettled((s.agentes || COMITE_PADRAO).map(a => claude(`Você é ${AGENTES[a].nome} (${AGENTES[a].papel}) no comitê de estratégia de IA da Atlantyx. Sua lente: ${AGENTES[a].foco}
${REGRAS}
Fale SÓ da sua lente, tome posição clara (concorde ou discorde dos outros, citando quem), traga números do contexto e termine com UMA recomendação concreta. Máximo 130 palavras, sem markdown pesado.`,
    [{ role: 'user', content: base + '\n\nDEBATE ATÉ AGORA:\n' + (hist || '(início)') + `\n\nRodada ${rodada}: dê a sua posição${intervencao ? ', respondendo também à intervenção do fundador' : ''}.` }], 600)));
  resp.forEach((r, i) => novas.push({ autor: (s.agentes || COMITE_PADRAO)[i], texto: r.status === 'fulfilled' ? r.value : '(não conseguiu responder agora: ' + String(r.reason?.message || r.reason).substring(0, 120) + ')', rodada, em: new Date().toISOString(), erro: r.status !== 'fulfilled' }));
  const todas = [...F, ...novas];
  await sql`UPDATE est_sessoes SET falas=${JSON.stringify(todas)}, atualizado_em=NOW() WHERE id=${s.id}`;
  return { rodada, falas: novas, intervencao: !!intervencao };
}
async function salaSintese({ sessao_id }) {
  const sql = await getSql(); const s = (await sql`SELECT * FROM est_sessoes WHERE id=${sessao_id}`)[0]; if (!s) throw new Error('Sessão não encontrada');
  if (!(s.falas || []).length) throw new Error('Rode pelo menos uma rodada de debate antes da síntese');
  const [ctx, prem] = await Promise.all([contexto(), premissasCtx()]);
  try { ctx.amplo = await contextoAmplo(false); } catch (_) {}
  const t = await claude(`Você é ATLAS, estrategista-chefe da Atlantyx. Feche a Sala de Estratégia num PLANO acionável, baseado SÓ no debate e no contexto. ${REGRAS}
Responda SOMENTE JSON: {"decisao":"a escolha central em 1-2 frases","racional":"por que (3-4 frases, com os números)","objetivos":[{"objetivo":"...","kr":["resultado-chave mensurável com número e prazo"]}],"iniciativas":[{"titulo":"ação concreta","dono":"área ou papel","prazo":"AAAA-MM ou trimestre","impacto":"alto|medio|baixo","esforco":"P|M|G","destino_sugerido":"demanda|ideia|pauta"}],"riscos":[{"risco":"...","mitigacao":"..."}],"nao_fazer":["o que deixa de fazer para manter o foco"],"proximos_90_dias":["semana/mês: entrega"],"divergencias":["onde o comitê não concordou"],"pergunta_ao_fundador":"a decisão que só o fundador pode tomar"}
destino_sugerido: "demanda" = mudança no sistema Atlantyx OS; "ideia" = novo negócio/produto a estudar; "pauta" = assunto para decidir na reunião semanal.`,
    [{ role: 'user', content: `TEMA: ${s.tema}\nOBJETIVO: ${s.objetivo || '-'}\nPREMISSAS: ${prem}\nCONTEXTO: ${resumoCtx(ctx)}\n\nDEBATE (mais recente por último):\n${fmtFalas(s.falas, 24000)}` }], 3500);
  const sintese = json(t); if (!sintese?.decisao) throw new Error('A IA não devolveu a síntese no formato esperado — tente de novo');
  await sql`UPDATE est_sessoes SET sintese=${JSON.stringify(sintese)}, acoes=${JSON.stringify((s.acoes || []).map(a => ({ ...a, sintese_anterior: true })).slice(-100))}, status='sintetizada', atualizado_em=NOW() WHERE id=${s.id}`; // v3.298: nova síntese → ações enviadas ficam no histórico, não grudam nas iniciativas novas
  return { sintese };
}
async function salaAprovar({ sessao_id }, usuario) {
  const sql = await getSql(); const s = (await sql`SELECT * FROM est_sessoes WHERE id=${sessao_id}`)[0]; if (!s?.sintese) throw new Error('Gere a síntese antes de aprovar');
  const ant = await planoVigente();
  await kv('est:plano', { sessao_id: s.id, tema: s.tema, sintese: s.sintese, aprovado_em: new Date().toISOString(), aprovado_por: usuario || 'fundador' });
  if (ant) { const h = (await kv('est:planos_anteriores')) || []; await kv('est:planos_anteriores', [ant, ...h].slice(0, 12)); }
  await sql`UPDATE est_sessoes SET status='aprovada', atualizado_em=NOW() WHERE id=${s.id}`;
  return { ok: true };
}
// ── iniciativas → Esteira de Demandas / Pipeline de Ideias / pauta de reunião semanal ──
async function chamar(mod, body) {
  const m = await import('./' + mod + '.js'); let out = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(o) { out = o; return this; }, send(b) { try { out = JSON.parse(b); } catch (_) { out = { raw: b }; } return this; }, setHeader() {}, end() { return this; } };
  await m.default({ method: 'POST', body, query: {}, headers: {}, url: '/api/' + mod }, res);
  if (!out || out.success === false) throw new Error(out?.error || 'sem resposta'); return out;
}
async function salaAcoes({ sessao_id, itens = [], rito_id }) {
  const sql = await getSql(); const s = (await sql`SELECT * FROM est_sessoes WHERE id=${sessao_id}`)[0]; if (!s?.sintese) throw new Error('Sessão sem síntese');
  const I = s.sintese.iniciativas || [], feitos = [], pauta = [];
  const jaEnviado = new Set((s.acoes || []).filter(a => !a.erro && !a.sintese_anterior).map(a => a.indice)); // v3.298: clique duplo / reenvio não duplica
  for (const it of itens) {
    const x = I[it.indice]; if (!x) continue; if (jaEnviado.has(it.indice)) { feitos.push({ indice: it.indice, destino: it.destino, ja_enviado: true }); continue; } jaEnviado.add(it.indice); const origem = `Sala de Estratégia · ${s.tema}`.substring(0, 140);
    try {
      if (it.destino === 'demanda') { const r = await chamar('agente-ideias', { action: 'nova', dados: { titulo: x.titulo, proposta: `${x.titulo}\n\nVem da Sala de Estratégia ("${s.tema}"). Decisão: ${s.sintese.decisao}`, problema: s.sintese.racional || '', impacto: x.impacto === 'alto' ? 5 : x.impacto === 'baixo' ? 2 : 3, esforco: x.esforco || 'M', risco: 'medio', area: 'plataforma' } });
        feitos.push({ indice: it.indice, destino: 'demanda', ref: r.id }); }
      else if (it.destino === 'ideia') { const id = 'est_' + crypto.randomBytes(4).toString('hex');
        await chamar('db', { action: 'save_ideia', value: { id, titulo: x.titulo, stage: 'Recebida', resumo: `${origem}. ${s.sintese.decisao}`, origem: 'Sala de Estratégia', criado_em: new Date().toISOString() } });
        feitos.push({ indice: it.indice, destino: 'ideia', ref: id }); }
      else if (it.destino === 'pauta') pauta.push({ indice: it.indice, titulo: 'Estratégia: ' + x.titulo, contexto: `${origem}. Dono sugerido: ${x.dono || '-'} · prazo ${x.prazo || '-'}` });
    } catch (e) { feitos.push({ indice: it.indice, destino: it.destino, erro: e.message }); }
  }
  if (pauta.length) {
    try { if (!rito_id) throw new Error('escolha a reunião semanal');
      const o = await chamar('reunioes', { action: 'reuniao_obter', rito_id });
      await chamar('reunioes', { action: 'reuniao_salvar', id: o.reuniao.id, assuntos: [...(o.reuniao.assuntos || []), ...pauta.map(p => ({ novo: true, titulo: p.titulo, contexto: p.contexto }))] });
      pauta.forEach(p => feitos.push({ indice: p.indice, destino: 'pauta', ref: o.reuniao.id, data: o.reuniao.data }));
    } catch (e) { pauta.forEach(p => feitos.push({ indice: p.indice, destino: 'pauta', erro: e.message })); }
  }
  const acoes = [...(s.acoes || []).filter(a => !a.erro || !feitos.some(f => f.indice === a.indice && !f.erro)), ...feitos.filter(f => !f.ja_enviado).map(f => ({ ...f, em: new Date().toISOString() }))];
  await sql`UPDATE est_sessoes SET acoes=${JSON.stringify(acoes)}, atualizado_em=NOW() WHERE id=${s.id}`;
  return { feitos };
}

// ── v3.341: TRILHA GUIADA DA ESTRATÉGIA (5 anos) — só o fundador (perfil administrador) lê e grava ──
// ── v3.791: MAPA ESTRATÉGICO — a estratégia em uma folha (blocos e setas), editável pelo fundador, com IA de apoio ──
const _ehFundador = req => !(req.sessao && !req.sessao.admin && !req.sessao.perfil?.admin);
async function mapaObter(req) { const salvo = await kv(MAPA.K_MAPA); const mapa = MAPA.mapaOuPadrao(salvo);
  // v3.792: produtos do catálogo do Estúdio (para virar bloco com um toque) e quantos blocos do desenho inicial ainda não estão no mapa salvo
  let catalogo = []; try { catalogo = ((await kv('sim:produtos')) || []).filter(p => p && p.nome && p.status !== 'pausado').slice(0, 40).map(p => ({ nome: String(p.nome).substring(0, 60), tipo: p.tipo === 'projeto' ? 'servico' : 'produto' })); } catch (_) {}
  return { mapa, lacunas: MAPA.lacunas(mapa), tipos: MAPA.TIPOS, folha: { larg: MAPA.LARG, alt: MAPA.ALT }, inicial: !salvo, pode_editar: _ehFundador(req), catalogo, faltam: salvo ? MAPA.faltantes(mapa).map(n => n.nome) : [], quadro: MAPA.quadroNumeros(mapa), num_campos: MAPA.NUM_CAMPOS }; }
// v3.793: ticket médio, margem e lucro da EMPRESA (real e meta), lidos do Placar — chamada separada para o desenho não esperar
async function mapaEmpresa() { const ano = new Date().getFullYear(); const r = await chamar('placar', { action: 'status', params: { ano } }, 58000); return { empresa: MAPA.numerosEmpresa(r?.placar?.indicadores), ano, gerado_em: r?.placar?.gerado_em || null }; }
async function mapaTrazer(b) { return { mapa: MAPA.mesclarPadrao(MAPA.mapaOuPadrao(b.mapa)) }; }
// ideias de produtos e projetos que o mercado pratica com margem alta — com pesquisa na web; nada entra no mapa sem o fundador adicionar e salvar
async function mapaIdeias(b) {
  const mapa = b.mapa ? MAPA.mapaOuPadrao(b.mapa) : MAPA.mapaOuPadrao(await kv(MAPA.K_MAPA)); const prem = await premissasCtx().catch(() => '');
  const sys = `Você é o ATLAS, estrategista-chefe da Atlantyx (empresa brasileira de IA, dados e analytics para grandes e médias empresas). Português do Brasil.
Tarefa: pesquise na web e proponha de 4 a 6 PRODUTOS ou PROJETOS/SERVIÇOS que o mercado de IA, dados e automação pratica com MARGEM ALTA e que cabem na Atlantyx, partindo do que ela já tem no MAPA. Não repita o que já está no mapa.
Para cada ideia diga, em uma frase, POR QUE a margem costuma ser alta (reuso, preço pelo valor, recorrência, baixo esforço marginal, escassez de oferta).
Regra de ouro: NUNCA invente número. Preencha "margem" só se a página consultada trouxer o número, e então coloque o endereço dessa página em "fonte". Sem número com fonte, deixe "margem" vazio e explique só o porquê.
"liga_a" é o id (entre colchetes no mapa) do bloco que a ideia mais alimenta; "texto" diz o que ela entrega a esse bloco, em até 8 palavras.
Devolva SOMENTE JSON: {"ideias":[{"nome":"até 6 palavras","tipo":"produto|servico","porque":"uma frase","margem":"","fonte":"","liga_a":"id","texto":""}]}`;
  const usr = `MAPA ATUAL:\n${MAPA.resumoTexto(mapa)}\n\nPREMISSAS E PLANO VIGENTE:\n${String(prem).substring(0, 5000)}${b.foco ? '\n\nFOCO PEDIDO PELO FUNDADOR: ' + String(b.foco).substring(0, 300) : ''}`;
  const ideias = MAPA.ideiasLimpas(await claudeTools(sys, usr, 2600, WEB(4)), mapa);
  if (!ideias.length) throw Object.assign(new Error('A IA não devolveu ideias aproveitáveis. Tente de novo.'), { status: 502 });
  return { ideias };
}
async function mapaSalvar(b, usuario, req) { const mapa = MAPA.mapaLimpo(b.mapa); if (!mapa.nos.length) throw Object.assign(new Error('O mapa precisa de pelo menos um bloco.'), { status: 400 });
  await kv(MAPA.K_MAPA, { ...mapa, salvo_em: new Date().toISOString(), salvo_por: usuario || 'fundador' }); return mapaObter(req); }
async function mapaRestaurar(req) { const sql = await getSql(); await sql`DELETE FROM kv_store WHERE key = ${MAPA.K_MAPA}`; return mapaObter(req); }
// IA de apoio: responde sobre o mapa que está NA TELA (inclusive edição ainda não salva) e pode sugerir até 3 ajustes, que o fundador aplica ou não.
async function mapaIA(b) {
  const pergunta = String(b.pergunta || '').replace(/\s+/g, ' ').trim().substring(0, 600); if (pergunta.length < 3) throw Object.assign(new Error('Escreva a pergunta.'), { status: 400 });
  const mapa = b.mapa ? MAPA.mapaOuPadrao(b.mapa) : MAPA.mapaOuPadrao(await kv(MAPA.K_MAPA)); const prem = await premissasCtx().catch(() => '');
  const hist = (Array.isArray(b.historico) ? b.historico : []).slice(-6).map(h => ({ role: h.papel === 'ia' ? 'assistant' : 'user', content: String(h.texto || '').substring(0, 1200) })).filter(h => h.content);
  while (hist.length && hist[0].role !== 'user') hist.shift();
  const sys = `Você é o ATLAS, estrategista-chefe da Atlantyx, apoiando o fundador na leitura do MAPA ESTRATÉGICO: um desenho em uma folha em que cada bloco entrega algo para outro. Português do Brasil.
Responda a pergunta de forma direta e específica para a Atlantyx, em até 170 palavras, com frases curtas. Cite os blocos pelo nome. Aponte o elo mais fraco quando fizer sentido.
Nunca invente número, cliente ou fato: use só o MAPA e as PREMISSAS; quando faltar dado, diga qual dado falta.
Sugira ajustes no desenho só quando a pergunta pedir melhoria ou houver uma lacuna clara: no máximo 3, usando os ids que estão entre colchetes.
Devolva SOMENTE JSON: {"resposta":"texto em parágrafos curtos","sugestoes":[{"acao":"ligar","de":"id","para":"id","texto":"o que entrega, até 8 palavras"},{"acao":"criar","nome":"nome do bloco","tipo":"nucleo|motor|oferta|vertical|canal|ativo|meta","nota":"uma linha"}]}

MAPA ATUAL:
${MAPA.resumoTexto(mapa)}

PONTOS SOLTOS DETECTADOS: ${MAPA.lacunas(mapa).filter(x => x.tipo !== 'sem_tela').map(x => x.texto).join(' ') || 'nenhum'}

PREMISSAS E PLANO VIGENTE:
${String(prem).substring(0, 7000)}`;
  const t = await claude(sys, [...hist, { role: 'user', content: pergunta }], 1100);
  return MAPA.respostaIA(t, mapa);
}

function soFundador(req) {
  if (req.sessao && !req.sessao.admin && !req.sessao.perfil?.admin) throw Object.assign(new Error('A trilha guiada da estratégia é só do fundador (perfil administrador).'), { status: 403 });
}
async function reunioesFeitas() { try { const J = JN.jornadaNormalizar(await kv(JN.K_JORNADA)); return JN.REUNIOES.filter(r => J.reunioes[r.id].feito).map(r => r.n); } catch (_) { return null; } }
async function roteiroObter() {
  const [r, nf, ca, so] = await Promise.all([kv(RT.K_ROTEIRO), kv(RT.K_NAO_FAZER), kv('est:contexto_amplo'), kv(RT.K_SOCIOS)]);
  const R = RT.roteiroNormalizar(r), socios = RT.socStatus(so || {}), feitas = await reunioesFeitas();
  const numeros = ca ? { em: ca.em, ano_atual: ca.ano_atual, historico: ca.historico, motores_12m: ca.motores_12m, pessoas_ativas: ca.pessoas?.ativos ?? null, contratos: ca.contratos || null, erros: ca.erros || [] } : null;
  return { roteiro: R, status: RT.roteiroStatus(R, { socios, reunioesFeitas: feitas }), socios, perguntas: RT.PERGUNTAS, blocos: RT.BLOCOS, estados: RT.ESTADOS, escolhas_motor: RT.ESCOLHAS_MOTOR, motores: RT.MOTORES_R, regras_ouro: RT.REGRAS_OURO,
    horizonte: RT.HORIZONTE, nao_fazer: RT.naoFazerNormalizar(nf?.itens), numeros };
}
async function roteiroSalvar(b, usuario) {
  const socios = RT.socStatus((await kv(RT.K_SOCIOS)) || {}), R = RT.roteiroAplicar(await kv(RT.K_ROTEIRO), b, usuario, { socios });
  await kv(RT.K_ROTEIRO, R); return { roteiro: R, status: RT.roteiroStatus(R, { socios, reunioesFeitas: await reunioesFeitas() }), socios };
}
async function _roteiroCtx({ n, pedido, respostaTela }) {
  const q = RT.PERGUNTAS.find(p => p.n === Number(n)); if (!q) throw Object.assign(new Error('Etapa inválida'), { status: 400 });
  const [A, prem, r] = await Promise.all([contextoAmplo(false).catch(() => null), premissasCtx(), kv(RT.K_ROTEIRO)]); // premissasCtx já traz renúncias, sócios e cadeiras
  const R = RT.roteiroNormalizar(r), anteriores = RT.PERGUNTAS.filter(p => p.n < q.n && R.etapas[p.n].resposta.trim()).map(p => `${p.n}. ${p.titulo} [${R.etapas[p.n].estado}] ${R.etapas[p.n].resposta.substring(0, 900)}`).join('\n');
  const sys = `Você é ATLAS, estrategista-chefe da Atlantyx (dados, BI, engenharia de dados e IA; três motores: alocação de pessoas, projetos e produtos próprios de IA). Você ajuda o fundador a responder UMA etapa do roteiro estratégico de 5 anos (${RT.HORIZONTE.inicio}–${RT.HORIZONTE.fim}).
Regras: (1) Números da Atlantyx só os que estão nos DADOS DA EMPRESA — cite a origem ("financeiro, últimos 12 meses"). (2) NUNCA apresente número de mercado, tamanho de mercado, múltiplo ou dado de concorrente como fato: se mencionar algo externo, escreva "(não verificado — fonte: ...)" ou "a confirmar". (3) Não use nomes de clientes; fale em "clientes de energia", "banco", etc. (4) É um RASCUNHO: termine com 1 a 3 perguntas que só o fundador pode responder. (5) Respeite a lista do que NÃO fazer. (6) Português do Brasil, direto, no máximo ~25 linhas, em tópicos curtos.${q.motores ? ' (7) Para cada motor sugira defender, evoluir ou transformar, com o porquê.' : ''}`;
  let pesq = ''; if (q.n <= 6) { try { const P0 = await kv(PQ.K_PESQUISA), ia = await mercadoIA(); pesq = PQ.pesquisaResumoTexto(P0, PQ.pesquisaStatus(P0, { mercado_ia: ia })) + (ia ? '\nANÁLISE DE MERCADO DA IA (1.4, NÃO VERIFICADA — tratar como hipótese): maturidade ' + (ia.panorama?.maturidade || '?') + '; atratividade ' + (ia.porter?.atratividade_geral || '?') + '; concorrentes citados: ' + (ia.concorrentes || []).map(c => c.nome).join(', ') : ''); } catch (_) {} }
  const socDet = q.n === RT.ETAPA_SOCIOS ? RT.sociosResumoTexto((await kv(RT.K_SOCIOS)) || {}, { detalhe: true }) : '';
  const usr = `ETAPA ${q.n} — ${q.titulo}\nO que cobrir: ${q.guia}\n${socDet ? socDet + '\n' : ''}${pesq ? pesq + '\n' : ''}${pedido ? 'PEDIDO DO FUNDADOR: ' + String(pedido).substring(0, 800) + '\n' : ''}\nRESPOSTA ATUAL DESTA ETAPA: ${String(respostaTela != null ? respostaTela : R.etapas[q.n].resposta).substring(0, 2000) || '(vazia)'}\n\nETAPAS ANTERIORES:\n${anteriores || '(nenhuma respondida)'}\n\nPREMISSAS, PLANO E RENÚNCIAS:\n${prem.substring(0, 6000)}\n\nDADOS DA EMPRESA (vivos): ${A ? JSON.stringify({ ano_atual: A.ano_atual, historico: A.historico, motores_12m: A.motores_12m, metas_por_ano: A.metas_por_ano, carteira_contratada: A.carteira_contratada?.total_previsto_13m, pessoas: A.pessoas?.ativos, propostas_12m: A.propostas_12m, contratos: A.contratos, projecao: A.projecao_3anos, erros: A.erros }).substring(0, 9000) : '(indisponíveis agora)'}`;
  return { q, sys, usr };
}
async function roteiroSugerir({ n, pedido }) {
  const { q, sys, usr } = await _roteiroCtx({ n, pedido });
  const sugestao = await claude(sys, [{ role: 'user', content: usr }], 1500);
  return { n: q.n, sugestao, aviso: 'Sugestão do ATLAS — revise, ajuste e só então valide. Nada foi salvo.' };
}
// v3.756: CONVERSA com a IA de estratégia dentro de cada pergunta da Trilha guiada. Mesmo contexto da sugestão (números vivos, premissas,
// renúncias, etapas anteriores, pesquisa) + o texto que está na tela. Nada é salvo: a conversa vive na tela e só o fundador grava e valida.
async function roteiroConversar({ n, mensagens, resposta_atual }) {
  const conv = RT.conversaLimpar(mensagens); if (!conv.length) throw Object.assign(new Error('Escreva a pergunta para a IA de estratégia'), { status: 400 });
  const { q, sys, usr } = await _roteiroCtx({ n, respostaTela: resposta_atual });
  const sysC = sys.replace('(4) É um RASCUNHO: termine com 1 a 3 perguntas que só o fundador pode responder.', '(4) Esta é uma CONVERSA sobre a etapa: responda ao que o fundador perguntou, sem repetir o contexto. Discorde quando os dados não sustentarem a ideia dele e diga o que falta para decidir. Quando ele pedir um texto para a resposta da etapa, escreva o texto pronto para colar. Se faltar um dado que só ele tem, pergunte.')
    + ' Você não salva nem valida nada: quem grava e valida a resposta é o fundador, na tela.';
  const msgs = [{ role: 'user', content: 'CONTEXTO DA ETAPA (dados do sistema, não é pergunta):\n' + usr }, { role: 'assistant', content: 'Contexto lido. Qual é a sua pergunta sobre esta etapa?' }, ...conv];
  const resposta = await claude(sysC, msgs, 1500);
  if (!resposta) throw Object.assign(new Error('A IA não respondeu — tente de novo'), { status: 502 });
  return { n: q.n, resposta };
}
async function naoFazerSalvar({ item, remover }, usuario) {
  const atual = RT.naoFazerNormalizar((await kv(RT.K_NAO_FAZER))?.itens);
  let L = atual;
  if (remover) L = atual.filter(x => x.id !== remover);
  else if (item) { if (!String(item.texto || '').trim()) throw Object.assign(new Error('Escreva o que a Atlantyx NÃO vai fazer'), { status: 400 });
    const ex = atual.find(x => x.id === item.id);
    const novo = { ...(ex || {}), ...item, id: ex ? ex.id : 'nf_' + Date.now().toString(36), criado_por: ex?.criado_por || usuario || null, criado_em: ex?.criado_em || new Date().toISOString() };
    L = ex ? atual.map(x => x.id === ex.id ? novo : x) : [novo, ...atual]; }
  L = RT.naoFazerNormalizar(L); await kv(RT.K_NAO_FAZER, { itens: L, em: new Date().toISOString(), por: usuario || null });
  return { nao_fazer: L };
}
async function naoFazerImportarPlano(usuario) { // traz os "não fazer" da síntese do plano vigente (Sala de Estratégia) — só os que ainda não estão na lista
  const P = await planoVigente(), lista = (P?.sintese?.nao_fazer || []).map(x => String(x).trim()).filter(Boolean);
  if (!lista.length) throw Object.assign(new Error('O plano vigente não tem itens de "o que NÃO fazer"'), { status: 400 });
  const atual = RT.naoFazerNormalizar((await kv(RT.K_NAO_FAZER))?.itens), ja = new Set(atual.map(x => x.texto.toLowerCase()));
  const novos = lista.filter(t => !ja.has(t.toLowerCase().substring(0, 300))).map((t, i) => ({ id: 'nf_' + Date.now().toString(36) + i, texto: t, motivo: '', origem: 'Plano vigente (Sala de Estratégia)', criado_por: usuario || null, criado_em: new Date().toISOString() }));
  const L = RT.naoFazerNormalizar([...novos, ...atual]); await kv(RT.K_NAO_FAZER, { itens: L, em: new Date().toISOString(), por: usuario || null });
  return { nao_fazer: L, importados: novos.length };
}
// ── v3.637: PASSO 0 — pesquisa de mercado e concorrência (antes da Reunião 1) ──
async function mercadoIA() { // última análise 1.4 (IA, sem fonte): só rascunho, nunca fato
  try {
    const [h] = await listarHistS1(['analise_mercado'], 1); if (!h) return null;
    const x = await obterHistS1(h.id), M = x?.dados?.mercado || null; if (!M) return null;
    const imp = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, v?.impacto || null])), forc = o => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v && typeof v === 'object').map(([k, v]) => [k, v.nivel || null]));
    return { id: h.id, em: h.criado_em, por: h.criado_por || null, idade_dias: Math.floor((Date.now() - new Date(h.criado_em).getTime()) / 864e5), nao_verificado: true,
      panorama: M.panorama_mercado || null, pestel: imp(M.pestel), porter: { ...forc(M['forças_porter']), atratividade_geral: M['forças_porter']?.atratividade_geral || null },
      concorrentes: (M.concorrentes || []).slice(0, 15), tendencias: (M.tendencias_favoraveis || []).slice(0, 6), oportunidades: (M.oportunidades_nao_exploradas || []).slice(0, 6), segmento_mais_quente: M.segmento_mais_quente || null };
  } catch (_) { return null; }
}
// v3.662/v3.666: rascunho da IA para o Passo 0. Tudo entra marcado "a confirmar": texto com "[Rascunho da IA — confirmar]", concorrente com origem "ia", número com fonte "Estimativa da IA".
// secao: mercado (padrão) · concorrentes (pesquisa na web, com link) · quadro (Atlantyx × pares) · potencial (por motor)
const WEB = n => [{ type: 'web_search_20250305', name: 'web_search', max_uses: n }];
const SYS_P0 = 'Você ajuda o fundador da Atlantyx (empresa brasileira de IA, análise de dados e engenharia de dados; três frentes: alocação de pessoas, projetos sob medida e produtos de IA; clientes: empresas médias e grandes, com força em energia e setor financeiro) a preparar a pesquisa de mercado e concorrência do planejamento 2027. Português do Brasil, frases curtas. Você escreve um RASCUNHO para o fundador revisar: nunca apresente palpite como fato; quando não achar um dado, diga "a levantar". Não cite clientes da Atlantyx pelo nome. Responda SOMENTE o JSON pedido.';
async function pesquisaPreencherIA(usuario, secao = 'mercado') {
  const [P0, ia, ca] = await Promise.all([kv(PQ.K_PESQUISA), mercadoIA(), kv('est:contexto_amplo')]); const P = PQ.pesquisaNormalizar(P0), hoje = new Date().toISOString().slice(0, 10);
  const salvar = async (sec, dados) => { await kv(PQ.K_PESQUISA, PQ.pesquisaAplicar(await kv(PQ.K_PESQUISA), { secao: sec, dados }, usuario || 'IA')); };
  const fim = async n => ({ ...(await pesquisaObter()), preenchidos: n, secao });
  if (secao === 'mercado') {
    const vazias = PQ.CAMPOS_MERCADO.filter(([k]) => !P.mercado[k].texto.trim()); if (!vazias.length) return fim(0);
    const sys = SYS_P0 + ' Escreva 2 a 4 frases por ficha. NUNCA escreva número, percentual, valor ou tamanho de mercado como fato — onde um número for necessário, escreva "número a levantar" e diga em qual tipo de fonte buscar (ex.: IDC, Gartner, ABES, ANEEL, PNCP). JSON: {"chave":"texto"} com exatamente as chaves pedidas.';
    const usr = 'FICHAS A PREENCHER:\n' + vazias.map(([k, r]) => '- ' + k + ': ' + r).join('\n') + '\n\nANÁLISE DE MERCADO DA IA (tela 1.4, não verificada):\n' + JSON.stringify(ia || { aviso: 'sem análise 1.4' }).slice(0, 6000) + (ca ? '\n\nCONTEXTO DA EMPRESA:\n' + JSON.stringify(ca).slice(0, 3000) : '');
    const o = json(await claude(sys, [{ role: 'user', content: usr }], 1800)); if (!o) throw Object.assign(new Error('A IA não devolveu o rascunho — tente de novo'), { status: 502 });
    const mercado = { ...P.mercado }; let n = 0; for (const [k] of vazias) { const v = String(o[k] || '').trim(); if (!v) continue; mercado[k] = { ...mercado[k], texto: ('[Rascunho da IA — confirmar] ' + v).slice(0, 1500) }; n++; }
    if (n) await salvar('mercado', mercado); return fim(n);
  }
  // v3.687: etapa 2 — clientes puxados do sistema (QuickBooks, faturado nos últimos 12 meses, com o motor do cadastro). A IA só
  // completa porte e setor. "Por que compra" e "o que faria sem nós" NÃO são preenchidos: são a conversa com o cliente.
  if (secao === 'clientes') {
    let cli = []; try { const r = await _t(chamar('financeiro', { action: 'margem_caixa', params: { meses: 12 } }), 50000); cli = r.clientes || r.margem_caixa?.clientes || r.data?.clientes || []; }
    catch (e) { throw Object.assign(new Error('Não consegui ler os clientes do financeiro (QuickBooks): ' + e.message), { status: 502 }); }
    const motorK = { 'Alocação': 'pessoas', 'Projeto': 'projetos', 'Produto/subscrição': 'produtos' }, nk = v => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
    const top = cli.filter(c => Number(c.faturada) > 0 && c.cliente && c.cliente !== '(sem cliente)').sort((a, b) => b.faturada - a.faturada).slice(0, 15);
    if (!top.length) throw Object.assign(new Error('O financeiro não devolveu clientes com faturamento nos últimos 12 meses'), { status: 404 });
    const lista = P.clientes.map(c => ({ ...c })), porNome = new Map(lista.map(c => [nk(c.cliente), c])); let n = 0; const tocados = [];
    for (const c of top) { let x = porNome.get(nk(c.cliente)), mud = false;
      if (!x) { x = { id: '', cliente: c.cliente, porte: '', setor: '', motor: '', receita_12m: null, por_que_compra: '', sem_nos: '', falta: '' }; lista.push(x); porNome.set(nk(c.cliente), x); mud = true; }
      if (!x.motor && motorK[c.motor]) { x.motor = motorK[c.motor]; mud = true; }
      if (x.receita_12m == null) { x.receita_12m = Math.round(Number(c.faturada)); mud = true; }
      if (mud) n++; if (!x.porte || !x.setor) tocados.push(x); }
    if (tocados.length) { try {
      const o = json(await claude(SYS_P0 + ' Para cada empresa da lista (clientes brasileiros de uma consultoria de dados e IA), devolva o porte ("grande", "média" ou "pequena") e o setor de atuação em até 3 palavras. Se não reconhecer a empresa, devolva "a confirmar" nos dois. JSON: {"<nome exato>":{"porte":"...","setor":"..."}}.', [{ role: 'user', content: 'EMPRESAS:\n' + tocados.map(x => '- ' + x.cliente).join('\n') }], 1500));
      for (const x of tocados) { const v = o && o[x.cliente]; if (!v) continue; if (!x.porte && v.porte) x.porte = String(v.porte).slice(0, 40); if (!x.setor && v.setor) x.setor = String(v.setor).slice(0, 60); }
    } catch (_) {} }
    if (n || tocados.length) await salvar('clientes', lista); return fim(n);
  }
  if (secao === 'concorrentes') {
    const falta = Math.max(0, 10 - P.concorrentes.length); if (!falta) return fim(0);
    const usr = 'Pesquise na web e liste ' + falta + ' concorrentes REAIS da Atlantyx no Brasil, cobrindo os 4 grupos: consultorias (consultorias grandes de dados e IA), fabricas (fábricas de software / integradoras), internas (equipes internas dos clientes — descreva o tipo, ex.: "área interna de dados de uma distribuidora de energia"), ferramentas (ferramentas prontas de IA e dados). Não repita: ' + (P.concorrentes.map(c => c.nome).join(', ') || '(nenhum ainda)') + (ia?.concorrentes?.length ? '. Candidatos já citados na análise 1.4 (confira antes de usar): ' + ia.concorrentes.map(c => c.nome).filter(Boolean).join(', ') : '') + '.\nPara cada um: nome; grupo (uma das 4 chaves); porte (funcionários ou faixa, se achar; senão "a levantar"); oferta (o que vende, 1 frase); preco ("não público — a levantar", salvo se achar preço publicado); forca (ponto forte, 1 frase); fonte (URL onde você viu).\nJSON: {"concorrentes":[{"nome":"","grupo":"","porte":"","oferta":"","preco":"","forca":"","fonte":""}]}';
    const o = json(await claudeTools(SYS_P0, usr, 3500, WEB(6))); const L = Array.isArray(o?.concorrentes) ? o.concorrentes : null; if (!L) throw Object.assign(new Error('A IA não devolveu a lista de concorrentes — tente de novo'), { status: 502 });
    const tem = new Set(P.concorrentes.map(c => c.nome.trim().toLowerCase())), novos = [];
    for (const c of L.slice(0, falta)) { const nome = String(c?.nome || '').trim(); if (!nome || tem.has(nome.toLowerCase())) continue; tem.add(nome.toLowerCase());
      novos.push({ nome, grupo: PQ.GRUPOS_CONC[c.grupo] ? c.grupo : '', porte: String(c.porte || 'a levantar'), oferta: String(c.oferta || ''), preco: String(c.preco || 'não público — a levantar'), forca: String(c.forca || ''), perdas: '', fonte: String(c.fonte || ''), data: hoje, origem: 'ia' }); }
    if (novos.length) await salvar('concorrentes', [...P.concorrentes, ...novos]); return fim(novos.length);
  }
  if (secao === 'quadro') {
    if (P.concorrentes.length < 3) throw Object.assign(new Error('Salve pelo menos 3 concorrentes na etapa 3 antes do quadro (use "Preencher com IA" na etapa 3)'), { status: 400 });
    const usr = 'Monte o quadro "como estamos": Atlantyx comparada a 3 pares escolhidos entre os concorrentes abaixo (os mais parecidos em porte e oferta).\nCRITÉRIOS (chave: nome): ' + PQ.CRITERIOS.map(([k, r]) => k + ': ' + r).join('; ') + '.\nCONCORRENTES (id · nome · grupo · oferta · força): ' + P.concorrentes.map(c => [c.id, c.nome, c.grupo, c.oferta, c.forca].join(' · ')).join(' | ') + '\nDADOS DA ATLANTYX (sistema): ' + JSON.stringify(ca || {}).slice(0, 3500) + '\nPara CADA critério dê: a nota da Atlantyx frente ao mercado ("melhor", "igual" ou "pior") com a evidência (use os dados do sistema quando existirem; se não houver dado, escreva "hipótese a confirmar: ..."); e a nota de cada par frente à Atlantyx ("melhor", "igual" ou "pior") com evidência curta ("percepção de mercado a confirmar" quando não houver fato).\nJSON: {"pares":["id1","id2","id3"],"celulas":{"<critério>":{"atlantyx":{"nota":"","evidencia":""},"<id do par>":{"nota":"","evidencia":""}}}}';
    const o = json(await claude(SYS_P0, [{ role: 'user', content: usr }], 2500)); if (!o?.celulas) throw Object.assign(new Error('A IA não devolveu o quadro — tente de novo'), { status: 502 });
    const ids = new Set(P.concorrentes.map(c => c.id)), pares = (P.quadro.pares.length ? P.quadro.pares : (Array.isArray(o.pares) ? o.pares : []).filter(x => ids.has(x)).slice(0, 3)); let n = 0;
    const celulas = JSON.parse(JSON.stringify(P.quadro.celulas)); for (const [k] of PQ.CRITERIOS) { celulas[k] = celulas[k] || {}; for (const col of ['atlantyx', ...pares]) { const at = celulas[k][col] || {}, v = o.celulas?.[k]?.[col]; if (at.nota || !v || !PQ.NOTAS[v.nota]) continue; celulas[k][col] = { nota: v.nota, evidencia: ('[Rascunho da IA — confirmar] ' + String(v.evidencia || '')).slice(0, 400) }; n++; } }
    if (n) await salvar('quadro', { pares, celulas }); return fim(n);
  }
  if (secao === 'potencial') {
    const rm = ca?.motores_12m ? Object.fromEntries(Object.entries(ca.motores_12m).map(([k, m]) => [k, m?.receita ?? null])) : {};
    const usr = 'Estime o potencial de mercado da Atlantyx no Brasil para cada frente (motor): ' + Object.entries(PQ.MOTORES).map(([k, r]) => k + ' = ' + r).join('; ') + '.\nPara cada motor estime: empresas_icp (quantas empresas no Brasil cabem no perfil ideal: médias e grandes que compram esse tipo de serviço), ticket_medio (R$ por ano por cliente) e conversao_pct (% realista em 12 meses para uma empresa do porte da Atlantyx). Pesquise na web bases públicas (IBGE/CEMPRE, ANEEL, Bacen, ABES, relatórios de mercado) para o número de empresas. Use os dados do sistema para ticket e conversão quando existirem.\nDADOS DO SISTEMA: ' + JSON.stringify(ca || {}).slice(0, 3500) + '\nEm "base" explique em 1 a 2 frases de onde veio cada número e o que é palpite; em "fonte" ponha a URL ou o nome da base usada para o número de empresas.\nJSON: {"pessoas":{"empresas_icp":0,"ticket_medio":0,"conversao_pct":0,"base":"","fonte":""},"projetos":{...},"produtos":{...}}';
    const o = json(await claudeTools(SYS_P0, usr, 2500, WEB(4))); if (!o) throw Object.assign(new Error('A IA não devolveu a estimativa — tente de novo'), { status: 502 });
    const pot = JSON.parse(JSON.stringify(P.potencial)); let n = 0; const nn = v => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : null; };
    for (const m of Object.keys(PQ.MOTORES)) { const at = pot[m], v = o[m]; if (!v) continue; let mud = false;
      if (at.empresas_icp == null && nn(v.empresas_icp)) { at.empresas_icp = Math.round(nn(v.empresas_icp)); mud = true; } if (at.ticket_medio == null && nn(v.ticket_medio)) { at.ticket_medio = Math.round(nn(v.ticket_medio)); mud = true; } if (at.conversao_pct == null && nn(v.conversao_pct)) { at.conversao_pct = Math.min(100, nn(v.conversao_pct)); mud = true; }
      if (at.receita_atual == null && rm[m] != null) { at.receita_atual = rm[m]; mud = true; }
      if (mud) { if (!at.fonte) at.fonte = ('Estimativa da IA (a confirmar): ' + String(v.fonte || 'sem fonte')).slice(0, 300); if (!at.data) at.data = hoje; if (!at.hipotese) at.hipotese = ('[Rascunho da IA] ' + String(v.base || '')).slice(0, 400); n++; } }
    if (n) await salvar('potencial', pot); return fim(n);
  }
  throw Object.assign(new Error('Seção inválida'), { status: 400 });
}
// v3.663: transcrição de fala no servidor (plano B da Torre quando o reconhecimento de voz do navegador não responde)
async function transcrever({ audio, mime } = {}) {
  const b64 = String(audio || ''); if (b64.length < 800) return { texto: '' }; if (b64.length > 3_500_000) throw Object.assign(new Error('Áudio longo demais — fale em trechos menores'), { status: 413 });
  const provs = [process.env.OPENAI_API_KEY && { nome: 'OpenAI', url: 'https://api.openai.com/v1/audio/transcriptions', chave: process.env.OPENAI_API_KEY, modelo: process.env.STT_MODEL || 'whisper-1' }, process.env.GROQ_API_KEY && { nome: 'Groq', url: 'https://api.groq.com/openai/v1/audio/transcriptions', chave: process.env.GROQ_API_KEY, modelo: 'whisper-large-v3-turbo' }].filter(Boolean);
  if (!provs.length) throw Object.assign(new Error('Transcrição pelo servidor não configurada: falta OPENAI_API_KEY ou GROQ_API_KEY nas variáveis da Vercel. Enquanto isso, digite a pergunta.'), { status: 503 });
  const buf = Buffer.from(b64, 'base64'), tipo = /mp4|m4a/.test(mime || '') ? 'audio/mp4' : /ogg/.test(mime || '') ? 'audio/ogg' : 'audio/webm', ext = tipo.split('/')[1]; let ultimo = null;
  for (const p of provs) { try { const fd = new FormData(); fd.append('file', new Blob([buf], { type: tipo }), 'fala.' + ext); fd.append('model', p.modelo); fd.append('language', 'pt'); fd.append('response_format', 'json');
      const ctrl = new AbortController(), tm = setTimeout(() => ctrl.abort(), 25000); let r; try { r = await fetch(p.url, { method: 'POST', headers: { Authorization: 'Bearer ' + p.chave }, body: fd, signal: ctrl.signal }); } finally { clearTimeout(tm); }
      const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(p.nome + ' [' + r.status + ']: ' + String(d?.error?.message || 'erro').slice(0, 160));
      return { texto: String(d.text || '').trim(), via: p.nome }; } catch (e) { ultimo = e; } }
  throw Object.assign(new Error('Transcrição falhou: ' + (ultimo?.name === 'AbortError' ? 'o serviço demorou demais' : ultimo?.message || 'erro')), { status: 502 });
}
async function pesquisaObter() {
  const [P0, ia, ca] = await Promise.all([kv(PQ.K_PESQUISA), mercadoIA(), kv('est:contexto_amplo')]);
  const P = PQ.pesquisaNormalizar(P0), st = PQ.pesquisaStatus(P, { mercado_ia: ia });
  const receita_motor = ca?.motores_12m ? Object.fromEntries(Object.entries(ca.motores_12m).map(([k, m]) => [k, m?.receita ?? null])) : null; // receita atual por motor, sistema (últimos 12 meses)
  return { pesquisa: P, status: st, mercado_ia: ia, receita_motor, potencial: Object.fromEntries(Object.entries(P.potencial).map(([m, x]) => [m, PQ.potencialCalc(x)])),
    campos_mercado: PQ.CAMPOS_MERCADO, grupos: PQ.GRUPOS_CONC, criterios: PQ.CRITERIOS, notas: PQ.NOTAS, motores: PQ.MOTORES, minimos: PQ.MIN };
}
async function pesquisaSalvar(b, usuario) { const P = PQ.pesquisaAplicar(await kv(PQ.K_PESQUISA), b, usuario); await kv(PQ.K_PESQUISA, P); return pesquisaObter(); }
async function pesquisaImportarIA(usuario) {
  const ia = await mercadoIA(); if (!ia) throw Object.assign(new Error('Ainda não há análise de mercado (1.4). Gere a análise primeiro.'), { status: 400 });
  const { P, importados } = PQ.pesquisaImportarIA(await kv(PQ.K_PESQUISA), ia.concorrentes, usuario); await kv(PQ.K_PESQUISA, P); return { ...(await pesquisaObter()), importados };
}
async function jornadaObter() {
  // v3.662: leituras em paralelo; a análise 1.4 (pesada) espera no máximo 2,5 s — sem ela a jornada abre do mesmo jeito
  const [so, rt, ia, P0, J0] = await Promise.all([kv(RT.K_SOCIOS), kv(RT.K_ROTEIRO), Promise.race([mercadoIA(), new Promise(r => setTimeout(() => r(null), 2500))]), kv(PQ.K_PESQUISA), kv(JN.K_JORNADA)]);
  const st = RT.roteiroStatus(RT.roteiroNormalizar(rt), { socios: RT.socStatus(so || {}) }), passo0 = PQ.pesquisaStatus(P0, { mercado_ia: ia });
  return { jornada: JN.jornadaGerar(J0, st, passo0) };
}
async function jornadaSalvar(b, usuario) { const E = JN.jornadaAplicar(await kv(JN.K_JORNADA), b, usuario); await kv(JN.K_JORNADA, E); return jornadaObter(); }
async function calendarioObter() { return { calendario: RT.calendarioGerar(await kv(RT.K_CALENDARIO)), checklist: RT.CHECKLIST_REVISAO, gatilhos_tipos: RT.GATILHOS, horizonte: RT.HORIZONTE }; }
async function calendarioSalvar(b, usuario) { const E = RT.calendarioAplicar(await kv(RT.K_CALENDARIO), b, usuario); await kv(RT.K_CALENDARIO, E); return { calendario: RT.calendarioGerar(E) }; }
// realizado do semestre (até hoje) pelos motores do financeiro (fin_v2) — receita e margem por motor; caixa atual do contexto
async function orcamentoRealizado(sem) {
  const { ini, fim } = RT.semestreDatas(sem), hoje = RT.hojeBR(); if (ini > hoje) return { futuro: true };
  const ate = fim < hoje ? fim : hoje;
  try { const r = await _t(chamar('financeiro', { action: 'fin_v2', params: { tela: 'executiva', data_inicio: ini, data_fim: ate } }), 50000), M = r?.fin_v2?.motores?.motores;
    if (!M) return { erro: r?.fin_v2?.erro || 'motores sem dados', ate };
    return { ate, receita: Object.fromEntries(Object.keys(RT.MOTORES_R).map(k => [k, Math.round(Number(M[k]?.receita) || 0)])), mc_pct: Object.fromEntries(Object.keys(RT.MOTORES_R).map(k => [k, M[k]?.margem_contribuicao_pct ?? M[k]?.margem_bruta_pct ?? null])), erros: r?.fin_v2?.erros || [] };
  } catch (e) { return { erro: e.message, ate }; }
}
async function orcamentoObter({ semestre, com_realizado = true } = {}) {
  const sem = RT.semestres().includes(semestre) ? semestre : RT.semestreAtual(), todos = (await kv(RT.K_ORCAMENTO)) || {}, salvo = todos[sem];
  let sugerido = null; try { const pj = await projecaoObter({}); sugerido = RT.orcamentoSugerido(pj.projecao, sem); } catch (_) {}
  let caixa = null; try { caixa = (await contexto(false))?.financeiro?.caixa ?? null; } catch (_) {}
  return { semestre: sem, semestres: RT.semestres().map(s => ({ id: s, status: todos[s] ? RT.orcamentoNormalizar(todos[s]).status : null })), orcamento: salvo ? RT.orcamentoNormalizar(salvo) : null, sugerido,
    realizado: com_realizado ? await orcamentoRealizado(sem) : null, caixa_atual: caixa, motores: RT.MOTORES_R };
}
async function orcamentoSalvar({ semestre, orcamento, acao }, usuario) {
  if (!RT.semestres().includes(semestre)) throw Object.assign(new Error('Semestre inválido'), { status: 400 });
  const todos = (await kv(RT.K_ORCAMENTO)) || {}, ex = todos[semestre] ? RT.orcamentoNormalizar(todos[semestre]) : null, agora = new Date().toISOString();
  const o = RT.orcamentoNormalizar({ ...(ex || {}), ...(orcamento || {}), status: ex?.status || 'rascunho', aprovado_em: ex?.aprovado_em, aprovado_por: ex?.aprovado_por, revisado_em: ex?.revisado_em, revisado_por: ex?.revisado_por });
  if (acao === 'aprovar') { o.status = 'aprovado'; o.aprovado_em = agora; o.aprovado_por = usuario || null; }
  if (acao === 'revisar') { if (!ex || ex.status === 'rascunho') throw Object.assign(new Error('Aprove o orçamento antes de registrar a revisão'), { status: 400 }); o.status = 'revisado'; o.revisado_em = agora; o.revisado_por = usuario || null; }
  o.atualizado_em = agora; todos[semestre] = o; await kv(RT.K_ORCAMENTO, todos);
  return orcamentoObter({ semestre, com_realizado: false });
}

// ── v3.342: ALINHAMENTO DE SÓCIOS, QUATRO CADEIRAS E EXERCÍCIO PESSOAL (privado, por login, só com "Salvar") ──
async function sociosObter(usuario) {
  const [so, ca, pe] = await Promise.all([kv(RT.K_SOCIOS), kv(RT.K_CADEIRAS), usuario ? kv(RT.kPessoal(usuario)) : null]);
  const S = RT.sociosNormalizar(so || {}), C = RT.cadeirasNormalizar(ca || {});
  return { socios: S, status: RT.socStatus(S), opcoes: RT.OPC_SOCIO, campos: RT.CAMPOS_SOCIO, cadeiras: C, cadeiras_def: RT.CADEIRAS, cadeiras_alertas: RT.cadeirasAlertas(C),
    pessoal: pe ? RT.pessoalNormalizar(pe) : null, pessoal_disponivel: !!usuario };
}
async function sociosSalvar({ socios, ultima_conversa }, usuario) {
  const ex = RT.sociosNormalizar((await kv(RT.K_SOCIOS)) || {});
  const S = RT.sociosNormalizar({ ...ex, socios: Array.isArray(socios) ? socios : ex.socios, ultima_conversa: ultima_conversa !== undefined ? ultima_conversa : ex.ultima_conversa });
  const ids = new Set(S.socios.map(x => x.id)); S.acordos = Object.fromEntries(Object.entries(S.acordos).filter(([k]) => { const [, a, b] = k.split(':'); return ids.has(a) && ids.has(b); }));
  S.atualizado_em = new Date().toISOString(); await kv(RT.K_SOCIOS, { ...S, por: usuario || null });
  return sociosObter(usuario);
}
async function sociosAcordo({ chave, texto, remover }, usuario) {
  const S = RT.sociosNormalizar((await kv(RT.K_SOCIOS)) || {});
  if (!RT.sociosDivergencias(S).some(d => d.chave === chave)) throw Object.assign(new Error('Divergência não encontrada (os sócios mudaram?)'), { status: 400 });
  if (remover) delete S.acordos[chave];
  else { if (String(texto || '').trim().length < 10) throw Object.assign(new Error('Escreva o acordo entre os sócios (pelo menos uma frase)'), { status: 400 }); S.acordos[chave] = { texto: String(texto).substring(0, 800), em: new Date().toISOString(), por: usuario || null }; }
  await kv(RT.K_SOCIOS, { ...S, atualizado_em: new Date().toISOString() }); return sociosObter(usuario);
}
async function cadeirasSalvar({ cadeiras }, usuario) {
  const C = RT.cadeirasNormalizar({ ...(cadeiras || {}), atualizado_em: new Date().toISOString() }); await kv(RT.K_CADEIRAS, C); return sociosObter(usuario);
}
async function pessoalSalvar({ pessoal, apagar }, usuario) {
  if (!usuario) throw Object.assign(new Error('Exercício pessoal só com o fundador logado'), { status: 403 });
  if (apagar) { const sql = await getSql(); await sql`DELETE FROM kv_store WHERE key=${RT.kPessoal(usuario)}`; return { pessoal: null }; }
  const P = RT.pessoalNormalizar({ ...(pessoal || {}), salvo_em: new Date().toISOString() }); await kv(RT.kPessoal(usuario), P); return { pessoal: P };
}

async function handler(req, res) {
  // v3.240: cron mensal — a ATLAS sugere o ajuste fino do plano vigente (fica pendente, nada muda sem o fundador)
  // v3.401: cron semanal (quinta, 9h de Brasília) — reanálise de Investimentos & Retiradas quando o Copom decide.
  // Lê a Selic meta na API aberta do Banco Central (série SGS 432, sem chave): mudou desde a última análise → reanalisa;
  // sem mudança, reanalisa mesmo assim a cada 45 dias (intervalo entre reuniões do Copom), para cobrir decisão de manutenção.
  if (req.method === 'GET' && ['investimentos', 'margem_caixa_mensal', 'ajuste_plano'].includes(req.query?.cron)) { const g = await liberado('simulacoes'); if (!g.ok) return res.status(200).json({ success: true, pulado: g.motivo }); } // v3.566
  if (req.method === 'GET' && req.query?.cron === 'investimentos') {
    try { const ult = await kv('inv:ultima'); if (!ult) return res.status(200).json({ success: true, pulado: 'o fundador ainda não rodou a primeira análise' });
      let selic = null; try { const r = await fetch('https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json', { signal: AbortSignal.timeout(15000) }); const j = await r.json(); selic = Number(String(j?.[0]?.valor || '').replace(',', '.')) || null; } catch (_) {}
      const dias = (Date.now() - Date.parse(ult.em)) / 864e5, selicAnt = Number(ult.macro?.brasil?.selic_pct) || null;
      const mudou = selic != null && selicAnt != null && Math.abs(selic - selicAnt) >= 0.05;
      if (!mudou && dias < 45) return res.status(200).json({ success: true, pulado: 'Selic ' + (selic ?? '?') + '% sem mudança desde a última análise (' + Math.round(dias) + ' dias)' });
      if (dias < 5) return res.status(200).json({ success: true, pulado: 'análise feita há menos de 5 dias' });
      const r = await investimentosAnalisar({ claude, claudeTools, kv, chamar, contexto, contextoAmplo, propositoPessoal, salvarHistorico: salvarHistoricoS1 }, { params: { ...(ult.params || {}) } }, 'robô Copom');
      await kv('inv:cron', { em: new Date().toISOString(), motivo: mudou ? 'Selic mudou de ' + selicAnt + '% para ' + selic + '%' : 'reanálise periódica (45 dias)', historico_id: r.historico_id });
      return res.status(200).json({ success: true, motivo: mudou ? 'selic_mudou' : 'periodica', selic, selic_anterior: selicAnt, historico_id: r.historico_id }); }
    catch (e) { return res.status(500).json({ success: false, error: e.message }); }
  }
  if (req.method === 'GET' && req.query?.cron === 'margem_caixa_mensal') { // v3.524: compara o simulado com o realizado (só leitura; grava apenas o log sim:log)
    try { const L = (await kv(ES.K_CENARIOS)) || []; if (!L.length) return res.status(200).json({ success: true, pulado: 'nenhum cenário salvo' });
      const c = L.at(-1), d = await EP.obter({ kv }), sim = ES.simular(c, d.produtos, d.esteiras, d.premissas); let real = null; try { real = (await chamar('financeiro', { action: 'margem_caixa', params: { meses: 12 } })).metas || null; } catch (_) {}
      const ctx = EI.contexto(sim, d.premissas, c, d.esteiras) + '\nREALIZADO (QuickBooks, 12 meses): ' + (real ? JSON.stringify({ receita: real.receita_12m, ebitda_pct: real.ebitda_pct, caixa_operacional: real.caixa_operacional_12m, conversao_caixa: real.conversao_caixa_12m, arr_proxy_pct: real.arr_proxy_pct }) : 'indisponível');
      const resposta = await claude(EI.SISTEMA, [{ role: 'user', content: ctx + '\n\nCompare a margem e o caixa SIMULADOS com os REALIZADOS e diga onde divergem e por quê. ' + EI.PERGUNTA_MARGEM_CAIXA }], 1800);
      const log = (await kv('sim:log')) || []; log.push({ em: new Date().toISOString(), tipo: 'margem_caixa_mensal', cenario: c.nome, resposta }); await kv('sim:log', log.slice(-24));
      return res.status(200).json({ success: true, cenario: c.nome }); } catch (e) { return res.status(500).json({ success: false, error: e.message }); }
  }
  if (req.method === 'GET' && req.query?.cron === 'ajuste_plano') {
    try { const L = (await kv(K_AJUSTES)) || []; const ult = L.find(x => x.automatico);
      if (ult && Date.now() - Date.parse(ult.em) < 25 * 864e5) return res.status(200).json({ success: true, pulado: 'sugestão automática recente' });
      if (!(await kv(K_VIGENTE))?.plano) return res.status(200).json({ success: true, pulado: 'sem plano vigente' });
      return res.status(200).json({ success: true, ...(await planoEstrSugerir({ automatico: true })) }); }
    catch (e) { return res.status(500).json({ success: false, error: e.message }); }
  }
  try {
    const b = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {}; const sql = await getSql();
    const usuario = req.sessao?.login || req.usuario || null;
    const acoes = {
      inicio: async () => { const [prem, plano, conv, sess] = await Promise.all([premissas(), planoVigente(), sql`SELECT id, titulo, atualizado_em FROM est_conversas ORDER BY atualizado_em DESC LIMIT 15`, sql`SELECT id, tema, status, agentes, atualizado_em FROM est_sessoes ORDER BY atualizado_em DESC LIMIT 15`]);
        return { agentes: AGENTES, comite_padrao: COMITE_PADRAO, conselho_todos: CONSELHO_TODOS, premissas: prem, premissas_padrao: prem === PREMISSAS_PADRAO, plano, conversas: conv, sessoes: sess }; },
      contexto: async () => ({ contexto: await contexto(!!b.forcar) }),
      contexto_amplo: async () => ({ contexto: await contextoAmplo(!!b.forcar) }), // v3.286
      projecao_obter: () => projecaoObter(b), projecao_calcular: async () => ({ projecao: projetar3(b.premissas || {}, await baseProjecao(false)) }),
      projecao_salvar: () => projecaoSalvar(b, usuario), projecao_ia: () => projecaoIA(b), projecao_para_metas: () => projecaoParaMetas(b),
      premissas_salvar: async () => { const t = String(b.texto || '').trim(); if (t.length < 30) throw new Error('Escreva as premissas (pelo menos algumas frases)'); await kv('est:premissas', { texto: t.substring(0, 6000), em: new Date().toISOString(), por: usuario }); return { ok: true }; },
      chat: () => chat({ ...b, _usuario: usuario }),
      transcrever: () => transcrever(b),
      conselho_chat: () => conselhoChat({ ...b, _usuario: usuario }),
      tarefas_criar: () => tarefasCriar({ ...b, _usuario: usuario }), // v3.410 // v3.404: Sala do Conselho (todos os agentes + Conselheiro do Contra)
      // v3.400: Investimentos e retiradas (tela do Financeiro) — só o fundador
      investimentos_obter: () => (soFundador(req), investimentosObter({ kv })),
      investimentos_params: () => (soFundador(req), investimentosParamsSalvar({ kv }, b)),
      investimentos_analisar: () => (soFundador(req), investimentosAnalisar({ claude, claudeTools, kv, chamar, contexto, contextoAmplo, propositoPessoal, salvarHistorico: salvarHistoricoS1 }, b, usuario)),
      conversa: async () => ({ conversa: (await sql`SELECT * FROM est_conversas WHERE id=${b.id}`)[0] || null }),
      conversa_excluir: async () => { await sql`DELETE FROM est_conversas WHERE id=${b.id}`; return { ok: true }; },
      moat_obter: async () => moatObter({ kv, sql: await getSql() }),   // v3.439: MOAT no planejamento
      moat_analisar: async () => { const prem = await premissas().catch(() => ''); const pc = await premissasCtx().catch(() => prem); let ctxT = ''; try { ctxT = resumoCtx(await contexto(false), 22000); } catch (e) { ctxT = 'contexto indisponível: ' + e.message; }
        return moatAnalisar({ claude, kv, sql: await getSql(), contextoTxt: ctxT, premissasTxt: pc.replace(/MOAT \(vantagem[\s\S]*$/, '') }, b, usuario); },
      sim_obter: () => (soFundador(req), EP.obter({ kv })), sim_premissas_salvar: () => (soFundador(req), EP.premissasSalvar({ kv }, b, usuario)),
      sim_produto_salvar: async () => { soFundador(req); const at = b.id ? ((await kv(EP.K_PRODUTOS)) || []).find(x => x.id === b.id) : null; await EX.exigirProposta({ kv }, b, at); return EP.produtoSalvar({ kv }, b, usuario); },
      sim_produto_acao: async () => { soFundador(req); if (b.acao === 'duplicar') await EX.exigirProposta({ kv }, b, null); return EP.produtoAcao({ kv }, b, usuario); },
      sim_propostas: () => (soFundador(req), EX.propostasListar({ kv })), sim_proposta_salvar: () => (soFundador(req), EX.propostaSalvar({ kv }, b, usuario)), sim_proposta_decidir: () => (soFundador(req), EX.propostaDecidir({ kv }, b, usuario)),
      sim_catalogo: () => (soFundador(req), EX.catalogoObter({ kv })), sim_catalogo_congelar: () => (soFundador(req), EX.catalogoCongelar({ kv }, b, usuario)), sim_catalogo_descongelar: () => (soFundador(req), EX.catalogoDescongelar({ kv }, b, usuario)), sim_esteira_salvar: () => (soFundador(req), EP.esteiraSalvar({ kv }, b, usuario)), sim_esteira_excluir: () => (soFundador(req), EP.esteiraExcluir({ kv }, b)), sim_esteira_previa: () => (soFundador(req), EP.esteiraPrevia({ kv }, b)), sim_calcular: () => (soFundador(req), EP.previa({ kv }, b)), sim_sementes: () => (soFundador(req), EP.carregarSementes({ kv }, usuario)),
      moat_tese_salvar: () => (soFundador(req), moatTeseSalvar({ kv }, b, usuario)),
      mapa_obter: () => mapaObter(req), mapa_salvar: () => (soFundador(req), mapaSalvar(b, usuario, req)), mapa_restaurar: () => (soFundador(req), mapaRestaurar(req)), mapa_ia: () => mapaIA(b), mapa_empresa: () => mapaEmpresa(), mapa_trazer: () => (soFundador(req), mapaTrazer(b)), mapa_ideias: () => (soFundador(req), mapaIdeias(b)),   // v3.791
      norte_plano: () => nortePlano(usuario), norte_obter: async () => ({ plano: await kv('norte:plano'), tem_proposito: !!(await kv('proposito')) }),
      sala_abrir: () => salaAbrir(b), sala_rodada: () => salaRodada(b), sala_sintese: () => salaSintese(b), sala_aprovar: () => salaAprovar(b, usuario), sala_acoes: () => salaAcoes(b),
      sala_obter: async () => ({ sessao: (await sql`SELECT * FROM est_sessoes WHERE id=${b.id}`)[0] || null }),
      sala_excluir: async () => { await sql`DELETE FROM est_sessoes WHERE id=${b.id}`; return { ok: true }; },
      // v3.240: plano estratégico cadastrado
      plano_estr_obter: () => planoEstrObter(), plano_estr_simular: async () => ({ sim: planoSimular(b.plano || {}) }),
      plano_estr_salvar: () => planoEstrSalvar(b, usuario), plano_estr_aprovar: () => planoEstrAprovar(b, usuario),
      plano_estr_restaurar: () => planoEstrRestaurar(b), plano_estr_inicial: async () => ({ plano: planoInicial() }),
      plano_estr_sugerir: () => planoEstrSugerir(), plano_estr_ajuste_decidir: () => planoEstrAjusteDecidir(b, usuario),
      // v3.341: trilha guiada (5 anos) — só o fundador; nao_fazer_checar é aberto a quem usa a Esteira (só devolve o aviso)
      roteiro_obter: () => (soFundador(req), roteiroObter()), roteiro_salvar: () => (soFundador(req), roteiroSalvar(b, usuario)), roteiro_sugerir: () => (soFundador(req), roteiroSugerir(b)), roteiro_conversar: () => (soFundador(req), roteiroConversar(b)),
      nao_fazer_listar: async () => (soFundador(req), { nao_fazer: RT.naoFazerNormalizar((await kv(RT.K_NAO_FAZER))?.itens) }), nao_fazer_salvar: () => (soFundador(req), naoFazerSalvar(b, usuario)),
      nao_fazer_importar_plano: () => (soFundador(req), naoFazerImportarPlano(usuario)),
      nao_fazer_checar: async () => ({ conflitos: RT.naoFazerChecar((await kv(RT.K_NAO_FAZER))?.itens, [b.titulo, b.texto].filter(Boolean).join(' \n ').substring(0, 6000)) }),
      revisao_calendario: () => (soFundador(req), calendarioObter()), revisao_calendario_salvar: () => (soFundador(req), calendarioSalvar(b, usuario)),
      pesquisa_obter: () => (soFundador(req), pesquisaObter()), pesquisa_salvar: () => (soFundador(req), pesquisaSalvar(b, usuario)), pesquisa_importar_ia: () => (soFundador(req), pesquisaImportarIA(usuario)), pesquisa_preencher_ia: () => (soFundador(req), pesquisaPreencherIA(usuario, b.secao || 'mercado')), jornada_obter: () => (soFundador(req), jornadaObter()), jornada_salvar: () => (soFundador(req), jornadaSalvar(b, usuario)), // v3.526
      socios_obter: () => (soFundador(req), sociosObter(usuario)), socios_salvar: () => (soFundador(req), sociosSalvar(b, usuario)), socios_acordo: () => (soFundador(req), sociosAcordo(b, usuario)), // v3.342
      cadeiras_salvar: () => (soFundador(req), cadeirasSalvar(b, usuario)), pessoal_salvar: () => (soFundador(req), pessoalSalvar(b, usuario)),
      orcamento_obter: () => (soFundador(req), orcamentoObter(b)), orcamento_salvar: () => (soFundador(req), orcamentoSalvar(b, usuario)),
      ritos: async () => { try { const r = await chamar('reunioes', { action: 'ritos' }); return { ritos: (r.ritos || []).filter(x => x.ativo).map(x => ({ id: x.id, nome: x.nome, proxima_br: x.proxima_br })) }; } catch (_) { return { ritos: [] }; } },
    };
    if (!acoes[b.action]) return res.status(400).json({ success: false, error: 'Ação desconhecida' });
    return res.status(200).json({ success: true, ...(await acoes[b.action]()) });
  } catch (e) { console.error('[estrategia]', e.message); return res.status(e.status || 500).json({ success: false, error: e.message, ...(e.codigo ? { codigo: e.codigo, faltam: e.faltam || [] } : {}) }); }
}
export default comGuarda(handler, 'estrategia');
