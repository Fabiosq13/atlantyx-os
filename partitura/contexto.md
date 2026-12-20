# Atlantyx OS — Contexto de trabalho (backup)

> Backup do contexto das sessões com o Claude (até **v3.445 · 11/11/2026**). Leia junto com o `CLAUDE.md` (regras B.P.M.)
> antes de continuar qualquer trabalho. Quando algo aqui divergir do código, vale o código, e este arquivo deve ser corrigido.

## 1. Quem e o quê
- **Fundador:** Fabio Quintanilha, CEO da Atlantyx (antiga Atlanteam), que existe há 17 anos e atua com IA, dados e planejamento B2B. Escritórios no Rio (AQUA) e em SP (Faria Lima).
- **3 motores:** (1) alocação de profissionais, (2) projetos sob medida (marcos, termos de aceite, sustentação mensal com SLA), (3) produtos de IA por assinatura (Atlantyx OS e Maestro).
- **Atlantyx OS:** "sistema operacional" da empresa, cobrindo financeiro, vendas, marketing, PMO, RH e estratégia. Tudo é IA-first, e o fundador aprova as decisões.
- **Maestro:** sistema separado, de gestão do portfólio de projetos (repo `Fabiosq13/atlantyx-dashboard`). O OS lê a base dele em `maestro_painel` e precisa seguir as **mesmas regras** dele.
- **Idioma e tom:** português do Brasil, respostas objetivas, sem jargão técnico para o fundador.

## 2. Stack, deploy e rotina
- **Código:** Vercel com funções ESM em `api/*.js` (sempre envolvidas em `comGuarda`) + Neon Postgres (`kv_store` para configurações) + SPA de arquivo único em `public/index.html` + módulos em `public/*.js`, carregados sob demanda.
- **Rotina de cada entrega:**
  1. subir a versão `ATX-vX.YYY` / `ATLANTYX vX.YYY` no `index.html`;
  2. rodar `node scripts/validar.mjs --sem-navegador` e `node scripts/bpm-gates.mjs --local`;
  3. registrar em `partitura/trilhas/<ID>/plano.md` (checkbox + Registro da Batida);
  4. commit com `BPM-Trilha: Tn` e `BPM-ID: <ID>`;
  5. `git push origin HEAD:main` e conferir o status do commit (`gh api repos/:owner/:repo/commits/<sha>/status`).
- **Teste de tela:** Playwright via `createRequire('/usr/lib/node_modules/')`, servidor `python3 -m http.server 8765` dentro de `public/` e `**/api/**` mockado.
- **Deploy travado em 10/11:** a integração Neon (`atlantyx-kv`) criava branch do banco a cada deploy de produção e dava timeout. Corrigido em Vercel → Storage → atlantyx-kv → Projects → *Update Project Connection* → "Create Database Branch For Deployment" sem **Production**. Se voltar a falhar em ~1 s, olhe primeiro "Provisioning Integrations".
- **Segurança (CLAUDE.md):**
  - nunca ler `.env*` nem escrever segredo em código ou log;
  - nada de dados reais de clientes em testes ou prompts;
  - nada de `CREATE/ALTER TABLE` fora da T5 (configuração nova vai em `kv_store`);
  - anúncios pagos sempre PAUSADOS; e-mail só como rascunho; envio externo só com aprovação.
  - `api/image-gen.js` nunca vai em pacotes entregues.

## 3. Agenda de Receitas (T6 · `api/financeiro.js` → `receitasPrevistas`) — regras de negócio
Fonte única de receita prevista: alimenta extrato futuro, fluxo de 12 meses, projetado, dashboard e e-mail.
- **Origens:** marcos (Kanban de Marcos) · termos (Kanban de Faturamento) · sustentações (projetos de sustentação) · avulsas e recorrentes manuais (`fin:rp_man`) · recorrentes do QuickBooks (**fora por padrão**; liga modelo a modelo em `fin:qb_rec_receitas`) · faturas reais do QuickBooks.
- **O QuickBooks vale:**
  - fatura cobre a previsão;
  - sustentação faturada em uma ou várias notas emitidas no mês sai da agenda;
  - nota de termo ou marco não cobre sustentação, exceto termo **de sustentação**.
