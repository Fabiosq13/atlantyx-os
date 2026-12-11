// lib/time-vendas.js — v3.601 · TIME DE VENDAS VIRTUAL: agentes por função que trabalham o funil lendo o Playbook (o Norte).
// REGRA DESTA VERSÃO: NADA É ENVIADO. Cada agente só PREPARA (abordagem, e-mail, convite, briefing, proposta) e coloca na FILA DE APROVAÇÃO.
// Aprovam: Patricia (funil WX), Ademir (funil padrão) e o CEO (tudo). A chave "autorização de envio" por agente existe, é só do CEO e nasce DESLIGADA;
// mesmo ligada, esta versão não tem remetente automático — ela só guarda a decisão e as travas (podeEnviarAuto) para a fase seguinte.
// Armazenamento sem DDL (kv_store): vendas:time:fila · vendas:time:cfg · vendas:time:log
import * as PB from './playbook.js';
import { ehWX, VENDEDORES } from './floresta-email.js';
import { funilDoLogin } from './floresta-acesso.js';

export const K_FILA = 'vendas:time:fila', K_CFG = 'vendas:time:cfg', K_LOG = 'vendas:time:log';
const erro = (m, status = 400) => Object.assign(new Error(m), { status });
const txt = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const bloco = (s, n) => String(s ?? '').replace(/\r/g, '').trim().slice(0, n);

// Os agentes. "etapas" = colunas da Floresta de Vendas em que cada um trabalha; "funil" = id usado no Playbook (briefingVendas).
export const AGENTES = [
  { id: 'prospector', nome: 'Prospector', cargo: 'Pesquisador de contas (SDR outbound)', funil: 'prospector', etapas: ['frio', 'frio_qualificado'], canal: 'interno', tipo: 'ficha', exige: [], max: 5,
    missao: 'Para cada contato frio do público-alvo, definir a vertical, o decisor e o melhor ângulo de entrada, e escrever a ficha curta que o SDR vai usar.', formato: 'Ficha: quem é, por que agora (gatilho), ângulo recomendado e o canal certo. Sem texto de venda.' },
  { id: 'iara', nome: 'IARA', cargo: 'SDR de WhatsApp', funil: 'iara', etapas: ['iara'], canal: 'whatsapp', tipo: 'mensagem', exige: ['telefone'], max: 5,
    missao: 'Abrir conversa por WhatsApp com o ângulo da vertical; uma pergunta no fim; sem proposta.', formato: 'Mensagem de WhatsApp de até 3 frases, tom humano, sem assunto.' },
  { id: 'sdr_email', nome: 'SDR de e-mail', cargo: 'SDR de e-mail', funil: 'sdr_email', etapas: ['abordagem_email', 'abordado'], canal: 'email', tipo: 'email', exige: ['email'], max: 5,
    missao: 'Abordar por e-mail quem não tem WhatsApp ou não respondeu; ângulo diferente do toque anterior.', formato: 'Assunto de até 6 palavras sobre o problema do setor. Corpo de 70 a 100 palavras no modelo aprovado: saudação, apresentação, problema do setor, convite de 15 minutos com duas opções de horário, assinatura.' },
  { id: 'sdr_voz', nome: 'SDR de voz', cargo: 'SDR de ligação', funil: 'sdr_email', etapas: ['ligacao'], canal: 'voz', tipo: 'roteiro', exige: ['telefone'], max: 4,
    missao: 'Preparar o roteiro da ligação: abertura de 10 segundos, pergunta de descoberta, resposta às duas objeções mais prováveis e como pedir a reunião.', formato: 'Roteiro em tópicos curtos.' },
  { id: 'qualificador', nome: 'Qualificador', cargo: 'SDR de qualificação', funil: 'qualificador', etapas: ['engajado'], canal: 'email', tipo: 'email', exige: ['email'], max: 5,
    missao: 'Quem respondeu ou veio de campanha: confirmar dor, momento, decisor e orçamento com 2 ou 3 perguntas objetivas.', formato: 'E-mail curto de resposta com as perguntas de qualificação.' },
  { id: 'agendador', nome: 'Agendador', cargo: 'Agendador de reuniões', funil: 'agendador', etapas: ['qualificado'], canal: 'email', tipo: 'convite', exige: ['email'], max: 5,
    missao: 'Lead quente que ainda não marcou: convidar para a reunião, propondo janelas da agenda do vendedor e facilitando o aceite.', formato: 'E-mail de convite com 2 janelas de horário e o objetivo da reunião em 1 frase.' },
  { id: 'preparador', nome: 'Preparador de reunião', cargo: 'Pré-vendas', funil: 'preparador', etapas: ['reuniao'], canal: 'interno', tipo: 'briefing', exige: [], max: 4,
    missao: 'Briefing para o vendedor antes da reunião: empresa, decisor, dor provável, ângulo que funcionou, perguntas de descoberta e o que NÃO dizer.', formato: 'Briefing em tópicos, no máximo 12 linhas.' },
  { id: 'proposta', nome: 'Analista de proposta', cargo: 'Pré-vendas / propostas', funil: 'proposta', etapas: ['proposta'], canal: 'email', tipo: 'follow_proposta', exige: ['email'], max: 3,
    missao: 'Para negócio em proposta: e-mail de acompanhamento e a lista de pontos que a proposta precisa cobrir (dor, resultado, escopo, prazo). Preço só do rate card e da política comercial; nunca inventar valor.', formato: 'E-mail de acompanhamento curto + lista "Pontos da proposta".' },
  { id: 'closer', nome: 'Closer', cargo: 'Executivo de contas (fechamento)', funil: 'closer', etapas: ['negociacao'], canal: 'email', tipo: 'email', exige: ['email'], max: 3,
    missao: 'Conduzir a negociação: tratar a objeção mais provável com a resposta do Playbook e propor o próximo passo com data.', formato: 'E-mail curto + "Plano de objeções" em 3 tópicos.' },
  { id: 'cs', nome: 'Sucesso do cliente', cargo: 'Customer Success', funil: 'cs', etapas: ['cliente'], canal: 'email', tipo: 'email', exige: ['email'], max: 3,
    missao: 'Cliente ativo: check-in de valor, abrir expansão e pedir indicação, sem soar como venda.', formato: 'E-mail curto, tom de parceria.' },
  { id: 'remarketing', nome: 'Remarketing', cargo: 'Reativação', funil: 'remarketing', etapas: ['remarketing', 'congelado', 'perdido'], canal: 'email', tipo: 'email', exige: ['email'], max: 5,
    missao: 'Reativar quem esfriou com ângulo e gatilho novos; reconhecer o silêncio sem cobrar.', formato: 'E-mail curto com um motivo novo para voltar a falar.' },
  { id: 'gerente', nome: 'Gerente de vendas', cargo: 'Sales ops', funil: 'closer', etapas: [], canal: 'interno', tipo: 'relatorio', exige: [], max: 0,
    missao: 'Olhar o funil inteiro: onde está parado, quais agentes têm fila, o que está sem aprovação há mais de 2 dias.', formato: 'Resumo numérico (sem IA).' },
];
export const agentePorId = id => AGENTES.find(a => a.id === id) || null;

