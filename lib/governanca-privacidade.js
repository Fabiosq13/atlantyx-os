// lib/governanca-privacidade.js — v3.785: Governança › Privacidade (documentos). Regras puras, sem rede e sem banco.
// Origem: questionário de privacidade e proteção de dados enviado pelo fundador em 21/12/2026 (22 perguntas, 9 blocos).
// Para cada pergunta: a resposta dada, o(s) documento(s) que a comprovam, o que ainda falta e a ação correspondente.
// Os documentos são MINUTAS montadas com os dados da empresa (cfg). Viram "aprovado" só quando a Diretoria aprova na tela.
// Nada aqui afirma que um teste, treinamento ou designação aconteceu: campo sem dado sai como "[preencher: …]".

export const K_ESTADO = 'gov:priv:estado';
export const VERSAO_DOCS = '0.1';
const P = rotulo => '[preencher: ' + rotulo + ']';

export const CFG_CAMPOS = [
  ['empresa', 'Razão social'], ['fantasia', 'Nome fantasia'], ['cnpj', 'CNPJ'], ['endereco', 'Endereço da sede'], ['site', 'Site'],
  ['dpo_nome', 'Encarregado (DPO): nome completo'], ['dpo_email', 'Encarregado (DPO): e-mail de contato'], ['dpo_substituto', 'Substituto do encarregado'], ['dpo_desde', 'Encarregado designado em (data)'],
  ['canal_email', 'E-mail do canal do titular'], ['programa_desde', 'Programa de privacidade desde (mês/ano)'], ['aprovador', 'Quem aprova os documentos (nome e cargo)'],
  ['resp_si', 'Responsável por segurança da informação'], ['trein_periodo', 'Periodicidade do treinamento'], ['trein_ultimo', 'Último treinamento realizado (data)'],
  ['pentest_periodo', 'Periodicidade do teste de invasão'], ['pentest_ultimo', 'Último teste de invasão (data e quem executou)'], ['revisao', 'Periodicidade de revisão dos documentos'],
];
const CFG_PADRAO = { fantasia: 'Atlantyx', trein_periodo: 'anual, e na entrada de cada colaborador', pentest_periodo: 'anual, e a cada mudança relevante de arquitetura', revisao: 'anual' };
export function cfgLimpa(c = {}) { const o = {}; for (const [k] of CFG_CAMPOS) { const v = String(c[k] ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200); if (v) o[k] = v; } return o; }
// cfg com os vazios preenchidos por marcador visível
export function cfgCheia(c = {}) { const l = { ...CFG_PADRAO, ...cfgLimpa(c) }, o = {}; for (const [k, rot] of CFG_CAMPOS) o[k] = l[k] || P(rot.toLowerCase()); o.nome = l.fantasia || l.empresa || P('nome da empresa'); return o; }
export const cfgFaltando = c => { const l = { ...CFG_PADRAO, ...cfgLimpa(c) }; return CFG_CAMPOS.filter(([k]) => !l[k]).map(([k, r]) => ({ campo: k, rotulo: r })); };

// ── as 22 perguntas do questionário, com a resposta dada pelo fundador ──
// resposta: sim | andamento | nao | na | pendente (não respondida). alerta = ponto que merece revisão antes de enviar.
export const QUESTOES = [
  { id: 'q01', bloco: 'Governança e estrutura de programas', pergunta: 'A empresa possui um Programa de Privacidade e Proteção de Dados formalmente estruturado? Desde quando?', resposta: 'sim', docs: ['programa'], acoes: ['a01'], alerta: 'A pergunta pede a data de início: preencha "Programa de privacidade desde" nos dados da empresa.' },
  { id: 'q02', bloco: 'Governança e estrutura de programas', pergunta: 'A empresa possui um Delegado de Proteção de Dados (DPO) designado em seu site?', resposta: 'sim', docs: ['dpo'], acoes: ['a02'], alerta: 'A regra da ANPD exige ato formal (escrito, datado e assinado) e nome e contato do encarregado em local de destaque no site. Confirme os dois antes de enviar "Sim".' },
  { id: 'q03', bloco: 'Governança e estrutura de programas', pergunta: 'A empresa mapeia os dados pessoais que coleta e processa, incluindo finalidade, base legal e período de retenção?', resposta: 'sim', justificativa: 'Período de retenção em andamento.', docs: ['mapa', 'retencao'], acoes: ['a03'] },
  { id: 'q04', bloco: 'Governança e estrutura de programas', pergunta: 'A empresa possui uma matriz de risco relacionada à privacidade e proteção de dados?', resposta: 'andamento', justificativa: 'Estamos implementando a matriz de risco; os demais já foram aplicados.', docs: ['risco'], acoes: ['a04'] },
  { id: 'q05', bloco: 'Políticas e procedimentos', pergunta: 'A empresa possui uma Política de Privacidade formalmente estruturada e divulgada, alinhada à LGPD e revisada periodicamente?', resposta: 'andamento', justificativa: 'Estamos ajustando e colocando as políticas no sistema interno de controle. Todo projeto tem a etapa de governança e segurança, elaborada de acordo com a política de LGPD do cliente.', docs: ['politica_priv'], acoes: ['a05'] },
  { id: 'q06', bloco: 'Políticas e procedimentos', pergunta: 'A empresa possui um plano de resposta a incidentes de segurança que cubra dados pessoais e especifique como e quando notificar a ANPD e os titulares?', resposta: 'andamento', justificativa: 'Documento em atualização, com término em 02/2027.', docs: ['incidentes'], acoes: ['a06'] },
  { id: 'q07', bloco: 'Políticas e procedimentos', pergunta: 'A empresa usa cookies e tecnologias similares em seu site? Como informa os usuários e obtém consentimento?', resposta: 'pendente', docs: ['cookies'], acoes: ['a07'], alerta: 'Pergunta sem resposta no questionário. Depende de conferir o que o site realmente usa.' },
  { id: 'q08', bloco: 'Avaliação de risco', pergunta: 'A empresa realiza avaliações de impacto e prepara Relatórios de Impacto à Proteção de Dados Pessoais para atividades de alto risco?', resposta: 'sim', docs: ['ripd'], acoes: ['a08'], alerta: '"Sim" pede evidência: ao menos um relatório de impacto já feito, guardado.' },
  { id: 'q09', bloco: 'Avaliação de risco', pergunta: 'A empresa analisa novos projetos sob a perspectiva da proteção de dados pessoais e da privacidade?', resposta: 'sim', docs: ['projetos'], acoes: ['a08'] },
  { id: 'q10', bloco: 'Gestão de terceiros', pergunta: 'A empresa realiza a devida diligência sobre terceiros com quem compartilha dados pessoais antes do contrato?', resposta: 'sim', docs: ['terceiros', 'operadores'], acoes: ['a09'] },
  { id: 'q11', bloco: 'Gestão de terceiros', pergunta: 'A empresa compartilha dados pessoais com terceiros? Quais medidas de segurança são adotadas? Existem cláusulas de proteção de dados?', resposta: 'pendente', docs: ['operadores', 'clausulas'], acoes: ['a09'], alerta: 'Pergunta sem resposta. A resposta correta tende a ser "Sim": hospedagem, banco, CRM, e-mail, mensageria e IA são operadores que recebem dados pessoais.' },
  { id: 'q12', bloco: 'Canal de comunicação com o titular', pergunta: 'A empresa possui um canal para receber e responder às perguntas dos titulares sobre privacidade?', resposta: 'andamento', docs: ['titulares'], acoes: ['a10'] },
  { id: 'q13', bloco: 'Canal de comunicação com o titular', pergunta: 'A empresa garante aos titulares o exercício de seus direitos (acesso, retificação, exclusão, portabilidade e oposição)?', resposta: 'sim', docs: ['titulares'], acoes: ['a10'], alerta: 'Coerência: o canal está "em andamento" (pergunta anterior) e esta resposta é "Sim". Quem lê pode questionar como o direito é exercido sem canal publicado.' },
  { id: 'q14', bloco: 'Transferência internacional', pergunta: 'A empresa realiza transferências internacionais de dados? Para quais países e com qual finalidade?', resposta: 'nao', docs: ['transferencia', 'operadores'], acoes: ['a11'], alerta: 'Revisar antes de enviar. Usar fornecedor de nuvem, CRM ou IA com servidores fora do Brasil conta como transferência internacional. Confirme onde cada fornecedor guarda os dados.' },
  { id: 'q15', bloco: 'Transferência internacional', pergunta: 'No caso de transferência internacional, qual a base legal e qual mecanismo é utilizado?', resposta: 'na', docs: ['transferencia'], acoes: ['a11'], alerta: 'Depende da pergunta anterior. Se houver transferência, o mecanismo usual são as cláusulas-padrão contratuais aprovadas pela ANPD.' },
  { id: 'q16', bloco: 'Transferência internacional', pergunta: 'Os titulares são notificados sobre a transferência? Como?', resposta: 'na', docs: ['transferencia', 'politica_priv'], acoes: ['a11'], alerta: 'Depende das duas anteriores. Se houver transferência, a Política de Privacidade precisa informar.' },
  { id: 'q17', bloco: 'Treinamento e cultura', pergunta: 'Os funcionários recebem treinamento periódico sobre a LGPD e a importância da proteção de dados pessoais?', resposta: 'sim', docs: ['treinamento'], acoes: ['a12'], alerta: '"Sim" pede evidência: lista de presença e conteúdo do último treinamento.' },
  { id: 'q18', bloco: 'Segurança da informação', pergunta: 'A empresa tem uma Política de Segurança da Informação?', resposta: 'sim', docs: ['psi'], acoes: ['a01'] },
  { id: 'q19', bloco: 'Segurança da informação', pergunta: 'A empresa possui políticas sobre períodos de retenção de dados (Política de Retenção e Descarte)?', resposta: 'sim', docs: ['retencao'], acoes: ['a03'], alerta: 'Coerência: a pergunta do mapeamento diz que o período de retenção está em andamento.' },
  { id: 'q20', bloco: 'Segurança da informação', pergunta: 'A empresa implementa medidas técnicas e organizacionais de segurança (firewalls, criptografia, controle de acesso, backups e auditoria)?', resposta: 'sim', docs: ['medidas'], acoes: ['a13'] },
  { id: 'q21', bloco: 'Segurança da informação', pergunta: 'A empresa realiza testes de segurança (pentesting) em seus sistemas e aplicações?', resposta: 'sim', docs: ['pentest'], acoes: ['a14'], alerta: '"Sim" pede evidência: relatório do último teste, com data e quem executou. Verificação automática interna não é o mesmo que teste de invasão.' },
  { id: 'q22', bloco: 'Segurança da informação', pergunta: 'Os funcionários são treinados em segurança da informação e melhores práticas para proteger dados pessoais?', resposta: 'sim', docs: ['treinamento'], acoes: ['a12'] },
];
export const RESPOSTAS = { sim: 'Sim', andamento: 'Em andamento', nao: 'Não', na: 'Não aplicável', pendente: 'Sem resposta' };

