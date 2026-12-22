import { comGuarda } from '../lib/qa-guard.js';
const _hojeBRf = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }); // v3.231: hoje em Brasília
import { termoPendencias, previsaoPagamento, dia as _diaT, PRAZO_TERMO_DIAS as _PRAZO_TERMO } from '../lib/termo-regras.js'; // v3.129
import * as TREP from '../lib/termo-repetir.js'; // v3.787: repetir um termo nos meses seguintes
import { mesmoTermo as _mesmoTermo, mesDoPeriodo as _mesDoPeriodo } from '../lib/termo-periodo.js'; // v3.753: termo recorrente — mesmo número em meses diferentes não é duplicado
import * as RET from '../lib/retencao-fatura.js'; // v3.246: fatura já descontada do imposto retido

// v2.88: compatibilidade com o driver @neondatabase/serverless 0.10.x — nele NÃO existe sql.query();
// SQL montado em texto é executado chamando sql(texto, params). Nas versões ≥1.0 é sql.query(texto, params).
// Antes, toda chamada sql.query() falhava em silêncio: colunas novas nunca eram criadas.
const _q = (db, texto, params) => (typeof db.query === 'function' ? db.query(texto, params) : db(texto, params));
// api/faturamento.js — v1.17
// Kanban de Faturamento: Elaboração do Termo → Aprovação → Emissão de NF →
// Envio de NF (confere e-mail atlanteambr@gmail.com) → Pagamento (confere QuickBooks).
//
// Setup necessário (uma vez):
//   1. npm i imapflow   (para checar o e-mail; sem isso, "Verificar e-mail" retorna
//      instrução — nada mais quebra)
//   2. Vercel → Environment Variables:
//        EMAIL_IMAP_USER = atlanteambr@gmail.com
//        EMAIL_IMAP_PASS = senha de app do Gmail (myaccount.google.com/apppasswords —
//                           requer verificação em 2 etapas ativada)
//      (EMAIL_IMAP_HOST/PORT são opcionais; default imap.gmail.com:993)
//   3. QuickBooks: reaproveita a conexão já configurada em api/financeiro.js
//      (tokens no banco, action 'gerente_financeiro'/'qb_status' etc.)
//
// Todas as tabelas são criadas automaticamente (ensureTabelas) na 1ª chamada.

// v2.11: nova coluna 'pago' entre pagamento e concluído. O sistema move para 'pago' quando
// detecta o pagamento; 'concluído' passa a ser fechamento manual.
const STATUS = ['elaboracao', 'aprovacao', 'emissao_nf', 'envio_nf', 'pagamento', 'pago', 'concluido'];
const STATUS_LABEL = {
  elaboracao: 'Elaboração do Termo', aprovacao: 'Aprovação do Termo', emissao_nf: 'Emissão de Nota Fiscal',
  envio_nf: 'Envio de Nota Fiscal', pagamento: 'Pagamento', pago: 'Pago', concluido: 'Concluído',
};

let _sql = null;
async function getSql() {
  if (_sql) return _sql;
  const { neon, types } = await import('@neondatabase/serverless');
  // v3.113: colunas DATE voltam como texto 'AAAA-MM-DD'. O driver devolvia objeto Date e o código fazia
  // String(data).split('T')[0] → "" ou "Wed Oct 14 2026 00:00:00 GM" (datas vazias na agenda, marcos, contratos, CNAB)
  try { types?.setTypeParser?.(1082, v => v); } catch (_) {}
  _sql = neon(process.env.DATABASE_URL);
  await ensureTabelas(_sql);
  return _sql;
}

async function ensureTabelas(sql) {
  await sql`CREATE TABLE IF NOT EXISTS termos_faturamento (
    id TEXT PRIMARY KEY,
    projeto TEXT, fase TEXT, contratante TEXT, contratada TEXT, cnpj_fornecedor TEXT,
    periodo_medicao TEXT, numero_termo TEXT, parcela TEXT, marco_projeto TEXT,
    valor_mensal_sustentacao NUMERIC DEFAULT 0, valor_total_termo NUMERIC DEFAULT 0,
    status TEXT DEFAULT 'elaboracao',
    arquivo_nome TEXT,
    criado_em TIMESTAMPTZ DEFAULT NOW(), atualizado_em TIMESTAMPTZ DEFAULT NOW(),
    aprovado_em TIMESTAMPTZ, aprovado_por TEXT,
    nf_verificado_em TIMESTAMPTZ, nf_status TEXT DEFAULT 'pendente',
    nf_soma NUMERIC DEFAULT 0, nf_diferenca NUMERIC DEFAULT 0, nf_alerta_enviado_em TIMESTAMPTZ,
    pagamento_verificado_em TIMESTAMPTZ, pagamento_status TEXT DEFAULT 'pendente',
    observacoes TEXT
  )`;
  await sql`CREATE TABLE IF NOT EXISTS termos_empresas (
    id TEXT PRIMARY KEY, termo_id TEXT REFERENCES termos_faturamento(id) ON DELETE CASCADE,
    ordem INT DEFAULT 0, empresa TEXT, contrato TEXT, ncm TEXT, centro_custo TEXT, diferimento TEXT,
    valor_total_contrato NUMERIC DEFAULT 0, percentual NUMERIC DEFAULT 0,
    valor_ja_faturado NUMERIC DEFAULT 0, valor_parcela_anterior NUMERIC DEFAULT 0,
    valor_parcela NUMERIC DEFAULT 0, saldo_contrato NUMERIC DEFAULT 0,
    nf_numero TEXT, nf_valor NUMERIC, nf_data TEXT, nf_status TEXT DEFAULT 'pendente',
    pagamento_status TEXT DEFAULT 'pendente', pagamento_data TEXT,
    qb_invoice_id TEXT, qb_invoice_doc TEXT, qb_lancado_em TIMESTAMPTZ, qb_erro TEXT
  )`;
  // v1.18: migração leve p/ bancos já existentes (colunas novas sem quebrar dados)
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS qb_invoice_id TEXT`; } catch (_) {}
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS qb_invoice_doc TEXT`; } catch (_) {}
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS qb_lancado_em TIMESTAMPTZ`; } catch (_) {}
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS pagamento_obs TEXT`; } catch (_) {}
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS pagamento_status TEXT`; } catch (_) {}
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS cnpj TEXT`; } catch (_) {}   // v2.41: CNPJ do cliente da nota
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS qb_erro TEXT`; } catch (_) {}
  await sql`CREATE TABLE IF NOT EXISTS termos_notas_encontradas (
    id TEXT PRIMARY KEY, termo_id TEXT REFERENCES termos_faturamento(id) ON DELETE CASCADE,
    empresa_id TEXT, email_assunto TEXT, email_data TIMESTAMPTZ, email_remetente TEXT,
    anexo_nome TEXT, nf_numero TEXT, nf_valor NUMERIC, nf_chave TEXT, tipo_arquivo TEXT,
    arquivo_url TEXT, origem TEXT DEFAULT 'email',
    criado_em TIMESTAMPTZ DEFAULT NOW()
  )`;
  try { await sql`ALTER TABLE termos_notas_encontradas ADD COLUMN IF NOT EXISTS arquivo_url TEXT`; } catch (_) {}
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS pagamento_origem TEXT`; } catch (_) {} // v1.34
  try { await sql`ALTER TABLE termos_notas_encontradas ADD COLUMN IF NOT EXISTS origem TEXT DEFAULT 'email'`; } catch (_) {}
  // v1.94: confirmação de que as notas entraram no portal de fornecedores da CPFL e estão
  // programadas para pagamento. É o analista financeiro quem marca — o sistema não tem
  // acesso ao portal, então não pode inferir isso sozinho.
  for (const col of [
    'cpfl_confirmado BOOLEAN DEFAULT false',
    'cpfl_confirmado_em TIMESTAMPTZ',
    'cpfl_confirmado_por TEXT',
    'cpfl_observacao TEXT',
    'cpfl_previsao_pagamento DATE',
    'entrou_em_envio_nf TIMESTAMPTZ',     // para medir há quantos dias está nessa etapa
    'data_termo DATE',                    // v2.56: data do termo (emissão) — base do prazo de 35 dias
    'concluido_em TIMESTAMPTZ',           // v2.10
    'pago_em TIMESTAMPTZ',                // v2.11
    'concluido_motivo TEXT',              // v2.10
  ]) {
    try { await _q(sql, `ALTER TABLE termos_faturamento ADD COLUMN IF NOT EXISTS ${col}`); }
    catch (e) { console.error('[FAT] MIGRAÇÃO FALHOU — coluna', col.split(' ')[0], ':', e.message, '| funções que dependem dela ficam degradadas'); }
  }
}

// v1.94: o analista marca que as notas estão no sistema da CPFL programadas para pagamento
async function cpflConfirmar({ termo_id, confirmado = true, por, observacao, previsao_pagamento } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  const sql = await getSql();
  // v2.24: confere se as colunas existem antes do UPDATE. Se a migração falhou (sem permissão
  // de ALTER), o erro sai claro em vez de "column does not exist" genérico.
  for (const col of ['cpfl_confirmado BOOLEAN DEFAULT false','cpfl_confirmado_em TIMESTAMPTZ','cpfl_confirmado_por TEXT','cpfl_observacao TEXT','cpfl_previsao_pagamento DATE']) {
    try { await _q(sql, `ALTER TABLE termos_faturamento ADD COLUMN IF NOT EXISTS ${col}`); } catch (_) {}
  }
  const cols = await sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'termos_faturamento' AND column_name LIKE 'cpfl_%'`;
  const tem = new Set(cols.map(c => c.column_name));
  const faltam = ['cpfl_confirmado','cpfl_confirmado_em','cpfl_confirmado_por','cpfl_observacao','cpfl_previsao_pagamento'].filter(c => !tem.has(c));
  if (faltam.length) {
    const err = new Error(`As colunas ${faltam.join(', ')} não existem na tabela termos_faturamento e o sistema não tem permissão para criá-las.`);
    err.dica = 'Rode no console SQL do Neon: ' + faltam.map(c => `ALTER TABLE termos_faturamento ADD COLUMN IF NOT EXISTS ${c} ${c==='cpfl_confirmado'?'BOOLEAN DEFAULT false':c.endsWith('_em')?'TIMESTAMPTZ':c==='cpfl_previsao_pagamento'?'DATE':'TEXT'};`).join(' ');
    throw err;
  }
  await sql`UPDATE termos_faturamento SET
      cpfl_confirmado = ${!!confirmado},
      cpfl_confirmado_em = ${confirmado ? new Date().toISOString() : null},
      cpfl_confirmado_por = ${confirmado ? (por || 'financeiro') : null},
      cpfl_observacao = ${observacao || null},
      cpfl_previsao_pagamento = CASE WHEN ${!!confirmado} THEN COALESCE(${previsao_pagamento ? _diaT(previsao_pagamento) : null}::date, cpfl_previsao_pagamento) ELSE NULL END, -- v3.281: confirmar de novo sem data não apaga a previsão
      atualizado_em = NOW()
    WHERE id = ${termo_id}`;
  const r = await sql`SELECT id, numero_termo, cpfl_confirmado, cpfl_confirmado_em, cpfl_confirmado_por,
    cpfl_observacao, cpfl_previsao_pagamento FROM termos_faturamento WHERE id = ${termo_id}`;
  return { termo: r[0] || null };
}

// v1.94: o que precisa de atenção hoje — base do e-mail diário
async function statusPendencias({ dias_limite_envio_nf = 5 } = {}) {
  const sql = await getSql();
  const hoje = new Date();

  // 1. Termos em "pagamento" sem a confirmação da CPFL
  const semConfirmacao = await sql`SELECT id, numero_termo, projeto, contratante, periodo_medicao,
      valor_total_termo, atualizado_em, cpfl_confirmado
    FROM termos_faturamento
    WHERE status = 'pagamento' AND (cpfl_confirmado IS NULL OR cpfl_confirmado = false)
    ORDER BY atualizado_em ASC`;

  // 2. Termos parados em "envio_nf" há mais de N dias
  const emEnvio = await sql`SELECT id, numero_termo, projeto, contratante, periodo_medicao,
      valor_total_termo, atualizado_em, entrou_em_envio_nf
    FROM termos_faturamento
    WHERE status = 'envio_nf'
    ORDER BY COALESCE(entrou_em_envio_nf, atualizado_em) ASC`;

  const paradosEnvio = emEnvio.map(t => {
    const desde = t.entrou_em_envio_nf || t.atualizado_em;
    const dias = desde ? Math.floor((hoje - new Date(desde)) / 86400000) : null;
    return { ...t, desde: desde ? String(desde).substring(0, 10) : null, dias_parado: dias };
  }).filter(t => t.dias_parado != null && t.dias_parado > dias_limite_envio_nf);

  return {
    sem_confirmacao_cpfl: semConfirmacao.map(t => ({
      id: t.id, numero: t.numero_termo, projeto: t.projeto, cliente: t.contratante,
      periodo: t.periodo_medicao, valor: num(t.valor_total_termo),
      desde: t.atualizado_em ? String(t.atualizado_em).substring(0, 10) : null,
    })),
    parados_envio_nf: paradosEnvio.map(t => ({
      id: t.id, numero: t.numero_termo, projeto: t.projeto, cliente: t.contratante,
      periodo: t.periodo_medicao, valor: num(t.valor_total_termo),
      desde: t.desde, dias_parado: t.dias_parado,
    })),
    limite_envio_nf: dias_limite_envio_nf,
    deve_alertar: semConfirmacao.length > 0 || paradosEnvio.length > 0,
    resumo: `${semConfirmacao.length} termo(s) em pagamento sem confirmação da CPFL · ${paradosEnvio.length} parado(s) em envio de NF há mais de ${dias_limite_envio_nf} dias.`,
  };
}

function novoId(prefixo) { return (prefixo || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
const num = v => { const n = parseFloat(v); return isNaN(n) ? 0 : Math.round(n * 100) / 100; };
const pctNum = v => { const n = parseFloat(v); return isNaN(n) ? 0 : Math.round(n * 1e6) / 1e6; }; // v3.281: percentual do rateio (0–1) com 6 casas — num() arredondava 12,5% para 13%
const normEmpresa = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

// ═══════════════════════════════════════════════════════════════════════════
// 1. IMPORTAR TERMO (o frontend já leu o XLSX com SheetJS e manda o JSON pronto)
// ═══════════════════════════════════════════════════════════════════════════
// v3.419: número do termo — próximo da sequência (maior número já usado + 1), no mesmo formato do último termo
// ("045/2026" → "046/2026", com o ano corrente quando o sufixo é ano). Termo gerado do Kanban de Marcos sem número
// recebe o número automaticamente; os que já foram criados sem número são numerados ao abrir o Kanban.
async function termoProximoNumero() {
  const sql = await getSql(); const rows = await sql`SELECT numero_termo, criado_em FROM termos_faturamento WHERE TRIM(COALESCE(numero_termo,'')) <> '' ORDER BY criado_em DESC NULLS LAST LIMIT 2000`;
  let max = 0, pad = 3, suf = null;
  for (const r of rows) { const m = String(r.numero_termo).trim().match(/^0*(\d+)\s*(?:\/\s*(\d{2,4}))?/); if (!m) continue; const n = parseInt(m[1], 10); if (n > max) max = n; }
  const ult = rows.map(r => String(r.numero_termo).trim().match(/^(\d+)\s*(?:\/\s*(\d{2,4}))?/)).find(Boolean);
  if (ult) { pad = ult[1].length; suf = ult[2] || null; }
  const ano = new Date(Date.now() - 3 * 3600e3).getUTCFullYear();
  const sufixo = suf ? '/' + (/^\d{4}$/.test(suf) ? ano : suf.length === 2 ? String(ano).slice(2) : suf) : '';
  return { numero: String(max + 1).padStart(pad, '0') + sufixo, ultimo_maior: max };
}
async function termoNumerarSemNumero() {
  const sql = await getSql(); const L = await sql`SELECT id FROM termos_faturamento WHERE TRIM(COALESCE(numero_termo,'')) = '' AND arquivo_nome = 'gerado-dos-marcos' ORDER BY criado_em`;
  const out = []; for (const t of L) { const { numero } = await termoProximoNumero(); await sql`UPDATE termos_faturamento SET numero_termo = ${numero} WHERE id = ${t.id} AND TRIM(COALESCE(numero_termo,'')) = ''`; out.push({ id: t.id, numero }); }
  return { numerados: out };
}
async function termoImportar({ arquivo_nome, cabecalho = {}, empresas = [], forcar_duplicado = false } = {}) {
  if (!String(cabecalho.numero_termo || '').trim() && arquivo_nome === 'gerado-dos-marcos') cabecalho = { ...cabecalho, numero_termo: (await termoProximoNumero()).numero }; // v3.419
  // v2.86: bloqueia a criação de um SEGUNDO termo com o mesmo número + projeto — era assim que as notas
  // de uma pessoa iam para um registro e as de outra para o outro. Só cria se o usuário confirmar.
  // v3.754: termo importado de PLANILHA recebe o número do sistema (próximo da sequência). O número que veio na planilha fica anotado junto do nome do arquivo.
  const doExcel = !!arquivo_nome && arquivo_nome !== 'gerado-dos-marcos', numPlanilha = String(cabecalho.numero_termo || '').trim();
  if (!forcar_duplicado && (cabecalho.numero_termo || doExcel)) {
    const sql0 = await getSql();
    const alvo = String(cabecalho.numero_termo).trim().replace(/^0+/, '').split('/')[0].trim();
    const ex = alvo ? await sql0`SELECT id, numero_termo, projeto, status, periodo_medicao, criado_em FROM termos_faturamento
      WHERE LTRIM(SPLIT_PART(TRIM(COALESCE(numero_termo,'')), '/', 1), '0') = ${alvo}` : [];
    const normP = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
    // v3.753: termo RECORRENTE (sustentação mensal) repete o número todo mês — só é duplicado se o Período de Medição cair no MESMO mês (ou se um dos dois não tiver mês legível)
    const mesmo = ex.filter(x => (!cabecalho.projeto || !x.projeto || normP(x.projeto) === normP(cabecalho.projeto) || normP(x.projeto).includes(normP(cabecalho.projeto)) || normP(cabecalho.projeto).includes(normP(x.projeto))) && _mesmoTermo(cabecalho.periodo_medicao, x.periodo_medicao));
    // v3.754: como o número agora é dado pelo sistema, o duplicado de planilha se reconhece também por PROJETO + MÊS (o número da planilha deixa de ser a referência)
    if (!mesmo.length && doExcel && cabecalho.projeto && _mesDoPeriodo(cabecalho.periodo_medicao)) {
      const rec = await sql0`SELECT id, numero_termo, projeto, status, periodo_medicao FROM termos_faturamento WHERE COALESCE(status,'') <> 'cancelado' ORDER BY criado_em DESC NULLS LAST LIMIT 600`;
      const m0 = _mesDoPeriodo(cabecalho.periodo_medicao); mesmo.push(...rec.filter(x => x.projeto && normP(x.projeto) === normP(cabecalho.projeto) && _mesDoPeriodo(x.periodo_medicao) === m0)); }
    if (mesmo.length) {
      const e = new Error(`Já existe o termo nº ${mesmo[0].numero_termo} (${mesmo[0].projeto || 'sem projeto'}, ${mesmo[0].status}, período ${mesmo[0].periodo_medicao || '—'}). Importar de novo cria um DUPLICADO e as notas ficam divididas entre os dois.`);
      e.dica = 'Para atualizar o termo existente, abra-o no Kanban e use Editar. Se for mesmo um termo diferente com o mesmo número, confirme a importação.';
      e.duplicado_de = mesmo[0].id; throw e;
    }
  }
  if (!empresas.length) throw new Error('Nenhuma empresa/rateio encontrado no arquivo — confira se a aba "Termo_Aceite" tem a tabela "Valores e Rateios entre as Empresas"');
  const sql = await getSql();
  if (doExcel) { cabecalho = { ...cabecalho, numero_termo: (await termoProximoNumero()).numero }; if (numPlanilha && numPlanilha !== cabecalho.numero_termo) arquivo_nome = String(arquivo_nome).substring(0, 180) + ' · nº na planilha: ' + numPlanilha; }
  const id = novoId('termo');
  const valorTotal = empresas.reduce((s, e) => s + num(e.valor_parcela), 0);
  await sql`INSERT INTO termos_faturamento
    (id, projeto, fase, contratante, contratada, cnpj_fornecedor, periodo_medicao, numero_termo, parcela, marco_projeto, valor_mensal_sustentacao, valor_total_termo, status, arquivo_nome)
    VALUES (${id}, ${cabecalho.projeto || ''}, ${cabecalho.fase || ''}, ${cabecalho.contratante || ''}, ${cabecalho.contratada || ''}, ${cabecalho.cnpj_fornecedor || ''},
            ${cabecalho.periodo_medicao || ''}, ${cabecalho.numero_termo || ''}, ${cabecalho.parcela || ''}, ${cabecalho.marco_projeto || ''},
            ${num(cabecalho.valor_mensal_sustentacao)}, ${valorTotal}, 'elaboracao', ${arquivo_nome || ''})`;
  let ordem = 0;
  for (const e of empresas) {
    await sql`INSERT INTO termos_empresas
      (id, termo_id, ordem, empresa, contrato, ncm, centro_custo, diferimento, valor_total_contrato, percentual, valor_ja_faturado, valor_parcela_anterior, valor_parcela, saldo_contrato, cnpj)
      VALUES (${novoId('temp')}, ${id}, ${ordem++}, ${e.empresa || ''}, ${e.contrato || ''}, ${e.ncm || ''}, ${e.centro_custo || ''}, ${e.diferimento || ''},
              ${num(e.valor_total_contrato)}, ${pctNum(e.percentual)}, ${num(e.valor_ja_faturado)}, ${num(e.valor_parcela_anterior)}, ${num(e.valor_parcela)}, ${num(e.saldo_contrato)},
              ${String(e.cnpj || '').replace(/[^0-9]/g, '') || null})`;
  }
  console.log(`[Faturamento] Termo importado: ${id} · ${cabecalho.projeto} · ${empresas.length} empresa(s) · total R$ ${valorTotal}`);
  const tg = await termoGet({ id }); return doExcel ? { ...tg, numero_gerado: cabecalho.numero_termo, numero_planilha: numPlanilha || null } : tg;
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. LISTAR / DETALHAR / MOVER
// ═══════════════════════════════════════════════════════════════════════════
// v2.08: diagnóstico — mostra o que REALMENTE está no banco, sem nenhum filtro.
// Criado porque estávamos supondo a causa do sumiço em vez de olhar os dados.
// ═══ v2.48: NFS-e PADRÃO NACIONAL — importar XML e atrelar aos termos ═══
// O Rio aderiu ao padrão nacional (gov.br). O XML da NFS-e tem estrutura fixa:
//   <NFSe><infNFSe Id="NFS..."><nNFSe>..</nNFSe><dhProc>..</dhProc><emit><CNPJ>..</CNPJ></emit>
//     <DPS><infDPS><toma><CNPJ>..</CNPJ><xNome>..</xNome></toma><serv><xDescServ>..</xDescServ></serv>
//     <valores><vServPrest><vServ>..</vServ></vServPrest>...<vLiq>..</vLiq></valores>
// O parser é tolerante (regex por tag), porque os lotes exportados variam em namespace e indentação.
function parseNfseXml(xml) {
  const t = String(xml || '');
  const tag = (bloco, nome) => { const m = bloco.match(new RegExp('<(?:\\w+:)?' + nome + '(?:\\s[^>]*)?>([^<]*)<', 'i')); return m ? m[1].trim() : null; };
  const blocos = t.match(/<(?:\w+:)?infNFSe[\s\S]*?<\/(?:\w+:)?infNFSe>/gi) || (t.match(/<(?:\w+:)?NFSe[\s\S]*?<\/(?:\w+:)?NFSe>/gi) || []);
  return blocos.map(b => {
    const toma = (b.match(/<(?:\w+:)?toma>[\s\S]*?<\/(?:\w+:)?toma>/i) || [''])[0];
    const emit = (b.match(/<(?:\w+:)?emit>[\s\S]*?<\/(?:\w+:)?emit>/i) || [''])[0];
    const dh = tag(b, 'dhProc') || tag(b, 'dhEmi') || tag(b, 'dCompet') || '';
    return {
      numero: tag(b, 'nNFSe') || tag(b, 'nDPS') || null,
      chave: (b.match(/Id="(NFS[0-9A-Z]+)"/i) || [])[1] || null,
      emissao: dh ? dh.substring(0, 10) : null,
      competencia: tag(b, 'dCompet') || null,
      emitente_cnpj: (tag(emit, 'CNPJ') || '').replace(/[^0-9]/g, '') || null,
      tomador_cnpj: (tag(toma, 'CNPJ') || tag(toma, 'CPF') || '').replace(/[^0-9]/g, '') || null,
      tomador_nome: tag(toma, 'xNome') || null,
      descricao: tag(b, 'xDescServ') || tag(b, 'xDiscriminacao') || null,
      valor_servico: parseFloat(tag(b, 'vServ') || '0') || 0,
      valor_liquido: parseFloat(tag(b, 'vLiq') || tag(b, 'vLiqNFSe') || '0') || 0,
      iss: parseFloat(tag(b, 'vISS') || tag(b, 'vISSQN') || '0') || 0,
      retencoes: ['vRetIRRF','vRetPP','vRetCSLL','vRetCOFINS','vRetCP','vRetPIS'].reduce((s, k) => s + (parseFloat(tag(b, k) || '0') || 0), 0),
      situacao: /<(?:\w+:)?(cancel|infCanc|dhCanc)/i.test(b) ? 'cancelada' : 'ativa',
    };
  }).filter(n => n.numero && n.valor_servico > 0);
}

// Casa cada NFS-e com uma empresa de termo: CNPJ do tomador + valor (±2% ou líquido) + período.
// Grava nf_numero / nf_valor / nf_data na empresa e registra em termos_notas_encontradas.
async function nfseImportar({ xml, aplicar = true } = {}) {
  const _t0 = Date.now();
  if (!xml) throw new Error('Envie o conteúdo do XML (lote ou nota única)');
  const notas = parseNfseXml(xml);
  if (!notas.length) throw new Error('Nenhuma NFS-e reconhecida no XML — confira se é o XML exportado do emissor nacional (padrão NFS-e gov.br).');
  const sql = await getSql();
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS cnpj TEXT`; } catch (_) {}
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS nf_chave TEXT`; } catch (_) {}
  const empresas = await sql`SELECT e.id, e.termo_id, e.empresa, e.cnpj, e.valor_parcela, e.nf_numero, e.nf_status,
      t.numero_termo, t.projeto, t.contratante, t.periodo_medicao, t.status AS termo_status, t.criado_em
    FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id
    WHERE t.status NOT IN ('concluido') ORDER BY t.criado_em DESC`;
  const normN = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(ltda|s\.?a\.?|energia|cia)\b/g, '').replace(/[^a-z0-9 ]/g, ' ').trim();
  const usadas = new Set(), resultado = [];
  for (const n of notas) {
    if (n.situacao === 'cancelada') { resultado.push({ ...n, situacao_casamento: 'cancelada' }); continue; }
    let melhor = null;
    for (const e of empresas) {
      if (usadas.has(e.id)) continue;
      if (e.nf_numero && String(e.nf_numero).replace(/^0+/, '') === String(n.numero).replace(/^0+/, '')) { melhor = { e, score: 1.0, via: 'número já registrado' }; break; }
      const vp = num(e.valor_parcela), tol = Math.max(vp * 0.02, 1);
      const valorBate = Math.abs(n.valor_servico - vp) <= tol || Math.abs(n.valor_liquido - vp) <= tol;
      if (!valorBate) continue;
      const cnpjBate = n.tomador_cnpj && e.cnpj && String(e.cnpj).replace(/[^0-9]/g, '') === n.tomador_cnpj;
      const chave = normN(e.empresa || e.contratante).split(' ').find(w => w.length >= 4) || '';
      const nomeBate = chave && normN(n.tomador_nome).includes(chave);
      const jaTemOutra = e.nf_numero && e.nf_numero !== n.numero;
      const score = (cnpjBate ? 0.6 : 0) + (nomeBate ? 0.3 : 0) + 0.1 - (jaTemOutra ? 0.5 : 0);
      if (score >= 0.4 && (!melhor || score > melhor.score)) melhor = { e, score, via: cnpjBate ? 'CNPJ + valor' : 'nome + valor' };
    }
    if (melhor) {
      usadas.add(melhor.e.id);
      const item = { ...n, situacao_casamento: 'casada', confianca: melhor.score >= 0.9 ? 'alta' : melhor.score >= 0.6 ? 'alta' : 'media', via: melhor.via,
        termo_id: melhor.e.termo_id, termo: melhor.e.numero_termo, projeto: melhor.e.projeto, empresa: melhor.e.empresa, empresa_id: melhor.e.id, valor_parcela: num(melhor.e.valor_parcela) };
      if (aplicar) {
        await sql`UPDATE termos_empresas SET nf_numero = ${n.numero}, nf_valor = ${n.valor_servico}, nf_data = ${n.emissao}, nf_status = 'encontrada',
          nf_chave = ${n.chave}, cnpj = COALESCE(cnpj, ${n.tomador_cnpj}) WHERE id = ${melhor.e.id}`;
        try { await sql`INSERT INTO termos_notas_encontradas (id, termo_id, empresa_id, nf_numero, nf_valor, nf_chave, tipo_arquivo, anexo_nome, encontrado_em)
          VALUES (${novoId('nfe')}, ${melhor.e.termo_id}, ${melhor.e.id}, ${n.numero}, ${n.valor_servico}, ${n.chave}, 'xml-nfse', 'nfse-gov', NOW()) ON CONFLICT DO NOTHING`; } catch (_) {}
        try { await recalcularNf(melhor.e.termo_id); } catch (_) {}
        try { const ret = RET.retidoDaNota(n); if (ret > 0) await _retNfGravar(melhor.e.id, { retido: ret, nf: n.numero, bruto: n.valor_servico, liquido: n.valor_liquido }); } catch (_) {} // v3.246
        item.gravada = true;
        // v3.685: nota importada pelo XML também gera a fatura no QuickBooks na hora (mesma regra do upload no termo);
        // com muitas notas, o que não couber no tempo da chamada fica para o botão de lançar do termo
        if (Date.now() - _t0 < 40000) { try { item.qb = await termoEmpresaLancarQb({ empresa_id: melhor.e.id }); } catch (err) { item.qb = { erro: err.message }; } }
        else item.qb = { erro: 'não deu tempo nesta importação — use "Lançar no QuickBooks" no termo' };
      }
      resultado.push(item);
    } else resultado.push({ ...n, situacao_casamento: 'sem_termo' });
  }
  const casadas = resultado.filter(r => r.situacao_casamento === 'casada');
  return { total: notas.length, casadas: casadas.length, sem_termo: resultado.filter(r => r.situacao_casamento === 'sem_termo').length,
    canceladas: resultado.filter(r => r.situacao_casamento === 'cancelada').length,
    valor_casado: round(casadas.reduce((s, r) => s + r.valor_servico, 0)), notas: resultado, aplicado: !!aplicar,
    termos_afetados: [...new Set(casadas.map(r => r.termo_id))].length };
}

// v2.48: estrutura para a consulta AUTOMÁTICA no Ambiente de Dados Nacional (ADN) da NFS-e.
// Exige certificado A1 (mTLS). Sem NFSE_CERT_PFX_BASE64 + NFSE_CERT_SENHA, devolve instrução.
async function nfseConsultarApi({ desde_nsu = 0 } = {}) {
  const pfx = process.env.NFSE_CERT_PFX_BASE64, senha = process.env.NFSE_CERT_SENHA, cnpj = process.env.NFSE_CNPJ;
  if (!pfx || !senha || !cnpj) return { configurado: false,
    instrucao: 'Para a consulta automática, configure no Vercel: NFSE_CERT_PFX_BASE64 (o .pfx do e-CNPJ A1 em base64), NFSE_CERT_SENHA e NFSE_CNPJ (14 dígitos). Até lá, use a importação do XML.' };
  const https = await import('https');
  const agent = new https.Agent({ pfx: Buffer.from(pfx, 'base64'), passphrase: senha, rejectUnauthorized: true });
  // Distribuição de DFe do ADN: retorna documentos a partir de um NSU (número sequencial)
  const url = `https://adn.nfse.gov.br/contribuintes/DFe/${desde_nsu}`;
  return await new Promise((res, rej) => {
    https.get(url, { agent, headers: { Accept: 'application/json' } }, r => {
      let body = ''; r.on('data', c => body += c); r.on('end', () => {
        if (r.statusCode !== 200) return rej(new Error(`ADN NFS-e HTTP ${r.statusCode}: ${body.substring(0, 200)}`));
        try { const d = JSON.parse(body); res({ configurado: true, ultimo_nsu: d.UltimoNSU || d.ultimoNSU, documentos: (d.LoteDFe || d.loteDFe || []).length, bruto: d }); }
        catch (e) { rej(new Error('Resposta não-JSON do ADN: ' + body.substring(0, 200))); } });
    }).on('error', rej);
  });
}