export const CFG_PADRAO = { autoenvio: {}, desligar_tudo: false, rodar_automatico: false, janela_reuniao: 'quartas e quintas, entre 10h30 e 12h', limites: { por_agente_rodada: 5, total_rodada: 30, repetir_apos_dias: 7, envio_dia: 20, hora_ini: 8, hora_fim: 18 } };
export function cfgNormalizar(c = {}) {
  const L = { ...CFG_PADRAO.limites, ...(c.limites || {}) }, n = (v, d, mi, ma) => { v = Number(v); return Number.isFinite(v) ? Math.min(ma, Math.max(mi, Math.round(v))) : d; };
  const auto = {}; for (const a of AGENTES) auto[a.id] = !!(c.autoenvio && c.autoenvio[a.id] === true);
  return { autoenvio: auto, desligar_tudo: c.desligar_tudo === true, rodar_automatico: c.rodar_automatico === true, janela_reuniao: txt(c.janela_reuniao || CFG_PADRAO.janela_reuniao, 120),
    limites: { por_agente_rodada: n(L.por_agente_rodada, 5, 1, 10), total_rodada: n(L.total_rodada, 30, 1, 60), repetir_apos_dias: n(L.repetir_apos_dias, 7, 1, 60), envio_dia: n(L.envio_dia, 20, 1, 100), hora_ini: n(L.hora_ini, 8, 0, 23), hora_fim: n(L.hora_fim, 18, 1, 24) } };
}

// ── Quem aprova ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const funilDoCard = c => (ehWX(c) ? 'wx' : 'padrao');
export const responsavel = funil => (funil === 'wx' ? VENDEDORES.wx.nome : VENDEDORES.padrao.nome);
// admin (CEO) aprova tudo; Patricia só o WX; Ademir só o padrão; os demais não aprovam
export function podeDecidir(item, login, admin, mapaFunil = {}) { if (admin) return true; const f = funilDoLogin(login, mapaFunil); return !!f && f === item.funil; }
export const funilVisivel = (login, admin, mapaFunil = {}) => (admin ? null : (funilDoLogin(login, mapaFunil) || 'nenhum'));

// ── Travas do envio automático (só avaliação; esta versão não envia) ─────────────────────────────────────────────────
// Devolve { ok, motivos[] }. Qualquer trava barra. Usada quando o CEO liberar o envio numa fase futura.
export function podeEnviarAuto({ cfg, agente, item, agora = new Date(), enviadosHoje = 0, contato = {} }) {
  const c = cfgNormalizar(cfg), m = [];
  if (c.desligar_tudo) m.push('chave geral desligada');
  if (!c.autoenvio[agente]) m.push('autorização de envio desligada para este agente');
  if (!item || item.estado !== 'aprovado') m.push('item não aprovado por uma pessoa');
  if (contato.sem_consentimento || contato.nao_perturbe) m.push('contato sem consentimento ou pediu para não receber');
  if (contato.respondeu) m.push('o contato já respondeu (parar a cadência)');
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'America/Sao_Paulo' }).format(agora)), dow = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'America/Sao_Paulo' }).format(agora);
  if (['Sat', 'Sun'].includes(dow) || h < c.limites.hora_ini || h >= c.limites.hora_fim) m.push('fora do horário comercial');
  if (enviadosHoje >= c.limites.envio_dia) m.push('limite diário de envios atingido');
  if (!item?.copia_contato) m.push('sem cópia para a caixa do vendedor');
  return { ok: m.length === 0, motivos: m };
}