// ── plano de ação ──
export const ACOES = [
  { id: 'a01', titulo: 'Revisar, aprovar e assinar as minutas (Programa de Privacidade, Política de Segurança da Informação e demais)', dono: 'Diretoria', prazo: '2027-01-29', prioridade: 'alta' },
  { id: 'a02', titulo: 'Assinar o ato formal de designação do encarregado (e do substituto) e publicar nome e contato em local de destaque no site', dono: 'Diretoria', prazo: '2027-01-15', prioridade: 'alta' },
  { id: 'a03', titulo: 'Concluir os períodos de retenção em cada atividade do mapeamento e aplicar a tabela de retenção e descarte', dono: 'Encarregado', prazo: '2027-01-29', prioridade: 'alta' },
  { id: 'a04', titulo: 'Concluir a matriz de risco: revisar notas, definir dono e data de cada tratamento', dono: 'Encarregado', prazo: '2027-01-29', prioridade: 'alta' },
  { id: 'a05', titulo: 'Publicar a Política de Privacidade no site e no sistema interno', dono: 'Encarregado', prazo: '2027-01-29', prioridade: 'alta' },
  { id: 'a06', titulo: 'Concluir o Plano de Resposta a Incidentes e fazer um exercício simulado', dono: 'Segurança da informação', prazo: '2027-02-26', prioridade: 'alta' },
  { id: 'a07', titulo: 'Verificar quais cookies e rastreadores o site usa, responder a pergunta do questionário e publicar aviso e política de cookies', dono: 'Marketing', prazo: '2027-01-15', prioridade: 'media' },
  { id: 'a08', titulo: 'Guardar como evidência um relatório de impacto e uma avaliação de privacidade de projeto recente', dono: 'Encarregado', prazo: '2027-02-12', prioridade: 'media' },
  { id: 'a09', titulo: 'Fechar o registro de terceiros: aplicar o questionário de diligência e conferir as cláusulas de proteção de dados de cada contrato', dono: 'Jurídico', prazo: '2027-02-26', prioridade: 'alta' },
  { id: 'a10', titulo: 'Criar e publicar o canal do titular (e-mail dedicado e página no site) e testar um pedido do início ao fim', dono: 'Encarregado', prazo: '2027-01-29', prioridade: 'alta' },
  { id: 'a11', titulo: 'Confirmar em que país cada fornecedor guarda os dados e rever a resposta sobre transferência internacional', dono: 'Tecnologia', prazo: '2027-01-15', prioridade: 'alta' },
  { id: 'a12', titulo: 'Realizar o treinamento de LGPD e segurança e guardar lista de presença e conteúdo', dono: 'Pessoas', prazo: '2027-02-26', prioridade: 'media' },
  { id: 'a13', titulo: 'Conferir as medidas técnicas declaradas contra a configuração real (dois fatores, backups, registros de auditoria)', dono: 'Tecnologia', prazo: '2027-02-12', prioridade: 'media' },
  { id: 'a14', titulo: 'Contratar ou registrar o teste de invasão e guardar o relatório e o plano de correção', dono: 'Segurança da informação', prazo: '2027-03-31', prioridade: 'media' },
  { id: 'a15', titulo: 'Responder as duas perguntas em branco do questionário (cookies e compartilhamento com terceiros) e rever as respostas com alerta', dono: 'Diretoria', prazo: '2027-01-15', prioridade: 'alta' },
];
export const STATUS_ACAO = ['a fazer', 'em andamento', 'concluída'];
export function acaoLimpa(base, e = {}) {
  const st = STATUS_ACAO.includes(e.status) ? e.status : 'a fazer'; const d = s => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : '');
  return { ...base, status: st, dono: String(e.dono || base.dono).slice(0, 80), prazo: d(e.prazo) || base.prazo, obs: String(e.obs || '').slice(0, 300), ...(e.concluida_em ? { concluida_em: String(e.concluida_em).slice(0, 10) } : {}) };
}
export const acoesComEstado = (estado = {}) => ACOES.map(a => acaoLimpa(a, (estado.acoes || {})[a.id] || {}));
export const atrasada = (a, hoje) => a.status !== 'concluída' && !!a.prazo && a.prazo < String(hoje || new Date().toISOString().slice(0, 10));

// ── terceiros (operadores) conhecidos da operação: o país de armazenamento precisa ser confirmado ──
export const OPERADORES = [
  ['Hospedagem da aplicação', 'Hospedagem do sistema interno', 'Dados de usuários e registros de uso', 'A confirmar'],
  ['Banco de dados em nuvem', 'Armazenamento dos dados do sistema', 'Cadastros, contatos comerciais, financeiro', 'A confirmar'],
  ['CRM', 'Gestão de contatos e oportunidades', 'Nome, cargo, e-mail e telefone de contatos comerciais', 'A confirmar'],
  ['Sistema financeiro e contábil', 'Faturamento e contas', 'Dados de clientes, fornecedores e prestadores', 'A confirmar'],
  ['E-mail e agenda corporativos', 'Comunicação e reuniões', 'Nome, e-mail e conteúdo das mensagens', 'A confirmar'],
  ['Hospedagem de e-mail do domínio', 'Caixas de e-mail da empresa', 'Nome, e-mail e conteúdo das mensagens', 'A confirmar'],
  ['Provedor de modelos de IA', 'Geração de textos e análises', 'Trechos de texto enviados nas solicitações', 'A confirmar'],
  ['Mensageria (WhatsApp)', 'Avisos e atendimento', 'Nome e telefone', 'A confirmar'],
  ['Base de contatos para prospecção', 'Enriquecimento de contatos comerciais', 'Nome, cargo, e-mail e telefone profissional', 'A confirmar'],
  ['Telefonia e voz', 'Ligações comerciais', 'Nome, telefone e gravação quando houver', 'A confirmar'],
  ['Redes sociais e anúncios', 'Publicação e campanhas', 'Dados de audiência agregados', 'A confirmar'],
  ['Contabilidade externa', 'Obrigações fiscais e trabalhistas', 'Dados de sócios, colaboradores e prestadores', 'Brasil (a confirmar)'],
];

