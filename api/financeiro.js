import { comGuarda } from '../lib/qa-guard.js';
import { montarCaixa, montarOrcamento } from '../lib/graficos-fin.js'; // v3.570: gráficos de linhas (caixa meta × real, orçamento × real)
import { casarReceitas, casarDespesas, compararReceitasSistema, compararDespesasSistema, resumoComparacao, identificarRetencao } from '../lib/conciliacao-mes.js'; // v3.242
import { veredito as dupVeredito, chaveGrupo as dupChave, ROTULO as DUP_ROT } from '../lib/duplicidade-qb.js'; // v3.252
import { analisar as impAnalisar, proximoVencimento as impProxVenc, jaCadastrada as impJaCad, casarCadastradas as impCasarCad, classificar as impClassificar } from '../lib/impostos-recorrentes.js'; // v3.266
import { apurar as chApurar, norm as chNorm, pessoaDia as chPessoaDia } from '../lib/custo-hora.js';
import * as MC from '../lib/margem-caixa.js'; // v3.517 // v3.455
import * as PAGC from '../lib/pag-colab.js'; // v3.455: folha de colaboradores (Maestro)
import { termoPendencias, etapaPrazo, previsaoPagamento } from '../lib/termo-regras.js'; // v3.129 · v3.196 prazo por etapa

// v2.88: compatibilidade com o driver @neondatabase/serverless 0.10.x — nele NÃO existe sql.query();
// SQL montado em texto é executado chamando sql(texto, params). Nas versões ≥1.0 é sql.query(texto, params).
// Antes, toda chamada sql.query() falhava em silêncio: colunas novas nunca eram criadas.
const _q = (db, texto, params) => (typeof db.query === 'function' ? db.query(texto, params) : db(texto, params));

// v2.81: servidor SMTP configurável — Gmail, HostGator (cPanel) ou outro.
//   EMAIL_SMTP_HOST  (padrão: smtp.gmail.com se o usuário for @gmail; senão mail.<domínio do e-mail>)
//   EMAIL_SMTP_PORT  (padrão 465 = SSL; 587 = STARTTLS)
//   EMAIL_SMTP_TLS_RELAXADO=1  → aceita certificado que não bate com o host (comum em hospedagem compartilhada)
function _smtpConfig(user, pass) {
  const dom = String(user || '').split('@')[1] || '';
  const host = process.env.EMAIL_SMTP_HOST || (/gmail\.com$/i.test(dom) ? 'smtp.gmail.com' : (dom ? 'mail.' + dom : 'smtp.gmail.com'));
  const port = parseInt(process.env.EMAIL_SMTP_PORT || '465', 10);
  return { host, port, secure: port === 465, auth: { user, pass }, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 30000,
    ...(process.env.EMAIL_SMTP_TLS_RELAXADO === '1' ? { tls: { rejectUnauthorized: false } } : {}) };
}
// api/financeiro.js
// ═══════════════════════════════════════════════════════════════════════════
// Módulo Financeiro S3 — endpoint central
//
// Cobre:
//   1. Extensão QuickBooks (lançamentos linha-a-linha, Contas a Pagar,
//      Budget, saldo de contas bancárias)
//   2. CRUD de lançamentos simulados (persistidos em Neon)
//   3. CRUD de lançamentos ocultos (QB transactions a ignorar no painel)
//   4. CRUD de despesas programadas + geração de ocorrências
//   5. Saldos iniciais por data (snapshot)
//   6. Motor de fluxo de caixa futuro (mês a mês, determinístico)
//   7. KPIs de saúde calculados sem IA (EBITDA, margem, runway, burn...)
//   8. Extrato com saldo acumulado (QB + simulados − ocultos)
//
// Padrão: POST /api/financeiro com { action, params }
// ═══════════════════════════════════════════════════════════════════════════

async function handler(req, res) {
  // v1.91: cron diário do alerta de termos obrigatórios. A função decide se hoje é dia de
  // enviar (até o dia 10) e se há algo faltando — o cron só precisa chamar todo dia.
  // v1.94: cron diário das pendências do faturamento
  if (req.query?.cron === 'pendencias_faturamento') {
    try {
      const r = await alertaPendenciasFaturamento({});
      console.log('[cron pendências]', r.resumo || r.erro, '| enviado:', r.enviado);
      if (r?.erro || r?.erro_envio) return res.status(500).json({ success: false, cron: 'pendencias_faturamento', ...r }); // v3.237: falha aparece no log do cron (antes saía 200)
      return res.status(200).json({ success: true, cron: 'pendencias_faturamento', ...r });
    } catch (e) {
      console.error('[cron pendências] erro:', e.message);
      return res.status(500).json({ success: false, error: e.message });
    }
  }
  // v2.35: diagnóstico de schema — lista as colunas que o sistema precisa e que NÃO existem no banco.
  // Existe porque o usuário do Neon não tem permissão de ALTER TABLE: as migrações do código falham
  // em silêncio (CNAB, cpfl_*, conciliado_em...). Esta rota gera o script para rodar no console.
  //   /api/financeiro?manutencao=schema
  if (req.method === 'GET' && req.query?.manutencao === 'schema') {
    try {
      const sql = await getSql();
      const ESPERADO = {
        termos_empresas: { conciliado_em:'TIMESTAMPTZ', conciliado_extrato_id:'TEXT', conciliado_extrato_data:'TEXT', conciliado_obs:'TEXT', pagamento_obs:'TEXT', pagamento_status:'TEXT', pagamento_origem:'TEXT', qb_invoice_id:'TEXT', qb_invoice_doc:'TEXT', qb_lancado_em:'TIMESTAMPTZ', qb_erro:'TEXT' },
        termos_faturamento: { conciliado:'BOOLEAN DEFAULT false', conciliado_em:'TIMESTAMPTZ', cpfl_confirmado:'BOOLEAN DEFAULT false', cpfl_confirmado_em:'TIMESTAMPTZ', cpfl_confirmado_por:'TEXT', cpfl_observacao:'TEXT', cpfl_previsao_pagamento:'DATE', entrou_em_envio_nf:'TIMESTAMPTZ', concluido_em:'TIMESTAMPTZ', concluido_motivo:'TEXT', pago_em:'TIMESTAMPTZ' },
        despesas_programadas: { forn_cnpj_cpf:'TEXT', forn_banco:'TEXT', forn_agencia:'TEXT', forn_conta:'TEXT', forn_conta_dac:'TEXT', forn_tipo_conta:'TEXT', forn_codigo_barras:'TEXT', forma_pagamento:'TEXT' },
        leads: { origem:'TEXT', campanha:'TEXT', utm:'JSONB', email:'TEXT', telefone:'TEXT', hubspot_contact:'TEXT', hubspot_deal:'TEXT', etapas:'JSONB', status:"TEXT DEFAULT 'novo'", reuniao_marcada_em:'TIMESTAMPTZ' },
        campanhas: { ativa:'BOOLEAN DEFAULT false', data_inicio:'DATE', data_fim:'DATE' },
      };
      const faltando = [], script = [];
      let permissaoAlter = null;
      for (const [tab, cols] of Object.entries(ESPERADO)) {
        const ex = await sql`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name = ${tab}`;
        const tem = new Set(ex.map(r => r.column_name));
        if (!ex.length) { faltando.push({ tabela: tab, coluna: '(tabela inteira)' }); continue; }
        for (const [c, tipo] of Object.entries(cols)) if (!tem.has(c)) { faltando.push({ tabela: tab, coluna: c, tipo }); script.push(`ALTER TABLE ${tab} ADD COLUMN IF NOT EXISTS ${c} ${tipo};`); }
      }
      // testa se o usuário consegue fazer ALTER (numa tabela descartável)
      try { await sql`CREATE TABLE IF NOT EXISTS _atx_teste_ddl (id INT)`; await sql`ALTER TABLE _atx_teste_ddl ADD COLUMN IF NOT EXISTS x INT`; await sql`DROP TABLE _atx_teste_ddl`; permissaoAlter = true; }
      catch (e) { permissaoAlter = false; }
      const out = { colunas_faltando: faltando.length, faltando, usuario_tem_permissao_alter: permissaoAlter,
        diagnostico: permissaoAlter === false ? 'O usuário do banco NÃO consegue criar colunas — por isso as migrações do código falham em silêncio. Rode o script abaixo no console SQL do Neon com um usuário owner.'
          : faltando.length ? 'O usuário consegue fazer ALTER, mas há colunas faltando — o código que as cria ainda não rodou. Rode o script abaixo ou abra as telas correspondentes.' : 'Schema completo.',
        script: script.join('\n') };
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.status(200).send(JSON.stringify(out, null, 2));
    } catch (e) { return res.status(500).json({ erro: e.message }); }
  }
  // v2.26: conciliação automática nota × extrato, 3x ao dia (cron) — concilia o mês corrente e o anterior
  if (req.query?.cron === 'conciliar_notas') {
    try {
      const hoje = new Date();
      const atual = await conciliacaoNotasExtrato({ mes: hoje.getMonth() + 1, ano: hoje.getFullYear(), aplicar: true });
      const antM = hoje.getMonth() === 0 ? 12 : hoje.getMonth(), antA = hoje.getMonth() === 0 ? hoje.getFullYear() - 1 : hoje.getFullYear();
      const anterior = await conciliacaoNotasExtrato({ mes: antM, ano: antA, aplicar: true });
      const r = { mes_atual: atual.resumo, mes_anterior: anterior.resumo,
        termos_fechados: [...new Set([...(atual.termos_conciliados || []), ...(anterior.termos_conciliados || [])])].length };
      console.log('[cron conciliar_notas]', JSON.stringify(r));
      return res.status(200).json({ success: true, cron: 'conciliar_notas', ...r });
    } catch (e) { console.error('[cron conciliar_notas]', e.message); return res.status(500).json({ success: false, error: e.message }); }
  }
  // v3.245: marcos aprovados pelo GP no Maestro → Kanban de Marcos em "Elaborando Termo" (a cada 10 min)
  if (req.query?.cron === 'maestro_aprovados') {
    try {
      const { maestroAprovadosSinc } = await import('./pmo.js');
      const r = await maestroAprovadosSinc({ executar: true, origem: 'cron' });
      console.log('[cron maestro_aprovados]', JSON.stringify(r.resumo || { desligado: r.desligado, erro: r.erro }));
      return res.status(r.erro ? 500 : 200).json({ success: !r.erro, cron: 'maestro_aprovados', ...(r.resumo || {}), desligado: r.desligado || false, erro: r.erro || null });
    } catch (e) { console.error('[cron maestro_aprovados]', e.message); return res.status(500).json({ success: false, error: e.message }); }
  }
  if (req.query?.cron === 'termos_obrigatorios') {
    try {
      const r = await alertaTermosDoMes({});
      console.log('[cron termos]', r.resumo, '| enviado:', r.enviado, r.motivo || '');
      if (r?.erro || r?.erro_envio) return res.status(500).json({ success: false, cron: 'termos_obrigatorios', ...r }); // v3.237: falha aparece no log do cron (antes saía 200)
      return res.status(200).json({ success: true, cron: 'termos_obrigatorios', ...r });
    } catch (e) {
      console.error('[cron termos] erro:', e.message);
      return res.status(500).json({ success: false, error: e.message });
    }
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // ── Endpoint de CRON (chamado por Vercel Cron diariamente) ──────────
  // GET /api/financeiro?action=marcos_processar_alertas
  // com header Authorization: Bearer ${CRON_SECRET}
  if (req.method === 'GET') {
    const action = req.query?.action;
    // v1.12: OAuth do QuickBooks — callback do Intuit
    if (req.query?.qb_callback) return qbCallback(req, res);
    if (action === 'qb_auth_url') { try { return res.status(200).json({ success: true, ...qbAuthUrl(req) }); } catch (e) { return res.status(400).json({ success: false, error: e.message }); } }
    // v1.24: cron diário do relatório de pagamentos
    if (action === 'relatorio_pagamentos') {
      const authR = req.headers?.authorization || '';
      if (process.env.CRON_SECRET && authR !== `Bearer ${process.env.CRON_SECRET}`) return res.status(401).json({ error: 'CRON_SECRET inválido' });
      // v3.225: o alerta de contas a pagar por WhatsApp sai mesmo se o e-mail falhar (só se estiver ativado na Agenda)
      // em paralelo com o e-mail — a função tem 60 s e os dois consultam o QuickBooks
      const waP = alertaPagarWaEnviar({ origem: 'cron' }).catch(e => { console.warn('[CRON alerta_pagar_wa]', e.message); return { erro: e.message }; });
      // v3.237: uma vez por dia — entrega duplicada do cron (a Vercel avisa que pode acontecer) não manda o e-mail de novo
      let r = null, erroEmail = null; const hojeR = _hojeBR(); let jaFoi = false;
      try { jaFoi = (await _kvFin('fin:relatorio_ultimo_envio'))?.dia === hojeR; } catch (_) {}
      if (jaFoi && !req.query?.forcar) r = { pulado: 'relatório de hoje já enviado' };
      else { try { r = await relatorioPagamentosEnviar({}); try { await _kvFinSet('fin:relatorio_ultimo_envio', { dia: hojeR, em: new Date().toISOString() }); } catch (_) {} } catch (e) { erroEmail = e.message; console.error('[CRON relatorio_pagamentos]', e.message); } }
      const wa = await waP;
      if (erroEmail) return res.status(500).json({ success: false, error: erroEmail, alerta_whatsapp: wa });
      return res.status(200).json({ success: true, ...r, alerta_whatsapp: wa });
    }
    if (action !== 'marcos_processar_alertas') {
      return res.status(400).json({ error: 'GET só aceito para marcos_processar_alertas e relatorio_pagamentos' });
    }
    const auth = req.headers?.authorization || '';
    if (process.env.CRON_SECRET && auth !== `Bearer ${process.env.CRON_SECRET}`) {
      return res.status(401).json({ error: 'CRON_SECRET inválido' });
    }
    try {
      const r = await marcosProcessarAlertas();
      return res.status(200).json({ success: true, ...r });
    } catch (e) {
      console.error('[CRON marcos]', e.message);
      return res.status(500).json({ success: false, error: e.message });
    }
  }

  if (req.method !== 'POST') return res.status(405).end();

  try {
    const { action, params = {} } = req.body || {};
    // v3.231: conta_id vai para consultas e URLs do QuickBooks — só número (antes entrava sem filtro)
    if (params && params.conta_id != null && params.conta_id !== '' && !/^\d+$/.test(String(params.conta_id))) return res.status(400).json({ success: false, error: 'conta_id inválido' });
    if (!action) return res.status(400).json({ error: 'action obrigatório' });

    const acoes = {
      // ── QuickBooks estendido ─────────────────────────────────────────────
      qb_lancamentos:        () => qbLancamentos(params),
      qb_contas_pagar:       () => qbContasPagar(params),
      qb_orcamento:          () => qbOrcamento(params),
      qb_saldo_contas:       () => qbSaldoContas(params),
      qb_status:             () => qbStatus(params),
      relatorio_pagamentos:  () => relatorioPagamentosEnviar(params),
      alerta_pagar_wa_config:        () => alertaPagarWaConfig(params),   // v3.225
      alerta_pagar_wa_config_salvar: () => alertaPagarWaConfigSalvar(params),
      alerta_pagar_wa_enviar:        () => alertaPagarWaEnviar(params),
      alerta_termos_gps:     () => alertaTermosGpsEnviar(params), // v3.129
      higienizacao_dados:    () => higienizacaoDados(params),     // v3.141
      email_diagnostico:     () => emailDiagnostico(params),
      versao:                () => ({ versao_api: VERSAO_API }),
      fluxo_detalhado:       () => fluxoDetalhado(params),
      vencidos_painel:       () => vencidosPainel(params), // v3.219
      pendencias_fin:        () => pendenciasFin(params), // v3.244
      // v3.110: Orçamento em DRE de 12 meses móveis (orçado × realizado/projetado) + propostas do CRM
      orcamento_dre:         () => orcamentoDre(params),
      grafico_caixa_meta:    () => graficoCaixaMeta(params),      // v3.570: fluxo de caixa meta × real (mês, acumulado, saldo)
      grafico_orcamento_real: () => graficoOrcamentoReal(params), // v3.570: orçamento × real (receitas, gastos, resultado)
      crm_etapas:            () => crmEtapas(),
      // v3.211: Agenda de Receitas (marcos + sustentações + avulsas, sem lançar no QuickBooks)
      receitas_agenda:            () => receitasAgenda(params),
      arr_sistema:                () => arrSistema(),               // v3.633
      qb_rec_receitas_cfg:        () => qbRecReceitasCfg(params),   // v3.426
      rp_regras_salvar:           () => rpRegrasSalvar(params),     // v3.427
      receitas_diagnostico:       () => receitasDiagnostico(params), // v3.444
      inv_prev_receb:             () => invPrevReceb(params),       // v3.428
      qb_fatura_datas:            () => qbFaturaDatas(params),      // v3.429
      marco_ligar_termo:          () => marcoLigarTermo(params),    // v3.432
      marco_desligar_termo:       () => marcoDesligarTermo(params), // v3.436
      receita_manual_salvar:      () => receitaManualSalvar(params),
      receita_manual_excluir:     () => receitaManualExcluir(params),
      receita_sustentacao_ajustar:() => receitaSustentacaoAjustar(params),
      receita_ocorrencia_ajustar: () => receitaOcorrenciaAjustar(params),
      // v3.206: funil de vendas do dashboard (realizado × meta por etapa), clientes da faixa e metas por etapa
      funil_vendas:          () => funilVendas(params),
      funil_contatos:        () => funilContatos(params),
      funil_metas_ler:       () => funilMetasLer(),
      funil_metas_salvar:    () => funilMetasSalvar(params),
      // v3.105: incluir / excluir lançamento futuro direto da tela do fluxo — grava no QuickBooks
      fluxo_lancamento_excluir: () => fluxoLancamentoExcluir(params),
      fluxo_lancamento_incluir: () => fluxoLancamentoIncluir(params),
      qb_diagnostico:        () => qbDiagnostico(),
      qb_contas_diagnostico: () => qbContasDiagnostico(),
      qb_contas_filtro:      () => qbContasParaFiltro(),
      qb_excluir_lancamento: () => qbExcluirLancamento(params),
      ofx_categorias:        () => ofxCategorias(), ofx_incluir: () => ofxIncluir(params), qb_trocar_data: () => qbTrocarData(params), // v3.261 // v3.256: comparar o extrato OFX — incluir o que só está no banco
      qb_razao_conta:        () => qbRazaoConta(params),
      executar_tarefa:       () => executarTarefaFin(params),
      config_get:            () => configAppGet(params),
      config_salvar:         () => configAppSalvar(params),
      listar_tarefas:        () => ({ tarefas: Object.entries(TAREFAS_FIN).map(([k,v]) => ({ id:k, descricao:v.descricao, params:v.params })) }),
      qb_rastrear_duplicados: () => qbRastrearDuplicados(params),
      qb_varrer_duplicados:  () => qbVarrerDuplicados(params),
      qb_conferir_banco:     () => qbConferirComBanco(params),
      qb_saldo_por_conta:    () => qbSaldoPorContaNaData(params),
      gerente_financeiro:    () => gerenteFinanceiro(params),
      dashboard_financeiro:  () => dashboardFinanceiro(params),
      indicador_social:      () => indicadorSocial(params), // v3.93
      social_pct_salvar:     async () => { const v = Number(params.pct); if (isNaN(v) || v < 0 || v > 50) throw new Error('Percentual inválido (0 a 50)'); return configAppSalvar({ chave: 'social_pct', valor: v }); },
      qb_auth_url:           () => qbAuthUrl(req),
      qb_desconectar:        async () => { const sql = await getSql(); await sql`DELETE FROM kv_store WHERE key = 'qb:tokens'`; _qbTokCache = null; return { desconectado: true }; },

      // ── Painel consolidado (frontend chama este) ─────────────────────────
      painel_resumo:         () => painelResumo(params),
      extrato_consolidado:   () => extratoConsolidado(params),

      // ── Lançamentos simulados ────────────────────────────────────────────
      sim_save:              () => simSave(params),
      sim_list:              () => simList(params),
      sim_delete:            () => simDelete(params),

      // ── Lançamentos ocultos (QB → painel ignora) ─────────────────────────
      ocultar_qb:            () => ocultarQB(params),
      desocultar_qb:         () => desocultarQB(params),
      list_ocultos:          () => listOcultos(),

      // ── Despesas programadas ─────────────────────────────────────────────
      desp_save:             () => despSave(params),
      desp_list:             () => despList(params),
      desp_delete:           () => despDelete(params),
      desp_oco_editar:       () => despOcoEditar(params),   // v3.248
      dup_ignorar:           () => dupIgnorar(params),      // v3.248
      dup_qb_marcar:         () => dupQbMarcar(params),     // v3.252
      desp_oco_excluir:      () => despOcoExcluir(params),  // v3.248
      desp_oco_desfazer:     () => despOcoDesfazer(params), // v3.248
      desp_ocorrencias:      () => despOcorrencias(params),
      desp_marcar_paga:      () => despMarcarPaga(params),
      desp_atraso_diag:      () => despAtrasoDiag(params), // v3.448
      desp_lancar_qb:        () => despLancarQb(params),
      desp_mes_qb_previa:    () => despMesQbPrevia(params), desp_mes_qb_lancar: () => despMesQbLancar(params), // v3.271
      qb_fornecedores_list:  () => qbFornecedoresList(),
      desp_gerar_ocorrencias: () => despGerarOcorrencias(params),
      desp_replicar_mes:     () => despReplicarMes(params), // v3.162

      // ── Saldo inicial (snapshots) ────────────────────────────────────────
      saldo_inicial_save:    () => saldoInicialSave(params),
      saldo_inicial_get:     () => saldoInicialGet(params),

      // ── Motor de fluxo futuro mês a mês ──────────────────────────────────
      fluxo_futuro:          () => fluxoFuturo(params),
      fluxo_analise:         () => fluxoAnalise(params), // v3.412
      projetado_fontes:      () => projetadoFontes(params),   // dem_mv0x0jbvp5sp: colunas Recorrente / Propostas (pond.) da tela Projetado
      // v3.04: DRE mensal real (QuickBooks) — base do Business Plan dinâmico da Atlantyx
      dre_mensal:            () => dreMensal(params),
      dre_arvore:            () => dreArvore(params),        // v3.122: DRE completa com drill-down
      caixa_detalhe:         () => caixaDetalhe(params),
      fin_v2:                () => finV2(params),            // v3.127: Dashboard Financeiro v2 (especificação · 6 telas)
      fin_v2_cfg_salvar:     () => finV2CfgSalvar(params),     // v3.125: cartões A receber / A pagar / Fôlego linha a linha
      dre_conta_lancamentos: () => dreContaLancamentos(params),

      // ── KPIs determinísticos de saúde ────────────────────────────────────
      kpis_saude:            () => kpisSaude(params),
      auditoria_indicadores: () => auditoriaIndicadores(params), // v3.303: confere cada indicador contra a origem
      pagamentos_soltos:     () => pagamentosSoltos(params),     // v3.308: pagamentos de conta sem conta a pagar ligada
      pagamento_solto_vincular: () => pagamentoSoltoVincular(params), // v3.308: liga (só com clique do usuário, reconferido aqui)
      resultado_kpis:        () => resultadoKpis(params), // v3.112: faturamento, lucro, margens e EBITDA (período + ano)
      clientes_ano:          () => clientesAno(params), // v3.487: clientes ativos/novos no ano (QuickBooks) para a TV
      metas_empresa_status:  () => metasEmpresaStatus(params), // v3.113: metas do ano (faturamento e % de lucro), falta, semáforo e CRM
      metas_empresa_salvar:  () => metasEmpresaSalvar(params),
      metas_empresa_ler:     () => metasEmpresaLer(params),
      metas_padrao_salvar:   () => metasPadraoSalvar(params), // v3.131: cadastro completo (Planejamento → Metas da Empresa)

      // ── Conciliação bancária ─────────────────────────────────────────────
      conc_sugestoes:        () => conciliacaoSugestoes(params),
      conc_recebiveis:       () => conciliacaoRecebiveis(params),
      conc_notas_extrato:    () => conciliacaoNotasExtrato(params),
      conc_termo:            () => conciliarTermo(params),
      conc_faturas_vencidas: () => faturasVencidasSemConciliar(params),
      conc_ofx:              () => conciliarOfx(params),
      conc_razao:            () => conferirComRazao(params),
      qb_cliente_criar:      () => qbClienteCriar(params),
      desp_nao_cadastradas:  () => despesasNaoCadastradas(params),
      impostos_recorrentes:  () => impostosRecorrentes(params), despesas_repetidas: () => despesasRepetidasSugerir(params), // v3.452
      impostos_cadastrar: () => impostosCadastrar(params), // v3.266
      margem_caixa: () => margemCaixa(params), margem_caixa_ia: () => margemCaixaIA(params), margem_caixa_simular: () => ({ resultados: (Array.isArray(params.cenarios) ? params.cenarios : []).slice(0, 12).map(c => ({ nome: String(c.nome || c.tipo), ...MC.simular(c, Number(params.saldo_inicial) || 0, 12) })) }), esteira_cfg: () => esteiraCfg(params),
      custo_projetos: () => custoProjetos(params), custo_projetos_cfg: () => custoProjetosCfg(params), // v3.455
      desp_criar_replicar:   () => despesaCriarReplicar(params),
      desp_ajustar_replicar: () => despesaAjustarReplicar(params),
      conc_excluir_invoice:  () => qbExcluirInvoice(params),
      conc_despesas_dup:     () => despesasDuplicadas(params),
      conc_excluir_bill:     () => qbExcluirBill(params),
      termos_verificar:      () => verificarTermosDoMes(params),
      termos_alertar:        () => alertaTermosDoMes(params),
      pendencias_alertar:    () => alertaPendenciasFaturamento(params),
      conc_aprovar:          () => conciliacaoAprovar(params),
      conc_rejeitar:         () => conciliacaoRejeitar(params),
      conc_status:           () => conciliacaoStatus(params),
      // v3.242: conciliação do mês em 2 etapas
      conc2_etapa1:          () => conc2Etapa1(params),
      conc2_etapa2:          () => conc2Etapa2(params),
      conc2_confirmar:       () => conc2Confirmar(params),
      conc2_aplicar_sistema: () => conc2AplicarSistema(params),

      // ── Orçamento (QB + interno) ─────────────────────────────────────────
      orcamento_consolidado: () => orcamentoConsolidado(params),

      // ── Extrato por dia / mês (agregações) ───────────────────────────────
      extrato_diario:        () => extratoDiario(params),
      extrato_mensal:        () => extratoMensal(params),

      // ── Projetos financeiros e Marcos (kanban) ───────────────────────────
      projeto_save:          () => projetoSave(params),
      projeto_list:          () => projetoList(params),
      projeto_get:           () => projetoGet(params),
      projeto_delete:        () => projetoDelete(params),
      marco_save:            () => marcoSave(params),
      marco_copiar:          () => marcoCopiar(params), // v3.213
      marco_list:            () => marcoList(params),
      marco_get:             () => marcoGet(params),
      marco_delete:          () => marcoDelete(params),
      marco_mover_status:    () => marcoMoverStatus(params),
      marcos_vincular_termo: () => marcosVincularTermo(params), // v3.245
      marco_upload_termo:    () => marcoUploadTermo(params),
      marco_enviar_termo:    () => marcoEnviarTermo(params),
      marco_log:             () => marcoLog(params),
      marcos_kanban:         () => marcosKanban(params),
      marcos_importar:       () => marcosImportarPlanilha(params),
      contrato_save:         () => contratoSave(params),
      contrato_list:         () => contratoList(params),
      contrato_delete:       () => contratoDelete(params),
      contratos_importar:    () => contratosImportarPlanilha(params),
      // Disparado por cron (vercel.json): envia avisos 10 dias antes e lembretes
      marcos_processar_alertas: () => marcosProcessarAlertas(params),
      marcos_previsao_planejar: () => marcosPrevisaoPlanejar(params),
      marcos_previsao_gerar:    () => marcosPrevisaoGerar(params),
      marcos_previsao_remover:  () => marcosPrevisaoRemover(params),
      marcos_previsao_dedup:    () => marcosPrevisaoDeduplicar(params),
      marcos_previsao_data:     async () => { const sql = await getSql(); if (!params.marco_id) throw new Error('marco_id obrigatório');
        const d = params.data && /^\d{4}-\d{2}-\d{2}$/.test(params.data) ? params.data : null;
        await sql`UPDATE projetos_marcos SET previsao_receb_manual = ${d} WHERE id = ${params.marco_id}`; return { ok: true, data: d }; },
      marcos_previsao_contar:   async () => { const t = await qbToken(); const l = await _qbPrevisoesTodas(t); const m = {}; l.forEach(e => m[e.marco] = (m[e.marco] || 0) + 1); return { total: l.length, marcos: Object.keys(m).length, duplicadas: l.length - Object.keys(m).length }; },
    };

    if (!acoes[action]) {
      // v1.26.3: erro autoexplicativo — a causa quase sempre é deploy desatualizado
      return res.status(400).json({
        success: false,
        error: `Ação "${action}" não existe na versão do servidor que está no ar (api/financeiro.js ${VERSAO_API}).`,
        hint: 'O arquivo api/financeiro.js no Vercel está desatualizado. Suba a versão mais recente no GitHub e faça Redeploy.',
        versao_api: VERSAO_API,
        disponiveis: Object.keys(acoes),
      });
    }

    // v3.69: telas que consultam o QuickBooks levavam ~10s a cada abertura (QA-001/006/009/016/019/021).
    // Resultado guardado no banco: até 3 min devolve na hora; até 12h devolve o último na hora marcado como
    // "desatualizado" e a tela pede a versão nova em seguida (params._forcar). Botão Atualizar força.
    const CACHE_FIN = { dashboard_financeiro: 1, fluxo_detalhado: 1, extrato_diario: 1, extrato_mensal: 1, painel_resumo: 1, resultado_kpis: 1, fin_v2: 1, metas_empresa_status: 1, grafico_caixa_meta: 1, grafico_orcamento_real: 1 }; // v3.301: + metas (o cartão esgotava os 30 s)
    if (CACHE_FIN[action]) {
      const { _forcar, _max_idade, ...pChave } = params || {};
      // v3.232: chamadas internas (TV, vendas, rito) pedem dado de no máximo alguns minutos — antes aceitavam até 12 h
      const maxIdade = Math.max(30, Math.min(12 * 3600, Number(_max_idade) || 12 * 3600));
      // v3.231: a data de hoje entra na chave — pedidos sem datas ("mês atual") não servem mais o mês anterior na virada
      const chave = 'cache:fin:c4:' + action + ':' + _hojeBR() + ':' + JSON.stringify(pChave).substring(0, 380);
      let sqlC = null; try { sqlC = await getSql(); } catch (_) {}
      if (sqlC && !_forcar) {
        try { const c = await sqlC`SELECT value, updated_at FROM kv_store WHERE key = ${chave} LIMIT 1`;
          if (c[0]) { const idade = (Date.now() - new Date(c[0].updated_at).getTime()) / 1000; const v = typeof c[0].value === 'string' ? JSON.parse(c[0].value) : c[0].value;
            if (idade < maxIdade && v) return res.status(200).json({ success: true, action, ...v, _cache: { idade_s: Math.round(idade), stale: idade > 180 } }); } } catch (_) {}
      }
      await _camPreparar().catch(() => {}); // v3.291: config das camadas, alocação e agenda (cache de 60 s)
      const resultado = await acoes[action]();
      // v3.231: resultado com erro/incompleto (QuickBooks fora, limite de chamadas, saldo inicial não lido) não vai para o cache
      const _falho = r => !r || r.qb_erro || r.erro || r.dados_incompletos || (Array.isArray(r.erros) && r.erros.length) || r.saldo_inicial_origem === 'zero' || r.passado?.qb_erro || r.passado?.dados_incompletos;
      if (sqlC && !_falho(resultado)) { try { await sqlC`INSERT INTO kv_store (key, value, updated_at) VALUES (${chave}, ${JSON.stringify(resultado)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; } catch (_) {} }
      return res.status(200).json({ success: true, action, ...resultado, _cache: { idade_s: 0, stale: false } });
    }
    if (/resultado|dre|fin_v2|metas|painel|dashboard|kpi|diagnost|executiv/i.test(action)) await _camPreparar().catch(() => {}); // v3.291
    const resultado = await acoes[action]();
    // v3.109: qualquer gravação invalida o cache das telas financeiras (antes: lançar/ocultar/editar e a tela seguia
    // mostrando o número velho por até 3 min — e até 12h como "desatualizado")
    if (/save|salvar|delete|excluir|ocultar|desocultar|marcar|aprovar|rejeitar|lancar|incluir|importar|criar|editar|mover|replicar|gerar|baixar|conciliar|vincular|ajustar|dedup|previsao_data|copiar|pagar|limpar/i.test(action)) await _limparCacheFin();
    return res.status(200).json({ success: true, action, ...resultado });

  } catch (error) {
    console.error('[ERRO financeiro]', error.message);
    return res.status(500).json({ success: false, error: error.message });
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// DB helper (Neon)
// ═══════════════════════════════════════════════════════════════════════════

let _sqlCache = null;
async function getSql() {
  if (_sqlCache) return _sqlCache;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL não configurada');
  const { neon, types } = await import('@neondatabase/serverless');
  // v3.113: colunas DATE voltam como texto 'AAAA-MM-DD'. O driver devolvia objeto Date e o código fazia
  // String(data).split('T')[0] → "" ou "Wed Oct 14 2026 00:00:00 GM" (datas vazias na agenda, marcos, contratos, CNAB)
  try { types?.setTypeParser?.(1082, v => v); } catch (_) {}
  _sqlCache = neon(url);
  await ensureTabelas(_sqlCache);
  return _sqlCache;
}

async function ensureTabelas(sql) {
  await sql`CREATE TABLE IF NOT EXISTS lancamentos_simulados (
    id TEXT PRIMARY KEY,
    data DATE NOT NULL,
    descricao TEXT NOT NULL,
    categoria TEXT,
    tipo TEXT NOT NULL,
    valor NUMERIC(14,2) NOT NULL,
    origem TEXT DEFAULT 'simulado',
    tags JSONB,
    excluido BOOLEAN DEFAULT false,
    criado_em TIMESTAMPTZ DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`;

  await sql`CREATE TABLE IF NOT EXISTS lancamentos_ocultos (
    qb_txn_id TEXT PRIMARY KEY,
    motivo TEXT,
    criado_em TIMESTAMPTZ DEFAULT NOW()
  )`;

  await sql`CREATE TABLE IF NOT EXISTS despesas_programadas (
    id TEXT PRIMARY KEY,
    descricao TEXT NOT NULL,
    categoria TEXT,
    valor NUMERIC(14,2) NOT NULL,
    recorrencia TEXT NOT NULL,
    dia_vencimento INT,
    data_inicio DATE NOT NULL,
    data_fim DATE,
    ativa BOOLEAN DEFAULT true,
    fornecedor TEXT,
    conta_pagamento TEXT,
    observacoes TEXT,
    criado_em TIMESTAMPTZ DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`;

  await sql`CREATE TABLE IF NOT EXISTS despesas_ocorrencias (
    id TEXT PRIMARY KEY,
    despesa_id TEXT REFERENCES despesas_programadas(id) ON DELETE CASCADE,
    data_prevista DATE NOT NULL,
    valor NUMERIC(14,2) NOT NULL,
    status TEXT DEFAULT 'prevista',
    data_pagamento DATE,
    qb_txn_id TEXT,
    observacoes TEXT,
    criado_em TIMESTAMPTZ DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_desp_ocorr_data ON despesas_ocorrencias(data_prevista)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_desp_ocorr_status ON despesas_ocorrencias(status)`;
  try { await _despNormalizarStatus(sql); } catch (_) {} // v3.224: legado 'pendente' normalizado antes de qualquer leitura

  await sql`CREATE TABLE IF NOT EXISTS saldos_iniciais (
    data_ref DATE PRIMARY KEY,
    valor NUMERIC(14,2) NOT NULL,
    descricao TEXT,
    atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`;

  // Conciliação: pareamento entre lançamentos reais (QB/sim) e despesas programadas/AR
  await sql`CREATE TABLE IF NOT EXISTS conciliacoes (
    id TEXT PRIMARY KEY,
    tipo TEXT NOT NULL,
    real_id TEXT NOT NULL,
    real_origem TEXT,
    real_data DATE,
    real_valor NUMERIC(14,2),
    real_descricao TEXT,
    referencia_id TEXT,
    referencia_tipo TEXT,
    referencia_data DATE,
    referencia_valor NUMERIC(14,2),
    referencia_descricao TEXT,
    diferenca_valor NUMERIC(14,2),
    diferenca_dias INT,
    score NUMERIC(5,2),
    status TEXT DEFAULT 'sugestao',
    aprovada_em TIMESTAMPTZ,
    rejeitada_em TIMESTAMPTZ,
    motivo_rejeicao TEXT,
    criado_em TIMESTAMPTZ DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_conc_status ON conciliacoes(status)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_conc_real ON conciliacoes(real_id)`;

  // Projetos financeiros
  await sql`CREATE TABLE IF NOT EXISTS projetos_financeiros (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    cliente TEXT,
    cliente_responsavel_nome TEXT,
    cliente_responsavel_email TEXT,
    gerente_projeto_nome TEXT,
    gerente_projeto_email TEXT,
    financeiro_email TEXT,
    descricao TEXT,
    valor_total NUMERIC(14,2) DEFAULT 0,
    moeda TEXT DEFAULT 'BRL',
    status TEXT DEFAULT 'ativo',
    criado_em TIMESTAMPTZ DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`;

  // Marcos do projeto + status do kanban
  await sql`CREATE TABLE IF NOT EXISTS projetos_marcos (
    id TEXT PRIMARY KEY,
    projeto_id TEXT NOT NULL REFERENCES projetos_financeiros(id) ON DELETE CASCADE,
    descricao TEXT NOT NULL,
    data_entrega DATE NOT NULL,
    percentual NUMERIC(5,2),
    valor NUMERIC(14,2) NOT NULL,
    nota_fiscal TEXT,
    data_pagamento DATE,
    arquivo_termo_url TEXT,
    arquivo_termo_nome TEXT,
    arquivo_termo_base64 TEXT,
    status_kanban TEXT NOT NULL DEFAULT 'aguardando_entrega',
    gp_liberacao_aviso_em TIMESTAMPTZ,
    gp_aprovado_em TIMESTAMPTZ,
    gp_aprovado_por TEXT,
    fin_termo_iniciado_em TIMESTAMPTZ,
    fin_termo_pronto_em TIMESTAMPTZ,
    termo_enviado_cliente_em TIMESTAMPTZ,
    cliente_ultimo_lembrete_em TIMESTAMPTZ,
    cliente_lembretes_count INT DEFAULT 0,
    fin_nf_emitida_em TIMESTAMPTZ,
    fin_ultimo_lembrete_em TIMESTAMPTZ,
    fin_lembretes_count INT DEFAULT 0,
    concluido_em TIMESTAMPTZ,
    observacoes TEXT,
    criado_em TIMESTAMPTZ DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_marcos_proj ON projetos_marcos(projeto_id)`;
  // v2.95: previsão de recebimento — estimativa (Estimate) no QuickBooks por marco não faturado
  for (const col of ['previsao_qb_estimate_id TEXT', 'previsao_qb_doc TEXT', 'previsao_mes DATE', 'previsao_recebimento DATE', 'previsao_gerada_em TIMESTAMPTZ', 'previsao_receb_manual DATE']) {
    try { await _q(sql, `ALTER TABLE projetos_marcos ADD COLUMN IF NOT EXISTS ${col}`); } catch (_) {}
  }
  await sql`CREATE INDEX IF NOT EXISTS idx_marcos_status ON projetos_marcos(status_kanban)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_marcos_entrega ON projetos_marcos(data_entrega) WHERE status_kanban IN ('aguardando_entrega', 'liberacao_gp')`;

  // v1.19: Contratos (tela nova — alimentada por importação de planilha)
  await sql`CREATE TABLE IF NOT EXISTS contratos_financeiros (
    id TEXT PRIMARY KEY,
    numero_contrato TEXT NOT NULL,
    projeto TEXT,
    projeto_id TEXT REFERENCES projetos_financeiros(id) ON DELETE SET NULL,
    data_inicio DATE,
    data_vencimento DATE,
    prazo_meses INT,
    prazo_texto TEXT,
    observacoes TEXT,
    criado_em TIMESTAMPTZ DEFAULT NOW(),
    atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_contratos_venc ON contratos_financeiros(data_vencimento)`;

  // v1.20: migração — marcos que estavam em etapas eliminadas do Kanban Marcos de
  // Projeto (aguardando_cliente, nf_emitida, aguardando_pagamento) são realocados:
  // aguardando_cliente → termo_pronto (termo já enviado, continua ali);
  // nf_emitida / aguardando_pagamento → concluido (o rastreio de NF/pagamento
  // passou para o Kanban de Faturamento). Idempotente.
  try {
    await sql`UPDATE projetos_marcos SET status_kanban = 'termo_pronto', atualizado_em = NOW() WHERE status_kanban = 'aguardando_cliente'`;
    await sql`UPDATE projetos_marcos SET status_kanban = 'concluido', concluido_em = COALESCE(concluido_em, NOW()), atualizado_em = NOW() WHERE status_kanban IN ('nf_emitida', 'aguardando_pagamento')`;
  } catch (e) { console.warn('[Financeiro] migração kanban marcos:', e.message); }

  // Log de eventos do marco (auditoria + histórico de emails)
  await sql`CREATE TABLE IF NOT EXISTS projetos_marcos_log (
    id TEXT PRIMARY KEY,
    marco_id TEXT NOT NULL REFERENCES projetos_marcos(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL,
    de_status TEXT,
    para_status TEXT,
    descricao TEXT,
    ator TEXT,
    email_destino TEXT,
    email_status TEXT,
    payload JSONB,
    criado_em TIMESTAMPTZ DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_marcos_log_marco ON projetos_marcos_log(marco_id)`;
}

// ═══════════════════════════════════════════════════════════════════════════
// QuickBooks — token + fetch (reuso do padrão de s1-data.js)
// ═══════════════════════════════════════════════════════════════════════════

// v1.5.6: status leve para a sidebar — checa envvars e valida o token
// ═══ v1.14: GERENTE FINANCEIRO IA (chat livre com contexto real) + DASHBOARD FINANCEIRO ═══
const FIN_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-4-6';
async function claudeFin(system, messages, maxTokens = 1400) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY não configurada');
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 40000);
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: ctrl.signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: FIN_MODEL, max_tokens: maxTokens, system, messages }) });
  clearTimeout(tm);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Claude API [' + r.status + ']: ' + (d.error?.message || 'erro'));
  return d.content?.[0]?.text || '';
}
// v3.119: a conciliação do painel acompanha o período escolhido (antes: sempre os últimos 60 dias, misturando o mês
// corrente — ainda não conciliado — com meses já fechados). Mês corrente: até hoje.
function _periodoConc({ mes, ano, data_inicio, data_fim } = {}) {
  const hoje = _hojeBR();
  let ini = data_inicio, fim = data_fim;
  if (!ini && (mes || ano)) { const a = parseInt(ano) || parseInt(hoje), m = parseInt(mes) || null;
    ini = m ? `${a}-${String(m).padStart(2, '0')}-01` : `${a}-01-01`; fim = m ? _fimDoMes(ini) : `${a}-12-31`; }
  if (!ini) return {};
  if (!fim || fim > hoje) fim = hoje;
  return ini > fim ? {} : { data_inicio: ini, data_fim: fim };
}
async function contextoFinanceiro({ mes, ano, conta_id = null, data_inicio = null, data_fim = null, metodo = null } = {}) {
  const [resumo, kpis, fluxo, conc, kanban, orc, resul] = await Promise.allSettled([
    painelResumo({ mes, ano, data_inicio, data_fim, conta_id, metodo }), kpisSaude({ conta_id, metodo }), fluxoFuturo({ meses: 6, conta_id }), conciliacaoStatus({ conta_id, ..._periodoConc({ mes, ano, data_inicio, data_fim }) }), marcosKanban({}), orcamentoConsolidado({ ano }),
    resultadoKpis({ data_inicio, data_fim, mes, ano, metodo }), // v3.112
  ]);
  const v = p => p.status === 'fulfilled' ? p.value : { erro: p.reason?.message };
  // dem_muyzjr88clbc FIX: kpisSaude devolve { kpis: {...} } — lendo o objeto de fora, semáforo/motivos vinham undefined e a
  // lista "Indicadores de saúde" do Dashboard (e o contexto do Gerente IA) ficava vazia: "⚪ Sem dados" / "Sem indicadores".
  const _k = v(kpis), K = _k.kpis || _k;
  const R = v(resumo), F = v(fluxo), C = v(conc), M = v(kanban), O = v(orc);
  return {
    quickbooks: { conectado: !R.erro && R.qb_configurado !== false && (!R.erros?.length || (R.saldoCaixa !== undefined && R.saldoCaixa !== 0)), erros: (R.erro ? [R.erro] : R.erros || []).slice(0, 3) }, // v3.109: falha do resumo não aparece mais como "conectado"
    periodo: R.periodo || null,
    resultado: resul.status === 'fulfilled' ? resul.value.resultado : { erros: [resul.reason?.message || 'falhou'] }, // v3.112: faturamento, lucro, margens, EBITDA
    caixa: { saldo: R.saldoCaixa ?? null, a_receber: R.aReceber ?? null, a_pagar: R.aPagar ?? null, receita_mes: R.realMes ?? null, receita_ano: R.realAnual ?? null,
      // v3.120: quando vence (vencido · 30 dias · depois) e se o saldo é de uma conta só (faturas e contas são da empresa toda)
      a_receber_vencido: R.contasReceber?.vencido ?? null, a_receber_30d: R.contasReceber?.a_vencer_30d ?? null, qtd_receber: R.contasReceber?.qtd ?? null,
      a_pagar_vencido: R.contasPagar?.vencido ?? null, a_pagar_30d: R.contasPagar?.a_vencer_30d ?? null, qtd_pagar: R.contasPagar?.qtd ?? null, conta_filtrada: !!conta_id,
      periodo_vencimentos: R.periodo_vencimentos || null },
    saude: { semaforo: K.semaforo, motivos: K.semaforo_motivos, erro: K.erro || null, fonte: K.fonte || null, kpis: Object.fromEntries(Object.entries(K).filter(([k, v]) => !/semaforo|erro|fonte|timestamp/.test(k) && v != null && typeof v !== 'object')) },
    // v3.91 FIX: fluxoFuturo devolve meses como texto ("2026-10") e os valores em linhas[rótulo][mês] — antes o
    // mapeamento lia m.entradas de uma string e o gráfico do Dashboard saía vazio
    fluxo_6m: (F.meses || []).slice(0, 6).map(k => ({ mes: k, entradas: F.linhas?.['= Total Entradas']?.[k] ?? 0, saidas: F.linhas?.['= Total Saídas']?.[k] ?? 0, saldo: F.linhas?.['= Saldo Final']?.[k] ?? null })),
    fluxo_erro: F.erro || null,
    // v3.18 FIX: conciliacaoStatus devolve aprovadas/rejeitadas — os nomes antigos (conciliados/taxa) nunca
    // existiam, por isso o card "Conciliação" do Dashboard ficava sempre vazio.
    conciliacao: (() => { const ok = C.conciliados ?? C.aprovados ?? C.aprovadas ?? 0, rej = C.rejeitadas ?? 0, pend = C.pendentes ?? C.com_sugestao ?? null; // v3.109: "pendentes" não é mais o nº de rejeitadas
      const tot = ok + rej; return { conciliados: ok, pendentes: pend, rejeitadas: rej, movimentos: C.movimentos_banco ?? null, sem_sugestao: C.sem_sugestao ?? null, total_aprovado: C.total_aprovado ?? null,
        taxa: C.taxa ?? C.taxa_pct ?? (tot > 0 ? Math.round(ok / tot * 100) : null), janela_dias: C.periodo ? null : 60, erro: C.erro || null,
        fonte: C.fonte || 'atlantyx', periodo: C.periodo || null, reconciliados: C.reconciliados ?? null, compensados: C.compensados ?? null,
        valor_pendente: C.valor_pendente ?? null, pendentes_amostra: C.pendentes_amostra || [], aprovadas_no_atlantyx: C.aprovadas_no_atlantyx ?? null }; })(),
    marcos: Object.fromEntries(Object.entries(M.colunas || {}).map(([k, c]) => [k, { qtd: c.total_count, valor: c.total_valor, label: c.label }])),
    marcos_erro: M.erro || null,
    orcamento: O.total_geral || null,
    orcamento_por_tipo: O.por_tipo || null, orcamento_nome: O.budget_nome || null,
    ultimos_lancamentos: (R.lancamentos_recentes || R.lancamentos || []).slice(0, 12).map(l => ({ data: l.data, desc: (l.descricao || l.nome || '').substring(0, 50), valor: l.valor, tipo: l.tipo, qb_url: _qbUrlTxn(l.qb_txn_id) })),
  };
}
// v1.71: TAREFAS OPERACIONAIS — o gerente IA não só responde, ele EXECUTA e devolve
// um link que abre a tela já filtrada com o resultado.
const TAREFAS_FIN = {
  fluxo_periodo: {
    descricao: 'Rodar o fluxo de caixa de um período ou mês',
    params: 'data_inicio, data_fim, conta_id (opcional)',
    executar: async (p) => {
      const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
      const ini = p.data_inicio || `${hoje.substring(0,8)}01`;
      const fim = p.data_fim || hoje;
      const d = await fluxoDetalhado({ data_inicio: ini, data_fim: fim, conta_id: p.conta_id || null });
      return {
        resumo: `Fluxo de ${ini.split('-').reverse().join('/')} a ${fim.split('-').reverse().join('/')}: saldo ${fmtBR(d.saldo_hoje)}, a receber ${fmtBR(d.a_receber_total ?? d.futuro?.total_recebiveis)}, a pagar ${fmtBR(d.a_pagar_total ?? d.futuro?.total_pagaveis)}, projetado ${fmtBR(d.saldo_projetado_final)}.`,
        numeros: { saldo: d.saldo_hoje, a_receber: d.a_receber_total ?? d.futuro?.total_recebiveis, a_pagar: d.a_pagar_total ?? d.futuro?.total_pagaveis, // v3.113: total do PERÍODO (o mesmo dos cartões da tela)
 projetado: d.saldo_projetado_final, lancamentos: d.passado?.lancamentos?.length || 0 },
        tela: 's3fluxodet', filtros: { fd_dataInicio: ini, fd_dataFim: fim, ...(p.conta_id ? { fd_conta: p.conta_id } : {}) },
      };
    },
  },
  extrato_periodo: {
    descricao: 'Abrir o extrato com saldo acumulado de um período',
    params: 'data_inicio, data_fim, conta_id (opcional)',
    executar: async (p) => {
      const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
      const ini = p.data_inicio || `${hoje.substring(0,8)}01`, fim = p.data_fim || hoje;
      const d = await extratoConsolidado({ data_inicio: ini, data_fim: fim, conta_id: p.conta_id || null });
      return {
        resumo: `Extrato de ${ini.split('-').reverse().join('/')} a ${fim.split('-').reverse().join('/')}: ${d.lancamentos?.length || 0} lançamentos, entradas ${fmtBR(d.total_entradas)}, saídas ${fmtBR(d.total_saidas)}, saldo final ${fmtBR(d.saldo_final)}.`,
        numeros: { entradas: d.total_entradas, saidas: d.total_saidas, saldo_final: d.saldo_final, lancamentos: d.lancamentos?.length || 0 },
        tela: 's3extrato', filtros: { ext_dataInicio: ini, ext_dataFim: fim, ...(p.conta_id ? { ext_conta: p.conta_id } : {}) },
      };
    },
  },
  saldo_contas: {
    descricao: 'Consultar o saldo de cada conta bancária',
    params: 'nenhum',
    executar: async () => {
      const d = await qbSaldoContas(); let hojeBase = null; try { hojeBase = (await baseCaixaHoje({})).saldo_hoje; } catch (_) {}
      // v3.113: o total que vale é o saldo de HOJE (o mesmo do Dashboard); o CurrentBalance de cada conta inclui lançamentos com data futura
      return { resumo: `${(d.contas||[]).length} conta(s) (saldo no QuickBooks, inclui lançamentos futuros): ` + (d.contas||[]).map(c => `${c.nome} ${fmtBR(c.saldo)}`).join(' · ') + `. Saldo de hoje (extrato): ${fmtBR(hojeBase ?? d.saldo_total)}.`,
        numeros: { total: hojeBase ?? d.saldo_total, total_quickbooks_com_futuros: d.saldo_total, contas: d.contas }, tela: 's3fluxodet', filtros: {} };
    },
  },
  fluxo_futuro: {
    descricao: 'Projeção de caixa dos próximos meses',
    params: 'meses (padrão 12)',
    executar: async (p) => {
      const d = await fluxoFuturo({ meses: parseInt(p.meses) || 12 });
      // v3.109: meses vêm como texto ("2026-10") e o saldo em linhas['= Saldo Final'][mês] — antes sempre dizia "positivo" e saldo R$ 0
      const sf = d.linhas?.['= Saldo Final'] || {}; const negM = (d.meses || []).find(m => (sf[m] ?? 0) < 0);
      const neg = negM ? { mes: negM, saldo_acumulado: sf[negM] } : null;
      return { resumo: `Projeção de ${p.meses || 12} meses. Saldo atual ${fmtBR(d.saldo_inicial_atual ?? d.saldo_inicial ?? d.linhas?.['Saldo Inicial']?.[(d.meses || [])[0]])}.` + (neg ? ` ⚠ Fica negativo em ${neg.mes} (${fmtBR(neg.saldo_acumulado)}).` : ' Permanece positivo em todo o horizonte.'),
        numeros: { saldo_inicial: d.saldo_inicial_atual ?? d.saldo_inicial ?? null, primeiro_mes_negativo: neg?.mes || null }, tela: 's3fluxo', filtros: {} };
    },
  },
  duplicados: {
    descricao: 'Procurar lançamentos duplicados no QuickBooks',
    params: 'data_inicio, data_fim',
    executar: async (p) => {
      const d = await qbVarrerDuplicados({ data_inicio: p.data_inicio, data_fim: p.data_fim });
      const r = d.varredura || d;
      return { resumo: `Varredura: ${r.duplicados_reais?.length || 0} duplicidade(s) real(is), ${r.suspeitos?.length || 0} suspeito(s).`,
        numeros: { reais: r.duplicados_reais?.length || 0, suspeitos: r.suspeitos?.length || 0, impacto: r.impacto_caixa },
        tela: 's3fluxodet', filtros: {} };
    },
  },
};
function fmtBR(v) { return (typeof v === 'number' ? v : 0).toLocaleString('pt-BR', { style:'currency', currency:'BRL' }); }

// v1.75: configurações do app no BANCO, não só no navegador.
// Antes ficavam em localStorage: mudar de navegador, limpar cache ou abrir em outra máquina
// fazia a tela pedir a configuração de novo, mesmo já tendo sido feita.
async function configAppGet({ chave } = {}) {
  const sql = await getSql();
  await sql`CREATE TABLE IF NOT EXISTS app_config (
    chave TEXT PRIMARY KEY, valor JSONB, atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`;
  if (chave) {
    const r = await sql`SELECT valor FROM app_config WHERE chave = ${chave} LIMIT 1`;
    return { chave, valor: r[0]?.valor ?? null };
  }
  const rows = await sql`SELECT chave, valor FROM app_config`;
  const out = {}; rows.forEach(r => out[r.chave] = r.valor);
  return { configs: out };
}
async function configAppSalvar({ chave, valor } = {}) {
  if (!chave) throw new Error('chave obrigatória');
  const sql = await getSql();
  await sql`CREATE TABLE IF NOT EXISTS app_config (
    chave TEXT PRIMARY KEY, valor JSONB, atualizado_em TIMESTAMPTZ DEFAULT NOW()
  )`;
  await sql`INSERT INTO app_config (chave, valor, atualizado_em) VALUES (${chave}, ${JSON.stringify(valor ?? null)}, NOW())
    ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = NOW()`;
  return { salvo: true, chave };
}

// v2.19: casa cada RECEITA do extrato com o termo de faturamento correspondente.
// Regra: mesmo valor (±2%) de uma empresa do rateio OU do total do termo, e a empresa/cliente
// aparecendo na descrição do lançamento. Sem casamento confiável, não vincula — pior que
// não ter link é ter link para o termo errado.
async function vincularReceitasATermos(lancamentos = []) {
  const entradas = lancamentos.filter(l => l.tipo === 'entrada' && l.valor > 0);
  if (!entradas.length) return lancamentos;
  let termos = [], empresas = [];
  try {
    const sql = await getSql();
    termos = await sql`SELECT id, numero_termo, projeto, contratante, periodo_medicao, valor_total_termo, status
      FROM termos_faturamento WHERE status NOT IN ('elaboracao') ORDER BY criado_em DESC LIMIT 400`;
    const ids = termos.map(t => t.id);
    if (ids.length) empresas = await sql`SELECT termo_id, empresa, valor_parcela, pagamento_data, (pagamento_status = 'pago') AS pago
      FROM termos_empresas WHERE termo_id = ANY(${ids})`; // v3.231: a coluna "pago" não existe — a consulta falhava e nada era vinculado
  } catch (e) { console.warn('[vincular] termos:', e.message); return lancamentos; }
  if (!termos.length) return lancamentos;

  const porTermo = {}; termos.forEach(t => porTermo[t.id] = t);
  const normN = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(ltda|s\.?a\.?|me|eireli|epp|energia|cia|companhia)\b/g, '').replace(/[^a-z0-9 ]/g, ' ').trim();
  const primeiraPalavraForte = s => normN(s).split(/\s+/).find(w => w.length >= 4) || '';
  const usados = new Set();

  return lancamentos.map(l => {
    if (l.tipo !== 'entrada' || !(l.valor > 0)) return l;
    const desc = normN(l.descricao || l.contraparte || '');
    const tol = Math.max(l.valor * 0.02, 1);
    let melhor = null;

    // 1) empresa do rateio com o mesmo valor
    for (const e of empresas) {
      if (usados.has('e' + e.termo_id + e.empresa)) continue;
      if (Math.abs(num(e.valor_parcela) - l.valor) > tol) continue;
      const t = porTermo[e.termo_id]; if (!t) continue;
      const chave = primeiraPalavraForte(e.empresa) || primeiraPalavraForte(t.contratante);
      const nomeBate = chave && desc.includes(chave);
      const score = 0.7 + (nomeBate ? 0.3 : 0);
      if (!melhor || score > melhor.score) melhor = { score, termo: t, empresa: e.empresa, via: 'empresa', chave: 'e' + e.termo_id + e.empresa };
    }
    // 2) total do termo com o mesmo valor
    for (const t of termos) {
      if (usados.has('t' + t.id)) continue;
      if (Math.abs(num(t.valor_total_termo) - l.valor) > tol) continue;
      const chave = primeiraPalavraForte(t.contratante) || primeiraPalavraForte(t.projeto);
      const nomeBate = chave && desc.includes(chave);
      const score = 0.65 + (nomeBate ? 0.3 : 0);
      if (!melhor || score > melhor.score) melhor = { score, termo: t, empresa: null, via: 'total', chave: 't' + t.id };
    }
    // Só vincula se valor bateu E (nome bateu OU o valor é específico o bastante — >= 1000 e único)
    if (melhor && (melhor.score >= 0.95 || (melhor.score >= 0.65 && l.valor >= 1000))) {
      usados.add(melhor.chave);
      const t = melhor.termo;
      return { ...l, termo_id: t.id, termo_numero: t.numero_termo, termo_projeto: t.projeto,
        termo_periodo: t.periodo_medicao, termo_empresa: melhor.empresa, termo_status: t.status,
        termo_confianca: melhor.score >= 0.95 ? 'alta' : 'media' };
    }
    return l;
  });
}

async function executarTarefaFin({ tarefa, params = {} } = {}) {
  const t = TAREFAS_FIN[tarefa];
  if (!t) throw new Error('Tarefa desconhecida. Disponíveis: ' + Object.keys(TAREFAS_FIN).join(', '));
  const r = await t.executar(params);
  return { tarefa, ...r };
}

async function gerenteFinanceiro({ mensagem, historico = [] } = {}) {
  if (!mensagem) throw new Error('mensagem obrigatória');
  const ctx = await contextoFinanceiro();
  const system = `Você é o GERENTE FINANCEIRO IA da Atlantyx — um CFO experiente, direto e prático, falando em português do Brasil. Você tem acesso aos DADOS FINANCEIROS REAIS abaixo (QuickBooks + sistema). Regras: responda com números do contexto quando existirem; se um dado não estiver disponível, diga claramente e sugira onde obter; explique conceitos financeiros quando pedirem, com exemplos do próprio negócio; sugira ações concretas (o que fazer, quando, quanto); seja conciso (até ~200 palavras salvo pedido de detalhe); nunca invente valores. Ferramentas do sistema que você pode recomendar: Extrato, Saldo Diário/Mensal, Conciliação, Orçamento Anual, Fluxo Futuro 12 meses, Agenda de Despesas, Projetos & Marcos, Kanban Financeiro, KPIs de Saúde, A Receber.

CONTEXTO FINANCEIRO (JSON, valores em moeda da conta):
${JSON.stringify(ctx).substring(0, 9000)}`;
  // v1.71: antes de responder, verifica se a mensagem é uma ORDEM DE TAREFA para executar
  let tarefaExecutada = null;
  try {
    const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
    const sysT = `Decida se a mensagem do usuário é uma ORDEM para executar uma operação financeira.
Hoje é ${hoje}.

TAREFAS DISPONÍVEIS:
${Object.entries(TAREFAS_FIN).map(([k,v]) => `- ${k}: ${v.descricao} (parâmetros: ${v.params})`).join('\n')}

Devolva SOMENTE JSON:
{"executar": true|false, "tarefa": "id ou null", "params": {...}}

Regras:
- executar=true só quando o usuário PEDE uma operação ("rode o fluxo de agosto", "me mostre o extrato da semana", "procure duplicados").
- Pergunta conceitual ou opinião ("o que acha do meu caixa?", "como melhoro a margem?") → executar=false.
- Converta período em datas: "agosto" = ${hoje.substring(0,4)}-08-01 a ${hoje.substring(0,4)}-08-31; "este mês" = do dia 1 até ${hoje}; "últimos 30 dias" = calcule.
- Sem período explícito, deixe params vazio (o sistema usa o mês corrente).`;
    const dec = await claudeFin(sysT, [{ role: 'user', content: mensagem.substring(0, 500) }], 400);
    const j = JSON.parse(String(dec).replace(/```json|```/g, '').trim());
    if (j.executar && TAREFAS_FIN[j.tarefa]) {
      tarefaExecutada = await executarTarefaFin({ tarefa: j.tarefa, params: j.params || {} });
    }
  } catch (e) { console.warn('[gerente] decisão de tarefa:', e.message); }

  const msgs = [...historico.slice(-10).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.content || '').substring(0, 2000) })),
    { role: 'user', content: mensagem.substring(0, 3000) + (tarefaExecutada ? `\n\n[O sistema já executou a operação solicitada. Resultado: ${tarefaExecutada.resumo}. Comente o resultado em até 80 palavras, apontando o que merece atenção. Não repita os números crus — interprete.]` : '') }];
  const resposta = await claudeFin(system, msgs, 1400);
  return { resposta, tarefa: tarefaExecutada,
    contexto_resumo: { saldo: ctx.caixa.saldo, a_receber: ctx.caixa.a_receber, a_pagar: ctx.caixa.a_pagar, semaforo: ctx.saude.semaforo, qb: ctx.quickbooks.conectado } };
}
// v3.91: PLANEJADO × REAL por mês (base caixa).
//  • REAL      = o que passou no banco (extrato consolidado do Fluxo Detalhado) até hoje.
//  • PLANEJADO = o que estava previsto para vencer no mês: faturas (Invoice) e contas (Bill) do QuickBooks pelo
//    VENCIMENTO, pagas ou não (valor total), + despesas programadas do Atlantyx (sem conta no QB) + simulados.
//    Para dias futuros usa o previsto do Fluxo Detalhado (em aberto + programado + recorrente).
async function planejadoVsReal({ data_inicio, data_fim, conta_id = null } = {}) {
  try { await _despGarantirHorizonte(await getSql()); } catch (_) {} // v3.270: despesas recorrentes até 24 meses à frente
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio, fim = data_fim;
  const meses = []; { let [a, m] = ini.split('-').map(Number); const [af, mf] = fim.split('-').map(Number);
    while (a < af || (a === af && m <= mf)) { meses.push(`${a}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; a++; } if (meses.length > 24) break; } }
  const M = {}; meses.forEach(k => { M[k] = { mes: k, receita_planejada: 0, receita_real: 0, despesa_planejada: 0, despesa_real: 0, situacao: k < hoje.substring(0, 7) ? 'passado' : k === hoje.substring(0, 7) ? 'atual' : 'futuro' }; });
  const add = (data, campo, v) => { const r = M[String(data).substring(0, 7)]; if (r && v) r[campo] += v; };
  const erros = [];
  const fd = await fluxoDetalhado({ data_inicio: ini, data_fim: fim, conta_id });
  (fd.passado?.lancamentos || []).forEach(l => { if (l.data > hoje) return; if (l.origem === 'simulado') { if (l.tipo === 'entrada') add(l.data, 'receita_planejada', l.valor); else if (l.tipo === 'saida') add(l.data, 'despesa_planejada', l.valor); return; } /* v3.113: simulação não é real */ if (l.tipo === 'entrada') add(l.data, 'receita_real', l.valor); else if (l.tipo === 'saida') add(l.data, 'despesa_real', l.valor); });
  (fd.futuro?.lancamentos || []).forEach(l => { if (l.data <= hoje) return; if (l.tipo === 'entrada') add(l.data, 'receita_planejada', l.valor); else if (l.tipo === 'saida') add(l.data, 'despesa_planejada', l.valor); });
  // planejado do que já venceu (de ini até hoje): documentos do QuickBooks pelo vencimento + despesas programadas
  const fimPassado = fim < hoje ? fim : hoje;
  if (ini <= fimPassado) {
    let qbDocsOk = false; const billsPlan = [];
    if (qbConfigurado()) {
      try {
        const token = await qbToken();
        for (const [ent, campo] of [['Invoice', 'receita_planejada'], ['Bill', 'despesa_planejada']]) {
          let pos = 1;
          for (let pag = 0; pag < 5; pag++) {
            const d = await qbQuery(`select * from ${ent} where DueDate >= '${ini}' and DueDate <= '${fimPassado}' startposition ${pos} maxresults 500`, token);
            const arr = d?.QueryResponse?.[ent] || []; arr.forEach(x => add(x.DueDate || x.TxnDate, campo, parseFloat(x.TotalAmt || 0)));
            if (ent === 'Bill') arr.forEach(x => billsPlan.push({ data: x.DueDate || x.TxnDate, fornecedor: x.VendorRef?.name || '', valor: parseFloat(x.TotalAmt || 0) }));
            if (arr.length < 500) break; pos += 500;
          }
        }
        qbDocsOk = true;
      } catch (e) { erros.push('QuickBooks: ' + e.message); }
    }
    try {
      const sql = await getSql();
      // v3.224: + qb_txn_id e o fornecedor — com as contas a pagar lidas, sai toda ocorrência ligada a uma (paga ou não) e a que
      // casa com uma conta do mesmo fornecedor no mês; cancelada não é planejado (antes dobrava a "despesa planejada")
      let rows = await sql`SELECT o.id, o.data_prevista, o.valor, o.status, o.qb_txn_id, d.fornecedor, d.descricao FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id WHERE o.data_prevista >= ${ini} AND o.data_prevista <= ${fimPassado} AND o.status <> 'cancelada'`;
      if (qbDocsOk) rows = _agendaSemDuplicarQb(rows.filter(r => !r.qb_txn_id), billsPlan).pendentes;
      // dem_muyzjr88clbc: ocorrência 'lancada' já virou Bill no QuickBooks com vencimento = data prevista — e as Bills acima
      // já foram somadas. Contar as duas dobrava a "despesa planejada" do Dashboard. (Sem QB lido, mantém a ocorrência.)
      rows.filter(r => !(qbDocsOk && r.status === 'lancada')).forEach(r => add(String(r.data_prevista).split('T')[0], 'despesa_planejada', parseFloat(r.valor) || 0));
    } catch (e) { erros.push('despesas programadas: ' + e.message); }
  }
  const lista = meses.map(k => { const r = M[k]; ['receita_planejada', 'receita_real', 'despesa_planejada', 'despesa_real'].forEach(c => r[c] = round(r[c]));
    r.resultado_real = round(r.receita_real - r.despesa_real); r.resultado_planejado = round(r.receita_planejada - r.despesa_planejada); return r; });
  const soma = c => round(lista.reduce((a, r) => a + r[c], 0));
  return { de: ini, ate: fim, meses: lista, erros, saldo_hoje: fd.saldo_hoje ?? null,
    totais: { receita_planejada: soma('receita_planejada'), receita_real: soma('receita_real'), despesa_planejada: soma('despesa_planejada'), despesa_real: soma('despesa_real') } };
}

// v3.93: INDICADOR SOCIAL — % do faturamento destinado a ações sociais (política da Atlantyx: 5%)
//  meta      = faturamento do período (receita da DRE do QuickBooks) × %
//  destinado = despesas do período em contas de doação/social/filantropia/patrocínio social (DRE)
//              + despesas programadas do Atlantyx com categoria/descrição social já pagas no período
// v3.113: tributo/encargo com "social" no nome (Contribuição Social = CSLL, INSS/Previdência Social) não é doação
const RX_SOCIAL_NAO = /contribui[cç][aã]o social|\bcsll\b|previd[eê]ncia|\binss\b|encargos? sociais|seguridade|\bpis\b|\bcofins\b|seguro social/i;
const RX_SOCIAL = /social|doa[cç][aã]o|doa[cç][oõ]es|filantrop|benefic[eê]n|instituto|\bong\b|terceiro setor|responsabilidade social|patroc[ií]nio social|caridade|voluntari/i;
async function indicadorSocial({ data_inicio, data_fim, metodo } = {}) {
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio || hoje.substring(0, 8) + '01', fim = data_fim || hoje;
  const fimReal = fim > hoje ? hoje : fim;
  let pct = 5; try { const c = await configAppGet({ chave: 'social_pct' }); if (c.valor != null && !isNaN(Number(c.valor))) pct = Number(c.valor); } catch (_) {}
  const out = { pct, de: ini, ate: fim, faturamento: null, meta: null, destinado: 0, contas_sociais: [], programado: 0, erro: null };
  if (ini <= fimReal && qbConfigurado()) {
    try {
      const token = await qbToken();
      const dre = await qbPL(ini, fimReal, token, '', _met(metodo));
      const L = extrairLinhasRelatorio(dre);
      out.faturamento = dreResumo(dre).faturamento; // v3.112: mesmo faturamento (competência) do Dashboard e dos KPIs
      // contas de despesa com nome social (linhas de dados — não os totais)
      // só linhas de DESPESA (grupos Expenses/OtherExpenses) — receita de cliente "Instituto X" não é doação
      const _despLabels = new Set(); (function walk(rows, emDesp) { for (const r of rows || []) { const ed = emDesp || r.group === 'Expenses' || r.group === 'OtherExpenses';
        if (r.type === 'Data' && ed) _despLabels.add(r.ColData?.[0]?.value); walk(r.Rows?.Row, ed); } })(dre?.Rows?.Row, false);
      L.filter(l => l.tipo === 'linha' && (_despLabels.size ? _despLabels.has(l.label) : true) && RX_SOCIAL.test(l.label || '') && !RX_SOCIAL_NAO.test(l.label || '') && Number(l.valor)).forEach(l => { out.destinado += Math.abs(Number(l.valor)); out.contas_sociais.push({ conta: l.label, valor: round(Math.abs(Number(l.valor))) }); });
    } catch (e) { out.erro = 'QuickBooks: ' + e.message; }
  } else if (!qbConfigurado()) out.erro = 'QuickBooks não conectado';
  try {
    const sql = await getSql();
    const rows = await sql`SELECT o.valor, o.status, o.data_prevista, d.descricao, d.categoria FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id WHERE o.data_prevista >= ${ini} AND o.data_prevista <= ${fim}`;
    rows.filter(r => RX_SOCIAL.test(`${r.descricao || ''} ${r.categoria || ''}`) && !RX_SOCIAL_NAO.test(`${r.descricao || ''} ${r.categoria || ''}`)).forEach(r => { const v = Math.abs(parseFloat(r.valor) || 0);
      if (r.status === 'paga' && !out.contas_sociais.length) out.destinado += v; else if (r.status !== 'paga' && r.status !== 'cancelada') out.programado += v; });
  } catch (_) {}
  out.destinado = round(out.destinado); out.programado = round(out.programado);
  if (out.faturamento != null) { out.meta = round(out.faturamento * pct / 100); out.saldo_a_destinar = round(Math.max(0, out.meta - out.destinado)); out.atingido_pct = out.meta > 0 ? Math.round(out.destinado / out.meta * 100) : null; out.realizado_pct_faturamento = out.faturamento > 0 ? round(out.destinado / out.faturamento * 100, 2) : null; }
  return out;
}

async function dashboardFinanceiro({ mes, ano, conta_id = null, data_inicio = null, data_fim = null, metodo = null } = {}) {
  // v3.91: período livre (de/até). Sem ele, o mês/ano escolhido.
  const hoje = new Date(_hojeBR() + 'T12:00:00Z'); // v3.113: Brasília
  const a = parseInt(ano) || hoje.getFullYear(), m = parseInt(mes) || (hoje.getMonth() + 1);
  const ini = data_inicio || `${a}-${String(m).padStart(2, '0')}-01`;
  const fim = data_fim || _fimDoMes(`${a}-${String(m).padStart(2, '0')}-01`);
  // gráfico: 2 meses antes do fim do período + o mês + 3 à frente (real de um lado, planejado do outro)
  const f = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const b = new Date(parseInt(fim.substring(0, 4)), parseInt(fim.substring(5, 7)) - 1, 1);
  const i6 = f(new Date(b.getFullYear(), b.getMonth() - 2, 1)), f6 = f(new Date(b.getFullYear(), b.getMonth() + 4, 0));
  const fimDoMes = fim === f(new Date(parseInt(fim.substring(0, 4)), parseInt(fim.substring(5, 7)), 0));
  const dentro = ini >= i6 && fim <= f6 && ini.endsWith('-01') && fimDoMes; // período de meses inteiros dentro da janela → reaproveita o cálculo
  const [ctxR, pvr6R, pvrR, socR] = await Promise.allSettled([
    contextoFinanceiro({ mes: parseInt(fim.substring(5, 7)), ano: parseInt(fim.substring(0, 4)), conta_id, data_inicio: ini, data_fim: fim, metodo }),
    planejadoVsReal({ data_inicio: i6, data_fim: f6, conta_id }),
    dentro ? Promise.resolve(null) : planejadoVsReal({ data_inicio: ini, data_fim: fim, conta_id }),
    indicadorSocial({ data_inicio: ini, data_fim: fim, metodo }),
  ]);
  const _social = socR.status === 'fulfilled' ? socR.value : { erro: socR.reason?.message };
  const ctx = ctxR.status === 'fulfilled' ? ctxR.value : { erro: ctxR.reason?.message };
  ctx.grafico_6m = pvr6R.status === 'fulfilled' ? pvr6R.value : { erro: pvr6R.reason?.message };
  ctx.social = _social;
  if (dentro && ctx.grafico_6m.meses) {
    const ms = ctx.grafico_6m.meses.filter(m => m.mes >= ini.substring(0, 7) && m.mes <= fim.substring(0, 7));
    const soma = c => round(ms.reduce((a, m) => a + (m[c] || 0), 0));
    ctx.planejado_real = { de: ini, ate: fim, meses: ms, erros: ctx.grafico_6m.erros || [], totais: { receita_planejada: soma('receita_planejada'), receita_real: soma('receita_real'), despesa_planejada: soma('despesa_planejada'), despesa_real: soma('despesa_real') } };
  } else ctx.planejado_real = pvrR.status === 'fulfilled' && pvrR.value ? pvrR.value : { erro: pvrR.reason?.message || ctx.grafico_6m.erro || 'sem dados' };
  return { dashboard: ctx, metodo: _met(metodo) === 'Cash' ? 'caixa' : 'competência', gerado_em: new Date().toISOString(), periodo: { de: ini, ate: fim, atual: fim >= hoje.toISOString().split('T')[0] && ini <= hoje.toISOString().split('T')[0] } };
}

// v1.15: diagnóstico do QuickBooks — empresa, realm, contagens e INTERVALO DE DATAS com dados (sandbox costuma ter
// lançamentos em datas antigas → telas com período atual mostram zero)
async function qbDiagnostico() {
  const out = { ok: false, empresa: null, realm: null, sandbox: process.env.QB_SANDBOX === 'true', tokens: null, entidades: {}, contas: [], erros: [] };
  try {
    const t = await qbTokensLer(); out.tokens = t ? { origem: 'banco', atualizado_em: t.atualizado_em, refresh_expira_em: t.refresh_expira_em ? new Date(t.refresh_expira_em).toISOString() : null } : { origem: 'env' };
    const token = await qbToken(); const realm = (t?.realm_id) || process.env.QB_REALM_ID; out.realm = realm;
    try { const ci = await qbFetch(`/companyinfo/${realm}`, token); const c = ci?.CompanyInfo || {}; out.empresa = { nome: c.CompanyName, pais: c.Country, moeda: c.Currency?.value || null, criada_em: c.MetaData?.CreateTime || null }; } catch (e) { out.erros.push('companyinfo: ' + e.message); }
    for (const ent of ['Purchase','Deposit','Invoice','Bill','Payment','JournalEntry','SalesReceipt']) {
      try {
        const cnt = await qbQuery(`select count(*) from ${ent}`, token);
        const first = await qbQuery(`select * from ${ent} orderby TxnDate asc maxresults 1`, token);
        const last = await qbQuery(`select * from ${ent} orderby TxnDate desc maxresults 1`, token);
        const g = r => (r?.QueryResponse?.[ent] || [])[0]?.TxnDate || null;
        out.entidades[ent] = { total: cnt?.QueryResponse?.totalCount ?? null, primeira: g(first), ultima: g(last) };
      } catch (e) { out.entidades[ent] = { erro: e.message.substring(0, 140) }; }
    }
    try { const ac = await qbQuery(`select * from Account where AccountType in ('Bank','Credit Card') maxresults 20`, token); out.contas = (ac?.QueryResponse?.Account || []).map(a => ({ nome: a.Name, tipo: a.AccountType, saldo: a.CurrentBalance, moeda: a.CurrencyRef?.value })); } catch (e) { out.erros.push('accounts: ' + e.message); }
    const datas = Object.values(out.entidades).flatMap(e => [e.primeira, e.ultima]).filter(Boolean).sort();
    out.intervalo_dados = datas.length ? { de: datas[0], ate: datas[datas.length - 1] } : null;
    out.ok = true;
  } catch (e) { out.erros.push(e.message); }
  return { diagnostico: out };
}
// ═══════════════════════════════════════════════════════════════════════════
// v1.24: RELATÓRIO DIÁRIO DE PAGAMENTOS POR E-MAIL
// Enviado VIA atlanteambr@gmail.com (SMTP do Gmail, mesma senha de app já usada
// para ler as notas fiscais) para financeiro@atlanteam.com.br e contato@atlanteam.com.br
// ═══════════════════════════════════════════════════════════════════════════
// v3.130: financeiro, contato e o CTO (Julio) recebem sempre — mesmo que RELATORIO_PAGAMENTOS_PARA esteja definida no Vercel
const DEST_RELATORIO = [...new Set([...(process.env.RELATORIO_PAGAMENTOS_PARA || '').split(','), 'financeiro@atlanteam.com.br', 'contato@atlanteam.com.br', 'julio.castro@atlanteam.com.br']
  .map(s => s.trim().toLowerCase()).filter(Boolean))];

async function pagamentosDoDiaEPendentes() {
  const sql = await getSql();
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const inicioMes = hoje.substring(0, 8) + '01';
  const fimMes = new Date(new Date(hoje).getFullYear(), new Date(hoje).getMonth() + 1, 0).toISOString().split('T')[0];

  // 1. Despesas do Atlantyx com vencimento HOJE
  // v3.163: só as não pagas e não canceladas (antes a cancelada aparecia como pendente no e-mail e no dashboard)
  let doDia = await sql`SELECT o.*, d.descricao AS desp_desc, d.categoria AS desp_cat, d.fornecedor AS desp_forn
    FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
    WHERE o.data_prevista = ${hoje} AND o.status NOT IN ('paga', 'cancelada') ORDER BY o.valor DESC`;

  // 2. Pendentes do MÊS (não pagas, vencimento dentro do mês corrente) — inclui atrasadas do mês
  let pendentesMes = await sql`SELECT o.*, d.descricao AS desp_desc, d.categoria AS desp_cat, d.fornecedor AS desp_forn
    FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
    WHERE o.status NOT IN ('paga', 'cancelada') AND o.data_prevista >= ${inicioMes} AND o.data_prevista <= ${fimMes}
    ORDER BY o.data_prevista ASC`;

  // 3. Contas a pagar do QuickBooks (Bills em aberto) — mesmo período
  let qbHoje = [], qbMes = [], qbErro = null, billsTodas = null;
  if (qbConfigurado()) {
    try {
      const token = await qbToken();
      // v3.163: lê todas as Bills do mês (abertas e pagas) — a paga também prova que a despesa da Agenda já está no QuickBooks
      const data = await qbQuery(`select * from Bill where DueDate >= '${inicioMes}' and DueDate <= '${fimMes}' maxresults 500`, token);
      billsTodas = (data?.QueryResponse?.Bill || []).map(b => ({ data: b.DueDate || b.TxnDate, fornecedor: b.VendorRef?.name || '', valor: parseFloat(b.TotalAmt || 0) }));
      let bills = (data?.QueryResponse?.Bill || []).filter(b => parseFloat(b.Balance ?? 0) > 0).map(b => ({
        descricao: (b.VendorRef?.name || 'Fornecedor') + (b.DocNumber ? ' · ' + b.DocNumber : ''),
        fornecedor: b.VendorRef?.name || '', categoria: 'QuickBooks · Conta a pagar',
        data_prevista: b.DueDate || b.TxnDate, valor: parseFloat(b.Balance ?? b.TotalAmt ?? 0), fonte: 'quickbooks', qb_url: _qbUrlTxn('conta:' + b.Id), bill_id: b.Id,
      }));
      // v3.217: Bill vencida já paga no extrato (lançada como despesa avulsa) não é atraso — nem alerta de WhatsApp
      try { const jp = await _billsPagasPorFora(bills.map(b => ({ id: b.bill_id, data: b.data_prevista, valor: b.valor, fornecedor: b.fornecedor, descricao: b.descricao })), { timeoutMs: 5000 });
        if (jp.size) bills = bills.filter(b => !jp.has(_bpfId(b.bill_id))); } catch (_) {}
      qbMes = bills;
      qbHoje = bills.filter(b => String(b.data_prevista).split('T')[0] === hoje);
    } catch (e) { qbErro = e.message; }
  }

  // v3.163: regra única — o que já existe no QuickBooks vale pelo QuickBooks; o que só está na Agenda vale pela Agenda
  if (billsTodas) { doDia = _agendaSemDuplicarQb(doDia, billsTodas).pendentes; pendentesMes = _agendaSemDuplicarQb(pendentesMes, billsTodas).pendentes; }
  const norm = r => ({ descricao: r.desp_desc || r.descricao || 'Despesa', fornecedor: r.desp_forn || r.fornecedor || '',
    categoria: r.desp_cat || r.categoria || '', data: String(r.data_prevista).split('T')[0],
    valor: parseFloat(r.valor) || 0, status: r.status || 'prevista', fonte: r.fonte || 'atlantyx', qb_url: r.qb_url || null, id: r.bill_id ? 'qb_' + r.bill_id : (r.id || null) });

  const listaDia = [...doDia.map(norm), ...qbHoje.map(norm)].sort((a, b) => b.valor - a.valor);
  const listaMes = [...pendentesMes.map(norm), ...qbMes.map(norm)]
    .filter(x => !(x.fonte === 'quickbooks' && x.data === hoje && listaDia.some(d => d.fonte === 'quickbooks' && d.descricao === x.descricao)))
    .sort((a, b) => a.data.localeCompare(b.data));

  const soma = l => Math.round(l.reduce((s, x) => s + x.valor, 0) * 100) / 100;
  const atrasadas = listaMes.filter(x => x.data < hoje);
  return { hoje, inicioMes, fimMes, listaDia, listaMes, atrasadas,
    total_dia: soma(listaDia), total_mes_pendente: soma(listaMes), total_atrasado: soma(atrasadas), qb_erro: qbErro };
}

// v3.128: seções novas do e-mail — índice no topo, termos, pagamentos (duplicados e pagos) e vendas faturadas
function _htmlRelatorioExtra(d) {
  const brl = v => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dt = s => s ? String(s).substring(0, 10).split('-').reverse().join('/') : '—';
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const soma = l => (l || []).reduce((s, x) => s + (x.valor || 0), 0);
  const td = (v, o = '') => `<td style="padding:6px 8px;border-bottom:1px solid #e4e8f2;font-size:12px;${o}">${v}</td>`;
  const th = c => `<tr style="background:#eef1f8;color:#3a4560;">${c.map(x => `<th style="padding:6px 8px;text-align:${/valor|dias/i.test(x) ? 'right' : 'left'};font-size:10.5px;text-transform:uppercase;">${x}</th>`).join('')}</tr>`;
  const bloco = (ico, titulo, cor, lista, cab, linha, vazio, nota) => `<h3 style="font-size:13.5px;color:#17224a;margin:20px 0 6px;border-left:4px solid ${cor};padding-left:8px;">${ico} ${titulo} <span style="color:#8a93a8;font-weight:normal;">· ${(lista || []).length} · ${brl(soma(lista))}</span></h3>`
    + (nota ? `<div style="font-size:11.5px;color:#5a6478;margin:0 0 6px 12px;">${nota}</div>` : '')
    + ((lista || []).length ? `<table style="width:100%;border-collapse:collapse;">${th(cab)}${lista.slice(0, 40).map(linha).join('')}${lista.length > 40 ? `<tr><td colspan="${cab.length}" style="padding:6px 8px;font-size:11px;color:#8a93a8;">+ ${lista.length - 40} item(ns) — veja no sistema</td></tr>` : ''}</table>` : `<p style="color:#1FB287;font-size:12px;margin:4px 0 0 12px;">✓ ${vazio}</p>`);
  const T = d.termos || {}, V = d.vendas || {}, X = d.pagx || {};
  // v3.142: links diretos — termo abre no Kanban de Faturamento do Atlantyx; lançamento abre no QuickBooks
  const uTermo = t => d.app_url && t?.id ? `${d.app_url}/?tela=s3fatkanban&termo=${encodeURIComponent(t.id)}` : null;
  const aLink = (url, txt, cor = '#1A3A8F') => url ? `<a href="${url}" style="color:${cor};text-decoration:underline;">${txt}</a>` : txt;
  const uLanc = x => x?.qb_url || (x?.fonte !== 'quickbooks' && d.app_url ? `${d.app_url}/?tela=s3agenda` : null);
  const etapa = { elaboracao: 'Elaboração', aprovacao: 'Aprovação', emissao_nf: 'Emissão de NF', envio_nf: 'Envio de NF', pagamento: 'Pagamento', pago: 'Pago' };
  // v3.196: prazo da ETAPA do funil — margem em dias ou há quanto tempo estourou (limite acumulado desde a data-base)
  const etapaCel = t => { const p = t.prazo_etapa; const nome = etapa[t.status] || t.status; if (!p) return nome;
    const cor = p.estourado ? '#D64545' : p.margem <= 2 ? '#E0A422' : '#1FB287';
    return nome + `<br><span style="font-size:11px;color:${cor};${p.estourado ? 'font-weight:bold;' : ''}" title="Limite da etapa: até o ${p.limite_dias}º dia desde a data-base do termo (hoje: ${p.decorridos}º dia)">${p.estourado ? '⚠ ' : '⏱ '}${p.texto}</span>`; };
  const lT = (extra) => t => `<tr>${td(`<b>${aLink(uTermo(t), esc(t.numero || '—'))}</b>`)}${td(esc(t.projeto) + '<br><span style="color:#8a93a8;font-size:11px;">' + esc(t.cliente) + ' · ' + esc(t.periodo) + '</span>')}${td(etapaCel(t))}${td(t.dias != null ? t.dias + ' dias' : '—', 'text-align:right;' + (t.dias >= PRAZO_TERMO_DIAS ? 'color:#D64545;font-weight:bold;' : ''))}${td(extra ? extra(t) : '')}${td(brl(t.valor), 'text-align:right;font-family:monospace;white-space:nowrap;')}</tr>`;
  const cabT = (x) => ['Termo', 'Projeto / cliente', 'Etapa · prazo da etapa', 'Dias', x || '', 'Valor'];
  const lF = f => `<tr>${td(`<a href="${f.qb_url}" style="color:#1A3A8F;">${esc(f.doc || f.id)}</a>`)}${td(esc(f.cliente))}${td(dt(f.vencimento))}${td(f.dias_atraso ? f.dias_atraso + ' dias' : '—', 'text-align:right;' + (f.dias_atraso > 30 ? 'color:#D64545;font-weight:bold;' : ''))}${td(f.termo ? aLink(uTermo({ id: f.termo_id }), esc(f.termo)) + (f.nf ? ' · NF ' + esc(f.nf) : ' · <span style="color:#E0A422;">sem NF</span>') : '<span style="color:#E0A422;">sem termo</span>')}${td(brl(f.valor), 'text-align:right;font-family:monospace;white-space:nowrap;')}</tr>`;
  const cabF = ['Fatura', 'Cliente', 'Vencimento', 'Dias de atraso', 'Termo / NF', 'Valor em aberto'];
  const lP = x => `<tr>${td(dt(x.data))}${td(aLink(uLanc(x), esc(x.descricao)) + (x.fornecedor && !String(x.descricao).includes(x.fornecedor) ? '<br><span style="color:#8a93a8;font-size:11px;">' + esc(x.fornecedor) + '</span>' : ''))}${td(esc(x.categoria) + (x.fonte === 'quickbooks' ? ' <span style="color:#1FB287;">(QB)</span>' : ''))}${td(brl(x.valor), 'text-align:right;font-family:monospace;white-space:nowrap;')}</tr>`;
  const idx = [['Termos com pendência', T.criticos], ['Termos em atraso', T.em_atraso], ['Termos a confirmar recebimento pelo cliente', T.a_confirmar_cpfl], ['Faturas vencidas', V.atraso], ['Pagamentos em atraso', d.atrasadas], ['Possíveis duplicados', X.duplicados]];
  const resumo = `<table style="width:100%;border-collapse:collapse;margin:22px 0 4px;"><tr>${idx.map(([t, l]) => { const n = (l || []).length; return `<td style="padding:8px;background:${n ? '#FDEDED' : '#EAFBF5'};border-radius:6px;border:3px solid #fff;"><div style="font-size:10px;color:#5a6478;text-transform:uppercase;">${t}</div><div style="font-size:17px;font-weight:bold;color:${n ? '#D64545' : '#1FB287'};">${n}</div><div style="font-size:10.5px;color:#8a93a8;">${brl(t === 'Possíveis duplicados' ? soma(l) : soma(l))}</div></td>`; }).join('')}</tr></table>`;
  if (d._soResumo) return resumo;
  const C = T.criticos || [];
  const urgente = C.length ? `<div style="background:#FDEDED;border:2px solid #D64545;border-radius:8px;padding:12px 14px;margin:10px 0 14px;">
      <div style="font-size:14.5px;font-weight:bold;color:#B42318;">🚨 URGENTE — ${C.length} termo(s) com pendência · ${brl(soma(C))}</div>
      <div style="font-size:12.5px;color:#7A271A;margin:4px 0 8px;">Preencher o que falta no sistema e tomar providências <b>hoje</b> com o <b>Julio (CTO)</b> e os <b>GPs</b> junto ao cliente: emitir/registrar as notas, completar o termo e obter a data de pagamento — ou cobrar o pagamento vencido. Os GPs e o CTO recebem este alerta diariamente.</div>
      <table style="width:100%;border-collapse:collapse;">${th(['Termo', 'Projeto / cliente', 'Etapa · prazo da etapa', 'O que falta / problema', 'Valor'])}${C.map(t => `<tr style="background:#fff5f5;">${td(`<b style="color:#B42318;">${aLink(uTermo(t), esc(t.numero || '—'), '#B42318')}</b>`)}${td(esc(t.projeto) + '<br><span style="color:#8a93a8;font-size:11px;">' + esc(t.cliente) + ' · ' + esc(t.periodo) + '</span>')}${td(etapaCel(t))}${td('<span style="color:#B42318;font-weight:bold;">' + t.pendencias.map(p => esc(p.texto) + (p.empresas?.length ? ' (' + p.empresas.map(esc).join(', ') + ')' : '')).join('<br>') + '</span>')}${td(brl(t.valor), 'text-align:right;font-family:monospace;white-space:nowrap;')}</tr>`).join('')}</table></div>` : '';
  return `<h2 style="font-size:15px;color:#17224a;border-bottom:2px solid #1A3A8F;padding-bottom:5px;margin-top:26px;">📄 Termos de faturamento</h2>`
    + `<div style="font-size:11px;color:#5a6478;margin:4px 0 2px;">⏱ Prazo por etapa (dias corridos desde a data do termo/inclusão): Elaboração até o 3º dia · Aprovação até o 10º · Emissão de NF até o 15º · Envio de NF até o 20º · Pagamento até o 35º. <span style="color:#1FB287;">verde</span> = com folga · <span style="color:#E0A422;">amarelo</span> = 2 dias ou menos · <span style="color:#D64545;">vermelho</span> = estourado.</div>`
    + urgente
    + (T.erro ? `<p style="color:#E0A422;font-size:12px;">⚠ Não consegui ler os termos: ${esc(T.erro)}</p>` : '')
    + bloco('⏰', 'Termos em atraso (' + PRAZO_TERMO_DIAS + '+ dias sem pagamento)', '#D64545', T.em_atraso, cabT('Previsão CPFL'), lT(t => t.previsao ? dt(t.previsao) : '—'), 'Nenhum termo em atraso.')
    + bloco('🏢', 'Termos a confirmar recebimento do pagamento pelo cliente', '#E0A422', T.a_confirmar_cpfl, cabT(''), lT(), 'Todos os termos em pagamento têm o recebimento confirmado pelo cliente.', 'Termos na etapa Pagamento em que o cliente ainda não confirmou o recebimento das notas e a programação do pagamento.')
    + bloco('✍', 'Termos pendentes de aprovação', '#4F7CFF', T.pendentes_aprovacao, cabT(''), lT(), 'Nenhum termo aguardando aprovação.', 'Termos em elaboração ou aguardando aprovação do cliente.')
    + bloco('🧾', 'Termos com rateio sem nota', '#E0A422', T.rateio_sem_nota, cabT('Empresas sem NF'), lT(t => t.sem_nota.map(e => esc(e.empresa) + ' (' + brl(e.valor) + ')').join('<br>')), 'Todas as empresas dos rateios já têm nota.', 'Termos já em emissão/envio/pagamento em que alguma empresa do rateio ainda não tem número de nota fiscal.')
    + bloco('💳', 'Termos com pagamento pendente', '#4F7CFF', T.pagamento_pendente, cabT('Recebimento pelo cliente'), lT(t => t.cpfl_confirmado ? '✓ confirmado' + (t.previsao ? ' · prev. ' + dt(t.previsao) : '') : '<span style="color:#E0A422;">a confirmar</span>'), 'Nenhum termo aguardando pagamento.')
    + bloco('📌', 'Termos não pagos (todas as etapas)', '#8a93a8', T.nao_pagos, cabT(''), lT(), 'Todos os termos estão pagos.')
    + `<h2 style="font-size:15px;color:#17224a;border-bottom:2px solid #E0A422;padding-bottom:5px;margin-top:28px;">💰 Pagamentos — situação do mês</h2>`
    + bloco('⚠', 'Pagamentos em atraso neste mês', '#D64545', d.atrasadas, ['Vencimento', 'Descrição', 'Categoria', 'Valor'], lP, 'Nenhum pagamento em atraso neste mês.', 'Vencidos de meses anteriores: Dashboard → Financeiro → Vencidos em aberto.')
    + bloco('⧉', 'Possíveis pagamentos duplicados', '#D64545', (X.duplicados || []).map(x => ({ ...x, valor: x.valor })), ['Lançamento 1', 'Lançamento 2', 'Situação', 'Valor'],
      x => `<tr>${td(aLink(uLanc(x.a), esc(x.a.descricao)) + '<br><span style="color:#8a93a8;font-size:11px;">' + dt(x.a.data) + ' · ' + (x.a.fonte === 'quickbooks' ? 'QuickBooks' : 'Atlantyx') + '</span>')}${td(aLink(uLanc(x.b), esc(x.b.descricao)) + '<br><span style="color:#8a93a8;font-size:11px;">' + dt(x.b.data) + ' · ' + (x.b.fonte === 'quickbooks' ? 'QuickBooks' : 'Atlantyx') + '</span>')}${td(x.a.situacao + ' / ' + x.b.situacao)}${td(brl(x.valor), 'text-align:right;font-family:monospace;')}</tr>`,
      'Nenhum lançamento com mesmo fornecedor e valor em até 5 dias.', 'Mesmo fornecedor/descrição e mesmo valor com até 5 dias de diferença — confira antes de pagar.')
    + bloco('⏳', 'Pagamentos pendentes do mês', '#E0A422', d.listaMes.filter(x => x.data >= d.hoje), ['Vencimento', 'Descrição', 'Categoria', 'Valor'], lP, 'Nenhum pagamento pendente a vencer no mês.')
    + bloco('✅', 'Pagamentos feitos no mês', '#1FB287', X.pagos_mes, ['Data', 'Descrição', 'Categoria', 'Valor'], lP, 'Nenhum pagamento registrado no mês.', X.erro_qb ? '⚠ QuickBooks: ' + esc(X.erro_qb) : null)
    + `<h2 style="font-size:15px;color:#17224a;border-bottom:2px solid #1FB287;padding-bottom:5px;margin-top:28px;">🧾 Vendas faturadas (QuickBooks)</h2>`
    + (V.erro ? `<p style="color:#E0A422;font-size:12px;">⚠ ${esc(V.erro)}</p>` : '')
    + bloco('⏰', 'Faturas em atraso não pagas', '#D64545', V.atraso, cabF, lF, 'Nenhuma fatura vencida.')
    + bloco('📅', 'Faturas em dia não pagas (a vencer)', '#4F7CFF', V.em_dia, cabF, lF, 'Nenhuma fatura a vencer.')
    + bloco('❓', 'Faturas sem nota ou termo correspondente', '#E0A422', V.sem_termo, cabF, lF, 'Todas as faturas em aberto têm termo e nota.', 'Faturas em aberto que não estão ligadas a um termo de faturamento ou cujo termo ainda não tem número de NF.')
    + bloco('✅', 'Faturas pagas no mês', '#1FB287', V.pagas_mes, ['Fatura', 'Cliente', 'Pago em', 'Vencimento', 'Situação', 'Valor'],
      f => `<tr>${td(`<a href="${f.qb_url}" style="color:#1A3A8F;">${esc(f.doc)}</a>`)}${td(esc(f.cliente))}${td(dt(f.pago_em))}${td(dt(f.vencimento))}${td(f.dias_atraso ? '<span style="color:#E0A422;">pago com ' + f.dias_atraso + ' dias de atraso</span>' : '<span style="color:#1FB287;">em dia</span>')}${td(brl(f.valor), 'text-align:right;font-family:monospace;white-space:nowrap;')}</tr>`,
      'Nenhum recebimento de fatura no mês.')
    // v3.211: receitas previstas da Agenda de Receitas (sem fatura ainda) — próximos 30 dias e previsões atrasadas
    + (d.receitas ? `<h2 style="font-size:15px;color:#17224a;border-bottom:2px solid #7B61FF;padding-bottom:5px;margin-top:28px;">📅 Receitas previstas — Agenda de Receitas</h2>`
      + (d.receitas.erro ? `<p style="color:#E0A422;font-size:12px;">⚠ ${esc(d.receitas.erro)}</p>` : '')
      + bloco('⚠', 'Previsões vencidas sem fatura no QuickBooks', '#D64545', d.receitas.atrasadas || [], ['Previsto para', 'Cliente / projeto', 'Origem', 'Valor'], o => `<tr>${td(dt(o.data_prevista || o.data))}${td(esc(o.cliente) + '<br><span style="color:#8a93a8;font-size:11px;">' + esc(o.descricao) + (o.projeto ? ' · ' + esc(o.projeto) : '') + '</span>')}${td({ marco: 'Marco', sustentacao: 'Sustentação', manual: 'Agenda' }[o.origem] || o.origem)}${td(brl(o.valor), 'text-align:right;')}</tr>`, 'Nenhuma previsão vencida sem fatura.', 'Receita que já deveria ter sido faturada: emita a fatura no QuickBooks ou ajuste a data/valor na Agenda de Receitas.')
      + bloco('📆', 'A faturar nos próximos 30 dias', '#7B61FF', d.receitas.proximas || [], ['Previsto para', 'Cliente / projeto', 'Origem', 'Valor'], o => `<tr>${td(dt(o.data))}${td(esc(o.cliente) + '<br><span style="color:#8a93a8;font-size:11px;">' + esc(o.descricao) + (o.projeto ? ' · ' + esc(o.projeto) : '') + '</span>')}${td({ marco: 'Marco', sustentacao: 'Sustentação', manual: 'Agenda' }[o.origem] || o.origem)}${td(brl(o.valor), 'text-align:right;')}</tr>`, 'Nenhuma receita prevista nos próximos 30 dias.') : '')
    + (d.app_url ? `<p style="margin-top:18px;"><a href="${d.app_url}" style="background:#1A3A8F;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none;font-size:12.5px;">Abrir o Atlantyx OS</a></p>` : '');
}
function _htmlRelatorioPagamentos(d) {
  const brl = v => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dataBR = s => String(s || '').split('-').reverse().join('/');
  const linha = (x, destacarAtraso) => `<tr${destacarAtraso && x.data < d.hoje ? ' style="background:#fdeded;"' : ''}>
    <td style="padding:7px 9px;border-bottom:1px solid #e4e8f2;font-family:monospace;white-space:nowrap;">${dataBR(x.data)}${destacarAtraso && x.data < d.hoje ? ' <span style="color:#c0392b;font-weight:bold;">⚠</span>' : ''}</td>
    <td style="padding:7px 9px;border-bottom:1px solid #e4e8f2;">${x.qb_url ? `<a href="${x.qb_url}" style="color:#1A3A8F;text-decoration:underline;">${x.descricao}</a>` : d.app_url && x.fonte !== 'quickbooks' ? `<a href="${d.app_url}/?tela=s3agenda" style="color:#1A3A8F;text-decoration:underline;">${x.descricao}</a>` : x.descricao}${x.fornecedor ? '<br><span style="color:#8a93a8;font-size:11px;">' + x.fornecedor + '</span>' : ''}</td>
    <td style="padding:7px 9px;border-bottom:1px solid #e4e8f2;color:#5a6478;font-size:11px;">${x.categoria}${x.fonte === 'quickbooks' ? ' <span style="color:#1FB287;">(QB)</span>' : ''}</td>
    <td style="padding:7px 9px;border-bottom:1px solid #e4e8f2;text-align:right;font-family:monospace;white-space:nowrap;">${brl(x.valor)}</td>
    <td style="padding:7px 9px;border-bottom:1px solid #e4e8f2;font-size:11px;">${x.status === 'paga' ? '✅ paga' : x.status === 'lancada' ? '📤 lançada' : '⏳ prevista'}</td></tr>`;
  const cab = `<tr style="background:#1A3A8F;color:#fff;"><th style="padding:7px 9px;text-align:left;font-size:11px;">VENCIMENTO</th><th style="padding:7px 9px;text-align:left;font-size:11px;">DESCRIÇÃO</th><th style="padding:7px 9px;text-align:left;font-size:11px;">CATEGORIA</th><th style="padding:7px 9px;text-align:right;font-size:11px;">VALOR</th><th style="padding:7px 9px;text-align:left;font-size:11px;">STATUS</th></tr>`;
  // v1.24: <meta charset> é obrigatório — sem ele, acentos chegam corrompidos ("MÊS" vira "MÃŠS") no e-mail
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;padding:0;background:#f4f6fb;"><div style="font-family:Arial,Helvetica,sans-serif;color:#1c2333;max-width:820px;">
  <div style="background:linear-gradient(135deg,#0B1226,#1A3A8F);color:#fff;padding:18px 22px;border-radius:10px 10px 0 0;">
    <div style="font-size:12px;letter-spacing:2px;color:#8fb0ff;">ATLANTYX OS · FINANCEIRO</div>
    <div style="font-size:21px;font-weight:bold;margin-top:4px;">Relatório financeiro de ${dataBR(d.hoje)}</div>
    <div style="font-size:12px;color:#c9d6ff;margin-top:3px;">Pagamentos · termos de faturamento · vendas faturadas</div>
  </div>
  <div style="border:1px solid #e4e8f2;border-top:none;padding:18px 22px;border-radius:0 0 10px 10px;">
    <div style="display:block;margin-bottom:18px;">
      <table style="width:100%;border-collapse:collapse;"><tr>
        <td style="padding:10px;background:#EEF3FF;border-radius:8px;width:33%;"><div style="font-size:11px;color:#5a6478;">A PAGAR HOJE</div><div style="font-size:19px;font-weight:bold;color:#1A3A8F;">${brl(d.total_dia)}</div><div style="font-size:11px;color:#8a93a8;">${d.listaDia.length} lançamento(s)</div></td>
        <td style="width:8px;"></td>
        <td style="padding:10px;background:#FFF8E8;border-radius:8px;width:33%;"><div style="font-size:11px;color:#5a6478;">PENDENTE NO MÊS</div><div style="font-size:19px;font-weight:bold;color:#E0A422;">${brl(d.total_mes_pendente)}</div><div style="font-size:11px;color:#8a93a8;">${d.listaMes.length} lançamento(s)</div></td>
        <td style="width:8px;"></td>
        <td style="padding:10px;background:${d.total_atrasado > 0 ? '#FDEDED' : '#EAFBF5'};border-radius:8px;width:33%;"><div style="font-size:11px;color:#5a6478;">EM ATRASO</div><div style="font-size:19px;font-weight:bold;color:${d.total_atrasado > 0 ? '#D64545' : '#1FB287'};">${brl(d.total_atrasado)}</div><div style="font-size:11px;color:#8a93a8;">${d.atrasadas.length} vencida(s)</div></td>
      </tr></table>
    </div>

    ${d.termos ? _htmlRelatorioExtra({ ...d, _soResumo: true }) : ''}
    <h2 style="font-size:15px;color:#17224a;border-bottom:2px solid #4F7CFF;padding-bottom:5px;">💰 Pagamentos de hoje (${dataBR(d.hoje)})</h2>
    ${d.listaDia.length ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">${cab}${d.listaDia.map(x => linha(x, false)).join('')}
      <tr style="background:#f7f9fe;font-weight:bold;"><td colspan="3" style="padding:8px 9px;">TOTAL DO DIA</td><td style="padding:8px 9px;text-align:right;font-family:monospace;">${brl(d.total_dia)}</td><td></td></tr></table>`
      : '<p style="color:#5a6478;font-size:13px;padding:10px 0;">Nenhum pagamento com vencimento hoje. 🎉</p>'}

    <h2 style="font-size:15px;color:#17224a;border-bottom:2px solid #E0A422;padding-bottom:5px;margin-top:26px;">📅 Pendentes do mês (até ${dataBR(d.fimMes)})</h2>
    ${d.atrasadas.length ? `<div style="background:#FDEDED;border-left:4px solid #D64545;padding:9px 12px;font-size:13px;margin-bottom:10px;"><b>⚠ ${d.atrasadas.length} pagamento(s) em atraso</b> — total ${brl(d.total_atrasado)} (destacados em vermelho abaixo)</div>` : ''}
    ${d.listaMes.length ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">${cab}${d.listaMes.map(x => linha(x, true)).join('')}
      <tr style="background:#f7f9fe;font-weight:bold;"><td colspan="3" style="padding:8px 9px;">TOTAL PENDENTE NO MÊS</td><td style="padding:8px 9px;text-align:right;font-family:monospace;">${brl(d.total_mes_pendente)}</td><td></td></tr></table>`
      : '<p style="color:#5a6478;font-size:13px;padding:10px 0;">Nenhum pagamento pendente no mês.</p>'}

    ${d.termos ? _htmlRelatorioExtra(d) : ''}
    ${d.qb_erro ? `<p style="color:#E0A422;font-size:12px;margin-top:14px;">⚠ Não foi possível consultar o QuickBooks nesta execução (${d.qb_erro}) — a lista pode estar incompleta.</p>` : ''}
    <p style="color:#8a93a8;font-size:11px;margin-top:20px;border-top:1px solid #e4e8f2;padding-top:10px;">
      Enviado automaticamente pelo Atlantyx OS · Pagamentos: despesas programadas do sistema e contas a pagar do QuickBooks · Termos: Kanban de Faturamento (prazo de ${PRAZO_TERMO_DIAS} dias a partir da data do termo ou da inclusão) · Vendas: faturas do QuickBooks.
    </p>
  </div></div></body></html>`;
}

// Envio via SMTP do Gmail (atlanteambr@gmail.com) — reaproveita a senha de app já
// configurada em EMAIL_IMAP_PASS. Cai para o Resend se o nodemailer não estiver instalado.
// v3.147: `ical` (texto .ics) vira convite de calendário de verdade (Gmail/Outlook mostram Aceitar/Recusar); `anexos` = [{ filename, content, contentType }]
export async function enviarEmailGmail({ para, assunto, html, remetente, ical, anexos }) {
  const user = (process.env.EMAIL_SMTP_USER || process.env.EMAIL_IMAP_USER) || 'atlanteambr@gmail.com';
  const pass = process.env.EMAIL_SMTP_PASS || process.env.EMAIL_IMAP_PASS;
  const trilha = []; // v1.25.1: registra CADA tentativa, para o erro nunca ser silencioso
  let nodemailer = null;
  try { const m = await import('nodemailer'); nodemailer = m.default || m; trilha.push('nodemailer: instalado'); }
  catch (e) { trilha.push('nodemailer: NÃO instalado (' + e.message.substring(0, 60) + ')'); }
  trilha.push('senha SMTP: ' + (pass ? 'configurada (' + pass.length + ' caracteres)' : 'AUSENTE'));

  if (nodemailer && pass) {
    try {
      const transporter = nodemailer.createTransport(_smtpConfig(user, pass));
      // verify() falha rápido e com mensagem clara se a credencial estiver errada
      try { await transporter.verify(); trilha.push('SMTP Gmail: autenticação OK'); }
      catch (eV) { trilha.push('SMTP Gmail: autenticação FALHOU — ' + eV.message.substring(0, 120)); throw eV; }
      const info = await transporter.sendMail({ from: `${remetente || 'Atlantyx OS Financeiro'} <${user}>`, to: para.join(', '), subject: assunto, html,
        ...(ical ? { icalEvent: { method: (String(ical).match(/^METHOD:(\w+)/m) || [])[1] || 'REQUEST', filename: 'convite.ics', content: ical } } : {}), ...(anexos?.length ? { attachments: anexos } : {}) });
      trilha.push('SMTP Gmail: aceito pelo servidor · destinatários aceitos: ' + JSON.stringify(info.accepted || []) + (info.rejected?.length ? ' · REJEITADOS: ' + JSON.stringify(info.rejected) : ''));
      return { via: 'gmail-smtp', de: user, id: info.messageId, aceitos: info.accepted, rejeitados: info.rejected, resposta_servidor: info.response, trilha };
    } catch (eSmtp) {
      trilha.push('→ caindo para o Resend porque o SMTP falhou');
      const key0 = process.env.RESEND_API_KEY;
      if (!key0) { const err = new Error('Envio pelo Gmail falhou: ' + eSmtp.message); err.trilha = trilha;
        err.hint = /invalid login|username and password|BadCredentials/i.test(eSmtp.message)
          ? 'A senha de app do Gmail parece inválida. Gere uma nova em myaccount.google.com/apppasswords (precisa de verificação em 2 etapas ativada) e cole em EMAIL_IMAP_PASS SEM espaços.'
          : 'Verifique EMAIL_IMAP_USER/EMAIL_IMAP_PASS no Vercel e refaça o Redeploy.';
        throw err; }
    }
  }
  // Reserva: Resend
  const key = process.env.RESEND_API_KEY;
  if (!key) { const err = new Error('Não foi possível enviar: nodemailer ausente ou senha não configurada, e sem RESEND_API_KEY de reserva.'); err.trilha = trilha;
    err.hint = 'Confirme que o package.json tem "nodemailer" nas dependencies (e que o deploy rodou depois disso) e que EMAIL_IMAP_PASS está preenchida no Vercel.'; throw err; }
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.RESEND_FROM || 'Atlantyx <noreply@atlantyx.com.br>', to: para, subject: assunto, html,
      ...((ical || anexos?.length) ? { attachments: [...(ical ? [{ filename: 'convite.ics', content: Buffer.from(ical).toString('base64'), content_type: 'text/calendar; method=REQUEST' }] : []), ...(anexos || []).map(a => ({ filename: a.filename, content: Buffer.from(a.content).toString('base64'), content_type: a.contentType }))] } : {}) }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    // v1.25.1: mostrar o MOTIVO do Resend (antes era só "HTTP 4xx", inútil para diagnosticar)
    trilha.push('Resend: HTTP ' + r.status + ' — ' + (d.message || d.error || JSON.stringify(d).substring(0, 150)));
    const err = new Error('Resend recusou: ' + (d.message || d.name || ('HTTP ' + r.status)));
    err.trilha = trilha;
    if (/domain is not verified|from/i.test(JSON.stringify(d))) err.hint = 'O domínio do remetente (RESEND_FROM) não está verificado no Resend. Verifique o domínio no painel do Resend ou instale o nodemailer para enviar pelo Gmail.';
    throw err;
  }
  trilha.push('Resend: aceito, id ' + d.id);
  return { via: 'resend', de: process.env.RESEND_FROM, id: d.id, trilha, aviso: 'enviado pelo Resend (não pelo Gmail) — instale o nodemailer para sair de atlanteambr@gmail.com' };
}

// v1.25.1: diagnóstico de e-mail — diz exatamente o que está configurado e testa o envio
async function emailDiagnostico({ para } = {}) {
  const out = { nodemailer_instalado: false, senha_configurada: false, usuario: (process.env.EMAIL_SMTP_USER || process.env.EMAIL_IMAP_USER) || 'atlanteambr@gmail.com',
    resend_configurado: !!process.env.RESEND_API_KEY, resend_from: process.env.RESEND_FROM || null, destinatarios_padrao: DEST_RELATORIO, etapas: [] };
  try { await import('nodemailer'); out.nodemailer_instalado = true; out.etapas.push('✓ Pacote nodemailer instalado'); }
  catch (e) { out.etapas.push('✗ Pacote nodemailer NÃO instalado — adicione "nodemailer" nas dependencies do package.json e faça novo deploy'); }
  const pass = process.env.EMAIL_SMTP_PASS || process.env.EMAIL_IMAP_PASS;
  out.senha_configurada = !!pass;
  out.etapas.push(pass ? `✓ Senha de app configurada (${pass.length} caracteres${pass.includes(' ') ? ' — ⚠ contém espaços, remova-os!' : ''})` : '✗ EMAIL_IMAP_PASS não configurada no Vercel');
  if (out.nodemailer_instalado && pass) {
    try {
      const m = await import('nodemailer'); const nm = m.default || m;
      const t = nm.createTransport(_smtpConfig(out.usuario, pass));
      await t.verify(); out.etapas.push('✓ Autenticação no SMTP do Gmail bem-sucedida'); out.smtp_ok = true;
    } catch (e) { out.smtp_ok = false; out.etapas.push('✗ Autenticação no Gmail falhou: ' + e.message.substring(0, 140)); }
  }
  if (para) {
    try {
      const envio = await enviarEmailGmail({ para: [para], assunto: '[Atlantyx] Teste de envio', html: '<p>Teste de envio do Atlantyx OS. Se você recebeu isto, o e-mail está funcionando.</p>' });
      out.teste_envio = { ok: true, ...envio }; out.etapas.push(`✓ E-mail de teste enviado para ${para} via ${envio.via}`);
    } catch (e) { out.teste_envio = { ok: false, erro: e.message, trilha: e.trilha, hint: e.hint }; out.etapas.push('✗ Falha ao enviar teste: ' + e.message); }
  }
  return out;
}

// ═══ v3.128: RELATÓRIO DIÁRIO DO FINANCEIRO — além dos pagamentos do dia: TERMOS (a confirmar na CPFL, pendentes de
// aprovação, rateio sem nota, pagamento pendente, não pagos, em atraso), PAGAMENTOS (em atraso, possíveis duplicados,
// pagos no mês, pendentes) e VENDAS FATURADAS (em atraso não pagas, em dia não pagas, sem nota/termo, pagas no mês).
const PRAZO_TERMO_DIAS = 35; // mesmo prazo do Kanban de Faturamento (data do termo ou inclusão no sistema)
async function _relTermos() {
  const sql = await getSql(), hoje = _hojeBR();
  const T = await sql`SELECT id, numero_termo, projeto, contratante, periodo_medicao, valor_total_termo, status, cpfl_confirmado, cpfl_previsao_pagamento,
      data_termo, criado_em, aprovado_em, entrou_em_envio_nf, atualizado_em, pagamento_status
    FROM termos_faturamento WHERE status IS DISTINCT FROM 'concluido' ORDER BY criado_em ASC`;
  const E = T.length ? await sql`SELECT termo_id, empresa, nf_numero, valor_parcela, pagamento_status, pagamento_data, qb_invoice_id FROM termos_empresas WHERE termo_id = ANY(${T.map(t => t.id)})` : [];
  const dia = x => x ? String(x instanceof Date ? x.toISOString() : x).substring(0, 10) : null;
  const ts = T.map(t => { const base = dia(t.data_termo) || dia(t.criado_em); const dias = base ? Math.floor((Date.parse(hoje) - Date.parse(base)) / 864e5) : null;
    const emp = E.filter(e => e.termo_id === t.id); const semNota = emp.filter(e => !e.nf_numero);
    return { id: t.id, numero: t.numero_termo || '', projeto: t.projeto || '', cliente: t.contratante || '', periodo: t.periodo_medicao || '', valor: round(parseFloat(t.valor_total_termo) || 0),
      status: t.status, dias, base, cpfl_confirmado: !!t.cpfl_confirmado, previsao: previsaoPagamento(t, emp).data, // v3.281: mesma previsão do card (confirmação do cliente × datas das empresas)
     
      empresas: emp.length, sem_nota: semNota.map(e => ({ empresa: e.empresa, valor: round(parseFloat(e.valor_parcela) || 0) })), valor_sem_nota: round(semNota.reduce((s, e) => s + (parseFloat(e.valor_parcela) || 0), 0)),
      pendencias: termoPendencias(t, emp, hoje), prazo_etapa: etapaPrazo(t.status, dias) }; });
  const naoPago = ts.filter(t => !['pago', 'concluido'].includes(t.status));
  return {
    criticos: ts.filter(t => t.pendencias.length), // v3.129: sem nota, incompleto, sem data de pagamento ou vencida, em atraso
    a_confirmar_cpfl: ts.filter(t => t.status === 'pagamento' && !t.cpfl_confirmado),
    pendentes_aprovacao: ts.filter(t => ['elaboracao', 'aprovacao'].includes(t.status)),
    rateio_sem_nota: ts.filter(t => ['emissao_nf', 'envio_nf', 'pagamento', 'pago'].includes(t.status) && t.sem_nota.length),
    pagamento_pendente: ts.filter(t => t.status === 'pagamento'),
    nao_pagos: naoPago,
    em_atraso: naoPago.filter(t => t.dias != null && t.dias >= PRAZO_TERMO_DIAS),
  };
}
async function _relVendasFaturadas() {
  const out = { atraso: [], em_dia: [], sem_termo: [], pagas_mes: [], erro: null };
  if (!qbConfigurado()) { out.erro = 'QuickBooks não conectado'; return out; }
  const hoje = _hojeBR(), iniMes = hoje.substring(0, 8) + '01', base = process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com';
  try {
    const token = await qbToken(), sql = await getSql();
    const [inv, pays, lig] = await Promise.all([
      qbQuery(`select * from Invoice where Balance > '0' orderby DueDate asc maxresults 1000`, token),
      qbQuery(`select * from Payment where TxnDate >= '${iniMes}' and TxnDate <= '${hoje}' maxresults 500`, token),
      sql`SELECT e.qb_invoice_id, e.nf_numero, t.id AS termo_id, t.numero_termo, t.projeto FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.qb_invoice_id IS NOT NULL`.catch(() => []),
    ]);
    const porInv = {}; lig.forEach(x => { porInv[String(x.qb_invoice_id)] = x; });
    const map = i => { const l = porInv[String(i.Id)]; return { id: i.Id, doc: i.DocNumber || '', cliente: i.CustomerRef?.name || '', emissao: i.TxnDate, vencimento: i.DueDate || i.TxnDate,
      valor: round(parseFloat(i.Balance) || 0), total: round(parseFloat(i.TotalAmt) || 0), dias_atraso: i.DueDate && i.DueDate < hoje ? Math.floor((Date.parse(hoje) - Date.parse(i.DueDate)) / 864e5) : 0,
      termo: l ? (l.numero_termo || '') + (l.projeto ? ' · ' + l.projeto : '') : null, termo_id: l?.termo_id || null, nf: l?.nf_numero || null, qb_url: `${base}/app/invoice?txnId=${i.Id}` }; };
    const abertas = (inv?.QueryResponse?.Invoice || []).map(map);
    out.atraso = abertas.filter(i => i.vencimento < hoje).sort((a, b) => b.dias_atraso - a.dias_atraso);
    out.em_dia = abertas.filter(i => i.vencimento >= hoje);
    out.sem_termo = abertas.filter(i => !i.termo || !i.nf);
    // pagas no mês: recebimentos (Payment) e as faturas que eles quitaram — em dia ou com atraso
    const P = pays?.QueryResponse?.Payment || [];
    const ids = [...new Set(P.flatMap(p => (p.Line || []).flatMap(l => (l.LinkedTxn || []).filter(x => x.TxnType === 'Invoice').map(x => x.TxnId))))];
    let invPagas = {}; if (ids.length) { try { const r = await qbQuery(`select * from Invoice where Id in (${ids.slice(0, 200).map(x => `'${String(x).replace(/'/g, '')}'`).join(',')})`, token); (r?.QueryResponse?.Invoice || []).forEach(i => { invPagas[i.Id] = i; }); } catch (_) {} }
    P.forEach(p => (p.Line || []).forEach(l => (l.LinkedTxn || []).filter(x => x.TxnType === 'Invoice').forEach(x => { const i = invPagas[x.TxnId] || {}; const venc = i.DueDate || null;
      out.pagas_mes.push({ cliente: p.CustomerRef?.name || i.CustomerRef?.name || '', doc: i.DocNumber || x.TxnId, pago_em: p.TxnDate, vencimento: venc, valor: round(parseFloat(l.Amount) || 0),
        dias_atraso: venc && p.TxnDate > venc ? Math.floor((Date.parse(p.TxnDate) - Date.parse(venc)) / 864e5) : 0, termo: porInv[String(x.TxnId)] ? (porInv[String(x.TxnId)].numero_termo || '') : null, qb_url: `${base}/app/invoice?txnId=${x.TxnId}` }); })));
    out.pagas_mes.sort((a, b) => String(b.pago_em).localeCompare(String(a.pago_em)));
  } catch (e) { out.erro = e.message; }
  return out;
}
async function _relPagamentosExtra(d) {
  const sql = await getSql(), hoje = d.hoje, out = { pagos_mes: [], duplicados: [] };
  try { const r = await sql`SELECT o.*, d.descricao AS desp_desc, d.fornecedor AS desp_forn, d.categoria AS desp_cat FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
      WHERE o.status = 'paga' AND COALESCE(o.data_pagamento, o.data_prevista) >= ${d.inicioMes} AND COALESCE(o.data_pagamento, o.data_prevista) <= ${hoje} ORDER BY COALESCE(o.data_pagamento, o.data_prevista) DESC`;
    out.pagos_mes = r.map(x => ({ descricao: x.desp_desc || 'Despesa', fornecedor: x.desp_forn || '', categoria: x.desp_cat || '', data: String(x.data_pagamento || x.data_prevista).substring(0, 10), valor: round(parseFloat(x.valor) || 0), fonte: 'atlantyx', _qb: !!x.qb_txn_id })); } catch (_) {}
  // QuickBooks: pagamentos de contas e despesas pagas no mês
  if (qbConfigurado()) { try { const token = await qbToken();
    const [bp, pu] = await Promise.all([qbQuery(`select * from BillPayment where TxnDate >= '${d.inicioMes}' and TxnDate <= '${hoje}' maxresults 500`, token), qbQuery(`select * from Purchase where TxnDate >= '${d.inicioMes}' and TxnDate <= '${hoje}' maxresults 500`, token)]);
    (bp?.QueryResponse?.BillPayment || []).forEach(b => out.pagos_mes.push({ descricao: (b.VendorRef?.name || 'Fornecedor') + (b.DocNumber ? ' · ' + b.DocNumber : ''), fornecedor: b.VendorRef?.name || '', categoria: 'QuickBooks · pagamento de conta', data: b.TxnDate, valor: round(parseFloat(b.TotalAmt) || 0), fonte: 'quickbooks', qb_url: _qbUrlTxn('pagto_conta:' + b.Id), qb_id: 'bp' + b.Id }));
    (pu?.QueryResponse?.Purchase || []).forEach(b => out.pagos_mes.push({ descricao: (b.EntityRef?.name || 'Despesa') + (b.DocNumber ? ' · ' + b.DocNumber : ''), fornecedor: b.EntityRef?.name || '', categoria: 'QuickBooks · ' + ((b.Line || [])[0]?.AccountBasedExpenseLineDetail?.AccountRef?.name || 'despesa'), data: b.TxnDate, valor: round(parseFloat(b.TotalAmt) || 0), fonte: 'quickbooks', qb_url: _qbUrlTxn((b.PaymentType === 'Check' ? 'cheque:' : 'despesa:') + b.Id), qb_id: 'pu' + b.Id,
      conta: b.AccountRef?.name || '', memo: String(b.PrivateNote || (b.Line || [])[0]?.Description || '').substring(0, 80) }));
  } catch (e) { out.erro_qb = e.message; } }
  // v3.224: com o QuickBooks lido, o pagamento da Agenda que JÁ está lá (conta lançada pela Agenda, ou mesmo fornecedor e
  // valor em até 5 dias) não entra de novo — antes cada pagamento aparecia 2x, inflava o total e caía em "duplicados"
  { const nrm0 = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').substring(0, 14);
    if (!out.erro_qb && qbConfigurado()) { const qbP = out.pagos_mes.filter(x => x.fonte === 'quickbooks');
      out.pagos_mes = out.pagos_mes.filter(x => x.fonte !== 'atlantyx' || (!x._qb && !qbP.some(q => Math.abs(q.valor - x.valor) <= 0.01 && nrm0(q.fornecedor || q.descricao) && nrm0(q.fornecedor || q.descricao) === nrm0(x.fornecedor || x.descricao) && Math.abs(Date.parse(q.data) - Date.parse(x.data)) / 864e5 <= 5))); }
    out.pagos_mes.forEach(x => delete x._qb); }
  // possíveis DUPLICADOS: mesmo valor e mesmo fornecedor/descrição com até 5 dias de diferença (pendentes e pagos do mês)
  const nrm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').substring(0, 14);
  const todos = [...d.listaMes.map(x => ({ ...x, situacao: 'pendente' })), ...out.pagos_mes.map(x => ({ ...x, situacao: 'pago' }))];
  const vistos = new Set();
  for (let i = 0; i < todos.length; i++) for (let j = i + 1; j < todos.length; j++) { const a = todos[i], b = todos[j];
    if (!a.valor || Math.abs(a.valor - b.valor) > 0.01) continue;
    const quem = nrm(a.fornecedor || a.descricao), quem2 = nrm(b.fornecedor || b.descricao); if (!quem || quem !== quem2) continue;
    if (Math.abs(Date.parse(a.data) - Date.parse(b.data)) / 864e5 > 5) continue;
    if (a.qb_id && a.qb_id === b.qb_id) continue; // v3.249: a mesma transação lida duas vezes não é duplicado (antes o teste não pulava nada)
    const k = [a.descricao, a.data, b.descricao, b.data, a.valor].join('|'); if (vistos.has(k)) continue; vistos.add(k);
    // v3.248: um pendente + um pago do mesmo fornecedor e valor quase sempre é a MESMA conta já paga e não baixada na Agenda
    out.duplicados.push({ a, b, valor: a.valor, tipo: a.situacao !== b.situacao ? 'baixa' : 'duplicado', chave: [nrm(a.fornecedor || a.descricao), a.valor.toFixed(2), [a.data, b.data].sort().join('_')].join('|') }); }
  out.pagos_mes.sort((a, b) => String(b.data).localeCompare(String(a.data)));
  return out;
}
// ═══ v3.129: ALERTA DIÁRIO AOS GPs E AO CTO — termos com pendência, SEM valores: não pagamento, atraso, falta de nota
// ou de data de pagamento, pedindo providência e cobrança junto ao cliente. Vai junto com o relatório do financeiro.
const DEST_ALERTA_TERMOS = (process.env.ALERTA_TERMOS_PARA || 'ademir.souza@atlanteam.com.br,estevan.risek@atlanteam.com.br,vinicius.cosmo@atlanteam.com.br,julio.castro@atlanteam.com.br')
  .split(',').map(s => s.trim()).filter(Boolean);
function _htmlAlertaTermosGps(C, hoje, appUrl) {
  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;'), dt = s => String(s || '').split('-').reverse().join('/');
  const etapa = { elaboracao: 'Elaboração', aprovacao: 'Aprovação', emissao_nf: 'Emissão de NF', envio_nf: 'Envio de NF', pagamento: 'Aguardando pagamento' };
  const acao = p => ({ incompleto: 'completar o termo', sem_nota: 'providenciar a emissão/registro da nota', sem_data_pagamento: 'obter com o cliente a data de pagamento', pagamento_vencido: 'cobrar o cliente — pagamento vencido', em_atraso: 'cobrar o cliente — termo em atraso' }[p.tipo] || 'verificar');
  const td = (v, o = '') => `<td style="padding:7px 9px;border-bottom:1px solid #f1d0d0;font-size:12.5px;vertical-align:top;${o}">${v}</td>`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#f4f6fb;">
  <div style="font-family:Arial,Helvetica,sans-serif;color:#1c2333;max-width:780px;">
  <div style="background:#B42318;color:#fff;padding:16px 20px;border-radius:10px 10px 0 0;"><div style="font-size:12px;letter-spacing:2px;color:#ffd6d1;">ATLANTYX OS · FATURAMENTO</div>
    <div style="font-size:20px;font-weight:bold;margin-top:4px;">🚨 ${C.length} termo(s) precisam de providência — ${dt(hoje)}</div></div>
  <div style="border:1px solid #e4e8f2;border-top:none;padding:16px 20px;border-radius:0 0 10px 10px;background:#fff;">
  <p style="font-size:13px;line-height:1.55;margin:0 0 12px;">Olá, GPs e Julio,<br>os termos abaixo estão <b>sem pagamento, em atraso, sem nota ou sem data de pagamento</b>. Por favor, tomem providência <b>hoje</b> junto ao cliente — <b>cobrança, confirmação da data de pagamento e envio das notas</b> — e completem o que falta no sistema. O financeiro acompanha.</p>
  <table style="width:100%;border-collapse:collapse;"><tr style="background:#FDEDED;color:#7A271A;">${['Termo', 'Projeto / cliente', 'Etapa', 'Situação', 'Providência'].map(h => `<th style="padding:7px 9px;text-align:left;font-size:10.5px;text-transform:uppercase;">${h}</th>`).join('')}</tr>
  ${C.map(t => `<tr>${td('<b>' + esc(t.numero || '—') + '</b>')}${td(esc(t.projeto) + '<br><span style="color:#8a93a8;font-size:11px;">' + esc(t.cliente) + (t.periodo ? ' · ' + esc(t.periodo) : '') + '</span>')}${td(etapa[t.status] || esc(t.status))}${td('<span style="color:#B42318;font-weight:bold;">' + t.pendencias.map(p => esc(p.texto) + (p.empresas?.length ? ' (' + p.empresas.map(esc).join(', ') + ')' : '')).join('<br>') + '</span>')}${td([...new Set(t.pendencias.map(acao))].join('<br>'))}</tr>`).join('')}</table>
  ${appUrl ? `<p style="margin-top:16px;"><a href="${appUrl}" style="background:#B42318;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none;font-size:12.5px;">Abrir o Kanban de Faturamento</a></p>` : ''}
  <p style="color:#8a93a8;font-size:11px;margin-top:16px;border-top:1px solid #e4e8f2;padding-top:10px;">Alerta diário automático do Atlantyx OS. Valores não são exibidos neste e-mail. Prazo de referência: ${35} dias a partir da data do termo.</p>
  </div></div></body></html>`;
}
async function alertaTermosGpsEnviar({ apenas_gerar, para, termos } = {}) {
  const T = termos || await _relTermos();
  const C = T.criticos || [], hoje = _hojeBR();
  const html = _htmlAlertaTermosGps(C, hoje, _baseUrlInterna());
  if (apenas_gerar) return { qtd: C.length, html, enviado: false };
  if (!C.length) return { qtd: 0, enviado: false, motivo: 'nenhum termo com pendência' };
  const dest = (para && para.length) ? para : DEST_ALERTA_TERMOS;
  const envio = await enviarEmailGmail({ para: dest, assunto: `[Atlantyx] 🚨 ${C.length} termo(s) sem pagamento, em atraso ou sem nota/data — providência hoje (${hoje.split('-').reverse().join('/')})`, html });
  return { qtd: C.length, enviado: true, destinatarios: dest, via: envio.via };
}
// ═══ v3.225: ALERTA DIÁRIO DE CONTAS A PAGAR POR WHATSAPP (equipe interna) ═══
// Vai junto com o e-mail das 8h, para os números cadastrados na Agenda de Despesas. Desligado até alguém ativar.
// Conteúdo: o que vence hoje, nos próximos dias e o que está vencido — já conferido com o QuickBooks (pago lá ou pago
// no extrato não aparece). Só mensagem interna: nada é enviado a fornecedor.
const _WA_PAGAR_KEY = 'fin:alerta_pagar_wa';
const _waNum = n => { let d = String(n || '').replace(/\D/g, ''); if (d.length === 10 || d.length === 11) d = '55' + d; return d.length >= 12 && d.length <= 13 ? d : null; };
async function alertaPagarWaConfig() {
  const c = (await _kvFin(_WA_PAGAR_KEY).catch(() => null)) || {};
  return { config: { ativo: !!c.ativo, numeros: c.numeros || [], dias_a_frente: c.dias_a_frente ?? 3, so_dias_uteis: c.so_dias_uteis !== false, ultimo_envio: c.ultimo_envio || null, ultimo_resultado: c.ultimo_resultado || null },
    whatsapp_configurado: !!(process.env.ZAPI_INSTANCE && process.env.ZAPI_TOKEN) };
}
async function alertaPagarWaConfigSalvar({ ativo, numeros, dias_a_frente, so_dias_uteis } = {}) {
  const atual = (await _kvFin(_WA_PAGAR_KEY).catch(() => null)) || {};
  const lista = (Array.isArray(numeros) ? numeros : String(numeros || '').split(/[,;\n]/)).map(x => String(x).trim()).filter(Boolean);
  const validos = [...new Set(lista.map(_waNum).filter(Boolean))], invalidos = lista.filter(x => !_waNum(x));
  if (ativo && !validos.length) throw new Error('Informe ao menos um número de WhatsApp válido (com DDD) para ativar o alerta.');
  const nova = { ...atual, ativo: !!ativo, numeros: validos, dias_a_frente: Math.max(0, Math.min(15, parseInt(dias_a_frente ?? 3) || 0)), so_dias_uteis: so_dias_uteis !== false, atualizado_em: new Date().toISOString() };
  await _kvFinSet(_WA_PAGAR_KEY, nova);
  return { ok: true, config: nova, invalidos };
}
async function _alertaPagarTexto(diasFrente = 3) {
  const hoje = _hojeBR(), ate = _diasMais(hoje, diasFrente), dt = x => String(x).substring(0, 10).split('-').reverse().slice(0, 2).join('/');
  // a vencer: Bills em aberto + Agenda (mesma base do card "A pagar": já sem o que está pago no QB ou no extrato)
  const b = await baseCaixaHoje({});
  const itens = [...(b.pagaveis_itens || []).map(p => ({ data: p.data, nome: p.fornecedor || p.descricao, valor: p.valor })), ...(b.agenda_pagar_itens || []).map(p => ({ data: p.data, nome: p.fornecedor || p.descricao, valor: p.valor }))];
  const hojeL = itens.filter(i => i.data === hoje), prox = itens.filter(i => i.data > hoje && i.data <= ate).sort((x, y) => x.data.localeCompare(y.data));
  let venc = []; try { venc = (await vencidosPainel()).pagar || []; } catch (_) {}
  const soma = L => round(L.reduce((a, i) => a + (i.valor || 0), 0));
  const lin = (L, f, max = 12) => L.slice(0, max).map(f).join('\n') + (L.length > max ? `\n… e mais ${L.length - max}` : '');
  if (!hojeL.length && !prox.length && !venc.length) return { texto: null, vazio: true };
  const partes = [`*Atlantyx · Contas a pagar · ${dt(hoje)}*`];
  if (hojeL.length) partes.push(`\n📌 *Vencem hoje* (${hojeL.length}) · ${_brl(soma(hojeL))}\n` + lin(hojeL, i => `• ${i.nome} — ${_brl(i.valor)}`));
  if (prox.length) partes.push(`\n🗓 *Próximos ${diasFrente} dia(s)* (${prox.length}) · ${_brl(soma(prox))}\n` + lin(prox, i => `• ${dt(i.data)} ${i.nome} — ${_brl(i.valor)}`));
  if (venc.length) partes.push(`\n⚠ *Vencidas em aberto* (${venc.length}) · ${_brl(soma(venc))}\n` + lin(venc, i => `• ${dt(i.vencimento)} ${i.contraparte} — ${_brl(i.valor)} (${i.dias}d)`, 8)
    + `\n_Se alguma já foi paga, confira a conciliação no QuickBooks (use "Corresponder")._`);
  if (!hojeL.length && !prox.length) partes.push('\n✓ Nada vence hoje nem nos próximos dias.');
  partes.push(`\nDetalhes: ${_baseUrlInterna()} → Agenda de Despesas`);
  return { texto: partes.join('\n'), hoje: hojeL.length, proximos: prox.length, vencidas: venc.length };
}
async function alertaPagarWaEnviar({ previa = false, teste = false, origem = 'manual' } = {}) {
  const c = (await _kvFin(_WA_PAGAR_KEY).catch(() => null)) || {};
  if (origem === 'cron') {
    if (!c.ativo) return { enviado: false, motivo: 'alerta desativado' };
    const dow = new Date(_hojeBR() + 'T12:00:00').getDay(); if (c.so_dias_uteis !== false && (dow === 0 || dow === 6)) return { enviado: false, motivo: 'fim de semana' };
    if (c.ultimo_envio && String(c.ultimo_envio).substring(0, 10) === _hojeBR()) return { enviado: false, motivo: 'já enviado hoje' };
  }
  const m = await _alertaPagarTexto(c.dias_a_frente ?? 3);
  if (previa) return { previa: true, texto: m.texto || 'Nada a pagar hoje, nos próximos dias nem vencido — neste caso o alerta não é enviado.', vazio: !!m.vazio };
  if (m.vazio && !teste) return { enviado: false, motivo: 'nada a pagar' };
  const numeros = (c.numeros || []).map(_waNum).filter(Boolean);
  if (!numeros.length) throw new Error('Nenhum número cadastrado para o alerta.');
  if (!process.env.ZAPI_INSTANCE || !process.env.ZAPI_TOKEN) throw new Error('WhatsApp não configurado (ZAPI_INSTANCE / ZAPI_TOKEN no Vercel).');
  const texto = (teste ? '🧪 _Teste do alerta_\n\n' : '') + (m.texto || '*Atlantyx · Contas a pagar*\nNada a pagar hoje, nos próximos dias nem vencido.');
  const res = [];
  for (const n of numeros) {
    try { const r = await fetch(`https://api.z-api.io/instances/${process.env.ZAPI_INSTANCE}/token/${process.env.ZAPI_TOKEN}/send-text`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(process.env.ZAPI_CLIENT_TOKEN ? { 'Client-Token': process.env.ZAPI_CLIENT_TOKEN } : {}) }, body: JSON.stringify({ phone: n, message: texto }) });
      res.push({ numero: n.slice(0, 4) + '…' + n.slice(-4), ok: r.ok, status: r.status }); }
    catch (e) { res.push({ numero: n.slice(0, 4) + '…' + n.slice(-4), ok: false, erro: e.message }); }
  }
  const ok = res.filter(x => x.ok).length;
  if (!teste) { try { await _kvFinSet(_WA_PAGAR_KEY, { ...c, ultimo_envio: new Date().toISOString(), ultimo_resultado: `${ok}/${res.length} enviado(s)` }); } catch (_) {} }
  return { enviado: ok > 0, enviados: ok, total: res.length, resultados: res, hoje: m.hoje, proximos: m.proximos, vencidas: m.vencidas };
}

async function relatorioPagamentosEnviar({ apenas_gerar, para } = {}) {
  const d = await pagamentosDoDiaEPendentes();
  const [tR, vR, pR] = await Promise.allSettled([_relTermos(), _relVendasFaturadas(), _relPagamentosExtra(d)]);
  d.termos = tR.status === 'fulfilled' ? tR.value : { erro: tR.reason?.message };
  d.vendas = vR.status === 'fulfilled' ? vR.value : { erro: vR.reason?.message };
  d.pagx = pR.status === 'fulfilled' ? pR.value : { erro: pR.reason?.message, pagos_mes: [], duplicados: [] };
  d.app_url = _baseUrlInterna();
  try { const rp = await receitasPrevistas({ meses: 3 }); const lim = _diasMais(d.hoje, 30);
    d.receitas = { atrasadas: rp.ativas.filter(o => o.status === 'atrasada'), proximas: rp.ativas.filter(o => o.status === 'prevista' && o.data <= lim) }; }
  catch (e) { d.receitas = { erro: 'Agenda de receitas: ' + e.message, atrasadas: [], proximas: [] }; }
  const html = _htmlRelatorioPagamentos(d);
  const resumo = { data: d.hoje, total_dia: d.total_dia, qtd_dia: d.listaDia.length,
    total_mes_pendente: d.total_mes_pendente, qtd_mes: d.listaMes.length, total_atrasado: d.total_atrasado, qtd_atrasadas: d.atrasadas.length, qb_erro: d.qb_erro,
    termos: d.termos && !d.termos.erro ? Object.fromEntries(Object.entries(d.termos).map(([k, v]) => [k, Array.isArray(v) ? v.length : v])) : d.termos,
    vendas: d.vendas ? { atraso: d.vendas.atraso?.length, em_dia: d.vendas.em_dia?.length, sem_termo: d.vendas.sem_termo?.length, pagas_mes: d.vendas.pagas_mes?.length, erro: d.vendas.erro } : null,
    pagamentos: { duplicados: d.pagx?.duplicados?.length || 0, pagos_mes: d.pagx?.pagos_mes?.length || 0 } };
  if (apenas_gerar) return { ...resumo, html, enviado: false };
  const destinatarios = (para && para.length) ? para : DEST_RELATORIO;
  const dataBR = d.hoje.split('-').reverse().join('/');
  const nTA = d.termos?.em_atraso?.length || 0, nFA = d.vendas?.atraso?.length || 0;
  const assunto = `[Atlantyx] Financeiro ${dataBR} — pagar hoje R$ ${d.total_dia.toLocaleString('pt-BR',{minimumFractionDigits:2})}${d.total_atrasado > 0 ? ' · ⚠ ' + d.atrasadas.length + ' pagamento(s) em atraso' : ''}${nTA ? ' · ' + nTA + ' termo(s) em atraso' : ''}${nFA ? ' · ' + nFA + ' fatura(s) vencida(s)' : ''}`;
  const envio = await enviarEmailGmail({ para: destinatarios, assunto, html });
  console.log(`[Financeiro] Relatório diário enviado para ${destinatarios.join(', ')} via ${envio.via}`);
  // v3.129: no envio normal (não no teste "só para mim"), o alerta dos termos vai também aos GPs e ao CTO
  let alerta_gps = null;
  if (!(para && para.length) && d.termos && !d.termos.erro) { try { alerta_gps = await alertaTermosGpsEnviar({ termos: d.termos }); } catch (e) { alerta_gps = { erro: e.message }; } }
  return { ...resumo, enviado: true, destinatarios, ...envio, alerta_gps };
}


// ═══ v3.141: HIGIENIZAÇÃO DE DADOS — pendências que deixam os números errados no dashboard financeiro (todos os
// cards e abas) e nos demais módulos. Complementa o e-mail das 8h sem repetir o que ele já aponta (termos, faturas
// vencidas/sem termo, pagamentos em atraso e possíveis duplicados por fornecedor/valor). Cada item diz o impacto
// (quais números ficam errados), como corrigir e em que tela.
const _HIG_FORMATO = 6; // v3.251: muda quando o formato dos itens muda (ex.: links por lançamento) — o resultado guardado no formato antigo é refeito
async function higienizacaoDados({ _forcar } = {}) {
  const sql = await getSql(), hoje = _hojeBR(), ano = parseInt(hoje), mesAtual = hoje.substring(0, 7);
  if (!_forcar) { try { const c = (await sql`SELECT value, updated_at FROM kv_store WHERE key = 'higienizacao_dados' LIMIT 1`)[0];
    if (c && Date.now() - new Date(c.updated_at).getTime() < 30 * 60000) { const v = typeof c.value === 'string' ? JSON.parse(c.value) : c.value; if (v?.formato === _HIG_FORMATO) return { ...v, cache_min: Math.round((Date.now() - new Date(c.updated_at).getTime()) / 60000) }; } } catch (_) {} }
  const lim = (p, ms = 40000) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('não respondeu a tempo')), ms))]);
  const qb = qbConfigurado(), itens = [], erros = [];
  const add = x => { if (x && (x.qtd || x.sempre)) itens.push(x); };
  const dataBR = d => String(d || '').substring(0, 10).split('-').reverse().join('/');
  const chk = async (nome, f) => { try { await lim(f()); } catch (e) { erros.push(nome + ': ' + e.message); } };
  const mesIni = m => m + '-01', mesFim = m => { const [a, mm] = m.split('-').map(Number); return new Date(Date.UTC(a, mm, 0)).toISOString().substring(0, 10); };
  const meses = [0, 1, 2, 3].map(k => { const d = new Date(Date.UTC(ano, parseInt(hoje.substring(5, 7)) - 1 - k, 1)); return d.toISOString().substring(0, 7); });
  // duplicados que o e-mail já aponta (para não repetir)
  // (roda em paralelo com as verificações, para caber no tempo da função)
  const dupEmailP = (async () => { const set = new Set(); try { const d0 = await lim(pagamentosDoDiaEPendentes(), 18000); const px = await lim(_relPagamentosExtra(d0), 12000);
    (px.duplicados || []).forEach(x => set.add(Math.round(x.valor))); } catch (_) {} return set; })();

  await Promise.all([
    // 1. QuickBooks desconectado: todos os cards ficam sem base
    chk('QuickBooks', async () => { if (!qb) add({ id: 'qb_off', sistema: 'QuickBooks', gravidade: 'alta', titulo: 'QuickBooks não está conectado', qtd: 1, impacto: 'Todos os cards do Dashboard Financeiro, DRE, fluxo de caixa e conciliação ficam sem dados', acao: 'Conecte o QuickBooks em Financeiro → Configurações', tela: 's3dashboard', itens: [] });
      else { try { await qbToken(); } catch (e) { add({ id: 'qb_token', sistema: 'QuickBooks', gravidade: 'alta', titulo: 'Conexão com o QuickBooks expirada', qtd: 1, impacto: 'Todos os números do financeiro param de atualizar', acao: 'Reconecte o QuickBooks (autorizar de novo)', tela: 's3dashboard', itens: [{ texto: e.message }] }); } } }),
    // 2. conciliação bancária pendente (mês atual e 3 anteriores)
    chk('Conciliação', async () => { if (!qb) return; const R = await Promise.all(meses.map(async m => { const fim = m === mesAtual ? hoje : mesFim(m); const r = await qbConciliacaoStatus({ data_inicio: mesIni(m), data_fim: fim }); return { m, r }; }));
      const pend = R.filter(x => x.r && x.r.pendentes > 0 && x.m !== mesAtual);
      if (pend.length) add({ id: 'conciliacao', sistema: 'QuickBooks · Bancos', gravidade: 'alta', titulo: 'Meses fechados com lançamentos bancários não conciliados', qtd: pend.reduce((a, x) => a + x.r.pendentes, 0), valor: round(pend.reduce((a, x) => a + x.r.valor_pendente, 0)),
        impacto: 'Saldo em caixa, fôlego de caixa, conciliação % e DRE de caixa podem estar errados', acao: 'Conciliar no QuickBooks (menu Contabilidade → Conciliar, ou o botão “Conciliar” em Transações → Transações bancárias) ou na tela de Conciliação Bancária', link: (process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com') + '/app/reconcile', link_rot: 'Abrir “Conciliar” no QuickBooks', tela: 's3conciliacao',
        itens: pend.map(x => ({ texto: `${x.m.split('-').reverse().join('/')}: ${x.r.pendentes} de ${x.r.movimentos} movimentos não conciliados`, valor: x.r.valor_pendente,
          lancs: (x.r.pendentes_amostra || []).map(l => ({ texto: `${dataBR(l.data)} · ${l.tipo || ''} · ${l.nome || '(sem nome)'}${l.conta ? ' · ' + l.conta : ''}${l.memo ? ' · “' + String(l.memo).substring(0, 50) + '”' : ''}`, valor: Math.abs(l.valor || 0), url: l.qb_url })) })) }); }),
    // 3. contas a pagar (Bill) em aberto que já foram pagas no extrato — inflam o "A pagar" e os "pagamentos em atraso"
    chk('Bills pagas', async () => { if (!qb) return; const L = []; { const r = await despesasDuplicadas({}); (r.duplicadas || []).forEach(x => L.push(x)); } // v3.224: todas as vencidas
      if (L.length) add({ id: 'bills_pagas', sistema: 'QuickBooks · Contas a pagar', gravidade: 'alta', titulo: 'Contas a pagar em aberto que já aparecem pagas no extrato', qtd: L.length, valor: round(L.reduce((a, x) => a + x.valor, 0)),
        impacto: 'Infla o card "A pagar", os pagamentos em atraso do e-mail e o fluxo de caixa futuro', acao: 'Registrar o pagamento (QuickBooks: + Novo → Pagar contas) ou excluir a conta a pagar duplicada — tela Conciliação → Despesas duplicadas', tela: 's3conciliacao',
        itens: L.slice(0, 30).map(x => ({ texto: `${x.fornecedor || ''} · venc. ${dataBR(x.vencimento)} · pago no extrato em ${dataBR(x.extrato_data)} (${x.confianca})`, valor: x.valor, link: x.bill_id ? _qbUrlTxn('conta:' + x.bill_id) : null })) }); }),
    // 4. duplicidades reais no QuickBooks (90 dias) — exceto as que o e-mail já mostra
    chk('Duplicidades QB', async () => { if (!qb) return; const [r, dupEmail] = await Promise.all([qbVarrerDuplicados({}), dupEmailP]);
      // v3.252: veredito por grupo (é cópia mesmo?) + o que a pessoa já marcou na tela
      const marcas = (await _kvFin('fin:dup_qb_marcas')) || {};
      const S = (r.varredura?.suspeitos || []).filter(x => x.classificacao !== 'vinculado' && !dupEmail.has(Math.round(x.valor)))
        .map(x => { const ch = dupChave(x.registros), m = marcas[ch]; const v = m ? { tipo: m.marca === 'sim' ? 'duplicado' : 'nao_e', texto: (m.marca === 'sim' ? 'confirmado como duplicado' : 'marcado como não duplicado') + ' na tela em ' + dataBR(String(m.em).slice(0, 10)), marcado: true } : dupVeredito(x.registros); return { ...x, ch, v }; })
        .filter(x => x.v.tipo !== 'nao_e');
      const ordem = { duplicado: 0, provavel: 1, conferir: 2 }; S.sort((a, b) => ordem[a.v.tipo] - ordem[b.v.tipo] || b.valor - a.valor);
      const certos = S.filter(x => x.v.tipo !== 'conferir');
      if (S.length) add({ id: 'dup_qb', sistema: 'QuickBooks', gravidade: certos.length ? 'alta' : 'media', titulo: 'Lançamentos registrados em duplicidade no QuickBooks (90 dias)', qtd: S.length, valor: round(certos.reduce((a, x) => a + x.valor * (x.registros.length - 1), 0)),
        impacto: 'Receita/despesa e caixa contados duas vezes — DRE, margem, EBITDA e saldo', acao: 'Abra os lançamentos de cada linha no QuickBooks e exclua a cópia; o que não for cópia, marque "Não é duplicado"', tela: 's3fluxodet',
        itens: S.slice(0, 40).map(x => ({ texto: `${x.contraparte} · ${x.registros.length} registros iguais (${x.registros.map(g => dataBR(g.data) + ' ' + (_QB_ENT_PT[g.entidade] || g.entidade || g.tipo || '')).join(', ')})`, valor: x.valor,
          veredito: { tipo: x.v.tipo, rotulo: DUP_ROT[x.v.tipo], texto: x.v.texto, marcado: !!x.v.marcado }, dup_chave: x.ch,
          // v3.250: um link por registro — abre cada lançamento no QuickBooks para comparar e excluir a cópia
          links: x.registros.map((g, k) => { const u = g.id && _QB_ENT_TELA[g.entidade] ? _qbUrlTxn(_QB_ENT_TELA[g.entidade] + ':' + g.id) : null; return u ? { rot: (k + 1) + 'º ' + (_QB_ENT_PT[g.entidade] || '') + ' ' + dataBR(g.data) + (g.doc ? ' nº ' + g.doc : ''), url: u, memo: [g.conta, g.memo].filter(Boolean).join(' · ') } : null; }).filter(Boolean) })) }); }),
    // 5. contas sem categoria no resultado do ano
    chk('Sem categoria', async () => { if (!qb) return; const r = await dreArvore({ data_inicio: ano + '-01-01', data_fim: hoje }); const L = [];
      const anda = n => { (n || []).forEach(x => { if (x.tipo === 'conta' || x.tipo === 'secao') { if (/uncategori|n[aã]o categoriz|sem categoria|ask my accountant|pergunte ao contador|opening balance|saldo de abertura|suspense|a classificar/i.test(x.nome) && Math.abs(x.total) > 0.009) L.push(x); } anda(x.filhos); }); };
      anda(r.dre?.arvore);
      if (L.length) add({ id: 'sem_categoria', sistema: 'QuickBooks · DRE', gravidade: 'media', titulo: `Valores em contas sem categoria no resultado de ${ano}`, qtd: L.length, valor: round(L.reduce((a, x) => a + Math.abs(x.total), 0)),
        impacto: 'DRE, custos × despesas, margem bruta e EBITDA distorcidos; cards de Pessoas/Projetos/Produtos sem a parte não classificada', acao: 'Reclassificar os lançamentos para a conta correta (abra o DRE e clique na conta para ver cada lançamento)', tela: 's3dashboard', abrir_dre: true,
        itens: await Promise.all(L.map(async x => { let lancs = [];
          if (x.conta_id) { try { const g = await lim(dreContaLancamentos({ conta_id: x.conta_id, data_inicio: ano + '-01-01', data_fim: hoje }), 15000);
            lancs = (g.lancamentos || []).slice(0, 40).map(l => ({ texto: `${dataBR(l.data)} · ${l.tipo || ''}${l.doc ? ' nº ' + l.doc : ''} · ${l.nome || '(sem nome)'}${l.memo ? ' · “' + String(l.memo).substring(0, 50) + '”' : ''}${l.contrapartida ? ' · contrapartida ' + l.contrapartida : ''}`, valor: Math.abs(l.valor), url: l.qb_url })); } catch (_) {} }
          return { texto: x.nome + (lancs.length ? ' · ' + lancs.length + ' lançamento(s) — abra cada um e troque a categoria' : ''), valor: Math.abs(x.total), conta_id: x.conta_id, lancs }; })) }); }),
    // 6. saídas recorrentes do extrato sem despesa programada — o fluxo futuro não as enxerga
    chk('Despesas não cadastradas', async () => { const r = await despesasNaoCadastradas({ meses: 3 }); const L = (r.candidatas || []).filter(c => c.ocorrencias >= 2);
      if (L.length) add({ id: 'desp_nao_cad', sistema: 'Financeiro · Agenda de despesas', gravidade: 'media', titulo: 'Despesas recorrentes pagas que não estão na agenda de despesas', qtd: L.length, valor: round(L.reduce((a, x) => a + x.valor, 0)),
        impacto: 'Fluxo de caixa futuro, "A pagar" projetado e fôlego de caixa ficam otimistas (essas saídas não entram na projeção)', acao: 'Cadastrar como despesa programada (Agenda de Despesas → Despesas não cadastradas)', tela: 's3agenda',
        itens: L.slice(0, 40).map(x => { // v3.252: dados prontos para o cadastro na Agenda (nome limpo do extrato)
          const nome = String(x.descricao || '').replace(/^(sa[ií]da\s+)?(pix|ted|doc|transf\w*)\s+(enviad[oa]|recebid[oa])?\s*/i, '').replace(/\b\d{2,3}[.\s]?\d{3}[.\s]?\d{3}[\/\-.\s]?\d{0,4}[-\s]?\d{2}\b/g, '').replace(/\s{2,}/g, ' ').trim() || x.descricao;
          if (x.origem) return { texto: `${x.origem === 'viagem' ? '✈' : '🏛'} ${x.descricao} · ${x.recorrencia_sugerida} · ${x.criterio} · próximo ${dataBR(x.proximo)}`, valor: x.valor,
            cadastro: { descricao: x.descricao.substring(0, 120), fornecedor: x.fornecedor, valor: x.valor, dia: x.dia_vencimento_sugerido, recorrencia: x.recorrencia_sugerida, categoria: x.categoria, data_inicio: x.proximo } };
          return { texto: `${x.descricao} · ${x.ocorrencias}x nos últimos 3 meses · dia ~${x.dia_vencimento_sugerido}`, valor: x.valor,
            cadastro: { descricao: nome.substring(0, 120), fornecedor: nome.substring(0, 100), valor: x.valor, dia: x.dia_vencimento_sugerido, recorrencia: x.recorrencia_sugerida || 'mensal' } }; }) }); }),
    // 7. despesas programadas incompletas
    chk('Despesas programadas', async () => { const L = await sql`SELECT id, descricao, fornecedor, valor, categoria FROM despesas_programadas WHERE ativa = true AND (COALESCE(valor,0) <= 0 OR COALESCE(TRIM(categoria),'') = '' OR COALESCE(TRIM(fornecedor),'') = '')`;
      if (L.length) add({ id: 'desp_incompletas', sistema: 'Financeiro · Agenda de despesas', gravidade: 'baixa', titulo: 'Despesas programadas sem valor, categoria ou fornecedor', qtd: L.length, valor: round(L.reduce((a, x) => a + (parseFloat(x.valor) || 0), 0)),
        impacto: 'Agenda de pagamentos, gastos por categoria e e-mail do financeiro com linhas incompletas', acao: 'Completar o cadastro na Agenda de Despesas', tela: 's3agenda',
        itens: L.slice(0, 30).map(x => ({ texto: `${x.descricao || '(sem descrição)'} — falta: ${[!(parseFloat(x.valor) > 0) && 'valor', !String(x.categoria || '').trim() && 'categoria', !String(x.fornecedor || '').trim() && 'fornecedor'].filter(Boolean).join(', ')}`, valor: parseFloat(x.valor) || 0 })) }); }),
    // 8. marcos de projeto sem data ou sem valor (previsão de receita e Kanban de marcos)
    chk('Marcos', async () => { let L = []; try { L = await sql`SELECT m.id, m.descricao, m.valor, m.data_entrega, p.nome AS projeto FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
        WHERE m.status_kanban <> 'concluido' AND m.data_pagamento IS NULL AND COALESCE(p.status,'ativo') NOT IN ('cancelado','encerrado','inativo') AND (m.data_entrega IS NULL OR COALESCE(m.valor,0) <= 0)`; } catch (_) { return; }
      if (L.length) add({ id: 'marcos_incompletos', sistema: 'Projetos · Marcos de faturamento', gravidade: 'media', titulo: 'Marcos de projeto sem data de entrega ou sem valor', qtd: L.length,
        impacto: 'Receita futura do fluxo de caixa, previsão de faturamento e metas do ano subestimadas', acao: 'Completar data e valor no Kanban de Marcos', tela: 's3marcoskanban',
        itens: L.slice(0, 30).map(x => ({ texto: `${x.projeto} · ${x.descricao || 'marco'} — falta: ${[!x.data_entrega && 'data de entrega', !(parseFloat(x.valor) > 0) && 'valor'].filter(Boolean).join(' e ')}`, valor: parseFloat(x.valor) || 0 })) }); }),
    // 9. previsões de faturamento duplicadas no QuickBooks (estimativas dos marcos)
    chk('Previsões duplicadas', async () => { if (!qb) return; const t = await qbToken(); const P = await _qbPrevisoesTodas(t); const g = {}; P.forEach(e => { if (e.marco) (g[e.marco] = g[e.marco] || []).push(e); });
      const D = Object.values(g).filter(l => l.length > 1);
      if (D.length) add({ id: 'prev_dup', sistema: 'QuickBooks · Previsões de faturamento', gravidade: 'media', titulo: 'Previsões de faturamento duplicadas no QuickBooks', qtd: D.reduce((a, l) => a + l.length - 1, 0), valor: round(D.reduce((a, l) => a + l.slice(1).reduce((s2, e) => s2 + e.valor, 0), 0)),
        impacto: 'Receita prevista e fluxo de caixa futuro contados em dobro', acao: 'Projetos & Marcos → "Limpar previsões duplicadas"', tela: 's3projetos',
        itens: D.slice(0, 20).map(l => ({ texto: `${l[0].cliente || ''} · ${l.length} estimativas para o mesmo marco (${l.map(e => e.doc || e.id).join(', ')})`, valor: l[0].valor,
          links: l.map((e, k) => ({ rot: (k + 1) + 'ª estimativa ' + (e.doc ? 'nº ' + e.doc : '#' + e.id), url: (process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com') + '/app/estimate?txnId=' + e.id })) })) }); }),
    // 10. orçamento do ano ausente no QuickBooks
    chk('Orçamento', async () => { if (!qb) return; const r = await qbOrcamento({ ano }); const ok = r?.orcamento && String(r.orcamento.inicio || r.orcamento.StartDate || r.orcamento.periodo || '').includes(String(ano));
      if (!r?.orcamento || r.motivo) add({ id: 'orcamento', sistema: 'Planejamento · Orçamento', gravidade: 'media', titulo: `Sem orçamento de ${ano} no QuickBooks`, qtd: 1, impacto: 'Card "Planejado × realizado" e metas de gastos do Dashboard ficam vazios ou usam outro ano', acao: 'Cadastrar o orçamento do ano (Orçamento Anual / Budgets no QuickBooks)', tela: 's3orcamento', itens: [{ texto: r?.motivo || 'nenhum orçamento encontrado' }] }); }),
    // 11. metas do ano não cadastradas (usa o padrão)
    chk('Metas', async () => { const m = await _metasComPadrao([ano]); const cad = m.por_ano?.[String(ano)];
      if (!cad || cad.padrao) add({ id: 'metas', sistema: 'Planejamento · Metas', gravidade: 'baixa', titulo: `Metas de ${ano} não cadastradas — o sistema está usando o padrão (crescimento e margem)`, qtd: 1, impacto: 'Metas ao lado dos KPIs, semáforos e "falta para a meta" usam valores calculados, não os aprovados', acao: 'Cadastrar em Planejamento → Metas da Empresa (com a distribuição mensal)', tela: 's1metas', itens: [] });
      else if (!Array.isArray(cad.mensal) || cad.mensal.filter(x => parseFloat(x) > 0).length < 12) add({ id: 'metas_mensal', sistema: 'Planejamento · Metas', gravidade: 'baixa', titulo: `Meta de ${ano} sem distribuição mensal completa`, qtd: 1, impacto: 'Meta do mês nos cards é a anual ÷ 12 (sem sazonalidade)', acao: 'Distribuir a meta por mês em Metas da Empresa', tela: 's1metas', itens: [] }); }),
    // 12. saldo inicial do caixa
    chk('Saldo inicial', async () => { let n = 0; try { n = (await sql`SELECT COUNT(*)::int AS n FROM saldos_iniciais`)[0].n; } catch (_) { n = 0; }
      if (!n) add({ id: 'saldo_inicial', sistema: 'Financeiro · Fluxo de caixa', gravidade: 'baixa', titulo: 'Saldo inicial do fluxo de caixa não cadastrado', qtd: 1, impacto: 'Saldo projetado do Fluxo Futuro parte de zero quando o QuickBooks não responde', acao: 'Cadastrar o saldo inicial no Fluxo Futuro', tela: 's3fluxo', itens: [] }); }),
    // 13. CRM: negócios abertos sem data de fechamento ou sem valor
    chk('CRM', async () => { const r = await _crmPipelineAno(ano); const L = (r.negocios || []).filter(x => !x.fechamento || !x.valor);
      if (L.length) add({ id: 'crm', sistema: 'Comercial · HubSpot', gravidade: 'baixa', titulo: 'Negócios em aberto sem data de fechamento ou sem valor', qtd: L.length, impacto: 'Pipeline ponderado, projeção de fechamento do ano e cobertura da meta subestimados', acao: 'Completar valor e data de fechamento no HubSpot', tela: 's7painel',
        itens: L.slice(0, 30).map(x => ({ texto: `${x.nome} (${x.etapa}) — falta: ${[!x.fechamento && 'data de fechamento', !x.valor && 'valor'].filter(Boolean).join(' e ')}`, valor: x.valor || 0, link: x.link })) }); }),
  ]);
  const ordem = { alta: 0, media: 1, baixa: 2 };
  itens.sort((a, b) => ordem[a.gravidade] - ordem[b.gravidade] || (b.valor || 0) - (a.valor || 0));
  const out = { gerado_em: new Date().toISOString(), itens, erros, total: itens.reduce((a, x) => a + (x.qtd || 0), 0) };
  out.formato = _HIG_FORMATO;
  try { await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('higienizacao_dados', ${JSON.stringify(out)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; } catch (_) {}
  return out;
}

// v1.26.3: versão do arquivo — permite detectar deploy desatualizado sem adivinhação
const VERSAO_API = 'v1.26.3';

async function qbStatus() {
  const faltando = [
    !process.env.QB_CLIENT_ID && 'QB_CLIENT_ID',
    !process.env.QB_CLIENT_SECRET && 'QB_CLIENT_SECRET',
    !process.env.QB_REFRESH_TOKEN && 'QB_REFRESH_TOKEN',
    !process.env.QB_REALM_ID && 'QB_REALM_ID',
  ].filter(Boolean);

  if (faltando.length) {
    return { configurado: false, conectado: false, faltando, sandbox: process.env.QB_SANDBOX === 'true' };
  }
  // Testa o refresh do token (chamada leve à Intuit, ~300ms)
  try {
    await qbToken();
    const t = await qbTokensLer();
    return { configurado: true, conectado: true, sandbox: process.env.QB_SANDBOX === 'true', tokens_no_banco: !!t, refresh_expira_em: t?.refresh_expira_em ? new Date(t.refresh_expira_em).toISOString() : null, atualizado_em: t?.atualizado_em || null, realm_id: t?.realm_id || process.env.QB_REALM_ID || null };
  } catch (e) {
    return { configurado: true, conectado: false, erro: e.message, sandbox: process.env.QB_SANDBOX === 'true', pode_reconectar: !!(process.env.QB_CLIENT_ID && process.env.QB_CLIENT_SECRET) };
  }
}

// ═══ v1.12: TOKENS DO QUICKBOOKS PERSISTIDOS NO BANCO ═══
// O Intuit ROTACIONA o refresh_token a cada renovação (devolve um novo e o antigo morre em ~24h).
// Lendo só da env var, o sistema quebrava sempre → "Erro token". Agora: kv_store 'qb:tokens' é a
// fonte da verdade (atualizada a cada refresh); a env QB_REFRESH_TOKEN é só a semente inicial.
// Também: access_token em cache até expirar (evita 1 refresh por chamada) e reconexão por OAuth.
let _qbTokCache = null; // { access_token, expira_em }
async function qbTokensLer() {
  try {
    const sql = await getSql();
    await sql`CREATE TABLE IF NOT EXISTS kv_store (key TEXT PRIMARY KEY, value JSONB, updated_at TIMESTAMPTZ DEFAULT NOW())`;
    const rows = await sql`SELECT value FROM kv_store WHERE key = 'qb:tokens' LIMIT 1`;
    if (rows.length && rows[0].value) { const v = typeof rows[0].value === 'string' ? JSON.parse(rows[0].value) : rows[0].value; if (v && v.refresh_token) return v; }
  } catch (e) { console.warn('[QB] kv tokens:', e.message); }
  return null;
}
async function qbTokensGravar(t) {
  try {
    const sql = await getSql();
    await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('qb:tokens', ${JSON.stringify(t)}, NOW())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
    return true;
  } catch (e) { console.error('[QB] não gravou tokens no banco:', e.message); return false; }
}
async function qbTrocarTokens(bodyForm) {
  const clientId = process.env.QB_CLIENT_ID, clientSecret = process.env.QB_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('QuickBooks não configurado (QB_CLIENT_ID/QB_CLIENT_SECRET)');
  const creds = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const r = await fetch('https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer', {
    method: 'POST', headers: { 'Authorization': `Basic ${creds}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' }, body: bodyForm });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`QB OAuth: ${d.error_description || d.error || ('HTTP ' + r.status)}`);
  return d;
}
// v3.231: o refresh token novo fica também na memória da instância (e mais recente vence) — se o banco não gravar,
// a próxima renovação usa o da memória em vez do antigo do banco (era o que derrubava a conexão: invalid_grant).
// Renovações simultâneas na mesma instância compartilham uma só chamada ao Intuit.
let _qbRefreshMem = null, _qbRefreshEmAndamento = null, _qbRealmMem = null;
async function qbToken() {
  if (_qbTokCache && _qbTokCache.expira_em > Date.now() + 60000) return _qbTokCache.access_token;
  if (_qbRefreshEmAndamento) return _qbRefreshEmAndamento;
  _qbRefreshEmAndamento = _qbTokenRenovar().finally(() => { _qbRefreshEmAndamento = null; });
  return _qbRefreshEmAndamento;
}
async function _qbTokenRenovar() {
  let salvo = null; try { salvo = await qbTokensLer(); } catch (_) {}
  if (salvo?.realm_id) _qbRealmMem = salvo.realm_id;
  if (_qbRefreshMem && (!salvo?.atualizado_em || _qbRefreshMem.em > (Number(salvo.atualizado_em) || Date.parse(salvo.atualizado_em) || 0))) salvo = { ...(salvo || {}), refresh_token: _qbRefreshMem.token, realm_id: salvo?.realm_id || _qbRefreshMem.realm_id };
  const refreshToken = salvo?.refresh_token || process.env.QB_REFRESH_TOKEN;
  if (!refreshToken) throw new Error('QuickBooks não conectado — use "Conectar QuickBooks" (ou defina QB_REFRESH_TOKEN)');
  let d;
  try { d = await qbTrocarTokens(`grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`); }
  catch (e) {
    // se o token do banco falhou e há um da env diferente, tenta a semente
    if (salvo?.refresh_token && process.env.QB_REFRESH_TOKEN && process.env.QB_REFRESH_TOKEN !== salvo.refresh_token) {
      d = await qbTrocarTokens(`grant_type=refresh_token&refresh_token=${encodeURIComponent(process.env.QB_REFRESH_TOKEN)}`);
    } else throw new Error(e.message + ' — reconecte em Financeiro → "Conectar QuickBooks"');
  }
  const agora = Date.now();
  const novo = { atualizado_em: Date.now(), access_token: d.access_token, refresh_token: d.refresh_token || refreshToken, expira_em: agora + ((d.expires_in || 3600) * 1000), refresh_expira_em: agora + ((d.x_refresh_token_expires_in || 8640000) * 1000), realm_id: salvo?.realm_id || process.env.QB_REALM_ID || null, atualizado_em: new Date(agora).toISOString() };
  _qbRefreshMem = { token: novo.refresh_token, em: novo.atualizado_em, realm_id: novo.realm_id || salvo?.realm_id || null };
  let gravou = false; for (let i = 0; i < 3 && !gravou; i++) { gravou = await qbTokensGravar(novo); if (!gravou) await new Promise(r => setTimeout(r, 400 * (i + 1))); }
  if (!gravou) console.error('[QB] ⚠ ATENÇÃO: o refresh token novo NÃO foi gravado no banco (3 tentativas) — fica só na memória desta instância. Se o banco seguir fora, reconecte o QuickBooks depois.');
  _qbTokCache = { access_token: novo.access_token, expira_em: novo.expira_em };
  return novo.access_token;
}
// v3.231: a empresa (realm) vem do banco (conexão pelo botão OAuth) e só depois da variável — antes as gravações (conta a
// pagar, exclusão) usavam só a variável e podiam ir para /company/undefined ou para outra empresa
function qbRealmId() { return _qbRealmMem || _qbRefreshMem?.realm_id || process.env.QB_REALM_ID; }
// v3.89: outras APIs (ex.: s1-data, tela "Dados Reais QB") usam o MESMO token do banco — antes elas só liam
// QB_REFRESH_TOKEN do Vercel e diziam "não configurado" com o QuickBooks conectado pelo OAuth
export async function qbTokenCompartilhado() { return qbToken(); }
// v3.224: a Agenda já conferida com o QuickBooks (pago lá / pago no extrato / coberto por conta a pagar) — usada pelo CNAB
export async function despOcorrenciasConferidas(p = {}) { return despOcorrencias({ ...p, incluir_qb: true }); }
// v3.231: a mesma regra de imposto retido na fonte para o faturamento (termos)
export function retencaoProvavelCompartilhado(aberto, total) { return _retencaoProvavel(aberto, total); }
export async function qbRealmCompartilhado() { return (await qbTokensLer())?.realm_id || process.env.QB_REALM_ID || null; }
// OAuth: URL de autorização (o usuário clica, autoriza no Intuit, volta para /api/financeiro?qb_callback=1)
function qbRedirectUri(req) {
  const env = (process.env.QB_REDIRECT_URI || '').trim(); if (env) return env;
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0];
  const host = process.env.MEDIA_PUBLIC_BASE ? process.env.MEDIA_PUBLIC_BASE.replace(/^https?:\/\//, '').replace(/\/$/, '') : (process.env.VERCEL_PROJECT_PRODUCTION_URL || req.headers['x-forwarded-host'] || req.headers.host);
  return `${proto}://${host}/api/financeiro?qb_callback=1`;
}
function qbAuthUrl(req) {
  const clientId = process.env.QB_CLIENT_ID; if (!clientId) throw new Error('QB_CLIENT_ID não configurado');
  const p = new URLSearchParams({ client_id: clientId, response_type: 'code', scope: 'com.intuit.quickbooks.accounting', redirect_uri: qbRedirectUri(req), state: 'atx' + Date.now() });
  return { url: 'https://appcenter.intuit.com/connect/oauth2?' + p.toString(), redirect_uri: qbRedirectUri(req) };
}
async function qbCallback(req, res) {
  const url = new URL(req.url, 'http://x');
  const code = url.searchParams.get('code'), realmId = url.searchParams.get('realmId'), err = url.searchParams.get('error');
  const volta = (msg, okk) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.status(200).send(`<!doctype html><html><body style="font-family:system-ui;background:#0B1226;color:#fff;padding:40px"><h2>${okk ? '✅ QuickBooks conectado' : '⛔ QuickBooks: falha na conexão'}</h2><p>${msg}</p><p><a style="color:#4F7CFF" href="/">Voltar ao Atlantyx</a></p><script>setTimeout(()=>{ try{ if (window.opener) { window.opener.postMessage({ qb: ${okk ? 'true' : 'false'} }, '*'); window.close(); } }catch(e){} }, 1500);</script></body></html>`); };
  if (err) return volta('Intuit retornou: ' + err, false);
  if (!code) return volta('Callback sem "code".', false);
  try {
    const d = await qbTrocarTokens(`grant_type=authorization_code&code=${encodeURIComponent(code)}&redirect_uri=${encodeURIComponent(qbRedirectUri(req))}`);
    const agora = Date.now();
    const novo = { access_token: d.access_token, refresh_token: d.refresh_token, expira_em: agora + ((d.expires_in || 3600) * 1000), refresh_expira_em: agora + ((d.x_refresh_token_expires_in || 8640000) * 1000), realm_id: realmId || process.env.QB_REALM_ID || null, atualizado_em: new Date(agora).toISOString(), conectado_em: new Date(agora).toISOString() };
    const gravou = await qbTokensGravar(novo);
    _qbTokCache = { access_token: novo.access_token, expira_em: novo.expira_em };
    return volta(gravou ? 'Tokens salvos no banco. Realm: ' + (novo.realm_id || '(env)') + '. Pode fechar esta janela.' : 'Autorizou, mas não consegui gravar no banco (DATABASE_URL?).', gravou);
  } catch (e) { return volta(e.message, false); }
}

function qbBase() {
  return process.env.QB_SANDBOX === 'true'
    ? 'https://sandbox-quickbooks.api.intuit.com'
    : 'https://quickbooks.api.intuit.com';
}

// v2.04: horizonte de 12 meses à frente para não trazer faturas de anos futuros
function _addMeses(data, n) {
  const d = new Date(data + 'T12:00:00');
  d.setMonth(d.getMonth() + n);
  return d.toISOString().split('T')[0];
}
const num = v => { const n = parseFloat(String(v).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.')); return isNaN(n) ? 0 : Math.round(n * 100) / 100; };

// v3.22: cache curto das CONSULTAS ao QuickBooks (GET). As telas do financeiro repetem as mesmas
// consultas (contas, extrato, faturas em aberto) e cada uma leva segundos — por isso 10–20s por tela.
// Qualquer gravação (POST) limpa o cache para nada ficar desatualizado depois de uma alteração.
const _qbCache = new Map(); const QB_CACHE_MS = 60000;
let _realmCache = null;
async function qbFetch(endpoint, token, method = 'GET', body = null) {
  if (method !== 'GET') _qbCache.clear();
  else {
    const c = _qbCache.get(endpoint);
    if (c && Date.now() - c.em < QB_CACHE_MS) return c.p;
    const p = _qbFetchFila(endpoint, token);
    _qbCache.set(endpoint, { em: Date.now(), p });
    p.catch(() => _qbCache.delete(endpoint));
    if (_qbCache.size > 300) _qbCache.delete(_qbCache.keys().next().value);
    return p;
  }
  return _qbFetchReal(endpoint, token, method, body);
}
// v3.119: o painel dispara ~15 consultas ao QuickBooks em paralelo (DRE do período, do ano, caixa, orçamento,
// extrato, contas...) e o QuickBooks responde 429 ThrottleExceeded acima de ~10 simultâneas por empresa. Era isso que
// zerava "Faturamento do período", "Gastos", "EBITDA" e as Metas. Agora as leituras passam por uma fila (no máx. 4 ao
// mesmo tempo nesta instância) e um 429 é repetido com espera crescente antes de virar erro.
let _qbAtivas = 0; const _qbEspera = [];
const QB_MAX_SIMULT = 4;
async function _qbFetchFila(endpoint, token) {
  if (_qbAtivas >= QB_MAX_SIMULT) await new Promise(r => _qbEspera.push(r));
  _qbAtivas++;
  try {
    for (let t = 0; ; t++) {
      try { return await _qbFetchReal(endpoint, token, 'GET'); }
      catch (e) {
        if (!/\b429\b|throttle/i.test(e.message || '') || t >= 4) throw e;
        const ms = [1500, 3000, 6000, 10000][t] + Math.floor(Math.random() * 700);
        console.warn(`[QB] 429 em ${endpoint.substring(0, 60)} — nova tentativa em ${ms}ms`);
        await qbEsperar(ms);
      }
    }
  } finally { _qbAtivas--; const prox = _qbEspera.shift(); if (prox) prox(); }
}
async function _qbFetchReal(endpoint, token, method = 'GET', body = null) {
  if (!_realmCache || Date.now() - _realmCache.em > 300000) _realmCache = { em: Date.now(), v: (await qbTokensLer())?.realm_id || process.env.QB_REALM_ID };
  const realmId = _realmCache.v;
  if (!realmId) throw new Error('QB_REALM_ID não configurado (ou reconecte pelo botão Conectar QuickBooks)');
  const sep = endpoint.includes('?') ? '&' : '?';
  const url = `${qbBase()}/v3/company/${realmId}${endpoint}${endpoint.includes('minorversion') ? '' : sep + 'minorversion=65'}`;
  // v2.26: aceita POST com corpo — necessário para as operações de exclusão (delete via POST no QB)
  const r = await fetch(url, {
    method,
    headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok) {
    const err = await r.json().catch(() => ({}));
    throw new Error(`QB ${endpoint}: ${r.status} — ${JSON.stringify(err).substring(0, 200)}`);
  }
  return r.json();
}

// v1.49: o QuickBooks limita requisições (429 ThrottleExceeded). Sem tratamento, a consulta
// falhava em silêncio e o extrato saía incompleto — com saldo errado.
async function qbEsperar(ms) { return new Promise(r => setTimeout(r, ms)); }
// v3.220: fatura em aberto cujo saldo é SÓ o imposto retido na fonte pelo cliente (IR/CSRF/ISS) conta como PAGA em todo o
// sistema — o resto nunca entra no caixa (falta só registrar a retenção no recebimento no QuickBooks). Vale para toda
// consulta de faturas em aberto (Balance > '0'): fluxo, a receber, vencidos, cobrança/WhatsApp, metas, DRE. As que
// saíram ficam em _retencaoUltimas para o painel de vencidos mostrar "fechar no QuickBooks".
let _retencaoUltimas = { t: 0, lista: [] };
function _semRetencao(sqlQuery, r) {
  if (!/from\s+Invoice\b/i.test(sqlQuery) || !/Balance\s*>\s*'0'/i.test(sqlQuery)) return r;
  const lista = r?.QueryResponse?.Invoice; if (!Array.isArray(lista) || !lista.length) return r;
  const fora = [], ficam = [];
  lista.forEach(i => { const ret = _retencaoProvavel(parseFloat(i.Balance || 0), parseFloat(i.TotalAmt || 0)); (ret ? fora : ficam).push(ret ? { i, ret } : i); });
  if (!fora.length) return r;
  _retencaoUltimas = { t: Date.now(), lista: fora.map(({ i, ret }) => ({ id: 'inv_' + i.Id, doc: i.DocNumber || '', contraparte: i.CustomerRef?.name || '', vencimento: i.DueDate || i.TxnDate,
    valor: round(parseFloat(i.Balance || 0)), valor_total: round(parseFloat(i.TotalAmt || 0)), retencao: ret })) };
  return { ...r, QueryResponse: { ...r.QueryResponse, Invoice: ficam } };
}
async function qbQuery(sqlQuery, token, _tentativa = 0) {
  try { return _semRetencao(sqlQuery, await _qbQueryInterno(sqlQuery, token)); }
  catch (e) {
    const ehThrottle = /throttle|429/i.test(e.message || '');
    if (ehThrottle && _tentativa < 1) { // v3.119: as repetições principais já acontecem na fila do qbFetch
      const espera = [1200, 3000, 6000][_tentativa];
      console.warn(`[QB] Throttle (tentativa ${_tentativa + 1}), aguardando ${espera}ms`);
      await qbEsperar(espera);
      return qbQuery(sqlQuery, token, _tentativa + 1);
    }
    throw e;
  }
}
async function _qbQueryInterno(sqlQuery, token) {
  // QuickBooks SQL-like query language
  return qbFetch(`/query?query=${encodeURIComponent(sqlQuery)}`, token);
}

function qbConfigurado() {
  return !!(process.env.QB_CLIENT_ID && process.env.QB_CLIENT_SECRET && (process.env.QB_REFRESH_TOKEN || process.env.QB_REALM_ID || true)); // tokens podem estar no banco
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. QuickBooks estendido
// ═══════════════════════════════════════════════════════════════════════════

const _hojeBR = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
// v3.109: Ids das contas bancárias do QuickBooks (10 min de cache) — null se a consulta falhar (mantém o comportamento antigo)
let _bancosCache = null;
async function _qbContasBanco(token) {
  if (_bancosCache && Date.now() - _bancosCache.em < 600000) return _bancosCache.v;
  try { const d = await qbQuery(`select Id from Account where AccountType = 'Bank' maxresults 200`, token);
    const v = new Set((d?.QueryResponse?.Account || []).map(a => String(a.Id))); _bancosCache = { em: Date.now(), v: v.size ? v : null }; return _bancosCache.v; }
  catch (_) { return null; }
}
// 1.1 Lançamentos linha-a-linha (Purchase, Payment, Deposit, JournalEntry, SalesReceipt)
const fmtNum = v => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
async function qbLancamentos({ data_inicio, data_fim, limite = 200, conta_id = null } = {}) {
  if (!qbConfigurado()) return { erros: ['QuickBooks não configurado'], lancamentos: [], qb_configurado: false };
  const token = await qbToken();
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio || new Date(Date.now() - 90 * 86400 * 1000).toISOString().split('T')[0];
  const fim = data_fim || hoje;

  // Query separada por tipo — QB não tem "UNION"
  // v1.36.1 FIX: cada consulta traz UMA entidade — antes o código pegava o primeiro campo
  // presente na resposta com uma cadeia de "||", o que fazia a mesma lista ser processada em
  // rodadas diferentes e gerava LINHAS DUPLICADAS no extrato. Agora cada query lê só a sua entidade.
  // v1.48 FIX: faltavam entidades importantes. Na conciliação bancária do QuickBooks, a maioria
  // dos PIX/pagamentos vira "Pagamento de conta" = BillPayment — que NÃO era consultado aqui.
  // Também faltavam Transfer (transferências entre contas), JournalEntry (lançamentos manuais),
  // CreditCardPayment e VendorCredit/RefundReceipt. Por isso dezenas de lançamentos conciliados
  // não apareciam no extrato do Atlantyx.
  const queries = [
    { tipo: 'despesa',      entidade: 'Purchase',          q: `select * from Purchase where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'pagamento',    entidade: 'Payment',           q: `select * from Payment where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'pagto_conta',  entidade: 'BillPayment',       q: `select * from BillPayment where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'deposito',     entidade: 'Deposit',           q: `select * from Deposit where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'venda',        entidade: 'SalesReceipt',      q: `select * from SalesReceipt where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'transferencia',entidade: 'Transfer',          q: `select * from Transfer where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'lancamento',   entidade: 'JournalEntry',      q: `select * from JournalEntry where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'pagto_cartao', entidade: 'CreditCardPayment', q: `select * from CreditCardPayment where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'reembolso',    entidade: 'RefundReceipt',     q: `select * from RefundReceipt where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
    { tipo: 'invoice',      entidade: 'Invoice',           q: `select * from Invoice where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults ${limite}` },
  ];

  const lancamentos = []; const erros = [];
  let incompletoPorThrottle = false; // v1.49
  // v3.109: contas BANCÁRIAS (o saldo inicial soma só elas). Compra no cartão de crédito não sai do caixa na
  // compra — sai quando a fatura do cartão é paga (CreditCardPayment). Lançamento manual (JournalEntry) só
  // mexe no caixa pelas linhas das contas bancárias. Transferência banco → não-banco (e o contrário) mexe no caixa.
  const bancos = await _qbContasBanco(token);
  // v3.231: sem a lista de contas bancárias o extrato muda de regra (lançamento manual, cartão e "fundos não depositados"
  // passam a contar como caixa) — agora isso vira aviso visível em vez de acontecer em silêncio
  if (bancos === null) { erros.push('Não consegui ler as contas bancárias do QuickBooks — saldo e classificação deste extrato podem estar imprecisos; atualize em instantes.'); incompletoPorThrottle = true; }
  const ehBanco = id => !!(bancos && id && bancos.has(String(id)));
  const vistos = new Set(); // trava extra contra duplicidade (mesmo id não entra duas vezes)
  for (const [idx, { tipo, entidade, q }] of queries.entries()) {
    try {
      if (idx > 0) await qbEsperar(120); // v1.49: evita estourar o limite do QuickBooks
      // v3.231: paginado — antes uma consulta só (500/1000): no limite, o QuickBooks devolvia um pedaço qualquer e o extrato
      // perdia lançamentos sem aviso
      const items = [];
      for (let pag = 0, pos = 1; pag < 8; pag++, pos += limite) {
        const d0 = await qbQuery(q.replace(/maxresults (\d+)$/, `startposition ${pos} maxresults ${limite}`), token);
        const L = d0?.QueryResponse?.[entidade] || []; items.push(...L);
        if (L.length < limite) break;
        if (pag === 7) { erros.push(`${entidade}: mais de ${8 * limite} lançamentos no período — parte ficou de fora; use um período menor`); incompletoPorThrottle = true; }
      }
      for (const item of items) {
        const chave = `${entidade}:${item.Id}`;
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        // v1.41 FIX (2ª dupla contagem): no QuickBooks, receber um Payment e depois DEPOSITAR
        // esse pagamento gera DOIS registros — o Payment e o Deposit que o contém. Contar os
        // dois duplica a entrada (um recebimento de cliente aparecia repetido no mesmo dia).
        // Regra: um Deposit só entra pelo valor das linhas SEM vínculo (LinkedTxn) com Payment,
        // porque as vinculadas já foram contadas no próprio Payment.
        let valorItem = parseFloat(item.TotalAmt || 0);
        let obsDedup = null;
        // v1.48: JournalEntry não traz TotalAmt — soma as linhas de débito
        if (tipo === 'lancamento' && !valorItem && Array.isArray(item.Line)) {
          valorItem = item.Line.filter(l => l.JournalEntryLineDetail?.PostingType === 'Debit')
            .reduce((s, l) => s + (parseFloat(l.Amount) || 0), 0);
        }
        if (tipo === 'transferencia' && !valorItem) valorItem = parseFloat(item.Amount || 0);
        if (tipo === 'pagto_cartao' && !valorItem) valorItem = parseFloat(item.Amount || 0); // v3.113: CreditCardPayment traz Amount (não TotalAmt) — saía R$ 0
        // v3.113: com as contas bancárias conhecidas, recebimento que cai em "Fundos não depositados" (conta não bancária)
        // NÃO é caixa ainda — vira referência, e o depósito posterior entra pelo valor cheio. Assim a conta bancária filtrada
        // recebe o valor certo e o recibo de venda (SalesReceipt) depositado não conta duas vezes.
        const _recebeEmNaoBanco = bancos && (tipo === 'pagamento' || tipo === 'venda') && item.DepositToAccountRef?.value && !ehBanco(item.DepositToAccountRef.value);
        if (tipo === 'deposito' && Array.isArray(item.Line) && !bancos) {
          const linhasVinculadas = item.Line.filter(l => (l.LinkedTxn || []).some(lt => /payment|salesreceipt/i.test(lt.TxnType || '')));
          if (linhasVinculadas.length) {
            const valorVinculado = linhasVinculadas.reduce((s, l) => s + (parseFloat(l.Amount) || 0), 0);
            valorItem = Math.round((valorItem - valorVinculado) * 100) / 100;
            obsDedup = `Depósito de ${fmtNum(valorVinculado)} já contado como recebimento (Payment) — não somado de novo.`;
            if (valorItem <= 0) continue; // o depósito era só o agrupamento de pagamentos já contados
          }
        }
        // v1.38 FIX (dupla contagem de receita): 'invoice' é a EMISSÃO da nota (competência) e
        // 'pagamento'/'deposito' é o dinheiro ENTRANDO (caixa). Contar os dois como entrada no
        // extrato dobrava a receita da mesma venda. Como este extrato é de CAIXA, a Invoice entra
        // como referência (valor 0 no saldo) e só o recebimento movimenta o saldo.
        // v1.48: classificação dos novos tipos.
        // BillPayment/CreditCardPayment/reembolso = SAÍDA · Transfer não muda o caixa total
        // (sai de uma conta e entra em outra) · JournalEntry depende das linhas.
        let entrada = ['pagamento', 'deposito', 'venda'].includes(tipo);
        let soReferencia = tipo === 'invoice' || tipo === 'transferencia';
        let contaCaixa = null, notaCaixa = null;
        if (_recebeEmNaoBanco) { soReferencia = true; notaCaixa = 'Recebido em conta não bancária (Fundos não depositados) — entra no caixa quando for depositado.'; }
        if (bancos) {
          if (tipo === 'despesa') {
            if (item.AccountRef?.value && !ehBanco(item.AccountRef.value)) { soReferencia = true; notaCaixa = 'Compra no cartão/conta não bancária — o caixa só muda quando a fatura do cartão é paga.'; }
            else if (item.Credit === true) entrada = true; // estorno/crédito na conta
          } else if (tipo === 'lancamento' && Array.isArray(item.Line)) {
            let liq = 0;
            for (const l of item.Line) { const d = l.JournalEntryLineDetail; if (!d || !ehBanco(d.AccountRef?.value)) continue;
              const v = parseFloat(l.Amount) || 0; liq += d.PostingType === 'Debit' ? v : -v; contaCaixa = contaCaixa || d.AccountRef.value; }
            liq = Math.round(liq * 100) / 100;
            if (!liq) { soReferencia = true; notaCaixa = 'Lançamento manual sem conta bancária — não mexe no caixa.'; }
            else { entrada = liq > 0; valorItem = Math.abs(liq); }
          } else if (tipo === 'transferencia') {
            const de = ehBanco(item.FromAccountRef?.value), para = ehBanco(item.ToAccountRef?.value);
            if (de && !para) { soReferencia = false; entrada = false; contaCaixa = item.FromAccountRef.value; }
            else if (!de && para) { soReferencia = false; entrada = true; contaCaixa = item.ToAccountRef.value; }
          } else if (tipo === 'pagto_conta' && (item.PayType === 'CreditCard' || (item.CreditCardPayment?.CCAccountRef && !ehBanco(item.CreditCardPayment.CCAccountRef.value)))) {
            soReferencia = true; notaCaixa = 'Conta paga com cartão de crédito — o caixa só muda quando a fatura do cartão é paga.';
          }
        }
        lancamentos.push({
          id: `qb_${tipo}_${item.Id}`,
          qb_txn_id: `${tipo}:${item.Id}`,
          data: item.TxnDate || item.MetaData?.CreateTime?.split('T')[0],
          // v1.48: BillPayment usa VendorRef; Transfer usa as contas de origem/destino
          descricao: item.PrivateNote
                  || item.VendorRef?.name
                  || item.EntityRef?.name
                  || item.CustomerRef?.name
                  || (tipo === 'transferencia' && item.FromAccountRef?.name
                      ? `Transferência: ${item.FromAccountRef.name} → ${item.ToAccountRef?.name || '?'}` : null)
                  || item.PaymentMethodRef?.name
                  || `${tipo} #${item.DocNumber || item.Id}`,
          categoria: item.AccountRef?.name
                  || (tipo === 'pagto_conta' ? 'Pagamento de conta' : null)
                  || (tipo === 'transferencia' ? 'Transferência entre contas' : null)
                  || (tipo === 'lancamento' ? 'Lançamento manual' : null)
                  || tipo,
          conta: item.AccountRef?.name || item.DepositToAccountRef?.name
                  || item.APAccountRef?.name || item.BankAccountRef?.name
                  || item.CheckPayment?.BankAccountRef?.name || item.FromAccountRef?.name || '',
          // v1.53: id da conta, para o filtro por conta bancária
          conta_id: contaCaixa || item.AccountRef?.value || item.DepositToAccountRef?.value
                  || item.BankAccountRef?.value || item.CheckPayment?.BankAccountRef?.value
                  || item.FromAccountRef?.value || null,
          _de: item.FromAccountRef?.value || null, _para: item.ToAccountRef?.value || null,
          tipo: soReferencia ? 'referencia' : (entrada ? 'entrada' : 'saida'),
          valor: valorItem,
          valor_documento: parseFloat(item.TotalAmt || 0),
          nota_dedup: obsDedup || notaCaixa,
          // v1.38: nota emitida não movimenta caixa — fica visível na lista, mas não soma no saldo
          afeta_saldo: !soReferencia,
          origem: 'quickbooks',
          qb_tipo: tipo,
          memo: item.PrivateNote || '',
          // v2.99: faturas pagas por este recebimento (para mostrar o produto/serviço)
          _inv_ids: tipo === 'pagamento' ? [...new Set((item.Line || []).flatMap(l => (l.LinkedTxn || []).filter(lt => /invoice/i.test(lt.TxnType || '')).map(lt => String(lt.TxnId))))] : null,
          _desc_propria: tipo === 'venda' ? _descLinhasFatura(item) : '',
          _invoice: tipo === 'invoice' ? item : null,
        });
      }
    } catch (e) {
      console.log(`[QB] ${tipo}: ${e.message}`); erros.push(tipo + ': ' + e.message);
      // v1.49: throttle compromete os números — precisa ser sinalizado, não engolido
      if (/throttle|429/i.test(e.message || '')) incompletoPorThrottle = true;
    }
  }

  // v2.99: recebimento (Payment) mostra o número e a descrição do produto/serviço das faturas pagas.
  // As faturas do período já vieram na consulta; as de antes são buscadas de uma vez (Id in (...)).
  try {
    const invMap = {};
    lancamentos.forEach(l => { if (l._invoice) invMap[String(l._invoice.Id)] = l._invoice; });
    const faltam = [...new Set(lancamentos.flatMap(l => l._inv_ids || []))].filter(id => !invMap[id]);
    for (let k = 0; k < faltam.length; k += 100) {
      const lote = faltam.slice(k, k + 100).map(id => `'${id.replace(/'/g, '')}'`).join(',');
      const d = await qbQuery(`select * from Invoice where Id in (${lote}) maxresults 100`, token).catch(() => null);
      (d?.QueryResponse?.Invoice || []).forEach(inv => invMap[String(inv.Id)] = inv);
    }
    lancamentos.forEach(l => {
      if (l._inv_ids?.length) {
        const invs = l._inv_ids.map(id => invMap[id]).filter(Boolean);
        if (invs.length) {
          const nums = invs.map(i => i.DocNumber).filter(Boolean);
          const desc = [...new Set(invs.map(i => _descLinhasFatura(i).replace(/^ · /, '')).filter(Boolean))];
          let extra = (nums.length ? ' · Fat. ' + nums.join(', ') : '') + (desc.length ? ' · ' + desc.slice(0, 2).join(' / ') + (desc.length > 2 ? ` (+${desc.length - 2})` : '') : '');
          if (extra.length > 180) extra = extra.substring(0, 177) + '…';
          if (!String(l.descricao).includes(extra.trim())) l.descricao = l.descricao + extra;
        }
      } else if (l._desc_propria && !String(l.descricao).includes(l._desc_propria.replace(/^ · /, ''))) l.descricao = l.descricao + l._desc_propria;
      delete l._inv_ids; delete l._desc_propria; delete l._invoice;
    });
  } catch (e) { console.warn('[extrato] descrição das faturas pagas:', e.message); lancamentos.forEach(l => { delete l._inv_ids; delete l._desc_propria; delete l._invoice; }); }

  // Filtrar ocultos
  const sql = await getSql().catch(() => null);
  let ocultos = new Set();
  if (sql) {
    try {
      const rows = await sql`SELECT qb_txn_id FROM lancamentos_ocultos`;
      ocultos = new Set(rows.map(r => r.qb_txn_id));
    } catch {}
  }
  let filtrados = lancamentos.filter(l => !ocultos.has(l.qb_txn_id));
  // v1.53: filtro por conta bancária — permite bater a tela com o extrato de UM banco
  if (conta_id) {
    // v3.109: transferência entre contas bancárias — com uma conta escolhida, é saída numa e entrada na outra
    const cid = String(conta_id);
    filtrados = filtrados.flatMap(l => {
      if (l.qb_tipo === 'transferencia' && (String(l._de) === cid || String(l._para) === cid)) {
        const ent = String(l._para) === cid; return [{ ...l, tipo: ent ? 'entrada' : 'saida', afeta_saldo: true, conta_id: cid }];
      }
      return String(l.conta_id || '') === cid ? [l] : [];
    });
  }
  filtrados.forEach(l => { delete l._de; delete l._para; });

  filtrados.sort((a, b) => (a.data < b.data ? -1 : 1));
  return { erros,
    lancamentos: filtrados,
    total: filtrados.length,
    ocultos_count: lancamentos.length - filtrados.length,
    periodo: { data_inicio: ini, data_fim: fim },
    qb_configurado: true,
    // v1.49: avisa que os números NÃO são confiáveis nesta carga
    dados_incompletos: incompletoPorThrottle,
    aviso_incompleto: incompletoPorThrottle
      ? 'O QuickBooks limitou as consultas (ThrottleExceeded) e parte dos lançamentos não foi carregada. Os saldos desta tela estão INCOMPLETOS. Aguarde 1 minuto e clique em Atualizar.'
      : null,
  };
}

// 1.2 Contas a Pagar
async function qbContasPagar() {
  if (!qbConfigurado()) return { contas_pagar: [], qb_configurado: false };
  const token = await qbToken();
  const data = await qbFetch(`/reports/AgedPayables?date_macro=Today`, token);
  return { contas_pagar: extrairLinhasRelatorio(data), qb_configurado: true };
}

// 1.3 Orçamento (Budget) — interligar ao painel
async function qbOrcamento({ ano } = {}) {
  if (!qbConfigurado()) return { orcamento: null, qb_configurado: false };
  const token = await qbToken();
  // Lista budgets
  const lista = await qbQuery(`select * from Budget`, token);
  const budgets = lista?.QueryResponse?.Budget || [];
  if (budgets.length === 0) return { orcamento: null, motivo: 'nenhum budget cadastrado no QB' };

  // Pegar o budget mais recente ou do ano pedido
  let escolhido = budgets[0];
  if (ano) {
    const c = budgets.find(b => (b.StartDate || '').startsWith(String(ano)));
    if (c) escolhido = c;
  }

  // Para cada BudgetDetail extrair categoria, mês e valor
  const detalhes = (escolhido.BudgetDetail || []).map(d => ({
    categoria: d.AccountRef?.name || 'Geral',
    classe: d.ClassRef?.name || null,
    cliente: d.CustomerRef?.name || null,
    mes: d.BudgetDate || null,
    valor: parseFloat(d.Amount || 0),
  }));

  // Agregar por categoria × mês
  const matriz = {};
  for (const d of detalhes) {
    const mes = (d.mes || '').substring(0, 7);
    if (!matriz[d.categoria]) matriz[d.categoria] = {};
    matriz[d.categoria][mes] = (matriz[d.categoria][mes] || 0) + d.valor;
  }

  return {
    orcamento: {
      id: escolhido.Id,
      nome: escolhido.Name,
      ano: (escolhido.StartDate || '').substring(0, 4),
      tipo: escolhido.BudgetType,
      matriz,
      total: detalhes.reduce((s, d) => s + d.valor, 0),
    },
    qb_configurado: true,
  };
}

// 1.4 Saldo das contas bancárias
// v1.40: diagnóstico do saldo de abertura — lista TODAS as contas (Bank e Credit Card),
// mostra o que compõe o saldo e aponta classificações suspeitas.
// v1.44: rastreia lançamentos repetidos — diz se a duplicidade está NO QUICKBOOKS
// (dois registros de verdade) ou se é o Atlantyx contando duas vezes o mesmo registro.
// v1.45: varredura de duplicidade — analisa um período inteiro e lista os suspeitos,
// separando o que é duplicidade REAL na base contábil do que é vínculo normal
// (pagamento + depósito, nota + recebimento) que o sistema já sabe tratar.
// v1.47: conferência com o banco — detecta lançamentos que existem no extrato bancário mas
// ainda NÃO foram aceitos no QuickBooks (ficam na fila "Para revisão" e não aparecem na API).
async function qbConferirComBanco({ data_inicio, data_fim, conta_id = null } = {}) {
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado' };
  const token = await qbToken();
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio || `${hoje.substring(0, 8)}01`;
  const fim = data_fim || hoje;
  const out = { periodo: { de: ini, ate: fim } };

  // 1. Saldo atual das contas bancárias (o QuickBooks só conta o que foi ACEITO)
  let saldoContas = 0, contas = [];
  try {
    const sc = await qbSaldoContas();
    contas = sc.contas || [];
    // v1.58.1: respeitar a conta filtrada na tela — antes mostrava sempre o total de todas
    if (conta_id) {
      contas = contas.filter(c => String(c.id) === String(conta_id));
      saldoContas = contas.reduce((s, c) => s + c.saldo, 0);
      out.conta_filtrada = contas[0]?.nome || ('conta ' + conta_id);
    } else saldoContas = sc.saldo_total;
  } catch (e) { out.erro_contas = e.message; }
  out.saldo_quickbooks = round(saldoContas);

  // 2. Movimento registrado no período (o que a API devolve)
  let movimento = 0, qtd = 0;
  try {
    const r = await qbLancamentos({ data_inicio: ini, data_fim: fim, limite: 1000, conta_id });
    const l = r.lancamentos || [];
    qtd = l.length;
    movimento = l.reduce((s, x) => x.tipo === 'entrada' ? s + x.valor : x.tipo === 'saida' ? s - x.valor : s, 0);
  } catch (e) { out.erro_lancamentos = e.message; }
  out.lancamentos_no_periodo = qtd;
  out.movimento_registrado = round(movimento);

  // 3. Diagnóstico do que costuma faltar
  out.orientacao = {
    causa_mais_comum: 'Transações importadas do banco que ainda estão em "Para revisão" no QuickBooks.',
    explicacao: 'Enquanto uma transação está na fila de revisão (mesmo aparecendo como "Correspondido"), ela NÃO existe como lançamento contábil — a API do QuickBooks não a devolve, e ela não entra no saldo nem no extrato do Atlantyx.',
    como_resolver: [
      'No QuickBooks: menu Transações → Transações bancárias (Banking)',
      'Aba "Para revisão" — veja quantas estão pendentes',
      'Revise a categoria de cada uma e clique em Confirmar/Adicionar',
      'Depois disso, clique em Atualizar no Atlantyx: elas passam a aparecer',
    ],
    observacao: 'O saldo mostrado pelo próprio QuickBooks também ignora as transações não aceitas — por isso ele pode divergir do saldo real do banco.',
  };
  out.contas = contas.map(c => ({ nome: c.nome, saldo: round(c.saldo), tipo: c.tipo }));
  return { conferencia: out };
}

async function qbVarrerDuplicados({ data_inicio, data_fim, tolerancia_dias = 3 } = {}) {
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado' };
  const token = await qbToken();
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio || new Date(Date.now() - 90 * 86400000).toISOString().split('T')[0];
  const fim = data_fim || hoje;

  const entidades = ['Payment', 'Deposit', 'Purchase', 'Bill', 'Invoice', 'SalesReceipt'];
  const todos = [];
  const errosConsulta = [];
  for (const ent of entidades) {
    try {
      const d = await qbQuery(`select * from ${ent} where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults 1000`, token);
      (d?.QueryResponse?.[ent] || []).forEach(it => {
        const vinculos = [];
        (it.Line || []).forEach(l => (l.LinkedTxn || []).forEach(lt => vinculos.push(`${lt.TxnType}#${lt.TxnId}`)));
        todos.push({ entidade: ent, id: it.Id, doc: it.DocNumber || null,
          data: (it.TxnDate || '').substring(0, 10),
          valor: Math.round(parseFloat(it.TotalAmt || 0) * 100) / 100,
          contraparte: it.CustomerRef?.name || it.VendorRef?.name || it.EntityRef?.name || '',
          vinculos, criado_em: it.MetaData?.CreateTime || null,
          conta: it.AccountRef?.name || it.DepositToAccountRef?.name || it.APAccountRef?.name || it.CheckPayment?.BankAccountRef?.name || it.CreditCardPayment?.CCAccountRef?.name || '', // v3.252
          memo: (it.PrivateNote || it.CustomerMemo?.value || (it.Line || [])[0]?.Description || '').substring(0, 80) });
      });
    } catch (e) { errosConsulta.push(`${ent}: ${e.message}`); }
  }

  // Agrupa por valor + contraparte; datas próximas (dentro da tolerância) contam como o mesmo evento
  const grupos = {};
  todos.forEach(t => {
    if (!t.valor) return;
    const chave = `${t.valor.toFixed(2)}|${normEmpresaFin(t.contraparte)}`;
    (grupos[chave] = grupos[chave] || []).push(t);
  });

  const suspeitos = [];
  for (const [chave, itens] of Object.entries(grupos)) {
    if (itens.length < 2) continue;
    itens.sort((a, b) => (a.data || '').localeCompare(b.data || ''));
    // Só agrupa os que estão dentro da janela de dias
    const dif = (a, b) => Math.abs((new Date(a).getTime() - new Date(b).getTime()) / 86400000);
    const bloco = [itens[0]];
    for (let i = 1; i < itens.length; i++) {
      if (dif(itens[i].data, bloco[0].data) <= tolerancia_dias) bloco.push(itens[i]);
    }
    if (bloco.length < 2) continue;

    // Classificação: mesma entidade = duplicidade real; entidades ligadas = vínculo normal
    const idsNoBloco = bloco.map(b => `${b.entidade}#${b.id}`);
    const temVinculoEntreSi = bloco.some(b => (b.vinculos || []).some(v => idsNoBloco.includes(v)));
    const porEntidade = {};
    bloco.forEach(b => { porEntidade[b.entidade] = (porEntidade[b.entidade] || 0) + 1; });
    const mesmaEntidadeRepetida = Object.entries(porEntidade).filter(([, n]) => n > 1);

    let classificacao, gravidade, explicacao;
    if (mesmaEntidadeRepetida.length) {
      classificacao = 'duplicidade_real'; gravidade = 'alta';
      explicacao = `${mesmaEntidadeRepetida.map(([e, n]) => n + ' registros de ' + e).join(' e ')} com o mesmo valor e contraparte. Provável lançamento repetido na contabilidade.`;
    } else if (temVinculoEntreSi) {
      classificacao = 'vinculado'; gravidade = 'ok';
      explicacao = 'Registros de tipos diferentes e vinculados entre si (ex.: pagamento e o depósito dele). O sistema já trata — não conta em dobro.';
    } else {
      classificacao = 'suspeito_sem_vinculo'; gravidade = 'media';
      explicacao = 'Tipos diferentes, mesmo valor e contraparte, SEM vínculo declarado. Pode ser o mesmo dinheiro registrado duas vezes (ex.: depósito criado à mão em vez de casado com o recebimento).';
    }
    suspeitos.push({ valor: bloco[0].valor, contraparte: bloco[0].contraparte || '(sem nome)',
      classificacao, gravidade, explicacao, registros: bloco,
      impacto_no_caixa: gravidade === 'alta' ? Math.round(bloco[0].valor * (bloco.length - 1) * 100) / 100 : 0 });
  }

  suspeitos.sort((a, b) => (b.gravidade === 'alta') - (a.gravidade === 'alta') || b.valor - a.valor);
  const resumo = {
    periodo: { de: ini, ate: fim },
    registros_analisados: todos.length,
    duplicidade_real: suspeitos.filter(s => s.classificacao === 'duplicidade_real').length,
    suspeitos_sem_vinculo: suspeitos.filter(s => s.classificacao === 'suspeito_sem_vinculo').length,
    vinculados_ok: suspeitos.filter(s => s.classificacao === 'vinculado').length,
    impacto_total: Math.round(suspeitos.reduce((s, x) => s + x.impacto_no_caixa, 0) * 100) / 100,
  };
  return { varredura: { resumo, suspeitos, erros_consulta: errosConsulta } };
}
function normEmpresaFin(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').substring(0, 20);
}

async function qbRastrearDuplicados({ data, valor, cliente } = {}) {
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado' };
  const token = await qbToken();
  const dia = (data || _hojeBR()).substring(0, 10);
  const alvoValor = valor != null ? parseFloat(valor) : null;
  const out = { data: dia, valor_procurado: alvoValor, cliente_procurado: cliente || null, achados: [], conclusao: null };

  const entidades = ['Payment', 'Deposit', 'Invoice', 'SalesReceipt'];
  for (const ent of entidades) {
    try {
      const d = await qbQuery(`select * from ${ent} where TxnDate = '${dia}' maxresults 200`, token);
      const itens = d?.QueryResponse?.[ent] || [];
      for (const it of itens) {
        const total = parseFloat(it.TotalAmt || 0);
        const nomeCli = it.CustomerRef?.name || it.DepositToAccountRef?.name || '';
        if (alvoValor != null && Math.abs(total - alvoValor) > 0.01) continue;
        if (cliente && !String(nomeCli).toLowerCase().includes(String(cliente).toLowerCase())) continue;
        const vinculos = [];
        (it.Line || []).forEach(l => (l.LinkedTxn || []).forEach(lt => vinculos.push(`${lt.TxnType}#${lt.TxnId}`)));
        out.achados.push({ entidade: ent, id: it.Id, doc: it.DocNumber || null, data: it.TxnDate,
          valor: Math.round(total * 100) / 100, cliente: nomeCli,
          vinculado_a: vinculos, criado_em: it.MetaData?.CreateTime || null,
          conta: it.DepositToAccountRef?.name || it.APAccountRef?.name || null,
          memo: (it.PrivateNote || it.CustomerMemo?.value || '').substring(0, 120) });
      }
    } catch (e) { out.achados.push({ entidade: ent, erro: e.message }); }
  }

  // Conclusão automática
  const reais = out.achados.filter(a => !a.erro);
  const mesmaEntidade = {};
  reais.forEach(a => { mesmaEntidade[a.entidade] = (mesmaEntidade[a.entidade] || 0) + 1; });
  const duplicadosNoQb = Object.entries(mesmaEntidade).filter(([, n]) => n > 1);
  if (duplicadosNoQb.length) {
    out.conclusao = { origem: 'quickbooks',
      texto: `Existem ${duplicadosNoQb.map(([e, n]) => n + ' registros de ' + e).join(' e ')} com o mesmo valor e data NO PRÓPRIO QUICKBOOKS. A duplicidade está na base contábil, não no Atlantyx.`,
      acao: 'Abra esses registros no QuickBooks e exclua/estorne o lançamento repetido. Os IDs estão listados acima.' };
  } else if (reais.length > 1) {
    const temVinculo = reais.some(a => (a.vinculado_a || []).length);
    out.conclusao = { origem: temVinculo ? 'relacionados' : 'distintos',
      texto: temVinculo
        ? 'Os registros encontrados são de tipos diferentes e estão VINCULADOS entre si (ex.: um pagamento e o depósito dele). O Atlantyx já deduplica esse caso a partir da v1.41.'
        : `Foram encontrados ${reais.length} registros de tipos diferentes com o mesmo valor, SEM vínculo entre si. Podem ser transações realmente distintas que coincidem em valor — confira os memos e contas acima.`,
      acao: temVinculo ? 'Se ainda aparecer duplicado na tela, o deploy da v1.41 pode não estar ativo.' : 'Confira no QuickBooks se são mesmo duas entradas diferentes.' };
  } else if (reais.length === 1) {
    out.conclusao = { origem: 'unico', texto: 'Só existe UM registro com esse valor e data no QuickBooks. Se a tela mostra duas linhas, o problema é do Atlantyx (contagem em duplicidade).',
      acao: 'Me envie este resultado — com um único registro na origem, o defeito é de leitura e eu corrijo.' };
  } else {
    out.conclusao = { origem: 'nenhum', texto: 'Nenhum registro encontrado com esse valor nesta data no QuickBooks.',
      acao: 'Confira a data e o valor. Lembre que o QuickBooks pode registrar em data diferente da exibida.' };
  }
  return { rastreamento: out };
}

// v1.52: compara o saldo do Atlantyx com o saldo POR CONTA do QuickBooks numa data,
// para achar de onde vem uma diferença constante (conta a mais/a menos na soma).
// v1.53: lista as contas bancárias para o seletor da tela
// v1.54: EXCLUIR um lançamento diretamente no QuickBooks.
// Ação destrutiva e irreversível na contabilidade — por isso exige confirmação explícita
// (confirmar: true) e devolve o registro completo antes de apagar, para conferência.
const ENTIDADE_POR_TIPO = {
  despesa: 'Purchase', pagamento: 'Payment', pagto_conta: 'BillPayment', deposito: 'Deposit',
  venda: 'SalesReceipt', transferencia: 'Transfer', lancamento: 'JournalEntry',
  pagto_cartao: 'CreditCardPayment', reembolso: 'RefundReceipt', invoice: 'Invoice',
};
async function qbExcluirLancamento({ qb_txn_id, confirmar = false, esperado = null } = {}) {
  if (!qb_txn_id) throw new Error('qb_txn_id obrigatório');
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const [tipo, id] = String(qb_txn_id).split(':');
  const entidade = ENTIDADE_POR_TIPO[tipo];
  if (!entidade || !id || !/^\d+$/.test(id)) throw new Error(`Identificador inválido: ${String(qb_txn_id).substring(0, 40)}`); // v3.231: só número (vai para a consulta e para a exclusão)

  const token = await qbToken();
  const realm = qbRealmId();
  const sandbox = process.env.QB_SANDBOX === 'true';
  const base = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';

  // 1. Buscar o registro (precisamos do SyncToken e queremos mostrar o que será apagado)
  const r = await qbQuery(`select * from ${entidade} where Id = '${id}'`, token);
  const item = (r?.QueryResponse?.[entidade] || [])[0];
  if (!item) throw new Error(`Lançamento ${entidade} #${id} não encontrado no QuickBooks (já foi excluído?).`);

  const resumo = {
    entidade, id: item.Id, doc: item.DocNumber || null, data: item.TxnDate,
    valor: round(parseFloat(item.TotalAmt || 0)),
    contraparte: item.VendorRef?.name || item.CustomerRef?.name || item.EntityRef?.name || '',
    conta: item.AccountRef?.name || item.DepositToAccountRef?.name || item.BankAccountRef?.name || '',
    memo: (item.PrivateNote || '').substring(0, 200),
    vinculos: [], criado_em: item.MetaData?.CreateTime || null,
  };
  (item.Line || []).forEach(l => (l.LinkedTxn || []).forEach(lt => resumo.vinculos.push(`${lt.TxnType}#${lt.TxnId}`)));

  // v3.256: exclusão a partir da comparação com o extrato — o servidor confere que o lançamento ainda é o que a tela mostrou
  // (mesmo valor, mesma data e mesma conta bancária); se mudou no QuickBooks desde a comparação, não exclui
  if (esperado) {
    const ctas = [item.AccountRef?.value, item.DepositToAccountRef?.value, item.BankAccountRef?.value, item.CheckPayment?.BankAccountRef?.value, item.FromAccountRef?.value, item.ToAccountRef?.value,
      ...(item.Line || []).map(l => l.JournalEntryLineDetail?.AccountRef?.value)].filter(Boolean).map(String);
    const dif = [];
    if (esperado.valor != null && Math.abs(round(parseFloat(item.TotalAmt || item.Amount || 0)) - round(Math.abs(Number(esperado.valor)))) > 0.01 && !(item.Line || []).some(l => Math.abs(round(parseFloat(l.Amount || 0)) - round(Math.abs(Number(esperado.valor)))) <= 0.01)) dif.push('o valor');
    if (esperado.data && item.TxnDate !== String(esperado.data).slice(0, 10)) dif.push('a data');
    if (esperado.conta_id && !ctas.includes(String(esperado.conta_id))) dif.push('a conta bancária');
    if (dif.length) throw new Error('O lançamento mudou no QuickBooks desde a comparação (' + dif.join(', ') + ') — nada foi excluído. Refaça a comparação.');
  }
  // 2. Sem confirmação, devolve a prévia — a tela mostra e pede o "sim"
  if (!confirmar) {
    return { previa: true, sera_excluido: resumo, qb_url: _qbUrlTxn(qb_txn_id),
      aviso: resumo.vinculos.length
        ? `⚠ Este lançamento está VINCULADO a: ${resumo.vinculos.join(', ')}. Excluí-lo pode deixar a fatura/conta ligada em aberto novamente.`
        : 'Nenhum vínculo com outros lançamentos.',
      irreversivel: 'A exclusão é feita direto na sua contabilidade e NÃO pode ser desfeita pelo Atlantyx.' };
  }

  // 3. Exclusão
  const resp = await fetch(`${base}/v3/company/${realm}/${entidade.toLowerCase()}?operation=delete&minorversion=65`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ Id: item.Id, SyncToken: item.SyncToken }),
  });
  const d = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = d.Fault?.Error?.[0]?.Message || d.Fault?.Error?.[0]?.Detail || JSON.stringify(d).substring(0, 200);
    // v3.262: lançamento que está CORRESPONDIDO (match) a uma transação do feed bancário. Na tela do QuickBooks ele pergunta
    // "deseja desfazer a correspondência e excluir?"; pela API não existe essa confirmação — o QuickBooks sempre recusa.
    if (/correspond|matched|bank feed|banking/i.test(msg + ' ' + (d.Fault?.Error?.[0]?.Detail || ''))) {
      return { excluido: false, bloqueado_correspondencia: true, qb_url: _qbUrlTxn(qb_txn_id), registro: resumo,
        mensagem: 'Este lançamento está correspondido (match) a uma transação do feed bancário do QuickBooks. A API do QuickBooks não permite desfazer essa correspondência — só a tela do QuickBooks, que pergunta e confirma. Abra o lançamento pelo link e exclua lá.' };
    }
    throw new Error(`QuickBooks recusou a exclusão: ${msg}`);
  }
  // v3.260: a exclusão vai direto à API (fora do qbFetch) — limpa o cache das consultas, senão o extrato relido logo em
  // seguida ainda trazia o lançamento apagado e parecia que "não excluiu"
  try { _qbCache.clear(); } catch (_) {} try { _resCache.clear(); } catch (_) {}
  console.log(`[Financeiro] EXCLUÍDO no QuickBooks: ${entidade}#${id} · ${resumo.valor} · ${resumo.contraparte}`);
  return { excluido: true, registro: resumo, resposta_qb: d[entidade]?.status || 'Deleted' };
}

// v3.261: TROCAR A DATA de um lançamento no QuickBooks para a data do banco (comparação com o extrato OFX).
// O servidor relê o lançamento e só troca se ainda estiver na data, no valor e na conta que a tela mostrou.
async function qbTrocarData({ qb_txn_id, de, para, valor, conta_id } = {}) {
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const [tipo, id] = String(qb_txn_id || '').split(':'), entidade = ENTIDADE_POR_TIPO[tipo];
  if (!entidade || !/^\d+$/.test(id || '') || entidade === 'Invoice') throw new Error('Lançamento inválido para trocar a data');
  const dd = x => /^\d{4}-\d{2}-\d{2}$/.test(String(x || '')); if (!dd(de) || !dd(para)) throw new Error('Data inválida');
  const token = await qbToken();
  const r = await qbQuery(`select * from ${entidade} where Id = '${id}'`, token); const item = (r?.QueryResponse?.[entidade] || [])[0];
  if (!item) throw new Error(`Lançamento ${entidade} #${id} não encontrado no QuickBooks`);
  if (item.TxnDate === para) return { ja_estava: true, data: para };
  const total = round(parseFloat(item.TotalAmt ?? item.Amount ?? 0)), v = round(Math.abs(Number(valor) || 0));
  const ctas = [item.AccountRef?.value, item.DepositToAccountRef?.value, item.BankAccountRef?.value, item.CheckPayment?.BankAccountRef?.value, item.FromAccountRef?.value, item.ToAccountRef?.value,
    ...(item.Line || []).map(l => l.JournalEntryLineDetail?.AccountRef?.value)].filter(Boolean).map(String);
  const dif = [];
  if (item.TxnDate !== de) dif.push('a data (está ' + String(item.TxnDate).split('-').reverse().join('/') + ')');
  if (v && Math.abs(total - v) > 0.01 && !(item.Line || []).some(l => Math.abs(round(parseFloat(l.Amount || 0)) - v) <= 0.01)) dif.push('o valor');
  if (conta_id && !ctas.includes(String(conta_id))) dif.push('a conta bancária');
  if (dif.length) throw new Error('O lançamento mudou no QuickBooks desde a comparação (' + dif.join(', ') + ') — a data não foi trocada. Refaça a comparação.');
  // v3.262: chamada direta (para ler a mensagem inteira do QuickBooks). Primeiro a atualização parcial (só a data);
  // se o QuickBooks recusar, manda o lançamento completo com a data nova (alguns tipos exigem o objeto inteiro).
  const base = process.env.QB_SANDBOX === 'true' ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  const enviar = async corpo => { const rr = await fetch(`${base}/v3/company/${qbRealmId()}/${entidade.toLowerCase()}?minorversion=65`, { method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(corpo) });
    const j = await rr.json().catch(() => ({})); const f = j.Fault?.Error?.[0];
    return rr.ok && j[entidade] ? { ok: j[entidade] } : { erro: [f?.Message, f?.Detail].filter(Boolean).join(' — ') || ('HTTP ' + rr.status), codigo: f?.code || null }; };
  let res = await enviar({ Id: item.Id, SyncToken: item.SyncToken, sparse: true, TxnDate: para });
  if (res.erro) { const { MetaData, domain, sparse, ...cheio } = item; const r2 = await enviar({ ...cheio, TxnDate: para }); if (r2.ok) res = r2; else res = { erro: r2.erro || res.erro, codigo: r2.codigo || res.codigo }; }
  try { _qbCache.clear(); } catch (_) {}
  if (res.erro) {
    if (/correspond|matched|bank feed|banking/i.test(res.erro)) return { trocada: false, bloqueado_correspondencia: true, qb_url: _qbUrlTxn(qb_txn_id),
      mensagem: 'Este lançamento está correspondido (match) a uma transação do feed bancário — o QuickBooks não deixa mudar a data pela API. Abra no QuickBooks e mude a data lá.' };
    throw new Error('O QuickBooks recusou a troca da data: ' + res.erro.substring(0, 400));
  }
  const novo = res.ok;
  try { _resCache.clear(); } catch (_) {}
  console.log(`[Financeiro] DATA TROCADA no QuickBooks: ${entidade}#${id} ${de} → ${para}`);
  return { trocada: true, entidade, id: item.Id, de, para: novo.TxnDate };
}
// ═══ v3.256: COMPARAR O EXTRATO OFX — incluir no QuickBooks o lançamento que só está no banco ═══
// O OFX é lido no navegador; aqui chega só a linha que a pessoa clicou. O servidor confere a conta bancária e a categoria,
// e se já existe no QuickBooks lançamento igual (mesma conta, data e valor) não cria de novo.
async function ofxCategorias() {
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const token = await qbToken();
  const d = await qbQuery(`select * from Account where Active = true maxresults 1000`, token);
  const todas = d?.QueryResponse?.Account || [];
  const A = todas.filter(a => !['Bank', 'Credit Card', 'Accounts Receivable', 'Accounts Payable'].includes(a.AccountType));
  const m = a => ({ id: a.Id, nome: a.FullyQualifiedName || a.Name, tipo: a.AccountType });
  const ord = (x, y) => x.nome.localeCompare(y.nome);
  // v3.259: pagamento da fatura do cartão (ex.: "INT ITAUCARD") não é despesa — é transferência do banco para a conta do cartão
  return { cartoes: todas.filter(a => a.AccountType === 'Credit Card').map(m).sort(ord), saida: A.filter(a => ['Expense', 'Other Expense', 'Cost of Goods Sold', 'Other Current Liability', 'Other Current Asset', 'Long Term Liability', 'Equity'].includes(a.AccountType)).map(m).sort(ord),
    entrada: A.filter(a => ['Income', 'Other Income', 'Other Current Liability', 'Other Current Asset', 'Equity', 'Long Term Liability'].includes(a.AccountType)).map(m).sort(ord) };
}
async function ofxIncluir({ conta_id, data, valor, descricao, categoria_id, fitid, forcar = false } = {}) {
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  if (!/^\d+$/.test(String(conta_id || ''))) throw new Error('Conta bancária inválida');
  if (!/^\d+$/.test(String(categoria_id || ''))) throw new Error('Escolha a categoria (conta contábil) do lançamento');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) throw new Error('Data inválida');
  const v = round(Number(valor)); if (!v || !isFinite(v) || Math.abs(v) > 1e9) throw new Error('Valor inválido');
  const token = await qbToken();
  const [cb, cc] = await Promise.all([qbQuery(`select * from Account where Id = '${conta_id}'`, token), qbQuery(`select * from Account where Id = '${categoria_id}'`, token)]);
  const banco = (cb?.QueryResponse?.Account || [])[0], cat = (cc?.QueryResponse?.Account || [])[0];
  if (!banco || banco.AccountType !== 'Bank') throw new Error('A conta escolhida não é uma conta bancária no QuickBooks');
  const cartao = cat?.AccountType === 'Credit Card';
  if (!cat || ['Bank', 'Accounts Receivable', 'Accounts Payable'].includes(cat.AccountType) || (cartao && v > 0)) throw new Error('Categoria inválida para este lançamento');
  const saida = v < 0, abs = Math.abs(v);
  if (cartao) { // fatura do cartão paga pelo banco = Transfer (banco → cartão)
    if (!forcar) { const q = await qbQuery(`select * from Transfer where TxnDate = '${data}' maxresults 200`, token);
      const q2 = await qbQuery(`select * from CreditCardPayment where TxnDate = '${data}' maxresults 200`, token).catch(() => null);
      const igual = (q?.QueryResponse?.Transfer || []).find(x => Math.abs(round(parseFloat(x.Amount || 0)) - abs) <= 0.01 && String(x.FromAccountRef?.value) === String(conta_id))
        || (q2?.QueryResponse?.CreditCardPayment || []).find(x => Math.abs(round(parseFloat(x.Amount || 0)) - abs) <= 0.01 && String(x.BankAccountRef?.value) === String(conta_id));
      if (igual) return { ja_existe: true, aviso: `Já existe no QuickBooks o pagamento de cartão de ${abs.toFixed(2).replace('.', ',')} nesta conta em ${data.split('-').reverse().join('/')} (#${igual.Id}). Nada foi criado.` }; }
    const r = await qbFetch('/transfer?minorversion=65', token, 'POST', { FromAccountRef: { value: String(conta_id) }, ToAccountRef: { value: String(categoria_id) }, Amount: abs, TxnDate: data,
      PrivateNote: (String(descricao || 'Pagamento da fatura do cartão').substring(0, 300) + ' · incluído pela comparação com o extrato' + (fitid ? ' (FITID ' + String(fitid).replace(/[^\w.-]/g, '').substring(0, 40) + ')' : '')) });
    const x = r?.Transfer; if (!x?.Id) throw new Error('O QuickBooks não confirmou a inclusão');
    console.log(`[Financeiro] INCLUÍDO pelo extrato OFX: Transfer#${x.Id} · ${v} · ${banco.Name} → ${cat.Name}`);
    return { criado: true, entidade: 'Transfer', id: x.Id, qb_txn_id: 'transferencia:' + x.Id, conta: banco.Name, categoria: cat.Name };
  }
  const entidade = saida ? 'Purchase' : 'Deposit';
  if (!forcar) {
    const q = await qbQuery(`select * from ${entidade} where TxnDate = '${data}' maxresults 200`, token);
    const igual = (q?.QueryResponse?.[entidade] || []).find(x => Math.abs(round(parseFloat(x.TotalAmt || 0)) - abs) <= 0.01 && String(saida ? x.AccountRef?.value : x.DepositToAccountRef?.value) === String(conta_id));
    if (igual) return { ja_existe: true, qb_txn_id: (saida ? 'despesa:' : 'deposito:') + igual.Id, aviso: `Já existe no QuickBooks ${saida ? 'uma despesa' : 'um depósito'} de ${abs.toFixed(2).replace('.', ',')} nesta conta em ${data.split('-').reverse().join('/')} (#${igual.Id}). Nada foi criado.` };
  }
  const nota = (String(descricao || 'Lançamento do extrato').substring(0, 300) + ' · incluído pela comparação com o extrato' + (fitid ? ' (FITID ' + String(fitid).replace(/[^\w.-]/g, '').substring(0, 40) + ')' : '')).substring(0, 4000);
  const corpo = saida
    ? { PaymentType: 'Cash', AccountRef: { value: String(conta_id) }, TxnDate: data, PrivateNote: nota, Line: [{ DetailType: 'AccountBasedExpenseLineDetail', Amount: abs, Description: String(descricao || '').substring(0, 400), AccountBasedExpenseLineDetail: { AccountRef: { value: String(categoria_id) } } }] }
    : { DepositToAccountRef: { value: String(conta_id) }, TxnDate: data, PrivateNote: nota, Line: [{ DetailType: 'DepositLineDetail', Amount: abs, Description: String(descricao || '').substring(0, 400), DepositLineDetail: { AccountRef: { value: String(categoria_id) } } }] };
  const r = await qbFetch('/' + entidade.toLowerCase() + '?minorversion=65', token, 'POST', corpo);
  const x = r?.[entidade]; if (!x?.Id) throw new Error('O QuickBooks não confirmou a inclusão' + (r?.Fault ? ': ' + (r.Fault.Error?.[0]?.Detail || r.Fault.Error?.[0]?.Message || '') : ''));
  console.log(`[Financeiro] INCLUÍDO pelo extrato OFX: ${entidade}#${x.Id} · ${v} · ${banco.Name}`);
  return { criado: true, entidade, id: x.Id, qb_txn_id: (saida ? 'despesa:' : 'deposito:') + x.Id, conta: banco.Name, categoria: cat.Name };
}
// v1.55: razão (General Ledger) de uma conta numa data — dá o saldo REAL do razão,
// que é diferente do CurrentBalance e do saldo do banco.
// v1.57: saldo REAL de uma conta numa data, pelo Balanço Patrimonial.
// Substitui o retroagir a partir do CurrentBalance, que estava errado: o CurrentBalance
// inclui lançamentos com DATA FUTURA, e ao retroagir esse excesso era arrastado para trás.
// (Num caso real o razão do banco fechava o mês positivo, mas o CurrentBalance dizia
//  um valor muito negativo porque somava lançamentos datados depois do período.)
// v3.109: cache do saldo inicial expira em 5 min (antes nunca expirava — lançamento retroativo não mudava o saldo até reiniciar)
const _cacheSaldoEm = new Map();
const _cacheSaldoOrig = new Map();
class _MapTTL extends Map { set(k, v) { _cacheSaldoEm.set(k, Date.now()); try { _cacheSaldoOrig.set(k, _ultimaOrigemSaldo); } catch (_) {} return super.set(k, v); } has(k) { if (super.has(k) && Date.now() - (_cacheSaldoEm.get(k) || 0) > 300000) { super.delete(k); } return super.has(k); } }
const _cacheSaldoData = new _MapTTL();
let _saldoAberturaTruncado = false; // v1.59
let _ultimaOrigemSaldo = null, _ultimoErroSaldo = null; // v1.60.1 diagnóstico
async function qbSaldoContaNaData({ conta_id = null, data } = {}) {
  if (!qbConfigurado() || !data) return null;
  _ultimaOrigemSaldo = null; _ultimoErroSaldo = null; _saldoAberturaTruncado = false; // v1.60.1 · v3.231: o aviso de histórico truncado não fica preso na instância
  const chave = `${conta_id || 'todas'}|${data}`;
  // v1.60.1: só reaproveita o cache se o valor for VÁLIDO. Antes, se a primeira consulta
  // falhasse (throttle, timing), o null ficava guardado e todas as chamadas seguintes
  // devolviam null — mesmo quando o razão já conseguia buscar o número certo.
  if (_cacheSaldoData.has(chave)) {
    const c = _cacheSaldoData.get(chave);
    if (c != null) { _ultimaOrigemSaldo = _cacheSaldoOrig.get(chave) || _ultimaOrigemSaldo; return c; } // v3.109: a origem também vem do cache
    _cacheSaldoData.delete(chave);
  }

  // v1.72 FIX: SEM conta filtrada, o caminho oficial era pulado e caía na reserva que soma
  // TODAS as transações desde 2000 — o método que produzia os milhões. Como a tela abre sem
  // filtro por padrão, era esse o número errado que aparecia.
  // Agora, sem filtro, somamos o saldo de abertura de CADA conta pelo razão (fonte oficial).
  // v1.76 FIX TIMEOUT: consultar o razão de CADA conta em série causava 504 (6 contas ×
  // ~8s cada + espera). O Balanço Patrimonial traz TODAS as contas numa única requisição.
  if (!conta_id) {
    try {
      const token1 = await qbToken();
      const bs = await qbFetch(`/reports/BalanceSheet?start_date=${data}&end_date=${data}&accounting_method=Accrual&minorversion=65`, token1);

      // v1.84 FIX: antes eu pegava o TOTAL de uma seção do Balanço ("Cash and cash equivalents",
      // "Bank Accounts"). Essas seções agregam mais do que contas bancárias — aplicações,
      // adiantamentos, cartões — e isso somava uma parcela fixa indevida (R$ 195.500 no caso real,
      // constante em todas as datas, que é a assinatura típica desse erro).
      // Agora somamos APENAS as contas de tipo Bank, casadas pelo ID que o Balanço traz em cada linha.
      const dContas = await qbQuery(`select Id, Name from Account where AccountType = 'Bank' maxresults 100`, token1);
      const contasBank = (dContas?.QueryResponse?.Account || []);
      const idsBank = new Set(contasBank.map(a => String(a.Id)));
      const nomesBank = new Map(contasBank.map(a => [String(a.Name).toLowerCase().trim(), String(a.Id)]));

      let soma = 0; const achadas = [];
      (function varrer(n) {
        if (!n) return;
        if (Array.isArray(n)) return n.forEach(varrer);
        const cols = n.ColData;   // só linhas de dados — nunca Summary/Header (que são totais de seção)
        if (cols && cols.length >= 2) {
          const idLinha = cols[0].id != null ? String(cols[0].id) : null;
          const nome = String(cols[0].value || '').toLowerCase().trim();
          const ehBank = (idLinha && idsBank.has(idLinha)) || (!idLinha && nomesBank.has(nome));
          if (ehBank && !achadas.some(a => a.id === (idLinha || nomesBank.get(nome)))) {
            const v = parseFloat(String(cols[cols.length - 1].value || '').replace(/,/g, ''));
            if (!isNaN(v)) { soma += v; achadas.push({ id: idLinha || nomesBank.get(nome), nome: cols[0].value, valor: v }); }
          }
        }
        if (n.Rows?.Row) varrer(n.Rows.Row);
      })(bs?.Rows?.Row || bs?.Rows);

      if (achadas.length) {
        const val = round(soma);
        _cacheSaldoData.set(chave, val);
        _ultimaOrigemSaldo = 'balanco_contas_bank';
        console.log(`[QB] Saldo em ${data}: ${val} — soma de ${achadas.length} conta(s) Bank: ` +
          achadas.map(a => `${a.nome}=${a.valor}`).join(', '));
        return val;
      }
      console.warn(`[QB] Saldo em ${data}: nenhuma conta Bank localizada no Balanço (${contasBank.length} conta(s) cadastrada(s)).`);
    } catch (e) { console.warn('[QB] saldo pelo Balanço:', e.message); _ultimoErroSaldo = e.message; }
  }

  // FONTE PRIMÁRIA por conta — linha "Saldo inicial" do razão do QuickBooks
  if (conta_id) {
    try {
      const token0 = await qbToken();
      const inicioRef = new Date(new Date(data + 'T12:00:00').getTime() + 86400000).toISOString().split('T')[0];
      const rep0 = await qbFetch(`/reports/GeneralLedger?start_date=${inicioRef}&end_date=${inicioRef}&accounting_method=Accrual&minorversion=65&account=${conta_id}`, token0);
      let achado = null;
      (function p(n) {
        if (!n || achado != null) return;
        if (Array.isArray(n)) return n.forEach(p);
        if (n.ColData) {
          const c = n.ColData.map(x => x.value);
          if (/^(saldo inicial|beginning balance)/i.test(String(c[0] || '').trim())) {
            const v = parseFloat(String(c[c.length - 1] || '').replace(/,/g, ''));
            if (!isNaN(v)) achado = Math.round(v * 100) / 100;
          }
        }
        if (n.Rows?.Row) p(n.Rows.Row);
      })(rep0?.Rows?.Row || rep0?.Rows);
      if (achado != null) {
        console.log(`[QB] Saldo de abertura em ${data} (conta ${conta_id}): ${achado} — linha "Saldo inicial" do razão`);
        _cacheSaldoData.set(chave, achado);
        _ultimaOrigemSaldo = 'razao_saldo_inicial';
        return achado;
      }
      console.warn(`[QB] Razão consultado para ${inicioRef} (conta ${conta_id}) mas sem linha "Saldo inicial".`);
    } catch (e) { console.warn('[QB] saldo inicial pelo razão FALHOU:', e.message); _ultimoErroSaldo = e.message; }
  }

  // v1.72: a soma de transações desde 2000 acumula duplicidades, transferências e saldos de
  // abertura das próprias contas — foi ela que gerou os valores na casa dos milhões.
  // Só é usada COM conta filtrada (escopo pequeno e verificável) e nunca para o total geral.
  if (!conta_id) {
    console.warn('[QB] Saldo de abertura: razão não respondeu e a soma de transações não é confiável para o total geral. Devolvendo null.');
    return null;
  }

  // Reserva (apenas com conta filtrada): soma as transações da conta ATÉ a data.
  // O Balanço Patrimonial exigia localizar a conta dentro de um relatório aninhado e, quando
  // não encontrava, devolvia null → o saldo inicial virava ZERO e a coluna toda saía errada.
  // Somar as transações usa a mesma fonte que já funciona no extrato (e que sabemos estar
  // correta desde a v1.48/v1.51), então é confiável e não depende de casar nome de conta.
  try {
    const ate = data;
    const r = await qbLancamentos({ data_inicio: '2000-01-01', data_fim: ate, limite: 1000, conta_id });
    const lanc = r.lancamentos || [];
    // v1.59: se bateu no teto de registros, o histórico está incompleto e a soma seria menor
    // que a real — melhor avisar do que devolver um número errado com cara de certo.
    if (lanc.length >= 1000) {
      console.warn('[QB] Saldo de abertura: atingiu o limite de 1000 transações — histórico pode estar truncado.');
      _saldoAberturaTruncado = true;
    }
    if (r.dados_incompletos) {
      console.warn('[QB] Saldo de abertura: consulta incompleta (throttle) — não é confiável.');
      return null; // não devolve número parcial
    }
    if (lanc.length) {
      const soma = lanc.reduce((s, l) => l.tipo === 'entrada' ? s + l.valor : l.tipo === 'saida' ? s - l.valor : s, 0);
      const val = Math.round(soma * 100) / 100;
      _cacheSaldoData.set(chave, val);
      console.log(`[QB] Saldo em ${ate}${conta_id ? ' (conta ' + conta_id + ')' : ''}: ${val} — ${lanc.length} transação(ões) somada(s)`);
      return val;
    }
  } catch (e) { console.warn('[QB] saldo por transações:', e.message); }

  // Reserva: Balanço Patrimonial (mantido para o caso de a soma não retornar nada)
  try {
    const token = await qbToken();
    const rep = await qbFetch(`/reports/BalanceSheet?start_date=${data}&end_date=${data}&accounting_method=Accrual&minorversion=65`, token);

    // Nome da conta, quando filtrada
    let nomeConta = null;
    if (conta_id) {
      try {
        const d = await qbQuery(`select * from Account where Id = '${conta_id}'`, token);
        nomeConta = (d?.QueryResponse?.Account || [])[0]?.Name || null;
      } catch (_) {}
    }
    const alvo = nomeConta ? nomeConta.toLowerCase().trim() : null;

    // v1.58.1 FIX: o casamento por "includes" pegava a linha errada (ex.: um subtotal que
    // contém o nome da conta). Agora exige nome EXATO primeiro; só usa aproximação se falhar,
    // e prefere a linha que também traz o id da conta.
    let exato = null, porId = null, aproximado = null;
    (function percorrer(n) {
      if (!n) return;
      if (Array.isArray(n)) return n.forEach(percorrer);
      const cols = n.ColData || n.Header?.ColData || n.Summary?.ColData;
      if (cols && cols.length >= 2) {
        const nome = String(cols[0].value || '').toLowerCase().trim();
        const idLinha = cols[0].id != null ? String(cols[0].id) : null;
        const valor = parseFloat(String(cols[cols.length - 1].value || '').replace(/,/g, ''));
        if (!isNaN(valor)) {
          if (conta_id && idLinha && String(idLinha) === String(conta_id)) porId = valor;
          else if (alvo && nome === alvo) exato = valor;
          else if (alvo && nome && nome.includes(alvo) && aproximado == null) aproximado = valor;
          else if (!alvo && /^(bank accounts|contas banc|total bank)/i.test(nome)) exato = valor;
        }
      }
      if (n.Rows?.Row) percorrer(n.Rows.Row);
    })(rep?.Rows?.Row || rep?.Rows);
    const total = porId != null ? porId : (exato != null ? exato : aproximado);

    const resultado = total != null ? Math.round(total * 100) / 100 : null;
    _cacheSaldoData.set(chave, resultado);
    return resultado;
  } catch (e) { console.warn('[QB] saldo na data:', e.message); return null; }
}

async function qbRazaoConta({ conta_id, data_inicio, data_fim } = {}) {
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado' };
  const token = await qbToken();
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio || `${hoje.substring(0, 8)}01`;
  const fim = data_fim || hoje;
  const out = { periodo: { de: ini, ate: fim }, conta_id: conta_id || null };

  // Nome e saldos da conta
  try {
    const d = await qbQuery(`select * from Account where AccountType = 'Bank' maxresults 100`, token);
    const contas = (d?.QueryResponse?.Account || []).filter(a => a.Active !== false);
    const alvo = conta_id ? contas.find(c => String(c.Id) === String(conta_id)) : null;
    out.conta_nome = alvo?.Name || (conta_id ? 'conta ' + conta_id : 'todas as contas');
    out.saldo_contabil_hoje = alvo ? round(parseFloat(alvo.CurrentBalance || 0)) : round(contas.reduce((s, c) => s + parseFloat(c.CurrentBalance || 0), 0));
  } catch (e) { out.erro_conta = e.message; }

  // v1.58: saldo de abertura ANTES do razão — o fallback abaixo depende dele.
  // (Estava sendo calculado depois, então o fallback usava 0 como base.)
  try {
    const diaAnterior = new Date(new Date(ini + 'T12:00:00').getTime() - 86400000).toISOString().split('T')[0];
    const s = await qbSaldoContaNaData({ conta_id, data: diaAnterior });
    if (s != null) {
      out.saldo_na_data_balanco = s;
      out.saldo_na_data_fonte = `Balanço Patrimonial em ${diaAnterior} (fechamento do dia anterior ao período)`;
    }
  } catch (e) { out.erro_balanco = e.message; }

  // Razão do período
  try {
    // v1.58 FIX: a estrutura bruta provou que o QuickBooks IGNOROU os nomes de coluna que eu
    // pedia (subt_nat_amount / rbal_nat_amount) e devolvia só as 6 textuais — sem valor e sem
    // saldo. Não era erro de leitura: os números nunca vinham.
    // Agora não forçamos lista de colunas: o relatório vem com o layout PADRÃO, que já inclui
    // Amount e Balance. Se ainda faltar, tentamos os nomes alternativos aceitos pela API.
    const monta = (cols) => `start_date=${ini}&end_date=${fim}&accounting_method=Accrual&minorversion=65`
      + (cols ? `&columns=${cols}` : '') + (conta_id ? `&account=${conta_id}` : '');
    let rep = null, tentativa = null;
    for (const cols of [null, 'tx_date,txn_type,doc_num,name,memo,split_acc,amount,balance', 'tx_date,txn_type,name,amount,balance']) {
      try {
        const r = await qbFetch(`/reports/GeneralLedger?${monta(cols)}`, token);
        const nomes = (r?.Columns?.Column || []).map(c => (c.MetaData?.[0]?.Value || c.ColTitle || '').toLowerCase());
        const temValor = nomes.some(n => /amount|valor|debit|credit/.test(n));
        if (temValor || !rep) { rep = r; tentativa = cols || '(padrão)'; }
        if (temValor) break;
      } catch (e) { console.warn('[QB] GL tentativa', cols, e.message); }
    }
    out.tentativa_colunas = tentativa;

    // v1.55.1 FIX: o QuickBooks devolve os valores no formato AMERICANO ("4198.24"), com ponto
    // como separador DECIMAL. Meu código removia todos os pontos achando que eram separador de
    // milhar — "4198.24" virava 419824, e o total explodia para quatrilhões.
    const numQB = (v) => {
      if (v == null || v === '') return null;
      const s = String(v).trim();
      // formato americano: ponto decimal, vírgula opcional como milhar
      const limpo = s.replace(/[^\d.,-]/g, '').replace(/,/g, '');
      const n = parseFloat(limpo);
      return isNaN(n) ? null : Math.round(n * 100) / 100;
    };
    // v1.55.1: as colunas vêm na ordem pedida em `columns` — mapeamos pelo cabeçalho quando possível
    // v1.60 FIX: o nome real da coluna está em MetaData[].Value (ColKey), não em ColType.
    // ColType devolve só o tipo genérico (Date/String/Money) — a busca nunca achava a coluna.
    const nomesCol = (rep?.Columns?.Column || []).map(c => {
      const key = (c.MetaData || []).find(m => m.Name === 'ColKey')?.Value;
      return String(key || c.ColTitle || c.ColType || '').toLowerCase();
    });
    const idxDe = (...chaves) => {
      for (const k of chaves) { const i = nomesCol.findIndex(n => n.includes(k)); if (i >= 0) return i; }
      return -1;
    };
    const iData = idxDe('tx_date', 'date') >= 0 ? idxDe('tx_date', 'date') : 0;
    const iTipo = idxDe('txn_type', 'type');
    const iDoc = idxDe('doc_num');
    const iNome = idxDe('name');
    const iMemo = idxDe('memo');
    const iSplit = idxDe('split');
    const iValor = idxDe('subt_nat_home_amount', 'subt_nat_amount', 'amount', 'valor', 'debit');
    const iSaldo = idxDe('rbal_nat_home_amount', 'rbal_nat_amount', 'balance', 'saldo', 'running');

    const linhas = [];
    let saldoInicialRazao = null, saldoFinalRazao = null;
    (function percorrer(node) {
      if (!node) return;
      if (Array.isArray(node)) return node.forEach(percorrer);
      if (node.Rows?.Row) percorrer(node.Rows.Row);
      if (node.Header?.ColData) {
        const t = node.Header.ColData.map(c => c.value).join(' ').toLowerCase();
        if (/beginning balance|saldo inicial/.test(t)) {
          const v = node.Header.ColData.map(c => numQB(c.value)).filter(n => n != null);
          if (v.length) saldoInicialRazao = v[v.length - 1];
        }
      }
      if (node.Summary?.ColData) {
        const v = node.Summary.ColData.map(c => numQB(c.value)).filter(n => n != null);
        if (v.length) saldoFinalRazao = v[v.length - 1];
      }
      if (node.ColData && !node.Rows) {
        const c = node.ColData.map(x => x.value);
        // v1.60: "Saldo inicial" vem como linha de DADOS (não header), com o valor na coluna
        // de saldo. É o saldo de abertura oficial do QuickBooks.
        const primeiro = String(c[0] || '').toLowerCase().trim();
        if (/^(saldo inicial|beginning balance|saldo de abertura)/.test(primeiro)) {
          const v = numQB(iSaldo >= 0 ? c[iSaldo] : c[c.length - 1]);
          if (v != null) saldoInicialRazao = v;
          return;
        }
        const dataStr = String(c[iData] ?? '');
        if (dataStr && /\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4}/.test(dataStr)) {
          const valor = numQB(iValor >= 0 ? c[iValor] : c[c.length - 2]);
          const saldo = numQB(iSaldo >= 0 ? c[iSaldo] : c[c.length - 1]);
          linhas.push({ data: dataStr.substring(0, 10),
            tipo: (iTipo >= 0 ? c[iTipo] : c[1]) || '', doc: (iDoc >= 0 ? c[iDoc] : '') || '',
            nome: (iNome >= 0 ? c[iNome] : c[3]) || '', memo: (iMemo >= 0 ? c[iMemo] : '') || '',
            contrapartida: (iSplit >= 0 ? c[iSplit] : '') || '',
            valor, saldo });
        }
      }
    })(rep?.Rows?.Row || rep?.Rows);
    // v1.58: se o relatório vier sem valores, monta o razão a partir das transações da API
    // (que funcionam) — assim a tela sempre mostra algo útil, com saldo acumulado real.
    if (!linhas.length || linhas.every(l => l.valor == null)) {
      try {
        const tx = await qbLancamentos({ data_inicio: ini, data_fim: fim, limite: 1000, conta_id });
        const base = out.saldo_na_data_balanco != null ? out.saldo_na_data_balanco : 0;
        let acum = base;
        out.linhas = (tx.lancamentos || []).map(l => {
          const v = l.tipo === 'entrada' ? l.valor : l.tipo === 'saida' ? -l.valor : 0;
          acum = Math.round((acum + v) * 100) / 100;
          return { data: l.data, tipo: l.categoria || l.qb_tipo, doc: '', nome: l.descricao,
            memo: l.memo || '', contrapartida: l.conta || '', valor: v || null, saldo: acum };
        });
        out.origem_linhas = 'transacoes_api';
        out.aviso_origem = 'O relatório de razão do QuickBooks não devolveu valores para esta conta. As linhas abaixo foram montadas a partir das transações da API, com saldo acumulado a partir do Balanço Patrimonial.';
        out.movimento_periodo = round(out.linhas.reduce((s, l) => s + (l.valor || 0), 0));
        out.saldo_final_razao = out.linhas.length ? out.linhas[out.linhas.length - 1].saldo : base;
        out.saldo_inicial_razao = base;
      } catch (e) { out.erro_fallback = e.message; }
    } else { out.origem_linhas = 'relatorio_razao'; }
    out.colunas_recebidas = nomesCol;
    // v1.56: DIAGNÓSTICO — devolve a estrutura bruta do relatório para mapear o formato real.
    // Parei de adivinhar o layout: com a amostra abaixo dá para ver exatamente onde estão
    // os valores e ajustar o parsing com base em dado real, não em suposição.
    try {
      out.debug_estrutura = {
        colunas_completas: (rep?.Columns?.Column || []).map(c => ({ titulo: c.ColTitle, tipo: c.ColType, meta: c.MetaData })),
        primeiras_linhas_brutas: JSON.parse(JSON.stringify(rep?.Rows?.Row || [])).slice(0, 3),
        tem_header: !!rep?.Header, tem_summary: !!(rep?.Rows?.Row || []).some(r => r.Summary),
      };
    } catch (e) { out.debug_estrutura = { erro: e.message }; }
    out.total_linhas = linhas.length;
    out.saldo_inicial_razao = saldoInicialRazao != null ? round(saldoInicialRazao) : (linhas.length && linhas[0].saldo != null && linhas[0].valor != null ? round(linhas[0].saldo - linhas[0].valor) : null);
    out.saldo_final_razao = saldoFinalRazao != null ? round(saldoFinalRazao) : (linhas.length ? linhas[linhas.length - 1].saldo : null);
    out.movimento_periodo = round(linhas.reduce((s, l) => s + (l.valor || 0), 0));
    // v1.55.1: se o saldo inicial não veio no cabeçalho, deduz da 1ª linha (saldo − valor)
    if (out.saldo_inicial_razao == null && linhas.length && linhas[0].saldo != null && linhas[0].valor != null) {
      out.saldo_inicial_razao = round(linhas[0].saldo - linhas[0].valor);
    }
  } catch (e) { out.erro_razao = e.message; }

  out.explicacao = {
    saldo_contabil: 'CurrentBalance da conta na API — o que o Atlantyx usa como saldo de hoje.',
    saldo_razao: 'Saldo apurado pelo relatório de razão no período pedido.',
    saldo_banco: 'O QuickBooks também exibe o "saldo do banco" na tela de contas. Ele NÃO vem pela API. Se ele for diferente do contábil, a diferença é o que ainda não foi conciliado (transações que o banco já processou e o QuickBooks ainda não lançou).',
  };
  return { razao: out };
}

async function qbContasParaFiltro() {
  if (!qbConfigurado()) return { contas: [], qb_configurado: false };
  try {
    const token = await qbToken();
    const d = await qbQuery(`select * from Account where AccountType = 'Bank' maxresults 100`, token);
    const contas = (d?.QueryResponse?.Account || []).filter(a => a.Active !== false)
      .map(a => ({ id: a.Id, nome: a.Name, subtipo: a.AccountSubType || '', saldo: round(parseFloat(a.CurrentBalance || 0)) }))
      .sort((a, b) => a.nome.localeCompare(b.nome));
    return { contas, qb_configurado: true, saldo_total: round(contas.reduce((s, c) => s + c.saldo, 0)) };
  } catch (e) { return { contas: [], erro: e.message }; }
}

async function qbSaldoPorContaNaData({ data } = {}) {
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado' };
  const token = await qbToken();
  const alvo = (data || _hojeBR()).substring(0, 10);
  const out = { data: alvo, contas: [], saldo_total_hoje: 0, observacoes: [] };
  try {
    // Saldo ATUAL de cada conta
    const d = await qbQuery(`select * from Account where AccountType = 'Bank' maxresults 100`, token);
    const contas = (d?.QueryResponse?.Account || []).filter(a => a.Active !== false);
    // Relatório de balancete NA DATA pedida — dá o saldo histórico por conta
    let saldosNaData = {};
    try {
      const bs = await qbFetch(`/reports/BalanceSheet?start_date=${alvo}&end_date=${alvo}&accounting_method=Cash`, token);
      const linhas = extrairLinhasRelatorio(bs);
      linhas.forEach(l => { if (l.nome) saldosNaData[String(l.nome).toLowerCase().trim()] = l.valor; });
    } catch (e) { out.observacoes.push('Balancete na data indisponível: ' + e.message); }

    for (const a of contas) {
      const nome = a.Name;
      const saldoNaData = saldosNaData[String(nome).toLowerCase().trim()];
      out.contas.push({ id: a.Id, nome, subtipo: a.AccountSubType || '',
        saldo_hoje: round(parseFloat(a.CurrentBalance || 0)),
        saldo_na_data: saldoNaData != null ? round(saldoNaData) : null });
      out.saldo_total_hoje += parseFloat(a.CurrentBalance || 0);
    }
    out.saldo_total_hoje = round(out.saldo_total_hoje);
    out.saldo_total_na_data = out.contas.every(c => c.saldo_na_data != null)
      ? round(out.contas.reduce((s, c) => s + c.saldo_na_data, 0)) : null;

    if (out.contas.length > 1) {
      out.observacoes.push(`O fluxo do Atlantyx soma TODAS as ${out.contas.length} contas do tipo Bank. Se você está comparando com o Plano de Contas de UMA conta só, a diferença é o saldo das outras.`);
    }
    const negativas = out.contas.filter(c => c.saldo_hoje < 0);
    if (negativas.length) out.observacoes.push(`${negativas.length} conta(s) com saldo negativo: ${negativas.map(c => c.nome + ' (' + c.saldo_hoje.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}) + ')').join(', ')}.`);
  } catch (e) { out.erro = e.message; }
  return { saldo_por_conta: out };
}

async function qbContasDiagnostico() {
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado' };
  const token = await qbToken();
  const out = { contas_bank: [], contas_cartao: [], outras_relevantes: [], suspeitas: [], saldo_bank_total: 0 };
  try {
    const d = await qbQuery(`select * from Account where AccountType in ('Bank','Credit Card','Other Current Asset','Other Current Liability') maxresults 200`, token);
    const contas = (d?.QueryResponse?.Account || []).filter(a => a.Active !== false);
    for (const a of contas) {
      const item = { id: a.Id, nome: a.Name, tipo: a.AccountType, subtipo: a.AccountSubType || '',
        saldo: round(parseFloat(a.CurrentBalance || 0)), moeda: a.CurrencyRef?.value || 'BRL',
        numero: a.AcctNum || '', descricao: a.Description || '' };
      if (a.AccountType === 'Bank') { out.contas_bank.push(item); out.saldo_bank_total += item.saldo; }
      else if (a.AccountType === 'Credit Card') out.contas_cartao.push(item);
      else if (item.saldo !== 0) out.outras_relevantes.push(item);

      // Heurísticas de classificação suspeita
      const nomeLower = (a.Name + ' ' + (a.Description || '')).toLowerCase();
      const pareceCartao = /cart[aã]o|credit|visa|master|amex|elo\b/.test(nomeLower);
      if (a.AccountType === 'Bank' && pareceCartao) {
        out.suspeitas.push({ conta: a.Name, saldo: item.saldo, tipo_atual: 'Bank',
          problema: 'O nome sugere CARTÃO DE CRÉDITO, mas está classificada como conta bancária (Bank).',
          efeito: 'A dívida do cartão é somada como se fosse saldo negativo em caixa, derrubando o saldo de partida do fluxo.',
          acao: 'No QuickBooks: Plano de Contas → editar esta conta → mudar o tipo para "Cartão de crédito" (Credit Card).' });
      }
      if (a.AccountType === 'Bank' && item.saldo < 0 && !pareceCartao) {
        out.suspeitas.push({ conta: a.Name, saldo: item.saldo, tipo_atual: 'Bank',
          problema: 'Conta bancária com saldo negativo.',
          efeito: 'Entra integralmente como caixa negativo no ponto de partida da projeção.',
          acao: 'Confirme se é cheque especial de verdade. Se a conta foi importada, verifique se o saldo de abertura (opening balance) foi lançado — sem ele, só as saídas entram e o saldo fica negativo artificialmente.' });
      }
    }
    out.saldo_bank_total = round(out.saldo_bank_total);
    out.saldo_cartoes_total = round(out.contas_cartao.reduce((s, c) => s + c.saldo, 0));
    // Como ficaria se as suspeitas de cartão fossem reclassificadas
    const somaSuspeitasCartao = out.suspeitas.filter(s => /CART[AÃ]O/i.test(s.problema)).reduce((s, x) => s + x.saldo, 0);
    if (somaSuspeitasCartao !== 0) out.saldo_bank_se_corrigido = round(out.saldo_bank_total - somaSuspeitasCartao);
  } catch (e) { out.erro = e.message; }
  return { diagnostico_contas: out };
}

// v1.81: o CurrentBalance do QuickBooks INCLUI lançamentos com data futura — é o saldo do
// último dia do fluxo, não o de hoje. (Confirmado: o QB mostrava -R$ 454.854,52 considerando
// os compromissos já lançados à frente.) Esta função devolve o saldo REAL até uma data.
async function qbSaldoRealAte({ data, conta_id = null } = {}) {
  const alvo = data || _hojeBR();
  const s = await qbSaldoContaNaData({ conta_id, data: alvo });
  if (s != null) return { saldo: s, data: alvo, fonte: 'balanco_na_data', inclui_futuros: false };
  try {
    const sc = await qbSaldoContas();
    const v = conta_id
      ? round((sc.contas || []).filter(c => String(c.id) === String(conta_id)).reduce((a, c) => a + c.saldo, 0))
      : round(sc.saldo_total);
    return { saldo: v, data: alvo, fonte: 'current_balance', inclui_futuros: true,
      aviso: 'Saldo vindo do CurrentBalance do QuickBooks, que INCLUI lançamentos futuros — não é o saldo de hoje.' };
  } catch (e) { return { saldo: null, erro: e.message }; }
}

async function qbSaldoContas() {
  if (!qbConfigurado()) return { contas: [], saldo_total: 0, qb_configurado: false };
  const token = await qbToken();
  const data = await qbQuery(`select * from Account where AccountType = 'Bank'`, token);
  const accounts = data?.QueryResponse?.Account || [];
  const contas = accounts.map(a => ({
    id: a.Id,
    nome: a.Name,
    numero: a.AcctNum || '',
    tipo: a.AccountSubType || a.AccountType,
    saldo: parseFloat(a.CurrentBalance || 0),
    moeda: a.CurrencyRef?.value || 'BRL',
    ativa: a.Active !== false,
  })).filter(c => c.ativa);
  return {
    contas,
    saldo_total: contas.reduce((s, c) => s + c.saldo, 0),
    qb_configurado: true,
  };
}

function _agingGrandTotal(rep) { const gt = (rep?.Rows?.Row || []).find(r => r.group === 'GrandTotal' && r.Summary?.ColData); if (gt) { const c = gt.Summary.ColData; return parseFloat(c[c.length - 1]?.value) || 0; }
  const l = extrairLinhasRelatorio(rep).filter(x => x.tipo === 'total'); return l.length ? l[l.length - 1].valor : null; }
function extrairLinhasRelatorio(data) {
  const linhas = [];
  const rows = data?.Rows?.Row || [];
  function processRow(row, nivel = 0) {
    if (row.type === 'Section') {
      const header = row.Header?.ColData?.[0]?.value;
      if (header) linhas.push({ tipo: 'secao', label: header, nivel, valor: null });
      (row.Rows?.Row || []).forEach(r => processRow(r, nivel + 1));
      const summary = row.Summary?.ColData;
      if (summary) {
        const label = summary[0]?.value;
        const valor = parseFloat(summary[summary.length - 1]?.value || 0);
        if (label) linhas.push({ tipo: 'total', label, nivel, valor });
      }
    } else if (row.type === 'Data') {
      const cols = row.ColData || [];
      const label = cols[0]?.value;
      const valor = parseFloat(cols[cols.length - 1]?.value || 0);
      if (label) linhas.push({ tipo: 'linha', label, nivel, valor });
    }
  }
  rows.forEach(r => processRow(r));
  return linhas;
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. Painel resumo — único endpoint que o frontend chama no Sync
// ═══════════════════════════════════════════════════════════════════════════

// ═══ v3.21 — BASE ÚNICA DE CAIXA ═══
// Todas as telas de consulta do financeiro passam a usar a MESMA fonte da tela "Fluxo Detalhado
// (extrato real + previsto)", que é a que confere com o banco:
//   • saldo de hoje   = abertura do mês pelo razão do QuickBooks + lançamentos até hoje (extratoConsolidado)
//   • a receber/pagar = faturas (Invoice) e contas (Bill) EM ABERTO no QuickBooks (qbFuturosDetalhado)
// Antes, Dashboard/KPIs/Painel usavam o CurrentBalance das contas (que INCLUI lançamentos com data
// futura) e o primeiro "total" dos relatórios de aging — daí saldos diferentes do extrato e campos vazios.
const _baseCache = new Map();
async function baseCaixaHoje({ conta_id = null } = {}) {
  const chave = String(conta_id || 'todas');
  const c = _baseCache.get(chave);
  if (c && Date.now() - c.em < 60000) return c.valor;
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = hoje.substring(0, 8) + '01';
  const em30 = _diasMais(hoje, 30);
  const [ext, fut] = await Promise.all([
    extratoConsolidado({ data_inicio: ini, data_fim: hoje, incluir_simulados: false, conta_id }).catch(e => ({ _erro: e.message })), // v3.113: saldo REAL — simulação não é dinheiro no banco
    qbFuturosDetalhado({ data_inicio: hoje, data_fim: null }).catch(e => ({ recebiveis: [], pagaveis: [], erro: e.message })),
  ]);
  const reais = (fut.recebiveis || []).filter(r => !r.previsao);
  const prev = (fut.recebiveis || []).filter(r => r.previsao);
  // v3.114: termo de faturamento de cada fatura (termos_empresas.qb_invoice_id) — os alertas levam direto ao termo
  const termoPorInv = {};
  try { const ids = reais.map(r => String(r.id || '').replace(/^inv_/, '')).filter(Boolean);
    if (ids.length) { const sql = await getSql(); (await sql`SELECT e.qb_invoice_id, t.id, t.numero_termo, t.projeto FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.qb_invoice_id = ANY(${ids})`)
      .forEach(x => { termoPorInv[String(x.qb_invoice_id)] = { termo_id: x.id, termo_numero: x.numero_termo, termo_projeto: x.projeto }; }); } } catch (_) {}
  const _qbBase = process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com';
  const soma = (l, f) => round(l.filter(f || (() => true)).reduce((a, x) => a + (x.valor || 0), 0));
  const fimMes = _fimDoMes(hoje); // v3.350: contas a pagar que vencem de hoje até o fim do mês
  // v3.164: despesas que só existem na Agenda (vencidas até 60 dias + próximos 30 dias) também são "a pagar" — regra única:
  // se a mesma despesa já está no QuickBooks, vale a Bill; se só está na Agenda, vale a Agenda
  let agendaPag = [];
  if (!fut.erro) try { const sql = await getSql(); try { await _despGarantirHorizonte(sql); } catch (_) {} // v3.270
    const rows = await sql`SELECT o.id, o.data_prevista, o.valor, o.qb_txn_id, d.descricao AS despesa_desc, d.fornecedor AS despesa_forn, d.categoria AS despesa_cat
      FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
      WHERE o.status NOT IN ('paga', 'cancelada') AND o.data_prevista >= ${_diasMais(hoje, -60)} AND o.data_prevista <= ${em30}`;
    agendaPag = _agendaSemDuplicarQb(rows, fut.bills_dedupe || fut.pagaveis || []).pendentes.map(r => { const dt = _dStr(r.data_prevista);
      return { id: 'desp_' + r.id, data: dt, valor: round(parseFloat(r.valor) || 0), vencida: dt < hoje, fornecedor: r.despesa_forn || r.despesa_desc || 'Despesa programada', descricao: r.despesa_desc || 'Despesa programada', categoria: r.despesa_cat || '', doc: 'Agenda', origem: 'agenda' }; });
  } catch (e) { console.warn('[baseCaixa] agenda:', e.message); }
  const valor = {
    hoje,
    saldo_hoje: ext._erro || ext.saldo_inicial_origem === 'zero' && !ext.qb_lancamentos ? null : round(ext.saldo_final),
    saldo_abertura_mes: ext._erro ? null : round(ext.saldo_inicial),
    saldo_origem: ext._erro ? 'erro: ' + ext._erro : ext.saldo_inicial_origem,
    entradas_mes: ext._erro ? null : round(ext.total_entradas), saidas_mes: ext._erro ? null : round(ext.total_saidas),
    // v3.113: se a consulta de faturas/contas falhou, a receber/pagar ficam null ("não lido") — antes viravam R$ 0 e "nenhum recebível"
    a_receber: fut.erro ? null : soma(reais), a_receber_vencido: fut.erro ? null : soma(reais, r => r.vencida), a_receber_30d: fut.erro ? null : soma(reais, r => !r.vencida && r.data <= em30),
    qtd_receber: fut.erro ? null : reais.length, receita_prevista_marcos: soma(prev), receita_prevista_30d: soma(prev, r => !r.atrasada && r.data >= hoje && r.data <= em30), // v3.292 erro_futuros: fut.erro || null,
    // v3.85: faturas em aberto, uma a uma — alimenta os alertas de vencimento (A Receber + Dashboard LIVE)
    recebiveis_itens: fut.erro ? null : reais.map(r => { const qid = String(r.id || '').replace(/^inv_/, ''); return { id: r.id, cliente: r.cliente || String(r.descricao || '').split(' · ')[0], doc: r.doc || '', valor: round(r.valor || 0), vencimento: r.data, vencida: !!r.vencida,
      qb_id: qid || null, qb_url: qid ? `${_qbBase}/app/invoice?txnId=${qid}` : null, ...(termoPorInv[qid] || {}) }; }),
    a_pagar: fut.erro ? null : round(soma(fut.pagaveis || []) + soma(agendaPag)), a_pagar_vencido: fut.erro ? null : round(soma(fut.pagaveis || [], p => p.vencida) + soma(agendaPag, p => p.vencida)), a_pagar_30d: fut.erro ? null : round(soma(fut.pagaveis || [], p => !p.vencida && p.data <= em30) + soma(agendaPag, p => !p.vencida)),
    a_pagar_mes: fut.erro ? null : round(soma(fut.pagaveis || [], p => !p.vencida && p.data <= fimMes) + soma(agendaPag, p => !p.vencida && p.data <= fimMes)), a_pagar_mes_qtd: fut.erro ? null : (fut.pagaveis || []).filter(p => !p.vencida && p.data <= fimMes).length + agendaPag.filter(p => !p.vencida && p.data <= fimMes).length, mes_fim: fimMes, // v3.350
    // v3.352: lado do RECEBER no mês — faturas já emitidas que vencem até o fim do mês + termos/marcos/sustentações programados para faturar no mês
    a_receber_mes: fut.erro ? null : soma(reais, r => !r.vencida && r.data <= fimMes), a_receber_mes_qtd: fut.erro ? null : reais.filter(r => !r.vencida && r.data <= fimMes).length,
    receita_prevista_mes: soma(prev, r => r.data >= hoje && r.data <= fimMes), receita_prevista_mes_qtd: prev.filter(r => r.data >= hoje && r.data <= fimMes).length, receita_prevista_atrasada: soma(prev, r => r.atrasada),
    qtd_pagar: fut.erro ? null : (fut.pagaveis || []).length + agendaPag.length,
    a_pagar_quickbooks: fut.erro ? null : soma(fut.pagaveis || []), a_pagar_agenda: fut.erro ? null : soma(agendaPag), agenda_pagar_itens: fut.erro ? null : agendaPag, // v3.164
    bills_dedupe: fut.erro ? null : (fut.bills_dedupe || null), // v3.224
    pagaveis_itens: fut.erro ? null : (fut.pagaveis || []).map(p => { const qid = String(p.id || '').replace(/^bill_/, ''); return { id: p.id, data: p.data, valor: round(p.valor || 0), valor_total: round(p.valor_total || 0),
      vencida: !!p.vencida, fornecedor: p.fornecedor || String(p.descricao || '').split(' · ')[0], doc: p.doc || '', conta: p.conta || '', memo: p.memo || '', emissao: p.emissao || null,
      qb_url: qid ? `${_qbBase}/app/bill?txnId=${qid}` : null }; }), // v3.122/v3.125: recorte pelo período + drill-down linha a linha
    erro: [ext._erro, ext.qb_erro, fut.erro].filter(Boolean).join(' | ') || null,
    fonte: 'Fluxo Detalhado (extrato real + previsto)',
  };
  if (!valor.erro) _baseCache.set(chave, { em: Date.now(), valor }); // v3.113: erro não fica guardado
  return valor;
}

// v3.125: DRILL-DOWN dos cartões de caixa — faturas (A receber) e contas (A pagar) em aberto, uma a uma, com o recorte
// do período do filtro (no período · vencido antes · depois) e os próximos 30 dias; mesma base dos cartões (baseCaixaHoje).
async function caixaDetalhe({ data_inicio = null, data_fim = null, mes = null, ano = null } = {}) {
  const b = await baseCaixaHoje({});
  const hoje = b.hoje || _hojeBR(), em30 = _diasMais(hoje, 30);
  let pIni = data_inicio, pFim = data_fim;
  if (!pIni && (mes || ano)) { const a = parseInt(ano) || parseInt(hoje), m = parseInt(mes) || null; pIni = m ? `${a}-${String(m).padStart(2, '0')}-01` : `${a}-01-01`; pFim = m ? _fimDoMes(pIni) : `${a}-12-31`; }
  const marca = (x, d) => ({ ...x, faixa: !d ? 'sem data' : (pIni && d >= pIni && d <= pFim) ? 'periodo' : (pIni && d < pIni) ? 'antes' : (pFim && d > pFim) ? 'depois' : 'periodo',
    em_30d: !!d && (d < hoje || d <= em30), dias: d ? Math.round((Date.parse(d + 'T12:00:00Z') - Date.parse(hoje + 'T12:00:00Z')) / 864e5) : null });
  const receber = (b.recebiveis_itens || []).map(r => marca({ ...r, data: r.vencimento }, r.vencimento)).sort((x, y) => String(x.data).localeCompare(String(y.data)));
  const pagar = (b.pagaveis_itens || []).concat(b.agenda_pagar_itens || []).map(p => marca(p, p.data)) /* v3.164: + despesas só da Agenda */.sort((x, y) => String(x.data).localeCompare(String(y.data)));
  return { caixa_detalhe: { hoje, periodo: pIni ? { de: pIni, ate: pFim } : null, saldo_hoje: b.saldo_hoje, receber, pagar, erro: b.erro || null,
    totais: { receber: b.a_receber, pagar: b.a_pagar, receber_vencido: b.a_receber_vencido, receber_30d: b.a_receber_30d, pagar_vencido: b.a_pagar_vencido, pagar_30d: b.a_pagar_30d } } };
}
async function painelResumo({ mes, ano, data_inicio = null, data_fim = null, conta_id = null, metodo = null } = {}) {
  const resp = {
    qb_configurado: qbConfigurado(),
    timestamp: new Date().toISOString(),
    realAnual: null, // v3.113: null = não lido (antes 0 — falha do QuickBooks aparecia como "R$ 0,00")
    realMes: null,
    aReceber: 0,
    aPagar: 0,
    projetado: 0,
    saldoCaixa: null,
    lancamentos: [],
    contasReceber: { total: 0, vencido: 0, a_vencer_30d: 0 },
    contasPagar: { total: 0 },
    erros: [],
  };

  if (!qbConfigurado()) {
    resp.erros.push('QuickBooks não configurado — preencha QB_CLIENT_ID, QB_CLIENT_SECRET, QB_REFRESH_TOKEN, QB_REALM_ID no Vercel');
    return resp;
  }

  const token = await qbToken();

  // Em paralelo: DRE do ano, DRE do mês, AR, AP, saldos, lançamentos recentes
  // v1.36: período selecionável. Sem filtro = mês/ano corrente (comportamento antigo).
  // Com mês/ano escolhidos, o "mês" vira o mês inteiro selecionado e o "ano" vai até o fim dele.
  const hojeBR = _hojeBR(), anoHoje = parseInt(hojeBR.substring(0, 4)), mesHoje = parseInt(hojeBR.substring(5, 7)); // v3.112: Brasília
  const anoSel = ano ? parseInt(ano) : anoHoje;
  const mesSel = mes ? parseInt(mes) : (ano ? null : mesHoje);
  const ehPeriodoAtual = anoSel === anoHoje && (!mesSel || mesSel === mesHoje);
  let inicioMes = mesSel ? `${anoSel}-${String(mesSel).padStart(2, '0')}-01` : `${anoSel}-01-01`;
  let fimMes = mesSel
    ? (ehPeriodoAtual ? hojeBR : _fimDoMes(inicioMes))
    : (anoSel === anoHoje ? hojeBR : `${anoSel}-12-31`);
  let periodoFuturo = false;
  // dem_muyzjr88clbc: período livre de/até (Dashboard). Antes o Dashboard mandava só o mês do FIM do período —
  // em "ano" ou "trimestre" isso virava dezembro/fim do trimestre (futuro) e "Receita" e "Últimos lançamentos" saíam zerados.
  if (data_inicio && data_fim) {
    const hojeISO = hojeBR;
    inicioMes = data_inicio; fimMes = data_fim > hojeISO ? hojeISO : data_fim;
    periodoFuturo = inicioMes > fimMes; // período inteiro no futuro: ainda não há realizado
    if (periodoFuturo) fimMes = inicioMes;
  }
  const inicioAno = `${fimMes.substring(0, 4)}-01-01`;
  const hojeStr = fimMes; // fim do período selecionado
  resp.periodo = { ano: anoSel, mes: mesSel, de: inicioMes, ate: fimMes, atual: ehPeriodoAtual };

  const [pAno, pMes, ar, ap, contas, lanc] = await Promise.allSettled([
    qbPL(inicioAno, hojeStr, token, '', _met(metodo)), // v3.112: competência (accrual) — v3.124: ou caixa, conforme a tela
    periodoFuturo ? Promise.resolve(null) : qbPL(inicioMes, fimMes, token, '', _met(metodo)),
    qbFetch(`/reports/AgedReceivables?date_macro=Today`, token),
    qbFetch(`/reports/AgedPayables?date_macro=Today`, token),
    qbQuery(`select * from Account where AccountType = 'Bank'`, token),
    periodoFuturo ? Promise.resolve({ lancamentos: [] }) : qbLancamentos({ data_inicio: inicioMes, data_fim: fimMes, limite: 300, conta_id }), // v3.109: período inteiro (antes 50 por tipo)
  ]);

  // dem_muyzjr88clbc: receita = total de TOPO da DRE (antes podia pegar o subtotal de uma subconta)
  if (pAno.status === 'fulfilled') {
    const ra = dreResumo(pAno.value); resp.realAnual = ra.faturamento; resp.lucroAno = ra.lucro_liquido; resp.margemAno = ra.margem_liquida_pct;
  } else { resp.erros.push(`DRE ano: ${pAno.reason?.message}`); }

  if (pMes.status === 'fulfilled') {
    if (pMes.value) {
      const rm = dreResumo(pMes.value); // v3.112: grupos da DRE (independe do nome das contas)
      resp.realMes = rm.faturamento; resp.despMes = rm.gastos_totais; resp.lucroMes = rm.lucro_liquido; resp.margemMes = rm.margem_liquida_pct;
    } else resp.realMes = 0;
  } else { resp.erros.push(`DRE mês: ${pMes.reason?.message}`); }

  if (ar.status === 'fulfilled') {
    const linhas = extrairLinhasRelatorio(ar.value);
    const total = linhas.find(l => l.tipo === 'total' && /total/i.test(l.label))?.valor || 0;
    resp.aReceber = total;
    resp.contasReceber.total = total;
  }

  if (ap.status === 'fulfilled') {
    const linhas = extrairLinhasRelatorio(ap.value);
    const total = linhas.find(l => l.tipo === 'total' && /total/i.test(l.label))?.valor || 0;
    resp.aPagar = total;
    resp.contasPagar.total = total;
  }

  if (contas.status === 'fulfilled') {
    const accs = contas.value?.QueryResponse?.Account || [];
    resp.saldoCaixaCurrentBalance = accs.filter(a => a.Active !== false && (!conta_id || String(a.Id) === String(conta_id))).reduce((s, a) => s + parseFloat(a.CurrentBalance || 0), 0);
    resp.saldoCaixa = resp.saldoCaixaCurrentBalance;
  }
  // v3.21: saldo, a receber e a pagar pela BASE ÚNICA (mesma do Fluxo Detalhado)
  try {
    const b = await baseCaixaHoje({ conta_id }); // v3.113: respeita a conta filtrada
    if (b.saldo_hoje != null) { resp.saldoCaixa = b.saldo_hoje; resp.saldoCaixaFonte = b.fonte; }
    resp.aReceber = b.a_receber; resp.aPagar = b.a_pagar;
    resp.projetado = round((b.a_receber || 0) + b.receita_prevista_marcos);
    resp.contasReceber = { erro: b.erro_futuros || null, total: b.a_receber, vencido: b.a_receber_vencido, a_vencer_30d: b.a_receber_30d, qtd: b.qtd_receber, previsto_marcos: b.receita_prevista_marcos, itens: b.recebiveis_itens };
    resp.contasPagar = { total: b.a_pagar, vencido: b.a_pagar_vencido, a_vencer_30d: b.a_pagar_30d, qtd: b.qtd_pagar };
    // v3.122: A pagar / A receber obedecem o PERÍODO do filtro — em aberto com vencimento dentro do período (mês inteiro,
    // inclusive os dias que ainda vão vencer), e à parte o que venceu antes do período e continua em aberto.
    { const pIni = data_inicio || inicioMes, pFim = data_fim || (mesSel ? _fimDoMes(inicioMes) : `${anoSel}-12-31`);
      const recorte = (itens, campo) => { if (!itens) return null; const no = itens.filter(x => x[campo] && x[campo] >= pIni && x[campo] <= pFim), antes = itens.filter(x => x[campo] && x[campo] < pIni);
        return { valor: round(no.reduce((a, x) => a + (x.valor || 0), 0)), qtd: no.length, antes: round(antes.reduce((a, x) => a + (x.valor || 0), 0)), qtd_antes: antes.length }; };
      resp.periodo_vencimentos = { de: pIni, ate: pFim, pagar: recorte(b.pagaveis_itens && [...b.pagaveis_itens, ...(b.agenda_pagar_itens || [])], 'data'), /* v3.224: + Agenda, como o total a_pagar */ receber: recorte(b.recebiveis_itens, 'vencimento') }; }
    if (b.erro) resp.erros.push('Base de caixa: ' + b.erro);
  } catch (e) { resp.erros.push('Base de caixa: ' + e.message); }

  if (lanc.status === 'fulfilled') {
    // v3.109: os MAIS RECENTES primeiro (antes eram os 20 mais antigos do período) + a lista completa do período
    const todos = (lanc.value.lancamentos || []).slice().reverse();
    resp.lancamentos = todos.slice(0, 20);
    resp.lancamentos_periodo = todos;
    resp.caixa_periodo = { entradas: round(todos.filter(l => l.tipo === 'entrada').reduce((a, l) => a + l.valor, 0)), saidas: round(todos.filter(l => l.tipo === 'saida').reduce((a, l) => a + l.valor, 0)) };
    if (lanc.value.dados_incompletos) resp.erros.push(lanc.value.aviso_incompleto);
    resp.lancamentos_recentes = todos.filter(l => l.afeta_saldo !== false).slice(0, 20); // só o que move caixa
  }

  return resp;
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. Extrato consolidado (QB + simulados − ocultos) com saldo acumulado
// ═══════════════════════════════════════════════════════════════════════════

async function extratoConsolidado({ data_inicio, data_fim, incluir_simulados = true, conta_id = null } = {}) {
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio || new Date(Date.now() - 90 * 86400 * 1000).toISOString().split('T')[0];
  const fim = data_fim || hoje;

  // 1. Lançamentos QB (já filtrados de ocultos)
  let qbLanc = [], qbErro = null;
  try {
    // v3.21: períodos longos (Saldo Mensal = ano inteiro) estouravam 500 por tipo e perdiam lançamentos
    const _dias = (new Date(fim + 'T12:00:00') - new Date(ini + 'T12:00:00')) / 864e5;
    const r = await qbLancamentos({ data_inicio: ini, data_fim: fim, limite: _dias > 120 ? 1000 : 500, conta_id }); // v3.109: o filtro de conta agora vale para os lançamentos (antes só para o saldo inicial)
    qbLanc = r.lancamentos || [];
    if (r.erros?.length) qbErro = r.erros.join(' | ');
  } catch (e) {
    console.log('[Extrato] QB indisponível:', e.message); qbErro = e.message;
  }

  // 2. Simulados
  let simulados = [];
  if (incluir_simulados && !conta_id) { // v3.109: simulação não tem conta bancária — com uma conta escolhida, fica de fora
    try {
      const sql = await getSql();
      const rows = await sql`SELECT * FROM lancamentos_simulados
        WHERE excluido = false AND data >= ${ini} AND data <= ${fim}
        ORDER BY data ASC`;
      simulados = rows.map(r => ({
        id: r.id,
        data: String(r.data).split('T')[0],
        descricao: r.descricao,
        categoria: r.categoria,
        tipo: r.tipo,
        valor: parseFloat(r.valor),
        origem: 'simulado',
      }));
    } catch (e) {
      console.log('[Extrato] simulados:', e.message);
    }
  }

  // 3. Saldo inicial mais próximo (anterior a data_inicio)
  // v1.46 FIX: o saldo inicial vinha SÓ de um cadastro manual (saldos_iniciais). Se não houvesse
  // registro, ficava ZERO — e o extrato de um mês começava do nada, ignorando todo o histórico
  // anterior. Era o motivo de o saldo não acumular ao filtrar um período.
  // Agora: pega o saldo cadastrado mais próximo ANTES do período e soma tudo que aconteceu
  // entre essa data e o início do período. Sem cadastro nenhum, reconstrói desde o começo.
  let saldoInicial = 0;
  let saldoInicialData = null;
  let saldoInicialOrigem = 'zero';
  let saldoInicialDetalhe = null;
  let saldoInicialConferencia = null; // v1.66
  try {
    const sql = await getSql();
    const rows = await sql`SELECT * FROM saldos_iniciais WHERE data_ref <= ${ini} ORDER BY data_ref DESC LIMIT 1`;
    let baseValor = 0, baseData = null;
    if (rows[0]) {
      baseValor = parseFloat(rows[0].valor);
      baseData = String(rows[0].data_ref).split('T')[0];
      saldoInicialOrigem = 'saldo_cadastrado';
    }
    // v1.46.1 CORREÇÃO DA CORREÇÃO: reconstruir o saldo somando todo o histórico de lançamentos
    // estava ERRADO por dois motivos:
    //   (a) o QuickBooks já mantém o saldo real de cada conta bancária (CurrentBalance) — refazer
    //       essa conta manualmente acumula qualquer duplicidade existente na base;
    //   (b) a soma de "entradas - saídas" do extrato não equivale a saldo bancário (transferências
    //       entre contas, saldos de abertura das próprias contas, etc.).
    // A fonte correta é o QuickBooks. Só recuamos no tempo quando o período pedido é PASSADO,
    // e aí subtraímos do saldo atual o que aconteceu depois — que é uma conta bem menor e verificável.
    const ateAnterior = new Date(new Date(ini + 'T12:00:00').getTime() - 86400000).toISOString().split('T')[0];
    const hojeStr2 = _hojeBR(); // v3.231: Brasília

    // v1.57: FONTE PRIMÁRIA = saldo do Balanço Patrimonial no dia anterior ao período.
    // É o número que o QuickBooks mostra no razão como saldo de abertura — sem contaminação
    // de lançamentos futuros, e sem depender de retroagir cálculo nenhum.
    const diaAnterior = new Date(new Date(ini + 'T12:00:00').getTime() - 86400000).toISOString().split('T')[0];
    const saldoAberturaBS = await qbSaldoContaNaData({ conta_id, data: diaAnterior });

    let saldoHoje = null;
    try {
      const sc = await qbSaldoContas();
      if (sc?.qb_configurado) {
        saldoHoje = conta_id
          ? (sc.contas || []).filter(c => String(c.id) === String(conta_id)).reduce((s, c) => s + c.saldo, 0)
          : sc.saldo_total;
      }
    } catch (_) {}

    if (saldoAberturaBS != null) {
      saldoInicial = saldoAberturaBS;
      saldoInicialData = ini;
      saldoInicialOrigem = 'balanco_patrimonial';
      // v1.66: CONFERÊNCIA — o saldo inicial precisa bater com o saldo contábil da conta
      // na data de início. Se não bater, a tela avisa em vez de mostrar número errado calado.
      try {
        if (!conta_id) { // v3.109: o saldo cadastrado é da EMPRESA (todas as contas) — comparar com uma conta só gerava alerta falso
          const sqlC = await getSql();
          const cad = await sqlC`SELECT valor, data_ref FROM saldos_iniciais WHERE data_ref <= ${ini} ORDER BY data_ref DESC LIMIT 1`;
          if (cad.length) {
            const cadastrado = parseFloat(cad[0].valor);
            const dataCad = String(cad[0].data_ref).split('T')[0];
            if (dataCad === diaAnterior || dataCad === ini) {
              const dif = round(saldoAberturaBS - cadastrado);
              if (Math.abs(dif) > 1) {
                saldoInicialConferencia = { cadastrado: round(cadastrado), calculado: saldoAberturaBS,
                  diferenca: dif, data_base: dataCad,
                  aviso: `O saldo inicial cadastrado (${cadastrado.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}) difere do saldo contábil do QuickBooks nesta data (${saldoAberturaBS.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}) em ${Math.abs(dif).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}. O extrato usa o do QuickBooks.` };
              } else {
                saldoInicialConferencia = { confere: true, cadastrado: round(cadastrado), calculado: saldoAberturaBS };
              }
            }
          }
        }
      } catch (e) { console.warn('[extrato] conferência do saldo inicial:', e.message); }
      saldoInicialDetalhe = { saldo_abertura: saldoAberturaBS, data_base: diaAnterior,
        saldo_current_balance: saldoHoje != null ? round(saldoHoje) : null,
        truncado: _saldoAberturaTruncado,
        origem_real: _ultimaOrigemSaldo || 'soma_transacoes',
        erro_razao: _ultimoErroSaldo || null,
        observacao: (_ultimaOrigemSaldo === 'razao_saldo_inicial'
          ? `Linha "Saldo inicial" do razão do QuickBooks em ${diaAnterior.split('-').reverse().join('/')} — número oficial.`
          : `Soma das transações até ${diaAnterior.split('-').reverse().join('/')} (o razão não respondeu${_ultimoErroSaldo ? ': ' + _ultimoErroSaldo : ''}).`)
          + (_saldoAberturaTruncado ? ' ⚠ O histórico atingiu o limite de 1000 transações; o saldo pode estar incompleto — cadastre um Saldo Inicial próximo para maior precisão.' : '')
          + (saldoHoje != null && Math.abs(saldoHoje - saldoAberturaBS) > 1
             ? ` O CurrentBalance da conta (${saldoHoje.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}) difere porque inclui lançamentos de outras datas, inclusive futuras.` : '') };
    }

    // v1.60.2 FIX CRÍTICO: esta cadeia if/else if/else era INDEPENDENTE do bloco acima.
    // Quando o balanço/razão acertava o saldo mas esta cadeia caía no "else" final,
    // ela SOBRESCREVIA o valor correto com ZERO — por isso o Razão mostrava 91.913,38
    // e o Fluxo continuava errado, mesmo com a função devolvendo o número certo.
    if (saldoAberturaBS != null) {
      // já resolvido acima pela fonte oficial — não mexer
    } else if (saldoHoje != null) {
      // Reserva (só se o Balanço Patrimonial não responder): retroagir do saldo de hoje
      // v1.51 FIX: este movimento PRECISA ser idêntico ao que o extrato vai somar depois.
      // Antes havia 3 diferenças que faziam a conta não fechar:
      //   (a) período: aqui ia até HOJE, mas o extrato vai até o fim do filtro;
      //   (b) lançamentos ocultados pelo usuário eram descontados aqui mas não lá (ou vice-versa);
      //   (c) simulados entravam no extrato e não entravam aqui.
      // Agora reaproveitamos a MESMA lista que o extrato usa.
      const movDepois = await (async () => {
        try {
          const r = await qbLancamentos({ data_inicio: ini, data_fim: hojeStr2, limite: 1000, conta_id });
          // Mesma lista já vem sem os ocultos (qbLancamentos filtra internamente)
          return (r.lancamentos || []).reduce((s, l) => l.tipo === 'entrada' ? s + l.valor : l.tipo === 'saida' ? s - l.valor : s, 0);
        } catch { return 0; }
      })();
      // Simulados também entram no extrato — precisam entrar aqui para a conta fechar
      let movSimuladoAte = 0;
      if (incluir_simulados) {
        try {
          const simAte = await simList({ data_inicio: ini, data_fim: hojeStr2 });
          movSimuladoAte = (simAte.simulados || []).reduce((s, l) => s + (l.tipo === 'entrada' ? l.valor : -l.valor), 0);
        } catch (_) {}
      }
      saldoInicial = round(saldoHoje - movDepois - movSimuladoAte);
      saldoInicialData = ini;
      saldoInicialOrigem = 'quickbooks_retroagido';
      saldoInicialDetalhe = { saldo_hoje: round(saldoHoje), movimento_no_periodo_ate_hoje: round(movDepois + movSimuladoAte),
        movimento_qb: round(movDepois), movimento_simulado: round(movSimuladoAte),
        observacao: 'Saldo de hoje das contas bancárias do QuickBooks, retroagido até o início do período.' };
    } else if (baseData) {
      // Sem QuickBooks: usa o saldo cadastrado manualmente mais próximo (sem reconstruir histórico)
      saldoInicial = round(baseValor);
      saldoInicialData = baseData;
      saldoInicialOrigem = 'saldo_cadastrado';
      saldoInicialDetalhe = { saldo_base: round(baseValor), base_data: baseData,
        observacao: baseData !== ini ? `Saldo cadastrado em ${baseData}; o movimento entre essa data e ${ini} não está somado (cadastre um saldo mais próximo para maior precisão).` : null };
    } else {
      saldoInicial = 0; saldoInicialOrigem = 'zero';
      saldoInicialDetalhe = { observacao: 'Nenhum saldo bancário disponível: QuickBooks não conectado e nenhum saldo inicial cadastrado. A coluna de saldo mostra apenas a variação no período.' };
    }
  } catch (e) { console.warn('[extrato] saldo inicial:', e.message); }

  // 4. Combinar e ordenar por data
  const todos = [...qbLanc, ...simulados].sort((a, b) => {
    if (a.data === b.data) return a.origem === 'quickbooks' ? -1 : 1;
    return a.data < b.data ? -1 : 1;
  });

  // 5. Recalcular saldo acumulado
  // v1.38: linhas de 'referencia' (nota fiscal emitida) NÃO movimentam o saldo de caixa —
  // aparecem na lista para você ver a emissão, mas o saldo só muda quando o dinheiro entra.
  let saldo = saldoInicial;
  const comSaldo = todos.map(l => {
    if (l.tipo === 'entrada') saldo += l.valor;
    else if (l.tipo === 'saida') saldo -= l.valor;
    return { ...l, saldo_acumulado: Math.round(saldo * 100) / 100 };
  });

  // 6. Resumo
  const entradas = todos.filter(l => l.tipo === 'entrada').reduce((s, l) => s + l.valor, 0);
  const saidas = todos.filter(l => l.tipo === 'saida').reduce((s, l) => s + l.valor, 0);
  const notasEmitidas = todos.filter(l => l.tipo === 'referencia').reduce((s, l) => s + l.valor, 0);

  return {
    saldo_inicial: saldoInicial,
    saldo_inicial_data: saldoInicialData,
    saldo_inicial_origem: saldoInicialOrigem,     // v1.46
    saldo_inicial_detalhe: saldoInicialDetalhe,   // v1.46: base + movimento anterior
    saldo_inicial_conferencia: saldoInicialConferencia, // v1.66: cadastrado x contábil
    saldo_final: saldo,
    total_entradas: entradas,
    total_saidas: saidas,
    resultado: entradas - saidas,
    total_notas_emitidas: Math.round(notasEmitidas * 100) / 100, // v1.38: competência, não caixa
    lancamentos: comSaldo,
    contagem: {
      qb: qbLanc.length,
      simulados: simulados.length,
      total: todos.length,
    },
    periodo: { data_inicio: ini, data_fim: fim },
    qb_erro: qbErro,
    qb_lancamentos: qbLanc.length,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// v1.16: FLUXO DE CAIXA DETALHADO — extrato até hoje + futuro lançamento a
// lançamento (QB: Invoice/RecurringTransaction em aberto + Bill em aberto)
// compondo o saldo projetado, sem limite de meses fixo (até onde o QB tiver dado)
// ═══════════════════════════════════════════════════════════════════════════
// v2.98: descrição do produto/serviço faturado (campo Descrição das linhas da fatura no QuickBooks)
function _descLinhasFatura(inv) {
  const ds = (inv.Line || []).filter(l => l.DetailType === 'SalesItemLineDetail' || l.DetailType === 'DescriptionOnly')
    .map(l => String(l.Description || l.SalesItemLineDetail?.ItemRef?.name || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const unicas = [...new Set(ds)];
  if (!unicas.length) return '';
  let t = unicas.slice(0, 2).join(' / ') + (unicas.length > 2 ? ` (+${unicas.length - 2})` : '');
  if (t.length > 140) t = t.substring(0, 137) + '…';
  return ' · ' + t;
}
// v3.00: TRANSAÇÕES RECORRENTES do QuickBooks (modelos agendados) projetadas nas próximas datas.
// O QuickBooks conta com elas na previsão; o Atlantyx ignorava. Só modelos ativos e agendados.
async function qbRecorrentesProjecao({ ate, receitas = false } = {}) {   // receitas: true só na tela Projetado (coluna Recorrente)
  if (!qbConfigurado()) return { itens: [], erro: null };
  const token = await qbToken();
  const d = await qbQuery(`select * from RecurringTransaction maxresults 500`, token);
  const lista = d?.QueryResponse?.RecurringTransaction || [];
  const hojeS = _hojeBR();
  const lim = ate || _diasMais(hojeS, 366);
  const ENT = { Invoice: 'entrada', SalesReceipt: 'entrada', Deposit: 'entrada', Estimate: null, Bill: 'saida', Purchase: 'saida', Check: 'saida', CreditCardCredit: null, JournalEntry: null, Transfer: null, VendorCredit: null, CreditMemo: null, RefundReceipt: 'saida', PurchaseOrder: null };
  const itens = [], modelosReceita = [];
  // v3.426: recorrentes de RECEITA do QuickBooks ficam FORA por padrão (valem os do sistema: sustentações e recorrentes da agenda).
  // Na Agenda de Receitas → "Recorrentes QuickBooks" o fundador liga, um a um, o modelo que quiser usar (kv fin:qb_rec_receitas).
  const recCfg = receitas ? ((await _kvFin2('fin:qb_rec_receitas')) || {}) : {}; const usar = new Set((recCfg.usar || []).map(String));
  for (const w of lista) {
    const tipoEnt = Object.keys(w).find(k => w[k] && typeof w[k] === 'object' && w[k].RecurringInfo);
    if (!tipoEnt) continue;
    const t = w[tipoEnt], ri = t.RecurringInfo || {}, si = ri.ScheduleInfo || {};
    const dir = ENT[tipoEnt]; if (!dir) continue;
    // v3.02: modelos recorrentes de RECEITA não são projetados — a receita da Atlantyx entra pelas
    // faturas dos termos (e previsões dos marcos); projetar o modelo contava a mesma receita duas vezes.
    if (dir === 'entrada' && !receitas) continue;
    if (ri.Active === false || /unscheduled/i.test(String(ri.RecurType || ''))) continue;   // inativo ou sem agenda: não projeta
    const valor = parseFloat(t.TotalAmt || 0); if (!valor) continue;
    let prox = si.NextDate || si.StartDate; if (!prox) continue;
    const n = Math.max(1, parseInt(si.NumInterval) || 1), tipo = String(si.IntervalType || 'Monthly');
    let restantes = si.RemainingOccurrences != null ? parseInt(si.RemainingOccurrences) : (si.MaxOccurrences != null ? parseInt(si.MaxOccurrences) : 999);
    const fimModelo = si.EndDate || '9999-12-31';
    const nome = t.CustomerRef?.name || t.VendorRef?.name || t.EntityRef?.name || ri.Name || tipoEnt;
    const desc = tipoEnt === 'Invoice' || tipoEnt === 'SalesReceipt' ? _descLinhasFatura(t) : (t.PrivateNote ? ' · ' + String(t.PrivateNote).substring(0, 80) : '');
    if (dir === 'entrada') { const mid = String(t.Id || ri.Name); const on = usar.has(mid);
      modelosReceita.push({ id: mid, nome: ri.Name || tipoEnt, cliente: nome, descricao: String(desc || '').replace(/^ · /, ''), valor, proxima: prox, intervalo: n + ' ' + tipo, usado: on });
      if (!on) continue; }
    for (let k = 0; k < 400 && restantes > 0 && prox <= lim && prox <= fimModelo; k++) {
      if (prox > hojeS) itens.push({ id: `rec_${t.Id || ri.Name}_${prox}`, data: prox, descricao: `${nome}${desc} (recorrente: ${ri.Name || tipoEnt})`,
        categoria: 'Recorrente QB (' + tipoEnt + ')', valor, tipo: dir, origem: 'quickbooks_recorrente', no_periodo: true, cliente: nome });
      restantes--;
      if (/daily/i.test(tipo)) prox = _diasMais(prox, n);
      else if (/weekly/i.test(tipo)) prox = _diasMais(prox, 7 * n);
      else if (/yearly/i.test(tipo)) prox = _addMesesData(prox, 12 * n);
      else prox = _addMesesData(prox, n);   // Monthly (padrão)
    }
  }
  return { itens, modelos: lista.length, modelos_receita: modelosReceita };
}
// v3.426: liga/desliga um modelo recorrente de receita do QuickBooks (padrão: desligado — valem os recorrentes do sistema)
async function qbRecReceitasCfg({ id, usar } = {}) {
  if (!id) throw Object.assign(new Error('id obrigatório'), { status: 400 });
  const c = (await _kvFin2('fin:qb_rec_receitas')) || {}; const s = new Set((c.usar || []).map(String)); usar ? s.add(String(id)) : s.delete(String(id));
  await _kvFin2('fin:qb_rec_receitas', { usar: [...s], em: new Date().toISOString() }); _rpCache.v = null; return { usar: [...s] };
}
async function qbFuturosDetalhado(args = {}) {
  // v3.211: receita prevista vem da AGENDA DE RECEITAS (marcos + sustentações + avulsas, sem Estimate no QuickBooks).
  // Se a agenda falhar (ex.: banco fora), volta ao comportamento antigo (Estimates de previsão do QuickBooks).
  let rp = null; try { rp = await receitasPrevistas({ meses: 24 }); } catch (e) { console.warn('[qbFuturosDetalhado] agenda de receitas:', e.message); }
  const out = await _qbFuturosDetalhadoQB({ ...args, sem_estimativas: !!rp });
  if (rp) { out.recebiveis.push(..._rpComoRecebiveis(rp, args.data_inicio, args.data_fim)); out.agenda_receitas = { total: rp.total_ativo, qtd: rp.ativas.length, qb_conferido: rp.qb_conferido }; }
  return out;
}
// ═══ v3.217: CONTA A PAGAR EM ABERTO QUE JÁ FOI PAGA PELO EXTRATO ═══
// Padrão da conciliação: o PIX/débito entra no QuickBooks como Despesa nova ("Adicionar") em vez de "Corresponder"
// à conta a pagar (Bill). O caixa já saiu, mas a Bill segue em aberto — e o fluxo projetava a saída de novo, como
// "vencida e não paga" (havia contas de janeiro). Casa cada Bill VENCIDA com uma saída do extrato do mesmo fornecedor,
// mesmo valor e data próxima (um-para-um). Pagamento de conta (BillPayment) não entra: esse já está ligado a uma Bill.
const _bpfCache = new Map();
const _bpfId = id => String(id || '').replace(/^(bill_|qb_)/, ''); // a mesma Bill tem id 'bill_9', 'qb_9' ou '9' conforme a tela
const _bpfStop = new Set(['ltda', 'eireli', 'epp', 'cia', 'servicos', 'servico', 'comercio', 'brasil', 'internet', 'tecnologia', 'solucoes', 'consultoria', 'pagamento', 'enviado', 'recebido', 'transferencia', 'para', 'pix', 'ted', 'doc', 'santos', 'silva', 'souza', 'oliveira']);
const _bpfTokens = s => [...new Set(String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length >= 4 && !_bpfStop.has(w)))];
// v3.309: casa Bill em aberto (vencida ou vencendo em até 5 dias) com "Pagamento de conta" solto do MESMO fornecedor
// (id do QuickBooks) e mesmo valor (± máx(R$1; 0,5%)), pago a partir de 20 dias antes da emissão. Um-para-um.
async function _billsComPagamentoSolto(contas, { timeoutMs = 6000 } = {}) {
  const mapa = new Map(), hoje = _hojeBR(), lim = _diasMais(hoje, 5);
  const alvo = (contas || []).filter(b => b?.fornecedor_id && String(b.data).substring(0, 10) <= lim && (parseFloat(b.valor) || 0) > 0);
  if (!alvo.length || !qbConfigurado()) return mapa;
  const ini = alvo.reduce((m, b) => { const d = String(b.emissao || b.data).substring(0, 10); return d < m ? d : m; }, hoje);
  const desde = _diasMais(ini < _diasMais(hoje, -400) ? _diasMais(hoje, -400) : ini, -20);
  const token = await qbToken();
  const r = await Promise.race([qbQuery(`select * from BillPayment where TxnDate >= '${desde}' maxresults 1000`, token), new Promise(res => setTimeout(() => res(null), timeoutMs))]);
  const bps = (r?.QueryResponse?.BillPayment || []).map(bp => ({ bp, solto: _bpSolto(bp) })).filter(x => x.solto > 0.5);
  const usados = new Set();
  [...alvo].sort((a, b) => String(a.data).localeCompare(String(b.data))).forEach(b => {
    const v = parseFloat(b.valor) || 0, emis = String(b.emissao || b.data).substring(0, 10);
    const c = bps.filter(x => !usados.has(x.bp.Id) && x.bp.VendorRef?.value === b.fornecedor_id && Math.abs(x.solto - v) <= Math.max(1, v * 0.005) && String(x.bp.TxnDate) >= _diasMais(emis, -20))
      .sort((x, y) => Math.abs(Date.parse(x.bp.TxnDate) - Date.parse(b.data)) - Math.abs(Date.parse(y.bp.TxnDate) - Date.parse(b.data)))[0];
    if (!c) return; usados.add(c.bp.Id);
    mapa.set(_bpfId(b.id), { data: c.bp.TxnDate, descricao: 'Pagamento de conta #' + c.bp.Id + ' sem a conta ligada', conta: c.bp.CheckPayment?.BankAccountRef?.name || c.bp.CreditCardPayment?.CCAccountRef?.name || '', valor: c.solto, confianca: 'alta', pagamento_solto: c.bp.Id });
  });
  return mapa;
}
const _bpsNota = m => `Já paga no QuickBooks em ${String(m.data).split('-').reverse().join('/')}${m.conta ? ' (' + m.conta + ')' : ''} · ${_brl(m.valor)}, mas o "Pagamento de conta" foi lançado sem marcar esta conta — por isso ela continua em aberto e o valor caiu em "despesas não aplicadas" na DRE. Não entra no saldo projetado. Para corrigir: Dashboard Financeiro → 🔗 Ligar pagamentos soltos → Ligar.`;
async function _billsPagasPorFora(contas, { timeoutMs = 7000, tolerancia_dias = 45 } = {}) {
  const mapa = new Map();
  const hoje = _hojeBR();
  // v3.224: inclui as que vencem hoje e nos próximos 5 dias — PIX pago adiantado e lançado como despesa avulsa também conta
  const limVenc = _diasMais(hoje, 5);
  const vencidas = (contas || []).filter(b => b && b.id && b.data && String(b.data).substring(0, 10) <= limVenc && (parseFloat(b.valor) || 0) > 0);
  if (!vencidas.length || !qbConfigurado()) return mapa;
  const limite = _diasMais(hoje, -550);
  const minVenc = vencidas.reduce((m, b) => { const d = String(b.data).substring(0, 10); return d < m ? d : m; }, hoje);
  const ini = _diasMais(minVenc < limite ? limite : minVenc, -tolerancia_dias);
  const chave = ini + '|' + hoje;
  let c = _bpfCache.get(chave);
  if (!c || Date.now() - c.t > 10 * 60000) {
    const p = extratoConsolidado({ data_inicio: ini, data_fim: hoje, incluir_simulados: false })
      .then(ext => (ext.lancamentos || []).filter(l => l.tipo === 'saida' && (parseFloat(l.valor) || 0) > 0 && l.qb_txn_id && !String(l.qb_txn_id).startsWith('pagto_conta:')));
    c = { t: Date.now(), p }; _bpfCache.set(chave, c);
    p.catch(() => _bpfCache.delete(chave));
  }
  const saidas = await Promise.race([c.p, new Promise(r => setTimeout(() => r(null), timeoutMs))]).catch(() => null);
  if (!saidas) { // extrato longo ainda carregando: usa o último resultado gravado (até 12h) e deixa o cache esquentando
    try { const kv = await _kvFin('fin:bills_pagas_extrato');
      if (kv?.t && Date.now() - kv.t < 12 * 3600e3) vencidas.forEach(b => { const m = kv.mapa?.[_bpfId(b.id)]; if (m) mapa.set(_bpfId(b.id), m); }); } catch (_) {}
    return mapa;
  }
  const usadas = new Set();
  [...vencidas].sort((a, b) => String(a.data).localeCompare(String(b.data))).forEach(b => {
    const venc = String(b.data).substring(0, 10);
    const valores = [parseFloat(b.valor) || 0, parseFloat(b.valor_total) || 0].filter(v => v > 0);
    const toks = _bpfTokens(b.fornecedor || String(b.descricao || '').split(' · ')[0]);
    const _n = String(b.fornecedor || b.descricao || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), sin = _AG_SINON.filter(([x]) => x.test(_n)).map(([, y]) => y); // v3.447
    if (!toks.length && !sin.length) return;
    let melhor = null;
    for (const s of saidas) {
      if (usadas.has(s.qb_txn_id)) continue;
      const v = parseFloat(s.valor) || 0;
      const exato = valores.some(x => Math.abs(x - v) <= 0.01);
      if (!exato && !valores.some(x => Math.abs(x - v) <= Math.max(0.5, x * 0.005))) continue;
      const dist = Math.abs((new Date(s.data + 'T12:00:00') - new Date(venc + 'T12:00:00')) / 864e5);
      if (dist > tolerancia_dias) continue;
      const alvo = new Set(_bpfTokens([s.descricao, s.contraparte, s.memo, s.fornecedor].filter(Boolean).join(' ')));
      const m = toks.filter(t => alvo.has(t)).length;
      const sinOk = sin.length && sin.some(re => re.test([s.descricao, s.contraparte, s.memo, s.fornecedor].filter(Boolean).join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
      const ok = m >= 2 || (m === 1 && toks.length === 1) || (m === 1 && exato && dist <= 10) || (sinOk && dist <= 30);
      if (!ok) continue;
      const score = m * 10 + (exato ? 5 : 0) - dist / 10;
      if (!melhor || score > melhor.score) melhor = { s, score, dist, m };
    }
    if (melhor) {
      usadas.add(melhor.s.qb_txn_id);
      mapa.set(_bpfId(b.id), { data: melhor.s.data, descricao: melhor.s.descricao || '', valor: round(parseFloat(melhor.s.valor) || 0), conta: melhor.s.conta || '',
        qb_txn_id: melhor.s.qb_txn_id, dias: Math.round(melhor.dist), confianca: melhor.m >= 2 || toks.length === 1 ? 'alta' : 'media' });
    }
  });
  if (mapa.size) _kvFin('fin:bills_pagas_extrato').catch(() => null).then(kv => _kvFinSet('fin:bills_pagas_extrato', { t: Date.now(), mapa: { ...(kv?.t && Date.now() - kv.t < 12 * 3600e3 ? kv.mapa : {}), ...Object.fromEntries(mapa) } })).catch(() => {});
  return mapa;
}
// v3.447: despesa da Agenda já paga no QuickBooks direto do banco (despesa, cheque, transferência, imposto).
// Casa um-para-um com a saída do extrato: valor igual (± máx(R$0,50; 0,5%)), de 20 dias antes a 45 dias depois do vencimento.
//  · alta  = nome do fornecedor (ou sinônimo: Receita Federal ↔ DARF, Prefeitura ↔ ISS/DAM…) aparece na saída;
//  · media = sem nome, mas valor idêntico ao centavo, valor com centavos (não redondo) e saída única com esse valor perto da data.
const _AG_SINON = [[/receita federal|\brfb\b|secretaria da receita/, /darf|receita federal|\brfb\b|simples nacional|\bdas\b|irrf|irpj|csll|\bpis\b|cofins|\binss\b|tributo|imposto/],
  [/prefeitura|municipio|municipal/, /prefeitura|\biss\b|issqn|\bdam\b|iptu|municipal|municipio/], [/\binss\b|previdencia/, /\binss\b|\bgps\b|previdencia|esocial/], [/fgts|caixa economica/, /fgts|\bgrf\b|caixa/]];
const _sldCache = new Map();
async function _qbSaidasLeves(ini, fim) {
  const k = ini + '|' + fim, c = _sldCache.get(k); if (c && Date.now() - c.t < 10 * 60000) return c.L;
  const token = await qbToken(), L = [];
  for (let pos = 1; pos <= 4001; pos += 1000) { const d = await qbQuery(`select * from Purchase where TxnDate >= '${ini}' and TxnDate <= '${fim}' startposition ${pos} maxresults 1000`, token);
    const P = d?.QueryResponse?.Purchase || [];
    P.forEach(p => { if (p.Credit === true) return; const linhas = (p.Line || []).map(l => [l.Description, l.AccountBasedExpenseLineDetail?.AccountRef?.name, l.ItemBasedExpenseLineDetail?.ItemRef?.name].filter(Boolean).join(' ')).join(' ');
      L.push({ qb_txn_id: 'despesa:' + p.Id, data: p.TxnDate, valor: parseFloat(p.TotalAmt || 0), descricao: [p.EntityRef?.name, p.PrivateNote].filter(Boolean).join(' · ') || linhas.substring(0, 80), contraparte: p.EntityRef?.name || '', memo: p.PrivateNote || '', categoria: linhas, conta: p.AccountRef?.name || '' }); });
    if (P.length < 1000) break; }
  _sldCache.set(k, { t: Date.now(), L }); return L;
}
// v3.448: "por que segue em atraso?" — despesas pagas no QuickBooks com valor parecido (±5%) perto da data, sem exigir nome
async function despAtrasoDiag({ data, valor, fornecedor } = {}) {
  const v = parseFloat(valor) || 0, d = String(data || '').substring(0, 10); if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('data e valor obrigatórios');
  const hoje = _hojeBR(), fim = _diasMais(d, 60) < hoje ? _diasMais(d, 60) : hoje; const L = await _qbSaidasLeves(_diasMais(d, -30), fim);
  const toks = _bpfTokens(fornecedor);
  const c = L.filter(x => Math.abs(x.valor - v) <= v * 0.05 + 0.01).map(x => { const alvo = new Set(_bpfTokens([x.descricao, x.categoria].join(' ')));
    return { ...x, dif: round(x.valor - v), dias: Math.round((Date.parse(x.data) - Date.parse(d)) / 864e5), nome_bate: toks.some(t => alvo.has(t)), qb_url: _qbUrlTxn(x.qb_txn_id) }; })
    .sort((a, b) => (b.nome_bate - a.nome_bate) || (Math.abs(a.dif) - Math.abs(b.dif)) || (Math.abs(a.dias) - Math.abs(b.dias))).slice(0, 12);
  return { candidatos: c, janela: [_diasMais(d, -30), fim], total_despesas_qb: L.length };
}
async function _agendaPagasNoQb(ocs, { timeoutMs = 6000 } = {}) {
  const mapa = new Map(), hoje = _hojeBR(); if (!ocs.length || !qbConfigurado()) return mapa;
  const minV = ocs.reduce((m, o) => o.data_prevista < m ? o.data_prevista : m, hoje), lim = _diasMais(hoje, -400);
  const ini = _diasMais(minV < lim ? lim : minV, -45);
  // v3.448: consulta leve e direta das despesas pagas no QuickBooks (Purchase = despesa/cheque/cartão) — o extrato
  // consolidado é pesado e estourava o tempo, e aí nada casava
  let saidas = null; try { saidas = await _qbSaidasLeves(ini, hoje); } catch (_) {}
  if (!saidas) return mapa;
  const txt = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const usadas = new Set();
  const cand = o => { const v = o.valor, venc = o.data_prevista, nome = o.fornecedor || o.descricao || '';
    const toks = _bpfTokens(nome), n = txt(nome), sin = _AG_SINON.filter(([a]) => a.test(n)).map(([, b]) => b);
    return saidas.filter(s => !usadas.has(s.qb_txn_id)).map(s => { const sv = parseFloat(s.valor) || 0, exato = Math.abs(sv - v) <= 0.01;
      if (!exato && Math.abs(sv - v) > Math.max(0.5, v * 0.005)) return null;
      const d = (Date.parse(String(s.data).substring(0, 10)) - Date.parse(venc)) / 864e5; if (d < -20 || d > 45) return null;
      const alvoTxt = txt([s.descricao, s.contraparte, s.memo, s.fornecedor, s.categoria].filter(Boolean).join(' ')), alvo = new Set(_bpfTokens(alvoTxt));
      const m = toks.filter(t => alvo.has(t)).length, sinOk = sin.some(re => re.test(alvoTxt));
      const nomeOk = m >= 2 || (m === 1 && (toks.length === 1 || exato)) || sinOk;
      return { s, exato, dist: Math.abs(d), nomeOk, score: (nomeOk ? 100 : 0) + m * 10 + (exato ? 5 : 0) - Math.abs(d) / 10 }; }).filter(Boolean).sort((a, b) => b.score - a.score); };
  // 1º passe: com nome (alta); 2º: só valor exato com centavos, único na janela (media)
  const ordem = [...ocs].sort((a, b) => a.data_prevista.localeCompare(b.data_prevista));
  for (const o of ordem) { const best = cand(o).find(x => x.nomeOk); if (!best) continue; usadas.add(best.s.qb_txn_id);
    mapa.set(o.id, { data: String(best.s.data).substring(0, 10), descricao: best.s.descricao || best.s.contraparte || '', valor: round(parseFloat(best.s.valor) || 0), qb_txn_id: best.s.qb_txn_id, confianca: 'alta' }); }
  for (const o of ordem) { if (mapa.has(o.id) || Math.abs(o.valor - Math.round(o.valor)) < 0.005) continue;
    const L = cand(o).filter(x => x.exato && x.dist <= 20); if (L.length !== 1) continue; usadas.add(L[0].s.qb_txn_id);
    mapa.set(o.id, { data: String(L[0].s.data).substring(0, 10), descricao: L[0].s.descricao || L[0].s.contraparte || '', valor: round(parseFloat(L[0].s.valor) || 0), qb_txn_id: L[0].s.qb_txn_id, confianca: 'media' }); }
  return mapa;
}
const _bpfNota = m => `Pagamento já encontrado no extrato: ${String(m.data).split('-').reverse().join('/')} · ${m.descricao}${m.conta ? ' (' + m.conta + ')' : ''} · ${_brl(m.valor)}. A conta a pagar continua EM ABERTO no QuickBooks porque o pagamento foi lançado como despesa avulsa, sem ser ligado a ela — por isso não entra no saldo projetado. Para corrigir no QuickBooks: exclua esta conta a pagar (🗑, a despesa do extrato fica) ou apague a despesa avulsa e registre o pagamento na conta.`;

async function _qbFuturosDetalhadoQB({ data_inicio, data_fim, sem_estimativas = false } = {}) {
  // Recebíveis (Invoice em aberto) e Pagáveis (Bill em aberto) do QuickBooks,
  // um lançamento por documento — não agregado por mês.
  const out = { recebiveis: [], pagaveis: [], erro: null };
  if (!qbConfigurado()) { out.erro = 'QuickBooks não configurado'; return out; }
  try {
    const token = await qbToken();
    // v2.04 FIX: o filtro por DueDate escondia faturas EM ABERTO fora do período consultado —
    // inclusive as vencidas e não pagas, que são as mais urgentes. Uma conta em aberto é um
    // direito (ou uma obrigação) que existe hoje, independentemente do mês que você está olhando.
    // Agora trazemos TUDO que está em aberto e marcamos o que cai dentro do período.
    const limIni = '';
    const limFim = data_fim ? `and DueDate <= '${_addMeses(data_fim, 12)}'` : '';
    // v3.224: também as contas a pagar dos últimos 90 dias (pagas ou não) e futuras — para tirar da Agenda a despesa que já
    // está no QuickBooks MESMO QUE PAGA (antes só as abertas: a despesa da Agenda coberta por conta paga seguia "a pagar")
    const billsDedupeP = qbQuery(`select * from Bill where DueDate >= '${_diasMais(_hojeBR(), -90)}' maxresults 1000`, token).catch(() => null);
    const [inv, bill, prevs] = await Promise.all([
      qbQuery(`select * from Invoice where Balance > '0' ${limIni} ${limFim} orderby DueDate asc maxresults 1000`, token).catch(e => ({ _erro: e.message })),
      qbQuery(`select * from Bill where Balance > '0' ${limIni} ${limFim} orderby DueDate asc maxresults 1000`, token).catch(e => ({ _erro: e.message })),
      sem_estimativas ? Promise.resolve([]) : _qbEstimativasPrevisao(token).catch(e => ({ _erro: e.message })),   // v2.95 (v3.211: substituído pela Agenda de Receitas)
    ]);
    const _pv = await _invPrevMap(); const _dt = i => _pv[String(i.Id)] || i.DueDate || i.TxnDate;   // v3.428
    if (inv?._erro) out.erro = (out.erro ? out.erro + ' | ' : '') + 'Invoice: ' + inv._erro;
    else out.recebiveis = (inv?.QueryResponse?.Invoice || []).map(i => ({
      id: 'inv_' + i.Id, data: _dt(i), vencimento_qb: i.DueDate || null, previsao_ajustada: !!_pv[String(i.Id)], descricao: (i.CustomerRef?.name || 'Cliente') + (i.DocNumber ? ' · Fat. ' + i.DocNumber : '') + _descLinhasFatura(i),
      categoria: 'A Receber (Invoice)', valor: parseFloat(i.Balance || 0), valor_total: parseFloat(i.TotalAmt || 0), tipo: 'entrada', origem: 'quickbooks_futuro',
      vencida: i.DueDate ? i.DueDate < _hojeBR() : false,
      // v2.04: diz se cai no período consultado, sem excluir o que está fora
      no_periodo: (!data_inicio || _dt(i) >= data_inicio) && (!data_fim || _dt(i) <= data_fim),
      emissao: i.TxnDate,
      cliente: i.CustomerRef?.name || '', doc: i.DocNumber || '',   // v3.85: alerta de vencimento / cobrança por WhatsApp
    }));
    // v2.95: receita prevista dos marcos (estimativas do QuickBooks geradas pelo Atlantyx)
    // v3.02: previsão de marco já faturado (termo virou fatura mas o marco não foi concluído) não conta de novo
    const _normCli = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
    const _jaFaturada = e => out.recebiveis.some(r => r.origem === 'quickbooks_futuro' && Math.abs(r.valor - e.valor) <= Math.max(1, e.valor * 0.02)
      && Math.abs((new Date(r.data) - new Date(e.data)) / 864e5) <= 45 && (_normCli(r.descricao).startsWith(_normCli(e.cliente)) || _normCli(e.cliente).startsWith(_normCli(r.descricao).substring(0, 6))));
    out.previsoes_ignoradas = [];
    if (Array.isArray(prevs)) prevs.filter(e => (!data_fim || e.data <= _addMeses(data_fim, 12))).filter(e => { if (_jaFaturada(e)) { out.previsoes_ignoradas.push(e); return false; } return true; }).forEach(e => out.recebiveis.push({
      id: 'est_' + e.id, data: e.data, descricao: e.cliente + ' · ' + (e.descricao || 'marco') + ' (previsão)', categoria: 'Receita prevista (marco)',
      valor: e.valor, valor_total: e.valor, tipo: 'entrada', origem: 'quickbooks_previsao', previsao: true, vencida: false, emissao: e.emissao,
      no_periodo: (!data_inicio || e.data >= data_inicio) && (!data_fim || e.data <= data_fim) }));
    else if (prevs?._erro) out.erro = (out.erro ? out.erro + ' | ' : '') + 'Estimativas: ' + prevs._erro;
    if (bill?._erro) out.erro = (out.erro ? out.erro + ' | ' : '') + 'Bill: ' + bill._erro;
    else out.pagaveis = (bill?.QueryResponse?.Bill || []).map(b => ({
      id: 'bill_' + b.Id, data: b.DueDate || b.TxnDate, descricao: (b.VendorRef?.name || 'Fornecedor') + (b.DocNumber ? ' · ' + b.DocNumber : ''),
      categoria: 'A Pagar (Bill)', valor: parseFloat(b.Balance || 0), valor_total: parseFloat(b.TotalAmt || 0), tipo: 'saida', origem: 'quickbooks_futuro',
      no_periodo: (!data_inicio || (b.DueDate || b.TxnDate) >= data_inicio) && (!data_fim || (b.DueDate || b.TxnDate) <= data_fim), vencida: b.DueDate ? b.DueDate < _hojeBR() : false,
      fornecedor: b.VendorRef?.name || '', fornecedor_id: b.VendorRef?.value || null, doc: b.DocNumber || '', emissao: b.TxnDate, memo: b.PrivateNote || '', // v3.125: drill-down do cartão A pagar
      conta: [...new Set((b.Line || []).map(l => l.AccountBasedExpenseLineDetail?.AccountRef?.name).filter(Boolean))].join(', '),
    }));
    try { const bd = await billsDedupeP; if (bd) out.bills_dedupe = (bd.QueryResponse?.Bill || []).map(b => ({ id: 'bill_' + b.Id, data: b.DueDate || b.TxnDate, fornecedor: b.VendorRef?.name || '', descricao: b.VendorRef?.name || '', valor: parseFloat(b.Balance || 0), valor_total: parseFloat(b.TotalAmt || 0) })); } catch (_) {}
    // v3.217: Bill vencida cujo pagamento já está no extrato sai dos "a pagar" (vai para pagaveis_ja_pagas, só para exibir)
    out.pagaveis_ja_pagas = [];
    try { const jp = await _billsPagasPorFora(out.pagaveis);
      if (jp.size) out.pagaveis = out.pagaveis.filter(p => { const m = jp.get(_bpfId(p.id)); if (!m) return true;
        out.pagaveis_ja_pagas.push({ ...p, ja_paga: m, nota_dedup: _bpfNota(m) }); return false; });
    } catch (e) { console.warn('[qbFuturos] contas já pagas no extrato:', e.message); }
    // v3.309: conta a pagar quitada por um "Pagamento de conta" SOLTO (BillPayment do mesmo fornecedor, sem a conta ligada).
    // O extrato acima ignora BillPayments (supõe que já estão ligados) — esses não estão: o dinheiro já saiu e a conta segue aberta.
    try { const sp = await _billsComPagamentoSolto(out.pagaveis);
      if (sp.size) out.pagaveis = out.pagaveis.filter(p => { const m = sp.get(_bpfId(p.id)); if (!m) return true;
        out.pagaveis_ja_pagas.push({ ...p, ja_paga: m, nota_dedup: _bpsNota(m) }); return false; });
    } catch (e) { console.warn('[qbFuturos] contas com pagamento solto:', e.message); }
  } catch (e) { out.erro = e.message; }
  return out;
}

// ═══ v3.105: INCLUIR / EXCLUIR LANÇAMENTO FUTURO direto do fluxo de caixa — afeta o QuickBooks ═══
// Excluir: fatura a receber (Invoice), conta a pagar (Bill), previsão de marco (Estimate), lançamento com data
// futura já registrado no QuickBooks, despesa programada do Atlantyx (e a Bill dela) ou simulado. Sempre em 2 passos:
// sem "confirmar" devolve a PRÉVIA do que será apagado; com confirmar: true apaga.
// Incluir: entrada → fatura a receber (Invoice) com vencimento na data; saída → conta a pagar (Bill). Cliente /
// fornecedor que não existe no QuickBooks é criado. Opção "só simulação" grava no Atlantyx sem tocar o QuickBooks.
async function _limparCacheFin() {
  try { _resCache.clear(); } catch (_) {} // v3.112
  try { const sql = await getSql(); await sql`DELETE FROM kv_store WHERE key LIKE 'cache:fin:%'`; } catch (_) {}
  try { _qbCache.clear(); } catch (_) {}
  try { _cacheSaldoData.clear(); _bancosCache = null; } catch (_) {}
}
const _brl = v => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
async function fluxoLancamentoExcluir({ id, qb_txn_id = null, origem = '', confirmar = false, motivo = '', pago_em = null } = {}) {
  const sid = String(id || ''); const pos = sid.indexOf('_'); const pref = pos > 0 ? sid.substring(0, pos) : ''; const num = pos > 0 ? sid.substring(pos + 1) : '';
  if (/recorrente/.test(origem) || pref === 'rec') throw new Error('Este lançamento vem de uma TRANSAÇÃO RECORRENTE do QuickBooks — cada mês é gerado a partir do modelo. Para tirá-lo do fluxo, edite ou pause o modelo em QuickBooks → Transações recorrentes.');
  const sql = await getSql();
  const feito = async (r) => { await _limparCacheFin(); console.log('[Fluxo] EXCLUÍDO:', JSON.stringify(r.registro || r).substring(0, 300), motivo ? '· motivo: ' + motivo : ''); return { excluido: true, ...r }; };
  // lançamento já registrado no QuickBooks com data futura (Purchase, Deposit, JournalEntry...)
  if (!['inv', 'bill', 'est', 'desp', 'sim'].includes(pref)) {
    if (!qb_txn_id) throw new Error('Este lançamento não pode ser excluído por aqui (origem desconhecida).');
    const r = await qbExcluirLancamento({ qb_txn_id, confirmar: !!confirmar });
    if (!confirmar) return { ...r, onde: 'QuickBooks' };
    return feito({ registro: r.registro, onde: 'QuickBooks' });
  }
  if (pref === 'sim') {
    const [r] = await sql`SELECT * FROM lancamentos_simulados WHERE id = ${num} LIMIT 1`; if (!r) throw new Error('Simulação não encontrada');
    const reg = { tipo: 'Simulação (só no Atlantyx)', descricao: r.descricao, valor: parseFloat(r.valor), data: String(r.data).substring(0, 10) };
    if (!confirmar) return { previa: true, sera_excluido: reg, onde: 'Atlantyx', irreversivel: 'Só sai do Atlantyx — o QuickBooks não é afetado.' };
    await sql`UPDATE lancamentos_simulados SET excluido = true, atualizado_em = NOW() WHERE id = ${num}`;
    return feito({ registro: reg, onde: 'Atlantyx' });
  }
  if (pref === 'desp') {
    const [o] = await sql`SELECT o.*, d.descricao AS desp_desc, d.fornecedor AS desp_fornecedor FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id WHERE o.id = ${num} LIMIT 1`;
    if (!o) throw new Error('Despesa programada não encontrada');
    const reg = { tipo: 'Despesa programada (Atlantyx) — só esta ocorrência', descricao: o.desp_desc, contraparte: o.desp_fornecedor || '', valor: parseFloat(o.valor), data: String(o.data_prevista).substring(0, 10), conta_a_pagar_qb: o.qb_txn_id || null };
    if (!confirmar) return { previa: true, sera_excluido: reg, onde: o.qb_txn_id ? 'Atlantyx + QuickBooks' : 'Atlantyx',
      aviso: 'Só a ocorrência desta data sai — os outros meses da despesa programada continuam.' + (o.qb_txn_id ? ' A conta a pagar (Bill #' + o.qb_txn_id + ') dela no QuickBooks também será excluída.' : ''),
      irreversivel: o.qb_txn_id ? 'A exclusão no QuickBooks não pode ser desfeita pelo Atlantyx.' : 'O QuickBooks não é afetado.' };
    if (o.qb_txn_id) {
      const token = await qbToken();
      const b = (await qbQuery(`select * from Bill where Id = '${String(o.qb_txn_id).replace(/'/g, '')}'`, token))?.QueryResponse?.Bill?.[0];
      if (b) { if (parseFloat(b.Balance || 0) < parseFloat(b.TotalAmt || 0) - 0.009) throw new Error('A conta a pagar desta despesa já tem pagamento registrado no QuickBooks — exclua o pagamento lá antes.');
        await qbFetch('/bill?operation=delete', token, 'POST', { Id: b.Id, SyncToken: b.SyncToken }); }
    }
    await sql`UPDATE despesas_ocorrencias SET status = 'cancelada' WHERE id = ${num}`;
    return feito({ registro: reg, onde: o.qb_txn_id ? 'Atlantyx + QuickBooks' : 'Atlantyx' });
  }
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const token = await qbToken(); const idQ = String(num).replace(/'/g, '');
  if (pref === 'inv') {
    const inv = (await qbQuery(`select * from Invoice where Id = '${idQ}'`, token))?.QueryResponse?.Invoice?.[0];
    if (!inv) throw new Error('Fatura não encontrada no QuickBooks (já excluída?)');
    const recebido = parseFloat(inv.TotalAmt || 0) - parseFloat(inv.Balance || 0);
    if (recebido > 0.009) throw new Error('Esta fatura já tem ' + _brl(recebido) + ' recebido no QuickBooks — exclua o recebimento lá antes, ou ajuste a fatura em vez de excluir.');
    const reg = { tipo: 'Fatura a receber (Invoice)', doc: inv.DocNumber || inv.Id, contraparte: inv.CustomerRef?.name || '', valor: parseFloat(inv.TotalAmt || 0), vencimento: inv.DueDate || inv.TxnDate };
    let vinc = []; try { vinc = await sql`SELECT e.empresa, t.numero_termo FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.qb_invoice_id = ${inv.Id}`; } catch (_) {}
    if (!confirmar) return { previa: true, sera_excluido: reg, onde: 'QuickBooks', aviso: vinc.length ? '⚠ Esta fatura está vinculada ao termo de faturamento nº ' + vinc.map(v => v.numero_termo + ' (' + v.empresa + ')').join(', ') + ' — o vínculo será desfeito.' : null,
      irreversivel: 'A exclusão é feita direto no QuickBooks e NÃO pode ser desfeita pelo Atlantyx.' };
    await qbFetch('/invoice?operation=delete', token, 'POST', { Id: inv.Id, SyncToken: inv.SyncToken });
    try { await sql`UPDATE termos_empresas SET qb_invoice_id = NULL, qb_invoice_doc = NULL, qb_erro = ${'fatura excluída do QB pelo fluxo de caixa em ' + _hojeBR() + (motivo ? ': ' + motivo : '')} WHERE qb_invoice_id = ${inv.Id}`; } catch (_) {}
    return feito({ registro: reg, onde: 'QuickBooks' });
  }
  if (pref === 'bill') {
    const b = (await qbQuery(`select * from Bill where Id = '${idQ}'`, token))?.QueryResponse?.Bill?.[0];
    if (!b) throw new Error('Conta a pagar não encontrada no QuickBooks (já excluída?)');
    const pago = parseFloat(b.TotalAmt || 0) - parseFloat(b.Balance || 0);
    if (pago > 0.009) throw new Error('Esta conta já tem ' + _brl(pago) + ' pago no QuickBooks — exclua o pagamento lá antes.');
    const reg = { tipo: 'Conta a pagar (Bill)', doc: b.DocNumber || b.Id, contraparte: b.VendorRef?.name || '', valor: parseFloat(b.TotalAmt || 0), vencimento: b.DueDate || b.TxnDate };
    if (!confirmar) return { previa: true, sera_excluido: reg, onde: 'QuickBooks', irreversivel: 'A exclusão é feita direto no QuickBooks e NÃO pode ser desfeita pelo Atlantyx.' };
    await qbFetch('/bill?operation=delete', token, 'POST', { Id: b.Id, SyncToken: b.SyncToken });
    // v3.224: conta a pagar duplicada de um pagamento que já está no extrato → a ocorrência da Agenda fica PAGA (antes virava
    // 'cancelada' e o pagamento real sumia do histórico); sem pagamento, fica cancelada como antes
    const pg = /^\d{4}-\d{2}-\d{2}$/.test(String(pago_em || '')) ? pago_em : null;
    try { if (pg) await sql`UPDATE despesas_ocorrencias SET status = 'paga', data_pagamento = ${pg}, qb_txn_id = NULL WHERE qb_txn_id = ${b.Id} AND status <> 'paga'`;
      else await sql`UPDATE despesas_ocorrencias SET status = 'cancelada', qb_txn_id = NULL WHERE qb_txn_id = ${b.Id} AND status <> 'paga'`; } catch (_) {}
    return feito({ registro: reg, onde: 'QuickBooks' });
  }
  if (pref === 'est') {
    const e = (await qbFetch('/estimate/' + idQ, token))?.Estimate;
    if (!e) throw new Error('Previsão não encontrada no QuickBooks (já excluída?)');
    const reg = { tipo: 'Receita prevista de marco (estimativa)', doc: e.DocNumber || e.Id, contraparte: e.CustomerRef?.name || '', valor: parseFloat(e.TotalAmt || 0), vencimento: e.ExpirationDate || e.TxnDate };
    if (!confirmar) return { previa: true, sera_excluido: reg, onde: 'QuickBooks',
      aviso: 'É uma previsão gerada a partir de um marco de projeto (não é contabilidade). Se você gerar as previsões dos marcos de novo, ela volta — para tirar de vez, ajuste ou conclua o marco no projeto.',
      irreversivel: 'A estimativa é apagada do QuickBooks.' };
    await _qbApagarEstimativa(e.Id, e.SyncToken, token);
    try { await sql`UPDATE projetos_marcos SET previsao_qb_estimate_id = NULL, previsao_qb_doc = NULL WHERE previsao_qb_estimate_id = ${String(e.Id)}`; } catch (_) {}
    return feito({ registro: reg, onde: 'QuickBooks' });
  }
  throw new Error('Tipo de lançamento não reconhecido');
}
async function _qbClienteAchar(nome, token) {
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const alvo = norm(nome); if (!alvo) return null;
  const lista = (await qbQuery(`select Id, DisplayName, CompanyName from Customer where Active = true maxresults 1000`, token))?.QueryResponse?.Customer || [];
  let c = lista.find(x => norm(x.DisplayName) === alvo || norm(x.CompanyName) === alvo);
  if (!c) c = lista.find(x => { const n = norm(x.DisplayName); return n && n.length > 3 && (n.includes(alvo) || alvo.includes(n)); });
  return c ? { id: c.Id, nome: c.DisplayName } : null;
}
async function fluxoLancamentoIncluir({ tipo, data, valor, descricao, contraparte, categoria = '', no_quickbooks = true } = {}) {
  tipo = tipo === 'entrada' ? 'entrada' : tipo === 'saida' ? 'saida' : null;
  if (!tipo) throw Object.assign(new Error('Escolha se é entrada (receita) ou saída (despesa)'), { status: 400 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) throw Object.assign(new Error('Informe a data (vencimento) do lançamento'), { status: 400 });
  const vNum = Math.round((typeof valor === 'number' ? valor : /,/.test(String(valor)) ? parseFloat(String(valor).replace(/\./g, '').replace(',', '.')) : parseFloat(valor)) * 100) / 100;
  if (!(vNum > 0)) throw Object.assign(new Error('Informe um valor maior que zero'), { status: 400 });
  const desc = String(descricao || '').trim().substring(0, 400); if (!desc) throw Object.assign(new Error('Informe a descrição'), { status: 400 });
  const sql = await getSql();
  if (!no_quickbooks) {
    const id = 'fx' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await sql`INSERT INTO lancamentos_simulados (id, data, descricao, categoria, tipo, valor, atualizado_em) VALUES (${id}, ${data}, ${desc}, ${categoria || 'Simulação'}, ${tipo}, ${vNum}, NOW())`;
    await _limparCacheFin();
    return { criado: true, onde: 'Atlantyx (simulação)', id: 'sim_' + id };
  }
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const nome = String(contraparte || '').trim().substring(0, 100);
  if (!nome) throw Object.assign(new Error(tipo === 'entrada' ? 'Informe o cliente (quem vai pagar)' : 'Informe o fornecedor (a quem vamos pagar)'), { status: 400 });
  const token = await qbToken(); const sandbox = process.env.QB_SANDBOX === 'true';
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const txnDate = data < hoje ? data : hoje;
  const nota = 'Lançado pelo fluxo de caixa do Atlantyx OS em ' + hoje.split('-').reverse().join('/');
  if (tipo === 'saida') {
    let forn = await qbBuscarFornecedor(nome, token, qbRealmId(), sandbox), criado = false;
    if (!forn) { const r = await qbFetch('/vendor', token, 'POST', { DisplayName: nome.replace(/[:\t\n]/g, ' '), CompanyName: nome }); forn = { id: r?.Vendor?.Id, nome: r?.Vendor?.DisplayName }; criado = true; }
    const conta = await qbContaDespesaPadrao(token, qbRealmId(), sandbox, categoria || null);
    const r = await qbFetch('/bill', token, 'POST', { VendorRef: { value: String(forn.id) }, TxnDate: txnDate, DueDate: data, PrivateNote: nota + ' · ' + desc,
      Line: [{ Amount: vNum, DetailType: 'AccountBasedExpenseLineDetail', Description: desc, AccountBasedExpenseLineDetail: { AccountRef: { value: String(conta.id) } } }] });
    await _limparCacheFin();
    return { criado: true, onde: 'QuickBooks', entidade: 'Conta a pagar (Bill)', id: 'bill_' + r?.Bill?.Id, doc: r?.Bill?.DocNumber || r?.Bill?.Id, contraparte: forn.nome, contraparte_criada: criado, conta: conta.nome };
  }
  let cli = await _qbClienteAchar(nome, token), criado = false;
  if (!cli) { const c = await qbClienteCriar({ nome, notas: 'Criado pelo fluxo de caixa do Atlantyx OS' }); cli = { id: c.id, nome: c.nome }; criado = !!c.criado; }
  const item = await _qbItemPrevisao(token);
  const r = await qbFetch('/invoice', token, 'POST', { CustomerRef: { value: String(cli.id) }, TxnDate: txnDate, DueDate: data, PrivateNote: nota,
    Line: [{ Amount: vNum, DetailType: 'SalesItemLineDetail', Description: desc, SalesItemLineDetail: { ItemRef: { value: String(item.Id) }, Qty: 1, UnitPrice: vNum } }] });
  await _limparCacheFin();
  return { criado: true, onde: 'QuickBooks', entidade: 'Fatura a receber (Invoice)', id: 'inv_' + r?.Invoice?.Id, doc: r?.Invoice?.DocNumber || r?.Invoice?.Id, contraparte: cli.nome, contraparte_criada: criado, item: item.Name };
}

// v3.219: VENCIDOS EM ABERTO — saíram do extrato projetado (não têm data para acontecer) e ficam no Dashboard → Financeiro.
// Fatura "paga parcialmente" com resto = imposto retido na fonte (IR 1,5% · CSRF 4,65% · os dois 6,15% · com ISS) é marcada:
// esse resto não entra no caixa — falta registrar a retenção no recebimento no QuickBooks.
const _RETENCOES = [[0.015, 'IR 1,5%'], [0.0465, 'PIS/COFINS/CSLL 4,65%'], [0.0615, 'IR 1,5% + PIS/COFINS/CSLL 4,65%'], [0.0815, 'IR + CSRF + ISS 2%'], [0.1115, 'IR + CSRF + ISS 5%'], [0.065, 'CSRF + ISS 2%'], [0.0965, 'CSRF + ISS 5%'], [0.035, 'IR + ISS 2%'], [0.02, 'ISS 2%'], [0.05, 'ISS 5%'], [0.11, 'INSS 11%']];
function _retencaoProvavel(aberto, total) {
  if (!(aberto > 0) || !(total > aberto)) return null;
  const r = aberto / total; const hit = _RETENCOES.find(([p]) => Math.abs(r - p) <= 0.0006);
  return hit ? hit[1] : null;
}

// ═══ v3.244: PENDÊNCIAS FINANCEIRAS — UMA lista, sem repetição, para o Dashboard → Financeiro ═══
// Antes a aba mostrava o e-mail das 8h inteiro + "Vencidos em aberto" + "Recebíveis em risco" + "Receita em risco" + marcos:
// o mesmo atraso aparecia em 3 ou 4 quadros. Aqui cada pendência aparece uma vez, com o que fazer:
//  · a pagar vencido (QuickBooks + agenda) · a pagar hoje · a receber vencido (fatura do QuickBooks) · fatura com saldo
//    = imposto retido (fechar no QuickBooks) · receita prevista atrasada sem fatura · termo com pendência · possível duplicado
async function pendenciasFin() {
  const hoje = _hojeBR(); const itens = [], erros = [];
  const [dR, vR, tR] = await Promise.allSettled([pagamentosDoDiaEPendentes(), vencidosPainel(), _relTermos()]);
  const d = dR.status === 'fulfilled' ? dR.value : null; if (!d) erros.push('pagamentos: ' + (dR.reason?.message || ''));
  const v = vR.status === 'fulfilled' ? vR.value : null; if (!v) erros.push('vencidos: ' + (vR.reason?.message || ''));
  const t = tR.status === 'fulfilled' ? tR.value : null; if (!t) erros.push('termos: ' + (tR.reason?.message || ''));
  const nrm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '').substring(0, 14);
  const chaves = new Set(); const unico = (k) => { if (chaves.has(k)) return false; chaves.add(k); return true; };
  // a pagar vencido (o painel de vencidos já junta QuickBooks e agenda, sem repetir)
  // v3.246: pago parcialmente não é pendência (fatura/conta com parte já paga, inclusive saldo = imposto retido)
  const parcial = x => Number(x.valor_total) > Number(x.valor) + 0.01;
  // v3.449: o detector de duplicados já sabe quais itens da Agenda foram PAGOS no QuickBooks ("pago, mas segue a pagar na Agenda")
  // — esses não são "a pagar vencido": a baixa é automática aqui e ficam só como aviso de duplicado
  let _px = null, pagosQb = new Set(); try { if (d) { _px = await _relPagamentosExtra(d);
    for (const p of _px.duplicados || []) if (p.tipo === 'baixa') for (const x of [p.a, p.b]) if (x.fonte !== 'quickbooks' && x.situacao === 'pendente' && x.id) pagosQb.add('desp_' + x.id); } } catch (_) {}
  for (const x of v?.pagar || []) if (!pagosQb.has(String(x.id)) && !parcial(x) && unico('p|' + nrm(x.contraparte) + '|' + round(x.valor))) itens.push({ grupo: 'pagar_vencido', gravidade: x.dias > 7 ? 'alta' : 'media', titulo: x.contraparte || 'Conta a pagar',
    detalhe: 'venceu em ' + x.vencimento.split('-').reverse().join('/') + ' (' + x.dias + ' dia' + (x.dias > 1 ? 's' : '') + ')' + (x.doc ? ' · ' + x.doc : '') + (x.obs ? ' · ' + x.obs : ''), valor: x.valor, dias: x.dias, tela: 's3agenda' });
  // a pagar hoje
  for (const x of d?.listaDia || []) if (unico('p|' + nrm(x.fornecedor || x.descricao) + '|' + round(x.valor))) itens.push({ grupo: 'pagar_hoje', gravidade: 'media', titulo: x.fornecedor || x.descricao,
    detalhe: 'vence hoje' + (x.categoria ? ' · ' + x.categoria : ''), valor: x.valor, dias: 0, tela: 's3agenda', link: x.qb_url || null });
  // a receber vencido (fatura em aberto) e fatura cujo saldo é só a retenção
  for (const x of v?.receber || []) { if (parcial(x) || x.retencao_provavel || !unico('r|' + nrm(x.contraparte) + '|' + round(x.valor))) continue;
    if (x.retencao_provavel) itens.push({ grupo: 'retencao', gravidade: 'baixa', titulo: x.contraparte + (x.doc ? ' · fatura ' + x.doc : ''), detalhe: 'saldo = imposto retido (' + x.retencao_provavel + ') — registrar a retenção no recebimento no QuickBooks', valor: x.valor, dias: x.dias, tela: 's3conciliacao' });
    else itens.push({ grupo: 'receber_vencido', gravidade: x.dias > 15 ? 'alta' : 'media', titulo: x.contraparte + (x.doc ? ' · fatura ' + x.doc : ''), detalhe: 'venceu em ' + x.vencimento.split('-').reverse().join('/') + ' (' + x.dias + ' dia' + (x.dias > 1 ? 's' : '') + ')' + (x.obs ? ' · ' + x.obs : ''), valor: x.valor, dias: x.dias, tela: 's3conciliacao' }); }
  // v3.246: faturas com saldo = imposto retido também são pagas parcialmente — saem da lista (ajuste em Kanban de Faturamento → 🧾 Retenções)
  // receita prevista atrasada que ainda não virou fatura
  try { const rp = await receitasPrevistas({ meses: 3 });
    for (const o of (rp.ativas || []).filter(o => o.status === 'atrasada')) if (unico('r|' + nrm(o.cliente || o.descricao) + '|' + round(o.valor))) {
      const dd = o.data_prevista ? Math.round((Date.parse(hoje) - Date.parse(o.data_prevista)) / 864e5) : null;
      itens.push({ grupo: 'receita_atrasada', gravidade: dd > 15 ? 'alta' : 'media', titulo: (o.cliente ? o.cliente + ' · ' : '') + (o.descricao || 'Receita prevista'), detalhe: 'prevista para ' + String(o.data_prevista || '').split('-').reverse().join('/') + ' e ainda sem fatura no QuickBooks', valor: round(o.valor), dias: dd, tela: 's3agendarec' }); } }
  catch (e) { erros.push('receitas previstas: ' + e.message); }
  // termos com pendência (sem nota, sem data de pagamento, atrasado…) — um item por termo
  let termosParciais = new Set(); try { const ids = (t?.criticos || []).map(x => x.id).filter(Boolean); if (ids.length) { const sq = await getSql();
    termosParciais = new Set((await sq`SELECT DISTINCT termo_id FROM termos_empresas WHERE termo_id = ANY(${ids}) AND (pagamento_status IN ('pago', 'parcial') OR pagamento_valor > 0)`).map(r => r.termo_id)); } } catch (_) {
    try { const ids = (t?.criticos || []).map(x => x.id).filter(Boolean); if (ids.length) { const sq = await getSql(); termosParciais = new Set((await sq`SELECT DISTINCT termo_id FROM termos_empresas WHERE termo_id = ANY(${ids}) AND pagamento_status IN ('pago', 'parcial')`).map(r => r.termo_id)); } } catch (_) {} }
  for (const x of (t?.criticos || []).filter(x => !termosParciais.has(x.id))) itens.push({ grupo: 'termo', gravidade: (x.prazo_etapa?.estourado || (x.dias != null && x.dias >= 30)) ? 'alta' : 'media', titulo: 'Termo ' + (x.numero || '') + ' · ' + (x.cliente || x.projeto || ''),
    detalhe: (x.pendencias || []).map(p => typeof p === 'string' ? p : (p.texto || p.titulo || p.msg || '')).filter(Boolean).slice(0, 3).join(' · ') + (x.prazo_etapa?.estourado ? ' · etapa ' + x.prazo_etapa.etapa + ' ' + x.prazo_etapa.texto : '') || 'pendência no termo', valor: x.valor, dias: x.dias, tela: 's3fatkanban', termo_id: x.id });
  // possíveis pagamentos duplicados no mês
  try { if (d) { const px = _px || await _relPagamentosExtra(d); const ign = new Set(Object.keys((await _kvFin('fin:dup_ignorados')) || {}));
    const ori = x => (x.fonte === 'quickbooks' ? 'QuickBooks' + (/pagamento de conta/i.test(x.categoria || '') ? ' (pagamento de conta)' : /conta a pagar/i.test(x.categoria || '') ? ' (conta a pagar)' : ' (despesa paga' + (x.conta ? ' pela conta ' + x.conta : '') + ')') : 'Agenda') + ' · ' + x.situacao + ' em ' + String(x.data).split('-').reverse().join('/')
      + (x.fonte === 'quickbooks' ? ' · ' + String(x.categoria || '').replace(/^QuickBooks · /, '') : '') + (x.memo ? ' · “' + x.memo + '”' : x.descricao && x.descricao !== x.fornecedor ? ' · “' + x.descricao + '”' : '');
    for (const p of px.duplicados || []) { if (ign.has(p.chave)) continue;
      const pend = [p.a, p.b].find(x => x.situacao === 'pendente' && x.fonte !== 'quickbooks' && x.id);
      itens.push({ grupo: 'duplicado', gravidade: 'media', titulo: (p.a.fornecedor || p.a.descricao) + (p.tipo === 'baixa' ? ' — pago, mas segue a pagar na Agenda' : ' — possível pagamento em dobro'),
        detalhe: (p.tipo === 'baixa' ? 'Mesmo fornecedor e valor: ' : 'Mesmo fornecedor e valor em até 5 dias: ') + ori(p.a) + '  ×  ' + ori(p.b) + (p.tipo === 'baixa' ? ' — se é a mesma conta, marque a da Agenda como paga (ou exclua)' : ' — confira se pagou duas vezes'),
        valor: p.valor, tela: [p.a, p.b].some(x => x.fonte !== 'quickbooks') ? 's3agenda' : null, dup_chave: p.chave, oco_id: pend?.id || null, oco_data: pend?.data || null,
        links: [p.a, p.b].map((x, k) => x.qb_url ? { rot: (k ? '2º' : '1º') + ' no QuickBooks', url: x.qb_url } : null).filter(Boolean) }); } } } catch (e) { erros.push('duplicados: ' + e.message); }
  const peso = { alta: 0, media: 1, baixa: 2 };
  itens.sort((a, b) => peso[a.gravidade] - peso[b.gravidade] || (b.valor || 0) - (a.valor || 0));
  const soma = g => { const l = itens.filter(i => i.grupo === g); return { qtd: l.length, valor: round(l.reduce((s, i) => s + (i.valor || 0), 0)) }; };
  return { hoje, itens, numeros: { pagar_vencido: soma('pagar_vencido'), pagar_hoje: soma('pagar_hoje'), receber_vencido: soma('receber_vencido'), receita_atrasada: soma('receita_atrasada'), termo: soma('termo'), retencao: soma('retencao'), duplicado: soma('duplicado') },
    total_alta: itens.filter(i => i.gravidade === 'alta').length, qb_erro: d?.qb_erro || null, erros, gerado_em: new Date().toISOString() };
}
// v3.292: FATURA VENCIDA JÁ PAGA POR FORA — o recebimento entrou no extrato como depósito/recebimento avulso (sem ligar à
// fatura) e a fatura segue "em aberto" no QuickBooks. Casa cada fatura vencida com UMA entrada do extrato: mesmo cliente (nome
// na descrição/memo), valor igual ao saldo ou ao saldo líquido de retenção comum (IR 1,5% · CSRF 4,65% · IR+CSRF 6,15% ·
// + ISS), depois da emissão provável. Recebimento já ligado a fatura não entra. Resultado é "pode já ter sido paga": conferir.
const _RET_COMUNS = [0, 0.015, 0.0465, 0.0615, 0.0815, 0.0965, 0.1115];
async function _faturasPagasPorFora(receber, { timeoutMs = 9000 } = {}) {
  const mapa = new Map(), hoje = _hojeBR();
  const venc = (receber || []).filter(r => r && r.id && r.vencimento && r.valor > 0);
  if (!venc.length || !qbConfigurado()) return mapa;
  const minV = venc.reduce((m, r) => r.vencimento < m ? r.vencimento : m, hoje), lim = _diasMais(hoje, -400);
  const ini = _diasMais(minV < lim ? lim : minV, -75), chave = 'rec|' + ini + '|' + hoje;
  let c = _bpfCache.get(chave);
  if (!c || Date.now() - c.t > 10 * 60000) {
    const p = extratoConsolidado({ data_inicio: ini, data_fim: hoje, incluir_simulados: false })
      .then(ext => (ext.lancamentos || []).filter(l => l.tipo === 'entrada' && (parseFloat(l.valor) || 0) > 0 && l.qb_txn_id && !(l.qb_tipo === 'pagamento' && (l._inv_ids || []).length) && l.qb_tipo !== 'transferencia'));
    c = { t: Date.now(), p }; _bpfCache.set(chave, c); p.catch(() => _bpfCache.delete(chave));
  }
  const ent0 = await Promise.race([c.p, new Promise(r => setTimeout(() => r(null), timeoutMs))]).catch(() => null);
  if (!ent0) return mapa;
  const ent = ent0.filter(l => !(l.qb_tipo === 'pagamento' && (l._inv_ids || []).length) && l.qb_tipo !== 'transferencia'); // recebimento já ligado a fatura não é "pago por fora"
  const usadas = new Set();
  [...venc].sort((a, b) => a.vencimento.localeCompare(b.vencimento)).forEach(r => {
    const toks = _bpfTokens(r.contraparte); const base = [r.valor, r.valor_total].filter(v => v > 0);
    const alvos = [...new Set(base.flatMap(v => _RET_COMUNS.map(t => Math.round(v * (1 - t) * 100) / 100)))];
    const piso = _diasMais(r.vencimento, -60);
    let melhor = null;
    for (const e of ent) {
      if (usadas.has(e.qb_txn_id) || String(e.data).substring(0, 10) < piso) continue;
      const v = parseFloat(e.valor) || 0, exato = base.some(x => Math.abs(x - v) <= 0.01);
      if (!exato && !alvos.some(x => Math.abs(x - v) <= Math.max(0.5, x * 0.003))) continue;
      const alvo = new Set(_bpfTokens([e.descricao, e.contraparte, e.memo, e.cliente].filter(Boolean).join(' ')));
      const m = toks.filter(t => alvo.has(t)).length; if (!m) continue;
      const dist = Math.abs((Date.parse(String(e.data).substring(0, 10)) - Date.parse(r.vencimento)) / 864e5);
      const score = m * 10 + (exato ? 5 : 0) - dist / 15;
      if (!melhor || score > melhor.score) melhor = { e, score, exato };
    }
    if (melhor) { usadas.add(melhor.e.qb_txn_id); const e = melhor.e;
      mapa.set(r.id, { data: String(e.data).substring(0, 10), valor: round(parseFloat(e.valor) || 0), descricao: String(e.descricao || e.contraparte || e.memo || '').substring(0, 80), tipo: e.qb_tipo || '',
        criterio: melhor.exato ? 'mesmo cliente e mesmo valor' : 'mesmo cliente e valor líquido de retenção', qb_url: _qbUrlTxn(e.qb_txn_id) }); }
  });
  return mapa;
}
async function vencidosPainel() {
  const hoje = _hojeBR();
  const fut = await qbFuturosDetalhado({ data_inicio: hoje, data_fim: null });
  const dias = d => Math.round((new Date(hoje + 'T12:00:00') - new Date(String(d).substring(0, 10) + 'T12:00:00')) / 864e5);
  const receber = (fut.recebiveis || []).filter(l => l.origem === 'quickbooks_futuro' && String(l.data).substring(0, 10) < hoje).map(l => {
    const ret = _retencaoProvavel(l.valor, l.valor_total);
    return { id: l.id, vencimento: String(l.data).substring(0, 10), dias: dias(l.data), doc: l.doc || '', contraparte: l.cliente || String(l.descricao).split(' · ')[0], valor: round(l.valor), valor_total: round(l.valor_total || l.valor),
      retencao_provavel: ret, obs: ret ? 'Resto = imposto retido (' + ret + ') — não entra no caixa' : (l.valor_total > l.valor + 0.01 ? 'Pago parcialmente' : '') };
  }).sort((a, b) => b.dias - a.dias);
  const pagar = (fut.pagaveis || []).filter(l => String(l.data).substring(0, 10) < hoje).map(l => ({ id: l.id, vencimento: String(l.data).substring(0, 10), dias: dias(l.data), doc: l.doc || '', contraparte: l.fornecedor || String(l.descricao).split(' · ')[0],
    valor: round(l.valor), valor_total: round(l.valor_total || l.valor), obs: dias(l.data) > 60 ? 'Há mais de 60 dias — confira se já foi paga e não baixada' : '' })).sort((a, b) => b.dias - a.dias);
  // v3.448: conta a pagar do QB vencida mas já paga como despesa avulsa (Purchase) — sai da lista
  try { const m = await _agendaPagasNoQb(pagar.map(x => ({ id: x.id, data_prevista: x.vencimento, valor: x.valor, fornecedor: x.contraparte })));
    for (let i = pagar.length - 1; i >= 0; i--) if (m.has(pagar[i].id)) pagar.splice(i, 1); } catch (_) {}
  // v3.224: + despesas vencidas que só existem na Agenda (já conferidas com o QuickBooks) — o aviso do fluxo também as conta
  try { const ag = await despOcorrencias({ data_inicio: _diasMais(hoje, -365), data_fim: _diasMais(hoje, -1), incluir_qb: true });
    (ag.ocorrencias || []).filter(o => o.fonte === 'atlantyx' && !o.qb_txn_id && (o.status === 'prevista' || o.status === 'pendente')).forEach(o => { const dv = _dStr(o.data_prevista);
      pagar.push({ id: 'desp_' + o.id, vencimento: dv, dias: dias(dv), doc: 'Agenda', contraparte: o.fornecedor || o.descricao || 'Despesa', valor: round(o.valor), valor_total: round(o.valor),
        obs: 'Só na Agenda (não lançada no QuickBooks)' + (dias(dv) > 60 ? ' · há mais de 60 dias — confira se já foi paga' : '') }); });
    pagar.sort((a, b) => b.dias - a.dias); } catch (_) {}
  const ja_pagas = (fut.pagaveis_ja_pagas || []).map(l => ({ id: l.id, vencimento: String(l.data).substring(0, 10), contraparte: l.fornecedor || String(l.descricao).split(' · ')[0], valor: round(l.valor), pago_em: l.ja_paga?.data }));
  // v3.292: fatura vencida que pode JÁ TER SIDO PAGA — entrada no extrato do mesmo cliente com o valor da fatura (cheio ou
  // líquido de retenção) que não está ligada a nenhuma fatura no QuickBooks. Antes de cobrar, conferir e baixar.
  try { const pp = await _faturasPagasPorFora(receber); receber.forEach(r => { const m = pp.get(r.id); if (m) { r.possivelmente_paga = m; r.obs = (r.obs ? r.obs + ' · ' : '') + 'Pode já ter sido paga: entrada de ' + fmtNum(m.valor) + ' em ' + m.data.split('-').reverse().join('/') + ' (' + m.descricao + ') — confira e baixe no QuickBooks antes de cobrar'; } }); } catch (_) {}
  const _fx = d => d <= 15 ? '1-15' : d <= 30 ? '16-30' : d <= 60 ? '31-60' : d <= 90 ? '61-90' : '90+';
  const aging = {}; receber.forEach(r => { const k = _fx(r.dias); aging[k] = aging[k] || { qtd: 0, valor: 0 }; aging[k].qtd++; aging[k].valor = round(aging[k].valor + r.valor); });
  const conf = receber.filter(r => r.possivelmente_paga), cob = receber.filter(r => !r.possivelmente_paga);
  // v3.231: consulta própria (sem o filtro automático de retenção) — antes lia um resultado guardado na memória da instância
  let retidas = [];
  try { const token = await qbToken(); const d = await qbQuery(`select * from Invoice where Balance > '0.009' maxresults 1000`, token);
    retidas = (d?.QueryResponse?.Invoice || []).map(i => ({ i, ret: _retencaoProvavel(parseFloat(i.Balance || 0), parseFloat(i.TotalAmt || 0)) })).filter(x => x.ret)
      .map(({ i, ret }) => ({ id: 'inv_' + i.Id, doc: i.DocNumber || '', contraparte: i.CustomerRef?.name || '', vencimento: i.DueDate || i.TxnDate, valor: round(parseFloat(i.Balance || 0)), valor_total: round(parseFloat(i.TotalAmt || 0)), retencao: ret })); }
  catch (_) { retidas = Date.now() - _retencaoUltimas.t < 15 * 60000 ? _retencaoUltimas.lista : []; }
  return { hoje, receber, pagar, ja_pagas, retidas, total_receber: round(receber.reduce((a, x) => a + x.valor, 0)), aging_receber: aging,
    receber_conferir: { qtd: conf.length, valor: round(conf.reduce((a, x) => a + x.valor, 0)) }, receber_cobrar: { qtd: cob.length, valor: round(cob.reduce((a, x) => a + x.valor, 0)) }, total_pagar: round(pagar.reduce((a, x) => a + x.valor, 0)),
    retencoes: { qtd: receber.filter(x => x.retencao_provavel).length, valor: round(receber.filter(x => x.retencao_provavel).reduce((a, x) => a + x.valor, 0)) }, erro: fut.erro || null };
}

async function fluxoDetalhado({ data_inicio, data_fim, dias_passado = 60, incluir_simulados = true, conta_id = null } = {}) {
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  // v1.16.1: filtro de período explícito. Se data_inicio/data_fim vierem, o "hoje" divisório
  // passado/futuro só se aplica dentro desse período — passado é [ini, min(hoje,fim)],
  // futuro é [max(hoje+1,ini), fim] (fim vazio = sem limite, como antes).
  const ini = data_inicio || _diasMais(hoje, -dias_passado); // v3.224: Brasília
  const fim = data_fim || null;
  const fimPassado = fim && fim < hoje ? fim : hoje;
  const iniFuturo = ini > hoje ? ini : hoje;

  // v3.85: tempo de cada segmento (realizado QB × futuro QB × Atlantyx), para saber qual parte está lenta
  const _t = { ini: Date.now() }; const tempos = {};
  const _marca = (k) => { const agora = Date.now(); tempos[k] = agora - (_t.ult || _t.ini); _t.ult = agora; };

  // 1. Passado até hoje (ou até "fim", se o período pedido for todo no passado): extrato consolidado
  const extrato = await extratoConsolidado({ data_inicio: ini, data_fim: fimPassado, incluir_simulados, conta_id });
  _marca('realizado_qb');

  // 2. Futuro: recebíveis/pagáveis reais do QB, respeitando o fim do período (se houver)
  // v1.61: Invoice e Bill não pertencem a uma conta bancária (só sabem em qual conta serão
  // liquidados quando o pagamento acontecer). Por isso o filtro de conta NÃO se aplica a eles —
  // a tela avisa isso para o número não parecer inconsistente com o extrato filtrado.
  const fut = (fim && fim < hoje) ? { recebiveis: [], pagaveis: [], erro: null } : await qbFuturosDetalhado({ data_inicio: iniFuturo, data_fim: fim });
  _marca('futuro_qb');

  // 3. Despesas programadas do Atlantyx com ocorrência futura (não vinculadas a Bill do QB, para não duplicar)
  let despFuturas = [];
  try {
    const sql = await getSql();
    try { await _despGarantirHorizonte(sql); } catch (_) {} // v3.270
    // v3.113: despesa programada VENCIDA e não paga (até 60 dias) também entra — como as contas vencidas do QuickBooks.
    // Antes sumia de toda projeção. Com o período começando no futuro, parte do início do período.
    const desde = ini > hoje ? ini : _diasMais(hoje, -60);
    const rows = fim
      ? await sql`SELECT o.*, d.descricao AS despesa_desc, d.categoria AS despesa_cat, d.fornecedor AS despesa_forn
          FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
          WHERE o.data_prevista >= ${desde} AND o.data_prevista <= ${fim} AND o.status NOT IN ('paga', 'cancelada') AND o.qb_txn_id IS NULL ORDER BY o.data_prevista ASC`
      : await sql`SELECT o.*, d.descricao AS despesa_desc, d.categoria AS despesa_cat, d.fornecedor AS despesa_forn
          FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
          WHERE o.data_prevista >= ${desde} AND o.status NOT IN ('paga', 'cancelada') AND o.qb_txn_id IS NULL ORDER BY o.data_prevista ASC`;
    // v3.109: a ocorrência já lançada no QuickBooks (qb_txn_id) aparece pela conta a pagar (Bill) — antes contava duas vezes
    // v3.163: a mesma despesa já como Bill no QuickBooks (mesmo fornecedor, mesmo mês) entra pela Bill — não pela Agenda
    const semDup = (fut.erro || !qbConfigurado()) ? rows : _agendaSemDuplicarQb(rows, fut.bills_dedupe || fut.pagaveis || []).pendentes;
    despFuturas = semDup.map(r => ({ id: 'desp_' + r.id, data: _dStr(r.data_prevista), vencida: _dStr(r.data_prevista) < hoje, descricao: r.despesa_desc || 'Despesa programada', categoria: r.despesa_cat || 'Despesa', valor: parseFloat(r.valor), tipo: 'saida', origem: 'atlantyx_futuro' }));
  } catch (e) { console.warn('[FluxoDetalhado] despesas futuras:', e.message); }

  // 4. Simulados futuros (lançamentos manuais com data > hoje)
  let simFuturos = [];
  if (incluir_simulados && !conta_id) try { // v3.109: respeita "incluir simulados" (antes só valia para o passado) e o filtro de conta
    const sql = await getSql();
    const rows = fim
      ? await sql`SELECT * FROM lancamentos_simulados WHERE excluido = false AND data > ${hoje} AND data >= ${iniFuturo} AND data <= ${fim} ORDER BY data ASC`
      : await sql`SELECT * FROM lancamentos_simulados WHERE excluido = false AND data > ${hoje} ORDER BY data ASC`;
    simFuturos = rows.map(r => ({ id: 'sim_' + r.id, data: _dStr(r.data), descricao: r.descricao, categoria: r.categoria, valor: parseFloat(r.valor), tipo: r.tipo, origem: 'simulado_futuro' }));
  } catch (e) { console.warn('[FluxoDetalhado] simulados futuros:', e.message); }
  _marca('futuro_atlantyx');

  // 5. Montar linha do tempo futura ordenada, calculando saldo em cascata a partir do saldo de hoje
  // v3.00: (a) lançamentos JÁ REGISTRADOS no QuickBooks com data futura (despesas agendadas, pagamentos
  // programados, depósitos...) — o fluxo de 12 meses já contava, o detalhado não; (b) transações
  // recorrentes do QuickBooks. Os dois com proteção contra dupla contagem (mesma data e valor de
  // algo já previsto: fatura/conta em aberto ou despesa programada).
  let qbLancFuturos = [], qbRecorrentes = [], qbExtraErro = null;
  if (!(fim && fim < hoje)) {
    const chave = (d, v) => `${String(d).substring(0, 10)}|${Math.abs(v).toFixed(2)}`;
    const previstos = new Set([...fut.recebiveis, ...fut.pagaveis, ...despFuturas].map(p => chave(p.data, p.valor)));
    const quase = (d, v) => [...previstos].some(k => { const [dd, vv] = k.split('|'); return vv === Math.abs(v).toFixed(2) && Math.abs((new Date(dd) - new Date(String(d).substring(0, 10))) / 864e5) <= 3; });
    try {
      const amanha = _diasMais(hoje, 1);
      // v3.113: com o período começando no futuro, o saldo inicial (balanço na véspera) já contém o que foi lançado até lá
      const r = await qbLancamentos({ data_inicio: ini > amanha ? ini : amanha, data_fim: fim || _diasMais(hoje, 366), limite: 1000, conta_id });
      qbLancFuturos = (r.lancamentos || []).filter(l => l.tipo !== 'referencia' && l.valor && !previstos.has(chave(l.data, l.valor)))
        .map(l => ({ ...l, categoria: (l.categoria || l.qb_tipo) + ' · lançado com data futura', origem: 'quickbooks_lancado_futuro', no_periodo: true }));
      qbLancFuturos.forEach(l => previstos.add(chave(l.data, l.valor)));
      if (r.erros?.length) qbExtraErro = 'Lançamentos futuros: ' + r.erros.join(' | ');
    } catch (e) { qbExtraErro = 'Lançamentos futuros: ' + e.message; }
    try {
      const rc = await qbRecorrentesProjecao({ ate: fim || _diasMais(hoje, 366) });
      // v3.02: dedupe mais amplo — mesmo valor (±1%) no MESMO MÊS de uma conta a pagar, despesa programada ou lançamento futuro
      const baseSaida = [...fut.pagaveis, ...despFuturas, ...qbLancFuturos.filter(x => x.tipo === 'saida')];
      qbRecorrentes = (rc.itens || []).filter(l => !quase(l.data, l.valor) &&
        !baseSaida.some(b => String(b.data).substring(0, 7) === l.data.substring(0, 7) && Math.abs(Math.abs(b.valor) - l.valor) <= Math.max(1, l.valor * 0.01)));
    } catch (e) { qbExtraErro = (qbExtraErro ? qbExtraErro + ' | ' : '') + 'Recorrentes: ' + e.message; }
  }
  _marca('futuro_qb_lancados_recorrentes');
  if (qbExtraErro) fut.erro = (fut.erro ? fut.erro + ' | ' : '') + qbExtraErro;
  // v3.109: faturas/contas VENCIDAS e o que vence HOJE entram (antes a regra "data > hoje" escondia os dois — a seção
  // "Vencidos e não pagos" nunca aparecia). O que está em aberto mas FORA do período aparece na lista sem mexer no saldo.
  // Demanda dem_mv0x0jf8vqaw: o mesmo lançamento não pode entrar duas vezes na Tabela 2 (distorce o saldo acumulado).
  // Chave natural = id da origem (+ tipo, para não fundir os dois lados de uma transferência); sem id, data+valor+tipo+descrição.
  const _chaveFut = l => (l.id != null && l.id !== '' ? String(l.id) : `${String(l.data).substring(0, 10)}|${Math.abs(l.valor || 0).toFixed(2)}|${l.descricao || ''}`) + '|' + (l.tipo || '');
  const _vistosFut = new Map(), duplicatasFut = [];
  [...fut.recebiveis, ...fut.pagaveis, ...(fut.pagaveis_ja_pagas || []), ...despFuturas, ...simFuturos, ...qbLancFuturos, ...qbRecorrentes].forEach(l => {
    const k = _chaveFut(l);
    if (_vistosFut.has(k)) duplicatasFut.push({ id: l.id ?? null, data: l.data, descricao: l.descricao, valor: l.valor, tipo: l.tipo, origem: l.origem, origem_mantida: _vistosFut.get(k).origem });
    else _vistosFut.set(k, l);
  });
  if (duplicatasFut.length) console.warn('[FluxoDetalhado] lançamento(s) duplicado(s) removido(s) da projeção:', JSON.stringify(duplicatasFut.map(x => ({ id: x.id, data: x.data, valor: x.valor }))));
  // v3.219: o projetado é a CONTINUAÇÃO do extrato — só o que tem data de hoje em diante. Fatura/conta VENCIDA em aberto
  // não entra (nem na lista nem no saldo): não tem data para acontecer e não é agendamento do QuickBooks. Ela fica no
  // Dashboard → Financeiro → "Vencidos em aberto" (action vencidos_painel). Aqui só vai o resumo, para o aviso da tela.
  const _todosFut = [..._vistosFut.values()];
  const _venc = _todosFut.filter(l => l.data && String(l.data).substring(0, 10) < hoje);
  const vencidosFora = { receber: { qtd: _venc.filter(l => l.tipo === 'entrada' && !l.ja_paga).length, valor: round(_venc.filter(l => l.tipo === 'entrada' && !l.ja_paga).reduce((x, l) => x + (l.valor || 0), 0)) },
    pagar: { qtd: _venc.filter(l => l.tipo === 'saida' && !l.ja_paga).length, valor: round(_venc.filter(l => l.tipo === 'saida' && !l.ja_paga).reduce((x, l) => x + (l.valor || 0), 0)) },
    ja_pagas_no_extrato: _venc.filter(l => l.ja_paga).length };
  const _atr = _todosFut.filter(l => l.atrasada && l.origem === 'agenda_receitas' && l.tipo === 'entrada');
  vencidosFora.receitas_atrasadas = { qtd: _atr.length, valor: round(_atr.reduce((x, l) => x + (l.valor || 0), 0)) }; // v3.292
  const futTodos = _todosFut.filter(l => l.data && String(l.data).substring(0, 10) >= hoje)
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  let saldoCorrente = extrato.saldo_final || 0;
  const conta = l => !l.ja_paga && l.no_periodo !== false;
  // v3.222: formato de extrato — o saldo acumulado CONTINUA depois do fim do período (dezembro, janeiro…), em ordem de data.
  // 'fora_do_saldo' segue marcando o que está fora do período, só para os totais/indicadores do período não somarem.
  const futuroComSaldo = futTodos.map(l => {
    if (l.ja_paga) return { ...l, saldo_acumulado: null, fora_do_saldo: true };
    // v3.292: marco/termo/sustentação com PREVISÃO VENCIDA e ainda não faturado/pago não tem data para acontecer — antes era
    // jogado para "entra hoje" e deixava o menor saldo otimista. Fica fora do saldo, listado à parte ("atrasado, sem data").
    if (l.atrasada && l.origem === 'agenda_receitas') return { ...l, saldo_acumulado: null, fora_do_saldo: true, atrasada_sem_data: true };
    if (l.tipo === 'entrada') saldoCorrente += l.valor;
    else if (l.tipo === 'saida') saldoCorrente -= l.valor;
    const sa = Math.round(saldoCorrente * 100) / 100;
    return conta(l) ? { ...l, saldo_acumulado: sa } : { ...l, saldo_acumulado: sa, fora_do_saldo: true, fora_do_periodo: true };
  });
  const noSaldo = futuroComSaldo.filter(l => !l.fora_do_saldo);

  const menorSaldo = noSaldo.length ? noSaldo.reduce((min, l) => l.saldo_acumulado < min.saldo_acumulado ? l : min, noSaldo[0]) : null;
  const ultimaData = noSaldo.length ? noSaldo.reduce((m, l) => l.data > m ? l.data : m, hoje) : hoje;

  // v1.50: o saldo REAL das contas no QuickBooks, para conferência contra o calculado.
  // Sem isso, "Saldo de hoje" era um número derivado (saldo inicial + movimento do período)
  // que herdava qualquer erro do caminho — mas parecia o saldo do banco.
  // v1.83: REVERTIDO o comportamento da v1.81 aqui. Buscar o saldo pelo Balanço a cada
  // carregamento acrescentava uma requisição pesada ao QuickBooks, aumentando o risco de
  // throttle — e quando o throttle acontece, o SALDO INICIAL falha e a tela inteira sai errada.
  // A conferência não vale esse preço: voltamos ao CurrentBalance (já disponível, sem custo
  // extra) e explicamos na tela que ele inclui lançamentos futuros.
  let saldoRealBanco = null, contasBanco = [], saldoRealFonte = 'current_balance';
  const saldoRealAviso = 'Este número vem do CurrentBalance do QuickBooks, que inclui lançamentos com data futura — é o saldo do último dia do fluxo, não o de hoje.';
  try {
    const sc = await qbSaldoContas();
    if (sc?.qb_configurado) {
      contasBanco = sc.contas || [];
      saldoRealBanco = conta_id
        ? round(contasBanco.filter(c => String(c.id) === String(conta_id)).reduce((s, c) => s + c.saldo, 0))
        : round(sc.saldo_total);
      if (conta_id) contasBanco = contasBanco.filter(c => String(c.id) === String(conta_id));
    }
  } catch (_) {}
  _marca('saldo_contas_qb');
  tempos.total = Date.now() - _t.ini;
  if (tempos.total >= 8000) console.warn('[FluxoDetalhado] lento:', JSON.stringify(tempos));
  const saldoCalculado = extrato.saldo_final || 0;
  // v3.113: o CurrentBalance inclui os lançamentos com data FUTURA — compara com o saldo de hoje + esses lançamentos,
  // e só quando o período chega até hoje (antes acusava divergência sempre que havia lançamento futuro ou período passado)
  const _netFut = qbLancFuturos.reduce((a, l) => a + (l.tipo === 'entrada' ? l.valor : l.tipo === 'saida' ? -l.valor : 0), 0);
  const divergencia = saldoRealBanco != null && fimPassado === hoje && !fim ? round(saldoCalculado + _netFut - saldoRealBanco) : null;

  // ═══ v1.76: INDICADORES com a semântica definida pelo negócio ═══
  // Saldo inicial   = saldo contábil do QuickBooks NA DATA "de" do filtro
  // A receber       = créditos já recebidos no período + previstos a receber
  // A pagar         = valor pago no período + a pagar do período
  // Saldo projetado = saldo inicial + (receitas − despesas)
  const lancPer = extrato.lancamentos || [];
  const recebidoPeriodo = round(lancPer.filter(l => l.tipo === 'entrada').reduce((s, l) => s + l.valor, 0));
  const pagoPeriodo     = round(lancPer.filter(l => l.tipo === 'saida').reduce((s, l) => s + l.valor, 0));
  // v3.109: previsto / a pagar = exatamente o que a tabela projetada soma no saldo (faturas, contas, previsões de marco,
  // despesas programadas, simulados, lançados com data futura e recorrentes) — antes só faturas e contas do QB
  const aReceberFut = round(noSaldo.filter(l => l.tipo === 'entrada').reduce((s, l) => s + l.valor, 0));
  const aPagarFut   = round(noSaldo.filter(l => l.tipo === 'saida').reduce((s, l) => s + l.valor, 0));
  const totalReceitas = round(recebidoPeriodo + aReceberFut);
  const totalDespesas = round(pagoPeriodo + aPagarFut);
  // v1.83: se o saldo inicial não veio (throttle, API fora), NÃO assumir zero em silêncio —
  // zero faz a coluna inteira parecer certa e estar errada. Melhor declarar que falhou.
  const saldoInicialPer = extrato.saldo_inicial ?? 0;
  const saldoInicialFalhou = extrato.saldo_inicial == null || extrato.saldo_inicial === 0 && extrato.saldo_inicial_origem === 'zero';
  const saldoProjetadoNovo = round(saldoInicialPer + totalReceitas - totalDespesas);
  const fmtB = v => (v || 0).toLocaleString('pt-BR', { style:'currency', currency:'BRL' });

  return {
    hoje,
    periodo: { data_inicio: ini, data_fim: fim },
    tempos_ms: tempos, // v3.85
    // v1.76
    saldo_inicial: saldoInicialPer,
    saldo_inicial_data: ini,
    saldo_inicial_falhou: saldoInicialFalhou,
    saldo_inicial_aviso: saldoInicialFalhou
      ? 'Não foi possível obter o saldo contábil na data inicial (o QuickBooks pode ter limitado as consultas). A coluna de saldo está partindo de zero — recarregue em alguns segundos.'
      : null,
    a_receber_total: totalReceitas,
    a_receber_composicao: { recebido: recebidoPeriodo, previsto: aReceberFut, qtd_previstos: noSaldo.filter(l => l.tipo === 'entrada').length, previsao_marcos: round(noSaldo.filter(l => l.origem === 'quickbooks_previsao' || l.origem === 'agenda_receitas').reduce((s, l) => s + l.valor, 0)) },
    a_pagar_total: totalDespesas,
    a_pagar_composicao: { pago: pagoPeriodo, a_pagar: aPagarFut, qtd_a_pagar: noSaldo.filter(l => l.tipo === 'saida').length },
    saldo_projetado: saldoProjetadoNovo,
    saldo_projetado_formula: `${fmtB(saldoInicialPer)} + ${fmtB(totalReceitas)} − ${fmtB(totalDespesas)}`,
    // v1.50: conferência explícita
    saldo_real_banco: saldoRealBanco,
    saldo_real_fonte: saldoRealFonte,
    saldo_real_aviso: saldoRealAviso,
    contas_incluem_futuros: true,
    saldo_real_fonte: saldoRealFonte,
    saldo_real_aviso: saldoRealAviso,
    // v1.81: o saldo das contas aqui é o CurrentBalance — INCLUI lançamentos futuros
    contas_banco: contasBanco.map(c => ({ nome: c.nome, saldo: round(c.saldo), inclui_futuros: true })),
    divergencia_calculado_vs_real: divergencia,
    divergencia_relevante: divergencia != null && Math.abs(divergencia) > 1,
    passado: { saldo_inicial: extrato.saldo_inicial, saldo_inicial_data: extrato.saldo_inicial_data, saldo_inicial_detalhe: extrato.saldo_inicial_detalhe, lancamentos: await vincularReceitasATermos(extrato.lancamentos || []), total_entradas: extrato.total_entradas, total_saidas: extrato.total_saidas, qb_erro: extrato.qb_erro },
    saldo_hoje: extrato.saldo_final || 0,
    futuro: { lancamentos: futuroComSaldo, vencidos_fora_do_extrato: vencidosFora, ja_pagas_no_extrato: { qtd: (fut.pagaveis_ja_pagas || []).length, valor: round((fut.pagaveis_ja_pagas || []).reduce((a, l) => a + (l.valor || 0), 0)) },
      total_recebiveis: round(fut.recebiveis.reduce((s, l) => s + l.valor, 0)),
      total_pagaveis: round(fut.pagaveis.reduce((s, l) => s + l.valor, 0)),
      // v1.61 FIX: qtd_qb somava recebíveis + pagáveis num número só, e a tela exibia esse
      // total ao lado do "A Receber" — daí "4 doc(s) QB" com R$ 0,00 (os 4 eram pagáveis).
      qtd_recebiveis: fut.recebiveis.length,
      qtd_pagaveis: fut.pagaveis.length,
      qtd_qb: fut.recebiveis.length + fut.pagaveis.length,
      qtd_atlantyx: despFuturas.length + simFuturos.length,
      // v1.61: quanto do total já está VENCIDO — um recebível vencido não é previsão de entrada
      recebiveis_vencidos: round(fut.recebiveis.filter(r => r.vencida).reduce((s, l) => s + l.valor, 0)),
      pagaveis_vencidos: round(fut.pagaveis.filter(p => p.vencida).reduce((s, l) => s + l.valor, 0)),
      qtd_recebiveis_vencidos: fut.recebiveis.filter(r => r.vencida).length,
      qtd_pagaveis_vencidos: fut.pagaveis.filter(p => p.vencida).length,
      qb_erro: fut.erro, ate: ultimaData,
      filtro_conta_nao_aplicavel: !!conta_id,
      duplicatas_removidas: duplicatasFut },
    saldo_projetado_final: noSaldo.length ? noSaldo[noSaldo.length - 1].saldo_acumulado : (extrato.saldo_final || 0),
    menor_saldo_projetado: menorSaldo ? { valor: menorSaldo.saldo_acumulado, data: menorSaldo.data, descricao: menorSaldo.descricao } : null,
  };
}


// ═══════════════════════════════════════════════════════════════════════════
// 4. CRUD lançamentos simulados
// ═══════════════════════════════════════════════════════════════════════════

async function simSave({ id, data, descricao, categoria, tipo, valor, tags } = {}) {
  if (!data || !descricao || !tipo || valor == null) {
    throw new Error('data, descricao, tipo e valor obrigatórios');
  }
  if (!['entrada', 'saida'].includes(tipo)) throw new Error('tipo deve ser entrada ou saida');
  const sql = await getSql();
  const sid = id || `sim_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await sql`INSERT INTO lancamentos_simulados (id, data, descricao, categoria, tipo, valor, tags, atualizado_em)
    VALUES (${sid}, ${data}, ${descricao}, ${categoria || null}, ${tipo}, ${valor},
            ${tags ? JSON.stringify(tags) : null}, NOW())
    ON CONFLICT (id) DO UPDATE SET
      data = EXCLUDED.data, descricao = EXCLUDED.descricao, categoria = EXCLUDED.categoria,
      tipo = EXCLUDED.tipo, valor = EXCLUDED.valor, tags = EXCLUDED.tags, atualizado_em = NOW()`;
  return { id: sid };
}

async function simList({ data_inicio, data_fim } = {}) {
  const sql = await getSql();
  const rows = data_inicio && data_fim
    ? await sql`SELECT * FROM lancamentos_simulados WHERE excluido = false AND data >= ${data_inicio} AND data <= ${data_fim} ORDER BY data ASC`
    : await sql`SELECT * FROM lancamentos_simulados WHERE excluido = false ORDER BY data ASC`;
  return {
    simulados: rows.map(r => ({
      id: r.id,
      data: String(r.data).split('T')[0],
      descricao: r.descricao,
      categoria: r.categoria,
      tipo: r.tipo,
      valor: parseFloat(r.valor),
      tags: r.tags,
    })),
  };
}

async function simDelete({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  await sql`UPDATE lancamentos_simulados SET excluido = true, atualizado_em = NOW() WHERE id = ${id}`;
  return { id, excluido: true };
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. Lançamentos ocultos (QB transactions ignoradas no painel)
// ═══════════════════════════════════════════════════════════════════════════

async function ocultarQB({ qb_txn_id, motivo } = {}) {
  if (!qb_txn_id) throw new Error('qb_txn_id obrigatório');
  const sql = await getSql();
  await sql`INSERT INTO lancamentos_ocultos (qb_txn_id, motivo)
    VALUES (${qb_txn_id}, ${motivo || null})
    ON CONFLICT (qb_txn_id) DO UPDATE SET motivo = EXCLUDED.motivo`;
  return { qb_txn_id, ocultado: true };
}

async function desocultarQB({ qb_txn_id } = {}) {
  if (!qb_txn_id) throw new Error('qb_txn_id obrigatório');
  const sql = await getSql();
  await sql`DELETE FROM lancamentos_ocultos WHERE qb_txn_id = ${qb_txn_id}`;
  return { qb_txn_id, ocultado: false };
}

async function listOcultos() {
  const sql = await getSql();
  const rows = await sql`SELECT * FROM lancamentos_ocultos ORDER BY criado_em DESC`;
  return { ocultos: rows };
}

// ═══════════════════════════════════════════════════════════════════════════
// 6. CRUD despesas programadas + ocorrências
// ═══════════════════════════════════════════════════════════════════════════

async function despSave(p = {}) {
  if (!p.descricao || p.valor == null || !p.recorrencia || !p.data_inicio) {
    throw new Error('descricao, valor, recorrencia e data_inicio obrigatórios');
  }
  if (!['unica', 'mensal', 'trimestral', 'anual'].includes(p.recorrencia)) {
    throw new Error('recorrencia deve ser unica|mensal|trimestral|anual');
  }
  const sql = await getSql();
  const id = p.id || `desp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await sql`INSERT INTO despesas_programadas
    (id, descricao, categoria, valor, recorrencia, dia_vencimento, data_inicio, data_fim,
     ativa, fornecedor, conta_pagamento, observacoes, atualizado_em)
    VALUES (${id}, ${p.descricao}, ${p.categoria || null}, ${p.valor}, ${p.recorrencia},
            ${p.dia_vencimento || null}, ${p.data_inicio}, ${p.data_fim || null},
            ${p.ativa !== false}, ${p.fornecedor || null}, ${p.conta_pagamento || null},
            ${p.observacoes || null}, NOW())
    ON CONFLICT (id) DO UPDATE SET
      descricao = EXCLUDED.descricao, categoria = EXCLUDED.categoria, valor = EXCLUDED.valor,
      recorrencia = EXCLUDED.recorrencia, dia_vencimento = EXCLUDED.dia_vencimento,
      data_inicio = EXCLUDED.data_inicio, data_fim = EXCLUDED.data_fim,
      ativa = EXCLUDED.ativa, fornecedor = EXCLUDED.fornecedor,
      conta_pagamento = EXCLUDED.conta_pagamento, observacoes = EXCLUDED.observacoes,
      atualizado_em = NOW()`;

  // Regenerar ocorrências futuras
  await regerarOcorrencias(sql, id);
  return { id };
}

async function despList({ ativa } = {}) {
  const sql = await getSql();
  const rows = ativa === undefined
    ? await sql`SELECT * FROM despesas_programadas ORDER BY data_inicio DESC`
    : await sql`SELECT * FROM despesas_programadas WHERE ativa = ${!!ativa} ORDER BY data_inicio DESC`;
  return {
    despesas: rows.map(r => ({
      ...r,
      valor: parseFloat(r.valor),
      data_inicio: String(r.data_inicio).split('T')[0],
      data_fim: r.data_fim ? String(r.data_fim).split('T')[0] : null,
    })),
  };
}

async function despDelete({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  // v3.223: excluir não apaga mais o HISTÓRICO (pagas / lançadas no QuickBooks) — antes o cascade levava tudo e "pagos do mês",
  // histórico e indicadores perdiam dados. Saem só as ocorrências ainda previstas; com histórico, a despesa fica pausada.
  await sql`DELETE FROM despesas_ocorrencias WHERE despesa_id = ${id} AND status IN ('prevista', 'pendente', 'cancelada')`;
  const resto = await sql`SELECT COUNT(*)::int AS n FROM despesas_ocorrencias WHERE despesa_id = ${id}`;
  if (!(resto[0]?.n > 0)) { await sql`DELETE FROM despesas_programadas WHERE id = ${id}`; return { id, deletada: true }; }
  await sql`UPDATE despesas_programadas SET ativa = false, atualizado_em = NOW() WHERE id = ${id}`;
  return { id, deletada: false, pausada: true, historico_mantido: resto[0].n };
}

// ═══ v3.248: EDITAR / EXCLUIR / DESFAZER PAGAMENTO de uma ocorrência da Agenda (as do QuickBooks se mexem lá) ═══
async function _despOco(sql, id) {
  if (!id || String(id).startsWith('qb_')) throw Object.assign(new Error('Esta conta vem do QuickBooks — edite ou exclua lá (Despesas → Contas a pagar).'), { status: 400 });
  const r = await sql`SELECT o.*, d.recorrencia FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id WHERE o.id = ${id}`;
  if (!r[0]) throw Object.assign(new Error('Pagamento não encontrado na Agenda (atualize a tela)'), { status: 404 }); return r[0];
}
async function despOcoEditar({ id, valor, data_prevista, data_pagamento, observacoes } = {}) {
  const sql = await getSql(), o = await _despOco(sql, id);
  const v = valor == null || valor === '' ? Number(o.valor) : Math.round(Number(String(valor).replace(',', '.')) * 100) / 100;
  if (!(v > 0)) throw Object.assign(new Error('Informe um valor maior que zero'), { status: 400 });
  const dp = data_prevista ? String(data_prevista).slice(0, 10) : _dStr(o.data_prevista);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dp)) throw Object.assign(new Error('Data de vencimento inválida'), { status: 400 });
  const dpag = o.status === 'paga' ? (data_pagamento ? String(data_pagamento).slice(0, 10) : (o.data_pagamento ? _dStr(o.data_pagamento) : null)) : null;
  const obsLivre = String(observacoes ?? String(o.observacoes || '').replace(/^\[editada\]\s*/, '')).substring(0, 500);
  await sql`UPDATE despesas_ocorrencias SET valor = ${v}, data_prevista = ${dp}, data_pagamento = ${dpag}, observacoes = ${'[editada] ' + obsLivre} WHERE id = ${id}`;
  await _limparCacheFin();
  return { ok: true, id, valor: v, data_prevista: dp, aviso: o.qb_txn_id ? 'Esta despesa já é conta a pagar no QuickBooks: lá o valor/vencimento não mudou — ajuste a conta no QuickBooks também.' : null };
}
async function despOcoExcluir({ id } = {}) {
  const sql = await getSql(), o = await _despOco(sql, id);
  if (o.status === 'paga') throw Object.assign(new Error('Pagamento já marcado como pago — use "Desfazer pagamento" antes de excluir.'), { status: 400 });
  // recorrente: vira 'cancelada' (o mês fica ocupado e a recorrência não recria); única: sai de vez
  if (o.despesa_id && o.recorrencia && o.recorrencia !== 'unica') await sql`UPDATE despesas_ocorrencias SET status = 'cancelada', observacoes = ${'[excluída na Agenda em ' + _hojeBR() + '] ' + String(o.observacoes || '').substring(0, 400)} WHERE id = ${id}`;
  else { await sql`DELETE FROM despesas_ocorrencias WHERE id = ${id}`;
    if (o.despesa_id) { const n = (await sql`SELECT COUNT(*)::int AS n FROM despesas_ocorrencias WHERE despesa_id = ${o.despesa_id}`)[0]?.n || 0; if (!n) await sql`DELETE FROM despesas_programadas WHERE id = ${o.despesa_id}`; } }
  await _limparCacheFin();
  return { ok: true, id, aviso: o.qb_txn_id ? 'Saiu da Agenda, mas a conta a pagar continua no QuickBooks — exclua lá também, senão ela volta a aparecer como conta do QuickBooks.' : null };
}
async function despOcoDesfazer({ id } = {}) {
  const sql = await getSql(), o = await _despOco(sql, id);
  if (o.status !== 'paga') throw Object.assign(new Error('Este pagamento não está marcado como pago'), { status: 400 });
  await sql`UPDATE despesas_ocorrencias SET status = ${o.qb_txn_id ? 'lancada' : 'prevista'}, data_pagamento = NULL WHERE id = ${id}`;
  await _limparCacheFin();
  return { ok: true, id, aviso: o.qb_txn_id ? 'Desfeito no sistema. Se a baixa foi registrada no QuickBooks (pagamento da conta), exclua esse pagamento lá também.' : null };
}

async function _kvFin2(k, v) { const sql = await getSql();
  if (v === undefined) { try { const r = await sql`SELECT value FROM kv_store WHERE key = ${k}`; const x = r[0]?.value; return x == null ? null : (typeof x === 'string' ? JSON.parse(x) : x); } catch (_) { return null; } }
  await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; return v; }
async function dupQbMarcar({ chave, marca } = {}) { if (!chave || !['sim', 'nao', 'limpar'].includes(marca)) throw Object.assign(new Error('chave e marca (sim|nao|limpar) obrigatórias'), { status: 400 });
  const m = (await _kvFin2('fin:dup_qb_marcas')) || {}; const k = String(chave).substring(0, 400); if (marca === 'limpar') delete m[k]; else m[k] = { marca, em: new Date().toISOString() };
  await _kvFin2('fin:dup_qb_marcas', m); try { const sql = await getSql(); await sql`DELETE FROM kv_store WHERE key = 'higienizacao_dados'`; } catch (_) {} return { ok: true }; }
async function dupIgnorar({ chave } = {}) { if (!chave) throw Object.assign(new Error('chave obrigatória'), { status: 400 });
  const m = (await _kvFin2('fin:dup_ignorados')) || {}; m[String(chave).substring(0, 200)] = new Date().toISOString(); await _kvFin2('fin:dup_ignorados', m); return { ok: true }; }

let _despStatusNormalizado = false;
async function _despNormalizarStatus(sql) {
  // v3.223: "cadastrar/ajustar e replicar" gravavam 'pendente', status que o resto do sistema não conhece (sumia do fluxo,
  // não casava com a conta a pagar do QuickBooks e o CNAB podia pagar de novo). Agora tudo é 'prevista'; corrige o legado uma vez.
  if (_despStatusNormalizado) return; _despStatusNormalizado = true;
  try { await sql`UPDATE despesas_ocorrencias SET status = CASE WHEN qb_txn_id IS NOT NULL THEN 'lancada' ELSE 'prevista' END WHERE status = 'pendente'`; } catch (_) { _despStatusNormalizado = false; }
}
async function _qbBillsPaginado(where, token) {
  // v3.223: a agenda carrega ~25 meses — 500 contas a pagar não bastavam (a que ficava de fora duplicava com a da agenda)
  const todas = [];
  for (let pos = 1; pos <= 5001; pos += 1000) {
    const d = await qbQuery(`select * from Bill where ${where} startposition ${pos} maxresults 1000`, token);
    const L = d?.QueryResponse?.Bill || []; todas.push(...L); if (L.length < 1000) break;
  }
  return todas;
}
// v3.270: HORIZONTE DAS DESPESAS RECORRENTES — as ocorrências eram geradas só uma vez (12 meses a partir do cadastro) e só
// eram refeitas ao editar a despesa. Com o tempo, os últimos meses do Fluxo Futuro, do Fluxo Detalhado, da Agenda e do Business
// Plan ficavam sem as despesas recorrentes. Agora, ao ler a agenda/fluxo, toda despesa recorrente ativa é estendida até 24 meses
// à frente (respeitando a data de fim e os meses já ocupados — paga, lançada, cancelada de propósito). Roda no máximo a cada 20 min.
let _despHorizonteEm = 0;
async function _despGarantirHorizonte(sql, meses = 24, forcar = false) {
  if (!forcar && Date.now() - _despHorizonteEm < 20 * 60000) return 0;
  _despHorizonteEm = Date.now();
  const hoje = _hojeBR(), ate = _addMesesData(hoje, meses);
  const L = await sql`SELECT d.*, (SELECT MAX(o.data_prevista) FROM despesas_ocorrencias o WHERE o.despesa_id = d.id) AS ultima
    FROM despesas_programadas d WHERE d.ativa = true AND COALESCE(d.recorrencia, 'mensal') <> 'unica' AND (d.data_fim IS NULL OR d.data_fim >= ${hoje})`;
  let criadas = 0;
  for (const d of L) {
    // preenche também os BURACOS no meio (mês sem nenhuma ocorrência); mês com ocorrência de qualquer status — inclusive
    // cancelada de propósito (exclusão de uma ocorrência, replicação) — fica como está
    const ocupados = new Set((await sql`SELECT TO_CHAR(data_prevista, 'YYYY-MM') AS m FROM despesas_ocorrencias WHERE despesa_id = ${d.id}`).map(r => r.m));
    const datas = gerarDatasRecorrencia(d, meses).filter(dt => dt >= hoje && !ocupados.has(dt.substring(0, 7)));
    for (const data of datas) { await sql`INSERT INTO despesas_ocorrencias (id, despesa_id, data_prevista, valor, status) VALUES (${'oco_' + d.id + '_' + data}, ${d.id}, ${data}, ${d.valor}, 'prevista') ON CONFLICT (id) DO NOTHING`; criadas++; }
  }
  if (criadas) console.log(`[Agenda] horizonte das despesas recorrentes: ${criadas} ocorrência(s) criada(s) até ${ate}`);
  return criadas;
}
async function despOcorrencias({ data_inicio, data_fim, status, incluir_qb = true } = {}) {
  const sql = await getSql();
  await _despNormalizarStatus(sql);
  try { await _despGarantirHorizonte(sql); } catch (e) { console.warn('[Agenda] horizonte:', e.message); }
  const ini = data_inicio || _hojeBR();
  const fim = data_fim || _diasMais(_hojeBR(), 365);
  // v1.15: contas a pagar do QuickBooks (Bills) no período entram na agenda como ocorrências fonte 'quickbooks'
  let qbBills = [], qbErro = null;
  if (incluir_qb && qbConfigurado()) {
    try {
      const token = await qbToken();
      const iniQ = data_inicio || _diasMais(_hojeBR(), -90); // inclui vencidas recentes
      const billsQ = await _qbBillsPaginado(`DueDate >= '${iniQ}' and DueDate <= '${fim}'`, token);
      qbBills = billsQ.map(b => ({ id: 'qb_' + b.Id, despesa_id: null, descricao: (b.VendorRef?.name || 'Fornecedor') + (b.DocNumber ? ' · ' + b.DocNumber : ''), categoria: 'QuickBooks · Conta a pagar', data_prevista: b.DueDate || b.TxnDate, valor: parseFloat(b.Balance ?? 0) > 0 ? parseFloat(b.Balance) : parseFloat(b.TotalAmt || 0), saldo_aberto: parseFloat(b.Balance ?? 0), valor_total: parseFloat(b.TotalAmt || 0), status: parseFloat(b.Balance ?? 0) > 0 ? 'prevista' : 'paga', data_pagamento: null, fonte: 'quickbooks', moeda: b.CurrencyRef?.value || null }));
      // v3.217: Bill vencida cujo pagamento já está no extrato aparece como paga (falta só ligar no QuickBooks)
      try { const jp = await _billsPagasPorFora(qbBills.filter(b => b.saldo_aberto > 0).map(b => ({ id: b.id, data: b.data_prevista, valor: b.saldo_aberto, valor_total: b.valor_total, fornecedor: String(b.descricao).split(' · ')[0] })), { timeoutMs: 5000 });
        qbBills.forEach(b => { const m = jp.get(_bpfId(b.id)); if (!m) return; b.status = 'paga'; b.data_pagamento = m.data; b.pago_no_extrato = m;
          b.categoria = 'QuickBooks · Conta a pagar · paga no extrato, falta ligar no QB'; b.nota = _bpfNota(m); }); } catch (_) {}
    } catch (e) { qbErro = e.message; console.warn('[Agenda] Bills QB:', e.message); }
  }
  const rows = status
    ? await sql`SELECT o.*, d.descricao AS despesa_desc, d.categoria AS despesa_cat, d.fornecedor AS despesa_forn
                FROM despesas_ocorrencias o
                LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
                WHERE o.data_prevista >= ${ini} AND o.data_prevista <= ${fim} AND o.status = ${status}
                ORDER BY o.data_prevista ASC`
    : await sql`SELECT o.*, d.descricao AS despesa_desc, d.categoria AS despesa_cat, d.fornecedor AS despesa_forn
                FROM despesas_ocorrencias o
                LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
                WHERE o.data_prevista >= ${ini} AND o.data_prevista <= ${fim}
                ORDER BY o.data_prevista ASC`;
  const locais = rows.map(r => ({
      id: r.id,
      despesa_id: r.despesa_id,
      obs: String(r.observacoes || '').replace(/^\[editada\]\s*/, '') || null, editada: /^\[editada\]/.test(String(r.observacoes || '')), // v3.248
      descricao: r.despesa_desc,
      fornecedor: r.despesa_forn || null,
      categoria: r.despesa_cat,
      data_prevista: _dStr(r.data_prevista),
      valor: parseFloat(r.valor),
      status: r.status,
      data_pagamento: r.data_pagamento ? _dStr(r.data_pagamento) : null,
      qb_txn_id: r.qb_txn_id || null,
      fonte: 'atlantyx',
    })).filter(o => status || o.status !== 'cancelada'); // v3.109: canceladas não aparecem na agenda nem no fluxo
  // v3.109: ocorrência já lançada no QuickBooks vira uma conta a pagar (Bill) — sem isto a mesma despesa contava duas vezes
  const lancadasQb = new Set(locais.map(o => o.qb_txn_id).filter(Boolean).map(String));
  // v3.113: o Bill vinculado manda no status/saldo da ocorrência local — pago no QuickBooks = 'paga' aqui (antes seguia
  // "lançada" = a pagar/atrasada na agenda, no fluxo e no CNAB); pago em parte = só o saldo em aberto entra no fluxo
  const billPorId = new Map(qbBills.map(b => [String(b.id).replace(/^qb_/, ''), b]));
  for (const o of locais) { const b = o.qb_txn_id && billPorId.get(String(o.qb_txn_id)); if (!b || o.status === 'paga' || o.status === 'cancelada') continue;
    // v3.223: pago no extrato como despesa avulsa (v3.217) — a ocorrência aparece paga (não grava: a conta segue aberta no QB)
    if (b.pago_no_extrato) { o.status = 'paga'; o.data_pagamento = b.data_pagamento; o.pago_no_extrato = b.pago_no_extrato; o.nota = b.nota; continue; }
    if (b.saldo_aberto <= 0) { o.status = 'paga'; o.pago_no_quickbooks = true;
      // grava a baixa — assim o CNAB e as outras telas que leem o banco também param de tratar como "a pagar"
      try { await sql`UPDATE despesas_ocorrencias SET status = 'paga', data_pagamento = COALESCE(data_pagamento, ${_hojeBR()}) WHERE id = ${o.id} AND status IN ('prevista', 'lancada')`; } catch (_) {} }
    else if (b.saldo_aberto < o.valor - 0.01) { o.valor_original = o.valor; o.valor = b.saldo_aberto; } }
  qbBills = qbBills.filter(b => !lancadasQb.has(String(b.id).replace(/^qb_/, '')));
  // v3.163: ocorrência pendente da Agenda com Bill do mesmo fornecedor no mesmo mês → vale a do QuickBooks (some daqui)
  let cobertasQb = 0, cobertasDet = [];
  if (incluir_qb && qbConfigurado() && !qbErro) {
    const abertas = locais.filter(o => (o.status === 'prevista' || o.status === 'lancada') && !o.qb_txn_id);
    const { cobertas } = _agendaSemDuplicarQb(abertas, qbBills.map(b => ({ ...b, data: b.data_prevista, fornecedor: String(b.descricao || '').split(' · ')[0] })));
    const fora = new Set(cobertas.map(o => o.id)); cobertasQb = fora.size;
    cobertasDet = cobertas.map(o => ({ id: o.id, bill_id: o._coberta_por?.id || null, bill_paga: o._coberta_por?.status === 'paga' }));
    if (fora.size) for (let i = locais.length - 1; i >= 0; i--) if (fora.has(locais[i].id)) locais.splice(i, 1);
  }
  // v3.447: ocorrência VENCIDA que só existe na Agenda, mas já foi PAGA no QuickBooks como despesa/transferência (não como conta
  // a pagar) — casa com a saída do extrato e baixa. Confiança alta (nome + valor) grava a baixa; só valor exato marca em memória.
  if (incluir_qb && qbConfigurado()) { try {
    const venc = locais.filter(o => (o.status === 'prevista' || o.status === 'lancada') && !o.qb_txn_id && o.data_prevista < _hojeBR() && o.valor > 0);
    const billsV = qbBills.filter(b => b.status !== 'paga' && b.data_prevista < _hojeBR() && b.valor > 0).map(b => ({ ...b, fornecedor: String(b.descricao || '').split(' · ')[0] }));
    if (venc.length || billsV.length) { const m = await _agendaPagasNoQb(venc.concat(billsV));
      for (const b of qbBills) { const x = m.get(b.id); if (!x) continue; b.status = 'paga'; b.data_pagamento = x.data; b.pago_no_extrato = x;
        b.categoria = 'QuickBooks · Conta a pagar · paga por despesa avulsa, falta ligar no QB'; b.nota = 'Paga no QuickBooks em ' + x.data.split('-').reverse().join('/') + ' · ' + (x.descricao || '') + ' · ' + _brl(x.valor) + ' — lançada como despesa, sem ligar a esta conta a pagar (ela segue aberta no QuickBooks).' + (x.confianca === 'alta' ? '' : ' Mesmo valor — confira.'); }
      for (const o of locais) { const b = o.qb_txn_id && billPorId.get(String(o.qb_txn_id)); if (b && b.pago_no_extrato && o.status !== 'paga') { o.status = 'paga'; o.data_pagamento = b.data_pagamento; o.nota = b.nota; } }
      for (const o of venc) { const x = m.get(o.id); if (!x) continue; o.status = 'paga'; o.data_pagamento = x.data; o.pago_no_qb = x;
        o.nota = 'Paga no QuickBooks em ' + x.data.split('-').reverse().join('/') + ' · ' + (x.descricao || '') + ' · ' + _brl(x.valor) + (x.confianca === 'alta' ? '' : ' (mesmo valor — confira)');
        if (x.confianca === 'alta') try { await sql`UPDATE despesas_ocorrencias SET status = 'paga', data_pagamento = ${x.data}, observacoes = COALESCE(observacoes, '') || ${' [baixa automática: paga no QuickBooks em ' + x.data + ' · ' + String(x.descricao || '').substring(0, 80) + ']'} WHERE id = ${o.id} AND status IN ('prevista', 'lancada')`; } catch (_) {} } }
  } catch (e) { console.warn('[Agenda] pagas no QB:', e.message); } }
  const filtQb = status ? qbBills.filter(b => b.status === status) : qbBills;
  if (status) for (let i = locais.length - 1; i >= 0; i--) if (locais[i].status !== status) locais.splice(i, 1); // v3.223: filtra depois da sincronização com o QB
  return { agenda_cobertas_qb: cobertasQb, cobertas_qb: cobertasDet, ocorrencias: locais.concat(filtQb).sort((a, b) => String(a.data_prevista).localeCompare(String(b.data_prevista))), qb_bills: qbBills.length, qb_erro: qbErro };
}

// v3.231: trava curta no banco (2 min) para ações que gravam no QuickBooks e não podem rodar 2x
async function _travar(sql, chave) {
  try { await sql`DELETE FROM kv_store WHERE key = ${'lock:' + chave} AND updated_at < NOW() - INTERVAL '2 minutes'`;
    const r = await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${'lock:' + chave}, ${JSON.stringify({ em: new Date().toISOString() })}, NOW()) ON CONFLICT (key) DO NOTHING RETURNING key`;
    return r.length > 0; } catch (_) { return true; }
}
async function _destravar(sql, chave) { try { await sql`DELETE FROM kv_store WHERE key = ${'lock:' + chave}`; } catch (_) {} }
async function despMarcarPaga({ id, data_pagamento, qb_txn_id, conta_banco_id, so_no_sistema = false } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  // v3.223: despesa já lançada como conta a pagar no QuickBooks — marcar paga só aqui deixava a conta ABERTA lá, e o fluxo,
  // o painel "a pagar" e o alerta das 8h continuavam cobrando. Agora registra o pagamento (BillPayment) ligado à conta.
  const [oc] = await sql`SELECT * FROM despesas_ocorrencias WHERE id = ${id} LIMIT 1`;
  if (!oc) throw new Error('Ocorrência não encontrada');
  if (oc.qb_txn_id && !so_no_sistema) {
    if (!conta_banco_id) throw new Error('Esta despesa já é conta a pagar no QuickBooks — escolha a conta bancária do pagamento para registrar a baixa lá também.');
    if (oc.status === 'paga') return { id, paga: true, ja_estava_paga: true };
    if (!/^\d+$/.test(String(conta_banco_id))) throw new Error('conta bancária inválida');
    // v3.231: trava — clique duplo ou nova tentativa depois do tempo esgotado não registra 2 pagamentos
    if (!(await _travar(sql, 'pagar:' + id))) throw new Error('Este pagamento já está sendo registrado — aguarde alguns segundos e atualize a tela.');
    let r; try { try { _qbCache.clear(); } catch (_) {} r = await qbPagarBill({ bill_id: oc.qb_txn_id, conta_banco_id, data: data_pagamento || _hojeBR() }); }
    finally { await _destravar(sql, 'pagar:' + id); }
    await sql`UPDATE despesas_ocorrencias SET status = 'paga', data_pagamento = ${data_pagamento || _hojeBR()} WHERE id = ${id}`;
    try { _resCache.clear(); _qbCache.clear(); } catch (_) {}
    return { id, paga: true, qb_pagamento: r };
  }
  await sql`UPDATE despesas_ocorrencias
    SET status = 'paga', data_pagamento = ${data_pagamento || _hojeBR()},
        qb_txn_id = COALESCE(${qb_txn_id || null}, qb_txn_id)
    WHERE id = ${id}`;
  return { id, paga: true };
}

// v3.223: paga uma conta a pagar (Bill) no QuickBooks — BillPayment pelo saldo em aberto, a partir de uma conta bancária
async function qbPagarBill({ bill_id, conta_banco_id, data } = {}) {
  if (!bill_id || !conta_banco_id) throw new Error('bill_id e conta_banco_id obrigatórios');
  const token = await qbToken();
  const b = (await qbQuery(`select * from Bill where Id = '${String(bill_id).replace(/'/g, '')}'`, token))?.QueryResponse?.Bill?.[0];
  if (!b) throw new Error('Conta a pagar #' + bill_id + ' não encontrada no QuickBooks (excluída?) — use "só no sistema".');
  const saldo = round(parseFloat(b.Balance || 0));
  if (saldo <= 0) return { ja_paga_no_qb: true };
  const pg = await qbFetch('/billpayment?minorversion=65', token, 'POST', {
    VendorRef: { value: b.VendorRef.value }, PayType: 'Check', TotalAmt: saldo, TxnDate: data || _hojeBR(),
    CheckPayment: { BankAccountRef: { value: String(conta_banco_id) } },
    Line: [{ Amount: saldo, LinkedTxn: [{ TxnId: String(b.Id), TxnType: 'Bill' }] }],
    PrivateNote: 'Baixa registrada pela Agenda de Pagamentos do Atlantyx OS' });
  console.log(`[QB] Bill ${b.Id} (${b.VendorRef?.name}) paga via Agenda: ${saldo}`);
  return { bill_id: b.Id, fornecedor: b.VendorRef?.name, valor: saldo, billpayment_id: pg?.BillPayment?.Id || null };
}

// ═══════════════════════════════════════════════════════════════════════════
// v1.20.6: LANÇAR DESPESA NO QUICKBOOKS (Contas a Pagar / Bill)
// Atenção com despesas PROGRAMADAS (recorrentes): cada OCORRÊNCIA tem sua
// própria linha e seu próprio qb_txn_id — lançar a ocorrência de agosto não
// afeta a de setembro, e relançar a mesma ocorrência não duplica (idempotente).
// ═══════════════════════════════════════════════════════════════════════════
// v1.20.8: listar fornecedores do QuickBooks (p/ combo no cadastro de despesas)
async function qbFornecedoresList() {
  if (!qbConfigurado()) return { fornecedores: [], erro: 'QuickBooks não conectado' };
  try {
    const token = await qbToken();
    const data = await qbQuery(`select * from Vendor where Active = true orderby DisplayName maxresults 1000`, token);
    const fornecedores = (data?.QueryResponse?.Vendor || []).map(v => ({ id: v.Id, nome: v.DisplayName }));
    return { fornecedores };
  } catch (e) { return { fornecedores: [], erro: e.message }; }
}
async function qbBuscarFornecedor(nome, token, realm, sandbox) {
  if (!nome) return null;
  const alvo = String(nome).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  if (!alvo) return null;
  const data = await qbQuery(`select * from Vendor where Active = true maxresults 1000`, token);
  const fornecedores = data?.QueryResponse?.Vendor || [];
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  let achou = fornecedores.find(v => norm(v.DisplayName) === alvo);
  if (!achou) achou = fornecedores.find(v => { const n = norm(v.DisplayName); return n && (n.includes(alvo) || alvo.includes(n)); });
  return achou ? { id: achou.Id, nome: achou.DisplayName } : null;
}
async function qbContaDespesaPadrao(token, realm, sandbox, categoria) {
  const sql = await getSql();
  const chave = 'qb:conta_despesa_padrao';
  if (!categoria) try { const cache = await sql`SELECT value FROM kv_store WHERE key = ${chave} LIMIT 1`; if (cache.length && cache[0].value) { const v = typeof cache[0].value === 'string' ? JSON.parse(cache[0].value) : cache[0].value; if (v?.id) return v; } } catch (_) {}
  const nomeEnv = process.env.QB_DEFAULT_EXPENSE_ACCOUNT_NAME;
  let conta = null;
  if (categoria) { const data = await qbQuery(`select * from Account where AccountType = 'Expense' and Name like '%${String(categoria).replace(/'/g, "\\'")}%' maxresults 1`, token); conta = (data?.QueryResponse?.Account || [])[0]; }
  if (!conta && nomeEnv) { const data = await qbQuery(`select * from Account where Name = '${nomeEnv.replace(/'/g, "\\'")}' maxresults 1`, token); conta = (data?.QueryResponse?.Account || [])[0]; }
  if (!conta) { const data = await qbQuery(`select * from Account where AccountType = 'Expense' maxresults 1`, token); conta = (data?.QueryResponse?.Account || [])[0]; }
  if (!conta) throw new Error('Nenhuma conta de despesa encontrada no QuickBooks. Cadastre uma conta (ex.: "Despesas Operacionais") ou defina QB_DEFAULT_EXPENSE_ACCOUNT_NAME.');
  const out = { id: conta.Id, nome: conta.Name };
  if (!categoria) { try { await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${chave}, ${JSON.stringify(out)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; } catch (_) {} }
  return out;
}
async function qbCriarBill({ vendorId, accountId, valor, descricao, dataVencimento }, token, realm, sandbox) {
  const base = sandbox ? 'https://sandbox-quickbooks.api.intuit.com' : 'https://quickbooks.api.intuit.com';
  const body = {
    VendorRef: { value: String(vendorId) },
    TxnDate: _hojeBR(),
    ...(dataVencimento ? { DueDate: dataVencimento } : {}),
    PrivateNote: descricao,
    Line: [{ Amount: parseFloat(valor), DetailType: 'AccountBasedExpenseLineDetail', Description: descricao, AccountBasedExpenseLineDetail: { AccountRef: { value: String(accountId) } } }],
  };
  const r = await fetch(`${base}/v3/company/${realm}/bill?minorversion=65`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('QB Bill [' + r.status + ']: ' + (d.Fault?.Error?.[0]?.Message || JSON.stringify(d).substring(0, 200)));
  return d.Bill;
}
async function despLancarQb({ ocorrencia_id } = {}) {
  if (!ocorrencia_id) throw new Error('ocorrencia_id obrigatório');
  const sql = await getSql();
  const rows = await sql`SELECT o.*, d.descricao AS desp_desc, d.categoria AS desp_cat, d.fornecedor AS desp_fornecedor
    FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id WHERE o.id = ${ocorrencia_id} LIMIT 1`;
  if (!rows.length) throw new Error('Ocorrência não encontrada');
  const o = rows[0];
  // v1.20.6: idempotente — se essa OCORRÊNCIA específica já tem qb_txn_id, não lança de novo
  // (cada mês de uma despesa recorrente é uma ocorrência própria, então isso nunca bloqueia o próximo mês)
  if (o.qb_txn_id) return { ja_lancado: true, qb_txn_id: o.qb_txn_id };
  // v3.231: trava — clique duplo não cria 2 contas a pagar
  if (!(await _travar(sql, 'lancar:' + ocorrencia_id))) throw new Error('Esta despesa já está sendo lançada no QuickBooks — aguarde e atualize a tela.');
  try { return await _despLancarQbExec(sql, o, ocorrencia_id); } finally { await _destravar(sql, 'lancar:' + ocorrencia_id); }
}
async function _despLancarQbExec(sql, o, ocorrencia_id) {
  { const ja = await sql`SELECT qb_txn_id FROM despesas_ocorrencias WHERE id = ${ocorrencia_id}`; if (ja[0]?.qb_txn_id) return { ja_lancado: true, qb_txn_id: ja[0].qb_txn_id }; }
  if (!o.desp_fornecedor) throw new Error('Esta despesa não tem "Fornecedor" cadastrado — edite a despesa programada e informe o fornecedor (precisa bater com o nome no QuickBooks) antes de lançar.');
  const token = await qbToken();
  const realm = qbRealmId();
  const sandbox = process.env.QB_SANDBOX === 'true';
  const fornecedor = await qbBuscarFornecedor(o.desp_fornecedor, token, realm, sandbox);
  if (!fornecedor) throw new Error(`Fornecedor "${o.desp_fornecedor}" não encontrado no QuickBooks — cadastre-o lá primeiro e tente de novo.`);
  const conta = await qbContaDespesaPadrao(token, realm, sandbox, o.desp_cat);
  const descricao = `${o.desp_desc || 'Despesa'} — ${String(o.data_prevista).split('T')[0]}${o.desp_cat ? ' · ' + o.desp_cat : ''}`;
  const bill = await qbCriarBill({ vendorId: fornecedor.id, accountId: conta.id, valor: o.valor, descricao, dataVencimento: String(o.data_prevista).split('T')[0] }, token, realm, sandbox);
  await sql`UPDATE despesas_ocorrencias SET qb_txn_id = ${bill.Id}, status = CASE WHEN status = 'prevista' THEN 'lancada' ELSE status END WHERE id = ${ocorrencia_id}`;
  console.log(`[Financeiro] Despesa lançada no QB: ocorrencia=${ocorrencia_id} fornecedor=${fornecedor.nome} valor=${o.valor} bill=${bill.Id}`);
  return { lancado: true, qb_bill_id: bill.Id, fornecedor: fornecedor.nome, valor: parseFloat(o.valor) };
}

// ═══ v3.271: LANÇAR A PREVISÃO DO MÊS NO QUICKBOOKS EM LOTE — ocorrências da Agenda viram contas a pagar (Bill) ═══
// Prévia: cada despesa prevista do mês, ainda não lançada, com o fornecedor e a conta encontrados no QuickBooks e o aviso
// de conta a pagar que já existe lá (mesmo fornecedor, mesmo mês). Lançar: usa o lançamento de uma ocorrência (idempotente,
// com trava contra clique duplo), uma por vez.
async function despMesQbPrevia({ mes } = {}) {
  if (!/^\d{4}-\d{2}$/.test(String(mes || ''))) throw new Error('mes obrigatório (AAAA-MM)');
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const sql = await getSql(); try { await _despGarantirHorizonte(sql); } catch (_) {}
  const ini = mes + '-01', fim = _fimDoMes(ini);
  const rows = await sql`SELECT o.id, o.data_prevista, o.valor, o.status, o.qb_txn_id, o.observacoes, d.descricao AS despesa_desc, d.fornecedor AS despesa_forn, d.categoria AS despesa_cat, d.recorrencia
    FROM despesas_ocorrencias o JOIN despesas_programadas d ON d.id = o.despesa_id
    WHERE o.data_prevista >= ${ini} AND o.data_prevista <= ${fim} AND o.status NOT IN ('paga', 'cancelada') ORDER BY o.data_prevista, d.descricao`;
  const token = await qbToken(), realm = qbRealmId(), sandbox = process.env.QB_SANDBOX === 'true';
  const vend = (await qbQuery(`select * from Vendor where Active = true maxresults 1000`, token))?.QueryResponse?.Vendor || [];
  const nv = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const acharForn = nome => { const a = nv(nome); if (!a) return null; const v = vend.find(x => nv(x.DisplayName) === a) || vend.find(x => { const n = nv(x.DisplayName); return n && (n.includes(a) || a.includes(n)); }); return v ? { id: v.Id, nome: v.DisplayName } : null; };
  const contas = {}; const conta = async cat => { const k = cat || ''; if (!(k in contas)) { try { contas[k] = await qbContaDespesaPadrao(token, realm, sandbox, cat); } catch (e) { contas[k] = { erro: e.message }; } } return contas[k]; };
  let bills = null; try { bills = (await _qbBillsPaginado(`DueDate >= '${ini}' and DueDate <= '${fim}'`, token)).map(b => ({ data: b.DueDate, fornecedor: b.VendorRef?.name || '', valor_total: parseFloat(b.TotalAmt || 0), id: b.Id })); } catch (_) {}
  const pend = rows.filter(r => !r.qb_txn_id), { cobertas } = _agendaSemDuplicarQb(pend.map(r => ({ ...r })), bills);
  const cobId = new Set(cobertas.map(c => c.id)), cobPor = Object.fromEntries(cobertas.map(c => [c.id, c._coberta_por]));
  const itens = [];
  for (const r of rows) {
    const base = { id: r.id, data: _dStr(r.data_prevista), valor: round(parseFloat(r.valor) || 0), descricao: r.despesa_desc || 'Despesa', fornecedor: r.despesa_forn || '', categoria: r.despesa_cat || '', recorrencia: r.recorrencia,
      estimado: /imposto|iss|darf|prefeit|receita federal/i.test([r.despesa_desc, r.despesa_cat].join(' ')) && !/parcel/i.test([r.despesa_desc, r.despesa_cat].join(' ')) };
    if (r.qb_txn_id) { itens.push({ ...base, situacao: 'ja_lancada', texto: 'já lançada no QuickBooks (conta a pagar #' + r.qb_txn_id + ')', qb_url: _qbUrlTxn('conta:' + r.qb_txn_id) }); continue; }
    if (cobId.has(r.id)) { const b = cobPor[r.id] || {}; itens.push({ ...base, situacao: 'ja_no_qb', texto: 'já existe conta a pagar de ' + (b.fornecedor || 'mesmo fornecedor') + ' neste mês no QuickBooks (' + (b.valor_total || 0).toFixed(2).replace('.', ',') + ')', qb_url: b.id ? _qbUrlTxn('conta:' + b.id) : null }); continue; }
    if (!r.despesa_forn) { itens.push({ ...base, situacao: 'sem_fornecedor', texto: 'a despesa não tem fornecedor cadastrado — edite na Agenda' }); continue; }
    const f = acharForn(r.despesa_forn); if (!f) { itens.push({ ...base, situacao: 'fornecedor_nao_existe', texto: 'fornecedor "' + r.despesa_forn + '" não existe no QuickBooks — cadastre lá com esse nome' }); continue; }
    const c = await conta(r.despesa_cat);
    itens.push({ ...base, situacao: c.erro ? 'sem_conta' : 'pronta', fornecedor_qb: f.nome, conta_qb: c.nome || null, texto: c.erro || ('conta a pagar para ' + f.nome + ' · conta ' + c.nome) });
  }
  const pr = itens.filter(i => i.situacao === 'pronta');
  return { mes, itens, resumo: { prontas: pr.length, valor: round(pr.reduce((a, i) => a + i.valor, 0)), ja_lancadas: itens.filter(i => i.situacao === 'ja_lancada').length, ja_no_qb: itens.filter(i => i.situacao === 'ja_no_qb').length,
    com_problema: itens.filter(i => ['sem_fornecedor', 'fornecedor_nao_existe', 'sem_conta'].includes(i.situacao)).length } };
}
async function despMesQbLancar({ ids = [] } = {}) {
  if (!Array.isArray(ids) || !ids.length) throw new Error('Escolha as despesas a lançar');
  const feitos = [], erros = [];
  for (const id of ids.slice(0, 80)) {
    try { const r = await despLancarQb({ ocorrencia_id: String(id) }); feitos.push({ id, ...r }); await qbEsperar(250); }
    catch (e) { erros.push({ id, erro: e.message }); }
  }
  console.log(`[Financeiro] lançamento do mês no QuickBooks: ${feitos.filter(f => f.lancado).length} conta(s) a pagar criada(s), ${erros.length} erro(s)`);
  return { lancadas: feitos.filter(f => f.lancado).length, ja_lancadas: feitos.filter(f => f.ja_lancado).length, feitos, erros };
}
async function despGerarOcorrencias({ meses = 12 } = {}) {
  const sql = await getSql();
  try { await _despGarantirHorizonte(sql, 24, true); } catch (_) {} // v3.270
  const desp = await sql`SELECT * FROM despesas_programadas WHERE ativa = true`;
  let geradas = 0;
  for (const d of desp) {
    geradas += await regerarOcorrencias(sql, d.id, meses);
  }
  return { despesas: desp.length, ocorrencias_geradas: geradas };
}

// Helper: regerar ocorrências futuras (não-pagas) de uma despesa
async function regerarOcorrencias(sql, despesaId, meses = 12) {
  const r = await sql`SELECT * FROM despesas_programadas WHERE id = ${despesaId}`;
  const d = r[0];
  if (!d || !d.ativa) return 0;

  // Apaga ocorrências futuras ainda previstas
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  // v1.21.1 FIX: apagar também as 'lancada' (não pagas) — antes só 'prevista' era removida,
  // então editar uma despesa recorrente deixava ocorrências antigas duplicadas no calendário.
  // As 'paga' são preservadas (histórico real não se mexe).
  // v3.113: as 'lancada' (já viraram conta a pagar no QuickBooks) NÃO são apagadas — apagar e recriar como 'prevista'
  // perdia o vínculo com o Bill e a mesma conta aparecia duas vezes (e o botão "Lançar no QB" voltava).
  // v3.162: só apaga dentro da janela que será regerada — ocorrências além dela (ex.: replicadas até o 12º mês) ficam
  const limiteStr = _addMesesData(hoje, meses);
  // v3.248: ocorrência editada à mão (valor/data) fica — não volta ao valor da despesa ao regerar
  await sql`DELETE FROM despesas_ocorrencias
    WHERE despesa_id = ${despesaId} AND status = 'prevista' AND data_prevista >= ${hoje} AND data_prevista <= ${limiteStr} AND COALESCE(observacoes, '') NOT LIKE '[editada]%'`;
  // v3.223: mês ocupado = qualquer ocorrência que sobrou (lançada, paga, cancelada de propósito, prevista fora da janela) —
  // antes só lançada/paga: as 'pendente' e as canceladas pela replicação voltavam em dobro no "Regerar"
  const mesesOcupados = new Set((await sql`SELECT data_prevista FROM despesas_ocorrencias WHERE despesa_id = ${despesaId}`)
    .map(x => _dStr(x.data_prevista).substring(0, 7)));

  // v3.113: só gera de hoje em diante (antes, despesa nova com início no passado criava meses passados "a pagar" = atrasados falsos)
  // v3.223: despesa ÚNICA com data passada entra (vencida) — antes não gerava nada e a despesa sumia do calendário e dos atrasos
  const datas = gerarDatasRecorrencia(d, meses).filter(dt => (dt >= hoje || d.recorrencia === 'unica') && !mesesOcupados.has(String(dt).substring(0, 7)));
  let count = 0;
  for (const data of datas) {
    const ocoId = `oco_${despesaId}_${data}`;
    await sql`INSERT INTO despesas_ocorrencias (id, despesa_id, data_prevista, valor, status)
      VALUES (${ocoId}, ${despesaId}, ${data}, ${d.valor}, 'prevista')
      ON CONFLICT (id) DO NOTHING`;
    count++;
  }
  return count;
}

// ═══════════════════════════════════════════════════════════════════════════
// v3.162: REPLICAR AS DESPESAS DE UM MÊS NOS 12 MESES SEGUINTES
// Fonte = tudo que a Agenda mostra no mês (despesas programadas + contas a pagar do QuickBooks).
// Em cada mês de destino, se já existe despesa com o mesmo nome/fornecedor (no Atlantyx ou Bill no
// QuickBooks), NÃO cria — grava a ocorrência como 'cancelada' (marcador), assim o "Regerar" não a recria.
// Cada item replicado vira UMA despesa programada mensal com início/fim na janela. simular=true só calcula.
// ═══════════════════════════════════════════════════════════════════════════
// v3.163: REGRA ÚNICA das despesas pendentes — "se já existe no QuickBooks, vale o QuickBooks; se só existe na Agenda, vale a Agenda".
// ocorrs: ocorrências da Agenda ainda não pagas; bills: contas a pagar do QuickBooks (Bill) no período, ou null se o QB não respondeu.
// Uma ocorrência é coberta pelo QB quando: (a) já foi lançada nele (qb_txn_id) ou (b) existe Bill do mesmo fornecedor/descrição
// no mesmo mês (cada Bill cobre uma ocorrência — a de valor mais próximo). Sem QB (null), nada é descartado.
function _agendaSemDuplicarQb(ocorrs, bills) {
  if (!Array.isArray(bills)) return { pendentes: ocorrs.slice(), cobertas: [] };
  const livres = bills.map(b => ({ ym: _dStr(b.data || b.data_prevista || '').slice(0, 7), k: _normDesp(b.fornecedor || b.descricao), v: Number(b.valor_total || b.valor) || 0, usado: false, ref: b }));
  const pendentes = [], cobertas = [];
  for (const o of ocorrs) {
    if (o.qb_txn_id) { cobertas.push(o); continue; }
    const ym = _dStr(o.data_prevista || o.data || '').slice(0, 7), ks = [_normDesp(o.fornecedor || o.despesa_forn || o.desp_forn), _normDesp(o.descricao || o.despesa_desc || o.desp_desc)].filter(Boolean);
    const v = Number(o.valor) || 0;
    const cand = livres.filter(b => !b.usado && b.ym === ym && b.k && ks.includes(b.k)).sort((a, b) => Math.abs(a.v - v) - Math.abs(b.v - v))[0];
    if (cand) { cand.usado = true; cobertas.push(o); try { Object.defineProperty(o, '_coberta_por', { value: cand.ref, enumerable: false, configurable: true }); } catch (_) {} } else pendentes.push(o);
  }
  return { pendentes, cobertas };
}
function _normDesp(x) { return String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+·\s+.*$/, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function _dataNoMes(ym, dia) { const [y, m] = ym.split('-').map(Number); const ult = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${ym}-${String(Math.min(Math.max(1, dia || 1), ult)).padStart(2, '0')}`; }

async function despReplicarMes({ mes, meses = 12, simular = false, chaves = null } = {}) {
  // v3.223: revisão — (1) despesa recorrente MENSAL da Agenda estende a PRÓPRIA despesa (antes criava uma cópia paralela que
  // duplicava quando a janela do "Regerar" avançava); (2) anual/trimestral não vira mensal (ficam de fora: a recorrência
  // delas já cuida); (3) avulsa (única) só replica se você marcar; (4) itens distintos com o mesmo nome e valores diferentes
  // não se engolem mais; (5) dá para escolher os itens (chaves) e o número de meses (1–24).
  if (!/^\d{4}-\d{2}$/.test(String(mes || ''))) throw new Error('mes obrigatório (AAAA-MM)');
  meses = Math.min(Math.max(parseInt(meses) || 12, 1), 24);
  const sql = await getSql();
  const hoje = _hojeBR();
  const ultimo = _mesMais(mes, meses);
  const ag = await despOcorrencias({ data_inicio: `${mes}-01`, data_fim: _dataNoMes(ultimo, 31), incluir_qb: true });
  const progs = await sql`SELECT id, descricao, fornecedor, categoria, conta_pagamento, recorrencia, ativa, data_fim, valor FROM despesas_programadas`;
  const progPorId = new Map(progs.map(p => [p.id, p]));
  const canc = await sql`SELECT o.data_prevista, o.despesa_id FROM despesas_ocorrencias o WHERE o.status = 'cancelada' AND o.data_prevista >= ${`${mes}-01`} AND o.data_prevista <= ${_dataNoMes(ultimo, 31)}`;
  const todos = (ag.ocorrencias || []).concat(canc.map(c => ({ despesa_id: c.despesa_id, data_prevista: _dStr(c.data_prevista), fonte: 'atlantyx', status: 'cancelada' })));
  const chavesDe = o => { const p = o.despesa_id && progPorId.get(o.despesa_id); const k = new Set();
    if (o.fonte === 'quickbooks') k.add(_normDesp(o.descricao)); else { k.add(_normDesp(p?.descricao || o.descricao)); if (p?.fornecedor) k.add(_normDesp(p.fornecedor)); }
    k.delete(''); return k; };
  // por mês de destino: chaves existentes (com valor) e despesas programadas que já têm ocorrência
  const porMes = new Map(), despNoMes = new Map();
  for (const o of todos) { const ym = String(o.data_prevista).slice(0, 7);
    if (!porMes.has(ym)) porMes.set(ym, []); porMes.get(ym).push({ ks: chavesDe(o), v: Number(o.valor_total || o.valor) || 0 });
    if (o.despesa_id) { if (!despNoMes.has(ym)) despNoMes.set(ym, new Set()); despNoMes.get(ym).add(o.despesa_id); } }
  const jaTem = (ym, ks, v) => (porMes.get(ym) || []).some(e => [...ks].some(k => e.ks.has(k)) && (!v || !e.v || Math.abs(e.v - v) <= Math.max(1, v * 0.3)));

  const fonte = (ag.ocorrencias || []).filter(o => String(o.data_prevista).slice(0, 7) === mes && o.status !== 'cancelada' && Number(o.valor) > 0);
  const vistos = new Set(), itens = [];
  let criar = 0, existentes = 0, passados = 0;
  for (const o of fonte) {
    const p = o.despesa_id && progPorId.get(o.despesa_id);
    const ks = chavesDe(o); const kPrin = [...ks][0]; if (!kPrin) continue;
    const valor = round(Number(o.valor_total || o.valor_original || o.valor) || 0);
    const chave = (o.despesa_id ? 'd:' + o.despesa_id : 'q:' + kPrin + ':' + Math.round(valor));
    if (vistos.has(chave)) continue; vistos.add(chave);
    const dia = parseInt(String(o.data_prevista).slice(8, 10)) || 1;
    const nome = o.fonte === 'quickbooks' ? String(o.descricao || '').replace(/\s+·\s+.*$/, '') : (p?.descricao || o.descricao || 'Despesa');
    const rec = p ? p.recorrencia : null;
    // modo: 'estender' (mensal da agenda) · 'nova' (conta a pagar do QB ou avulsa → nova despesa mensal) · 'fora' (anual/trimestral)
    const modo = p ? (rec === 'mensal' ? (p.ativa === false ? 'nova' : 'estender') : rec === 'unica' ? 'nova' : 'fora') : 'nova';
    const padrao = modo === 'estender' || (modo === 'nova' && !p);
    const motivo = modo === 'fora' ? `recorrência ${rec} — a própria despesa já gera os meses dela` : rec === 'unica' ? 'despesa avulsa (única) — marque se ela se repete todo mês' : modo === 'estender' ? 'despesa mensal da Agenda — estende ela mesma' : 'conta a pagar do QuickBooks — vira despesa mensal na Agenda';
    const fimDesp = modo === 'estender' && p.data_fim ? _dStr(p.data_fim) : null;
    const plano = [];
    for (let i = 1; i <= meses; i++) {
      const ym = _mesMais(mes, i), data = _dataNoMes(ym, dia);
      if (data < hoje) { plano.push({ data, acao: 'passado' }); continue; }
      if (modo === 'fora') { plano.push({ data, acao: 'fora' }); continue; }
      if (modo === 'estender' && (despNoMes.get(ym) || new Set()).has(o.despesa_id)) { plano.push({ data, acao: 'ja_existe' }); continue; }
      if (fimDesp && data > fimDesp) { plano.push({ data, acao: 'fim_da_despesa' }); continue; }
      if (jaTem(ym, ks, valor) && !(modo === 'estender')) { plano.push({ data, acao: 'ja_existe' }); continue; }
      if (modo === 'estender' && jaTem(ym, new Set([...ks].filter(Boolean)), valor) && !(despNoMes.get(ym) || new Set()).has(o.despesa_id)) {
        // a mesma despesa já está no mês como conta a pagar do QuickBooks
        const qbMes = (ag.ocorrencias || []).some(x => x.fonte === 'quickbooks' && String(x.data_prevista).slice(0, 7) === ym && [...chavesDe(x)].some(k => ks.has(k)));
        if (qbMes) { plano.push({ data, acao: 'ja_existe' }); continue; } }
      plano.push({ data, acao: 'criar' });
    }
    const it = { chave, descricao: nome, fornecedor: o.fonte === 'quickbooks' ? nome : (p?.fornecedor || null), categoria: o.fonte === 'quickbooks' ? 'Despesa' : (p?.categoria || o.categoria || null),
      conta_pagamento: p?.conta_pagamento || null, origem: o.fonte === 'quickbooks' ? 'QuickBooks' : 'Agenda', recorrencia: rec, modo, motivo, despesa_id: o.despesa_id || null,
      valor, dia, plano, selecionado_padrao: padrao,
      criar: plano.filter(x => x.acao === 'criar').length, ja_existe: plano.filter(x => x.acao === 'ja_existe').length };
    itens.push(it);
  }
  const escolhidos = Array.isArray(chaves) ? new Set(chaves.map(String)) : null;
  itens.forEach(it => { it.selecionado = escolhidos ? escolhidos.has(it.chave) && it.modo !== 'fora' : it.selecionado_padrao; });
  for (const it of itens) if (it.selecionado) { criar += it.criar; existentes += it.ja_existe; passados += it.plano.filter(x => x.acao === 'passado').length; }
  const res = { mes, meses, ate: ultimo, itens, total_itens: itens.length, selecionados: itens.filter(i => i.selecionado).length, ocorrencias_a_criar: criar, ja_existentes: existentes, meses_passados: passados, simulado: !!simular };
  if (simular) return res;

  let criadas = 0, despesasCriadas = 0, estendidas = 0;
  for (const it of itens.filter(i => i.selecionado)) {
    const datasCriar = it.plano.filter(x => x.acao === 'criar').map(x => x.data);
    if (!datasCriar.length) continue;
    if (it.modo === 'estender') {
      for (const data of datasCriar) {
        const r = await sql`INSERT INTO despesas_ocorrencias (id, despesa_id, data_prevista, valor, status, observacoes)
          VALUES (${`oco_${it.despesa_id}_${data}`}, ${it.despesa_id}, ${data}, ${it.valor}, 'prevista', ${`Replicada de ${mes} em ${hoje}`}) ON CONFLICT (id) DO NOTHING RETURNING id`;
        if (r.length) criadas++;
      }
      estendidas++; continue;
    }
    const id = `desp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const ini = datasCriar[0], fim = it.plano[it.plano.length - 1].data;
    await sql`INSERT INTO despesas_programadas (id, descricao, categoria, valor, recorrencia, dia_vencimento, data_inicio, data_fim, ativa, fornecedor, conta_pagamento, observacoes, atualizado_em)
      VALUES (${id}, ${it.descricao}, ${it.categoria}, ${it.valor}, 'mensal', ${it.dia}, ${ini}, ${fim}, true, ${it.fornecedor}, ${it.conta_pagamento}, ${`Replicada de ${mes} (${it.origem}) em ${hoje}`}, NOW())`;
    despesasCriadas++;
    for (const x of it.plano) {
      if (x.acao === 'passado' || x.data < ini) continue;
      const st = x.acao === 'criar' ? 'prevista' : 'cancelada';
      await sql`INSERT INTO despesas_ocorrencias (id, despesa_id, data_prevista, valor, status, observacoes)
        VALUES (${`oco_${id}_${x.data}`}, ${id}, ${x.data}, ${it.valor}, ${st}, ${st === 'cancelada' ? 'Já existia no mês — não replicada' : null})
        ON CONFLICT (id) DO NOTHING`;
      if (st === 'prevista') criadas++;
    }
  }
  try { _resCache.clear(); } catch (_) {}
  return { ...res, ocorrencias_criadas: criadas, despesas_criadas: despesasCriadas, despesas_estendidas: estendidas };
}

function gerarDatasRecorrencia(d, meses) {
  const datas = [];
  const inicio = new Date(d.data_inicio);
  const fim = d.data_fim ? new Date(d.data_fim) : null;
  const limite = new Date();
  limite.setMonth(limite.getMonth() + meses);
  const fimEfetivo = fim && fim < limite ? fim : limite;

  if (d.recorrencia === 'unica') {
    if (inicio <= fimEfetivo) datas.push(inicio.toISOString().split('T')[0]);
    return datas;
  }

  const incrementoMeses = { mensal: 1, trimestral: 3, anual: 12 }[d.recorrencia] || 1;
  // v3.109: o cursor anda pelo dia 1 e o dia é limitado ao fim do mês — com vencimento 29-31 pulava fev/abr/jun e duplicava maio
  const cursor = new Date(inicio.getFullYear(), inicio.getMonth(), 1);
  while (cursor <= fimEfetivo) {
    const dia = d.dia_vencimento || inicio.getDate();
    const data = new Date(cursor.getFullYear(), cursor.getMonth(), Math.min(dia, new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate()));
    if (data >= inicio && data <= fimEfetivo) {
      datas.push(data.toISOString().split('T')[0]);
    }
    cursor.setMonth(cursor.getMonth() + incrementoMeses);
  }
  return datas;
}

// ═══════════════════════════════════════════════════════════════════════════
// 7. Saldos iniciais (snapshot)
// ═══════════════════════════════════════════════════════════════════════════

async function saldoInicialSave({ data_ref, valor, descricao } = {}) {
  if (!data_ref || valor == null) throw new Error('data_ref e valor obrigatórios');
  const sql = await getSql();
  await sql`INSERT INTO saldos_iniciais (data_ref, valor, descricao, atualizado_em)
    VALUES (${data_ref}, ${valor}, ${descricao || null}, NOW())
    ON CONFLICT (data_ref) DO UPDATE SET valor = EXCLUDED.valor,
      descricao = EXCLUDED.descricao, atualizado_em = NOW()`;
  return { data_ref, valor };
}

async function saldoInicialGet({ data_ref } = {}) {
  const sql = await getSql();
  if (data_ref) {
    const rows = await sql`SELECT * FROM saldos_iniciais WHERE data_ref <= ${data_ref}
      ORDER BY data_ref DESC LIMIT 1`;
    if (!rows[0]) return { saldo: 0, data_ref: null };
    return {
      saldo: parseFloat(rows[0].valor),
      data_ref: String(rows[0].data_ref).split('T')[0],
      descricao: rows[0].descricao,
    };
  }
  const rows = await sql`SELECT * FROM saldos_iniciais ORDER BY data_ref DESC LIMIT 50`;
  return { historico: rows.map(r => ({ ...r, valor: parseFloat(r.valor), data_ref: String(r.data_ref).split('T')[0] })) };
}

// ═══════════════════════════════════════════════════════════════════════════
// 8. Motor de fluxo de caixa futuro mês a mês
// ═══════════════════════════════════════════════════════════════════════════

async function fluxoFuturo({ meses = 12, overrides = {}, conta_id = null, regime = 'caixa' } = {}) {
  const COMP = regime === 'competencia'; // v3.412: visão por competência (receita no mês do fato gerador, emissão = recebimento − 35 dias)
  const sql = await getSql();
  const hoje = new Date(_hojeBR() + 'T12:00:00Z'); // v3.113: "hoje" de Brasília (antes UTC: às 21h do último dia já era o mês seguinte)
  const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;

  // 1. Lista de meses no horizonte
  const listaMeses = [];
  for (let i = 0; i < meses; i++) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() + i, 1);
    listaMeses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  // 2. Saldo inicial = saldo atual de caixa (QB ou saldo inicial mais recente)
  // v1.39: guarda a COMPOSIÇÃO do saldo — conta a conta — para a tela poder explicar
  // de onde vem o número (principalmente quando ele é negativo).
  let saldoAtual = 0;
  let origemSaldo = { fonte: 'nenhuma', contas: [], negativas: [], observacao: null };
  // v1.68 FIX: o Fluxo Futuro usava o CurrentBalance das contas — a MESMA fonte que
  // descobrimos (v1.57) estar contaminada por lançamentos de data futura. O Fluxo Detalhado
  // já foi corrigido para usar a linha "Saldo inicial" do razão; este ficou para trás.
  // Agora usa a mesma fonte oficial, e o CurrentBalance vira apenas reserva.
  const hojeStrFF = hoje.toISOString().split('T')[0];
  const ontemFF = new Date(hoje.getTime() - 86400000).toISOString().split('T')[0];
  let saldoOficial = null;
  try { saldoOficial = await qbSaldoContaNaData({ conta_id, data: ontemFF }); } catch (_) {}

  if (qbConfigurado()) {
    try {
      const { saldo_total, contas } = await qbSaldoContas();
      saldoAtual = saldo_total;
      origemSaldo = {
        fonte: 'quickbooks',
        contas: (contas || []).map(c => ({ nome: c.nome, tipo: c.tipo, saldo: round(c.saldo) })),
        negativas: (contas || []).filter(c => c.saldo < 0).map(c => ({ nome: c.nome, tipo: c.tipo, saldo: round(c.saldo) })),
        observacao: null,
      };
      if (origemSaldo.negativas.length) {
        origemSaldo.observacao = `${origemSaldo.negativas.length} conta(s) com saldo negativo no QuickBooks puxam o total para baixo. Conta corrente negativa = cheque especial usado; se for cartão de crédito classificado como "Bank", o saldo devedor entra como negativo.`;
      }
    } catch (e) { origemSaldo.observacao = 'Falha ao ler contas do QuickBooks: ' + e.message; }
  }
  // v1.68: o saldo do razão tem prioridade sobre o CurrentBalance
  if (saldoOficial != null) {
    const divergencia = round(saldoAtual - saldoOficial);
    origemSaldo.saldo_current_balance = round(saldoAtual);
    origemSaldo.saldo_razao = saldoOficial;
    origemSaldo.divergencia = divergencia;
    if (Math.abs(divergencia) > 1) {
      origemSaldo.observacao = (origemSaldo.observacao ? origemSaldo.observacao + ' ' : '')
        + `O saldo contábil do razão (${saldoOficial.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}) difere do CurrentBalance da API (${saldoAtual.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}) em ${Math.abs(divergencia).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} — normalmente por lançamentos com data futura. O fluxo usa o do razão.`;
    }
    saldoAtual = saldoOficial;
    origemSaldo.fonte = 'razao_quickbooks';
  }
  if (saldoAtual === 0 && saldoOficial == null) {
    try {
      const { saldo, data_ref } = await saldoInicialGet({ data_ref: hoje.toISOString().split('T')[0] });
      saldoAtual = saldo;
      origemSaldo = { fonte: 'saldo_inicial_manual', contas: [], negativas: [],
        observacao: `Saldo informado manualmente em Saldos Iniciais${data_ref ? ' (referência: ' + data_ref + ')' : ''} — o QuickBooks não retornou saldo bancário.` };
    } catch {}
  }

  // 3. Despesas programadas (ocorrências previstas no horizonte)
  let ocorrencias = [];
  try {
    const fimHorizonte = new Date(hoje.getFullYear(), hoje.getMonth() + meses, 0).toISOString().split('T')[0];
    // v1.37 FIX: as despesas começavam em HOJE, mas as entradas do mês corrente vinham do mês
    // inteiro — mistura que fazia o primeiro mês parecer muito melhor do que é. Agora ambos
    // partem do dia 1 do mês corrente; o que já foi pago tem status 'paga' e é excluído abaixo.
    const inicioMesCorrente = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`;
    const r = await despOcorrencias({ data_inicio: inicioMesCorrente, data_fim: fimHorizonte });
    // v1.21.1 FIX: incluir 'lancada' — despesa lançada no QuickBooks continua a PAGAR, então
    // precisa entrar na projeção de saídas. Antes só 'prevista' entrava e o fluxo futuro ficava
    // otimista demais (mostrava saldo maior do que a realidade).
    ocorrencias = r.ocorrencias.filter(o => o.status === 'prevista' || o.status === 'lancada');
  } catch {}

  // 4. A Receber QB (alimenta entradas dos próximos meses)
  // v1.37 FIX: três problemas corrigidos aqui —
  //  (a) faturas VENCIDAS caíam em meses fora do horizonte e sumiam do fluxo sem aviso;
  //  (b) fatura vencida no mês corrente era contada como se fosse entrar ainda este mês;
  //  (c) faturas com vencimento além dos 12 meses inflavam buckets inexistentes.
  // Agora: vencidas viram uma linha própria (o dinheiro está atrasado, não é projeção),
  // e o que passa do horizonte é somado no último mês, com aviso.
  let aReceberPorMes = {}, previstoMarcosPorMes = {}, mrrAgendaPorMes = {}, usouAgenda = false;
  // v3.211: receita prevista = AGENDA DE RECEITAS (marcos e avulsas na linha "Receita Prevista"; sustentações e
  // recorrentes cadastradas na linha "Receita Recorrente (MRR)"). Previsão atrasada (sem fatura) entra no mês corrente.
  try { const rp = await receitasPrevistas({ meses: Math.max(13, meses + 1) }); usouAgenda = true;
    for (const o of rp.ativas) { const mes = (COMP ? _diasMais(o.data, -35) : o.data).substring(0, 7); if (mes < mesAtual || !listaMeses.includes(mes)) continue;
      if (o.origem === 'sustentacao' || o.origem === 'qb_recorrente' || (o.origem === 'manual' && o.recorrencia && o.recorrencia !== 'unica')) mrrAgendaPorMes[mes] = round((mrrAgendaPorMes[mes] || 0) + o.valor);
      else previstoMarcosPorMes[mes] = round((previstoMarcosPorMes[mes] || 0) + o.valor); } }
  catch (e) { console.warn('[fluxoFuturo] agenda de receitas:', e.message); }
  let aReceberVencido = 0, aReceberForaHorizonte = 0;
  const ultimoMes = listaMeses[listaMeses.length - 1];
  if (qbConfigurado()) {
    try {
      const token = await qbToken();
      const data = await qbQuery(`select * from Invoice where Balance > '0' maxresults 1000`, token);
      const invoices = data?.QueryResponse?.Invoice || []; const _pv = await _invPrevMap();
      for (const inv of invoices) {
        const venc = COMP ? (inv.TxnDate || inv.DueDate) : (_pv[String(inv.Id)] || inv.DueDate || inv.TxnDate);   // v3.428
        const mes = (venc || '').substring(0, 7);
        const valor = parseFloat(inv.Balance || 0);
        if (!mes || !valor) continue;
        if (COMP && mes < mesAtual) continue; // competência: fatura emitida em mês anterior já é receita daquele mês
        if (mes < mesAtual) { aReceberVencido += valor; continue; }      // já venceu: atrasado, não é projeção
        if (mes > ultimoMes) { aReceberForaHorizonte += valor; continue; } // além do horizonte
        aReceberPorMes[mes] = (aReceberPorMes[mes] || 0) + valor;
      }
      // v2.95: receita prevista dos marcos (estimativas) — em linha própria, separada do que já é fatura
      const _nc = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
      if (!usouAgenda) try { for (const e of await _qbEstimativasPrevisao(token)) { const mes = (e.data || '').substring(0, 7); if (!mes || mes < mesAtual) continue;
        // v3.02: previsão de marco que já virou fatura em aberto (mesmo cliente, valor ±2%, até 45 dias) não conta de novo
        if (invoices.some(inv => Math.abs(parseFloat(inv.Balance || 0) - e.valor) <= Math.max(1, e.valor * 0.02) && Math.abs((new Date(inv.DueDate || inv.TxnDate) - new Date(e.data)) / 864e5) <= 45
          && (_nc(inv.CustomerRef?.name).startsWith(_nc(e.cliente)) || _nc(e.cliente).startsWith(_nc(inv.CustomerRef?.name).substring(0, 6))))) continue;
        /* v3.109: além do horizonte fica de fora (antes somava tudo no 12º mês) */ if (mes > ultimoMes) continue; previstoMarcosPorMes[mes] = (previstoMarcosPorMes[mes] || 0) + e.valor; } } catch (_) {}
    } catch {}
  }

  // 4b. v1.38: realizado do mês corrente (extrato de caixa do dia 1 até hoje)
  // Necessário porque a projeção do mês atual precisa somar o que JÁ aconteceu com o que falta.
  let realizadoMesCorrente = { entradas: 0, saidas: 0 };
  // v3.21: FONTE ÚNICA = a mesma do Fluxo Detalhado (extrato real + previsto). Antes o fluxo partia do
  // saldo de ONTEM (que já contém o que aconteceu no mês) e ainda somava o realizado do mês inteiro —
  // o mês corrente era contado duas vezes. Agora parte do saldo de abertura do mês (dia 1) e soma o
  // realizado; o "saldo atual" exibido é o saldo de hoje do extrato, idêntico ao da tela de extrato.
  let saldoPartida = null;
  try {
    const ini = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`;
    // v3.232: saldo de partida SEM simulações passadas (igual ao "Saldo hoje" do Dashboard/TV); as futuras entram na projeção
    const ext = await extratoConsolidado({ data_inicio: ini, data_fim: _hojeBR(), incluir_simulados: false, conta_id });
    realizadoMesCorrente = { entradas: ext.total_entradas || 0, saidas: ext.total_saidas || 0 };
    if (ext.saldo_inicial != null && ext.saldo_inicial_origem !== 'zero') {
      saldoPartida = round(ext.saldo_inicial);
      saldoAtual = round(ext.saldo_final);
      origemSaldo = { ...origemSaldo, fonte: 'extrato_consolidado', saldo_abertura_mes: saldoPartida, saldo_hoje: saldoAtual,
        observacao: 'Mesmo saldo da tela Fluxo Detalhado (extrato real + previsto): abertura do mês pelo razão do QuickBooks + lançamentos até hoje.' + (origemSaldo.observacao ? ' ' + origemSaldo.observacao : '') };
    }
  } catch (e) { console.warn('[fluxoFuturo] realizado do mês:', e.message); }
  if (saldoPartida == null) saldoPartida = round(saldoAtual - ((realizadoMesCorrente.entradas || 0) - (realizadoMesCorrente.saidas || 0)));
  // competência: a entrada "realizada" do mês corrente é o FATURADO (notas emitidas no mês), não o recebido
  if (COMP && qbConfigurado()) try { const tk = await qbToken(); const ini = mesAtual + '-01';
    const inv = (await qbQuery(`select TotalAmt, TxnDate from Invoice where TxnDate >= '${ini}' maxresults 1000`, tk))?.QueryResponse?.Invoice || [];
    realizadoMesCorrente.entradas = round(inv.filter(i => String(i.TxnDate) <= _hojeBR()).reduce((a, i) => a + (parseFloat(i.TotalAmt) || 0), 0)); } catch (e) { console.warn('[fluxoFuturo] faturado do mês:', e.message); }

  // 5. Simulados futuros
  let simulados = [];
  try {
    const fimHor = new Date(hoje.getFullYear(), hoje.getMonth() + meses, 0).toISOString().split('T')[0];
    const r = await simList({ data_inicio: new Date(hoje.getTime() + 86400000).toISOString().split('T')[0], data_fim: fimHor }); // v3.21: os de hoje já estão no realizado
    simulados = r.simulados;
  } catch {}

  // 6. Construir matriz
  const linhas = {
    'Saldo Inicial': {},
    '+ Recebido no mês (realizado)': {},
    '+ A Receber QB': {},
    '+ Receita Prevista (marcos)': {},
    '+ Receita Recorrente (MRR)': {},
    '+ Outras Entradas Simuladas': {},
    '= Total Entradas': {},
    '− Pago no mês (realizado)': {},
    '− Despesas Programadas': {},
    '− Outras Saídas Simuladas': {},
    '= Total Saídas': {},
    '± Já lançado no QuickBooks': {},
    '= Resultado do Mês': {},
    '= Saldo Final': {},
  };

  let saldoCorrente = saldoPartida;
  // v1.86: a projeção agora INCLUI os lançamentos bancários já registrados com data futura —
  // é o que o QuickBooks conta e a nossa projeção ignorava (a diferença de R$ 53.111,39).
  // Bill e Invoice em aberto continuam contando como previsão; o que entra aqui são os
  // movimentos que já estão lançados no banco (BillPayment, Purchase, Payment, Deposit).
  const jaLancadoPorMes = {};
  try {
    const hojeStrFF2 = _hojeBR();
    const ultimoMesFF = listaMeses[listaMeses.length - 1];
    if (ultimoMesFF) {
      const [aaF, mmF] = ultimoMesFF.split('-').map(Number);
      const fimHorizonte = `${aaF}-${String(mmF).padStart(2,'0')}-${String(new Date(aaF, mmF, 0).getDate()).padStart(2,'0')}`;
      const amanha = _diasMais(_hojeBR(), 1); // v3.224: Brasília (depois das 21h o UTC já era amanhã)
      const futuros = await qbLancamentos({ data_inicio: amanha, data_fim: fimHorizonte, limite: 1000, conta_id });
      // v3.91 FIX: 'fut' não existia aqui (copiado do Fluxo Detalhado) — o erro descartava os lançados no futuro e os recorrentes
      const fut = await qbFuturosDetalhado({ data_inicio: amanha, data_fim: fimHorizonte }).catch(() => ({ recebiveis: [], pagaveis: [] }));
      // v1.86: proteção contra DUPLA CONTAGEM. Um Bill em aberto já entra como "a pagar";
      // se o BillPayment dele também estiver lançado no futuro, contaríamos duas vezes.
      // Guardamos os valores já previstos para não somar de novo.
      const previstos = new Set();
      (fut.pagaveis || []).forEach(p => previstos.add(`${String(p.data).substring(0,10)}|${Math.abs(p.valor).toFixed(2)}`));
      // v3.224: a despesa da Agenda também é previsão — um lançamento futuro do QB com a mesma data (±3 dias) e valor é ela
      (ocorrencias || []).forEach(o => { for (let k = -3; k <= 3; k++) previstos.add(`${_diasMais(String(o.data_prevista).substring(0, 10), k)}|${Math.abs(parseFloat(o.valor) || 0).toFixed(2)}`); });
      (fut.recebiveis || []).forEach(p => previstos.add(`${String(p.data).substring(0,10)}|${Math.abs(p.valor).toFixed(2)}`));
      let ignorados = 0;
      (futuros.lancamentos || []).forEach(l => {
        if (l.tipo === 'referencia') return;                 // nota emitida não move caixa
        const chaveDup = `${String(l.data).substring(0,10)}|${Math.abs(l.valor).toFixed(2)}`;
        if (previstos.has(chaveDup)) { ignorados++; return; } // já contado como previsão
        const mes = String(l.data).substring(0, 7);
        const v = l.tipo === 'entrada' ? l.valor : -l.valor;
        jaLancadoPorMes[mes] = round((jaLancadoPorMes[mes] || 0) + v);
      });
      // v3.00: transações recorrentes do QuickBooks entram no "± Já lançado/agendado no QuickBooks"
      try { const rc = await qbRecorrentesProjecao({ ate: fimHorizonte });
        // v3.109: mesma regra do Fluxo Detalhado — recorrente com o mesmo valor (±1%) no mesmo mês de uma conta a pagar
        // ou despesa programada é a mesma despesa (antes contava duas vezes só nesta tela)
        const baseMes = [...(fut.pagaveis || []).map(p => ({ m: String(p.data).substring(0, 7), v: Math.abs(p.valor) })), ...(ocorrencias || []).map(o => ({ m: String(o.data_prevista).substring(0, 7), v: Math.abs(parseFloat(o.valor) || 0) }))];
        (rc.itens || []).forEach(l => { const ch = `${l.data}|${Math.abs(l.valor).toFixed(2)}`; if (previstos.has(ch)) { ignorados++; return; }
          if (l.tipo !== 'entrada' && baseMes.some(b => b.m === l.data.substring(0, 7) && Math.abs(b.v - l.valor) <= Math.max(1, l.valor * 0.01))) { ignorados++; return; }
          const mes = l.data.substring(0, 7); jaLancadoPorMes[mes] = round((jaLancadoPorMes[mes] || 0) + (l.tipo === 'entrada' ? l.valor : -l.valor)); }); }
      catch (e) { console.warn('[fluxoFuturo] recorrentes:', e.message); }
      if (ignorados) console.log(`[fluxoFuturo] ${ignorados} lançamento(s) ignorado(s) por já constarem como previsão`);
      console.log('[fluxoFuturo] lançados no futuro por mês:', JSON.stringify(jaLancadoPorMes));
    }
  } catch (e) { console.warn('[fluxoFuturo] lançamentos futuros:', e.message); }


  for (const mes of listaMeses) {
    // Override prioritário
    const ovM = overrides[mes] || {};

    // v1.38: no MÊS CORRENTE, entradas = já realizado no mês + o que ainda está a receber.
    // Antes só entrava o "a receber", ignorando tudo que já foi recebido no mês — o que fazia
    // o mês atual parecer muito pior do que é.
    const realizadoMes = (mes === mesAtual) ? (realizadoMesCorrente.entradas || 0) : 0;
    // v3.113: o realizado do mês corrente vai numa linha própria — antes entrava em "+ A Receber QB" (inclusive lançamentos
    // manuais, empréstimos e transferências) e a tela Projetado tratava isso como receita a receber
    const aReceberM = ovM['+ A Receber QB'] ?? (aReceberPorMes[mes] || 0);
    const mrrM = ovM['+ Receita Recorrente (MRR)'] ?? ((mrrAgendaPorMes[mes] || 0) + (overrides._mrr || 0));

    const entradasSim = simulados.filter(s => s.data.startsWith(mes) && s.tipo === 'entrada')
      .reduce((s, x) => s + x.valor, 0);
    const outrasEntradas = ovM['+ Outras Entradas Simuladas'] ?? entradasSim;

    // v1.38: no mês corrente, saídas = despesas já pagas no mês + programadas não pagas.
    // 'ocorrencias' já traz só as NÃO pagas (prevista/lancada) do dia 1 em diante.
    const despM = ocorrencias.filter(o => o.data_prevista.startsWith(mes))
      .reduce((s, x) => s + x.valor, 0);
    const pagoNoMes = (mes === mesAtual) ? (realizadoMesCorrente.saidas || 0) : 0;
    const despesasMes = ovM['− Despesas Programadas'] ?? despM;

    const saidasSim = simulados.filter(s => s.data.startsWith(mes) && s.tipo === 'saida')
      .reduce((s, x) => s + x.valor, 0);
    const outrasSaidas = ovM['− Outras Saídas Simuladas'] ?? saidasSim;

    const prevMarcos = ovM['+ Receita Prevista (marcos)'] ?? (previstoMarcosPorMes[mes] || 0);
    const totEnt = realizadoMes + aReceberM + prevMarcos + mrrM + outrasEntradas;
    const totSai = pagoNoMes + despesasMes + outrasSaidas;
    // v1.86: soma os lançamentos bancários JÁ REGISTRADOS com data neste mês.
    // É o que o QuickBooks conta no saldo contábil futuro e a projeção ignorava.
    const jaLancado = jaLancadoPorMes[mes] || 0;
    const resultado = totEnt - totSai + jaLancado;
    const saldoFinal = saldoCorrente + resultado;

    linhas['Saldo Inicial'][mes] = round(saldoCorrente);
    linhas['+ Recebido no mês (realizado)'][mes] = round(realizadoMes);
    linhas['+ A Receber QB'][mes] = round(aReceberM);
    linhas['+ Receita Prevista (marcos)'][mes] = round(prevMarcos);
    linhas['+ Receita Recorrente (MRR)'][mes] = round(mrrM);
    linhas['+ Outras Entradas Simuladas'][mes] = round(outrasEntradas);
    linhas['= Total Entradas'][mes] = round(totEnt);
    linhas['− Pago no mês (realizado)'][mes] = round(pagoNoMes);
    linhas['− Despesas Programadas'][mes] = round(despesasMes);
    linhas['− Outras Saídas Simuladas'][mes] = round(outrasSaidas);
    linhas['= Total Saídas'][mes] = round(totSai);
    linhas['± Já lançado no QuickBooks'][mes] = round(jaLancado);
    linhas['= Resultado do Mês'][mes] = round(resultado);
    linhas['= Saldo Final'][mes] = round(saldoFinal);

    saldoCorrente = saldoFinal;
  }

  // 7. Alertas
  const alertas = [];
  // v1.37: avisos sobre o que NÃO entrou na projeção (antes sumia silenciosamente)
  if (saldoAtual < 0) alertas.push({ tipo: 'critico',
    mensagem: `O saldo de PARTIDA já é negativo (${saldoAtual.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}) — toda a projeção parte daí.` +
      (origemSaldo.negativas?.length ? ` Contas negativas no QuickBooks: ${origemSaldo.negativas.map(c => c.nome + ' (' + c.saldo.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}) + ')').join(', ')}.` : '') });
  if (aReceberVencido > 0) alertas.push({ tipo: 'vencido',
    mensagem: `R$ ${aReceberVencido.toLocaleString('pt-BR',{minimumFractionDigits:2})} em faturas JÁ VENCIDAS não entram na projeção (o vencimento passou). Cobre esses recebíveis ou renegocie a data no QuickBooks.` });
  // v3.231: contas a pagar vencidas de meses anteriores também não entram na matriz — antes sumiam sem aviso (a projeção
  // ficava otimista e divergia do card "A pagar"). Já pagas no extrato não contam.
  try { const vp = await vencidosPainel(); const ant = (vp.pagar || []).filter(x => String(x.vencimento) < mesAtual + '-01'); const tot = round(ant.reduce((a, x) => a + (x.valor || 0), 0));
    if (tot > 0) alertas.push({ tipo: 'vencido', mensagem: `R$ ${tot.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} em ${ant.length} conta(s) a pagar VENCIDA(S) de meses anteriores não entram na projeção. Pague, renegocie ou, se já foram pagas, baixe no QuickBooks (Dashboard → Financeiro → Vencidos em aberto).` }); } catch (_) {}
  if (aReceberForaHorizonte > 0) alertas.push({ tipo: 'fora_horizonte',
    mensagem: `R$ ${aReceberForaHorizonte.toLocaleString('pt-BR',{minimumFractionDigits:2})} a receber com vencimento além dos ${meses} meses — fora deste horizonte.` });
  const saldosFinais = listaMeses.map(m => linhas['= Saldo Final'][m]);
  const menorSaldo = Math.min(...saldosFinais);
  const indiceMenor = saldosFinais.indexOf(menorSaldo);
  if (menorSaldo < 0) {
    alertas.push({
      tipo: 'critico',
      mensagem: `Saldo negativo previsto em ${listaMeses[indiceMenor]} (R$ ${menorSaldo.toLocaleString('pt-BR')})`,
    });
  } else if (menorSaldo < saldoAtual * 0.3) {
    alertas.push({
      tipo: 'atenção',
      mensagem: `Saldo cairá para ${(menorSaldo / saldoAtual * 100).toFixed(0)}% do atual em ${listaMeses[indiceMenor]}`,
    });
  }

  // v1.85: CONFERÊNCIA com o saldo contábil do QuickBooks na data final do horizonte.
  // Os dois números respondem perguntas diferentes:
  //  • o nosso fluxo parte do saldo de hoje e soma o que está EM ABERTO (Balance > 0)
  //  • o QuickBooks mostra o saldo contábil considerando TUDO que já está LANÇADO até a data,
  //    inclusive despesas futuras já registradas e baixadas
  // A diferença é justamente o que já está lançado mas não aparece como "em aberto".
  // v3.412: farol por mês. Caixa: vermelho = saldo final negativo; amarelo = mês queima caixa (resultado < 0) ou o saldo
  // final cobre menos de 1 mês de saídas; verde = resto. Competência: vermelho = prejuízo no mês; amarelo = margem < 10%.
  const saude = {};
  for (const m of listaMeses) { const sf = linhas['= Saldo Final'][m], res = linhas['= Resultado do Mês'][m], sai = linhas['= Total Saídas'][m] || 0, ent = linhas['= Total Entradas'][m] || 0;
    if (COMP) { const mg = ent > 0 ? res / ent * 100 : (res < 0 ? -100 : 0);
      saude[m] = res < 0 ? { cor: 'vermelho', motivo: 'Prejuízo no mês por competência (' + res.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ')' }
        : mg < 10 ? { cor: 'amarelo', motivo: 'Margem do mês de ' + mg.toFixed(1) + '% (abaixo de 10%)' } : { cor: 'verde', motivo: 'Margem do mês de ' + mg.toFixed(1) + '%' }; }
    else saude[m] = sf < 0 ? { cor: 'vermelho', motivo: 'Saldo final negativo (' + sf.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ')' }
      : res < 0 || (sai > 0 && sf < sai) ? { cor: 'amarelo', motivo: res < 0 ? 'Mês queima caixa (resultado ' + res.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ')' : 'Saldo final cobre menos de 1 mês de saídas' }
      : { cor: 'verde', motivo: 'Saldo positivo e resultado ≥ 0' }; }

  let conferenciaFinal = null;
  try {
    const ultimoMes = listaMeses[listaMeses.length - 1];           // AAAA-MM
    if (ultimoMes) {
      const [aa, mm] = ultimoMes.split('-').map(Number);
      const ultimoDia = new Date(aa, mm, 0).getDate();             // último dia real do mês
      const dataFim = `${aa}-${String(mm).padStart(2,'0')}-${String(ultimoDia).padStart(2,'0')}`;
      const saldoContabilFim = await qbSaldoContaNaData({ conta_id, data: dataFim });
      const projetadoFim = linhas?.['= Saldo Final']?.[ultimoMes] ?? null;
      if (saldoContabilFim != null) {
        conferenciaFinal = {
          data: dataFim,
          saldo_contabil_quickbooks: saldoContabilFim,
          saldo_projetado_sistema: projetadoFim,
          diferenca: projetadoFim != null ? round(projetadoFim - saldoContabilFim) : null,
          explicacao: 'O QuickBooks mostra o saldo contábil na data, somando tudo que já está LANÇADO — inclusive despesas com data futura já registradas. Esta projeção parte do saldo de hoje e soma apenas o que está EM ABERTO. A diferença é o que já foi lançado à frente mas não consta como pendência.',
        };
      }
    }
  } catch (e) { console.warn('[fluxoFuturo] conferência final:', e.message); }

  return {
    meses: listaMeses,
    linhas, regime: COMP ? 'competencia' : 'caixa', saude,
    conferencia_final: COMP ? null : conferenciaFinal,
    saldo_inicial_atual: round(saldoAtual),
    menor_saldo_projetado: round(menorSaldo),
    mes_menor_saldo: listaMeses[indiceMenor],
    alertas,
    fontes: {
      saldo_quickbooks: qbConfigurado(),
      ocorrencias_count: ocorrencias.length,
      simulados_count: simulados.length,
      // v1.37: transparência sobre o que ficou de fora da projeção
      a_receber_vencido: round(aReceberVencido),
      a_receber_fora_horizonte: round(aReceberForaHorizonte),
      a_receber_no_horizonte: round(Object.values(aReceberPorMes).reduce((s, v) => s + v, 0)),
      realizado_mes_corrente: { entradas: round(realizadoMesCorrente.entradas), saidas: round(realizadoMesCorrente.saidas) },
      origem_saldo_inicial: origemSaldo, // v1.39: de onde vem o saldo de partida
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 9. KPIs determinísticos de saúde
// ═══════════════════════════════════════════════════════════════════════════

// v3.232: UMA regra de semáforo para runway e para margem, usada em todas as telas (antes eram três de cada)
//  runway: ≥ 12 meses (ou sem queima e caixa cobrindo ≥ 1 mês de gastos) verde · 6–12 amarelo · < 6 vermelho
//  margem: ≥ meta verde · até 5 p.p. abaixo amarelo · pior vermelho (sem meta: ≥ 15% verde · ≥ 0% amarelo)
// v3.412: ANÁLISE DE IA DO FLUXO FUTURO — lê a matriz (caixa e competência), o farol de cada mês, as maiores despesas
// previstas, a concentração de receita por cliente e o custo do time, e devolve, objetivamente, os meses com problema e as
// soluções (ajuste de prazo, corte de custo, pessoas, aumento de receita e de lucro) com valor e prazo. Fica gravada.
const _K_FX_AN = 'fin:fluxo_analise';
async function fluxoAnalise({ conta_id = null, overrides = {}, regime = 'caixa', so_ler = false } = {}) {
  if (so_ler) return { analise: await _kvFin(_K_FX_AN).catch(() => null) };
  const [cx, cp, desp, rec, time] = await Promise.allSettled([
    fluxoFuturo({ meses: 12, overrides, conta_id, regime: 'caixa' }), fluxoFuturo({ meses: 12, overrides, conta_id, regime: 'competencia' }),
    (async () => { const h = _hojeBR(); const r = await despOcorrencias({ data_inicio: h.substring(0, 7) + '-01', data_fim: _diasMais(h, 365) }); const ag = {};
      for (const o of (r.ocorrencias || []).filter(o => o.status === 'prevista' || o.status === 'lancada')) { const k = (o.fornecedor || String(o.descricao || '').split(' · ')[0] || 'sem nome') + ' | ' + (o.categoria || 'sem categoria'); const a = ag[k] = ag[k] || { item: k, total_12m: 0, n: 0 }; a.total_12m += Number(o.valor) || 0; a.n++; }
      return Object.values(ag).map(a => ({ ...a, total_12m: round(a.total_12m), media_mes: round(a.total_12m / 12) })).sort((a, b) => b.total_12m - a.total_12m).slice(0, 25); })(),
    (async () => { const r = await receitasPrevistas({ meses: 13 }); const ag = {}; for (const o of r.ativas || []) { const k = o.cliente || o.projeto || 'sem cliente'; ag[k] = round((ag[k] || 0) + o.valor); }
      const tot = Object.values(ag).reduce((a, b) => a + b, 0) || 1; return { total_12m: round(tot), por_cliente: Object.entries(ag).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([c, v]) => ({ cliente: c, valor: v, pct: Math.round(v / tot * 100) })), avisos: r.avisos }; })(),
    (async () => { const sql = await getSql(); return await sql`SELECT cargo, COUNT(*)::int AS pessoas, ROUND(AVG(NULLIF(custo_hora,0))::numeric,2)::float AS custo_hora_medio FROM funcionarios WHERE ativo = true GROUP BY cargo ORDER BY 2 DESC LIMIT 20`; })()]);
  const v = r => r.status === 'fulfilled' ? r.value : { erro: String(r.reason?.message || r.reason).substring(0, 140) };
  const C = v(cx), P = v(cp); if (C.erro) throw new Error('Fluxo de caixa: ' + C.erro);
  const tab = F => F && F.meses ? F.meses.map(m => ({ mes: m, farol: F.saude?.[m]?.cor, motivo: F.saude?.[m]?.motivo, entradas: F.linhas['= Total Entradas'][m], saidas: F.linhas['= Total Saídas'][m], resultado: F.linhas['= Resultado do Mês'][m], saldo_final: F.linhas['= Saldo Final'][m] })) : F;
  const ctx = { hoje: _hojeBR(), regime_em_tela: regime, caixa: { saldo_hoje: C.saldo_inicial_atual, menor_saldo: C.menor_saldo_projetado, mes_menor_saldo: C.mes_menor_saldo, meses: tab(C), alertas: (C.alertas || []).map(a => a.mensagem), a_receber_vencido: C.fontes?.a_receber_vencido },
    competencia: P.erro ? P : { meses: tab(P) }, maiores_despesas_12m: v(desp), receitas_12m: v(rec), time_por_cargo: v(time),
    premissas: 'Atlantyx: empresa B2B de dados e IA (alocação de pessoas, projetos e produtos). Regime de caixa é o padrão dos relatórios. Recebimento: 35 dias após emissão da NF/termo. Imposto sobre receita 2026 ≈ 16,33% (Lucro Presumido); 2027 ≈ 25% (reforma). Meta de margem líquida 35%. Há passivo trabalhista em discussão (valor incerto).' };
  const sys = `Você é o CFO de IA da Atlantyx analisando o FLUXO FUTURO DE 12 MESES (caixa e competência). Seja OBJETIVO: aponte os meses com problema (farol vermelho/amarelo) e, para cada um, a causa com números e as soluções com valor (R$) e prazo. Use SÓ os números do contexto; quando faltar dado, diga qual. Português do Brasil.
Soluções possíveis (escolha as que os números justificam, em ordem de impacto e facilidade): antecipar/cobrar recebíveis vencidos, renegociar prazo de fornecedor, cortar ou adiar despesa específica (cite o item da lista de maiores despesas), reduzir custo de pessoas (realocar ociosos em projetos faturáveis, rever contratos PJ, e — só se os números mostrarem que é inevitável — desligamentos, dizendo o cargo, quantos, a economia mensal e o custo de rescisão a considerar; nunca cite nomes de pessoas), aumentar receita (antecipar marco, POC → projeto, reajuste de contrato, sustentação nova) e aumentar lucro (preço, mix, horas não faturadas). Diferencie problema de CAIXA (descasamento de prazo) de problema ECONÔMICO (prejuízo por competência).
Responda SOMENTE JSON: {"resumo":"3-5 frases","saude_geral":"verde|amarelo|vermelho","meses_problema":[{"mes":"AAAA-MM","farol":"vermelho|amarelo","tipo":"caixa|economico|ambos","problema":"...","causa":"com números","solucoes":[{"tipo":"recebimento|prazo|custo|pessoas|receita|lucro|financiamento","acao":"verbo + o quê","impacto_rs":0,"prazo":"AAAA-MM-DD ou 'até <mês>'","dono":"Fundador|CFO|CTO|GP|Comercial"}]}],"reducao_custos":[{"acao":"...","economia_mes_rs":0}],"pessoas":[{"acao":"...","economia_mes_rs":0,"cuidado":"..."}],"aumento_receita":[{"acao":"...","receita_rs":0,"quando":"..."}],"aumento_lucro":[{"acao":"...","impacto_rs":0}],"riscos":["..."],"proximos_passos":["..."],"dados_que_faltaram":["..."]}`;
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 95000);
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: FIN_MODEL, max_tokens: 6000, system: sys, messages: [{ role: 'user', content: JSON.stringify(ctx).substring(0, 60000) }] }) }).finally(() => clearTimeout(tm));
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error('IA [' + r.status + ']: ' + (d.error?.message || 'erro'));
  const t = (d.content || []).map(c => c.text || '').join(''); const a = t.indexOf('{'), b = t.lastIndexOf('}'); let j = null; try { j = JSON.parse(t.substring(a, b + 1)); } catch (_) {}
  if (!j) throw new Error('A IA não devolveu a análise no formato esperado — tente de novo');
  const out = { em: new Date().toISOString(), regime, ...j, farois: { caixa: C.saude, competencia: P.saude || null } };
  await _kvFinSet(_K_FX_AN, out).catch(() => {}); return { analise: out };
}

function _runwaySem(rw, cobertura) { if (rw == null || !isFinite(rw)) return 'cinza'; if (rw >= 999) return cobertura != null && cobertura < 1 ? 'amarelo' : 'verde'; return rw >= 12 ? 'verde' : rw >= 6 ? 'amarelo' : 'vermelho'; }
function _margemSem(mg, meta) { if (mg == null || !isFinite(mg)) return 'cinza'; if (meta != null && isFinite(meta)) return mg >= meta ? 'verde' : mg >= meta - 5 ? 'amarelo' : 'vermelho'; return mg >= 15 ? 'verde' : mg >= 0 ? 'amarelo' : 'vermelho'; }
async function kpisSaude({ overrides = {}, conta_id = null, metodo = null } = {}) {
  try { await _despGarantirHorizonte(await getSql()); } catch (_) {} // v3.270: despesas recorrentes até 24 meses à frente
  const kpis = {
    saldo_caixa: 0,
    roi_pct: null,
    patrimonio_liquido: null,
    receita_mes: 0,
    receita_ano: 0,
    despesa_mes: 0,
    despesa_ano: 0,
    margem_liquida_pct: null,
    ebitda_mes: null,
    ebitda_margem_pct: null,
    burn_rate_mensal: null,
    runway_meses: null,
    runway_dias: null,
    liquidez_corrente: null,
    contas_receber: 0,
    contas_pagar: 0,
    working_capital: null,
    cobertura_despesas_fixas: null,
    semaforo: 'cinza',
    semaforo_motivos: [],
    fonte: qbConfigurado() ? 'QuickBooks + Neon' : 'Neon (QB não configurado)',
    timestamp: new Date().toISOString(),
  };

  let _pmP = null; // pendentes do mês (iniciado em paralelo no bloco do QuickBooks)
  if (qbConfigurado()) {
    try {
      const token = await qbToken();
      // v3.112: datas no horário de Brasília; DRE em competência pelo "group" das seções (dreResumo) — mesma base do
      // Dashboard Financeiro e do Dashboard LIVE. Burn rate e runway pela MÉDIA dos 3 últimos meses fechados
      // (o mês corrente é parcial e distorce: no dia 8 a receita ainda não foi faturada).
      const hojeStr = _hojeBR();
      const inicioMes = hojeStr.substring(0, 8) + '01', inicioAno = hojeStr.substring(0, 4) + '-01-01';
      const m3 = new Date(Date.UTC(parseInt(hojeStr.substring(0, 4)), parseInt(hojeStr.substring(5, 7)) - 4, 1)).toISOString().substring(0, 10);
      const fimMesAnt = _diasMais(inicioMes, -1);
      // correção noturna 14/10: base de caixa e pendentes do mês rodam junto com os relatórios (antes eram sequenciais
      // e a soma passava dos 8s do semáforo de Gestão de Riscos) — o token já está em cache, sem corrida de refresh
      const _bP = baseCaixaHoje({ conta_id }).catch(() => null);
      _pmP = pagamentosDoDiaEPendentes().catch(() => null);

      const [contas, dreM, dreA, ar, ap, bs, dre3] = await Promise.allSettled([
        qbQuery(`select * from Account where AccountType = 'Bank'`, token),
        qbPL(inicioMes, hojeStr, token, '', _met(metodo)),
        qbPL(inicioAno, hojeStr, token, '', _met(metodo)),
        qbFetch(`/reports/AgedReceivables?date_macro=Today`, token),
        qbFetch(`/reports/AgedPayables?date_macro=Today`, token),
        qbFetch(`/reports/BalanceSheet?start_date=${hojeStr}&end_date=${hojeStr}`, token), // patrimônio líquido (ROE)
        qbPL(m3, fimMesAnt, token, '', _met(metodo)),
      ]);

      if (contas.status === 'fulfilled') {
        kpis.saldo_caixa = (contas.value?.QueryResponse?.Account || [])
          .filter(a => a.Active !== false)
          .reduce((s, a) => s + parseFloat(a.CurrentBalance || 0), 0);
      }
      // v3.21: base única (mesma do Fluxo Detalhado) — substitui CurrentBalance e aging
      const _b = await _bP;

      if (dreM.status === 'fulfilled') {
        const r = dreResumo(dreM.value);
        kpis.receita_mes = r.faturamento; kpis.despesa_mes = r.gastos_totais; kpis.lucro_mes = r.lucro_liquido;
        kpis.margem_liquida_pct = r.margem_liquida_pct; kpis.margem_bruta_pct = r.margem_bruta_pct;
        kpis.ebitda_mes = r.ebitda; kpis.ebitda_margem_pct = r.margem_ebitda_pct;
        kpis.ajustes_ebitda = r.ajustes_ebitda;
      }

      if (dreA.status === 'fulfilled') {
        const r = dreResumo(dreA.value);
        kpis.receita_ano = r.faturamento; kpis.despesa_ano = r.gastos_totais; kpis.lucro_ano = r.lucro_liquido;
        kpis.margem_liquida_ano_pct = r.margem_liquida_pct; kpis.ebitda_ano = r.ebitda; kpis.ebitda_margem_ano_pct = r.margem_ebitda_pct;
      }
      if (dre3.status === 'fulfilled') {
        const r = dreResumo(dre3.value);
        kpis.media_receita_3m = round(r.faturamento / 3); kpis.media_gastos_3m = round(r.gastos_totais / 3);
        kpis.periodo_media_3m = { de: m3, ate: fimMesAnt };
      }

      if (ar.status === 'fulfilled') {
        kpis.contas_receber = _agingGrandTotal(ar.value) || 0; // v3.310: TOTAL geral (antes pegava o 1º subtotal — de um cliente com subclientes)
      }

      if (ap.status === 'fulfilled') {
        kpis.contas_pagar = _agingGrandTotal(ap.value) || 0; // v3.310
      }
      if (_b) {
        if (_b.saldo_hoje != null) kpis.saldo_caixa = _b.saldo_hoje;
        if (_b.a_receber != null) kpis.contas_receber = _b.a_receber; if (_b.a_pagar != null) kpis.contas_pagar = _b.a_pagar; // v3.113: falha não vira zero
        kpis.contas_receber_vencido = _b.a_receber_vencido; kpis.contas_pagar_vencido = _b.a_pagar_vencido;
        kpis.contas_receber_mes = _b.a_receber_mes; kpis.contas_receber_mes_qtd = _b.a_receber_mes_qtd; kpis.receita_prevista_mes = _b.receita_prevista_mes; kpis.receita_prevista_mes_qtd = _b.receita_prevista_mes_qtd; kpis.receita_prevista_atrasada = _b.receita_prevista_atrasada; // v3.352
        kpis.contas_pagar_mes = _b.a_pagar_mes; kpis.contas_pagar_mes_qtd = _b.a_pagar_mes_qtd; kpis.mes_fim = _b.mes_fim; // v3.350: a pagar no mês (programado)
        kpis.contas_receber_30d = _b.a_receber_30d; kpis.contas_pagar_30d = _b.a_pagar_30d; // v3.120: o que vence nos próximos 30 dias
        kpis.receita_prevista_30d = _b.receita_prevista_30d ?? 0; // v3.292: marcos/termos/sustentações a receber em 30 dias
        kpis.fonte_caixa = _b.fonte;
      }

      // ROE acumulado no ano = lucro líquido do ano ÷ patrimônio líquido (antes: lucro de um mês PARCIAL ÷ PL)
      if (bs.status === 'fulfilled') {
        const rows = bs.value?.Rows?.Row || [];
        const eq = (function achar(rs) { for (const r of rs) { if (r.group === 'Equity' && r.Summary?.ColData) return parseFloat(r.Summary.ColData[r.Summary.ColData.length - 1]?.value); const f = achar(r.Rows?.Row || []); if (f != null) return f; } return null; })(rows);
        const l = extrairLinhasRelatorio(bs.value);
        kpis.patrimonio_liquido = (isFinite(eq) && eq != null ? eq : somaPorPadrao(l, /total equity|patrim[oô]nio l[ií]quido|total patrim[oô]nio/i)) || null;
        if (kpis.patrimonio_liquido && kpis.patrimonio_liquido > 0 && kpis.lucro_ano != null) {
          kpis.roi_pct = round((kpis.lucro_ano / kpis.patrimonio_liquido) * 100);
        }
      }
    } catch (e) {
      console.log('[KPIs QB] erro:', e.message);
      kpis.erro = e.message;
    }
  }

  // Override (caso usuário queira simular)
  Object.assign(kpis, overrides);

  // Burn rate = gasto médio mensal dos 3 últimos meses fechados (sem isso, o mês corrente);
  // runway = caixa ÷ queima LÍQUIDA (gastos − faturamento). Sem queima líquida, o caixa não se esgota (∞).
  const temMedia = kpis.media_gastos_3m != null;
  kpis.burn_rate_mensal = temMedia ? kpis.media_gastos_3m : kpis.despesa_mes;
  const burnLiquido = temMedia ? Math.max(0, kpis.media_gastos_3m - kpis.media_receita_3m) : Math.max(0, kpis.despesa_mes - kpis.receita_mes);
  kpis.burn_liquido_mensal = round(burnLiquido);
  kpis.burn_base = temMedia ? 'média dos 3 últimos meses fechados' : 'mês corrente (parcial)';
  if (kpis.saldo_caixa < 0 || (kpis.saldo_caixa === 0 && burnLiquido > 0)) {
    kpis.runway_meses = 0; kpis.runway_dias = 0;
  } else if (kpis.saldo_caixa > 0 && (kpis.burn_rate_mensal > 0 || burnLiquido > 0)) {
    if (burnLiquido > 0) {
      kpis.runway_meses = round(kpis.saldo_caixa / burnLiquido, 1);
      kpis.runway_dias = Math.round(kpis.runway_meses * 30);
    } else {
      kpis.runway_meses = 999;
      kpis.runway_dias = 999 * 30;
    }
  }

  // v3.120: o "∞" sozinho escondia o risco — com faturamento ≥ gastos na média, a queima líquida é zero, mas o caixa pode
  // cobrir menos de um mês de gastos. Cobertura = caixa ÷ gasto médio mensal (quantos meses de gastos o caixa paga se nada
  // entrar) e caixa em 30 dias = caixa + a receber (vencido + 30 dias) − a pagar (vencido + 30 dias).
  kpis.cobertura_caixa_meses = kpis.saldo_caixa != null && kpis.burn_rate_mensal > 0 ? round(kpis.saldo_caixa / kpis.burn_rate_mensal, 1) : null;
  if (kpis.saldo_caixa != null && kpis.contas_pagar_30d != null && kpis.contas_receber_30d != null)
    kpis.caixa_30d = round(kpis.saldo_caixa + (kpis.contas_receber_vencido || 0) + kpis.contas_receber_30d - (kpis.contas_pagar_vencido || 0) - kpis.contas_pagar_30d);
  kpis.caixa_filtrado_por_conta = !!conta_id;

  // Liquidez corrente (simplificada) — v3.292: o "a pagar" inclui as despesas programadas dos próximos 30 dias (folha,
  // aluguel…), então o "a receber" passa a incluir também o que está programado para entrar em 30 dias (marcos, termos e
  // sustentações). Antes só as faturas já emitidas: o lado do ativo ficava sem o mês seguinte e a liquidez saía < 1 por construção.
  // v3.301: liquidez no MESMO horizonte dos dois lados — 30 dias (vencidos + o que vence em 30 dias). Antes o "a pagar" somava
  // TODAS as contas em aberto no QuickBooks (inclusive parcelas que vencem em meses/anos, ex.: parcelamentos) contra só as
  // faturas do lado do receber: dava 0,87 enquanto o cartão de caixa ao lado mostrava receber 425k × pagar 252k em 30 dias.
  const _tem30 = kpis.contas_receber_30d != null && kpis.contas_pagar_30d != null;
  const _ar30 = _tem30 ? (kpis.contas_receber_vencido || 0) + kpis.contas_receber_30d + (kpis.receita_prevista_30d || 0) : (kpis.contas_receber || 0) + (kpis.receita_prevista_30d || 0);
  const _ap30 = _tem30 ? (kpis.contas_pagar_vencido || 0) + kpis.contas_pagar_30d : kpis.contas_pagar;
  if (_ap30 > 0) {
    kpis.liquidez_corrente = round((kpis.saldo_caixa + _ar30) / _ap30, 2);
  }

  // Working capital (mesmo horizonte de 30 dias)
  kpis.working_capital = round(kpis.saldo_caixa + _ar30 - (_ap30 || 0));
  kpis.liquidez_composicao = { horizonte: _tem30 ? '30 dias (vencidos + a vencer em 30 dias)' : 'total em aberto', caixa: kpis.saldo_caixa, a_receber: round(_ar30), receita_programada_30d: kpis.receita_prevista_30d || 0, a_pagar: round(_ap30 || 0), a_pagar_total_em_aberto: kpis.contas_pagar };

  // Cobertura de despesas fixas — usa ocorrências previstas no mês atual
  try {
    const sql = await getSql();
    const inicio = _hojeBR().substring(0, 8) + '01', fim = _fimDoMes(inicio); // v3.112: mês de Brasília
    // v1.20.7 FIX: contar 'prevista' E 'lancada' (só excluir as já pagas) — antes só somava
    // 'prevista', então despesas já lançadas no QuickBooks (status vira 'lancada') sumiam
    // deste cálculo mesmo continuando por pagar, subestimando a cobertura de despesas fixas.
    // v3.163: pendentes do mês pela regra única (Bills do QuickBooks + o que só está na Agenda, sem contar duas vezes)
    let despFixas = 0;
    try { const pm = await (_pmP || pagamentosDoDiaEPendentes()); despFixas = !pm || pm.qb_erro ? NaN : pm.total_mes_pendente; } catch (_) { despFixas = NaN; }
    if (!Number.isFinite(despFixas)) {
      const r = await sql`SELECT COALESCE(SUM(valor), 0) AS total FROM despesas_ocorrencias
        WHERE status NOT IN ('paga', 'cancelada') AND data_prevista >= ${inicio} AND data_prevista <= ${fim}`;
      despFixas = parseFloat(r[0]?.total || 0);
    }
    if (despFixas > 0) {
      kpis.cobertura_despesas_fixas = round(kpis.saldo_caixa / despFixas, 1);
    }
  } catch {}

  // Semáforo de saúde
  const motivos = [];
  let score = 0;
  kpis.runway_semaforo = _runwaySem(kpis.runway_meses, kpis.cobertura_caixa_meses);
  if (kpis.runway_meses !== null) {
    if (kpis.runway_meses === 999 && kpis.cobertura_caixa_meses != null && kpis.cobertura_caixa_meses < 1) { score += 1; motivos.push(`Sem queima líquida, mas o caixa cobre só ${String(kpis.cobertura_caixa_meses).replace('.', ',')} mês de gastos ⚠`); }
    else if (kpis.runway_meses >= 12) { score += 2; motivos.push(kpis.runway_meses === 999 ? 'Sem queima de caixa (faturamento cobre os gastos) ✓' : 'Runway > 12 meses ✓'); }
    else if (kpis.runway_meses >= 6) { score += 1; motivos.push(`Runway de ${kpis.runway_meses} meses (ok)`); }
    else motivos.push(`Runway curto: ${kpis.runway_meses} meses ⚠`);
  }
  { const mg = kpis.margem_liquida_ano_pct ?? kpis.margem_liquida_pct; // v3.112: margem acumulada no ano (mês corrente é parcial)
    let metaMg = null; try { metaMg = (await _metasComPadrao([parseInt(_hojeBR())])).por_ano?.[_hojeBR().slice(0, 4)]?.margem_pct ?? null; } catch (_) {}
    kpis.margem_semaforo = _margemSem(mg, metaMg); kpis.margem_meta_pct = metaMg;
    if (mg != null) {
      if (kpis.margem_semaforo === 'verde') { score += 2; motivos.push(`Margem no ano ${mg}% ✓`); }
      else if (kpis.margem_semaforo === 'amarelo') { score += 1; motivos.push(`Margem no ano ${mg}%${metaMg != null ? ' (meta ' + metaMg + '%)' : ''}`); }
      else motivos.push(`Margem no ano ${mg}%${metaMg != null ? ' — abaixo da meta de ' + metaMg + '%' : ''} ⚠`);
    } }
  if (kpis.liquidez_corrente === null && !(_ap30 > 0) && (kpis.saldo_caixa + _ar30) > 0) {
    score += 2; motivos.push('Sem contas a pagar em aberto ✓'); // v3.112: antes ficava sem nota e o semáforo nunca chegava ao verde
  } else if (kpis.liquidez_corrente !== null) {
    if (kpis.liquidez_corrente >= 1.5) { score += 2; motivos.push(`Liquidez ${kpis.liquidez_corrente} ✓`); }
    else if (kpis.liquidez_corrente >= 1) { score += 1; motivos.push(`Liquidez ${kpis.liquidez_corrente}`); }
    else motivos.push(`Liquidez baixa ${kpis.liquidez_corrente} ⚠`);
  }

  if (score >= 5) kpis.semaforo = 'verde';
  else if (score >= 3) kpis.semaforo = 'amarelo';
  else if (score > 0 || motivos.length) kpis.semaforo = 'vermelho'; // v3.109: tudo ruim (score 0) era cinza = "sem dados"
  kpis.semaforo_motivos = motivos;

  return { kpis };
}

function somaPorPadrao(linhas, padrao) {
  // Procura primeiro o total que casa o padrão; se não, soma das linhas
  const total = linhas.find(l => l.tipo === 'total' && padrao.test(l.label));
  if (total) return total.valor;
  return linhas.filter(l => l.tipo === 'linha' && padrao.test(l.label))
    .reduce((s, l) => s + l.valor, 0);
}

// dem_muyzjr88clbc: totais da DRE (ProfitAndLoss) pelo NÍVEL DE TOPO. O extrairLinhasRelatorio grava os totais das
// subcontas ANTES do total da seção (ex.: "Total Receita de Serviços" vem antes de "Total Income"), então um find() pelo
// primeiro total que casa /receita|income/ podia devolver só uma subconta — receita/despesa/margem inconsistentes.
const RX_DRE_RECEITA = /receita|income|revenue|faturamento/i, RX_DRE_RECEITA_NAO = /\bnet\b|l[ií]quid|other|outr[ao]s?\b|lucro|gross/i;
const RX_DRE_DESPESA = /despesa|expense|cost of goods|custo/i, RX_DRE_DESPESA_NAO = /\bnet\b|l[ií]quid/i;
const RX_DRE_LUCRO = /^(net income|net earnings|net profit)$|lucro l[ií]quido|preju[ií]zo l[ií]quido|resultado l[ií]quido|renda l[ií]quida/i;
function dreReceita(linhas) {
  const ok = l => l.tipo === 'total' && RX_DRE_RECEITA.test(l.label || '') && !RX_DRE_RECEITA_NAO.test(l.label || '');
  const t = linhas.find(l => ok(l) && l.nivel === 0) || linhas.find(ok);
  return t ? t.valor : somaPorPadrao(linhas, RX_DRE_RECEITA);
}
function dreDespesa(linhas) {
  const tops = linhas.filter(l => l.tipo === 'total' && l.nivel === 0 && RX_DRE_DESPESA.test(l.label || '') && !RX_DRE_DESPESA_NAO.test(l.label || ''));
  return tops.length ? tops.reduce((s, l) => s + (l.valor || 0), 0) : somaPorPadrao(linhas, /despesa|expense|total expense/i);
}
function dreLucro(linhas) {
  const t = linhas.find(l => l.tipo === 'total' && l.nivel === 0 && RX_DRE_LUCRO.test(String(l.label || '').trim()));
  return t ? t.valor : null;
}



// ═══ v3.308: PAGAMENTOS DE CONTA SOLTOS — "Pagamento de conta" (BillPayment) sem a conta a pagar (Bill) ligada ═══
// No regime de caixa o QuickBooks não sabe a categoria desses pagamentos e joga o valor em "Despesas de pagamento de contas
// não aplicadas"; a conta a pagar fica em aberto como se não tivesse sido paga. Aqui: lista cada pagamento com a parte solta e
// a conta a pagar provável (mesmo fornecedor, saldo igual ou maior, data até 60 dias). Ligar só acontece no clique do usuário
// e o servidor reconfere tudo no QuickBooks antes de gravar.
const _bpSolto = bp => round(parseFloat(bp.TotalAmt || 0) - (bp.Line || []).filter(l => (l.LinkedTxn || []).some(t => t.TxnType === 'Bill')).reduce((a, l) => a + (parseFloat(l.Amount) || 0), 0));
async function pagamentosSoltos({ dias = 120 } = {}) {
  if (!qbConfigurado()) return { soltos: [], erro: 'QuickBooks não conectado' };
  const token = await qbToken(), hoje = _hojeBR(), ini = _diasMais(hoje, -Math.min(400, Math.max(15, Number(dias) || 120)));
  const [bps, bills] = await Promise.all([qbQuery(`select * from BillPayment where TxnDate >= '${ini}' maxresults 1000`, token), qbQuery(`select * from Bill where Balance > '0' maxresults 1000`, token)]);
  const B = (bills?.QueryResponse?.Bill || []).map(b => ({ id: b.Id, fornecedor_id: b.VendorRef?.value, fornecedor: b.VendorRef?.name || '', doc: b.DocNumber || '', data: b.TxnDate, vencimento: b.DueDate || null, saldo: round(parseFloat(b.Balance || 0)), total: round(parseFloat(b.TotalAmt || 0)),
    categorias: [...new Set((b.Line || []).map(l => l.AccountBasedExpenseLineDetail?.AccountRef?.name || l.ItemBasedExpenseLineDetail?.ItemRef?.name).filter(Boolean))].slice(0, 3) }));
  const usados = new Set(), dist = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
  const soltos = (bps?.QueryResponse?.BillPayment || []).map(bp => ({ bp, solto: _bpSolto(bp) })).filter(x => x.solto > 0.5).sort((a, b) => String(a.bp.TxnDate).localeCompare(String(b.bp.TxnDate))).map(({ bp, solto }) => {
    const cand = B.filter(b => b.fornecedor_id === bp.VendorRef?.value && b.saldo >= solto - 0.01 && dist(b.data, bp.TxnDate) <= 60)
      .map(b => ({ ...b, exato: Math.abs(b.saldo - solto) <= Math.max(1, solto * 0.005), dias: Math.round(dist(b.data, bp.TxnDate)) }))
      .sort((a, b) => (b.exato - a.exato) || (a.dias - b.dias));
    const melhor = cand.find(c => !usados.has(c.id) && c.exato) || null; if (melhor) usados.add(melhor.id);
    return { id: bp.Id, data: bp.TxnDate, fornecedor: bp.VendorRef?.name || '', fornecedor_id: bp.VendorRef?.value || null, total: round(parseFloat(bp.TotalAmt || 0)), solto,
      banco: bp.CheckPayment?.BankAccountRef?.name || bp.CreditCardPayment?.CCAccountRef?.name || '', sugestao: melhor, outras: cand.filter(c => c !== melhor).slice(0, 4),
      qb_url: (process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com') + '/app/billpayment?txnId=' + bp.Id,
      orientacao: melhor ? null : cand.length ? 'Há conta(s) a pagar do mesmo fornecedor com saldo diferente — confira qual é antes de ligar.' : 'Nenhuma conta a pagar aberta deste fornecedor: lance a conta a pagar (com a categoria) e ligue, ou troque o pagamento por uma Despesa com a categoria certa no QuickBooks.' };
  });
  return { soltos, total_solto: round(soltos.reduce((a, x) => a + x.solto, 0)), com_sugestao: soltos.filter(x => x.sugestao).length, desde: ini };
}
async function pagamentoSoltoVincular({ billpayment_id, bill_id } = {}) {
  const idP = String(billpayment_id || '').replace(/\D/g, ''), idB = String(bill_id || '').replace(/\D/g, '');
  if (!idP || !idB) throw new Error('billpayment_id e bill_id obrigatórios');
  const token = await qbToken();
  const [rp, rb] = await Promise.all([_qbFetchReal(`/billpayment/${idP}?minorversion=65`, token, 'GET'), _qbFetchReal(`/bill/${idB}?minorversion=65`, token, 'GET')]) /* leitura fresca (sem cache): SyncToken e saldo atuais */;
  const bp = rp?.BillPayment, b = rb?.Bill; if (!bp) throw new Error('Pagamento #' + idP + ' não encontrado no QuickBooks'); if (!b) throw new Error('Conta a pagar #' + idB + ' não encontrada no QuickBooks');
  // reconfere no servidor: mesmo fornecedor, parte solta e saldo da conta suficientes
  if (bp.VendorRef?.value !== b.VendorRef?.value) throw new Error('Fornecedores diferentes (' + (bp.VendorRef?.name || '?') + ' × ' + (b.VendorRef?.name || '?') + ') — não ligado');
  const solto = _bpSolto(bp), saldo = round(parseFloat(b.Balance || 0));
  if (solto <= 0.5) return { ja_ligado: true, mensagem: 'Este pagamento já está todo ligado a contas a pagar' };
  if (saldo <= 0) throw new Error('A conta a pagar já está quitada no QuickBooks');
  const valor = round(Math.min(solto, saldo));
  const linhas = (bp.Line || []).filter(l => (l.LinkedTxn || []).some(t => t.TxnType === 'Bill')).map(l => ({ Amount: l.Amount, LinkedTxn: l.LinkedTxn }));
  linhas.push({ Amount: valor, LinkedTxn: [{ TxnId: String(b.Id), TxnType: 'Bill' }] });
  const r = await qbFetch('/billpayment?minorversion=65', token, 'POST', { Id: bp.Id, SyncToken: bp.SyncToken, sparse: true, VendorRef: bp.VendorRef, PayType: bp.PayType, TotalAmt: bp.TotalAmt, Line: linhas,
    PrivateNote: String((bp.PrivateNote ? bp.PrivateNote + ' · ' : '') + 'Ligado à conta a pagar ' + (b.DocNumber || '#' + b.Id) + ' pelo Atlantyx OS').slice(0, 4000) });
  console.log(`[QB] BillPayment ${bp.Id} ligado à Bill ${b.Id} (${b.VendorRef?.name}): ${valor}`);
  try { await _limparCacheFin(); } catch (_) {}
  return { ok: true, billpayment_id: bp.Id, bill_id: b.Id, valor, fornecedor: b.VendorRef?.name || '', restou_solto: round(solto - valor), billpayment: r?.BillPayment?.Id || null };
}
// ═══ v3.303: CONFERÊNCIA DOS INDICADORES NAS ORIGENS ═══
// Para cada indicador do Dashboard: o valor que o sistema mostra × o que a ORIGEM diz (relatórios e lançamentos do
// QuickBooks, Metas da Empresa) e a ponte entre os dois quando a regra do sistema é diferente da do relatório de origem.
// v3.310: lançamentos já registrados nas contas bancárias com data DEPOIS de hoje — o CurrentBalance do QuickBooks já os inclui
async function _bancoLancFuturos(B, token) {
  const ids = new Set((B?.contas || []).map(c => String(c.id))), nomeC = Object.fromEntries((B?.contas || []).map(c => [String(c.id), c.nome])), hoje = _hojeBR();
  if (!ids.size) return { total: 0, itens: [] };
  const q = ent => qbQuery(`select * from ${ent} where TxnDate > '${hoje}' maxresults 1000`, token).then(r => r?.QueryResponse?.[ent] || []).catch(() => []);
  const [pu, de, bp, pa, sr, tr] = await Promise.all(['Purchase', 'Deposit', 'BillPayment', 'Payment', 'SalesReceipt', 'Transfer'].map(q));
  const it = [], pf = (data, tipo, nome, contaId, valor) => { if (ids.has(String(contaId || '')) && valor) it.push({ data, tipo, nome: nome || '', conta: nomeC[String(contaId)] || '', valor: round(valor) }); };
  pu.forEach(x => pf(x.TxnDate, 'despesa', x.EntityRef?.name, x.AccountRef?.value, (x.Credit ? 1 : -1) * parseFloat(x.TotalAmt || 0)));
  de.forEach(x => pf(x.TxnDate, 'depósito', (x.Line || [])[0]?.DepositLineDetail?.Entity?.name || x.PrivateNote, x.DepositToAccountRef?.value, parseFloat(x.TotalAmt || 0)));
  bp.forEach(x => pf(x.TxnDate, 'pagamento de conta', x.VendorRef?.name, x.CheckPayment?.BankAccountRef?.value, -parseFloat(x.TotalAmt || 0)));
  pa.forEach(x => pf(x.TxnDate, 'recebimento', x.CustomerRef?.name, x.DepositToAccountRef?.value, parseFloat(x.TotalAmt || 0)));
  sr.forEach(x => pf(x.TxnDate, 'venda', x.CustomerRef?.name, x.DepositToAccountRef?.value, parseFloat(x.TotalAmt || 0)));
  tr.forEach(x => { pf(x.TxnDate, 'transferência (saída)', x.ToAccountRef?.name, x.FromAccountRef?.value, -parseFloat(x.Amount || 0)); pf(x.TxnDate, 'transferência (entrada)', x.FromAccountRef?.name, x.ToAccountRef?.value, parseFloat(x.Amount || 0)); });
  it.sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
  return { total: round(it.reduce((a, x) => a + x.valor, 0)), qtd: it.length, itens: it.slice(0, 40) };
}
async function auditoriaIndicadores({ mes } = {}) {
  if (!qbConfigurado()) return { auditoria: { erro: 'QuickBooks não conectado', itens: [] } };
  const hoje = _hojeBR(), m = /^\d{4}-\d{2}$/.test(mes || '') ? mes : hoje.substring(0, 7), ini = m + '-01', fimM = _fimDoMes(ini), fim = fimM > hoje ? hoje : fimM;
  await _camPreparar(true).catch(() => {});
  const token = await qbToken(); const T = (p, ms = 45000) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('origem não respondeu em ' + ms / 1000 + 's')), ms))]);
  const soma = (arr, k = 'TotalAmt') => (arr || []).reduce((a, x) => a + (parseFloat(x[k]) || 0), 0);
  const [rc, ra, plC, plA, inv, pay, sr, cm, arA, apA, bank, kp, me] = await Promise.allSettled([
    T(resultadoKpis({ data_inicio: ini, data_fim: fim, metodo: 'Cash', _forcar: true })), T(resultadoKpis({ data_inicio: ini, data_fim: fim, metodo: 'Accrual', _forcar: true })),
    T(qbPL(ini, fim, token, '', 'Cash')), T(qbPL(ini, fim, token, '', 'Accrual')),
    T(qbQuery(`select TotalAmt, DocNumber, TxnDate from Invoice where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults 1000`, token)),
    T(qbQuery(`select TotalAmt, TxnDate from Payment where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults 1000`, token)),
    T(qbQuery(`select TotalAmt, TxnDate from SalesReceipt where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults 1000`, token)),
    T(qbQuery(`select TotalAmt, TxnDate from CreditMemo where TxnDate >= '${ini}' and TxnDate <= '${fim}' maxresults 1000`, token)),
    T(qbFetch(`/reports/AgedReceivables?date_macro=Today`, token)), T(qbFetch(`/reports/AgedPayables?date_macro=Today`, token)),
    T(qbSaldoContas()), T(kpisSaude({}), 50000), T(metasEmpresaStatus({ ano: parseInt(m), com_crm: false }), 45000)]);
  const v = x => x.status === 'fulfilled' ? x.value : null, er = x => x.status === 'rejected' ? String(x.reason?.message || x.reason).slice(0, 140) : null;
  const itens = [], R2 = x => x == null || !isFinite(x) ? null : Math.round(x * 100) / 100;
  const add = (grupo, indicador, sistema, origem, fonte, opt = {}) => { const tol = opt.tol ?? Math.max(1, Math.abs(origem || 0) * 0.005);
    const ok = sistema == null || origem == null ? null : Math.abs(sistema - origem) <= tol;
    itens.push({ grupo, indicador, sistema: R2(sistema), origem: R2(origem), diferenca: sistema != null && origem != null ? R2(sistema - origem) : null, ok: opt.ok ?? ok, fonte, explicacao: opt.explicacao || null, pct: !!opt.pct, num: !!opt.num, erro: opt.erro || null, partes: opt.partes || null }); };
  const G = rep => { const o = {}; for (const r of rep?.Rows?.Row || []) if (r.group && r.Summary?.ColData) { const x = parseFloat(r.Summary.ColData[r.Summary.ColData.length - 1]?.value); o[r.group] = isFinite(x) ? x : 0; } return o; };
  const PC = v(rc)?.resultado?.periodo_res, PA = v(ra)?.resultado?.periodo_res, gC = v(plC) ? G(v(plC)) : null, gA = v(plA) ? G(v(plA)) : null;
  // 1) faturamento
  add('Faturamento', 'Faturamento do mês — caixa', PC?.faturamento, gC?.Income, 'QuickBooks › Lucros e Perdas (regime de caixa) › Total Receita', { erro: er(rc) || er(plC) });
  const recebido = v(pay) || v(sr) ? soma(v(pay)?.QueryResponse?.Payment) + soma(v(sr)?.QueryResponse?.SalesReceipt) : null;
  if (recebido != null) add('Faturamento', 'Recebimentos lançados no mês (pagamentos de fatura + recibos de venda)', PC?.faturamento, recebido, 'QuickBooks › Payment + SalesReceipt pela data', { ok: null,
    explicacao: 'Informativo: a receita em caixa também conta depósitos lançados direto em conta de receita e desconta impostos retidos; a diferença mostra o quanto entrou fora de "receber pagamento".' });
  add('Faturamento', 'Faturamento do mês — competência', PA?.faturamento, gA?.Income, 'QuickBooks › Lucros e Perdas (competência) › Total Receita', { erro: er(ra) || er(plA) });
  const emit = v(inv) ? soma(v(inv).QueryResponse?.Invoice) - (v(cm) ? soma(v(cm).QueryResponse?.CreditMemo) : 0) : null;
  if (emit != null) add('Faturamento', 'Notas emitidas no mês (faturas − notas de crédito)', PA?.faturamento, emit, 'QuickBooks › Invoice e CreditMemo pela data de emissão', { tol: Math.max(50, Math.abs(emit) * 0.02),
    explicacao: 'A receita por competência pode diferir das faturas por lançamentos manuais de receita ou faturas de outra data; até 2% é tolerado.' });
  // 2) lucro e gastos: ponte do "Lucro líquido" do QuickBooks para o lucro do sistema (4 camadas)
  for (const [P, g, rot] of [[PC, gC, 'caixa'], [PA, gA, 'competência']]) { if (!P || !g) continue; const C = P.camadas || {};
    add('Lucro', 'Lucro líquido do QuickBooks (' + rot + ')', P.lucro_contabil_qb, g.NetIncome ?? null, 'QuickBooks › Lucros e Perdas › Lucro líquido', { explicacao: 'Confere a leitura do relatório.' });
    const retQb = C.retiradas_fonte === 'quickbooks' ? (C.retiradas || 0) : 0, impEst = C.impostos_fonte === 'estimado' ? (C.impostos || 0) : 0, parcAg = C.corporativas_detalhe?.parcelamentos_da_agenda || 0;
    const ponte = (g.NetIncome ?? 0) + retQb - impEst - parcAg;
    add('Lucro', 'Lucro do sistema (' + rot + ') = QuickBooks + retiradas − impostos estimados − parcelamentos da agenda', P.lucro_liquido, ponte, 'Ponte a partir do Lucro líquido do QuickBooks',
      { explicacao: 'Lucro líquido QB ' + brlTxt(g.NetIncome) + ' + retiradas de sócio lançadas como despesa ' + brlTxt(retQb) + ' − impostos sobre receita estimados ' + brlTxt(impEst) + ' − parcelamentos que só estão na agenda ' + brlTxt(parcAg) + '.' });
    add('Lucro', 'Gastos (' + rot + ') = faturamento + outras receitas − lucro', P.gastos_totais, (P.faturamento || 0) + (P.outras_receitas || 0) - (P.lucro_liquido || 0), 'Conta do próprio sistema');
    if (P.faturamento) add('Lucro', 'Margem de lucro (' + rot + ') = lucro ÷ faturamento', P.margem_liquida_pct, Math.round(P.lucro_liquido / P.faturamento * 1000) / 10, 'Conta do próprio sistema', { tol: 0.15, pct: true }); }
  // 3) caixa, a receber, a pagar
  const K = v(kp)?.kpis, B = v(bank);
  // v3.310: cada divergência vem com a COMPOSIÇÃO dos dois lados e a ponte entre eles (antes só um texto genérico)
  const [fuS, bcS, futBank] = await Promise.allSettled([T(qbFuturosDetalhado({ data_inicio: hoje, data_fim: null }), 30000), T(baseCaixaHoje({}), 30000), T(_bancoLancFuturos(B, token), 30000)]);
  const FU = v(fuS), BC = v(bcS), FB = v(futBank);
  const grp = (arr, k) => { const o = {}; (arr || []).forEach(x => { const n = String(k(x) || '(sem nome)').trim(); o[n] = round((o[n] || 0) + (parseFloat(x.valor) || 0)); }); return o; };
  const difNomes = (sis, ori) => { const nk = t => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
    const m = {}; Object.entries(sis).forEach(([n, x]) => { const k = nk(n); m[k] = m[k] || { nome: n, sistema: 0, origem: 0 }; m[k].sistema = round(m[k].sistema + x); });
    Object.entries(ori).forEach(([n, x]) => { const k = nk(n); m[k] = m[k] || { nome: n, sistema: 0, origem: 0 }; m[k].origem = round(m[k].origem + x); });
    return Object.values(m).map(x => ({ ...x, dif: round(x.sistema - x.origem) })).filter(x => Math.abs(x.dif) > 1).sort((a, b) => Math.abs(b.dif) - Math.abs(a.dif)).slice(0, 40); };
  if (K && B) { const dif = round((K.saldo_caixa || 0) - B.saldo_total), fut = FB ? FB.total : null, resto = fut == null ? null : round(dif + fut);
    add('Caixa', 'Saldo em caixa', K.saldo_caixa, B.saldo_total, 'QuickBooks › contas bancárias (saldo atual = CurrentBalance, inclui datas futuras)', { tol: Math.max(1, Math.abs(B.saldo_total) * 0.002),
      explicacao: fut == null ? 'O saldo do QuickBooks (CurrentBalance) inclui lançamentos com data FUTURA; o sistema mostra o saldo até hoje.' : 'Lançamentos já registrados nas contas bancárias com data depois de hoje: ' + brlTxt(fut) + ' (o QuickBooks já desconta/soma no saldo atual; o sistema só quando a data chegar).' + (Math.abs(resto) > 1 ? ' Sobra sem explicação: ' + brlTxt(resto) + ' — veja as contas abaixo.' : ' Isso explica toda a diferença.'),
      erro: er(kp) || er(bank),
      partes: { sistema: [['Saldo das contas bancárias no fim do mês anterior (Balanço do QuickBooks)', BC?.saldo_abertura_mes], ['+ entradas do mês até hoje', BC?.entradas_mes], ['− saídas do mês até hoje', BC?.saidas_mes != null ? -BC.saidas_mes : null], ['= saldo até hoje', K.saldo_caixa]],
        origem: (B.contas || []).map(c => [c.nome + (c.numero ? ' · ' + c.numero : ''), c.saldo]).concat([['= soma das contas (CurrentBalance)', B.saldo_total]]),
        ponte: fut == null ? [] : [['Diferença (sistema − QuickBooks)', dif], ['Lançamentos com data futura nas contas bancárias (efeito líquido)', fut], ['Sobra sem explicação', resto]],
        itens: (FB?.itens || []).map(x => [x.data + ' · ' + x.tipo + ' · ' + x.nome + ' · ' + x.conta, x.valor]) } }); }
  const agTot = rep => { const gt = (rep?.Rows?.Row || []).find(r => r.group === 'GrandTotal' && r.Summary?.ColData); if (gt) { const c = gt.Summary.ColData; return parseFloat(c[c.length - 1]?.value) || 0; } const l = extrairLinhasRelatorio(rep).filter(x => x.tipo === 'total'); return l.length ? l[l.length - 1].valor : null; };
  // v3.311: linha de dado = qualquer linha com ColData (o QuickBooks nem sempre manda type:'Data'); subcliente "Pai:Filho" → "Filho"
  const agNomes = rep => { const o = {}; const w = rr => (rr || []).forEach(r => { if (r.Rows?.Row) w(r.Rows.Row); else if (r.ColData && r.type !== 'Section') { const c = r.ColData, n = String(c[0]?.value || '').split(':').pop().trim(), x = parseFloat(c[c.length - 1]?.value) || 0; if (n && x && !/^total/i.test(n)) o[n] = round((o[n] || 0) + x); } }); w(rep?.Rows?.Row); return o; };
  // v3.311: o relatório "por vencimento" de HOJE não mostra fatura/conta com data de emissão no futuro (ex.: faturas de 30/10 e
  // contas a pagar de parcelamentos lançadas com data à frente). Lê também o relatório numa data distante = todos os documentos abertos.
  const longe = _diasMais(hoje, 3650);
  const [arL, apL] = await Promise.allSettled([T(qbFetch(`/reports/AgedReceivables?report_date=${longe}`, token), 30000), T(qbFetch(`/reports/AgedPayables?report_date=${longe}`, token), 30000)]);
  if (K && v(arA)) { const oHoje = agTot(v(arA)), RL = v(arL), oT = RL ? agTot(RL) : oHoje, fut = RL ? round(oT - oHoje) : null;
    const reais = (FU?.recebiveis || []).filter(r => !r.previsao), ret = (_retencaoUltimas.lista || []), sRet = round(ret.reduce((a, x) => a + x.valor, 0));
    const sis = grp(reais, r => String(r.cliente || String(r.descricao || '').split(' · ')[0]).split(':').pop()); ret.forEach(x => { const n = String(x.contraparte).split(':').pop(); sis[n] = round((sis[n] || 0) + x.valor); });
    const ori = agNomes(RL || v(arA)), neg = round(Object.values(ori).filter(x => x < 0).reduce((a, x) => a + x, 0)), resto = round(oT - (K.contas_receber || 0) - sRet - neg);
    add('Caixa', 'A receber (faturas em aberto)', K.contas_receber, oT, 'QuickBooks › Contas a receber por vencimento › TOTAL de todas as faturas abertas' + (RL ? ' (inclusive emitidas com data futura)' : ''), { tol: Math.max(1, Math.abs(oT || 0) * 0.01),
      explicacao: 'Esperado: QuickBooks = sistema + saldos que são só imposto retido (' + brlTxt(sRet) + ').' + (fut ? ' O relatório de hoje mostra ' + brlTxt(oHoje) + ' porque não conta ' + brlTxt(fut) + ' de faturas emitidas com data depois de hoje.' : '') + (Math.abs(resto) > 1 ? ' Sobra sem explicação: ' + brlTxt(resto) + ' — veja por cliente.' : ' Isso explica toda a diferença.'),
      partes: { sistema: [['Faturas em aberto no QuickBooks (sem as que só têm imposto retido)', K.contas_receber]],
        origem: [['Relatório de hoje (só faturas emitidas até hoje)', oHoje], ['+ faturas emitidas com data futura', fut], ['= todas as faturas abertas', oT]].filter(x => x[1] != null), 
        ponte: [['Saldos que são só imposto retido (o sistema não conta)', sRet], ['Créditos/recebimentos não aplicados de clientes (já descontados no QuickBooks)', neg], ['Sobra sem explicação', resto]],
        nomes: difNomes(sis, ori), rot_nomes: ['Cliente', 'Sistema (faturas + retidos)', 'QuickBooks'] } }); }
  if (K && v(apA)) { const oHoje = agTot(v(apA)), PL = v(apL), oT = PL ? agTot(PL) : oHoje, fut = PL ? round(oT - oHoje) : null;
    const sisT = K.liquidez_composicao?.a_pagar_total_em_aberto ?? K.contas_pagar, bills = FU?.pagaveis || [], jp = FU?.pagaveis_ja_pagas || [];
    const sB = round(bills.reduce((a, x) => a + (x.valor || 0), 0)), sJ = round(jp.reduce((a, x) => a + (x.valor || 0), 0)), sAg = BC?.a_pagar_agenda ?? null;
    const sis = grp([...bills, ...jp], x => String(x.fornecedor || String(x.descricao || '').split(' · ')[0]).split(':').pop()), ori = agNomes(PL || v(apA)), neg = round(Object.values(ori).filter(x => x < 0).reduce((a, x) => a + x, 0));
    const resto = round(oT - neg - (sB + sJ));
    add('Caixa', 'A pagar (contas em aberto no QuickBooks)', sisT, oT, 'QuickBooks › Contas a pagar por vencimento › TOTAL de todas as contas abertas' + (PL ? ' (inclusive lançadas com data futura)' : ''), { tol: Math.max(1, Math.abs(oT || 0) * 0.01),
      explicacao: 'Sistema = contas a pagar do QuickBooks ainda não pagas (' + brlTxt(sB) + ') + despesas só da Agenda até 30 dias (' + brlTxt(sAg) + '). QuickBooks = contas abertas' + (sJ ? ', inclusive ' + brlTxt(sJ) + ' já pagas no extrato/pagamento solto' : '') + (neg ? ', menos ' + brlTxt(-neg) + ' de pagamentos/créditos de fornecedor não ligados a nenhuma conta' : '') + '.' + (fut ? ' O relatório de hoje mostra ' + brlTxt(oHoje) + ' porque não conta ' + brlTxt(fut) + ' de contas lançadas com data futura.' : '') + (Math.abs(resto) > 1 ? ' Sobra sem explicação: ' + brlTxt(resto) + '.' : ''),
      partes: { sistema: [['Contas a pagar do QuickBooks ainda não pagas', sB], ['+ despesas que só existem na Agenda (vencidas até 60 dias e próximos 30)', sAg], ['= total do sistema', sisT]],
        origem: [['Relatório de hoje (só contas lançadas até hoje)', oHoje], ['+ contas lançadas com data futura', fut], ['= todas as contas abertas (líquido)', oT], ['   das quais: pagamentos/créditos de fornecedor não ligados (negativos)', neg]].filter(x => x[1] != null),
        ponte: [['Contas já pagas (extrato ou pagamento solto) que seguem abertas no QuickBooks — o sistema tira', sJ], ['Agenda (só no sistema)', sAg], ['Pagamentos/créditos não ligados (o QuickBooks desconta, o sistema não)', neg], ['Sobra sem explicação', resto]],
        nomes: difNomes(sis, ori), rot_nomes: ['Fornecedor', 'Sistema (contas QB, inclusive já pagas)', 'QuickBooks'] } }); }
  if (K?.liquidez_composicao) { const L = K.liquidez_composicao; if (L.a_pagar) add('Caixa', 'Liquidez de 30 dias = (caixa + a receber) ÷ a pagar', K.liquidez_corrente, Math.round((L.caixa + L.a_receber) / L.a_pagar * 100) / 100, 'Conta do próprio sistema (' + (L.horizonte || '') + ')', { tol: 0.02, num: true }); }
  // 4) metas
  const M = v(me)?.metas;
  if (M) { const md = M.meta || {}; itens.push({ grupo: 'Metas', indicador: 'Meta de faturamento ' + M.ano, sistema: md.faturamento ?? null, origem: md.faturamento ?? null, ok: md.faturamento != null ? true : null, fonte: md.fonte || (md.padrao ? 'meta padrão da empresa' : 'Metas da Empresa'), explicacao: md.definida ? 'Cadastrada em Planejamento › Metas da Empresa.' : 'Sem cadastro próprio — vale a meta padrão.' });
    itens.push({ grupo: 'Metas', indicador: 'Meta de margem de lucro ' + M.ano, sistema: md.margem_pct ?? null, origem: md.margem_pct ?? null, ok: md.margem_pct != null ? true : null, pct: true, fonte: 'Metas da Empresa', explicacao: 'Comparada com a margem de lucro do sistema (resultado operacional ÷ faturamento).' }); }
  const erros = [[rc, 'resultado (caixa)'], [ra, 'resultado (competência)'], [plC, 'DRE caixa'], [plA, 'DRE competência'], [kp, 'indicadores de caixa'], [bank, 'contas bancárias'], [arA, 'contas a receber'], [apA, 'contas a pagar'], [me, 'metas']].filter(([x]) => er(x)).map(([x, n]) => n + ': ' + er(x));
  const ok = itens.filter(i => i.ok === true).length, div = itens.filter(i => i.ok === false).length;
  return { auditoria: { mes: m, de: ini, ate: fim, em: new Date().toISOString(), resumo: { conferidos: itens.length, batem: ok, divergem: div, informativos: itens.filter(i => i.ok == null).length }, itens, erros } };
}
const brlTxt = v => v == null ? '—' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// ═══ v3.112: RESULTADO DA EMPRESA (faturamento, lucro, margens, EBITDA) — base ÚNICA para Dashboard, LIVE e KPIs ═══
// Lê a DRE do QuickBooks pelo "group" de cada seção (Income, COGS, Expenses, OtherIncome, OtherExpenses, NetIncome),
// que não depende do idioma nem do nome das contas. Regime de COMPETÊNCIA (accrual): faturamento = notas emitidas.
// EBITDA = lucro líquido + depreciação/amortização + juros/despesas financeiras + IR/CSLL − receitas financeiras.
const RX_EB_DEP = /deprecia|amortiza/i;
const RX_EB_JUROS = /juros|interest|encargos financeiros|despesas? financeiras?|iof\b/i;
const RX_EB_IR = /\bIRPJ\b|\bCSLL\b|imposto de renda|contribui[cç][aã]o social|income tax/i;
const RX_EB_REC_FIN = /rendimento|juros|interest|aplica[cç][aã]o financeira|receitas? financeiras?/i;
// v3.114: link direto para a transação no QuickBooks ("tipo:Id" do qbLancamentos → tela do QBO)
const _QB_TELA = { invoice: 'invoice', pagamento: 'recvpayment', deposito: 'deposit', despesa: 'expense', pagto_conta: 'billpayment', conta: 'bill', venda: 'salesreceipt', lancamento: 'journal', transferencia: 'transfer', pagto_cartao: 'creditcardpayment', reembolso: 'refundreceipt', cheque: 'check' };
const _QB_ENT_TELA = { Purchase: 'despesa', Deposit: 'deposito', Invoice: 'invoice', Bill: 'conta', Payment: 'pagamento', JournalEntry: 'lancamento', SalesReceipt: 'venda', BillPayment: 'pagto_conta', Transfer: 'transferencia', RefundReceipt: 'reembolso', CreditCardPayment: 'pagto_cartao' };
const _QB_ENT_PT = { Purchase: 'despesa', Deposit: 'depósito', Invoice: 'fatura', Bill: 'conta a pagar', Payment: 'recebimento', JournalEntry: 'lançamento contábil', SalesReceipt: 'venda', BillPayment: 'pagamento de conta', Transfer: 'transferência', RefundReceipt: 'reembolso', CreditCardPayment: 'pagamento de cartão' };
function _qbUrlTxn(txn) { const m = String(txn || '').match(/^([a-z_]+):(\w+)$/); if (!m || !_QB_TELA[m[1]]) return null;
  return (process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com') + '/app/' + _QB_TELA[m[1]] + '?txnId=' + m[2]; }
// ═══ v3.122: DRE COM DRILL-DOWN — grupo → conta → lançamentos (com link para o lançamento no QuickBooks) ═══
function _drePeriodo({ data_inicio, data_fim, mes, ano } = {}) {
  const hoje = _hojeBR();
  if (!data_inicio && (mes || ano)) { const a = parseInt(ano) || parseInt(hoje), m = parseInt(mes) || null;
    data_inicio = m ? `${a}-${String(m).padStart(2, '0')}-01` : `${a}-01-01`; data_fim = m ? _fimDoMes(data_inicio) : `${a}-12-31`; }
  const ini = data_inicio || hoje.substring(0, 8) + '01'; let fim = data_fim || hoje; if (fim > hoje) fim = hoje;
  return { ini, fim: fim < ini ? ini : fim };
}
const _DRE_GRUPOS = { Income: 'Receita', COGS: 'Custo dos serviços', GrossProfit: 'Lucro bruto', Expenses: 'Despesas operacionais', NetOperatingIncome: 'Resultado operacional',
  OtherIncome: 'Outras receitas', OtherExpenses: 'Outras despesas', NetOtherIncome: 'Resultado não operacional', NetIncome: 'Lucro líquido' };
async function dreArvore({ data_inicio, data_fim, mes, ano, metodo = 'Cash' } = {}) {
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado' };
  const { ini, fim } = _drePeriodo({ data_inicio, data_fim, mes, ano });
  const token = await qbToken();
  const multi = ini.substring(0, 7) !== fim.substring(0, 7);
  const rep = await qbPL(ini, fim, token, multi ? '&summarize_column_by=Month' : '', _met(metodo));
  const cols = (rep?.Columns?.Column || []).map(c => c.ColTitle || '');
  const nV = Math.max(1, cols.length - 1);
  const vals = cd => Array.from({ length: nV }, (_, i) => { const x = parseFloat(cd?.[i + 1]?.value); return isFinite(x) ? round(x) : 0; });
  const no = (r, nivel) => {
    if (r.type === 'Data' || (!r.type && r.ColData && !r.Rows)) { const v = vals(r.ColData);
      return { tipo: 'conta', nome: r.ColData?.[0]?.value || '', conta_id: r.ColData?.[0]?.id || null, valores: v, total: v[v.length - 1], nivel }; }
    const filhos = (r.Rows?.Row || []).map(x => no(x, nivel + 1)).filter(Boolean);
    const v = r.Summary?.ColData ? vals(r.Summary.ColData) : filhos.reduce((a, f) => a.map((x, i) => round(x + (f.valores[i] || 0))), Array(nV).fill(0));
    const nome = r.group && _DRE_GRUPOS[r.group] ? _DRE_GRUPOS[r.group] : (r.Header?.ColData?.[0]?.value || r.Summary?.ColData?.[0]?.value || '');
    // conta-mãe com subcontas: o QuickBooks traz o id no cabeçalho — permite abrir os lançamentos dela também
    return { tipo: nivel === 0 ? (filhos.length ? 'grupo' : 'resultado') : 'secao', grupo: r.group || null, nome, conta_id: r.Header?.ColData?.[0]?.id || null, valores: v, total: v[v.length - 1], nivel, filhos };
  };
  const arvore = (rep?.Rows?.Row || []).map(r => no(r, 0)).filter(x => x && (x.nome || x.filhos?.length));
  const receita = arvore.find(x => x.grupo === 'Income')?.total || 0;
  return { dre: { de: ini, ate: fim, metodo: metodo === 'Cash' ? 'caixa' : 'competência', colunas: cols.slice(1).map(t => /total/i.test(t) ? 'Total' : t), receita_total: receita, arvore,
    qb_relatorio_url: (process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com') + '/app/reportv2?token=PANDL' } };
}
const _QB_TIPO_TELA = [[/^(invoice|fatura)/i, 'invoice'], [/^(bill payment|pagamento de conta|pagto)/i, 'billpayment'], [/^(bill|conta a pagar|conta$)/i, 'bill'], [/^(expense|despesa)/i, 'expense'],
  [/^(check|cheque)/i, 'check'], [/^(deposit|dep[oó]sito)/i, 'deposit'], [/^(journal|lan[cç]amento|di[aá]rio)/i, 'journal'], [/^(payment|recebimento|pagamento)/i, 'recvpayment'],
  [/^(sales receipt|recibo de venda)/i, 'salesreceipt'], [/^(transfer|transfer[eê]ncia)/i, 'transfer'], [/^(credit card|cart[aã]o)/i, 'creditcardcredit'], [/^(vendor credit|cr[eé]dito de fornecedor)/i, 'vendorcredit'],
  [/^(credit memo|nota de cr[eé]dito)/i, 'creditmemo'], [/^(refund|reembolso)/i, 'refundreceipt']];
async function dreContaLancamentos({ conta_id, data_inicio, data_fim, mes, ano, metodo = 'Cash' } = {}) {
  if (!conta_id) throw new Error('conta_id obrigatório');
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado' };
  const { ini, fim } = _drePeriodo({ data_inicio, data_fim, mes, ano });
  const token = await qbToken();
  const id = String(conta_id).replace(/[^\w]/g, '');
  // v3.304: pede também débito/crédito e o valor "natural" — no regime de CAIXA o QuickBooks deixa a coluna "Valor" vazia em
  // linhas de fatura (o valor reconhecido vem pelo débito/crédito); antes essas linhas apareciam como R$ 0,00
  const [rep, acc] = await Promise.all([
    qbFetch(`/reports/GeneralLedger?start_date=${ini}&end_date=${fim}&accounting_method=${_met(metodo)}&account=${id}&columns=tx_date,txn_type,doc_num,name,memo,split_acc,subt_nat_amount,nat_amount,debt_amt,credit_amt`, token),
    qbQuery(`select Classification, AccountType from Account where Id = '${id}'`, token).catch(() => null)]);
  const cls = String(acc?.QueryResponse?.Account?.[0]?.Classification || ''), credora = /revenue|liability|equity/i.test(cls);
  const cols = (rep?.Columns?.Column || []).map(c => (c.MetaData || []).find(m => m.Name === 'ColKey')?.Value || c.ColTitle || '');
  const ix = k => cols.indexOf(k);
  const base = process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com';
  const linhas = []; let conta = '';
  const andar = (rows, nomeSec) => (rows || []).forEach(r => {
    const sec = r.Header?.ColData?.[0]?.value || nomeSec;
    if (r.type === 'Data' && r.ColData) { const cd = r.ColData, tipo = cd[ix('txn_type')]?.value || '', tid = cd[ix('txn_type')]?.id || null;
      const tela = (_QB_TIPO_TELA.find(([re]) => re.test(tipo)) || [])[1];
      const num = k => { const i = ix(k); if (i < 0) return NaN; const x = parseFloat(String(cd[i]?.value ?? '').replace(/,/g, '')); return x; };
      let valor = num('subt_nat_amount'); if (!isFinite(valor) || (valor === 0 && (isFinite(num('debt_amt')) || isFinite(num('credit_amt'))))) { const n = num('nat_amount');
        if (isFinite(n) && n !== 0) valor = n; else { const d = num('debt_amt'), c = num('credit_amt'); if (isFinite(d) || isFinite(c)) valor = credora ? (c || 0) - (d || 0) : (d || 0) - (c || 0); } }
      if (!cd[ix('tx_date')]?.value && !isFinite(valor)) return;
      linhas.push({ data: cd[ix('tx_date')]?.value || '', tipo, doc: cd[ix('doc_num')]?.value || '', nome: cd[ix('name')]?.value || '', memo: cd[ix('memo')]?.value || '',
        contrapartida: cd[ix('split_acc')]?.value || '', conta: sec, valor: isFinite(valor) ? round(valor) : 0, qb_url: tid && tela ? `${base}/app/${tela}?txnId=${tid}` : null }); }
    if (!conta && sec) conta = sec;
    if (r.Rows?.Row) andar(r.Rows.Row, sec);
  });
  andar(rep?.Rows?.Row, '');
  const todos = linhas.filter(l => /^\d{4}-\d{2}-\d{2}/.test(l.data) && !/^(beginning|saldo inicial)/i.test(l.tipo)); // v3.305: "Saldo inicial" vinha na coluna de data
  // v3.304: no regime de caixa, fatura ainda não recebida aparece no razão sem valor — sai da lista e vira um aviso
  const zeros = todos.filter(l => !l.valor), lanc = todos.filter(l => l.valor);
  lanc.sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
  const aviso = zeros.length ? zeros.length + ' lançamento(s) sem valor no período ocultado(s)' + (_met(metodo) === 'Cash' && zeros.some(z => /fatura|invoice/i.test(z.tipo)) ? ' — no regime de CAIXA a fatura só entra quando é recebida; para ver as notas emitidas troque o regime para competência' : '') + ': ' + zeros.slice(0, 8).map(z => (z.tipo + ' ' + (z.doc || '') + ' ' + (z.nome || '')).trim()).join('; ') : null;
  const naoAplic = RX_NAO_APLICADO.test(conta) ? 'Esta conta é criada pelo QuickBooks no regime de caixa para PAGAMENTOS DE CONTAS que não foram ligados à conta a pagar (ou foram feitos antes de a conta ser lançada). A categoria real (folha/Payroll, aluguel, impostos…) fica escondida aqui. Para corrigir: no QuickBooks, abra cada "Pagamento de conta" desta lista e marque a conta (Bill) que ele paga — o valor passa para a categoria certa.' : null;
  return { conta_id: id, conta, de: ini, ate: fim, qtd: lanc.length, total: round(lanc.reduce((a, l) => a + l.valor, 0)), lancamentos: lanc.slice(0, 500), aviso: [naoAplic, aviso].filter(Boolean).join(' · ') || null, nao_aplicado: !!naoAplic, sem_valor: zeros.slice(0, 50) };
}
// v3.124: regime escolhido na tela (competência = Accrual, padrão · caixa = Cash) — vale para todos os indicadores da DRE
// v3.232: padrão da Atlantyx = REGIME DE CAIXA; competência só quando pedida explicitamente
const _met = m => /^(accrual|competencia|competência)$/i.test(String(m || '')) ? 'Accrual' : 'Cash';
function qbPL(ini, fim, token, extra = '', metodo = 'Cash') {
  return qbFetch(`/reports/ProfitAndLoss?start_date=${ini}&end_date=${fim}&accounting_method=${metodo}${extra}`, token);
}
// v3.114: série mensal (faturamento, gastos e lucro por mês) da DRE pedida com summarize_column_by=Month
function dreMensalSerie(rep, anoRef) {
  const cols = (rep?.Columns?.Column || []).map(c => c.ColTitle || c.MetaData?.[0]?.Value || '');
  const idx = cols.map((t, i) => (i === 0 || /total/i.test(t) ? null : _mesDaColunaQB(t, anoRef, i)));
  const G = {}; for (const r of rep?.Rows?.Row || []) if (r.group && r.Summary?.ColData) G[r.group] = r.Summary.ColData;
  const v = (g, i) => { const x = parseFloat(G[g]?.[i]?.value); return isFinite(x) ? x : 0; };
  const out = [];
  const FL = _fv2Folhas(rep).folhas, hj = _hojeBR(); // v3.291: lucro de cada mês pela apuração em 4 camadas
  idx.forEach((m, i) => { if (!m) return; const fat = v('Income', i);
    const mes = m === hj.substring(0, 7) ? Math.round(parseInt(hj.substring(8)) / new Date(Date.UTC(parseInt(hj), parseInt(hj.substring(5, 7)), 0)).getUTCDate() * 100) / 100 : 1;
    const cam = FL.length ? _camApurar(FL, { idx: i - 1, meses: mes, mesesAgenda: m === hj.substring(0, 7) ? mes : 0, ano: String(m).substring(0, 4) }) : null;
    const luc = cam ? cam.resultado_operacional : (G.NetIncome ? v('NetIncome', i) : fat - (v('COGS', i) + v('Expenses', i) + v('OtherExpenses', i)) + v('OtherIncome', i));
    const gastos = fat + v('OtherIncome', i) - luc;
    out.push({ mes: m, faturamento: round(fat), gastos: round(gastos), lucro_liquido: round(luc), margem_liquida_pct: fat > 0 ? Math.round(luc / fat * 1000) / 10 : null }); });
  return out;
}
// v3.119: recorta a DRE mensal (summarize_column_by=Month) nos meses [mIni, mFim] e devolve um relatório no formato de
// uma coluna só (rótulo + soma), que o dreResumo lê como se fosse a DRE do período. null se os meses não forem achados.
function _plColunasMeses(rep, mIni, mFim, anoRef) {
  const cols = (rep?.Columns?.Column || []).map(c => c.ColTitle || c.MetaData?.[0]?.Value || '');
  const idx = []; cols.forEach((t, i) => { if (i === 0 || /total/i.test(t)) return; const m = _mesDaColunaQB(t, anoRef, i); if (m && m >= mIni && m <= mFim) idx.push(i); });
  const meses = new Set(cols.map((t, i) => i && !/total/i.test(t) ? _mesDaColunaQB(t, anoRef, i) : null).filter(m => m && m >= mIni && m <= mFim));
  const esperados = (parseInt(mFim.substring(0, 4)) - parseInt(mIni.substring(0, 4))) * 12 + parseInt(mFim.substring(5)) - parseInt(mIni.substring(5)) + 1;
  if (!idx.length || meses.size !== esperados) return null;
  const soma = cd => { if (!cd) return cd; let t = 0; for (const i of idx) { const x = parseFloat(cd[i]?.value); if (isFinite(x)) t += x; } return [cd[0], { value: String(Math.round(t * 100) / 100) }]; };
  const cp = row => { const o = { ...row }; if (row.ColData) o.ColData = soma(row.ColData); if (row.Summary?.ColData) o.Summary = { ...row.Summary, ColData: soma(row.Summary.ColData) };
    if (row.Header?.ColData) o.Header = { ...row.Header, ColData: soma(row.Header.ColData) }; if (row.Rows?.Row) o.Rows = { ...row.Rows, Row: row.Rows.Row.map(cp) }; return o; };
  return { ...rep, Header: { ...(rep.Header || {}), StartPeriod: mIni + '-01', EndPeriod: _fimDoMes(mFim + '-01') }, Columns: { Column: [cols[0], 'Total'].map(t => ({ ColTitle: t })) }, Rows: { ...rep.Rows, Row: (rep.Rows?.Row || []).map(cp) } };
}
// ═══ v3.291: APURAÇÃO DE MARGEM EM 4 CAMADAS — fonte ÚNICA do lucro e do % de lucro do sistema ═══
// RECEITA BRUTA − impostos sobre receita = RECEITA LÍQUIDA − custos diretos por motor = MARGEM BRUTA
// − custos fixos operacionais rateados (pela receita líquida de cada motor) = MARGEM DE CONTRIBUIÇÃO
// − despesas corporativas não rateáveis (parcelamentos fiscais, juros/tarifas, provisões, extraordinários) = RESULTADO
// OPERACIONAL (o "lucro" da empresa) − retiradas de sócio / distribuição = RESULTADO DO DONO.
// Cada conta da DRE do QuickBooks cai numa camada pelo nome (ajustável em Financeiro → Configurar). Os profissionais
// alocados em projetos (cadastro S8: custo/hora × horas × % de alocação) saem do custo fixo e viram custo direto do motor.
// Os percentuais são sobre a RECEITA BRUTA (do motor ou da empresa).
// v3.305: conta automática do QuickBooks (caixa) para pagamento de conta não ligado à conta a pagar
const RX_NAO_APLICADO = /pagamento de contas? n[aã]o aplicad|unapplied cash bill payment|unapplied cash payment/i;
const CAM_CLASSES = { imposto: 'Impostos sobre receita', direto: 'Custo direto', fixo: 'Custo fixo rateável', corporativo: 'Despesa corporativa (não rateável)', retirada: 'Retirada de sócio' };
const CAM_RX = {
  retirada: /retirad|pr[oó][\s-]?labore|distribui[cç][aã]o (de )?(lucro|dividend)|dividendo|antecipa[cç][aã]o de lucro|lucros? distribu|s[oó]cios?\b/i,
  parcelamento: /parcel|refis|\bpert\b|d[ií]vida|d[eé]bitos? (fiscais|tribut)|impostos? (em )?atras|transa[cç][aã]o tribut/i,
  imposto: /\bISS(QN)?\b|\bPIS\b|COFINS|\bCSLL\b|\bIRPJ\b|simples nacional|\bDAS\b|impostos? (e taxas )?(sobre|s\/|incidentes)|tributos? (sobre|incidentes)|dedu[cç]([aã]o|[oõ]es) d[ae] receita|imposto de renda|contribui[cç][aã]o social|^(impostos?|tributos|impostos? e taxas|taxas e impostos)$|^tax(es)?( paid| pagos?)?$|^taxes? ?(&|and|e) ?(licen[sc]es|licen[cç]as)$|^(impostos?|taxes?):|income tax(es)?( expenses?)?|despesas? (com|de) imposto( de renda)?/i, // v3.407/v3.408: "Income Tax Expense" (conta padrão do QuickBooks onde a Atlantyx lança ISS/PIS/COFINS/IRPJ/CSLL),: conta "Taxes" (nome padrão do QuickBooks em inglês) e subcontas "Taxes:…" também são imposto sobre receita
  financeiro: /juros|tarifa|banc[aá]ri|\biof\b|despesas? financeir|encargos financeiros|multa|\bmora\b/i,
  extraordinario: /provis[aã]o|extraordin|n[aã]o recorrente|\bperdas?\b|baixa de|deprecia|amortiza/i,
  folha: /sal[aá]ri|folha|encargos?|\binss\b|\bfgts\b|benef[ií]ci|vale[\s-]?(refei|alimen|transp)|plano de sa[uú]de|assist[eê]ncia m[eé]dic|odontol|f[eé]rias|d[eé]cimo|13[ºo°]?\s*sal|rescis|ordenado|pessoal|prestadores? de servi|\bpj\b|terceiriz|subcontrat|freelanc|consultor/i,
};
const CAM_MOTORES = ['pessoas', 'projetos', 'produtos'];
// projeto do cadastro → motor (alocação de talentos × projeto sob medida × produto)
const CAM_RX_PROJ = { pessoas: /aloca[cç]|outsourc|staff|body ?shop|squad|banco de horas|terceiriz/i };
function _camClasse(nome, grupo, cfg) {
  const o = cfg?.camadas?.[nome]; if (o && CAM_CLASSES[o]) return { classe: o, sub: 'manual', manual: true };
  if (grupo === 'COGS' && !CAM_RX.imposto.test(nome) && !CAM_RX.retirada.test(nome)) return { classe: 'direto', sub: 'custo dos serviços' };
  if (CAM_RX.retirada.test(nome)) return { classe: 'retirada', sub: 'retirada' };
  if (CAM_RX.parcelamento.test(nome)) return { classe: 'corporativo', sub: 'parcelamento' };
  if (CAM_RX.imposto.test(nome)) return { classe: 'imposto', sub: 'imposto' };
  if (CAM_RX.financeiro.test(nome)) return { classe: 'corporativo', sub: 'financeiro' };
  if (CAM_RX.extraordinario.test(nome)) return { classe: 'corporativo', sub: 'extraordinario' };
  if (grupo === 'COGS') return { classe: 'direto', sub: 'custo dos serviços' };
  const m = cfg?.motores?.[nome]; if (m && CAM_MOTORES.includes(m)) return { classe: 'direto', sub: 'conta do motor ' + m };
  if (grupo === 'OtherExpenses') return { classe: 'corporativo', sub: 'outras despesas' };
  return { classe: 'fixo', sub: CAM_RX.folha.test(nome) ? 'pessoal' : 'estrutura' };
}
// contexto carregado antes de cada cálculo (config, custo dos alocados e agenda) — o dreResumo é síncrono
let _camCtx = { cfg: { motores: {}, camadas: {}, aliquota_pct: null, aliquota_motor: {} }, alocacao: null, agenda: null, em: 0 };
async function _camPreparar(forcar) {
  if (!forcar && Date.now() - _camCtx.em < 60000) return _camCtx;
  const novo = { cfg: _camCtx.cfg, alocacao: null, agenda: null, em: Date.now() };
  try { novo.cfg = await _fv2Cfg(); } catch (_) {}
  let sql = null; try { sql = await getSql(); } catch (_) {}
  if (sql) {
    try { const F = await sql`SELECT f.id, f.nome, COALESCE(f.custo_hora,0)::float ch, COALESCE(f.horas_mensais_padrao,160)::float h, fp.alocacao_pct::float pct, p.nome projeto, p.descricao, p.status
        FROM funcionarios f JOIN funcionarios_projetos fp ON fp.funcionario_id = f.id LEFT JOIN projetos_financeiros p ON p.id = fp.projeto_id WHERE f.ativo IS NOT FALSE`;
      const A = { pessoas: 0, projetos: 0, produtos: 0, profissionais: 0, itens: [] }; const vistos = new Set(), usado = {};
      for (const x of F) { if (/encerrad|conclu|cancel/i.test(x.status || '')) continue; const ja = usado[x.id] || 0; const pct = Math.max(0, Math.min(100 - ja, Number(x.pct) || 0)); if (!pct || !x.ch) continue; usado[x.id] = ja + pct;
        const txt = (x.projeto || '') + ' ' + (x.descricao || ''), mo = CAM_RX_PROJ.pessoas.test(txt) ? 'pessoas' : FV2_RX.produtos.test(txt) ? 'produtos' : 'projetos';
        const v = x.ch * x.h * pct / 100; A[mo] += v; vistos.add(x.id); A.itens.push({ profissional: x.nome, projeto: x.projeto, motor: mo, alocacao_pct: pct, custo_mes: round(v) }); }
      A.profissionais = vistos.size; for (const k of CAM_MOTORES) A[k] = round(A[k]); novo.alocacao = A; } catch (_) {}
    try { const mult = { mensal: 1, bimestral: 0.5, trimestral: 1 / 3, semestral: 1 / 6, anual: 1 / 12, semanal: 4.33, quinzenal: 2 };
      const L = await sql`SELECT descricao, categoria, valor, recorrencia FROM despesas_programadas WHERE ativa AND (data_fim IS NULL OR data_fim >= ${_hojeBR()})`;
      const G = { retirada: 0, parcelamento: 0 };
      for (const d of L) { const t = (d.categoria || '') + ' ' + (d.descricao || ''), v = Number(d.valor || 0) * (mult[String(d.recorrencia || 'mensal').toLowerCase()] ?? 1);
        if (CAM_RX.retirada.test(t)) G.retirada += v; else if (CAM_RX.parcelamento.test(t)) G.parcelamento += v; }
      novo.agenda = { retirada_mensal: round(G.retirada), parcelamento_mensal: round(G.parcelamento) }; } catch (_) {}
  }
  // v3.455: MOTOR POR CLIENTE — receita faturada por cliente e mês (faturas do QuickBooks, sem impostos) para tirar do motor
  // Projetos a receita dos clientes marcados como Produto (ex.: assinatura de IA) ou Alocação. Cache de 30 min.
  try { const mapa = (await _kvFin(K_MOTOR_CLI).catch(() => null)) || {}; novo.motor_cli = mapa;
    if (Object.keys(mapa).length && qbConfigurado()) {
      if (!_recCliCache.v || Date.now() - _recCliCache.t > 30 * 60000 || _recCliCache.k !== JSON.stringify(mapa)) {
        const token = await qbToken(), ini = _addMesesData(_hojeBR().substring(0, 7) + '-01', -37), R = {};
        for (let pos = 1; pos <= 5001; pos += 1000) { const d = await qbQuery(`select * from Invoice where TxnDate >= '${ini}' startposition ${pos} maxresults 1000`, token); const X = d?.QueryResponse?.Invoice || [];
          X.forEach(i => { const cli = i.CustomerRef?.name || '', mo = motorDoNome(mapa, cli); if (mo === 'projetos') return; const v = (i.Line || []).filter(l => l.DetailType === 'SalesItemLineDetail').reduce((s, l) => s + (parseFloat(l.Amount) || 0), 0); if (!(v > 0)) return;
            const m = String(i.TxnDate).substring(0, 7); ((R[mo] = R[mo] || {})[cli] = R[mo][cli] || {})[m] = (R[mo][cli][m] || 0) + v; }); if (X.length < 1000) break; }
        _recCliCache = { v: R, t: Date.now(), k: JSON.stringify(mapa) }; }
      novo.rec_cli = _recCliCache.v; }
  } catch (e) { console.warn('[cam] motor por cliente:', e.message); }
  _camCtx = novo; return novo;
}
let _recCliCache = { v: null, t: 0, k: '' };
function _camMeses(rep) { // v3.294: em meses de calendário (mês cheio = 1; mês em curso = dias decorridos ÷ dias do mês)
  const i = rep?.Header?.StartPeriod, f = rep?.Header?.EndPeriod; if (!i || !f) return null;
  const fim = f > _hojeBR() ? _hojeBR() : f; if (fim < i) return null;
  const [ai, mi, di] = i.split('-').map(Number), [af, mf, df] = fim.split('-').map(Number), diasMes = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();
  const entre = (af - ai) * 12 + (mf - mi); let meses;
  if (!entre) meses = (df - di + 1) / diasMes(ai, mi);
  else meses = (diasMes(ai, mi) - di + 1) / diasMes(ai, mi) + (entre - 1) + df / diasMes(af, mf);
  return Math.max(0, Math.round(meses * 100) / 100) || null;
}
// folhas: as de _fv2Folhas; idx = coluna (−1 = última/total); meses = duração do período (escala alocação e agenda)
// v3.297: parcelamentos/retiradas da AGENDA (quando não estão na DRE) só valem para o mês em curso — a agenda é a de hoje;
// aplicá-la a 2023–2025 tirava do lucro histórico parcelas que nem existiam (e os meses não somavam o ano)
function _camMesesAgenda(rep) {
  const i = rep?.Header?.StartPeriod, f = rep?.Header?.EndPeriod, hj = _hojeBR(); if (!i || !f) return 0;
  const mIni = hj.substring(0, 8) + '01'; const de = i > mIni ? i : mIni, ate = f < hj ? f : hj; if (ate < de) return 0;
  const dm = new Date(Date.UTC(parseInt(hj), parseInt(hj.substring(5, 7)), 0)).getUTCDate();
  return Math.round(((Date.parse(ate) - Date.parse(de)) / 864e5 + 1) / dm * 100) / 100;
}
function _camApurar(folhas, { idx = -1, meses = null, mesesAgenda = 0, ctx = _camCtx, ano = null } = {}) {
  const cfg = ctx.cfg || {}, M = {}, contas = [], avisos = [];
  for (const k of CAM_MOTORES) M[k] = { receita: 0, impostos: 0, receita_liquida: 0, custo_direto: 0, custo_contas: 0, custo_compartilhado: 0, custo_alocados: 0, margem_bruta: 0, fixos_rateados: 0, margem_contribuicao: 0 };
  let impQb = 0, ir = 0, dirComp = 0, fixo = 0, folhaFixo = 0, retQb = 0, outrasRec = 0; const corp = { parcelamento: 0, financeiro: 0, extraordinario: 0, 'outras despesas': 0, manual: 0 };
  for (const f of folhas || []) {
    const v = idx < 0 ? f.cols[f.cols.length - 1] : (f.cols[idx] || 0); if (!v) continue;
    if (f.grupo === 'Income') { const mo = _fv2MotorConta(f.nome, f.grupo, cfg); const k = M[mo] ? mo : 'projetos'; M[k].receita += v; contas.push({ conta: f.nome, conta_id: f.id, grupo: f.grupo, classe: 'receita', motor: k, valor: round(v) }); continue; }
    if (f.grupo === 'OtherIncome') { outrasRec += v; contas.push({ conta: f.nome, conta_id: f.id, grupo: f.grupo, classe: 'corporativo', sub: 'outras receitas (reduz)', valor: round(-v) }); continue; }
    const c = _camClasse(f.nome, f.grupo, cfg); let motor = null;
    if (c.classe === 'imposto') { impQb += v; if (RX_EB_IR.test(f.nome)) ir += v; }
    else if (c.classe === 'retirada') retQb += v;
    else if (c.classe === 'corporativo') corp[corp[c.sub] != null ? c.sub : 'manual'] += v;
    else if (c.classe === 'fixo') { fixo += v; if (CAM_RX.folha.test(f.nome)) folhaFixo += v; }
    else { motor = _fv2MotorConta(f.nome, f.grupo, cfg); if (motor === 'compartilhado' && !cfg.motores?.[f.nome] && /projet/i.test(f.nome)) motor = 'projetos'; if (M[motor]) M[motor].custo_contas += v; else { motor = 'compartilhado'; dirComp += v; } }
    contas.push({ conta: f.nome, conta_id: f.id, grupo: f.grupo, classe: c.classe, sub: c.sub, manual: !!c.manual, motor, valor: round(v) });
  }
  const recTot = CAM_MOTORES.reduce((s, k) => s + M[k].receita, 0);
  { const na = contas.filter(c => c.grupo !== 'Income' && RX_NAO_APLICADO.test(c.conta)).reduce((a, c) => a + (c.valor || 0), 0);
    if (na > 1) avisos.push('R$ ' + Math.round(na).toLocaleString('pt-BR') + ' em "pagamentos de contas não aplicados": pagamentos (folha, aluguel, impostos…) feitos sem ligar à conta a pagar no QuickBooks — a categoria real fica escondida e a folha aparece menor. No QuickBooks, ligue cada pagamento à conta que ele paga.'); }
  // CAMADA 1 — impostos: os lançados no QuickBooks; sem lançamento no período, a alíquota efetiva configurada (estimativa)
  const aliqAno = ano != null ? cfg.aliquota_ano?.[String(ano)] : null; // v3.312: alíquota do ano (ex.: 2027 = 25%) vale para todos os motores
  const aliqM = aliqAno != null ? {} : (cfg.aliquota_motor || {}), aliqG = aliqAno != null ? Number(aliqAno) : (Number(cfg.aliquota_pct) || 0), temAliqM = CAM_MOTORES.some(k => Number(aliqM[k]) > 0);
  let impFonte = 'quickbooks', impTot = impQb;
  if (impQb > 0) { const peso = k => M[k].receita * (temAliqM ? (Number(aliqM[k]) || aliqG || 0) : 1), pt = CAM_MOTORES.reduce((s, k) => s + peso(k), 0);
    for (const k of CAM_MOTORES) M[k].impostos = pt > 0 ? impQb * peso(k) / pt : (recTot ? impQb * M[k].receita / recTot : 0); }
  else if (aliqG > 0 || temAliqM) { impFonte = 'estimado'; impTot = 0; for (const k of CAM_MOTORES) { M[k].impostos = M[k].receita * (Number(aliqM[k]) || aliqG) / 100; impTot += M[k].impostos; }
    avisos.push('Impostos sobre receita ESTIMADOS pela alíquota efetiva configurada — nenhum imposto sobre receita lançado no QuickBooks neste período.'); }
  else if (recTot > 0) { impFonte = 'ausente'; avisos.push('Nenhum imposto sobre receita (ISS, PIS, COFINS, IRPJ, CSLL) lançado no QuickBooks neste período e alíquota efetiva não configurada — o lucro pode estar superestimado. Configure em Financeiro → Configurar.'); }
  for (const k of CAM_MOTORES) M[k].receita_liquida = M[k].receita - M[k].impostos;
  const rlTot = CAM_MOTORES.reduce((s, k) => s + M[k].receita_liquida, 0);
  const share = k => rlTot > 0 ? Math.max(0, M[k].receita_liquida) / CAM_MOTORES.reduce((s, j) => s + Math.max(0, M[j].receita_liquida), 0) : (recTot > 0 ? M[k].receita / recTot : 0);
  // CAMADA 2 — custos diretos: contas do motor + custo direto sem motor (rateado) + profissionais alocados (saem do fixo de pessoal)
  const A = ctx.alocacao, mFat = meses ?? 1; let movido = 0;
  if (A && folhaFixo > 0) { const bruto = CAM_MOTORES.reduce((s, k) => s + (A[k] || 0), 0) * mFat; const fator = bruto > folhaFixo ? folhaFixo / bruto : 1;
    for (const k of CAM_MOTORES) { M[k].custo_alocados = (A[k] || 0) * mFat * fator; movido += M[k].custo_alocados; }
    if (fator < 1) avisos.push('Custo dos profissionais alocados (cadastro S8) maior que as contas de pessoal da DRE — limitado ao valor da DRE para não contar duas vezes.'); }
  else if (A && A.profissionais && folhaFixo <= 0) avisos.push('Profissionais alocados no cadastro, mas nenhuma conta de pessoal no custo fixo da DRE — o custo deles já está nas contas de custo direto.');
  else if (!A || !A.profissionais) avisos.push('Sem alocação de profissionais cadastrada (Pessoas → Funcionários × projetos) — o custo do time fica no custo fixo rateado.');
  fixo -= movido;
  const sh = Object.fromEntries(CAM_MOTORES.map(k => [k, share(k)])), shSum = CAM_MOTORES.reduce((s, k) => s + sh[k], 0);
  for (const k of CAM_MOTORES) { const m = M[k]; m.custo_compartilhado = shSum ? dirComp * sh[k] / shSum : 0; m.custo_direto = m.custo_contas + m.custo_compartilhado + m.custo_alocados; m.margem_bruta = m.receita_liquida - m.custo_direto; }
  // CAMADA 3 — rateio do custo fixo operacional pela receita líquida de cada motor
  const semRateio = shSum ? 0 : fixo + dirComp;
  for (const k of CAM_MOTORES) { const m = M[k]; m.fixos_rateados = shSum ? fixo * sh[k] / shSum : 0; m.margem_contribuicao = m.margem_bruta - m.fixos_rateados; }
  // CAMADA 4 — corporativo (não rateável) e retiradas
  let parcAgenda = 0; if (!corp.parcelamento && ctx.agenda?.parcelamento_mensal && mesesAgenda > 0) { parcAgenda = ctx.agenda.parcelamento_mensal * mesesAgenda; }
  const corpTot = Object.values(corp).reduce((s, v) => s + v, 0) + parcAgenda - outrasRec;
  const pct = (v, b) => b > 0 ? Math.round(v / b * 1000) / 10 : null;
  const custosDir = CAM_MOTORES.reduce((s, k) => s + M[k].custo_direto, 0);
  const mb = rlTot - custosDir, mcTot = CAM_MOTORES.reduce((s, k) => s + M[k].margem_contribuicao, 0) - semRateio;
  const ro = mcTot - corpTot;
  let ret = retQb, retFonte = retQb ? 'quickbooks' : null;
  if (!retQb && ctx.agenda?.retirada_mensal && mesesAgenda > 0) { ret = ctx.agenda.retirada_mensal * mesesAgenda; retFonte = 'agenda'; avisos.push('Retiradas de sócio não aparecem na DRE do QuickBooks — usadas as da Agenda de pagamentos no mês em curso (' + Math.round(ctx.agenda.retirada_mensal).toLocaleString('pt-BR') + '/mês × ' + String(mesesAgenda).replace('.', ',') + ').'); }
  if (parcAgenda) avisos.push('Parcelamentos de impostos/dívidas não aparecem na DRE do QuickBooks — usados os da Agenda de pagamentos (' + Math.round(ctx.agenda.parcelamento_mensal).toLocaleString('pt-BR') + '/mês).');
  const motores = Object.fromEntries(CAM_MOTORES.map(k => { const m = M[k], r = m.receita; return [k, { receita: round(r), participacao_pct: pct(r, recTot), impostos: round(m.impostos), receita_liquida: round(m.receita_liquida),
    custo_direto: round(m.custo_direto), custo_contas: round(m.custo_contas), custo_compartilhado: round(m.custo_compartilhado), custo_alocados: round(m.custo_alocados), margem_bruta: round(m.margem_bruta), margem_bruta_pct: pct(m.margem_bruta, r),
    fixos_rateados: round(m.fixos_rateados), peso_rateio_pct: shSum ? Math.round(sh[k] / shSum * 1000) / 10 : null, margem_contribuicao: round(m.margem_contribuicao), margem_contribuicao_pct: pct(m.margem_contribuicao, r) }]; }));
  return { receita_bruta: round(recTot), impostos: round(impTot), impostos_fonte: impFonte, aliquota_efetiva_pct: pct(impTot, recTot), ir_csll: round(ir), receita_liquida: round(rlTot),
    custos_diretos: round(custosDir), margem_bruta: round(mb), margem_bruta_pct: pct(mb, recTot), custos_fixos: round(fixo), custos_fixos_sem_rateio: round(semRateio), pessoal_movido_para_direto: round(movido),
    margem_contribuicao: round(mcTot), margem_contribuicao_pct: pct(mcTot, recTot),
    despesas_corporativas: round(corpTot), corporativas_detalhe: { parcelamentos: round(corp.parcelamento + parcAgenda), parcelamentos_da_agenda: round(parcAgenda), financeiras: round(corp.financeiro), provisoes_extraordinarios: round(corp.extraordinario), outras: round(corp['outras despesas'] + corp.manual), outras_receitas: round(-outrasRec) },
    resultado_operacional: round(ro), resultado_operacional_pct: pct(ro, recTot), retiradas: round(ret), retiradas_fonte: retFonte, resultado_dono: round(ro - ret), resultado_dono_pct: pct(ro - ret, recTot),
    meses, motores, contas: contas.sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor)), avisos,
    criterio: 'Impostos sobre receita por motor (alíquota efetiva); custos diretos por motor (contas do motor, custo direto sem motor rateado e profissionais alocados); custo fixo rateado pela receita líquida de cada motor; despesas corporativas e retiradas não rateadas. Percentuais sobre a receita bruta.' };
}
function dreResumo(rep) {
  const rows = rep?.Rows?.Row || [];
  const val = cd => { const v = parseFloat(cd?.[cd.length - 1]?.value); return isFinite(v) ? v : 0; };
  const G = {}; let dep = 0, juros = 0, ir = 0, recFin = 0; const contasGasto = []; // v3.121: de onde vêm os gastos, conta a conta
  const folhas = (row, fn) => { if (row.type === 'Data') fn(row.ColData?.[0]?.value || '', val(row.ColData)); (row.Rows?.Row || []).forEach(r => folhas(r, fn)); };
  for (const r of rows) {
    if (!r.group) continue;
    G[r.group] = r.Summary?.ColData ? val(r.Summary.ColData) : 0;
    if (r.group === 'Expenses' || r.group === 'OtherExpenses' || r.group === 'COGS') folhas(r, (lb, v) => {
      if (v) contasGasto.push({ conta: lb, valor: v, grupo: r.group });
      if (RX_EB_DEP.test(lb)) dep += v; else if (RX_EB_IR.test(lb)) ir += v; else if (RX_EB_JUROS.test(lb)) juros += v; });
    if (r.group === 'OtherIncome') folhas(r, (lb, v) => { if (RX_EB_REC_FIN.test(lb)) recFin += v; });
  }
  let receita, custos, despesas, outrasRec, outrasDesp, lucro;
  if ('Income' in G || 'NetIncome' in G) {
    receita = G.Income || 0; custos = G.COGS || 0; despesas = G.Expenses || 0; outrasRec = G.OtherIncome || 0; outrasDesp = G.OtherExpenses || 0;
    lucro = 'NetIncome' in G ? G.NetIncome : receita - custos - despesas + outrasRec - outrasDesp;
  } else { // relatório sem "group" (não deveria acontecer no QBO): cai no critério por rótulo
    const l = extrairLinhasRelatorio(rep); receita = dreReceita(l) || 0; despesas = dreDespesa(l) || 0; custos = 0; outrasRec = 0; outrasDesp = 0;
    lucro = dreLucro(l) ?? (receita - despesas);
  }
  // v3.291: lucro e margens pela APURAÇÃO EM 4 CAMADAS (impostos → custos diretos → fixos rateados → corporativo);
  // lucro = RESULTADO OPERACIONAL da empresa (antes das retiradas de sócio). O "Net Income" do QuickBooks fica como referência.
  const _aR = [rep?.Header?.StartPeriod, rep?.Header?.EndPeriod].map(x => String(x || '').substring(0, 4));
  const cam = rows.length ? _camApurar(_fv2Folhas(rep).folhas, { meses: _camMeses(rep), mesesAgenda: _camMesesAgenda(rep), ano: _aR[0] && _aR[0] === _aR[1] ? _aR[0] : null }) : null;
  const lucroQb = lucro; if (cam) lucro = cam.resultado_operacional;
  const lucroBruto = cam ? cam.margem_bruta : ('GrossProfit' in G ? G.GrossProfit : receita - custos);
  const operacional = cam ? cam.resultado_operacional : ('NetOperatingIncome' in G ? G.NetOperatingIncome : lucroBruto - despesas);
  const irAdd = cam ? cam.ir_csll : ir;
  const ebitda = lucro + dep + juros + irAdd - recFin;
  const pct = v => receita > 0 ? Math.round(v / receita * 1000) / 10 : null;
  return {
    faturamento: round(receita), custos: round(custos), lucro_bruto: round(lucroBruto), despesas_operacionais: round(despesas),
    resultado_operacional: round(operacional), outras_receitas: round(outrasRec), outras_despesas: round(outrasDesp),
    gastos_totais: round(cam ? receita + outrasRec - lucro : custos + despesas + outrasDesp), lucro_liquido: round(lucro), ebitda: round(ebitda),
    lucro_contabil_qb: round(lucroQb), margem_contabil_qb_pct: pct(lucroQb),
    margem_contribuicao: cam ? cam.margem_contribuicao : null, margem_contribuicao_pct: cam ? cam.margem_contribuicao_pct : null,
    resultado_dono: cam ? cam.resultado_dono : null, resultado_dono_pct: cam ? cam.resultado_dono_pct : null, camadas: cam,
    ajustes_ebitda: { depreciacao_amortizacao: round(dep), juros_despesas_financeiras: round(juros), ir_csll: round(irAdd), receitas_financeiras: round(recFin) },
    margem_bruta_pct: pct(lucroBruto), margem_operacional_pct: pct(operacional), margem_ebitda_pct: pct(ebitda), margem_liquida_pct: pct(lucro),
    maiores_gastos: contasGasto.sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor)).slice(0, 15).map(x => ({ conta: x.conta, valor: round(x.valor),
      grupo: x.grupo === 'COGS' ? 'custo' : x.grupo === 'OtherExpenses' ? 'outras despesas' : 'despesa', tipo: RX_EB_IR.test(x.conta) ? 'imposto sobre lucro' : RX_EB_DEP.test(x.conta) ? 'depreciação (não é saída de caixa)' : RX_EB_JUROS.test(x.conta) ? 'juros/financeiras' : null })),
    qtd_contas_gasto: contasGasto.length,
  };
}
// ═══ v3.113: METAS DA EMPRESA — faturamento anual e % de lucro (margem líquida) por ano, quanto falta, semáforo e
// o que existe no CRM (HubSpot) em aberto para cumprir. As metas ficam no mesmo registro do Dashboard LIVE (kv 'atx:metas').
async function _kvMetas() { const sql = await getSql(); const r = await sql`SELECT value FROM kv_store WHERE key = 'atx:metas' LIMIT 1`;
  const v = r[0]?.value; return (typeof v === 'string' ? JSON.parse(v) : v) || {}; }
// v3.131: METAS PADRÃO DA EMPRESA (definidas pelo CEO em 09/10/2026): crescimento do faturamento de 25% ao ano e margem
// de lucro líquido de 35%. Valem para todo ano SEM cadastro próprio em Planejamento → Metas da Empresa:
// faturamento = realizado do ano anterior (DRE do QuickBooks) × 1,25 · margem = 35%. Editáveis na mesma tela.
const METAS_PADRAO = { crescimento_pct: 25, margem_pct: 35 };
// metas definidas pelo CEO (09/10/2026) — entram no cadastro enquanto o ano não for salvo pela tela (que passa a valer)
const METAS_DEFINIDAS = { '2027': { faturamento: 6500000, margem_pct: 35, crescimento_pct: 25, fonte: 'definida pelo CEO em 09/10/2026', atualizado_em: '2026-10-09T10:02:00.000Z' } };
const _fatAnoCache = new Map();
async function _faturamentoAno(a) {
  const c = _fatAnoCache.get(a); if (c && Date.now() - c.em < 3600000) return c.v;
  if (!qbConfigurado()) return null;
  const token = await qbToken(); const hoje = _hojeBR();
  const fim = String(a) === hoje.substring(0, 4) ? hoje : `${a}-12-31`;
  const v = dreResumo(await qbPL(`${a}-01-01`, fim, token)).faturamento; _fatAnoCache.set(a, { em: Date.now(), v }); return v;
}
async function _metasComPadrao(anos = []) {
  const m = await _kvMetas().catch(() => ({}));
  const pad = { ...METAS_PADRAO, ...(m.padrao || {}) };
  m.por_ano = { ...(m.por_ano || {}) }; m.padrao_efetivo = pad;
  // v3.294: ano futuro pedido sozinho (ex.: 2028) também calcula os anos entre o atual e ele, em ordem — a meta padrão de 2028
  // cresce sobre a de 2027 (antes 2027 não era carregado e 2028–2031 ficavam sem meta)
  const _aAtual = parseInt(_hojeBR()), _pedidos = [...new Set(anos.map(x => parseInt(x)).filter(Boolean))], _lista = new Set();
  for (const a of _pedidos) { if (a > _aAtual) for (let y = _aAtual; y <= Math.min(a, _aAtual + 15); y++) _lista.add(y); _lista.add(a); }
  for (const a of [..._lista].sort((x, y) => x - y)) {
    const k = String(a); if (!m.por_ano[k]?.faturamento && METAS_DEFINIDAS[k]) m.por_ano[k] = { ...METAS_DEFINIDAS[k] };
    const cad = m.por_ano[k];
    if (cad?.faturamento) { if (cad.margem_pct == null) cad.margem_pct = pad.margem_pct; continue; }
    // v3.232: só usa o faturamento do ano anterior se ele já FECHOU (antes, em 2027, a meta de 2028 cresceria sobre o 2027 parcial)
    let base = null; if (a - 1 < parseInt(_hojeBR())) { try { base = await _faturamentoAno(a - 1); } catch (_) {} }
    // ano seguinte ao corrente sem realizado completo: cresce sobre a meta (cadastrada ou padrão) do ano anterior
    if (!(base > 0) && m.por_ano[String(a - 1)]?.faturamento) base = m.por_ano[String(a - 1)].faturamento;
    if (base > 0) m.por_ano[k] = { faturamento: round(base * (1 + pad.crescimento_pct / 100)), margem_pct: pad.margem_pct, crescimento_pct: pad.crescimento_pct,
      fonte: `padrão da empresa: ${a - 1} × ${1 + pad.crescimento_pct / 100} (crescimento de ${pad.crescimento_pct}%) e margem de ${pad.margem_pct}%`, padrao: true };
    else m.por_ano[k] = { faturamento: null, margem_pct: pad.margem_pct, crescimento_pct: pad.crescimento_pct, fonte: 'padrão da empresa (sem faturamento do ano anterior para aplicar o crescimento)', padrao: true };
  }
  return m;
}
async function metasPadraoSalvar({ crescimento_pct, margem_pct } = {}) {
  const c = Number(crescimento_pct), mg = Number(margem_pct);
  if (!isFinite(c) || c < -50 || c > 500) throw new Error('Crescimento (%) inválido'); if (!isFinite(mg) || mg < -100 || mg > 100) throw new Error('Margem (%) inválida');
  const sql = await getSql(); const m = await _kvMetas(); m.padrao = { crescimento_pct: round(c, 1), margem_pct: round(mg, 1), atualizado_em: new Date().toISOString() };
  await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('atx:metas', ${JSON.stringify(m)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
  try { _resCache.clear(); } catch (_) {} return { padrao: m.padrao };
}
// v3.131: cadastro COMPLETO de metas por ano (tela Planejamento → Metas da Empresa): faturamento, margem líquida,
// margem EBITDA, receita recorrente (ARR ÷ receita), receita por motor, caixa mínimo e distribuição mês a mês.
// Mesmo registro (kv 'atx:metas') lido pelo Dashboard Financeiro, Dashboard LIVE, Metas do ano e Estratégia.
async function metasEmpresaSalvar({ ano, faturamento, margem_pct, margem_ebitda_pct, recorrencia_pct, motores, mensal, caixa_minimo, fonte, observacao, crescimento_pct } = {}) {
  const a = String(parseInt(ano) || parseInt(_hojeBR()));
  const fat = Number(faturamento), mg = Number(margem_pct);
  if (!(fat > 0)) throw new Error('Informe a meta de faturamento do ano (maior que zero)');
  if (!isFinite(mg) || mg < -100 || mg > 100) throw new Error('Meta de lucro (%) inválida');
  const opt = (v, mn, mx) => { if (v === '' || v == null) return null; const n = Number(v); if (!isFinite(n) || n < mn || n > mx) throw new Error('Valor de meta inválido: ' + v); return round(n, 1); };
  const sql = await getSql(); const m = await _kvMetas();
  let mens = null;
  if (Array.isArray(mensal) && mensal.length === 12) { mens = mensal.map(v => round(Math.max(0, Number(v) || 0)));
    const t = mens.reduce((x, y) => x + y, 0); if (t > 0 && Math.abs(t - fat) > Math.max(1, fat * 0.005)) mens = mens.map(v => round(v / t * fat)); } // a soma dos meses sempre fecha o ano
  const mot = motores && typeof motores === 'object' ? Object.fromEntries(['pessoas', 'projetos', 'produtos'].map(k => [k, motores[k] === '' || motores[k] == null ? null : round(Number(motores[k]) || 0)])) : (m.por_ano?.[a]?.motores || null);
  m.por_ano = { ...(m.por_ano || {}), [a]: { faturamento: round(fat), margem_pct: round(mg, 1), margem_ebitda_pct: opt(margem_ebitda_pct, -100, 100), recorrencia_pct: opt(recorrencia_pct, 0, 100),
    crescimento_pct: crescimento_pct === '' || crescimento_pct == null ? null : round(Number(crescimento_pct) || 0, 1), motores: mot, mensal: mens, caixa_minimo: caixa_minimo === '' || caixa_minimo == null ? null : round(Number(caixa_minimo) || 0), fonte: fonte || 'manual', observacao: observacao || null, atualizado_em: new Date().toISOString() } };
  if (a === _hojeBR().substring(0, 4)) { m.anual = round(fat); m.mensal = round(fat / 12); m.margem_pct = round(mg, 1); } // mesma meta nas barras do Dashboard LIVE
  await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('atx:metas', ${JSON.stringify(m)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
  try { _resCache.clear(); } catch (_) {} // v3.123: metas novas aparecem já nos cartões do resultado
  return { metas: m.por_ano[a], ano: a };
}
// v3.131: leitura do cadastro + realizado mês a mês (QuickBooks) e sugestões (orçamento do QuickBooks e histórico)
async function metasEmpresaLer({ ano, metodo } = {}) {
  const a = parseInt(ano) || parseInt(_hojeBR()), m = await _metasComPadrao([a]), hoje = _hojeBR();
  const cad = m.por_ano?.[String(a)] || null;
  const out = { ano: a, metas: cad && !cad.padrao ? cad : null, meta_padrao: cad?.padrao ? cad : null, padrao: m.padrao_efetivo, todos_anos: m.por_ano || {}, realizado: null, sugestoes: {}, erros: [] };
  // v3.297: ano anterior ainda EM CURSO (planejar 2027 em out/2026) — antes era tratado como ano fechado: a sazonalidade saía
  // com nov/dez = 0 (meta mês a mês zerada) e o crescimento era medido sobre o acumulado parcial (≈60% em vez de 25%)
  const anoAtual = parseInt(hoje), antParcial = a - 1 >= anoAtual, anoSaz = antParcial ? anoAtual - 1 : a - 1;
  const [rA, rP, orc, rS] = await Promise.allSettled([
    a <= parseInt(hoje) ? resultadoKpis({ data_inicio: `${a}-01-01`, data_fim: `${a}-12-31`, metodo }) : Promise.resolve(null),
    a - 1 <= anoAtual ? resultadoKpis({ data_inicio: `${a - 1}-01-01`, data_fim: `${a - 1}-12-31`, metodo }) : Promise.resolve(null),
    Promise.race([orcamentoConsolidado({ ano: a }), new Promise((_, r) => setTimeout(() => r(new Error('orçamento não respondeu')), 9000))]),
    antParcial ? resultadoKpis({ data_inicio: `${anoSaz}-01-01`, data_fim: `${anoSaz}-12-31`, metodo }) : Promise.resolve(null),
  ]);
  const mesesDe = (R, ano) => { const mm = Array(12).fill(null); (R?.resultado?.mensal || []).forEach(x => { if (parseInt(x.mes) === ano) mm[parseInt(x.mes.substring(5, 7)) - 1] = { faturamento: x.faturamento, lucro: x.lucro_liquido, margem: x.margem_liquida_pct }; }); return mm; };
  if (rA.status === 'fulfilled' && rA.value) out.realizado = { mensal: mesesDe(rA.value, a), ano: rA.value.resultado?.periodo_res || null };
  else if (rA.status === 'rejected') out.erros.push('Realizado: ' + rA.reason?.message);
  if (rP.status === 'fulfilled' && rP.value) { const P = rP.value.resultado?.periodo_res, mm = mesesDe(rP.value, a - 1);
    out.ano_anterior = { faturamento: P?.faturamento ?? null, margem_pct: P?.margem_liquida_pct ?? null, margem_ebitda_pct: P?.margem_ebitda_pct ?? null, mensal: mm.map(x => x?.faturamento ?? null) };
    if (antParcial) { // base do crescimento = meta do ano anterior (cadastrada ou padrão); sem meta, o realizado anualizado
      const metaAnt = m.por_ano?.[String(a - 1)]?.faturamento, ini = Date.parse(`${a - 1}-01-01`), frac = Math.min(1, Math.max(0.05, (Date.parse(hoje) - ini + 864e5) / (Date.parse(`${a}-01-01`) - ini)));
      out.ano_anterior.realizado_parcial = out.ano_anterior.faturamento; out.ano_anterior.parcial = true;
      out.ano_anterior.faturamento = metaAnt || (out.ano_anterior.faturamento ? round(out.ano_anterior.faturamento / frac) : null);
      out.ano_anterior.base_fonte = metaAnt ? 'meta de ' + (a - 1) + ' (o ano ainda não fechou)' : 'realizado de ' + (a - 1) + ' até hoje, anualizado (o ano ainda não fechou)'; }
    else { const tot = mm.reduce((s, x) => s + (x?.faturamento || 0), 0); if (tot > 0) out.sugestoes.sazonalidade = mm.map(x => Math.round((x?.faturamento || 0) / tot * 10000) / 10000); } }
  // v3.403: receita POR MOTOR (pessoas / projetos / produtos) lançada no QuickBooks, do próprio ano e do anterior — a carga
  // QuickBooks das Metas preenche também o "Faturamento por motor" com a proporção real das contas classificadas
  try { if (qbConfigurado() && (out.realizado || out.ano_anterior)) { const token = await qbToken(), cfg = await _fv2Cfg();
    const motDe = async (ano) => { const pl = await qbPL(`${ano}-01-01`, `${ano}-12-31`, token, '', metodo); const mo = _fv2Motores(_fv2Folhas(pl).folhas, cfg, -1, _camMeses(pl)).motores; return { pessoas: round(mo.pessoas?.receita || 0), projetos: round(mo.projetos?.receita || 0), produtos: round(mo.produtos?.receita || 0) }; };
    const [mA, mP] = await Promise.allSettled([out.realizado ? motDe(a) : Promise.resolve(null), out.ano_anterior && !antParcial ? motDe(a - 1) : Promise.resolve(null)]);
    if (mA.status === 'fulfilled' && mA.value && out.realizado) out.realizado.motores = mA.value; else if (mA.status === 'rejected') out.erros.push('Motores ' + a + ': ' + mA.reason?.message);
    if (mP.status === 'fulfilled' && mP.value && out.ano_anterior) out.ano_anterior.motores = mP.value; else if (mP.status === 'rejected') out.erros.push('Motores ' + (a - 1) + ': ' + mP.reason?.message); } }
  catch (e) { out.erros.push('Motores: ' + e.message); }
  if (antParcial && !out.ano_anterior) { const metaAnt = m.por_ano?.[String(a - 1)]?.faturamento ?? null; // ano anterior também é futuro: cresce sobre a meta dele
    out.ano_anterior = { faturamento: metaAnt, margem_pct: m.por_ano?.[String(a - 1)]?.margem_pct ?? null, margem_ebitda_pct: null, mensal: Array(12).fill(null), parcial: true, base_fonte: 'meta de ' + (a - 1) }; }
  if (antParcial && rS.status === 'fulfilled' && rS.value) { const ms = mesesDe(rS.value, anoSaz), tot = ms.reduce((s, x) => s + (x?.faturamento || 0), 0);
    if (tot > 0) { out.sugestoes.sazonalidade = ms.map(x => Math.round((x?.faturamento || 0) / tot * 10000) / 10000); out.sugestoes.sazonalidade_fonte = 'meses de ' + anoSaz + ' (último ano fechado)'; } }
  if (orc.status === 'fulfilled' && orc.value) { const pt = orc.value.por_tipo || {}, mr = Array(12).fill(0), md = Array(12).fill(0);
    Object.entries(pt.receita?.meses || {}).forEach(([k, v]) => { if (parseInt(k) === a) mr[parseInt(k.substring(5, 7)) - 1] += v.orcado || 0; });
    Object.entries(pt.despesa?.meses || {}).forEach(([k, v]) => { if (parseInt(k) === a) md[parseInt(k.substring(5, 7)) - 1] += Math.abs(v.orcado || 0); });
    const R = mr.reduce((x, y) => x + y, 0), D = md.reduce((x, y) => x + y, 0);
    if (R > 0) out.sugestoes.orcamento = { nome: orc.value.budget_nome || 'Orçamento do QuickBooks', faturamento: round(R), margem_pct: Math.round((R - D) / R * 1000) / 10, mensal: mr.map(v => round(v)) }; }
  return { metas_cadastro: out };
}
async function metasEmpresaStatus({ ano, com_crm = true, _forcar = false, metodo = null } = {}) {
  const hoje = _hojeBR(), anoAtual = parseInt(hoje), a = parseInt(ano) || anoAtual;
  const m = await _metasComPadrao([a]).catch(() => ({}));
  const def = m.por_ano?.[String(a)] || null;
  const metaFat = def?.faturamento ?? null;
  const metaMg = def?.margem_pct ?? null;
  const out = { ano: a, situacao: a < anoAtual ? 'encerrado' : a === anoAtual ? 'em_curso' : 'futuro',
    meta: { faturamento: metaFat, margem_pct: metaMg, definida: !!def?.faturamento, padrao: !!def?.padrao, fonte: def?.fonte || null },
    realizado: null, faturamento: null, margem: null, crm: null, erros: [] };
  // fração do ano decorrida (para o ritmo esperado)
  const ini = Date.UTC(a, 0, 1), fim = Date.UTC(a + 1, 0, 1), agora = Date.UTC(anoAtual, parseInt(hoje.substring(5, 7)) - 1, parseInt(hoje.substring(8, 10)) + 1);
  const frac = Math.max(0, Math.min(1, (agora - ini) / (fim - ini)));
  out.fracao_ano = Math.round(frac * 1000) / 10;
  const [res, crm] = await Promise.allSettled([
    a > anoAtual ? Promise.resolve(null) : resultadoKpis({ data_inicio: `${a}-01-01`, data_fim: `${a}-12-31`, _forcar, metodo }),
    com_crm && process.env.HUBSPOT_TOKEN && out.situacao !== 'encerrado' ? _crmPipelineAno(a) : Promise.resolve(null),
  ]);
  const R = res.status === 'fulfilled' ? res.value?.resultado : null; if (res.status === 'rejected') out.erros.push('QuickBooks: ' + res.reason?.message);
  const P = R?.periodo_res;
  const real = a > anoAtual ? 0 : P ? P.faturamento : null;
  out.realizado = P ? { faturamento: P.faturamento, lucro_liquido: P.lucro_liquido, margem_pct: P.margem_liquida_pct } : (a > anoAtual ? { faturamento: 0, lucro_liquido: 0, margem_pct: null } : null);
  if (R?.erros?.length) out.erros.push(...R.erros);
  if (metaFat && real != null) {
    // v3.232: com meta mês a mês cadastrada, o "esperado até hoje" segue essa distribuição (meses fechados + fração do mês
    // atual) — o mesmo critério do Dashboard/LIVE/fv2; sem ela, continua proporcional aos dias do ano
    let fracMeta = frac;
    const mens = Array.isArray(def?.mensal) && def.mensal.length === 12 && def.mensal.some(v => Number(v) > 0) ? def.mensal.map(v => Number(v) || 0) : null;
    if (mens && a === anoAtual) { const mi = parseInt(hoje.substring(5, 7)) - 1, dia = parseInt(hoje.substring(8, 10)), dm = new Date(a, mi + 1, 0).getDate();
      const tot = mens.reduce((x, y) => x + y, 0); if (tot > 0) fracMeta = (mens.slice(0, mi).reduce((x, y) => x + y, 0) + mens[mi] * dia / dm) / tot; }
    else if (mens && a < anoAtual) fracMeta = 1;
    const esperado = metaFat * fracMeta, falta = Math.max(0, metaFat - real);
    const ritmo = esperado > 0 ? real / esperado : null;
    const projecao = fracMeta > 0.05 && a === anoAtual ? real / fracMeta : null;
    out.faturamento = { meta: metaFat, realizado: real, pct_atingido: Math.round(real / metaFat * 1000) / 10, esperado_ate_hoje: round(esperado), fracao_meta: Math.round(fracMeta * 1000) / 10, fracao_pela_meta_mensal: fracMeta !== frac, // v3.294
      falta: round(falta), ritmo_pct: ritmo != null ? Math.round(ritmo * 1000) / 10 : null, projecao_fechamento: projecao != null ? round(projecao) : null,
      meses_restantes: a === anoAtual ? 12 - parseInt(hoje.substring(5, 7)) + 1 : a > anoAtual ? 12 : 0,
      semaforo: out.situacao === 'futuro' ? 'cinza' : real >= metaFat ? 'verde' : ritmo == null ? 'cinza' : ritmo >= 1 ? 'verde' : ritmo >= 0.85 ? 'amarelo' : 'vermelho' };
    out.faturamento.por_mes_necessario = out.faturamento.meses_restantes ? round(falta / out.faturamento.meses_restantes) : null;
  }
  if (metaMg != null) {
    const mg = out.realizado?.margem_pct;
    out.margem = { meta_pct: metaMg, realizado_pct: mg ?? null, diferenca_pp: mg != null ? Math.round((mg - metaMg) * 10) / 10 : null,
      lucro_meta: metaFat ? round(metaFat * metaMg / 100) : null, lucro_realizado: out.realizado?.lucro_liquido ?? null,
      semaforo: _margemSem(mg, metaMg) };
  }
  if (crm.status === 'fulfilled' && crm.value) {
    out.crm = crm.value; const f = out.faturamento?.falta;
    if (f != null) { out.crm.cobre_pct_ponderado = f > 0 ? Math.round(crm.value.total_ponderado / f * 1000) / 10 : null; out.crm.cobre_pct_aberto = f > 0 ? Math.round(crm.value.total_aberto / f * 1000) / 10 : null; }
  } else if (crm.status === 'rejected') out.erros.push('CRM: ' + crm.reason?.message);
  else if (!process.env.HUBSPOT_TOKEN && out.situacao !== 'encerrado') out.crm = { indisponivel: 'HUBSPOT_TOKEN não configurado' };
  // v3.211: carteira prevista do ano (Agenda de Receitas: marcos não faturados, sustentações e receitas cadastradas)
  if (out.situacao !== 'encerrado') try { const rp = await receitasPrevistas({ meses: Math.min(36, Math.max(13, (a - anoAtual) * 12 + 13 - parseInt(hoje.substring(5, 7)))) }); /* v3.231: até dezembro do ano escolhido */ const ini = `${a}-01-01`, fimA = `${a}-12-31`;
    const L = rp.ativas.filter(o => o.data >= ini && o.data <= fimA); const soma = k => round(L.filter(o => !k || o.origem === k).reduce((t, o) => t + o.valor, 0));
    out.carteira = { prevista: soma(), marcos: soma('marco'), sustentacoes: soma('sustentacao'), avulsas: soma('manual'), qtd: L.length, qb_conferido: rp.qb_conferido };
    // v3.232: no regime de CAIXA, a fatura emitida e ainda não recebida (vence até 31/12) também é carteira — ela saiu da
    // previsão quando virou fatura e só entra no realizado quando for paga (antes não aparecia em nenhum dos dois)
    if (_met(metodo) === 'Cash' && qbConfigurado()) { try { const token = await qbToken(); const d = await qbQuery(`select * from Invoice where Balance > '0' maxresults 1000`, token);
      const fat = (d?.QueryResponse?.Invoice || []).filter(i => String(i.DueDate || i.TxnDate) <= fimA); out.carteira.faturas_a_receber = round(fat.reduce((t, i) => t + parseFloat(i.Balance || 0), 0)); out.carteira.qtd_faturas = fat.length;
      out.carteira.prevista = round(out.carteira.prevista + out.carteira.faturas_a_receber); } catch (e) { out.erros.push('Faturas a receber (carteira): ' + e.message); } }
    if (out.faturamento) { const real = Number(out.faturamento.realizado) || 0, falta = Number(out.faturamento.falta) || 0;
      out.faturamento.projecao_com_carteira = round(real + out.carteira.prevista);
      out.carteira.cobre_pct = falta > 0 ? Math.round(out.carteira.prevista / falta * 1000) / 10 : null; }
  } catch (e) { out.erros.push('Agenda de receitas: ' + e.message); }
  return { metas: out };
}
// Negócios ABERTOS no HubSpot (etapas com probabilidade entre 0 e 100%) com fechamento previsto no ano — ou sem data
async function _crmPipelineAno(ano) {
  const pip = (await crmEtapas()).pipelines || [];
  const etapas = {}; pip.forEach(p => p.etapas.forEach(e => { etapas[e.id] = { nome: e.nome, pipeline: p.nome, prob: e.probabilidade }; }));
  const abertas = Object.entries(etapas).filter(([, e]) => e.prob == null || (e.prob > 0 && e.prob < 1)).map(([id]) => id);
  if (!abertas.length) return { total_aberto: 0, total_ponderado: 0, qtd: 0, negocios: [], sem_data: 0 };
  const deals = (await _crmPropostas(abertas)).filter(d => !d.fechamento || parseInt(d.fechamento) === ano);
  const lista = deals.map(d => { const e = etapas[d.etapa] || {}; const p = d.probabilidade ?? e.prob ?? 0.5;
    return { id: d.id, nome: d.nome, valor: round(d.valor), fechamento: d.fechamento, etapa: e.nome || d.etapa, pipeline: e.pipeline || '', probabilidade: Math.round(p * 100), ponderado: round(d.valor * p),
      link: process.env.HUBSPOT_PORTAL_ID ? `https://app.hubspot.com/contacts/${process.env.HUBSPOT_PORTAL_ID}/record/0-3/${d.id}` : null }; })
    .sort((x, y) => y.valor - x.valor);
  return { ano, qtd: lista.length, total_aberto: round(lista.reduce((s, x) => s + x.valor, 0)), total_ponderado: round(lista.reduce((s, x) => s + x.ponderado, 0)),
    sem_data: lista.filter(x => !x.fechamento).length, sem_valor: lista.filter(x => !x.valor).length, negocios: lista.slice(0, 200) };
}
const _resCache = new Map();
async function resultadoKpis({ data_inicio = null, data_fim = null, mes = null, ano = null, _forcar = false, metodo = null } = {}) {
  const met = _met(metodo), outro = met === 'Cash' ? 'Accrual' : 'Cash';
  const hoje = _hojeBR();
  if (!data_inicio && (mes || ano)) {
    const a = parseInt(ano) || parseInt(hoje.substring(0, 4)), m = parseInt(mes) || null;
    data_inicio = m ? `${a}-${String(m).padStart(2, '0')}-01` : `${a}-01-01`;
    data_fim = m ? _fimDoMes(`${a}-${String(m).padStart(2, '0')}-01`) : `${a}-12-31`;
  }
  const ini = data_inicio || hoje.substring(0, 8) + '01';
  const fimPedido = data_fim || hoje, fim = fimPedido > hoje ? hoje : fimPedido;
  const futuro = ini > hoje;
  const anoIni = (futuro ? ini : fim).substring(0, 4) + '-01-01', anoFim = futuro ? anoIni : fim;
  const out = { qb_configurado: qbConfigurado(), metodo: met === 'Cash' ? 'caixa (cash) — DRE do QuickBooks' : 'competência (accrual) — DRE do QuickBooks', regime: met === 'Cash' ? 'caixa' : 'competência',
    periodo: { de: ini, ate: futuro ? fimPedido : fim, ate_pedido: fimPedido, futuro, parcial: fimPedido > hoje && !futuro },
    ano: { de: anoIni, ate: anoFim }, periodo_res: null, ano_res: null, meta_margem: null, erros: [] };
  if (!out.qb_configurado) { out.erros.push('QuickBooks não configurado'); return { resultado: out }; }
  const chave = `${ini}|${fim}|${fimPedido}|${futuro}|${met}` /* v3.231: + fim pedido — mês, trimestre e ano até hoje não se misturam */, c = _resCache.get(chave);
  if (!_forcar && c && Date.now() - c.em < 300000) return { resultado: c.v };
  const token = await qbToken();
  const comTempo = (p, ms, msg) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error(msg)), ms))]);
  // v3.119: quando o período começa no dia 1 de um mês do mesmo ano, a DRE do período sai das colunas da DRE mensal
  // do ano (mesma fonte, uma consulta a menos ao QuickBooks — menos risco de 429 deixar o cartão vazio)
  const doAno = !futuro && ini.substring(8) === '01' && ini.substring(0, 4) === anoIni.substring(0, 4);
  const [pP, pA, orc, pC, mt] = await Promise.allSettled([
    futuro || doAno ? Promise.resolve(null) : qbPL(ini, fim, token, '', met),
    // v3.114: o ano vem mês a mês (a última coluna é o total) — permite mostrar o último mês fechado e a evolução
    futuro ? Promise.resolve(null) : qbPL(anoIni, anoFim, token, '&summarize_column_by=Month', met),
    comTempo(orcamentoConsolidado({ ano: parseInt(anoIni) }), 8000, 'orçamento não respondeu em 8s'),
    // v3.114: o mesmo período pelo regime de CAIXA — quanto de receita efetivamente entrou (recebimentos)
    futuro ? Promise.resolve(null) : qbPL(ini, fim, token, '', outro), // v3.124: o mesmo período no OUTRO regime (comparação)
    _metasComPadrao([parseInt(anoIni), parseInt(ini), parseInt(fimPedido)]).catch(() => ({})),
  ]);
  const vazio = dreResumo({});
  if (doAno && pA.status === 'fulfilled' && pA.value) {
    const sub = _plColunasMeses(pA.value, ini.substring(0, 7), fim.substring(0, 7), parseInt(anoIni));
    if (sub) { out.periodo_res = dreResumo(sub); out.periodo_res_fonte = 'colunas mensais da DRE do ano'; }
    else { try { out.periodo_res = dreResumo(await qbPL(ini, fim, token, '', met)); } catch (e) { out.erros.push('DRE do período: ' + e.message); } }
  } else if (doAno && pA.status === 'rejected') {
    try { out.periodo_res = dreResumo(await qbPL(ini, fim, token, '', met)); } catch (e) { out.erros.push('DRE do período: ' + e.message); }
  } else if (pP.status === 'fulfilled') out.periodo_res = pP.value ? dreResumo(pP.value) : vazio; else out.erros.push('DRE do período: ' + pP.reason?.message);
  if (pA.status === 'fulfilled') { out.ano_res = pA.value ? dreResumo(pA.value) : vazio; out.mensal = pA.value ? dreMensalSerie(pA.value, parseInt(anoIni)) : []; }
  else out.erros.push('DRE do ano: ' + pA.reason?.message);
  if (pC.status === 'fulfilled' && pC.value) { const c = dreResumo(pC.value);
    out.periodo_outro = { regime: outro === 'Cash' ? 'caixa' : 'competência', faturamento: c.faturamento, gastos: c.gastos_totais, lucro: c.lucro_liquido, margem_pct: c.margem_liquida_pct, ebitda: c.ebitda, impostos: c.camadas?.impostos ?? null, retiradas: c.camadas?.retiradas ?? null, resultado_dono: c.camadas?.resultado_dono ?? null }; // v3.302: comparação caixa × competência
    if (outro === 'Cash') out.periodo_caixa = { receita_recebida: c.faturamento, lucro_caixa: c.lucro_liquido }; }
  // último mês FECHADO com faturamento (referência quando o mês corrente ainda não tem notas emitidas)
  { const mesH = hoje.substring(0, 7); const fech = (out.mensal || []).filter(m => m.mes < mesH && m.faturamento); out.ultimo_mes_fechado = fech.length ? fech[fech.length - 1] : null; }
  // Meta de margem: 1º a meta de lucro definida em "Metas do ano"; 2º a margem orçada do período no Orçamento Anual; senão 20%
  out.meta_margem = { pct: 20, fonte: 'meta padrão (defina em Metas do ano)' };
  const mUser = mt.status === 'fulfilled' ? mt.value?.por_ano?.[anoIni.substring(0, 4)]?.margem_pct : null;
  if (mUser != null) out.meta_margem = { pct: Number(mUser), fonte: 'meta de lucro de ' + anoIni.substring(0, 4) + (mt.value?.por_ano?.[anoIni.substring(0, 4)]?.padrao ? ' (padrão da empresa)' : ' (Metas da Empresa)') };
  else if (orc.status === 'fulfilled') {
    const pt = orc.value?.por_tipo || {}, mi = ini.substring(0, 7), mf = (futuro ? fimPedido : fim).substring(0, 7);
    const soma = t => Object.entries(pt[t]?.meses || {}).filter(([k]) => k >= mi && k <= mf).reduce((a, [, v]) => a + (v.orcado || 0), 0);
    const R = soma('receita'), D = Math.abs(soma('despesa'));
    const _mb = R > 0 ? Math.round((R - D) / R * 1000) / 10 : null; // v3.114: orçamento sem receita orçada no mês dava meta absurda (ex.: −38%)
    if (_mb != null && _mb >= -10 && _mb <= 90) out.meta_margem = { pct: _mb, fonte: 'margem orçada no Orçamento Anual (' + (orc.value.budget_nome || 'QuickBooks') + ')', receita_orcada: round(R), despesa_orcada: round(D) };
  }
  const p = out.periodo_res;
  if (p && p.margem_liquida_pct != null) {
    const m = p.margem_liquida_pct, meta = out.meta_margem.pct;
    out.semaforo_margem = _margemSem(m, meta); // v3.232: mesma regra das Metas e da Saúde
  } else out.semaforo_margem = 'cinza';
  // v3.123: METAS DO PERÍODO ao lado de cada indicador — 1º as Metas do ano (faturamento anual ÷ 12 × meses do período,
  // lucro = faturamento × % de lucro); 2º o Orçamento Anual do QuickBooks (receita e despesa orçadas nos meses do período).
  try {
    const pFim = futuro ? fimPedido : fimPedido, aRef = anoIni.substring(0, 4); // v3.297: mesmo ano da meta de margem (antes: ano do início)
    const nMeses = (parseInt(pFim.substring(0, 4)) - parseInt(ini.substring(0, 4))) * 12 + parseInt(pFim.substring(5, 7)) - parseInt(ini.substring(5, 7)) + 1;
    const mUserAno = mt.status === 'fulfilled' ? mt.value?.por_ano?.[aRef] : null;
    const pt = orc.status === 'fulfilled' ? (orc.value?.por_tipo || {}) : {}, mi = ini.substring(0, 7), mf = pFim.substring(0, 7);
    const somaO = t => Object.entries(pt[t]?.meses || {}).filter(([k]) => k >= mi && k <= mf).reduce((a, [, v]) => a + (v.orcado || 0), 0);
    const Ro = round(somaO('receita')), Do = round(Math.abs(somaO('despesa'))), nomeOrc = 'Orçamento ' + (orc.value?.budget_nome || 'QuickBooks');
    const M = { meses: nMeses, faturamento: null, gastos: null, lucro: null, margem_pct: null, fonte: {} };
    if (mUserAno?.faturamento) {
      if (Array.isArray(mUserAno.mensal) && mUserAno.mensal.length === 12 && parseInt(pFim) === parseInt(aRef)) { // v3.131: distribuição mês a mês do cadastro
        const i0 = parseInt(ini.substring(5, 7)) - 1, i1 = parseInt(pFim.substring(5, 7)) - 1; M.faturamento = round(mUserAno.mensal.slice(i0, i1 + 1).reduce((x, y) => x + (y || 0), 0));
        M.fonte.faturamento = `Metas da Empresa ${aRef} — meta mês a mês (${nMeses} ${nMeses === 1 ? 'mês' : 'meses'})`;
      } else { M.faturamento = round(mUserAno.faturamento / 12 * nMeses); M.fonte.faturamento = `${mUserAno.padrao ? 'Meta padrão da empresa (' + (mUserAno.crescimento_pct ?? 25) + '% sobre o ano anterior)' : 'Metas da Empresa'} ${aRef}: ${fmtBR(mUserAno.faturamento)} ÷ 12 × ${nMeses} ${nMeses === 1 ? 'mês' : 'meses'}`; }
      if (mUserAno.margem_ebitda_pct != null) { M.margem_ebitda_pct = mUserAno.margem_ebitda_pct; M.ebitda = round(M.faturamento * mUserAno.margem_ebitda_pct / 100); M.fonte.ebitda = `Metas da Empresa ${aRef} (margem EBITDA ${mUserAno.margem_ebitda_pct}%)`; }
      if (mUserAno.margem_pct != null) { M.margem_pct = Number(mUserAno.margem_pct); M.lucro = round(M.faturamento * M.margem_pct / 100); M.fonte.lucro = `faturamento meta × ${M.margem_pct}% (meta de lucro)`; M.fonte.margem = `Metas do ano ${aRef}`; }
    } else if (Ro > 0) { M.faturamento = Ro; M.fonte.faturamento = `${nomeOrc} — receita orçada nos meses do período`; }
    if (Do > 0) { M.gastos = Do; M.fonte.gastos = `${nomeOrc} — despesa orçada nos meses do período`; }
    else if (M.faturamento && M.lucro != null) { M.gastos = round(M.faturamento - M.lucro); M.fonte.gastos = 'faturamento meta − lucro meta'; }
    if (M.lucro == null && Ro > 0 && Do > 0) { M.lucro = round(Ro - Do); M.fonte.lucro = `${nomeOrc} — receita − despesa orçadas`; }
    if (M.margem_pct == null && M.lucro != null && M.faturamento > 0) { M.margem_pct = Math.round(M.lucro / M.faturamento * 1000) / 10; M.fonte.margem = M.fonte.lucro; }
    if (M.margem_pct == null) { M.margem_pct = out.meta_margem?.pct ?? null; M.fonte.margem = out.meta_margem?.fonte; }
    // mês em curso: quanto do período já passou (para o "esperado até hoje" na barra)
    if (out.periodo.parcial || (!futuro && fimPedido >= hoje && ini <= hoje)) {
      const dIni = Date.parse(ini + 'T00:00:00Z'), dFim = Date.parse(fimPedido + 'T00:00:00Z'), dH = Date.parse(hoje + 'T00:00:00Z');
      M.fracao_decorrida = Math.max(0, Math.min(1, (dH - dIni + 86400000) / (dFim - dIni + 86400000)));
    }
    out.metas_periodo = M;
  } catch (e) { out.metas_periodo = null; }
  if (!out.erros.length) _resCache.set(chave, { em: Date.now(), v: out });
  return { resultado: out };
}
function _fimDoMes(d) { const a = parseInt(d.substring(0, 4)), m = parseInt(d.substring(5, 7)); return `${a}-${String(m).padStart(2, '0')}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`; }

function round(n, casas = 2) {
  const mult = Math.pow(10, casas);
  return Math.round(n * mult) / mult;
}

// ═══════════════════════════════════════════════════════════════════════════
// 10. CONCILIAÇÃO BANCÁRIA
// ═══════════════════════════════════════════════════════════════════════════
//
// Estratégia: para cada lançamento REAL (QB ou simulado) no período, procurar
// uma referência compatível em (a) despesas programadas pendentes, (b) AR do QB.
// Score baseado em valor (peso 0.6) + data (peso 0.3) + descrição similar (0.1).
// Lançamentos já aprovados não voltam à lista. Status: sugestao | aprovada | rejeitada.

// ═══ v1.94: ALERTA DIÁRIO DE PENDÊNCIAS DO FATURAMENTO ═══
// Dois pontos de atenção que travam o recebimento:
//  1. Termo na coluna "pagamento" sem a confirmação de que as notas estão no portal da CPFL
//  2. Termo parado em "envio de NF" há mais de 5 dias
async function alertaPendenciasFaturamento({ forcar = false, para, dias_limite_envio_nf = 5 } = {}) {
  let p;
  try {
    const mod = await import('./faturamento.js');
    // a função é interna ao módulo; chamamos pela própria API para não duplicar a regra
    const r = await fetch(`${_baseUrlInterna()}/api/faturamento`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'status_pendencias', payload: { dias_limite_envio_nf } }),
    });
    p = await r.json();
    if (!p.success) throw new Error(p.error || 'falha ao ler pendências');
  } catch (e) { return { erro: 'Não consegui ler as pendências do faturamento: ' + e.message }; }

  if (!p.deve_alertar && !forcar) {
    return { ...p, enviado: false, motivo: 'Nenhuma pendência — todos os termos em pagamento estão confirmados e nenhum parado em envio de NF.' };
  }

  const destino = para || process.env.RELATORIO_PAGAMENTOS_PARA || 'financeiro@atlanteam.com.br, contato@atlanteam.com.br';
  const fmtV = v => (v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dt = d => d ? String(d).substring(0, 10).split('-').reverse().join('/') : '—';
  const semConf = p.sem_confirmacao_cpfl || [];
  const parados = p.parados_envio_nf || [];
  const totalSemConf = semConf.reduce((s, t) => s + (t.valor || 0), 0);
  const totalParados = parados.reduce((s, t) => s + (t.valor || 0), 0);

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="font-family:Arial,Helvetica,sans-serif;color:#1c2333;">
  <div style="max-width:660px;margin:0 auto;">
    <div style="border-bottom:3px solid #1A3A8F;padding:14px 0 10px;">
      <div style="font-size:18px;font-weight:bold;color:#1A3A8F;">Pendências do faturamento</div>
      <div style="font-size:12px;color:#5a6478;margin-top:3px;">${new Date().toLocaleDateString('pt-BR')} · ${p.resumo}</div>
    </div>

    ${semConf.length ? `
    <div style="margin-top:16px;">
      <div style="font-size:14px;font-weight:bold;color:#D64545;">⚠ Sem confirmação no sistema da CPFL (${semConf.length})</div>
      <div style="font-size:12px;color:#5a6478;margin:4px 0 8px;">Termos na coluna <b>pagamento</b> cujas notas ainda não foram confirmadas como entregues e aprovadas no portal de fornecedores. Total: <b>${fmtV(totalSemConf)}</b></div>
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <tr style="background:#1A3A8F;color:#fff;">
          ${['TERMO','CLIENTE','PERÍODO','VALOR','EM PAGAMENTO DESDE'].map(h => `<th style="padding:6px 8px;text-align:left;font-size:10.5px;">${h}</th>`).join('')}
        </tr>
        ${semConf.map(t => `<tr style="border-bottom:1px solid #d7dce8;">
          <td style="padding:6px 8px;">${t.numero || t.id}</td>
          <td style="padding:6px 8px;">${t.cliente || '—'}</td>
          <td style="padding:6px 8px;">${t.periodo || '—'}</td>
          <td style="padding:6px 8px;">${fmtV(t.valor)}</td>
          <td style="padding:6px 8px;">${dt(t.desde)}</td></tr>`).join('')}
      </table>
    </div>` : ''}

    ${parados.length ? `
    <div style="margin-top:18px;">
      <div style="font-size:14px;font-weight:bold;color:#E0A422;">⏱ Parados em envio de NF há mais de ${p.limite_envio_nf} dias (${parados.length})</div>
      <div style="font-size:12px;color:#5a6478;margin:4px 0 8px;">Total: <b>${fmtV(totalParados)}</b></div>
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <tr style="background:#E0A422;color:#fff;">
          ${['TERMO','CLIENTE','PERÍODO','VALOR','PARADO HÁ'].map(h => `<th style="padding:6px 8px;text-align:left;font-size:10.5px;">${h}</th>`).join('')}
        </tr>
        ${parados.map(t => `<tr style="border-bottom:1px solid #d7dce8;">
          <td style="padding:6px 8px;">${t.numero || t.id}</td>
          <td style="padding:6px 8px;">${t.cliente || '—'}</td>
          <td style="padding:6px 8px;">${t.periodo || '—'}</td>
          <td style="padding:6px 8px;">${fmtV(t.valor)}</td>
          <td style="padding:6px 8px;"><b style="color:#D64545;">${t.dias_parado} dias</b> (desde ${dt(t.desde)})</td></tr>`).join('')}
      </table>
    </div>` : ''}

    <div style="border-top:1px solid #d7dce8;margin-top:20px;padding-top:10px;font-size:11px;color:#8a93a8;">
      Atlantyx OS · alerta diário de pendências do faturamento. Marque a confirmação da CPFL no card do termo, no Kanban de Faturamento.
    </div>
  </div></body></html>`;

  const assunto = `Faturamento: ${semConf.length} sem confirmação CPFL${parados.length ? ` · ${parados.length} parado(s) em envio de NF` : ''}`;
  try {
    const r = await enviarEmailGmail({ para: destino, assunto, html });
    return { ...p, enviado: true, para: destino, detalhe_envio: r };
  } catch (e) { return { ...p, enviado: false, erro_envio: e.message, para: destino }; }
}
function _baseUrlInterna() {
  const b = process.env.MEDIA_PUBLIC_BASE || process.env.VERCEL_PROJECT_PRODUCTION_URL || '';
  if (!b) return 'http://localhost:3000';
  return b.startsWith('http') ? b.replace(/\/$/, '') : `https://${b}`;
}

// ═══ v1.91: ALERTA DE TERMOS OBRIGATÓRIOS DO MÊS ═══
// Todo mês, até o dia 10, estes termos precisam estar lançados no kanban de faturamento.
// Se pelo menos um faltar, sai e-mail para o financeiro.
const TERMOS_OBRIGATORIOS_PADRAO = [
  'Termo de sustentação bigdata atlanteam',
  'Termo sustentação xplann',
  'Termo anaplan',
  'Termo projeto cadastro',
  'Termo projeto Motriz',
];

// Similaridade por palavras — os nomes no sistema nunca vêm exatamente iguais
function _normTermo(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
const _STOP_TERMO = new Set(['termo','de','do','da','projeto','sustentacao','contrato','medicao','parcela']);
function _similaridadeTermo(alvo, candidato) {
  const pa = _normTermo(alvo).split(' ').filter(w => w.length > 2);
  const pc = _normTermo(candidato).split(' ').filter(w => w.length > 2);
  if (!pa.length || !pc.length) return 0;
  // as palavras que identificam de fato (bigdata, xplann, anaplan, cadastro, motriz)
  const chaves = pa.filter(w => !_STOP_TERMO.has(w));
  const usar = chaves.length ? chaves : pa;
  let achou = 0;
  usar.forEach(w => { if (pc.some(c => c === w || c.includes(w) || w.includes(c))) achou++; });
  return Math.round((achou / usar.length) * 100) / 100;
}

async function verificarTermosDoMes({ mes, ano, nomes, dia_inicio = 5, limite_dia = 10, score_min = 0.6 } = {}) {
  const sql = await getSql();
  const hoje = new Date();
  const m = parseInt(mes) || (hoje.getMonth() + 1);
  const a = parseInt(ano) || hoje.getFullYear();
  const ini = `${a}-${String(m).padStart(2,'0')}-01`;
  const fim = `${a}-${String(m).padStart(2,'0')}-${String(new Date(a, m, 0).getDate()).padStart(2,'0')}`;

  // Lista configurável (guardada em app_config)
  let obrigatorios = Array.isArray(nomes) && nomes.length ? nomes : null;
  if (!obrigatorios) {
    try {
      const c = await configAppGet({ chave: 'termos_obrigatorios' });
      obrigatorios = Array.isArray(c.valor) && c.valor.length ? c.valor : TERMOS_OBRIGATORIOS_PADRAO;
    } catch { obrigatorios = TERMOS_OBRIGATORIOS_PADRAO; }
  }

  // Termos lançados no mês — pela data de criação OU pelo período de medição
  let lancados = [];
  try {
    lancados = await sql`SELECT id, numero_termo, projeto, contratante, periodo_medicao, status,
        valor_total_termo, criado_em, data_termo
      FROM termos_faturamento
      WHERE (COALESCE(data_termo, (criado_em AT TIME ZONE 'America/Sao_Paulo')::date) BETWEEN ${ini}::date AND ${fim}::date)
         OR (periodo_medicao ILIKE ${'%' + String(m).padStart(2,'0') + '/' + a + '%'})
      ORDER BY criado_em DESC`;
  } catch (e) { return { erro: 'Não consegui ler o kanban de faturamento: ' + e.message }; }

  const encontrados = [], faltando = [];
  obrigatorios.forEach(nome => {
    let melhor = null;
    lancados.forEach(t => {
      const texto = [t.numero_termo, t.projeto, t.contratante].filter(Boolean).join(' ');
      const s = _similaridadeTermo(nome, texto);
      if (s >= score_min && (!melhor || s > melhor.score)) {
        melhor = { score: s, termo_id: t.id, encontrado_como: texto.substring(0, 70),
          status: t.status, valor: num(t.valor_total_termo),
          criado_em: t.criado_em ? String(t.criado_em).substring(0,10) : null };
      }
    });
    if (melhor) encontrados.push({ nome, ...melhor });
    else faltando.push({ nome });
  });

  // v1.92: o alerta só sai na JANELA entre os dias 5 e 10. Antes do dia 5 é cedo — o mês
  // mal começou e o termo pode estar sendo preparado; depois do dia 10 o prazo já passou
  // e o aviso diário viraria ruído.
  const diaHoje = hoje.getDate();
  const naJanela = diaHoje >= dia_inicio && diaHoje <= limite_dia;
  const prazoVencido = diaHoje > limite_dia; // v3.84: era usado sem existir (termos_verificar dava 500)
  return {
    periodo: { mes: m, ano: a, de: ini, ate: fim },
    obrigatorios, total: obrigatorios.length,
    encontrados, faltando,
    total_lancados_no_mes: lancados.length,
    janela_envio: { de: dia_inicio, ate: limite_dia, continua_apos: true },
    na_janela: naJanela,
    prazo_vencido: prazoVencido,
    dias_de_atraso: prazoVencido ? diaHoje - limite_dia : 0,
    dentro_do_prazo: diaHoje <= limite_dia,
    dia_inicio, dia_limite: limite_dia, dia_hoje: diaHoje,
    deve_alertar: faltando.length > 0,
    resumo: faltando.length
      ? `${faltando.length} de ${obrigatorios.length} termo(s) ainda não lançado(s) no mês ${String(m).padStart(2,'0')}/${a}.`
      : `Todos os ${obrigatorios.length} termos obrigatórios estão lançados em ${String(m).padStart(2,'0')}/${a}.`,
  };
}

async function alertaTermosDoMes({ forcar = false, para, mes, ano } = {}) {
  const v = await verificarTermosDoMes({ mes, ano });
  if (v.erro) return v;
  if (!v.deve_alertar && !forcar) return { ...v, enviado: false, motivo: 'Todos os termos estão lançados — nenhum alerta necessário.' };
  // v3.237: depois do dia limite o alerta CONTINUA (vira "ATRASADO") — antes parava no dia 10 e a escalada nunca saía;
  // fora do prazo só em dia útil
  const _dsp = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' })).getDay();
  if (!forcar && v.dia_hoje > v.dia_limite && (_dsp === 0 || _dsp === 6)) return { ...v, enviado: false, motivo: 'Fim de semana — o alerta de termos atrasados volta no próximo dia útil.' };
  if (v.dia_hoje < v.dia_inicio && !forcar) {
    return { ...v, enviado: false,
      motivo: `Hoje é dia ${v.dia_hoje}. O alerta começa no dia ${v.dia_inicio} — antes disso é cedo, os termos ainda estão sendo preparados.` };
  }

  const mesTxt = `${String(v.periodo.mes).padStart(2,'0')}/${v.periodo.ano}`;
  const destino = para || process.env.RELATORIO_PAGAMENTOS_PARA || 'financeiro@atlanteam.com.br, contato@atlanteam.com.br';
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="font-family:Arial,Helvetica,sans-serif;color:#1c2333;">
  <div style="max-width:640px;margin:0 auto;">
    <div style="border-bottom:3px solid #D64545;padding:14px 0 10px;">
      <div style="font-size:18px;font-weight:bold;color:#D64545;">${v.prazo_vencido ? '🔴 ATRASADO · ' : '⚠ '}Termos de faturamento pendentes — ${mesTxt}</div>
      <div style="font-size:12px;color:#5a6478;margin-top:3px;">${v.prazo_vencido
        ? `<b style="color:#D64545;">Prazo vencido há ${v.dias_de_atraso} dia(s)</b> — o limite era o dia ${v.dia_limite}. O faturamento do mês depende disso.`
        : `Prazo até o dia ${v.dia_limite} · hoje é dia ${v.dia_hoje} · faltam ${v.dia_limite - v.dia_hoje} dia(s)`}</div>
    </div>
    <p style="font-size:14px;line-height:1.6;">${v.resumo}</p>
    <div style="background:#FDECEC;border:1px solid #D64545;border-radius:8px;padding:12px;margin:14px 0;">
      <div style="font-weight:bold;font-size:13px;margin-bottom:7px;">Não lançados no kanban:</div>
      ${v.faltando.map(x => `<div style="font-size:13px;padding:3px 0;">• ${x.nome}</div>`).join('')}
    </div>
    ${v.encontrados.length ? `<div style="background:#EAF7F1;border:1px solid #1FB287;border-radius:8px;padding:12px;margin:14px 0;">
      <div style="font-weight:bold;font-size:13px;margin-bottom:7px;">Já lançados:</div>
      ${v.encontrados.map(x => `<div style="font-size:12.5px;padding:3px 0;">✓ ${x.nome}<br><span style="color:#5a6478;font-size:11px;">encontrado como "${x.encontrado_como}" · ${x.status}${x.valor ? ' · ' + x.valor.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}) : ''}</span></div>`).join('')}
    </div>` : ''}
    <p style="font-size:12.5px;color:#5a6478;line-height:1.6;">
      ${v.total_lancados_no_mes} termo(s) lançado(s) no mês no total. A busca é por semelhança de nome — se algum termo foi lançado com nome muito diferente, pode não ter sido reconhecido.
    </p>
    <div style="border-top:1px solid #d7dce8;margin-top:18px;padding-top:10px;font-size:11px;color:#8a93a8;">
      Atlantyx OS · alerta automático de termos obrigatórios
    </div>
  </div></body></html>`;

  try {
    const r = await enviarEmailGmail({ para: destino, assunto: v.prazo_vencido
        ? `🔴 ATRASADO há ${v.dias_de_atraso} dia(s): ${v.faltando.length} termo(s) de faturamento — ${mesTxt}`
        : `⚠ ${v.faltando.length} termo(s) de faturamento pendente(s) — ${mesTxt}`, html });
    return { ...v, enviado: true, para: destino, detalhe_envio: r };
  } catch (e) {
    return { ...v, enviado: false, erro_envio: e.message, para: destino };
  }
}

// ═══ v2.25: CONCILIAÇÃO NOTA A NOTA × EXTRATO CONTÁBIL ═══
// Regra do negócio: o cliente paga cada nota individualmente, 30 dias corridos após a emissão.
// Para cada nota (termos_empresas com nf_numero/nf_valor/nf_data), procuramos no extrato do
// QuickBooks uma RECEITA do mesmo valor (±2%) numa janela de ±10 dias ao redor de emissão+30.
// Quando todas as notas de um termo casam, o termo recebe a marca "conciliado" — sem sair da
// coluna Pago: conciliado é um atributo, não uma fase.
// ═══ v2.33: CONFERÊNCIA LINHA A LINHA — extrato do sistema × razão do QuickBooks ═══
// O razão (GeneralLedger) é a fonte contábil oficial da conta. Se o saldo do sistema difere do
// QuickBooks, a diferença está em lançamentos que estão de um lado e não do outro. Esta função
// acha quais são, em vez de deixar você deduzir.
async function conferirComRazao({ conta_id, data_inicio, data_fim } = {}) {
  if (!conta_id) throw new Error('Escolha uma conta — a conferência é por conta.');
  const hoje = _hojeBR();
  const ini = data_inicio || `${hoje.substring(0, 8)}01`, fim = data_fim || hoje;
  const [razaoR, ext] = await Promise.all([
    qbRazaoConta({ conta_id, data_inicio: ini, data_fim: fim }),
    extratoConsolidado({ conta_id, data_inicio: ini, data_fim: fim, incluir_simulados: false }),
  ]);
  const razao = razaoR.razao || {};
  const linhasRazao = (razao.linhas || []).filter(l => l.valor != null && Math.abs(l.valor) > 0.001);
  const linhasSis = (ext.lancamentos || []).filter(l => l.tipo === 'entrada' || l.tipo === 'saida');
  const usadas = new Set(), casadas = [], soRazao = [], soSistema = [];
  const dias = (a, b) => Math.abs((new Date(a) - new Date(b)) / 86400000);
  for (const r of linhasRazao) {
    const tipo = r.valor > 0 ? 'entrada' : 'saida', valor = Math.abs(r.valor);
    let melhor = null;
    for (const s of linhasSis) {
      if (usadas.has(s.id) || s.tipo !== tipo) continue;
      if (Math.abs(s.valor - valor) > 0.01) continue;
      const d = dias(s.data, r.data); if (d > 2) continue;
      if (!melhor || d < melhor.d) melhor = { s, d };
    }
    if (melhor) { usadas.add(melhor.s.id); casadas.push({ razao: r, sistema: melhor.s }); }
    else soRazao.push({ data: r.data, tipo, valor, descricao: [r.nome, r.memo, r.tipo].filter(Boolean).join(' · '), doc: r.doc });
  }
  for (const s of linhasSis) if (!usadas.has(s.id)) soSistema.push({ id: s.id, data: s.data, tipo: s.tipo, valor: s.valor, descricao: s.descricao, origem: s.origem, qb_tipo: s.qb_tipo });
  const somaAssinada = arr => round(arr.reduce((a, l) => a + (l.tipo === 'entrada' ? l.valor : -l.valor), 0));
  const saldoIniSis = ext.saldo_inicial ?? null, saldoFimSis = ext.saldo_final ?? null;
  const saldoIniRz = razao.saldo_inicial_razao ?? null, saldoFimRz = razao.saldo_final_razao ?? null;
  const difFim = (saldoFimSis != null && saldoFimRz != null) ? round(saldoFimSis - saldoFimRz) : null;
  const difIni = (saldoIniSis != null && saldoIniRz != null) ? round(saldoIniSis - saldoIniRz) : null;
  const difMov = round(somaAssinada(soSistema) - somaAssinada(soRazao));
  const leitura = [];
  if (difIni != null && Math.abs(difIni) >= 1) leitura.push(`O SALDO INICIAL já difere em ${fmtBR(difIni)} (sistema ${fmtBR(saldoIniSis)} × razão ${fmtBR(saldoIniRz)}) — o problema vem de antes do período.`);
  if (soSistema.length) leitura.push(`${soSistema.length} lançamento(s) estão no sistema e NÃO no razão (${fmtBR(somaAssinada(soSistema))}) — candidatos a duplicidade ou conta errada.`);
  if (soRazao.length) leitura.push(`${soRazao.length} lançamento(s) estão no razão e NÃO no sistema (${fmtBR(somaAssinada(soRazao))}) — o sistema não está lendo esse tipo de transação.`);
  if (difFim != null) leitura.push(`Diferença no saldo final: ${fmtBR(difFim)}. ${Math.abs(difFim - (difIni || 0) - difMov) < 1 ? 'Ela se explica pelo saldo inicial + os lançamentos acima.' : `Sobra ${fmtBR(round(difFim - (difIni || 0) - difMov))} não explicada pelos lançamentos — pode ser valor diferente num lançamento que casou por data.`}`);
  return { periodo: { de: ini, ate: fim }, conta_id,
    saldos: { sistema: { inicial: saldoIniSis, final: saldoFimSis }, razao: { inicial: saldoIniRz, final: saldoFimRz }, dif_inicial: difIni, dif_final: difFim },
    casados: casadas.length, so_no_sistema: soSistema, so_no_razao: soRazao,
    resumo: { casados: casadas.length, so_sistema: soSistema.length, so_razao: soRazao.length, valor_so_sistema: somaAssinada(soSistema), valor_so_razao: somaAssinada(soRazao) },
    leitura, razao_linhas: linhasRazao.length, sistema_linhas: linhasSis.length, razao_erro: razaoR.erro || razao.erro || null };
}

// ═══ v2.60: criar Customer no QuickBooks a partir do feed de prospecção ═══
async function qbClienteCriar({ nome, contato, email, telefone, cnpj, notas } = {}) {
  if (!nome) throw new Error('nome obrigatório');
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const token = await qbToken();
  const limpo = String(nome).trim().substring(0, 100).replace(/'/g, '');
  // já existe?
  const ex = (await qbQuery(`select Id, DisplayName from Customer where DisplayName = '${limpo}' maxresults 1`, token))?.QueryResponse?.Customer?.[0];
  if (ex) return { id: ex.Id, nome: ex.DisplayName, criado: false };
  const corpo = { DisplayName: limpo, CompanyName: limpo, Notes: String(notas || 'Prospecção · criado pelo Atlantyx OS').substring(0, 3900) };
  if (contato) { const p = String(contato).trim().split(' '); corpo.GivenName = p[0]; if (p.length > 1) corpo.FamilyName = p.slice(1).join(' '); }
  if (email) corpo.PrimaryEmailAddr = { Address: email };
  if (telefone) corpo.PrimaryPhone = { FreeFormNumber: String(telefone).replace(/^55/, '+55 ') };
  if (cnpj) corpo.PrimaryTaxIdentifier = String(cnpj).replace(/[^0-9]/g, '');
  const r = await qbFetch('/customer', token, 'POST', corpo);
  return { id: r?.Customer?.Id, nome: r?.Customer?.DisplayName, criado: true };
}

// ═══ v2.95: PREVISÃO DE RECEBIMENTO DOS MARCOS — estimativas no QuickBooks ═══
// Cada marco AINDA NÃO FATURADO vira uma ESTIMATIVA (Estimate) no QuickBooks: não entra na
// contabilidade (não é receita nem contas a receber), mas o fluxo de caixa do Atlantyx a lê como
// "receita prevista". Sequência: por projeto, um marco por mês a partir do mês inicial, na ordem
// de entrega. Emissão no dia 1 do mês; recebimento previsto no dia 25 do mesmo mês.
// Quando o marco é concluído (faturado de verdade), a estimativa é fechada — sem contar duas vezes.
const PREV_TAG = 'PREVISAO-ATX';
function _dStr(v) { if (!v) return ''; if (v instanceof Date) return isNaN(v) ? '' : v.toISOString().substring(0, 10); return String(v).substring(0, 10); }   // v2.96
function _mesMais(ym, n) { const [a, m] = ym.split('-').map(Number); const d = new Date(a, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
function _diasEntre(a, b) { return Math.round((new Date(a + "T12:00:00") - new Date(b + "T12:00:00")) / 864e5); }
function _diasMais(data, n) { const d = new Date(data + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().substring(0, 10); }
async function _marcosNaoFaturados(sql, projeto_ids) {
  const rows = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente AS projeto_cliente, p.status AS projeto_status
    FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
    WHERE m.status_kanban <> 'concluido' AND m.data_pagamento IS NULL AND COALESCE(TRIM(m.nota_fiscal), '') = ''
      AND COALESCE(m.valor, 0) > 0 AND COALESCE(p.status, 'ativo') NOT IN ('cancelado', 'encerrado', 'inativo')
    ORDER BY p.nome, m.data_entrega NULLS LAST, m.criado_em`;
  return projeto_ids?.length ? rows.filter(r => projeto_ids.includes(r.projeto_id)) : rows;
}
// v3.272: MARCOS QUE ENTRAM NA RECEITA PREVISTA (Agenda de Receitas → Fluxo Detalhado, Fluxo Futuro, metas, dashboards).
// Antes só entravam os marcos ainda no Kanban de Marcos, sem data de pagamento e sem nota fiscal. Ficavam de fora:
//  • o marco CONCLUÍDO no Kanban de Marcos (termo pronto → foi para o Kanban de Faturamento) enquanto a fatura não existe no
//    QuickBooks — a receita sumia de todas as projeções até alguém emitir a fatura;
//  • o marco com DATA DE PAGAMENTO FUTURA preenchida (usada como data prevista de recebimento) — sumia como se já tivesse sido pago.
// Regra agora: entra todo marco com valor de projeto ativo, menos (a) o já pago (data de pagamento até hoje), (b) o que já virou
// fatura (termo com fatura/NF no QuickBooks, ou nota fiscal no marco — aí a fatura em aberto é que entra no "a receber") e
// (c) concluído há mais de 6 meses sem termo ligado (histórico antigo). A conferência com as faturas do QuickBooks continua
// (previsão coberta por fatura sai), então nada conta duas vezes.
// v3.274: termos (não cancelados) ainda sem marco ligado explicitamente — base para casar com o Kanban de Marcos
async function _termosParaCasar(sql, vinc) {
  const ligados = new Set(Object.values(vinc || {}).map(v => v?.termo_id).filter(Boolean).map(String));
  let rows = []; try { rows = await sql`SELECT t.id, t.projeto, t.numero_termo, t.marco_projeto, t.parcela, COALESCE(t.data_termo, t.criado_em::date) AS em,
      COALESCE(SUM(COALESCE(NULLIF(e.nf_valor, 0), e.valor_parcela)), 0) AS total
    FROM termos_faturamento t LEFT JOIN termos_empresas e ON e.termo_id = t.id
    WHERE COALESCE(t.status, '') <> 'cancelado' GROUP BY t.id ORDER BY 6`; } catch (_) { return []; }
  return rows.filter(t => !ligados.has(String(t.id))).map(t => ({ id: String(t.id), numero: t.numero_termo || t.id, p: _normDesp(t.projeto), txt: _normDesp((t.marco_projeto || '') + ' ' + (t.parcela || '')), em: _dStr(t.em), total: num(t.total) }));
}
function casarMarcosTermos(marcos, termos, nao = {}) {
  const _ok = (m, t) => !(nao[String(m.id)] || []).includes(String(t.id));   // v3.436: "não é deste termo"
  const usados = new Map(), mesmoProj = (a, b) => a && b && (a.includes(b) || b.includes(a)), perto = (v, alvo) => alvo > 0 && Math.abs(v - alvo) <= Math.max(1, alvo * 0.02);
  const pega = (m, t, motivo) => _ok(m, t) && usados.set(String(m.id), { marco_id: String(m.id), marco: m.descricao || 'Marco', projeto: m.projeto_nome, valor: num(m.valor), termo_id: t.id, termo: t.numero, motivo });
  const sobra = [];
  // v3.432: CÓDIGO DO MARCO no termo ("MP3 e MP4", "MP3/MP4", "MP5 - Classe…") casa direto, inclusive quando o nome do projeto
  // no termo é diferente do Kanban de Marcos ("Projeto Cadastro" × "Oficial_Cadastro") — basta uma palavra forte em comum.
  const _GEN = new Set(['projeto', 'projetos', 'oficial', 'fase', 'sustentacao', 'implantacao', 'servicos', 'servico', 'consultoria', 'desenvolvimento']);
  const fortes = x => String(x || '').split(' ').filter(w => w.length >= 5 && !_GEN.has(w));
  const projFraco = (a, b) => { const A = fortes(a), B = new Set(fortes(b)); return A.some(w => B.has(w)); };
  const codigos = txt => { const out = new Set(); const re = /\bmp\s*(\d{1,2}(?:\s*(?:e|,|\/|-|a)\s*(?:mp\s*)?\d{1,2})*)/g; let r; while ((r = re.exec(txt))) (r[1].match(/\d{1,2}/g) || []).forEach(n => out.add(String(+n))); return out; };
  const codMarco = m => { const r = /^\s*mp\s*(\d{1,2})\b/.exec(_normDesp(m.descricao)); return r ? String(+r[1]) : null; };
  for (const t of termos) {
    const cs = codigos(t.txt); if (!cs.size) continue;
    const L = marcos.filter(m => !usados.has(String(m.id)) && _ok(m, t) && cs.has(codMarco(m)) && (mesmoProj(_normDesp(m.projeto_nome), t.p) || projFraco(_normDesp(m.projeto_nome), t.p)));
    L.forEach(m => pega(m, t, 'código do marco (MP' + codMarco(m) + ') no termo'));
  }
  for (const t of termos) {
    const lim = t.em ? _diasMais(t.em, 60) : null;
    const cand = marcos.filter(m => !usados.has(String(m.id)) && _ok(m, t) && mesmoProj(_normDesp(m.projeto_nome), t.p) && (!lim || !m.data_entrega || _dStr(m.data_entrega) <= lim))
      .sort((x, y) => Math.abs(_diasEntre(_dStr(x.data_entrega) || t.em, t.em)) - Math.abs(_diasEntre(_dStr(y.data_entrega) || t.em, t.em)));
    const porTexto = t.txt.length >= 4 ? cand.filter(m => { const d = _normDesp(m.descricao); return d.length >= 4 && (t.txt.includes(d) || d.includes(t.txt)); }) : [];
    // v3.436: vários marcos com o MESMO texto (mensalidades "Mensalidade IA Sales…" mês a mês) — antes um termo levava TODOS;
    // agora leva só o(s) que fecha(m) o valor do termo: um de valor igual (o mais perto na data), ou todos se a soma bate.
    if (porTexto.length) { let esc = porTexto;
      if (porTexto.length > 1) { const tot = porTexto.reduce((v, m) => v + num(m.valor), 0); if (!perto(tot, t.total)) { const um = porTexto.find(m => perto(num(m.valor), t.total)); esc = [um || porTexto[0]]; } }
      esc.forEach(m => pega(m, t, 'texto do marco no termo')); continue; }
    const um = cand.find(m => perto(num(m.valor), t.total)); if (um) { pega(um, t, 'mesmo valor'); continue; }
    const c = cand.slice(0, 12); let achou = null;
    for (let mask = 1; mask < (1 << c.length) && !achou; mask++) { let n = 0, v = 0; for (let i = 0; i < c.length; i++) if (mask & (1 << i)) { n++; v += num(c[i].valor); } if (n >= 2 && n <= 4 && perto(v, t.total)) achou = c.filter((_, i) => mask & (1 << i)); }
    if (achou) { achou.forEach(m => pega(m, t, 'soma de ' + achou.length + ' marcos = valor do termo')); continue; }
    sobra.push(t);
  }
  for (const t of sobra) {                                                // termo sem marco: absorve marcos concluídos do projeto antes dele
    let resta = t.total * 1.1 || Infinity;
    for (const m of marcos) { if (usados.has(String(m.id)) || m.status_kanban !== 'concluido' || !mesmoProj(_normDesp(m.projeto_nome), t.p)) continue;
      const ref = _dStr(m.concluido_em) || _dStr(m.data_entrega); if (ref && t.em && t.em < _diasMais(ref, -30)) continue;
      if (num(m.valor) > resta) continue; resta -= num(m.valor); pega(m, t, 'marco concluído e termo do projeto emitido depois'); }
  }
  return usados;
}
async function _marcosParaReceita(sql) {
  const hoje = _hojeBR();
  const rows = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente AS projeto_cliente, p.status AS projeto_status
    FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
    WHERE COALESCE(m.valor, 0) > 0 AND COALESCE(p.status, 'ativo') NOT IN ('cancelado', 'encerrado', 'inativo')
    ORDER BY p.nome, m.data_entrega NULLS LAST, m.criado_em`;
  let vinc = {}; try { const kv = await sql`SELECT value FROM kv_store WHERE key = 'fin:marco_termo'`; vinc = (typeof kv[0]?.value === 'string' ? JSON.parse(kv[0].value) : kv[0]?.value) || {}; } catch (_) {}
  const termoIds = [...new Set(Object.values(vinc).map(v => v?.termo_id).filter(Boolean).map(String))];
  const faturado = {};
  if (termoIds.length) try { (await sql`SELECT termo_id, qb_invoice_id, nf_numero, pagamento_status FROM termos_empresas WHERE termo_id = ANY(${termoIds})`)
    .forEach(e => { const t = String(e.termo_id); faturado[t] = faturado[t] || { fat: false, pago: false }; if (e.qb_invoice_id || String(e.nf_numero || '').trim()) faturado[t].fat = true; if (e.pagamento_status === 'pago') faturado[t].pago = true; }); } catch (_) {}
  const seisMeses = _addMesesData(hoje, -6), out = [];
  // v3.274: um marco do Kanban de Marcos que JÁ está num termo do Kanban de Faturamento não pode contar de novo.
  // Ligação explícita (Gerar termo) resolve direto; termos sem ligação são casados com os marcos do mesmo projeto
  // por (1) texto do marco no termo, (2) valor igual (±2%), (3) soma de até 4 marcos = valor do termo,
  // (4) marco concluído + termo do projeto emitido depois da conclusão e ainda sem marco.
  let nao = {}; try { nao = (await _kvFin2('fin:marco_termo_nao')) || {}; } catch (_) {}
  const noTermo = casarMarcosTermos(rows, await _termosParaCasar(sql, vinc), nao); const fora = [];   // v3.436: o que saiu e por quê
  const sai = (m, motivo, extra = {}) => fora.push({ id: String(m.id), projeto: m.projeto_nome, cliente: m.projeto_cliente, descricao: m.descricao || 'Marco', valor: num(m.valor), data: _dStr(m.data_entrega) || _dStr(m.previsao_recebimento) || null, motivo, ...extra });
  for (const m of rows) {
    const tid = vinc[m.id]?.termo_id ? String(vinc[m.id].termo_id) : null, f = tid ? faturado[tid] : null;
    if (tid) { sai(m, 'ligado ao termo ' + (vinc[m.id].numero || tid), { termo_id: tid, ligado: true }); continue; }   // virou termo → entra pelo TERMO
    if (f && (f.fat || f.pago)) continue;
    if (noTermo.has(String(m.id))) { const x = noTermo.get(String(m.id)); sai(m, 'casado com o termo ' + x.termo + ' (' + x.motivo + ')', { termo_id: x.termo_id, automatico: true }); continue; }   // v3.274
    if (m.data_pagamento && _dStr(m.data_pagamento) <= hoje) { sai(m, 'data de pagamento ' + _dStr(m.data_pagamento) + ' já passou (marco dado como pago)'); continue; }
    if (String(m.nota_fiscal || '').trim()) { sai(m, 'nota fiscal ' + m.nota_fiscal + ' informada no marco (entra pela fatura)'); continue; }
    if (m.status_kanban === 'concluido') { const ref = _dStr(m.concluido_em) || _dStr(m.data_entrega); if (ref && ref < seisMeses) { sai(m, 'concluído há mais de 6 meses'); continue; } }
    m._situacao = m.status_kanban === 'concluido' ? 'concluído no Kanban de Marcos, ainda sem termo' : null;
    out.push(m);
  }
  out.no_termo = [...noTermo.values()]; out.fora = fora; out.nao = nao;
  return out;
}
// v3.273: TERMOS NO KANBAN DE FATURAMENTO que ainda não viraram fatura no QuickBooks — receita prevista por empresa do termo.
// Com fatura no QuickBooks (qb_invoice_id), a fatura em aberto é que conta (A Receber); pago/concluído/cancelado sai.
// v3.450: COMPETÊNCIA do termo (mês do serviço) = período de medição, senão a data do termo — a data na agenda é a do
// RECEBIMENTO (termo + 35 dias), que cai no mês seguinte e fazia o termo de novembro "comer" a mensalidade de dezembro
const _MES_N = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
function _rpCompet(r) {
  const p = String(r.periodo_medicao || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let m = p.match(/(\d{4})-(\d{1,2})/); if (m) return m[1] + '-' + m[2].padStart(2, '0');
  m = p.match(/\b(\d{1,2})\s*\/\s*(\d{4}|\d{2})\b/); if (m && +m[1] >= 1 && +m[1] <= 12) return (m[2].length === 2 ? '20' + m[2] : m[2]) + '-' + m[1].padStart(2, '0');
  m = p.match(/\b(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?\s*(?:de\s*)?\/?\s*(\d{4}|\d{2})\b/); if (m) return (m[2].length === 2 ? '20' + m[2] : m[2]) + '-' + String(_MES_N[m[1]]).padStart(2, '0');
  const b = _dStr(r.data_termo) || _dStr(r.criado_em); return b ? b.substring(0, 7) : null;
}
async function _termosParaReceita(sql) {
  // v3.444: LEFT JOIN — termo sem empresas no rateio (ou com a única empresa sem valor) entra pelo valor total do termo;
  // antes ele simplesmente não aparecia na agenda
  const rows = (await sql`SELECT t.*, COALESCE(e.id::text, 't' || t.id::text) AS emp_id, e.empresa, e.valor_parcela, e.nf_valor, e.nf_numero, e.qb_invoice_id, e.pagamento_status AS emp_pag,
      (SELECT COUNT(*) FROM termos_empresas x WHERE x.termo_id = t.id)::int AS n_emp
    FROM termos_faturamento t LEFT JOIN termos_empresas e ON e.termo_id = t.id
    WHERE COALESCE(t.status, '') NOT IN ('pago', 'cancelado', 'concluido') AND COALESCE(t.pagamento_status, 'pendente') <> 'pago'
      AND e.qb_invoice_id IS NULL AND COALESCE(e.pagamento_status, 'pendente') <> 'pago'`);
  return rows.map(r => { let valor = num(r.nf_valor) > 0 ? num(r.nf_valor) : num(r.valor_parcela); if (!(valor > 0) && Number(r.n_emp) <= 1 && num(r.valor_total_termo) > 0) valor = num(r.valor_total_termo); const base = _dStr(r.data_termo) || _dStr(r.criado_em);
    const prev = _dStr(r.cpfl_previsao_pagamento);
    return { ...r, valor, competencia: _rpCompet(r), data: prev || (base ? _diasMais(base, 35) : null), base_data: prev ? 'previsão de pagamento confirmada' : base ? 'termo de ' + base.split('-').reverse().join('/') + ' + 35 dias' : 'termo sem data' }; })
    .filter(r => r.valor > 0);
}
async function _qbClientePrevisao(nome, token, cache) {
  const alvo = String(nome || '').trim(); if (!alvo) return null;
  if (cache[alvo] !== undefined) return cache[alvo];
  const esc = alvo.replace(/'/g, "\\'");
  let c = (await qbQuery(`select Id, DisplayName from Customer where DisplayName = '${esc}' maxresults 1`, token))?.QueryResponse?.Customer?.[0];
  if (!c) c = (await qbQuery(`select Id, DisplayName from Customer where DisplayName like '%${esc}%' and Active = true maxresults 5`, token))?.QueryResponse?.Customer?.sort((a, b) => a.DisplayName.length - b.DisplayName.length)?.[0];
  cache[alvo] = c ? { id: c.Id, nome: c.DisplayName, existe: true } : { id: null, nome: alvo, existe: false };
  return cache[alvo];
}
async function _qbItemPrevisao(token) {
  const nomeEnv = process.env.QB_DEFAULT_ITEM_NAME;
  let it = nomeEnv ? (await qbQuery(`select Id, Name from Item where Name = '${nomeEnv.replace(/'/g, "\\'")}' maxresults 1`, token))?.QueryResponse?.Item?.[0] : null;
  if (!it) it = (await qbQuery(`select Id, Name from Item where Type = 'Service' and Active = true maxresults 1`, token))?.QueryResponse?.Item?.[0];
  if (!it) throw new Error('Nenhum item de serviço no QuickBooks para a linha da estimativa. Cadastre um (ex.: "Serviços de Consultoria") ou defina QB_DEFAULT_ITEM_NAME.');
  return it;
}
// v3.01: configuração salva (mês inicial, dia do recebimento, dias a somar) — regerar não desfaz o ajuste
async function _prevCfg(sql, novo) {
  await sql`CREATE TABLE IF NOT EXISTS app_config (chave TEXT PRIMARY KEY, valor JSONB, atualizado_em TIMESTAMPTZ DEFAULT NOW())`;
  if (novo) { await sql`INSERT INTO app_config (chave, valor, atualizado_em) VALUES ('previsao_marcos', ${JSON.stringify(novo)}, NOW())
    ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = NOW()`; return novo; }
  return (await sql`SELECT valor FROM app_config WHERE chave = 'previsao_marcos'`)[0]?.valor || {};
}
async function marcosPrevisaoPlanejar({ mes_inicio, prazo_dias = 35, dia_recebimento, dias_adicionais, projeto_ids } = {}) {
  const sql = await getSql();
  const cfg = await _prevCfg(sql).catch(() => ({}));
  if (!mes_inicio) mes_inicio = cfg.mes_inicio;
  if (dia_recebimento == null || dia_recebimento === '') dia_recebimento = cfg.dia_recebimento ?? 25;
  if (dias_adicionais == null || dias_adicionais === '') dias_adicionais = cfg.dias_adicionais ?? 0;
  const diasAd = Math.max(0, Math.min(365, parseInt(dias_adicionais) || 0));
  const hoje = new Date();
  const inicio = /^\d{4}-\d{2}$/.test(mes_inicio || '') ? mes_inicio : `${hoje.getFullYear()}-${String(hoje.getMonth() + 2 > 12 ? 1 : hoje.getMonth() + 2).padStart(2, '0')}`;
  const prazo = Math.max(0, Math.min(180, parseInt(prazo_dias) || 35));
  const diaRec = Math.max(1, Math.min(28, parseInt(dia_recebimento) || 25));   // v2.95: recebimento sempre no dia 25 (padrão)
  const marcos = await _marcosNaoFaturados(sql, projeto_ids);
  const porProjeto = {};
  for (const m of marcos) (porProjeto[m.projeto_id] = porProjeto[m.projeto_id] || []).push(m);
  let token = null, cache = {};
  if (qbConfigurado()) { try { token = await qbToken(); } catch (_) {} }
  const projetos = [];
  for (const [pid, lista] of Object.entries(porProjeto)) {
    const cli = token ? await _qbClientePrevisao(lista[0].projeto_cliente || lista[0].projeto_nome, token, cache).catch(() => null) : null;
    const itens = lista.map((m, i) => {
      const mes = _mesMais(inicio, i), emissao = mes + '-01';
      // v3.01: dia fixo do mês + dias a somar; uma data definida à mão para o marco tem prioridade
      const manual = _dStr(m.previsao_receb_manual);
      const receb = manual || _diasMais(mes + '-' + String(diaRec).padStart(2, '0'), diasAd);
      const igual = m.previsao_qb_estimate_id && _dStr(m.previsao_mes) === emissao && _dStr(m.previsao_recebimento) === receb;   // v2.96: antes comparava objeto Date com texto e nunca batia
      return { marco_id: m.id, descricao: m.descricao, valor: num(m.valor), data_entrega: m.data_entrega ? String(m.data_entrega).substring(0, 10) : null,
        status_kanban: m.status_kanban, mes, emissao, recebimento: receb, data_manual: !!manual,
        acao: !m.previsao_qb_estimate_id ? 'criar' : igual ? 'manter' : 'atualizar', estimativa_atual: m.previsao_qb_doc || m.previsao_qb_estimate_id || null };
    });
    projetos.push({ projeto_id: pid, projeto: lista[0].projeto_nome, cliente: lista[0].projeto_cliente || lista[0].projeto_nome,
      cliente_qb: cli, total: itens.reduce((s, x) => s + x.valor, 0), marcos: itens });
  }
  // estimativas de marcos que já foram faturados/concluídos → serão fechadas
  const fechar = await sql`SELECT m.id, m.descricao, m.valor, m.previsao_qb_estimate_id, p.nome AS projeto FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
    WHERE m.previsao_qb_estimate_id IS NOT NULL AND (m.status_kanban = 'concluido' OR m.data_pagamento IS NOT NULL OR COALESCE(TRIM(m.nota_fiscal), '') <> '')`;
  const porMes = {};
  projetos.forEach(p => p.marcos.forEach(x => { const k = x.recebimento.substring(0, 7); porMes[k] = (porMes[k] || 0) + x.valor; }));
  return { mes_inicio: inicio, dia_recebimento: diaRec, dias_adicionais: diasAd, qb_conectado: !!token, projetos,
    total_marcos: projetos.reduce((s, p) => s + p.marcos.length, 0), total_valor: projetos.reduce((s, p) => s + p.total, 0),
    recebimento_por_mes: Object.entries(porMes).sort().map(([mes, valor]) => ({ mes, valor })),
    a_fechar: fechar.map(x => ({ marco_id: x.id, projeto: x.projeto, descricao: x.descricao, valor: num(x.valor), estimativa: x.previsao_qb_estimate_id })) };
}
async function _qbFecharEstimativa(id, token) {
  if (!id) return 'sem_id';
  const e = (await qbFetch(`/estimate/${id}`, token))?.Estimate;
  if (!e) return 'ja_removida';
  await _qbApagarEstimativa(e.Id, e.SyncToken, token);
  return 'removida';
}
async function marcosPrevisaoGerar({ mes_inicio, prazo_dias = 35, dia_recebimento, dias_adicionais, projeto_ids, limite = 40 } = {}) {
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const plano = await marcosPrevisaoPlanejar({ mes_inicio, prazo_dias, dia_recebimento, dias_adicionais, projeto_ids });
  const sql = await getSql(); const token = await qbToken();
  await _prevCfg(sql, { mes_inicio: plano.mes_inicio, dia_recebimento: plano.dia_recebimento, dias_adicionais: plano.dias_adicionais }).catch(() => {});
  const item = await _qbItemPrevisao(token);
  const out = { criadas: 0, atualizadas: 0, mantidas: 0, fechadas: 0, erros: [], clientes_criados: [], pendentes: 0 };
  // v2.96: antes de criar, olha o que JÁ existe no QuickBooks para cada marco — nunca cria uma segunda
  const noQb = {}; (await _qbPrevisoesTodas(token)).forEach(e => { if (e.marco) (noQb[e.marco] = noQb[e.marco] || []).push(e); });
  const dup = Object.values(noQb).filter(l => l.length > 1).length;
  if (dup) throw new Error(`Há ${dup} marco(s) com estimativas duplicadas no QuickBooks. Use "Limpar duplicadas" antes de gerar de novo.`);
  // 1. fecha as de marcos já faturados
  for (const x of plano.a_fechar) {
    try { await _qbFecharEstimativa(x.estimativa, token); } catch (e) { if (!/not found|Object Not Found|610/i.test(e.message)) { out.erros.push(`${x.projeto} · ${x.descricao}: fechar — ${e.message.substring(0, 120)}`); continue; } }
    await sql`UPDATE projetos_marcos SET previsao_qb_estimate_id = NULL, previsao_qb_doc = NULL, previsao_mes = NULL, previsao_recebimento = NULL WHERE id = ${x.marco_id}`;
    out.fechadas++;
  }
  // 2. cria/atualiza (em lotes — o limite evita estourar o tempo da função; a tela chama de novo até zerar)
  let feitos = 0;
  for (const p of plano.projetos) {
    let cli = p.cliente_qb;
    for (const x of p.marcos) {
      // v3.233: 'manter' só quando a estimativa no QuickBooks também tem o MESMO valor (marco com valor alterado ficava com a previsão antiga)
      if (x.acao === 'manter') { const ex = (noQb[x.marco_id] || [])[0]; if (!ex || Math.abs((ex.valor || 0) - x.valor) < 0.01) { out.mantidas++; continue; } x.acao = 'atualizar'; }
      if (feitos >= limite) { out.pendentes++; continue; }
      try {
        if (!cli?.id) { const c = await qbClienteCriar({ nome: p.cliente, notas: 'Cliente criado pelo Atlantyx OS para a previsão de faturamento dos marcos' }); cli = { id: c.id, nome: c.nome, existe: true }; p.cliente_qb = cli; if (c.criado) out.clientes_criados.push(c.nome); }
        const desc = `${p.projeto} — ${x.descricao}`.substring(0, 3900);
        const campos = { CustomerRef: { value: String(cli.id) }, TxnDate: x.emissao, ExpirationDate: x.recebimento, TxnStatus: 'Pending',
          PrivateNote: `${PREV_TAG} · marco ${x.marco_id} · previsão de recebimento ${x.recebimento.split('-').reverse().join('/')} · gerada pelo Atlantyx OS`,
          CustomerMemo: { value: `Previsão de faturamento — ${desc}`.substring(0, 1000) },
          Line: [{ Amount: x.valor, DetailType: 'SalesItemLineDetail', Description: desc, SalesItemLineDetail: { ItemRef: { value: String(item.Id) }, Qty: 1, UnitPrice: x.valor } }] };
        const existente = (noQb[x.marco_id] || [])[0];
        let est;
        if (existente) {
          if (existente.emissao === x.emissao && existente.receb === x.recebimento && Math.abs(existente.valor - x.valor) < 0.01) { est = { Id: existente.id, DocNumber: existente.doc }; out.mantidas++; }
          else { est = (await qbFetch('/estimate', token, 'POST', { ...campos, Id: existente.id, SyncToken: existente.sync, sparse: true }))?.Estimate; out.atualizadas++; }
        } else {
          est = (await qbFetch('/estimate', token, 'POST', { ...campos, DocNumber: ('PRV-' + x.marco_id.replace(/[^A-Za-z0-9]/g, '').slice(-12)).substring(0, 21) }))?.Estimate;
          noQb[x.marco_id] = [{ id: est?.Id }]; out.criadas++;
        }
        await sql`UPDATE projetos_marcos SET previsao_qb_estimate_id = ${est?.Id || null}, previsao_qb_doc = ${est?.DocNumber || null}, previsao_mes = ${x.emissao},
          previsao_recebimento = ${x.recebimento}, previsao_gerada_em = NOW() WHERE id = ${x.marco_id}`;
        feitos++;
      } catch (e) { out.erros.push(`${p.projeto} · ${x.descricao}: ${e.message.substring(0, 160)}`); feitos++; }
    }
  }
  out.total_valor = plano.total_valor; out.total_marcos = plano.total_marcos;
  return out;
}
async function marcosPrevisaoRemover({ projeto_ids } = {}) {
  // v2.96: apaga do QuickBooks TODAS as estimativas de previsão (inclusive cópias que o banco não conhece)
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const sql = await getSql(); const token = await qbToken();
  let todas = await _qbPrevisoesTodas(token);
  if (projeto_ids?.length) { const ms = new Set((await sql`SELECT id FROM projetos_marcos WHERE projeto_id = ANY(${projeto_ids})`).map(r => r.id)); todas = todas.filter(e => ms.has(e.marco)); }
  let removidas = 0; const erros = []; const inicio = Date.now();
  for (const e of todas) {
    if (Date.now() - inicio > 50000) return { removidas, erros, restantes: todas.length - removidas, pendente: true };
    try { await _qbApagarEstimativa(e.id, e.sync, token); removidas++; } catch (err) { erros.push(`${e.doc || e.id}: ${err.message.substring(0, 140)}`); if (erros.length > 5) break; }
  }
  if (!erros.length) {
    if (projeto_ids?.length) await sql`UPDATE projetos_marcos SET previsao_qb_estimate_id = NULL, previsao_qb_doc = NULL, previsao_mes = NULL, previsao_recebimento = NULL WHERE projeto_id = ANY(${projeto_ids})`;
    else await sql`UPDATE projetos_marcos SET previsao_qb_estimate_id = NULL, previsao_qb_doc = NULL, previsao_mes = NULL, previsao_recebimento = NULL WHERE previsao_qb_estimate_id IS NOT NULL`;
  }
  return { removidas, erros, restantes: todas.length - removidas, pendente: false };
}
// v2.96: todas as estimativas de previsão que existem no QuickBooks (paginado), com o marco de origem
async function _qbPrevisoesTodas(token) {
  const out = [];
  for (let pos = 1; pos < 20000; pos += 1000) {
    const d = await qbQuery(`select * from Estimate startposition ${pos} maxresults 1000`, token);
    const lote = d?.QueryResponse?.Estimate || [];
    lote.forEach(e => { const nota = String(e.PrivateNote || ''); if (!nota.includes(PREV_TAG)) return;
      out.push({ id: e.Id, sync: e.SyncToken, doc: e.DocNumber, status: e.TxnStatus, marco: (nota.match(/marco (\S+)/) || [])[1] || null,
        emissao: e.TxnDate, receb: e.ExpirationDate, valor: parseFloat(e.TotalAmt || 0), criada: e.MetaData?.CreateTime || '',
        cliente: e.CustomerRef?.name || '', memo: e.CustomerMemo?.value || '' }); });
    if (lote.length < 1000) break;
  }
  return out;
}
async function _qbApagarEstimativa(id, sync, token) {
  let s = sync;
  if (s == null) s = (await qbFetch(`/estimate/${id}`, token))?.Estimate?.SyncToken;
  await qbFetch('/estimate?operation=delete', token, 'POST', { Id: String(id), SyncToken: String(s ?? '0') });
}
// Remove as cópias: mantém UMA estimativa por marco (a registrada no banco; senão a mais antiga)
async function marcosPrevisaoDeduplicar() {
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const sql = await getSql(); const token = await qbToken();
  const todas = await _qbPrevisoesTodas(token);
  const reg = {}; (await sql`SELECT id, previsao_qb_estimate_id FROM projetos_marcos WHERE previsao_qb_estimate_id IS NOT NULL`).forEach(r => reg[r.id] = String(r.previsao_qb_estimate_id));
  const porMarco = {}; todas.forEach(e => (porMarco[e.marco || 'sem_marco_' + e.id] = porMarco[e.marco || 'sem_marco_' + e.id] || []).push(e));
  let removidas = 0, mantidas = 0; const erros = [];
  const inicio = Date.now();
  for (const [marco, lista] of Object.entries(porMarco)) {
    lista.sort((a, b) => (a.id === reg[marco] ? -1 : b.id === reg[marco] ? 1 : String(a.criada).localeCompare(String(b.criada))));
    const [fica, ...sobras] = lista; mantidas++;
    if (reg[marco] !== fica.id && !marco.startsWith('sem_marco_')) await sql`UPDATE projetos_marcos SET previsao_qb_estimate_id = ${fica.id}, previsao_qb_doc = ${fica.doc || null} WHERE id = ${marco}`;
    for (const e of sobras) {
      if (Date.now() - inicio > 50000) return { total_no_qb: todas.length, mantidas, removidas, erros, pendente: true };   // limite de tempo da função: a tela chama de novo
      try { await _qbApagarEstimativa(e.id, e.sync, token); removidas++; } catch (err) { erros.push(`${e.doc || e.id}: ${err.message.substring(0, 140)}`); if (erros.length > 5) return { total_no_qb: todas.length, mantidas, removidas, erros, pendente: true }; }
    }
  }
  return { total_no_qb: todas.length, mantidas, removidas, erros, pendente: false };
}

// Estimativas de previsão abertas (lidas pelos fluxos). Só as geradas pelo Atlantyx.
async function _qbEstimativasPrevisao(token) {
  // v2.97: o QuickBooks NÃO aceita filtrar Estimate por TxnStatus na consulta — a query falhava e o
  // fluxo ficava sem as previsões. Agora lê todas as de previsão e filtra o status aqui.
  const vistos = new Set();   // uma por marco — cópias não inflam o fluxo
  return (await _qbPrevisoesTodas(token))
    .filter(e => !['Closed', 'Converted', 'Rejected'].includes(e.status))
    .filter(e => { const mk = e.marco || e.id; if (vistos.has(mk)) return false; vistos.add(mk); return true; })
    .map(e => ({ id: e.id, doc: e.doc, cliente: e.cliente || 'Cliente', data: e.receb || e.emissao, emissao: e.emissao,
      valor: e.valor, descricao: String(e.memo || '').replace(/^Previsão de faturamento — /, '') }));
}

// ═══ v2.29: DESPESAS FUTURAS — descobrir, criar e replicar 12 meses no QuickBooks ═══

// Helper: soma meses preservando o dia (sem estourar fevereiro)
function _addMesesData(data, n) {
  const [a, m, d] = String(data).substring(0, 10).split('-').map(Number);
  const alvo = new Date(a, m - 1 + n, 1);
  const ultimoDia = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  return `${alvo.getFullYear()}-${String(alvo.getMonth() + 1).padStart(2, '0')}-${String(Math.min(d, ultimoDia)).padStart(2, '0')}`;
}

// 1. Despesas do extrato que NÃO estão cadastradas como programadas — candidatas a recorrente.
//    Olha 3 meses: se o mesmo fornecedor/valor aparece 2+ vezes, é recorrente quase certa.
async function despesasNaoCadastradas({ meses = 3, tolerancia_pct = 5 } = {}) {
  const sql = await getSql();
  const hoje = new Date();
  const ini = _addMesesData(hoje.toISOString().substring(0, 10), -meses).substring(0, 8) + '01';
  const fim = hoje.toISOString().substring(0, 10);
  const ext = await extratoConsolidado({ data_inicio: ini, data_fim: fim, incluir_simulados: false });
  // v3.267: impostos e viagens (MaxMilhas) saem desta lista genérica — entram pela análise própria (recorrência e valor certos)
  const saidas = (ext.lancamentos || []).filter(l => l.tipo === 'saida' && l.valor >= 50 && !impClassificar([l.descricao, l.categoria, l.contraparte].filter(Boolean).join(' ')));
  const desp = await sql`SELECT id, descricao, fornecedor, valor, recorrencia, categoria FROM despesas_programadas WHERE ativa = true`;
  // v3.267: ocorrências da Agenda no período (pagas ou previstas) — a saída que bate com uma delas já está na Agenda
  const ocos = await sql`SELECT o.despesa_id, o.data_prevista, o.data_pagamento, o.valor, o.qb_txn_id, o.status FROM despesas_ocorrencias o JOIN despesas_programadas d ON d.id = o.despesa_id
    WHERE d.ativa = true AND o.data_prevista >= ${_addMesesData(ini, -1)} AND o.data_prevista <= ${_addMesesData(fim, 1)} AND COALESCE(o.status,'') <> 'cancelada'`.catch(() => []);
  const ocoQb = new Set(ocos.map(o => String(o.qb_txn_id || '')).filter(Boolean));
  const _d = v => String(v instanceof Date ? v.toISOString() : v || '').slice(0, 10);
  const bateOco = l => ocoQb.has(String(l.qb_txn_id || '')) || ocos.some(o => { const dt = _d(o.data_pagamento) || _d(o.data_prevista);
    return Math.abs(num(o.valor) - l.valor) <= Math.max(1, l.valor * 0.02) && dt && Math.abs(new Date(dt) - new Date(l.data)) <= 7 * 864e5; });
  const normN = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(ltda|s\.?a\.?|me|eireli|epp|cia|pagamento|pgto|ted|pix|doc|debito|deb|aut|ref)\b/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const chaveDe = s => normN(s).split(' ').filter(w => w.length >= 4).slice(0, 2).join(' ');
  // agrupa saídas por (chave do nome, valor arredondado)
  const grupos = {};
  saidas.forEach(l => {
    const k = chaveDe(l.descricao || l.contraparte);
    if (!k) return;
    const vk = Math.round(l.valor);
    const gk = k + '|' + vk;
    (grupos[gk] = grupos[gk] || { chave: k, valor: l.valor, itens: [] }).itens.push(l);
  });
  // v3.267: já está na Agenda se (a) o nome bate e o valor está perto (35% — conta de consumo e imposto variam), ou
  // (b) as saídas do grupo batem com ocorrências da Agenda (mesmo lançamento do QuickBooks, ou mesmo valor em até 7 dias)
  const jaCadastrada = (g) => g.itens.every(bateOco) || desp.some(d => {
    const kds = [chaveDe(d.fornecedor), chaveDe(d.descricao)].filter(Boolean);
    const tol = Math.max(num(d.valor) * Math.max(tolerancia_pct, 35) / 100, 5);
    return kds.some(kd => g.chave.includes(kd) || kd.includes(g.chave) || kd.split(' ')[0] === g.chave.split(' ')[0] && kd.split(' ')[0].length >= 5) && Math.abs(num(d.valor) - g.valor) <= tol;
  });
  const candidatas = Object.values(grupos).filter(g => !jaCadastrada(g)).map(g => {
    const datas = g.itens.map(i => i.data).sort();
    const dias = datas.map(d => parseInt(d.substring(8, 10)));
    const diaMedio = Math.round(dias.reduce((s, x) => s + x, 0) / dias.length);
    return { chave: g.chave, descricao: g.itens[0].descricao, valor: round(g.itens.reduce((s, i) => s + i.valor, 0) / g.itens.length),
      ocorrencias: g.itens.length, datas, dia_vencimento_sugerido: diaMedio,
      recorrencia_sugerida: g.itens.length >= 2 ? 'mensal' : 'unica',
      confianca: g.itens.length >= 3 ? 'alta' : g.itens.length === 2 ? 'media' : 'baixa' };
  }).sort((a, b) => b.ocorrencias - a.ocorrencias || b.valor - a.valor);
  // v3.267: impostos (parcelamentos, trimestrais, Prefeitura, federais) e viagens que ainda não estão na Agenda entram como pendentes de cadastro
  try { const imp = await impostosRecorrentes({ meses: 13 });
    for (const x of (imp.sugestoes || []).filter(x => ['mensal', 'trimestral'].includes(x.recorrencia) && !x.cadastrada)) {
      const via = x.grupo === 'viagem';
      candidatas.unshift({ chave: x.tributo, descricao: via ? 'Despesas de viagem · MaxMilhas (média mensal)' : (x.grupo === 'parcelamento' ? '' : 'Imposto · ') + x.tributo + (x.recorrencia === 'trimestral' ? ' (trimestral)' : ''),
        valor: x.valor, ocorrencias: x.pagamentos, datas: Object.keys(x.por_mes || {}).slice(-6).map(m => m + '-' + String(x.dia).padStart(2, '0')), dia_vencimento_sugerido: x.dia,
        recorrencia_sugerida: x.recorrencia, confianca: x.confianca, origem: via ? 'viagem' : 'imposto', grupo: x.grupo, criterio: x.criterio, proximo: x.proximo,
        categoria: via ? 'Despesas de viagem' : x.grupo === 'parcelamento' ? 'Impostos — parcelamento' : 'Impostos', fornecedor: via ? 'MaxMilhas' : x.grupo === 'municipal' ? 'Prefeitura' : x.grupo === 'estadual' ? 'SEFAZ' : /PGFN/.test(x.tributo) ? 'PGFN' : 'Receita Federal' });
    } } catch (e) { console.warn('[desp_nao_cad] impostos:', e.message); }
  return { periodo: { de: ini, ate: fim }, candidatas, total: candidatas.length,
    recorrentes_provaveis: candidatas.filter(c => c.ocorrencias >= 2).length,
    valor_mensal_nao_cadastrado: round(candidatas.filter(c => c.ocorrencias >= 2).reduce((s, c) => s + c.valor, 0)),
    aviso: 'Saídas do extrato sem despesa programada correspondente. As que se repetem são quase certamente recorrentes — cadastrar evita que o fluxo futuro as ignore.' };
}

// ═══ v3.266: IMPOSTOS RECORRENTES — parcelamentos, trimestrais e mensais (Prefeitura e federais) a partir dos pagamentos do último ano ═══
// v3.452: situação da recorrência das despesas da Agenda — quantas ocorrências futuras e até quando
async function _despRecInfo(sql, ids) {
  const out = {}; if (!ids.length) return out; const hoje = _hojeBR();
  try { (await sql`SELECT despesa_id, COUNT(*) FILTER (WHERE data_prevista >= ${hoje} AND COALESCE(status, '') NOT IN ('cancelada', 'paga'))::int AS futuras,
      MAX(data_prevista) AS ate, MAX(data_prevista) FILTER (WHERE status = 'paga' OR data_pagamento IS NOT NULL) AS ultima_paga
      FROM despesas_ocorrencias WHERE despesa_id = ANY(${ids}) GROUP BY despesa_id`)
    .forEach(r => { out[r.despesa_id] = { futuras: r.futuras, ate: _dStr(r.ate), ultima_paga: _dStr(r.ultima_paga) }; }); } catch (_) {}
  ids.forEach(id => { out[id] = out[id] || { futuras: 0, ate: null }; }); return out;
}
// ═══ v3.452: OUTROS LANÇAMENTOS QUE SE REPETEM no QuickBooks (fornecedores, softwares, aluguel, serviços…) e não estão
// recorrentes na Agenda — mesma leitura do último ano dos impostos (Purchase + Bill), sem os impostos e viagens (têm análise própria)
async function despesasRepetidasSugerir({ meses = 13 } = {}) {
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const token = await qbToken(), hoje = _hojeBR(), ini = _addMesesData(hoje, -Math.min(24, Math.max(6, parseInt(meses) || 13)));
  const ler = async (ent, q) => { const out = []; for (let pag = 0, pos = 1; pag < 10; pag++, pos += 500) { const d = await qbQuery(`${q} startposition ${pos} maxresults 500`, token); const L = d?.QueryResponse?.[ent] || []; out.push(...L); if (L.length < 500) break; await qbEsperar(150); } return out; };
  const [compras, contas] = [await ler('Purchase', `select * from Purchase where TxnDate >= '${ini}' and TxnDate <= '${hoje}'`), await ler('Bill', `select * from Bill where TxnDate >= '${ini}' and TxnDate <= '${hoje}'`)];
  const conta = x => (x.Line || []).map(l => l.AccountBasedExpenseLineDetail?.AccountRef?.name || l.ItemBasedExpenseLineDetail?.ItemRef?.name).filter(Boolean)[0] || '';
  const txt = x => [x.EntityRef?.name, x.VendorRef?.name, x.PrivateNote, ...(x.Line || []).flatMap(l => [l.Description, l.AccountBasedExpenseLineDetail?.AccountRef?.name])].filter(Boolean).join(' · ');
  const P = [...compras.filter(x => x.Credit !== true).map(x => ({ nome: x.EntityRef?.name || '', data: x.TxnDate, valor: round(parseFloat(x.TotalAmt || 0)), conta: conta(x), texto: txt(x), ref: (x.PaymentType === 'Check' ? 'cheque:' : 'despesa:') + x.Id })),
    ...contas.map(x => ({ nome: x.VendorRef?.name || '', data: x.DueDate || x.TxnDate, valor: round(parseFloat(x.TotalAmt || 0)), conta: conta(x), texto: txt(x), ref: 'conta:' + x.Id }))]
    .filter(p => p.data && p.valor >= 50 && !impClassificar(p.texto) && !/transfer|aplica|resgate|emprestimo|empréstimo|retirada|pro.?labore|distribui/i.test(p.texto));
  const nrm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(ltda|s ?a|me|eireli|epp|cia)\b/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const grupos = {}; P.forEach(p => { const k = nrm(p.nome) || ('conta ' + nrm(p.conta)); if (k.length < 3) return; (grupos[k] = grupos[k] || []).push(p); });
  const mesHoje = hoje.substring(0, 7), ult4 = [0, 1, 2, 3, 4].map(i => _addMesesData(hoje, -i).substring(0, 7));
  const med = L => { const a = L.slice().sort((x, y) => x - y); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : 0; };
  const sql = await getSql(); const desp = await sql`SELECT id, descricao, categoria, fornecedor, valor, recorrencia, dia_vencimento FROM despesas_programadas WHERE ativa = true`;
  const chave = s => nrm(s).split(' ').filter(w => w.length >= 4);
  const sug = [];
  for (const [k, L] of Object.entries(grupos)) {
    const porMes = {}; L.forEach(p => { const m = p.data.substring(0, 7); porMes[m] = round((porMes[m] || 0) + p.valor); });
    const ms = Object.keys(porMes).sort(); if (ms.length < 3) continue;
    const recentes = ms.filter(m => ult4.includes(m)).length; if (!recentes) continue; // parou de pagar
    const gaps = ms.slice(1).map((m, i) => { const [a1, b1] = ms[i].split('-').map(Number), [a2, b2] = m.split('-').map(Number); return (a2 - a1) * 12 + (b2 - b1); });
    const gm = med(gaps), rec = gm >= 2.5 && gm <= 3.5 ? 'trimestral' : gm <= 1.5 ? 'mensal' : null; if (!rec) continue;
    const vals = ms.slice(-3).map(m => porMes[m]), valor = round(med(vals)), media = vals.reduce((a, b) => a + b, 0) / vals.length;
    const cv = media ? Math.sqrt(vals.reduce((a, v) => a + (v - media) ** 2, 0) / vals.length) / media : 1;
    const dia = Math.min(28, Math.max(1, Math.round(med(L.map(p => +p.data.substring(8, 10))))));
    const ult = L.slice().sort((a, b) => b.data.localeCompare(a.data))[0];
    const nomeV = L.find(p => p.nome)?.nome || ult.conta || k;
    // na Agenda? pelo fornecedor/descrição (palavras de 4+ letras) e valor até ±40%
    const kt = chave(nomeV); const ag = desp.find(d => { const t = chave([d.fornecedor, d.descricao].join(' ')); return kt.length && kt.some(w => t.includes(w)) && Math.abs(num(d.valor) - valor) <= Math.max(valor * 0.4, 20); });
    sug.push({ chave: k, nome: nomeV, conta: ult.conta, recorrencia: rec, valor, dia, meses_com_pagamento: ms.length, pagamentos: L.length, variacao: round(cv * 100), confianca: ms.length >= 6 && cv < 0.1 ? 'alta' : ms.length >= 4 && cv < 0.3 ? 'media' : 'baixa',
      ultimo: { data: ult.data, valor: ult.valor, qb_url: _qbUrlTxn(ult.ref) }, por_mes: porMes, agenda: ag ? { id: ag.id, descricao: ag.descricao, valor: num(ag.valor), recorrencia: ag.recorrencia || 'mensal' } : null });
  }
  const info = await _despRecInfo(sql, sug.filter(x => x.agenda).map(x => x.agenda.id));
  sug.forEach(x => { if (x.agenda) Object.assign(x.agenda, info[x.agenda.id] || {});
    x.situacao = !x.agenda ? 'fora_da_agenda' : !['mensal', 'trimestral', 'semestral', 'anual'].includes(x.agenda.recorrencia) ? 'na_agenda_sem_recorrencia' : !(x.agenda.futuras > 0) ? 'recorrencia_acabou' : 'recorrente'; });
  sug.sort((a, b) => (a.situacao === 'recorrente') - (b.situacao === 'recorrente') || b.valor - a.valor);
  return { periodo: { de: ini, ate: hoje }, analisados: P.length, sugestoes: sug.slice(0, 80), resumo: { fora: sug.filter(x => x.situacao !== 'recorrente').length, recorrentes: sug.filter(x => x.situacao === 'recorrente').length, valor_mensal_fora: round(sug.filter(x => x.situacao !== 'recorrente').reduce((a, x) => a + (x.recorrencia === 'trimestral' ? x.valor / 3 : x.valor), 0)) } };
}
async function impostosRecorrentes({ meses = 13 } = {}) {
  if (!qbConfigurado()) throw new Error('QuickBooks não configurado');
  const token = await qbToken(), hoje = _hojeBR(), ini = _addMesesData(hoje, -Math.min(24, Math.max(6, parseInt(meses) || 13)));
  const ler = async (ent, q) => { const out = []; for (let pag = 0, pos = 1; pag < 10; pag++, pos += 500) { const d = await qbQuery(`${q} startposition ${pos} maxresults 500`, token); const L = d?.QueryResponse?.[ent] || []; out.push(...L); if (L.length < 500) break; await qbEsperar(150); } return out; };
  const [compras, contas] = [await ler('Purchase', `select * from Purchase where TxnDate >= '${ini}' and TxnDate <= '${hoje}'`), await ler('Bill', `select * from Bill where TxnDate >= '${ini}' and TxnDate <= '${hoje}'`)];
  const texto = x => [x.EntityRef?.name, x.VendorRef?.name, x.PrivateNote, ...(x.Line || []).flatMap(l => [l.Description, l.AccountBasedExpenseLineDetail?.AccountRef?.name, l.ItemBasedExpenseLineDetail?.ItemRef?.name])].filter(Boolean).join(' · ');
  const pagamentos = [
    ...compras.filter(x => x.Credit !== true).map(x => ({ data: x.TxnDate, valor: round(parseFloat(x.TotalAmt || 0)), texto: texto(x), ref: 'despesa:' + x.Id })),
    ...contas.map(x => ({ data: x.DueDate || x.TxnDate, valor: round(parseFloat(x.TotalAmt || 0)), texto: texto(x), ref: 'conta:' + x.Id })),
  ].filter(p => p.data && p.valor > 0);
  const sugestoes = impAnalisar(pagamentos, hoje);
  const sql = await getSql(); const desp = await sql`SELECT id, descricao, categoria, fornecedor, valor, recorrencia, dia_vencimento FROM despesas_programadas WHERE ativa = true`;
  const _cad = impCasarCad(sugestoes, desp); // v3.451: um-para-um
  const recInfo = await _despRecInfo(sql, _cad.filter(Boolean).map(d => d.id));
  const lista = sugestoes.map((s, _i) => { const j = _cad[_i]; return { ...s, cadastrada: j ? { id: j.id, descricao: j.descricao, valor: num(j.valor), ...(recInfo[j.id] || {}), recorrencia: j.recorrencia || 'mensal' } : null, proximo: impProxVenc(s.recorrencia, s.dia, hoje),
    ultimo: s.ultimo ? { data: s.ultimo.data, valor: s.ultimo.valor, texto: String(s.ultimo.texto || '').substring(0, 160), qb_url: _qbUrlTxn(s.ultimo.ref) } : null }; });
  const rec = lista.filter(x => ['mensal', 'trimestral'].includes(x.recorrencia));
  return { periodo: { de: ini, ate: hoje }, analisados: pagamentos.length, sugestoes: lista,
    resumo: { mensal: round(rec.filter(x => x.recorrencia === 'mensal').reduce((a, x) => a + x.valor, 0)), trimestral: round(rec.filter(x => x.recorrencia === 'trimestral').reduce((a, x) => a + x.valor, 0)), a_cadastrar: rec.filter(x => !x.cadastrada).length } };
}
// ═══ v3.455: CUSTO POR PROJETO (apropriação da folha pelas horas apontadas), RATEIO DO FIXO e PISO DO VALOR-HORA ═══
// Folha = Pagamento a Colaboradores (Maestro: horas × valor-hora custo); horas por projeto = apontamentos do Maestro;
// fixo = despesas do QuickBooks no mês sem impostos, retiradas e a própria folha; receita = faturas do QuickBooks do mês
// (ligadas ao projeto pelo termo; sem termo, pelo cliente). Motor de cada projeto/cliente: kv fin:motor_cliente (editável).
const K_APT_PROJ = 'fin:apontamento_projeto'; // v3.460: nome do projeto no apontamento → Oficial_
const K_MOTOR_CLI = 'fin:motor_cliente', K_CH_CFG = 'fin:custo_hora_cfg', K_REC_PROJ = 'fin:receita_projeto'; // v3.456: rótulo da receita → projeto Oficial_
async function _maestroLer(chaves) {
  const { getSqlCrono } = await import('./pmo.js'); const crono = await getSqlCrono();
  const txt = 'SELECT key AS k, (value)::text AS v FROM atlx_store WHERE key = ANY($1)', rows = await (typeof crono.query === 'function' ? crono.query(txt, [chaves]) : crono(txt, [chaves]));
  const S = {}; (rows.rows || rows).forEach(r => { try { let v = JSON.parse(r.v); if (typeof v === 'string') v = JSON.parse(v); S[r.k] = v; } catch (_) {} }); return S;
}
async function custoProjetosCfg({ motores, parametros, receita_map, apontamento_map } = {}) {
  if (apontamento_map && typeof apontamento_map === 'object') { const M = (await _kvFin(K_APT_PROJ).catch(() => null)) || {}; for (const [k, v] of Object.entries(apontamento_map)) { const kk = chNorm(k); if (!kk) continue; if (v === null || v === undefined || v === 'auto') delete M[kk]; else M[kk] = String(v); } await _kvFinSet(K_APT_PROJ, M); }
  if (receita_map && typeof receita_map === 'object') { const M = (await _kvFin(K_REC_PROJ).catch(() => null)) || {}; for (const [k, v] of Object.entries(receita_map)) { const kk = chNorm(k); if (!kk) continue; if (v) M[kk] = String(v); else delete M[kk]; } await _kvFinSet(K_REC_PROJ, M); }
  if (motores && typeof motores === 'object') { const L = {}; for (const [k, m] of Object.entries(motores)) if (['pessoas', 'projetos', 'produtos'].includes(m) && String(k).trim()) L[chNorm(k)] = m; await _kvFinSet(K_MOTOR_CLI, L); }
  if (parametros && typeof parametros === 'object') await _kvFinSet(K_CH_CFG, { ...((await _kvFin(K_CH_CFG).catch(() => null)) || {}), ...parametros, atualizado_em: new Date().toISOString() });
  _camCtx.em = 0; return { motores: (await _kvFin(K_MOTOR_CLI).catch(() => null)) || {}, parametros: (await _kvFin(K_CH_CFG).catch(() => null)) || {} };
}
export function motorDoNome(map, ...nomes) { // projeto ou cliente marcado → motor; senão pela regra dos nomes
  const ns = nomes.map(chNorm).filter(Boolean); for (const n of ns) for (const [k, m] of Object.entries(map || {})) if (k && (n === k || n.includes(k) || (k.length >= 5 && k.includes(n)))) return m;
  const t = nomes.join(' '); return CAM_RX_PROJ.pessoas.test(t) ? 'pessoas' : FV2_RX.produtos.test(t) ? 'produtos' : 'projetos';
}
// v3.517: ESTEIRA A/B/C (degraus de produto) — configuração editável, guardada em kv
const ESTEIRA_PADRAO = { atualizado_em: null, degraus: [
  { id: 'A', nome: 'Entrada · Diagnóstico + Sprint', oferta: 'Diagnóstico e Sprint de 10 dias (resultado rápido, baixo risco para o cliente)', objetivo: 'abrir a conta e provar valor em até 2 semanas', duracao_dias: 10, cobranca: 'à vista, na assinatura (de preferência antes de começar)', tipo_cliente: 'cliente novo', fonte_cac: 'novo' },
  { id: 'B', nome: 'Projeto · POC → projeto', oferta: 'POC de 6 semanas, depois projeto sob medida com marcos e termos de aceite', objetivo: 'converter a prova em projeto de maior porte', duracao_dias: 42, cobranca: 'parcelas por marco/termo; POC paga com abatimento se fechar em até 60 dias (cliente atual: POC sem custo)', tipo_cliente: 'cliente do degrau A ou indicado', fonte_cac: 'atual' },
  { id: 'C', nome: 'Recorrência · Atlantyx OS / Maestro / operação contínua', oferta: 'Subscrição dos produtos (infra e suporte inclusos) e operação contínua/sustentação com SLA', objetivo: 'receita recorrente (ARR) e margem estável', duracao_dias: 365, cobranca: 'mensalidade no início do mês; operação contínua para grandes com prazo de 30/60/90 dias', tipo_cliente: 'cliente do degrau B', fonte_cac: 'atual' }] };
async function esteiraCfg({ salvar } = {}) { const cur = (await _kvFin('fin:esteira').catch(() => null)) || null;
  if (salvar && Array.isArray(salvar.degraus)) { const v = { atualizado_em: new Date().toISOString(), degraus: salvar.degraus.slice(0, 6).map(d => ({ id: String(d.id || '').substring(0, 3), nome: String(d.nome || '').substring(0, 80), oferta: String(d.oferta || '').substring(0, 300), objetivo: String(d.objetivo || '').substring(0, 200), duracao_dias: Number(d.duracao_dias) || 0, cobranca: String(d.cobranca || '').substring(0, 200), tipo_cliente: String(d.tipo_cliente || '').substring(0, 100), fonte_cac: d.fonte_cac === 'novo' ? 'novo' : 'atual' })) }; await _kvFinSet('fin:esteira', v); return v; }
  return cur || ESTEIRA_PADRAO; }
// v3.536: IA FINANCEIRA da tela Margem × Caixa — responde em linguagem de leigo, SÓ com os números da tela (enviados no contexto)
async function margemCaixaIA({ pergunta, historico, contexto } = {}) {
  const q = String(pergunta || '').trim().substring(0, 1200); if (q.length < 3) throw Object.assign(new Error('Escreva a pergunta'), { status: 400 });
  const system = `Você é a IA financeira da tela "Margem × Caixa" do Atlantyx OS. Fala com um empresário que NÃO é da área financeira.
Regras:
- Português do Brasil, direto e didático. Explique cada termo técnico em uma frase simples na primeira vez que usar (ex.: "EBITDA: o que sobra da operação antes de impostos e juros").
- Use SOMENTE os números do CONTEXTO abaixo (dados do QuickBooks e do Maestro já calculados pelo sistema). Nunca invente número, cliente ou projeto. Se o dado não está no contexto, diga que falta e onde costuma estar.
- Valores em R$ sem centavos. Mostre a conta quando concluir algo (ex.: recebido − impostos − pessoal − fixo).
- Diferencie sempre competência (faturado: quando o serviço foi cobrado) de caixa (recebido: quando o dinheiro entrou).
- Termine com 1 a 3 ações práticas, cada uma com o impacto em R$ quando os dados permitirem. Não é parecer contábil: questões de tributo vão para o contador.
- Resposta curta: no máximo 220 palavras, sem tabelas.

CONTEXTO (JSON da tela):
${String(contexto || '').substring(0, 24000)}`;
  const msgs = [...(Array.isArray(historico) ? historico : []).slice(-6).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').substring(0, 2500) })).filter(m => m.content), { role: 'user', content: q }];
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  return { resposta: await claudeFin(system, msgs, 900) };
}
// v3.517: MARGEM × CAIXA — onde a margem não vira caixa (QuickBooks: DRE competência e caixa, faturas, pagamentos, contas a pagar, balanço)
async function margemCaixa({ meses = 12 } = {}) {
  const faltando = [], avisos = [];
  if (!qbConfigurado()) return { erro: 'QuickBooks não configurado — sem dados para a análise.', faltando: ['QuickBooks (DRE, faturas, pagamentos, contas a pagar, balanço)'] };
  const hoje = _hojeBR(), n = Math.min(24, Math.max(3, parseInt(meses) || 12));
  const fimM = _addMesesData(hoje.substring(0, 7) + '-01', -1).substring(0, 7), L = []; for (let i = n - 1; i >= 0; i--) L.push(_addMesesData(fimM + '-01', -i).substring(0, 7));
  const ini = L[0] + '-01', fimD = _diasMais(_addMesesData(fimM + '-01', 1).substring(0, 8) + '01', -1), ini36 = _addMesesData(ini, -24);
  const token = await qbToken(), cfg = await _fv2Cfg().catch(() => ({})), mapa = (await _kvFin(K_MOTOR_CLI).catch(() => null)) || {};
  const pagina = async (tabela, filtroData, campo) => { const out = []; for (let pos = 1; pos <= 4001; pos += 1000) { let d; try { d = await qbQuery(`select * from ${tabela} where ${campo} >= '${filtroData}' startposition ${pos} maxresults 1000`, token); } catch (e) { avisos.push(tabela + ': ' + e.message); break; } const X = d?.QueryResponse?.[tabela] || []; out.push(...X); if (X.length < 1000) break; } return out; };
  const alinhar = rep => { const F = _fv2Folhas(rep), cols = (rep?.Columns?.Column || []).slice(1), idx = L.map(m => cols.findIndex(c => ((c.MetaData || []).find(x => x.Name === 'StartDate')?.Value || '').substring(0, 7) === m));
    return { folhas: F.folhas.map(f => ({ ...f, cols: idx.map(i => (i >= 0 ? f.cols[i] || 0 : 0)) })) }; };
  let acc, cx, serie = [], faturas = [], pagamentos = [], contas = [], pagContas = [], bal = null;
  try { const [a, c] = await Promise.all([qbPL(ini, fimD, token, '&summarize_column_by=Month', 'Accrual'), qbPL(ini, fimD, token, '&summarize_column_by=Month', 'Cash')]);
    serie = MC.serieMensal({ meses: L, acc: alinhar(a), cx: alinhar(c), classe: (nome, grupo) => _camClasse(nome, grupo, cfg) }); } catch (e) { faltando.push('DRE mensal (competência e caixa) do QuickBooks: ' + e.message); }
  [faturas, pagamentos, contas, pagContas] = await Promise.all([pagina('Invoice', ini36, 'TxnDate'), pagina('Payment', ini36, 'TxnDate'), pagina('Bill', ini, 'TxnDate'), pagina('BillPayment', ini, 'TxnDate')]);
  try { bal = MC.saldosBanco(await qbFetch(`/reports/BalanceSheet?start_date=${ini}&end_date=${fimD}&accounting_method=Cash&summarize_column_by=Month`, token)); } catch (e) { avisos.push('Balanço: ' + e.message); }
  const motorNome = { pessoas: 'Alocação', projetos: 'Projeto', produtos: 'Produto/subscrição' }, motorDe = c => motorNome[motorDoNome(mapa, c)] || '';
  const f12 = faturas.filter(f => String(f.TxnDate) >= ini), cli = MC.porCliente({ faturas: f12, pagamentos, hoje, motorDe }), pz = MC.prazos(cli);
  const pf = MC.prazoFornecedores({ contas, pagamentos: pagContas });
  const aberto = faturas.reduce((a, f) => a + (Number(f.Balance) > 0.5 ? Number(f.Balance) : 0), 0), vencido = faturas.reduce((a, f) => a + (Number(f.Balance) > 0.5 && String(f.DueDate || f.TxnDate) < hoje ? Number(f.Balance) : 0), 0);
  const receita12 = serie.reduce((a, x) => a + x.receita_faturada, 0), ebitda12 = serie.reduce((a, x) => a + x.ebitda, 0), caixaOp12 = serie.reduce((a, x) => a + x.caixa_operacional, 0), imp12 = serie.reduce((a, x) => a + x.impostos, 0), com12 = serie.reduce((a, x) => a + x.comercial, 0);
  const recMes = receita12 / (serie.length || 1), saldoMin = bal && bal.length ? bal.reduce((m, x) => (x.saldo < m.saldo ? x : m), bal[0]) : null;
  // CAC: cliente novo = primeira fatura dentro dos 12 meses
  const primeira = {}; for (const f of faturas) { const c = f.CustomerRef?.name; if (!c) continue; if (!primeira[c] || String(f.TxnDate) < primeira[c]) primeira[c] = String(f.TxnDate); }
  const novos = Object.entries(primeira).filter(([, d]) => d >= ini).map(([c]) => c);
  const recProd = cli.filter(c => c.motor === 'Produto/subscrição').reduce((a, c) => a + c.faturada, 0), arrPct = receita12 > 0 ? MC_r1(recProd / receita12 * 100) : null;
  const ebPct = receita12 > 0 ? MC_r1(ebitda12 / receita12 * 100) : null, conv12 = ebitda12 > 0 ? MC_r1(caixaOp12 / ebitda12 * 100) : null;
  const causas = [ebPct != null && ebPct < 30 ? { causa: 'EBITDA abaixo de 30%', impacto_ano: MC_r2((0.30 - ebPct / 100) * receita12), detalhe: 'diferença entre ' + ebPct + '% e 30% sobre a receita dos 12 meses' } : null,
    ebitda12 > 0 && caixaOp12 < ebitda12 ? { causa: 'EBITDA que não virou caixa', impacto_ano: MC_r2(ebitda12 - caixaOp12), detalhe: 'EBITDA ' + MC_r2(ebitda12) + ' − caixa operacional ' + MC_r2(caixaOp12) } : null,
    arrPct != null && arrPct < 30 ? { causa: 'Receita recorrente (produtos) abaixo de 30%', impacto_ano: MC_r2((0.30 - arrPct / 100) * receita12), detalhe: 'hoje ' + arrPct + '% (proxy: clientes marcados como Produto/subscrição) — a confirmar' } : null,
    vencido > 0 ? { causa: 'Recebíveis vencidos', impacto_ano: MC_r2(vencido), detalhe: 'caixa parado em faturas vencidas (efeito único, não anual)' } : null].filter(Boolean).sort((a, b) => b.impacto_ano - a.impacto_ano).slice(0, 3);
  if (!bal) faltando.push('Saldo de caixa por mês (balanço do QuickBooks): não veio — saldo mínimo indisponível');
  faltando.push('Tipo de contrato (projeto/alocação/operação contínua) por fatura: não existe no QuickBooks — usei o motor marcado por cliente como aproximação');
  faltando.push('Margem bruta e EBITDA por cliente: o QuickBooks não liga custo a cliente — só dá por mês e por projeto (tela Custo por Projeto)');
  faltando.push('Prazo médio de pagamento a pessoas: o sistema não registra a data do pagamento de cada pessoa');
  faltando.push('ARR e meta de 60% em 2031: não há contrato recorrente cadastrado separando recorrente de projeto');
  const cacNovo = novos.length && com12 > 0 ? MC_r2(com12 / novos.length) : null;
  // v3.536: POR PROJETO — margem (competência) e lucro/prejuízo em caixa, com custo = pessoal (horas × custo/hora) + fixo rateado + impostos (mesma apuração da tela Custo por Projeto)
  let projetos = null; try { const nP = Math.min(12, n), CP = await custoProjetos({ meses: nP, mes_fim: fimM }); const iniP = L[L.length - nP] + '-01';
    projetos = MC.porProjeto({ projetos: CP.projetos || [], faturas_proj: CP.faturas_proj || [], pagamentos, ini: iniP, fim: fimD, n: nP, aliquota: (Number(CP.aliquota_pct) || 0) / 100, conferencia: CP.conferencia, faturas_detalhe: CP.faturas_detalhe });
    serie = MC.ajustarMargemBruta(serie, CP.direto_por_mes || {}, { folha_por_mes: CP.folha_por_mes || {}, detalhe_por_mes: CP.detalhe_por_mes || {}, aliquota: (Number(CP.aliquota_pct) || 0) / 100 });
    projetos.metodo_rateio = CP.metodo; projetos.aliquota_fonte = CP.aliquota_fonte; projetos.avisos = (CP.avisos || []).slice(0, 6); if (nP < n) projetos.aviso_periodo = 'Por projeto: últimos ' + nP + ' meses (limite da apuração de custo por projeto).';
  } catch (e) { faltando.push('Margem e caixa por projeto: ' + e.message); serie = MC.ajustarMargemBruta(serie, {}); }
  if (serie.some(x => x.margem_bruta == null)) faltando.push('Margem bruta de ' + serie.filter(x => x.margem_bruta == null).length + ' mês(es): o QuickBooks não tem conta de custo dos serviços e não há folha/horas apontadas no Maestro para esses meses');
  return { periodo: { de: L[0], ate: L[L.length - 1], meses: L.length }, mensal: serie, projetos, clientes: cli, prazos: { receber: pz, fornecedores: pf, ciclo_caixa_dias: pz.geral.prazo_medio_receb_dias != null && pf.prazo_medio_pagto_dias != null ? MC_r1(pz.geral.prazo_medio_receb_dias - pf.prazo_medio_pagto_dias) : null },
    capital_giro: { receber_aberto: MC_r2(aberto), receber_vencido: MC_r2(vencido), meses_de_receita_em_aberto: recMes > 0 ? MC_r1(aberto / recMes) : null, dias_de_receita_em_aberto: recMes > 0 ? MC_r1(aberto / (recMes / 30)) : null, saldo_minimo: saldoMin, saldos: bal },
    tributos: { regime_informado: 'Lucro Presumido (carga de 16,33%, informada pelo Fabio) — a confirmar com o contador', impostos_12m: MC_r2(imp12), carga_efetiva_pct: receita12 > 0 ? MC_r1(imp12 / receita12 * 100) : null, premissa_2027: '25% no planejamento; 24% em propostas a partir de jan/2027 (instrução do Fabio)',
      duvidas_contador: ['Lucro Presumido × Lucro Real: com a margem real, qual dá menos imposto no total (IRPJ/CSLL sobre 32% da receita × sobre o lucro)?', 'Reforma tributária: qual a alíquota efetiva de CBS/IBS para serviços de TI em 2027 e a regra de transição?', 'Retenções na fonte (IR, PIS/COFINS/CSLL, ISS, INSS) dos clientes grandes: o que vira crédito e quando é compensado?', 'ISS: município de incidência (Rio × São Paulo) por contrato e possibilidade de alíquota reduzida', 'Distribuição de lucros isenta × pró-labore × juros sobre capital próprio: o que otimiza a retirada?', 'Subscrição de produto (SaaS) e licenciamento: enquadramento, alíquota e se há benefício (Lei do Bem/ PADIS) para o Atlantyx OS', 'Antecipação de receita e parcelamento de tributos: custo financeiro e efeito no caixa']},
    cac: { comercial_12m: MC_r2(com12), clientes_novos_12m: novos.length, cac_cliente_novo: cacNovo, observacao: 'CAC = despesas de marketing/vendas/comissão/eventos do QuickBooks ÷ clientes com primeira fatura nos 12 meses. O custo de vender de novo ao cliente atual não é separado no QuickBooks — a confirmar.' },
    metas: { ebitda_12m: MC_r2(ebitda12), ebitda_pct: ebPct, caixa_operacional_12m: MC_r2(caixaOp12), conversao_caixa_12m: conv12, receita_12m: MC_r2(receita12), arr_proxy_pct: arrPct, meta_ebitda_pct: 30, meta_arr_2027_pct: 30, meta_arr_2031_pct: 60,
      veredito: { ebitda_acima_30: ebPct == null ? 'sem dado' : ebPct >= 30 ? 'sim' : 'não', arr_30_em_2027: arrPct == null ? 'sem dado' : arrPct >= 30 ? 'já acima' : 'não, hoje em ' + arrPct + '% (proxy)', caixa_positivo: serie.length ? (caixaOp12 > 0 ? 'sim' : 'não') : 'sem dado' }, tres_maiores_causas: causas },
    decisoes: [ { decisao: 'Cobrar entrada (ou 100% à vista) nos Sprints e a mensalidade do Atlantyx OS no início do mês', impacto_caixa: recMes > 0 ? 'reduzir o prazo médio em 15 dias libera cerca de R$ ' + MC_r2(recMes / 30 * 15).toLocaleString('pt-BR') + ' de caixa (receita média/dia × 15)' : 'a confirmar' },
      { decisao: 'Cobrança ativa dos recebíveis vencidos (régua e escalonamento por cliente)', impacto_caixa: 'R$ ' + MC_r2(vencido).toLocaleString('pt-BR') + ' hoje parados em faturas vencidas' },
      { decisao: 'Levar o EBITDA a 30% (preço-piso por dia vendido e corte de custo fixo)', impacto_caixa: ebPct != null && ebPct < 30 ? 'cerca de R$ ' + MC_r2((0.30 - ebPct / 100) * receita12).toLocaleString('pt-BR') + ' por ano a mais de resultado' : 'meta já atingida nos dados' } ],
    esteira: await esteiraCfg({}), faltando, avisos };
}
const MC_r1 = v => Math.round((Number(v) || 0) * 10) / 10, MC_r2 = v => Math.round((Number(v) || 0) * 100) / 100;
async function custoProjetos({ meses = 3, metodo, utilizacao_pct, margem_alvo_pct, fixo_manual, aliquota_pct, mes_fim, encargos_pct, ferramentas_mes, dias_uteis } = {}) {
  const cfgP = (await _kvFin(K_CH_CFG).catch(() => null)) || {}, mapa = (await _kvFin(K_MOTOR_CLI).catch(() => null)) || {};
  const hoje = _hojeBR(), n = Math.min(12, Math.max(1, parseInt(meses) || 3));
  const fimM = /^\d{4}-\d{2}$/.test(mes_fim || '') ? mes_fim : _addMesesData(hoje.substring(0, 7) + '-01', -1).substring(0, 7);
  const L = []; for (let i = n - 1; i >= 0; i--) L.push(_addMesesData(fimM + '-01', -i).substring(0, 7));
  const ini = L[0] + '-01', fim = _addMesesData(fimM + '-01', 1).substring(0, 8) + '01'; const fimD = _diasMais(fim, -1);
  const avisos = [];
  // 1) Maestro: folha, apontamentos, projetos
  let folhas = {}, apts = [], cad = [], oficiaisLista = [];
  let mkM = [], finM = []; let conferencia = null; // v3.543: marcos e termos do sistema por projeto (para conferir com a receita ligada)
  try { const S = await _maestroLer(['atlx_analistas_cad', 'atlx_apontamentos', 'atlx_pag_mensal', 'atlx_projetos_cad', 'atlx_proj_marcos', 'atlx_proj_financeiro']);
    mkM = Array.isArray(S.atlx_proj_marcos?.marcos) ? S.atlx_proj_marcos.marcos : (Array.isArray(S.atlx_proj_marcos) ? S.atlx_proj_marcos : []); finM = Array.isArray(S.atlx_proj_financeiro?.itens) ? S.atlx_proj_financeiro.itens : [];
    const ana = Array.isArray(S.atlx_analistas_cad) ? S.atlx_analistas_cad : (S.atlx_analistas_cad?.itens || []); apts = Array.isArray(S.atlx_apontamentos) ? S.atlx_apontamentos : (S.atlx_apontamentos?.itens || []);
    cad = Array.isArray(S.atlx_projetos_cad) ? S.atlx_projetos_cad : []; const st = PAGC.store(S.atlx_pag_mensal);
    for (const m of L) folhas[m] = PAGC.linhas(ana, apts, st, m).map(l => ({ nome: l.nome, cargo: l.cargo, valor: l.valor, horas: l.horas, vh: l.vh })); }
  catch (e) { avisos.push('Maestro (folha e apontamentos) indisponível: ' + e.message); }
  // 2) QuickBooks: fixo do mês e receita (faturas)
  const fixoMes = {}, ferrQb = {}; let receitas = [], aliqQb = null; // v3.516: ferrQb = despesas de software/nuvem por mês
  if (qbConfigurado()) { try { const token = await qbToken(), cfg = await _fv2Cfg();
      const pl = await qbPL(ini, fimD, token, '&summarize_column_by=Month', 'Accrual'); const F = _fv2Folhas(pl); let recT = 0, impT = 0;
      F.cols.slice(1).forEach((t, i) => { const col = (pl.Columns?.Column || [])[i + 1], sd = (col?.MetaData || []).find(x => x.Name === 'StartDate')?.Value; const mes = sd ? sd.substring(0, 7) : L[i]; if (!L.includes(mes)) return;
        let desp = 0; for (const f of F.folhas) { const v = f.cols[i] || 0; if (!v) continue; if (f.grupo === 'Income') { recT += v; continue; } if (f.grupo === 'OtherIncome') continue; const c = _camClasse(f.nome, f.grupo, cfg);
          if (c.classe === 'imposto') { impT += v; continue; } if (c.classe === 'retirada') continue; desp += v; if (/software|licen[cç]|assinatura|subscri|cloud|nuvem|\baws\b|amazon web|azure|google (cloud|workspace)|microsoft|office ?365|hosting|hospedagem|vercel|\bneon\b|anthropic|openai|github|atlassian|jira|slack|zoom|saas|ferramenta|tecnologia da informa/i.test(f.nome)) ferrQb[mes] = (ferrQb[mes] || 0) + v; }
        const folha = (folhas[mes] || []).reduce((s, l) => s + (Number(l.valor) || 0), 0); fixoMes[mes] = round(Math.max(0, desp - folha)); });
      if (recT > 0 && impT > 0) aliqQb = impT / recT;
      // receita: faturas do período, linhas sem imposto
      const inv = []; for (let pos = 1; pos <= 3001; pos += 1000) { const d = await qbQuery(`select * from Invoice where TxnDate >= '${ini}' and TxnDate <= '${fimD}' startposition ${pos} maxresults 1000`, token); const X = d?.QueryResponse?.Invoice || []; inv.push(...X); if (X.length < 1000) break; }
      // v3.456: projeto de verdade = os do Maestro que começam com "Oficial_" (os demais nomes são marcos/termos). A fatura vai para
      // o Oficial_ pelo (1) de-para salvo na tela, (2) marco do Maestro com o mesmo nome (o marco pertence a um Oficial_),
      // (3) item financeiro do Maestro, (4) palavra distintiva do nome do projeto (ex.: "jelta", "xplann") no texto, (5) cliente com um só projeto
      const sql = await getSql(); const lig = {}; try { (await sql`SELECT e.qb_invoice_id, t.projeto, t.marco_projeto, t.parcela, t.numero_termo FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.qb_invoice_id IS NOT NULL`).forEach(r => { lig[String(r.qb_invoice_id)] = r; }); } catch (_) {}
      const recMap = (await _kvFin(K_REC_PROJ).catch(() => null)) || {};
      // v3.457: Oficial_ que existe nos apontamentos/marcos/financeiro do Maestro mas não no cadastro também conta
      { const vistos = new Set(cad.map(p => chNorm(p.nome))); for (const n of [...apts.map(a => a.projeto || a.Projeto), ...mkM.map(m => m.proj), ...finM.map(f => f.proj)]) { const t = String(n || '').trim(); if (/^oficial[_\s-]/i.test(t) && !vistos.has(chNorm(t))) { vistos.add(chNorm(t)); cad.push({ nome: t, status: '', _so_maestro: true }); } } }
      const oficiais = (() => { const o = cad.filter(p => /^oficial[_\s-]/i.test(String(p.nome || '').trim())); return (o.length ? o : cad).map(p => ({ nome: String(p.nome).trim(), cliente: p.cliente || '', ativo: !/conclu|encerr|cancel|suspens|finaliz/i.test(p.status || '') })); })();
      const nomesOf = new Set(oficiais.map(o => o.nome)); oficiaisLista = oficiais;
      const STOP = new Set(['oficial', 'projeto', 'sistema', 'sustentacao', 'servicos', 'servico', 'atlanteam', 'atlantyx', 'desenvolvimento', 'integration', 'process', 'systems', 'kick', 'analytics', 'dados', 'data', 'cpfl', 'energia', 'grupo']);
      const toks = t => chNorm(t).split(' ').filter(w => w.length >= 4 && !STOP.has(w));
      const ofTok = oficiais.map(o => { const resto = o.nome.replace(/^oficial[_\s-]*/i, ''); const siglas = resto.split(/[_\s\-.]+/).filter(w => /^[A-Z0-9]{2,4}$/.test(w) && !STOP.has(w.toLowerCase())).map(w => w.toLowerCase());
        return { nome: o.nome, t: [...new Set([...toks(resto), ...siglas])] }; });
      const marcosOf = mkM.filter(m => m && m.nome && nomesOf.has(String(m.proj || '').trim())).map(m => ({ n: chNorm(m.nome), proj: String(m.proj).trim() })).filter(m => m.n.length >= 6);
      const finOf = finM.filter(f => f && nomesOf.has(String(f.proj || '').trim())).map(f => ({ n: chNorm([f.descricao, f.nome, f.termo, f.marco].filter(Boolean).join(' ')), proj: String(f.proj).trim() })).filter(f => f.n.length >= 6);
      const acharOficial = (rotulo, texto, cli) => {
        const r = chNorm(rotulo); if (r && recMap[r]) return { proj: recMap[r], como: 'de-para salvo' };
        const t = chNorm(texto); if (nomesOf.has(String(rotulo || '').trim())) return { proj: String(rotulo).trim(), como: 'nome do projeto' };
        const mk = marcosOf.find(m => t.includes(m.n) || (r && (m.n.includes(r) || r.includes(m.n)))); if (mk) return { proj: mk.proj, como: 'marco do Maestro' };
        const fi = finOf.find(f => r && (f.n.includes(r) || r.includes(f.n))); if (fi) return { proj: fi.proj, como: 'financeiro do Maestro' };
        const tt = new Set([...toks(texto), ...chNorm(texto).split(' ').filter(w => w.length >= 2 && w.length <= 4)]); const hits = ofTok.map(o => ({ nome: o.nome, n: o.t.filter(w => tt.has(w)).length })).filter(o => o.n > 0).sort((a, b) => b.n - a.n);
        if (hits.length && (hits.length === 1 || hits[0].n > hits[1].n)) return { proj: hits[0].nome, como: 'palavra do nome' };
        const doCli = oficiais.filter(o => o.cliente && chNorm(cli).includes(chNorm(o.cliente).split(' ')[0] || '~')); if (doCli.length === 1) return { proj: doCli[0].nome, como: 'único projeto do cliente' };
        return null; };
      // v3.551: NF informada no MARCO (Kanban de Marcos) ou no TERMO (Kanban de Faturamento) liga a fatura do QuickBooks ao projeto — mesmo sem qb_invoice_id gravado
      const nfProj = {}; { const nfk = x => String(x || '').replace(/\D/g, '').replace(/^0+/, '');
        try { (await sql`SELECT m.nota_fiscal, m.descricao, p.nome AS projeto, p.cliente FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id WHERE COALESCE(TRIM(m.nota_fiscal), '') <> ''`).forEach(m => { const a = acharOficial(m.projeto, [m.projeto, m.descricao, m.cliente].filter(Boolean).join(' '), m.cliente || ''); const k = nfk(m.nota_fiscal); if (a && k) nfProj[k] = a.proj; }); } catch (_) {}
        try { (await sql`SELECT e.nf_numero, t.projeto, t.marco_projeto FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE COALESCE(TRIM(e.nf_numero), '') <> ''`).forEach(t => { const a = acharOficial(t.projeto, [t.projeto, t.marco_projeto].filter(Boolean).join(' '), ''); const k = nfk(t.nf_numero); if (a && k && !nfProj[k]) nfProj[k] = a.proj; }); } catch (_) {}
        nfProj._k = nfk; }
      for (const i of inv) { const v = (i.Line || []).filter(l => l.DetailType === 'SalesItemLineDetail').reduce((s, l) => s + (parseFloat(l.Amount) || 0), 0) || (parseFloat(i.TotalAmt) || 0); if (!(v > 0)) continue;
        const cli = i.CustomerRef?.name || '', L0 = lig[String(i.Id)], linhas = (i.Line || []).map(l => l.Description).filter(Boolean).join(' ');
        const rotulo = L0?.projeto || cli, texto = [L0?.projeto, L0?.marco_projeto, L0?.parcela, linhas, i.PrivateNote, i.CustomerMemo?.value, cli].filter(Boolean).join(' ');
        const nfHit = nfProj[nfProj._k(i.DocNumber)]; const a = nfHit ? { proj: nfHit, como: 'NF do marco/termo' } : acharOficial(rotulo, texto, cli);
        receitas.push({ projeto: a ? a.proj : null, cliente: cli, valor: v, mes: String(i.TxnDate).substring(0, 7), rotulo, como: a?.como || null, doc: i.DocNumber || i.Id, id: i.Id }); }
      // v3.543: CONFERÊNCIA — marcos (Kanban de Marcos) e termos (Kanban de Faturamento) do período por projeto Oficial_, para achar receita que existe e não foi ligada ao projeto
      try { conferencia = {}; const cf = pr => (conferencia[pr] = conferencia[pr] || { marcos: 0, marcos_valor: 0, marcos_faturados: 0, marcos_faturados_valor: 0, termos: 0, termos_valor: 0, termos_com_fatura: 0, termos_com_fatura_valor: 0, itens: [] });
        const dS = d => (d instanceof Date ? d.toISOString() : String(d || '')).substring(0, 10), noPer = d => d && d >= ini && d <= fimD, SEM = '(sem projeto Oficial_)';
        const mk = await sql`SELECT m.id, m.descricao, m.valor, m.data_entrega, m.status_kanban, m.nota_fiscal, m.data_pagamento, p.nome AS projeto, p.cliente FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id WHERE COALESCE(m.valor, 0) > 0`.catch(() => []);
        for (const m of mk) { const d = dS(m.data_entrega); if (!noPer(d)) continue; const a = acharOficial(m.projeto, [m.projeto, m.descricao, m.cliente].filter(Boolean).join(' '), m.cliente || ''), X = cf(a ? a.proj : SEM), v = Number(m.valor) || 0;
          const fat = !!(String(m.nota_fiscal || '').trim() || m.data_pagamento || ['nf_emitida', 'aguardando_pagamento', 'concluido'].includes(m.status_kanban));
          X.marcos++; X.marcos_valor += v; if (fat) { X.marcos_faturados++; X.marcos_faturados_valor += v; } X.itens.push({ tipo: 'marco', nome: String(m.descricao || 'Marco').substring(0, 80), projeto_origem: m.projeto, valor: v, data: d, situacao: fat ? 'faturado' : 'só cadastrado (' + (m.status_kanban || '') + ')' }); }
        const tm = await sql`SELECT t.id, t.projeto, t.numero_termo, t.marco_projeto, t.status, COALESCE(t.data_termo, t.criado_em::date) AS em, COALESCE(NULLIF(SUM(COALESCE(NULLIF(e.nf_valor, 0), e.valor_parcela)), 0), MAX(t.valor_total_termo), 0) AS total, COUNT(e.qb_invoice_id) AS faturas
          FROM termos_faturamento t LEFT JOIN termos_empresas e ON e.termo_id = t.id WHERE COALESCE(t.status, '') <> 'cancelado' GROUP BY t.id`.catch(() => []);
        for (const t of tm) { const d = dS(t.em); if (!noPer(d)) continue; const a = acharOficial(t.projeto, [t.projeto, t.marco_projeto].filter(Boolean).join(' '), ''), X = cf(a ? a.proj : SEM), v = Number(t.total) || 0, fat = Number(t.faturas) > 0;
          X.termos++; X.termos_valor += v; if (fat) { X.termos_com_fatura++; X.termos_com_fatura_valor += v; } X.itens.push({ tipo: 'termo', nome: 'Termo ' + (t.numero_termo || '') + (t.marco_projeto ? ' · ' + String(t.marco_projeto).substring(0, 60) : ''), projeto_origem: t.projeto, valor: v, data: d, situacao: fat ? 'com fatura no QuickBooks' : 'sem fatura ligada (' + (t.status || '') + ')' }); }
        for (const X of Object.values(conferencia)) { for (const k of ['marcos_valor', 'marcos_faturados_valor', 'termos_valor', 'termos_com_fatura_valor']) X[k] = round(X[k]); X.itens.sort((a, b) => String(b.data).localeCompare(String(a.data))); X.itens = X.itens.slice(0, 40); }
      } catch (e) { conferencia = null; avisos.push('Conferência de marcos e termos: ' + e.message); }
    } catch (e) { avisos.push('QuickBooks: ' + e.message); } }
  else avisos.push('QuickBooks não configurado — sem custo fixo e sem receita.');
  const cfgFin = await _fv2Cfg().catch(() => ({})), aliq = aliquota_pct != null && aliquota_pct !== '' ? Number(aliquota_pct) / 100 : cfgP.aliquota_pct != null ? Number(cfgP.aliquota_pct) / 100 : cfgFin.aliquota_pct != null ? cfgFin.aliquota_pct / 100 : (aliqQb || 0.1615);
  // v3.460: APONTAMENTO → PROJETO OFICIAL_ — horas lançadas em nomes antigos ("CPFL Projeto Xplann", "Projeto Motriz") vão para o
  // Oficial_ certo: de-para salvo na tela (vazio = manter separado) ou a palavra característica do Oficial_ no nome (xplann,
  // bigdata, motriz, transmissao, jelta, sigla HC…), só quando um único Oficial_ ganha.
  const aptMap = (await _kvFin(K_APT_PROJ).catch(() => null)) || {}, aptLig = {};
  { const ofs = (oficiaisLista.length ? oficiaisLista : cad.filter(p => /^oficial[_\s-]/i.test(String(p.nome || '')))).map(o => String(o.nome || '').trim()).filter(Boolean);
    const cmp = t => chNorm(t).replace(/ /g, ''), STOP2 = new Set(['oficial', 'projeto', 'sistema', 'sustentacao', 'servicos', 'atlanteam', 'atlantyx', 'desenvolvimento', 'cpfl', 'energia', 'grupo', 'v2', '2026', '2025', '2027', 'banco', 'dados', 'gestao']);
    const ofT = ofs.map(n => ({ nome: n, t: [...new Set(n.replace(/^oficial[_\s-]*/i, '').split(/[_\s\-.]+/).map(cmp).filter(w => w.length >= 2 && !STOP2.has(w) && (w.length >= 4 || /^[a-z0-9]{2,3}$/.test(w))))] }));
    const alvo = nome => { const k = chNorm(nome); if (!k || /^oficial[_\s-]/i.test(String(nome).trim())) return null; if (k in aptMap) return aptMap[k] ? { proj: aptMap[k], como: 'de-para salvo' } : { proj: null, como: 'mantido separado' };
      const c = cmp(nome), pal = new Set(chNorm(nome).split(' '));
      const sc = ofT.map(o => { const m = o.t.filter(w => w.length <= 3 ? pal.has(w) : c.includes(w)); return { nome: o.nome, n: m.length, cob: o.t.length ? m.length / o.t.length : 0 }; }).filter(x => x.n > 0)
        .sort((a, b) => b.n - a.n || b.cob - a.cob);
      if (sc.length && (sc.length === 1 || sc[0].n > sc[1].n || sc[0].cob > sc[1].cob)) return { proj: sc[0].nome, como: 'palavra do nome' }; return null; };
    const nomesApt = [...new Set(apts.filter(a => L.includes(String(a.data || '').slice(0, 7))).map(a => String(a.projeto || a.Projeto || '').trim()).filter(Boolean))];
    for (const n of nomesApt) { const a = alvo(n); if (a) aptLig[n] = a; }
    apts = apts.map(a => { const n = String(a.projeto || a.Projeto || '').trim(), x = aptLig[n]; return x?.proj ? { ...a, projeto: x.proj } : a; }); }
  // v3.462: projetos que NÃO começam com Oficial_ e são ALAVANCAS DE PRODUTO (Pipeline de Ideias: IA Sales, Connect IA…) —
  // entram na lista de motores e, sem marcação, já vão para o motor Produtos
  const alavancas = new Map(); { let ideias = []; try { ideias = (await (await getSql())`SELECT titulo FROM ideias`).map(r => chNorm(r.titulo)).filter(t => t.length >= 4); } catch (_) {}
    const RXP = /\b(ia|ai|gpt|bot|agente|produto|plataforma|saas|app|sales|vendas ia|connect|maestro|sentinel|atlantyx os)\b/i;
    const ofSet = new Set((oficiaisLista.length ? oficiaisLista.map(o => o.nome) : []).map(chNorm));
    const nomes = new Set([...cad.map(p => String(p.nome || '').trim()), ...apts.filter(a => L.includes(String(a.data || '').slice(0, 7))).map(a => String(a.projeto || a.Projeto || '').trim())].filter(n => n && !/^oficial[_\s-]/i.test(n) && !ofSet.has(chNorm(n))));
    for (const n of nomes) { const k = chNorm(n), ide = ideias.find(t => t === k || (t.length >= 5 && (k.includes(t) || t.includes(k)))); const isIA = RXP.test(n);
      if (ide || isIA) alavancas.set(n, { nome: n, por: ide ? 'Pipeline de Ideias' : 'nome de produto' }); } }
  const _motorProj = (pr, cli) => { const m = motorDoNome(mapa, pr, cli); if (m !== 'projetos') return m; const marcado = Object.keys(mapa).some(k => chNorm(pr) === k || chNorm(pr).includes(k)); return !marcado && alavancas.has(pr) ? 'produtos' : m; };
  const R = chApurar({ meses: L, folhas, apts, receitas, fixoMes, aliquota: aliq, metodo: metodo || cfgP.metodo || 'horas', utilizacao: (Number(utilizacao_pct ?? cfgP.utilizacao_pct) || 75) / 100,
    margem_alvo: (Number(margem_alvo_pct ?? cfgP.margem_alvo_pct) || 30) / 100, fixoManual: fixo_manual !== undefined && fixo_manual !== '' && fixo_manual != null ? Number(fixo_manual) : (cfgP.fixo_manual ?? null),
    motorDe: (pr, cli) => _motorProj(pr, cli) });
  R.avisos = avisos.concat(R.avisos); R.aliquota_fonte = aliquota_pct != null && aliquota_pct !== '' ? 'informada' : cfgP.aliquota_pct != null ? 'configurada aqui' : cfgFin.aliquota_pct != null ? 'alíquota efetiva da DRE' : aliqQb ? 'impostos ÷ receita do QuickBooks no período' : 'padrão 16,15%';
  R.fixo_mes = fixoMes; R.mapa_motores = mapa; R.parametros = cfgP;
  { const nf = L.filter(m => ferrQb[m] != null).length, mediaF = nf ? L.reduce((x, m) => x + (ferrQb[m] || 0), 0) / L.length : 0; // v3.516: custo por pessoa-dia
    R.pessoa_dia = chPessoaDia(R, { encargos_pct: encargos_pct ?? cfgP.encargos_pct ?? 0, ferramentas_mes: ferramentas_mes !== undefined && ferramentas_mes !== '' ? ferramentas_mes : (cfgP.ferramentas_mes ?? null), ferramentas_qb_mes: mediaF, dias_uteis: dias_uteis || cfgP.dias_uteis || 21 }); }
  R.clientes = [...new Set(receitas.map(r => r.cliente).filter(Boolean))].sort().map(c => ({ cliente: c, motor: motorDoNome(mapa, c), marcado: Object.keys(mapa).some(k => chNorm(c).includes(k) || k.includes(chNorm(c))) }));
  R.alavancas = [...alavancas.values()].map(a => ({ ...a, motor: _motorProj(a.nome, '') }));
  R.apontamentos_ligados = Object.entries(aptLig).map(([nome, x]) => ({ nome, projeto: x.proj, como: x.como }));
  R.apontamentos_nomes = [...new Set(apts.filter(a => L.includes(String(a.data || '').slice(0, 7))).map(a => String(a.projeto || a.Projeto || '').trim()).filter(n => n && !/^oficial[_\s-]/i.test(n)))].sort();
  // v3.456: só projetos ATIVOS + concluídos que tiveram hora apontada ou receita no período
  { const comMov = new Set([...R.projetos.filter(p => p.horas_mes > 0 || p.receita_mes > 0).map(p => p.projeto)]);
    const base = oficiaisLista.length ? oficiaisLista : cad.map(p => ({ nome: String(p.nome || '').trim(), ativo: !/conclu|encerr|cancel|suspens|finaliz/i.test(p.status || '') })).filter(p => p.nome);
    R.projetos_maestro = base.filter(p => p.ativo || comMov.has(p.nome)).map(p => p.nome);
    R.projetos_para_ligar = [...base.filter(p => p.ativo).map(p => p.nome).sort(), ...base.filter(p => !p.ativo).map(p => p.nome + ' (concluído)').sort()];
    const nomesBase = new Set(base.map(p => p.nome)), lista = new Set(R.projetos_maestro);
    R.projetos = R.projetos.filter(p => !nomesBase.has(p.projeto) || lista.has(p.projeto) || p.horas_mes > 0 || p.receita_mes > 0);
    R.projetos_concluidos_ocultos = base.filter(p => !p.ativo && !comMov.has(p.nome)).length; }
  { const g = {}; receitas.filter(r => !r.projeto).forEach(r => { const k = r.rotulo || r.cliente || '?'; const x = g[k] = g[k] || { rotulo: k, cliente: r.cliente, valor: 0, faturas: [] }; x.valor = round(x.valor + r.valor); x.faturas.push(r.doc); });
    R.receitas_sem_projeto = Object.values(g).map(x => ({ ...x, valor_mes: round(x.valor / L.length) })).sort((a, b) => b.valor - a.valor);  if (R.receitas_sem_projeto.length) R.avisos.unshift(R.receitas_sem_projeto.length + ' receita(s) sem projeto Oficial_ (' + R.receitas_sem_projeto.reduce((t, x) => t + x.valor, 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ' no período) — ligue no quadro "🔗 Receita → projeto Oficial_" para a margem dos projetos ficar certa.'); }
  R.receitas_ligadas = receitas.filter(r => r.projeto).reduce((o, r) => { const k = r.rotulo + '→' + r.projeto; (o[k] = o[k] || { rotulo: r.rotulo, projeto: r.projeto, como: r.como, valor: 0 }).valor = round(o[k].valor + r.valor); return o; }, {});
  R.receitas_ligadas = Object.values(R.receitas_ligadas).sort((a, b) => b.valor - a.valor);
  R.faturas_proj = receitas.map(r => ({ id: r.id, projeto: r.projeto || null })); R.conferencia = conferencia;
  R.faturas_detalhe = receitas.reduce((o, r) => { const k = r.projeto || '(sem projeto Oficial_)'; (o[k] = o[k] || []).push({ doc: r.doc, cliente: r.cliente, valor: round(r.valor), mes: r.mes, como: r.como || 'não ligada' }); return o; }, {}); // v3.536: fatura → projeto (para o recebido por projeto da tela Margem × Caixa)
  return R;
}
async function impostosCadastrar({ itens = [] } = {}) {
  if (!Array.isArray(itens) || !itens.length) throw new Error('Escolha pelo menos um imposto');
  const hoje = _hojeBR(), feitos = [], erros = [];
  for (const it of itens.slice(0, 40)) {
    try {
      const rec = ['mensal', 'trimestral'].includes(it.recorrencia) ? it.recorrencia : null; if (!rec) throw new Error('recorrência inválida');
      const valor = num(it.valor); if (!(valor > 0)) throw new Error('valor inválido');
      const dia = Math.min(28, Math.max(1, parseInt(it.dia) || 20));
      const r = await despesaCriarReplicar({ descricao: String(it.descricao || it.tributo).substring(0, 120), fornecedor: String(it.fornecedor || it.tributo).substring(0, 120), valor, dia_vencimento: dia,
        categoria: String(it.categoria || 'Impostos').substring(0, 80), recorrencia: rec, data_inicio: impProxVenc(rec, dia, hoje), meses: 12, lancar_qb: false });
      feitos.push({ tributo: it.tributo, despesa_id: r.despesa_id, ocorrencias: r.ocorrencias, primeira: r.primeira });
    } catch (e) { erros.push((it.tributo || '?') + ': ' + e.message); }
  }
  return { cadastrados: feitos.length, feitos, erros };
}
// 2. Cria a despesa programada + 12 ocorrências + (opcional) 12 Bills no QuickBooks
async function despesaCriarReplicar({ descricao, fornecedor, valor, dia_vencimento, categoria, recorrencia = 'mensal', data_inicio, meses = 12, lancar_qb = false } = {}) {
  if (!descricao || !valor) throw new Error('descricao e valor obrigatórios');
  const sql = await getSql();
  const hoje = _hojeBR(); // v3.223: horário de Brasília
  const dia = Math.min(31, Math.max(1, parseInt(dia_vencimento) || parseInt(hoje.substring(8, 10))));
  // v3.223: dia 29–31 limitado ao fim do mês (antes "2026-02-31" quebrava o cadastro)
  let inicio = _addMesesData(data_inicio || `${hoje.substring(0, 7)}-${String(dia).padStart(2, '0')}`, 0);
  if (inicio < hoje) inicio = _addMesesData(`${inicio.substring(0, 7)}-${String(dia).padStart(2, '0')}`, 1);
  const id = 'dp_' + Date.now().toString(36);
  await sql`INSERT INTO despesas_programadas (id, descricao, categoria, valor, recorrencia, dia_vencimento, data_inicio, ativa, fornecedor, criado_em, atualizado_em)
    VALUES (${id}, ${descricao}, ${categoria || 'Despesa recorrente'}, ${num(valor)}, ${recorrencia}, ${dia}, ${inicio}, true, ${fornecedor || descricao}, NOW(), NOW())`;
  const passo = recorrencia === 'trimestral' ? 3 : recorrencia === 'anual' ? 12 : 1;
  // v3.223: "12 meses" = ocorrências DENTRO de 12 meses (antes anual criava 12 anos e trimestral 3 anos — e 12 Bills no QB)
  const n = recorrencia === 'unica' ? 1 : Math.max(1, Math.ceil(Math.min(parseInt(meses) || 12, 24) / passo));
  const criadas = [];
  for (let i = 0; i < n; i++) {
    const dt = _addMesesData(`${inicio.substring(0, 7)}-${String(dia).padStart(2, '0')}`, i * passo);
    const oid = `oco_${id}_${dt}`; // v3.223: mesmo padrão do "Regerar" (ids diferentes duplicavam tudo)
    await sql`INSERT INTO despesas_ocorrencias (id, despesa_id, data_prevista, valor, status, criado_em)
      VALUES (${oid}, ${id}, ${dt}, ${num(valor)}, 'prevista', NOW()) ON CONFLICT (id) DO NOTHING`;
    criadas.push({ id: oid, data: dt });
  }
  let lancadas = 0, errosQb = [];
  if (lancar_qb) {
    for (const o of criadas) {
      try { await despLancarQb({ ocorrencia_id: o.id }); lancadas++; await qbEsperar(250); }
      catch (e) { errosQb.push(`${o.data}: ${e.message.substring(0, 80)}`); if (errosQb.length >= 3) { errosQb.push('parando — corrija o fornecedor no QuickBooks e use "replicar" depois'); break; } }
    }
  }
  return { despesa_id: id, ocorrencias: criadas.length, primeira: criadas[0]?.data, ultima: criadas[criadas.length - 1]?.data,
    lancadas_no_qb: lancadas, erros_qb: errosQb };
}

// 3. Ajusta uma despesa (valor/dia) e replica nas ocorrências futuras — criando até 12 meses à frente
async function despesaAjustarReplicar({ despesa_id, valor, dia_vencimento, a_partir_de, meses = 12, lancar_qb = false, atualizar_qb = false } = {}) {
  if (!despesa_id) throw new Error('despesa_id obrigatório');
  const sql = await getSql();
  const d = (await sql`SELECT * FROM despesas_programadas WHERE id = ${despesa_id}`)[0];
  if (!d) throw new Error('Despesa não encontrada');
  const hoje = _hojeBR(); // v3.223
  const desde = a_partir_de || hoje;
  const novoValor = valor != null ? num(valor) : num(d.valor);
  const novoDia = parseInt(dia_vencimento) || parseInt(d.dia_vencimento) || parseInt(desde.substring(8, 10));
  await sql`UPDATE despesas_programadas SET valor = ${novoValor}, dia_vencimento = ${novoDia}, atualizado_em = NOW() WHERE id = ${despesa_id}`;

  // ocorrências futuras pendentes: ajusta valor e dia
  const futuras = await sql`SELECT id, data_prevista, qb_txn_id FROM despesas_ocorrencias
    WHERE despesa_id = ${despesa_id} AND data_prevista >= ${desde} AND status IN ('prevista', 'lancada', 'pendente') ORDER BY data_prevista`; // v3.223: antes só 'pendente' — ajustava 0
  let ajustadas = 0, criadas = 0, qbAtualizadas = 0, errosQb = [];
  for (const o of futuras) {
    // v3.224: já lançada no QuickBooks e sem "atualizar Bills" — não mexe (a conta lá manteria a data antiga e as telas divergiriam)
    if (o.qb_txn_id && !atualizar_qb) continue;
    const dt = _dStr(o.data_prevista); // v3.223: o banco devolve Date — String() dava "Fri Oct" e quebrava o ajuste
    const ultimo = new Date(parseInt(dt.substring(0, 4)), parseInt(dt.substring(5, 7)), 0).getDate();
    let novaData = `${dt.substring(0, 7)}-${String(Math.min(novoDia, ultimo)).padStart(2, '0')}`;
    if (novaData < hoje && dt >= hoje) novaData = dt; // v3.223: o novo dia já passou neste mês — não cria "atraso" falso; vale do próximo mês
    await sql`UPDATE despesas_ocorrencias SET valor = ${novoValor}, data_prevista = ${novaData} WHERE id = ${o.id}`;
    ajustadas++;
    if (atualizar_qb && o.qb_txn_id) {
      try { await _qbAtualizarBill(o.qb_txn_id, { valor: novoValor, dataVencimento: novaData }); qbAtualizadas++; await qbEsperar(250); }
      catch (e) { errosQb.push(`${novaData}: ${e.message.substring(0, 80)}`); }
    }
  }
  // completa até `meses` à frente
  const passo = d.recorrencia === 'trimestral' ? 3 : d.recorrencia === 'anual' ? 12 : 1;
  if (d.recorrencia !== 'unica') {
    const base = `${desde.substring(0, 7)}-01`;
    const existentes = new Set((await sql`SELECT TO_CHAR(data_prevista, 'YYYY-MM') AS m FROM despesas_ocorrencias WHERE despesa_id = ${despesa_id}`).map(r => r.m));
    for (let i = 0; i < Math.min(parseInt(meses) || 12, 24); i += passo) {
      const dt0 = _addMesesData(base, i);
      const mes = dt0.substring(0, 7);
      if (existentes.has(mes)) continue;
      const ultimo = new Date(parseInt(mes.substring(0, 4)), parseInt(mes.substring(5, 7)), 0).getDate();
      const dt = `${mes}-${String(Math.min(novoDia, ultimo)).padStart(2, '0')}`;
      if (dt < hoje) continue;
      if (d.data_fim && dt > _dStr(d.data_fim)) continue; // v3.223: respeita o fim da despesa
      const oid = `oco_${despesa_id}_${dt}`;
      await sql`INSERT INTO despesas_ocorrencias (id, despesa_id, data_prevista, valor, status, criado_em)
        VALUES (${oid}, ${despesa_id}, ${dt}, ${novoValor}, 'prevista', NOW()) ON CONFLICT (id) DO NOTHING`;
      criadas++;
      if (lancar_qb) { try { await despLancarQb({ ocorrencia_id: oid }); await qbEsperar(250); } catch (e) { errosQb.push(`${dt}: ${e.message.substring(0, 80)}`); } }
    }
  }
  return { despesa_id, valor: novoValor, dia_vencimento: novoDia, a_partir_de: desde,
    ocorrencias_ajustadas: ajustadas, ocorrencias_criadas: criadas, bills_atualizadas_qb: qbAtualizadas, erros_qb: errosQb };
}

// Atualiza uma Bill existente no QuickBooks (valor e vencimento) — leitura → SyncToken → update
async function _qbAtualizarBill(billId, { valor, dataVencimento }) {
  const token = await qbToken();
  const atual = (await qbQuery(`select * from Bill where Id = '${String(billId).replace(/'/g, '')}'`, token))?.QueryResponse?.Bill?.[0];
  if (!atual) throw new Error('Bill não encontrada no QuickBooks');
  if (parseFloat(atual.Balance || 0) <= 0) throw new Error('Bill já paga — não altera');
  if ((atual.Line || []).filter(l => l.DetailType !== 'SubTotalLineDetail').length > 1) throw new Error('conta a pagar com várias linhas no QuickBooks — ajuste lá (o sistema não reescreve linhas)'); // v3.223
  const linha = (atual.Line || []).find(l => l.DetailType === 'AccountBasedExpenseLineDetail') || atual.Line?.[0];
  const corpo = { ...atual, sparse: true, DueDate: dataVencimento || atual.DueDate, TotalAmt: valor,
    Line: [{ ...linha, Amount: valor }] };
  delete corpo.Balance; delete corpo.MetaData;
  return await qbFetch('/bill?minorversion=65', token, 'POST', corpo);
}

// ═══ v2.28: IMPORTAÇÃO OFX — o extrato do BANCO contra o extrato CONTÁBIL do QuickBooks ═══
// OFX dos bancos brasileiros é SGML (tags sem fechamento) e às vezes vem em latin-1. O parser
// abaixo não depende de XML válido: pega cada <STMTTRN>...</STMTTRN> e lê as tags por regex.
function parseOfx(texto) {
  const t = String(texto || '');
  const tag = (bloco, nome) => { const m = bloco.match(new RegExp('<' + nome + '>([^<\\r\\n]*)', 'i')); return m ? m[1].trim() : null; };
  const data = v => { if (!v) return null; const m = v.match(/(\d{4})(\d{2})(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
  const conta = { banco: tag(t, 'BANKID'), agencia: tag(t, 'BRANCHID'), conta: tag(t, 'ACCTID'), moeda: tag(t, 'CURDEF') };
  const periodo = { de: data(tag(t, 'DTSTART')), ate: data(tag(t, 'DTEND')) };
  const saldoFinal = parseFloat((tag(t, 'BALAMT') || '').replace(',', '.'));
  const dataSaldo = data(tag(t, 'DTASOF'));
  const blocos = t.match(/<STMTTRN>[\s\S]*?(?=<STMTTRN>|<\/BANKTRANLIST>|<LEDGERBAL>|$)/gi) || [];
  const lanc = blocos.map(b => {
    const valor = parseFloat((tag(b, 'TRNAMT') || '0').replace(',', '.'));
    return { data: data(tag(b, 'DTPOSTED')), valor: Math.abs(valor), tipo: valor >= 0 ? 'entrada' : 'saida',
      tipo_banco: tag(b, 'TRNTYPE'), fitid: tag(b, 'FITID'), doc: tag(b, 'CHECKNUM') || tag(b, 'REFNUM'),
      descricao: [tag(b, 'NAME'), tag(b, 'MEMO')].filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim() };
  }).filter(l => l.data && !isNaN(l.valor));
  return { conta, periodo, saldo_final: isNaN(saldoFinal) ? null : saldoFinal, data_saldo: dataSaldo, lancamentos: lanc, total: lanc.length };
}

async function conciliarOfx({ ofx_texto, conta_id = null, tolerancia_dias = 3 } = {}) {
  if (!ofx_texto) throw new Error('Envie o conteúdo do arquivo OFX');
  const ofx = parseOfx(ofx_texto);
  if (!ofx.total) throw new Error('Nenhum lançamento encontrado no OFX — confira se é um extrato de conta corrente.');
  // v3.231: o OFX é de UMA conta — comparar com todas as contas somadas dava sempre "divergente"
  if (!conta_id) throw new Error('Escolha no filtro a conta bancária deste arquivo OFX (o extrato do banco é de uma conta só).');
  const de = ofx.periodo.de || ofx.lancamentos.reduce((s, l) => l.data < s ? l.data : s, ofx.lancamentos[0].data);
  const ate = ofx.periodo.ate || ofx.lancamentos.reduce((s, l) => l.data > s ? l.data : s, ofx.lancamentos[0].data);
  const ext = await extratoConsolidado({ data_inicio: de, data_fim: ate, conta_id, incluir_simulados: false });
  const qb = (ext.lancamentos || []).filter(l => l.tipo === 'entrada' || l.tipo === 'saida');
  const usados = new Set();
  const dias = (a, b) => Math.abs((new Date(a) - new Date(b)) / 86400000);
  const casados = [], soBanco = [];
  for (const b of ofx.lancamentos) {
    let melhor = null;
    for (const q of qb) {
      if (usados.has(q.id) || q.tipo !== b.tipo) continue;
      if (Math.abs(q.valor - b.valor) > 0.01) continue;
      const d = dias(q.data, b.data);
      if (d > tolerancia_dias) continue;
      if (!melhor || d < melhor.d) melhor = { q, d };
    }
    if (melhor) { usados.add(melhor.q.id); casados.push({ banco: b, qb: melhor.q, dias: Math.round(melhor.d) }); }
    else soBanco.push(b);
  }
  const soQb = qb.filter(q => !usados.has(q.id));
  // Saldo: o do OFX é o oficial do banco na data; comparar com o contábil
  let saldoQbNaData = null;
  try { saldoQbNaData = await qbSaldoContaNaData({ conta_id, data: ofx.data_saldo || ate }); } catch (_) {}
  const difSaldo = (ofx.saldo_final != null && saldoQbNaData != null) ? round(ofx.saldo_final - saldoQbNaData) : null;
  const r = { ofx: { conta: ofx.conta, periodo: { de, ate }, total: ofx.total, saldo_final: ofx.saldo_final, data_saldo: ofx.data_saldo },
    casados: casados.length,
    so_no_banco: soBanco, so_no_quickbooks: soQb.map(q => ({ id: q.id, data: q.data, valor: q.valor, tipo: q.tipo, descricao: q.descricao, origem: q.origem })),
    saldo_quickbooks_na_data: saldoQbNaData, diferenca_saldo: difSaldo,
    resumo: { casados: casados.length, so_banco: soBanco.length, so_qb: soQb.length,
      valor_so_banco: round(soBanco.reduce((s, l) => s + (l.tipo === 'entrada' ? l.valor : -l.valor), 0)),
      valor_so_qb: round(soQb.reduce((s, l) => s + (l.tipo === 'entrada' ? l.valor : -l.valor), 0)),
      pct_conciliado: ofx.total ? Math.round(casados.length / ofx.total * 100) : 0 },
    veredito: !soBanco.length && !soQb.length && Math.abs(difSaldo || 0) < 1 ? 'conciliado' : (soBanco.length || Math.abs(difSaldo || 0) >= 1) ? 'divergente' : 'atenção',
    leitura: [] };
  if (soBanco.length) r.leitura.push(`${soBanco.length} lançamento(s) estão no banco e NÃO no QuickBooks — falta lançar (ou o QB tem data/valor diferente).`);
  if (soQb.length) r.leitura.push(`${soQb.length} lançamento(s) estão no QuickBooks e NÃO no banco — podem ser duplicados, futuros ou lançados na conta errada.`);
  if (difSaldo != null && Math.abs(difSaldo) >= 1) r.leitura.push(`O saldo do banco (${fmtBR(ofx.saldo_final)}) difere do contábil (${fmtBR(saldoQbNaData)}) em ${fmtBR(Math.abs(difSaldo))}.`);
  if (r.veredito === 'conciliado') r.leitura.push('Banco e QuickBooks batem: todos os lançamentos casaram e o saldo confere.');
  return r;
}

// ═══ v2.26: FATURAS VENCIDAS HÁ MAIS DE 30 DIAS SEM CONCILIAÇÃO ═══
async function faturasVencidasSemConciliar({ dias = 30 } = {}) {
  if (!qbConfigurado()) return { faturas: [], erro: 'QuickBooks não configurado' };
  const token = await qbToken();
  const d = await qbQuery(`select * from Invoice where Balance > '0' orderby DueDate asc maxresults 1000`, token);
  const hoje = new Date();
  const corte = new Date(hoje.getTime() - dias * 86400000).toISOString().split('T')[0];
  const lista = (d?.QueryResponse?.Invoice || [])
    .map(i => ({ id: i.Id, doc: i.DocNumber, cliente: i.CustomerRef?.name, valor: round(parseFloat(i.TotalAmt || 0)),
      saldo: round(parseFloat(i.Balance || 0)), emissao: i.TxnDate, vencimento: i.DueDate || i.TxnDate, sync_token: i.SyncToken,
      dias_vencida: Math.floor((hoje - new Date(i.DueDate || i.TxnDate)) / 86400000) }))
    .filter(i => i.vencimento <= corte);
  return { faturas: lista, total: lista.length, valor_total: round(lista.reduce((s, i) => s + i.saldo, 0)), corte, dias };
}

// Exclui uma fatura em aberto do QuickBooks. IRREVERSÍVEL — só pela tela de conciliação, com confirmação.
async function qbExcluirInvoice({ invoice_id, motivo, confirmar } = {}) {
  if (confirmar !== 'EXCLUIR') throw new Error('Confirmação obrigatória: envie confirmar = "EXCLUIR"');
  if (!invoice_id) throw new Error('invoice_id obrigatório');
  const token = await qbToken();
  const atual = await qbQuery(`select * from Invoice where Id = '${String(invoice_id).replace(/'/g, '')}'`, token);
  const inv = atual?.QueryResponse?.Invoice?.[0];
  if (!inv) throw new Error('Fatura não encontrada no QuickBooks (já excluída?)');
  if (parseFloat(inv.Balance || 0) <= 0) throw new Error('Esta fatura já está paga/baixada — não excluir.');
  const r = await qbFetch(`/invoice?operation=delete&minorversion=65`, token, 'POST', { Id: inv.Id, SyncToken: inv.SyncToken });
  console.log(`[QB] Invoice ${inv.DocNumber || inv.Id} EXCLUÍDA — motivo: ${motivo || 'não informado'}`);
  try {
    const sql = await getSql();
    await sql`UPDATE termos_empresas SET qb_invoice_id = NULL, qb_invoice_doc = NULL, qb_erro = ${'fatura excluída do QB em ' + new Date().toISOString().substring(0,10) + (motivo ? ': ' + motivo : '')} WHERE qb_invoice_id = ${String(inv.Id)}`;
  } catch (_) {}
  return { excluida: true, doc: inv.DocNumber, valor: parseFloat(inv.TotalAmt || 0), resposta: r?.Invoice?.status || 'Deleted' };
}

// ═══ v2.26: CONCILIAÇÃO DE DESPESAS — Bill em aberto que JÁ FOI PAGA pelo extrato ═══
// Padrão: a despesa foi lançada como Bill (a pagar) e depois paga direto na conta (Purchase/
// cheque), sem baixar a Bill. Resultado: o valor conta duas vezes — uma no extrato, outra no
// "a pagar". A varredura casa Bill em aberto × saída no extrato do mesmo fornecedor e valor,
// no mês anterior ao vigente. A exclusão da Bill duplicada é manual, uma a uma.
async function despesasDuplicadas({ mes, ano } = {}) {
  // v3.224: usa a MESMA regra do fluxo/agenda (_billsPagasPorFora): conta a pagar VENCIDA em aberto × saída do extrato do mesmo
  // fornecedor, mesmo valor (saldo em aberto), até 45 dias, um-para-um, sem contar pagamentos de outras contas (BillPayment).
  // Antes: só o mês anterior, valor total em vez do saldo, e o pagamento de setembro podia "casar" com a conta de outubro.
  // Sem mes/ano = todas as vencidas (até ~18 meses); com mes/ano = só as que vencem naquele mês.
  if (!qbConfigurado()) return { duplicadas: [], erro: 'QuickBooks não configurado' };
  const token = await qbToken();
  const bills = await _qbBillsPaginado(`Balance > '0'`, token);
  const hoje = _hojeBR();
  let ini = null, fim = null;
  if (mes && ano) { const m = parseInt(mes), a = parseInt(ano); ini = `${a}-${String(m).padStart(2, '0')}-01`; fim = _dataNoMes(`${a}-${String(m).padStart(2, '0')}`, 31); }
  const alvo = bills.filter(b => { const v = b.DueDate || b.TxnDate; return v && v < hoje && (!ini || (v >= ini && v <= fim)); })
    .map(b => ({ id: b.Id, data: b.DueDate || b.TxnDate, valor: parseFloat(b.Balance || 0), valor_total: parseFloat(b.TotalAmt || 0), fornecedor: b.VendorRef?.name || '', doc: b.DocNumber || '' }));
  const mapa = await _billsPagasPorFora(alvo, { timeoutMs: 40000 });
  const duplicadas = alvo.filter(b => mapa.has(_bpfId(b.id))).map(b => { const m = mapa.get(_bpfId(b.id));
    return { bill_id: b.id, doc: b.doc, fornecedor: b.fornecedor, valor: round(b.valor), vencimento: b.data, extrato_data: m.data, extrato_descricao: m.descricao, extrato_valor: m.valor, dias: m.dias, confianca: m.confianca }; })
    .sort((x, y) => String(x.vencimento).localeCompare(String(y.vencimento)));
  return { mes: mes ? parseInt(mes) : null, ano: ano ? parseInt(ano) : null, todas_vencidas: !ini, duplicadas, total: duplicadas.length, valor_total: round(duplicadas.reduce((s, d) => s + d.valor, 0)),
    bills_no_mes: alvo.length,
    aviso: 'Cada linha é uma conta a pagar vencida em aberto cujo pagamento já aparece no extrato (lançado como despesa avulsa). Excluir a conta remove a duplicidade do "a pagar" — o pagamento real no extrato fica, e a despesa da Agenda ligada a ela fica como paga.' };
}

async function qbExcluirBill({ bill_id, motivo, confirmar, pago_em = null } = {}) {
  if (confirmar !== 'EXCLUIR') throw new Error('Confirmação obrigatória: envie confirmar = "EXCLUIR"');
  if (!bill_id) throw new Error('bill_id obrigatório');
  const token = await qbToken();
  const atual = await qbQuery(`select * from Bill where Id = '${String(bill_id).replace(/'/g, '')}'`, token);
  const b = atual?.QueryResponse?.Bill?.[0];
  if (!b) throw new Error('Conta a pagar não encontrada no QuickBooks (já excluída?)');
  if (parseFloat(b.Balance || 0) <= 0) throw new Error('Esta conta já está paga/baixada — não excluir.');
  // trava: só do mês anterior ao vigente (ou antes) — nunca do mês corrente
  const iniMesAtual = _hojeBR().substring(0, 7) + '-01'; // v3.224: Brasília
  if ((b.DueDate || b.TxnDate) >= iniMesAtual) {
    // v3.224: do mês corrente, só se já VENCEU e o pagamento está confirmado no extrato (re-verificado aqui no servidor)
    const venc = b.DueDate || b.TxnDate; let ok = false;
    if (venc < _hojeBR()) { try { const m = await _billsPagasPorFora([{ id: b.Id, data: venc, valor: parseFloat(b.Balance || 0), valor_total: parseFloat(b.TotalAmt || 0), fornecedor: b.VendorRef?.name || '' }], { timeoutMs: 40000 }); ok = m.has(_bpfId(b.Id)); if (ok && !pago_em) pago_em = m.get(_bpfId(b.Id)).data; } catch (_) {} }
    if (!ok) throw new Error('Do mês corrente só dá para excluir conta a pagar vencida cujo pagamento já esteja no extrato.');
  }
  const r = await qbFetch(`/bill?operation=delete&minorversion=65`, token, 'POST', { Id: b.Id, SyncToken: b.SyncToken });
  // v3.224: a ocorrência da Agenda ligada a esta conta (duplicada do extrato) fica PAGA — antes seguia 'lancada' apontando para nada
  try { const sql = await getSql(); await sql`UPDATE despesas_ocorrencias SET status = 'paga', data_pagamento = COALESCE(${/^\d{4}-\d{2}-\d{2}$/.test(String(pago_em || '')) ? pago_em : null}, data_pagamento, ${_hojeBR()}), qb_txn_id = NULL WHERE qb_txn_id = ${b.Id} AND status <> 'paga'`; } catch (_) {}
  console.log(`[QB] Bill ${b.DocNumber || b.Id} (${b.VendorRef?.name}) EXCLUÍDA — motivo: ${motivo || 'duplicada com o extrato'}`);
  return { excluida: true, doc: b.DocNumber, fornecedor: b.VendorRef?.name, valor: parseFloat(b.TotalAmt || 0) };
}

// v2.26: conciliação manual de UM termo — botão no card/detalhe
async function conciliarTermo({ termo_id } = {}) {
  if (!termo_id) throw new Error('termo_id obrigatório');
  const sql = await getSql();
  const notas = await sql`SELECT nf_data FROM termos_empresas WHERE termo_id = ${termo_id} AND nf_numero IS NOT NULL`;
  if (!notas.length) return { termo_id, resumo: { total: 0 }, aviso: 'Este termo não tem notas com número/valor/data para conciliar.' };
  // roda a conciliação nos meses em que as notas dessa termo vencem
  const meses = new Set();
  notas.forEach(n => { const m = String(n.nf_data || '').match(/(\d{4})-(\d{2})/) || String(n.nf_data || '').match(/(\d{2})\/(\d{4})/);
    if (m) { const ano = m[1].length === 4 ? m[1] : m[2], mes = m[1].length === 4 ? m[2] : m[1];
      const d = new Date(parseInt(ano), parseInt(mes) - 1 + 1, 1); meses.add(`${d.getFullYear()}-${d.getMonth() + 1}`);
      const d2 = new Date(parseInt(ano), parseInt(mes) - 1, 1); meses.add(`${d2.getFullYear()}-${d2.getMonth() + 1}`); } });
  let itens = [];
  for (const k of meses) { const [a, m] = k.split('-').map(Number);
    const r = await conciliacaoNotasExtrato({ mes: m, ano: a, aplicar: true, termo_id });
    itens.push(...(r.notas || []).filter(x => x.termo_id === termo_id)); }
  const vistos = new Set(); itens = itens.filter(x => !vistos.has(x.empresa_id) && vistos.add(x.empresa_id));
  const t = await sql`SELECT conciliado, conciliado_em FROM termos_faturamento WHERE id = ${termo_id}`;
  return { termo_id, notas: itens, conciliado: !!t[0]?.conciliado,
    resumo: { total: itens.length, conciliadas: itens.filter(x => x.situacao === 'conciliada').length,
      em_atraso: itens.filter(x => x.situacao === 'em_atraso').length } };
}

async function conciliacaoNotasExtrato({ mes, ano, prazo_dias = 30, tolerancia_dias = 10, tolerancia_pct = 2, aplicar = true, conta_id = null, termo_id = null } = {}) {
  const sql = await getSql();
  for (const col of ['conciliado_em TIMESTAMPTZ', 'conciliado_extrato_id TEXT', 'conciliado_extrato_data TEXT', 'conciliado_obs TEXT', 'cnpj TEXT']) {
    try { await _q(sql, `ALTER TABLE termos_empresas ADD COLUMN IF NOT EXISTS ${col}`); } catch (_) {}
  }
  // v2.35: confere se as colunas existem de fato — se o ALTER falhou por permissão, avisa com o remédio
  const chk = await sql`SELECT column_name FROM information_schema.columns WHERE table_name='termos_empresas' AND column_name IN ('conciliado_em','pagamento_status')`;
  if (chk.length < 2) {
    const e = new Error('A tabela termos_empresas está sem as colunas de conciliação (conciliado_em / pagamento_status) e o sistema não tem permissão para criá-las.');
    e.dica = 'Abra /api/financeiro?manutencao=schema para ver tudo que falta e copie o script para o console SQL do Neon.';
    throw e;
  }
  for (const col of ['conciliado BOOLEAN DEFAULT false', 'conciliado_em TIMESTAMPTZ']) {
    try { await _q(sql, `ALTER TABLE termos_faturamento ADD COLUMN IF NOT EXISTS ${col}`); } catch (_) {}
  }
  const hoje = new Date();
  const m = parseInt(mes) || (hoje.getMonth() + 1), a = parseInt(ano) || hoje.getFullYear();
  const mesIni = `${a}-${String(m).padStart(2,'0')}-01`;
  const mesFim = `${a}-${String(m).padStart(2,'0')}-${String(new Date(a, m, 0).getDate()).padStart(2,'0')}`;

  // 1. Notas cujo pagamento ESPERADO (emissão + prazo) cai no mês, mais as ainda não conciliadas de meses anteriores
  const notas = await sql`SELECT e.id, e.termo_id, e.empresa, e.cnpj, e.nf_numero, e.nf_valor, e.nf_data, e.pagamento_status, e.pagamento_data,
      e.conciliado_em, e.conciliado_extrato_id, t.numero_termo, t.projeto, t.contratante, t.status AS termo_status
    FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id
    WHERE e.nf_numero IS NOT NULL AND e.nf_valor IS NOT NULL AND e.nf_valor > 0
      AND t.status NOT IN ('elaboracao','aprovacao')
    ORDER BY e.nf_data`;
  const parseData = v => { if (!v) return null; const s = String(v); const m2 = s.match(/(\d{4})-(\d{2})-(\d{2})/) || s.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (!m2) return null; return m2[0].includes('/') ? `${m2[3]}-${m2[2]}-${m2[1]}` : m2[0]; };
  const addDias = (d, n) => new Date(new Date(d + 'T12:00:00').getTime() + n * 86400000).toISOString().split('T')[0];
  const candidatas = notas.map(n => {
    const emissao = parseData(n.nf_data);
    const esperado = emissao ? addDias(emissao, prazo_dias) : null;
    return { ...n, emissao, esperado, janela_ini: esperado ? addDias(esperado, -tolerancia_dias) : null, janela_fim: esperado ? addDias(esperado, tolerancia_dias) : null };
  }).filter(n => n.esperado && (n.esperado >= mesIni && n.esperado <= mesFim || (!n.conciliado_em && n.esperado < mesIni)))
    .filter(n => !termo_id || n.termo_id === termo_id); // v3.231: conciliar UM termo não mexe nos outros termos do mês

  if (!candidatas.length) return { mes: m, ano: a, notas: [], resumo: { total: 0 }, aviso: 'Nenhuma nota com pagamento esperado neste mês.' };

  // 2. Receitas do extrato no intervalo que cobre todas as janelas — e também as datas de
  //    pagamento registradas nos termos (v2.40), para a 3ª tentativa ter onde procurar
  let ini = candidatas.reduce((s, n) => n.janela_ini < s ? n.janela_ini : s, mesIni);
  let fim = candidatas.reduce((s, n) => n.janela_fim > s ? n.janela_fim : s, mesFim);
  candidatas.forEach(n => { const dp = parseData(n.pagamento_data); if (dp) { if (addDias(dp, -3) < ini) ini = addDias(dp, -3); if (addDias(dp, 3) > fim) fim = addDias(dp, 3); } });
  const ext = await extratoConsolidado({ data_inicio: ini, data_fim: fim, conta_id, incluir_simulados: false });
  const receitas = (ext.lancamentos || []).filter(l => l.tipo === 'entrada' && l.valor > 0);
  // v3.231: o recebimento de uma nota JÁ conciliada fica reservado — antes outra nota do mesmo valor podia "pegar" ele
  const usadas = new Set(candidatas.filter(n => n.conciliado_em && n.conciliado_extrato_id).map(n => String(n.conciliado_extrato_id)));
  const normN = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ');
  // v2.41: CNPJ dos clientes do QuickBooks (nome → CNPJ), para casar pela identidade fiscal.
  // A receita do extrato traz a contraparte (nome do cliente); o cliente no QB tem o CNPJ.
  const cnpjPorNome = {};
  try {
    const token = await qbToken();
    const cli = (await qbQuery(`select Id, DisplayName, CompanyName, PrimaryTaxIdentifier from Customer where Active = true maxresults 1000`, token))?.QueryResponse?.Customer || [];
    cli.forEach(c => { const cnpj = String(c.PrimaryTaxIdentifier || '').replace(/[^0-9]/g, ''); if (cnpj.length >= 11) { [c.DisplayName, c.CompanyName].filter(Boolean).forEach(n => cnpjPorNome[normN(n).trim()] = cnpj); } });
  } catch (e) { console.warn('[conc] clientes QB:', e.message); }
  const cnpjDaReceita = r => { const n = normN(r.contraparte || '').trim(); if (cnpjPorNome[n]) return cnpjPorNome[n];
    const d = String(r.descricao || '').replace(/[^0-9]/g, ''); const m = d.match(/\d{14}/); return m ? m[0] : null; };   // CNPJ escrito na descrição também vale
  receitas.forEach(r => r._cnpj = cnpjDaReceita(r));
  // Retenções: IRRF 1,5% + PIS/COFINS/CSLL 4,65% + ISS até 5% + INSS 11% em alguns casos → o líquido
  // pode ficar em ~78% da nota. Quando a IDENTIDADE bate (nº da NF ou CNPJ), aceitamos esse intervalo.
  const RET_MIN = 0.78, RET_MAX = 1.005;
  const valorCompativelComRetencao = (recebido, nota) => recebido >= nota * RET_MIN && recebido <= nota * RET_MAX;

  // 3. Casamento nota a nota
  // v2.39: PRIMEIRO procura o NÚMERO DA NOTA na descrição do lançamento ("PAGAMENTO NF 1180",
  // "NFS-e 1180", "NF1180"). Quando está lá, é prova direta — casa sem depender de valor
  // aproximado nem de janela de data (aceita até 90 dias, porque o cliente pode atrasar).
  // Só sem o número na descrição é que cai no casamento por valor + data + nome.
  const numeroNaDescricao = (descricao, nf) => {
    const d = String(descricao || '').toUpperCase().replace(/[.\-\/]/g, ' ');
    const n = String(nf || '').replace(/^0+/, '').replace(/[^0-9]/g, '');
    if (!n || n.length < 3) return false;
    // número como palavra inteira, aceitando zeros à esquerda na descrição ("001180")
    return new RegExp('(^|[^0-9])0*' + n + '([^0-9]|$)').test(d) &&
           (/\b(NF|NFS|NFSE|NFE|NOTA|N[ºO°]?|FAT|FATURA|DOC)\b/.test(d) || d.replace(/[^0-9]/g, '').length <= n.length + 6);
  };
  const resultado = [];
  for (const n of candidatas) {
    const valor = num(n.nf_valor), tol = Math.max(valor * tolerancia_pct / 100, 1);
    // v3.231: nota já conciliada mantém o recebimento dela (não é casada de novo)
    if (n.conciliado_em && n.conciliado_extrato_id) { const r0 = receitas.find(r => String(r.id) === String(n.conciliado_extrato_id));
      resultado.push({ empresa_id: n.id, termo_id: n.termo_id, termo: n.numero_termo, projeto: n.projeto, cliente: n.contratante, empresa: n.empresa, nf: n.nf_numero, valor, emissao: n.emissao, esperado: n.esperado,
        ja_conciliada: true, situacao: 'conciliada', extrato_data: r0?.data || n.conciliado_extrato_data || null, extrato_valor: r0?.valor ?? null, extrato_descricao: r0?.descricao || '', confianca: 'alta' }); continue; }
    let melhor = null;
    // 3a. pelo número da nota na descrição
    for (const r of receitas) {
      if (usadas.has(r.id)) continue;
      if (!numeroNaDescricao(r.descricao, n.nf_numero)) continue;
      const dist = Math.abs((new Date(r.data) - new Date(n.esperado)) / 86400000);
      if (dist > 90) continue;
      const valorBate = Math.abs(r.valor - valor) <= tol;
      const comRetencao = !valorBate && valorCompativelComRetencao(r.valor, valor);
      if (!valorBate && !comRetencao) continue;          // número bate mas valor fora de qualquer retenção plausível: não é esta
      const score = 1.0 - (valorBate ? 0 : 0.05);        // número na descrição vale mais que tudo
      if (!melhor || score > melhor.score) melhor = { r, score, dist, nome: true, por_numero: true, valor_bate: valorBate, com_retencao: comRetencao };
    }
    // 3a2. v2.41: pelo CNPJ do cliente — identidade fiscal + valor líquido plausível (com retenção) + até 60 dias
    const cnpjNota = String(n.cnpj || '').replace(/[^0-9]/g, '');
    if (!melhor && cnpjNota.length >= 11) for (const r of receitas) {
      if (usadas.has(r.id)) continue;
      if (!r._cnpj || r._cnpj !== cnpjNota) continue;
      const valorBate = Math.abs(r.valor - valor) <= tol;
      const comRetencao = !valorBate && valorCompativelComRetencao(r.valor, valor);
      if (!valorBate && !comRetencao) continue;
      const dist = Math.abs((new Date(r.data) - new Date(n.esperado)) / 86400000);
      if (dist > 60) continue;
      const score = 0.95 - dist * 0.002 - (valorBate ? 0 : 0.03);
      if (!melhor || score > melhor.score) melhor = { r, score, dist, nome: true, por_cnpj: true, valor_bate: valorBate, com_retencao: comRetencao };
    }
    // 3b. senão, por valor + janela + nome
    if (!melhor) for (const r of receitas) {
      if (usadas.has(r.id)) continue;
      if (Math.abs(r.valor - valor) > tol) continue;
      if (r.data < n.janela_ini || r.data > n.janela_fim) continue;
      const dist = Math.abs((new Date(r.data) - new Date(n.esperado)) / 86400000);
      const chave = normN(n.empresa || n.contratante).split(' ').find(w => w.length >= 4) || '';
      const nome = chave && normN(r.descricao).includes(chave);
      const score = (1 - dist / (tolerancia_dias + 1)) * 0.6 + (nome ? 0.4 : 0.2);
      if (!melhor || score > melhor.score) melhor = { r, score, dist, nome, por_numero: false, valor_bate: true };
    }
    // 3c. v2.40: senão, pela DATA DE PAGAMENTO registrada no termo. Se alguém anotou quando
    // pagou (manual ou sync), olhamos o extrato nessa data (±3 dias) atrás de uma receita
    // com o valor da nota — fora da janela padrão, porque a data registrada vale mais que o prazo.
    const dataPagTermo = parseData(n.pagamento_data);
    if (!melhor && dataPagTermo) {
      const jiP = addDias(dataPagTermo, -3), jfP = addDias(dataPagTermo, 3);
      for (const r of receitas) {
        if (usadas.has(r.id)) continue;
        if (Math.abs(r.valor - valor) > tol) continue;
        if (r.data < jiP || r.data > jfP) continue;
        const dist = Math.abs((new Date(r.data) - new Date(n.esperado)) / 86400000);
        const distPag = Math.abs((new Date(r.data) - new Date(dataPagTermo)) / 86400000);
        const score = 0.85 - distPag * 0.03;
        if (!melhor || score > melhor.score) melhor = { r, score, dist, nome: false, por_numero: false, por_data_termo: true, valor_bate: true };
      }
      // A data de pagamento do termo pode estar fora do período de extrato carregado — avisar
      if (!melhor && (dataPagTermo < ini || dataPagTermo > fim)) n._aviso_data_termo = `O termo diz que foi pago em ${dataPagTermo.split('-').reverse().join('/')}, fora do período consultado (${ini.split('-').reverse().join('/')} a ${fim.split('-').reverse().join('/')}). Consulte esse mês.`;
    }
    const item = { empresa_id: n.id, termo_id: n.termo_id, termo: n.numero_termo, projeto: n.projeto, cliente: n.contratante,
      empresa: n.empresa, nf: n.nf_numero, valor, emissao: n.emissao, esperado: n.esperado,
      ja_conciliada: !!n.conciliado_em };
    if (melhor) {
      usadas.add(melhor.r.id);
      Object.assign(item, { situacao: 'conciliada', extrato_data: melhor.r.data, extrato_valor: melhor.r.valor,
        extrato_descricao: melhor.r.descricao, dias_do_esperado: Math.round(melhor.dist), nome_bateu: melhor.nome,
        por_numero_nf: !!melhor.por_numero, por_cnpj: !!melhor.por_cnpj, por_data_termo: !!melhor.por_data_termo, valor_bate: melhor.valor_bate !== false,
        cnpj_nota: cnpjNota || null, cnpj_receita: melhor.r._cnpj || null,
        retencao: melhor.com_retencao ? round(valor - melhor.r.valor) : 0,
        retencao_pct: melhor.com_retencao ? round((valor - melhor.r.valor) / valor * 100) : 0,
        confianca: (melhor.por_numero || melhor.por_cnpj) ? 'alta' : (melhor.score >= 0.75 ? 'alta' : 'media'),
        alerta: melhor.com_retencao ? `Recebido ${fmtBR(melhor.r.valor)} de uma nota de ${fmtBR(valor)}: diferença de ${fmtBR(round(valor - melhor.r.valor))} (${round((valor - melhor.r.valor) / valor * 100)}%) — compatível com retenção de impostos`
          : (melhor.por_numero && melhor.valor_bate === false) ? `NF ${n.nf_numero} citada na descrição, mas o valor recebido (${fmtBR(melhor.r.valor)}) difere da nota (${fmtBR(valor)})` : null });
      if (aplicar && !n.conciliado_em) {
        await sql`UPDATE termos_empresas SET conciliado_em = NOW(), conciliado_extrato_id = ${String(melhor.r.id)},
          conciliado_extrato_data = ${melhor.r.data}, pagamento_status = 'pago', pagamento_data = COALESCE(pagamento_data, ${melhor.r.data}),
          pagamento_origem = COALESCE(pagamento_origem, 'conciliacao_extrato') WHERE id = ${n.id}`;
      }
    } else {
      const atrasada = n.esperado < hoje.toISOString().split('T')[0];
      Object.assign(item, { situacao: atrasada ? 'em_atraso' : 'aguardando',
        dias_atraso: atrasada ? Math.floor((hoje - new Date(n.esperado)) / 86400000) : 0,
        pagamento_data_termo: parseData(n.pagamento_data) || null, aviso: n._aviso_data_termo || null });
    }
    resultado.push(item);
  }

  // 4. Termo conciliado = todas as notas dele conciliadas
  const porTermo = {};
  resultado.forEach(x => { (porTermo[x.termo_id] = porTermo[x.termo_id] || []).push(x); });
  const termosConciliados = [];
  for (const [tid, itens] of Object.entries(porTermo)) {
    const todas = await sql`SELECT COUNT(*)::int AS n, COUNT(conciliado_em)::int AS c FROM termos_empresas WHERE termo_id = ${tid} AND nf_numero IS NOT NULL`;
    const completo = todas[0] && todas[0].n > 0 && todas[0].n === todas[0].c;
    if (completo) {
      termosConciliados.push(tid);
      if (aplicar) await sql`UPDATE termos_faturamento SET conciliado = true, conciliado_em = COALESCE(conciliado_em, NOW()) WHERE id = ${tid}`;
    }
    // v3.231: as empresas pagas pelo extrato atualizam o status do TERMO (antes ficava em "pagamento" e seguia nos alertas)
    if (aplicar && itens.some(x => x.situacao === 'conciliada')) { try { const fat = await import('./faturamento.js'); await fat.recalcularPagamentoTermo(tid); } catch (e) { console.warn('[conc] recalcular termo', tid, e.message); } }
  }

  // 5. Receitas do mês que não casaram com nota nenhuma
  const orfas = receitas.filter(r => !usadas.has(r.id) && r.data >= mesIni && r.data <= mesFim)
    .map(r => ({ data: r.data, descricao: r.descricao, valor: r.valor }));

  const conc = resultado.filter(x => x.situacao === 'conciliada');
  return { mes: m, ano: a, periodo_extrato: { de: ini, ate: fim }, notas: resultado, receitas_sem_nota: orfas,
    termos_conciliados: termosConciliados,
    resumo: { total: resultado.length, conciliadas: conc.length,
      aguardando: resultado.filter(x => x.situacao === 'aguardando').length,
      em_atraso: resultado.filter(x => x.situacao === 'em_atraso').length,
      valor_conciliado: round(conc.reduce((s, x) => s + x.valor, 0)),
      valor_em_atraso: round(resultado.filter(x => x.situacao === 'em_atraso').reduce((s, x) => s + x.valor, 0)),
      termos_fechados: termosConciliados.length, receitas_sem_nota: orfas.length,
      valor_sem_nota: round(orfas.reduce((s, r) => s + r.valor, 0)) },
    parametros: { prazo_dias, tolerancia_dias, tolerancia_pct }, aplicado: !!aplicar };
}

// ═══ v1.87: CONCILIAÇÃO DE RECEBÍVEIS ═══
// Cruza três fontes: termos aprovados → notas fiscais emitidas → faturas no QuickBooks.
// Regra de negócio: o contas a receber futuro deve conter OU o valor total do termo,
// OU as notas uma a uma, com vencimento ~30 dias após a emissão.
async function conciliacaoRecebiveis({ tolerancia_valor_pct = 2, tolerancia_dias = 10, prazo_padrao_dias = 30, apenas_futuros = true } = {}) {
  const sql = await getSql();
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)

  // 1. Termos aprovados, com empresas e notas
  let termos = [];
  try {
    termos = await sql`SELECT t.id, t.numero_termo, t.projeto, t.contratante, t.periodo_medicao,
        t.valor_total_termo, t.status, t.aprovado_em, t.nf_soma
      FROM termos_faturamento t
      WHERE t.status IN ('emissao_nf','envio_nf','pagamento','pago','concluido') /* v3.231: status atuais do Kanban */
      ORDER BY t.aprovado_em DESC NULLS LAST LIMIT 200`;
  } catch (e) { return { erro: 'Não consegui ler os termos: ' + e.message }; }
  if (!termos.length) return { termos: [], resumo: { total: 0 }, aviso: 'Nenhum termo aprovado encontrado.' };

  const ids = termos.map(t => t.id);
  const empresas = await sql`SELECT * FROM termos_empresas WHERE termo_id = ANY(${ids})`;
  const notas = await sql`SELECT * FROM termos_notas_encontradas WHERE termo_id = ANY(${ids})`;

  // 2. Faturas no QuickBooks (em aberto = contas a receber futuro)
  let invoices = [];
  if (qbConfigurado()) {
    try {
      const token = await qbToken();
      const d = await qbQuery(`select * from Invoice where Balance > '0' orderby DueDate asc maxresults 1000`, token);
      invoices = (d?.QueryResponse?.Invoice || []).map(i => ({
        id: i.Id, doc: i.DocNumber, cliente: i.CustomerRef?.name,
        valor: round(parseFloat(i.TotalAmt || 0)), saldo: round(parseFloat(i.Balance || 0)),
        emissao: i.TxnDate, vencimento: i.DueDate || i.TxnDate,
      }));
    } catch (e) { return { erro: 'QuickBooks: ' + e.message }; }
  }
  const invUsadas = new Set();
  const dias = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

  const resultados = termos.map(t => {
    const emps = empresas.filter(e => e.termo_id === t.id);
    const nts = notas.filter(n => n.termo_id === t.id);
    const valorTermo = num(t.valor_total_termo);
    const somaNotas = round(nts.reduce((s, n) => s + num(n.nf_valor), 0));

    // Data de referência: emissão da nota mais recente (ou aprovação do termo)
    const datasNf = nts.map(n => n.email_data || n.criado_em).filter(Boolean).sort();
    const emissaoRef = (datasNf[datasNf.length - 1] || t.aprovado_em || '');
    const emissao = emissaoRef ? String(emissaoRef).substring(0, 10) : null;
    const vencimentoEsperado = emissao
      ? new Date(new Date(emissao).getTime() + prazo_padrao_dias * 86400000).toISOString().split('T')[0] : null;

    // 3. Procurar no QuickBooks: total do termo OU nota a nota
    const tolV = v => Math.max(v * (tolerancia_valor_pct / 100), 1);
    const achados = { por_total: null, por_nota: [], sobra: [] };

    // a) uma fatura com o valor total do termo
    const porTotal = invoices.find(i => !invUsadas.has(i.id) && Math.abs(i.valor - valorTermo) <= tolV(valorTermo));
    if (porTotal) { achados.por_total = porTotal; invUsadas.add(porTotal.id); }

    // b) senão, uma fatura por nota
    if (!porTotal && nts.length) {
      nts.forEach(n => {
        const vn = num(n.nf_valor);
        if (!vn) return;
        const inv = invoices.find(i => !invUsadas.has(i.id) && Math.abs(i.valor - vn) <= tolV(vn));
        if (inv) { invUsadas.add(inv.id); achados.por_nota.push({ nota: n.nf_numero, valor: vn, invoice: inv }); }
        else achados.sobra.push({ nota: n.nf_numero, valor: vn, motivo: 'sem fatura correspondente no QuickBooks' });
      });
    }

    // 4. Conferir datas de pagamento (a do QuickBooks é a referência)
    const invsDoTermo = achados.por_total ? [achados.por_total] : achados.por_nota.map(x => x.invoice);
    const conferenciaData = invsDoTermo.map(i => {
      const d = vencimentoEsperado ? dias(vencimentoEsperado, i.vencimento) : null;
      return { doc: i.doc, vencimento_qb: i.vencimento, vencimento_esperado: vencimentoEsperado,
        diferenca_dias: d, dentro_tolerancia: d == null ? null : Math.abs(d) <= tolerancia_dias };
    });

    // 5. Diagnóstico
    const problemas = [];
    const valorNoQb = round(invsDoTermo.reduce((s, i) => s + i.valor, 0));
    if (!invsDoTermo.length) {
      // v1.87: não basta dizer "não achei" — procurar a fatura mais próxima ajuda a decidir.
      // Pode ser a mesma cobrança com valor digitado errado, ou um desconto não previsto.
      const proxima = invoices.filter(i => !invUsadas.has(i.id))
        .map(i => ({ ...i, dif: Math.abs(i.valor - valorTermo) }))
        .sort((a, b) => a.dif - b.dif)[0];
      if (proxima && proxima.dif <= valorTermo * 0.35) {
        problemas.push({ g:'alta',
          txt: `Nenhuma fatura com o valor do termo (${fmtBR(valorTermo)}). A mais próxima é ${proxima.doc || '(s/nº)'} de ${fmtBR(proxima.valor)} — diferença de ${fmtBR(proxima.dif)}${proxima.cliente ? ' · cliente ' + proxima.cliente : ''}.` });
        achados.candidata = { doc: proxima.doc, valor: proxima.valor, diferenca: round(proxima.dif),
          vencimento: proxima.vencimento, cliente: proxima.cliente };
      } else {
        problemas.push({ g:'alta', txt: `Nenhuma fatura no contas a receber do QuickBooks para este termo (${fmtBR(valorTermo)}).` });
      }
    } else if (Math.abs(valorNoQb - valorTermo) > tolV(valorTermo)) {
      problemas.push({ g:'alta', txt: `Valor no QuickBooks (${fmtBR(valorNoQb)}) difere do termo (${fmtBR(valorTermo)}) em ${fmtBR(Math.abs(valorNoQb - valorTermo))}.` });
    }
    if (nts.length && Math.abs(somaNotas - valorTermo) > tolV(valorTermo)) {
      problemas.push({ g:'media', txt: `Soma das notas (${fmtBR(somaNotas)}) difere do termo (${fmtBR(valorTermo)}).` });
    }
    if (!nts.length) problemas.push({ g:'media', txt: 'Termo aprovado sem nota fiscal anexada.' });
    achados.sobra.forEach(s => problemas.push({ g:'media', txt: `NF ${s.nota} (${fmtBR(s.valor)}): ${s.motivo}.` }));
    conferenciaData.filter(c => c.dentro_tolerancia === false).forEach(c => {
      problemas.push({ g:'media', txt: `Fatura ${c.doc}: vencimento ${String(c.vencimento_qb).substring(0,10)} está ${Math.abs(c.diferenca_dias)} dia(s) ${c.diferenca_dias > 0 ? 'depois' : 'antes'} do esperado (${prazo_padrao_dias} dias da emissão).` });
    });

    return {
      termo_id: t.id, numero: t.numero_termo, projeto: t.projeto, cliente: t.contratante,
      periodo: t.periodo_medicao, status: t.status,
      valor_termo: valorTermo, soma_notas: somaNotas, valor_no_qb: valorNoQb,
      qtd_notas: nts.length, qtd_empresas: emps.length,
      emissao_referencia: emissao, vencimento_esperado: vencimentoEsperado,
      casamento: achados.por_total ? 'valor total do termo' : (achados.por_nota.length ? 'nota a nota' : 'não encontrado'),
      fatura_candidata: achados.candidata || null,
      faturas: invsDoTermo.map(i => ({ doc: i.doc, valor: i.valor, vencimento: i.vencimento, emissao: i.emissao })),
      conferencia_data: conferenciaData,
      problemas,
      situacao: problemas.some(p => p.g === 'alta') ? 'critico' : problemas.length ? 'atencao' : 'ok',
    };
  });

  // Faturas no QB que não casaram com nenhum termo
  const orfas = invoices.filter(i => !invUsadas.has(i.id))
    .filter(i => !apenas_futuros || String(i.vencimento || '') >= hoje)
    .map(i => ({ doc: i.doc, cliente: i.cliente, valor: i.valor, vencimento: i.vencimento }));

  return {
    termos: resultados,
    faturas_sem_termo: orfas,
    resumo: {
      total: resultados.length,
      ok: resultados.filter(r => r.situacao === 'ok').length,
      atencao: resultados.filter(r => r.situacao === 'atencao').length,
      critico: resultados.filter(r => r.situacao === 'critico').length,
      valor_termos: round(resultados.reduce((s, r) => s + r.valor_termo, 0)),
      valor_no_qb: round(resultados.reduce((s, r) => s + r.valor_no_qb, 0)),
      faturas_sem_termo: orfas.length,
      valor_sem_termo: round(orfas.reduce((s, o) => s + o.valor, 0)),
    },
    parametros: { tolerancia_valor_pct, tolerancia_dias, prazo_padrao_dias },
  };
}

async function conciliacaoSugestoes({ data_inicio, data_fim, score_min = 0.55, conta_id = null, tipo = 'todos', apenas_futuros = false, janela_dias = 30 } = {}) {
  const sql = await getSql();
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio || new Date(Date.now() - 60 * 86400 * 1000).toISOString().split('T')[0];
  // v3.109: "só lançamentos futuros" com fim = hoje nunca trazia nada — estende o fim para 90 dias à frente
  const fim = apenas_futuros ? ((data_fim && data_fim > _diasMais(hoje, 90)) ? data_fim : _diasMais(hoje, 90)) : (data_fim || hoje);

  // 1. Buscar lançamentos REAIS (QB + simulados − ocultos) no período
  const ext = await extratoConsolidado({ conta_id, data_inicio: ini, data_fim: fim, incluir_simulados: false }); // v3.113: simulação não é movimento do banco
  let reais = ext.lancamentos || [];

  // v1.89: aplica os filtros da tela. Antes o seletor existia mas ninguém lia o valor —
  // "somente receitas" continuava trazendo despesas.
  if (tipo === 'receitas') reais = reais.filter(l => l.tipo === 'entrada');
  else if (tipo === 'despesas') reais = reais.filter(l => l.tipo === 'saida');
  else reais = reais.filter(l => l.tipo === 'entrada' || l.tipo === 'saida');  // exclui 'referencia'

  if (apenas_futuros) {
    reais = reais.filter(l => String(l.data) > hoje);
  }

  // 2. Já tem conciliação aprovada/rejeitada para algum deles?
  let realIds = reais.map(r => r.id);
  const jaProcessados = realIds.length
    ? await sql`SELECT real_id, status FROM conciliacoes WHERE real_id = ANY(${realIds})`
    : [];
  const mapaProcessados = new Map(jaProcessados.map(c => [c.real_id, c.status]));

  // 3. Buscar referências candidatas: despesas programadas pendentes + AR QB
  const ocorPrev = await sql`SELECT o.*, d.descricao AS desc_d, d.categoria AS cat_d, d.fornecedor
    FROM despesas_ocorrencias o
    LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
    -- v1.20.9 FIX: 'atrasada' nunca é gravado em lugar nenhum (morto); faltava 'lancada'
    -- (desde v1.20.6, despesa lançada no QB vira 'lancada' e sumia do pool de conciliação)
    WHERE o.status IN ('prevista', 'lancada')
      AND o.data_prevista BETWEEN ${new Date(new Date(ini).getTime() - 30*86400*1000).toISOString().split('T')[0]} AND ${new Date(new Date(fim).getTime() + 30*86400*1000).toISOString().split('T')[0]}`;

  const arQB = [];
  if (qbConfigurado()) {
    try {
      const token = await qbToken();
      const data = await qbQuery(`select * from Invoice where Balance > '0'`, token);
      const invs = data?.QueryResponse?.Invoice || [];
      for (const inv of invs) {
        arQB.push({
          id: 'inv_' + inv.Id,
          tipo: 'invoice',
          data: inv.DueDate || inv.TxnDate,
          // v1.88: guardamos emissão e vencimento separados. Uma nota emitida em julho é paga
          // em agosto — comparar a entrada do extrato só com a emissão penalizava o casamento
          // certo. O que importa é: a emissão veio ANTES do recebimento, e o vencimento está
          // próximo dele.
          emissao: inv.TxnDate,
          vencimento: inv.DueDate || inv.TxnDate,
          valor: parseFloat(inv.Balance || 0),
          valor_total: parseFloat(inv.TotalAmt || inv.Balance || 0),
          descricao: (inv.CustomerRef?.name || 'Invoice ') + ' #' + (inv.DocNumber || inv.Id),
          cliente: inv.CustomerRef?.name || '',
        });
      }
    } catch {}
  }

  // 4. Para cada REAL não-processado, gerar sugestões
  const sugestoes = [];
  for (const r of reais) {
    if (mapaProcessados.has(r.id)) continue;

    const candidatos = [];

    // Despesas saídas → match com ocorPrev (saídas)
    if (r.tipo === 'saida') {
      for (const o of ocorPrev) {
        const oV = parseFloat(o.valor);
        const score = calcScore(r.valor, oV, r.data, String(o.data_prevista).split('T')[0],
                                r.descricao, (o.desc_d || '') + ' ' + (o.fornecedor || ''));
        if (score >= score_min) {
          candidatos.push({
            ref_id: o.id,
            ref_tipo: 'despesa_ocorrencia',
            ref_data: String(o.data_prevista).split('T')[0],
            ref_valor: oV,
            ref_descricao: o.desc_d + (o.fornecedor ? ` (${o.fornecedor})` : ''),
            score,
          });
        }
      }
    }
    // Entradas → match com AR QB
    // v1.88 REGRA: um recebimento no extrato casa com nota EMITIDA ANTES dele e ainda em aberto.
    // A entrada de agosto deve procurar invoices de julho (ou antes), não do próprio mês.
    if (r.tipo === 'entrada') {
      for (const ar of arQB) {
        const diasEmissao = ar.emissao ? Math.round((new Date(r.data) - new Date(ar.emissao)) / 86400000) : null;
        const diasVenc = ar.vencimento ? Math.round((new Date(r.data) - new Date(ar.vencimento)) / 86400000) : null;

        // v1.90: JANELA APERTADA. A de 180 dias era larga demais e sugeria absurdos —
        // um recebimento de 14/08 casando com nota emitida em 11/06 (64 dias antes).
        // Agora o critério é a proximidade com o VENCIMENTO: o dinheiro entra perto da
        // data em que era esperado, não meses depois.
        if (diasEmissao != null && diasEmissao < -3) continue;              // emitida depois do recebimento
        if (diasVenc != null && Math.abs(diasVenc) > janela_dias) continue; // longe do vencimento
        // Sem vencimento cadastrado, usa a emissão com a mesma janela + o prazo padrão
        if (diasVenc == null && diasEmissao != null && diasEmissao > janela_dias + 30) continue;

        const score = calcScore(r.valor, ar.valor, r.data, ar.vencimento || ar.data, r.descricao, ar.descricao);
        if (score >= score_min) {
          candidatos.push({
            ref_id: ar.id,
            ref_tipo: 'invoice_qb',
            ref_data: ar.data,
            ref_valor: ar.valor,
            ref_descricao: ar.descricao,
            // v1.88: mostra a linha do tempo, que é o que permite conferir o casamento
            ref_emissao: ar.emissao,
            ref_vencimento: ar.vencimento,
            dias_emissao_ate_recebimento: diasEmissao,
            dias_do_vencimento: diasVenc,
            ref_detalhe: ar.emissao
              ? `emitida ${String(ar.emissao).substring(0,10).split('-').reverse().join('/')}` +
                (ar.vencimento && ar.vencimento !== ar.emissao ? ` · vence ${String(ar.vencimento).substring(0,10).split('-').reverse().join('/')}` : '') +
                (diasVenc != null ? ` · recebido ${diasVenc === 0 ? 'no dia' : Math.abs(diasVenc) + ' dia(s) ' + (diasVenc > 0 ? 'após' : 'antes')} do vencimento` : '')
              : null,
            score,
          });
        }
      }
    }

    candidatos.sort((a, b) => b.score - a.score);
    if (candidatos.length) {
      const best = candidatos[0];
      sugestoes.push({
        real_id: r.id,
        real_data: r.data,
        real_descricao: r.descricao,
        real_valor: r.valor,
        real_origem: r.origem,
        real_categoria: r.categoria,
        real_tipo: r.tipo,
        sugestao: best,
        outras_opcoes: candidatos.slice(1, 4),
      });
    } else {
      sugestoes.push({
        real_id: r.id,
        real_data: r.data,
        real_descricao: r.descricao,
        real_valor: r.valor,
        real_origem: r.origem,
        real_categoria: r.categoria,
        real_tipo: r.tipo,
        sugestao: null,
        outras_opcoes: [],
      });
    }
  }

  // 5. Stats
  const totalReais = reais.length;
  const jaConciliados = new Set(jaProcessados.filter(c => c.status === 'aprovada').map(c => c.real_id)).size; // v3.109: aprovação repetida não conta duas vezes (taxa passava de 100%)
  const comSugestao = sugestoes.filter(s => s.sugestao).length;
  const semSugestao = sugestoes.filter(s => !s.sugestao).length;
  const taxaConciliacao = totalReais > 0
    ? Math.round((jaConciliados / totalReais) * 100)
    : 0;

  return {
    periodo: { data_inicio: ini, data_fim: fim },
    filtro: { tipo, apenas_futuros, janela_dias },   // v1.90
    total_reais: totalReais,
    fontes: { qb: reais.filter(r => (r.origem||r.fonte||'').toString().toLowerCase().includes('q')).length, simulados: reais.filter(r => (r.origem||r.fonte||'').toString().toLowerCase().includes('sim')).length, qb_erro: ext.qb_erro || null },
    ja_conciliados: jaConciliados,
    sugestoes_pendentes: comSugestao,
    sem_sugestao: semSugestao,
    taxa_conciliacao_pct: taxaConciliacao,
    sugestoes,
  };
}

function calcScore(realValor, refValor, realData, refData, realDesc, refDesc) {
  // valor: até 5% diferença = 1, depois cai linearmente
  const difPct = Math.abs(realValor - refValor) / Math.max(Math.abs(realValor), Math.abs(refValor), 0.01);
  const scoreValor = difPct <= 0.05 ? 1 : difPct <= 0.20 ? 0.5 : difPct <= 0.50 ? 0.2 : 0;

  // data: até 3 dias = 1, até 7 = 0.7, até 15 = 0.3, depois 0
  const dDias = Math.abs((new Date(realData) - new Date(refData)) / 86400000);
  const scoreData = dDias <= 3 ? 1 : dDias <= 7 ? 0.7 : dDias <= 15 ? 0.3 : 0;

  // descrição: similaridade simples (palavras em comum)
  const tokens = s => String(s || '').toLowerCase()
    .replace(/[^\wàáâãéèêíìîóòôõúùûç ]/gi, '')
    .split(/\s+/).filter(w => w.length > 3);
  const a = new Set(tokens(realDesc));
  const b = new Set(tokens(refDesc));
  const inter = [...a].filter(x => b.has(x)).length;
  const scoreDesc = a.size > 0 && b.size > 0 ? inter / Math.max(a.size, b.size) : 0;

  return Math.round((scoreValor * 0.6 + scoreData * 0.3 + scoreDesc * 0.1) * 100) / 100;
}

async function conciliacaoAprovar({ real_id, ref_id, ref_tipo, sugestao } = {}) {
  if (!real_id) throw new Error('real_id obrigatório');
  const sql = await getSql();
  // v3.109: clique duplo / segunda aprovação do mesmo lançamento não cria outra linha
  const ja = await sql`SELECT id FROM conciliacoes WHERE real_id = ${real_id} AND status = 'aprovada' LIMIT 1`.catch(() => []);
  if (ja.length) return { ok: true, ja_aprovada: true, id: ja[0].id };
  const id = 'conc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const s = sugestao || {};
  await sql`INSERT INTO conciliacoes
    (id, tipo, real_id, real_origem, real_data, real_valor, real_descricao,
     referencia_id, referencia_tipo, referencia_data, referencia_valor, referencia_descricao,
     diferenca_valor, score, status, aprovada_em)
    VALUES (${id}, 'manual', ${real_id}, ${s.real_origem || null},
            ${s.real_data || null}, ${s.real_valor || null}, ${s.real_descricao || null},
            ${ref_id || s.ref_id || null}, ${ref_tipo || s.ref_tipo || null},
            ${s.ref_data || null}, ${s.ref_valor || null}, ${s.ref_descricao || null},
            ${(s.real_valor || 0) - (s.ref_valor || 0)}, ${s.score || null},
            'aprovada', NOW())
    ON CONFLICT (id) DO NOTHING`;

  // Se for despesa programada, marca como paga automaticamente
  let aviso = null;
  if ((ref_tipo || s.ref_tipo) === 'despesa_ocorrencia' && (ref_id || s.ref_id)) {
    // v3.224: se a despesa já era conta a pagar (Bill) no QuickBooks, o pagamento do extrato não fecha a conta lá — avisa
    try { const [oc] = await sql`SELECT qb_txn_id FROM despesas_ocorrencias WHERE id = ${ref_id || s.ref_id}`;
      if (oc?.qb_txn_id && /^\d+$/.test(String(oc.qb_txn_id))) aviso = `A despesa era a conta a pagar #${oc.qb_txn_id} no QuickBooks e ela continua ABERTA lá. Na conciliação bancária do QuickBooks use "Corresponder" com essa conta (ou exclua a conta duplicada no Fluxo de caixa → seção "Já pagas no extrato").`; } catch (_) {}
    await sql`UPDATE despesas_ocorrencias
      SET status='paga', data_pagamento=${s.real_data || _hojeBR()},
          qb_txn_id=COALESCE(qb_txn_id, ${real_id})
      WHERE id=${ref_id || s.ref_id}`;
  }
  return { id, status: 'aprovada', aviso };
}

async function conciliacaoRejeitar({ real_id, motivo } = {}) {
  if (!real_id) throw new Error('real_id obrigatório');
  const sql = await getSql();
  const id = 'conc_rej_' + Date.now();
  await sql`INSERT INTO conciliacoes (id, tipo, real_id, status, rejeitada_em, motivo_rejeicao)
    VALUES (${id}, 'rejeicao', ${real_id}, 'rejeitada', NOW(), ${motivo || null})`;
  return { id, status: 'rejeitada' };
}


// ═══════════════════════════════════════════════════════════════════════════
// v3.242 · CONCILIAÇÃO DO MÊS EM 2 ETAPAS (tela S3 · Conciliação Bancária)
// ETAPA 1 · BANCO × QUICKBOOKS (uma tela, abas Receitas e Despesas)
//   "Pendente de conciliação" = lançamento da conta bancária no QuickBooks ainda não compensado nem reconciliado
//   (relatório TransactionList com o filtro cleared). A API do QuickBooks NÃO dá acesso aos itens "Para revisar" do feed
//   bancário — com o arquivo OFX do banco a tela usa as linhas do extrato que ainda não batem com lançamento conciliado.
//   Receitas: crédito pendente × faturas do mês (em aberto até o fim do mês, inclusive vencidas), aceitando o líquido de
//   retenção (IR/CSRF/ISS/INSS) e mostrando o valor retido. Despesas: débito pendente × despesas lançadas no QuickBooks
//   (contas a pagar em aberto e, com OFX, despesas/pagamentos de conta ainda não conciliados).
// ETAPA 2 · QUICKBOOKS × SISTEMA
//   Recebimentos do mês no QuickBooks × notas dos termos; despesas pagas no mês × agenda de despesas → match ou diferença.
// Nada é gravado no QuickBooks. Confirmar um par grava na tabela de conciliações; "acertar no sistema" atualiza a nota do
// termo ou a ocorrência da agenda (só no Atlantyx), sempre por clique.
// ═══════════════════════════════════════════════════════════════════════════
function _c2Mes(mes, ano) {
  const h = _hojeBR(); const m = parseInt(mes) || parseInt(h.slice(5, 7)), a = parseInt(ano) || parseInt(h.slice(0, 4)), p2 = n => String(n).padStart(2, '0');
  return { m, a, ini: `${a}-${p2(m)}-01`, fim: `${a}-${p2(m)}-${p2(new Date(a, m, 0).getDate())}`, ref: `${a}-${p2(m)}` };
}
const _c2Dias = (d, n) => { const x = new Date(String(d).slice(0, 10) + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
// lançamentos da conta bancária no QB, separados em conciliados (C/R) e pendentes, com o id e o tipo da transação
async function _c2RegistroBanco({ ini, fim, conta_id, token }) {
  let nomeConta = null;
  if (conta_id) { try { nomeConta = (await qbFetch(`/account/${conta_id}`, token))?.Account?.Name || null; } catch (_) {} }
  const base = `/reports/TransactionList?start_date=${ini}&end_date=${fim}&source_account_type=Bank&columns=tx_date,txn_type,doc_num,name,memo,account_name,subt_nat_amount`;
  const ler = async extra => {
    const rep = await qbFetch(base + extra, token);
    const cols = (rep?.Columns?.Column || []).map(c => (c.MetaData || []).find(m => m.Name === 'ColKey')?.Value || c.ColTitle || '');
    const ix = k => cols.indexOf(k);
    const linhas = []; const andar = rows => (rows || []).forEach(r => { if (r.type === 'Data' || (!r.type && r.ColData)) linhas.push(r); if (r.Rows?.Row) andar(r.Rows.Row); });
    andar(rep?.Rows?.Row);
    return linhas.map(r => { const cd = r.ColData || []; const g = k => ix(k) >= 0 ? cd[ix(k)] : null;
      return { txn: g('txn_type')?.id || g('tx_date')?.id || null, tipo: g('txn_type')?.value || '', data: String(g('tx_date')?.value || '').slice(0, 10), doc: g('doc_num')?.value || '',
        nome: g('name')?.value || '', descricao: g('memo')?.value || '', conta: g('account_name')?.value || '', valor: parseFloat(g('subt_nat_amount')?.value) || 0 }; })
      .filter(l => l.data && (!nomeConta || !l.conta || l.conta === nomeConta || String(l.conta).endsWith(':' + nomeConta)));
  };
  const [tod, rec, cle] = await Promise.all([ler(''), ler('&cleared=Reconciled'), ler('&cleared=Cleared')]);
  const chave = l => (l.txn || '') + '|' + l.tipo + '|' + l.data + '|' + l.valor;
  const ok = new Set([...rec, ...cle].map(chave));
  const pend = tod.filter(l => !ok.has(chave(l))).map(l => ({ ...l, id: 'qb_' + (l.tipo || 'txn').replace(/\W+/g, '').toLowerCase() + '_' + (l.txn || l.data + '_' + l.valor) }));
  return { todos: tod, conciliados: [...rec, ...cle], pendentes: pend };
}
// v3.242: entrada ou saída pelo TIPO da transação (o valor do relatório não traz sinal confiável); tipo ambíguo usa o sinal
const _c2Entrada = l => { const t = String(l.tipo || '').toLowerCase();
  if (/bill payment|pagamento de conta|credit card payment|pagamento de cart|expense|despesa|check|cheque|purchase|compra|refund|reembolso/.test(t)) return false;
  if (/deposit|dep[oó]sito|payment|pagamento|recebimento|sales receipt|venda/.test(t)) return true;
  return l.valor > 0; };
const _c2In = ids => ids.map(x => `'${String(x).replace(/\D/g, '')}'`).join(',');
async function conc2Etapa1({ mes, ano, conta_id = null, ofx_texto = null } = {}) {
  if (!qbConfigurado()) return { indisponivel: 'QuickBooks não conectado' };
  const P = _c2Mes(mes, ano), token = await qbToken(), avisos = [];
  const reg = await _c2RegistroBanco({ ini: _c2Dias(P.ini, -5), fim: P.fim, conta_id, token });
  // pendentes do banco: QB não conciliado (padrão) ou linhas do OFX que não batem com lançamento já conciliado no QB
  let fonte = 'quickbooks', pendCred = [], pendDeb = [];
  if (ofx_texto) {
    const ofx = parseOfx(ofx_texto); if (!ofx.total) throw Object.assign(new Error('O arquivo OFX não tem lançamentos'), { status: 400 });
    fonte = 'ofx'; const usados = new Set();
    const conc = reg.conciliados.map((l, i) => ({ ...l, i }));
    for (const b of ofx.lancamentos.filter(l => l.data >= _c2Dias(P.ini, -5) && l.data <= P.fim)) {
      const sinal = b.tipo === 'entrada' ? 1 : -1;
      const ja = conc.find(c => !usados.has(c.i) && _c2Entrada(c) === (sinal > 0) && Math.abs(Math.abs(c.valor) - b.valor) <= 0.01 && Math.abs(Date.parse(c.data) - Date.parse(b.data)) <= 4 * 864e5);
      if (ja) { usados.add(ja.i); continue; }
      const item = { id: 'ofx_' + (b.fitid || b.data + '_' + b.valor), data: b.data, valor: b.valor, nome: b.descricao.split(' · ')[0] || '', descricao: b.descricao, origem: 'extrato (OFX)' };
      (b.tipo === 'entrada' ? pendCred : pendDeb).push(item);
    }
  } else {
    for (const l of reg.pendentes) { const item = { id: l.id, txn: l.txn, tipo_qb: l.tipo, data: l.data, valor: Math.abs(l.valor), nome: l.nome, descricao: [l.doc ? 'doc ' + l.doc : '', l.descricao].filter(Boolean).join(' · '), origem: 'QuickBooks · ' + l.tipo };
      (_c2Entrada(l) ? pendCred : pendDeb).push(item); }
  }
  // recebimentos pendentes que JÁ são pagamento de fatura no QB: guarda as faturas vinculadas
  const pagIds = pendCred.filter(p => /payment|pagamento/i.test(p.tipo_qb || '') && p.txn).map(p => p.txn);
  const vinculos = {};
  if (pagIds.length) { try { const pg = (await qbQuery(`select * from Payment where Id in (${_c2In(pagIds.slice(0, 200))})`, token))?.QueryResponse?.Payment || [];
    pg.forEach(x => { vinculos[x.Id] = (x.Line || []).flatMap(li => (li.LinkedTxn || []).filter(t => t.TxnType === 'Invoice').map(t => 'inv_' + t.TxnId)); }); } catch (e) { avisos.push('Pagamentos do QB: ' + e.message); } }
  pendCred.forEach(p => { p.faturas_vinculadas = p.txn ? (vinculos[p.txn] || []) : []; });
  // faturas do mês: em aberto até o fim do mês (inclusive vencidas) + as vinculadas aos pagamentos pendentes
  const inv = []; const vist = new Set();
  const addInv = i => { if (vist.has(i.Id)) return; vist.add(i.Id); inv.push({ id: 'inv_' + i.Id, doc: i.DocNumber || i.Id, cliente: i.CustomerRef?.name || '', total: parseFloat(i.TotalAmt || 0), saldo: parseFloat(i.Balance || 0), vencimento: i.DueDate || i.TxnDate, emissao: i.TxnDate }); };
  try { ((await qbQuery(`select * from Invoice where Balance > '0' and DueDate <= '${P.fim}' maxresults 1000`, token))?.QueryResponse?.Invoice || []).forEach(addInv); } catch (e) { avisos.push('Faturas: ' + e.message); }
  const vincIds = [...new Set(Object.values(vinculos).flat().map(x => x.replace('inv_', '')))].filter(id => !vist.has(id));
  if (vincIds.length) { try { ((await qbQuery(`select * from Invoice where Id in (${_c2In(vincIds.slice(0, 200))})`, token))?.QueryResponse?.Invoice || []).forEach(addInv); } catch (_) {} }
  // despesas lançadas no QB: contas a pagar em aberto até o fim do mês; com OFX também despesas e pagamentos de conta não conciliados
  const desp = [];
  try { ((await qbQuery(`select * from Bill where Balance > '0' and DueDate <= '${P.fim}' maxresults 1000`, token))?.QueryResponse?.Bill || [])
    .forEach(b => desp.push({ id: 'bill_' + b.Id, tipo: 'Conta a pagar', fornecedor: b.VendorRef?.name || '', valor: parseFloat(b.Balance || 0), data: b.DueDate || b.TxnDate, doc: b.DocNumber || '' })); } catch (e) { avisos.push('Contas a pagar: ' + e.message); }
  if (fonte === 'ofx') reg.pendentes.filter(l => !_c2Entrada(l)).forEach(l => desp.push({ id: l.id, tipo: l.tipo || 'Despesa', fornecedor: l.nome, valor: Math.abs(l.valor), data: l.data, doc: l.doc, nao_conciliado_qb: true }));
  // já confirmados nesta tela
  const sql = await getSql(); let conf = [];
  try { const ids = [...pendCred, ...pendDeb].map(p => p.id); if (ids.length) conf = await sql`SELECT real_id, referencia_id FROM conciliacoes WHERE status = 'aprovada' AND real_id = ANY(${ids})`; } catch (_) {}
  const confMap = Object.fromEntries(conf.map(c => [c.real_id, c.referencia_id]));
  const R = casarReceitas(pendCred, inv), D = casarDespesas(pendDeb, desp);
  const marca = x => ({ ...x, confirmado: confMap[x.pendente.id] ? true : false });
  const receitas = { casados: R.casados.map(marca), sem_par: R.pendentes_sem_par, faturas_sem_par: R.faturas_sem_par.filter(f => f.vencimento >= P.ini || f.saldo > 0) };
  const despesas = { casados: D.casados.map(marca), sem_par: D.pendentes_sem_par, despesas_sem_par: D.despesas_sem_par };
  const retido = R.casados.reduce((s, c) => s + (c.retencao?.retido || 0), 0);
  return { periodo: P, fonte, receitas, despesas, avisos,
    resumo: { pend_receitas: pendCred.length, pend_despesas: pendDeb.length, valor_receitas: round(pendCred.reduce((s, p) => s + p.valor, 0)), valor_despesas: round(pendDeb.reduce((s, p) => s + p.valor, 0)),
      receitas_casadas: R.casados.length, despesas_casadas: D.casados.length, retido_identificado: round(retido), faturas_do_mes: inv.length, conciliados_qb_no_mes: reg.conciliados.length } };
}
async function conc2Confirmar({ real_id, ref_id, tipo, real_valor, ref_valor, real_data, ref_data, real_descricao, ref_descricao, score, retido } = {}) {
  if (!real_id || !ref_id) throw Object.assign(new Error('Par incompleto'), { status: 400 });
  return conciliacaoAprovar({ real_id, ref_id, ref_tipo: tipo === 'despesa' ? 'qb_despesa' : 'qb_fatura', sugestao: { real_origem: 'conc2', real_data, real_valor: Number(real_valor) || null,
    real_descricao: String(real_descricao || '').substring(0, 300), ref_data, ref_valor: Number(ref_valor) || null, ref_descricao: String((ref_descricao || '') + (retido ? ` · retido R$ ${retido}` : '')).substring(0, 300), score: Number(score) || null } });
}
async function conc2Etapa2({ mes, ano } = {}) {
  if (!qbConfigurado()) return { indisponivel: 'QuickBooks não conectado' };
  const P = _c2Mes(mes, ano), token = await qbToken(), sql = await getSql(), avisos = [];
  // conciliados no banco no mês (para marcar o que já está batido no QuickBooks)
  let concSet = new Set();
  try { const reg = await _c2RegistroBanco({ ini: P.ini, fim: P.fim, conta_id: null, token }); concSet = new Set(reg.conciliados.map(l => String(l.txn))); } catch (e) { avisos.push('Status do banco: ' + e.message); }
  // RECEITAS recebidas no QB no mês: pagamentos de fatura (por fatura) + vendas avulsas
  const recebidas = [];
  try {
    const pgs = (await qbQuery(`select * from Payment where TxnDate >= '${P.ini}' and TxnDate <= '${P.fim}' maxresults 1000`, token))?.QueryResponse?.Payment || [];
    const porInv = {};
    for (const p of pgs) for (const li of p.Line || []) for (const t of (li.LinkedTxn || []).filter(t => t.TxnType === 'Invoice')) {
      const k = t.TxnId; porInv[k] = porInv[k] || { recebido: 0, data: p.TxnDate, pagamentos: [], banco: false }; porInv[k].recebido += parseFloat(li.Amount || 0); porInv[k].pagamentos.push(p.Id); if (concSet.has(String(p.Id))) porInv[k].banco = true; }
    const ids = Object.keys(porInv);
    for (let i = 0; i < ids.length; i += 150) { const invs = (await qbQuery(`select * from Invoice where Id in (${_c2In(ids.slice(i, i + 150))})`, token))?.QueryResponse?.Invoice || [];
      invs.forEach(v => { const x = porInv[v.Id]; recebidas.push({ id: 'inv_' + v.Id, doc: v.DocNumber || v.Id, cliente: v.CustomerRef?.name || '', total: parseFloat(v.TotalAmt || 0), saldo: parseFloat(v.Balance || 0), recebido: round(x.recebido), data: x.data, conciliado_banco: x.banco }); }); }
    ((await qbQuery(`select * from SalesReceipt where TxnDate >= '${P.ini}' and TxnDate <= '${P.fim}' maxresults 500`, token))?.QueryResponse?.SalesReceipt || [])
      .forEach(v => recebidas.push({ id: 'sr_' + v.Id, doc: v.DocNumber || v.Id, cliente: v.CustomerRef?.name || '', total: parseFloat(v.TotalAmt || 0), saldo: 0, recebido: parseFloat(v.TotalAmt || 0), data: v.TxnDate, conciliado_banco: concSet.has(String(v.Id)), venda_avulsa: true }));
  } catch (e) { avisos.push('Recebimentos do QB: ' + e.message); }
  // notas dos termos (sistema): emitidas nos 6 meses anteriores ao fim do mês
  let notas = [];
  try { const rows = await sql`SELECT e.id, e.termo_id, e.empresa, e.nf_numero, e.nf_valor, e.nf_data, e.pagamento_status, e.pagamento_data, t.numero_termo, t.projeto, t.contratante
      FROM termos_empresas e JOIN termos_faturamento t ON t.id = e.termo_id WHERE e.nf_numero IS NOT NULL AND e.nf_valor > 0`;
    const lim = _c2Dias(P.ini, -185), dt = v => { const m = String(v || '').match(/(\d{4})-(\d{2})-(\d{2})/) || String(v || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? (m[0].includes('/') ? `${m[3]}-${m[2]}-${m[1]}` : m[0]) : null; };
    notas = rows.map(n => ({ id: n.id, termo_id: n.termo_id, nf: n.nf_numero, empresa: n.empresa || n.contratante || '', valor: num(n.nf_valor), nf_data: dt(n.nf_data), pago: n.pagamento_status === 'pago', pagamento_data: dt(n.pagamento_data), termo: n.numero_termo, projeto: n.projeto }))
      .filter(n => (n.nf_data && n.nf_data >= lim && n.nf_data <= P.fim) || (n.pagamento_data && n.pagamento_data >= P.ini && n.pagamento_data <= P.fim))
      .map(n => ({ ...n, no_mes: !!(n.pagamento_data && n.pagamento_data >= P.ini && n.pagamento_data <= P.fim) }));
  } catch (e) { avisos.push('Notas dos termos: ' + e.message); }
  // DESPESAS pagas no QB no mês: despesas (Purchase) e pagamentos de conta (BillPayment, com as contas que quitam)
  const pagas = [];
  try {
    ((await qbQuery(`select * from Purchase where TxnDate >= '${P.ini}' and TxnDate <= '${P.fim}' maxresults 1000`, token))?.QueryResponse?.Purchase || [])
      .forEach(p => pagas.push({ id: 'pur_' + p.Id, tipo: 'Despesa', fornecedor: p.EntityRef?.name || (p.Line || [])[0]?.Description || '', valor: parseFloat(p.TotalAmt || 0), data: p.TxnDate, conciliado_banco: concSet.has(String(p.Id)) }));
    ((await qbQuery(`select * from BillPayment where TxnDate >= '${P.ini}' and TxnDate <= '${P.fim}' maxresults 1000`, token))?.QueryResponse?.BillPayment || [])
      .forEach(p => pagas.push({ id: 'bp_' + p.Id, tipo: 'Pagamento de conta', fornecedor: p.VendorRef?.name || '', valor: parseFloat(p.TotalAmt || 0), data: p.TxnDate, conciliado_banco: concSet.has(String(p.Id)),
        bill_ids: (p.Line || []).flatMap(li => (li.LinkedTxn || []).filter(t => t.TxnType === 'Bill').map(t => String(t.TxnId))) }));
  } catch (e) { avisos.push('Despesas do QB: ' + e.message); }
  // agenda de despesas (sistema): ocorrências previstas ou pagas no mês
  let agenda = [];
  try { const rows = await sql`SELECT o.id, o.valor, o.status, o.data_prevista, o.data_pagamento, o.qb_txn_id, d.descricao, d.fornecedor FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
      WHERE (o.data_prevista BETWEEN ${_c2Dias(P.ini, -10)} AND ${P.fim}) OR (o.data_pagamento BETWEEN ${P.ini} AND ${P.fim})`;
    const d10 = v => v ? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) : null;
    agenda = rows.map(o => ({ id: o.id, descricao: o.descricao || '', fornecedor: o.fornecedor || '', valor: num(o.valor), status: o.status, data_prevista: d10(o.data_prevista), data_pagamento: d10(o.data_pagamento), qb_txn_id: o.qb_txn_id }))
      .map(o => ({ ...o, no_mes: (o.data_pagamento && o.data_pagamento >= P.ini && o.data_pagamento <= P.fim) || (o.data_prevista >= P.ini && o.data_prevista <= P.fim) }));
  } catch (e) { avisos.push('Agenda de despesas: ' + e.message); }
  const rec = compararReceitasSistema(recebidas, notas), desp = compararDespesasSistema(pagas, agenda);
  const out = { periodo: P, receitas: rec, despesas: desp, resumo: { receitas: resumoComparacao(rec), despesas: resumoComparacao(desp) }, avisos, gerado_em: new Date().toISOString() };
  // notificação: guarda o resultado (painel e próximos avisos) e registra quando há diferença
  try { await _kvFinSet('fin:conc2:' + P.ref, { em: out.gerado_em, resumo: out.resumo }); } catch (_) {}
  const dif = out.resumo.receitas.diferenca + out.resumo.receitas.so_qb + out.resumo.receitas.so_sistema + out.resumo.despesas.diferenca + out.resumo.despesas.so_qb + out.resumo.despesas.so_sistema;
  out.notificacao = dif ? { tipo: 'diferenca', texto: `${dif} item(ns) com diferença entre o QuickBooks e o sistema em ${P.ref.split('-').reverse().join('/')}` } : { tipo: 'match', texto: 'QuickBooks e sistema batem em ' + P.ref.split('-').reverse().join('/') };
  return out;
}
// acerta o SISTEMA a partir do QuickBooks (só no Atlantyx, por clique): nota do termo → paga; ocorrência da agenda → paga
async function conc2AplicarSistema({ tipo, sistema_id, qb_id, data, valor } = {}) {
  const sql = await getSql(); const d = String(data || '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw Object.assign(new Error('Data inválida'), { status: 400 });
  if (tipo === 'receita') {
    let r; try { r = await sql`UPDATE termos_empresas SET pagamento_status = 'pago', pagamento_data = COALESCE(pagamento_data, ${d}), conciliado_em = COALESCE(conciliado_em, NOW()), conciliado_obs = ${'QuickBooks ' + String(qb_id || '').substring(0, 40)} WHERE id = ${sistema_id} RETURNING termo_id`; }
    catch (_) { r = await sql`UPDATE termos_empresas SET pagamento_status = 'pago', pagamento_data = COALESCE(pagamento_data, ${d}) WHERE id = ${sistema_id} RETURNING termo_id`; } // base sem as colunas de conciliação
    if (!r.length) throw Object.assign(new Error('Nota não encontrada'), { status: 404 });
    try { const fat = await import('./faturamento.js'); await fat.recalcularPagamentoTermo(r[0].termo_id); } catch (_) {}
    return { ok: true };
  }
  if (tipo === 'despesa') {
    const qid = String(qb_id || '').replace(/^bp_|^pur_/, '');
    const r = await sql`UPDATE despesas_ocorrencias SET status = 'paga', data_pagamento = ${d}, observacoes = COALESCE(observacoes, '') || ${' · conciliado com QuickBooks ' + String(qb_id || '').substring(0, 40)} WHERE id = ${sistema_id} AND status <> 'cancelada' RETURNING id`;
    if (!r.length) throw Object.assign(new Error('Ocorrência não encontrada (ou cancelada)'), { status: 404 });
    return { ok: true, qb: qid };
  }
  throw Object.assign(new Error('Tipo inválido'), { status: 400 });
}

// v3.119: status de conciliação direto do QuickBooks — relatório TransactionList das contas bancárias, contado por
// situação (cleared=Reconciled → "R", Cleared → "C"; o restante está pendente). O filtro "cleared" só funciona como filtro,
// então são 3 consultas: todos, reconciliados e compensados.
async function qbConciliacaoStatus({ data_inicio, data_fim, conta_id = null } = {}) {
  if (!qbConfigurado()) return null;
  const token = await qbToken();
  let nomeConta = null;
  if (conta_id) { try { const a = await qbFetch(`/account/${conta_id}`, token); nomeConta = a?.Account?.Name || null; } catch (_) {} }
  const base = `/reports/TransactionList?start_date=${data_inicio}&end_date=${data_fim}&source_account_type=Bank&columns=tx_date,txn_type,doc_num,name,memo,account_name,subt_nat_amount,nat_amount`;
  const ler = async (extra) => {
    const rep = await qbFetch(base + extra, token);
    const cols = (rep?.Columns?.Column || []).map(c => (c.MetaData || []).find(m => m.Name === 'ColKey')?.Value || c.ColTitle || '');
    const titulos = (rep?.Columns?.Column || []).map(c => String(c.ColTitle || ''));
    // v3.252: a coluna de valor do TransactionList nem sempre vem como subt_nat_amount (e o valor saía R$ 0)
    let iV = ['subt_nat_amount', 'nat_amount', 'amount', 'subt_nat_home_amount'].map(k => cols.indexOf(k)).find(i => i >= 0) ?? -1;
    if (iV < 0) iV = titulos.findIndex(t => /amount|valor|quantia|montante/i.test(t));
    const iC = cols.indexOf('account_name'), iD = cols.indexOf('tx_date'), iT = cols.indexOf('txn_type'), iN = cols.indexOf('name');
    const linhas = []; const andar = rows => (rows || []).forEach(r => { if (r.type === 'Data' || (!r.type && r.ColData)) linhas.push(r); if (r.Rows?.Row) andar(r.Rows.Row); });
    andar(rep?.Rows?.Row);
    return linhas.map(r => { const cd = r.ColData || []; const tid = cd[iT >= 0 ? iT : 1]?.id || cd[iD >= 0 ? iD : 0]?.id || null, tipo = cd[iT]?.value;
      const tela = (_QB_TIPO_TELA.find(([re]) => re.test(String(tipo || ''))) || [])[1];
      return { id: tid, data: cd[iD]?.value, tipo, nome: cd[iN]?.value, memo: cols.indexOf('memo') >= 0 ? cd[cols.indexOf('memo')]?.value || '' : '',
      conta: iC >= 0 ? cd[iC]?.value : null, valor: iV >= 0 ? parseFloat(String(cd[iV]?.value || '').replace(/,/g, '')) || 0 : 0,
      qb_url: tid && tela ? (process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com') + '/app/' + tela + '?txnId=' + tid : null }; })
      .filter(l => !nomeConta || !l.conta || l.conta === nomeConta || String(l.conta).endsWith(':' + nomeConta));
  };
  const [tod, rec, cle] = await Promise.all([ler(''), ler('&cleared=Reconciled'), ler('&cleared=Cleared')]);
  const chave = l => (l.id || '') + '|' + l.data + '|' + l.tipo + '|' + l.valor;
  const ok = new Set([...rec, ...cle].map(chave));
  const pend = tod.filter(l => !ok.has(chave(l)));
  return { movimentos: tod.length, reconciliados: rec.length, compensados: cle.length, pendentes: Math.max(0, tod.length - rec.length - cle.length),
    valor_pendente: round(pend.reduce((s, l) => s + Math.abs(l.valor), 0)),
    pendentes_amostra: pend.slice(0, 40).map(l => ({ data: l.data, tipo: l.tipo, nome: l.nome, conta: l.conta, valor: l.valor, memo: l.memo, qb_url: l.qb_url })) };
}
async function conciliacaoStatus({ data_inicio, data_fim, conta_id = null } = {}) {
  const sql = await getSql();
  const ini = data_inicio || new Date(Date.now() - 60*86400*1000).toISOString().split('T')[0];
  const fim = data_fim || _hojeBR();
  const rows = await sql`SELECT status, COUNT(*) as cnt, COALESCE(SUM(real_valor), 0) as total
    FROM conciliacoes
    WHERE criado_em >= ${ini}::date AND criado_em <= ${fim}::date + interval '1 day'
    GROUP BY status`;
  const out = { aprovadas: 0, rejeitadas: 0, total_aprovado: 0, total_rejeitado: 0 };
  for (const r of rows) {
    if (r.status === 'aprovada') {
      out.aprovadas = parseInt(r.cnt);
      out.total_aprovado = parseFloat(r.total);
    }
    if (r.status === 'rejeitada') {
      out.rejeitadas = parseInt(r.cnt);
      out.total_rejeitado = parseFloat(r.total);
    }
  }
  // v3.119: a fonte da verdade é o próprio QuickBooks — a conciliação é feita LÁ (bank feed / Reconcile). Antes o cartão
  // contava só as sugestões aprovadas na tela Conciliação Bancária do Atlantyx: com setembro todo conciliado no
  // QuickBooks, o painel mostrava "0 de 147 conciliados — 0%".
  try {
    const q = await qbConciliacaoStatus({ data_inicio: ini, data_fim: fim, conta_id });
    if (q && q.movimentos != null) {
      Object.assign(out, { fonte: 'quickbooks', movimentos_banco: q.movimentos, conciliados: q.reconciliados + q.compensados, reconciliados: q.reconciliados,
        compensados: q.compensados, pendentes: q.pendentes, taxa: q.movimentos ? Math.min(100, Math.round((q.reconciliados + q.compensados) / q.movimentos * 100)) : null,
        valor_pendente: q.valor_pendente, periodo: { de: ini, ate: fim }, pendentes_amostra: q.pendentes_amostra });
      const ap = await sql`SELECT COUNT(DISTINCT real_id) AS n FROM conciliacoes WHERE status = 'aprovada' AND real_data >= ${ini} AND real_data <= ${fim}`.catch(() => []);
      out.aprovadas_no_atlantyx = parseInt(ap[0]?.n || 0);
      return out;
    }
  } catch (e) { out.erro_qb = e.message; }
  // reserva (QuickBooks indisponível): movimentos batidos na tela Conciliação Bancária do Atlantyx
  try {
    const [mov, bat] = await Promise.all([
      qbLancamentos({ data_inicio: ini, data_fim: fim, limite: 500, conta_id }),
      sql`SELECT COUNT(DISTINCT real_id) AS n FROM conciliacoes WHERE status = 'aprovada' AND real_data >= ${ini} AND real_data <= ${fim}`,
    ]);
    const banco = (mov.lancamentos || []).filter(l => l.tipo === 'entrada' || l.tipo === 'saida');
    out.movimentos_banco = banco.length; out.conciliados = parseInt(bat[0]?.n || 0);
    out.taxa = banco.length ? Math.min(100, Math.round(out.conciliados / banco.length * 100)) : null;
    out.pendentes = Math.max(0, banco.length - out.conciliados);
  } catch (e) { out.erro_taxa = e.message; }
  return out;
}

// ═══════════════════════════════════════════════════════════════════════════
// 11. ORÇAMENTO CONSOLIDADO (QB Budget + Realizado QB + Despesas Programadas)
// ═══════════════════════════════════════════════════════════════════════════

// v1.38: interpreta o título de coluna do relatório do QuickBooks em várias línguas/formatos.
// Ex.: "2026-08", "Aug 2026", "Ago 2026", "Aug 1-31, 2026", "Agosto 2026"
function _mesDaColunaQB(titulo, anoRef, indiceColuna) {
  const t = String(titulo || '').trim();
  if (!t) return null;
  const iso = t.match(/(\d{4})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const meses = { jan:1, feb:2, fev:2, mar:3, apr:4, abr:4, may:5, mai:5, jun:6, jul:7, aug:8, ago:8,
                  sep:9, set:9, oct:10, out:10, nov:11, dec:12, dez:12 };
  const norm = t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const [abrev, num] of Object.entries(meses)) {
    if (norm.startsWith(abrev)) {
      const anoM = t.match(/(\d{4})/);
      const ano = anoM ? anoM[1] : anoRef;
      return `${ano}-${String(num).padStart(2, '0')}`;
    }
  }
  // Último recurso: se as colunas vierem em ordem (jan..dez), usa a posição
  if (indiceColuna >= 1 && indiceColuna <= 12) return `${anoRef}-${String(indiceColuna).padStart(2, '0')}`;
  return null;
}

// ═══ v3.04: DRE mensal do QuickBooks (últimos N meses FECHADOS) ═══
// Devolve os totais por grupo (Income, COGS, Expenses, OtherIncome, OtherExpenses, NetIncome)
// e cada conta com seus valores mês a mês — base do Business Plan dinâmico.
async function dreMensal({ meses = 12 } = {}) {
  if (!qbConfigurado()) return { disponivel: false, motivo: 'QuickBooks não conectado', meses: [], grupos: {}, contas: [] };
  const n = Math.max(3, Math.min(24, Number(meses) || 12));
  const hoje = new Date(_hojeBR() + 'T12:00:00'); // v3.232: Brasília
  const fim = new Date(hoje.getFullYear(), hoje.getMonth(), 0);
  const ini = new Date(fim.getFullYear(), fim.getMonth() - n + 1, 1);
  const ds = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const listaMeses = [];
  for (let i = 0; i < n; i++) { const d = new Date(ini.getFullYear(), ini.getMonth() + i, 1); listaMeses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
  const token = await qbToken();
  const data = await qbFetch(`/reports/ProfitAndLoss?start_date=${ds(ini)}&end_date=${ds(fim)}&summarize_column_by=Month&accounting_method=Cash`, token); // v3.232: caixa (antes o padrão da empresa no QB)
  const colNames = (data?.Columns?.Column || []).map(c => c.ColTitle || c.MetaData?.[0]?.Value || '');
  const colMes = colNames.map((t, i) => (i === 0 ? null : _mesDaColunaQB(t, ini.getFullYear(), i)));
  const val = v => parseFloat(String(v || '0').replace(/[^\d.-]/g, '')) || 0;
  const grupos = {}, contas = [];
  const linhaParaMeses = cols => { const o = {}; for (let i = 1; i < cols.length; i++) { const mk = colMes[i]; if (mk && listaMeses.includes(mk)) o[mk] = round((o[mk] || 0) + val(cols[i]?.value)); } return o; };
  function walk(row, topo) {
    if (row.type === 'Section' || row.Rows || row.Summary) {
      const g = topo || row.group || null;
      if (row.group && row.Summary?.ColData) grupos[row.group] = linhaParaMeses(row.Summary.ColData);
      (row.Rows?.Row || []).forEach(r => walk(r, g));
    } else if (row.type === 'Data' || row.ColData) {
      const cols = row.ColData || [];
      const nome = cols[0]?.value;
      if (nome) contas.push({ nome, grupo: topo || 'Outros', valores: linhaParaMeses(cols) });
    }
  }
  (data?.Rows?.Row || []).forEach(r => walk(r, null));
  return { disponivel: true, periodo: { inicio: ds(ini), fim: ds(fim) }, meses: listaMeses, grupos, contas };
}

// ═══ v3.110: ORÇAMENTO EM DRE — 12 MESES MÓVEIS ═══
// Linhas por conta (receitas, custos, despesas, outras) com ORÇADO (Budget do QuickBooks, de todos os anos que a
// janela cobre) e REALIZADO (DRE mensal do QuickBooks) nos meses até o atual; nos meses seguintes o "real" vira
// PROJETADO = orçado. As propostas do CRM (HubSpot) das etapas escolhidas entram como receita a partir do mês corrente
// (ou do mês de fechamento, se for depois), e os gastos dessas demandas são simulados como % do valor.
const _crmBase = 'https://api.hubapi.com';
async function _hs(caminho, metodo = 'GET', corpo = null) {
  const t = process.env.HUBSPOT_TOKEN; if (!t) throw new Error('HUBSPOT_TOKEN não configurado no Vercel');
  const r = await fetch(_crmBase + caminho, { method: metodo, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error('HubSpot ' + r.status + ': ' + (d.message || '')); return d;
}
// ═══════════════════════════════════════════════════════════════════════════
// v3.206 · FUNIL DE VENDAS DO DASHBOARD (HubSpot) — realizado × meta por etapa, em R$ e quantidade
// REALIZADO de uma etapa = negócios que ENTRARAM nela no período (propriedade hs_date_entered_<etapa> do HubSpot);
// sem essa data, vale a regra de reserva: negócio que está na etapa ou depois dela (e não foi perdido) conta pela data
// de criação. META = cadastro por etapa (kv 'vendas:funil_metas', por mês) ou, sem cadastro, derivada da meta de
// faturamento do período: fechados (R$) = meta de faturamento; quantidade = R$ ÷ ticket médio; cada etapa anterior
// precisa de fechados ÷ probabilidade da etapa (a probabilidade cadastrada no HubSpot). Período em andamento: a meta
// é proporcional aos dias já corridos. FAROL: ≥ 100% verde · ≥ 80% amarelo · abaixo vermelho (pior entre R$ e qtd).
// PENDÊNCIAS: negócios abertos parados na etapa há 21+ dias, sem próxima atividade, sem contato há 14+ dias,
// com fechamento vencido, sem valor ou sem data — separados em Prospecção (etapas iniciais) e Vendas.
// ═══════════════════════════════════════════════════════════════════════════
const _FUNIL_KV = 'vendas:funil_metas';
async function _kvFin(k) { const sql = await getSql(); const r = await sql`SELECT value FROM kv_store WHERE key = ${k} LIMIT 1`; const v = r[0]?.value; return (typeof v === 'string' ? JSON.parse(v) : v) || null; }
async function _kvFinSet(k, v) { const sql = await getSql(); await sql`INSERT INTO kv_store (key, value, updated_at) VALUES (${k}, ${JSON.stringify(v)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; }
const _MESES_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function _funilPeriodo(tipo, ref) {
  const hoje = _hojeBR(), ay = parseInt(hoje.slice(0, 4)), am = parseInt(hoje.slice(5, 7)), p2 = n => String(n).padStart(2, '0');
  const ult = (a, m) => new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  tipo = ['mes', 'trimestre', 'ano'].includes(tipo) ? tipo : 'mes';
  let a, m1, meses, rotulo, refN;
  if (tipo === 'ano') { a = parseInt(ref) || ay; m1 = 1; meses = 12; rotulo = String(a); refN = String(a); }
  else if (tipo === 'trimestre') { const x = String(ref || '').match(/^(\d{4})-T([1-4])$/); a = x ? +x[1] : ay; const t = x ? +x[2] : Math.ceil(am / 3); m1 = (t - 1) * 3 + 1; meses = 3; rotulo = `${t}º tri/${a}`; refN = `${a}-T${t}`; }
  else { const x = String(ref || '').match(/^(\d{4})-(\d{2})$/); a = x ? +x[1] : ay; m1 = x ? +x[2] : am; meses = 1; rotulo = `${_MESES_PT[m1 - 1]}/${a}`; refN = `${a}-${p2(m1)}`; }
  const ini = `${a}-${p2(m1)}-01`, fim = ult(a, m1 + meses - 1);
  const tIni = Date.parse(ini + 'T00:00:00-03:00'), tFim = Date.parse(fim + 'T23:59:59-03:00'), agora = Date.now();
  const decorrido = agora >= tFim ? 1 : agora < tIni ? 0 : (agora - tIni) / (tFim - tIni);
  return { tipo, ref: refN, ini, fim, rotulo, meses, mes_ini: m1, ano: a, tIni, tFim, decorrido };
}
const _tsHs = v => { if (v == null || v === '') return null; const n = Number(v); const t = Number.isFinite(n) && String(v).length >= 12 ? n : Date.parse(v); return Number.isFinite(t) ? t : null; };
async function _funilDeals(pid, etapas, tIni) {
  const props = ['dealname', 'amount', 'dealstage', 'pipeline', 'createdate', 'closedate', 'hubspot_owner_id', 'notes_last_contacted', 'notes_next_activity_date', 'hs_lastmodifieddate', 'hs_is_closed_won', 'hs_is_closed'];
  for (const e of etapas) props.push('hs_date_entered_' + e.id, 'hs_v2_date_entered_' + e.id);
  const abertas = etapas.filter(e => !e.fechada).map(e => e.id);
  const buscas = [
    [{ propertyName: 'pipeline', operator: 'EQ', value: pid }, { propertyName: 'hs_lastmodifieddate', operator: 'GTE', value: String(tIni) }],
    ...(abertas.length ? [[{ propertyName: 'pipeline', operator: 'EQ', value: pid }, { propertyName: 'dealstage', operator: 'IN', values: abertas }]] : []),
  ];
  const mapa = new Map();
  for (const filters of buscas) {
    let after;
    for (let pg = 0; pg < 30; pg++) {
      const d = await _hs('/crm/v3/objects/deals/search', 'POST', { filterGroups: [{ filters }], properties: props, limit: 100, sorts: [{ propertyName: 'createdate', direction: 'DESCENDING' }], ...(after ? { after } : {}) });
      for (const x of d.results || []) mapa.set(x.id, x);
      after = d.paging?.next?.after; if (!after) break;
    }
  }
  return [...mapa.values()];
}
// v3.241 · FUNIL REMODELADO. Antes: um pipeline só (o 1º do HubSpot ou HUBSPOT_PIPELINE_ID — no caso, o da prospecção do robô,
// com negócios sem valor), só "entradas no período" (negócio parado numa etapa não aparecia) e meta por etapa derivada
// da probabilidade (R$ 71 mi para "Mapeado"). Agora:
//  · PIPELINE: "todos" (padrão) junta os pipelines em 5 etapas-padrão — Prospecção, Qualificado/reunião, Proposta,
//    Negociação, Ganho — pelo nome e pela probabilidade de cada etapa; ou um pipeline específico com as etapas dele
//  · DUAS VISÕES: "agora" = negócios abertos em cada etapa (qtd, R$ e R$ ponderado pela probabilidade) e "período" =
//    negócios que entraram em cada etapa no período (+ ganhos e perdidos no período)
//  · META: só onde faz sentido — faturamento do período × ganho; cobertura = pipeline ponderado ÷ o que falta; pipeline
//    necessário = o que falta ÷ taxa de ganho. Meta por etapa só se cadastrada (✎ Metas por etapa)
//  · LEADS: captados pelo sistema no período (score A/B e reuniões marcadas), no topo do funil
const _FN_MACROS = [
  { id: 'm_prospeccao', nome: 'Prospecção / lead', probabilidade: 0.1 },
  { id: 'm_qualificado', nome: 'Qualificado (sem reunião)', probabilidade: 0.2 },
  { id: 'm_reuniao', nome: 'Reunião marcada', probabilidade: 0.3 },   // v3.674: só quem tem reunião de fato; antes vinha junto com "qualificado" e até com "Desqualificação"
  { id: 'm_proposta', nome: 'Proposta enviada', probabilidade: 0.5 },
  { id: 'm_negociacao', nome: 'Negociação', probabilidade: 0.75 },
  { id: 'm_ganho', nome: 'Fechado ganho', probabilidade: 1, ganho: true }];
// v3.674: etapa ABERTA do HubSpot que na prática é descarte ("Desqualificação", "Descartado", "Sem perfil") — não é funil: conta como perdido
export const _fnDescartada = nome => /desqualif|descart|sem perfil|sem fit|nao qualific|fora do perfil|invalid|spam/.test(String(nome || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
function _fnMacroDe(e, idx, total) {
  if (e.ganho) return 'm_ganho';
  const n = String(e.nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/negocia|contrato|juridic|aprovac|fechamento/.test(n)) return 'm_negociacao';
  if (/propost|orcament|cotac/.test(n)) return 'm_proposta';
  if (/reuni|agend|diagnost|demo|apresenta|visita/.test(n)) return 'm_reuniao';
  if (/qualific|interess|respond|descoberta|sql|mql/.test(n)) return 'm_qualificado';
  if (/mapead|lead|prospec|abordad|contat|novo|enviad|frio|entrada|cadenc/.test(n)) return 'm_prospeccao';
  const p = e.probabilidade; if (p != null) return p < 0.15 ? 'm_prospeccao' : p < 0.25 ? 'm_qualificado' : p < 0.4 ? 'm_reuniao' : p < 0.7 ? 'm_proposta' : 'm_negociacao';
  return _FN_MACROS[Math.min(4, Math.floor(idx / Math.max(1, total - 1) * 5))].id;
}
// v3.676: FUNIL POR VENDEDOR — Patricia = pipeline(s) da WX; Ademir = os demais. Mesma regra da Floresta (nome do pipeline contém "WX").
const _FN_RX_WX = /\bwx\b|well\s*connect|wxc/i;
const _FN_VEND = { ademir: 'Ademir (funil padrão)', patricia: 'Patricia (funil WX)' };
async function funilVendas({ tipo, ref, pipeline, vendedor } = {}) {
  vendedor = _FN_VEND[vendedor] ? vendedor : null; if (vendedor) pipeline = 'todos';
  if (!process.env.HUBSPOT_TOKEN) return { indisponivel: 'HUBSPOT_TOKEN não configurado no Vercel' };
  const P = _funilPeriodo(tipo, ref);
  const { pipelines } = await crmEtapas();
  if (!pipelines.length) return { indisponivel: 'Nenhum pipeline de negócios no HubSpot' };
  const todos = !pipeline || pipeline === 'todos' || !pipelines.some(x => x.id === pipeline);
  const usados = vendedor ? pipelines.filter(x => _FN_RX_WX.test(x.nome || '') === (vendedor === 'patricia')) : todos ? pipelines : pipelines.filter(x => x.id === pipeline);
  if (vendedor && !usados.length) return { indisponivel: vendedor === 'patricia' ? 'Não achei pipeline da WX no HubSpot (o nome do pipeline precisa conter "WX")' : 'Não achei pipeline fora da WX no HubSpot' };
  // etapas de cada pipeline (ganho / perdido pela probabilidade 100% / 0% fechada)
  const etapas = []; // { id, nome, pipeline, ordem, probabilidade, ganho, perdido, fechada, col }
  for (const pp of usados) pp.etapas.forEach((e, i) => { const ganho = e.fechada && (e.probabilidade ?? 0) >= 1, perdido = (e.fechada && !ganho) || (!ganho && _fnDescartada(e.nome));
    etapas.push({ ...e, pipeline: pp.id, ordem: i, ganho, perdido, fechada: !!e.fechada }); });
  const abertasPorPip = {}; usados.forEach(pp => { abertasPorPip[pp.id] = etapas.filter(e => e.pipeline === pp.id && !e.perdido); });
  // colunas do funil
  let colunas;
  if (todos) { colunas = _FN_MACROS.map((m, i) => ({ ...m, ordem: i, etapas: [] }));
    usados.forEach(pp => { const L = abertasPorPip[pp.id]; L.forEach((e, i) => { const c = colunas.find(x => x.id === _fnMacroDe(e, i, L.length)); c.etapas.push(e.id); e.col = c.ordem; }); }); }
  else { const L = abertasPorPip[usados[0].id]; colunas = L.map((e, i) => ({ id: e.id, nome: e.nome, ordem: i, probabilidade: e.ganho ? 1 : e.probabilidade, ganho: e.ganho, etapas: [e.id] })); L.forEach((e, i) => { e.col = i; }); }
  const porId = Object.fromEntries(etapas.map(e => [e.id, e]));
  const deals = [];
  for (const pp of usados) { try { deals.push(...await _funilDeals(pp.id, etapas.filter(e => e.pipeline === pp.id), P.tIni)); } catch (e) { if (!todos) throw e; } }
  // ── metas ──
  const cad = (await _kvFin(_FUNIL_KV).catch(() => null)) || {};
  const pipId = vendedor ? 'v:' + vendedor : todos ? 'todos' : usados[0].id;
  const metasEt = (cad.por && cad.por[pipId]) || (cad.pipeline === pipId ? cad.etapas : null) || {};   // v3.676: metas guardadas por visão (todos, vendedor ou pipeline)
  const m = await _metasComPadrao([P.ano]).catch(() => ({})); const def = m.por_ano?.[String(P.ano)] || {};
  let metaFat = null;
  if (vendedor) { /* a meta de faturamento da empresa não é rateada por vendedor: vale a meta em R$ cadastrada na etapa "Fechado ganho" desta visão */ const g = metasEt.m_ganho; if (g && Number(g.valor_mes) > 0) metaFat = Number(g.valor_mes) * P.meses; }
  else if (Array.isArray(def.mensal) && def.mensal.some(v => Number(v) > 0)) metaFat = def.mensal.slice(P.mes_ini - 1, P.mes_ini - 1 + P.meses).reduce((s, v) => s + (Number(v) || 0), 0);
  else if (def.faturamento) metaFat = def.faturamento * P.meses / 12;
  const val = d => Number(d.properties?.amount) || 0, ent = (d, id) => _tsHs(d.properties?.['hs_v2_date_entered_' + id] || d.properties?.['hs_date_entered_' + id]);
  const ano = Date.now() - 365 * 864e5;
  const ganhos12 = deals.filter(d => porId[d.properties?.dealstage]?.ganho && (_tsHs(d.properties?.closedate) || 0) > ano);
  const perd12 = deals.filter(d => porId[d.properties?.dealstage]?.perdido && (_tsHs(d.properties?.closedate) || 0) > ano);
  const media = l => { const c = l.filter(d => val(d) > 0); return c.length ? c.reduce((s, d) => s + val(d), 0) / c.length : null; };
  const ticket = Number(cad.ticket_medio) > 0 ? Number(cad.ticket_medio) : (media(ganhos12) || media(deals));
  // v3.474: com poucas perdas registradas no HubSpot a taxa saía ~100% (pipeline necessário = só o que falta) — exige 3+ ganhos E 3+ perdidos e limita a 60%
  const taxaGanho = ganhos12.length >= 3 && perd12.length >= 3 ? Math.min(0.6, ganhos12.length / (ganhos12.length + perd12.length)) : null;
  // ── por coluna: agora (abertos) e período (entradas) ──
  const linhas = colunas.map(c => ({ id: c.id, nome: c.nome, ordem: c.ordem, probabilidade: c.probabilidade ?? null, ganho: !!c.ganho, etapas_hubspot: c.etapas.map(id => porId[id]?.nome).filter(Boolean),
    agora: { qtd: 0, valor: 0, ponderado: 0, sem_valor: 0 }, real: { qtd: 0, valor: 0 }, ids: [], ids_agora: [] }));
  const det = {}, perdidos = { qtd: 0, valor: 0 }, ganhosPer = { qtd: 0, valor: 0, ids: [], datas: {} };
  const regDet = (d, atual) => { const pr = d.properties || {}; det[d.id] = { id: d.id, nome: pr.dealname || 'Negócio', valor: val(d), etapa: atual?.nome || pr.dealstage, pipeline: pipelines.find(x => x.id === pr.pipeline)?.nome || '', criado: pr.createdate ? String(pr.createdate).slice(0, 10) : null, fechamento: pr.closedate ? String(pr.closedate).slice(0, 10) : null, owner: pr.hubspot_owner_id || null }; };
  for (const d of deals) {
    const pr = d.properties || {}, atual = porId[pr.dealstage]; if (!atual) continue; const v = val(d), criado = _tsHs(pr.createdate);
    const tFech = _tsHs(pr.closedate) || ent(d, atual.id);
    if (atual.perdido) { const t = ent(d, atual.id) || _tsHs(pr.closedate); if (t >= P.tIni && t <= P.tFim) { perdidos.qtd++; perdidos.valor += v; } }
    if (atual.ganho && tFech >= P.tIni && tFech <= P.tFim) { ganhosPer.qtd++; ganhosPer.valor += v; ganhosPer.ids.push(d.id); ganhosPer.datas[d.id] = new Date(tFech - 3 * 3600000).toISOString().slice(0, 10); regDet(d, atual); }
    // agora: abertos na etapa (a coluna Ganho mostra os ganhos do período)
    if (!atual.fechada && atual.col != null) { const L = linhas[atual.col]; const p = atual.probabilidade ?? colunas[atual.col].probabilidade ?? 0;
      L.agora.qtd++; L.agora.valor += v; L.agora.ponderado += v * p; if (!v) L.agora.sem_valor++; L.ids_agora.push(d.id); regDet(d, atual); }
    // período: entrou na coluna (data de entrada em alguma etapa dela; sem histórico, quem está nela ou depois conta pela criação)
    const colAtual = atual.perdido ? null : atual.col;
    for (const L of linhas) {
      let t = null; for (const id of colunas[L.ordem].etapas) { const x = ent(d, id); if (x != null && (t == null || x < t)) t = x; }
      if (t == null && colAtual != null && colAtual >= L.ordem) t = L.ganho ? (tFech || criado) : criado;
      if (t == null && L.ordem === 0 && atual.perdido) t = criado;
      if (t != null && t >= P.tIni && t <= P.tFim) { L.real.qtd++; L.real.valor += v; L.ids.push(d.id); (L.entradas = L.entradas || {})[d.id] = new Date(t - 3 * 3600000).toISOString().slice(0, 10); regDet(d, atual); } // v3.628: guarda a data que fez o negócio contar no período (auditoria)
    }
  }
  const gl = linhas.find(L => L.ganho); if (gl) { gl.real = { qtd: ganhosPer.qtd, valor: ganhosPer.valor }; gl.ids = ganhosPer.ids.slice(); gl.entradas = ganhosPer.datas; /* v3.627: 'Fechado ganho' do período = os ganhos pela data de fechamento — mesma base do valor do cartão (antes quantidade e valor vinham de bases diferentes) */ gl.agora = { qtd: ganhosPer.qtd, valor: round(ganhosPer.valor), ponderado: round(ganhosPer.valor), sem_valor: 0, e_ganho_do_periodo: true }; gl.ids_agora = ganhosPer.ids; }
  // v3.364: CAMADA DE LEADS = CONTATOS DO HUBSPOT (topo do funil, antes dos negócios)
  //   real no período = contatos CRIADOS no HubSpot no período · acumulado (agora) = contatos ainda em fase de lead
  //   (lifecycle lead, MQL ou SQL — de qualquer data). Contagem pelo "total" da busca (sem baixar a lista). Falha → a camada não entra.
  if (!vendedor) try {
    const cnt = async filters => Number((await _hs('/crm/v3/objects/contacts/search', 'POST', { filterGroups: [{ filters }], properties: ['createdate'], limit: 1 }))?.total) || 0;
    const [noPer, abertos] = await Promise.all([
      cnt([{ propertyName: 'createdate', operator: 'BETWEEN', value: String(P.tIni), highValue: String(P.tFim) }]),
      cnt([{ propertyName: 'lifecyclestage', operator: 'IN', values: ['subscriber', 'lead', 'marketingqualifiedlead', 'salesqualifiedlead'] }])]);
    let listaC = []; try { const dl = await _hs('/crm/v3/objects/contacts/search', 'POST', { filterGroups: [{ filters: [{ propertyName: 'createdate', operator: 'BETWEEN', value: String(P.tIni), highValue: String(P.tFim) }] }], properties: ['firstname', 'lastname', 'company', 'createdate', 'lifecyclestage'], sorts: [{ propertyName: 'createdate', direction: 'DESCENDING' }], limit: 100 });
      listaC = (dl.results || []).map(c => ({ id: c.id, nome: [c.properties?.firstname, c.properties?.lastname].filter(Boolean).join(' ') || '(sem nome)', empresa: c.properties?.company || '', criado: c.properties?.createdate ? new Date(Date.parse(c.properties.createdate) - 3 * 3600000).toISOString().slice(0, 10) : null, fase: c.properties?.lifecyclestage || '' })); } catch (_) {}
    linhas.unshift({ lista_contatos: listaC, id: 'contatos_hs', nome: 'Leads · contatos HubSpot', ordem: 0, probabilidade: null, ganho: false, contatos: true, etapas_hubspot: ['Contatos (lifecycle lead, MQL, SQL)'],
      agora: { qtd: abertos, valor: 0, ponderado: 0, sem_valor: 0 }, real: { qtd: noPer, valor: 0 }, ids: [], ids_agora: [] });
    linhas.forEach((L, i) => { L.ordem = i; });
  } catch (e) { console.warn('[funil] contatos HubSpot:', e.message); }
  const prop = P.decorrido > 0 ? P.decorrido : 1;
  // v3.358: meta por CONVERSÃO — etapa sem quantidade cadastrada e com "% de conversão" usa a meta da etapa anterior que tem meta
  //   (ex.: leads 100 → reuniões 10% = 10 → propostas 10% das reuniões = 1 → venda 80% das propostas). conv_real = real ÷ real da mesma base.
  let _baseMeta = null;
  // v3.626: com a camada de contatos no topo, 'Reuniões' converte dos LEADS (contatos) — não da coluna 'Prospecção' de negócios, que é outra população e dava conversão de 200%
  const temContatos = !!(linhas[0] && linhas[0].contatos), prevL = L => { if (L.ordem <= 0) return null; let p = linhas[L.ordem - 1]; if (temContatos && p.id === 'm_prospeccao' && L.ordem >= 2) p = linhas[0]; return p; };
  for (const L of linhas) {
    const c = metasEt[L.id] || {};
    const convMeta = Number(c.conv_pct) > 0 ? Number(c.conv_pct) : null, base = _baseMeta;
    let qMes = Number(c.qtd_mes) > 0 ? Number(c.qtd_mes) : null, qOrig = qMes != null ? 'cadastrada' : null;
    // v3.676: meta por conversão é calculada sobre o PERÍODO inteiro (antes arredondava para cima no mês e multiplicava: 16,3 → 17 × 3 = 51 no trimestre, quando o certo é 49)
    let mqConv = null; if (qMes == null && convMeta != null && base && base.mq != null) { mqConv = Math.ceil(base.mq * convMeta / 100 - 1e-9); qMes = mqConv / P.meses; qOrig = 'conversão'; } // v3.626: meta de contagem sempre inteira (antes 16,3 reuniões / 6,5 propostas)
    const bReal = base ? base.L : prevL(L);
    L.conv_base = bReal ? bReal.nome : null; L.conv_real = bReal && bReal.real.qtd ? Math.round(L.real.qtd / bReal.real.qtd * 1000) / 10 : null; L.conv_meta = convMeta;
    const mq = mqConv != null ? mqConv : qMes != null ? Math.round(qMes * P.meses * 10) / 10 : null;
    if (qMes != null && !(temContatos && L.id === 'm_prospeccao')) _baseMeta = { qMes, mq, L };
    let mv = Number(c.valor_mes) > 0 ? Number(c.valor_mes) * P.meses : null, fonte = mq != null || mv != null ? 'cadastrada' : null;
    if (L.ganho && mv == null && metaFat) { mv = metaFat; fonte = 'meta de faturamento'; }
    const mqH = mq != null ? mq * prop : null, mvH = mv != null ? mv * prop : null;
    const pq = mqH ? L.real.qtd / mqH * 100 : null, pv = mvH ? L.real.valor / mvH * 100 : null;
    const pior = [pq, pv].filter(x => x != null), pmin = pior.length ? Math.min(...pior) : null;
    L.meta = { qtd: mq, valor: mv != null ? round(mv) : null, qtd_ate_hoje: mqH != null ? Math.round(mqH * 10) / 10 : null, valor_ate_hoje: mvH != null ? round(mvH) : null, fonte, qtd_origem: qOrig, conv_pct: convMeta };
    L.pct_qtd = pq != null ? Math.round(pq) : null; L.pct_valor = pv != null ? Math.round(pv) : null;
    L.farol = pmin == null ? 'sem_meta' : pmin >= 100 ? 'verde' : pmin >= 80 ? 'amarelo' : 'vermelho';
    L.real.valor = round(L.real.valor); L.agora.valor = round(L.agora.valor); L.agora.ponderado = round(L.agora.ponderado);
  }
  linhas.forEach((L, i) => { L.conversao = i && linhas[i - 1].real.qtd ? Math.round(L.real.qtd / linhas[i - 1].real.qtd * 100) : null; });
  // ── resumo executivo ──
  const abertos = linhas.filter(L => !L.ganho), aberto = { qtd: abertos.reduce((s, L) => s + L.agora.qtd, 0), valor: round(abertos.reduce((s, L) => s + L.agora.valor, 0)), ponderado: round(abertos.reduce((s, L) => s + L.agora.ponderado, 0)), sem_valor: abertos.reduce((s, L) => s + L.agora.sem_valor, 0) };
  const falta = metaFat != null ? Math.max(0, metaFat - ganhosPer.valor) : null;
  const tg = taxaGanho ?? 0.25;
  const resumo = { aberto, ganho: { qtd: ganhosPer.qtd, valor: round(ganhosPer.valor) }, meta: metaFat != null ? round(metaFat) : null, meta_ate_hoje: metaFat != null ? round(metaFat * prop) : null,
    pct_meta: metaFat ? Math.round(ganhosPer.valor / metaFat * 100) : null, falta: falta != null ? round(falta) : null,
    cobertura_pct: falta ? Math.round(aberto.ponderado / falta * 100) : null, taxa_ganho_pct: Math.round(tg * 100), taxa_ganho_fonte: taxaGanho != null ? `${ganhos12.length} ganhos × ${perd12.length} perdidos em 12 meses` : 'padrão 25% (menos de 3 ganhos e 3 perdidos registrados em 12 meses)',
    // v3.626: pipeline necessário = meta do PERÍODO inteiro ÷ taxa de ganho (antes usava só o que faltava: bater a meta zerava a meta do pipeline e dava 2104% da meta)
    pipeline_necessario: metaFat ? round(metaFat / tg) : null, pipeline_necessario_falta: falta ? round(falta / tg) : null, perdidos: { qtd: perdidos.qtd, valor: round(perdidos.valor) } };
  // v3.479: MOVIMENTO NO FUNIL — negócios que mudaram de etapa (data de entrada em cada etapa do HubSpot):
  // avançou = entrou numa coluna à frente (ou ganhou); recuou = voltou para uma coluna anterior (ou perdeu). Semana = 7 dias; mês = período do funil.
  try { const tSem = Date.now() - 7 * 864e5, tMes = P.tIni, z = () => ({ avancou: 0, recuou: 0, ganhos: 0, perdidos: 0 });
    const mov = { semana: z(), mes: z(), por_coluna: {} };
    for (const d of deals) { const pid = d.properties?.pipeline, ev = etapas.filter(e => e.pipeline === pid).map(e => ({ e, t: ent(d, e.id) })).filter(x => x.t).sort((a, b) => a.t - b.t);
      for (let i = 1; i < ev.length; i++) { const de = ev[i - 1].e, para = ev[i].e, t = ev[i].t; let k = null;
        if (para.perdido) k = 'perdidos'; else if (para.ganho) k = 'ganhos'; else if (de.perdido) k = 'avancou';
        else if (para.col != null && de.col != null) k = para.col > de.col ? 'avancou' : para.col < de.col ? 'recuou' : null;
        if (!k) continue; const pos = k === 'avancou' || k === 'ganhos';
        for (const [per, t0] of [['semana', tSem], ['mes', tMes]]) { if (t < t0) continue; mov[per][k]++;
          if (para.col != null && !para.perdido) { const c = mov.por_coluna[para.col] = mov.por_coluna[para.col] || { semana: { entrou_avancando: 0, entrou_recuando: 0 }, mes: { entrou_avancando: 0, entrou_recuando: 0 } }; c[per][pos ? 'entrou_avancando' : 'entrou_recuando']++; } } } }
    ['semana', 'mes'].forEach(k => { const m = mov[k]; m.positivos = m.avancou + m.ganhos; m.negativos = m.recuou + m.perdidos; });
    resumo.movimentos = mov; } catch (e) { resumo.movimentos = { erro: e.message }; }
  // ── leads captados pelo sistema no período ──
  let leads = null;
  try { const sql = await getSql(); const r = (await sql`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE score IN ('A','B'))::int AS ab, COUNT(reuniao_marcada_em)::int AS reunioes FROM leads
      WHERE criado_em >= ${new Date(P.tIni).toISOString()} AND criado_em <= ${new Date(P.tFim).toISOString()} AND COALESCE(status,'') <> 'qa_teste'`)[0];
    leads = { total: r?.n || 0, ab: r?.ab || 0, reunioes: r?.reunioes || 0 }; } catch (_) { leads = null; }
  // ── pendências (negócios abertos, qualquer período) ──
  const agora = Date.now(), dia = 864e5;
  const pend = [];
  for (const d of deals) {
    const pr = d.properties || {}, atual = porId[pr.dealstage]; if (!atual || atual.fechada) continue;
    const motivos = [];
    const entrouAtual = ent(d, atual.id) || _tsHs(pr.createdate);
    const diasEtapa = entrouAtual ? Math.floor((agora - entrouAtual) / dia) : null;
    if (diasEtapa != null && diasEtapa >= 21) motivos.push({ k: 'parado', txt: `parado na etapa há ${diasEtapa} dias` });
    const fech = _tsHs(pr.closedate); if (fech && fech < agora - dia) motivos.push({ k: 'fechamento_vencido', txt: `fechamento previsto vencido (${String(pr.closedate).slice(0, 10)})` });
    if (!fech) motivos.push({ k: 'sem_data', txt: 'sem data de fechamento' });
    if (!(Number(pr.amount) > 0)) motivos.push({ k: 'sem_valor', txt: 'sem valor' });
    const prox = _tsHs(pr.notes_next_activity_date); if (!prox || prox < agora - dia) motivos.push({ k: 'sem_proxima', txt: prox ? 'próxima atividade vencida' : 'sem próxima atividade agendada' });
    const ult = _tsHs(pr.notes_last_contacted); if (!ult || ult < agora - 14 * dia) motivos.push({ k: 'sem_contato', txt: ult ? `sem contato há ${Math.floor((agora - ult) / dia)} dias` : 'nunca contatado' });
    if (!motivos.length) continue;
    pend.push({ id: d.id, nome: pr.dealname || 'Negócio', valor: Number(pr.amount) || 0, etapa: atual.nome, pipeline: pipelines.find(x => x.id === pr.pipeline)?.nome || '', grupo: (atual.col ?? 0) <= 1 ? 'prospeccao' : 'vendas', dias_na_etapa: diasEtapa, fechamento: pr.closedate ? String(pr.closedate).slice(0, 10) : null, motivos,
      gravidade: motivos.some(x => ['parado', 'fechamento_vencido'].includes(x.k)) ? 2 : 1 });
  }
  pend.sort((x, y) => y.gravidade - x.gravidade || y.valor - x.valor);
  const portal = process.env.HUBSPOT_PORTAL_ID || null;
  return { periodo: { tipo: P.tipo, ref: P.ref, rotulo: P.rotulo, ini: P.ini, fim: P.fim, decorrido_pct: Math.round(P.decorrido * 100) },
    pipeline: { id: pipId, nome: vendedor ? _FN_VEND[vendedor] + ' — ' + usados.map(x => x.nome).join(', ') : todos ? 'Todos os pipelines' : usados[0].nome }, vendedor: vendedor || null, vendedores: Object.entries(_FN_VEND).map(([id, nome]) => ({ id: 'v:' + id, nome })), pipelines: pipelines.map(x => ({ id: x.id, nome: x.nome })),
    por_pipeline: todos ? pipelines.map(pp => ({ id: pp.id, nome: pp.nome, abertos: deals.filter(d => d.properties?.pipeline === pp.id && porId[d.properties?.dealstage] && !porId[d.properties.dealstage].fechada).length,
      valor: round(deals.filter(d => d.properties?.pipeline === pp.id && porId[d.properties?.dealstage] && !porId[d.properties.dealstage].fechada).reduce((s, d) => s + val(d), 0)) })) : null,
    etapas: linhas, perdidos: resumo.perdidos, negocios: det, resumo, leads,
    meta_base: { faturamento_periodo: metaFat != null ? round(metaFat) : null, ticket_medio: ticket ? round(ticket) : null, ticket_fonte: Number(cad.ticket_medio) > 0 ? 'cadastrado' : ganhos12.length ? `média de ${ganhos12.length} negócio(s) ganho(s) em 12 meses` : 'média dos negócios com valor', fonte_faturamento: def.fonte || null, cadastro_etapas: Object.keys(metasEt).length > 0 },
    pendencias: pend.slice(0, 300), total_pendencias: pend.length, hubspot_portal: portal, total_negocios_lidos: deals.length };
}
// clientes de uma faixa do funil: empresa e contatos associados a cada negócio (nome, e-mail, telefone, cargo)
async function funilContatos({ ids = [] } = {}) {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, 100); if (!lista.length) return { negocios: {} };
  const assoc = async tipo => { try { const d = await _hs(`/crm/v4/associations/deals/${tipo}/batch/read`, 'POST', { inputs: lista.map(id => ({ id })) }); const o = {}; for (const r of d.results || []) o[String(r.from?.id)] = (r.to || []).map(t => String(t.toObjectId)).slice(0, 5); return o; } catch (_) { return {}; } };
  const [ac, at] = await Promise.all([assoc('companies'), assoc('contacts')]);
  const ler = async (obj, ids, props) => { const u = [...new Set(ids)]; const out = {}; for (let i = 0; i < u.length; i += 100) { try { const d = await _hs(`/crm/v3/objects/${obj}/batch/read`, 'POST', { inputs: u.slice(i, i + 100).map(id => ({ id })), properties: props }); for (const r of d.results || []) out[r.id] = r.properties || {}; } catch (_) {} } return out; };
  const [emp, con] = await Promise.all([ler('companies', Object.values(ac).flat(), ['name', 'domain', 'phone', 'city', 'state']), ler('contacts', Object.values(at).flat(), ['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'jobtitle'])]);
  const negocios = {};
  for (const id of lista) negocios[id] = {
    empresas: (ac[id] || []).map(e => emp[e] ? { id: e, nome: emp[e].name || '', site: emp[e].domain || '', telefone: emp[e].phone || '', cidade: [emp[e].city, emp[e].state].filter(Boolean).join('/') } : null).filter(Boolean),
    contatos: (at[id] || []).map(c => con[c] ? { id: c, nome: [con[c].firstname, con[c].lastname].filter(Boolean).join(' ') || con[c].email || '', email: con[c].email || '', telefone: con[c].mobilephone || con[c].phone || '', cargo: con[c].jobtitle || '' } : null).filter(Boolean) };
  return { negocios };
}
async function funilMetasSalvar({ pipeline, etapas, ticket_medio } = {}) {
  if (!pipeline) throw new Error('pipeline obrigatório');
  const limpo = {}; for (const [k, v] of Object.entries(etapas || {})) { const q = Number(v?.qtd_mes), val = Number(v?.valor_mes), cv = Number(v?.conv_pct); if (q > 0 || val > 0 || cv > 0) limpo[String(k)] = { qtd_mes: q > 0 ? q : null, valor_mes: val > 0 ? val : null, conv_pct: cv > 0 ? Math.min(100, cv) : null }; } // v3.358: + % de conversão
  const ant = (await _kvFin(_FUNIL_KV).catch(() => null)) || {}, por = { ...(ant.por || {}) }; if (ant.pipeline && ant.etapas && !por[ant.pipeline]) por[ant.pipeline] = ant.etapas; por[String(pipeline)] = limpo;   // v3.676: uma tabela de metas por visão (todos, cada vendedor, cada pipeline) — salvar uma não apaga as outras
  const reg = { pipeline: String(pipeline), etapas: limpo, por, ticket_medio: Number(ticket_medio) > 0 ? Number(ticket_medio) : null, atualizado_em: new Date().toISOString() };
  await _kvFinSet(_FUNIL_KV, reg); return { ok: true, metas: reg };
}
async function funilMetasLer() { return { metas: (await _kvFin(_FUNIL_KV).catch(() => null)) || null }; }

async function crmEtapas() {
  const d = await _hs('/crm/v3/pipelines/deals');
  return { pipelines: (d.results || []).map(p => ({ id: p.id, nome: p.label, etapas: (p.stages || []).sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0)).map(e => ({ id: e.id, nome: e.label, probabilidade: e.metadata?.probability != null ? Number(e.metadata.probability) : null, fechada: e.metadata?.isClosed === 'true' })) })) };
}
async function _crmPropostas(etapas) {
  const out = []; let after;
  for (let pg = 0; pg < 10; pg++) {
    const d = await _hs('/crm/v3/objects/deals/search', 'POST', { filterGroups: [{ filters: [{ propertyName: 'dealstage', operator: 'IN', values: etapas }] }],
      properties: ['dealname', 'amount', 'closedate', 'dealstage', 'pipeline', 'hs_deal_stage_probability'], limit: 100, ...(after ? { after } : {}) });
    (d.results || []).forEach(x => out.push({ id: x.id, nome: x.properties?.dealname || 'Proposta', valor: Number(x.properties?.amount) || 0, fechamento: x.properties?.closedate ? String(x.properties.closedate).substring(0, 10) : null,
      etapa: x.properties?.dealstage, probabilidade: x.properties?.hs_deal_stage_probability != null ? Number(x.properties.hs_deal_stage_probability) : null }));
    after = d.paging?.next?.after; if (!after) break;
  }
  return out;
}

// dem_mv0x0jbvp5sp: fontes das colunas RECORRENTE e PROPOSTAS (POND.) da tela Projetado + Contratos (s3projetado).
// Só leitura — o Fluxo Futuro (s3fluxo) continua com a mesma conta; esta ação só alimenta a tela de projeção de receita.
//  · RECORRENTE = modelos recorrentes de RECEITA do QuickBooks + projetos recorrentes (sustentação, mesma regra do painel
//    de vendas) com contrato vigente (valor do projeto ÷ meses de vigência). Mês em que o cliente já tem fatura em aberto
//    ou previsão de marco não conta de novo — esse valor já aparece em "Faturas em aberto" / "Marcos previstos".
//  · PROPOSTAS (POND.) = negócios abertos do HubSpot × probabilidade da etapa, no mês do fechamento previsto
//    (fechamento já passado ou sem data → mês corrente; depois do horizonte fica de fora, com aviso).
//  · SIMULADOS continuam vindo dos lançamentos simulados do Fluxo Futuro; aqui só a contagem, para a tela orientar.
// ═══════════════════════════════════════════════════════════════════════════
// v3.211 · AGENDA DE RECEITAS — receita futura SEM lançar nada no QuickBooks
// Três fontes, todas lidas direto do sistema:
//   • MARCOS de projeto ainda não faturados (Kanban de Marcos) — data = data manual do marco, ou a previsão já
//     calculada, ou o mês seguinte à entrega no dia de recebimento padrão (Previsão de marcos: dia 25 + dias extras);
//   • SUSTENTAÇÕES (projetos recorrentes com contrato vigente) — valor mensal SUGERIDO = valor do projeto ÷ meses do
//     contrato, com ajuste por contrato (valor, dia, início/fim, ativo) em 'fin:receitas_sustentacao';
//   • AVULSAS/RECORRENTES cadastradas à mão em 'fin:receitas_manuais' (única, mensal, trimestral, anual).
// REGRA "QUICKBOOKS VENCE" (a mesma da Agenda de Despesas): quando a fatura real aparece no QuickBooks (em aberto ou
// já paga) do mesmo cliente, a até 31 dias e com valor entre metade e o dobro, a ocorrência prevista sai das contas —
// cada fatura cobre no máximo UMA ocorrência (a de valor mais próximo). Previsão vencida sem fatura entra hoje
// (status "atrasada"). Ajustes por ocorrência (recebida, cancelada, valor, data) em 'fin:receitas_ocorrencias'.
// As Estimates de previsão no QuickBooks deixam de ser necessárias: as telas usam esta agenda no lugar delas.
// ═══════════════════════════════════════════════════════════════════════════
const _RP_MAN = 'fin:receitas_manuais', _RP_SUS = 'fin:receitas_sustentacao', _RP_OC = 'fin:receitas_ocorrencias';
const _rpNc = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const _RP_GENERICAS = new Set(['sustentacao', 'alocacao', 'horas', 'servicos', 'servico', 'projeto', 'projetos', 'desenvolvimento', 'receita', 'mensal', 'mensalidade', 'previsao', 'consultoria', 'evolutivas', 'evolutiva', 'analytics', 'dados', 'fatura', 'termo', 'parcela', 'marco', 'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro', 'atlanteam', 'atlantyx', 'energia', 'brasil', 'ltda', 'licenca', 'suporte']);
const _rpTokens = s => [...new Set(String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length >= 5 && !/^\d+$/.test(w) && !_RP_GENERICAS.has(w)))];
const _rpMesmoCliente = (a, b) => { const x = _rpNc(a), y = _rpNc(b); if (x.length < 3 || y.length < 3) return false; return x.startsWith(y.substring(0, 6)) || y.startsWith(x.substring(0, 6)); };
// v3.425: assunto compacto — "Sustentação Big Data" e "Sustentação BigData" viram "bigdata" (os tokens de 5+ letras perdiam "big"/"data")
const _RP_STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'em', 'para', 'com', 'n', 'no', 'na', 'nf']);
const _rpAssunto = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w && !_RP_STOP.has(w) && !_RP_GENERICAS.has(w) && !/^\d+$/.test(w)).join('');
const _rpCasaAssunto = (projetoSus, texto) => { const a = _rpAssunto(projetoSus), b = _rpAssunto(texto); return a.length >= 4 && b.includes(a); };
const _rpUltimoDia = ym => { const [a, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`; };
const _rpDia = (ym, dia) => { const [a, m] = ym.split('-').map(Number); const ult = new Date(a, m, 0).getDate(); return `${ym}-${String(Math.max(1, Math.min(ult, parseInt(dia) || 25))).padStart(2, '0')}`; };
let _rpCache = { em: 0, chave: '', v: null };
async function _rpSustentacoesBase(sql) {
  const q = async f => { try { return await f(); } catch (_) { return []; } };
  const projetos = await q(() => sql`SELECT id, nome, cliente, valor_total, status FROM projetos_financeiros WHERE COALESCE(status,'ativo') NOT IN ('cancelado')`);
  const contratos = await q(() => sql`SELECT projeto, projeto_id, data_inicio, data_vencimento, prazo_meses FROM contratos_financeiros`);
  const cfg = await q(() => sql`SELECT projeto_nome, tipo_projeto FROM pmo_projetos_config`);
  const recorrenteP = p => { const c = cfg.find(x => String(x.projeto_nome).toLowerCase() === String(p.nome).toLowerCase()); return c?.tipo_projeto === 'sustentacao' || /sustent|suporte|ams|sla|xplann|big ?data/i.test(p.nome); };
  const mesesEntre = (a, b) => { const [a1, m1] = a.split('-').map(Number), [a2, m2] = b.split('-').map(Number); return (a2 - a1) * 12 + (m2 - m1) + 1; };
  const out = [];
  for (const p of projetos) {
    if (!recorrenteP(p)) continue; const valor = parseFloat(p.valor_total) || 0;
    const cs = contratos.filter(c => (c.projeto_id && c.projeto_id === p.id) || (!c.projeto_id && _rpNc(c.projeto) && _rpNc(c.projeto) === _rpNc(p.nome)));
    let ini = null, fim = null;
    for (const c of cs) { const i = c.data_inicio ? _dStr(c.data_inicio).substring(0, 7) : null; if (!i) continue;
      const f = c.data_vencimento ? _dStr(c.data_vencimento).substring(0, 7) : (parseInt(c.prazo_meses) > 0 ? _addMesesData(_dStr(c.data_inicio), parseInt(c.prazo_meses) - 1).substring(0, 7) : null);
      if (!f || f < i) continue; if (!ini || i < ini) ini = i; if (!fim || f > fim) fim = f; }
    out.push({ id: String(p.id), projeto: p.nome, cliente: p.cliente || p.nome, valor_projeto: round(valor), inicio: ini, fim, sugerido: ini && valor > 0 ? round(valor / mesesEntre(ini, fim)) : null, sem_contrato: !cs.length, sem_vigencia: !!cs.length && !ini });
  }
  return out;
}
// v3.428: PREVISÃO DE RECEBIMENTO DA FATURA — o cliente paga antes/depois do vencimento do QuickBooks (ex.: fatura emitida
// em 10/11 com vencimento 10/12 que entra em novembro). O fundador ajusta na Agenda de Receitas; vale no extrato futuro,
// fluxo, projetado e agenda. O vencimento no QuickBooks não muda. kv fin:inv_prev_receb = { <Invoice.Id>: 'YYYY-MM-DD' }.
let _ipCache = { em: 0, v: {} };
async function _invPrevMap() { if (Date.now() - _ipCache.em < 30000) return _ipCache.v; let v = {}; try { v = (await _kvFin2('fin:inv_prev_receb')) || {}; } catch (_) {} _ipCache = { em: Date.now(), v }; return v; }
async function invPrevReceb({ id, data } = {}) {
  if (!id) throw Object.assign(new Error('id obrigatório'), { status: 400 }); if (data && !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw Object.assign(new Error('data inválida (AAAA-MM-DD)'), { status: 400 });
  const m = (await _kvFin2('fin:inv_prev_receb')) || {}; const k = String(id).replace(/^inv_/, ''); if (data) m[k] = data; else delete m[k];
  await _kvFin2('fin:inv_prev_receb', m); _ipCache = { em: 0, v: {} }; _rpCache.v = null; return { id: k, data: data || null };
}
// v3.429: corrige no QuickBooks o VENCIMENTO da fatura (só DueDate, sparse — valor e linhas não mudam) e, se informado, a data de
// emissão das notas fiscais do termo (termos_empresas.nf_data). Remove o ajuste de previsão (📅), que deixa de ser necessário.
async function qbFaturaDatas({ id, vencimento, termo_id, nf_emissao } = {}) {
  const k = String(id || '').replace(/^inv_/, '').replace(/[^0-9]/g, ''); if (!k) throw Object.assign(new Error('fatura obrigatória'), { status: 400 });
  const ok = d => /^\d{4}-\d{2}-\d{2}$/.test(d || ''); if (vencimento && !ok(vencimento)) throw Object.assign(new Error('vencimento inválido (AAAA-MM-DD)'), { status: 400 });
  if (nf_emissao && !ok(nf_emissao)) throw Object.assign(new Error('emissão inválida (AAAA-MM-DD)'), { status: 400 });
  const out = { id: k };
  if (vencimento) { const token = await qbToken();
    const atual = (await qbQuery(`select * from Invoice where Id = '${k}'`, token))?.QueryResponse?.Invoice?.[0]; if (!atual) throw new Error('Fatura não encontrada no QuickBooks');
    const r = await qbFetch('/invoice?minorversion=65', token, 'POST', { Id: atual.Id, SyncToken: atual.SyncToken, sparse: true, DueDate: vencimento });
    out.qb = { doc: atual.DocNumber || atual.Id, vencimento_antes: atual.DueDate || null, vencimento: r?.Invoice?.DueDate || vencimento };
    const m = (await _kvFin2('fin:inv_prev_receb')) || {}; if (m[k]) { delete m[k]; await _kvFin2('fin:inv_prev_receb', m); } _ipCache = { em: 0, v: {} }; }
  if (termo_id && nf_emissao) { const sql = await getSql(); const r = await sql`UPDATE termos_empresas SET nf_data = ${nf_emissao} WHERE termo_id = ${String(termo_id)} RETURNING id`; out.notas_atualizadas = r.length; }
  _rpCache.v = null; return out;
}
async function _rpFaturasQB(desde) {
  if (!qbConfigurado()) return null;
  try { const token = await qbToken();
    const [a, b] = await Promise.all([qbQuery(`select * from Invoice where Balance > '0' maxresults 1000`, token), qbQuery(`select * from Invoice where TxnDate >= '${desde}' maxresults 1000`, token)]);
    const m = new Map(); [...(a?.QueryResponse?.Invoice || []), ...(b?.QueryResponse?.Invoice || [])].forEach(i => m.set(i.Id, i)); const pv = await _invPrevMap();
    // v3.431: saldo que é só a RETENÇÃO de impostos (cliente pagou o líquido, ex.: 6,15%) = fatura paga — antes a 2ª consulta
    // (sem filtro de saldo) trazia de volta essas faturas como "vencida em aberto" na agenda
    return [...m.values()].map(i => { const bal = num(i.Balance), ret = bal > 0 ? _retencaoProvavel(bal, num(i.TotalAmt)) : null, saldo = ret ? 0 : bal; return {
      id: String(i.Id), doc: i.DocNumber || i.Id, cliente: i.CustomerRef?.name || '', data: (saldo > 0 && pv[String(i.Id)]) || i.DueDate || i.TxnDate, venc_qb: i.DueDate || i.TxnDate, prev_receb: saldo > 0 ? pv[String(i.Id)] || null : null, emissao: i.TxnDate, valor: num(i.TotalAmt), saldo, retencao: ret ? { valor: round(bal), tipo: ret } : null,
      // v3.221: texto da fatura (linhas, memorando) — casa a previsão pelo assunto quando o cliente foi cadastrado com outro nome
      texto: [i.CustomerRef?.name, i.CustomerMemo?.value, i.PrivateNote, ...(i.Line || []).map(l => [l.Description, l.SalesItemLineDetail?.ItemRef?.name].join(' '))].filter(Boolean).join(' ') }; });
  } catch (_) { return null; }
}
// v3.411: entre previsões candidatas a uma fatura, a de valor mais próximo; empate → a de data mais próxima da fatura
const _rpMaisPerto = f => (a, b) => (Math.abs(a.valor - f.valor) - Math.abs(b.valor - f.valor)) || (Math.abs(Date.parse(a.data) - Date.parse(f.data || f.emissao)) - Math.abs(Date.parse(b.data) - Date.parse(f.data || f.emissao)));
// v3.677: a nota do termo é DESTA fatura? A ligação pelo id da fatura (gravada no termo) manda; só sem ela vale o nº (doc da fatura = nº da NF).
// Antes toda nota carregada no termo contava como "desta fatura" (9 notas listadas embaixo de uma fatura só) e o nº da NF
// casava com o nº de outra fatura do QuickBooks mesmo quando o termo já apontava para a fatura certa.
export function _rpNotaDaFatura(r, f) {
  if (r.qb_invoice_id) return String(r.qb_invoice_id) === String(f.id);
  return (!!r.qb_doc && String(r.qb_doc) === String(f.doc)) || (!!r.nf && String(r.nf) === String(f.doc));
}
// v3.677: fatura ainda em aberto no QuickBooks cuja(s) nota(s) o Kanban de Faturamento já marcou como PAGA(s) (depósito achado no
// extrato, baixa manual) = recebida; falta só dar baixa na fatura no QuickBooks. Só vale com valor coerente (±5%), para ligação
// errada de termo não "pagar" a fatura de outro.
export function _rpSituacaoFatura(f, rateio, hoje) {
  const base = f.saldo <= 0 ? 'recebida' : (f.data && f.data < hoje ? 'vencida' : 'em_aberto');
  const minhas = (rateio || []).filter(r => r.esta);
  if (f.saldo <= 0 || !minhas.length || !minhas.every(r => r.pagamento === 'pago')) return { situacao: base };
  const tol = Math.max(5, f.valor * 0.05), perto = v => Math.abs(v - f.valor) <= tol;
  const somaNota = minhas.reduce((t, r) => t + (Number(r.valor) || 0), 0);
  const emp = new Map(); minhas.forEach(r => { if (r.emp_id != null) emp.set(String(r.emp_id), Number(r.valor_emp) || 0); });
  const somaEmp = [...emp.values()].reduce((t, v) => t + v, 0);
  if (!perto(somaNota) && !perto(somaEmp)) return { situacao: base, pago_termo_diverge: true };
  return { situacao: 'recebida', baixa_pendente: true, saldo_qb: f.saldo, pago_em: minhas.map(r => String(r.pagamento_data || '').slice(0, 10)).filter(Boolean).sort().pop() || null };
}
async function receitasPrevistas({ meses = 13, _forcar = false } = {}) {
  const N = Math.max(1, Math.min(36, parseInt(meses) || 13)), hoje = _hojeBR(), mesHoje = hoje.substring(0, 7), ultimo = _mesMais(mesHoje, N - 1), fimHor = _rpUltimoDia(ultimo);
  // v3.411: mensalidades recorrentes (sustentações e avulsas recorrentes) dos 2 meses anteriores entram como "sombra" só para
  // absorver as faturas desses meses no casamento com o QuickBooks — antes a fatura de OUTUBRO (sem a ocorrência de outubro
  // na lista) "cobria" a mensalidade de NOVEMBRO, que sumia da agenda como se já estivesse faturada. As sombras saem no fim.
  const mesSombra = _mesMais(mesHoje, -2);
  const chave = N + '|' + hoje; if (!_forcar && _rpCache.v && _rpCache.chave === chave && Date.now() - _rpCache.em < 60000) return _rpCache.v;
  const sql = await getSql(); const avisos = []; let marcosNoTermo = [], marcosFora = [], marcosNao = {};
  const [man, susCfg, ocCfg, prevCfg, regrasCfg] = await Promise.all([_kvFin(_RP_MAN).catch(() => null), _kvFin(_RP_SUS).catch(() => null), _kvFin(_RP_OC).catch(() => null), _prevCfg(sql).catch(() => ({})), _kvFin('fin:rp_regras').catch(() => null)]);
  const diaPad = Math.max(1, Math.min(28, parseInt(prevCfg.dia_recebimento) || 25)), diasAd = Math.max(0, parseInt(prevCfg.dias_adicionais) || 0);
  const oc = [];
  // 1) marcos
  try {
    const marcos = await _marcosParaReceita(sql); const seq = {}; // v3.272
    marcosFora = marcos.fora || []; marcosNao = marcos.nao || {};
    if (marcos.no_termo?.length) { marcosNoTermo = marcos.no_termo; avisos.push(marcos.no_termo.length + ' marco(s) do Kanban de Marcos não somado(s) de novo: já estão em termo do Kanban de Faturamento (' + marcos.no_termo.slice(0, 4).map(x => x.marco + ' → termo ' + x.termo).join('; ') + (marcos.no_termo.length > 4 ? '; …' : '') + ').'); }
    for (const m of marcos) {
      if (!(num(m.valor) > 0)) continue; // v3.681: marco importado sem valor (a preencher) não vira previsão de R$ 0,00
      const i = (seq[m.projeto_id] = (seq[m.projeto_id] || 0) + 1) - 1;
      let data = _dStr(m.previsao_receb_manual) || _dStr(m.data_pagamento) || _dStr(m.previsao_recebimento), base = data ? (m.previsao_receb_manual ? 'data definida no marco' : m.data_pagamento && data === _dStr(m.data_pagamento) ? 'data de pagamento informada no marco' : 'previsão do marco') : '';
      if (!data && m.data_entrega) { data = _diasMais(_rpDia(_mesMais(_dStr(m.data_entrega).substring(0, 7), 1), diaPad), diasAd); base = 'entrega + recebimento no dia ' + diaPad; }
      if (!data) { data = _diasMais(_rpDia(_mesMais(mesHoje, 1 + i), diaPad), diasAd); base = 'sem data: sequência mensal do projeto'; }
      if (m._situacao) base += ' · ' + m._situacao;
      oc.push({ id: 'mrc_' + m.id, origem: 'marco', ref_id: String(m.id), projeto_id: String(m.projeto_id ?? ''), projeto: m.projeto_nome, cliente: m.projeto_cliente || m.projeto_nome, descricao: m.descricao || 'Marco', valor: num(m.valor), data, base_data: base, status_kanban: m.status_kanban });
    }
  } catch (e) { avisos.push('Marcos: ' + e.message); }
  // 1b) v3.273: termos no Kanban de Faturamento sem fatura no QuickBooks (marco que já gerou termo entra por aqui)
  try { for (const t of await _termosParaReceita(sql)) {
      oc.push({ id: 'trm_' + t.emp_id, origem: 'termo', termo: t.numero_termo ? String(t.numero_termo) : null, ref_id: String(t.id), projeto: t.projeto || '', cliente: t.empresa || t.contratante || t.projeto || '', descricao: 'Termo ' + (t.numero_termo || '') + (t.marco_projeto ? ' · ' + t.marco_projeto : t.parcela ? ' · ' + t.parcela : '') + (t.nf_numero ? ' · NF ' + t.nf_numero : ''),
        valor: round(t.valor), data: t.data || _diasMais(hoje, 35), competencia: t.competencia || null, base_data: t.base_data + ' · etapa ' + (t.status || '?'), status_termo: t.status,
        _txt: [t.projeto, t.fase, t.parcela, t.marco_projeto, t.periodo_medicao].filter(Boolean).join(' '), _sus: num(t.valor_mensal_sustentacao) > 0 || /sustenta/i.test([t.projeto, t.fase, t.parcela, t.marco_projeto].join(' ')) }); } }
  catch (e) { avisos.push('Termos: ' + e.message); }
  // v3.430: MARCO JÁ VIROU TERMO — termo do Kanban de Faturamento do mesmo projeto e mesmo valor (±1%) é a cobrança do marco:
  // o marco sai (o termo fica, com a data dele). Antes, termo criado à mão (sem vínculo com o Kanban de Marcos) somava junto
  // com o marco — ex.: MP5 de R$ 40 mil previsto em novembro pelo marco e em dezembro pelo termo 38.
  { const usados = new Set(); let n = 0;
    for (const m of oc.filter(o => o.origem === 'marco').sort((a, b) => a.data.localeCompare(b.data))) {
      const mesmo = t => (_rpNc(t.projeto) && _rpNc(t.projeto) === _rpNc(m.projeto)) || (_rpNc(t.projeto) && _rpNc(t.projeto) === _rpNc(m.cliente)) || (_rpNc(t.cliente) && _rpNc(t.cliente) === _rpNc(m.projeto));
      const t = oc.filter(o => o.origem === 'termo' && !usados.has(o.id) && !(marcosNao[String(m.ref_id)] || []).includes(String(o.ref_id)) && mesmo(o) && Math.abs(o.valor - m.valor) <= Math.max(1, m.valor * 0.01))
        .sort((a, b) => Math.abs(Date.parse(a.data) - Date.parse(m.data)) - Math.abs(Date.parse(b.data) - Date.parse(m.data)))[0];
      if (!t) continue; usados.add(t.id); n++;
      m.status = 'coberta'; m.coberta_por = { termo_id: t.ref_id, termo: t.termo || t.descricao, casou_por: 'marco_no_termo', substituida_por: 'Termo ' + (t.termo || ''), regra: 'mesmo projeto e valor', valor: t.valor, data: t.data };
      t.substitui = 'marco ' + String(m.descricao || '').substring(0, 60);
    }
    if (n) avisos.push(n + ' marco(s) do Kanban de Marcos não somado(s): já têm termo no Kanban de Faturamento (mesmo projeto e valor) — vale a data do termo.');
  }
  // 2) sustentações
  let sustentacoes = [];
  try {
    sustentacoes = await _rpSustentacoesBase(sql); const cfg = susCfg || {};
    // v3.233: projeto de sustentação com marco cadastrado no mês → o marco É a cobrança daquele mês (antes somava
    // marco + mensalidade e a receita prevista do mês saía em dobro)
    const mesComMarco = new Set(oc.filter(o => o.origem === 'marco' && o.projeto_id).map(o => o.projeto_id + '|' + o.data.substring(0, 7)));
    let susPuladas = 0;
    for (const s of sustentacoes) {
      const c = cfg[s.id] || {}; s.ajuste = c; const ativo = c.ativo !== false; const valor = Number(c.valor_mensal) > 0 ? Number(c.valor_mensal) : s.sugerido;
      const ini = /^\d{4}-\d{2}$/.test(c.inicio || '') ? c.inicio : s.inicio, fim = /^\d{4}-\d{2}$/.test(c.fim || '') ? c.fim : s.fim, dia = parseInt(c.dia) || diaPad;
      // v3.638: sustentação com valor mas sem vigência cadastrada é tratada como vigente (início = hoje, fim = fim do horizonte) — antes sumia da agenda e o ARR saía zerado
      let ini2 = ini, fim2 = fim, assumido = false; if (ativo && valor > 0) { if (!ini2) { ini2 = mesHoje; assumido = true; } if (!fim2) { fim2 = ultimo; assumido = true; } }
      s.efetivo = { ativo, valor_mensal: valor, inicio: ini2, fim: fim2, dia, assumido };
      if (ativo && !(valor > 0)) avisos.push('Sustentação "' + s.projeto + '" NÃO projetada: falta valor mensal — ajuste na aba Sustentações.'); // v3.411
      if (assumido) avisos.push('Sustentação "' + s.projeto + '": sem datas de contrato — tratada como vigente (confirme início/fim na aba Sustentações).');
      if (!ativo || !(valor > 0)) continue;
      for (let mes = ini2 < mesSombra ? mesSombra : ini2; mes <= fim2 && mes <= ultimo; mes = _mesMais(mes, 1)) // v3.411: 2 meses "sombra" antes de hoje
        if (mesComMarco.has(s.id + '|' + mes)) { if (mes >= mesHoje) susPuladas++; } else oc.push({ ...(mes < mesHoje ? { _sombra: true } : {}), id: `sus_${s.id}_${mes}`, origem: 'sustentacao', ref_id: s.id, projeto: s.projeto, cliente: s.cliente, descricao: 'Sustentação ' + _MESES_PT[+mes.substring(5, 7) - 1] + '/' + mes.substring(0, 4), valor: round(valor), data: _rpDia(mes, dia), base_data: Number(c.valor_mensal) > 0 ? 'valor ajustado' : 'valor sugerido (projeto ÷ meses do contrato)' });
    }
    if (susPuladas) avisos.push(susPuladas + ' mensalidade(s) de sustentação não projetada(s): o projeto já tem marco de faturamento no mesmo mês (o marco é a cobrança).');
  } catch (e) { avisos.push('Sustentações: ' + e.message); }
  // v3.425: TERMO DE SUSTENTAÇÃO substitui a mensalidade — termo no Kanban de Faturamento do mesmo projeto de sustentação
  // (assunto do projeto no termo, ou termo de sustentação do mesmo cliente) é a cobrança daquele mês: a mensalidade mais
  // próxima da data do termo (até 45 dias) sai da agenda. Antes as duas ficavam e a receita saía em dobro.
  for (const t of oc.filter(o => o.origem === 'termo')) {
    // mesmo projeto (nome igual) sempre; senão só termo de sustentação: primeiro pelo assunto, depois pelo cliente
    let alvo = sustentacoes.filter(x => _rpNc(x.projeto) && _rpNc(x.projeto) === _rpNc(t.projeto));
    if (!alvo.length && t._sus) { alvo = sustentacoes.filter(x => _rpCasaAssunto(x.projeto, t._txt + ' ' + t.cliente)); if (!alvo.length) alvo = sustentacoes.filter(x => _rpMesmoCliente(x.cliente, t.cliente)); }
    if (!alvo.length) continue; const ids = new Set(alvo.map(x => x.id));
    // v3.450: a mensalidade do MÊS DE COMPETÊNCIA do termo; sem ela, a mais próxima do mês de competência (até 45 dias)
    const td = t.competencia ? Date.parse(t.competencia + '-15') : Date.parse(t.data);
    const cand = oc.filter(o => o.origem === 'sustentacao' && !o.coberta_por && ids.has(o.ref_id) && (t.competencia ? o.data.substring(0, 7) === t.competencia || (!o._sombra && Math.abs(Date.parse(o.data) - td) <= 45 * 86400000) : !o._sombra && Math.abs(Date.parse(o.data) - td) <= 45 * 86400000))
      .sort((a, b) => ((t.competencia && b.data.substring(0, 7) === t.competencia) - (t.competencia && a.data.substring(0, 7) === t.competencia)) || Math.abs(Date.parse(a.data) - td) - Math.abs(Date.parse(b.data) - td));
    if (!cand.length) continue; const o = cand[0];
    o.status = 'coberta'; o.coberta_por = { termo: t.termo || t.descricao, casou_por: 'termo_sustentacao', valor: t.valor, data: t.data, competencia: t.competencia, substituida_por: 'Termo ' + (t.termo || '') + (t.competencia ? ' (competência ' + t.competencia.split('-').reverse().join('/') + ')' : '') }; t.substitui = o.descricao + ' · ' + o.projeto;
  }
  // 3) avulsas / recorrentes manuais
  const manuais = Array.isArray(man) ? man : [];
  for (const r of manuais) {
    if (r.ativo === false || !(Number(r.valor) > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(r.inicio || '')) continue;
    const passo = { unica: 0, mensal: 1, trimestral: 3, semestral: 6, anual: 12 }[r.recorrencia] ?? 0; const dia = r.inicio.substring(8, 10);
    if (!passo) { oc.push({ id: `man_${r.id}_${r.inicio}`, origem: 'manual', ref_id: r.id, projeto: r.projeto || '', cliente: r.cliente || '', descricao: r.descricao || 'Receita avulsa', valor: round(Number(r.valor)), data: r.inicio, recorrencia: 'unica' }); continue; }
    const fimR = /^\d{4}-\d{2}-\d{2}$/.test(r.fim || '') ? r.fim.substring(0, 7) : ultimo;
    for (let mes = r.inicio.substring(0, 7); mes <= fimR && mes <= ultimo; mes = _mesMais(mes, passo)) { if (mes < mesSombra) continue;
      oc.push({ ...(mes < mesHoje ? { _sombra: true } : {}), id: `man_${r.id}_${mes}`, origem: 'manual', ref_id: r.id, projeto: r.projeto || '', cliente: r.cliente || '', descricao: r.descricao || 'Receita recorrente', valor: round(Number(r.valor)), data: _rpDia(mes, dia), recorrencia: r.recorrencia }); }
  }
  // ajustes por ocorrência
  const aj = ocCfg || {};
  for (const o of oc) { const a = aj[o.id]; if (!a) continue; if (a.descricao) { o.descricao_original = o.descricao; o.descricao = a.descricao; } if (a.cliente) { o.cliente_original = o.cliente; o.cliente = a.cliente; } if (Number(a.valor) > 0) { o.valor_original = o.valor; o.valor = round(Number(a.valor)); } if (/^\d{4}-\d{2}-\d{2}$/.test(a.data || '')) { o.data_original = o.data; o.data = a.data; } if (a.status) o.status_manual = a.status; if (a.nota) o.nota = a.nota; }
  // QuickBooks vence
  const desde = _diasMais(mesHoje + '-01', -75), faturas = await _rpFaturasQB(desde);
  if (!faturas) avisos.push('QuickBooks indisponível: a agenda não pôde ser conferida com as faturas reais (nada foi descartado).');
  // v3.435: TERMO LIGADO À FATURA ERRADA — nº de termo repetido (ex.: dois "Termo 11": Transmissão e Sustentação Xplann) fazia um
  // termo apontar para a fatura do outro; o termo saía da agenda como "já faturado" e só aparecia a fatura do outro. Se o valor da
  // fatura ligada não bate com o do termo (±5%), a ligação é ignorada aqui e o termo volta como previsto (o QuickBooks ainda casa
  // com a fatura certa, se houver).
  const ligErrada = new Set();
  if (faturas) try {
    const L = await sql`SELECT t.*, e.id AS emp_id, e.empresa, e.valor_parcela, e.nf_valor, e.nf_numero, e.qb_invoice_id, e.qb_invoice_doc
      FROM termos_faturamento t JOIN termos_empresas e ON e.termo_id = t.id
      WHERE e.qb_invoice_id IS NOT NULL AND COALESCE(t.status, '') NOT IN ('pago', 'cancelado', 'concluido') AND COALESCE(e.pagamento_status, 'pendente') <> 'pago'`;
    for (const r of L) {
      const f = faturas.find(x => String(x.id) === String(r.qb_invoice_id)); if (!f) continue;
      const v = num(r.nf_valor) > 0 ? num(r.nf_valor) : num(r.valor_parcela); if (!(v > 0) || Math.abs(f.valor - v) <= Math.max(5, v * 0.05)) continue;
      ligErrada.add(String(r.emp_id)); const base = _dStr(r.data_termo) || _dStr(r.criado_em), prev = _dStr(r.cpfl_previsao_pagamento);
      oc.push({ id: 'trm_' + r.emp_id, origem: 'termo', termo: r.numero_termo ? String(r.numero_termo) : null, ref_id: String(r.id), projeto: r.projeto || '', cliente: r.empresa || r.contratante || r.projeto || '',
        descricao: 'Termo ' + (r.numero_termo || '') + (r.marco_projeto ? ' · ' + r.marco_projeto : r.parcela ? ' · ' + r.parcela : '') + (r.nf_numero ? ' · NF ' + r.nf_numero : ''), valor: round(v),
        data: prev || (base ? _diasMais(base, 35) : _diasMais(hoje, 35)), competencia: _rpCompet(r), base_data: (prev ? 'previsão de pagamento confirmada' : 'termo + 35 dias') + ' · ligação com a fatura ' + (r.qb_invoice_doc || f.doc) + ' ignorada (valor não bate)', status_termo: r.status,
        _txt: [r.projeto, r.fase, r.parcela, r.marco_projeto, r.periodo_medicao].filter(Boolean).join(' '), _sus: num(r.valor_mensal_sustentacao) > 0 || /sustenta/i.test([r.projeto, r.fase, r.parcela, r.marco_projeto].join(' ')) });
      avisos.push('Termo ' + (r.numero_termo || '?') + ' (' + (r.projeto || r.empresa || '') + ', ' + ('R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + ') está ligado à fatura ' + (r.qb_invoice_doc || f.doc) + ' do QuickBooks (' + ('R$ ' + Number(f.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + ', ' + (f.cliente || '') + ') — valor não bate; provavelmente nº de termo repetido. Corrija a ligação no Kanban de Faturamento; enquanto isso o termo conta como previsto.');
    }
  } catch (e) { avisos.push('Conferência termo × fatura: ' + e.message); }
  // v3.434: não zera o que os passos anteriores já cobriram (termo de sustentação, marco que virou termo) — antes a linha
  // abaixo apagava o status e a previsão voltava a contar mesmo com coberta_por preenchido
  let termoDe = {}; const termoSusTxt = {}, termoTxtTodos = {}, termoIdDe = {}, termoProjDe = {}, termoEmpDe = {}; try { (await sql`SELECT e.id AS emp_id, e.empresa, t.id AS termo_id, t.numero_termo, t.valor_mensal_sustentacao, t.projeto, t.fase, t.parcela, t.marco_projeto, e.qb_invoice_id, e.nf_numero FROM termos_faturamento t JOIN termos_empresas e ON e.termo_id = t.id WHERE e.qb_invoice_id IS NOT NULL OR e.nf_numero IS NOT NULL`)
    .forEach(r => { if (!r.numero_termo || ligErrada.has(String(r.emp_id))) return; const n = String(r.numero_termo); if (r.qb_invoice_id) { termoDe['id:' + r.qb_invoice_id] = n; termoIdDe['id:' + r.qb_invoice_id] = String(r.termo_id); termoProjDe['id:' + r.qb_invoice_id] = r.projeto || ''; } if (r.nf_numero && !r.qb_invoice_id) { termoDe['doc:' + r.nf_numero] = n; termoIdDe['doc:' + r.nf_numero] = String(r.termo_id); termoProjDe['doc:' + r.nf_numero] = r.projeto || ''; termoEmpDe['doc:' + r.nf_numero] = r.empresa || ''; } // v3.677
      const txt = [r.projeto, r.fase, r.parcela, r.marco_projeto].filter(Boolean).join(' '); termoTxtTodos[n] = 'Termo ' + n + ' ' + txt; if (num(r.valor_mensal_sustentacao) > 0 || /sustenta/i.test(txt) || sustentacoes.some(x => _rpNc(x.projeto) && _rpNc(x.projeto) === _rpNc(r.projeto))) termoSusTxt[n] = txt || 'sustentação'; }); } catch (_) {}
  // v3.437: fatura LIGADA A UM TERMO só cobre previsão do mesmo termo/projeto — antes, pelo cliente (CPFL tem vários projetos),
  // a fatura 204 da Transmissão "cobria" o marco MC4 Cativo x Livre, que sumia da agenda.
  // v3.677: chave da ligação fatura → termo: pelo id; pelo nº da NF só se a empresa da nota é o cliente da fatura
  const kT = f => termoDe['id:' + f.id] != null ? 'id:' + f.id : (termoDe['doc:' + f.doc] != null && (!termoEmpDe['doc:' + f.doc] || _rpMesmoCliente(termoEmpDe['doc:' + f.doc], f.cliente)) ? 'doc:' + f.doc : '-');
  const podeCobrir = (o, f) => { const tp = termoProjDe[kT(f)]; if (tp == null) return true; const tid = termoIdDe[kT(f)];
    if (o.origem === 'termo' && String(o.ref_id) === String(tid)) return true; const a = _rpNc(o.projeto), b = _rpNc(tp); if (!a || !b) return false;
    return a.includes(b) || b.includes(a) || _rpCasaAssunto(o.projeto, tp) || _rpCasaAssunto(tp, o.projeto); };
  for (const o of oc) o.status = o.status_manual === 'recebida' ? 'recebida' : o.status_manual === 'cancelada' ? 'cancelada' : o.coberta_por ? 'coberta' : null;
  // v3.221: previsão ligada à mão a uma fatura ("já faturada → fatura nº") — o QuickBooks manda, a previsão sai
  for (const o of oc) { const a = aj[o.id]; if (!a?.fatura) continue;
    const f = (faturas || []).find(x => String(x.doc) === String(a.fatura) || String(x.id) === String(a.fatura));
    o.coberta_por = f ? { fatura: f.doc, id: f.id, valor: f.valor, data: f.data, em_aberto: f.saldo > 0, manual: true } : { fatura: a.fatura, manual: true, nao_localizada: !!faturas };
    o.status = 'coberta'; if (f) f._usada = true; }
  if (faturas) {
    const janela = (o, f, dias) => Math.abs((Date.parse(o.data) - Date.parse(f.data || f.emissao)) / 864e5) <= dias || Math.abs((Date.parse(o.data) - Date.parse(f.emissao || f.data)) / 864e5) <= dias;
    const valorOk = (o, f) => f.valor >= o.valor * 0.5 && f.valor <= o.valor * 2;
    // v3.450: mensalidade (sustentação/recorrente) só é coberta por nota EMITIDA no mesmo mês (competência) — antes a nota de
    // novembro (vencendo em dezembro) cobria a mensalidade de dezembro, que sumia da agenda
    const compOk = (o, f) => !(o.origem === 'sustentacao' || (o.origem === 'manual' && o.recorrencia && o.recorrencia !== 'unica')) || String(f.emissao || f.data || '').substring(0, 7) === o.data.substring(0, 7);
    const cobrir = (o, f, como) => { o.coberta_por = { fatura: f.doc, id: f.id, valor: f.valor, data: f.data, em_aberto: f.saldo > 0, casou_por: como }; o.status = 'coberta'; f._usada = true; };
    const ord = faturas.filter(f => !f._usada).sort((a, b) => String(a.data).localeCompare(String(b.data)));
    for (const f of ord) {
      const cand = oc.filter(o => !o.status && !o.coberta_por && _rpMesmoCliente(o.cliente, f.cliente) && janela(o, f, 31) && valorOk(o, f) && podeCobrir(o, f) && compOk(o, f));
      if (!cand.length) continue; cand.sort(_rpMaisPerto(f)); cobrir(cand[0], f, 'cliente');
    }
    // v3.221: pelo ASSUNTO — palavra distintiva da previsão (ex.: "anaplan") no texto da fatura, valor compatível, até 60 dias.
    // Cobre a previsão cadastrada com o nome do serviço no lugar do cliente (a fatura sai no nome do cliente real).
    for (const f of ord.filter(x => !x._usada)) {
      const txt = new Set(_rpTokens(f.texto));
      const cand = oc.filter(o => !o.status && !o.coberta_por && janela(o, f, 60) && valorOk(o, f) && podeCobrir(o, f) && compOk(o, f) && _rpTokens([o.cliente, o.projeto, o.descricao].join(' ')).some(t => txt.has(t)));
      if (!cand.length) continue; cand.sort(_rpMaisPerto(f)); cobrir(cand[0], f, 'assunto');
    }
  }
  // v3.423: SUSTENTAÇÃO — o QuickBooks vence também quando o mês foi faturado em VÁRIAS notas (ou numa só de valor bem
  // diferente): toda fatura ainda livre do mesmo cliente (ou do mesmo assunto) emitida no mês da mensalidade (exceto nota de termo/marco)
  // cobre a mensalidade daquele mês, qualquer valor. A previsão da agenda sai; valem as faturas.
  // v3.427: REGRAS DE SUBSTITUIÇÃO — "o termo/fatura que fala de X elimina a recorrência Y do mesmo mês". Vale para sustentação
  // e para avulsa recorrente. Regras do fundador (kv fin:rp_regras, editáveis na agenda) + regra automática pelo assunto
  // (fatura/termo com "xplann" elimina a recorrência "Sustentação Xplann"). Casa pela data mais próxima (venc./emissão, ±25 dias),
  // uma recorrência por documento; a fatura continua valendo (é ela a receita), a recorrência sai.
  // v3.533: as regras FIXAS dos recorrentes (Xplann, Anaplan, Big Data) valem sempre, mesmo com regras próprias salvas — fatura criada elimina a recorrência do mês (sem duplicar no fluxo)
  const regrasSubst = [...(Array.isArray(regrasCfg) ? regrasCfg : _RP_REGRAS_PADRAO), ..._RP_REGRAS_FIXAS];
  {
    const nrm = x => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    const cmp = x => nrm(x).replace(/ /g, '');
    const contem = (txt, frag) => { const f = nrm(frag); return f.length >= 3 && (nrm(txt).includes(f) || cmp(txt).includes(f.replace(/ /g, ''))); };
    const docs = [];
    (faturas || []).forEach(f => { const n = termoDe[kT(f)]; docs.push({ tipo: 'fatura', ref: f, rotulo: 'fatura ' + f.doc + (n ? ' (Termo ' + n + ')' : ''), txt: [f.texto, n ? termoTxtTodos[n] : ''].join(' '), datas: [f.data, f.emissao].filter(Boolean), comp: String(f.emissao || f.data || '').substring(0, 7) || null }); }); // v3.450: mês de emissão
    oc.filter(o => o.origem === 'termo' && !o.coberta_por).forEach(t => docs.push({ tipo: 'termo', ref: t, rotulo: 'Termo ' + (t.termo || '') + (t.competencia ? ' (competência ' + t.competencia.split('-').reverse().join('/') + ')' : ''), txt: [t.descricao, t._txt, t.cliente].join(' '), datas: t.competencia ? [t.competencia + '-15'] : [t.data], comp: t.competencia })); // v3.450
    const recs = oc.filter(o => (o.origem === 'sustentacao' || (o.origem === 'manual' && o.recorrencia && o.recorrencia !== 'unica')) && !o.coberta_por && !o.status);
    const textoRec = o => [o.cliente, o.projeto, o.descricao].join(' ');
    const casaDoc = (o, d) => { const tr = textoRec(o);
      for (const r of regrasSubst) if (r && r.recorrente && r.documento && contem(tr, r.recorrente) && contem(d.txt, r.documento) && (!r.tambem || contem(d.txt, r.tambem))) return 'regra: "' + r.documento + '" → "' + r.recorrente + '"';
      const chave = _rpAssunto([o.projeto, o.cliente].join(' ')); if (chave.length >= 5 && cmp(d.txt).includes(chave)) return 'assunto "' + chave + '"';
      return null; };
    const dist = (o, d) => Math.min(...d.datas.map(x => Math.abs(Date.parse(o.data) - Date.parse(x))));
    for (const o of recs.sort((a, b) => a.data.localeCompare(b.data))) {
      let best = null;
      for (const d of docs) { if (d._subst) continue; if (d.comp && d.comp !== o.data.substring(0, 7)) continue; const por = casaDoc(o, d); if (!por) continue; const dd = dist(o, d); if (!d.comp && dd > 25 * 86400000) continue; if (!best || dd < best.dd) best = { d, dd, por }; }
      if (!best) continue; best.d._subst = true; o.status = 'coberta';
      o.coberta_por = best.d.tipo === 'fatura' ? { fatura: best.d.ref.doc, id: best.d.ref.id, valor: best.d.ref.valor, data: best.d.ref.data, em_aberto: best.d.ref.saldo > 0, casou_por: 'regra', regra: best.por, substituida_por: best.d.rotulo }
        : { termo: best.d.ref.termo || best.d.ref.descricao, casou_por: 'regra', regra: best.por, substituida_por: best.d.rotulo };
      if (best.d.tipo === 'termo') best.d.ref.substitui = o.descricao + ' · ' + (o.cliente || o.projeto);
      else (best.d.ref._substitui = best.d.ref._substitui || []).push(o.descricao + ' · ' + (o.cliente || o.projeto));
    }
  }
  if (faturas) {
    // nota de TERMO/MARCO (ligada a termo do Kanban de Faturamento ou com "termo"/"marco" no texto) não é mensalidade de sustentação
    // v3.425: nota de termo DE SUSTENTAÇÃO (termo 35 · sustentação Big Data) cobre a mensalidade — só termo de projeto/marco fica de fora
    const nTermo = f => termoDe[kT(f)];
    const deTermo = f => { const n = nTermo(f); if (n) return !termoSusTxt[n]; return /\bmarco\b/i.test(f.texto || '') || (/\btermo\b/i.test(f.texto || '') && !/sustenta/i.test(f.texto || '')); };
    const txtF = f => (f.texto || '') + ' ' + (termoSusTxt[nTermo(f)] || '');
    const livres = faturas.filter(f => !f._usada && !deTermo(f));
    const casa = (o, f) => _rpMesmoCliente(o.cliente, f.cliente) || _rpCasaAssunto(o.projeto, txtF(f)) || _rpTokens(f.texto).some(t => _rpTokens([o.cliente, o.projeto].join(' ')).includes(t));
    // mensalidade já coberta por uma nota: as outras notas do mesmo cliente emitidas no mesmo mês também são dela (mês faturado em partes)
    for (const o of oc.filter(x => x.origem === 'sustentacao' && x.coberta_por?.id && !x.coberta_por.manual)) {
      const mes = o.data.substring(0, 7), extra = livres.filter(f => !f._usada && String(f.emissao || f.data || '').substring(0, 7) === mes && casa(o, f));
      if (!extra.length) continue; extra.forEach(f => { f._usada = true; });
      o.coberta_por.ids = [o.coberta_por.id, ...extra.map(f => f.id)]; o.coberta_por.fatura = [o.coberta_por.fatura, ...extra.map(f => f.doc)].join(' + ');
      o.coberta_por.valor = round(o.coberta_por.valor + extra.reduce((t, f) => t + f.valor, 0)); o.coberta_por.casou_por = 'varias_notas';
    }
    for (const o of oc.filter(x => x.origem === 'sustentacao' && !x.status && !x.coberta_por).sort((a, b) => a.data.localeCompare(b.data))) {
      const mes = o.data.substring(0, 7), tk = _rpTokens([o.cliente, o.projeto].join(' '));
      const fs = livres.filter(f => !f._usada && String(f.emissao || f.data || '').substring(0, 7) === mes // mês de emissão (competência) da nota
        && (_rpMesmoCliente(o.cliente, f.cliente) || _rpCasaAssunto(o.projeto, txtF(f)) || (tk.length && _rpTokens(f.texto).some(t => tk.includes(t)))));
      if (!fs.length) continue; fs.forEach(f => { f._usada = true; });
      const tot = round(fs.reduce((t, f) => t + f.valor, 0));
      o.coberta_por = { fatura: fs.map(f => f.doc).join(' + '), id: fs[0].id, ids: fs.map(f => f.id), valor: tot, data: fs[0].data, em_aberto: fs.some(f => f.saldo > 0), casou_por: fs.length > 1 ? 'varias_notas' : 'mes' }; o.status = 'coberta';
    }
  }
  // v3.423: RECORRÊNCIA NO QUICKBOOKS — sustentação com modelo recorrente de fatura ativo no QuickBooks (mesmo cliente ou assunto):
  // a partir da próxima data do modelo, vale o modelo do QuickBooks (valor e data dele) e a mensalidade da agenda sai.
  let recQB = [], qbRecModelos = []; try { if (qbConfigurado()) { const rq = await qbRecorrentesProjecao({ ate: fimHor, receitas: true }); qbRecModelos = rq.modelos_receita || []; recQB = (rq.itens || []).filter(l => l.tipo === 'entrada'); } }
  catch (e) { avisos.push('Recorrentes do QuickBooks: ' + e.message); }
  if (recQB.length) {
    const modelos = {}; recQB.forEach(l => { const k = l.id.replace(/_\d{4}-\d{2}-\d{2}$/, ''); (modelos[k] = modelos[k] || []).push(l); });
    const semSus = [];
    for (const [k, L] of Object.entries(modelos)) {
      const m0 = L[0], tk = _rpTokens(m0.descricao);
      const s = sustentacoes.find(x => _rpMesmoCliente(x.cliente, m0.cliente) || _rpMesmoCliente(x.projeto, m0.cliente) || _rpTokens([x.cliente, x.projeto].join(' ')).some(t => tk.includes(t)));
      if (!s) { // v3.426: modelo ligado pelo fundador sem sustentação correspondente → entra sozinho
        for (const l of L) oc.push({ id: 'qbr_' + l.id, origem: 'qb_recorrente', ref_id: null, projeto: '', cliente: l.cliente, descricao: 'Recorrente QuickBooks · ' + _MESES_PT[+l.data.substring(5, 7) - 1] + '/' + l.data.substring(0, 4), valor: round(l.valor), data: l.data, base_data: 'modelo recorrente do QuickBooks ligado na agenda' });
        continue; }
      const desdeMes = L.map(l => l.data.substring(0, 7)).sort()[0];
      for (const o of oc) if (o.origem === 'sustentacao' && o.ref_id === s.id && !o.status && !o.coberta_por && o.data.substring(0, 7) >= desdeMes) { o.status = 'coberta'; o.coberta_por = { recorrente: m0.descricao.replace(/^.*\(recorrente: /, '').replace(/\)$/, ''), casou_por: 'recorrente_qb' }; }
      const mesesCobertos = new Set(oc.filter(o => o.origem === 'sustentacao' && o.ref_id === s.id && o.coberta_por?.fatura).map(o => o.data.substring(0, 7)));
      for (const l of L) { if (mesesCobertos.has(l.data.substring(0, 7))) continue; // mês já faturado: a fatura real é que vale
        oc.push({ id: 'qbr_' + l.id, origem: 'qb_recorrente', ref_id: s.id, projeto: s.projeto, cliente: l.cliente || s.cliente, descricao: 'Recorrente QuickBooks · ' + _MESES_PT[+l.data.substring(5, 7) - 1] + '/' + l.data.substring(0, 4), valor: round(l.valor), data: l.data, base_data: 'modelo recorrente do QuickBooks (substitui a sustentação da agenda)' }); }
    }
    if (semSus.length) avisos.push('Modelo(s) recorrente(s) de receita no QuickBooks sem sustentação correspondente (não somados, para não duplicar com termos): ' + [...new Set(semSus)].slice(0, 5).join(', ') + '.');
  }
  // v3.423: faturas reais do QuickBooks de M-1 em diante — para a agenda mostrar passado (M-1, M0) e futuro numa linha só
  const mesM1 = _mesMais(mesHoje, -1); let faturasQB = [];
  if (faturas) {
    const cobre = {}; oc.forEach(o => { const ids = o.coberta_por?.ids || (o.coberta_por?.id ? [o.coberta_por.id] : []); ids.forEach(id => { (cobre[id] = cobre[id] || []).push({ origem: o.origem, descricao: o.descricao, termo: o.termo || null }); }); });
    // v3.429/v3.433: RATEIO do termo DA PRÓPRIA FATURA (achado pelo id da fatura/NF no termo — o nº do termo se repete entre
    // projetos e misturava notas de outro termo 3). Notas carregadas no termo (PDF/XML, com valor) ou, sem elas, as empresas do rateio.
    const rateioPorTermoId = {}; { const tids = [...new Set(Object.values(termoIdDe))];
      if (tids.length) try {
        const [emp, notas] = await Promise.all([sql`SELECT id, termo_id, ordem, empresa, nf_numero, nf_valor, valor_parcela, nf_data, qb_invoice_id, qb_invoice_doc, pagamento_status, pagamento_data FROM termos_empresas WHERE termo_id = ANY(${tids}) ORDER BY ordem`,
          sql`SELECT termo_id, empresa_id, anexo_nome, nf_numero, nf_valor FROM termos_notas_encontradas WHERE termo_id = ANY(${tids}) AND nf_valor IS NOT NULL ORDER BY nf_numero`.catch(() => [])]);
        const empPorId = Object.fromEntries(emp.map(e => [String(e.id), e]));
        for (const tid of tids) { const E = emp.filter(e => String(e.termo_id) === tid), N = notas.filter(x => String(x.termo_id) === tid);
          const vistos = new Set(), NN = N.filter(x => { const k = String(x.nf_numero || x.anexo_nome); if (vistos.has(k)) return false; vistos.add(k); return true; });
          rateioPorTermoId[tid] = NN.length ? NN.map(x => { const e = empPorId[String(x.empresa_id)] || (E.length === 1 ? E[0] : {}); return { emp_id: e.id ?? null, valor_emp: round(num(e.nf_valor) > 0 ? num(e.nf_valor) : num(e.valor_parcela)), empresa: e.empresa || '—', nf: x.nf_numero || null, valor: round(num(x.nf_valor)), nf_data: e.nf_data || null, qb_invoice_id: e.qb_invoice_id || null, qb_doc: e.qb_invoice_doc || null, pagamento: e.pagamento_status || null, pagamento_data: e.pagamento_data || null, anexo: x.anexo_nome || null, de_nota: true }; })
            : E.map(e => ({ emp_id: e.id, valor_emp: round(num(e.nf_valor) > 0 ? num(e.nf_valor) : num(e.valor_parcela)), empresa: e.empresa, nf: e.nf_numero, valor: round(num(e.nf_valor) > 0 ? num(e.nf_valor) : num(e.valor_parcela)), nf_data: e.nf_data || null, qb_invoice_id: e.qb_invoice_id || null, qb_doc: e.qb_invoice_doc || null, pagamento: e.pagamento_status || null, pagamento_data: e.pagamento_data || null }));
        } } catch (_) {} }
    faturasQB = faturas.filter(f => String(f.emissao || f.data || '') >= mesM1 + '-01' || f.saldo > 0).map(f => {
      const tx = String(f.texto || '').match(/termo\s*(?:n[º°o.]*\s*)?([0-9][0-9./-]*)/i);
      const termo = termoDe[kT(f)] || (cobre[f.id] || []).map(c => c.termo).find(Boolean) || (tx ? tx[1].replace(/[./-]$/, '') : null);
      const tid = termoIdDe[kT(f)], R0 = tid ? rateioPorTermoId[tid] : null, rateio = R0 && R0.length ? R0.map(r => ({ ...r, esta: _rpNotaDaFatura(r, f) })) : null, st = _rpSituacaoFatura(f, rateio, hoje);
      return { id: f.id, doc: f.doc, cliente: f.cliente, emissao: f.emissao, vencimento: f.data, venc_qb: f.venc_qb, prev_receb: st.baixa_pendente ? null : f.prev_receb, valor: f.valor, saldo: st.baixa_pendente ? 0 : f.saldo, ...st, termo, cobre: cobre[f.id] || [], substitui: f._substitui || [], retencao: f.retencao || null, termo_id: tid || null, termo_projeto: termoProjDe[kT(f)] || null, rateio };
    }).sort((a, b) => String(a.vencimento || a.emissao).localeCompare(String(b.vencimento || b.emissao)));
  }
  { const cobSombra = oc.filter(o => o._sombra && o.coberta_por).length; for (let i = oc.length - 1; i >= 0; i--) if (oc[i]._sombra) oc.splice(i, 1); // v3.411
    if (cobSombra) avisos.push(cobSombra + ' fatura(s) dos 2 últimos meses reconhecida(s) como mensalidade do próprio mês (não cobrem mais a do mês seguinte).'); }
  for (const o of oc) if (!o.status) { if (o.data < hoje) { o.status = 'atrasada'; o.data_prevista = o.data; o.data = hoje; } else o.status = 'prevista'; }
  const ativas = oc.filter(o => (o.status === 'prevista' || o.status === 'atrasada') && o.data <= fimHor);
  const porMes = {}; for (const o of ativas) { const k = o.data.substring(0, 7); const p = (porMes[k] = porMes[k] || { mes: k, total: 0, marco: 0, termo: 0, sustentacao: 0, manual: 0, qb_recorrente: 0 }); p.total = round(p.total + o.valor); p[o.origem] = round(p[o.origem] + o.valor); }
  const v = { hoje, ate: fimHor, ocorrencias: oc.sort((a, b) => a.data.localeCompare(b.data)), ativas, por_mes: Object.values(porMes).sort((a, b) => a.mes.localeCompare(b.mes)),
    total_ativo: round(ativas.reduce((s, o) => s + o.valor, 0)), sustentacoes, manuais, faturas_qb: faturasQB, mes_m1: mesM1, qb_rec_modelos: qbRecModelos, regras_subst: regrasSubst, dia_padrao: diaPad, qb_conferido: !!faturas, avisos, marcos_no_termo: marcosNoTermo, marcos_fora: marcosFora };
  _rpCache = { em: Date.now(), chave, v }; return v;
}
// itens no formato dos recebíveis do fluxo (para o Fluxo Detalhado, extratos, painel e KPIs)
function _rpComoRecebiveis(rp, data_inicio, data_fim) {
  const cat = { marco: 'Receita prevista (marco)', termo: 'Receita prevista (termo)', sustentacao: 'Receita prevista (sustentação)', manual: 'Receita prevista (agenda)', qb_recorrente: 'Recorrente QB (receita)' };
  return (rp?.ativas || []).map(o => ({ id: 'rp_' + o.id, data: o.data, descricao: (o.cliente ? o.cliente + ' · ' : '') + o.descricao + ' (previsão)', categoria: cat[o.origem] || 'Receita prevista',
    valor: o.valor, valor_total: o.valor, tipo: 'entrada', origem: 'agenda_receitas', origem_detalhe: o.origem, previsao: true, vencida: false, atrasada: o.status === 'atrasada', emissao: o.data,
    cliente: o.cliente, no_periodo: (!data_inicio || o.data >= data_inicio) && (!data_fim || o.data <= data_fim) }));
}
// v3.427: regras de substituição padrão (ditas pelo fundador em 10/11/2026) — editáveis na Agenda de Receitas
const _RP_REGRAS_PADRAO = [{ documento: 'sustentação e evolutivas', recorrente: 'bigdata' }, { documento: 'xplann', recorrente: 'xplann' }];
// fixas (pedido do fundador em 17/11/2026): fatura/termo de Xplann, Anaplan ou sustentação Big Data tira a recorrência do mesmo mês. Big Data exige "sustenta" no documento, para nota de projeto/marco não eliminar a mensalidade.
const _RP_REGRAS_FIXAS = [{ documento: 'xplann', recorrente: 'xplann' }, { documento: 'anaplan', recorrente: 'anaplan' }, { documento: 'big data', recorrente: 'big data', tambem: 'sustenta' }];
async function rpRegrasSalvar({ regras } = {}) {
  if (!Array.isArray(regras)) throw Object.assign(new Error('regras: lista obrigatória'), { status: 400 });
  const L = regras.map(r => ({ documento: String(r?.documento || '').trim().substring(0, 120), recorrente: String(r?.recorrente || '').trim().substring(0, 120) })).filter(r => r.documento.length >= 3 && r.recorrente.length >= 3).slice(0, 50);
  const sql = await getSql(); await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('fin:rp_regras', ${JSON.stringify(L)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
  _rpCache.v = null; return { regras: L };
}
// v3.444: RAIO-X DA AGENDA — para um texto (ex.: "xplann", "HC", "servipla"), mostra TODA origem de receita (termos em qualquer
// etapa, marcos, sustentações, avulsas/recorrentes, recorrentes do QuickBooks) e o destino de cada uma: na agenda (mês, valor),
// coberta/substituída (por quê) ou fora (por quê). Serve para achar o que "sumiu" sem adivinhar.
async function receitasDiagnostico({ busca } = {}) {
  const q = String(busca || '').trim(); if (q.length < 2) throw Object.assign(new Error('informe ao menos 2 letras'), { status: 400 });
  const nq = _rpNc(q), casa = (...xs) => xs.some(x => _rpNc(x).includes(nq));
  const r = await receitasPrevistas({ meses: 13, _forcar: true }); const sql = await getSql();
  const ocs = (r.ocorrencias || []).filter(o => casa(o.cliente, o.projeto, o.descricao, o.termo));
  const destino = o => ({ id: o.id, origem: o.origem, data: o.data, valor: o.valor, descricao: o.descricao, cliente: o.cliente, status: o.status,
    motivo: o.coberta_por ? (o.coberta_por.substituida_por ? 'substituída por ' + o.coberta_por.substituida_por + (o.coberta_por.regra ? ' (' + o.coberta_por.regra + ')' : '') : o.coberta_por.fatura ? 'coberta pela fatura ' + o.coberta_por.fatura + (o.coberta_por.casou_por ? ' (' + o.coberta_por.casou_por + ')' : '') : o.coberta_por.termo ? 'coberta pelo termo ' + o.coberta_por.termo : o.coberta_por.recorrente ? 'recorrente do QuickBooks' : 'coberta') : o.status_manual === 'cancelada' ? 'excluída/cancelada na agenda' : o.status_manual === 'recebida' ? 'marcada como recebida' : null });
  // termos em QUALQUER etapa
  let termos = []; try { termos = (await sql`SELECT t.id, t.numero_termo, t.projeto, t.contratante, t.status, t.pagamento_status, t.data_termo, t.criado_em, t.cpfl_previsao_pagamento, t.valor_total_termo, t.marco_projeto, t.parcela,
      e.id AS emp_id, e.empresa, e.valor_parcela, e.nf_valor, e.nf_numero, e.qb_invoice_id, e.qb_invoice_doc, e.pagamento_status AS emp_pag
      FROM termos_faturamento t LEFT JOIN termos_empresas e ON e.termo_id = t.id ORDER BY t.criado_em DESC LIMIT 2000`)
    .filter(t => casa(t.projeto, t.contratante, t.empresa, t.marco_projeto, t.parcela, 'termo ' + t.numero_termo, t.numero_termo)).slice(0, 60).map(t => {
      const v = num(t.nf_valor) > 0 ? num(t.nf_valor) : num(t.valor_parcela) > 0 ? num(t.valor_parcela) : num(t.valor_total_termo), oc = (r.ocorrencias || []).find(o => o.id === 'trm_' + (t.emp_id || 't' + t.id)), fat = (r.faturas_qb || []).find(f => String(f.id) === String(t.qb_invoice_id));
      const motivo = ['pago', 'cancelado', 'concluido'].includes(String(t.status || '')) ? 'termo na etapa "' + t.status + '" — não entra como previsão'
        : t.pagamento_status === 'pago' || t.emp_pag === 'pago' ? 'termo marcado como pago'
        : !(v > 0) ? 'empresa do rateio sem valor (valor da parcela e da NF zerados)'
        : t.qb_invoice_id ? (fat ? 'faturado: aparece como fatura ' + fat.doc + ' do QuickBooks (' + fat.situacao + ', venc. ' + fat.vencimento + ')' : 'ligado à fatura ' + (t.qb_invoice_doc || t.qb_invoice_id) + ' do QuickBooks (fora da janela da agenda ou já paga)')
        : oc ? (destino(oc).motivo || 'na agenda em ' + oc.data + ' (' + oc.status + ')') : 'não gerou previsão (verificar)';
      return { termo: t.numero_termo, projeto: t.projeto, empresa: t.empresa, etapa: t.status, valor: v, data_prevista: oc?.data || null, na_agenda: !!oc && ['prevista', 'atrasada'].includes(oc.status), motivo }; }); } catch (e) { termos = [{ erro: e.message }]; }
  const sus = (r.sustentacoes || []).filter(x => casa(x.projeto, x.cliente)).map(x => ({ projeto: x.projeto, cliente: x.cliente, ativo: x.ajuste?.ativo !== false, valor_mensal: x.ajuste?.valor_mensal || x.sugerido || null, inicio: x.ajuste?.inicio || x.inicio || null, fim: x.ajuste?.fim || x.fim || null, aviso: x.ajuste?.ativo === false ? 'DESATIVADA na agenda' : !(x.ajuste?.valor_mensal || x.sugerido) ? 'SEM valor mensal (não projeta) — preencha na aba Sustentações' : !(x.ajuste?.inicio || x.inicio) ? 'SEM início/vigência (não projeta)' + (x.sem_contrato ? ' — projeto sem contrato cadastrado' : '') : (x.ajuste?.fim || x.fim) && (x.ajuste?.fim || x.fim) < new Date().toISOString().slice(0, 7) ? 'vigência terminou em ' + (x.ajuste?.fim || x.fim) : null,
    meses: ocs.filter(o => o.origem === 'sustentacao' && String(o.ref_id) === String(x.id)).map(destino),
    // v3.450: meses dos próximos 12 sem mensalidade e o porquê
    sem_mensalidade: (() => { const e = x.efetivo || {}, out = [], h = _hojeBR().substring(0, 7); for (let i = 0, mes = h; i < 13; i++, mes = _mesMais(mes, 1)) {
      if ((r.ocorrencias || []).some(o => o.origem === 'sustentacao' && String(o.ref_id) === String(x.id) && o.data.substring(0, 7) === mes)) continue;
      const mrc = (r.ocorrencias || []).find(o => o.origem === 'marco' && String(o.projeto_id) === String(x.id) && o.data.substring(0, 7) === mes);
      out.push({ mes, motivo: e.ativo === false ? 'sustentação desligada' : !(e.valor_mensal > 0) ? 'sem valor mensal' : !e.inicio || mes < e.inicio ? 'antes do início do contrato (' + (e.inicio || '?') + ')' : !e.fim || mes > e.fim ? 'depois do fim do contrato (' + (e.fim || '?') + ') — ajuste o fim na aba Sustentações' : mrc ? 'o projeto tem o marco "' + mrc.descricao + '" no mês (o marco é a cobrança)' : 'fora da janela da agenda' }); } return out; })() }));
  const man = (r.manuais || []).filter(x => casa(x.cliente, x.projeto, x.descricao)).map(x => ({ id: x.id, cliente: x.cliente, descricao: x.descricao, valor: x.valor, recorrencia: x.recorrencia, inicio: x.inicio, fim: x.fim, ativo: x.ativo !== false,
    meses: ocs.filter(o => o.origem === 'manual' && String(o.ref_id) === String(x.id)).map(destino) }));
  const marcosNa = ocs.filter(o => o.origem === 'marco').map(destino), marcosFora = (r.marcos_fora || []).filter(m => casa(m.projeto, m.cliente, m.descricao));
  const qbrec = (r.qb_rec_modelos || []).filter(m => casa(m.nome, m.cliente, m.descricao)).map(m => ({ ...m, motivo: m.usado ? 'em uso (substitui a sustentação do mesmo cliente/serviço)' : 'IGNORADO — recorrentes do QuickBooks ficam fora por padrão; ligue em "Recorrentes QuickBooks" → Usar' }));
  const faturas = (r.faturas_qb || []).filter(f => casa(f.cliente, f.termo, f.termo_projeto, f.doc)).map(f => ({ doc: f.doc, cliente: f.cliente, vencimento: f.vencimento, valor: f.valor, saldo: f.saldo, situacao: f.situacao, termo: f.termo, cobre: (f.cobre || []).map(c => c.descricao) }));
  return { busca: q, termos, sustentacoes: sus, manuais: man, marcos_na_agenda: marcosNa, marcos_fora: marcosFora, recorrentes_qb: qbrec, faturas_qb: faturas, outras_ocorrencias: ocs.filter(o => o.origem === 'qb_recorrente').map(destino), avisos: (r.avisos || []).filter(a => _rpNc(a).includes(nq)) };
}
async function receitasAgenda({ meses = 13 } = {}) { const r = await receitasPrevistas({ meses, _forcar: true }); return { agenda: r }; }
// v3.633: ARR do próprio sistema (Agenda de Receitas): sustentações ativas + receitas recorrentes cadastradas.
// ARR 2026 = recorrente dos próximos 12 meses a partir do mês corrente; "contratado em 2027" = o que já está cadastrado e segue de jan a dez/2027.
// Não depende do QuickBooks (o motor Produtos de lá só enxerga o que já foi faturado).
async function arrSistema() {
  // v3.638: ARR = receita recorrente da Agenda de Receitas nos próximos 12 meses (sustentações + recorrentes manuais + recorrentes do QuickBooks
  // + termos de sustentação). Mesma fonte da agenda — não mais uma conta paralela que zerava quando faltava data de contrato.
  const rp = await receitasPrevistas({ meses: 14 }), hoje = _hojeBR(), mesHoje = hoje.substring(0, 7);
  const anoProx = String((+hoje.substring(0, 4)) + 1), jan = anoProx + '-01';
  const jan12 = Array.from({ length: 12 }, (_, i) => _mesMais(mesHoje, i)), prox12 = Array.from({ length: 12 }, (_, i) => _mesMais(jan, i));
  const recorrente = o => o.origem === 'sustentacao' || o.origem === 'qb_recorrente' || (o.origem === 'manual' && o.recorrencia && o.recorrencia !== 'unica') || (o.origem === 'termo' && o._sus);
  const base = (rp.ocorrencias || []).filter(o => recorrente(o) && o.status !== 'cancelada');
  const soma = meses => { const set = new Set(meses), por = { sustentacao: 0, recorrente: 0, quickbooks: 0 }, cli = {}, det = {};
    for (const o of base) { const m = String(o.data_prevista || o.data).substring(0, 7); if (!set.has(m)) continue; const v = Number(o.valor) || 0; if (!v) continue;
      const k = o.origem === 'qb_recorrente' ? 'quickbooks' : o.origem === 'manual' ? 'recorrente' : 'sustentacao'; por[k] = round(por[k] + v);
      const c = o.cliente || o.projeto || '—'; cli[c] = round((cli[c] || 0) + v); const dk = c + '|' + (o.projeto || ''); const d = (det[dk] = det[dk] || { origem: k, cliente: c, nome: o.projeto || o.descricao || '', valor: 0 }); d.valor = round(d.valor + v); }
    return { total: round(por.sustentacao + por.recorrente + por.quickbooks), por_origem: por, clientes: Object.entries(cli).map(([cliente, valor]) => ({ cliente, valor })).sort((a, b) => b.valor - a.valor), itens: Object.values(det).sort((a, b) => b.valor - a.valor) }; };
  const a26 = soma(jan12), a27 = soma(prox12);
  const sem = [], assumidas = [];
  for (const x of rp.sustentacoes || []) { const e = x.efetivo || {}; if (e.ativo === false) continue;
    if (!(e.valor_mensal > 0)) sem.push({ nome: x.projeto || x.cliente, falta: 'valor mensal' }); else if (e.assumido) assumidas.push({ nome: x.projeto || x.cliente, valor_mensal: e.valor_mensal }); }
  return { arr_2026: a26.total, mensal_atual: round(a26.total / 12), por_origem_2026: a26.por_origem, clientes_2026: a26.clientes.slice(0, 12), itens_2026: a26.itens.slice(0, 30),
    contratado_proximo_ano: a27.total, ano_proximo: anoProx, clientes_proximo_ano: a27.clientes.slice(0, 12), sem_dados: sem.slice(0, 20), vigencia_assumida: assumidas.slice(0, 20), janela: { de: jan12[0], ate: jan12[11] },
    regra: 'Receita recorrente da Agenda de Receitas nos próximos 12 meses: sustentações (Xplann, Big Data e demais), recorrentes manuais, modelos recorrentes do QuickBooks e termos de sustentação. Projetos parcelados, marcos e avulsas não entram.' };
}
async function receitaManualSalvar({ item } = {}) {
  const x = item || {}; if (!(Number(x.valor) > 0)) throw new Error('Informe o valor'); if (!/^\d{4}-\d{2}-\d{2}$/.test(x.inicio || '')) throw new Error('Informe a data (início)');
  const lista = (await _kvFin(_RP_MAN).catch(() => null)) || []; const id = x.id || ('rm_' + Date.now().toString(36));
  const reg = { id, cliente: String(x.cliente || '').slice(0, 120), projeto: String(x.projeto || '').slice(0, 120), descricao: String(x.descricao || '').slice(0, 200), valor: round(Number(x.valor)),
    recorrencia: ['unica', 'mensal', 'trimestral', 'semestral', 'anual'].includes(x.recorrencia) ? x.recorrencia : 'unica', inicio: x.inicio, fim: /^\d{4}-\d{2}-\d{2}$/.test(x.fim || '') ? x.fim : null, ativo: x.ativo !== false, atualizado_em: new Date().toISOString() };
  const i = lista.findIndex(r => r.id === id); if (i >= 0) lista[i] = reg; else lista.push(reg);
  await _kvFinSet(_RP_MAN, lista); _rpCache.v = null; return { ok: true, item: reg };
}
async function receitaManualExcluir({ id } = {}) { const lista = ((await _kvFin(_RP_MAN).catch(() => null)) || []).filter(r => r.id !== id); await _kvFinSet(_RP_MAN, lista); _rpCache.v = null; return { ok: true }; }
async function receitaSustentacaoAjustar({ id, valor_mensal, dia, inicio, fim, ativo } = {}) {
  if (!id) throw new Error('id obrigatório'); const cfg = (await _kvFin(_RP_SUS).catch(() => null)) || {};
  cfg[String(id)] = { valor_mensal: Number(valor_mensal) > 0 ? round(Number(valor_mensal)) : null, dia: parseInt(dia) >= 1 && parseInt(dia) <= 31 ? parseInt(dia) : null,
    inicio: /^\d{4}-\d{2}$/.test(inicio || '') ? inicio : null, fim: /^\d{4}-\d{2}$/.test(fim || '') ? fim : null, ativo: ativo !== false, atualizado_em: new Date().toISOString() };
  await _kvFinSet(_RP_SUS, cfg); _rpCache.v = null; return { ok: true, ajuste: cfg[String(id)] };
}
async function receitaOcorrenciaAjustar({ id, status, valor, data, nota, limpar } = {}) {
  if (!id) throw new Error('id obrigatório'); const cfg = (await _kvFin(_RP_OC).catch(() => null)) || {};
  if (limpar) delete cfg[id]; else cfg[id] = { fatura: arguments[0].fatura ? String(arguments[0].fatura).replace(/[^\w\-\/]/g, '').substring(0, 30) || null : null, status: ['recebida', 'cancelada'].includes(status) ? status : null, valor: Number(valor) > 0 ? round(Number(valor)) : null, data: /^\d{4}-\d{2}-\d{2}$/.test(data || '') ? data : null, nota: nota ? String(nota).slice(0, 300) : null, descricao: arguments[0].descricao ? String(arguments[0].descricao).slice(0, 200) : null, cliente: arguments[0].cliente ? String(arguments[0].cliente).slice(0, 120) : null, em: new Date().toISOString() };   // v3.443: descrição e cliente editáveis
  await _kvFinSet(_RP_OC, cfg); _rpCache.v = null; return { ok: true };
}

async function projetadoFontes({ meses = 12 } = {}) {
  const N = Math.max(1, Math.min(24, parseInt(meses) || 12));
  const hoje = _hojeBR(), mesHoje = hoje.substring(0, 7);
  const lista = []; { const [a, m] = mesHoje.split('-').map(Number); for (let i = 0; i < N; i++) { const d = new Date(a, m - 1 + i, 1); lista.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); } }
  const ultimo = lista[lista.length - 1];
  const zeros = () => Object.fromEntries(lista.map(m => [m, 0]));
  const out = { meses: lista, recorrente: zeros(), propostas_pond: zeros(), detalhe: { recorrente: [], propostas: [] }, simulados_qtd: 0, avisos: [] };
  const _nc = s => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');   // NFD + só a-z0-9 = sem acentos
  const _mesesEntre = (a, b) => { const [a1, m1] = a.split('-').map(Number), [a2, m2] = b.split('-').map(Number); return (a2 - a1) * 12 + (m2 - m1) + 1; };
  // clientes que já têm fatura em aberto / previsão de marco em cada mês (evita contar a mesma receita duas vezes)
  const jaPrevisto = {};
  const marca = (mes, cli) => { const c = _nc(cli); if (mes && c.length >= 3) (jaPrevisto[mes] = jaPrevisto[mes] || []).push(c); };
  const temPrevisto = (mes, cli) => { const c = _nc(cli); if (c.length < 3) return false; const p = c.substring(0, 6);
    return (jaPrevisto[mes] || []).some(x => x.startsWith(p) || c.startsWith(x.substring(0, 6))); };
  const recQB = [];

  const qbParte = async () => {
    if (!qbConfigurado()) { out.avisos.push('QuickBooks não conectado — recorrentes do QuickBooks ficam de fora.'); return; }
    try {
      const token = await qbToken();
      const inv = (await qbQuery(`select * from Invoice where Balance > '0' maxresults 1000`, token))?.QueryResponse?.Invoice || [];
      inv.forEach(i => marca(String(i.DueDate || i.TxnDate || '').substring(0, 7), i.CustomerRef?.name));
      try { (await _qbEstimativasPrevisao(token)).forEach(e => marca(String(e.data || '').substring(0, 7), e.cliente)); } catch (_) {}
      const fim = `${ultimo}-${String(new Date(+ultimo.substring(0, 4), +ultimo.substring(5, 7), 0).getDate()).padStart(2, '0')}`;
      const rc = await qbRecorrentesProjecao({ ate: fim, receitas: true });
      (rc.itens || []).filter(l => l.tipo === 'entrada').forEach(l => recQB.push(l));
    } catch (e) { out.avisos.push('QuickBooks: ' + e.message); }
  };
  const hsParte = async () => {
    if (!process.env.HUBSPOT_TOKEN) { out.avisos.push('HubSpot não configurado (HUBSPOT_TOKEN) — a coluna Propostas (pond.) usa só o valor informado na tela.'); return; }
    try {
      const et = await crmEtapas(); const abertas = [], probEtapa = {};
      (et.pipelines || []).forEach(p => (p.etapas || []).forEach(e => { if (!e.fechada) { abertas.push(String(e.id)); probEtapa[e.id] = e.probabilidade; } }));
      if (!abertas.length) return;
      let fora = 0;
      for (const p of await _crmPropostas(abertas)) {
        if (!(p.valor > 0)) continue;
        let prob = p.probabilidade != null ? p.probabilidade : probEtapa[p.etapa];
        if (prob == null || isNaN(prob)) continue;
        if (prob > 1) prob = prob / 100;   // etapa cadastrada em % em vez de fração
        const mes = p.fechamento && p.fechamento.substring(0, 7) > mesHoje ? p.fechamento.substring(0, 7) : mesHoje;
        if (mes > ultimo) { fora += p.valor * prob; continue; }
        const v = round(p.valor * prob);
        out.propostas_pond[mes] = round(out.propostas_pond[mes] + v);
        out.detalhe.propostas.push({ id: p.id, nome: p.nome, valor: round(p.valor), probabilidade: round(prob * 100, 1), ponderado: v, mes,
          atrasada: !!(p.fechamento && p.fechamento.substring(0, 7) < mesHoje), sem_data: !p.fechamento });
      }
      out.detalhe.propostas.sort((a, b) => b.ponderado - a.ponderado);
      if (fora > 0) out.avisos.push(`${round(fora).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} ponderados em propostas com fechamento depois de ${ultimo.substring(5, 7)}/${ultimo.substring(0, 4)} — fora do horizonte.`);
    } catch (e) { out.avisos.push('HubSpot: ' + e.message); }
  };
  await Promise.all([qbParte(), hsParte()]);
  // v3.211: a Agenda de Receitas (marcos, sustentações, avulsas) já entra pelo Fluxo Futuro (linhas Receita Prevista e
  // MRR) — aqui só marca cliente/mês para um modelo recorrente do QuickBooks do mesmo cliente não somar de novo
  let agendaOk = false; try { const rp = await receitasPrevistas({ meses: N + 1 }); rp.ativas.forEach(o => marca(o.data.substring(0, 7), o.cliente)); agendaOk = true; } catch (e) { out.avisos.push('Agenda de receitas: ' + e.message); }

  // recorrentes do QuickBooks (modelos agendados de fatura/recibo/depósito)
  const porModelo = {}, usadosQB = [];
  for (const l of recQB) {
    const mes = String(l.data).substring(0, 7); if (!(mes in out.recorrente)) continue;
    if (temPrevisto(mes, l.cliente)) continue;
    out.recorrente[mes] = round(out.recorrente[mes] + l.valor); usadosQB.push([mes, l.cliente]);
    const k = l.descricao; (porModelo[k] = porModelo[k] || { origem: 'quickbooks', nome: l.descricao, cliente: l.cliente, mensal: round(l.valor), meses: 0 }).meses++;
  }
  usadosQB.forEach(([mes, cli]) => marca(mes, cli));   // contrato do mesmo cliente não soma de novo nesses meses
  out.detalhe.recorrente.push(...Object.values(porModelo));

  // projetos recorrentes com contrato vigente (v3.211: só quando a Agenda de Receitas não respondeu — ela já projeta as sustentações)
  if (!agendaOk) try {
    const sql = await getSql();
    const q = async f => { try { return await f(); } catch (_) { return []; } };
    const projetos = await q(() => sql`SELECT id, nome, cliente, valor_total, status FROM projetos_financeiros WHERE COALESCE(status,'ativo') NOT IN ('cancelado')`);
    const contratos = await q(() => sql`SELECT projeto, projeto_id, data_inicio, data_vencimento, prazo_meses FROM contratos_financeiros`);
    const cfg = await q(() => sql`SELECT projeto_nome, tipo_projeto FROM pmo_projetos_config`);
    const recorrenteP = p => { const c = cfg.find(x => String(x.projeto_nome).toLowerCase() === String(p.nome).toLowerCase());
      return c?.tipo_projeto === 'sustentacao' || /sustent|suporte|ams|sla|xplann|big ?data/i.test(p.nome); };
    let semVigencia = 0;
    for (const p of projetos) {
      const valor = parseFloat(p.valor_total) || 0; if (!(valor > 0) || !recorrenteP(p)) continue;
      const cs = contratos.filter(c => (c.projeto_id && c.projeto_id === p.id) || (!c.projeto_id && _nc(c.projeto) && _nc(c.projeto) === _nc(p.nome)));
      if (!cs.length) continue;
      let ini = null, fim = null;
      for (const c of cs) {
        const i = c.data_inicio ? _dStr(c.data_inicio).substring(0, 7) : null; if (!i) continue;
        const f = c.data_vencimento ? _dStr(c.data_vencimento).substring(0, 7) : (parseInt(c.prazo_meses) > 0 ? _addMesesData(_dStr(c.data_inicio), parseInt(c.prazo_meses) - 1).substring(0, 7) : null);
        if (!f || f < i) continue;
        if (!ini || i < ini) ini = i; if (!fim || f > fim) fim = f;
      }
      if (!ini) { semVigencia++; continue; }
      if (fim < mesHoje) continue;   // contrato já encerrado
      const mensal = round(valor / _mesesEntre(ini, fim));
      let n = 0;
      for (const mes of lista) {
        if (mes < ini || mes > fim || temPrevisto(mes, p.cliente || p.nome)) continue;
        out.recorrente[mes] = round(out.recorrente[mes] + mensal); n++;
      }
      if (n) out.detalhe.recorrente.push({ origem: 'contrato', nome: p.nome, cliente: p.cliente, mensal, meses: n, vigencia: { inicio: ini, fim } });
    }
    if (semVigencia) out.avisos.push(`${semVigencia} projeto(s) recorrente(s) com contrato sem data de início/vencimento — cadastre a vigência em Contratos para entrar na coluna Recorrente.`);
  } catch (e) { out.avisos.push('Contratos: ' + e.message); }

  try {
    const amanha = new Date(new Date(hoje + 'T12:00:00Z').getTime() + 864e5).toISOString().substring(0, 10);
    const fim = `${ultimo}-${String(new Date(+ultimo.substring(0, 4), +ultimo.substring(5, 7), 0).getDate()).padStart(2, '0')}`;
    out.simulados_qtd = ((await simList({ data_inicio: amanha, data_fim: fim })).simulados || []).filter(s => s.tipo === 'entrada').length;
  } catch (_) {}
  return out;
}
async function orcamentoDre({ inicio, meses: nMeses = 12, crm = null, prevista = true, metodo = 'Cash' } = {}) {
  const hoje = _hojeBR(), mesHoje = hoje.substring(0, 7);
  const ini = /^\d{4}-\d{2}$/.test(String(inicio || '')) ? inicio : (() => { const d = new Date(hoje + 'T12:00:00'); d.setMonth(d.getMonth() - 5); return d.toISOString().substring(0, 7); })();
  const N = Math.max(3, Math.min(24, parseInt(nMeses) || 12));
  const meses = []; { const [a, m] = ini.split('-').map(Number); for (let i = 0; i < N; i++) { const d = new Date(a, m - 1 + i, 1); meses.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')); } }
  const fimJanela = meses[meses.length - 1]; const ultimoDia = m => { const [a, mm] = m.split('-').map(Number); return `${m}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}`; };
  const out = { meses, mes_atual: mesHoje, grupos: {}, avisos: [], crm: null, qb_configurado: qbConfigurado() };
  // contas: id → { nome, grupo }
  const linhas = {}; // chave → { nome, grupo, orcado:{}, real:{} }
  const GRUPO = acc => { const c = String(acc?.Classification || ''), t = String(acc?.AccountType || '');
    if (/Other Income/i.test(t)) return 'outras_receitas'; if (/Other Expense/i.test(t)) return 'outras_despesas';
    if (/Cost of Goods Sold/i.test(t)) return 'custos'; if (/^Revenue$/i.test(c) || /Income/i.test(t)) return 'receitas'; if (/^Expense$/i.test(c) || /Expense/i.test(t)) return 'despesas'; return null; };
  const contaPorId = {}, contaPorNome = {};
  if (qbConfigurado()) {
    const token = await qbToken();
    try { const ac = await qbQuery(`select * from Account maxresults 1000`, token);
      (ac?.QueryResponse?.Account || []).forEach(a => { const g = GRUPO(a); if (!g) return; contaPorId[String(a.Id)] = { nome: a.Name, grupo: g }; [a.Name, a.FullyQualifiedName].filter(Boolean).forEach(n => contaPorNome[n] = { id: String(a.Id), nome: a.Name, grupo: g }); }); }
    catch (e) { out.avisos.push('Contas do QuickBooks: ' + e.message); }
    const lin = (id, nome, grupo) => { const k = id ? 'a' + id : 'n' + nome; if (!linhas[k]) linhas[k] = { chave: k, nome, grupo, orcado: {}, real: {} }; return linhas[k]; };
    // ORÇADO — todos os budgets de P&L que cobrem a janela (um por ano; o mais recente se houver mais de um)
    try { const bl = (await qbQuery(`select * from Budget`, token))?.QueryResponse?.Budget || [];
      const anos = [...new Set(meses.map(m => m.substring(0, 4)))]; const usados = [];
      for (const ano of anos) {
        const cands = bl.filter(b => String(b.StartDate || '').startsWith(ano) && (!b.BudgetType || /ProfitAndLoss/i.test(b.BudgetType)) && b.Active !== false)
          .sort((a, b) => String(b.MetaData?.LastUpdatedTime || '').localeCompare(String(a.MetaData?.LastUpdatedTime || '')));
        const b = cands[0]; if (!b) continue; usados.push(b.Name);
        (b.BudgetDetail || []).forEach(d => { const mes = String(d.BudgetDate || '').substring(0, 7); if (!meses.includes(mes)) return;
          const id = d.AccountRef?.value ? String(d.AccountRef.value) : null; const info = (id && contaPorId[id]) || contaPorNome[d.AccountRef?.name] || null; if (!info) return;
          const l = lin(id || info.id, info.nome, info.grupo); l.orcado[mes] = (l.orcado[mes] || 0) + (parseFloat(d.Amount) || 0); });
      }
      out.orcamentos_usados = usados; if (!usados.length) out.avisos.push('Nenhum orçamento (Budget de resultado) cadastrado no QuickBooks para ' + anos.join('/') + ' — a coluna Orçado fica vazia. Cadastre em QuickBooks → Orçamento.');
    } catch (e) { out.avisos.push('Orçamento do QuickBooks: ' + e.message); }
    // REALIZADO — DRE mensal do início da janela até o mês atual
    const fimReal = mesHoje < fimJanela ? hoje : ultimoDia(fimJanela);
    if (ini <= mesHoje) try {
      const data = await qbFetch(`/reports/ProfitAndLoss?start_date=${ini}-01&end_date=${fimReal}&summarize_column_by=Month&accounting_method=${_met(metodo)}`, token); /* v3.232: orçamento × real em regime de caixa (padrão) */
      const cols = (data?.Columns?.Column || []).map(c => c.ColTitle || ''); const mesCol = cols.map((t, i) => i === 0 ? null : (_mesDaColunaQB(t, ini.substring(0, 4), -1) || meses[i - 1] || null));
      const walk = (row, grupoQB) => {
        if (row.type === 'Section' || row.Rows) { const g = row.group || grupoQB; (row.Rows?.Row || []).forEach(r => walk(r, g)); return; }
        if (row.type !== 'Data') return; const c = row.ColData || []; const nome = c[0]?.value; if (!nome) return; const id = c[0]?.id ? String(c[0].id) : null;
        const info = (id && contaPorId[id]) || contaPorNome[nome] || { nome, grupo: /^Income$/i.test(grupoQB) ? 'receitas' : /COGS/i.test(grupoQB) ? 'custos' : /^OtherIncome$/i.test(grupoQB) ? 'outras_receitas' : /^OtherExpenses$/i.test(grupoQB) ? 'outras_despesas' : 'despesas' };
        const l = lin(id || null, info.nome || nome, info.grupo);
        for (let i = 1; i < c.length; i++) { const m = mesCol[i]; if (!m || !meses.includes(m)) continue; const v = parseFloat(String(c[i].value || '0').replace(/[^\d.-]/g, '')) || 0; l.real[m] = (l.real[m] || 0) + v; }
      };
      (data?.Rows?.Row || []).forEach(r => walk(r, r.group || ''));
    } catch (e) { out.avisos.push('Realizado (DRE) do QuickBooks: ' + e.message); }
  } else out.avisos.push('QuickBooks não conectado.');
  // PROPOSTAS DO CRM
  if (crm && Array.isArray(crm.etapas) && crm.etapas.length) {
    try {
      const props = await _crmPropostas(crm.etapas.map(String));
      const dist = Math.max(1, Math.min(36, parseInt(crm.distribuir_meses) || 1)), custoPct = Math.max(0, Math.min(100, Number(crm.custo_pct ?? 60))) / 100, pond = crm.ponderar !== false;
      const probEtapa = crm.probabilidades || {};
      const rec = { chave: 'crm_receita', nome: 'Propostas do CRM', grupo: 'receitas', crm: true, orcado: {}, real: {} };
      const gas = { chave: 'crm_gastos', nome: 'Gastos simulados das propostas (' + Math.round(custoPct * 100) + '%)', grupo: 'despesas', crm: true, orcado: {}, real: {} };
      const det = [];
      for (const p of props) {
        if (!(p.valor > 0)) continue;
        const prob = pond ? (p.probabilidade != null ? p.probabilidade : (probEtapa[p.etapa] != null ? Number(probEtapa[p.etapa]) : 1)) : 1;
        const inicioMes = p.fechamento && p.fechamento.substring(0, 7) > mesHoje ? p.fechamento.substring(0, 7) : mesHoje;
        const [a0, m0] = inicioMes.split('-').map(Number); const parcela = p.valor * prob / dist; let dentro = 0;
        for (let i = 0; i < dist; i++) { const d = new Date(a0, m0 - 1 + i, 1); const m = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); if (!meses.includes(m)) continue; dentro += parcela;
          rec.real[m] = (rec.real[m] || 0) + parcela; gas.real[m] = (gas.real[m] || 0) + parcela * custoPct; }
        det.push({ ...p, prob_usada: prob, a_partir_de: inicioMes, valor_na_janela: round(dentro) });
      }
      linhas.crm_receita = rec; linhas.crm_gastos = gas;
      out.crm = { qtd: det.length, valor_total: round(det.reduce((a, p) => a + p.valor, 0)), valor_ponderado_janela: round(det.reduce((a, p) => a + p.valor_na_janela, 0)), custo_pct: custoPct * 100, distribuir_meses: dist, ponderar: pond, propostas: det.sort((a, b) => b.valor - a.valor).slice(0, 80) };
    } catch (e) { out.avisos.push('Propostas do CRM: ' + e.message); }
  }
  // v3.211: RECEITA PREVISTA da Agenda de Receitas (marcos, sustentações, avulsas). Com ela ligada, a receita projetada
  // dos meses futuros (e do resto do mês corrente) passa a ser a carteira prevista — o orçado continua na coluna Orçado.
  let usarPrev = false;
  if (prevista !== false && prevista !== 'false') {
    try { const rp = await receitasPrevistas({ meses: 36 });
      const rec = { chave: 'agenda_receita', nome: 'Receita prevista (Agenda de Receitas: marcos, sustentações, avulsas)', grupo: 'receitas', crm: true, agenda: true, orcado: {}, real: {} };
      for (const o of rp.ativas) { const m = o.data.substring(0, 7); if (!meses.includes(m) || m < mesHoje) continue; rec.real[m] = round((rec.real[m] || 0) + o.valor); }
      linhas.agenda_receita = rec; usarPrev = true;
      out.agenda = { total_janela: round(Object.values(rec.real).reduce((a, v) => a + v, 0)), qb_conferido: rp.qb_conferido };
      out.avisos.push('Receita dos meses futuros = Agenda de Receitas (marcos não faturados, sustentações e receitas cadastradas); o orçado do QuickBooks fica na coluna Orçado.');
    } catch (e) { out.avisos.push('Agenda de receitas: ' + e.message); }
  }
  // MONTAGEM — por grupo e totais; meses futuros: real = projetado (orçado), CRM soma por cima
  const ehFuturo = m => m > mesHoje;
  const ORDEM = ['receitas', 'custos', 'despesas', 'outras_receitas', 'outras_despesas'];
  // v3.113: mês corrente = realizado até hoje + orçado dos dias que faltam (antes só o parcial — os totais de 12 meses ficavam
  // curtos e o mês aparecia "abaixo do orçado" só porque ainda não terminou)
  const _dH = parseInt(hoje.substring(8, 10)), _dM = new Date(Date.UTC(parseInt(hoje), parseInt(hoje.substring(5, 7)), 0)).getUTCDate(), _resto = Math.max(0, 1 - _dH / _dM);
  const valorMes = (l, m) => { const o = round(l.orcado[m] || 0); const pv = usarPrev && l.grupo === 'receitas' && !l.crm; // receita futura vem da agenda
    const r = l.crm ? round(l.real[m] || 0) : ehFuturo(m) ? (pv ? 0 : o) : m === mesHoje ? round((l.real[m] || 0) + (pv ? 0 : o * _resto)) : round(l.real[m] || 0); return { orcado: l.crm ? 0 : o, real: r }; };
  if (meses.includes(mesHoje)) out.avisos.push(`Mês corrente (${mesHoje.substring(5, 7)}/${mesHoje.substring(0, 4)}): realizado até hoje + orçado dos ${_dM - _dH} dia(s) restantes.`);
  for (const g of ORDEM) {
    const ls = Object.values(linhas).filter(l => l.grupo === g).map(l => { const mm = Object.fromEntries(meses.map(m => [m, valorMes(l, m)]));
      const tot = { orcado: round(meses.reduce((a, m) => a + mm[m].orcado, 0)), real: round(meses.reduce((a, m) => a + mm[m].real, 0)) };
      return { chave: l.chave, nome: l.nome, crm: !!l.crm, meses: mm, total: tot }; })
      .filter(l => l.total.orcado || l.total.real || l.crm)
      .sort((a, b) => (a.crm ? 1 : 0) - (b.crm ? 1 : 0) || Math.abs(b.total.real || b.total.orcado) - Math.abs(a.total.real || a.total.orcado));
    const tm = Object.fromEntries(meses.map(m => [m, { orcado: round(ls.reduce((a, l) => a + l.meses[m].orcado, 0)), real: round(ls.reduce((a, l) => a + l.meses[m].real, 0)) }]));
    out.grupos[g] = { linhas: ls, meses: tm, total: { orcado: round(ls.reduce((a, l) => a + l.total.orcado, 0)), real: round(ls.reduce((a, l) => a + l.total.real, 0)) } };
  }
  const G = out.grupos; const calc = f => { const mm = Object.fromEntries(meses.map(m => [m, { orcado: round(f(m, 'orcado')), real: round(f(m, 'real')) }])); return { meses: mm, total: { orcado: round(meses.reduce((a, m) => a + mm[m].orcado, 0)), real: round(meses.reduce((a, m) => a + mm[m].real, 0)) } }; };
  out.resultados = {
    lucro_bruto: calc((m, k) => G.receitas.meses[m][k] - G.custos.meses[m][k]),
    resultado_operacional: calc((m, k) => G.receitas.meses[m][k] - G.custos.meses[m][k] - G.despesas.meses[m][k]),
    resultado_liquido: calc((m, k) => G.receitas.meses[m][k] - G.custos.meses[m][k] - G.despesas.meses[m][k] + G.outras_receitas.meses[m][k] - G.outras_despesas.meses[m][k]),
  };
  // margem histórica (realizado na janela) — referência para o % de gastos das propostas
  const recReal = meses.filter(m => !ehFuturo(m)).reduce((a, m) => a + (G.receitas.meses[m].real - (linhas.crm_receita?.real?.[m] || 0)), 0);
  const cusReal = meses.filter(m => !ehFuturo(m)).reduce((a, m) => a + G.custos.meses[m].real + G.despesas.meses[m].real - (linhas.crm_gastos?.real?.[m] || 0), 0);
  out.custo_historico_pct = recReal > 0 ? Math.round(cusReal / recReal * 100) : null;
  return out;
}

// v3.570: dados dos gráficos de linhas. Cada gráfico tem a sua chamada: o lento (QuickBooks) não segura o outro.
async function graficoCaixaMeta({ ano, conta_id = null } = {}) {
  const a = parseInt(ano) || parseInt(_hojeBR()), erros = [];
  const [ex, mt] = await Promise.allSettled([extratoMensal({ ano: a, conta_id }), _metasComPadrao([a])]);
  if (ex.status === 'rejected') erros.push('Fluxo de caixa: ' + ex.reason?.message);
  if (mt.status === 'rejected') erros.push('Metas: ' + mt.reason?.message);
  const out = montarCaixa({ ano: a, extrato: ex.status === 'fulfilled' ? ex.value : null, metas: mt.status === 'fulfilled' ? mt.value?.por_ano?.[String(a)] : null, hoje: _hojeBR(), erros });
  if (ex.status === 'fulfilled' && ex.value?.qb_erro) out.erro = ex.value.qb_erro; // não vai para o cache quando o QuickBooks falhou
  return out;
}
async function graficoOrcamentoReal({ ano, metodo = 'Cash' } = {}) {
  const a = parseInt(ano) || parseInt(_hojeBR()), erros = []; let dre = null;
  try { dre = await orcamentoDre({ inicio: `${a}-01`, meses: 12, prevista: false, metodo }); } catch (e) { erros.push('Orçado × realizado: ' + e.message); }
  const out = montarOrcamento({ ano: a, dre, hoje: _hojeBR(), erros });
  if (erros.length || !dre?.qb_configurado) out.erro = erros[0] || 'QuickBooks não conectado';
  return out;
}

async function orcamentoConsolidado({ ano, metodo = 'Cash' } = {}) {
  const anoRef = parseInt(ano) || parseInt(_hojeBR().substring(0, 4)); // v3.113: ano em texto ('2026') não batia com o ano corrente
  const inicioAno = `${anoRef}-01-01`;
  const fimAno = `${anoRef}-12-31`;
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)

  // 1. Buscar Budget do QB
  let budget = { matriz: {}, nome: 'Sem budget cadastrado' };
  if (qbConfigurado()) {
    try {
      const r = await qbOrcamento({ ano: anoRef });
      if (r.orcamento) budget = r.orcamento;
    } catch (e) { console.log('[Orçamento]', e.message); }
  }

  // 2. Realizado QB por categoria × mês (DRE mensais)
  const realizado = {}; const _classeCat = {};
  // v3.91: tipo de cada conta (receita × despesa) — o total do orçamento somava as duas coisas (ex.: "135% utilizado")
  if (qbConfigurado()) {
    try { const tk = await qbToken(); const ac = await qbQuery(`select * from Account maxresults 1000`, tk);
      (ac?.QueryResponse?.Account || []).forEach(a => { const c = /^Revenue$/i.test(a.Classification || '') || /Income/i.test(a.AccountType || '') ? 'receita' : /^Expense$/i.test(a.Classification || '') || /Expense|Cost of Goods/i.test(a.AccountType || '') ? 'despesa' : 'outro';
        [a.Name, a.FullyQualifiedName].filter(Boolean).forEach(n => { _classeCat[n] = c; }); }); } catch (e) { console.log('[Orçamento] contas:', e.message); }
  }
  if (qbConfigurado()) {
    try {
      const token = await qbToken();
      // Buscar DRE do ano todo, agrupado por mês
      const data = await qbFetch(`/reports/ProfitAndLoss?start_date=${inicioAno}&end_date=${String(anoRef) === hoje.substring(0, 4) ? hoje : fimAno}&summarize_column_by=Month&accounting_method=${_met(metodo)}`, token); // v3.112: competência
      const rows = data?.Rows?.Row || [];
      const colNames = (data?.Columns?.Column || []).map(c => c.ColTitle || c.MetaData?.[0]?.Value || '');

      function walk(row, parent = '', grupo = '') {
        if (row.type === 'Section') {
          const header = row.Header?.ColData?.[0]?.value || parent;
          const g = grupo || row.group || ''; // v3.91: Income / COGS / Expenses / OtherIncome / OtherExpenses
          (row.Rows?.Row || []).forEach(r => walk(r, header, g));
        } else if (row.type === 'Data') {
          const cols = row.ColData || [];
          const cat = cols[0]?.value;
          if (!cat) return;
          if (grupo) _classeCat[cat] = /income/i.test(grupo) ? 'receita' : /expense|cogs|cost/i.test(grupo) ? 'despesa' : 'outro';
          if (!realizado[cat]) realizado[cat] = {};
          for (let i = 1; i < cols.length - 1; i++) {
            // v1.38 FIX: o QuickBooks devolve o título da coluna como "Aug 2026", "Ago 2026" ou
            // "Aug 1-31, 2026" — o código só aceitava "AAAA-MM", então NENHUM mês era reconhecido
            // e o realizado do orçamento ficava zerado/furado. Agora entende os três formatos.
            const mesCol = colNames[i] || '';
            const mesKey = _mesDaColunaQB(mesCol, anoRef, i);
            if (mesKey) {
              const v = parseFloat(String(cols[i].value || '0').replace(/[^\d.-]/g, '')) || 0;
              realizado[cat][mesKey] = (realizado[cat][mesKey] || 0) + v;
            }
          }
        }
      }
      rows.forEach(r => walk(r));
    } catch (e) { console.log('[Orçamento Realizado]', e.message); }
  }

  // 3. Categorias combinadas (orçado + realizado)
  const todasCategorias = new Set([
    ...Object.keys(budget.matriz || {}),
    ...Object.keys(realizado),
  ]);

  // 4. Lista de meses do ano
  const meses = [];
  for (let i = 1; i <= 12; i++) {
    meses.push(`${anoRef}-${String(i).padStart(2, '0')}`);
  }

  // 5. Construir matriz consolidada
  const matriz = [];
  for (const cat of todasCategorias) {
    const linha = { categoria: cat, classe: _classeCat[cat] || _classeCat[String(cat).split(':').pop()] || 'outro', total_orcado: 0, total_realizado: 0, meses: {} };
    for (const mes of meses) {
      const orcado = (budget.matriz?.[cat]?.[mes]) || 0;
      const real = realizado[cat]?.[mes] || 0;
      const diff = real - orcado;
      const utilPct = orcado > 0 ? Math.round((real / orcado) * 100) : null;
      linha.meses[mes] = {
        orcado: round(orcado),
        realizado: round(real),
        diferenca: round(diff),
        utilizacao_pct: utilPct,
      };
      linha.total_orcado += orcado;
      linha.total_realizado += real;
    }
    linha.total_orcado = round(linha.total_orcado);
    linha.total_realizado = round(linha.total_realizado);
    linha.total_diferenca = round(linha.total_realizado - linha.total_orcado);
    linha.total_util_pct = linha.total_orcado > 0
      ? Math.round((linha.total_realizado / linha.total_orcado) * 100)
      : null;
    matriz.push(linha);
  }

  // 6. Totais gerais
  const totaisMes = {};
  for (const mes of meses) {
    let orcMes = 0, realMes = 0;
    for (const l of matriz) {
      orcMes += l.meses[mes].orcado;
      realMes += l.meses[mes].realizado;
    }
    totaisMes[mes] = {
      orcado: round(orcMes),
      realizado: round(realMes),
      diferenca: round(realMes - orcMes),
      utilizacao_pct: orcMes > 0 ? Math.round((realMes / orcMes) * 100) : null,
    };
  }

  const totalGeral = matriz.reduce((acc, l) => ({
    orcado: acc.orcado + l.total_orcado,
    realizado: acc.realizado + l.total_realizado,
  }), { orcado: 0, realizado: 0 });
  totalGeral.diferenca = round(totalGeral.realizado - totalGeral.orcado);
  totalGeral.utilizacao_pct = totalGeral.orcado > 0
    ? Math.round((totalGeral.realizado / totalGeral.orcado) * 100)
    : null;

  // v3.91: receita e despesa separadas (orçado × realizado no ano e até o mês corrente)
  const mesHoje = hoje.substring(0, 7);
  const porTipo = {}; for (const t of ['receita', 'despesa']) {
    const ls = matriz.filter(l => l.classe === t);
    const o = ls.reduce((a, l) => a + l.total_orcado, 0), r = ls.reduce((a, l) => a + l.total_realizado, 0);
    // v3.113: o mês corrente entra PROPORCIONAL aos dias corridos (antes entrava inteiro contra um realizado parcial)
    const _dHoje = parseInt(String(hoje).substring(8, 10)) || 1, _dMes = new Date(Date.UTC(parseInt(mesHoje), parseInt(mesHoje.substring(5, 7)), 0)).getUTCDate();
    const oAte = ls.reduce((a, l) => a + Object.entries(l.meses).filter(([k]) => k <= mesHoje).reduce((x, [k, v]) => x + v.orcado * (k === mesHoje ? _dHoje / _dMes : 1), 0), 0);
    porTipo[t] = { categorias: ls.length, orcado_ano: round(o), realizado: round(r), orcado_ate_hoje: round(oAte), utilizacao_pct: oAte > 0 ? Math.round(r / oAte * 100) : null,
      meses: Object.fromEntries(meses.map(k => [k, { orcado: round(ls.reduce((a, l) => a + l.meses[k].orcado, 0)), realizado: round(ls.reduce((a, l) => a + l.meses[k].realizado, 0)) }])) };
  }
  return {
    por_tipo: porTipo,
    ano: anoRef,
    budget_nome: budget.nome || 'Sem orçamento',
    qb_configurado: qbConfigurado(),
    meses,
    categorias: matriz.sort((a, b) => Math.abs(b.total_orcado) - Math.abs(a.total_orcado)),
    totais_mes: totaisMes,
    total_geral: {
      orcado: round(totalGeral.orcado),
      realizado: round(totalGeral.realizado),
      diferenca: round(totalGeral.diferenca),
      utilizacao_pct: totalGeral.utilizacao_pct,
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 12. EXTRATO AGREGADO DIÁRIO / MENSAL
// ═══════════════════════════════════════════════════════════════════════════

async function extratoDiario({ data_inicio, data_fim, conta_id = null } = {}) {
  // v3.21: mesma fonte do Fluxo Detalhado. Dois erros corrigidos: (1) notas fiscais emitidas
  // (tipo "referencia", que não movem caixa) eram somadas como SAÍDA; (2) dias futuros do período
  // ficavam zerados — agora recebem o previsto (faturas/contas em aberto, despesas, simulados...).
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  const ini = data_inicio || new Date(Date.now() - 30 * 86400 * 1000).toISOString().split('T')[0];
  const fim = data_fim || hoje;
  const fd = await fluxoDetalhado({ data_inicio: ini, data_fim: fim, conta_id });
  const porDia = {};
  for (let d = new Date(ini + 'T12:00:00'); d <= new Date(fim + 'T12:00:00'); d.setDate(d.getDate() + 1)) {
    const key = d.toISOString().split('T')[0];
    porDia[key] = { data: key, entradas: 0, saidas: 0, resultado: 0, lancamentos_count: 0, saldo_inicio: 0, saldo_fim: 0, previsto: key > hoje };
  }
  const somar = l => { const dia = porDia[String(l.data).substring(0, 10)]; if (!dia) return;
    if (l.tipo === 'entrada') dia.entradas += l.valor; else if (l.tipo === 'saida') dia.saidas += l.valor; else return;
    dia.lancamentos_count++; };
  (fd.passado?.lancamentos || []).forEach(somar);
  // v3.113: previsto vencido (fatura/conta em aberto com vencimento passado) NÃO aconteceu no dia do vencimento —
  // entra no dia de hoje (ou no 1º dia do período, se ele começa depois de hoje); fora do saldo do Fluxo Detalhado não entra
  const diaVenc = ini > hoje ? ini : hoje;
  (fd.futuro?.lancamentos || []).forEach(l => { if (l.fora_do_saldo) return; somar(l.data < hoje ? { ...l, data: diaVenc } : l); });
  let saldoCorrente = fd.saldo_inicial || 0;
  for (const k of Object.keys(porDia).sort()) { const d = porDia[k];
    d.saldo_inicio = round(saldoCorrente); d.resultado = round(d.entradas - d.saidas); saldoCorrente += d.resultado; d.saldo_fim = round(saldoCorrente);
    d.entradas = round(d.entradas); d.saidas = round(d.saidas); }
  const dias = Object.values(porDia);
  return {
    periodo: { data_inicio: ini, data_fim: fim }, conta_id: conta_id || null, fonte: 'Fluxo Detalhado (extrato real + previsto)',
    saldo_inicial: fd.saldo_inicial, saldo_inicial_origem: fd.passado?.saldo_inicial_detalhe ? 'balanco_patrimonial' : null,
    saldo_inicial_detalhe: fd.passado?.saldo_inicial_detalhe || null, saldo_inicial_aviso: fd.saldo_inicial_aviso || null,
    saldo_hoje: fd.saldo_hoje,
    saldo_final: round(saldoCorrente),
    total_entradas: round(dias.reduce((s, d) => s + d.entradas, 0)),
    total_saidas: round(dias.reduce((s, d) => s + d.saidas, 0)),
    qb_erro: [fd.passado?.qb_erro, fd.futuro?.qb_erro].filter(Boolean).join(' | ') || null,
    dias,
  };
}

async function extratoMensal({ ano, conta_id = null } = {}) {
  // v3.21: mesma fonte da tela Fluxo Detalhado (extrato real + previsto). Meses passados = realizado
  // do extrato; mês corrente = realizado até hoje + previsto; meses futuros = previsto (faturas e contas
  // em aberto, despesas programadas, simulados, lançamentos futuros e recorrentes do QuickBooks).
  const anoRef = parseInt(ano) || parseInt(_hojeBR().slice(0, 4));
  const inicio = `${anoRef}-01-01`, fim = `${anoRef}-12-31`;
  const hoje = _hojeBR(); // v3.109: hoje no horário de Brasília (antes UTC: depois das 21h já era amanhã)
  if (inicio > hoje) return extratoMensalLegado({ ano: anoRef, conta_id });
  const fd = await fluxoDetalhado({ data_inicio: inicio, data_fim: fim, conta_id });
  const porMes = {};
  for (let m = 1; m <= 12; m++) { const key = `${anoRef}-${String(m).padStart(2, '0')}`;
    porMes[key] = { mes: key, entradas: 0, saidas: 0, entradas_realizadas: 0, saidas_realizadas: 0, entradas_previstas: 0, saidas_previstas: 0, resultado: 0, lancamentos_count: 0, saldo_inicio: 0, saldo_fim: 0,
      situacao: key < hoje.substring(0, 7) ? 'realizado' : key === hoje.substring(0, 7) ? 'realizado + previsto' : 'previsto' }; }
  const somar = (l, previsto) => { const m = porMes[String(l.data).substring(0, 7)]; if (!m) return;
    if (l.tipo === 'entrada') { m.entradas += l.valor; m[previsto ? 'entradas_previstas' : 'entradas_realizadas'] += l.valor; }
    else if (l.tipo === 'saida') { m.saidas += l.valor; m[previsto ? 'saidas_previstas' : 'saidas_realizadas'] += l.valor; }
    else return;
    m.lancamentos_count++; };
  (fd.passado?.lancamentos || []).forEach(l => somar(l, false));
  // v3.113: previsto vencido entra no mês corrente (antes caía no mês do vencimento, como se já tivesse acontecido)
  (fd.futuro?.lancamentos || []).filter(l => !l.fora_do_saldo) /* v3.231: já paga no extrato também é fora_do_saldo — não conta de novo */.forEach(l => { const d = l.data < hoje ? hoje : l.data; if (d <= fim) somar({ ...l, data: d }, true); });
  let saldoCorrente = fd.saldo_inicial || 0;
  for (const k of Object.keys(porMes).sort()) { const m = porMes[k];
    m.saldo_inicio = round(saldoCorrente); m.resultado = round(m.entradas - m.saidas); saldoCorrente += m.resultado; m.saldo_fim = round(saldoCorrente);
    ['entradas','saidas','entradas_realizadas','saidas_realizadas','entradas_previstas','saidas_previstas'].forEach(c => m[c] = round(m[c])); }
  const meses = Object.values(porMes);
  const mesHoje = porMes[hoje.substring(0, 7)];
  return {
    ano: anoRef, conta_id: conta_id || null, fonte: 'Fluxo Detalhado (extrato real + previsto)',
    saldo_inicial: fd.saldo_inicial, saldo_inicial_origem: fd.passado?.saldo_inicial_detalhe ? 'balanco_patrimonial' : null,
    saldo_inicial_detalhe: fd.passado?.saldo_inicial_detalhe || null, saldo_inicial_aviso: fd.saldo_inicial_aviso || null,
    saldo_hoje: fd.saldo_hoje,
    saldo_final: round(saldoCorrente),
    total_entradas: round(meses.reduce((s, m) => s + m.entradas, 0)),
    total_saidas: round(meses.reduce((s, m) => s + m.saidas, 0)),
    qb_erro: [fd.passado?.qb_erro, fd.futuro?.qb_erro].filter(Boolean).join(' | ') || null,
    meses,
  };
}

async function extratoMensalLegado({ ano, conta_id = null } = {}) {
  const anoRef = ano || parseInt(_hojeBR().slice(0, 4));
  const inicio = `${anoRef}-01-01`;
  const fim = `${anoRef}-12-31`;

  const ext = await extratoConsolidado({ data_inicio: inicio, data_fim: fim, conta_id });

  // Agregar por mês
  const porMes = {};
  for (let m = 1; m <= 12; m++) {
    const key = `${anoRef}-${String(m).padStart(2, '0')}`;
    porMes[key] = { mes: key, entradas: 0, saidas: 0, resultado: 0, lancamentos_count: 0, saldo_inicio: 0, saldo_fim: 0 };
  }
  for (const l of ext.lancamentos) {
    const m = porMes[String(l.data).substring(0, 7)];
    if (!m) continue;
    if (l.tipo === 'entrada') m.entradas += l.valor;
    else if (l.tipo === 'saida') m.saidas += l.valor;
    else continue;
    m.lancamentos_count++;
  }
  let saldoCorrente = ext.saldo_inicial || 0;
  for (const k of Object.keys(porMes).sort()) {
    porMes[k].saldo_inicio = round(saldoCorrente);
    porMes[k].resultado = round(porMes[k].entradas - porMes[k].saidas);
    saldoCorrente += porMes[k].resultado;
    porMes[k].saldo_fim = round(saldoCorrente);
    porMes[k].entradas = round(porMes[k].entradas);
    porMes[k].saidas = round(porMes[k].saidas);
  }
  const meses = Object.values(porMes);
  return { saldo_inicial: ext.saldo_inicial, saldo_inicial_origem: ext.saldo_inicial_origem, saldo_inicial_detalhe: ext.saldo_inicial_detalhe, conta_id: conta_id || null,
    ano: anoRef, saldo_final: round(saldoCorrente), total_entradas: round(meses.reduce((s, m) => s + m.entradas, 0)), total_saidas: round(meses.reduce((s, m) => s + m.saidas, 0)), meses };
}

// ═══════════════════════════════════════════════════════════════════════════
// 13. PROJETOS FINANCEIROS + MARCOS + KANBAN
// ═══════════════════════════════════════════════════════════════════════════

// v1.20: "Kanban Marcos de Projeto" — etapas até o Termo Pronto/Enviado.
// As etapas Aguardando Cliente, NF Emitida e Aguardando Pagamento foram
// eliminadas daqui: o rastreio de nota fiscal e pagamento passou a ser
// feito no Kanban de Faturamento (S1 · Financeiro → Kanban de Faturamento).
const KANBAN_COLUNAS = [
  'aguardando_entrega',     // marco cadastrado, prazo no futuro
  'liberacao_gp',           // 10 dias antes do prazo → aguarda GP aprovar
  'aprovado_gp',            // GP aprovou → notifica financeiro
  'elaborando_termo',       // financeiro confirmou que está fazendo o termo
  'termo_pronto',           // termo carregado, enviado pro cliente
  'concluido'
];
// etapas antigas (mantidas só para migrar dados históricos, não usadas mais)
const KANBAN_COLUNAS_LEGADO = ['aguardando_cliente', 'nf_emitida', 'aguardando_pagamento'];

const KANBAN_LABEL = {
  aguardando_entrega:    { label: 'Aguardando Entrega',   cor: '#7a7c9e' },
  liberacao_gp:          { label: 'Liberação do GP',      cor: '#f5a623' },
  aprovado_gp:           { label: 'Aprovado pelo GP',     cor: '#22d3a3' },
  elaborando_termo:      { label: 'Elaborando Termo',     cor: '#4f7cff' },
  termo_pronto:          { label: 'Termo Pronto/Enviado', cor: '#9c6dff' },
  aguardando_cliente:    { label: 'Aguardando Cliente',   cor: '#f59e0b' },
  nf_emitida:            { label: 'NF Emitida',           cor: '#06b6d4' },
  aguardando_pagamento:  { label: 'Aguardando Pagamento', cor: '#3b82f6' },
  concluido:             { label: 'Concluído',            cor: '#22d3a3' },
};

// ─── CRUD Projeto ─────────────────────────────────────────────────────────
async function projetoSave(p = {}) {
  if (!p.nome) throw new Error('nome obrigatório');
  const sql = await getSql();
  const id = p.id || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  // v3.233: campo não enviado na edição mantém o valor gravado (antes status voltava para 'ativo', moeda para BRL e valor para 0)
  const st = p.status ? String(p.status) : null, moeda = p.moeda ? String(p.moeda) : null;
  const vt = p.valor_total === undefined || p.valor_total === null || p.valor_total === '' ? null : (Number(p.valor_total) || 0);
  await sql`INSERT INTO projetos_financeiros
    (id, nome, cliente, cliente_responsavel_nome, cliente_responsavel_email,
     gerente_projeto_nome, gerente_projeto_email, financeiro_email,
     descricao, valor_total, moeda, status, atualizado_em)
    VALUES (${id}, ${p.nome}, ${p.cliente || null},
            ${p.cliente_responsavel_nome || null}, ${p.cliente_responsavel_email || null},
            ${p.gerente_projeto_nome || null}, ${p.gerente_projeto_email || null},
            ${p.financeiro_email || null}, ${p.descricao || null},
            ${vt ?? 0}, ${moeda || 'BRL'}, ${st || 'ativo'}, NOW())
    ON CONFLICT (id) DO UPDATE SET
      nome=EXCLUDED.nome,
      cliente=CASE WHEN ${'cliente' in p} THEN EXCLUDED.cliente ELSE projetos_financeiros.cliente END,
      cliente_responsavel_nome=CASE WHEN ${'cliente_responsavel_nome' in p} THEN EXCLUDED.cliente_responsavel_nome ELSE projetos_financeiros.cliente_responsavel_nome END,
      cliente_responsavel_email=CASE WHEN ${'cliente_responsavel_email' in p} THEN EXCLUDED.cliente_responsavel_email ELSE projetos_financeiros.cliente_responsavel_email END,
      gerente_projeto_nome=CASE WHEN ${'gerente_projeto_nome' in p} THEN EXCLUDED.gerente_projeto_nome ELSE projetos_financeiros.gerente_projeto_nome END,
      gerente_projeto_email=CASE WHEN ${'gerente_projeto_email' in p} THEN EXCLUDED.gerente_projeto_email ELSE projetos_financeiros.gerente_projeto_email END,
      financeiro_email=CASE WHEN ${'financeiro_email' in p} THEN EXCLUDED.financeiro_email ELSE projetos_financeiros.financeiro_email END,
      descricao=CASE WHEN ${'descricao' in p} THEN EXCLUDED.descricao ELSE projetos_financeiros.descricao END, valor_total=COALESCE(${vt}::numeric, projetos_financeiros.valor_total),
      moeda=COALESCE(${moeda}::text, projetos_financeiros.moeda), status=COALESCE(${st}::text, projetos_financeiros.status), atualizado_em=NOW()`;
  return { id };
}

async function projetoList({ status } = {}) {
  const sql = await getSql();
  const rows = status
    ? await sql`SELECT * FROM projetos_financeiros WHERE status = ${status} ORDER BY criado_em DESC`
    : await sql`SELECT * FROM projetos_financeiros ORDER BY criado_em DESC`;
  // Agregado de marcos por projeto
  const ids = rows.map(r => r.id);
  let agregados = {};
  if (ids.length) {
    const agg = await sql`SELECT projeto_id,
      COUNT(*) as total_marcos,
      COALESCE(SUM(valor), 0) as total_valor,
      COUNT(*) FILTER (WHERE status_kanban = 'concluido') as concluidos,
      COALESCE(SUM(valor) FILTER (WHERE status_kanban = 'concluido'), 0) as valor_concluido
      FROM projetos_marcos WHERE projeto_id = ANY(${ids}) GROUP BY projeto_id`;
    for (const a of agg) {
      agregados[a.projeto_id] = {
        total_marcos: parseInt(a.total_marcos),
        total_valor: parseFloat(a.total_valor),
        concluidos: parseInt(a.concluidos),
        valor_concluido: parseFloat(a.valor_concluido),
      };
    }
  }
  return {
    projetos: rows.map(r => ({
      ...r,
      valor_total: parseFloat(r.valor_total || 0),
      agregados: agregados[r.id] || { total_marcos: 0, total_valor: 0, concluidos: 0, valor_concluido: 0 },
    })),
  };
}

async function projetoGet({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  const r = await sql`SELECT * FROM projetos_financeiros WHERE id = ${id}`;
  if (!r[0]) return { projeto: null };
  const marcos = await marcoList({ projeto_id: id });
  return { projeto: { ...r[0], valor_total: parseFloat(r[0].valor_total || 0) }, marcos: marcos.marcos };
}

async function projetoDelete({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  await sql`DELETE FROM projetos_financeiros WHERE id = ${id}`;
  return { id, deletado: true };
}

// ─── CRUD Contrato ────────────────────────────────────────────────────────
async function contratoSave(p = {}) {
  if (!p.numero_contrato) throw new Error('numero_contrato obrigatório');
  const sql = await getSql();
  const id = p.id || `ctr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await sql`INSERT INTO contratos_financeiros
    (id, numero_contrato, projeto, projeto_id, data_inicio, data_vencimento, prazo_meses, prazo_texto, observacoes, atualizado_em)
    VALUES (${id}, ${p.numero_contrato}, ${p.projeto || null}, ${p.projeto_id || null},
            ${p.data_inicio || null}, ${p.data_vencimento || null}, ${p.prazo_meses || null}, ${p.prazo_texto || null},
            ${p.observacoes || null}, NOW())
    ON CONFLICT (id) DO UPDATE SET
      numero_contrato=EXCLUDED.numero_contrato, projeto=EXCLUDED.projeto, projeto_id=EXCLUDED.projeto_id,
      data_inicio=EXCLUDED.data_inicio, data_vencimento=EXCLUDED.data_vencimento,
      prazo_meses=EXCLUDED.prazo_meses, prazo_texto=EXCLUDED.prazo_texto,
      observacoes=EXCLUDED.observacoes, atualizado_em=NOW()`;
  return { id };
}
function _contratoStatus(dataVenc) {
  if (!dataVenc) return 'sem_data';
  const hoje = new Date(_hojeBR() + 'T00:00:00Z'); // v3.113: dia de Brasília (o vencimento é lido como meia-noite UTC)
  const venc = new Date(_dStr(dataVenc) + 'T00:00:00Z');
  const dias = Math.round((venc - hoje) / 86400000);
  if (dias < 0) return 'vencido';
  if (dias <= 60) return 'vencendo';
  return 'vigente';
}
async function contratoList({ status } = {}) {
  const sql = await getSql();
  const rows = await sql`SELECT * FROM contratos_financeiros ORDER BY data_vencimento ASC NULLS LAST`;
  const hoje = new Date(_hojeBR() + 'T00:00:00Z'); // v3.113: dia de Brasília (o vencimento é lido como meia-noite UTC)
  let lista = rows.map(r => {
    const st = _contratoStatus(r.data_vencimento);
    const dias = r.data_vencimento ? Math.round((new Date(_dStr(r.data_vencimento) + 'T00:00:00Z') - hoje) / 86400000) : null;
    // v1.20.6: FIX — faltava normalizar as datas p/ 'YYYY-MM-DD' antes de mandar ao frontend.
    // O driver pode devolver com timestamp ("...T00:00:00.000Z"); sem isso, o front (que faz
    // data.split('-').reverse().join('/')) quebrava o formato de exibição.
    return { ...r,
      data_inicio: r.data_inicio ? _dStr(r.data_inicio) : null,
      data_vencimento: r.data_vencimento ? _dStr(r.data_vencimento) : null,
      status_calc: st, dias_restantes: dias };
  });
  if (status) lista = lista.filter(c => c.status_calc === status);
  const resumo = { total: rows.length, vigente: 0, vencendo: 0, vencido: 0, sem_data: 0 };
  rows.forEach(r => { resumo[_contratoStatus(r.data_vencimento)]++; });
  return { contratos: lista, resumo };
}
async function contratoDelete({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  await sql`DELETE FROM contratos_financeiros WHERE id = ${id}`;
  return { id, deletado: true };
}

// ─── IMPORTAÇÃO EM LOTE (v1.19) — planilha de Projetos, Marcos e Contratos ──
// O frontend lê o .xlsx no navegador (SheetJS) e manda as linhas já estruturadas;
// aqui só validamos, achamos/criamos o projeto por nome, e gravamos em lote.
async function marcosImportarPlanilha({ linhas = [] } = {}) {
  if (!linhas.length) throw new Error('Nenhuma linha para importar');
  const sql = await getSql();
  const projetosCache = {};
  const resultado = { marcos_criados: 0, projetos_criados: [], erros: [] };
  for (const l of linhas) {
    try {
      if (!l.projeto || !l.marco) { resultado.erros.push({ linha: l, erro: 'projeto ou marco vazio' }); continue; }
      const nomeProj = String(l.projeto).trim();
      let projId = projetosCache[nomeProj.toLowerCase()];
      if (!projId) {
        const achado = await sql`SELECT id FROM projetos_financeiros WHERE LOWER(nome) = ${nomeProj.toLowerCase()} LIMIT 1`;
        if (achado.length) projId = achado[0].id;
        else {
          projId = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          await sql`INSERT INTO projetos_financeiros (id, nome, gerente_projeto_nome, status, atualizado_em)
            VALUES (${projId}, ${nomeProj}, ${l.gp_responsavel || null}, 'ativo', NOW())`;
          resultado.projetos_criados.push(nomeProj);
        }
        projetosCache[nomeProj.toLowerCase()] = projId;
      }
      const marcoId = `mar_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const dataEntrega = l.data_solicitacao || l.data_pagamento || _hojeBR();
      const semDataOriginal = !l.data_solicitacao;
      // v3.109: só "pago" conclui; o resto entra em "Aguardando entrega" (antes virava 'aguardando_pagamento', que não é coluna — e ia para concluído no reinício)
      // v3.233: "não pago" / "pagamento pendente" não concluem (antes qualquer texto com "pago" virava concluído)
      const stTxt = String(l.status || '').toLowerCase();
      const ehPago = /\bpag[oa]\b|\bquitad|\brecebid/.test(stTxt) && !/n[aã]o\s+(pag|receb|quit)|pendente|a\s+pagar|parcial/.test(stTxt);
      const statusKanban = ehPago ? 'concluido' : /fatur|nf emitida|nota emitida|termo/i.test(l.status || '') ? 'termo_pronto' : 'aguardando_entrega';
      const obs = [l.observacoes, semDataOriginal ? 'Data de entrega não informada na planilha original — ajuste se necessário.' : null, l.gp_responsavel ? 'GP: ' + l.gp_responsavel : null].filter(Boolean).join(' · ');
      // v3.233: reimportar a mesma planilha não duplica — mesmo projeto + descrição + valor (+ data, quando informada)
      const dup = await sql`SELECT id FROM projetos_marcos WHERE projeto_id = ${projId} AND LOWER(TRIM(descricao)) = ${String(l.marco).trim().toLowerCase()}
        AND ROUND(COALESCE(valor, 0)::numeric, 2) = ROUND(${num(l.valor)}::numeric, 2) AND (${semDataOriginal} OR data_entrega = ${dataEntrega}::date) LIMIT 1`;
      if (dup.length) { resultado.repetidos = (resultado.repetidos || 0) + 1; continue; }
      await sql`INSERT INTO projetos_marcos (id, projeto_id, descricao, data_entrega, valor, status_kanban, data_pagamento, observacoes, atualizado_em)
        VALUES (${marcoId}, ${projId}, ${String(l.marco).trim()}, ${dataEntrega}, ${num(l.valor)}, ${statusKanban}, ${ehPago ? (l.data_pagamento || null) : null}, ${obs || null}, NOW())`;
      resultado.marcos_criados++;
    } catch (e) { resultado.erros.push({ linha: l, erro: e.message }); }
  }
  console.log(`[Financeiro] Importação de marcos: ${resultado.marcos_criados} criados, ${resultado.projetos_criados.length} projeto(s) novo(s), ${resultado.erros.length} erro(s)`);
  return resultado;
}

async function contratosImportarPlanilha({ linhas = [] } = {}) {
  if (!linhas.length) throw new Error('Nenhuma linha para importar');
  const sql = await getSql();
  const resultado = { contratos_criados: 0, erros: [] };
  for (const l of linhas) {
    try {
      if (!l.numero_contrato) { resultado.erros.push({ linha: l, erro: 'número do contrato vazio' }); continue; }
      let projId = null;
      if (l.projeto) { const achado = await sql`SELECT id FROM projetos_financeiros WHERE LOWER(nome) = ${String(l.projeto).trim().toLowerCase()} LIMIT 1`; if (achado.length) projId = achado[0].id; }
      const ja = await sql`SELECT id FROM contratos_financeiros WHERE LOWER(TRIM(numero_contrato)) = ${String(l.numero_contrato).trim().toLowerCase()} LIMIT 1`;
      if (ja.length) { resultado.repetidos = (resultado.repetidos || 0) + 1; continue; } // v3.233: reimportação não duplica o contrato
      const id = `ctr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await sql`INSERT INTO contratos_financeiros (id, numero_contrato, projeto, projeto_id, data_inicio, data_vencimento, prazo_meses, prazo_texto, atualizado_em)
        VALUES (${id}, ${String(l.numero_contrato).trim()}, ${l.projeto || null}, ${projId}, ${l.data_inicio || null}, ${l.data_vencimento || null}, ${l.prazo_meses || null}, ${l.prazo_texto || null}, NOW())`;
      resultado.contratos_criados++;
    } catch (e) { resultado.erros.push({ linha: l, erro: e.message }); }
  }
  console.log(`[Financeiro] Importação de contratos: ${resultado.contratos_criados} criados, ${resultado.erros.length} erro(s)`);
  return resultado;
}

// ─── CRUD Marco ───────────────────────────────────────────────────────────
// v3.213: COPIAR MARCOS — cria marcos novos a partir de existentes (ex.: parcelas mensais de um projeto).
// Copia descrição, valor, % e observações; a data de entrega anda "intervalo" meses a cada cópia; o mês/ano escrito na
// descrição (out/2026, 10/2026, Outubro 2026) acompanha a nova data. A cópia nasce em "Aguardando entrega", sem NF,
// pagamento, termo ou previsão — e entra sozinha na Agenda de Receitas.
const _MESES_EXT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function _marcoDescNova(desc, de, para) {
  if (!de || !para || de === para) return desc;
  const [a1, m1] = de.split('-').map(Number), [a2, m2] = para.split('-').map(Number); let mudou = false, t = String(desc || '');
  const cap = (orig, novo) => orig[0] === orig[0].toUpperCase() ? (orig === orig.toUpperCase() ? novo.toUpperCase() : novo[0].toUpperCase() + novo.slice(1)) : novo;
  t = t.replace(new RegExp('\\b(' + _MESES_EXT[m1 - 1] + ')(\\s*(?:de\\s*|/\\s*)?)(' + a1 + ')\\b', 'i'), (x, mm, sep) => { mudou = true; return cap(mm, _MESES_EXT[m2 - 1]) + sep + a2; });
  if (!mudou) t = t.replace(new RegExp('\\b(' + _MESES_PT[m1 - 1] + ')(\\s*[/\\-]\\s*)(' + a1 + '|' + String(a1).slice(2) + ')\\b', 'i'), (x, mm, sep, aa) => { mudou = true; return cap(mm, _MESES_PT[m2 - 1]) + sep + (aa.length === 2 ? String(a2).slice(2) : a2); });
  if (!mudou) t = t.replace(new RegExp('\\b0?' + m1 + '([/\\-])(' + a1 + '|' + String(a1).slice(2) + ')\\b'), (x, sep, aa) => { mudou = true; return String(m2).padStart(2, '0') + sep + (aa.length === 2 ? String(a2).slice(2) : a2); });
  if (!mudou) t = t.replace(new RegExp('\\b' + a1 + '-0?' + m1 + '\\b'), () => { mudou = true; return a2 + '-' + String(m2).padStart(2, '0'); });
  return mudou ? t : t + ' · ' + _MESES_PT[m2 - 1] + '/' + a2;
}
async function marcoCopiar({ ids = [], copias = 1, intervalo_meses = 1, projeto_destino = null, data_inicial = null } = {}) {
  const lista = [...new Set((Array.isArray(ids) ? ids : [ids]).map(String))].filter(Boolean).slice(0, 50);
  if (!lista.length) throw new Error('Selecione ao menos um marco');
  const n = Math.max(1, Math.min(36, parseInt(copias) || 1)), passo = Math.max(0, Math.min(24, parseInt(intervalo_meses) || 0));
  const sql = await getSql();
  const origem = await sql`SELECT * FROM projetos_marcos WHERE id = ANY(${lista})`;
  if (!origem.length) throw new Error('Marcos não encontrados');
  if (projeto_destino) { const pd = await sql`SELECT id FROM projetos_financeiros WHERE id = ${projeto_destino}`; if (!pd.length) throw new Error('Projeto de destino não encontrado'); }
  const criados = [];
  for (const m of origem.sort((a, b) => _dStr(a.data_entrega).localeCompare(_dStr(b.data_entrega)))) {
    const base = _dStr(m.data_entrega) || _hojeBR();
    for (let k = 1; k <= n; k++) {
      // data_inicial (opcional) = data da 1ª cópia; senão, data do original + passo × k meses
      const data = /^\d{4}-\d{2}-\d{2}$/.test(data_inicial || '') ? _addMesesData(data_inicial, passo * (k - 1)) : _addMesesData(base, passo * k);
      const id = `mar_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const desc = _marcoDescNova(m.descricao, base.substring(0, 7), data.substring(0, 7)) + (passo === 0 && !data_inicial ? ' (cópia' + (n > 1 ? ' ' + k : '') + ')' : '');
      await sql`INSERT INTO projetos_marcos (id, projeto_id, descricao, data_entrega, percentual, valor, nota_fiscal, data_pagamento, status_kanban, observacoes, atualizado_em)
        VALUES (${id}, ${projeto_destino || m.projeto_id}, ${desc.substring(0, 300)}, ${data}, ${m.percentual ?? null}, ${m.valor}, ${null}, ${null}, 'aguardando_entrega', ${m.observacoes || null}, NOW())`;
      criados.push({ id, origem_id: m.id, descricao: desc, data_entrega: data, valor: num(m.valor) });
    }
  }
  try { _rpCache.v = null; } catch (_) {}
  return { criados, total: criados.length, valor_total: round(criados.reduce((s, c) => s + c.valor, 0)) };
}
async function marcoSave(p = {}) {
  if (!p.projeto_id) throw new Error('projeto_id obrigatório');
  if (!p.descricao) throw new Error('descricao obrigatória');
  if (!p.data_entrega) throw new Error('data_entrega obrigatória');
  if (p.valor == null) throw new Error('valor obrigatório');

  const sql = await getSql();
  const id = p.id || `mar_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const isNovo = !p.id;
  await sql`INSERT INTO projetos_marcos
    (id, projeto_id, descricao, data_entrega, percentual, valor,
     nota_fiscal, data_pagamento, status_kanban, observacoes, atualizado_em)
    VALUES (${id}, ${p.projeto_id}, ${p.descricao}, ${p.data_entrega},
            ${p.percentual || null}, ${p.valor}, ${p.nota_fiscal || null},
            ${p.data_pagamento || null}, ${p.status_kanban || 'aguardando_entrega'},
            ${p.observacoes || null}, NOW())
    ON CONFLICT (id) DO UPDATE SET
      descricao=EXCLUDED.descricao, data_entrega=EXCLUDED.data_entrega,
      percentual=EXCLUDED.percentual, valor=EXCLUDED.valor,
      nota_fiscal=EXCLUDED.nota_fiscal, data_pagamento=EXCLUDED.data_pagamento,
      observacoes=EXCLUDED.observacoes, atualizado_em=NOW()`;
  if (isNovo) await logMarco(sql, id, 'criado', null, p.status_kanban || 'aguardando_entrega', `Marco criado: ${p.descricao}`, p.ator);
  // v1.20.6: verificação de gravação — relê a linha e confere se a data realmente persistiu.
  // Se não bateu, isso vira um ERRO VISÍVEL na hora (em vez de sumir silenciosamente).
  const conf = await sql`SELECT data_entrega, data_pagamento FROM projetos_marcos WHERE id = ${id}`;
  const gravouEntrega = conf[0] && conf[0].data_entrega ? String(conf[0].data_entrega).split('T')[0] : null;
  if (gravouEntrega !== p.data_entrega) {
    throw new Error(`A data de entrega não foi gravada corretamente (enviado: ${p.data_entrega}, no banco: ${gravouEntrega || 'vazio'}). Tente salvar novamente; se persistir, avise o suporte.`);
  }
  return { id, data_entrega_confirmada: gravouEntrega, data_pagamento_confirmada: conf[0]?.data_pagamento ? String(conf[0].data_pagamento).split('T')[0] : null };
}

async function marcoList({ projeto_id, status_kanban } = {}) {
  const sql = await getSql();
  let rows;
  if (projeto_id && status_kanban) {
    rows = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente AS projeto_cliente,
                            p.gerente_projeto_nome, p.gerente_projeto_email,
                            p.cliente_responsavel_nome, p.cliente_responsavel_email,
                            p.financeiro_email
      FROM projetos_marcos m
      JOIN projetos_financeiros p ON p.id = m.projeto_id
      WHERE m.projeto_id = ${projeto_id} AND m.status_kanban = ${status_kanban}
      ORDER BY m.data_entrega ASC`;
  } else if (projeto_id) {
    rows = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente AS projeto_cliente,
                            p.gerente_projeto_nome, p.gerente_projeto_email,
                            p.cliente_responsavel_nome, p.cliente_responsavel_email,
                            p.financeiro_email
      FROM projetos_marcos m
      JOIN projetos_financeiros p ON p.id = m.projeto_id
      WHERE m.projeto_id = ${projeto_id} ORDER BY m.data_entrega ASC`;
  } else {
    rows = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente AS projeto_cliente,
                            p.gerente_projeto_nome, p.gerente_projeto_email,
                            p.cliente_responsavel_nome, p.cliente_responsavel_email,
                            p.financeiro_email
      FROM projetos_marcos m
      JOIN projetos_financeiros p ON p.id = m.projeto_id
      ORDER BY m.data_entrega ASC`;
  }
  return {
    marcos: rows.map(r => ({
      ...r,
      valor: parseFloat(r.valor),
      percentual: r.percentual ? parseFloat(r.percentual) : null,
      data_entrega: r.data_entrega ? String(r.data_entrega).split('T')[0] : null,
      data_pagamento: r.data_pagamento ? String(r.data_pagamento).split('T')[0] : null,
      arquivo_termo_base64: undefined, // remover do payload (pode ser grande)
      tem_termo: !!r.arquivo_termo_base64 || !!r.arquivo_termo_url,
    })),
  };
}

async function marcoGet({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  const r = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente AS projeto_cliente,
                              p.gerente_projeto_nome, p.gerente_projeto_email,
                              p.cliente_responsavel_nome, p.cliente_responsavel_email,
                              p.financeiro_email
    FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
    WHERE m.id = ${id}`;
  if (!r[0]) return { marco: null };
  const logs = await sql`SELECT * FROM projetos_marcos_log WHERE marco_id = ${id} ORDER BY criado_em DESC LIMIT 100`;
  return {
    marco: {
      ...r[0],
      valor: parseFloat(r[0].valor),
      percentual: r[0].percentual ? parseFloat(r[0].percentual) : null,
      data_entrega: r[0].data_entrega ? String(r[0].data_entrega).split('T')[0] : null,
      data_pagamento: r[0].data_pagamento ? String(r[0].data_pagamento).split('T')[0] : null,
      tem_termo: !!r[0].arquivo_termo_base64 || !!r[0].arquivo_termo_url,
    },
    logs,
  };
}

async function marcoDelete({ id } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  await sql`DELETE FROM projetos_marcos WHERE id = ${id}`;
  return { id, deletado: true };
}

// ─── Movimentar status do kanban ──────────────────────────────────────────
async function marcoMoverStatus({ id, novo_status, ator, observacao } = {}) {
  if (!id || !novo_status) throw new Error('id e novo_status obrigatórios');
  if (!KANBAN_COLUNAS.includes(novo_status)) {
    throw new Error(`status inválido. Permitidos: ${KANBAN_COLUNAS.join(', ')}`);
  }

  const sql = await getSql();
  // v3.233: junta o projeto — o e-mail "aprovado pelo GP" saía com "Projeto: undefined" e sem o e-mail do financeiro do projeto
  const r = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente, p.financeiro_email FROM projetos_marcos m LEFT JOIN projetos_financeiros p ON p.id = m.projeto_id WHERE m.id = ${id}`;
  if (!r[0]) throw new Error('marco não encontrado');
  const marco = r[0];
  const statusAnt = marco.status_kanban;
  if (statusAnt === novo_status) return { id, status_kanban: novo_status, mudou: false };

  // Carimbos de tempo por etapa
  const sets = { status_kanban: novo_status, atualizado_em: new Date() };
  if (novo_status === 'aprovado_gp')          { sets.gp_aprovado_em = new Date(); sets.gp_aprovado_por = ator || null; }
  if (novo_status === 'elaborando_termo')     { sets.fin_termo_iniciado_em = new Date(); }
  if (novo_status === 'termo_pronto')         { sets.fin_termo_pronto_em = new Date(); }
  if (novo_status === 'concluido')            { sets.concluido_em = new Date(); }

  // Update dinâmico
  if (novo_status === 'aprovado_gp') {
    await sql`UPDATE projetos_marcos
      SET status_kanban=${novo_status}, gp_aprovado_em=NOW(), gp_aprovado_por=${ator || null}, atualizado_em=NOW()
      WHERE id=${id}`;
    // NOTIFICA FINANCEIRO
    await emailEnviar({
      sql,
      marco_id: id,
      to: marco.financeiro_email || (await getFinanceiroEmail(sql, marco.projeto_id)),
      tipo: 'notifica_financeiro_apos_gp',
      assunto: `[Atlantyx] Marco aprovado pelo GP — ${marco.descricao}`,
      corpo: emailTplFinanceiroAposGP(marco, ator),
    });
  } else if (novo_status === 'termo_pronto') {
    await sql`UPDATE projetos_marcos
      SET status_kanban=${novo_status}, fin_termo_pronto_em=NOW(), atualizado_em=NOW()
      WHERE id=${id}`;
  } else if (novo_status === 'concluido') {
    await sql`UPDATE projetos_marcos
      SET status_kanban=${novo_status}, concluido_em=NOW(), atualizado_em=NOW()
      WHERE id=${id}`;
  } else if (novo_status === 'elaborando_termo') {
    await sql`UPDATE projetos_marcos
      SET status_kanban=${novo_status}, fin_termo_iniciado_em=NOW(), atualizado_em=NOW()
      WHERE id=${id}`;
  } else {
    await sql`UPDATE projetos_marcos
      SET status_kanban=${novo_status}, atualizado_em=NOW()
      WHERE id=${id}`;
  }

  await logMarco(sql, id, 'status_mudou', statusAnt, novo_status, observacao || `movido de ${statusAnt} para ${novo_status}`, ator);
  return { id, status_kanban: novo_status, mudou: true };
}

async function getFinanceiroEmail(sql, projeto_id) {
  const r = await sql`SELECT financeiro_email FROM projetos_financeiros WHERE id = ${projeto_id}`;
  return r[0]?.financeiro_email || process.env.FINANCEIRO_EMAIL || null;
}

// ─── Upload do Termo ──────────────────────────────────────────────────────
async function marcoUploadTermo({ id, nome_arquivo, base64, mime } = {}) {
  if (!id) throw new Error('id obrigatório');
  if (!base64) throw new Error('base64 obrigatório');
  if (base64.length > 10 * 1024 * 1024) throw new Error('arquivo > 10MB');

  const sql = await getSql();
  await sql`UPDATE projetos_marcos
    SET arquivo_termo_base64=${base64}, arquivo_termo_nome=${nome_arquivo || 'termo.pdf'},
        atualizado_em=NOW()
    WHERE id=${id}`;
  await logMarco(sql, id, 'termo_upload', null, null, `Termo carregado: ${nome_arquivo}`, null);
  return { id, upload_ok: true };
}

// ─── Enviar termo para cliente (e mover para aguardando_cliente) ─────────
async function marcoEnviarTermo({ id, mensagem_extra } = {}) {
  if (!id) throw new Error('id obrigatório');
  const sql = await getSql();
  const r = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente_responsavel_nome,
                              p.cliente_responsavel_email, p.financeiro_email
    FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
    WHERE m.id = ${id}`;
  if (!r[0]) throw new Error('marco não encontrado');
  const marco = r[0];

  if (!marco.cliente_responsavel_email) {
    throw new Error('Projeto sem email do responsável do cliente cadastrado');
  }
  if (!marco.arquivo_termo_base64) {
    throw new Error('Faça upload do termo antes de enviar');
  }

  const ev = await emailEnviar({
    sql,
    marco_id: id,
    to: marco.cliente_responsavel_email,
    cc: marco.financeiro_email,
    tipo: 'termo_para_cliente',
    assunto: `[Atlantyx] Termo para sua aprovação — ${marco.projeto_nome} — ${marco.descricao}`,
    corpo: emailTplTermoCliente(marco, mensagem_extra),
    anexo_base64: marco.arquivo_termo_base64,
    anexo_nome: marco.arquivo_termo_nome || 'termo.pdf',
  });
  if (!ev.ok) throw new Error('O e-mail com o termo não saiu (' + ev.status + ') — o marco não foi marcado como enviado.');

  await sql`UPDATE projetos_marcos
    SET status_kanban='termo_pronto', termo_enviado_cliente_em=NOW(), atualizado_em=NOW()
    WHERE id=${id}`; // v3.109: continua em "Termo pronto" (marcado como enviado) — 'aguardando_cliente' não é coluna e o marco sumia do quadro

  await logMarco(sql, id, 'termo_enviado', 'termo_pronto', 'termo_pronto',
                 `Termo enviado para ${marco.cliente_responsavel_email}`, 'sistema');
  return { id, enviado: true, para: marco.cliente_responsavel_email };
}

// ─── Logs do marco ────────────────────────────────────────────────────────
async function marcoLog({ marco_id } = {}) {
  if (!marco_id) throw new Error('marco_id obrigatório');
  const sql = await getSql();
  const rows = await sql`SELECT * FROM projetos_marcos_log
    WHERE marco_id = ${marco_id} ORDER BY criado_em DESC LIMIT 200`;
  return { logs: rows };
}

async function logMarco(sql, marco_id, tipo, de, para, descricao, ator, email_destino, email_status, payload) {
  const id = `mlog_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await sql`INSERT INTO projetos_marcos_log
    (id, marco_id, tipo, de_status, para_status, descricao, ator, email_destino, email_status, payload)
    VALUES (${id}, ${marco_id}, ${tipo}, ${de || null}, ${para || null},
            ${descricao || null}, ${ator || null}, ${email_destino || null},
            ${email_status || null}, ${payload ? JSON.stringify(payload) : null})`;
}

// ─── Kanban: agregação por coluna ─────────────────────────────────────────
// v3.245: liga os marcos marcados ao termo gerado (Gerar termo) — kv 'fin:marco_termo' { <marco_id>: { termo_id, numero, em } }
async function marcosVincularTermo({ ids = [], termo_id, numero } = {}) {
  ids = (Array.isArray(ids) ? ids : []).map(String).filter(Boolean).slice(0, 200);
  if (!ids.length || !termo_id) throw new Error('ids e termo_id obrigatórios');
  const sql = await getSql();
  let m = {}; try { const kv = await sql`SELECT value FROM kv_store WHERE key = 'fin:marco_termo'`; m = (typeof kv[0]?.value === 'string' ? JSON.parse(kv[0].value) : kv[0]?.value) || {}; } catch (_) {}
  const em = new Date().toISOString();
  for (const id of ids) m[id] = { termo_id: String(termo_id), numero: numero ? String(numero).slice(0, 40) : null, em };
  await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('fin:marco_termo', ${JSON.stringify(m)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
  for (const id of ids) { try { await sql`INSERT INTO projetos_marcos_log (id, marco_id, tipo, descricao, ator, criado_em) VALUES (${'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)}, ${id}, 'termo', ${'Termo ' + (numero || termo_id) + ' gerado a partir deste marco'}, ${'Financeiro'}, NOW())`; } catch (_) {} }
  return { vinculados: ids.length };
}

// v3.432: na Agenda de Receitas — "este marco já está no termo N": liga à mão; o marco sai e vale o termo (ou a fatura dele)
async function marcoLigarTermo({ marco_id, numero } = {}) {
  const mid = String(marco_id || '').replace(/^mrc_/, ''), n = String(numero || '').trim(); if (!mid || !n) throw Object.assign(new Error('marco e nº do termo obrigatórios'), { status: 400 });
  const sql = await getSql(); const t = (await sql`SELECT id, numero_termo FROM termos_faturamento WHERE TRIM(numero_termo) = ${n} AND COALESCE(status,'') <> 'cancelado' ORDER BY criado_em DESC LIMIT 1`)[0];
  if (!t) throw new Error('Termo ' + n + ' não encontrado no Kanban de Faturamento');
  const r = await marcosVincularTermo({ ids: [mid], termo_id: t.id, numero: t.numero_termo }); _rpCache.v = null; return { ...r, termo_id: t.id, numero: t.numero_termo };
}
// v3.436: desfaz a saída de um marco — ligação manual (→ Termo) ou casamento automático errado ("não é deste termo")
async function marcoDesligarTermo({ marco_id, termo_id } = {}) {
  const mid = String(marco_id || '').replace(/^mrc_/, ''); if (!mid) throw Object.assign(new Error('marco obrigatório'), { status: 400 });
  const sql = await getSql(); let m = {}; try { const kv = await sql`SELECT value FROM kv_store WHERE key = 'fin:marco_termo'`; m = (typeof kv[0]?.value === 'string' ? JSON.parse(kv[0].value) : kv[0]?.value) || {}; } catch (_) {}
  let desligou = false; if (m[mid]) { delete m[mid]; desligou = true; await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('fin:marco_termo', ${JSON.stringify(m)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`; }
  if (termo_id) { const n = (await _kvFin2('fin:marco_termo_nao')) || {}; n[mid] = [...new Set([...(n[mid] || []), String(termo_id)])]; await _kvFin2('fin:marco_termo_nao', n); }
  _rpCache.v = null; return { marco_id: mid, desligou, nao_casar_com: termo_id || null };
}
async function marcosKanban({ projeto_id } = {}) {
  const sql = await getSql();
  const rows = projeto_id
    ? await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente AS projeto_cliente,
                       p.gerente_projeto_nome, p.gerente_projeto_email,
                       p.cliente_responsavel_nome, p.cliente_responsavel_email,
                       p.financeiro_email
        FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
        WHERE m.projeto_id = ${projeto_id}
        ORDER BY m.data_entrega ASC`
    : await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente AS projeto_cliente,
                       p.gerente_projeto_nome, p.gerente_projeto_email,
                       p.cliente_responsavel_nome, p.cliente_responsavel_email,
                       p.financeiro_email
        FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
        WHERE COALESCE(p.status, 'ativo') NOT IN ('cancelado', 'encerrado', 'inativo') -- v3.113: projeto cancelado/encerrado não conta "em fluxo"
        ORDER BY m.data_entrega ASC`;

  let _vinc = {}; try { const kv = await sql`SELECT value FROM kv_store WHERE key = 'fin:marco_termo'`; _vinc = (typeof kv[0]?.value === 'string' ? JSON.parse(kv[0].value) : kv[0]?.value) || {}; } catch (_) {} // v3.245
  const colunas = {};
  for (const c of KANBAN_COLUNAS) {
    colunas[c] = { label: KANBAN_LABEL[c].label, cor: KANBAN_LABEL[c].cor, marcos: [] };
  }
  for (const r of rows) {
    const m = {
      ...r,
      valor: parseFloat(r.valor),
      percentual: r.percentual ? parseFloat(r.percentual) : null,
      data_entrega: r.data_entrega ? String(r.data_entrega).split('T')[0] : null,
      data_pagamento: r.data_pagamento ? String(r.data_pagamento).split('T')[0] : null,
      tem_termo: !!r.arquivo_termo_base64,
      termo_gerado: _vinc[r.id] || null, // v3.245: termo gerado a partir deste marco (Gerar termo)
      do_maestro: String(r.id).startsWith('mk_dash_'),
    };
    delete m.arquivo_termo_base64;
    if (colunas[r.status_kanban]) colunas[r.status_kanban].marcos.push(m);
  }

  // Totalizadores por coluna
  for (const c of Object.keys(colunas)) {
    colunas[c].total_count = colunas[c].marcos.length;
    colunas[c].total_valor = round(colunas[c].marcos.reduce((s, m) => s + m.valor, 0));
  }

  return { colunas, ordem: KANBAN_COLUNAS };
}

// ═══════════════════════════════════════════════════════════════════════════
// 14. ALERTAS POR EMAIL (CRON)
// ═══════════════════════════════════════════════════════════════════════════
//
// Disparado por GET /api/financeiro?action=marcos_processar_alertas com
// Authorization: Bearer ${CRON_SECRET}
// Ou via Vercel Cron (vercel.json):
//   { "crons": [{ "path": "/api/financeiro?action=marcos_processar_alertas", "schedule": "0 9 * * *" }] }

const _MAX_LEMBRETES_CLIENTE = 5;
async function marcosProcessarAlertas() {
  // v2.95: fecha no QuickBooks as estimativas de previsão de marcos que já foram faturados/concluídos
  try { const sql0 = await getSql(); const n = (await sql0`SELECT COUNT(*)::int AS n FROM projetos_marcos WHERE previsao_qb_estimate_id IS NOT NULL
      AND (status_kanban = 'concluido' OR data_pagamento IS NOT NULL OR COALESCE(TRIM(nota_fiscal), '') <> '')`)[0]?.n;
    if (n && qbConfigurado()) { const tk = await qbToken(); const rows = await sql0`SELECT id, previsao_qb_estimate_id FROM projetos_marcos WHERE previsao_qb_estimate_id IS NOT NULL
      AND (status_kanban = 'concluido' OR data_pagamento IS NOT NULL OR COALESCE(TRIM(nota_fiscal), '') <> '')`;
      for (const r of rows) { try { await _qbFecharEstimativa(r.previsao_qb_estimate_id, tk); } catch (_) {}
        await sql0`UPDATE projetos_marcos SET previsao_qb_estimate_id = NULL, previsao_qb_doc = NULL, previsao_mes = NULL, previsao_recebimento = NULL WHERE id = ${r.id}`; } } }
  catch (e) { console.warn('[marcos previsão] fechar faturados:', e.message); }

  const sql = await getSql();
  const hoje = new Date();
  const hojeStr = hoje.toISOString().split('T')[0];
  const stats = { gp_avisos: 0, cliente_lembretes: 0, fin_lembretes: 0, erros: [] };

  // ── A. AVISO 10 DIAS ANTES PARA GP ────────────────────────────────────
  // Pega marcos em 'aguardando_entrega' com entrega em ≤ 10 dias e sem aviso enviado
  const limite10dias = new Date(hoje.getTime() + 10 * 86400 * 1000).toISOString().split('T')[0];
  const paraGP = await sql`SELECT m.*, p.nome AS projeto_nome, p.cliente,
                                  p.gerente_projeto_nome, p.gerente_projeto_email,
                                  p.financeiro_email
    FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
    WHERE COALESCE(p.status, 'ativo') NOT IN ('cancelado', 'encerrado', 'inativo') AND m.status_kanban = 'aguardando_entrega'
      AND m.data_entrega <= ${limite10dias}::date
      AND m.gp_liberacao_aviso_em IS NULL AND m.data_pagamento IS NULL AND COALESCE(TRIM(m.nota_fiscal), '') = ''`; // v3.233: projeto encerrado/cancelado e marco já faturado não geram aviso

  for (const marco of paraGP) {
    try {
      if (!marco.gerente_projeto_email) {
        stats.erros.push(`Marco ${marco.id}: sem email do GP`);
        continue;
      }
      const diasParaEntrega = Math.ceil((new Date(marco.data_entrega) - hoje) / 86400000);
      const ev = await emailEnviar({
        sql,
        marco_id: marco.id,
        to: marco.gerente_projeto_email,
        cc: marco.financeiro_email,
        tipo: 'aviso_gp_10dias',
        assunto: `[Atlantyx] Marco em ${diasParaEntrega} dias — sua liberação é necessária — ${marco.descricao}`,
        corpo: emailTplGP10dias(marco, diasParaEntrega),
      });
      if (!ev.ok) { stats.erros.push(`Marco ${marco.id} GP: e-mail não saiu (${ev.status}) — tenta de novo no próximo ciclo`); continue; }
      // Move para 'liberacao_gp' e marca o carimbo
      await sql`UPDATE projetos_marcos
        SET status_kanban='liberacao_gp', gp_liberacao_aviso_em=NOW(), atualizado_em=NOW()
        WHERE id=${marco.id}`;
      await logMarco(sql, marco.id, 'aviso_enviado', 'aguardando_entrega', 'liberacao_gp',
                     `Aviso 10 dias enviado para GP (${marco.gerente_projeto_email})`,
                     'cron', marco.gerente_projeto_email);
      stats.gp_avisos++;
    } catch (e) { stats.erros.push(`Marco ${marco.id} GP: ${e.message}`); }
  }

  // ── B. LEMBRETE A CADA 3 DIAS PRO CLIENTE (status: aguardando_cliente) ──
  const limite3dias = new Date(hoje.getTime() - 3 * 86400 * 1000 + 2 * 3600 * 1000).toISOString(); // v3.237: folga de 2 h — o carimbo é gravado segundos depois do início e a cadência de 3 dias virava 4
  const paraCliente = await sql`SELECT m.*, p.nome AS projeto_nome,
                                       p.cliente_responsavel_nome, p.cliente_responsavel_email,
                                       p.financeiro_email
    FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
    WHERE COALESCE(p.status, 'ativo') NOT IN ('cancelado', 'encerrado', 'inativo') AND (m.status_kanban = 'aguardando_cliente' OR (m.status_kanban = 'termo_pronto' AND m.termo_enviado_cliente_em IS NOT NULL))
      AND (m.cliente_ultimo_lembrete_em IS NULL OR m.cliente_ultimo_lembrete_em < ${limite3dias}::timestamptz)`;

  for (const marco of paraCliente) {
    try {
      if (!marco.cliente_responsavel_email) {
        stats.erros.push(`Marco ${marco.id}: sem email do cliente`);
        continue;
      }
      const tentativa = (marco.cliente_lembretes_count || 0) + 1;
      // v3.233: no máximo 5 lembretes automáticos ao cliente (antes seguia a cada 3 dias para sempre)
      if (tentativa > _MAX_LEMBRETES_CLIENTE) { stats.cliente_limite = (stats.cliente_limite || 0) + 1; continue; }
      const ev = await emailEnviar({
        sql,
        marco_id: marco.id,
        to: marco.cliente_responsavel_email,
        cc: marco.financeiro_email,
        tipo: 'lembrete_cliente',
        assunto: `[Atlantyx] Lembrete: termo aguardando sua aprovação — ${marco.projeto_nome}`,
        corpo: emailTplLembreteCliente(marco, tentativa),
      });
      if (!ev.ok) { stats.erros.push(`Marco ${marco.id} cliente: e-mail não saiu (${ev.status})`); continue; }
      await sql`UPDATE projetos_marcos
        SET cliente_ultimo_lembrete_em=NOW(), cliente_lembretes_count=${tentativa}, atualizado_em=NOW()
        WHERE id=${marco.id}`;
      await logMarco(sql, marco.id, 'lembrete_cliente', null, null,
                     `Lembrete #${tentativa} enviado ao cliente`, 'cron', marco.cliente_responsavel_email);
      stats.cliente_lembretes++;
    } catch (e) { stats.erros.push(`Marco ${marco.id} cliente: ${e.message}`); }
  }

  // ── C. LEMBRETE A CADA 3 DIAS PRO FINANCEIRO (nf_emitida → aguardando_pagamento) ──
  const paraFin = await sql`SELECT m.*, p.nome AS projeto_nome,
                                   p.gerente_projeto_email, p.financeiro_email
    FROM projetos_marcos m JOIN projetos_financeiros p ON p.id = m.projeto_id
    WHERE COALESCE(p.status, 'ativo') NOT IN ('cancelado', 'encerrado', 'inativo') AND m.status_kanban IN ('nf_emitida', 'aguardando_pagamento')
      AND (m.fin_ultimo_lembrete_em IS NULL OR m.fin_ultimo_lembrete_em < ${limite3dias}::timestamptz)`;

  for (const marco of paraFin) {
    try {
      const finEmail = marco.financeiro_email || process.env.FINANCEIRO_EMAIL;
      if (!finEmail) { stats.erros.push(`Marco ${marco.id}: sem email do financeiro`); continue; }
      const tentativa = (marco.fin_lembretes_count || 0) + 1;
      const ev = await emailEnviar({
        sql,
        marco_id: marco.id,
        to: finEmail,
        tipo: 'lembrete_financeiro',
        assunto: `[Atlantyx] Lembrete: confirmar pagamento — ${marco.projeto_nome} — ${marco.descricao}`,
        corpo: emailTplLembreteFinanceiro(marco, tentativa),
      });
      if (!ev.ok) { stats.erros.push(`Marco ${marco.id} financeiro: e-mail não saiu (${ev.status})`); continue; }
      // Se ainda está em nf_emitida, move pra aguardando_pagamento
      if (marco.status_kanban === 'nf_emitida') {
        await sql`UPDATE projetos_marcos
          SET status_kanban='aguardando_pagamento',
              fin_ultimo_lembrete_em=NOW(), fin_lembretes_count=${tentativa}, atualizado_em=NOW()
          WHERE id=${marco.id}`;
        await logMarco(sql, marco.id, 'lembrete_financeiro', 'nf_emitida', 'aguardando_pagamento',
                       `Lembrete financeiro #${tentativa} + mudança automática de status`, 'cron', finEmail);
      } else {
        await sql`UPDATE projetos_marcos
          SET fin_ultimo_lembrete_em=NOW(), fin_lembretes_count=${tentativa}, atualizado_em=NOW()
          WHERE id=${marco.id}`;
        await logMarco(sql, marco.id, 'lembrete_financeiro', null, null,
                       `Lembrete financeiro #${tentativa}`, 'cron', finEmail);
      }
      stats.fin_lembretes++;
    } catch (e) { stats.erros.push(`Marco ${marco.id} financeiro: ${e.message}`); }
  }

  return {
    executado_em: new Date().toISOString(),
    ...stats,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 15. ENVIO DE EMAILS (via Gmail API se configurado, senão Resend, senão webhook custom)
// ═══════════════════════════════════════════════════════════════════════════

async function emailEnviar({ sql, marco_id, to, cc, tipo, assunto, corpo, anexo_base64, anexo_nome }) {
  // v3.233: usa o mesmo envio do resto do sistema (SMTP do Gmail → Resend de reserva). Antes só tentava o Resend ou um
  // endpoint /api/gmail-send que não existe — sem RESEND_API_KEY o e-mail do marco 'falhava' em silêncio e o cron
  // seguia como se tivesse avisado (marcava o carimbo e mudava o status do marco).
  let status = 'tentando', providerUsed = 'nenhum';
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(to).trim())) status = 'erro: destinatário inválido';
  else {
    try {
      const para = [...new Set([to, cc].filter(x => x && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(x).trim())).map(x => String(x).trim()))];
      const anexos = anexo_base64 ? [{ filename: anexo_nome || 'arquivo.pdf', content: Buffer.from(String(anexo_base64).replace(/^data:[^,]*,/, ''), 'base64') }] : undefined;
      const r = await enviarEmailGmail({ para, assunto, html: corpo, remetente: 'Atlantyx · Faturamento', anexos });
      providerUsed = r.via || 'gmail'; status = r.rejeitados?.length && !(r.aceitos || []).length ? 'erro: destinatário rejeitado' : 'enviado';
    } catch (e) {
      if (process.env.EMAIL_WEBHOOK_URL) {
        try { providerUsed = 'webhook';
          const r = await fetch(process.env.EMAIL_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to, cc, subject: assunto, html: corpo, anexo_base64, anexo_nome }) });
          status = r.ok ? 'enviado' : `erro_${r.status}`;
        } catch (e2) { status = 'erro: ' + String(e2.message).substring(0, 100); }
      } else status = 'erro: ' + String(e.message).substring(0, 140);
    }
  }
  const ok = status === 'enviado';

  await logMarco(sql, marco_id, 'email', null, null,
                 `[${providerUsed}] ${tipo} para ${to}: ${status}`,
                 'sistema', to, status, { tipo, cc, has_anexo: !!anexo_base64 });
  if (!ok) console.warn('[marcos e-mail]', tipo, to, status);
  return { status, providerUsed, ok };
}

// ═══════════════════════════════════════════════════════════════════════════
// 16. TEMPLATES DE EMAIL
// ═══════════════════════════════════════════════════════════════════════════

// v3.233: dados do marco/projeto escapados nos e-mails (nome com "<" ou "&" quebrava o HTML) e data em dd/mm/aaaa
const _eH = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const _eDt = v => { const d = _dStr(v); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.split('-').reverse().join('/') : _eH(v || '-'); };
function emailTplGP10dias(m, dias) {
  const valor = parseFloat(m.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `
  <div style="font-family:Arial,sans-serif;max-width:600px;color:#333;">
    <h2 style="color:#1a3a8f;">Olá ${_eH(m.gerente_projeto_nome || 'Gerente')},</h2>
    <p>Faltam <strong>${dias} dia${dias === 1 ? '' : 's'}</strong> para a entrega do marco abaixo. Por favor revise e libere para o próximo passo:</p>
    <table style="border:1px solid #ddd;border-collapse:collapse;width:100%;margin:14px 0;">
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Projeto</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.projeto_nome || '-')}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Cliente</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.cliente || '-')}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Marco</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.descricao)}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Data de entrega</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eDt(m.data_entrega)}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Valor</strong></td><td style="padding:8px;border:1px solid #ddd;">R$ ${valor}</td></tr>
      ${m.percentual ? `<tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Percentual</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.percentual)}%</td></tr>` : ''}
    </table>
    <p>Acesse o Atlantyx OS para liberar este marco no Kanban Financeiro.</p>
    <p style="color:#666;font-size:12px;">Este é um aviso automático do Atlantyx OS.</p>
  </div>`;
}

function emailTplFinanceiroAposGP(m, ator) {
  const valor = parseFloat(m.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `
  <div style="font-family:Arial,sans-serif;max-width:600px;color:#333;">
    <h2 style="color:#22d3a3;">Marco aprovado pelo Gerente de Projeto</h2>
    <p>O marco abaixo foi liberado por <strong>${_eH(ator || 'GP')}</strong>. Por favor, prepare o termo de aceite:</p>
    <table style="border:1px solid #ddd;border-collapse:collapse;width:100%;margin:14px 0;">
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Projeto</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.projeto_nome || '-')}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Cliente</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.cliente || '-')}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Marco</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.descricao)}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Valor</strong></td><td style="padding:8px;border:1px solid #ddd;">R$ ${valor}</td></tr>
    </table>
    <p><strong>Próximos passos no Kanban Financeiro:</strong></p>
    <ol>
      <li>Mover para <em>Elaborando Termo</em></li>
      <li>Subir o arquivo do termo no marco</li>
      <li>Enviar para o cliente (sistema envia automaticamente)</li>
    </ol>
    <p style="color:#666;font-size:12px;">Atlantyx OS</p>
  </div>`;
}

function emailTplTermoCliente(m, mensagem) {
  const valor = parseFloat(m.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `
  <div style="font-family:Arial,sans-serif;max-width:600px;color:#333;">
    <h2 style="color:#1a3a8f;">Termo para sua aprovação</h2>
    <p>Olá ${_eH(m.cliente_responsavel_nome || '')},</p>
    <p>Segue em anexo o <strong>termo de aceite</strong> referente ao marco abaixo do projeto <strong>${_eH(m.projeto_nome || '-')}</strong>:</p>
    <table style="border:1px solid #ddd;border-collapse:collapse;width:100%;margin:14px 0;">
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Marco</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.descricao)}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Valor</strong></td><td style="padding:8px;border:1px solid #ddd;">R$ ${valor}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Data prevista</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eDt(m.data_entrega)}</td></tr>
    </table>
    ${mensagem ? `<p>${_eH(mensagem)}</p>` : ''}
    <p>Por favor, revise e nos retorne a aprovação para emitirmos a nota fiscal.</p>
    <p>Qualquer dúvida, estamos à disposição.</p>
    <p>Atenciosamente,<br/><strong>Atlantyx</strong></p>
  </div>`;
}

function emailTplLembreteCliente(m, tentativa) {
  return `
  <div style="font-family:Arial,sans-serif;max-width:600px;color:#333;">
    <h2 style="color:#f59e0b;">Lembrete: termo aguardando sua aprovação</h2>
    <p>Olá ${_eH(m.cliente_responsavel_nome || '')},</p>
    <p>Este é o <strong>lembrete nº ${tentativa}</strong> sobre o termo do marco <strong>${_eH(m.descricao)}</strong> do projeto <strong>${_eH(m.projeto_nome || '-')}</strong>, enviado em ${m.termo_enviado_cliente_em ? new Date(m.termo_enviado_cliente_em).toLocaleDateString('pt-BR') : '-'}.</p>
    <p>Aguardamos seu retorno para prosseguir com a emissão da nota fiscal.</p>
    <p>Se já aprovou, por favor desconsidere este email.</p>
    <p>Atenciosamente,<br/><strong>Atlantyx</strong></p>
  </div>`;
}

function emailTplLembreteFinanceiro(m, tentativa) {
  const valor = parseFloat(m.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ehNF = m.status_kanban === 'nf_emitida';
  return `
  <div style="font-family:Arial,sans-serif;max-width:600px;color:#333;">
    <h2 style="color:#3b82f6;">Lembrete financeiro #${tentativa}</h2>
    <p>O marco abaixo está em <strong>${ehNF ? 'NF Emitida' : 'Aguardando Pagamento'}</strong>. Atualize o Kanban quando o pagamento for confirmado e marque como <em>Concluído</em>:</p>
    <table style="border:1px solid #ddd;border-collapse:collapse;width:100%;margin:14px 0;">
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Projeto</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.projeto_nome || '-')}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Marco</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.descricao)}</td></tr>
      <tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>Valor</strong></td><td style="padding:8px;border:1px solid #ddd;">R$ ${valor}</td></tr>
      ${m.nota_fiscal ? `<tr><td style="background:#f5f5f5;padding:8px;border:1px solid #ddd;"><strong>NF</strong></td><td style="padding:8px;border:1px solid #ddd;">${_eH(m.nota_fiscal)}</td></tr>` : ''}
    </table>
    <p style="color:#666;font-size:12px;">Atlantyx OS — lembrete automático a cada 3 dias até a conclusão.</p>
  </div>`;
}

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
// v3.127: DASHBOARD FINANCEIRO v2 — "Especificação · Dashboard Financeiro Atlantyx" (08/10/2026)
// Seis telas (executiva, caixa e liquidez, pessoas, projetos, produtos, clientes e risco), no máximo 10 KPIs cada,
// todo KPI com meta, período anterior, tendência, semáforo configurável, fonte/atualização e drill-down.
// Fontes: QuickBooks (DRE, faturas, contas, CustomerIncome, razão), cadastro de funcionários/alocação (S8),
// projetos e marcos (S3), HubSpot (CRM). O que ainda não tem fonte integrada aparece rotulado como tal — nunca inventado.
// Rateio de custo compartilhado entre motores: proporcional à receita de cada motor no período (custo DIRETO é o das
// contas mapeadas para o motor em Configurar; o restante é compartilhado).
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
const FV2_LIMITES = {
  runway: { verde: 12, amarelo: 6, maior_melhor: true, unidade: 'meses' }, // v3.232: mesma régua da Saúde
  orcado_receita: { verde: 5, amarelo: 10, desvio: true, unidade: '%' },
  dso: { verde: 45, amarelo: 60, maior_melhor: false, unidade: 'dias' },
  alocacao: { verde: 85, amarelo: 75, maior_melhor: true, unidade: '%' },
  margem_projeto: { amarelo: 5, unidade: 'p.p. abaixo do orçado' },
  churn: { verde: 2, amarelo: 4, maior_melhor: false, unidade: '% ao mês' },
  concentracao: { verde: 60, amarelo: 75, maior_melhor: false, unidade: '%' },
  ltv_cac: { verde: 3, amarelo: 2, maior_melhor: true, unidade: 'x' },
  vencido60: { verde: 5, amarelo: 10, maior_melhor: false, unidade: '% do a receber' },
  ciclo_caixa: { verde: 30, amarelo: 45, maior_melhor: false, unidade: 'dias' },
  nrr: { verde: 100, amarelo: 95, maior_melhor: true, unidade: '%' },
  cac_payback: { verde: 12, amarelo: 18, maior_melhor: false, unidade: 'meses' },
  rule40: { verde: 40, amarelo: 25, maior_melhor: true, unidade: '%' },
  bench: { verde: 10, amarelo: 20, maior_melhor: false, unidade: '% do time' },
  backlog_cobertura: { verde: 3, amarelo: 1.5, maior_melhor: true, unidade: 'meses' },
  desvio_esforco: { verde: 110, amarelo: 120, maior_melhor: false, unidade: '%' },
  recorrencia_meta_2027: 30, recorrencia_meta_2031: 60,
};
const FV2_ANCORAS = [['CPFL Energia', /cpfl/i], ['Enel', /\benel\b/i], ['Grupo Jelta Veículos', /jelta/i], ['Caixa Capitalização', /caixa cap|caixa capitaliza/i]];
const FV2_PRODUTOS = [['Maestro', /maestro|mestro/i], ['Sentinel', /sentinel/i], ['ConnEX', /connex/i], ['BRATECC Connect AI', /bratecc/i], ['Atlantyx OS', /atlantyx ?os\b|plataforma atlantyx/i]];
const FV2_RX = {
  produtos: /licen[cç]|assinatura|saas|software|subscri|recorr|plataforma|atlantyx ?os|maestro|mestro|sentinel|connex|bratecc|mensalidade/i,
  pessoas: /aloca[cç]|outsourc|staff|body ?shop|terceiriz|m[aã]o de obra|horas? t[eé]cnic|banco de horas|squad|aloca/i,
  comercial: /marketing|comercial|vendas|publicidade|propaganda|an[uú]ncio|\bads\b|comiss[aã]o|eventos|feiras|crm|prospec/i,
};
// v3.312: alíquota efetiva sobre a receita POR ANO (projeções, business plan, preço de propostas e estimativa da camada 1).
// Definida pelo fundador: 2027 = 25% (no lugar dos 16,33% do Lucro Presumido). Editável em Dashboard Financeiro → Configurar.
const ALIQ_ANO_PADRAO = { '2027': 30 };
const _aliqAnoNorm = o => { const out = {}; if (typeof o === 'string') o = Object.fromEntries(o.split(/[;,\n]+/).map(x => x.split(/[=:]/).map(y => y.trim())).filter(x => x.length === 2));
  for (const [a, v] of Object.entries(o || {})) { const n = Number(String(v).replace('%', '').replace(',', '.')); if (/^20\d\d$/.test(String(a).trim()) && v !== '' && v != null && isFinite(n) && n >= 0 && n <= 60) out[String(a).trim()] = Math.round(n * 100) / 100; }
  return out; };
export async function aliquotaPorAno() { try { return (await _fv2Cfg()).aliquota_ano || {}; } catch (_) { return { ...ALIQ_ANO_PADRAO }; } }
async function _fv2Cfg() {
  let v = {}; try { const sql = await getSql(); const r = await sql`SELECT value FROM kv_store WHERE key = 'atx:fin_v2_cfg' LIMIT 1`; v = r[0]?.value; v = (typeof v === 'string' ? JSON.parse(v) : v) || {}; } catch (_) {}
  const lim = JSON.parse(JSON.stringify(FV2_LIMITES)); for (const [k, o] of Object.entries(v.limites || {})) if (lim[k] && typeof o === 'object') Object.assign(lim[k], o); else if (k in lim) lim[k] = o;
  const am = v.aliquota_motor || {};
  return { limites: lim, motores: v.motores || {}, produtos: v.produtos || {}, camadas: v.camadas || {}, aliquota_pct: v.aliquota_pct ?? null, aliquota_ano: _aliqAnoNorm(v.aliquota_ano ?? ALIQ_ANO_PADRAO),
    aliquota_motor: Object.fromEntries(['pessoas', 'projetos', 'produtos'].map(k => [k, am[k] ?? null])), atualizado_em: v.atualizado_em || null };
}
async function finV2CfgSalvar({ limites, motores, produtos, camadas, aliquota_pct, aliquota_motor, aliquota_ano } = {}) {
  const sql = await getSql(); const atual = await _fv2Cfg();
  const aliq = x => { if (x === '' || x == null) return null; const n = Number(String(x).replace(',', '.')); if (!isFinite(n) || n < 0 || n > 60) throw new Error('Alíquota efetiva inválida (use 0 a 60%)'); return Math.round(n * 100) / 100; };
  const cam = camadas && typeof camadas === 'object' ? Object.fromEntries(Object.entries(camadas).filter(([, c]) => CAM_CLASSES[c])) : atual.camadas;
  const novo = { limites: limites || {}, motores: motores || atual.motores, produtos: produtos || atual.produtos, camadas: cam,
    aliquota_pct: aliquota_pct !== undefined ? aliq(aliquota_pct) : atual.aliquota_pct,
    aliquota_ano: aliquota_ano !== undefined ? _aliqAnoNorm(aliquota_ano) : atual.aliquota_ano, // v3.312
    aliquota_motor: aliquota_motor && typeof aliquota_motor === 'object' ? Object.fromEntries(['pessoas', 'projetos', 'produtos'].map(k => [k, aliq(aliquota_motor[k])])) : atual.aliquota_motor,
    atualizado_em: new Date().toISOString() };
  for (const [k, m] of Object.entries(novo.motores)) if (!['pessoas', 'projetos', 'produtos', 'compartilhado', 'auto'].includes(m)) delete novo.motores[k]; else if (m === 'auto') delete novo.motores[k];
  await sql`INSERT INTO kv_store (key, value, updated_at) VALUES ('atx:fin_v2_cfg', ${JSON.stringify(novo)}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
  _camCtx.em = 0; // v3.291: recalcula as camadas com a nova configuração
  return { cfg: await _fv2Cfg() };
}
function _fv2Sem(v, lim) {
  if (v == null || !isFinite(v) || !lim) return 'cinza';
  if (lim.desvio) { const a = Math.abs(v); return a <= lim.verde ? 'verde' : a <= lim.amarelo ? 'amarelo' : 'vermelho'; }
  if (lim.maior_melhor) return v >= lim.verde ? 'verde' : v >= lim.amarelo ? 'amarelo' : 'vermelho';
  return v <= lim.verde ? 'verde' : v <= lim.amarelo ? 'amarelo' : 'vermelho';
}
const _fv2Mes = d => d.substring(0, 7);
function _fv2AddMes(m, n) { const [a, mm] = m.split('-').map(Number); const d = new Date(Date.UTC(a, mm - 1 + n, 1)); return d.toISOString().substring(0, 7); }
function _fv2Periodo({ data_inicio, data_fim, mes, ano } = {}) {
  const hoje = _hojeBR();
  if (!data_inicio && (mes || ano)) { const a = parseInt(ano) || parseInt(hoje), m = parseInt(mes) || null;
    data_inicio = m ? `${a}-${String(m).padStart(2, '0')}-01` : `${a}-01-01`; data_fim = m ? _fimDoMes(data_inicio) : `${a}-12-31`; }
  const ini = data_inicio || hoje.substring(0, 8) + '01', fimPedido = data_fim || _fimDoMes(hoje.substring(0, 8) + '01');
  const fim = fimPedido > hoje ? hoje : fimPedido;
  const dias = Math.round((Date.parse(fimPedido) - Date.parse(ini)) / 864e5) + 1;
  // período anterior de mesmo tamanho (mês → mês anterior; trimestre → trimestre anterior)
  const mesesInteiros = ini.endsWith('-01') && fimPedido === _fimDoMes(fimPedido.substring(0, 8) + '01');
  const nM = (parseInt(fimPedido) - parseInt(ini)) * 12 + parseInt(fimPedido.substring(5, 7)) - parseInt(ini.substring(5, 7)) + 1;
  let antIni, antFim;
  if (mesesInteiros) { antIni = _fv2AddMes(_fv2Mes(ini), -nM) + '-01'; antFim = _fimDoMes(_fv2AddMes(_fv2Mes(fimPedido), -nM) + '-01'); }
  else { antFim = _diasMais(ini, -1); antIni = _diasMais(antFim, -(dias - 1)); }
  // mês corrente pela metade: compara com o MESMO trecho do período anterior (1º a dia X)
  const decorridos = Math.round((Date.parse(fim) - Date.parse(ini)) / 864e5) + 1;
  const antFimCmp = fim < fimPedido ? _diasMais(antIni, decorridos - 1) : antFim;
  const yoy = d => `${parseInt(d) - 1}${d.substring(4)}`;
  return { hoje, ini, fim, fimPedido, parcial: fim < fimPedido, nMeses: nM, antIni, antFim: antFimCmp, yoyIni: yoy(ini), yoyFim: yoy(fim).endsWith('-02-29') ? yoy(fim).replace('-29', '-28') : yoy(fim) };
}
// folhas da DRE (contas) com o grupo de topo e o valor de cada coluna
function _fv2Folhas(rep) {
  const cols = (rep?.Columns?.Column || []).map(c => c.ColTitle || '');
  const out = [];
  const andar = (rows, grupo) => (rows || []).forEach(r => { const g = r.group && /^(Income|COGS|Expenses|OtherIncome|OtherExpenses)$/.test(r.group) ? r.group : grupo;
    if (r.type === 'Data' && r.ColData) { const cd = r.ColData; out.push({ nome: cd[0]?.value || '', id: cd[0]?.id || null, grupo: g, cols: cd.slice(1).map(x => { const v = parseFloat(x?.value); return isFinite(v) ? v : 0; }) }); }
    if (r.Rows?.Row) andar(r.Rows.Row, g); });
  andar(rep?.Rows?.Row, null);
  const folhas = out.filter(f => f.grupo); _camReceitaPorCliente(rep, folhas); return { cols, folhas };
}
// v3.455: tira da receita genérica (motor Projetos) a receita dos clientes marcados como Produto/Alocação e cria linhas
// "↪ <cliente> (→ produtos)" no motor certo — o total da receita não muda. Período de cada coluna pelo MetaData do QuickBooks.
function _camReceitaPorCliente(rep, folhas) {
  const R = _camCtx.rec_cli; if (!R || !Object.keys(R).length) return;
  const cols = rep?.Columns?.Column || [], H = rep?.Header || {}, nC = (folhas[0]?.cols || []).length; if (!nC) return;
  const per = i => { const c = cols[i + 1], md = c?.MetaData || [], sd = md.find(x => x.Name === 'StartDate')?.Value, ed = md.find(x => x.Name === 'EndDate')?.Value;
    if (sd && ed) return [sd, ed]; return [H.StartPeriod, H.EndPeriod]; };
  const inc = folhas.filter(f => f.grupo === 'Income'); if (!inc.length) return;
  const novas = {};
  for (let i = 0; i < nC; i++) { const [a, b] = per(i); if (!a || !b) continue; const mA = a.substring(0, 7), mB = b.substring(0, 7);
    for (const [mo, cs] of Object.entries(R)) for (const [cli, ms] of Object.entries(cs)) { let v = 0; for (const [m, x] of Object.entries(ms)) if (m >= mA && m <= mB) v += x; if (!(v > 0)) continue;
      // tira da conta de receita que hoje cai em Projetos (a maior), sem deixá-la negativa
      const alvo = inc.filter(f => _fv2MotorConta(f.nome, 'Income', _camCtx.cfg || { motores: {} }) === 'projetos' && (f.cols[i] || 0) > 0).sort((x, y) => (y.cols[i] || 0) - (x.cols[i] || 0))[0]; if (!alvo) continue;
      const tira = Math.min(v, alvo.cols[i]); alvo.cols[i] = round(alvo.cols[i] - tira);
      const nome = '↪ ' + cli + ' (→ ' + mo + ')'; const nf = novas[nome] = novas[nome] || { nome, id: null, grupo: 'Income', cols: new Array(nC).fill(0), _motor: mo }; nf.cols[i] = round(nf.cols[i] + tira); } }
  folhas.push(...Object.values(novas));
}
function _fv2MotorConta(nome, grupo, cfg) {
  if (cfg.motores?.[nome]) return cfg.motores[nome];
  { const m = /^↪ .* \(→ (produtos|pessoas|projetos)\)$/.exec(nome || ''); if (m) return m[1]; } // v3.455: receita de cliente reclassificada
  if (grupo === 'Income') return FV2_RX.produtos.test(nome) ? 'produtos' : FV2_RX.pessoas.test(nome) ? 'pessoas' : 'projetos';
  if (grupo === 'COGS') return FV2_RX.produtos.test(nome) ? 'produtos' : FV2_RX.pessoas.test(nome) ? 'pessoas' : 'compartilhado';
  return 'compartilhado';
}
function _fv2ProdutoConta(nome, cfg) { if (cfg.produtos[nome]) return cfg.produtos[nome]; const p = FV2_PRODUTOS.find(([, re]) => re.test(nome)); return p ? p[0] : 'Não identificado'; }
// receita, custo direto e margem por motor de um conjunto de folhas (coluna idx; -1 = última)
function _fv2Motores(folhas, cfg, idx = -1, meses = null) { // v3.291: pela apuração em 4 camadas
  const c = _camApurar(folhas, { idx, meses, ctx: { ..._camCtx, cfg: { ...(_camCtx.cfg || {}), ...cfg } } });
  const M = Object.fromEntries(CAM_MOTORES.map(k => [k, { ...c.motores[k], custo_rateado: c.motores[k].fixos_rateados }]));
  return { motores: M, custo_compartilhado_direto: round(CAM_MOTORES.reduce((s, k) => s + c.motores[k].custo_compartilhado, 0)), receita_total: c.receita_bruta, camadas: c };
}
function _fv2Var(a, b) { return a != null && b != null && b !== 0 ? Math.round((a - b) / Math.abs(b) * 1000) / 10 : null; }
function _fv2Kpi(o) { return { fonte: 'QuickBooks', ...o, semaforo: o.semaforo || 'cinza' }; }
async function _fv2Clientes(ini, fim, met, token) {
  const rep = await qbFetch(`/reports/CustomerIncome?start_date=${ini}&end_date=${fim}&accounting_method=${met}`, token);
  const cols = (rep?.Columns?.Column || []).map(c => String(c.ColTitle || '').toLowerCase());
  const iR = Math.max(1, cols.findIndex(t => /income|receita/.test(t) && !/net|l[ií]quid/.test(t))), iD = cols.findIndex(t => /expense|despesa|custo/.test(t)), iN = cols.findIndex(t => /net|l[ií]quid|lucro/.test(t));
  const out = [];
  const andar = rows => (rows || []).forEach(r => { if (r.type === 'Data' && r.ColData) { const cd = r.ColData, n = i => { const v = parseFloat(cd[i]?.value); return isFinite(v) ? v : 0; };
    const nome = cd[0]?.value || ''; if (!nome || /^total/i.test(nome)) return;
    out.push({ cliente: nome, id: cd[0]?.id || null, receita: round(n(iR)), custo: iD > 0 ? round(n(iD)) : null, resultado: iN > 0 ? round(n(iN)) : null }); }
    if (r.Rows?.Row) andar(r.Rows.Row); });
  andar(rep?.Rows?.Row);
  return out.filter(c => c.receita || c.custo);
}
const _fv2QbBase = () => process.env.QB_SANDBOX === 'true' ? 'https://app.sandbox.qbo.intuit.com' : 'https://app.qbo.intuit.com';

// v3.487: CLIENTES DO ANO pelo QuickBooks (relatório Receita por Cliente) — ativos no ano, ativos no ano anterior, NOVOS
// (com receita no ano e sem receita no ano anterior), receita dos novos e concentração. Só totais — sem nome de cliente.
async function clientesAno({ ano, metodo } = {}) {
  const met = _met(metodo), token = await qbToken(), hoje = _hojeBR(), a = parseInt(ano) || parseInt(hoje);
  const fimA = hoje < `${a}-12-31` ? hoje : `${a}-12-31`;
  const [A, B] = await Promise.all([_fv2Clientes(`${a}-01-01`, fimA, met, token), _fv2Clientes(`${a - 1}-01-01`, `${a - 1}-12-31`, met, token)]);
  const nm = c => String(c.id || c.cliente || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  const atv = A.filter(c => c.receita > 0), ant = new Set(B.filter(c => c.receita > 0).map(nm)), novos = atv.filter(c => !ant.has(nm(c)));
  const tot = atv.reduce((s, c) => s + c.receita, 0), top5 = [...atv].sort((x, y) => y.receita - x.receita).slice(0, 5).reduce((s, c) => s + c.receita, 0);
  const perdidos = B.filter(c => c.receita > 0 && !atv.some(x => nm(x) === nm(c))).length;
  return { clientes: { ano: a, ativos: atv.length, ativos_ano_anterior: ant.size, novos: novos.length, receita_novos: round(novos.reduce((s, c) => s + c.receita, 0)), receita_total: round(tot),
    sem_receita_este_ano: perdidos, concentracao_top5_pct: tot > 0 ? Math.round(top5 / tot * 1000) / 10 : null, maior_pct: tot > 0 && atv.length ? Math.round(Math.max(...atv.map(c => c.receita)) / tot * 1000) / 10 : null,
    regime: met === 'Cash' ? 'caixa' : 'competência', ate: fimA } };
}
async function finV2({ tela = 'executiva', data_inicio, data_fim, mes, ano, metodo } = {}) {
  if (!qbConfigurado()) return { fin_v2: { tela, erro: 'QuickBooks não conectado' } };
  const met = _met(metodo), P = _fv2Periodo({ data_inicio, data_fim, mes, ano }), cfg = await _fv2Cfg(), L = cfg.limites;
  const token = await qbToken();
  const base = { tela, periodo: { de: P.ini, ate: P.fim, ate_pedido: P.fimPedido, parcial: P.parcial, anterior: { de: P.antIni, ate: P.antFim }, yoy: { de: P.yoyIni, ate: P.yoyFim } },
    regime: met === 'Cash' ? 'caixa' : 'competência', atualizado_em: new Date().toISOString(), limites: L, erros: [], avisos: [] };
  const fn = { executiva: _fv2Executiva, caixa: _fv2Caixa, pessoas: _fv2Pessoas, projetos: _fv2Projetos, produtos: _fv2Produtos, clientes: _fv2ClientesTela, config: _fv2Config }[tela];
  if (!fn) throw new Error('tela desconhecida: ' + tela);
  const [r, conc] = await Promise.allSettled([fn({ P, met, cfg, L, token, base }), tela === 'executiva' || tela === 'caixa' ? qbConciliacaoStatus({ data_inicio: P.ini, data_fim: P.fim }) : Promise.resolve(null)]);
  if (r.status === 'rejected') { base.erros.push(r.reason?.message || 'falhou'); return { fin_v2: base }; }
  const c = conc.status === 'fulfilled' ? conc.value : null;
  if (c && c.movimentos != null) base.conciliacao = { pct: c.movimentos ? Math.round((c.reconciliados + c.compensados) / c.movimentos * 100) : null, pendentes: c.pendentes, movimentos: c.movimentos, de: P.ini, ate: P.fim };
  return { fin_v2: { ...base, ...r.value } };
}

// ── TELA 1 · VISÃO EXECUTIVA ── "Estamos bem este mês?"
async function _fv2Executiva({ P, met, cfg, L, token, base }) {
  const m13 = _fv2AddMes(_fv2Mes(P.fim), -12) + '-01';
  const anoA = parseInt(P.fim), anoB = parseInt(m13);
  const [pAt, pAnt, pYoy, serie, caixaK, orcA, orcB, fco, fluxo, cli, cliAnt] = await Promise.allSettled([
    qbPL(P.ini, P.fim, token, '', met), qbPL(P.antIni, P.antFim, token, '', met), qbPL(P.yoyIni, P.yoyFim, token, '', met),
    qbPL(m13, P.fim, token, '&summarize_column_by=Month', met),
    kpisSaude({ metodo: met }),
    Promise.race([orcamentoConsolidado({ ano: anoA }), new Promise((_, r) => setTimeout(() => r(new Error('orçamento não respondeu')), 9000))]),
    anoB !== anoA ? Promise.race([orcamentoConsolidado({ ano: anoB }), new Promise((_, r) => setTimeout(() => r(new Error('orçamento não respondeu')), 9000))]) : Promise.resolve(null),
    qbPL(P.ini, P.fim, token, '', 'Cash'),
    fluxoFuturo({ meses: 12 }),
    _fv2Clientes(P.ini, P.fim, met, token), _fv2Clientes(P.antIni, P.antFim, met, token),
  ]);
  const ok = p => p.status === 'fulfilled' ? p.value : (base.erros.push(p.reason?.message || 'falhou'), null);
  const A = ok(pAt) ? dreResumo(pAt.value) : null, B = ok(pAnt) ? dreResumo(pAnt.value) : null, Y = ok(pYoy) ? dreResumo(pYoy.value) : null;
  const S = ok(serie), K = ok(caixaK)?.kpis || {}, OA = ok(orcA), OB = orcB.status === 'fulfilled' ? orcB.value : null;
  // série mensal: receita, margem bruta, EBITDA, por motor
  const serieM = []; let F = null;
  if (S) { F = _fv2Folhas(S); const cols = F.cols.slice(1);
    cols.forEach((t, i) => { if (/total/i.test(t)) return; const mm = _mesDaColunaQB(t, anoB, i + 1); if (!mm) return; const sub = _plColunasMeses(S, mm, mm, parseInt(mm)); const d = sub ? dreResumo(sub) : null;
      const mo = _fv2Motores(F.folhas, cfg, i, 1).motores;
      serieM.push({ mes: mm, receita: d?.faturamento ?? 0, margem_bruta_pct: d?.margem_bruta_pct ?? null, margem_ebitda_pct: d?.margem_ebitda_pct ?? null, ebitda: d?.ebitda ?? 0, lucro: d?.lucro_liquido ?? 0,
        pessoas: mo.pessoas.receita, projetos: mo.projetos.receita, produtos: mo.produtos.receita }); }); }
  const orcMes = {}; [OA, OB].filter(Boolean).forEach(o => Object.entries(o.por_tipo?.receita?.meses || {}).forEach(([k, v]) => { orcMes[k] = (orcMes[k] || 0) + (v.orcado || 0); }));
  serieM.forEach(s => { s.orcado = orcMes[s.mes] != null ? round(orcMes[s.mes]) : null; });
  const tend = k => serieM.slice(-7).map(s => ({ mes: s.mes, v: s[k] }));
  const kpis = [];
  // 1 receita e crescimento
  // v3.131: meta de receita — 1º Metas da Empresa (mês a mês ou anual ÷ 12), 2º Orçamento do QuickBooks
  let MT = {}; try { MT = (await _metasComPadrao([parseInt(m13), parseInt(P.ini), parseInt(P.fimPedido)])).por_ano || {}; } catch (_) {}
  const metaCad = (() => { let t = 0, ok = false; let m = _fv2Mes(P.ini); const mf = _fv2Mes(P.fimPedido);
    while (m <= mf) { const y = MT[m.substring(0, 4)]; if (y?.faturamento) { ok = true; t += Array.isArray(y.mensal) && y.mensal.length === 12 ? (y.mensal[parseInt(m.substring(5, 7)) - 1] || 0) : y.faturamento / 12; } m = _fv2AddMes(m, 1); }
    return ok ? round(t) : null; })();
  serieM.forEach(s => { const y = MT[s.mes.substring(0, 4)]; if (y?.faturamento) s.meta = round(Array.isArray(y.mensal) && y.mensal.length === 12 ? y.mensal[parseInt(s.mes.substring(5, 7)) - 1] : y.faturamento / 12); });
  const metaRec = metaCad ?? (() => { const mi = _fv2Mes(P.ini), mf = _fv2Mes(P.fimPedido); let t = 0, achou = false; for (const [k, v] of Object.entries(orcMes)) if (k >= mi && k <= mf) { t += v; achou = true; } return achou && t > 0 ? round(t) : null; })();
  const metaAno = MT[P.ini.substring(0, 4)] || {};
  const recFrac = P.parcial ? (Math.round((Date.parse(P.fim) - Date.parse(P.ini)) / 864e5) + 1) / (Math.round((Date.parse(P.fimPedido) - Date.parse(P.ini)) / 864e5) + 1) : 1;
  kpis.push(_fv2Kpi({ id: 'receita', titulo: 'Receita', valor: A?.faturamento, fmt: 'brl', meta: metaRec != null ? { valor: metaRec, texto: fmtBR(metaRec) + (metaCad != null ? (MT[P.ini.substring(0, 4)]?.padrao ? ' (meta padrão: +25% a.a.)' : ' (Metas da Empresa)') : ' (orçado no período)'), esperado_ate_hoje: P.parcial ? round(metaRec * recFrac) : null } : null,
    anterior: { valor: B?.faturamento, var_pct: _fv2Var(A?.faturamento, B?.faturamento), rotulo: P.parcial ? 'mesmo trecho do período anterior' : 'período anterior' },
    yoy: { valor: Y?.faturamento, var_pct: _fv2Var(A?.faturamento, Y?.faturamento) }, tendencia: tend('receita'),
    semaforo: metaRec ? _fv2Sem(_fv2Var(A?.faturamento, metaRec * recFrac), { verde: -(L.orcado_receita?.verde ?? 5), amarelo: -(L.orcado_receita?.amarelo ?? 10), maior_melhor: true }) /* v3.231: receita ACIMA da meta é verde (antes o desvio nos dois sentidos deixava vermelho) */ : 'cinza', drill: { tipo: 'dre' }, formula: 'Receita do período (grupo Receita da DRE) vs. período anterior (MoM) e mesmo período do ano anterior (YoY)' }));
  // 2 margem bruta
  kpis.push(_fv2Kpi({ id: 'margem_bruta', titulo: 'Margem bruta', valor: A?.margem_bruta_pct, fmt: 'pct', meta: null,
    anterior: { valor: B?.margem_bruta_pct, var_pp: A && B && A.margem_bruta_pct != null && B.margem_bruta_pct != null ? Math.round((A.margem_bruta_pct - B.margem_bruta_pct) * 10) / 10 : null },
    yoy: { valor: Y?.margem_bruta_pct }, tendencia: tend('margem_bruta_pct'), drill: { tipo: 'dre' }, formula: '(Receita − custo direto/COGS) ÷ Receita',
    nota: !(A?.custos > 0) ? 'Não há custo direto (COGS) separado no QuickBooks — margem bruta = 100%. Classifique o custo dos serviços em contas de Custo para medir de verdade.' : null }));
  // 3 margem EBITDA
  kpis.push(_fv2Kpi({ id: 'margem_ebitda', titulo: 'Margem EBITDA', valor: A?.margem_ebitda_pct, fmt: 'pct', valor2: A?.ebitda, meta: metaAno.margem_ebitda_pct != null ? { valor: metaAno.margem_ebitda_pct, texto: metaAno.margem_ebitda_pct + '% (Metas da Empresa)' } : null,
    semaforo: metaAno.margem_ebitda_pct != null && A?.margem_ebitda_pct != null ? (A.margem_ebitda_pct >= metaAno.margem_ebitda_pct ? 'verde' : A.margem_ebitda_pct >= metaAno.margem_ebitda_pct - 5 ? 'amarelo' : 'vermelho') : 'cinza',
    anterior: { valor: B?.margem_ebitda_pct, var_pp: A && B && A.margem_ebitda_pct != null && B.margem_ebitda_pct != null ? Math.round((A.margem_ebitda_pct - B.margem_ebitda_pct) * 10) / 10 : null },
    yoy: { valor: Y?.margem_ebitda_pct }, tendencia: tend('margem_ebitda_pct'), drill: { tipo: 'dre' }, formula: 'EBITDA ÷ Receita · EBITDA = lucro líquido + depreciação + juros + IR/CSLL − receitas financeiras' }));
  // 4 caixa e runway
  const rw = K.runway_meses, rwVal = rw == null ? null : rw >= 999 ? null : rw;
  kpis.push(_fv2Kpi({ id: 'runway', titulo: 'Caixa e runway', valor: K.saldo_caixa, fmt: 'brl', valor2_txt: rw == null ? '—' : rw >= 999 ? 'sem queima líquida' : String(rw).replace('.', ',') + ' meses de runway',
    meta: { valor: L.runway.verde, texto: 'runway acima de ' + L.runway.verde + ' meses' }, anterior: null,
    extra: { cobertura_meses: K.cobertura_caixa_meses, caixa_30d: K.caixa_30d, queima_liquida: K.burn_liquido_mensal, gasto_medio: K.burn_rate_mensal },
    semaforo: K.runway_semaforo || _runwaySem(rw, K.cobertura_caixa_meses), drill: { tipo: 'caixa', sub: 'folego' }, formula: 'Runway = caixa ÷ queima líquida média dos 3 últimos meses fechados (gastos − receita)', fonte: 'QuickBooks (extrato + DRE)' }));
  // 5 FCO
  const C = fco.status === 'fulfilled' ? dreResumo(fco.value) : null;
  kpis.push(_fv2Kpi({ id: 'fco', titulo: 'Fluxo de caixa operacional', valor: C?.lucro_liquido, fmt: 'brl', meta: { valor: 0, texto: 'positivo' },
    extra: { entradas: C?.faturamento, saidas: C ? round(C.faturamento - C.lucro_liquido) : null }, semaforo: C ? (C.lucro_liquido >= 0 ? 'verde' : 'vermelho') : 'cinza', drill: { tipo: 'dre', metodo: 'Cash' },
    formula: 'Entradas − saídas operacionais do período (DRE em regime de caixa: recebimentos − pagamentos de custos e despesas; transferências e empréstimos não entram)' }));
  // 6 realizado vs orçado
  const desv = metaRec ? _fv2Var(A?.faturamento, metaRec * recFrac) : null;
  kpis.push(_fv2Kpi({ id: 'orcado', titulo: 'Realizado vs. orçado (receita)', valor: desv, fmt: 'pct_sinal', meta: { valor: 0, texto: 'dentro de ±' + L.orcado_receita.verde + '%' },
    extra: { realizado: A?.faturamento, orcado: metaRec, orcamento: OA?.budget_nome || null, proporcional: P.parcial }, semaforo: _fv2Sem(desv, { verde: -(L.orcado_receita?.verde ?? 5), amarelo: -(L.orcado_receita?.amarelo ?? 10), maior_melhor: true }) /* v3.232: acima do orçado é verde */, drill: { tipo: 'dre' },
    formula: '(Realizado − orçado) ÷ orçado' + (P.parcial ? ' — mês em curso: orçado proporcional aos dias decorridos' : ''), nota: metaRec ? null : 'Sem orçamento de receita cadastrado no QuickBooks para o período.' }));
  // 7 forecast rolling 12m
  const FL = ok(fluxo); const fm = (FL?.meses || []).map(k => ({ mes: k, saldo: FL.linhas?.['= Saldo Final']?.[k] ?? null, entradas: FL.linhas?.['= Total Entradas']?.[k] ?? 0, saidas: FL.linhas?.['= Total Saídas']?.[k] ?? 0 }));
  const minS = fm.filter(x => x.saldo != null).reduce((a, x) => (a == null || x.saldo < a.saldo ? x : a), null);
  kpis.push(_fv2Kpi({ id: 'forecast', titulo: 'Forecast de caixa (12 meses)', valor: fm.length ? fm[fm.length - 1].saldo : null, fmt: 'brl', meta: { valor: 0, texto: 'saldo sempre positivo' },
    extra: { menor_saldo: minS?.saldo, menor_mes: minS?.mes, meses: fm }, semaforo: minS ? (minS.saldo < 0 ? 'vermelho' : 'verde') : 'cinza', drill: { tipo: 'fluxo' }, fonte: 'Fluxo Futuro (QuickBooks + despesas programadas + marcos)',
    formula: 'Saldo de hoje + recebíveis, marcos previstos e receitas recorrentes − contas, despesas programadas e folha, mês a mês, recalculado a cada atualização' }));
  // 8 concentração
  const CL = ok(cli) || [], CLa = cliAnt.status === 'fulfilled' ? cliAnt.value : [];
  const conc = lst => { const t = lst.reduce((a, c) => a + Math.max(0, c.receita), 0); const top = [...lst].sort((a, b) => b.receita - a.receita).slice(0, 5); return t > 0 ? Math.round(top.reduce((a, c) => a + Math.max(0, c.receita), 0) / t * 1000) / 10 : null; };
  const cA = conc(CL), cB = conc(CLa);
  kpis.push(_fv2Kpi({ id: 'concentracao', titulo: 'Concentração (5 maiores clientes)', valor: cA, fmt: 'pct', meta: { valor: L.concentracao.verde, texto: 'abaixo de ' + L.concentracao.verde + '%' },
    anterior: { valor: cB, var_pp: cA != null && cB != null ? Math.round((cA - cB) * 10) / 10 : null }, semaforo: _fv2Sem(cA, L.concentracao), drill: { tipo: 'tela', tela: 'clientes' },
    extra: { top: [...CL].sort((a, b) => b.receita - a.receita).slice(0, 5).map(c => ({ cliente: c.cliente, receita: c.receita })) }, formula: '% da receita do período nos 5 maiores clientes (relatório Receita por Cliente do QuickBooks)' }));
  // 9 recorrência (ARR ÷ receita) vs meta 30%
  const ult12 = serieM.filter(s => s.mes < _fv2Mes(P.hoje)).slice(-12), rec12 = ult12.reduce((a, s) => a + s.receita, 0), ultM = ult12[ult12.length - 1];
  // v3.638: ARR vem da Agenda de Receitas (sustentações Xplann/Big Data, recorrentes, QuickBooks); só cai para as contas de produto do QuickBooks se a agenda estiver vazia
  const _arrAg = await arrSistema().then(x => x.arr_2026 > 0 ? x.arr_2026 : null).catch(() => null);
  const arr = _arrAg != null ? _arrAg : (ultM ? round(ultM.produtos * 12) : null), recPct = rec12 > 0 && arr != null ? Math.round(arr / rec12 * 1000) / 10 : null;
  const metaRecor = metaAno.recorrencia_pct ?? L.recorrencia_meta_2027;
  kpis.push(_fv2Kpi({ id: 'recorrencia', titulo: 'Receita recorrente (ARR ÷ receita)', valor: recPct, fmt: 'pct', meta: { valor: metaRecor, texto: metaAno.recorrencia_pct != null ? metaRecor + '% em ' + P.ini.substring(0, 4) + ' (Metas da Empresa) · ' + L.recorrencia_meta_2027 + '% até 2027' : 'hipótese de trabalho: ' + L.recorrencia_meta_2027 + '% até o fim de 2027 · ' + L.recorrencia_meta_2031 + '% até 2031 (a meta é fixada na Reunião 4)' },
    extra: { arr, receita_12m: round(rec12), mes_base: ultM?.mes }, semaforo: recPct == null ? 'cinza' : recPct >= metaRecor ? 'verde' : recPct >= metaRecor / 2 ? 'amarelo' : 'vermelho',
    tendencia: serieM.slice(-7).map(s => ({ mes: s.mes, v: s.receita > 0 ? Math.round(s.produtos / s.receita * 1000) / 10 : null })), drill: { tipo: 'tela', tela: 'produtos' },
    formula: 'ARR (receita de produtos do último mês fechado × 12) ÷ receita dos últimos 12 meses fechados' }));
  // margem por motor no período (decisão: onde alocar foco)
  let motores = null; if (ok(pAt)) { const fp = _fv2Folhas(pAt.value); motores = _fv2Motores(fp.folhas, cfg, -1, _camMeses(pAt.value)); }
  const alertas = kpis.filter(k => k.semaforo === 'vermelho' || k.semaforo === 'amarelo').map(k => ({ id: k.id, titulo: k.titulo, semaforo: k.semaforo }));
  return { kpis, serie: serieM, forecast: fm, motores, alertas, orcamento_nome: OA?.budget_nome || null,
    camadas: A?.camadas || null, // v3.291: apuração de margem em 4 camadas do período
    criterio_rateio: 'Impostos por motor pela alíquota efetiva · custo direto = contas do motor + custo direto sem motor (rateado) + profissionais alocados (S8) · custo fixo rateado pela receita líquida de cada motor · despesas corporativas e retiradas não rateadas.' };
}

// ── TELA 2 · CAIXA E LIQUIDEZ ── "Temos caixa para os próximos meses?"
async function _fv2Caixa({ P, met, cfg, L, token, base }) {
  try { await _despGarantirHorizonte(await getSql()); } catch (_) {} // v3.270: despesas recorrentes até 24 meses à frente
  const hoje = P.hoje, i90 = _diasMais(hoje, -90);
  const sql = await getSql();
  const [bc, ks, pl90, desp] = await Promise.allSettled([
    baseCaixaHoje({}), kpisSaude({ metodo: met }), qbPL(i90, hoje, token, '', 'Accrual'), /* DSO/DPO: a receber e a pagar em aberto ÷ receita e custo por COMPETÊNCIA (é a base correta para prazo médio) */
    sql`SELECT o.id, o.data_prevista, o.valor, o.status, d.descricao, d.fornecedor FROM despesas_ocorrencias o LEFT JOIN despesas_programadas d ON d.id = o.despesa_id
        WHERE o.status NOT IN ('paga', 'cancelada') AND o.qb_txn_id IS NULL AND o.data_prevista >= ${_diasMais(hoje, -60)} AND o.data_prevista <= ${_diasMais(hoje, 91)}`, /* v3.231: vencidas até 60 dias entram na semana 1, como diz a fórmula */
  ]);
  const B = bc.status === 'fulfilled' ? bc.value : (base.erros.push('Base de caixa: ' + bc.reason?.message), {});
  const K = ks.status === 'fulfilled' ? ks.value.kpis || {} : {};
  const D90 = pl90.status === 'fulfilled' ? dreResumo(pl90.value) : null;
  const rec = B.recebiveis_itens || [], pag = B.pagaveis_itens || [], DP0 = desp.status === 'fulfilled' ? desp.value : [];
  const DP = Array.isArray(B.pagaveis_itens) ? _agendaSemDuplicarQb(DP0, B.bills_dedupe || B.pagaveis_itens).pendentes : DP0; // v3.163: sem contar duas vezes
  const recDia = D90 && D90.faturamento > 0 ? D90.faturamento / 90 : null, cusDia = D90 && D90.gastos_totais > 0 ? D90.gastos_totais / 90 : null;
  const dso = recDia && B.a_receber != null ? Math.round(B.a_receber / recDia) : null, dpo = cusDia && B.a_pagar != null ? Math.round(B.a_pagar / cusDia) : null;
  const dias = d => d ? Math.round((Date.parse(hoje) - Date.parse(d)) / 864e5) : null;
  const faixas = [['a vencer', x => x <= 0], ['1–30', x => x >= 1 && x <= 30], ['31–60', x => x >= 31 && x <= 60], ['61–90', x => x >= 61 && x <= 90], ['mais de 90', x => x > 90]];
  const aging = itens => faixas.map(([f, t]) => { const l = itens.filter(i => t(dias(i.data ?? i.vencimento) ?? 0)); return { faixa: f, valor: round(l.reduce((a, i) => a + (i.valor || 0), 0)), qtd: l.length }; });
  const agR = aging(rec), agP = aging(pag);
  const totR = rec.reduce((a, i) => a + i.valor, 0), venc60 = rec.filter(i => dias(i.vencimento) > 60).reduce((a, i) => a + i.valor, 0);
  const v60pct = totR > 0 ? Math.round(venc60 / totR * 1000) / 10 : null;
  // projeção de 13 semanas: semana 1 começa hoje; vencidos entram na semana 1
  const sem = Array.from({ length: 13 }, (_, i) => ({ semana: i + 1, de: _diasMais(hoje, i * 7), ate: _diasMais(hoje, i * 7 + 6), entradas: 0, saidas: 0 }));
  const idx = d => { if (!d || d <= hoje) return 0; const k = Math.floor((Date.parse(d) - Date.parse(hoje)) / (7 * 864e5)); return k < 13 ? k : -1; };
  rec.forEach(i => { const k = idx(i.vencimento); if (k >= 0) sem[k].entradas += i.valor; });
  pag.forEach(i => { const k = idx(i.data); if (k >= 0) sem[k].saidas += i.valor; });
  DP.forEach(o => { const k = idx(String(o.data_prevista).substring(0, 10)); if (k >= 0) sem[k].saidas += Math.abs(parseFloat(o.valor) || 0); });
  // v3.231: sem o saldo de hoje a projeção não parte de R$ 0 (mostrava um "menor saldo" falso) — fica sem saldo
  const temSaldo = B.saldo_hoje != null;
  let s = B.saldo_hoje || 0; sem.forEach(w => { w.entradas = round(w.entradas); w.saidas = round(w.saidas); s += w.entradas - w.saidas; w.saldo = temSaldo ? round(s) : null; });
  const minW = temSaldo ? sem.reduce((a, w) => (a == null || w.saldo < a.saldo ? w : a), null) : null;
  const rw = K.runway_meses;
  const kpis = [
    _fv2Kpi({ id: 'saldo', titulo: 'Saldo de caixa hoje', valor: B.saldo_hoje, fmt: 'brl', semaforo: B.saldo_hoje == null ? 'cinza' : B.saldo_hoje < 0 ? 'vermelho' : 'verde', drill: { tipo: 'nav', tela: 's3fluxodet' }, formula: 'Saldo de abertura do mês nas contas bancárias + entradas − saídas até hoje (extrato)', fonte: 'QuickBooks (extrato)' }),
    _fv2Kpi({ id: 'runway', titulo: 'Runway', valor: rw >= 999 ? null : rw, valor_txt: rw >= 999 ? 'sem queima' : null, fmt: 'meses', meta: { valor: L.runway.verde, texto: 'acima de ' + L.runway.verde + ' meses' }, semaforo: K.runway_semaforo || _runwaySem(rw, K.cobertura_caixa_meses),
      extra: { cobertura_meses: K.cobertura_caixa_meses, queima_liquida: K.burn_liquido_mensal }, drill: { tipo: 'caixa', sub: 'folego' }, formula: 'Caixa ÷ queima líquida média de 3 meses' }),
    _fv2Kpi({ id: 'projecao13', titulo: 'Menor saldo em 13 semanas', valor: minW?.saldo, fmt: 'brl', meta: { valor: 0, texto: 'sempre positivo' }, semaforo: minW ? (minW.saldo < 0 ? 'vermelho' : minW.saldo < (K.burn_rate_mensal || 0) ? 'amarelo' : 'verde') : 'cinza',
      extra: { semana: minW?.semana, de: minW?.de }, drill: { tipo: 'caixa', sub: 'folego' }, formula: 'Saldo de hoje + faturas a receber − contas a pagar − despesas programadas ainda não lançadas, semana a semana' }),
    _fv2Kpi({ id: 'dso', titulo: 'DSO (prazo de recebimento)', valor: dso, fmt: 'dias', meta: { valor: L.dso.verde, texto: 'abaixo de ' + L.dso.verde + ' dias' }, semaforo: _fv2Sem(dso, L.dso), drill: { tipo: 'caixa', sub: 'receber' },
      formula: 'Contas a receber ÷ receita diária média (90 dias)', extra: { a_receber: B.a_receber, receita_90d: D90?.faturamento } }),
    _fv2Kpi({ id: 'dpo', titulo: 'DPO (prazo de pagamento)', valor: dpo, fmt: 'dias', meta: { valor: dso, texto: 'alinhado ao DSO' }, semaforo: dpo == null || dso == null ? 'cinza' : dpo >= dso * 0.8 ? 'verde' : dpo >= dso * 0.5 ? 'amarelo' : 'vermelho', drill: { tipo: 'caixa', sub: 'pagar' },
      formula: 'Contas a pagar ÷ custo diário médio (90 dias)', extra: { a_pagar: B.a_pagar, gastos_90d: D90?.gastos_totais } }),
    _fv2Kpi({ id: 'ciclo', titulo: 'Ciclo de caixa', valor: dso != null && dpo != null ? dso - dpo : null, fmt: 'dias', meta: { valor: L.ciclo_caixa.verde, texto: 'menor que ' + L.ciclo_caixa.verde + ' dias' }, semaforo: _fv2Sem(dso != null && dpo != null ? dso - dpo : null, L.ciclo_caixa), formula: 'DSO − DPO' }),
    _fv2Kpi({ id: 'vencido60', titulo: 'Inadimplência (vencido > 60 dias)', valor: v60pct, fmt: 'pct', valor2: round(venc60), meta: { valor: L.vencido60.verde, texto: 'abaixo de ' + L.vencido60.verde + '% do a receber' }, semaforo: _fv2Sem(v60pct, L.vencido60), drill: { tipo: 'caixa', sub: 'receber' },
      formula: 'Recebíveis vencidos há mais de 60 dias ÷ total a receber' }),
    _fv2Kpi({ id: 'pagar13', titulo: 'A pagar nas 13 semanas', valor: round(sem.reduce((a, w) => a + w.saidas, 0)), fmt: 'brl', extra: { a_receber_13: round(sem.reduce((a, w) => a + w.entradas, 0)) }, drill: { tipo: 'caixa', sub: 'pagar' },
      formula: 'Contas a pagar (Bills) + despesas programadas ainda não lançadas no QuickBooks com vencimento nas próximas 13 semanas (vencidas entram na 1ª)' }),
  ];
  return { kpis, semanas: sem, aging_receber: agR, aging_pagar: agP, dso, dpo };
}

// ── TELA 3 · MOTOR PESSOAS ── "Estamos alocando bem o time?"
async function _fv2Pessoas({ P, met, cfg, L, token, base }) {
  const sql = await getSql();
  try { await sql`ALTER TABLE funcionarios_projetos ADD COLUMN IF NOT EXISTS valor_hora NUMERIC`; } catch (_) {}
  const [fq, aq, plq, cliq] = await Promise.allSettled([
    sql`SELECT id, nome, cargo, custo_hora, horas_mensais_padrao, ativo FROM funcionarios WHERE ativo IS NOT FALSE ORDER BY nome`,
    sql`SELECT fp.funcionario_id, fp.projeto_id, fp.alocacao_pct, fp.papel, fp.valor_hora, p.nome AS projeto, p.cliente, p.status FROM funcionarios_projetos fp LEFT JOIN projetos_financeiros p ON p.id = fp.projeto_id`,
    qbPL(P.ini, P.fim, token, '', met), _fv2Clientes(P.ini, P.fim, met, token),
  ]);
  if (fq.status === 'rejected') { base.avisos.push('Cadastro de funcionários indisponível: ' + fq.reason?.message); }
  const F = fq.status === 'fulfilled' ? fq.value : [], A = aq.status === 'fulfilled' ? aq.value : [];
  const meses = Math.max(1, (Math.round((Date.parse(P.fim) - Date.parse(P.ini)) / 864e5) + 1) / 30.4);
  const motor = plq.status === 'fulfilled' ? _fv2Motores(_fv2Folhas(plq.value).folhas, cfg, -1, _camMeses(plq.value)).motores.pessoas : null;
  const CL = cliq.status === 'fulfilled' ? cliq.value : [];
  const prof = F.map(f => { const al = A.filter(a => a.funcionario_id === f.id && String(a.status || 'ativo') !== 'encerrado');
    const pct = Math.min(100, al.reduce((s, a) => s + (parseFloat(a.alocacao_pct) || 0), 0)), h = parseFloat(f.horas_mensais_padrao) || 160, ch = parseFloat(f.custo_hora) || 0;
    const vh = al.length ? al.reduce((s, a) => s + (parseFloat(a.valor_hora) || 0) * (parseFloat(a.alocacao_pct) || 0), 0) / Math.max(1, al.reduce((s, a) => s + (parseFloat(a.alocacao_pct) || 0), 0)) : 0;
    return { id: f.id, nome: f.nome, cargo: f.cargo || '', alocacao_pct: Math.round(pct), clientes: [...new Set(al.map(a => a.cliente).filter(Boolean))], projetos: al.map(a => a.projeto).filter(Boolean),
      custo_hora: ch, horas_mes: h, custo_mes: round(ch * h), valor_hora: vh ? round(vh) : null, margem_pct: vh && ch ? Math.round((vh - ch) / vh * 1000) / 10 : null,
      custo_ocioso_mes: round(ch * h * (1 - pct / 100)) }; });
  const ativos = prof.length, hDisp = prof.reduce((s, p) => s + p.horas_mes, 0), hAloc = prof.reduce((s, p) => s + p.horas_mes * p.alocacao_pct / 100, 0);
  const taxa = hDisp ? Math.round(hAloc / hDisp * 1000) / 10 : null;
  const bench = prof.filter(p => p.alocacao_pct < 50), benchPct = ativos ? Math.round(bench.length / ativos * 1000) / 10 : null;
  const custoBench = round(prof.reduce((s, p) => s + p.custo_ocioso_mes, 0));
  const alocados = prof.filter(p => p.alocacao_pct >= 50).length;
  const recProf = motor && alocados ? round(motor.receita / alocados / meses) : null;
  const comVH = prof.filter(p => p.margem_pct != null), margemMed = comVH.length ? Math.round(comVH.reduce((s, p) => s + p.margem_pct, 0) / comVH.length * 10) / 10 : null;
  // por cliente: custo do time alocado × receita do cliente no período
  const porCli = {}; A.forEach(a => { const f = prof.find(p => p.id === a.funcionario_id); if (!f || !a.cliente) return; const k = a.cliente;
    porCli[k] = porCli[k] || { cliente: k, profissionais: 0, custo_mes: 0 }; porCli[k].profissionais++; porCli[k].custo_mes += f.custo_hora * f.horas_mes * (parseFloat(a.alocacao_pct) || 0) / 100; });
  const normal = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  const clientes = Object.values(porCli).map(c => { const q = CL.find(x => normal(x.cliente).includes(normal(c.cliente).substring(0, 6)) || normal(c.cliente).includes(normal(x.cliente).substring(0, 6)));
    const recM = q ? q.receita / meses : null; return { ...c, custo_mes: round(c.custo_mes), receita_mes: recM != null ? round(recM) : null, margem_pct: recM ? Math.round((recM - c.custo_mes) / recM * 1000) / 10 : null }; })
    .sort((a, b) => b.custo_mes - a.custo_mes);
  const kpis = [
    _fv2Kpi({ id: 'alocacao', titulo: 'Taxa de alocação', valor: taxa, fmt: 'pct', meta: { valor: L.alocacao.verde, texto: 'acima de ' + L.alocacao.verde + '%' }, semaforo: _fv2Sem(taxa, L.alocacao), fonte: 'Cadastro de funcionários × projetos (S8)',
      formula: 'Horas alocadas ÷ horas disponíveis (alocação cadastrada × horas mensais de cada profissional)', nota: 'Horas faturadas reais ainda não integradas (timesheet/Maestro) — usa a alocação cadastrada.' }),
    _fv2Kpi({ id: 'bench', titulo: 'Bench (sem alocação)', valor: bench.length, fmt: 'num', valor2: custoBench, valor2_rot: 'custo ocioso/mês', meta: { valor: L.bench.verde, texto: 'menos de ' + L.bench.verde + '% do time' }, semaforo: _fv2Sem(benchPct, L.bench),
      fonte: 'Cadastro de funcionários × projetos (S8)', formula: 'Profissionais ativos com menos de 50% de alocação · custo = custo/hora × horas não alocadas', drill: { tipo: 'nav', tela: 's8funcionarios' } }),
    _fv2Kpi({ id: 'receita_prof', titulo: 'Receita por profissional (mês)', valor: recProf, fmt: 'brl', fonte: 'QuickBooks + cadastro S8', formula: 'Receita do motor Pessoas no período ÷ profissionais alocados ÷ meses', extra: { receita_motor: motor?.receita, alocados }, drill: { tipo: 'dre' },
      nota: motor && !motor.receita ? 'Nenhuma conta de receita classificada como Pessoas — ajuste em Configurar.' : null }),
    _fv2Kpi({ id: 'margem_prof', titulo: 'Margem por profissional (média)', valor: margemMed, fmt: 'pct', fonte: 'Cadastro S8 (valor/hora e custo/hora)', formula: '(Valor/hora faturado − custo/hora) ÷ valor/hora faturado',
      nota: comVH.length ? null : 'Cadastre o valor/hora faturado de cada alocação (funcionário × projeto) para calcular.' }),
    _fv2Kpi({ id: 'time', titulo: 'Profissionais ativos', valor: ativos, fmt: 'num', valor2: round(prof.reduce((s, p) => s + p.custo_mes, 0)), valor2_rot: 'custo mensal do time', fonte: 'Cadastro de funcionários (S8)', drill: { tipo: 'nav', tela: 's8funcionarios' } }),
    _fv2Kpi({ id: 'margem_motor', titulo: 'Margem bruta do motor Pessoas', valor: motor?.margem_bruta_pct, fmt: 'pct', valor2: motor?.receita, valor2_rot: 'receita no período', formula: '(Receita do motor − custo direto − custo compartilhado rateado) ÷ receita', drill: { tipo: 'dre' } }),
  ];
  return { kpis, profissionais: prof, clientes };
}

// ── TELA 4 · MOTOR PROJETOS ── "Os projetos dão a margem prometida?"
async function _fv2Projetos({ P, met, cfg, L, token, base }) {
  const sql = await getSql(), hoje = P.hoje, i90 = _diasMais(hoje, -90);
  const [pq, mq, aq, pl90] = await Promise.allSettled([
    sql`SELECT id, nome, cliente, valor_total, status, criado_em FROM projetos_financeiros ORDER BY nome`,
    sql`SELECT id, projeto_id, descricao, data_entrega, valor, status_kanban, concluido_em FROM projetos_marcos`,
    sql`SELECT fp.projeto_id, fp.alocacao_pct, f.custo_hora, f.horas_mensais_padrao FROM funcionarios_projetos fp JOIN funcionarios f ON f.id = fp.funcionario_id WHERE f.ativo IS NOT FALSE`,
    qbPL(i90, hoje, token, '', met),
  ]);
  const PR = pq.status === 'fulfilled' ? pq.value : [], MK = mq.status === 'fulfilled' ? mq.value : [], AL = aq.status === 'fulfilled' ? aq.value : [];
  if (pq.status === 'rejected') base.avisos.push('Projetos indisponíveis: ' + pq.reason?.message);
  const motor90 = pl90.status === 'fulfilled' ? _fv2Motores(_fv2Folhas(pl90.value).folhas, cfg, -1, _camMeses(pl90.value)).motores.projetos : null;
  const recMesMotor = motor90 ? motor90.receita / 3 : null;
  const d = x => x ? String(x instanceof Date ? x.toISOString() : x).substring(0, 10) : null;
  const projetos = PR.map(p => { const ms = MK.filter(m => m.projeto_id === p.id), conc = ms.filter(m => m.status_kanban === 'concluido'), abertos = ms.filter(m => m.status_kanban !== 'concluido');
    const faturado = conc.reduce((s, m) => s + (parseFloat(m.valor) || 0), 0), valorTot = parseFloat(p.valor_total) || ms.reduce((s, m) => s + (parseFloat(m.valor) || 0), 0);
    const backlog = abertos.length ? abertos.reduce((s, m) => s + (parseFloat(m.valor) || 0), 0) : Math.max(0, valorTot - faturado);
    const atr = abertos.filter(m => d(m.data_entrega) && d(m.data_entrega) < hoje);
    const custoMes = AL.filter(a => a.projeto_id === p.id).reduce((s, a) => s + (parseFloat(a.custo_hora) || 0) * (parseFloat(a.horas_mensais_padrao) || 160) * (parseFloat(a.alocacao_pct) || 0) / 100, 0);
    const rec90 = conc.filter(m => d(m.concluido_em) && d(m.concluido_em) >= i90).reduce((s, m) => s + (parseFloat(m.valor) || 0), 0);
    const recMes = rec90 / 3;
    return { id: p.id, nome: p.nome, cliente: p.cliente || '', status: p.status || 'ativo', valor_contratado: round(valorTot), faturado: round(faturado), backlog: round(backlog),
      marcos: ms.length, marcos_atrasados: atr.length, valor_atrasado: round(atr.reduce((s, m) => s + (parseFloat(m.valor) || 0), 0)),
      atrasados: atr.map(m => ({ descricao: m.descricao, data_entrega: d(m.data_entrega), valor: round(parseFloat(m.valor) || 0), status: m.status_kanban })),
      custo_equipe_mes: round(custoMes), receita_mes_90d: round(recMes), margem_estimada_pct: recMes > 0 ? Math.round((recMes - custoMes) / recMes * 1000) / 10 : null }; })
    .filter(p => p.status !== 'encerrado' || p.backlog > 0);
  const backlog = round(projetos.reduce((s, p) => s + p.backlog, 0)), cob = recMesMotor > 0 ? Math.round(backlog / recMesMotor * 10) / 10 : null;
  const atrQ = projetos.reduce((s, p) => s + p.marcos_atrasados, 0), atrV = round(projetos.reduce((s, p) => s + p.valor_atrasado, 0));
  const comM = projetos.filter(p => p.margem_estimada_pct != null), mMed = comM.length ? Math.round(comM.reduce((s, p) => s + p.margem_estimada_pct, 0) / comM.length * 10) / 10 : null;
  const kpis = [
    _fv2Kpi({ id: 'backlog', titulo: 'Receita a reconhecer (backlog)', valor: backlog, fmt: 'brl', valor2_txt: cob != null ? String(cob).replace('.', ',') + ' meses de cobertura' : null, meta: { valor: L.backlog_cobertura.verde, texto: 'cobertura acima de ' + L.backlog_cobertura.verde + ' meses' },
      semaforo: projetos.length ? _fv2Sem(cob, L.backlog_cobertura) : 'cinza', fonte: 'Projetos e marcos (S3) + QuickBooks', formula: 'Valor dos marcos ainda não concluídos (ou contratado − faturado) · cobertura = backlog ÷ receita mensal média do motor Projetos (90 dias)', drill: { tipo: 'nav', tela: 's3marcoskanban' } }),
    _fv2Kpi({ id: 'marcos_atraso', titulo: 'Marcos faturáveis em atraso', valor: atrQ, fmt: 'num', valor2: atrV, valor2_rot: 'valor em atraso', meta: { valor: 0, texto: 'zero' }, semaforo: atrQ === 0 ? 'verde' : atrQ <= 2 ? 'amarelo' : 'vermelho',
      fonte: 'Kanban de marcos (S3)', formula: 'Marcos com data de entrega vencida e ainda não concluídos/faturados', drill: { tipo: 'nav', tela: 's3marcoskanban' } }),
    _fv2Kpi({ id: 'margem_projeto', titulo: 'Margem estimada por projeto (média)', valor: mMed, fmt: 'pct', fonte: 'Marcos concluídos (90 dias) × custo da equipe alocada (S8)', formula: '(Receita mensal dos marcos concluídos nos últimos 90 dias − custo mensal da equipe alocada) ÷ receita',
      nota: 'Estimativa: custo real por projeto (horas reais × custo) depende da integração com o Maestro.' }),
    _fv2Kpi({ id: 'desvio_esforco', titulo: 'Desvio de esforço', valor: null, fmt: 'pct', meta: { valor: L.desvio_esforco.verde, texto: 'até ' + L.desvio_esforco.verde + '%' }, fonte: 'Maestro (a integrar)', formula: 'Horas reais ÷ horas orçadas', nota: 'Horas reais e orçadas por projeto ainda não integradas (Maestro).' }),
    _fv2Kpi({ id: 'margem_motor', titulo: 'Margem bruta do motor Projetos (90 dias)', valor: motor90?.margem_bruta_pct, fmt: 'pct', valor2: motor90?.receita, valor2_rot: 'receita 90 dias', formula: '(Receita do motor − custo direto − compartilhado rateado) ÷ receita', drill: { tipo: 'dre' } }),
    _fv2Kpi({ id: 'projetos_ativos', titulo: 'Projetos com saldo a entregar', valor: projetos.filter(p => p.backlog > 0).length, fmt: 'num', fonte: 'Projetos (S3)', drill: { tipo: 'nav', tela: 's3projetos' } }),
  ];
  return { kpis, projetos: projetos.sort((a, b) => b.backlog - a.backlog) };
}

// ── TELA 5 · MOTOR PRODUTOS ── "O recorrente está crescendo?"
async function _fv2Produtos({ P, met, cfg, L, token, base }) {
  const hoje = P.hoje, mesH = _fv2Mes(hoje), m13 = _fv2AddMes(mesH, -13) + '-01', fimFech = _diasMais(mesH + '-01', -1);
  const m24 = _fv2AddMes(mesH, -24) + '-01', m12 = _fv2AddMes(mesH, -12) + '-01';
  const [serie, p12, p24] = await Promise.allSettled([qbPL(m13, fimFech, token, '&summarize_column_by=Month', met), qbPL(m12, fimFech, token, '', met), qbPL(m24, _diasMais(m12, -1), token, '', met)]);
  if (serie.status === 'rejected') throw serie.reason;
  const F = _fv2Folhas(serie.value), cols = F.cols.slice(1); const mesesCol = cols.map((t, i) => /total/i.test(t) ? null : _mesDaColunaQB(t, parseInt(m13), i + 1));
  const contasProd = F.folhas.filter(f => f.grupo === 'Income' && _fv2MotorConta(f.nome, 'Income', cfg) === 'produtos');
  const mrrMes = mesesCol.map((m, i) => m ? { mes: m, mrr: round(contasProd.reduce((s, f) => s + (f.cols[i] || 0), 0)) } : null).filter(Boolean);
  const porProd = {}; contasProd.forEach(f => { const pn = _fv2ProdutoConta(f.nome, cfg); const iU = mesesCol.findIndex(m => m === mrrMes[mrrMes.length - 1]?.mes); porProd[pn] = (porProd[pn] || 0) + (iU >= 0 ? f.cols[iU] || 0 : 0); });
  const _arrAg = await arrSistema().then(x => x.arr_2026 > 0 ? x.arr_2026 : null).catch(() => null); // v3.638
  const mrrQB = mrrMes.length ? mrrMes[mrrMes.length - 1].mrr : 0, arr = _arrAg != null ? _arrAg : round(mrrQB * 12), mrr = _arrAg != null ? round(_arrAg / 12) : mrrQB;
  const R12 = p12.status === 'fulfilled' ? dreResumo(p12.value) : null, R24 = p24.status === 'fulfilled' ? dreResumo(p24.value) : null;
  const recPct = R12?.faturamento > 0 ? Math.round(arr / R12.faturamento * 1000) / 10 : null;
  // nível cliente: razão das contas de produto (13 meses) → MRR por cliente por mês
  let porCliMes = {}, glOk = false;
  const ids = contasProd.map(f => f.id).filter(Boolean);
  if (ids.length) { try {
    const rep = await qbFetch(`/reports/GeneralLedger?start_date=${m13}&end_date=${fimFech}&accounting_method=${met}&account=${ids.join(',')}&columns=tx_date,name,subt_nat_amount`, token);
    const cs = (rep?.Columns?.Column || []).map(c => (c.MetaData || []).find(m => m.Name === 'ColKey')?.Value || c.ColTitle || '');
    const iD = cs.indexOf('tx_date'), iN = cs.indexOf('name'), iV = cs.indexOf('subt_nat_amount');
    const andar = rows => (rows || []).forEach(r => { if (r.type === 'Data' && r.ColData) { const dt = r.ColData[iD]?.value, nm = r.ColData[iN]?.value || '(sem cliente)', v = parseFloat(r.ColData[iV]?.value);
      if (dt && /^\d{4}-\d{2}/.test(dt) && isFinite(v)) { const m = dt.substring(0, 7); porCliMes[nm] = porCliMes[nm] || {}; porCliMes[nm][m] = (porCliMes[nm][m] || 0) + v; } } if (r.Rows?.Row) andar(r.Rows.Row); });
    andar(rep?.Rows?.Row); glOk = true; } catch (e) { base.avisos.push('Razão das contas de produto: ' + e.message); } }
  const meses = mrrMes.map(x => x.mes);
  const churnM = [], nrrM = [], novosM = [];
  for (let i = 1; i < meses.length; i++) { const a = meses[i - 1], b = meses[i]; let baseA = 0, retido = 0, perdidos = 0, ativosA = 0, perdMRR = 0, novos = 0;
    for (const c of Object.values(porCliMes)) { const va = c[a] || 0, vb = c[b] || 0; if (va > 0) { ativosA++; baseA += va; retido += vb; if (vb <= 0) { perdidos++; perdMRR += va; } }
      else if (vb > 0 && !meses.slice(0, i).some(m => (c[m] || 0) > 0)) novos++; }
    if (ativosA) { churnM.push({ mes: b, logos_pct: Math.round(perdidos / ativosA * 1000) / 10, receita_pct: baseA ? Math.round(perdMRR / baseA * 1000) / 10 : null }); nrrM.push({ mes: b, nrr: baseA ? Math.round(retido / baseA * 1000) / 10 : null }); }
    novosM.push({ mes: b, novos }); }
  const med = (arrv, k) => { const l = arrv.slice(-3).map(x => x[k]).filter(v => v != null); return l.length ? Math.round(l.reduce((s, v) => s + v, 0) / l.length * 10) / 10 : null; };
  const churnRec = med(churnM, 'receita_pct'), churnLog = med(churnM, 'logos_pct'), nrr = med(nrrM, 'nrr');
  const ativosUlt = Object.values(porCliMes).filter(c => (c[meses[meses.length - 1]] || 0) > 0).length;
  const arpa = ativosUlt ? mrr / ativosUlt : null;
  // CAC: gasto comercial/marketing (3 meses fechados) ÷ novos clientes de produto (3 meses)
  const i3 = mesesCol.map((m, i) => (m && meses.slice(-3).includes(m) ? i : -1)).filter(i => i >= 0);
  const gastoCom = F.folhas.filter(f => (f.grupo === 'Expenses' || f.grupo === 'COGS') && FV2_RX.comercial.test(f.nome)).reduce((s, f) => s + i3.reduce((a, i) => a + (f.cols[i] || 0), 0), 0);
  const novos3 = novosM.slice(-3).reduce((s, x) => s + x.novos, 0);
  const cac = novos3 ? round(gastoCom / novos3) : null;
  const mProd = _fv2Motores(F.folhas, cfg, -1, _camMeses(serie.value)).motores.produtos, mb = mProd.margem_bruta_pct != null ? mProd.margem_bruta_pct / 100 : null;
  const churnDec = churnLog != null ? Math.max(churnLog, 0.5) / 100 : null; // piso 0,5% a.m. (vida máx. 200 meses) para não dar LTV infinito
  const ltv = arpa && mb != null && churnDec ? round(arpa * mb / churnDec) : null;
  const ltvCac = ltv && cac ? Math.round(ltv / cac * 10) / 10 : null, payback = cac && arpa && mb ? Math.round(cac / (arpa * mb) * 10) / 10 : null;
  const cresc = R12 && R24 && R24.faturamento > 0 ? Math.round((R12.faturamento - R24.faturamento) / R24.faturamento * 1000) / 10 : null;
  const r40 = cresc != null && R12?.margem_ebitda_pct != null ? Math.round((cresc + R12.margem_ebitda_pct) * 10) / 10 : null;
  const arrProd = Object.entries(porProd).map(([produto, v]) => ({ produto, arr: round(v * 12) })).filter(x => x.arr).sort((a, b) => b.arr - a.arr);
  const tot = arrProd.reduce((s, x) => s + x.arr, 0); let acc = 0; const ancoras = arrProd.filter(x => { const dentro = acc < tot * 0.8; acc += x.arr; return dentro; }).length;
  const semBilling = 'Billing dos produtos ainda não definido: MRR, churn e NRR lidos das contas de receita de produto do QuickBooks (razão por cliente).';
  const kpis = [
    _fv2Kpi({ id: 'mrr', titulo: 'MRR', valor: mrr, fmt: 'brl', anterior: mrrMes.length > 1 ? { valor: mrrMes[mrrMes.length - 2].mrr, var_pct: _fv2Var(mrr, mrrMes[mrrMes.length - 2].mrr) } : null, tendencia: mrrMes.slice(-7).map(x => ({ mes: x.mes, v: x.mrr })),
      formula: 'Receita das contas de produto no último mês fechado (' + (meses[meses.length - 1] || '—') + ')', drill: { tipo: 'dre' }, nota: contasProd.length ? null : 'Nenhuma conta de receita classificada como Produtos — ajuste em Configurar.' }),
    _fv2Kpi({ id: 'arr', titulo: 'ARR', valor: arr, fmt: 'brl', formula: 'Agenda de Receitas: recorrente dos próximos 12 meses (sustentações, recorrentes e QuickBooks)', drill: { tipo: 'dre' } }),
    _fv2Kpi({ id: 'recorrencia', titulo: 'ARR ÷ receita', valor: recPct, fmt: 'pct', meta: { valor: L.recorrencia_meta_2027, texto: 'hipótese: ' + L.recorrencia_meta_2027 + '% até 2027 · ' + L.recorrencia_meta_2031 + '% até 2031' },
      semaforo: recPct == null ? 'cinza' : recPct >= L.recorrencia_meta_2027 ? 'verde' : recPct >= L.recorrencia_meta_2027 / 2 ? 'amarelo' : 'vermelho', formula: 'ARR ÷ receita dos últimos 12 meses fechados', extra: { receita_12m: R12?.faturamento } }),
    _fv2Kpi({ id: 'nrr', titulo: 'Net Revenue Retention', valor: nrr, fmt: 'pct', meta: { valor: L.nrr.verde, texto: 'acima de ' + L.nrr.verde + '%' }, semaforo: _fv2Sem(nrr, L.nrr), tendencia: nrrM.slice(-7).map(x => ({ mes: x.mes, v: x.nrr })),
      formula: '(MRR inicial + expansão − contração − churn) ÷ MRR inicial — média mensal dos 3 últimos meses', nota: glOk ? null : semBilling }),
    _fv2Kpi({ id: 'churn', titulo: 'Churn de receita (MRR)', valor: churnRec, fmt: 'pct', valor2_txt: churnLog != null ? 'logos: ' + String(churnLog).replace('.', ',') + '% ao mês' : null, meta: { valor: L.churn.verde, texto: 'menor que ' + L.churn.verde + '% ao mês' }, semaforo: _fv2Sem(churnRec, L.churn),
      formula: 'MRR (e clientes) perdidos ÷ base inicial do mês — média dos 3 últimos meses' }),
    _fv2Kpi({ id: 'cac', titulo: 'CAC', valor: cac, fmt: 'brl', extra: { gasto_comercial_3m: round(gastoCom), novos_clientes_3m: novos3 }, formula: 'Gasto comercial e de marketing (3 meses) ÷ novos clientes de produto (3 meses)',
      nota: novos3 ? null : 'Nenhum cliente novo de produto nos últimos 3 meses.' }),
    _fv2Kpi({ id: 'ltv_cac', titulo: 'LTV / CAC', valor: ltvCac, fmt: 'x', meta: { valor: L.ltv_cac.verde, texto: 'acima de ' + L.ltv_cac.verde + 'x' }, semaforo: _fv2Sem(ltvCac, L.ltv_cac), extra: { ltv, arpa: arpa ? round(arpa) : null },
      formula: 'LTV = ARPA × margem bruta do motor ÷ churn mensal de logos (piso 0,5%) · LTV ÷ CAC' }),
    _fv2Kpi({ id: 'cac_payback', titulo: 'CAC payback', valor: payback, fmt: 'meses', meta: { valor: L.cac_payback.verde, texto: 'abaixo de ' + L.cac_payback.verde + ' meses' }, semaforo: _fv2Sem(payback, L.cac_payback), formula: 'CAC ÷ margem bruta mensal por cliente' }),
    _fv2Kpi({ id: 'rule40', titulo: 'Rule of 40', valor: r40, fmt: 'pct', meta: { valor: L.rule40.verde, texto: 'acima de ' + L.rule40.verde + '%' }, semaforo: _fv2Sem(r40, L.rule40), extra: { crescimento_pct: cresc, margem_ebitda_pct: R12?.margem_ebitda_pct },
      formula: 'Crescimento anual da receita (12 meses vs. 12 anteriores) + margem EBITDA dos 12 meses' }),
    _fv2Kpi({ id: 'foco', titulo: 'Produtos-âncora (80% do ARR)', valor: arrProd.length ? ancoras : null, fmt: 'num', meta: { valor: 2, texto: '1 a 2 âncoras em 18 meses' }, semaforo: !arrProd.length ? 'cinza' : ancoras <= 2 ? 'verde' : ancoras === 3 ? 'amarelo' : 'vermelho',
      formula: 'Quantos produtos somam 80% do ARR', extra: { produtos: arrProd.length } }),
  ];
  return { kpis, mrr_mensal: mrrMes, arr_produto: arrProd, churn_mensal: churnM, nrr_mensal: nrrM, contas_produto: contasProd.map(f => f.nome), billing: semBilling };
}

// ── TELA 6 · CLIENTES E RISCO ── "Onde está o risco?"
async function _fv2ClientesTela({ P, met, cfg, L, token, base }) {
  const [cq, bc] = await Promise.allSettled([_fv2Clientes(P.ini, P.fim, met, token), baseCaixaHoje({})]);
  if (cq.status === 'rejected') throw cq.reason;
  const CL = cq.value, B = bc.status === 'fulfilled' ? bc.value : {};
  const rec = B.recebiveis_itens || [], hoje = P.hoje;
  const normal = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  const tot = CL.reduce((s, c) => s + Math.max(0, c.receita), 0);
  let acc = 0;
  const lista = [...CL].sort((a, b) => b.receita - a.receita).map(c => { acc += Math.max(0, c.receita);
    const inv = rec.filter(r => normal(r.cliente) === normal(c.cliente) || normal(r.cliente).startsWith(normal(c.cliente).substring(0, 8)));
    const venc = inv.filter(r => r.vencimento && r.vencimento < hoje), v60 = inv.filter(r => r.vencimento && (Date.parse(hoje) - Date.parse(r.vencimento)) / 864e5 > 60);
    const anc = FV2_ANCORAS.find(([, re]) => re.test(c.cliente));
    return { ...c, participacao_pct: tot > 0 ? Math.round(Math.max(0, c.receita) / tot * 1000) / 10 : null, acumulado_pct: tot > 0 ? Math.round(acc / tot * 1000) / 10 : null,
      margem_pct: c.receita > 0 && c.custo != null ? Math.round((c.receita - c.custo) / c.receita * 1000) / 10 : null, a_receber: round(inv.reduce((s, r) => s + r.valor, 0)),
      vencido: round(venc.reduce((s, r) => s + r.valor, 0)), vencido_60: round(v60.reduce((s, r) => s + r.valor, 0)), ancora: anc ? anc[0] : null,
      qb_url: c.id ? `${_fv2QbBase()}/app/customerdetail?nameId=${c.id}` : null }; });
  const top5 = lista.slice(0, 5).reduce((s, c) => s + Math.max(0, c.receita), 0), c5 = tot > 0 ? Math.round(top5 / tot * 1000) / 10 : null;
  const anc = tot > 0 ? Math.round(lista.filter(c => c.ancora).reduce((s, c) => s + Math.max(0, c.receita), 0) / tot * 1000) / 10 : null;
  const totAR = rec.reduce((s, r) => s + r.valor, 0), v60 = rec.filter(r => r.vencimento && (Date.parse(hoje) - Date.parse(r.vencimento)) / 864e5 > 60).reduce((s, r) => s + r.valor, 0);
  const comMg = lista.filter(c => c.margem_pct != null && c.custo), mgMed = comMg.length && tot ? Math.round(comMg.reduce((s, c) => s + c.margem_pct * c.receita, 0) / comMg.reduce((s, c) => s + c.receita, 0) * 10) / 10 : null;
  const ancorasPresentes = FV2_ANCORAS.map(([n]) => { const c = lista.find(x => x.ancora === n); return { ancora: n, receita: c?.receita || 0, participacao_pct: c?.participacao_pct || 0, vencido: c?.vencido || 0, presente: !!c }; });
  const kpis = [
    _fv2Kpi({ id: 'concentracao', titulo: 'Concentração nos 5 maiores', valor: c5, fmt: 'pct', meta: { valor: L.concentracao.verde, texto: 'abaixo de ' + L.concentracao.verde + '%' }, semaforo: _fv2Sem(c5, L.concentracao), formula: '% da receita do período nos 5 maiores clientes' }),
    _fv2Kpi({ id: 'maior', titulo: 'Maior cliente', valor: lista[0]?.participacao_pct ?? null, fmt: 'pct', valor2_txt: lista[0]?.cliente || null, formula: '% da receita do período no maior cliente' }),
    _fv2Kpi({ id: 'ancoras', titulo: 'Receita nas 4 âncoras', valor: anc, fmt: 'pct', formula: 'CPFL Energia, Enel, Grupo Jelta Veículos e Caixa Capitalização ÷ receita do período' }),
    _fv2Kpi({ id: 'inadimplencia', titulo: 'Vencido há mais de 60 dias', valor: round(v60), fmt: 'brl', valor2_txt: totAR > 0 ? String(Math.round(v60 / totAR * 1000) / 10).replace('.', ',') + '% do a receber' : null,
      meta: { valor: L.vencido60.verde, texto: 'abaixo de ' + L.vencido60.verde + '% do a receber' }, semaforo: _fv2Sem(totAR > 0 ? v60 / totAR * 100 : null, L.vencido60), drill: { tipo: 'caixa', sub: 'receber' }, formula: 'Faturas vencidas há mais de 60 dias' }),
    _fv2Kpi({ id: 'margem_cliente', titulo: 'Margem média por cliente', valor: mgMed, fmt: 'pct', formula: '(Receita − despesas atribuídas ao cliente) ÷ receita, ponderada pela receita', nota: comMg.length ? null : 'Nenhuma despesa atribuída a clientes no QuickBooks (campo Cliente nos lançamentos de custo).' }),
    _fv2Kpi({ id: 'ativos', titulo: 'Clientes com receita no período', valor: lista.filter(c => c.receita > 0).length, fmt: 'num' }),
  ];
  return { kpis, clientes: lista.slice(0, 60), ancoras: ancorasPresentes, total_receita: round(tot) };
}

// ── CONFIGURAR: contas de receita/custo por motor e produto + limites ──
async function _fv2Config({ P, met, cfg, L, token, base }) {
  const rep = await qbPL(_fv2AddMes(_fv2Mes(P.hoje), -12) + '-01', P.hoje, token, '', P.met || 'Cash');
  const F = _fv2Folhas(rep);
  const contas = F.folhas.filter(f => ['Income', 'COGS', 'Expenses', 'OtherExpenses'].includes(f.grupo)).map(f => { const c = f.grupo === 'Income' ? null : _camClasse(f.nome, f.grupo, { ...cfg, camadas: {} });
    return { nome: f.nome, grupo: f.grupo, valor_12m: round(f.cols[f.cols.length - 1]),
    motor: _fv2MotorConta(f.nome, f.grupo, cfg), motor_manual: !!cfg.motores[f.nome], produto: f.grupo === 'Income' ? _fv2ProdutoConta(f.nome, cfg) : null,
    camada_auto: c?.classe || null, camada_auto_sub: c?.sub || null, camada: cfg.camadas?.[f.nome] || null }; })
    .sort((a, b) => (a.grupo === 'Income' ? 0 : 1) - (b.grupo === 'Income' ? 0 : 1) || Math.abs(b.valor_12m) - Math.abs(a.valor_12m));
  const ctx = await _camPreparar(true).catch(() => _camCtx), cam12 = _camApurar(F.folhas, { meses: _camMeses(rep), ctx: { ...ctx, cfg } });
  return { contas, motores_cfg: cfg.motores, produtos_cfg: cfg.produtos, limites_padrao: FV2_LIMITES, camadas_cfg: cfg.camadas, aliquota_pct: cfg.aliquota_pct, aliquota_motor: cfg.aliquota_motor, aliquota_ano: cfg.aliquota_ano,
    camadas_nomes: CAM_CLASSES, camadas_12m: cam12, alocacao: ctx.alocacao, agenda_camadas: ctx.agenda,
    criterio_rateio: 'Custo fixo rateado pela receita líquida de cada motor; despesas corporativas e retiradas não rateadas.' };
}


// v3.28: guarda do QA em execução real (só age em requisições com x-qa-real: 1)
export { _camClasse as camadaDaConta, _camPreparar as camadasPreparar }; // v3.298: o Business Plan classifica as contas igual ao lucro oficial
export default comGuarda(handler, 'financeiro');