async function termoDiagnostico() {
  const sql = await getSql();
  const porStatus = await sql`SELECT status, COUNT(*)::int AS n,
      MIN(criado_em) AS mais_antigo, MAX(criado_em) AS mais_novo,
      SUM(COALESCE(valor_total_termo,0))::numeric AS valor
    FROM termos_faturamento GROUP BY status ORDER BY n DESC`;
  const total = await sql`SELECT COUNT(*)::int AS n FROM termos_faturamento`;
  // status fora da lista esperada — a causa mais provável de card invisível
  const ESPERADOS = ['elaboracao','aprovacao','emissao_nf','envio_nf','pagamento','pago','concluido'];
  const inesperados = porStatus.filter(s => !ESPERADOS.includes(s.status));
  const emPagamento = await sql`SELECT id, numero_termo, projeto, contratante, status,
      criado_em, valor_total_termo FROM termos_faturamento
    WHERE status = 'pagamento' ORDER BY criado_em DESC LIMIT 50`;
  const porMes = await sql`SELECT TO_CHAR(criado_em, 'YYYY-MM') AS mes, status, COUNT(*)::int AS n
    FROM termos_faturamento GROUP BY 1, 2 ORDER BY 1 DESC, 2`;
  return {
    total_no_banco: total[0]?.n || 0,
    por_status: porStatus.map(s => ({ status: s.status, quantidade: s.n,
      valor: Math.round(parseFloat(s.valor || 0) * 100) / 100,
      mais_antigo: s.mais_antigo ? String(s.mais_antigo).substring(0,10) : null,
      mais_novo: s.mais_novo ? String(s.mais_novo).substring(0,10) : null })),
    status_inesperados: inesperados.map(s => ({ status: s.status, quantidade: s.n })),
    em_pagamento: emPagamento.map(t => ({ id: t.id, numero: t.numero_termo, projeto: t.projeto,
      cliente: t.contratante, criado_em: t.criado_em ? String(t.criado_em).substring(0,10) : null,
      valor: Math.round(parseFloat(t.valor_total_termo || 0) * 100) / 100 })),
    por_mes: porMes.map(m => ({ mes: m.mes, status: m.status, quantidade: m.n })),
    statuses_validos: ESPERADOS,
    aviso: inesperados.length
      ? `${inesperados.length} status fora do esperado: ${inesperados.map(s => `"${s.status}" (${s.n})`).join(', ')}. Cards com esses status não aparecem em nenhuma coluna do kanban.`
      : null,
  };
}

// v3.104: DATE do banco → 'AAAA-MM-DD' (o driver pode devolver Date; String(Date) dava 'Wed Sep 30')
const _dataISO = v => !v ? null : v instanceof Date ? v.toISOString().substring(0, 10) : String(v).substring(0, 10);
const _MESES_PT = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
// mês de referência 'AAAA-MM': período de medição (último mês citado) → data do termo → inclusão (Brasília)
function _mesReferencia(t) {
  const txt = String(t.periodo_medicao || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const achados = [];
  for (const m of txt.matchAll(/\b(\d{4})[-\/.](\d{1,2})\b/g)) achados.push([+m[1], +m[2], m.index]);
  for (const m of txt.matchAll(/\b(\d{1,2})[-\/.](\d{4})\b/g)) achados.push([+m[2], +m[1], m.index]);
  for (const m of txt.matchAll(/\b(jan(?:eiro)?|fev(?:ereiro)?|mar(?:co)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?)\.?\s*(?:\/|de|-)?\s*(\d{4}|\d{2})\b/g)) achados.push([+m[2] < 100 ? 2000 + +m[2] : +m[2], _MESES_PT[m[1].substring(0, 3)], m.index]);
  const ok = achados.filter(([a, m]) => a >= 2000 && a <= 2100 && m >= 1 && m <= 12).sort((x, y) => x[2] - y[2]);
  if (ok.length) { const [a, m] = ok[ok.length - 1]; return a + '-' + String(m).padStart(2, '0'); }
  const d = _dataISO(t.data_termo); if (d) return d.substring(0, 7);
  if (t.criado_em) return new Date(t.criado_em).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).substring(0, 7);
  return null;
}
async function termoList({ status, mes, ano, periodo_texto, pag_de, pag_ate, nf } = {}) {
  const sql = await getSql();
  try { await termoNumerarSemNumero(); } catch (e) { console.warn('[termos] numerar sem número:', e.message); } // v3.419
  let notasNoPeriodo = {};
  // v1.32: filtro por mês/ano (data de criação do termo) e/ou por texto do período de medição.
  // Filtra pela criação porque "periodo_medicao" é texto livre ("julho/2026", "07/2026") e não
  // é confiável para comparação de data — mas dá para buscar por ele como texto.
  let termos;
  const temMesAno = (mes || ano);
  if (temMesAno) {
    const anoF = parseInt(ano) || new Date().getFullYear();
    const ini = mes ? `${anoF}-${String(parseInt(mes)).padStart(2, '0')}-01` : `${anoF}-01-01`;
    const fim = mes
      ? new Date(anoF, parseInt(mes), 0).toISOString().split('T')[0]
      : `${anoF}-12-31`;
    // v2.07 FIX: o filtro por mês de criação escondia termos EM ABERTO de meses anteriores.
    // Um termo criado em julho que ainda não foi pago continua sendo trabalho a fazer — ele
    // não pode sumir do kanban só porque você está olhando setembro. Só as fases FINAIS
    // (concluído) respeitam o filtro de mês; o que está em andamento aparece sempre.
    const EM_ABERTO = ['elaboracao', 'aprovacao', 'emissao_nf', 'envio_nf', 'pagamento', 'pago'];
    // v2.59: o filtro de mês/ano é ESTRITO quando o usuário escolhe um mês — vale para todos os
    // status. A regra "em aberto aparece sempre" (v2.07) só vale sem mês escolhido; com mês
    // escolhido ela deixava o filtro parecer morto.
    const mesEscolhido = !!(mes && String(mes).trim()) || !!(ano && String(ano).trim());   // mês OU ano escolhido → estrito
    if (mesEscolhido) {
      // v3.104: o mês do termo é a DATA DO TERMO (quando informada) — antes era a data de inclusão no sistema, e um
      // termo incluído em setembro com data de outubro aparecia em setembro. Sem data do termo: inclusão, no horário de Brasília.
      // v3.104: o mês do termo é o que o card mostra — o PERÍODO DE MEDIÇÃO (ex.: "10/2026", "outubro/2026");
      // sem período legível, a data do termo; sem ela, a inclusão no sistema (horário de Brasília).
      // Antes era sempre a data de inclusão: um termo de 10/2026 incluído em setembro aparecia em setembro.
      const todos = status ? await sql`SELECT * FROM termos_faturamento WHERE status = ${status} ORDER BY criado_em DESC`
        : await sql`SELECT * FROM termos_faturamento ORDER BY criado_em DESC`;
      const iniM = ini.substring(0, 7), fimM = fim.substring(0, 7);
      // v3.109: mês escolhido com "Todos os anos" = esse mês em qualquer ano (antes valia só o ano corrente)
      const soMes = mes && !ano ? String(parseInt(mes)).padStart(2, '0') : null;
      termos = todos.filter(t => { const m = _mesReferencia(t); t.mes_referencia = m; return m && (soMes ? m.substring(5) === soMes : (m >= iniM && m <= fimM)); });
    } else {
      termos = status
        ? (EM_ABERTO.includes(status)
            ? await sql`SELECT * FROM termos_faturamento WHERE status = ${status} ORDER BY criado_em DESC`
            : await sql`SELECT * FROM termos_faturamento WHERE status = ${status}
                AND criado_em >= ${ini + ' 00:00:00'} AND criado_em <= ${fim + ' 23:59:59'} ORDER BY criado_em DESC`)
        : await sql`SELECT * FROM termos_faturamento
            WHERE status = ANY(${EM_ABERTO})
               OR (criado_em >= ${ini + ' 00:00:00'} AND criado_em <= ${fim + ' 23:59:59'})
               OR (status = 'concluido' AND COALESCE(concluido_em, atualizado_em) >= NOW() - INTERVAL '90 days')
            ORDER BY criado_em DESC`;
    }
  } else {
    // v3.113: sem filtro, a coluna Concluído mostra só os últimos 90 dias (como diz a tela) — antes vinha tudo desde sempre
    termos = status
      ? await sql`SELECT * FROM termos_faturamento WHERE status = ${status} ORDER BY criado_em DESC`
      : await sql`SELECT * FROM termos_faturamento WHERE status <> 'concluido' OR COALESCE(concluido_em, atualizado_em) >= NOW() - INTERVAL '90 days' ORDER BY criado_em DESC`;
  }
  // Busca livre pelo texto do período de medição (ex.: "julho", "07/2026")
  if (periodo_texto && periodo_texto.trim()) {
    const alvo = periodo_texto.trim().toLowerCase();
    termos = termos.filter(t => (t.periodo_medicao || '').toLowerCase().includes(alvo)
      || (t.projeto || '').toLowerCase().includes(alvo) || (t.contratante || '').toLowerCase().includes(alvo) // v3.109: busca também pelo cliente
      || (t.numero_termo || '').toLowerCase().includes(alvo));
  }
  // v2.42: filtro por NÚMERO DA NOTA FISCAL — busca nas empresas do rateio e nas notas encontradas
  if (nf && String(nf).trim()) {
    const alvo = String(nf).trim().replace(/^0+/, '').toLowerCase();
    try {
      const idsT = termos.map(t => t.id);
      // v2.43: busca pelo nº da NF OU pelo nº da fatura (invoice) no QuickBooks
      const achados = idsT.length ? await sql`SELECT DISTINCT termo_id FROM termos_empresas
        WHERE termo_id = ANY(${idsT}) AND (LTRIM(LOWER(COALESCE(nf_numero,'')), '0') LIKE ${'%' + alvo + '%'}
           OR LTRIM(LOWER(COALESCE(qb_invoice_doc,'')), '0') LIKE ${'%' + alvo + '%'} OR qb_invoice_id = ${String(nf).trim()})` : [];
      const ok = new Set(achados.map(a => a.termo_id));
      // v3.679: texto com letras = nome da empresa pagante (rateio); 8+ dígitos = CNPJ
      if (idsT.length && (_bgEhNome(nf) || String(nf).replace(/\D/g, '').length >= 8)) { const nl = _bgEhNome(nf) ? '%' + _bgNorm(nf).replace(/[%_]/g, '') + '%' : '', cj = String(nf).replace(/\D/g, '').length >= 8 ? '%' + String(nf).replace(/\D/g, '') + '%' : '';
        (await sql`SELECT DISTINCT termo_id FROM termos_empresas WHERE termo_id = ANY(${idsT}) AND ((${nl} <> '' AND translate(lower(COALESCE(empresa,'')), ${_BG_DE}, ${_BG_PARA}) LIKE ${nl}) OR (${cj} <> '' AND regexp_replace(COALESCE(cnpj,''), '[^0-9]', '', 'g') LIKE ${cj}))`).forEach(a => ok.add(a.termo_id)); }
      { const V = _bgValor(nf); if (V && V.certo && idsT.length) { // v3.679: valor (±6%) nas notas do termo
          (await sql`SELECT DISTINCT termo_id FROM termos_empresas WHERE termo_id = ANY(${idsT}) AND (CASE WHEN COALESCE(nf_valor, 0) > 0 THEN nf_valor ELSE valor_parcela END) BETWEEN ${V.min} AND ${V.max}`).forEach(a => ok.add(a.termo_id));
          try { (await sql`SELECT DISTINCT termo_id FROM termos_notas_encontradas WHERE termo_id = ANY(${idsT}) AND nf_valor BETWEEN ${V.min} AND ${V.max}`).forEach(a => ok.add(a.termo_id)); } catch (_) {} } }
      try { const n2 = idsT.length ? await sql`SELECT DISTINCT termo_id FROM termos_notas_encontradas
          WHERE termo_id = ANY(${idsT}) AND LTRIM(LOWER(COALESCE(nf_numero,'')), '0') LIKE ${'%' + alvo + '%'}` : [];
        n2.forEach(a => ok.add(a.termo_id)); } catch (_) {}
      termos = termos.filter(t => ok.has(t.id));
    } catch (e) { console.warn('[FAT] filtro por NF:', e.message); }
  }
  // v3.109: o filtro por data de pagamento roda ANTES de montar as colunas — antes só mudava o contador e o quadro seguia completo
  // v2.24: filtro por DATA DE PAGAMENTO — mantém só os termos com alguma empresa paga no intervalo
  if (pag_de || pag_ate) {
    try {
      const idsT = termos.map(t => t.id);
      // v2.44: pagamento_data é TEXT e pode vir como AAAA-MM-DD ou DD/MM/AAAA. Normaliza no SQL
      // antes de comparar — um único registro mal formatado derrubava o filtro inteiro.
      const pagas = idsT.length ? await sql`SELECT termo_id, id AS empresa_id, empresa, nf_numero, pagamento_data FROM termos_empresas
        WHERE termo_id = ANY(${idsT}) AND pagamento_status = 'pago' AND pagamento_data IS NOT NULL AND pagamento_data <> ''
          AND (CASE WHEN pagamento_data ~ '^\\d{4}-\\d{2}-\\d{2}' THEN SUBSTRING(pagamento_data,1,10)::date
                    WHEN pagamento_data ~ '^\\d{2}/\\d{2}/\\d{4}' THEN TO_DATE(SUBSTRING(pagamento_data,1,10),'DD/MM/YYYY')
                    ELSE NULL END) BETWEEN COALESCE(${pag_de || null}::date, '1900-01-01'::date) AND COALESCE(${pag_ate || null}::date, '2999-12-31'::date)` : [];
      const ok = new Set(pagas.map(p => p.termo_id));
      // guarda quais notas caem no período, para o card destacar
      pagas.forEach(p => (notasNoPeriodo[p.termo_id] = notasNoPeriodo[p.termo_id] || []).push({ empresa: p.empresa, nf: p.nf_numero, data: p.pagamento_data }));
      // também aceita pago_em do termo (marcação manual sem data por empresa)
      const pagoEm = idsT.length ? await sql`SELECT id FROM termos_faturamento WHERE id = ANY(${idsT}) AND pago_em IS NOT NULL
          AND (${pag_de || null}::date IS NULL OR (pago_em AT TIME ZONE 'America/Sao_Paulo')::date >= ${pag_de || null}::date)
          AND (${pag_ate || null}::date IS NULL OR (pago_em AT TIME ZONE 'America/Sao_Paulo')::date <= ${pag_ate || null}::date)` : [];
      pagoEm.forEach(p => ok.add(p.id));
      termos = termos.filter(t => ok.has(t.id));
    } catch (e) { console.warn('[FAT] filtro por pagamento:', e.message); }
  }

  const ids = termos.map(t => t.id);
  if (typeof notasNoPeriodo !== 'undefined') termos.forEach(t => { t.notas_no_periodo = notasNoPeriodo[t.id] || []; });
  let empresasPorTermo = {};
  if (ids.length) {
    const rows = await sql`SELECT * FROM termos_empresas WHERE termo_id = ANY(${ids}) ORDER BY termo_id, ordem`;
    for (const r of rows) (empresasPorTermo[r.termo_id] = empresasPorTermo[r.termo_id] || []).push(r);
  }
  const porColuna = {};
  STATUS.forEach(s => porColuna[s] = []);
  for (const t of termos) {
    const emp = empresasPorTermo[t.id] || [];
    porColuna[t.status] = porColuna[t.status] || [];
    // v1.33: datas consolidadas do termo — emissão = primeira NF emitida · pagamento = último pagamento recebido
    // v3.281: datas normalizadas (texto DD/MM/AAAA ordenava errado) e "pagamento" só das empresas PAGAS — a data de uma
    // empresa ainda não paga é a previsão, que vai em data_prevista_pagamento (antes aparecia como "último pagamento recebido")
    const datasNf = emp.map(e => _diaT(e.nf_data)).filter(Boolean).sort();
    const datasPag = emp.filter(e => e.pagamento_status === 'pago').map(e => _diaT(e.pagamento_data)).filter(Boolean).sort();
    const _prev = previsaoPagamento(t, emp);
    porColuna[t.status].push({ ...t, valor_total_termo: num(t.valor_total_termo), nf_soma: num(t.nf_soma), nf_diferenca: num(t.nf_diferenca),
      n_empresas: emp.length, n_nf_encontradas: emp.filter(e => e.nf_status === 'encontrada').length, n_pagas: emp.filter(e => e.pagamento_status === 'pago').length,
      pendencias_criticas: termoPendencias(t, emp), // v3.129: card vermelho no Kanban
      nf_numeros: emp.map(e => e.nf_numero).filter(Boolean),   // v2.44: para o card destacar a NF filtrada
      nf_soma: num(t.nf_soma), nf_status_termo: t.nf_status || null,
      // v2.56: data-base do prazo, na ordem: informada → derivada do período → NF mais antiga → criação
      data_termo: t.data_termo ? _dataISO(t.data_termo) : null,
      // v2.58: base do prazo = data de INCLUSÃO no sistema (criado_em). O período de medição é o mês
      // dos serviços, anterior ao termo — usá-lo inflava os dias (dava 53). A data do termo
      // informada manualmente continua tendo prioridade, quando existir.
      data_base_prazo: (t.data_termo ? _dataISO(t.data_termo) : null) || (t.criado_em ? String(t.criado_em).substring(0,10) : null),
      data_base_origem: t.data_termo ? 'data do termo (informada)' : 'inclusão no sistema',
      data_emissao: datasNf[0] ? String(datasNf[0]).split('T')[0] : null,
      data_emissao_ultima: datasNf.length > 1 ? String(datasNf[datasNf.length - 1]).split('T')[0] : null,
      data_pagamento: datasPag.length ? String(datasPag[datasPag.length - 1]).split('T')[0] : null,
      pagamento_completo: emp.length > 0 && emp.every(e => e.pagamento_status === 'pago'),
      data_prevista_pagamento: !['pago', 'concluido'].includes(t.status) ? _prev.data : null, data_prevista_origem: _prev.origem });
  }
  // v1.20.3: total em valor (e contagem) por etapa, para o cabeçalho do Kanban de Faturamento
  const totaisPorColuna = {};
  STATUS.forEach(s => { const lista = porColuna[s] || []; totaisPorColuna[s] = { qtd: lista.length, valor: Math.round(lista.reduce((sm, t) => sm + num(t.valor_total_termo), 0) * 100) / 100 }; });
  const totalGeral = { qtd: termos.length, valor: Math.round(termos.reduce((sm, t) => sm + num(t.valor_total_termo), 0) * 100) / 100 };
  // v1.32: anos disponíveis (para o seletor) — sempre da base inteira, não do filtro atual
  let anosDisponiveis = [];
  try {
    const r = await sql`SELECT DISTINCT EXTRACT(YEAR FROM COALESCE(data_termo, (criado_em AT TIME ZONE 'America/Sao_Paulo')::date))::int AS ano FROM termos_faturamento ORDER BY ano DESC`;
    anosDisponiveis = r.map(x => x.ano);
  } catch (_) {}
  return { colunas: porColuna, labels: STATUS_LABEL, total: termos.length,
    totais_por_coluna: totaisPorColuna, total_geral: totalGeral,
    anos_disponiveis: anosDisponiveis, filtro_aplicado: { mes: mes || null, ano: ano || null, periodo_texto: periodo_texto || null, pag_de: pag_de || null, pag_ate: pag_ate || null, nf: nf || null } };
}