// ── matriz de risco ──
const NIVEL = n => (n >= 15 ? 'Alto' : n >= 8 ? 'Médio' : 'Baixo');
export const RISCOS = [
  ['Acesso indevido por credencial vazada ou fraca', 'Todos os titulares', 3, 5, 'Dois fatores, senha forte, bloqueio por tentativas, revisão trimestral de acessos'],
  ['Vazamento por erro humano (envio ao destinatário errado, link aberto)', 'Clientes e contatos', 3, 4, 'Treinamento, conferência antes do envio, compartilhamento com prazo'],
  ['Dados guardados além do prazo necessário', 'Todos os titulares', 4, 3, 'Tabela de retenção, descarte agendado e registrado'],
  ['Operador sem cláusulas de proteção de dados', 'Todos os titulares', 3, 4, 'Diligência antes do contrato, cláusulas-padrão, revisão anual'],
  ['Transferência internacional sem mecanismo válido', 'Todos os titulares', 3, 4, 'Mapear países, cláusulas-padrão contratuais, informar na Política'],
  ['Pedido de titular não atendido no prazo', 'Titular solicitante', 2, 4, 'Canal único, registro com prazo, alerta de vencimento'],
  ['Incidente não comunicado no prazo legal', 'Titulares afetados', 2, 5, 'Plano de resposta, exercício anual, contatos de plantão'],
  ['Dados pessoais enviados a ferramenta de IA sem necessidade', 'Clientes e contatos', 3, 4, 'Minimização, mascaramento, política de uso de IA'],
  ['Dados reais de cliente em ambiente de teste', 'Titulares do cliente', 2, 5, 'Somente dados sintéticos em teste; revisão antes da publicação'],
  ['Indisponibilidade ou perda de dados', 'Todos os titulares', 2, 4, 'Backups testados, plano de continuidade'],
  ['Tratamento sem base legal definida', 'Contatos de prospecção', 3, 3, 'Base legal por atividade no mapeamento; teste de legítimo interesse'],
  ['Colaborador ou prestador sem treinamento', 'Todos os titulares', 3, 3, 'Treinamento na entrada e anual, com registro'],
  ['Segredo ou chave exposto em código ou registro', 'Todos os titulares', 2, 5, 'Segredos só em cofre de variáveis; varredura automática'],
  ['Cookies de rastreamento sem consentimento', 'Visitantes do site', 3, 2, 'Aviso com opção de recusa; só essenciais por padrão'],
].map(([risco, titulares, p, i, controles], k) => ({ id: 'R' + String(k + 1).padStart(2, '0'), risco, titulares, probabilidade: p, impacto: i, nota: p * i, nivel: NIVEL(p * i), controles }));

// ── tabela de retenção ──
export const RETENCAO = [
  ['Cadastro e contrato de clientes', 'Durante o contrato e 5 anos após o fim', 'Execução de contrato e obrigação legal', 'Exclusão ou anonimização'],
  ['Documentos fiscais e contábeis', '5 anos (ou o prazo fiscal aplicável)', 'Obrigação legal', 'Exclusão segura'],
  ['Dados de colaboradores e prestadores', 'Durante o vínculo e pelos prazos trabalhistas e previdenciários aplicáveis', 'Obrigação legal e execução de contrato', 'Exclusão segura'],
  ['Currículos e dados de candidatos', 'Até 12 meses após o processo seletivo', 'Procedimentos preliminares de contrato ou consentimento', 'Exclusão'],
  ['Contatos de prospecção comercial', 'Enquanto houver interesse legítimo; exclusão imediata a pedido', 'Legítimo interesse', 'Exclusão e lista de bloqueio'],
  ['Registros de acesso ao sistema', '6 meses, no mínimo', 'Obrigação legal', 'Exclusão automática'],
  ['Trilha de auditoria', '12 meses', 'Legítimo interesse (segurança)', 'Exclusão automática'],
  ['Gravações e transcrições de reuniões', 'Até 12 meses, salvo exigência contratual', 'Legítimo interesse ou consentimento', 'Exclusão'],
  ['Pedidos de titulares e respostas', '5 anos', 'Exercício regular de direitos', 'Exclusão'],
  ['Registros de incidentes', '5 anos, no mínimo', 'Obrigação regulatória', 'Arquivo e exclusão'],
  ['Dados tratados em nome de clientes (como operadora)', 'Conforme o contrato; devolução ou exclusão ao fim', 'Instrução do controlador', 'Devolução ou exclusão com termo'],
];

// ── catálogo de documentos ──
const D = (id, titulo, tipo, resumo) => ({ id, titulo, tipo, resumo });
export const DOCS = [
  D('programa', 'Programa de Privacidade e Proteção de Dados', 'documento', 'Estrutura, papéis, pilares e ciclo anual do programa'),
  D('dpo', 'Ato de designação do Encarregado (DPO)', 'documento', 'Ato formal e texto para publicar no site'),
  D('mapa', 'Mapeamento de dados pessoais (registro das operações)', 'matriz', 'Atividades, dados, finalidade, base legal, retenção e compartilhamento'),
  D('risco', 'Matriz de risco de privacidade', 'matriz', 'Riscos, probabilidade, impacto, nível e controles'),
  D('politica_priv', 'Política de Privacidade', 'documento', 'Texto para o site e para o sistema'),
  D('incidentes', 'Plano de Resposta a Incidentes', 'documento', 'Etapas, prazos de comunicação à ANPD e aos titulares'),
  D('cookies', 'Política de Cookies e texto do aviso', 'documento', 'Tipos de cookie, consentimento e texto do aviso'),
  D('ripd', 'Relatório de Impacto: procedimento e modelo', 'documento', 'Quando fazer e o modelo para preencher'),
  D('projetos', 'Avaliação de privacidade em novos projetos', 'documento', 'Lista de verificação para a etapa de governança e segurança'),
  D('terceiros', 'Diligência de terceiros: procedimento e questionário', 'documento', 'Como avaliar um fornecedor antes do contrato'),
  D('operadores', 'Registro de terceiros que recebem dados pessoais', 'matriz', 'Quem recebe, para quê, quais dados e onde ficam'),
  D('clausulas', 'Cláusulas de proteção de dados para contratos', 'documento', 'Cláusulas-modelo para fornecedores e para clientes'),
  D('titulares', 'Atendimento aos direitos dos titulares', 'documento', 'Canal, prazos, passo a passo e modelos de resposta'),
  D('transferencia', 'Transferência internacional de dados', 'documento', 'Posição da empresa, como verificar e o que fazer se houver'),
  D('treinamento', 'Plano de treinamento e conscientização', 'documento', 'Conteúdo, público, periodicidade e lista de presença'),
  D('psi', 'Política de Segurança da Informação', 'documento', 'Diretrizes, responsabilidades e regras de uso'),
  D('retencao', 'Política de Retenção e Descarte', 'documento', 'Regras e tabela de prazos por tipo de dado'),
  D('medidas', 'Medidas técnicas e organizacionais', 'matriz', 'Controles adotados e como comprovar cada um'),
  D('pentest', 'Política de testes de segurança', 'documento', 'Escopo, periodicidade, tratamento de achados e modelo de registro'),
  D('plano', 'Plano de ação', 'matriz', 'Ações, responsáveis, prazos e situação'),
  D('respostas', 'Respostas ao questionário com evidências', 'matriz', 'Cada pergunta, a resposta, o documento e o que falta'),
];
const docPorId = id => DOCS.find(d => d.id === id);