- **Fatura ligada a termo** só cobre previsão do **mesmo termo ou projeto** (caso fatura 204 Transmissão × MC4).
- **Marco que virou termo sai** e vale o termo. Casamento:
  - vínculo do Kanban;
  - código `MPn` no termo;
  - mesmo projeto e valor (±1%);
  - texto: só o(s) marco(s) que fecham o valor do termo (caso Servipla);
  - ligação manual pelo botão "→ Termo", desfeita por "Desligar" ou "Não é deste termo" (`fin:marco_termo`, `fin:marco_termo_nao`).
- **Termo de sustentação** substitui a mensalidade do mês mais próximo (até 45 dias).
- **Regras de substituição** (`fin:rp_regras`): "documento contém X elimina a recorrência Y" (±25 dias). Padrão: "sustentação e evolutivas" → bigdata; "xplann" → xplann. Há também casamento automático por assunto compacto ("Big Data" = "BigData").
- **Retenção de impostos:** saldo aberto igual à retenção (~6,15%) conta como **recebido**.
- **Nº de termo repetido:** valor da fatura ≠ termo (±5%) → a ligação é ignorada e aparece aviso (caso dois "Termo 11").
- **Termo sem rateio**, ou com empresa sem valor, entra pelo `valor_total_termo`.
- **Previsão de recebimento por fatura** (`fin:inv_prev_receb`, botão 📅) não altera o QuickBooks. O botão 🗓 corrige o vencimento **no QuickBooks** (só DueDate) e a emissão das NFs do termo.
- **Telas:**
  - aba **Todas** (M-1, M0 e futuro, filtros de mês, termo e busca; rateio por NF da própria fatura; ↗ ir ao lançamento · ✎ editar · 🗑 excluir só este ou a recorrência inteira);
  - abas **Raio-X** (`receitas_diagnostico`: de onde vem e por que sumiu), **Regras**, **Recorrentes QuickBooks**, **Já faturadas/encerradas** (↺ desfaz).
- **Pendente (11/11):** Xplann sem recorrência em dezembro, termos do HC ausentes, conferir marcos Servipla. Aguardando prints do Raio-X ("xplann", "HC", "servipla").

## 4. Vendas
- **🌳 Floresta de Vendas** (T3 · `lib/floresta.js`, `public/floresta-ui.js`, ações `floresta*` em `api/vendas.js`):
  - **Jornada:** frio → **Atendimento IARA** → abordado → engajado → qualificado → reunião → proposta → negociação → cliente, mais remarketing, congelado e perdido.
  - **Dados:** contatos sem negócio + negócios do HubSpot (~600 contatos e ~400 negócios mais recentes).
  - **Tempo limite por etapa** (`vendas:floresta:cfg`). Estourou → a IA decide **avançar / congelar / desistir** → fila de aprovação do fundador (`vendas:floresta:fila`). O cron em dias úteis às 8h13 só enche a fila.
  - **Aprovado:** move no HubSpot, cria negócio, congela ou cria tarefa no To-do. Mensagens só abrem prontas; **nada é enviado sozinho**.
  - **Vistas:** Kanban (arrastar = mover no HubSpot), Floresta e Lista.
  - **Seleção:** colocar no fluxo da IARA · 📣 Remarketing (CSV do público) · 🗑 excluir (arquiva no HubSpot por 90 dias).
  - **🧲 Gerar leads frios (Apollo):** mesma `people_search` da Prospecção, sem crédito; cria contato frio no HubSpot.