// v3.787: repete um termo nos meses pedidos, já em Elaboração, com cabeçalho e rateio do termo de origem e SEM nota fiscal,
// pagamento, fatura do QuickBooks ou conciliação. Mês que já tem termo do mesmo projeto é pulado (rodar duas vezes não duplica).
// simular=true só devolve o plano, sem criar nada. Regras e testes: lib/termo-repetir.js.
async function termoRepetir({ id, de, ate, simular = false } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql(); const o = await termoGet({ id }); const t = o.termo, emps = o.empresas || [];
  const existentes = await sql`SELECT id, numero_termo, projeto, status, periodo_medicao FROM termos_faturamento WHERE COALESCE(status,'') <> 'cancelado' ORDER BY criado_em DESC NULLS LAST LIMIT 2000`;
  const plano = TREP.planejar(t, existentes, de, ate); TREP.copiaDoMes(t, emps, plano.criar[0] || de);   // valida o rateio antes de criar qualquer coisa
  const base = { origem: { id: t.id, numero_termo: t.numero_termo, projeto: t.projeto, periodo_medicao: t.periodo_medicao, status: t.status, valor_total: num(t.valor_total_termo), empresas: emps.length }, pular: plano.pular.map(p => ({ ...p, mes_br: TREP.mesBR(p.mes) })) };
  if (simular) return { ...base, simulado: true, criar: plano.criar.map(m => ({ mes: m, mes_br: TREP.mesBR(m), periodo_medicao: TREP.periodoDoMes(t.periodo_medicao, m) })) };
  const criados = [], falhas = [];
  for (const m of plano.criar) { try { const r = await termoImportar({ ...TREP.copiaDoMes(t, emps, m), forcar_duplicado: true }); criados.push({ mes: m, mes_br: TREP.mesBR(m), id: r.termo && r.termo.id, numero_termo: r.numero_gerado || (r.termo && r.termo.numero_termo), periodo_medicao: r.termo && r.termo.periodo_medicao }); }
    catch (e) { falhas.push({ mes: m, mes_br: TREP.mesBR(m), erro: String(e.message || e).slice(0, 200) }); } }
  console.log(`[Faturamento] Termo ${t.numero_termo || t.id} repetido: ${criados.length} criado(s), ${plano.pular.length} pulado(s), ${falhas.length} falha(s)`);
  return { ...base, criados, falhas };
}
async function termoGet({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  const rows = await sql`SELECT * FROM termos_faturamento WHERE id = ${id} LIMIT 1`;
  if (!rows.length) throw new Error('Termo não encontrado: ' + id);
  const termo = rows[0];
  const empresas = await sql`SELECT * FROM termos_empresas WHERE termo_id = ${id} ORDER BY ordem`;
  const notas = await sql`SELECT * FROM termos_notas_encontradas WHERE termo_id = ${id} ORDER BY criado_em DESC`;
  const _datasNf = empresas.map(e => _diaT(e.nf_data)).filter(Boolean).sort();
  const _datasPag = empresas.filter(e => e.pagamento_status === 'pago').map(e => _diaT(e.pagamento_data)).filter(Boolean).sort();
  return { termo: { ...termo, valor_total_termo: num(termo.valor_total_termo), nf_soma: num(termo.nf_soma), nf_diferenca: num(termo.nf_diferenca),
      data_termo: termo.data_termo ? _dataISO(termo.data_termo) : null, data_base_prazo: (termo.data_termo ? _dataISO(termo.data_termo) : null) || (termo.criado_em ? String(termo.criado_em).substring(0,10) : null), data_base_origem: termo.data_termo ? 'data do termo (informada)' : 'inclusão no sistema',
      // v1.33: datas consolidadas para exibição
      data_emissao: _datasNf[0] ? String(_datasNf[0]).split('T')[0] : null,
      data_emissao_ultima: _datasNf.length > 1 ? String(_datasNf[_datasNf.length - 1]).split('T')[0] : null,
      data_pagamento: _datasPag.length ? String(_datasPag[_datasPag.length - 1]).split('T')[0] : null,
      pagamento_completo: empresas.length > 0 && empresas.every(e => e.pagamento_status === 'pago'),
      data_prevista_pagamento: !['pago', 'concluido'].includes(termo.status) ? previsaoPagamento(termo, empresas).data : null, pendencias_criticas: termoPendencias(termo, empresas) },
    empresas: empresas.map(e => ({ ...e, valor_parcela: num(e.valor_parcela), valor_total_contrato: num(e.valor_total_contrato), saldo_contrato: num(e.saldo_contrato), nf_valor: e.nf_valor != null ? num(e.nf_valor) : null })),
    notas };
}

async function termoMover({ id, status, pago_em, manual } = {}) {
  if (!id || !STATUS.includes(status)) throw new Error('id e status válido obrigatórios (' + STATUS.join(', ') + ')');
  const sql = await getSql();
  // v2.21: marcação manual de pago — grava a data informada e o motivo, separado do sync
  const _atual = (await sql`SELECT status FROM termos_faturamento WHERE id = ${id}`)[0]?.status || null;
  if (status === 'pago') {
    // v3.281: data aceita DD/MM/AAAA (antes "05/10/2026" virava 10 de maio, e "27/10/2026" quebrava em silêncio)
    const dataPago = pago_em ? _diaT(pago_em) : null;
    if (pago_em && !dataPago) throw new Error('Data de pagamento inválida: use DD/MM/AAAA');
    // voltar de Concluído para Pago (ou mover de novo para Pago) sem data nova não apaga a data real do pagamento
    const jaPago = ['pago', 'concluido'].includes(_atual) && !dataPago && !manual;
    if (!jaPago) try {
      await sql`UPDATE termos_faturamento SET pago_em = ${dataPago ? dataPago + 'T12:00:00-03:00' : null}::timestamptz,
        concluido_motivo = ${manual ? 'pago — marcado manualmente' : 'pagamento detectado automaticamente'}
        WHERE id = ${id}`;
      if (!dataPago) await sql`UPDATE termos_faturamento SET pago_em = NOW() WHERE id = ${id} AND pago_em IS NULL`;
      // marca as empresas do rateio como pagas também — com a data do PAGAMENTO (a data que estava nelas era a previsão)
      await sql`UPDATE termos_empresas SET pagamento_status = 'pago', pagamento_data = ${dataPago || _hojeBRf()}
        WHERE termo_id = ${id} AND (pagamento_status IS NULL OR pagamento_status <> 'pago')`;
    } catch (e) { console.warn('[FAT] campos de pago indisponíveis:', e.message); }
  }
  // v3.281: sair de Pago/Concluído para uma etapa anterior = o pagamento NÃO entrou — desfaz as baixas
  // (antes as empresas seguiam pagas e a próxima conferência devolvia o termo para Pago sozinho)
  if (['pago', 'concluido'].includes(_atual) && !['pago', 'concluido'].includes(status)) {
    try { await sql`UPDATE termos_faturamento SET pago_em = NULL, concluido_em = NULL, pagamento_status = 'pendente' WHERE id = ${id}`; } catch (_) {}
    try { await sql`UPDATE termos_empresas SET pagamento_status = 'pendente', pagamento_data = NULL, pagamento_origem = NULL WHERE termo_id = ${id} AND pagamento_status = 'pago'`; } catch (_) {}
  }
  // v2.17 FIX: o movimento de status NÃO pode depender de coluna opcional. A v1.94 fazia o
  // UPDATE de status e de entrou_em_envio_nf na mesma instrução — se a migração que cria a
  // coluna falhou em silêncio (sem permissão de ALTER, como no CNAB), o UPDATE inteiro
  // quebrava e o botão "Enviar para Aprovação" parava de funcionar.
  // Agora: primeiro o status (sempre funciona), depois o marcador (se der).
  const r = await sql`UPDATE termos_faturamento SET status = ${status}, atualizado_em = NOW()
    WHERE id = ${id} RETURNING id`;
  if (!r.length) throw new Error('Termo não encontrado: ' + id);
  try {
    if (status === 'envio_nf') {
      await sql`UPDATE termos_faturamento SET entrou_em_envio_nf = COALESCE(entrou_em_envio_nf, NOW()) WHERE id = ${id}`;
    } else if (!['pagamento', 'pago', 'concluido'].includes(status)) {
      await sql`UPDATE termos_faturamento SET entrou_em_envio_nf = NULL WHERE id = ${id}`;
    }
  } catch (e) { console.warn('[FAT] marcador entrou_em_envio_nf indisponível:', e.message); }
  return await termoGet({ id });
}

// v2.10: reabre um termo concluído automaticamente, devolvendo-o à coluna de pagamento
// v2.11: move para 'pago' os termos que foram concluídos automaticamente por pagamento
// detectado — eram os 8 que "sumiram". Concluídos manualmente ficam como estão.
async function termoMigrarPagos({ aplicar = false, todos = false } = {}) {
  const sql = await getSql();
  // v2.12: com `todos`, move TODOS os concluídos para Pago — a pedido do usuário. A coluna
  // Concluído fica vazia para ser preenchida daqui em diante só por decisão manual.
  const candidatos = todos
    ? await sql`SELECT id, numero_termo, projeto, contratante, valor_total_termo,
        atualizado_em, concluido_motivo, pagamento_status
      FROM termos_faturamento WHERE status = 'concluido' ORDER BY atualizado_em DESC`
    : await sql`SELECT id, numero_termo, projeto, contratante, valor_total_termo,
        atualizado_em, concluido_motivo, pagamento_status
      FROM termos_faturamento
      WHERE status = 'concluido'
        AND pagamento_status = 'pago'
        AND (concluido_motivo IS NULL OR concluido_motivo LIKE 'automático%' OR concluido_motivo LIKE 'pagamento detectado%')
      ORDER BY atualizado_em DESC`;
  if (aplicar && candidatos.length) {
    const ids = candidatos.map(c => c.id);
    await sql`UPDATE termos_faturamento SET status = 'pago',
      pago_em = COALESCE(pago_em, atualizado_em),
      concluido_motivo = 'migrado para a coluna Pago (v2.11)'
      WHERE id = ANY(${ids})`;
  }
  return { candidatos: candidatos.map(c => ({ id: c.id, numero: c.numero_termo, projeto: c.projeto,
      cliente: c.contratante, valor: num(c.valor_total_termo),
      data: c.atualizado_em ? String(c.atualizado_em).substring(0,10) : null })),
    total: candidatos.length, aplicado: !!aplicar };
}

async function termoReabrir({ id, motivo } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  await sql`UPDATE termos_faturamento SET status = 'pagamento',
    concluido_em = NULL, concluido_motivo = ${'reaberto: ' + (motivo || 'sem motivo informado')},
    atualizado_em = NOW() WHERE id = ${id}`;
  // v3.113: reaberto volta a ser "a receber" — antes seguia com data de pagamento e "N/N pagas" no card
  try { await sql`UPDATE termos_faturamento SET pago_em = NULL WHERE id = ${id}`; } catch (_) {}
  // v3.281: reabrir desfaz TODAS as baixas (inclusive as da conferência do QuickBooks) e o status de pagamento do termo
  try { await sql`UPDATE termos_empresas SET pagamento_status = 'pendente', pagamento_data = NULL, pagamento_origem = NULL
    WHERE termo_id = ${id} AND pagamento_status = 'pago'`; } catch (_) {}
  try { await sql`UPDATE termos_faturamento SET pagamento_status = 'pendente' WHERE id = ${id}`; } catch (_) {}
  return await termoGet({ id });
}

async function termoAprovar({ id, aprovado_por } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  await sql`UPDATE termos_faturamento SET status = 'emissao_nf', aprovado_em = NOW(), aprovado_por = ${aprovado_por || ''}, atualizado_em = NOW() WHERE id = ${id}`;
  return await termoGet({ id });
}

async function termoExcluir({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  await sql`DELETE FROM termos_faturamento WHERE id = ${id}`;
  return { excluido: true, id };
}

async function termoEmpresaMarcarNf({ empresa_id, nf_numero, nf_valor, nf_data, nf_status } = {}) {
  if (!empresa_id) throw new Error('empresa_id obrigatório');
  const sql = await getSql();
  const rows = await sql`SELECT termo_id FROM termos_empresas WHERE id = ${empresa_id} LIMIT 1`;
  if (!rows.length) throw new Error('Empresa do rateio não encontrada');
  const termoId = rows[0].termo_id;
  // v1.27: a marcação manual agora também vira um REGISTRO DE NOTA — assim entra na soma
  // junto com as demais (antes ficava só no campo da empresa e podia ser sobrescrita)
  if (nf_valor != null && num(nf_valor) > 0) {
    const jaTem = await sql`SELECT id FROM termos_notas_encontradas
      WHERE termo_id = ${termoId} AND empresa_id = ${empresa_id} AND LTRIM(COALESCE(nf_numero,''), '0') = LTRIM(${nf_numero || ''}, '0') ORDER BY (origem = 'manual') DESC LIMIT 1`; // v3.281: a mesma NF vinda do XML/e-mail não é somada de novo
    if (jaTem.length) await sql`UPDATE termos_notas_encontradas SET nf_valor = ${num(nf_valor)} WHERE id = ${jaTem[0].id}`;
    else await sql`INSERT INTO termos_notas_encontradas (id, termo_id, empresa_id, email_assunto, email_remetente, anexo_nome, nf_numero, nf_valor, origem)
      VALUES (${novoId('nota')}, ${termoId}, ${empresa_id}, 'Marcação manual', 'manual', ${'NF ' + (nf_numero || 's/n')}, ${nf_numero || null}, ${num(nf_valor)}, 'manual')`;
  }
  await sql`UPDATE termos_empresas SET nf_numero = ${nf_numero || null}, nf_data = COALESCE(${nf_data ? _diaT(nf_data) : null}, nf_data), nf_status = ${nf_status || 'encontrada'} WHERE id = ${empresa_id}`; // v3.281: não apaga a data de emissão
  const recalc = await recalcularNf(termoId);
  return { atualizado: true, ...recalc };
}

async function termoEmpresaMarcarPago({ empresa_id, pagamento_status, pagamento_data } = {}) {
  if (!empresa_id) throw new Error('empresa_id obrigatório');
  const sql = await getSql();
  // v3.281: empresa já paga mantém a data real; data informada aceita DD/MM/AAAA; sem data = hoje (a data que estava era a previsão)
  const _e = (await sql`SELECT pagamento_status, pagamento_data FROM termos_empresas WHERE id = ${empresa_id}`)[0] || {};
  const _dt = pagamento_data ? _diaT(pagamento_data) : (_e.pagamento_status === 'pago' && _e.pagamento_data ? _diaT(_e.pagamento_data) : null) || _hojeBRf();
  if (pagamento_data && !_diaT(pagamento_data)) throw new Error('Data de pagamento inválida: use DD/MM/AAAA');
  await sql`UPDATE termos_empresas SET pagamento_status = ${pagamento_status || 'pago'}, pagamento_data = ${_dt} WHERE id = ${empresa_id}`;
  const rows = await sql`SELECT termo_id FROM termos_empresas WHERE id = ${empresa_id} LIMIT 1`;
  if (rows[0]) await recalcularPagamento(rows[0].termo_id);
  return { atualizado: true };
}

// v1.33: ajustar manualmente a data de emissão da NF ou a data de pagamento de uma empresa
async function termoEmpresaDatas({ empresa_id, nf_data, pagamento_data } = {}) {
  if (!empresa_id) throw new Error('empresa_id obrigatório');
  const sql = await getSql();
  const rows = await sql`SELECT termo_id FROM termos_empresas WHERE id = ${empresa_id} LIMIT 1`;
  if (!rows.length) throw new Error('Empresa não encontrada');
  await sql`UPDATE termos_empresas SET
    nf_data = COALESCE(${nf_data ? _diaT(nf_data) : null}, nf_data),
    pagamento_data = COALESCE(${pagamento_data ? _diaT(pagamento_data) : null}, pagamento_data)
    WHERE id = ${empresa_id}`;
  return await termoGet({ id: rows[0].termo_id });
}

// v2.23: desmarca um pagamento registrado indevidamente (sync casou errado, ou marcação manual
// equivocada). Se o termo estava em "pago" e alguma empresa volta a pendente, o termo volta
// para "pagamento" — a coluna precisa refletir o que falta receber.
async function termoEmpresaDesmarcarPago({ empresa_id, motivo } = {}) {
  if (!empresa_id) throw new Error('empresa_id obrigatório');
  const sql = await getSql();
  const rows = await sql`SELECT termo_id, empresa, pagamento_origem FROM termos_empresas WHERE id = ${empresa_id} LIMIT 1`;
  if (!rows.length) throw new Error('Empresa não encontrada');
  const termoId = rows[0].termo_id;
  await sql`UPDATE termos_empresas SET pagamento_data = NULL, pagamento_origem = NULL,
    pagamento_status = 'pendente',
    pagamento_obs = ${'desmarcado manualmente' + (motivo ? ': ' + motivo : '') + ' (era: ' + (rows[0].pagamento_origem || 'sem origem') + ')'}
    WHERE id = ${empresa_id}`;
  // o termo não pode continuar em "pago" se há empresa pendente
  const t = await sql`SELECT status FROM termos_faturamento WHERE id = ${termoId}`;
  if (t[0] && ['pago', 'concluido'].includes(t[0].status)) {
    await sql`UPDATE termos_faturamento SET status = 'pagamento', pago_em = NULL,
      concluido_motivo = ${'reaberto: pagamento de "' + rows[0].empresa + '" desmarcado'}, atualizado_em = NOW() WHERE id = ${termoId}`;
  }
  console.log(`[FAT] Pagamento desmarcado: ${rows[0].empresa} (termo ${termoId})`);
  return await termoGet({ id: termoId });
}

async function recalcularNf(termoId) {
  const sql = await getSql();
  const empresas = await sql`SELECT * FROM termos_empresas WHERE termo_id = ${termoId}`;
  // v1.27 FIX: a soma vinha de termos_empresas, que guarda UM valor por empresa — associar uma
  // segunda nota à mesma empresa sobrescrevia a primeira em vez de somar. Agora a soma vem das
  // NOTAS de verdade (termos_notas_encontradas), que é onde cada nota fica registrada.
  // Caso comum: uma empresa recebe 2 notas (serviço + material, ou nota complementar).
  const notas = await sql`SELECT empresa_id, nf_valor FROM termos_notas_encontradas
    WHERE termo_id = ${termoId} AND nf_valor IS NOT NULL`;
  // v3.281: só notas ligadas a uma empresa do rateio entram na soma (a tela já dizia que as "sem empresa vinculada" não contam)
  const _idsEmp = new Set(empresas.map(e => e.id));
  const soma = Math.round(notas.filter(n => n.empresa_id && _idsEmp.has(n.empresa_id)).reduce((s, n) => s + num(n.nf_valor), 0) * 100) / 100;

  // Por empresa: soma das notas vinculadas a ela (pode ser mais de uma)
  const porEmpresa = {};
  notas.forEach(n => { if (n.empresa_id) porEmpresa[n.empresa_id] = Math.round(((porEmpresa[n.empresa_id] || 0) + num(n.nf_valor)) * 100) / 100; });

  // Mantém termos_empresas coerente: nf_valor passa a refletir a SOMA das notas daquela empresa
  for (const e of empresas) {
    const somaEmp = porEmpresa[e.id];
    if (somaEmp != null && num(e.nf_valor) !== somaEmp) {
      await sql`UPDATE termos_empresas SET nf_valor = ${somaEmp}, nf_status = 'encontrada' WHERE id = ${e.id}`;
    }
  }

  const totalTermo = await sql`SELECT valor_total_termo FROM termos_faturamento WHERE id = ${termoId}`;
  const total = num(totalTermo[0]?.valor_total_termo);
  const diff = Math.round((total - soma) * 100) / 100;
  // "completo" agora depende do VALOR bater (tolerância R$ 1) e de toda empresa ter ao menos uma nota
  const todasComNota = empresas.length > 0 && empresas.every(e => porEmpresa[e.id] != null || e.nf_status === 'encontrada');
  const status = (todasComNota && Math.abs(diff) < 1) ? 'completo' : (soma > 0 ? 'divergente' : 'pendente');
  await sql`UPDATE termos_faturamento SET nf_soma = ${soma}, nf_diferenca = ${diff}, nf_status = ${status}, nf_verificado_em = NOW(), atualizado_em = NOW() WHERE id = ${termoId}`;
  return { soma, diff, status, notas_contadas: notas.length, por_empresa: porEmpresa };
}

// v3.231: usado também pela conciliação de notas × extrato (financeiro)
export async function recalcularPagamentoTermo(termoId) { return recalcularPagamento(termoId); }
async function recalcularPagamento(termoId) {
  const sql = await getSql();
  const empresas = await sql`SELECT pagamento_status FROM termos_empresas WHERE termo_id = ${termoId}`;
  const pagas = empresas.filter(e => e.pagamento_status === 'pago').length;
  const status = pagas === 0 ? 'pendente' : (pagas === empresas.length ? 'pago' : 'parcial');
  await sql`UPDATE termos_faturamento SET pagamento_status = ${status}, pagamento_verificado_em = NOW(), atualizado_em = NOW() WHERE id = ${termoId}`;
  // v2.10: registra QUANDO e POR QUE concluiu. Antes o termo mudava de coluna em silêncio e
  // parecia ter sumido — foi o que aconteceu com 8 termos entre 19 e 26/08.
  // v2.11: ao detectar o pagamento, o termo vai para a coluna PAGO — não mais para concluído.
  // Concluir é decisão do analista, depois de conferir.
  if (status === 'pago') {
    await sql`UPDATE termos_faturamento SET status = 'pago',
      pago_em = COALESCE(pago_em, NOW()),
      concluido_motivo = COALESCE(concluido_motivo, 'pagamento detectado automaticamente')
      WHERE id = ${termoId} AND status NOT IN ('pago', 'concluido')`;
  }
  return { status };
}

// ═══════════════════════════════════════════════════════════════════════════
// v1.31: EDIÇÃO COMPLETA DO TERMO (cabeçalho + empresas do rateio)
// ═══════════════════════════════════════════════════════════════════════════
// v2.53: último rateio do mesmo projeto — base para calcular parcela anterior e já faturado
// v2.56: deriva a data do termo do "Período de Medição" quando não foi informada.
//   "01/07/2026 a 31/07/2026" → 31/07/2026 (fim do período)   "07/2026" → 31/07/2026
//   "Julho/2026" → 31/07/2026   "01/07/2026" → 01/07/2026   nada reconhecido → null
function derivarDataTermo(periodo) {
  const p = String(periodo || '').toLowerCase().trim(); if (!p) return null;
  const MES = { jan:1, fev:2, mar:3, abr:4, mai:5, jun:6, jul:7, ago:8, set:9, out:10, nov:11, dez:12 };
  const fimMes = (a, m) => { const d = new Date(a, m, 0); return `${a}-${String(m).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const datas = [...p.matchAll(/(\d{2})\/(\d{2})\/(\d{4})/g)].map(m => `${m[3]}-${m[2]}-${m[1]}`);
  if (datas.length) return datas[datas.length - 1];                         // última data do texto = fim do período
  const mm = p.match(/(\d{2})\/(\d{4})/); if (mm) return fimMes(+mm[2], +mm[1]);
  const nome = p.match(/([a-zç]{3})[a-zç]*\s*(?:de|\/)?\s*(\d{4})/); if (nome && MES[nome[1]]) return fimMes(+nome[2], MES[nome[1]]);
  const iso = p.match(/(\d{4})-(\d{2})-(\d{2})/); if (iso) return iso[0];
  return null;
}

async function termoUltimoRateio({ projeto, termo_id_atual } = {}) {
  if (!projeto) throw new Error('projeto obrigatório');
  const sql = await getSql();
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const todos = await sql`SELECT id, numero_termo, projeto, periodo_medicao, criado_em FROM termos_faturamento
    WHERE status <> 'elaboracao' OR id <> ${termo_id_atual || ''} ORDER BY criado_em DESC LIMIT 300`;
  const alvo = norm(projeto);
  const t = todos.find(x => x.id !== termo_id_atual && (norm(x.projeto) === alvo || norm(x.projeto).includes(alvo) || alvo.includes(norm(x.projeto))));
  if (!t) return { empresas: [] };
  const emps = await sql`SELECT empresa, cnpj, contrato, ncm, centro_custo, diferimento, valor_total_contrato, percentual,
      valor_ja_faturado, valor_parcela_anterior, valor_parcela, saldo_contrato FROM termos_empresas WHERE termo_id = ${t.id} ORDER BY ordem, empresa`;
  return { termo_id: t.id, numero_termo: t.numero_termo, periodo_medicao: t.periodo_medicao, empresas: emps };
}

async function termoEditar({ id, cabecalho = {}, empresas } = {}) {
  if (cabecalho.data_termo !== undefined) { try { const sql0 = await getSql(); await sql0`UPDATE termos_faturamento SET data_termo = ${cabecalho.data_termo || null} WHERE id = ${id}`; } catch (e) { console.warn('[FAT] data_termo:', e.message); } }
  if (!id) throw new Error('id do termo obrigatório');
  const sql = await getSql();
  const atual = await sql`SELECT * FROM termos_faturamento WHERE id = ${id} LIMIT 1`;
  if (!atual.length) throw new Error('Termo não encontrado');

  // Cabeçalho: só sobrescreve o que veio preenchido (não apaga o resto)
  const c = cabecalho;
  await sql`UPDATE termos_faturamento SET
      projeto = COALESCE(${c.projeto ?? null}, projeto),
      fase = COALESCE(${c.fase ?? null}, fase),
      contratante = COALESCE(${c.contratante ?? null}, contratante),
      contratada = COALESCE(${c.contratada ?? null}, contratada),
      cnpj_fornecedor = COALESCE(${c.cnpj_fornecedor ?? null}, cnpj_fornecedor),
      periodo_medicao = COALESCE(${c.periodo_medicao ?? null}, periodo_medicao),
      numero_termo = COALESCE(${c.numero_termo ?? null}, numero_termo),
      parcela = COALESCE(${c.parcela ?? null}, parcela),
      marco_projeto = COALESCE(${c.marco_projeto ?? null}, marco_projeto),
      observacoes = COALESCE(${c.observacoes ?? null}, observacoes),
      atualizado_em = NOW()
    WHERE id = ${id}`;

  // Empresas do rateio: substitui o conjunto pelo enviado (preservando notas já vinculadas)
  if (Array.isArray(empresas)) {
    const existentes = await sql`SELECT id FROM termos_empresas WHERE termo_id = ${id}`;
    const idsEnviados = empresas.filter(e => e.id).map(e => e.id);
    const removidas = existentes.filter(e => !idsEnviados.includes(e.id)).map(e => e.id);

    // Proteção: não remove empresa que já tem nota fiscal vinculada
    if (removidas.length) {
      const comNota = await sql`SELECT DISTINCT empresa_id FROM termos_notas_encontradas
        WHERE termo_id = ${id} AND empresa_id = ANY(${removidas})`;
      const bloqueadas = comNota.map(n => n.empresa_id);
      if (bloqueadas.length) {
        const nomes = await sql`SELECT empresa FROM termos_empresas WHERE id = ANY(${bloqueadas})`;
        throw new Error('Não é possível remover empresa que já tem nota fiscal vinculada: ' +
          nomes.map(n => n.empresa).join(', ') + '. Remova a nota primeiro.');
      }
      await sql`DELETE FROM termos_empresas WHERE id = ANY(${removidas})`;
    }

    let ordem = 0;
    for (const e of empresas) {
      const valor = num(e.valor_parcela);
      if (e.id) {
        await sql`UPDATE termos_empresas SET empresa = ${e.empresa || ''}, contrato = ${e.contrato || ''},
          ncm = ${e.ncm || ''}, centro_custo = ${e.centro_custo || ''}, diferimento = ${e.diferimento || ''},
          valor_total_contrato = ${num(e.valor_total_contrato)}, percentual = ${pctNum(e.percentual)},
          valor_ja_faturado = ${num(e.valor_ja_faturado)}, valor_parcela_anterior = ${num(e.valor_parcela_anterior)},
          valor_parcela = ${valor}, saldo_contrato = ${num(e.saldo_contrato)}, ordem = ${ordem++}
          WHERE id = ${e.id}`;
      } else {
        await sql`INSERT INTO termos_empresas (id, termo_id, ordem, empresa, contrato, ncm, centro_custo, diferimento,
            valor_total_contrato, percentual, valor_ja_faturado, valor_parcela_anterior, valor_parcela, saldo_contrato)
          VALUES (${novoId('temp')}, ${id}, ${ordem++}, ${e.empresa || ''}, ${e.contrato || ''}, ${e.ncm || ''},
            ${e.centro_custo || ''}, ${e.diferimento || ''}, ${num(e.valor_total_contrato)}, ${num(e.percentual)},
            ${num(e.valor_ja_faturado)}, ${num(e.valor_parcela_anterior)}, ${valor}, ${num(e.saldo_contrato)})`;
      }
    }
    // Total do termo passa a ser a soma do rateio editado
    const soma = empresas.reduce((s, e) => s + num(e.valor_parcela), 0);
    await sql`UPDATE termos_faturamento SET valor_total_termo = ${Math.round(soma * 100) / 100} WHERE id = ${id}`;
  }

  // Recalcula a comparação com as notas (o total pode ter mudado)
  const recalc = await recalcularNf(id);
  console.log(`[Faturamento] Termo ${id} editado · novo total conferido com notas: ${recalc.status}`);
  return await termoGet({ id });
}

// ═══════════════════════════════════════════════════════════════════════════
// 2b. CARGA MANUAL DE NOTA FISCAL (etapa Emissão de NF) — o frontend já subiu
//    o arquivo (PDF/XML) via api/media-upload.js e manda a URL + os dados aqui
// ═══════════════════════════════════════════════════════════════════════════
// v2.85: vincula a nota a uma empresa do rateio quando a tela não conseguiu. Sem vínculo a nota era
// gravada mas NÃO computada (o card conta empresas com nota, e o termo ficava "divergente").
// Regras, em ordem: (1) termo com uma empresa só → ela; (2) empresa sem nota cujo valor da parcela
// bate com a nota (±2%, ou líquido de retenção 78–100%); (3) qualquer empresa com valor exato.
async function _vincularEmpresaNota(sql, termo_id, nf_valor) {
  const emps = await sql`SELECT id, empresa, valor_parcela, nf_status FROM termos_empresas WHERE termo_id = ${termo_id} ORDER BY ordem`;
  if (!emps.length) return null;
  if (emps.length === 1) return { id: emps[0].id, empresa: emps[0].empresa, via: 'única empresa do termo' };
  const v = num(nf_valor);
  const bate = e => { const p = num(e.valor_parcela); return p > 0 && (Math.abs(p - v) <= Math.max(p * 0.02, 1) || (v >= p * 0.78 && v <= p * 1.005)); };
  const livres = emps.filter(e => e.nf_status !== 'encontrada' && bate(e));
  const ordena = arr => arr.sort((a, b) => Math.abs(num(a.valor_parcela) - v) - Math.abs(num(b.valor_parcela) - v));
  if (livres.length) { const e = ordena(livres)[0]; return { id: e.id, empresa: e.empresa, via: 'valor da parcela' }; }
  const exatas = emps.filter(e => Math.abs(num(e.valor_parcela) - v) <= 1);
  if (exatas.length === 1) return { id: exatas[0].id, empresa: exatas[0].empresa, via: 'valor exato' };
  return null;
}
async function termoRecomputarNotas({ termo_id } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  const sql = await getSql();
  // v2.86: "solta" = sem empresa OU apontando para empresa que não existe (mais) neste termo
  const soltas = await sql`SELECT n.id, n.nf_numero, n.nf_valor FROM termos_notas_encontradas n
    WHERE n.termo_id = ${termo_id} AND n.nf_valor IS NOT NULL
      AND (n.empresa_id IS NULL OR NOT EXISTS (SELECT 1 FROM termos_empresas e WHERE e.id = n.empresa_id AND e.termo_id = ${termo_id}))`;
  const vinculadas = [], sem = [];
  for (const n of soltas) {
    const e = await _vincularEmpresaNota(sql, termo_id, n.nf_valor);
    if (e) {
      await sql`UPDATE termos_notas_encontradas SET empresa_id = ${e.id} WHERE id = ${n.id}`;
      await sql`UPDATE termos_empresas SET nf_numero = COALESCE(nf_numero, ${n.nf_numero || null}), nf_status = 'encontrada',
        nf_data = COALESCE(nf_data, ${_hojeBRf()}) WHERE id = ${e.id}`;
      vinculadas.push({ nf: n.nf_numero, valor: num(n.nf_valor), empresa: e.empresa, via: e.via });
    } else sem.push({ nf: n.nf_numero, valor: num(n.nf_valor) });
  }
  const recalc = await recalcularNf(termo_id);
  const tot = await sql`SELECT COUNT(*)::int AS n FROM termos_notas_encontradas WHERE termo_id = ${termo_id}`;
  return { notas_no_termo: tot[0]?.n || 0, vinculadas, sem_vinculo: sem, nf_status: recalc.status, nf_soma: recalc.soma, nf_diferenca: recalc.diff };
}

// v2.86: rastreia TODOS os termos com o mesmo número (duplicados por reimportação) e onde está cada nota
async function termoRastrearNotas({ termo_id, numero } = {}) {
  const sql = await getSql();
  let nro = numero;
  if (!nro && termo_id) nro = (await sql`SELECT numero_termo FROM termos_faturamento WHERE id = ${termo_id}`)[0]?.numero_termo;
  if (!nro) throw new Error('Informe o número do termo');
  const alvo = String(nro).trim().replace(/^0+/, '').split('/')[0].trim();
  const termos = await sql`SELECT id, numero_termo, projeto, contratante, status, periodo_medicao, valor_total_termo, nf_soma, nf_status, criado_em, atualizado_em
    FROM termos_faturamento WHERE LTRIM(SPLIT_PART(TRIM(COALESCE(numero_termo,'')), '/', 1), '0') = ${alvo} ORDER BY criado_em`;
  const out = [];
  for (const t of termos) {
    const emps = await sql`SELECT id, empresa, valor_parcela, nf_status FROM termos_empresas WHERE termo_id = ${t.id}`;
    const ids = new Set(emps.map(e => e.id));
    const notas = await sql`SELECT id, nf_numero, nf_valor, anexo_nome, origem, empresa_id, criado_em FROM termos_notas_encontradas WHERE termo_id = ${t.id} ORDER BY criado_em`;
    out.push({ id: t.id, numero: t.numero_termo, projeto: t.projeto, cliente: t.contratante, status: t.status, periodo: t.periodo_medicao,
      valor: num(t.valor_total_termo), nf_soma: num(t.nf_soma), nf_status: t.nf_status,
      criado_em: t.criado_em ? String(t.criado_em).substring(0, 16).replace('T', ' ') : null, empresas: emps.length,
      notas: notas.map(n => ({ id: n.id, nf: n.nf_numero, valor: num(n.nf_valor), arquivo: n.anexo_nome, origem: n.origem,
        vinculada: !!(n.empresa_id && ids.has(n.empresa_id)), criado_em: n.criado_em ? String(n.criado_em).substring(0, 16).replace('T', ' ') : null })) });
  }
  return { numero: nro, termos: out, duplicado: out.length > 1,
    leitura: out.length > 1 ? `Existem ${out.length} termos com o nº ${nro}. As notas podem ter sido carregadas em um deles e você estar olhando o outro — use "mover notas" para juntá-las no termo certo.` : (out.length === 1 ? 'Só existe um termo com esse número.' : 'Nenhum termo com esse número.') };
}
// Move TODAS as notas de um termo para outro (juntar duplicados) e recomputa o destino
async function termoMoverNotas({ de_termo_id, para_termo_id, arquivar_origem = false } = {}) {
  if (!de_termo_id || !para_termo_id || de_termo_id === para_termo_id) throw new Error('Informe origem e destino diferentes');
  const sql = await getSql();
  const r = await sql`UPDATE termos_notas_encontradas SET termo_id = ${para_termo_id}, empresa_id = NULL WHERE termo_id = ${de_termo_id} RETURNING id`;
  const rec = await termoRecomputarNotas({ termo_id: para_termo_id });
  try { await recalcularNf(de_termo_id); } catch (_) {}
  if (arquivar_origem) {
    try { await sql`UPDATE termos_faturamento SET status = 'concluido', concluido_motivo = ${'duplicado — notas movidas para ' + para_termo_id}, atualizado_em = NOW() WHERE id = ${de_termo_id}`; } catch (_) {}
  }
  return { movidas: r.length, destino: rec };
}

async function termoNfUpload({ termo_id, empresa_id, nf_numero, nf_valor, anexo_nome, arquivo_url, tipo_arquivo, arquivo_xml_url, nf_emissao, nf_vencimento, gerar_fatura } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  if (!nf_valor || num(nf_valor) <= 0) throw new Error('valor da nota fiscal obrigatório');
  const sql = await getSql();
  // v3.66: data de emissão e vencimento lidas da nota; XML guardado junto do PDF
  const dOk = d => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) ? d : null;
  try { await sql`ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS nf_vencimento DATE`; } catch (_) {}
  try { await sql`ALTER TABLE termos_notas_encontradas ADD COLUMN IF NOT EXISTS arquivo_xml_url TEXT`; } catch (_) {}
  try { await sql`ALTER TABLE termos_notas_encontradas ADD COLUMN IF NOT EXISTS nf_emissao DATE`; } catch (_) {}
  try { await sql`ALTER TABLE termos_notas_encontradas ADD COLUMN IF NOT EXISTS nf_vencimento DATE`; } catch (_) {}
  const notaId = novoId('nota');
  let vinculo = null;
  if (!empresa_id) { vinculo = await _vincularEmpresaNota(sql, termo_id, nf_valor); if (vinculo) empresa_id = vinculo.id; }
  await sql`INSERT INTO termos_notas_encontradas (id, termo_id, empresa_id, email_assunto, email_remetente, anexo_nome, nf_numero, nf_valor, tipo_arquivo, arquivo_url, origem)
    VALUES (${notaId}, ${termo_id}, ${empresa_id || null}, 'Carga manual', 'manual', ${anexo_nome || null}, ${nf_numero || null}, ${num(nf_valor)}, ${tipo_arquivo || null}, ${arquivo_url || null}, 'manual')`;
  try { await sql`UPDATE termos_notas_encontradas SET arquivo_xml_url = ${arquivo_xml_url || null}, nf_emissao = ${dOk(nf_emissao)}, nf_vencimento = ${dOk(nf_vencimento)} WHERE id = ${notaId}`; } catch (_) {}
  if (empresa_id) {
    await sql`UPDATE termos_empresas SET nf_numero = ${nf_numero || null}, nf_valor = ${num(nf_valor)}, nf_data = ${dOk(nf_emissao) || new Date().toISOString().substring(0,10)}, nf_status = 'encontrada' WHERE id = ${empresa_id}`;
    if (dOk(nf_vencimento)) { try { await sql`UPDATE termos_empresas SET nf_vencimento = ${dOk(nf_vencimento)} WHERE id = ${empresa_id}`; } catch (_) {} }
  }
  const recalc = await recalcularNf(termo_id);
  // v3.684: nota importada → fatura no QuickBooks na hora (nº da nota, bruto da nota, retenção descontada, emissão da nota, vence em 30 dias).
  // Falha aqui não desfaz a importação: o motivo fica no termo (qb_erro) e o botão de lançar continua valendo.
  let qb = null;
  if (empresa_id && gerar_fatura !== false) { try { qb = await termoEmpresaLancarQb({ empresa_id }); } catch (err) { qb = { erro: err.message }; } }
  console.log(`[Faturamento] NF carregada manualmente: termo=${termo_id} valor=${num(nf_valor)} empresa=${empresa_id || '(sem vínculo)'}`);
  return { nota_id: notaId, nf_status: recalc.status, nf_soma: recalc.soma, nf_diferenca: recalc.diff,
    vinculada_a: vinculo ? vinculo.empresa : (empresa_id ? 'empresa escolhida' : null), sem_vinculo: !empresa_id, qb };
}

// ═══ v3.15: ENVIO DAS NOTAS FISCAIS DO TERMO POR E-MAIL ═══
// Só as notas ANEXADAS ao termo (com arquivo guardado no sistema) podem ser enviadas.
// Destinatário, remetente e texto são confirmados pelo usuário; a IA só sugere o texto.
const _smtpUser = () => (process.env.EMAIL_SMTP_USER || process.env.EMAIL_IMAP_USER || process.env.EMAIL_USER || '').trim();
const _smtpPass = () => (process.env.EMAIL_SMTP_PASS || process.env.EMAIL_IMAP_PASS || process.env.EMAIL_PASS || '').replace(/\s+/g, '');
function _smtpCfgFat(user, pass) {
  const dom = String(user || '').split('@')[1] || '';
  const host = process.env.EMAIL_SMTP_HOST || (/gmail\.com$/i.test(dom) ? 'smtp.gmail.com' : (dom ? 'mail.' + dom : 'smtp.gmail.com'));
  const port = parseInt(process.env.EMAIL_SMTP_PORT || '465', 10);
  return { host, port, secure: port === 465, auth: { user, pass }, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 45000,
    ...(process.env.EMAIL_SMTP_TLS_RELAXADO === '1' ? { tls: { rejectUnauthorized: false } } : {}) };
}
const _emailValido = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim());
const _listaEmails = v => (Array.isArray(v) ? v : String(v || '').split(/[;,\s]+/)).map(x => String(x).trim()).filter(Boolean);
const _absUrl = u => /^https?:\/\//i.test(u || '') ? u : (process.env.MEDIA_PUBLIC_BASE || 'https://atlantyx-os.vercel.app').replace(/\/$/, '') + '/' + String(u || '').replace(/^\//, '');

async function _termoComNotas(sql, termo_id) {
  const t = (await sql`SELECT * FROM termos_faturamento WHERE id = ${termo_id} LIMIT 1`)[0];
  if (!t) throw new Error('Termo não encontrado');
  const emp = await sql`SELECT id, empresa, cnpj, valor_parcela, nf_numero, nf_valor FROM termos_empresas WHERE termo_id = ${termo_id} ORDER BY ordem`;
  const notas = await sql`SELECT id, empresa_id, anexo_nome, nf_numero, nf_valor, tipo_arquivo, arquivo_url, origem, criado_em FROM termos_notas_encontradas WHERE termo_id = ${termo_id} ORDER BY criado_em`;
  return { t, emp, notas };
}
async function _envioTabela(sql) {
  try { await sql`CREATE TABLE IF NOT EXISTS termos_nf_envios (id TEXT PRIMARY KEY, termo_id TEXT, para TEXT, cc TEXT, remetente TEXT, assunto TEXT, corpo TEXT, anexos JSONB, via TEXT, message_id TEXT, enviado_em TIMESTAMPTZ DEFAULT NOW())`; return true; } catch (_) { return false; }
}

async function termoNfEmailPreparar({ termo_id } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  const sql = await getSql();
  const { t, emp, notas } = await _termoComNotas(sql, termo_id);
  const anexaveis = notas.filter(n => n.arquivo_url).map(n => ({ id: n.id, nome: n.anexo_nome || ('NF ' + (n.nf_numero || '')), nf_numero: n.nf_numero, nf_valor: Number(n.nf_valor) || 0, tipo: n.tipo_arquivo || '', url: n.arquivo_url,
    empresa: (emp.find(e => e.id === n.empresa_id) || {}).empresa || null }));
  const semArquivo = notas.filter(n => !n.arquivo_url).map(n => ({ id: n.id, nome: n.anexo_nome || '(sem nome)', nf_numero: n.nf_numero, origem: n.origem }));
  // último envio deste termo (para sugerir o mesmo destinatário)
  let ultimo = null;
  if (await _envioTabela(sql)) { try { ultimo = (await sql`SELECT para, cc, remetente, enviado_em FROM termos_nf_envios WHERE termo_id = ${termo_id} ORDER BY enviado_em DESC LIMIT 1`)[0] || null; } catch (_) {} }
  if (!ultimo) { try { ultimo = (await sql`SELECT e.para, e.cc, e.remetente, e.enviado_em FROM termos_nf_envios e JOIN termos_faturamento f ON f.id = e.termo_id WHERE f.contratante = ${t.contratante || ''} ORDER BY e.enviado_em DESC LIMIT 1`)[0] || null; } catch (_) {} }
  const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const soma = anexaveis.reduce((s2, n) => s2 + n.nf_valor, 0);
  const contexto = { termo: t.numero_termo, projeto: t.projeto, contratante: t.contratante, contratada: t.contratada || 'Atlantyx', periodo: t.periodo_medicao, parcela: t.parcela, marco: t.marco_projeto,
    valor_termo: brl(t.valor_total_termo), notas: anexaveis.map(n => ({ numero: n.nf_numero, valor: brl(n.nf_valor), empresa: n.empresa })), total_notas: brl(soma) };
  // texto padrão (sem IA) — garante que sempre haja um rascunho
  let assunto = `Notas Fiscais — Termo ${t.numero_termo || ''} · ${t.projeto || ''}${t.periodo_medicao ? ' · ' + t.periodo_medicao : ''}`.replace(/\s+·\s*$/, '');
  let corpo = `Prezados,\n\nEncaminhamos em anexo ${anexaveis.length === 1 ? 'a nota fiscal referente' : 'as notas fiscais referentes'} ao Termo de Aceite nº ${t.numero_termo || '—'} do projeto ${t.projeto || '—'}${t.periodo_medicao ? ', período de medição ' + t.periodo_medicao : ''}.\n\n${anexaveis.map(n => `• NF ${n.nf_numero || '—'}${n.empresa ? ' — ' + n.empresa : ''}: ${brl(n.nf_valor)}`).join('\n')}\n\nTotal: ${brl(soma)}\n\nFicamos à disposição para qualquer esclarecimento.\n\nAtenciosamente,\nEquipe Financeira — Atlantyx`;
  let ia = false;
  if (process.env.ANTHROPIC_API_KEY && anexaveis.length) {
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-6', max_tokens: 900,
          system: 'Você redige e-mails corporativos curtos e formais em português do Brasil para o financeiro da Atlantyx enviar notas fiscais a clientes (grandes empresas). Use SOMENTE os dados fornecidos — não invente números, datas, prazos de pagamento ou nomes. Responda apenas com JSON {"assunto":"...","corpo":"..."}; o corpo em texto simples, com saudação, lista das notas (número, empresa, valor), total e fecho "Atenciosamente,\\nEquipe Financeira — Atlantyx".',
          messages: [{ role: 'user', content: 'Dados do termo e das notas anexadas:\n' + JSON.stringify(contexto) }] }) });
      const d = await r.json();
      const txt = (d.content || []).map(c => c.text || '').join('').replace(/```json|```/g, '').trim();
      const j = JSON.parse(txt.substring(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
      if (j.assunto && j.corpo) { assunto = String(j.assunto).substring(0, 200); corpo = String(j.corpo); ia = true; }
    } catch (e) { console.warn('[NF e-mail] IA indisponível, usando texto padrão:', e.message); }
  }
  return { termo: { id: t.id, numero: t.numero_termo, projeto: t.projeto, contratante: t.contratante, periodo: t.periodo_medicao, valor: Number(t.valor_total_termo) || 0 },
    anexaveis, sem_arquivo: semArquivo, sugestao: { para: ultimo?.para || '', cc: ultimo?.cc || '', remetente: ultimo?.remetente || _smtpUser(), assunto, corpo, gerado_por_ia: ia },
    smtp_conta: _smtpUser() || null, smtp_configurado: !!(_smtpUser() && _smtpPass()), ultimo_envio: ultimo };
}

async function termoNfEmailEnviar({ termo_id, para, cc, remetente, assunto, corpo, nota_ids } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  const dest = _listaEmails(para), copia = _listaEmails(cc);
  if (!dest.length) throw new Error('Informe o e-mail do cliente');
  const invalidos = [...dest, ...copia].filter(e => !_emailValido(e));
  if (invalidos.length) throw new Error('E-mail inválido: ' + invalidos.join(', '));
  if (!String(assunto || '').trim() || !String(corpo || '').trim()) throw new Error('Assunto e texto do e-mail são obrigatórios');
  const user = _smtpUser(), pass = _smtpPass();
  if (!user || !pass) throw new Error('Conta de envio (SMTP) não configurada: defina EMAIL_SMTP_USER/EMAIL_IMAP_USER e EMAIL_SMTP_PASS no Vercel.');
  const sql = await getSql();
  const { t, notas } = await _termoComNotas(sql, termo_id);
  // SÓ notas deste termo e com arquivo anexado
  const ids = Array.isArray(nota_ids) && nota_ids.length ? nota_ids.map(String) : notas.filter(n => n.arquivo_url).map(n => n.id);
  const escolhidas = notas.filter(n => ids.includes(String(n.id)));
  const foraDoTermo = ids.filter(id => !notas.some(n => String(n.id) === id));
  if (foraDoTermo.length) throw new Error('Nota(s) que não pertencem a este termo: ' + foraDoTermo.join(', '));
  const semArq = escolhidas.filter(n => !n.arquivo_url);
  if (semArq.length) throw new Error('Estas notas não têm arquivo anexado ao termo e não podem ser enviadas: ' + semArq.map(n => n.anexo_nome || n.nf_numero || n.id).join(', '));
  if (!escolhidas.length) throw new Error('Nenhuma nota fiscal anexada ao termo para enviar. Carregue os PDF/XML das notas no termo primeiro.');
  const anexos = [];
  for (const n of escolhidas) {
    const url = _absUrl(n.arquivo_url);
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 15000);
    try {
      const r = await fetch(url, { signal: ac.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length) throw new Error('arquivo vazio');
      let nome = n.anexo_nome || ('NF_' + (n.nf_numero || n.id));
      if (!/\.(pdf|xml)$/i.test(nome)) nome += (/xml/i.test(n.tipo_arquivo || '') ? '.xml' : '.pdf');
      anexos.push({ filename: nome, content: buf, contentType: r.headers.get('content-type') || (/\.xml$/i.test(nome) ? 'application/xml' : 'application/pdf') });
    } catch (e) { throw new Error(`Não consegui baixar o arquivo da nota "${n.anexo_nome || n.nf_numero}" (${e.name === 'AbortError' ? 'tempo esgotado' : e.message}). Nada foi enviado.`); }
    finally { clearTimeout(tm); }
  }
  const tamanho = anexos.reduce((s2, a) => s2 + a.content.length, 0);
  if (tamanho > 20 * 1024 * 1024) throw new Error('Os anexos somam ' + (tamanho / 1048576).toFixed(1) + ' MB — acima do limite de 20 MB do e-mail. Envie em partes.');
  const rem = String(remetente || '').trim();
  if (rem && !_emailValido(rem)) throw new Error('E-mail de envio inválido: ' + rem);
  const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#111;">${esc(corpo).replace(/\n/g, '<br>')}</div>`;
  const nodemailer = (await import('nodemailer')).default;
  const tr = nodemailer.createTransport(_smtpCfgFat(user, pass));
  // O envio sai pela conta SMTP configurada; se o remetente escolhido for outro, ele recebe as respostas (Reply-To)
  const mesmoRemetente = !rem || rem.toLowerCase() === user.toLowerCase();
  const info = await tr.sendMail({ from: `Atlantyx Financeiro <${user}>`, to: dest.join(', '), cc: copia.length ? copia.join(', ') : undefined,
    replyTo: mesmoRemetente ? undefined : rem, subject: String(assunto).trim(), text: String(corpo), html, attachments: anexos });
  const registro = { id: novoId('env'), termo_id, para: dest.join(', '), cc: copia.join(', '), remetente: rem || user, assunto: String(assunto).trim(), corpo: String(corpo),
    anexos: anexos.map((a, i) => ({ nome: a.filename, bytes: a.content.length, nota_id: escolhidas[i].id, nf_numero: escolhidas[i].nf_numero })), via: 'smtp ' + user, message_id: info.messageId || null };
  if (await _envioTabela(sql)) {
    try { await sql`INSERT INTO termos_nf_envios (id, termo_id, para, cc, remetente, assunto, corpo, anexos, via, message_id)
      VALUES (${registro.id}, ${termo_id}, ${registro.para}, ${registro.cc}, ${registro.remetente}, ${registro.assunto}, ${registro.corpo}, ${JSON.stringify(registro.anexos)}, ${registro.via}, ${registro.message_id})`; } catch (e) { console.warn('[NF e-mail] histórico:', e.message); }
  }
  try { await sql`UPDATE termos_faturamento SET observacoes = COALESCE(observacoes, '') || ${`\n[${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}] NF(s) enviada(s) por e-mail para ${registro.para}: ${registro.anexos.map(a => a.nome).join(', ')}`}, atualizado_em = NOW() WHERE id = ${termo_id}`; } catch (_) {}
  return { enviado: true, para: dest, cc: copia, anexos: registro.anexos, aceitos: info.accepted || [], rejeitados: info.rejected || [], de: user, responder_para: mesmoRemetente ? null : rem, message_id: info.messageId };
}

async function termoNfEmailHistorico({ termo_id } = {}) {
  const sql = await getSql();
  if (!(await _envioTabela(sql))) return { envios: [] };
  const envios = await sql`SELECT id, para, cc, remetente, assunto, anexos, enviado_em FROM termos_nf_envios WHERE termo_id = ${termo_id} ORDER BY enviado_em DESC LIMIT 20`;
  return { envios };
}

async function termoNfExcluir({ nota_id } = {}) {
  if (!nota_id) throw new Error('nota_id obrigatório');
  const sql = await getSql();
  const rows = await sql`SELECT termo_id, empresa_id FROM termos_notas_encontradas WHERE id = ${nota_id} LIMIT 1`;
  if (!rows.length) throw new Error('Nota não encontrada');
  await sql`DELETE FROM termos_notas_encontradas WHERE id = ${nota_id}`;
  if (rows[0].empresa_id) {
    // Só limpa a empresa se não houver outra nota vinculada a ela
    const outra = await sql`SELECT id FROM termos_notas_encontradas WHERE empresa_id = ${rows[0].empresa_id} LIMIT 1`;
    if (!outra.length) await sql`UPDATE termos_empresas SET nf_numero = NULL, nf_valor = NULL, nf_data = NULL, nf_status = 'pendente' WHERE id = ${rows[0].empresa_id}`;
  }
  const recalc = await recalcularNf(rows[0].termo_id);
  return { excluido: true, nf_status: recalc.status, nf_soma: recalc.soma, nf_diferenca: recalc.diff };
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. VERIFICAR E-MAIL (atlanteambr@gmail.com) — as notas fiscais chegaram?
//    Procura anexos (XML de NFe é lido de verdade: valor, número, chave;
//    PDF só é registrado pelo nome, sem valor extraído automaticamente)
// ═══════════════════════════════════════════════════════════════════════════
// v1.20.8: leitor de PDF server-side (pdf-parse) — sob demanda, sem quebrar nada se não instalado
async function getPdfParse() {
  try { const mod = await import('pdf-parse'); return mod.default || mod; }
  catch (e) { return null; }
}
function _fatNormTexto(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9., ]/g, ' ').replace(/\s+/g, ' '); }
// mesma heurística usada no upload manual (v1.20.5), agora também para PDFs vindos por e-mail
function extrairPdfNFe(texto, empresas) {
  const txt = _fatNormTexto(texto);
  let nf_valor = null, nf_numero = null, empresaMatch = null;
  const rotulosValor = ['valor total da nota', 'valor total da nf', 'valor total nf-e', 'valor total', 'total da nota', 'total geral'];
  for (const rot of rotulosValor) {
    const i = txt.indexOf(rot); if (i < 0) continue;
    const trecho = txt.substring(i, i + rot.length + 40);
    const m = trecho.match(/(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/);
    if (m) { nf_valor = parseFloat(m[1].replace(/\./g, '').replace(',', '.')); break; }
  }
  const mNum = texto.match(/N[ºo°.]?\s*(?:DA\s*)?(?:NF-?E)?\s*[:.]?\s*(\d{2,9})\b/i) || texto.match(/N[uú]mero\s*[:.]?\s*(\d{2,9})\b/i);
  if (mNum) nf_numero = mNum[1];
  for (const e of (empresas || [])) {
    const nomeBase = String(e.empresa || '').replace(/^[A-Za-z0-9]+\s*-\s*/, '').trim();
    const n1 = _fatNormTexto(nomeBase), n2 = _fatNormTexto(e.empresa);
    if ((n1 && txt.includes(n1)) || (n2 && txt.includes(n2))) { empresaMatch = e; break; }
  }
  return { nf_valor, nf_numero, empresaMatch, lido: nf_valor != null || nf_numero != null || !!empresaMatch };
}
async function getImap() {
  try { const mod = await import('imapflow'); return mod.ImapFlow || mod.default?.ImapFlow || mod.default; }
  catch (e) { return null; }
}

function extrairXmlNFe(xmlBuffer) {
  try {
    const xml = xmlBuffer.toString('utf8');
    const get = (tag) => { const m = xml.match(new RegExp('<' + tag + '>([^<]*)</' + tag + '>')); return m ? m[1] : null; };
    const getIn = (tag, dentro) => { const bloco = xml.match(new RegExp('<' + dentro + '>([\\s\\S]*?)</' + dentro + '>')); if (!bloco) return null; const m = bloco[1].match(new RegExp('<' + tag + '>([^<]*)</' + tag + '>')); return m ? m[1] : null; };
    const vNF = get('vNF') || get('vFatur') || get('valor');
    if (!vNF && !get('nNF')) return null; // não parece NFe
    return { nf_numero: get('nNF'), nf_valor: vNF ? num(vNF) : null, nf_chave: (xml.match(/Id="NFe(\d{44})"/) || [])[1] || null,
      emit_nome: getIn('xNome', 'emit'), dest_nome: getIn('xNome', 'dest'), dh_emi: get('dhEmi') };
  } catch (e) { return null; }
}

async function termoVerificarEmail({ termo_id, dias = 45 } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  const { termo, empresas } = await termoGet({ id: termo_id });
  const ImapFlow = await getImap();
  if (!ImapFlow) return { erro: 'Pacote imapflow não instalado', hint: 'No repo: npm i imapflow (commitar package.json) e Redeploy.', configurado: false };
  const user = process.env.EMAIL_IMAP_USER || 'atlanteambr@gmail.com';
  const pass = process.env.EMAIL_IMAP_PASS;
  if (!pass) return { erro: 'EMAIL_IMAP_PASS não configurada', hint: 'Vercel → Environment Variables → EMAIL_IMAP_PASS = senha de app do Gmail (myaccount.google.com/apppasswords).', configurado: false };
  const host = process.env.EMAIL_IMAP_HOST || 'imap.gmail.com';
  const port = parseInt(process.env.EMAIL_IMAP_PORT || '993');

  const client = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });
  const encontradasNovas = [];
  const sql = await getSql();
  // v1.20.8: diagnóstico — para você ver exatamente o que a verificação encontrou (e não "nada aconteceu")
  const diag = { emails_escaneados: 0, emails_com_anexo: 0, anexos_total: 0, anexos_xml: 0, anexos_pdf: 0, pdf_lido_com_sucesso: 0, casados_com_empresa: 0, sem_casar: 0, pdf_parse_instalado: null };
  let PdfParse = null;
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const desde = new Date(Date.now() - dias * 86400 * 1000);
      const uids = await client.search({ since: desde }, { uid: true });
      diag.emails_escaneados = (uids || []).length;
      for (const uid of (uids || []).slice(-300)) { // limite de segurança
        let msg;
        try { msg = await client.fetchOne(uid, { envelope: true, bodyStructure: true, source: false }, { uid: true }); } catch (_) { continue; }
        if (!msg || !msg.bodyStructure) continue;
        const anexos = [];
        (function coletar(node) {
          if (!node) return;
          if (node.disposition === 'attachment' || (node.parameters && node.parameters.name)) {
            const nome = node.dispositionParameters?.filename || node.parameters?.name || '';
            if (/\.(xml|pdf)$/i.test(nome)) anexos.push({ nome, part: node.part });
          }
          (node.childNodes || []).forEach(coletar);
        })(msg.bodyStructure);
        if (!anexos.length) continue;
        diag.emails_com_anexo++;
        for (const anexo of anexos) {
          diag.anexos_total++;
          let jaTem;
          try { jaTem = await sql`SELECT id FROM termos_notas_encontradas WHERE termo_id = ${termo_id} AND anexo_nome = ${anexo.nome} AND email_assunto = ${msg.envelope?.subject || ''} LIMIT 1`; } catch (_) { jaTem = []; }
          if (jaTem.length) continue;
          let dados = { nf_numero: null, nf_valor: null, nf_chave: null, emit_nome: null, dest_nome: null };
          let empresaMatchDireto = null;
          if (/\.xml$/i.test(anexo.nome)) {
            diag.anexos_xml++;
            try { const dl = await client.download(uid, anexo.part, { uid: true }); const chunks = []; for await (const c of dl.content) chunks.push(c); const parsed = extrairXmlNFe(Buffer.concat(chunks)); if (parsed) dados = parsed; } catch (e) { console.warn('[Faturamento] baixar/ler xml:', e.message); }
          } else {
            // v1.20.8 FIX: PDF (DANFE) agora também é lido — antes só XML era processado, então
            // toda nota enviada em PDF nunca casava com a empresa nem atualizava o total do termo.
            diag.anexos_pdf++;
            if (PdfParse === null) { PdfParse = await getPdfParse(); diag.pdf_parse_instalado = !!PdfParse; }
            if (PdfParse) {
              try {
                const dl = await client.download(uid, anexo.part, { uid: true }); const chunks = []; for await (const c of dl.content) chunks.push(c);
                const parsedPdf = await PdfParse(Buffer.concat(chunks));
                const r = extrairPdfNFe(parsedPdf.text || '', empresas);
                if (r.lido) diag.pdf_lido_com_sucesso++;
                dados.nf_valor = r.nf_valor; dados.nf_numero = r.nf_numero; empresaMatchDireto = r.empresaMatch;
              } catch (e) { console.warn('[Faturamento] baixar/ler pdf:', e.message); }
            }
          }
          // Casar com empresa: já casado direto (PDF) OU pelo nome extraído do XML/assunto/nome do arquivo
          let empresaMatch = empresaMatchDireto;
          if (!empresaMatch) {
            const alvo = normEmpresa(dados.dest_nome || dados.emit_nome || '') || normEmpresa(anexo.nome) || normEmpresa(msg.envelope?.subject || '');
            for (const e of empresas) { const ne = normEmpresa(e.empresa); if (ne && alvo.includes(ne)) { empresaMatch = e; break; } }
          }
          if (empresaMatch) diag.casados_com_empresa++; else diag.sem_casar++;
          const notaId = novoId('nota');
          await sql`INSERT INTO termos_notas_encontradas (id, termo_id, empresa_id, email_assunto, email_data, email_remetente, anexo_nome, nf_numero, nf_valor, nf_chave, tipo_arquivo)
            VALUES (${notaId}, ${termo_id}, ${empresaMatch?.id || null}, ${msg.envelope?.subject || ''}, ${msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : null}, ${(msg.envelope?.from || [])[0]?.address || ''}, ${anexo.nome}, ${dados.nf_numero}, ${dados.nf_valor}, ${dados.nf_chave}, /\.xml$/i.test(anexo.nome) ? 'xml' : 'pdf')`;
          encontradasNovas.push({ id: notaId, anexo: anexo.nome, empresa: empresaMatch?.empresa || null, valor: dados.nf_valor });
          if (empresaMatch && dados.nf_valor != null) {
            await sql`UPDATE termos_empresas SET nf_numero = ${dados.nf_numero}, nf_valor = ${dados.nf_valor}, nf_data = ${dados.dh_emi ? String(dados.dh_emi).substring(0, 10) : null}, nf_status = 'encontrada' WHERE id = ${empresaMatch.id}`;
            // v1.18: lançamento automático no QB é OPT-IN (env FAT_AUTO_LANCAR_QB=true) — por padrão,
            // o lançamento contábil fica sob controle manual do financeiro (botão na tela)
            if (process.env.FAT_AUTO_LANCAR_QB === 'true') {
              try { await termoEmpresaLancarQb({ empresa_id: empresaMatch.id }); } catch (e) { console.warn('[Faturamento] auto-lançar QB falhou:', empresaMatch.empresa, e.message); }
            }
          }
        }
      }
    } finally { lock.release(); }
    await client.logout();
  } catch (e) {
    try { await client.logout(); } catch (_) {}
    return { erro: 'IMAP: ' + e.message, configurado: true };
  }

  const recalc = await recalcularNf(termo_id);
  // Alerta se ainda faltar nota ou houver divergência de valor
  let alertaEnviado = false;
  if (recalc.status !== 'completo') {
    try { await enviarAlertaFaturamento(termo, recalc); alertaEnviado = true; await sql`UPDATE termos_faturamento SET nf_alerta_enviado_em = NOW() WHERE id = ${termo_id}`; } catch (e) { console.warn('[Faturamento] alerta e-mail falhou:', e.message); }
  }
  return { encontradas_agora: encontradasNovas, nf_status: recalc.status, nf_soma: recalc.soma, nf_diferenca: recalc.diff, alerta_enviado: alertaEnviado, diagnostico: diag };
}