// blocos: ['h', texto] · ['p', texto] · ['ul', [itens]] · ['ol', [itens]] · ['t', { cab, linhas }]
const h = t => ['h', t], p = t => ['p', t], ul = l => ['ul', l], ol = l => ['ol', l], t = (cab, linhas) => ['t', { cab, linhas }];
const br = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || ''); };

const CORPO = {
  programa: c => [
    h('1. Objetivo'), p(`Este documento estrutura o Programa de Privacidade e Proteção de Dados da ${c.nome}, em vigor desde ${c.programa_desde}. Ele define como a empresa cumpre a Lei nº 13.709/2018 (LGPD) e as normas da ANPD nos dados que trata como controladora e como operadora de seus clientes.`),
    h('2. Alcance'), p('Aplica-se a sócios, colaboradores, prestadores de serviço, parceiros e fornecedores que tratem dados pessoais em nome da empresa, em qualquer sistema, projeto ou canal.'),
    h('3. Papéis e responsabilidades'), t(['Papel', 'Responsabilidade'], [['Diretoria', 'Aprova o programa, as políticas e os recursos; decide sobre riscos altos'], ['Encarregado (DPO): ' + c.dpo_nome, 'Orienta a empresa, atende titulares e a ANPD, acompanha o programa'], ['Segurança da informação: ' + c.resp_si, 'Mantém os controles técnicos e responde a incidentes'], ['Líderes de projeto', 'Aplicam a avaliação de privacidade em cada projeto'], ['Todos', 'Cumprem as políticas e comunicam incidentes e dúvidas']]),
    h('4. Pilares do programa'), ol(['Governança: políticas aprovadas, encarregado designado e revisão ' + c.revisao + '.', 'Mapeamento: registro das operações de tratamento, com finalidade, base legal e retenção.', 'Riscos: matriz de risco e relatório de impacto para tratamentos de alto risco.', 'Direitos dos titulares: canal único, prazos e registro de cada pedido.', 'Terceiros: diligência antes do contrato e cláusulas de proteção de dados.', 'Segurança: medidas técnicas e organizacionais, testes e plano de resposta a incidentes.', 'Pessoas: treinamento na entrada e periódico.', 'Melhoria contínua: indicadores, auditoria interna e plano de ação.']),
    h('5. Privacidade nos projetos de clientes'), p('Todo projeto tem uma etapa de governança e segurança. Nela a equipe aplica a avaliação de privacidade, segue a política de proteção de dados do cliente e registra as decisões. Dados reais de clientes não são usados em ambiente de teste.'),
    h('6. Indicadores'), ul(['Pedidos de titulares recebidos e atendidos no prazo', 'Incidentes registrados e tempo de resposta', 'Percentual de pessoas treinadas no período', 'Ações do plano concluídas no prazo', 'Fornecedores com diligência e cláusulas em dia']),
    h('7. Documentos do programa'), ul(DOCS.filter(d => d.id !== 'programa').map(d => d.titulo)),
    h('8. Revisão'), p(`Este programa é revisado com periodicidade ${c.revisao}, ou antes, quando houver mudança de lei, de serviço ou incidente relevante.`)],
  dpo: c => [
    h('1. Ato de designação'), p(`${c.empresa}, inscrita no CNPJ sob o nº ${c.cnpj}, com sede em ${c.endereco}, por este ato formal designa ${c.dpo_nome} como Encarregado pelo Tratamento de Dados Pessoais, nos termos do art. 41 da LGPD e da Resolução CD/ANPD nº 18/2024, a partir de ${c.dpo_desde}.`),
    p(`Nas ausências, impedimentos e vacâncias, a função será exercida por ${c.dpo_substituto}.`),
    h('2. Forma de atuação'), p('O encarregado atua com autonomia técnica, tem acesso direto à Diretoria e recebe os recursos necessários. A empresa evita situações de conflito de interesse na função.'),
    h('3. Atividades'), ul(['Receber reclamações e comunicações dos titulares, prestar esclarecimentos e adotar providências', 'Receber comunicações da ANPD e adotar providências', 'Orientar colaboradores e contratados sobre as práticas de proteção de dados', 'Apoiar o registro das operações, os relatórios de impacto, a resposta a incidentes e a avaliação de novos projetos', 'Acompanhar o plano de ação e reportar à Diretoria']),
    h('4. Divulgação'), p('A identidade e o contato do encarregado ficam em local de destaque e de fácil acesso no site da empresa e são mantidos atualizados.'),
    h('5. Texto para publicar no site'), p(`Encarregado pelo Tratamento de Dados Pessoais: ${c.dpo_nome}. Contato: ${c.dpo_email}. Para exercer seus direitos como titular de dados, escreva para ${c.canal_email}.`),
    h('6. Assinatura'), p(`Local e data: ____________________. Assinatura do representante legal (${c.aprovador}): ____________________. Ciente do encarregado: ____________________.`)],
  politica_priv: c => [
    h('1. Quem somos'), p(`${c.empresa} (${c.nome}), CNPJ ${c.cnpj}, com sede em ${c.endereco}, é a controladora dos dados pessoais descritos nesta política. Quando presta serviços a clientes, atua como operadora e segue as instruções e a política de cada cliente.`),
    h('2. Quais dados tratamos'), ul(['Dados de contato profissional: nome, cargo, empresa, e-mail e telefone', 'Dados de clientes e fornecedores: cadastro, contrato, faturamento e pagamentos', 'Dados de colaboradores, prestadores e candidatos', 'Dados de uso do site e dos sistemas: registros de acesso e cookies', 'Dados recebidos de clientes para a execução dos projetos contratados']),
    h('3. Para que usamos e com qual base legal'), t(['Finalidade', 'Base legal'], [['Prestar os serviços contratados', 'Execução de contrato'], ['Cumprir obrigações fiscais, contábeis e trabalhistas', 'Obrigação legal'], ['Contato comercial com empresas', 'Legítimo interesse'], ['Processos seletivos', 'Procedimentos preliminares de contrato'], ['Segurança e prevenção a fraudes', 'Legítimo interesse'], ['Comunicações de marketing que dependam de aceite', 'Consentimento']]),
    h('4. Com quem compartilhamos'), p('Compartilhamos dados apenas com fornecedores que nos apoiam na operação (hospedagem, banco de dados, e-mail, gestão de clientes, financeiro, mensageria e inteligência artificial), sob contrato com cláusulas de proteção de dados, e com autoridades quando a lei exige. Não vendemos dados pessoais.'),
    h('5. Transferência internacional'), p('Alguns fornecedores podem armazenar dados fora do Brasil. Quando isso ocorre, a transferência é feita com as garantias previstas na LGPD e nas normas da ANPD. ' + P('países e mecanismo, depois de confirmar com cada fornecedor')),
    h('6. Por quanto tempo guardamos'), p('Guardamos os dados pelo tempo necessário à finalidade e aos prazos legais, conforme a Política de Retenção e Descarte. Depois disso, os dados são excluídos ou anonimizados.'),
    h('7. Seus direitos'), p(`Você pode pedir confirmação e acesso, correção, anonimização, bloqueio ou eliminação, portabilidade, informação sobre compartilhamento, revogação do consentimento e oposição ao tratamento. Escreva para ${c.canal_email}. Respondemos nos prazos da LGPD.`),
    h('8. Segurança'), p('Adotamos controle de acesso, criptografia em trânsito, cópias de segurança, registro de auditoria e treinamento das pessoas. Nenhum sistema é totalmente imune; em caso de incidente relevante, comunicamos a ANPD e os titulares afetados.'),
    h('9. Cookies'), p('O uso de cookies está descrito na Política de Cookies.'),
    h('10. Encarregado'), p(`${c.dpo_nome} — ${c.dpo_email}.`),
    h('11. Atualizações'), p(`Esta política é revisada com periodicidade ${c.revisao}. A versão vigente fica publicada em ${c.site}.`)],
  incidentes: c => [
    h('1. Objetivo'), p('Definir como a empresa detecta, contém, avalia, comunica e encerra incidentes de segurança com dados pessoais, incluindo como e quando comunicar a ANPD e os titulares.'),
    h('2. O que é incidente'), p('Qualquer evento confirmado que comprometa a confidencialidade, a integridade ou a disponibilidade de dados pessoais: acesso indevido, vazamento, perda, alteração ou indisponibilidade.'),
    h('3. Equipe de resposta'), t(['Papel', 'Quem', 'O que faz'], [['Coordenação', c.resp_si, 'Conduz a resposta e registra as decisões'], ['Encarregado', c.dpo_nome, 'Avalia o risco aos titulares e faz as comunicações'], ['Diretoria', c.aprovador, 'Decide sobre comunicação externa e recursos'], ['Tecnologia', 'Equipe técnica', 'Contém, investiga e recupera'], ['Jurídico', 'Assessoria jurídica', 'Apoia a avaliação e os contratos']]),
    h('4. Etapas'), ol(['Detecção e registro: quem percebe comunica imediatamente a coordenação. O incidente é registrado no sistema de governança.', 'Contenção: isolar o acesso, trocar credenciais e preservar as evidências.', 'Avaliação: quais dados, quantos titulares, se há dados sensíveis, financeiros ou de autenticação, e se há risco ou dano relevante.', 'Comunicação: conforme a seção 5.', 'Erradicação e recuperação: corrigir a causa, restaurar e validar.', 'Lições aprendidas: relatório final, ações corretivas e atualização da matriz de risco.']),
    h('5. Comunicação à ANPD e aos titulares'), p('Quando o incidente puder acarretar risco ou dano relevante aos titulares, a empresa, como controladora, comunica a ANPD e os titulares afetados em até 3 dias úteis contados do conhecimento de que o incidente afetou dados pessoais (Resolução CD/ANPD nº 15/2024). A comunicação à ANPD pode ser complementada em até 20 dias úteis.'),
    ul(['A comunicação à ANPD é feita pelo formulário eletrônico da Autoridade.', 'A comunicação aos titulares usa linguagem simples e é direta e individual sempre que possível: o que aconteceu, quais dados, riscos, medidas tomadas, o que o titular pode fazer e o contato do encarregado.', 'Em até 3 dias úteis após o fim do prazo de comunicação aos titulares, a empresa junta à ANPD a declaração de que a comunicação foi feita.', 'Quando a empresa atua como operadora, comunica o cliente controlador sem demora, no prazo do contrato, para que ele avalie e comunique.']),
    h('6. Registro'), p('Todo incidente é registrado, comunicado ou não, e o registro é guardado por no mínimo 5 anos: data do conhecimento, descrição, dados e titulares afetados, avaliação de risco, medidas e a decisão sobre comunicar, com a justificativa.'),
    h('7. Exercício'), p('A equipe faz um exercício simulado por ano e registra o resultado.'),
    h('8. Contatos de plantão'), p(P('telefones e e-mails da equipe de resposta e dos fornecedores críticos'))],
  cookies: c => [
    h('1. O que são cookies'), p('Cookies são pequenos arquivos gravados no navegador para que o site funcione, lembre preferências ou meça o uso.'),
    h('2. Cookies que usamos'), p('A tabela abaixo deve refletir o que o site realmente usa. ' + P('preencher depois da verificação do site')), t(['Tipo', 'Para quê', 'Precisa de consentimento'], [['Estritamente necessários', 'Funcionamento e segurança do site', 'Não'], ['Desempenho e análise', 'Medir visitas e melhorar o site', 'Sim'], ['Marketing', 'Medir campanhas e personalizar anúncios', 'Sim']]),
    h('3. Como pedimos consentimento'), ul(['Na primeira visita aparece um aviso com as opções Aceitar, Recusar e Configurar.', 'Somente os cookies necessários são ativados antes da escolha.', 'Recusar é tão fácil quanto aceitar, e a escolha pode ser mudada a qualquer momento.', 'A escolha fica registrada por até 12 meses.']),
    h('4. Texto do aviso'), p('Usamos cookies necessários para o site funcionar e, com a sua permissão, cookies de análise e de marketing. Você pode aceitar, recusar ou escolher quais ativar. Saiba mais na Política de Cookies.'),
    h('5. Como desativar'), p('Além do aviso, é possível bloquear cookies nas configurações do navegador. Alguns recursos podem deixar de funcionar.'),
    h('6. Contato'), p(`Dúvidas: ${c.canal_email}.`)],
  ripd: c => [
    h('1. Quando fazer'), p('O Relatório de Impacto à Proteção de Dados Pessoais é feito antes do início de tratamentos de alto risco. Considere alto risco quando houver ao menos um critério geral e um específico.'),
    t(['Critérios gerais', 'Critérios específicos'], [['Tratamento em larga escala', 'Uso de tecnologia emergente ou inovadora, como inteligência artificial'], ['Tratamento que possa afetar significativamente interesses e direitos dos titulares', 'Vigilância ou controle de zonas acessíveis ao público'], ['', 'Decisões tomadas unicamente por tratamento automatizado'], ['', 'Dados sensíveis ou de crianças, adolescentes e idosos']]),
    h('2. Quem faz'), p(`O líder do projeto preenche, com apoio do encarregado (${c.dpo_nome}). A Diretoria aprova quando o risco residual for alto.`),
    h('3. Modelo do relatório'), ol(['Identificação: projeto, cliente, responsável, data e versão.', 'Descrição do tratamento: dados, titulares, volume, origem, fluxo, sistemas, operadores e retenção.', 'Finalidade e base legal.', 'Necessidade e proporcionalidade: por que cada dado é necessário e alternativas menos invasivas.', 'Riscos aos titulares: lista com probabilidade, impacto e nível.', 'Medidas, salvaguardas e mecanismos de mitigação para cada risco.', 'Risco residual e decisão.', 'Parecer do encarregado.', 'Aprovação e data da próxima revisão.']),
    h('4. Guarda'), p('Os relatórios ficam arquivados no sistema de governança e são revistos quando o tratamento muda.')],
  projetos: c => [
    h('1. Quando aplicar'), p('Em todo projeto novo ou mudança relevante, na etapa de governança e segurança, antes do desenvolvimento.'),
    h('2. Lista de verificação'), t(['Pergunta', 'Resposta', 'Evidência'], [['O projeto trata dados pessoais? Quais?', '', ''], ['Há dados sensíveis, financeiros ou de crianças?', '', ''], ['A Atlantyx atua como controladora ou operadora?', '', ''], ['Qual a finalidade e a base legal (ou a instrução do cliente)?', '', ''], ['Todos os dados são necessários? Dá para reduzir ou mascarar?', '', ''], ['Onde os dados ficam e quem acessa?', '', ''], ['Algum dado sai do Brasil?', '', ''], ['Há uso de inteligência artificial? Com quais dados?', '', ''], ['Os ambientes de teste usam somente dados sintéticos?', '', ''], ['Qual o prazo de retenção e como é o descarte ao fim do projeto?', '', ''], ['Há novos fornecedores? A diligência foi feita?', '', ''], ['Como o titular exerce seus direitos?', '', ''], ['O projeto exige relatório de impacto?', '', ''], ['A política de proteção de dados do cliente foi lida e aplicada?', '', '']]),
    h('3. Resultado'), p('O líder do projeto registra as respostas e o encarregado dá o parecer: aprovado, aprovado com condições ou exige relatório de impacto.'),
    h('4. Responsáveis'), p(`Líder do projeto e encarregado (${c.dpo_nome}).`)],
  terceiros: c => [
    h('1. Objetivo'), p('Avaliar, antes do contrato, todo terceiro que vá receber ou acessar dados pessoais tratados pela empresa.'),
    h('2. Passo a passo'), ol(['Classificar o terceiro pelo risco: baixo (sem dados pessoais), médio (dados de contato) ou alto (volume grande, dados sensíveis ou financeiros).', 'Aplicar o questionário da seção 3 aos de risco médio e alto.', 'Avaliar as respostas e pedir evidências aos de risco alto.', 'Incluir as cláusulas de proteção de dados no contrato.', 'Registrar o terceiro no Registro de terceiros.', 'Reavaliar todo ano e a cada mudança relevante.']),
    h('3. Questionário'), t(['Pergunta', 'Resposta', 'Evidência'], [['Possui encarregado e política de privacidade publicada?', '', ''], ['Em que país os dados são armazenados e processados?', '', ''], ['Usa suboperadores? Quais?', '', ''], ['Quais medidas de segurança adota (acesso, criptografia, backup, registros)?', '', ''], ['Possui certificação ou relatório de auditoria de segurança?', '', ''], ['Tem plano de resposta a incidentes e prazo para avisar o cliente?', '', ''], ['Como devolve ou exclui os dados ao fim do contrato?', '', ''], ['Como apoia o atendimento a pedidos de titulares?', '', ''], ['Sofreu incidente relevante nos últimos 24 meses?', '', ''], ['Treina sua equipe em proteção de dados?', '', '']]),
    h('4. Critério de aprovação'), p(`Terceiro de risco alto só é contratado com aprovação do encarregado (${c.dpo_nome}). Pendências viram condição do contrato, com prazo.`)],
  clausulas: c => [
    h('1. Uso'), p('Cláusulas-modelo para incluir em contratos. Devem ser adaptadas ao caso e revisadas pela assessoria jurídica antes da assinatura.'),
    h('2. Quando a Atlantyx contrata um fornecedor (fornecedor é operador)'), ol(['O fornecedor trata os dados pessoais somente conforme as instruções documentadas da contratante e para a finalidade do contrato.', 'O fornecedor garante que as pessoas autorizadas a tratar os dados assumiram compromisso de confidencialidade.', 'O fornecedor adota medidas técnicas e organizacionais adequadas ao risco e as mantém durante todo o contrato.', 'O fornecedor só contrata suboperador com autorização prévia e por escrito, e responde por ele.', 'O fornecedor comunica à contratante qualquer incidente de segurança em até 24 horas do conhecimento, com as informações disponíveis.', 'O fornecedor apoia a contratante no atendimento aos titulares, nos relatórios de impacto e em pedidos da ANPD.', 'O fornecedor não transfere dados para fora do Brasil sem autorização prévia e sem um mecanismo válido de transferência.', 'Ao fim do contrato, o fornecedor devolve ou elimina os dados, conforme a escolha da contratante, e declara por escrito que o fez.', 'A contratante pode auditar o cumprimento destas cláusulas, com aviso prévio razoável.', 'O fornecedor responde pelos danos causados pelo descumprimento da LGPD ou das instruções.']),
    h('3. Quando a Atlantyx presta serviço a um cliente (Atlantyx é operadora)'), ol(['A Atlantyx trata os dados conforme as instruções do cliente e a política de proteção de dados dele.', 'A Atlantyx usa dados reais somente nos ambientes autorizados pelo cliente; em teste, usa dados sintéticos.', 'A Atlantyx informa os suboperadores usados no projeto e pede autorização para novos.', 'A Atlantyx comunica incidentes ao cliente sem demora, no prazo combinado em contrato.', 'Ao fim do projeto, a Atlantyx devolve ou elimina os dados e emite o termo correspondente.']),
    h('4. Transferência internacional'), p('Havendo transferência internacional, o contrato incorpora as cláusulas-padrão contratuais aprovadas pela ANPD (Resolução CD/ANPD nº 19/2024), sem alteração do texto.')],
  titulares: c => [
    h('1. Canal'), p(`Os pedidos de titulares são recebidos em ${c.canal_email}, divulgado no site (${c.site}) e na Política de Privacidade. O encarregado (${c.dpo_nome}) é o responsável pelo atendimento.`),
    h('2. Direitos atendidos'), ul(['Confirmação da existência de tratamento e acesso aos dados', 'Correção de dados incompletos, inexatos ou desatualizados', 'Anonimização, bloqueio ou eliminação de dados desnecessários ou tratados em desconformidade', 'Portabilidade', 'Eliminação dos dados tratados com consentimento', 'Informação sobre com quem os dados foram compartilhados', 'Revogação do consentimento', 'Oposição ao tratamento', 'Revisão de decisão tomada unicamente por tratamento automatizado']),
    h('3. Passo a passo'), ol(['Registrar o pedido no sistema de governança no dia em que chega.', 'Confirmar o recebimento ao titular.', 'Confirmar a identidade do titular, pedindo o mínimo necessário.', 'Localizar os dados nos sistemas e com os operadores.', 'Avaliar o pedido: atender, atender em parte ou negar com fundamento.', 'Responder ao titular por escrito e registrar a resposta.', 'Quando a empresa for operadora, encaminhar o pedido ao cliente controlador e avisar o titular.']),
    h('4. Prazos'), p('A confirmação de existência ou o acesso em formato simplificado são dados imediatamente; a declaração completa, em até 15 dias contados do pedido (art. 19 da LGPD). Os demais pedidos são respondidos sem demora injustificada, com meta interna de 15 dias.'),
    h('5. Modelos de resposta'), p('Recebimento: "Recebemos o seu pedido em [data]. Vamos analisá-lo e responder até [data]. Para sua segurança, precisamos confirmar a sua identidade: [instrução]."'), p('Atendimento: "Concluímos o seu pedido de [tipo]. [O que foi feito]. Se tiver dúvidas, escreva para este mesmo endereço."'), p('Negativa: "Não foi possível atender o seu pedido de [tipo] porque [fundamento]. Você pode apresentar reclamação à ANPD."'),
    h('6. Registro'), p('Cada pedido fica registrado com data, tipo, situação, resposta e prazo, por 5 anos.')],
  transferencia: c => [
    h('1. Posição atual'), p(`No questionário, a ${c.nome} respondeu que não realiza transferência internacional de dados. Esta posição precisa ser confirmada fornecedor a fornecedor, porque armazenar ou processar dados em servidores fora do Brasil é transferência internacional, mesmo quando o contrato é assinado no Brasil.`),
    h('2. Como verificar'), ol(['Listar todos os fornecedores que recebem dados pessoais (Registro de terceiros).', 'Para cada um, confirmar o país de armazenamento e processamento, no contrato ou na documentação.', 'Registrar o resultado na coluna "Onde ficam os dados".', 'Se todos forem no Brasil, a resposta "Não" se mantém, com a evidência guardada.', 'Se algum for no exterior, seguir a seção 3 e corrigir a resposta do questionário.']),
    h('3. Se houver transferência'), ul(['Mecanismo: cláusulas-padrão contratuais aprovadas pela ANPD (Resolução CD/ANPD nº 19/2024), incorporadas ao contrato sem alteração do texto; ou decisão de adequação, quando existir para o país.', 'Transparência: informar na Política de Privacidade os países, a finalidade e o mecanismo, em linguagem simples.', 'Pedido do titular: fornecer a íntegra das cláusulas em até 15 dias, quando solicitada.', 'Registro: manter a lista de transferências no mapeamento de dados.']),
    h('4. Respostas do questionário neste caso'), t(['Pergunta', 'Resposta sugerida se houver transferência'], [['Realiza transferências? Países e finalidade', 'Sim; ' + P('países') + '; hospedagem e operação dos sistemas'], ['Base legal e mecanismo', 'Art. 33 da LGPD; cláusulas-padrão contratuais da ANPD'], ['Os titulares são notificados? Como?', 'Sim, pela Política de Privacidade publicada no site']]),
    h('5. Responsável'), p(`Encarregado (${c.dpo_nome}) com apoio da área de tecnologia.`)],
  treinamento: c => [
    h('1. Objetivo'), p('Garantir que todas as pessoas que tratam dados em nome da empresa conheçam a LGPD, as políticas internas e as boas práticas de segurança.'),
    h('2. Público e periodicidade'), p(`Sócios, colaboradores e prestadores. Periodicidade: ${c.trein_periodo}. Último treinamento realizado: ${c.trein_ultimo}.`),
    h('3. Conteúdo'), t(['Módulo', 'Conteúdo', 'Duração'], [['LGPD na prática', 'Conceitos, bases legais, direitos dos titulares, papel do encarregado', '1 h'], ['Dados em projetos de clientes', 'Controlador e operador, política do cliente, dados sintéticos em teste', '1 h'], ['Segurança no dia a dia', 'Senhas, dois fatores, golpes por e-mail e mensagem, dispositivos, compartilhamento', '1 h'], ['Uso responsável de IA', 'O que pode e o que não pode ser enviado a ferramentas de IA', '30 min'], ['Incidentes', 'Como reconhecer e a quem comunicar', '30 min']]),
    h('4. Avaliação e registro'), p('Cada turma tem lista de presença e um questionário curto. Guardam-se a lista, o material e o resultado como evidência.'),
    h('5. Lista de presença (modelo)'), t(['Nome', 'Função', 'Data', 'Módulo', 'Assinatura'], [['', '', '', '', ''], ['', '', '', '', ''], ['', '', '', '', '']]),
    h('6. Responsável'), p(`Área de pessoas, com conteúdo validado pelo encarregado (${c.dpo_nome}).`)],
  psi: c => [
    h('1. Objetivo'), p(`Estabelecer as diretrizes de segurança da informação da ${c.nome} para proteger a confidencialidade, a integridade e a disponibilidade das informações próprias e de clientes.`),
    h('2. Alcance'), p('Aplica-se a todas as pessoas, sistemas, dispositivos e fornecedores que acessem informações da empresa ou de seus clientes.'),
    h('3. Diretrizes'), ul(['Acesso: cada pessoa tem conta própria; o acesso segue o menor privilégio e o perfil da função; contas são revistas a cada trimestre e removidas no desligamento.', 'Autenticação: senha forte e segundo fator nos sistemas críticos; bloqueio após tentativas seguidas.', 'Classificação: a informação é pública, interna, confidencial ou restrita, e é tratada conforme a classe.', 'Criptografia: dados trafegam em conexão cifrada; segredos e chaves ficam apenas em cofre de variáveis, nunca em código, teste ou registro.', 'Desenvolvimento seguro: revisão antes da publicação, verificações automáticas de segredos e de qualidade, e dados sintéticos em teste.', 'Dispositivos: tela bloqueada, sistema atualizado e disco cifrado nos equipamentos de trabalho.', 'Cópias de segurança: feitas e testadas periodicamente.', 'Registros: ações sensíveis ficam em trilha de auditoria.', 'Fornecedores: avaliados antes do contrato e sujeitos a cláusulas de segurança.', 'Uso de IA: só entram em ferramentas de IA os dados necessários, sem dados sensíveis e sem dados reais de clientes fora do autorizado.', 'Incidentes: comunicados imediatamente e tratados pelo Plano de Resposta a Incidentes.']),
    h('4. Responsabilidades'), t(['Papel', 'Responsabilidade'], [['Diretoria', 'Aprova a política e provê recursos'], ['Segurança da informação: ' + c.resp_si, 'Mantém os controles, monitora e responde a incidentes'], ['Líderes', 'Garantem o cumprimento nas equipes e projetos'], ['Todos', 'Cumprem a política e comunicam incidentes']]),
    h('5. Descumprimento'), p('O descumprimento é apurado e pode levar a medidas disciplinares ou contratuais.'),
    h('6. Revisão'), p(`Periodicidade ${c.revisao}, ou após incidente ou mudança relevante.`)],
  retencao: c => [
    h('1. Objetivo'), p('Definir por quanto tempo cada tipo de dado pessoal é guardado e como é descartado.'),
    h('2. Regras'), ul(['Guardar somente pelo tempo necessário à finalidade ou ao prazo legal.', 'Ao fim do prazo, eliminar ou anonimizar, com registro do descarte.', 'Suspender o descarte quando houver processo, auditoria ou pedido de autoridade.', 'Quando a empresa for operadora, seguir o prazo do contrato e devolver ou eliminar ao fim.', 'Aplicar o descarte também a cópias, exportações e backups, no ciclo de cada um.']),
    h('3. Tabela de retenção'), t(['Tipo de dado', 'Prazo', 'Fundamento', 'Descarte'], RETENCAO),
    p('Os prazos são referências e devem ser confirmados pela assessoria jurídica e contábil para cada caso.'),
    h('4. Como descartar'), ul(['Sistemas e banco de dados: exclusão lógica seguida de remoção definitiva no ciclo de limpeza.', 'Arquivos e planilhas: exclusão da origem e das cópias compartilhadas.', 'Papel: fragmentação.', 'Equipamentos: limpeza segura antes do reuso ou descarte.']),
    h('5. Responsáveis'), p(`Cada área responde pelos seus dados; o encarregado (${c.dpo_nome}) acompanha e revisa a tabela com periodicidade ${c.revisao}.`)],
  pentest: c => [
    h('1. Objetivo'), p('Definir como a empresa testa a segurança de seus sistemas e aplicações e trata o que for encontrado.'),
    h('2. Tipos de teste'), t(['Teste', 'O que é', 'Periodicidade'], [['Verificações automáticas', 'Varredura de segredos, dependências e qualidade a cada publicação', 'Contínua'], ['Análise de vulnerabilidades', 'Varredura das aplicações e da configuração', 'Trimestral'], ['Teste de invasão', 'Tentativa controlada de exploração, por equipe independente', c.pentest_periodo]]),
    p(`Último teste de invasão: ${c.pentest_ultimo}.`),
    h('3. Regras'), ul(['O teste de invasão é feito por profissional ou empresa independente de quem desenvolveu o sistema.', 'O escopo, as datas e as regras são combinados por escrito antes do início.', 'O teste não usa dados reais de clientes nem afeta a produção sem autorização.', 'O relatório é confidencial e fica guardado como evidência.']),
    h('4. Tratamento dos achados'), t(['Gravidade', 'Prazo de correção'], [['Crítica', 'até 7 dias'], ['Alta', 'até 30 dias'], ['Média', 'até 90 dias'], ['Baixa', 'no planejamento seguinte']]),
    p('Depois da correção, faz-se o reteste. O que não puder ser corrigido no prazo é registrado como risco aceito, com aprovação da Diretoria.'),
    h('5. Registro do teste (modelo)'), t(['Data', 'Escopo', 'Quem executou', 'Achados por gravidade', 'Situação das correções'], [['', '', '', '', '']]),
    h('6. Responsável'), p(`${c.resp_si}.`)],
};

