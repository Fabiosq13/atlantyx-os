// lib/governanca-invasao.js — v3.779 · ANÁLISE DE INVASÃO POR ETAPA (Governança → Segurança e ameaças) · puro, sem banco
// Pedido do fundador (19/12/2026): "incluir na governança análise de invasão etc., ou seja, a etapa de segurança".
// Junta os sinais que já existem (acessos negados e trilha de auditoria) e os organiza nas etapas de um ataque:
//   1 Reconhecimento → 2 Tentativa de entrada → 3 Conta comprometida → 4 Ganho de privilégio → 5 Ação dentro do sistema
// Cada achado diz o que foi visto, quando, com quem e O QUE FAZER. Não bloqueia nada sozinho e não guarda endereço de quem acessou.
const MIN = 60000, HORA = 3600000;
const hSP = em => new Date(Date.parse(em) - 3 * HORA);
const quando = em => { const d = hSP(em), p = n => String(n).padStart(2, '0'); return p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()); };
const deNoite = em => { const h = hSP(em).getUTCHours(); return h < 6 || h >= 22; };
const foraDoExpediente = em => { const d = hSP(em), h = d.getUTCHours(), s = d.getUTCDay(); return h < 6 || h >= 22 || s === 0 || s === 6; };
export const ETAPAS = [
  ['reconhecimento', 'Reconhecimento', 'Alguém de fora sondando o sistema: procurando rotas abertas ou descobrindo logins.'],
  ['entrada', 'Tentativa de entrada', 'Tentativas de adivinhar senha.'],
  ['conta', 'Conta comprometida', 'Sinais de que alguém entrou com a conta de outra pessoa.'],
  ['privilegio', 'Ganho de privilégio', 'Mudanças em usuários, perfis e telas que ampliam o que uma conta alcança.'],
  ['acao', 'Ação dentro do sistema', 'Comportamento de quem já está dentro: apagar em série ou volume fora do padrão.']];
export const LIMITES = { falhas_antes_de_entrar: 3, janela_entrar_min: 30, logins_pulverizacao: 4, janela_pulverizacao_min: 15, exclusoes_serie: 5, janela_exclusoes_min: 10, volume_min: 40, volume_fator: 3, mudancas_acesso_hora: 3 };
const DESTRUTIVA = /(^|[_:=-])(excluir|apagar|remover|deletar|cancelar|desativar|desligar)(_|$)/i;