- **IARA** = SDR de IA **externa** (WhatsApp, Gemini). Integração pelos campos de **contato** no HubSpot, achados pelo rótulo:
  - **Fluxo IA** = "IA" → etapa Atendimento IARA (o botão grava esse campo);
  - **Atendido pela IA** → a IARA já mandou WhatsApp;
  - **Resumo SDR Atlantyx** → resumo da conversa, mostrado no card;
  - **Abordagem** → tag da forma de abordagem; filtro e edição na Floresta.
  - O envio pela Z-API do próprio OS (`iaraEnviar`) existe no servidor, mas saiu da tela.
- **Leads esquecidos** (`leads_esquecidos`): HubSpot + base local, do mais antigo ao mais recente, com mensagem sugerida e tarefas.
- **Metas comerciais:** 200 leads de entrada e 4 vendas por mês.

## 5. Estratégia, gestão e outros módulos entregues
- **🏰 Moat** (`lib/moat.js`, aba na Estratégia, menu 2.3c):
  - analisa a Atlantyx e as ideias com 7 Powers, teste da cópia, flywheel, erosão e métricas;
  - "tunagem" em rodadas até nota ≥ 8;
  - a tese aprovada entra nas premissas de todas as IAs de estratégia (`est:moat`).
- **Sala do Conselho:** todos os agentes + Conselheiro do Contra, por chat ou reunião. Também roda aqui no Claude pela skill `sala-do-conselho`; doc no Projeto `claude/sala-do-conselho.md`.
- **Investimentos & Retiradas** (`lib/investimentos.js`): reanálise a cada decisão do Copom (cron semanal com Selic do BCB).
- **Fluxo Futuro 12 meses:** farol por mês, visão caixa/competência, análise de IA; também aparece no Dashboard Financeiro.
- **Metas da Empresa:** carga do QuickBooks do ano ou do anterior, por motor.
- **Impostos** no QuickBooks: contas "Taxes" e "Income Tax Expense".
- **Painel de projetos** = regras do Maestro:
  - farol de prazo pelo desvio (< −10 vermelho, < −5 amarelo);
  - tendência pela previsão de fim;
  - farol de status report da semana;
  - sem cronograma = ⚪.