const MEDIDAS = [
  ['Controle de acesso', 'Conta individual, perfis por função e menor privilégio', 'Matriz de perfis e telas; revisão trimestral'],
  ['Autenticação', 'Senha forte e segundo fator nos sistemas críticos', 'Configuração dos sistemas'],
  ['Proteção de borda', 'Firewall e proteção de aplicação do provedor de hospedagem; cabeçalhos de segurança', 'Configuração do provedor'],
  ['Criptografia em trânsito', 'Conexões cifradas (HTTPS/TLS)', 'Certificados ativos'],
  ['Criptografia em repouso', 'Banco de dados e armazenamento cifrados pelo provedor', 'Documentação do provedor'],
  ['Gestão de segredos', 'Chaves apenas em cofre de variáveis; varredura automática de segredos', 'Resultado das verificações a cada publicação'],
  ['Cópias de segurança', 'Backup do banco de dados com restauração testada', 'Registro do último teste de restauração'],
  ['Registro e auditoria', 'Trilha de auditoria das ações sensíveis', 'Tela de Governança'],
  ['Monitoramento', 'Análise de erros, de ameaças e de tentativas de invasão', 'Tela de Governança'],
  ['Desenvolvimento seguro', 'Revisão antes da publicação e testes automáticos', 'Histórico de revisões'],
  ['Dados de teste', 'Somente dados sintéticos fora da produção', 'Regra de desenvolvimento'],
  ['Treinamento', 'Treinamento de LGPD e segurança', 'Listas de presença'],
  ['Gestão de terceiros', 'Diligência e cláusulas de proteção de dados', 'Registro de terceiros'],
  ['Resposta a incidentes', 'Plano de resposta e registro de incidentes', 'Plano e registros'],
  ['Retenção e descarte', 'Tabela de prazos e descarte registrado', 'Política de Retenção e Descarte'],
];