// ── Escolha dos leads e do ângulo ────────────────────────────────────────────────────────────────────────────────────
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function verticalDoCard(pb, c) {
  const alvo = norm([c.setor, c.empresa, c.nome_setor].filter(Boolean).join(' ')), vs = pb.verticais.filter(v => v.status !== 'pausada'); let melhor = null, pts = 0;
  for (const v of vs) { const ws = norm(v.nome + ' ' + v.id).split(/[^a-z0-9]+/).filter(w => w.length > 3); const s = ws.filter(w => alvo.includes(w)).length; if (s > pts) { pts = s; melhor = v; } }
  return melhor || vs.slice().sort((a, b) => (b.peso || 0) - (a.peso || 0))[0] || null;
}
export function anguloDoCard(v, c, itensDoCard = []) {
  const usados = new Set(itensDoCard.map(i => i.angulo)), ativos = (v?.angulos || []).filter(a => a.status === 'ativo'), livres = ativos.filter(a => !usados.has(a.angulo_id));
  const lista = livres.length ? livres : ativos; if (!lista.length) return null;
  let h = 0; for (const ch of String(c.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return lista[h % lista.length];
}
const temCanal = (c, exige) => exige.every(x => (x === 'telefone' ? !!(c.telefone || c.tel) : x === 'email' ? !!c.email : true));

export function candidatos(agente, cards, fila, cfg, { funil = null, agora = Date.now(), ids = null, semCorte = false } = {}) {
  const corte = agora - cfg.limites.repetir_apos_dias * 864e5;
  const ocupado = new Set(fila.filter(i => i.agente === agente.id && (['pendente', 'aprovado'].includes(i.estado) || (!ids && !semCorte && Date.parse(i.criado_em) >= corte))).map(i => i.card_id));   // v3.655: pedido explícito (ids) pode refazer um rejeitado sem esperar os 7 dias
  return cards.filter(c => agente.etapas.includes(c.etapa) && !ocupado.has(String(c.id)) && temCanal(c, agente.exige) && !c.excluido && (!funil || funilDoCard(c) === funil) && (!ids || ids.has(String(c.id))))
    .sort((a, b) => (b.decisor ? 1 : 0) - (a.decisor ? 1 : 0) || (b.dias_na_etapa || 0) - (a.dias_na_etapa || 0)).slice(0, Math.min(agente.max, cfg.limites.por_agente_rodada));
}

// ── Geração com IA ───────────────────────────────────────────────────────────────────────────────────────────────────
function jsonDe(t) { const s = String(t || '').replace(/```json|```/g, ''), i = s.indexOf('['), j = s.lastIndexOf(']'); if (i < 0 || j < i) throw new Error('A IA não devolveu a lista'); return JSON.parse(s.slice(i, j + 1)); }
const limpaNome = s => String(s || '').replace(/\b(cpfl|enel|jelta|caixa capitaliza[cç][aã]o)\b/gi, 'um cliente do setor');
// v3.660: o ângulo do Playbook foi escrito para o WhatsApp ("te mando no WhatsApp, sem reunião"); no e-mail essas frases saem da entrada e, por garantia, da saída
const RX_WA = /whats\s?app|\bzap\b|\bwpp\b|sem reuni[aã]o|um cliente do setor|te mando um (mapa|resumo|material)|posso te mandar/i;   // v3.661: também caso de cliente e oferta de "mandar material"
export const semWhats = t => String(t || '').split(/(?<=[.!?…])\s+/).filter(f => !RX_WA.test(f)).join(' ').trim();
export function limparEmail(corpo, janela) {
  let L = String(corpo || '').replace(/\r/g, '').split('\n').map(l => RX_WA.test(l) ? semWhats(l) : l);
  let txtOut = L.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const opc = /quart/i.test(janela || '') && /quint/i.test(janela || '') ? 'quarta ou quinta-feira, entre 10h30 e 12h' : 'um destes horários: ' + (janela || 'a combinar');
  const tem15 = /15 minutos/i.test(txtOut), temDia = /(segunda|ter[çc]a|quarta|quinta|sexta)/i.test(txtOut) && /\d{1,2}h/i.test(txtOut);
  const conv = !tem15 ? 'Caso faça sentido, proponho uma conversa de 15 minutos, sem compromisso. Qual opção é mais conveniente: ' + opc + '?' : !temDia ? 'Qual opção é mais conveniente: ' + opc + '?' : '';   // sempre termina propondo reunião com dia e horário
  if (conv) { let i = txtOut.search(/\n\s*(Atenciosamente|Abra[çc]os?|Abs)\b/i);
    if (i < 0) { const ps = txtOut.split(/\n\s*\n/), ult = ps[ps.length - 1] || ''; if (ps.length > 1 && !/[.?!…:]\s*$/.test(ult.trim()) && ult.split('\n').every(l => l.trim().length <= 60)) i = txtOut.lastIndexOf(ult) - 1; }   // último bloco curto e sem pontuação = assinatura
    txtOut = i >= 0 ? txtOut.slice(0, i).trimEnd() + (tem15 ? ' ' : '\n\n') + conv + '\n' + txtOut.slice(i) : txtOut + (tem15 ? ' ' : '\n\n') + conv; }
  return txtOut.replace(/\n{3,}/g, '\n\n').trim();
}
// v3.664: a regra vale para todos os agentes — quem escreve ao lead (prospecção) termina com o convite; os demais só perdem as frases proibidas
const CONVIDAM = ['prospector', 'iara', 'sdr_email', 'remarketing'];
export function limparTexto(agenteId, corpo, janela) {
  if (CONVIDAM.includes(agenteId) && /prezad|tudo bem\?|boa (tarde|noite)|bom dia|da Atlantyx/i.test(String(corpo || '').slice(0, 220))) return limparEmail(corpo, janela);
  return String(corpo || '').replace(/\r/g, '').split('\n').map(l => RX_WA.test(l) ? semWhats(l) : l).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
export function montarPrompt(agente, pb, lote, cfg) {
  const SYS = `Você é ${agente.nome} (${agente.cargo}) do time de vendas virtual da Atlantyx, empresa brasileira de IA, dados e engenharia de dados que vende resultado para diretoria e TI de empresas médias e grandes. Português do Brasil, frases curtas, tom de colega experiente, sem jargão e sem exagero.
MISSÃO: ${agente.missao}
FORMATO: ${agente.formato}
REGRAS: tudo que você escrever será REVISADO por uma pessoa antes de qualquer envio. Nunca invente número, estatística, caso, cliente, preço, prazo ou compromisso; nunca cite clientes reais por nome (use "um cliente do setor"); só afirme o que está nos dados do lead e no Playbook; sem promessa de resultado; sem pressão. Uma única chamada para ação por texto. Se faltar dado para escrever bem, diga isso em "racional" e escreva o mais simples possível.
Janela de reunião do vendedor: ${cfg.janela_reuniao}.
REGRA DO FUNDADOR (v3.664, vale para TODO texto dirigido ao lead, em qualquer canal): o objetivo é sempre MARCAR UMA REUNIÃO de 15 minutos, propondo duas opções de dia e horário da janela acima. Nunca ofereça mandar mapa, resumo, material ou proposta; nunca escreva "sem reunião"; nunca diga que "um cliente" ou "um cliente do setor" resolveu ou fez algo (não cite caso nenhum — a única prova social permitida é "algumas dessas empresas").
${PB.briefingVendas(pb, agente.funil)}${agente.canal === 'email' ? `
E-MAIL SOB MEDIDA (v3.656 — modelo aprovado pelo fundador). O leitor é diretor, VP ou dono de empresa. Siga ESTA estrutura e ESTE tom, trocando o conteúdo pelo do lead:

MODELO:
Prezado Antonio,

Sou Ademir Souza, da Atlantyx.

Empresas de saneamento e distribuição têm lidado com um problema parecido: dado de operação e medição que chega atrasado ou fora do padrão — e isso vira risco regulatório antes que a TI consiga reagir.

Estou mapeando como algumas dessas empresas estão resolvendo isso sem trocar de sistema. Caso faça sentido, proponho uma conversa de 15 minutos, sem compromisso. Qual opção é mais conveniente: quarta ou quinta-feira, entre 10h30 e 12h?

Atenciosamente,

Ademir Souza
ademir.souza@atlanteam.com.br
www.atlanteam.com.br

REGRAS DO MODELO:
1. Linha 1: "Prezado <primeiro nome>," ou "Prezada <primeiro nome>," conforme o nome (só o primeiro nome, grafia correta); se não der para saber, "Prezado(a) <primeiro nome>,". Nunca "tudo bem?", "oi" ou "olá".
2. Linha 2: "Sou <nome completo do vendedor>, da Atlantyx."
3. Parágrafo do problema (1 a 2 frases): "Empresas de <setor/tipo de negócio do lead> têm lidado com um problema parecido: <problema concreto de dados, IA ou operação desse tipo de empresa> — e isso vira <consequência de negócio: risco, custo, prazo, decisão>". Use a "Pesquisa da empresa" para acertar o setor, o tipo de operação e o problema mais provável PARA ESSA EMPRESA; pode citar um contexto dela se estiver na pesquisa. Nunca invente fato, número, caso ou cliente. Sem pesquisa: use o setor e o cargo informados.
4. Parágrafo do convite, em 2 a 3 frases: (a) "Estou mapeando como algumas dessas empresas estão resolvendo isso <sem trocar de sistema / com o que já têm / outra forma coerente com a oferta da Atlantyx>."; (b) "Caso faça sentido, proponho uma conversa de 15 minutos, sem compromisso."; (c) proposta de horário com DUAS opções tiradas da "Janela de reunião do vendedor" acima, em forma de escolha: "Qual opção é mais conveniente: quarta ou quinta-feira, entre 10h30 e 12h?". Nunca "quando você pode?" e nunca data que não esteja na janela.
TÉCNICAS DE CONVERSÃO (use todas, sem que pareçam técnica; nenhuma pode virar pressão ou afirmação falsa):
- Relevância imediata: o problema do parágrafo 3 tem de ser reconhecível pelo leitor em 5 segundos, com as palavras do setor dele.
- Custo de não agir: a consequência depois do travessão é concreta (risco, multa, atraso, margem, decisão sem dado), não genérica.
- Prova social honesta: "algumas dessas empresas" só como está no modelo; nunca nome de cliente, número ou resultado.
- Autonomia: "Caso faça sentido" deixa a decisão com ele e reduz resistência.
- Pedido pequeno: 15 minutos, sem compromisso.
- Escolha entre duas opções reais de horário, em vez de pergunta aberta.
- Curiosidade: o e-mail diz QUE existe um jeito de resolver, não COMO; o como é a reunião.
- Uma ideia por frase, verbo no presente, sem condicional em excesso ("gostaria", "poderia").
5. Fecho: "Atenciosamente,", linha em branco, e três linhas: nome completo do vendedor, o e-mail dele (dados em "Assinatura") e o site www.atlanteam.com.br.
6. REGISTRO FORMAL (v3.700, pedido do fundador): linguagem de correspondência executiva — frases completas, sem gíria, sem contração coloquial ("pra", "tá", "a gente"), sem exclamação, sem emoji, sem intimidade. Tamanho do modelo: 70 a 100 palavras no corpo. Sem "Espero que esteja bem", sem lista, sem adjetivo de venda, sem jargão, sem inglês desnecessário, sem falar de produto ou tecnologia pelo nome. Português correto, com acentos.
7. Assunto: até 6 palavras, sobre o problema do setor (ex.: "Dado de medição fora do padrão"). Sem nome da Atlantyx, sem "proposta", sem "oportunidade".
10. Nunca escreva que "um cliente" ou "um cliente do setor" resolveu, fez ou conseguiu algo: não cite caso nenhum. A única prova social permitida é "algumas dessas empresas", como no modelo.
9. O ÚNICO pedido do e-mail é a reunião de 15 minutos do modelo, com as duas opções de horário. Ignore o "pedido" que vier no ângulo do lead: nunca ofereça "mandar um resumo", material, proposta ou conversa por WhatsApp, e nunca escreva "aqui no WhatsApp" (isto é um e-mail).
8. No "racional": qual fato da pesquisa ou do setor você usou e qual oferta da Atlantyx está por trás do problema escolhido.` : ''}`;
  const USR = `Leads (${lote.length}). Para CADA um devolva um item. Responda SOMENTE um JSON: [{"card_id":"","assunto":"(vazio se não for e-mail/convite)","corpo":"o texto pronto","racional":"1 frase: por que este ângulo para este lead"}]\n\n` + lote.map(x => `card_id: ${x.card.id}\nNome: ${x.card.nome || '—'} · Cargo: ${x.card.cargo || '—'} · Empresa: ${limpaNome(x.card.empresa) || '—'} · Setor: ${x.card.setor || '—'}\nEtapa: ${x.card.etapa} · dias na etapa: ${x.card.dias_na_etapa ?? '—'}\nVertical: ${x.vertical?.nome || '—'} · Ângulo: ${x.angulo?.nome || '—'} — gancho: ${txt(semWhats(x.angulo?.gancho), 200)} · mensagem-base: ${txt(semWhats(x.angulo?.mensagem), 260)}${agente.canal === 'email' || !semWhats(x.angulo?.cta) ? '' : ' · pedido: ' + txt(semWhats(x.angulo?.cta), 120)}${x.campanha ? '\nCampanha de origem (siga o MESMO tema, sem dizer ao lead que ele veio de campanha): ' + txt(x.campanha.campanha, 90) + (x.campanha.tema ? ' · TEMA DA ABORDAGEM (a mensagem inteira é sobre isto, falando com a área do lead): ' + txt(x.campanha.tema, 240) : '') + (x.campanha.oferta ? ' · convite: ' + txt(x.campanha.oferta, 200) : '') + (x.campanha.dor ? ' · dor central: ' + txt(x.campanha.dor, 220) : '') : ''}\nHistórico de toques: ${txt(x.card.ultimo_contato || x.card.historico || 'sem registro', 200)}\nPesquisa da empresa (web): ${x.pesquisa ? txt(x.pesquisa, 900) : 'sem pesquisa disponível'}\nPrimeiro nome: ${String(x.card.nome || '').trim().split(/\s+/)[0] || '—'}\nAssinatura: ${x.vendedor}${x.vendedor_email ? ' · ' + x.vendedor_email : ''}`).join('\n---\n');
  return { SYS, USR };
}

// e-mail padrão (sem IA), no modelo aprovado pelo fundador — usado quando a IA não devolve texto para o lead
export function emailPadrao(x, cfg) {
  const prim = t => String(t || '').trim().split(/\s+/)[0] || '', nome = prim(x.card?.nome), vend = String(x.vendedor || 'Ademir Souza'), setor = String(x.card?.setor || '').trim();
  const quem = setor ? 'Empresas de ' + setor.toLowerCase() : x.card?.empresa ? 'Empresas do porte da ' + String(x.card.empresa).trim() : 'Empresas médias e grandes';
  const corpo = [(nome ? 'Prezado(a) ' + nome + ',' : 'Prezado(a),'), 'Sou ' + vend + ', da Atlantyx.',
    quem + ' têm lidado com um problema parecido: o dado da operação fica espalhado em vários sistemas e chega atrasado para quem decide — e isso vira custo e risco antes que a área consiga reagir.',
    'Estou mapeando como algumas dessas empresas estão resolvendo isso sem trocar de sistema. Caso faça sentido, proponho uma conversa de 15 minutos, sem compromisso.',
    'Atenciosamente,', [vend, x.vendedor_email, 'www.atlanteam.com.br'].filter(Boolean).join('\n')].join('\n\n');
  return { assunto: 'Dado que chega atrasado para decidir', corpo: limparEmail(corpo, cfg?.janela_reuniao), racional: '' };
}
export async function gerarAgente(agente, { cards, pb, fila, cfg, claude, funil = null, agora = Date.now(), ids = null, pesquisar = null, semCorte = false }) {
  if (agente.id === 'gerente') return { itens: [], pulados: 0 };
  const alvo = candidatos(agente, cards, fila, cfg, { funil, agora, ids, semCorte }); if (!alvo.length) return { itens: [], pulados: 0 };
  // v3.736: lead plantado a partir de uma campanha → a abordagem usa a vertical e o ângulo DA CAMPANHA (mesmo discurso das redes)
  const lote = alvo.map(card => { const tg = card.camp_origem || null, v = (tg?.vertical_id && pb.verticais.find(x => x.id === tg.vertical_id)) || verticalDoCard(pb, card), ant = fila.filter(i => i.card_id === String(card.id)), aCamp = tg?.angulo_id ? (v?.angulos || []).find(a => a.angulo_id === tg.angulo_id && a.status !== 'pausado') : null; return { card, vertical: v, campanha: tg, angulo: aCamp || anguloDoCard(v, card, ant), vendedor: responsavel(funilDoCard(card)), vendedor_email: funilDoCard(card) === 'wx' ? VENDEDORES.wx.email : (VENDEDORES.padrao.email_assinatura || VENDEDORES.padrao.email) }; });
  // v3.655: e-mail de abordagem — pesquisa cada empresa na web (domínio + nome) antes de escrever; falha de pesquisa não trava a geração
  if (agente.id === 'sdr_email' && typeof pesquisar === 'function') await Promise.all(lote.map(async x => { try { x.pesquisa = await pesquisar(x.card); } catch (_) { x.pesquisa = null; } }));
  const { SYS, USR } = montarPrompt(agente, pb, lote, cfg), itens = []; let saida = [], erroIA = null;
  // v3.668: no e-mail de abordagem, falha da IA (ou lead que ela pulou) não deixa o lead sem texto — entra o e-mail PADRÃO do modelo aprovado, marcado como padrão
  try { saida = jsonDe(await claude(SYS, USR, 3500)); } catch (e) { if (agente.id !== 'sdr_email') throw e; erroIA = String(e.message || e).slice(0, 160); }
  for (const x of lote) {
    let r = (Array.isArray(saida) ? saida : []).find(s => String(s.card_id) === String(x.card.id)), padrao = false;
    if ((!r || !bloco(r.corpo, 4000)) && agente.id === 'sdr_email') { r = emailPadrao(x, cfg); padrao = true; r.racional = 'E-mail padrão do modelo: ' + (erroIA ? 'a IA falhou (' + erroIA + ')' : 'a IA não devolveu texto sob medida para este lead') + '. Revise antes de enviar.'; }
    if (!r || !bloco(r.corpo, 4000)) continue;
    itens.push({ id: 'tv_' + agora.toString(36) + Math.random().toString(36).slice(2, 7), agente: agente.id, card_id: String(x.card.id), nome: txt(x.card.nome, 80), empresa: txt(x.card.empresa, 80), cargo: txt(x.card.cargo, 80), etapa: x.card.etapa,
      funil: funilDoCard(x.card), responsavel: x.vendedor, canal: agente.canal, tipo: agente.tipo, vertical: x.vertical?.id || null, angulo: x.angulo?.angulo_id || null, assunto: txt(r.assunto, 140), corpo: limparTexto(agente.id, bloco(r.corpo, 4000), cfg.janela_reuniao), racional: txt(r.racional, 300), pesquisa: x.pesquisa ? txt(x.pesquisa, 900) : null,
      estado: 'pendente', criado_em: new Date(agora).toISOString(), playbook_versao: pb.versao, enviado: false, copia_contato: true, ...(padrao ? { padrao: true } : {}) });
  }
  return { itens, pulados: alvo.length - itens.length, ...(erroIA ? { erro_ia: erroIA } : {}) };
}

// ── Relatório do gerente (sem IA) ────────────────────────────────────────────────────────────────────────────────────
export function relatorioGerente(cards, fila, { agora = Date.now(), funil = null } = {}) {
  const cs = funil ? cards.filter(c => funilDoCard(c) === funil) : cards, f = funil ? fila.filter(i => i.funil === funil) : fila;
  const porEtapa = {}; for (const c of cs) porEtapa[c.etapa] = (porEtapa[c.etapa] || 0) + 1;
  const pend = f.filter(i => i.estado === 'pendente'), velhos = pend.filter(i => agora - Date.parse(i.criado_em) > 2 * 864e5);
  const por = {}; for (const a of AGENTES) { const l = f.filter(i => i.agente === a.id); por[a.id] = { pendente: l.filter(i => i.estado === 'pendente').length, aprovado: l.filter(i => i.estado === 'aprovado').length, rejeitado: l.filter(i => i.estado === 'rejeitado').length, enviado: l.filter(i => i.enviado).length }; }
  const dec = f.filter(i => ['aprovado', 'rejeitado'].includes(i.estado)), taxa = dec.length ? Math.round(dec.filter(i => i.estado === 'aprovado').length / dec.length * 100) : null;
  return { cards_por_etapa: porEtapa, fila_pendente: pend.length, pendentes_ha_mais_de_2_dias: velhos.length, taxa_aprovacao_pct: taxa, por_agente: por };
}

// ── Armazenamento e ações ────────────────────────────────────────────────────────────────────────────────────────────
const ler = async (kv, k, d) => { try { const v = await kv.get(k); return v ?? d; } catch (_) { return d; } };
export const lerCfg = async kv => cfgNormalizar(await ler(kv, K_CFG, {}));
export const lerFila = async kv => { const f = await ler(kv, K_FILA, []); return Array.isArray(f) ? f : []; };
async function log(kv, e) { const l = await ler(kv, K_LOG, []); await kv.set(K_LOG, [...(Array.isArray(l) ? l : []), { em: new Date().toISOString(), ...e }].slice(-300)); }

export async function estado({ kv, cards = [], login, admin, mapaFunil = {} }) {
  const funil = funilVisivel(login, admin, mapaFunil), cfg = await lerCfg(kv); let fila = await lerFila(kv);
  if (funil === 'nenhum') fila = []; else if (funil) fila = fila.filter(i => i.funil === funil);
  const pb = await PB.lerPlaybook(kv);
  return { agentes: AGENTES.map(a => ({ id: a.id, nome: a.nome, cargo: a.cargo, etapas: a.etapas, canal: a.canal, tipo: a.tipo, missao: a.missao, autoenvio: !!cfg.autoenvio[a.id] })), cfg: admin ? cfg : { ...cfg, limites: undefined }, eh_ceo: !!admin,
    fila: fila.slice().sort((a, b) => (a.estado === 'pendente' ? 0 : 1) - (b.estado === 'pendente' ? 0 : 1) || Date.parse(b.criado_em) - Date.parse(a.criado_em)).slice(0, 150),
    gerente: relatorioGerente(cards, await lerFila(kv), { funil: funil === 'nenhum' ? 'nenhum' : funil }), playbook: pb ? { versao: pb.versao, tese: pb.tese, defasado: !!pb.defasado } : null, envio_automatico_disponivel: false,
    aviso: 'Nenhum agente envia nada nesta versão: tudo vai para a fila e só sai depois de uma pessoa aprovar e enviar.' };
}

export async function rodar({ kv, cards, claude, pesquisar = null, agente = null, card_ids = null, refazer = false, sem_corte = false, login, admin, mapaFunil = {}, agora = Date.now() }) {
  const ids = Array.isArray(card_ids) && card_ids.length ? new Set(card_ids.map(String)) : null;   // v3.646: gera só para os cards pedidos (coluna Abordagem por e-mail)
  if (typeof claude !== 'function') throw erro('IA indisponível', 503);
  const funil = funilVisivel(login, admin, mapaFunil); if (funil === 'nenhum') throw erro('Seu acesso não inclui um funil de vendas', 403);
  const cfg = await lerCfg(kv); if (cfg.desligar_tudo) throw erro('A chave geral do time está desligada (CEO)', 409);
  const pb = await PB.lerPlaybook(kv); if (!pb) throw erro('O Playbook ainda não existe. Abra Marketing → Playbook 2027 primeiro.', 409);
  const lista = agente ? [agentePorId(agente)].filter(Boolean) : AGENTES; if (!lista.length) throw erro('Agente desconhecido');
  let fila = await lerFila(kv), novos = [], resumo = [], total = 0, descartados = 0;
  // v3.664: "refazer" descarta os pendentes (do funil de quem pediu) para serem reescritos com as regras atuais
  if (refazer) { for (const it of fila) if (it.estado === 'pendente' && (!funil || it.funil === funil) && (!agente || it.agente === agente)) { it.estado = 'rejeitado'; it.motivo = 'refazer com as regras novas'; it.decidido_por = login || 'sistema'; it.decidido_em = new Date(agora).toISOString(); descartados++; }
    if (descartados) await kv.set(K_FILA, fila); }
  const semCorte = !!(refazer || sem_corte);
  // as etapas de cada agente não se cruzam, então rodam em paralelo (cabe no tempo da função)
  const res = await Promise.allSettled(lista.map(a => gerarAgente(a, { cards, pb, fila, cfg, claude, funil, agora, ids, pesquisar, semCorte })));
  res.forEach((r, i) => { const a = lista[i];
    if (r.status === 'rejected') { resumo.push({ agente: a.id, itens: 0, erro: String(r.reason?.message || r.reason).slice(0, 160) }); return; }
    const it = r.value.itens.slice(0, Math.max(0, cfg.limites.total_rodada - total)); novos.push(...it); total += it.length; resumo.push({ agente: a.id, itens: it.length, sem_texto: r.value.pulados, ...(r.value.erro_ia ? { erro: 'IA falhou, usei o e-mail padrão: ' + r.value.erro_ia, padrao: it.length } : {}) }); });
  if (novos.length) { fila = [...fila, ...novos].slice(-600); await kv.set(K_FILA, fila); }
  await log(kv, { tipo: 'rodada', por: login || 'rotina', novos: novos.length, resumo });
  return { novos: novos.length, resumo, descartados };
}

export async function decidir({ kv, id, decisao, motivo, assunto, corpo, login, admin, mapaFunil = {} }) {
  const fila = await lerFila(kv), it = fila.find(x => x.id === id); if (!it) throw erro('Item não encontrado', 404);
  if (!podeDecidir(it, login, admin, mapaFunil)) throw erro(`Este item é do funil ${it.funil === 'wx' ? 'WX (Patricia)' : 'padrão (Ademir)'}; você não aprova nele`, 403);
  if (it.estado !== 'pendente' && decisao !== 'reabrir') throw erro('Este item já foi decidido');
  if (decisao === 'editar') { if (!bloco(corpo, 4000)) throw erro('Texto vazio'); it.corpo = bloco(corpo, 4000); if (assunto != null) it.assunto = txt(assunto, 140); it.editado_por = login; }
  else if (decisao === 'aprovar') { if (corpo != null && bloco(corpo, 4000) && bloco(corpo, 4000) !== it.corpo) { it.corpo = bloco(corpo, 4000); it.editado_por = login; } if (assunto != null) it.assunto = txt(assunto, 140); it.estado = 'aprovado'; it.decidido_por = login; it.decidido_em = new Date().toISOString(); }
  else if (decisao === 'rejeitar') { it.estado = 'rejeitado'; it.motivo = txt(motivo, 200); it.decidido_por = login; it.decidido_em = new Date().toISOString(); }
  else if (decisao === 'reabrir') { it.estado = 'pendente'; it.decidido_por = null; it.decidido_em = null; it.enviado = false; }
  else throw erro('Decisão inválida');
  await kv.set(K_FILA, fila); await log(kv, { tipo: decisao, por: login, id, agente: it.agente }); return it;
}
// A pessoa envia por fora (e-mail/WhatsApp/telefone) e marca aqui, para o funil saber que o toque aconteceu
export async function marcarEnviado({ kv, id, login, admin, mapaFunil = {} }) {
  const fila = await lerFila(kv), it = fila.find(x => x.id === id); if (!it) throw erro('Item não encontrado', 404);
  if (!podeDecidir(it, login, admin, mapaFunil)) throw erro('Sem acesso a este funil', 403); if (it.estado !== 'aprovado') throw erro('Só item aprovado pode ser marcado como enviado');
  it.enviado = true; it.enviado_por = login; it.enviado_em = new Date().toISOString(); await kv.set(K_FILA, fila); await log(kv, { tipo: 'enviado_manual', por: login, id }); return it;
}
// Só o CEO mexe na autorização de envio, nos limites e na chave geral
export async function salvarCfg({ kv, patch = {}, login, admin }) {
  if (!admin) throw erro('Só o CEO altera a autorização de envio e os limites', 403);
  const atual = await lerCfg(kv), prox = cfgNormalizar({ ...atual, ...patch, autoenvio: { ...atual.autoenvio, ...(patch.autoenvio || {}) }, limites: { ...atual.limites, ...(patch.limites || {}) } });
  await kv.set(K_CFG, prox); await log(kv, { tipo: 'cfg', por: login, patch: JSON.stringify(patch).slice(0, 300) }); return prox;
}

// v3.652: ENVIO DIRETO de e-mail — só com clique de uma pessoa, um por vez, e só de item APROVADO (regra aprovada pelo fundador em 27/11/2026).
// "enviar" é injetado (SMTP do sistema); aqui ficam as travas: aprovado, não enviado, e-mail válido, lead não excluído, limite diário.
export async function enviarEmailItem({ kv, id, card, enviar, login, admin, mapaFunil = {}, agora = Date.now(), limiteFunil = null }) {
  const fila = await lerFila(kv), it = fila.find(x => x.id === id); if (!it) throw erro('Item não encontrado', 404);
  if (!podeDecidir(it, login, admin, mapaFunil)) throw erro('Sem acesso a este funil', 403);
  if (it.canal !== 'email') throw erro('Este item não é um e-mail');
  if (it.estado !== 'aprovado') throw erro('Aprove o texto antes de enviar');
  if (it.enviado) throw erro('Este e-mail já foi enviado');
  const para = String(card?.email || '').trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(para)) throw erro('O lead não tem e-mail válido no HubSpot');
  if (card?.excluido) throw erro('Este lead pediu para não ser contatado');
  if (!bloco(it.corpo, 4000) || !txt(it.assunto, 140)) throw erro('E-mail sem assunto ou sem texto');
  const cfg = await lerCfg(kv), hoje = new Date(agora).toISOString().slice(0, 10), nHoje = fila.filter(x => x.enviado_via === 'sistema' && String(x.enviado_em || '').slice(0, 10) === hoje).length;
  // v3.670: com a grade por funil ligada, vale o limite do dia DESTE funil (já ajustado por capacidade)
  if (limiteFunil != null) { const nF = fila.filter(x => x.enviado_via === 'sistema' && String(x.enviado_em || '').slice(0, 10) === hoje && (x.funil || 'padrao') === (it.funil || 'padrao')).length; if (nF >= limiteFunil) throw erro('Limite de ' + limiteFunil + ' envios por dia do funil ' + (it.funil === 'wx' ? 'WX' : 'padrão') + ' atingido', 429); }
  else if (nHoje >= cfg.limites.envio_dia) throw erro('Limite de ' + cfg.limites.envio_dia + ' envios por dia atingido', 429);
  if (typeof enviar !== 'function') throw erro('Envio de e-mail indisponível', 503);
  const r = await enviar({ para, assunto: it.assunto, corpo: it.corpo, funil: it.funil });
  it.enviado = true; it.enviado_por = login; it.enviado_em = new Date(agora).toISOString(); it.enviado_via = 'sistema'; it.enviado_para = para;
  await kv.set(K_FILA, fila); await log(kv, { tipo: 'enviado_sistema', por: login, id, para }); return { item: it, envio: r, enviados_hoje: nHoje + 1, limite_dia: cfg.limites.envio_dia };
}

// v3.661: conserta rascunhos de e-mail de abordagem JÁ gerados e ainda não enviados (tira oferta de WhatsApp / caso de cliente e garante o convite com dia e horário)
export async function sanearEmails(kv) {
  const fila = await lerFila(kv), cfg = await lerCfg(kv); let n = 0;
  for (const it of fila) { if (it.enviado || !['pendente', 'aprovado'].includes(it.estado) || !it.corpo) continue;
    const novo = limparTexto(it.agente, it.corpo, cfg.janela_reuniao); if (novo !== it.corpo) { it.corpo = novo; it.saneado_em = new Date().toISOString(); if (it.estado === 'aprovado') { it.estado = 'pendente'; it.decidido_por = null; it.decidido_em = null; } n++; } }
  if (n) await kv.set(K_FILA, fila); return n;
}

// v3.665: aprovar (com o texto que está na tela) e enviar no mesmo clique — usado pela tela de e-mails da Floresta
export async function aprovarEnviar({ kv, id, assunto, corpo, card, enviar, login, admin, mapaFunil = {}, agora = Date.now(), limiteFunil = null }) {
  const fila = await lerFila(kv), it = fila.find(x => x.id === id); if (!it) throw erro('Item não encontrado', 404);
  if (it.enviado) throw erro('Este e-mail já foi enviado');
  if (it.estado === 'pendente' || (it.estado === 'aprovado' && (corpo != null || assunto != null))) { if (it.estado !== 'pendente') await decidir({ kv, id, decisao: 'reabrir', login, admin, mapaFunil }); await decidir({ kv, id, decisao: 'aprovar', assunto, corpo: corpo != null ? limparTexto(it.agente, corpo, (await lerCfg(kv)).janela_reuniao) : undefined, login, admin, mapaFunil }); }
  else if (it.estado !== 'aprovado') throw erro('Este item foi rejeitado — gere de novo');
  return enviarEmailItem({ kv, id, card, enviar, login, admin, mapaFunil, agora, limiteFunil });
}
export async function enviosHoje(kv, agora = Date.now()) { const fila = await lerFila(kv), cfg = await lerCfg(kv), hoje = new Date(agora).toISOString().slice(0, 10); return { enviados_hoje: fila.filter(x => x.enviado_via === 'sistema' && String(x.enviado_em || '').slice(0, 10) === hoje).length, limite_dia: cfg.limites.envio_dia }; }