async function enviarAlertaFaturamento(termo, recalc) {
  const key = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM, para = process.env.FINANCEIRO_EMAIL;
  if (!key || !from || !para) throw new Error('RESEND_API_KEY/RESEND_FROM/FINANCEIRO_EMAIL não configurados');
  const faltando = recalc.status === 'pendente' ? 'nenhuma nota fiscal encontrada ainda' : 'faltam nota(s) ou o valor não bate';
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;">
    <h2 style="color:#c0392b;">⚠ Faturamento: ${faltando}</h2>
    <p><b>Termo:</b> ${termo.projeto || termo.numero_termo} — ${termo.periodo_medicao || ''}</p>
    <p><b>Contratante:</b> ${termo.contratante || ''} · <b>Nº Termo:</b> ${termo.numero_termo || ''} (parcela ${termo.parcela || ''})</p>
    <p><b>Valor total do termo:</b> R$ ${(termo.valor_total_termo || 0).toFixed(2)}<br/>
    <b>Soma das NFs encontradas:</b> R$ ${(recalc.soma || 0).toFixed(2)}<br/>
    <b>Diferença:</b> R$ ${(recalc.diff || 0).toFixed(2)}</p>
    <p>Verifique no Atlantyx OS → S1 Financeiro → Kanban Faturamento, coluna "Envio de Nota Fiscal".</p>
  </div>`;
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: para, subject: '⚠ Faturamento: notas pendentes/divergentes — ' + (termo.projeto || termo.numero_termo), html }) });
  if (!r.ok) throw new Error('Resend HTTP ' + r.status);
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. VERIFICAR PAGAMENTO NO QUICKBOOKS (A Receber — Invoice quitado)
//    Reaproveita os tokens já persistidos por api/financeiro.js (kv_store 'qb:tokens')
// ═══════════════════════════════════════════════════════════════════════════
async function qbTokensLer() {
  try { const sql = await getSql(); const rows = await sql`SELECT value FROM kv_store WHERE key = 'qb:tokens' LIMIT 1`; if (rows.length && rows[0].value) return typeof rows[0].value === 'string' ? JSON.parse(rows[0].value) : rows[0].value; } catch (_) {}
  return null;
}
// v3.231: usa a MESMA renovação de token do financeiro (com memória, trava e nova tentativa de gravação). Antes este
// arquivo renovava por conta própria a cada chamada, sem cache: duas renovações paralelas trocavam o refresh token e uma
// delas gravava um token já substituído — derrubando a conexão do QuickBooks ("invalid refresh token").
async function qbTokenFat() {
  const fin = await import('./financeiro.js');
  const token = await fin.qbTokenCompartilhado();
  return { token, realm: await fin.qbRealmCompartilhado() };
}
async function qbQueryFat(sqlQuery, token, realm, sandbox) {
  const base = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  const r = await fetch(`${base}/v3/company/${realm}/query?query=${encodeURIComponent(sqlQuery)}&minorversion=65`, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('QB query [' + r.status + ']: ' + (d.Fault?.Error?.[0]?.Message || JSON.stringify(d).substring(0, 150)));
  return d;
}

// v3.198: BUSCA EM TODO O SISTEMA por número de nota fiscal, fatura (invoice) ou termo — inclui termos concluídos,
// notas recebidas por e-mail/XML e as faturas do QuickBooks (com e sem termo). Não depende dos filtros do Kanban.
// v3.679: busca por NOME (empresa pagante das notas, cliente, projeto) sem diferenciar maiúsculas nem acentos
const _BG_DE = 'áàâãäéèêëíìîïóòôõöúùûüç', _BG_PARA = 'aaaaaeeeeiiiioooooouuuuc';
export const _bgNorm = v => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
export const _bgEhNome = v => /[a-zà-ú]{3,}/i.test(String(v || '').replace(/r\$/i, ''));
// valor digitado ("1.403,76", "R$ 49400", "1403.76") → { v, min, max (±6%), certo }. "certo" = tem R$, centavos ou ponto de milhar
// (um inteiro puro como "211" pode ser nº de nota: vale como valor só na busca geral, em seção à parte).
export function _bgValor(txt) {
  const t = String(txt || '').trim(), m = t.match(/^(r\$)?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:([.,])(\d{1,2}))?$/i); if (!m) return null;
  const v = parseFloat(m[2].replace(/\./g, '') + '.' + (m[4] || '0')); if (!(v > 0)) return null;
  return { v, min: Math.round(v * 0.94 * 100) / 100, max: Math.round(v * 1.06 * 100) / 100, certo: !!(m[1] || m[4] || /\.\d{3}/.test(m[2])) };
}
async function buscaGlobal({ q } = {}) {
  const txt = String(q || '').trim().substring(0, 60); if (txt.length < 1) throw Object.assign(new Error('Digite um número para buscar'), { status: 400 });
  const dig = txt.replace(/\D/g, ''), semZero = dig.replace(/^0+/, '') || dig, like = '%' + txt + '%';
  const sql = await getSql(); const dia = x => x ? String(x instanceof Date ? x.toISOString() : x).substring(0, 10) : null;
  const nome = _bgEhNome(txt), nlike = nome ? '%' + _bgNorm(txt).replace(/[%_]/g, '') + '%' : '', cnpj = dig.length >= 8 ? '%' + dig + '%' : '';
  const out = { q: txt, por_nome: nome, termos: [], notas_termos: [], notas_recebidas: [], faturas_qb: [], erro_qb: null };
  // termos (todas as etapas, inclusive concluídos)
  out.termos = (await sql`SELECT id, numero_termo, projeto, contratante, periodo_medicao, status, valor_total_termo FROM termos_faturamento
      WHERE numero_termo ILIKE ${like} OR (${semZero} <> '' AND ltrim(regexp_replace(COALESCE(numero_termo,''), '[^0-9]', '', 'g'), '0') = ${semZero})
         OR (${nlike} <> '' AND (translate(lower(COALESCE(contratante,'')), ${_BG_DE}, ${_BG_PARA}) LIKE ${nlike} OR translate(lower(COALESCE(projeto,'')), ${_BG_DE}, ${_BG_PARA}) LIKE ${nlike})) ORDER BY criado_em DESC LIMIT 60`)
    .map(t => ({ id: t.id, numero: t.numero_termo, projeto: t.projeto, cliente: t.contratante, periodo: t.periodo_medicao, status: t.status, valor: num(t.valor_total_termo) }));
  // notas e faturas lançadas nas empresas dos termos
  out.notas_termos = (await sql`SELECT e.termo_id, e.empresa, e.cnpj, e.nf_numero, e.nf_data, e.nf_valor, e.valor_parcela, e.qb_invoice_id, e.qb_invoice_doc, e.pagamento_status, e.pagamento_data, t.numero_termo, t.projeto, t.status
      FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id
      WHERE (${semZero} <> '' AND (ltrim(regexp_replace(COALESCE(e.nf_numero,''), '[^0-9]', '', 'g'), '0') = ${semZero} OR ltrim(COALESCE(e.qb_invoice_id,''), '0') = ${semZero}))
         OR e.nf_numero ILIKE ${like}
         OR (${nlike} <> '' AND translate(lower(COALESCE(e.empresa,'')), ${_BG_DE}, ${_BG_PARA}) LIKE ${nlike})
         OR (${cnpj} <> '' AND regexp_replace(COALESCE(e.cnpj,''), '[^0-9]', '', 'g') LIKE ${cnpj})
      ORDER BY COALESCE(e.nf_data::text, t.criado_em::text) DESC LIMIT 300`)
    .map(e => ({ termo_id: e.termo_id, termo: e.numero_termo, projeto: e.projeto, etapa: e.status, empresa: e.empresa, cnpj: e.cnpj || null, nf: e.nf_numero, nf_data: dia(e.nf_data), valor: num(e.nf_valor) > 0 ? num(e.nf_valor) : num(e.valor_parcela), qb_invoice_id: e.qb_invoice_doc || e.qb_invoice_id, pagamento: e.pagamento_status, pagamento_data: dia(e.pagamento_data) }));
  // notas recebidas (e-mail / XML importado)
  try { out.notas_recebidas = (await sql`SELECT n.termo_id, n.nf_numero, n.nf_valor, n.nf_chave, n.origem, n.email_data, n.arquivo_url, n.anexo_nome, t.numero_termo, t.projeto, e.empresa
      FROM termos_notas_encontradas n LEFT JOIN termos_faturamento t ON t.id = n.termo_id LEFT JOIN termos_empresas e ON e.id = n.empresa_id
      WHERE (${nlike} <> '' AND (translate(lower(COALESCE(e.empresa,'')), ${_BG_DE}, ${_BG_PARA}) LIKE ${nlike} OR translate(lower(COALESCE(n.email_assunto,'')), ${_BG_DE}, ${_BG_PARA}) LIKE ${nlike} OR translate(lower(COALESCE(n.anexo_nome,'')), ${_BG_DE}, ${_BG_PARA}) LIKE ${nlike})) OR (${semZero} <> '' AND ltrim(regexp_replace(COALESCE(n.nf_numero,''), '[^0-9]', '', 'g'), '0') = ${semZero}) OR n.nf_numero ILIKE ${like} OR n.nf_chave ILIKE ${like}
      ORDER BY n.criado_em DESC LIMIT 200`)
    .map(n => ({ termo_id: n.termo_id, termo: n.numero_termo, projeto: n.projeto, empresa: n.empresa || null, anexo: n.anexo_nome || null, nf: n.nf_numero, valor: num(n.nf_valor), origem: n.origem, data: dia(n.email_data), arquivo: n.arquivo_url })); } catch (_) {}
  // faturas do QuickBooks (número da fatura = DocNumber, ou o Id interno)
  try { const { token, realm } = await qbTokenFat(); const sandbox = process.env.QB_SANDBOX === 'true';
    if (!realm) throw new Error('QB_REALM_ID ausente');
    const cand = [...new Set([txt, dig, semZero].filter(Boolean))].map(x => "'" + x.replace(/'/g, '') + "'").join(',');
    const r1 = await qbQueryFat(`select * from Invoice where DocNumber in (${cand}) maxresults 50`, token, realm, sandbox);
    let inv = r1?.QueryResponse?.Invoice || [];
    // v3.679: por nome — clientes do QuickBooks cujo nome contém o texto (sem acento/maiúscula) e as faturas deles (12 meses + em aberto)
    if (nome) { const alvo = _bgNorm(txt), cl = [];
      for (let pos = 1; pos <= 2001; pos += 1000) { const rc = await qbQueryFat(`select Id, DisplayName, CompanyName from Customer startposition ${pos} maxresults 1000`, token, realm, sandbox); const L = rc?.QueryResponse?.Customer || []; cl.push(...L); if (L.length < 1000) break; }
      const ids = cl.filter(c => _bgNorm(c.DisplayName).includes(alvo) || _bgNorm(c.CompanyName).includes(alvo)).map(c => String(c.Id)).slice(0, 30);
      if (ids.length) { const desde = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10), lista = ids.map(x => "'" + x + "'").join(','), ja = new Set(inv.map(i => String(i.Id)));
        for (const w of [`TxnDate >= '${desde}'`, `Balance > '0'`]) { const rr = await qbQueryFat(`select * from Invoice where CustomerRef in (${lista}) and ${w} orderby TxnDate desc maxresults 200`, token, realm, sandbox);
          (rr?.QueryResponse?.Invoice || []).forEach(i => { if (!ja.has(String(i.Id))) { ja.add(String(i.Id)); inv.push(i); } }); } } }
    if (!inv.length && semZero) { try { const r2 = await qbQueryFat(`select * from Invoice where Id = '${semZero}'`, token, realm, sandbox); inv = r2?.QueryResponse?.Invoice || []; } catch (_) {} }
    const base = sandbox ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com';
    const ligados = inv.length ? await sql`SELECT e.qb_invoice_id, e.termo_id, t.numero_termo FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.qb_invoice_id = ANY(${inv.map(i => String(i.Id))})` : [];
    out.faturas_qb = inv.map(i => { const l = ligados.find(x => String(x.qb_invoice_id) === String(i.Id));
      return { id: i.Id, numero: i.DocNumber || i.Id, cliente: i.CustomerRef?.name || '', emissao: i.TxnDate, vencimento: i.DueDate, valor: num(i.TotalAmt), saldo: num(i.Balance),
        situacao: num(i.Balance) <= 0 ? 'paga' : (i.DueDate && i.DueDate < _hojeBRf() ? 'vencida' : 'em aberto'),
        termo_id: l?.termo_id || null, termo: l?.numero_termo || null, url: `${base}/app/invoice?txnId=${i.Id}` }; });
  } catch (e) { out.erro_qb = e.message; }
  // v3.679: por VALOR — notas e faturas com valor até 6% acima ou abaixo do digitado
  const V = _bgValor(txt);
  if (V) { out.valor = V;
    try { const ja = new Set(out.notas_termos.map(n => n.termo_id + '|' + n.empresa + '|' + n.nf));
      (await sql`SELECT e.termo_id, e.empresa, e.cnpj, e.nf_numero, e.nf_data, e.nf_valor, e.valor_parcela, e.qb_invoice_id, e.qb_invoice_doc, e.pagamento_status, e.pagamento_data, t.numero_termo, t.projeto, t.status
        FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id
        WHERE (CASE WHEN COALESCE(e.nf_valor, 0) > 0 THEN e.nf_valor ELSE e.valor_parcela END) BETWEEN ${V.min} AND ${V.max} ORDER BY COALESCE(e.nf_data::text, t.criado_em::text) DESC LIMIT 200`)
        .forEach(e => { const k = e.termo_id + '|' + e.empresa + '|' + e.nf_numero; if (ja.has(k)) return; ja.add(k);
          out.notas_termos.push({ por_valor: true, termo_id: e.termo_id, termo: e.numero_termo, projeto: e.projeto, etapa: e.status, empresa: e.empresa, cnpj: e.cnpj || null, nf: e.nf_numero, nf_data: dia(e.nf_data), valor: num(e.nf_valor) > 0 ? num(e.nf_valor) : num(e.valor_parcela), qb_invoice_id: e.qb_invoice_doc || e.qb_invoice_id, pagamento: e.pagamento_status, pagamento_data: dia(e.pagamento_data) }); }); } catch (_) {}
    try { const ja = new Set(out.notas_recebidas.map(n => n.termo_id + '|' + n.nf + '|' + n.valor));
      (await sql`SELECT n.termo_id, n.nf_numero, n.nf_valor, n.origem, n.email_data, n.arquivo_url, n.anexo_nome, t.numero_termo, t.projeto, e.empresa
        FROM termos_notas_encontradas n LEFT JOIN termos_faturamento t ON t.id = n.termo_id LEFT JOIN termos_empresas e ON e.id = n.empresa_id
        WHERE n.nf_valor BETWEEN ${V.min} AND ${V.max} ORDER BY n.criado_em DESC LIMIT 200`)
        .forEach(n => { const k = n.termo_id + '|' + n.nf_numero + '|' + num(n.nf_valor); if (ja.has(k)) return; ja.add(k);
          out.notas_recebidas.push({ por_valor: true, termo_id: n.termo_id, termo: n.numero_termo, projeto: n.projeto, empresa: n.empresa || null, anexo: n.anexo_nome || null, nf: n.nf_numero, valor: num(n.nf_valor), origem: n.origem, data: dia(n.email_data), arquivo: n.arquivo_url }); }); } catch (_) {}
    try { const { token, realm } = await qbTokenFat(); const sandbox = process.env.QB_SANDBOX === 'true'; if (!realm) throw new Error('QB_REALM_ID ausente');
      const desde = new Date(Date.now() - 730 * 864e5).toISOString().slice(0, 10), inv = [];
      for (let pos = 1; pos <= 4001; pos += 1000) { const r = await qbQueryFat(`select * from Invoice where TxnDate >= '${desde}' orderby TxnDate desc startposition ${pos} maxresults 1000`, token, realm, sandbox); const L = r?.QueryResponse?.Invoice || []; inv.push(...L); if (L.length < 1000) break; }
      const base = sandbox ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com', ja = new Set(out.faturas_qb.map(f => String(f.id)));
      const hit = inv.filter(i => num(i.TotalAmt) >= V.min && num(i.TotalAmt) <= V.max && !ja.has(String(i.Id))).slice(0, 100);
      const lig = hit.length ? await sql`SELECT e.qb_invoice_id, e.termo_id, t.numero_termo FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.qb_invoice_id = ANY(${hit.map(i => String(i.Id))})` : [];
      hit.forEach(i => { const l = lig.find(x => String(x.qb_invoice_id) === String(i.Id));
        out.faturas_qb.push({ por_valor: true, id: i.Id, numero: i.DocNumber || i.Id, cliente: i.CustomerRef?.name || '', emissao: i.TxnDate, vencimento: i.DueDate, valor: num(i.TotalAmt), saldo: num(i.Balance), situacao: num(i.Balance) <= 0 ? 'paga' : (i.DueDate && i.DueDate < _hojeBRf() ? 'vencida' : 'em aberto'), termo_id: l?.termo_id || null, termo: l?.numero_termo || null, url: `${base}/app/invoice?txnId=${i.Id}` }); });
    } catch (e) { out.erro_qb = out.erro_qb || e.message; }
  }
  out.total = out.termos.length + out.notas_termos.length + out.notas_recebidas.length + out.faturas_qb.length;
  return out;
}

// v3.198: FATURAS ÓRFÃS no QuickBooks — em aberto, sem termo ligado e sem nota fiscal com o mesmo número no sistema.
// analisar: lista com o motivo de cada uma. limpar: confere TUDO de novo no servidor, uma a uma, logo antes de agir
// (sem termo, sem nota, sem nenhum pagamento recebido) e só então exclui ou anula no QuickBooks. Tudo fica registrado.
async function _faturasOrfas() {
  const { token, realm } = await qbTokenFat(); const sandbox = process.env.QB_SANDBOX === 'true';
  if (!realm) throw new Error('QB_REALM_ID ausente');
  const sql = await getSql();
  const r = await qbQueryFat(`select * from Invoice where Balance > '0' maxresults 1000`, token, realm, sandbox);
  const inv = r?.QueryResponse?.Invoice || [];
  const ligTermo = new Set((await sql`SELECT qb_invoice_id FROM termos_empresas WHERE qb_invoice_id IS NOT NULL`).map(x => String(x.qb_invoice_id)));
  const norm = x => String(x || '').replace(/\D/g, '').replace(/^0+/, '');
  // v3.199: guarda ONDE está a nota — a fatura criada direto no QuickBooks (fora do botão "Lançar no QB") nunca ganha o vínculo
  // qb_invoice_id no termo, embora a NF com o mesmo número esteja lá. Assim dá para mostrar o termo e ligar.
  const nfTermo = new Map(), nfRecebida = new Map();
  for (const e of await sql`SELECT e.id, e.termo_id, e.empresa, e.nf_numero, e.qb_invoice_id, e.qb_invoice_doc, e.valor_parcela, t.numero_termo, t.projeto, t.contratante FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.nf_numero IS NOT NULL`) { const k = norm(e.nf_numero); if (k) (nfTermo.get(k) || nfTermo.set(k, []).get(k)).push(e); }
  try { for (const n of await sql`SELECT n.nf_numero, n.termo_id, n.origem, t.numero_termo FROM termos_notas_encontradas n LEFT JOIN termos_faturamento t ON t.id = n.termo_id WHERE n.nf_numero IS NOT NULL`) { const k = norm(n.nf_numero); if (k && !nfRecebida.has(k)) nfRecebida.set(k, n); } } catch (_) {}
  // v3.200: a fatura ligada ao termo ainda existe no QuickBooks? Se foi apagada, o vínculo está quebrado e pode ser refeito.
  const abertas = new Set(inv.map(i => String(i.Id))), existe = new Set(abertas);
  const ligadosIds = [...new Set([...nfTermo.values()].flat().map(e => e.qb_invoice_id).filter(x => x && !abertas.has(String(x))).map(String))];
  for (let k = 0; k < ligadosIds.length; k += 40) { try { const rr = await qbQueryFat(`select Id from Invoice where Id in (${ligadosIds.slice(k, k + 40).map(x => "'" + x.replace(/'/g, '') + "'").join(',')})`, token, realm, sandbox); (rr?.QueryResponse?.Invoice || []).forEach(x => existe.add(String(x.Id))); } catch (_) { ligadosIds.slice(k, k + 40).forEach(x => existe.add(x)); } }
  const hoje = _hojeBRf(), base = sandbox ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com';
  return { token, realm, sandbox, faturas: inv.map(i => {
    // v3.200: o número da fatura no QuickBooks pode coincidir com a NF de OUTRO cliente — só vale se o cliente bate
    const _n = x => String(x || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, ' ');
    const palavras = _n(i.CustomerRef?.name).split(/\s+/).filter(w => w.length >= 4 && !/^(cliente|companhia|empresa|energia|veiculos|servicos|solucoes|ltda|brasil|grupo)$/.test(w));
    const doCliente = e => !palavras.length || palavras.some(w => _n([e.empresa, e.projeto, e.contratante].join(' ')).includes(w));
    const cands = nfTermo.get(norm(i.DocNumber)) || [], ntOk = cands.filter(doCliente), outroCli = !ntOk.length && cands.length ? cands[0] : null;
    const livre = e => !e.qb_invoice_id || !existe.has(String(e.qb_invoice_id)); // sem fatura ou fatura ligada já não existe
    const nt = ntOk.find(livre) || ntOk[0] || null, nr = nfRecebida.get(norm(i.DocNumber)), duplicada = !!nt && !livre(nt);
    const temTermo = ligTermo.has(String(i.Id)), temNota = !!nt || !!nr, recebido = num(i.TotalAmt) - num(i.Balance) > 0.009 || (i.LinkedTxn || []).some(l => /Payment|Deposit|CreditMemo/i.test(l.TxnType || ''));
    return { id: String(i.Id), sync: i.SyncToken, numero: i.DocNumber || i.Id, cliente: i.CustomerRef?.name || '', emissao: i.TxnDate, vencimento: i.DueDate, valor: num(i.TotalAmt), saldo: num(i.Balance),
      dias_atraso: i.DueDate && i.DueDate < hoje ? Math.floor((Date.parse(hoje) - Date.parse(i.DueDate)) / 864e5) : 0,
      tem_termo: temTermo, tem_nota: temNota, recebeu_pagamento: recebido, pode_limpar: !temTermo && !recebido && (duplicada || (!temNota && !outroCli)), duplicada, cliente_diferente: !!outroCli,
      motivo: temTermo ? 'ligada a um termo' : recebido ? 'já recebeu pagamento (parcial)' : duplicada ? `⚠ NF ${nt.nf_numero} do termo ${nt.numero_termo || ''} (${nt.empresa || ''}) já está ligada à fatura ${nt.qb_invoice_doc || nt.qb_invoice_id} — esta parece DUPLICADA` : nt ? `NF ${nt.nf_numero} está no termo ${nt.numero_termo || ''} (${nt.empresa || nt.projeto || ''}) — falta o vínculo da fatura${nt.qb_invoice_id ? ' (o vínculo antigo aponta para uma fatura que não existe mais)' : ''}` : nr ? `NF ${nr.nf_numero} recebida (${nr.origem || 'e-mail/XML'})${nr.numero_termo ? ' no termo ' + nr.numero_termo : ' sem termo'}` : recebido ? 'já recebeu pagamento (parcial)' : outroCli ? `⚠ o número bate com a NF ${outroCli.nf_numero} do termo ${outroCli.numero_termo || ''}, mas ela é de ${outroCli.empresa || outroCli.contratante || 'outro cliente'} — confira o cliente no QuickBooks` : 'sem termo, sem nota e sem pagamento',
      termo_nf: nt ? { empresa_id: nt.id, termo_id: nt.termo_id, termo: nt.numero_termo, empresa: nt.empresa, projeto: nt.projeto, ja_tem_outra_fatura: !!nt.qb_invoice_id, fatura_ligada: nt.qb_invoice_doc || nt.qb_invoice_id || null, fatura_ligada_id: nt.qb_invoice_id || null } : null,
      ligavel: !temTermo && !!nt && !duplicada, termo_sugerido: nt ? null : (nr && nr.termo_id ? { id: nr.termo_id, numero: nr.numero_termo } : null),
      url: `${base}/app/invoice?txnId=${i.Id}` }; }) };
}
async function faturasOrfasAnalisar() {
  const { faturas } = await _faturasOrfas();
  const semTermo = faturas.filter(f => !f.tem_termo).sort((a, b) => b.dias_atraso - a.dias_atraso);
  return { total_abertas: faturas.length, sem_termo: semTermo, candidatas: semTermo.filter(f => f.pode_limpar).length, ligaveis: semTermo.filter(f => f.ligavel).length };
}
// v3.201: liga MANUALMENTE uma fatura do QuickBooks a um termo (ex.: NF recebida no termo, mas a empresa do termo sem o nº da NF).
// Se o termo tiver mais de uma empresa sem fatura, devolve a lista para o usuário escolher.
async function faturaLigarManual({ invoice_id, termo_id, termo_numero, empresa_id, criar_empresa } = {}) {
  if (!invoice_id) throw Object.assign(new Error('invoice_id obrigatório'), { status: 400 });
  const sql = await getSql();
  let t = termo_id ? (await sql`SELECT id, numero_termo, projeto FROM termos_faturamento WHERE id = ${String(termo_id)}`)[0] : null;
  if (!t && termo_numero) { const r = await sql`SELECT id, numero_termo, projeto FROM termos_faturamento WHERE ltrim(regexp_replace(COALESCE(numero_termo,''), '[^0-9]', '', 'g'), '0') = ${String(termo_numero).replace(/[^0-9]/g, '').replace(/^0+/, '')} ORDER BY criado_em DESC`;
    if (r.length > 1 && !empresa_id) return { escolher_termo: r.map(x => ({ id: x.id, numero: x.numero_termo, projeto: x.projeto })) }; t = r[0]; }
  if (!t) throw Object.assign(new Error('Termo não encontrado'), { status: 404 });
  const { token, realm } = await qbTokenFat(); const sandbox = process.env.QB_SANDBOX === 'true';
  const inv = (await qbQueryFat(`select * from Invoice where Id = '${String(invoice_id).replace(/'/g, '')}'`, token, realm, sandbox))?.QueryResponse?.Invoice?.[0];
  if (!inv) throw Object.assign(new Error('Fatura não encontrada no QuickBooks'), { status: 404 });
  const ja = await sql`SELECT e.id, t.numero_termo FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.qb_invoice_id = ${String(inv.Id)}`;
  if (ja.length) throw Object.assign(new Error(`A fatura ${inv.DocNumber || inv.Id} já está ligada ao termo ${ja[0].numero_termo}`), { status: 409 });
  const emps = await sql`SELECT id, empresa, nf_numero, valor_parcela, qb_invoice_id, qb_invoice_doc FROM termos_empresas WHERE termo_id = ${t.id} ORDER BY empresa`;
  let alvo = empresa_id ? emps.find(e => String(e.id) === String(empresa_id)) : null;
  // v3.202: termo sem empresa livre (ou sem nenhuma empresa) → cria uma linha no termo para esta fatura
  if (!alvo && criar_empresa) {
    const id = 'emp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    await sql`INSERT INTO termos_empresas (id, termo_id, ordem, empresa, valor_parcela, nf_numero, nf_valor, nf_data, nf_status, qb_invoice_id, qb_invoice_doc, qb_lancado_em)
      VALUES (${id}, ${t.id}, ${emps.length + 1}, ${inv.CustomerRef?.name || 'Cliente'}, ${num(inv.TotalAmt)}, ${String(inv.DocNumber || inv.Id)}, ${num(inv.TotalAmt)}, ${inv.TxnDate || null}, 'emitida', ${String(inv.Id)}, ${String(inv.DocNumber || inv.Id)}, NOW())`;
    return { ligada: true, criou_empresa: true, fatura: inv.DocNumber || inv.Id, termo: t.numero_termo, empresa: inv.CustomerRef?.name || 'Cliente', substituiu: null };
  }
  if (!alvo) { const livres = emps.filter(e => !e.qb_invoice_id);
    if (livres.length === 1 && emps.length === 1) alvo = livres[0];
    else return { termo: { id: t.id, numero: t.numero_termo, projeto: t.projeto }, escolher: emps.map(e => ({ id: e.id, empresa: e.empresa, nf: e.nf_numero, valor: num(e.valor_parcela), fatura_atual: e.qb_invoice_doc || e.qb_invoice_id || null })), fatura: { id: inv.Id, numero: inv.DocNumber, cliente: inv.CustomerRef?.name, valor: num(inv.TotalAmt) } }; }
  await sql`UPDATE termos_empresas SET qb_invoice_id = ${String(inv.Id)}, qb_invoice_doc = ${String(inv.DocNumber || inv.Id)}, qb_erro = NULL, nf_numero = COALESCE(NULLIF(nf_numero, ''), ${String(inv.DocNumber || '') || null}) WHERE id = ${alvo.id}`;
  return { ligada: true, fatura: inv.DocNumber || inv.Id, termo: t.numero_termo, empresa: alvo.empresa, substituiu: alvo.qb_invoice_doc || alvo.qb_invoice_id || null };
}
// v3.199: liga a fatura do QuickBooks ao termo que tem a NF com o mesmo número (só onde o termo ainda não tem fatura ligada)
async function faturasOrfasLigar({ ids = [] } = {}) {
  const { faturas } = await _faturasOrfas(); const sql = await getSql();
  const alvo = (Array.isArray(ids) && ids.length ? faturas.filter(f => ids.map(String).includes(f.id)) : faturas).filter(f => f.ligavel);
  const ligadas = [], usados = new Set();
  for (const f of alvo) {
    if (usados.has(f.termo_nf.empresa_id)) continue; usados.add(f.termo_nf.empresa_id);
    const r = await sql`UPDATE termos_empresas SET qb_invoice_id = ${f.id}, qb_invoice_doc = ${String(f.numero)}, qb_erro = NULL WHERE id = ${f.termo_nf.empresa_id} AND (qb_invoice_id IS NULL OR qb_invoice_id = '' OR qb_invoice_id = ${f.termo_nf.fatura_ligada_id || ''}) RETURNING id`;
    if (r.length) ligadas.push({ fatura: f.numero, termo: f.termo_nf.termo, empresa: f.termo_nf.empresa });
  }
  return { ligadas };
}
async function faturasOrfasLimpar({ ids = [], modo = 'excluir', por = 'financeiro' } = {}) {
  if (!Array.isArray(ids) || !ids.length) throw Object.assign(new Error('Selecione as faturas'), { status: 400 });
  if (!['excluir', 'anular'].includes(modo)) throw Object.assign(new Error('modo deve ser excluir ou anular'), { status: 400 });
  const { token, realm, sandbox, faturas } = await _faturasOrfas();
  const qbBase = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  const feitas = [], recusadas = [];
  for (const id of ids.slice(0, 50).map(String)) {
    const f = faturas.find(x => x.id === id);
    if (!f) { recusadas.push({ id, motivo: 'não está mais em aberto no QuickBooks' }); continue; }
    if (!f.pode_limpar) { recusadas.push({ id, numero: f.numero, motivo: f.motivo }); continue; } // re-checado agora, no servidor
    const op = modo === 'anular' ? 'void' : 'delete';
    const resp = await fetch(`${qbBase}/v3/company/${realm}/invoice?operation=${op}&minorversion=65`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ Id: f.id, SyncToken: f.sync }) });
    const d = await resp.json().catch(() => ({}));
    if (!resp.ok) { recusadas.push({ id, numero: f.numero, motivo: 'QuickBooks: ' + (d.Fault?.Error?.[0]?.Detail || d.Fault?.Error?.[0]?.Message || 'HTTP ' + resp.status) }); continue; }
    feitas.push({ id, numero: f.numero, cliente: f.cliente, valor: f.valor, vencimento: f.vencimento, acao: modo });
  }
  // trilha de auditoria (quem, quando, o quê)
  try { const sql = await getSql(); const k = 'fat:faturas_orfas:log'; const r = await sql`SELECT value FROM kv_store WHERE key = ${k}`; const log = (r[0] && (typeof r[0].value === 'string' ? JSON.parse(r[0].value) : r[0].value)) || [];
    log.unshift({ em: new Date().toISOString(), por, modo, feitas, recusadas }); await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(log.slice(0, 200))}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; } catch (_) {}
  return { feitas, recusadas, modo };
}

async function termoVerificarPagamento({ termo_id, tolerancia_pct } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  const { termo, empresas } = await termoGet({ id: termo_id });
  let token, realm;
  try { const t = await qbTokenFat(); token = t.token; realm = t.realm; } catch (e) { return { erro: e.message, configurado: false }; }
  if (!realm) return { erro: 'QB_REALM_ID ausente', configurado: false };
  const sandbox = process.env.QB_SANDBOX === 'true';
  const sql = await getSql();
  // v1.34: tolerância configurável (padrão 2%) — cobre retenção de imposto e arredondamento
  const tolPct = tolerancia_pct != null ? parseFloat(tolerancia_pct) : parseFloat(process.env.FAT_TOLERANCIA_PAGTO_PCT || '2');
  const dentroTolerancia = (recebido, esperado) => Math.abs(num(recebido) - num(esperado)) <= Math.max(1, num(esperado) * (tolPct / 100));
  // v3.231: no extrato, recebimento líquido de imposto retido (IR/CSRF/ISS) também conta
  const _finR = await import('./financeiro.js');
  const recebeuLiquido = (recebido, esperado) => dentroTolerancia(recebido, esperado) || (num(recebido) < num(esperado) && !!_finR.retencaoProvavelCompartilhado(num(esperado) - num(recebido), num(esperado)));

  let atualizadas = 0, erroQ = null;
  const detalhes = [], naoEncontradas = [];

  // ── ETAPA 1: fatura baixada no QuickBooks (caminho principal) ──
  // v3.231: (a) termo com fatura ligada é conferido pela PRÓPRIA fatura (antes valia qualquer fatura paga do cliente com
  // valor parecido — a de outro mês marcava este como pago); (b) fatura cujo saldo é só o imposto retido conta como paga;
  // (c) a data é a do RECEBIMENTO (Payment), não a da emissão; (d) sem fatura ligada, uma fatura só serve a um termo,
  // nome vazio não casa com tudo, e a busca é ordenada e paginada (antes: 1000 faturas quaisquer).
  // v3.281: só vale fatura/recebimento a partir da nota deste termo (15 dias de folga); sem nota, a partir da data do termo
  const _desdeEmpresa = e => { const b = _diaT(e.nf_data) || _diaT(termo.data_termo) || (termo.criado_em ? String(termo.criado_em).substring(0, 10) : null);
    if (!b) return null; const d = new Date(b + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 15); return d.toISOString().substring(0, 10); };
  let _invLigadas = new Set(); try { (await sql`SELECT DISTINCT qb_invoice_id FROM termos_empresas WHERE qb_invoice_id IS NOT NULL AND termo_id <> ${termo_id}`).forEach(r => _invLigadas.add(String(r.qb_invoice_id))); } catch (_) {}
  const fin = await import('./financeiro.js');
  const retido = (aberto, total) => num(aberto) > 0.009 && !!fin.retencaoProvavelCompartilhado(num(aberto), num(total));
  const pagaInv = inv => num(inv.Balance) <= 0.009 || retido(inv.Balance, inv.TotalAmt);
  const dataReceb = async inv => { const pids = (inv.LinkedTxn || []).filter(l => l.TxnType === 'Payment').map(l => String(l.TxnId).replace(/\D/g, '')).filter(Boolean);
    if (pids.length) { try { const dp = await qbQueryFat(`select * from Payment where Id in (${pids.slice(0, 20).map(x => "'" + x + "'").join(',')})`, token, realm, sandbox);
      const ds = (dp?.QueryResponse?.Payment || []).map(p => p.TxnDate).filter(Boolean).sort(); if (ds.length) return ds[ds.length - 1]; } catch (_) {} }
    return (inv.MetaData?.LastUpdatedTime || inv.TxnDate || '').substring(0, 10); };
  try {
    const ligadas = empresas.filter(e => e.pagamento_status !== 'pago' && e.qb_invoice_id && /^\d+$/.test(String(e.qb_invoice_id)));
    const porId = {};
    for (let k = 0; k < ligadas.length; k += 40) { const ids = ligadas.slice(k, k + 40).map(e => "'" + e.qb_invoice_id + "'").join(',');
      const d = await qbQueryFat(`select * from Invoice where Id in (${ids}) maxresults 100`, token, realm, sandbox); (d?.QueryResponse?.Invoice || []).forEach(i => { porId[String(i.Id)] = i; }); }
    const usadas = new Set(Object.keys(porId));
    // v3.281: fatura já ligada a QUALQUER outro termo não serve para este (antes a de setembro, mesma empresa e mesmo valor,
    // marcava o termo de outubro como pago) e a fatura tem de ser da época da nota deste termo
    try { (await sql`SELECT DISTINCT qb_invoice_id FROM termos_empresas WHERE qb_invoice_id IS NOT NULL AND termo_id <> ${termo_id}`).forEach(r => usadas.add(String(r.qb_invoice_id))); } catch (_) {}
    let pagas = null;
    for (const e of empresas) {
      if (e.pagamento_status === 'pago') continue;
      let achou = null, via = 'fatura baixada no QuickBooks';
      if (e.qb_invoice_id && porId[String(e.qb_invoice_id)]) { const inv = porId[String(e.qb_invoice_id)]; if (pagaInv(inv)) { achou = inv; if (num(inv.Balance) > 0.009) via = 'fatura recebida (saldo = imposto retido na fonte)'; } }
      else if (!e.qb_invoice_id) {
        const alvo = normEmpresa(e.empresa);
        if (alvo && alvo.length >= 3) {
          if (!pagas) { pagas = []; const desde = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
            for (let pos = 1; pos <= 4001; pos += 1000) { const d = await qbQueryFat(`select * from Invoice where TxnDate >= '${desde}' orderby TxnDate desc startposition ${pos} maxresults 1000`, token, realm, sandbox);
              const L = d?.QueryResponse?.Invoice || []; pagas.push(...L.filter(pagaInv)); if (L.length < 1000) break; } }
          const desdeE = _desdeEmpresa(e);
          achou = pagas.find(inv => !usadas.has(String(inv.Id)) && (!desdeE || String(inv.TxnDate || '') >= desdeE) && normEmpresa(inv.CustomerRef?.name || '').includes(alvo) && dentroTolerancia(inv.TotalAmt, e.valor_parcela)) || null;
          if (achou) { usadas.add(String(achou.Id)); try { await sql`UPDATE termos_empresas SET qb_invoice_id = ${String(achou.Id)}, qb_invoice_doc = COALESCE(qb_invoice_doc, ${achou.DocNumber || null}) WHERE id = ${e.id} AND qb_invoice_id IS NULL`; } catch (_) {} }
        }
      }
      if (achou) {
        const dt = await dataReceb(achou);
        await sql`UPDATE termos_empresas SET pagamento_status = 'pago', pagamento_data = ${dt}, pagamento_origem = 'fatura_baixada' WHERE id = ${e.id}`;
        atualizadas++; detalhes.push({ empresa: e.empresa, via, data: dt, valor: num(achou.TotalAmt), fatura: achou.DocNumber || achou.Id });
      } else naoEncontradas.push(e);
    }
  } catch (e) { erroQ = e.message; }

  // ── ETAPA 2 (v1.34): fallback no EXTRATO — procura o recebimento de verdade ──
  // Só roda para quem não foi encontrado na etapa 1. Consulta Payments (baixas registradas)
  // e Deposits (entradas em conta) dos últimos 120 dias.
  const viaExtrato = [];
  if (naoEncontradas.length) {
    const desde = new Date(Date.now() - 120 * 86400000).toISOString().split('T')[0];
    let pagamentos = [], depositos = [];
    try {
      const dp = await qbQueryFat(`select * from Payment where TxnDate >= '${desde}' maxresults 500`, token, realm, sandbox);
      pagamentos = dp?.QueryResponse?.Payment || [];
    } catch (e) { console.warn('[Faturamento] Payments:', e.message); }
    try {
      const dd = await qbQueryFat(`select * from Deposit where TxnDate >= '${desde}' maxresults 500`, token, realm, sandbox);
      depositos = dd?.QueryResponse?.Deposit || [];
    } catch (e) { console.warn('[Faturamento] Deposits:', e.message); }

    const usadosRec = new Set();
    // v3.281: Payment que quita fatura de OUTRO termo não serve; recebimento antes da nota deste termo também não
    const pagaOutro = p => (p.Line || []).some(l => (l.LinkedTxn || []).some(x => x.TxnType === 'Invoice' && _invLigadas.has(String(x.TxnId))));
    for (const e of naoEncontradas) {
      const alvo = normEmpresa(e.empresa);
      if (!alvo) continue; // v3.231: empresa sem nome não casa com qualquer recebimento
      const desdeE = _desdeEmpresa(e), okData = x => !desdeE || String(x.TxnDate || '') >= desdeE;
      // 2a. Payment do cliente com valor compatível (recebimento registrado, mesmo sem baixar a fatura)
      let achou = alvo ? pagamentos.find(p => !usadosRec.has('p' + p.Id) && okData(p) && !pagaOutro(p) && normEmpresa(p.CustomerRef?.name || '').includes(alvo) && recebeuLiquido(p.TotalAmt, e.valor_parcela)) : null;
      if (achou) usadosRec.add('p' + achou.Id);
      let via = 'recebimento (Payment) no QuickBooks';
      // 2b. Depósito com linha do cliente ou valor batendo (dinheiro que entrou na conta)
      if (!achou) {
        achou = depositos.find(d => {
          if (usadosRec.has('d' + d.Id) || !okData(d)) return false;
          const linhas = d.Line || [];
          const porCliente = linhas.some(l => normEmpresa(l.DepositLineDetail?.Entity?.name || '').includes(alvo) && dentroTolerancia(l.Amount, e.valor_parcela));
          const porValorTotal = dentroTolerancia(d.TotalAmt, e.valor_parcela)
            && linhas.some(l => normEmpresa(l.DepositLineDetail?.Entity?.name || '').includes(alvo));
          return porCliente || porValorTotal;
        });
        if (achou) { via = 'depósito em conta (extrato) no QuickBooks'; usadosRec.add('d' + achou.Id); }
      }
      if (achou) {
        await sql`UPDATE termos_empresas SET pagamento_status = 'pago', pagamento_data = ${(achou.TxnDate || '').substring(0, 10)}, pagamento_origem = 'extrato' WHERE id = ${e.id}`;
        atualizadas++;
        const registro = { empresa: e.empresa, via, data: (achou.TxnDate || '').substring(0, 10), valor: num(achou.TotalAmt) };
        detalhes.push(registro); viaExtrato.push(registro);
      }
    }
  }

  const recalc = await recalcularPagamento(termo_id);
  const aindaPendentes = empresas.length - (empresas.filter(e => e.pagamento_status === 'pago').length + atualizadas);
  return { atualizadas, pagamento_status: recalc.status, erro: erroQ, detalhes,
    encontrados_via_extrato: viaExtrato.length, ainda_pendentes: Math.max(0, aindaPendentes),
    tolerancia_pct: tolPct,
    resumo: atualizadas
      ? `${atualizadas} pagamento(s) confirmado(s)` + (viaExtrato.length ? ` · ${viaExtrato.length} encontrado(s) no extrato (fatura ainda não baixada no QuickBooks)` : '')
      : 'Nenhum pagamento novo encontrado — nem fatura baixada, nem entrada no extrato' };
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. LANÇAR NO QUICKBOOKS — CONTAS A RECEBER (Invoice) por empresa
//    Ao confirmar a nota fiscal de uma empresa (por e-mail ou manual), lança
//    a fatura correspondente no QuickBooks, associada ao cliente daquela
//    empresa, no valor exato da nota / parcela.
// ═══════════════════════════════════════════════════════════════════════════
async function qbBuscarCliente(nomeEmpresa, token, realm, sandbox) {
  const alvo = normEmpresa(nomeEmpresa);
  const data = await qbQueryFat(`select * from Customer where Active = true maxresults 1000`, token, realm, sandbox);
  const clientes = data?.QueryResponse?.Customer || [];
  // 1) match exato normalizado, 2) match por conter, 3) match pelo maior nome em comum
  let achou = clientes.find(c => normEmpresa(c.DisplayName || c.CompanyName || '') === alvo);
  if (!achou) achou = clientes.find(c => { const n = normEmpresa(c.DisplayName || c.CompanyName || ''); return n && (n.includes(alvo) || alvo.includes(n)); });
  return achou ? { id: achou.Id, nome: achou.DisplayName } : null;
}

// v2.20: cria o cliente no QuickBooks quando não existe — em vez de parar e pedir cadastro manual.
// Usa o nome da empresa como está no termo e, se houver CNPJ no rateio, grava no campo de
// identificação fiscal. O ID novo volta para a mesma função que lança a fatura.
async function qbCriarCliente({ nome, cnpj, contratante }, token, realm, sandbox) {
  const base = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  const limpo = String(nome || '').trim().substring(0, 100);
  if (!limpo) throw new Error('Nome do cliente vazio — não dá para criar no QuickBooks');
  const corpo = {
    DisplayName: limpo,
    CompanyName: limpo,
    Notes: `Criado automaticamente pelo Atlantyx OS${contratante ? ' · grupo ' + contratante : ''}`,
  };
  if (cnpj) corpo.PrimaryTaxIdentifier = String(cnpj).replace(/[^\d]/g, '');
  const r = await fetch(`${base}/v3/company/${realm}/customer?minorversion=65`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const det = d?.Fault?.Error?.[0];
    // Nome duplicado: o QuickBooks recusa — então ele existe com grafia diferente. Buscar de novo.
    if (det && /Duplicate Name/i.test(det.Message || det.Detail || '')) {
      const again = await qbBuscarCliente(limpo, token, realm, sandbox);
      if (again) return { ...again, criado: false, motivo: 'já existia com nome parecido' };
    }
    throw new Error('QuickBooks recusou criar o cliente: ' + (det?.Detail || det?.Message || 'HTTP ' + r.status));
  }
  const c = d.Customer;
  console.log(`[FAT] Cliente criado no QuickBooks: ${c?.DisplayName} (Id ${c?.Id})`);
  return { id: c.Id, nome: c.DisplayName, criado: true };
}

async function qbItemPadrao(token, realm, sandbox) {
  const sql = await getSql();
  try { const cache = await sql`SELECT value FROM kv_store WHERE key = 'qb:item_padrao' LIMIT 1`; if (cache.length && cache[0].value) { const v = typeof cache[0].value === 'string' ? JSON.parse(cache[0].value) : cache[0].value; if (v?.id) return v; } } catch (_) {}
  const nomeEnv = process.env.QB_DEFAULT_ITEM_NAME;
  let item = null;
  if (nomeEnv) {
    const data = await qbQueryFat(`select * from Item where Name = '${nomeEnv.replace(/'/g, "\'")}' maxresults 1`, token, realm, sandbox);
    item = (data?.QueryResponse?.Item || [])[0];
  }
  if (!item) {
    const data = await qbQueryFat(`select * from Item where Type = 'Service' maxresults 1`, token, realm, sandbox);
    item = (data?.QueryResponse?.Item || [])[0];
  }
  if (!item) throw new Error('Nenhum "Item" de serviço encontrado no QuickBooks para usar na linha da fatura. Cadastre um item (ex.: "Serviços de Consultoria") no QuickBooks, ou defina a env QB_DEFAULT_ITEM_NAME com o nome exato do item.');
  const out = { id: item.Id, nome: item.Name };
  try { await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('qb:item_padrao', ${JSON.stringify(out)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; } catch (_) {}
  return out;
}

async function qbCriarInvoice({ customerId, itemId, valor, descricao, docNumber, retencao, txnDate, dueDate }, token, realm, sandbox) {
  const base = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  const body = {
    CustomerRef: { value: String(customerId) },
    TxnDate: txnDate || _hojeBRf(), ...(dueDate ? { DueDate: dueDate } : {}), // v3.684: emissão = data da nota; vencimento = emissão + 30 dias
    PrivateNote: descricao,
    Line: [{ Amount: num(valor), DetailType: 'SalesItemLineDetail', Description: descricao, SalesItemLineDetail: { ItemRef: { value: String(itemId) }, Qty: 1, UnitPrice: num(valor) } },
      ...(retencao?.valor > 0 ? [RET.linhaRetencao(retencao.itemId, retencao.valor, RET.NOME_ITEM + (retencao.origem ? ' (' + retencao.origem + ')' : ''))] : [])], // v3.246
    ...(docNumber ? { DocNumber: String(docNumber).substring(0, 21) } : {}),
  };
  const r = await fetch(`${base}/v3/company/${realm}/invoice?minorversion=65`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = d.Fault?.Error?.[0]?.Message || JSON.stringify(d).substring(0, 200);
    // DocNumber duplicado é o erro mais comum — tenta de novo sem ele.
    // v2.22: o QuickBooks devolve a mensagem no IDIOMA da conta ("número do documento duplicado")
    // e a regex só cobria inglês — por isso o erro chegava até a tela.
    // v3.688: o número da fatura é SEMPRE o número da nota — se o QuickBooks recusar por número repetido, a fatura NÃO é
    // criada com outra numeração (antes tentava de novo sem número e a fatura saía com o sequencial do QuickBooks)
    if (docNumber && /duplicate|already exists|DocNumber|duplicad|n[úu]mero do documento/i.test(msg))
      throw new Error('O QuickBooks recusou o número ' + docNumber + ' porque já existe outra fatura com ele. A fatura não foi criada: o número tem de ser o da nota. Corrija o número da fatura antiga no QuickBooks ou vincule-a ao termo.');
    throw new Error('QB Invoice [' + r.status + ']: ' + msg);
  }
  return d.Invoice;
}

async function termoEmpresaLancarQb({ empresa_id } = {}) {
  if (!empresa_id) throw new Error('empresa_id obrigatório');
  const sql = await getSql();
  const rows = await sql`SELECT e.*, t.projeto, t.numero_termo, t.parcela, t.periodo_medicao, t.contratante FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.id = ${empresa_id} LIMIT 1`;
  if (!rows.length) throw new Error('Empresa não encontrada');
  const e = rows[0];
  if (e.qb_invoice_id) return { ja_lancado: true, qb_invoice_id: e.qb_invoice_id, qb_invoice_doc: e.qb_invoice_doc };
  if (e.nf_status !== 'encontrada') throw new Error('Confirme a nota fiscal desta empresa antes de lançar no QuickBooks (nota ainda pendente).');
  let token, realm;
  try { const t = await qbTokenFat(); token = t.token; realm = t.realm; } catch (err) { throw new Error('QuickBooks: ' + err.message); }
  const sandbox = process.env.QB_SANDBOX === 'true';
  let cliente = await qbBuscarCliente(e.empresa, token, realm, sandbox);
  let clienteCriado = false;
  if (!cliente) {
    // v2.20: cria em vez de travar. Antes, parava com "cadastre primeiro" — o operador tinha
    // que ir ao QuickBooks, criar à mão e voltar. Agora o sistema cria e segue.
    try {
      cliente = await qbCriarCliente({ nome: e.empresa, cnpj: e.cnpj, contratante: e.contratante }, token, realm, sandbox);
      clienteCriado = !!cliente.criado;
    } catch (err) {
      await sql`UPDATE termos_empresas SET qb_erro = ${'Não consegui criar o cliente "' + e.empresa + '" no QuickBooks: ' + err.message} WHERE id = ${empresa_id}`;
      throw new Error('Cliente "' + e.empresa + '" não existia no QuickBooks e a criação automática falhou: ' + err.message);
    }
  }
  const item = await qbItemPadrao(token, realm, sandbox);
  const valor = e.nf_valor != null ? num(e.nf_valor) : num(e.valor_parcela);
  // v3.246: a fatura sai já descontada do imposto retido na fonte (linha negativa) — total = líquido que o cliente paga
  // v3.684: sem valor informado, sem retenção lida da nota e sem regra do cliente, vale o padrão de 6,15% (ajustável em fat:retencao_cfg.pct_padrao; 0 desliga)
  const cfgRet = await _retCfg(), ret = await _retEmpresa(e, valor, null, cfgRet, cfgRet.pct_padrao != null ? Number(cfgRet.pct_padrao) : RET.PCT_PADRAO);
  const _dS = x => x ? String(x instanceof Date ? x.toISOString() : x).substring(0, 10) : null, emissao = /^\d{4}-\d{2}-\d{2}$/.test(_dS(e.nf_data) || '') ? _dS(e.nf_data) : _hojeBRf(), vencimento = RET.vencimentoDe(emissao, 30);
  if (ret.valor > 0 && !cfgRet.item_id) {
    const msg = 'Retenção de ' + ret.valor.toFixed(2).replace('.', ',') + ' (' + ret.origem + ') não descontada: escolha antes a conta da retenção em Kanban de Faturamento → 🧾 Retenções.';
    await sql`UPDATE termos_empresas SET qb_erro = ${msg} WHERE id = ${empresa_id}`; throw Object.assign(new Error(msg), { status: 400 });
  }
  const liquido = Math.round((valor - ret.valor) * 100) / 100;
  const descricao = `${e.projeto || ''} — ${e.periodo_medicao || ''} — Termo ${e.numero_termo || ''}/${e.parcela || ''} — ${e.empresa}`;
  let invoice;
  // v2.22: antes de criar, verifica se já existe fatura com esse número. Se for do mesmo cliente
  // e mesmo valor, é a MESMA fatura (lançada antes por outro caminho) — vincula em vez de duplicar.
  if (e.nf_numero) {
    try {
      const docN = String(e.nf_numero).substring(0, 21).replace(/'/g, "''");
      const ex = await qbQueryFat(`select * from Invoice where DocNumber = '${docN}' maxresults 5`, token, realm, sandbox);
      const lista = ex?.QueryResponse?.Invoice || [];
      const mesma = lista.find(i => String(i.CustomerRef?.value) === String(cliente.id) && (Math.abs(num(i.TotalAmt) - valor) < 1 || Math.abs(num(i.TotalAmt) - liquido) < 1));
      if (mesma) {
        await sql`UPDATE termos_empresas SET qb_invoice_id = ${mesma.Id}, qb_invoice_doc = ${mesma.DocNumber || null}, qb_erro = NULL, qb_lancado_em = NOW() WHERE id = ${empresa_id}`;
        console.log(`[FAT] Fatura ${mesma.DocNumber} já existia no QuickBooks para ${e.empresa} — vinculada sem duplicar`);
        return { lancado: true, ja_existia: true, qb_invoice_id: mesma.Id, qb_invoice_doc: mesma.DocNumber,
          aviso: `A fatura ${mesma.DocNumber} já existia no QuickBooks para este cliente e valor — vinculei em vez de criar outra.` };
      }
      if (lista.length) { const o = lista[0], msg = `Já existe no QuickBooks a fatura nº ${o.DocNumber} de ${o.CustomerRef?.name || 'outro cliente'} (R$ ${num(o.TotalAmt).toFixed(2).replace('.', ',')}), diferente desta nota (${cliente.nome}, R$ ${valor.toFixed(2).replace('.', ',')}). Como o número da fatura é sempre o da nota, não criei outra: confira o número da nota ou corrija a fatura antiga no QuickBooks.`;
        await sql`UPDATE termos_empresas SET qb_erro = ${msg} WHERE id = ${empresa_id}`; throw Object.assign(new Error(msg), { status: 409, _numero: true }); } // v3.688
    } catch (err) { if (err._numero) throw err; console.warn('[FAT] verificação de fatura existente:', err.message); }
  } else { // v3.688: sem número de nota não há número de fatura
    const msg = 'A nota desta empresa está sem número. A fatura leva sempre o número da nota: preencha o número e lance de novo.';
    await sql`UPDATE termos_empresas SET qb_erro = ${msg} WHERE id = ${empresa_id}`; throw Object.assign(new Error(msg), { status: 400 }); }
  try { invoice = await qbCriarInvoice({ customerId: cliente.id, itemId: item.id, valor, descricao, docNumber: e.nf_numero, txnDate: emissao, dueDate: vencimento, retencao: ret.valor > 0 ? { valor: ret.valor, itemId: cfgRet.item_id, origem: ret.origem } : null }, token, realm, sandbox); }
  catch (err) { await sql`UPDATE termos_empresas SET qb_erro = ${err.message} WHERE id = ${empresa_id}`; throw err; }
  await sql`UPDATE termos_empresas SET qb_invoice_id = ${invoice.Id}, qb_invoice_doc = ${invoice.DocNumber || invoice.Id}, qb_lancado_em = NOW(), qb_erro = NULL WHERE id = ${empresa_id}`;
  console.log(`[Faturamento] Invoice lançada no QB: empresa=${e.empresa} valor=${valor} invoice=${invoice.Id}`);
  return { lancado: true, qb_invoice_id: invoice.Id, qb_invoice_doc: invoice.DocNumber || invoice.Id, cliente: cliente.nome, valor, retencao: ret.valor, retencao_origem: ret.origem, valor_fatura: liquido, emissao, vencimento, cliente_criado: clienteCriado, cliente_nome: cliente.nome };
}

// ═══ v3.246: RETENÇÃO NA FONTE NAS FATURAS DO QUICKBOOKS ═══
// kv 'fat:retencao_cfg'  { item_id, item_nome, conta_id, conta_nome, regras: { 'cnpj:…'|'nome:…': { pct, nome } } }
// kv 'fat:retencao_emp'  { <empresa_id>: { manual?: { valor, em, por }, nf?: { retido, nf, bruto, liquido, em } } }
// kv 'fat:retencao_log'  últimos ajustes feitos em faturas já geradas
async function _kvF(k, v) { const sql = await getSql();
  if (v === undefined) { try { const r = await sql`SELECT value FROM kv_store WHERE key = ${k}`; const x = r[0]?.value; return x == null ? null : (typeof x === 'string' ? JSON.parse(x) : x); } catch (_) { return null; } }
  await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; return v; }
async function _retCfg() { return { regras: {}, ...((await _kvF('fat:retencao_cfg')) || {}) }; }
async function _retNfGravar(empresaId, nf) { const m = (await _kvF('fat:retencao_emp')) || {}; m[empresaId] = { ...(m[empresaId] || {}), nf: { ...nf, em: new Date().toISOString() } }; await _kvF('fat:retencao_emp', m); }
async function _retEmpresa(e, bruto, mapa, cfg, padrao) {
  mapa = mapa || (await _kvF('fat:retencao_emp')) || {}; cfg = cfg || await _retCfg();
  const x = mapa[e.id] || {};
  return RET.retencaoDe({ bruto, manual: x.manual, nf: x.nf, padrao, regra: RET.regraDoCliente(cfg.regras, e.empresa || e.contratante, e.cnpj) });
}
async function _qbPostFat(caminho, body, token, realm, sandbox) {
  const base = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  const r = await fetch(`${base}/v3/company/${realm}${caminho}${caminho.includes('?') ? '&' : '?'}minorversion=65`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error('QuickBooks [' + r.status + ']: ' + (d.Fault?.Error?.[0]?.Detail || d.Fault?.Error?.[0]?.Message || JSON.stringify(d).substring(0, 160))); return d;
}
// configuração: lista as contas do QuickBooks e as regras; salvar cria (ou reaproveita) o item "Retenção de impostos na fonte"
async function retencaoCfg({ salvar = false, conta_id, regras } = {}) {
  const cfg = await _retCfg(); const sandbox = process.env.QB_SANDBOX === 'true';
  let token, realm; try { const t = await qbTokenFat(); token = t.token; realm = t.realm; } catch (e) { return { ...cfg, contas: [], qb_erro: e.message }; }
  const contas = ((await qbQueryFat(`select Id, Name, FullyQualifiedName, AccountType, Classification from Account where Active = true maxresults 1000`, token, realm, sandbox))?.QueryResponse?.Account || [])
    .map(a => ({ id: a.Id, nome: a.FullyQualifiedName || a.Name, tipo: a.AccountType, classificacao: a.Classification })).sort((a, b) => a.nome.localeCompare(b.nome));
  if (salvar) {
    if (regras && typeof regras === 'object') { const R = {}; for (const [k, v] of Object.entries(regras)) { const pct = Number(String(v?.pct ?? '').replace(',', '.')); if (/^(cnpj|nome):.{3,}$/.test(k) && pct > 0 && pct < 30) R[k] = { pct: Math.round(pct * 100) / 100, nome: String(v.nome || '').substring(0, 120) }; } cfg.regras = R; }
    if (conta_id && String(conta_id) !== String(cfg.conta_id || '')) {
      const conta = contas.find(c => String(c.id) === String(conta_id)); if (!conta) throw Object.assign(new Error('Conta não encontrada no QuickBooks'), { status: 400 });
      const nomeQ = RET.NOME_ITEM.replace(/'/g, "\\'");
      let it = ((await qbQueryFat(`select * from Item where Name = '${nomeQ}' maxresults 1`, token, realm, sandbox))?.QueryResponse?.Item || [])[0];
      if (!it) it = (await _qbPostFat('/item', { Name: RET.NOME_ITEM, Type: 'Service', IncomeAccountRef: { value: String(conta.id) }, Description: 'Imposto retido na fonte pelo cliente (IR, CSRF, ISS, INSS) — linha negativa na fatura (Atlantyx OS)' }, token, realm, sandbox)).Item;
      else if (String(it.IncomeAccountRef?.value || '') !== String(conta.id)) it = (await _qbPostFat('/item', { Id: it.Id, SyncToken: it.SyncToken, sparse: true, IncomeAccountRef: { value: String(conta.id) } }, token, realm, sandbox)).Item;
      Object.assign(cfg, { item_id: it.Id, item_nome: it.Name, conta_id: conta.id, conta_nome: conta.nome, configurado_em: new Date().toISOString() });
    }
    await _kvF('fat:retencao_cfg', cfg);
  }
  return { ...cfg, contas, sugerida: cfg.conta_id ? null : RET.contaSugerida(contas) };
}
async function retencaoInformar({ empresa_id, valor } = {}) {
  if (!empresa_id) throw Object.assign(new Error('empresa_id obrigatório'), { status: 400 });
  const m = (await _kvF('fat:retencao_emp')) || {}; const x = m[empresa_id] = m[empresa_id] || {};
  if (valor === null || valor === '' || valor === undefined) delete x.manual; else x.manual = { valor: Math.round(Number(String(valor).replace(',', '.')) * 100) / 100, em: new Date().toISOString() };
  await _kvF('fat:retencao_emp', m); return { ok: true };
}
// faturas já geradas: prévia (sem executar) e ajuste no QuickBooks (com executar + ids escolhidos na tela)
async function retencaoFaturas({ executar = false, itens = [] } = {}) {
  const sql = await getSql(), cfg = await _retCfg(), mapa = (await _kvF('fat:retencao_emp')) || {}, sandbox = process.env.QB_SANDBOX === 'true';
  const { token, realm } = await qbTokenFat();
  const emps = await sql`SELECT e.id, e.empresa, e.cnpj, e.qb_invoice_id, e.nf_valor, e.valor_parcela, t.numero_termo, t.projeto, t.contratante FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE COALESCE(e.qb_invoice_id, '') <> ''`;
  const porInv = new Map(emps.map(e => [String(e.qb_invoice_id), e]));
  const buscar = async ids => { const out = []; for (let i = 0; i < ids.length; i += 40) { const lote = ids.slice(i, i + 40).map(x => `'${String(x).replace(/'/g, '')}'`).join(',');
    out.push(...(((await qbQueryFat(`select * from Invoice where Id in (${lote}) maxresults 100`, token, realm, sandbox))?.QueryResponse?.Invoice) || [])); } return out; };
  if (!executar) {
    const desde = new Date(Date.now() - 540 * 864e5).toISOString().slice(0, 10);
    const ligadas = await buscar([...porInv.keys()]);
    const abertas = ((await qbQueryFat(`select * from Invoice where Balance > '0.009' and TxnDate >= '${desde}' maxresults 1000`, token, realm, sandbox))?.QueryResponse?.Invoice) || [];
    const todas = new Map([...ligadas, ...abertas].map(i => [String(i.Id), i]));
    const lista = [];
    for (const inv of todas.values()) {
      const e = porInv.get(String(inv.Id)); const retE = e ? await _retEmpresa(e, num(inv.TotalAmt), mapa, cfg) : null;
      const pl = RET.planoAjuste(inv, { itemId: cfg.item_id, retEmpresa: retE });
      if (!e && pl.situacao === 'sem_retencao') continue; // fatura avulsa sem sinal de retenção: fora da lista
      lista.push({ ...pl, empresa_id: e?.id || null, termo: e ? (e.numero_termo || '') + (e.projeto ? ' · ' + e.projeto : '') : null });
    }
    const ordem = { ajustar: 0, sem_retencao: 1, bloqueada: 2, ja_ajustada: 3 };
    lista.sort((a, b) => ordem[a.situacao] - ordem[b.situacao] || String(b.data || '').localeCompare(String(a.data || '')));
    const c = s => lista.filter(x => x.situacao === s).length;
    return { configurado: !!cfg.item_id, conta: cfg.conta_nome || null, faturas: lista, resumo: { ajustar: c('ajustar'), sem_retencao: c('sem_retencao'), bloqueada: c('bloqueada'), ja_ajustada: c('ja_ajustada'),
      retencao_total: Math.round(lista.filter(x => x.situacao === 'ajustar').reduce((s, x) => s + x.retencao, 0) * 100) / 100 } };
  }
  if (!cfg.item_id) throw Object.assign(new Error('Escolha antes a conta da retenção (configuração acima).'), { status: 400 });
  const pedidos = (Array.isArray(itens) ? itens : []).slice(0, 100).filter(x => x && x.invoice_id);
  if (!pedidos.length) throw Object.assign(new Error('Marque ao menos uma fatura'), { status: 400 });
  // valor informado na tela vira "retenção informada" da empresa do termo (fica valendo para a próxima vez)
  for (const p of pedidos) { const e = porInv.get(String(p.invoice_id)); if (e && p.valor != null && p.valor !== '') { const x = mapa[e.id] = mapa[e.id] || {}; x.manual = { valor: Math.round(Number(String(p.valor).replace(',', '.')) * 100) / 100, em: new Date().toISOString() }; } }
  await _kvF('fat:retencao_emp', mapa);
  const frescas = await buscar(pedidos.map(p => p.invoice_id)); const res = [];
  for (const p of pedidos) {
    const inv = frescas.find(i => String(i.Id) === String(p.invoice_id)); if (!inv) { res.push({ invoice_id: p.invoice_id, ok: false, erro: 'fatura não encontrada no QuickBooks' }); continue; }
    const e = porInv.get(String(inv.Id));
    let retE = e ? await _retEmpresa(e, num(inv.TotalAmt), mapa, cfg) : null;
    if (!e && p.valor != null && p.valor !== '') retE = RET.retencaoDe({ bruto: num(inv.TotalAmt), manual: { valor: p.valor } });
    const pl = RET.planoAjuste(inv, { itemId: cfg.item_id, retEmpresa: retE }); // nova conferência no servidor, com a fatura de agora
    if (pl.situacao !== 'ajustar') { res.push({ invoice_id: p.invoice_id, doc: pl.doc, ok: false, erro: pl.texto }); continue; }
    const somaLinhas = (inv.Line || []).filter(l => l.DetailType !== 'SubTotalLineDetail').reduce((t, l) => t + num(l.Amount), 0);
    if (Math.abs(somaLinhas - num(inv.TotalAmt)) > 0.05) { res.push({ invoice_id: inv.Id, doc: pl.doc, ok: false, erro: 'as linhas da fatura não somam o total (há imposto/desconto) — ajuste no QuickBooks' }); continue; }
    try {
      const d = await _qbPostFat('/invoice', { Id: inv.Id, SyncToken: inv.SyncToken, sparse: true, Line: RET.linhasComRetencao(inv, cfg.item_id, pl.retencao) }, token, realm, sandbox);
      res.push({ invoice_id: inv.Id, doc: pl.doc, cliente: pl.cliente, ok: true, retencao: pl.retencao, total_antes: pl.total, total_depois: num(d.Invoice?.TotalAmt), saldo_depois: num(d.Invoice?.Balance) });
    } catch (err) { res.push({ invoice_id: inv.Id, doc: pl.doc, ok: false, erro: err.message }); }
  }
  try { const log = (await _kvF('fat:retencao_log')) || []; log.unshift({ em: new Date().toISOString(), ajustadas: res.filter(r => r.ok).map(r => ({ doc: r.doc, retencao: r.retencao, antes: r.total_antes, depois: r.total_depois })), erros: res.filter(r => !r.ok).length }); await _kvF('fat:retencao_log', log.slice(0, 100)); } catch (_) {}
  try { await sql`DELETE FROM kv_store WHERE key LIKE 'cache:fin:%'`; } catch (_) {}
  return { resultados: res, ajustadas: res.filter(r => r.ok).length, erros: res.filter(r => !r.ok).length };
}

async function termoLancarTodasQb({ termo_id } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  const { empresas } = await termoGet({ id: termo_id });
  const resultados = [];
  for (const e of empresas) {
    if (e.qb_invoice_id) { resultados.push({ empresa: e.empresa, ja_lancado: true }); continue; }
    if (e.nf_status !== 'encontrada') { resultados.push({ empresa: e.empresa, pulado: 'nota não encontrada' }); continue; }
    try { const r = await termoEmpresaLancarQb({ empresa_id: e.id }); resultados.push({ empresa: e.empresa, ...r }); }
    catch (err) { resultados.push({ empresa: e.empresa, erro: err.message }); }
  }
  return { resultados, lancadas: resultados.filter(r => r.lancado).length, erros: resultados.filter(r => r.erro).length };
}

async function termoQbDiagnostico() {
  try { const t = await qbTokenFat(); return { ok: true, realm: t.realm }; } catch (e) { return { ok: false, erro: e.message }; }
}

// ═══════════════════════════════════════════════════════════════════════════
async function handler(req, res) {
  // v2.13: rota de manutenção acessível pelo navegador, para executar e VER o resultado.
  // Criada porque o botão da tela "não funcionou" e não havia como saber o que aconteceu.
  //   /api/faturamento?manutencao=ver         → contagem por status (sem alterar nada)
  //   /api/faturamento?manutencao=mover_pagos → move TODOS os concluídos para pago
  if (req.method === 'GET' && req.query?.manutencao) {
    try {
      const sql = await getSql();
      const antes = await sql`SELECT status, COUNT(*)::int AS n FROM termos_faturamento GROUP BY status ORDER BY status`;
      const out = { operacao: req.query.manutencao, antes: Object.fromEntries(antes.map(r => [r.status, r.n])) };
      if (req.query.manutencao === 'mover_pagos') {
        // garante a coluna pago_em
        try { await sql`ALTER TABLE termos_faturamento ADD COLUMN IF NOT EXISTS pago_em TIMESTAMPTZ` } catch (_) {}
        try { await sql`ALTER TABLE termos_faturamento ADD COLUMN IF NOT EXISTS concluido_motivo TEXT` } catch (_) {}
        const movidos = await sql`UPDATE termos_faturamento
          SET status = 'pago', pago_em = COALESCE(pago_em, atualizado_em, NOW()),
              concluido_motivo = 'migrado para Pago (manutenção v2.13)', atualizado_em = NOW()
          WHERE status = 'concluido'
          RETURNING id, numero_termo, projeto, contratante, valor_total_termo`;
        out.movidos = movidos.length;
        out.termos = movidos.map(t => ({ numero: t.numero_termo, projeto: t.projeto, cliente: t.contratante, valor: num(t.valor_total_termo) }));
        const depois = await sql`SELECT status, COUNT(*)::int AS n FROM termos_faturamento GROUP BY status ORDER BY status`;
        out.depois = Object.fromEntries(depois.map(r => [r.status, r.n]));
        out.mensagem = movidos.length
          ? `${movidos.length} termo(s) movido(s) de "concluido" para "pago". Recarregue o Kanban (Ctrl+Shift+R).`
          : 'Nenhum termo com status "concluido" — nada a mover. Veja a contagem em "antes".';
      } else {
        out.mensagem = 'Contagem atual por status. Para mover, use ?manutencao=mover_pagos';
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.status(200).send(JSON.stringify(out, null, 2));
    } catch (e) {
      return res.status(500).json({ erro: e.message, dica: 'Se disser que a coluna não existe, a migração v1.94 ainda não rodou — abra o Kanban uma vez e tente de novo.' });
    }
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'método' });

  let body = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); } catch (e) { return res.status(400).json({ success: false, error: 'JSON inválido' }); }
  const { action, payload = {} } = body;

  const acoes = {
    busca_global:      () => buscaGlobal(payload), // v3.198
    faturas_orfas:     () => faturasOrfasAnalisar(), // v3.198
    faturas_orfas_limpar: () => faturasOrfasLimpar(payload),
    faturas_orfas_ligar: () => faturasOrfasLigar(payload),
    fatura_ligar_manual: () => faturaLigarManual(payload),
    cpfl_confirmar:    () => cpflConfirmar(payload),
    status_pendencias: () => statusPendencias(payload),
    termo_importar:          () => termoImportar(payload),
    termo_proximo_numero:    () => termoProximoNumero(), // v3.419
    termo_list:               () => termoList(payload),
    termo_diagnostico:        () => termoDiagnostico(),
    nfse_importar:            () => nfseImportar(payload),
    nfse_consultar_api:       () => nfseConsultarApi(payload),
    termo_reabrir:            () => termoReabrir(payload),
    termo_migrar_pagos:       () => termoMigrarPagos(payload),
    termo_get:                 () => termoGet(payload),
    termo_repetir:             () => termoRepetir(payload),
    termo_mover:               () => termoMover(payload),
    termo_editar:              () => termoEditar(payload),
    termo_ultimo_rateio:       () => termoUltimoRateio(payload),
    termo_aprovar:             () => termoAprovar(payload),
    termo_excluir:             () => termoExcluir(payload),
    termo_empresa_marcar_nf:   () => termoEmpresaMarcarNf(payload),
    termo_nf_upload:           () => termoNfUpload(payload),
    termo_nf_excluir:          () => termoNfExcluir(payload),
    termo_nf_email_preparar:   () => termoNfEmailPreparar(payload), // v3.15
    termo_nf_email_enviar:     () => termoNfEmailEnviar(payload),   // v3.15
    termo_nf_email_historico:  () => termoNfEmailHistorico(payload), // v3.15
    termo_recomputar_notas:    () => termoRecomputarNotas(payload),
    termo_rastrear_notas:      () => termoRastrearNotas(payload),
    termo_mover_notas:         () => termoMoverNotas(payload),
    termo_empresa_marcar_pago: () => termoEmpresaMarcarPago(payload),
    termo_empresa_desmarcar_pago: () => termoEmpresaDesmarcarPago(payload),
    termo_empresa_datas:       () => termoEmpresaDatas(payload),
    termo_verificar_email:     () => termoVerificarEmail(payload),
    termo_verificar_pagamento: () => termoVerificarPagamento(payload),
    termo_empresa_lancar_qb:   () => termoEmpresaLancarQb(payload),
    retencao_cfg:              () => retencaoCfg(payload),      // v3.246
    retencao_informar:         () => retencaoInformar(payload), // v3.246
    retencao_faturas:          () => retencaoFaturas(payload),  // v3.246
    termo_lancar_todas_qb:     () => termoLancarTodasQb(payload),
    termo_qb_diagnostico:      () => termoQbDiagnostico(),
    status:                    () => ({ ok: true, modulo: 'faturamento', colunas: STATUS }),
  };

  if (!acoes[action]) return res.status(400).json({ success: false, error: 'Ação inválida. Disponíveis: ' + Object.keys(acoes).join(', ') });
  try {
    const resultado = await acoes[action]();
    // v3.231: gravações do faturamento (fatura/nota/pagamento/termo) também invalidam o cache das telas financeiras
    if (!/listar|list|buscar|busca|get|ler|status|analisar|previa|diagnost|relatorio|exportar|pdf|docx/i.test(action) || /limpar|ligar|excluir|lancar|criar|salvar/i.test(action)) { try { const sq = await getSql(); await sq`DELETE FROM kv_store WHERE key LIKE 'cache:fin:%'`; } catch (_) {} }
    return res.status(200).json({ success: true, action, ...resultado });
  } catch (error) {
    console.error('[ERRO faturamento]', action, error.message);
    return res.status(500).json({ success: false, error: error.message, dica: error.dica || null, duplicado_de: error.duplicado_de || null });
  }
}

// v3.28: guarda do QA em execução real (só age em requisições com x-qa-real: 1)
export default comGuarda(handler, 'faturamento');