// ── montagem ──
export function docMontar(id, { cfg = {}, estado = {}, atividades = [], hoje } = {}) {
  const meta = docPorId(id); if (!meta) throw new Error('Documento desconhecido.');
  const c = cfgCheia(cfg); const ap = (estado.docs || {})[id] || {}; let blocos;
  if (id === 'mapa') { const l = (Array.isArray(atividades) ? atividades : []).map(a => [a.nome || '', a.titulares || '', a.dados || '', a.finalidade || '', a.base_legal || P('base legal'), a.retencao || P('retenção'), a.compartilha || '—']);
    blocos = [p('Registro das operações de tratamento de dados pessoais (art. 37 da LGPD). As linhas vêm do cadastro de atividades da aba LGPD da Governança: para corrigir uma linha, edite lá.'), l.length ? t(['Atividade', 'Titulares', 'Dados tratados', 'Finalidade', 'Base legal', 'Retenção', 'Compartilhamento'], l) : p(P('cadastre as atividades de tratamento na aba LGPD'))]; }
  else if (id === 'risco') blocos = [p('Nota = probabilidade (1 a 5) × impacto (1 a 5). Nível: Alto a partir de 15, Médio de 8 a 14, Baixo até 7. As notas são a proposta inicial e devem ser revisadas pelo encarregado.'), t(['#', 'Risco', 'Titulares', 'Prob.', 'Impacto', 'Nota', 'Nível', 'Controles e tratamento', 'Responsável', 'Prazo'], RISCOS.map(r => [r.id, r.risco, r.titulares, r.probabilidade, r.impacto, r.nota, r.nivel, r.controles, '', '']))];
  else if (id === 'operadores') blocos = [p('Terceiros que recebem ou acessam dados pessoais. A lista parte dos serviços usados na operação: complete com o nome do fornecedor, o contrato e o país onde os dados ficam.'), t(['Tipo de serviço', 'Fornecedor', 'Finalidade', 'Dados compartilhados', 'Onde ficam os dados', 'Cláusulas de proteção de dados', 'Última diligência'], OPERADORES.map(o => [o[0], '', o[1], o[2], o[3], '', '']))];
  else if (id === 'medidas') blocos = [p('Medidas adotadas e como comprovar cada uma. Confira cada linha contra a configuração real antes de usar como evidência.'), t(['Medida', 'Como é aplicada', 'Evidência', 'Conferido em'], MEDIDAS.map(m => [...m, '']))];
  else if (id === 'plano') blocos = [p('Ações para fechar os pontos em andamento e sem resposta do questionário.'), t(['#', 'Ação', 'Responsável', 'Prazo', 'Prioridade', 'Situação', 'Observação'], acoesComEstado(estado).map(a => [a.id.toUpperCase(), a.titulo, a.dono, br(a.prazo), a.prioridade, a.status, a.obs]))];
  else if (id === 'respostas') blocos = [p('Respostas dadas no questionário de privacidade e proteção de dados, com o documento que comprova cada uma e os pontos a rever antes do envio.'), t(['Bloco', 'Pergunta', 'Resposta', 'Justificativa', 'Documentos', 'Ponto de atenção'], QUESTOES.map(q => [q.bloco, q.pergunta, RESPOSTAS[q.resposta], q.justificativa || '', q.docs.map(d => docPorId(d).titulo).join('; '), q.alerta || '']))];
  else blocos = CORPO[id](c);
  return { id, titulo: meta.titulo, tipo: meta.tipo, empresa: c.nome, versao: VERSAO_DOCS, gerado_em: String(hoje || new Date().toISOString().slice(0, 10)),
    situacao: ap.aprovado_em ? 'Aprovado em ' + br(ap.aprovado_em) + (ap.aprovado_por ? ' por ' + ap.aprovado_por : '') : 'MINUTA — pendente de revisão e aprovação da Diretoria', aprovado: !!ap.aprovado_em, blocos,
    pendencias: (JSON.stringify(blocos).match(/\[preencher: [^\]]+\]/g) || []).filter((x, i, l) => l.indexOf(x) === i) };
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const marcar = s => esc(s).replace(/\[preencher: [^\]]+\]/g, m => '<span style="background:#fff3a3">' + m + '</span>');
function blocoHtml(b) { const [k, v] = b;
  if (k === 'h') return '<h2>' + esc(v) + '</h2>'; if (k === 'p') return '<p>' + marcar(v) + '</p>';
  if (k === 'ul' || k === 'ol') return '<' + k + '>' + v.map(i => '<li>' + marcar(i) + '</li>').join('') + '</' + k + '>';
  if (k === 't') return '<table><thead><tr>' + v.cab.map(x => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' + v.linhas.map(l => '<tr>' + l.map(x => '<td>' + (String(x ?? '') === '' ? '&nbsp;' : marcar(x)) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
  return ''; }
const secaoHtml = d => '<h1>' + esc(d.titulo) + '</h1><p class="meta">' + esc(d.empresa) + ' · versão ' + esc(d.versao) + ' · gerado em ' + esc(br(d.gerado_em)) + '<br><b>' + esc(d.situacao) + '</b></p>' + d.blocos.map(blocoHtml).join('');
// arquivo que o Word abre (HTML com cabeçalho do Word). Matriz sai em paisagem.
export function htmlWord(docs, titulo) {
  const l = Array.isArray(docs) ? docs : [docs]; const paisagem = l.length === 1 && l[0].tipo === 'matriz';
  return '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>' + esc(titulo || l[0].titulo) + '</title>'
    + '<style>@page{size:' + (paisagem ? '29.7cm 21cm' : '21cm 29.7cm') + ';margin:2cm}body{font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#1a1a1a;line-height:1.4}h1{font-size:18pt;margin:0 0 4pt}h2{font-size:13pt;margin:14pt 0 4pt}p{margin:0 0 8pt}.meta{color:#555;font-size:9.5pt;margin-bottom:14pt}table{border-collapse:collapse;width:100%;margin:6pt 0 10pt}th,td{border:1px solid #999;padding:4pt 6pt;font-size:' + (paisagem ? '8.5pt' : '10pt') + ';vertical-align:top;text-align:left}th{background:#e8eef2}li{margin-bottom:3pt}.q{page-break-before:always}</style></head><body>'
    + l.map((d, i) => (i ? '<div class="q"></div>' : '') + secaoHtml(d)).join('') + '</body></html>';
}
// planilha da matriz: CSV com ; e BOM (abre direto no Excel em português)
export function csvMatriz(doc) {
  const tb = (doc.blocos.find(b => b[0] === 't') || [])[1]; if (!tb) throw new Error('Este documento não tem tabela para exportar.');
  const cel = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  return '\ufeff' + [tb.cab, ...tb.linhas].map(l => l.map(cel).join(';')).join('\r\n');
}
export const nomeArquivo = (doc, ext) => (doc.titulo || 'documento').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) + '-v' + doc.versao + '.' + ext;