- **Termos:** número automático ao gerar pelo Kanban de Marcos.
- **Pagamento a colaboradores:** mês novo copia o anterior; confirmação de pagamento por pessoa e em lote.
- **DP/RH → Papéis & Responsabilidades:** por cargo, gerados por IA, + matriz RACI (`rh:papeis`, `rh:raci`).
- **Esteira de Demandas:** 📋 Spec para o Claude (um card ou vários marcados); o card vai para Concluídas.
- **Estúdio Higgsfield:** precisa de `HF_API_KEY_ID`/`HF_API_KEY_SECRET` na Vercel e do caminho do modelo de vídeo.
- **IAs com To-do:** estratégia, planejamento e riscos criam tarefas; o Raio-X do funil pago fica em Desempenho; o ATLAS aparece em cada tela do Diagnóstico.
- **🛡 Governança de IA** (v3.759 · `api/governanca.js`, `lib/governanca.js`, `lib/governanca-trilha.js`, `public/governanca-ui.js`, menu "Governança de IA", só administrador):
  - governança = observabilidade + segurança + FinOps (arquitetura do fundador) + políticas e aprovações;
  - **Inventário:** agentes do ATLAS, robôs que gastam IA e rotinas do `vercel.json`, com saúde (rodando, falhou, parado, rascunho);
  - **FinOps:** lê `ia:uso:*` (custo estimado em US$) por área, origem, modelo e dia; orçamento mensal em `gov:politica`; com "bloquear", a guarda (`lib/qa-guard.js`) recusa chamadas de IA ao atingir o teto (se não conseguir ler, não bloqueia);
  - **Segurança:** usuários e perfis, integrações (só existe/não existe), postura e **trilha de auditoria** (`gov:trilha:AAAA-MM-DD`: hora, usuário, rota:ação; nunca corpo, senha ou IP), gravada pela guarda para ações que mudam algo e por `api/auth.js` para logins;
  - **Políticas:** limites editáveis + regras fixas garantidas pelo código (`REGRAS_FIXAS`) + aprovações do Kanban de Ações do sistema.
  - **v3.772 — objetos por departamento e por tipo (fundador, 19/12):** `public/catalogo-ui.js`, camada sobre o menu (como `menu-ui.js`; não muda telas nem permissões). Classifica cada item do menu em Tela, Dashboard, Relatório, Agente ou Análise (`tipoDe`: mapa `FIXO` por tela + expressões pelo nome). (1) Dentro de cada grupo do menu os itens ficam sob títulos de tipo; chave "Agrupar por: Tipo | Assunto" (localStorage `atx_menu_modo_v1`) volta à ordem antiga. (2) Página `s0catalogo` ("Departamentos"), criada em tempo de execução e fora do controle de telas: mostra só o que o perfil pode abrir; abre por `CATALOGO.abrir(dep, tipo)` e pelo atalho "▦ Ver tudo por tipo" no topo de cada grupo. (3) O mesmo quadro entra na tela principal (Início), abaixo dos agentes. Em 19/12 eram 151 objetos: 81 telas, 16 dashboards, 18 relatórios, 16 agentes, 20 análises. Para corrigir a classificação de um item, ajustar `FIXO` no arquivo.
  - **v3.783 — Diretoria → Busca de e-mails e Agente de e-mails (fundador, 20/12):** (1) **Busca** (`s0emails`): palavra ou frase procurada no **assunto OU no corpo** (IMAP `OR SUBJECT BODY`), por período e caixa; lista até 60 e-mails (mais novos primeiro) e abre com um clique, em texto puro (HTML convertido, sem executar nada), com os nomes dos anexos. (2) **Agente** (`s0emailag`): até 20 palavras-chave em `kv email_agente:cfg`; cron `0 11,15,19,23 * * *` (8h, 12h, 16h e 20h de Brasília) em `/api/rfp-monitor?acao=email_agente`; cada rodada olha os últimos 3 dias, junta em `kv email_agente:achados` (400 mais recentes), marca novo/visto; botão "Procurar agora"; liga/desliga na tela. **Sem IA** (zero token). (3) **Caixas**: `contato@` (HostGator, `RFP_IMAP_PASS`/`RFP_IMAP_HOST`) e o Gmail (`EMAIL_IMAP_USER`/`EMAIL_IMAP_PASS`); caixa sem senha aparece com aviso na tela, a outra segue. Gmail busca em "Todos os e-mails"; as demais em Entrada + Enviados. (4) **Só leitura** (pasta aberta em `readOnly`: não marca como lido, não move, não envia). **Só administrador** (`req.sessao.admin`; o cron só roda o agente). Trilha registra quem buscou/abriu (tipo `acao`, sem o termo e sem conteúdo — NÃO usar tipo `acesso`, que a análise de invasão lê como mudança de permissão). Ações `email_*` ficam em `api/rfp-monitor.js` (sem função nova: `vercel.json` segue com 49) e passam ANTES do liga/desliga do robô de RFP. Regras puras em `lib/email-busca.js` (12 testes); tela `public/email-ui.js`. Não verificado contra caixa real (o shell não alcança a produção).
  - **v3.782 — Governança → Logs e erros (fundador, 20/12):** (1) **Registro**: `comGuarda` (`lib/qa-guard.js`) grava uma linha em `gov:log:AAAA-MM-DD` (kv, até 400 por dia) para toda resposta HTTP ≥ 500 ou exceção de API e de rotina — rota:ação, código, duração e a mensagem **mascarada** (sem e-mail, telefone, CPF, chave, token ou endereço de banco); a própria Governança não se registra. (2) **Análise** (`lib/governanca-logs.js`, puro): 15 regras classificam a linha (IA sem crédito, limite de uso, credencial recusada, configuração faltando, tempo esgotado, serviço externo fora, banco estrutura/conexão/duplicado, envio grande, formato inesperado, memória, defeito de código, não encontrado, interno) e devolvem "o que significa" e "como resolver"; linhas iguais viram grupo com contagem, primeira/última vez, novo/recorrente/acontecendo agora, em ordem de prioridade. (3) **Tela**: aba "Logs e erros" com quadros, erros por dia, por causa, por rota e "O que resolver primeiro" (filtro por causa e busca); quadro "Erros no log" na Visão geral. Entram também rotinas em erro (`gov:cron`) e erros avisados por ferramentas externas (`gov:proc`). Janela de 14 dias. Interpretação é por regra, sem gastar IA. Respostas 200 com `success:false` (erro de validação) não entram.
  - **v3.781 — tela principal de cada departamento igual ao Início (fundador, 20/12):** em cada grupo do menu a 3ª opção é **🏠 Tela principal** (antes "Ver tudo por tipo"), que abre `s0dep` no desenho do Início: carrosséis de Dashboards (gestão e operacional primeiro), **Dashboards em Power BI** (com "+ Cadastrar" para administrador), Agentes, Relatórios e análises, Telas. A Diretoria usa o mesmo desenho com as suas listas (`CATALOGO.painel`). No Início entrou a faixa de Power BI logo depois de Dashboards. Código em `catalogo-ui.js` (`principal`, `painel`, `faixaBi`, `faixaLista`). A página antiga por tipo (`s0catalogo`) continua existindo, sem atalho no menu.
  - **v3.780 — dashboards de gestão e operacional em cada departamento (fundador, 20/12):** `public/dash-dep-ui.js` (carrega antes de `catalogo-ui.js`; sem API nem tabela). Em cada um dos 12 departamentos do menu, a 1ª opção é **📈 Dashboard de gestão** (`dg_<grupo>`) e a 2ª é **⚙️ Dashboard operacional** (`do_<grupo>`), antes de "Ver tudo por tipo"; o agrupamento por tipo não mexe neles (classe `dd-item`). Planejamento é um departamento só (os dois ficam na etapa 1). Gestão: indicadores da área no Placar de Metas (filtro por id/grupo em `DEPS`), itens do ATLAS da área esperando aprovação, entregas do ATLAS, dashboards/relatórios/análises da área e cartões de Power BI. Operacional: números do dia quando há fonte (Financeiro: caixa/faturamento; Vendas: abordagens; Inside Sales: ligações da IARA; Projetos: portfólio), tarefas do To-do por origem, agentes da área e telas de trabalho. Área sem dado próprio mostra aviso, não número. Na Diretoria: Dashboard principal (gestão) e operacional viraram 1ª e 2ª opção; **Início saiu do grupo e fica sozinho no topo do menu**. As 24 telas novas entram em Perfil × Telas.
  - **v3.779 — análise de invasão por etapa (fundador, 19/12):** Governança → Segurança e ameaças ganhou o bloco "Análise de invasão · etapa por etapa" (`lib/governanca-invasao.js`, puro; `painel` de `api/governanca.js` devolve `invasao`; desenho em `governanca-obs-ui.js`). Cinco etapas: Reconhecimento, Tentativa de entrada, Conta comprometida, Ganho de privilégio, Ação dentro do sistema. Sinais novos sobre a trilha (14 dias): logins inexistentes tentados, mesma tentativa em vários logins (15 min), entrou depois de ≥3 senhas erradas (30 min), entrada fora do expediente, tentativa em conta desativada, mudança de acesso à noite (grave) ou no fim de semana (aviso), várias mudanças de acesso em 1 h, ≥5 exclusões em 10 min, volume 3× acima do dia típico. Reaproveita força bruta/varredura/token inválido da v3.763. Cada achado traz "o que fazer". Graves entram nos alertas da Governança e há um quadro na Visão geral. Só avisa: não bloqueia nem guarda endereço de quem acessa.
  - **v3.778 — busca única (fundador, 19/12):** `public/busca-ui.js` põe um campo de busca na barra superior, presente em todas as telas, com seleção do tipo (Tudo · Dashboards · Relatórios · Agentes; a escolha fica guardada no navegador). Procura nos objetos do menu (só o que o perfil abre), nos cartões de Power BI e nos itens criados pelo ATLAS. No celular é o botão 🔍, que abre a busca em tela cheia. Atalho `/`. O campo "Buscar tela…" do menu lateral foi escondido (busca única).
  - **v3.777 (fundador, 19/12):** Início com faixas no desenho da de Agentes, nesta ordem: **Dashboards** (primeira), Agentes, **Relatórios**, **Telas** — um cartão por objeto (de todas as áreas, só o que o perfil abre), correndo na horizontal em carrossel com setas; a faixa de Agentes também virou carrossel. Código em `catalogo-ui.js` (`faixas()`).
  - **v3.776 (fundador, 19/12):** aba **🏛 Diretoria** na barra de abas do Início (depois de "Início"), abrindo a tela de Diretoria; só aparece para quem tem a tela liberada.
  - **v3.775 — cartões de relatórios do Power BI por departamento (fundador, 19/12):** `lib/painel-bi.js` (regra pura, testada) + ações `bi_listar`/`bi_salvar`/`bi_excluir` em `api/placar.js` (kv `painel_bi:cartoes`, sem tabela nova; todos leem, só administrador grava; alterações vão ao `placar:log`) + `public/painel-bi-ui.js`. Só aceita https de powerbi.com / powerbigov.us / fabric.microsoft.com. Link de incorporação (`/view`, `/reportEmbed`, `/rdlEmbed`, `/dashboardEmbed`) abre DENTRO do sistema (página `s0bi`, iframe); o link comum do relatório abre em nova aba (o Power BI não permite ser exibido dentro de outro site). Aparecem na página Departamentos (seção "Relatórios do Power BI" do departamento) e na tela de Diretoria (os cadastrados em Diretoria). Ainda não aparecem no menu lateral.
  - **v3.774 — Diretoria (fundador, 19/12):** `public/diretoria-ui.js` (camada sobre o menu, carregada antes de `catalogo-ui.js`; sem API nem tabela nova). (1) Grupo **Diretoria** no topo do menu com Início (tela de abertura, voltou ao menu), Diretoria, Dashboard (ao vivo), Dashboard principal e Dashboard operacional. (2) Tela `s0diretoria`: faixa horizontal de caixas com os dashboards de diretoria, faixa horizontal com os agentes e relatórios em cartões — listas `DASH`, `AGENTES`, `RELAT` no arquivo; cada cartão só aparece se o perfil pode abrir a tela. (3) `s0dirprincipal`: todos os indicadores da empresa lidos de `/api/placar` (mesma fonte do Placar de Metas), por grupo, com semáforo. (4) `s0dirop`: caixa e faturamento do mês (`/api/tv conferir`), projetos (`/api/projetos-tatico`), tarefas (`/api/todo`) e abordagens do dia (`floresta_diagnostico`), cada bloco independente. As três telas novas entram em Perfil × Telas (perfis não administradores precisam de liberação).
  - **v3.773 (fundador, 19/12):** quadro "Tudo do sistema, por departamento e por tipo" retirado da tela principal (`HOME_LIGADO = false` em `catalogo-ui.js`). Continuam o menu por tipo e a página Departamentos.
  - **v3.771 (fundador, 18/12):** Kanban da Floresta mostra, ao lado do nome de cada coluna, o tempo máximo de permanência (`prazosEtapa()` em `lib/floresta-esteira.js`, enviado como `prazos_etapa`; etapas sem regra automática usam o SLA configurado) e, em cada card, o tempo já decorrido na etapa (vermelho quando passou do máximo).
  - **v3.770:** teto na Abordagem telefônica cai de 15 para 5 dias úteis (`ESTEIRA.lig_dias`), contados da entrada na ligação; aprovado pelo fundador em 18/12.
  - **v3.769 — início do funil redefinido (fundador, 18/12):** Contato frio sobe para o Frio qualificado em 1 HORA (eram 12), com ou sem telefone. No Frio qualificado o lead sem telefone é qualificado no Apollo (`enriq_auto_dia` = 10 por dia; primeiro os do Frio qualificado, depois o estoque da Abordagem por e-mail). Com telefone → WhatsApp na liberação diária (a espera de 24 h no Frio qualificado, decisão de 14/12, foi MANTIDA). Sem telefone → Abordagem por e-mail só depois que o Apollo tentou (`ESTEIRA.apollo_horas_resposta` = 2 h após o pedido; trava de 10 dias úteis). No WhatsApp e na ligação, sem telefone continua indo direto para o e-mail.
  - **v3.768 — esteira da ligação corrigida (fundador, 18/12):** DEFEITO achado: quem entrava sozinho na Abordagem telefônica (3 dias úteis na IARA) trazia a data do WhatsApp, e o prazo de 5/7 dias da ligação contava dessa data — o lead saía para o e-mail ~2 dias úteis depois, muitas vezes com ZERO ligações (o limite era 3 por dia). Agora o prazo conta da entrada na ligação e é de 15 dias úteis (`ESTEIRA.lig_dias`). Quem ESGOTA os contatos (ligações do caminho ou `MAX_CONTATOS` do nível: 5 no nível 1, 4 nos níveis 2 e 3, somando WhatsApp e ligações) vai DIRETO para a Abordagem por e-mail, com ou sem e-mail cadastrado — NÃO congela (desfaz a regra da v3.765). `voltaParaLigacao`: quem tinha saído da ligação só por prazo e ainda não recebeu o e-mail volta para a ligação uma vez (`volta_telefone['lig:'+id]`). Kanban: quem retornou ganha também faixa e ponto VERDES, além do amarelo.
  - **v3.767 — IARA de voz sem limite diário e Kanban (pedidos do fundador, 18/12):** "ligue para todos os leads, não mais ter limites, pode ligar para os do vendedor". `voz_sem_limite` e `voz_inclui_vendedor` (padrão ligados; ⚙ Configuração desliga). A rotina liga para TODOS os prontos da Abordagem telefônica, caminhos A e B, até 20 por rodada, em 4 rodadas (10h30, 12h, 15h, 16h30 — 2 crons novos, 36 no total). Continuam valendo e NÃO devem ser removidos: 1 ligação por lead a cada 20 h, máximo de tentativas por lead, horário legal, descadastro. Tetos padrão viraram trava de segurança (`RETELL_MAX_DIA` 200, `RETELL_MAX_MIN_MES` 3.000; variável na Vercel continua mandando). Kanban: marcação AMARELA em todo lead já abordado por WhatsApp ou ligação; quem RETORNOU o contato (respondeu WhatsApp, falou por telefone, respondeu e-mail) vai para o topo da coluna com a etiqueta "↩ retornou".
  - **v3.766 — IARA de voz: 10 ligações por dia e relatório detalhado (pedido do fundador, 18/12):** `voz_auto_dia` passa a 10 (valor salvo antes desta versão deixa de valer: só conta o que tiver `voz_auto_dia_em`). A rodada das 10h30 faz metade do limite e a das 15h completa. Cada rodada fica em `rodadas` no kv da voz, inclusive quando NÃO roda (sem variáveis, fora do horário, limite zero). `lib/floresta-voz-relatorio.js` monta ligação por ligação (hora, lead, funil, situação, duração, motivo do fim, resultado, resumo), quem ficou sem ligação e por quê, e os alertas. Sai por e-mail para `COPIA_FUNDADOR` na rotina `floresta_fq` das 11h30 (parcial) e 15h30 (final), aparece em Floresta → 🩺 Raio-X → 📞 Ligações da IARA hoje, e entra no texto que o ATLAS lê. Atenção: com a grade por funil ligada, o limite de voz vem da grade; o teto mensal é `RETELL_MAX_MIN_MES` (padrão 120 min).
  - **v3.765 — Floresta: abordagem todo dia nos dois funis (pedido do fundador, 18/12):** `lib/floresta-diagnostico.js` (raio-x: meta do dia = limite diário por funil e canal, feito, prontos e o que segura cada lead; `ordenarComReserva` reserva 30% do limite para cada funil quando não há grade). `floresta().diagnostico()` grava `vendas:floresta:diag` nas rotinas `floresta_fq` e `floresta_voz`; o ATLAS lê esse texto e tem regra de não afirmar ação que não executou (ele dizia "Apollo disparado" e "regra configurada" sem fazer nada). `enriquecerAuto` pede telefone ao Apollo para leads sem telefone (`enriq_auto_dia`, padrão 15, 0 desliga; kv `vendas:floresta:enriq_auto`). Esteira: quem ganhou telefone sai da Abordagem por e-mail e volta para a fila do WhatsApp uma vez (`vendas:floresta:volta_telefone`); ligações esgotadas sem e-mail → Congelado por 90 dias. A liberação do WhatsApp agora registra no movlog também quando libera zero, com o motivo. Tela: botão 🩺 Raio-X de hoje.
  - **v3.764 — limite da Vercel:** `functions` do `vercel.json` aceita no máximo 50 entradas; a 51ª (Governança, v3.759) fez TODOS os deploys da v3.759 à v3.763 falharem sem aviso na sessão. Correção: `api/s1-*.js` num padrão só (49 entradas) e `tests/vercel-config.test.js` barra passar de 50. Depois de cada push, conferir o estado do deploy: `gh api repos/Fabiosq13/atlantyx-os/commits/<hash>/status`.
  - **v3.763 (`lib/governanca-obs.js`, `lib/governanca-sensor.js`, `public/governanca-obs-ui.js`):**
    - **Processos:** fontes (`gov:fontes`, token por fonte) avisam em `POST /api/governanca?ingest=1` (cabeçalho `x-gov-token`); eventos em `gov:proc:<fonte>:<dia>`; a guarda grava o estado de cada rotina agendada em `gov:cron:<caminho>`;
    - **Dados:** métricas de carga no aviso (linhas, rejeitadas, duplicadas, nulos) + perfil diário das tabelas do próprio banco (`gov:dados:perfil`, só leitura);
    - **LGPD:** mapa de dado pessoal pelo nome das colunas, atividades de tratamento, pedidos de titulares com prazo e incidentes (`gov:lgpd:*`);
    - **IA responsável:** a guarda lê o texto de toda chamada de IA e conta tipos sensíveis (`gov:cnt:vaz:*`, nunca o trecho); uma parte das respostas vai para um avaliador (alucinação, ética, vazamento) e o trecho é apagado depois (`gov:ia:aval:<dia>`);
    - **Ameaças:** acessos negados por rota e por origem embaralhada do dia (`gov:cnt:neg:*`) + regras de força bruta e varredura;
    - **Alerta ativo:** cron `/api/governanca?cron=vigia` a cada 15 min envia e-mail e Teams (`TEAMS_WEBHOOK_URL`), começa DESLIGADO (`gov:politica_obs`);
    - **IA de Governança:** chat especialista que lê o retrato da tela (`conversar`).

## 6. Preferências e decisões do fundador
- Ele aprova toda decisão da IA que tenha efeito externo. A IA propõe, mostra o porquê e deixa pronto.
- O QuickBooks é a verdade do faturado. A agenda é previsão e se ajusta a ele.
- Para dados financeiros e de projetos, as regras do Maestro e do QuickBooks prevalecem sobre heurísticas.
- Prática de trabalho: quando um número "sumir", mostrar o porquê (Raio-X, "Fora da conta") antes de mudar regra.