// trilha = eventos { em, u, o, t, d } · ameacas = saída de governanca-obs.ameacas() · usuarios = [{ login, ativo }]
export function analisarInvasao({ trilha = [], ameacas = null, usuarios = [], agora = Date.now(), dias = 14, limites = {} } = {}) {
  const L = { ...LIMITES, ...limites }, ini = agora - dias * 864e5, ev = trilha.filter(e => e && e.em && Date.parse(e.em) >= ini).sort((a, b) => (a.em < b.em ? -1 : 1));
  const E = Object.fromEntries(ETAPAS.map(e => [e[0], []])), add = (etapa, nivel, titulo, texto, fazer, em, quem) => E[etapa].push({ nivel, titulo, texto, fazer, quando: em ? quando(em) : '', em: em || '', quem: quem || '' });
  const conhecidos = new Map(usuarios.map(u => [String(u.login || '').toLowerCase(), u])), falhas = ev.filter(e => e.t === 'login_falhou'), logins = ev.filter(e => e.t === 'login');

  // 1 · Reconhecimento: o que a análise de ameaças já viu nos acessos negados + logins que não existem
  for (const a of ameacas?.achados || []) { if (/Varredura|acessos negados|token inválido/i.test(a.tipo)) add('reconhecimento', a.nivel, a.tipo, a.texto, 'Veja as rotas mais tentadas logo abaixo. Se for um sistema seu chamando com chave errada, corrija a chave; se não for, o bloqueio já está funcionando: acompanhe se cresce.'); }
  if (conhecidos.size) { const inex = {}; falhas.forEach(e => { const u = String(e.u || '').toLowerCase(); if (u && u !== '—' && !conhecidos.has(u)) inex[u] = (inex[u] || 0) + 1; }); const n = Object.keys(inex).length, tot = Object.values(inex).reduce((s, x) => s + x, 0);
    if (n >= 3) add('reconhecimento', n >= 8 ? 'grave' : 'aviso', 'Tentativas com logins que não existem', tot + ' tentativa(s) em ' + n + ' login(s) que não estão cadastrados (ex.: ' + Object.keys(inex).slice(0, 3).join(', ') + '). É o padrão de quem está tentando descobrir nomes de usuário.', 'Nada a mudar nas contas: nenhum desses logins existe. Confirme que todos os usuários reais têm senha forte.'); }

  // 2 · Tentativa de entrada: força bruta (já detectada) e pulverização de senha (vários logins em poucos minutos)
  for (const a of ameacas?.achados || []) if (/Força bruta|tentativa de invasão/i.test(a.tipo)) add('entrada', a.nivel, a.tipo, a.texto, 'Avise o dono da conta e troque a senha dela. O sistema já segura 15 minutos depois de 8 erros seguidos da mesma origem.');
  for (let i = 0; i < falhas.length; i++) { const t0 = Date.parse(falhas[i].em), jan = falhas.filter(f => { const t = Date.parse(f.em); return t >= t0 && t <= t0 + L.janela_pulverizacao_min * MIN; }), us = [...new Set(jan.map(f => f.u))];
    if (us.length >= L.logins_pulverizacao) { add('entrada', 'grave', 'Mesma tentativa em vários logins', us.length + ' logins diferentes com senha errada em ' + L.janela_pulverizacao_min + ' minutos (' + us.slice(0, 5).join(', ') + '). É o padrão de quem testa uma senha comum em todas as contas.', 'Peça a troca de senha de quem usa senha simples e confira se algum desses logins entrou logo depois (etapa seguinte).', falhas[i].em); break; } }

  // 3 · Conta comprometida: entrou logo depois de várias senhas erradas; login em conta desativada; entrada fora do expediente
  const jaVisto = new Set();
  for (const l of logins) { const t = Date.parse(l.em), antes = falhas.filter(f => f.u === l.u && Date.parse(f.em) < t && Date.parse(f.em) >= t - L.janela_entrar_min * MIN);
    if (antes.length >= L.falhas_antes_de_entrar && !jaVisto.has(l.u)) { jaVisto.add(l.u); add('conta', 'grave', 'Entrou depois de várias senhas erradas', 'O login "' + l.u + '" entrou depois de ' + antes.length + ' senha(s) errada(s) nos ' + L.janela_entrar_min + ' minutos anteriores. Pode ser a própria pessoa — ou alguém que acertou a senha.', 'Confirme com a pessoa se foi ela. Se não foi: troque a senha agora, desative o usuário em Acesso e confira na trilha o que foi feito depois desse horário.', l.em, l.u); } }
  const fora = logins.filter(l => foraDoExpediente(l.em)); if (fora.length) { const us = [...new Set(fora.map(l => l.u))]; add('conta', 'aviso', 'Entradas fora do expediente', fora.length + ' login(s) à noite (22h–6h) ou no fim de semana: ' + us.slice(0, 5).join(', ') + '.', 'Se o horário não combina com a rotina dessas pessoas, confirme com elas.', fora[fora.length - 1].em, us.join(', ')); }
  const desat = [...new Set(falhas.filter(f => conhecidos.get(String(f.u).toLowerCase())?.ativo === false).map(f => f.u))]; if (desat.length) add('conta', 'aviso', 'Tentativa em conta desativada', 'Houve tentativa de entrar com login desativado: ' + desat.slice(0, 5).join(', ') + '.', 'A conta continua bloqueada. Se for ex-colaborador, confirme que ele não tem outro acesso (e-mail, integrações).');

  // 4 · Ganho de privilégio: mudanças de acesso em série ou fora do expediente
  const acc = ev.filter(e => e.t === 'acesso'); const accFora = acc.filter(e => foraDoExpediente(e.em));
  // de noite (22h–6h) é grave; fim de semana de dia é só aviso (há quem trabalhe aos sábados)
  if (accFora.length) add('privilegio', accFora.some(e => deNoite(e.em)) ? 'grave' : 'aviso', 'Mudança de acesso fora do expediente', accFora.length + ' mudança(s) em usuários, perfis ou telas à noite ou no fim de semana, por ' + [...new Set(accFora.map(e => e.u))].join(', ') + '.', 'Abra a trilha, filtre por "acesso" e confira cada mudança. Desfaça o que não reconhecer.', accFora[accFora.length - 1].em, [...new Set(accFora.map(e => e.u))].join(', '));
  for (let i = 0; i < acc.length; i++) { const t0 = Date.parse(acc[i].em), jan = acc.filter(e => e.u === acc[i].u && Date.parse(e.em) >= t0 && Date.parse(e.em) <= t0 + HORA);
    if (jan.length >= L.mudancas_acesso_hora) { add('privilegio', 'aviso', 'Várias mudanças de acesso em pouco tempo', jan.length + ' mudança(s) em usuários, perfis ou telas em uma hora, por ' + acc[i].u + '.', 'Normal em dia de cadastro de equipe. Fora disso, confira na trilha o que mudou.', acc[i].em, acc[i].u); break; } }
  if (acc.length && !E.privilegio.length) add('privilegio', 'info', 'Mudanças de acesso no período', acc.length + ' mudança(s) em usuários, perfis ou telas, todas em horário comercial.', '');

  // 5 · Ação dentro do sistema: exclusões em série e volume muito acima do normal da própria pessoa
  const acoes = ev.filter(e => e.t === 'acao'), destr = acoes.filter(e => DESTRUTIVA.test(String(e.o || '').split(':').slice(1).join(':')));
  for (let i = 0; i < destr.length; i++) { const t0 = Date.parse(destr[i].em), jan = destr.filter(e => e.u === destr[i].u && Date.parse(e.em) >= t0 && Date.parse(e.em) <= t0 + L.janela_exclusoes_min * MIN);
    if (jan.length >= L.exclusoes_serie) { add('acao', 'grave', 'Exclusões em série', jan.length + ' ações de excluir, cancelar ou desligar em ' + L.janela_exclusoes_min + ' minutos, por ' + destr[i].u + ' (ex.: ' + [...new Set(jan.map(e => e.o))].slice(0, 3).join(', ') + ').', 'Confirme com a pessoa. Se não foi ela, desative o usuário e veja o que precisa ser recuperado.', destr[i].em, destr[i].u); break; } }
  const porUD = {}; acoes.forEach(e => { const d = hSP(e.em).toISOString().slice(0, 10), k = e.u; (porUD[k] = porUD[k] || {})[d] = ((porUD[k] || {})[d] || 0) + 1; });
  for (const [u, D] of Object.entries(porUD)) { const dsOrd = Object.entries(D).sort((a, b) => b[1] - a[1]); if (dsOrd.length < 3) continue; const [dia, n] = dsOrd[0], outros = dsOrd.slice(1).map(x => x[1]).sort((a, b) => a - b), med = outros[Math.floor(outros.length / 2)];
    if (n >= L.volume_min && n >= med * L.volume_fator) add('acao', 'aviso', 'Volume de ações fora do padrão', u + ' fez ' + n + ' ações em ' + dia.split('-').reverse().join('/') + ', contra ' + med + ' em um dia típico.', 'Veja na trilha o que foi feito nesse dia. Pode ser um mutirão de trabalho ou uma automação.', '', u); }

  const peso = { grave: 0, aviso: 1, info: 2 }, etapas = ETAPAS.map(([id, nome, oque]) => { const A = E[id].sort((a, b) => peso[a.nivel] - peso[b.nivel]); return { id, nome, oque, estado: A.some(a => a.nivel === 'grave') ? 'critico' : A.some(a => a.nivel === 'aviso') ? 'atencao' : 'ok', achados: A }; });
  const graves = etapas.reduce((s, e) => s + e.achados.filter(a => a.nivel === 'grave').length, 0), avisos = etapas.reduce((s, e) => s + e.achados.filter(a => a.nivel === 'aviso').length, 0);
  const dentro = etapas.slice(2).some(e => e.estado === 'critico'), nivel = dentro ? 'invasao_provavel' : graves ? 'ataque_em_curso' : avisos ? 'atencao' : 'normal';
  return { nivel, graves, avisos, dias, etapas, eventos_lidos: ev.length, logins: logins.length, senhas_erradas: falhas.length,
    resumo: nivel === 'invasao_provavel' ? 'Há sinal de que alguém pode ter entrado ou agido com a conta de outra pessoa. Trate hoje.' : nivel === 'ataque_em_curso' ? 'Há tentativa de ataque de fora, sem sinal de que tenha entrado.' : nivel === 'atencao' ? 'Nada grave, mas há pontos para conferir.' : 'Nenhum sinal de invasão no período.' };
}