// resumo para a tela
export function painel({ estado = {}, hoje } = {}) {
  const h0 = String(hoje || new Date().toISOString().slice(0, 10)); const acoes = acoesComEstado(estado).map(a => ({ ...a, atrasada: atrasada(a, h0) }));
  const docs = DOCS.map(d => { const ap = (estado.docs || {})[d.id] || {}; return { ...d, aprovado_em: ap.aprovado_em || null, aprovado_por: ap.aprovado_por || null, formatos: d.tipo === 'matriz' ? ['doc', 'csv'] : ['doc'] }; });
  const q = QUESTOES.map(x => ({ ...x, resposta_rotulo: RESPOSTAS[x.resposta], docs_titulos: x.docs.map(d => docPorId(d).titulo) }));
  const cont = k => q.filter(x => x.resposta === k).length;
  return { questoes: q, docs, acoes, cfg: cfgLimpa(estado.cfg || {}), cfg_campos: CFG_CAMPOS.map(([campo, rotulo]) => ({ campo, rotulo, padrao: CFG_PADRAO[campo] || '' })), cfg_faltando: cfgFaltando(estado.cfg || {}),
    resumo: { perguntas: q.length, sim: cont('sim'), andamento: cont('andamento'), pendente: cont('pendente'), nao_ou_na: cont('nao') + cont('na'), alertas: q.filter(x => x.alerta).length,
      docs: docs.length, docs_aprovados: docs.filter(d => d.aprovado_em).length, acoes: acoes.length, acoes_concluidas: acoes.filter(a => a.status === 'concluída').length, acoes_atrasadas: acoes.filter(a => a.atrasada).length } };
}
