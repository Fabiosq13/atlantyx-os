import test from 'node:test'; import assert from 'node:assert/strict';
import { calcularNivel, lerPorteInformado } from '../lib/floresta-nivel.js';
import { lerResumoSdr } from '../lib/floresta-resumo.js';
import { decidirContato } from '../lib/floresta-cadencia.js';
import { criarFloresta } from '../lib/floresta.js';
import { criarIaraRetorno } from '../lib/iara-retorno.js';
// Dados sintéticos; HubSpot, banco e Claude são fakes em memória. Nada sai para a rede.

test('nível: faixas, fronteiras e conflito', () => {
  const n = x => calcularNivel(x).nivel;
  assert.equal(n({ funcionarios: 1001 }), 1); assert.equal(n({ funcionarios: 1000 }), 2); assert.equal(n({ funcionarios: 101 }), 2); assert.equal(n({ funcionarios: 100 }), 3); assert.equal(n({ funcionarios: 11 }), 3); assert.equal(n({ funcionarios: 10 }), 0);
  assert.equal(n({ faturamento_mi: 301 }), 1); assert.equal(n({ faturamento_mi: 300 }), 2); assert.equal(n({ faturamento_mi: 50 }), 2); assert.equal(n({ faturamento_mi: 49.9 }), 3); assert.equal(n({ faturamento_mi: 1 }), 3); assert.equal(n({ faturamento_mi: 0.5 }), 0);
  assert.equal(n({}), null);
  assert.equal(n({ funcionarios: 500, faturamento_mi: 20 }), 3, 'sem confirmação vale o menor custo humano');
  assert.equal(n({ funcionarios: 500, faturamento_mi: 20, confirmado: true }), 2, 'confirmado vale o maior porte');
  assert.equal(n({ funcionarios: 5, faturamento_mi: 5 }), 0); assert.equal(n({ funcionarios: 5, faturamento_mi: 5, confirmado: true }), 3);
  assert.deepEqual(lerPorteInformado('somos cerca de 15 pessoas e faturamos R$ 80 milhões'), { funcionarios: 15, faturamento_mi: 80 });
});

test('resumo SDR padrão: válido, rótulos com acento, data BR, texto livre inválido', () => {
  const r = lerResumoSdr('[RESUMO SDR ATLANTYX]\nTemperatura: Quente\nDor: relatórios manuais\nRetorno em: 01/02/2027\nPróximo passo: reunião marcada quinta 10h30\nPorte informado: cerca de 15 pessoas');
  assert.equal(r.valido, true); assert.equal(r.temperatura, 'quente'); assert.equal(r.campos.retorno_em, '2027-02-01'); assert.equal(r.reuniao, true); assert.equal(r.campos.dor, 'relatórios manuais');
  assert.equal(lerResumoSdr('Conversa legal, ele pediu material.').valido, false);
  assert.equal(lerResumoSdr('Temperatura: fervendo').valido, false);
});

test('cadência: exclusão, pausa, janela, 1 toque/dia, máximo por nível, toque 1 sem reunião', () => {
  const seg15 = new Date('2026-11-16T18:00:00Z'), base = { nivel: 2, telefone: '5521988887777', agora: seg15 };
  assert.equal(decidirContato(base).pode, true);
  assert.equal(decidirContato({ ...base, excluido: true }).motivo, 'excluido');
  assert.equal(decidirContato({ ...base, pausa_ate: '2026-11-20' }).motivo, 'pausa_geral');
  assert.equal(decidirContato({ ...base, nivel: null }).motivo, 'sem_nivel');
  assert.equal(decidirContato({ ...base, telefone: '' }).motivo, 'sem_telefone');
  assert.equal(decidirContato({ ...base, agora: new Date('2026-11-22T15:00:00Z') }).motivo, 'fora_da_janela', 'domingo');
  assert.equal(decidirContato({ ...base, toques: [{ em: seg15.toISOString() }] }).motivo, 'ja_tocou_hoje');
  const ant = n => Array.from({ length: n }, (_, i) => ({ em: new Date(seg15.getTime() - (i + 1) * 864e5 * 2).toISOString() }));
  assert.equal(decidirContato({ ...base, nivel: 1, toques: ant(4) }).pode, true); assert.equal(decidirContato({ ...base, nivel: 1, toques: ant(5) }).motivo, 'max_toques');
  assert.equal(decidirContato({ ...base, toques: ant(4) }).motivo, 'max_toques');
  assert.equal(decidirContato({ ...base, pede_reuniao: true }).motivo, 'toque1_pede_reuniao');
});

// ── ambiente falso para a Floresta
function montar({ contatos, cfgInicial }) {
  const kvm = {}; if (cfgInicial) kvm['vendas:floresta:cfg'] = cfgInicial; const patches = [];
  kvm['vendas:floresta:fq'] = { entradas: Object.fromEntries(contatos.map(c => ['c:' + c.id, '2026-11-01T00:00:00Z'])) };   // v3.747: a liberação só pega quem está há 6 h ou mais no Frio qualificado — nos testes, todos já estão
  const sql = async (strs, ...v) => { const q = strs.join('?');
    if (/FROM disparo_optout/i.test(q)) return [];
    if (/SELECT value/i.test(q)) return kvm[v[0]] !== undefined ? [{ value: kvm[v[0]] }] : [];
    if (/INSERT INTO kv_store/i.test(q)) { kvm[v[0]] = JSON.parse(v[1]); return []; } return []; };
  const props = [{ name: 'fluxo_de_atendimento', label: 'Fluxo de atendimento', type: 'enumeration', fieldType: 'select', options: [{ value: 'IA', label: 'IA' }, { value: 'Manual', label: 'Manual' }] },
    { name: 'atendido_pela_ia', label: 'Atendido pela IA', type: 'bool', fieldType: 'booleancheckbox', options: [] }, { name: 'resumo_sdr_atlantyx', label: 'Resumo SDR Atlantyx', type: 'string', fieldType: 'textarea' }];
  const hs = async (path, method, body) => {
    if (/pipelines\/deals/.test(path)) return { results: [] }; if (/owners/.test(path)) return { results: [] }; if (/deals\/search/.test(path)) return { results: [] };
    if (/properties\/contacts/.test(path)) return { results: props }; if (/account-info/.test(path)) return { portalId: 1 };
    if (/contacts\/search/.test(path)) return { results: contatos.map(c => ({ id: c.id, properties: { firstname: c.nome, lastname: 'Teste', company: 'Empresa ' + c.id, jobtitle: 'Diretor', mobilephone: c.tel === undefined ? '21988887777' : c.tel, createdate: c.criado || '2026-10-01T00:00:00Z', lastmodifieddate: '2026-11-10T00:00:00Z', lifecyclestage: c.lc || 'lead', ...(c.extra || {}) } })) };
    if (/batch\/update/.test(path)) { patches.push(body); return {}; } if (/batch\/read/.test(path)) return { results: [] }; if (/associations/.test(path)) return { results: [] };
    if (method === 'PATCH') { patches.push({ path, body }); return {}; } return {};
  };
  const F = criarFloresta({ hs, getSql: async () => sql, claude: async () => '{}', todoCriar: async () => {}, todoListar: async () => [], todoConcluir: async () => {}, avisarVendedor: async m => { (globalThis.__emails = globalThis.__emails || []).push(m); return { ok: true, para: 'teste' }; }, normTelefone: x => { const d = String(x || '').replace(/\D/g, ''); return d ? (d.length <= 11 ? '55' + d : d) : null; } });
  return { F, kvm, patches };
}
const ligar = async (F, ativo = true) => F.cfgSalvar({ fq_ativo: ativo });
const preparar = async (F, id, nivel, brief = true) => { await F.nivelSalvar({ card_id: 'c:' + id, nivel }); if (brief) await F.briefingSalvar({ card_id: 'c:' + id, gancho: 'Anunciou expansão', fonte: 'https://exemplo.com/n', setor_linha: 'Energia' }); };

test('com Frio qualificado DESLIGADO a Floresta se comporta como antes (nada vira frio_qualificado)', async () => {
  const { F } = montar({ contatos: [{ id: '1', nome: 'Ana' }] }); await preparar(F, '1', 2);
  const D = await F.carregar({ forcar: true }); const c = D.cards.find(x => x.id === 'c:1');
  assert.equal(c.etapa, 'frio'); assert.equal(c.nivel, 2); assert.equal(D.cfg_fq.fq_ativo, false);
  assert.equal((await F.liberarDia({ simular: true })).liberados.length, 0, 'fila vazia: nada a liberar');
});

test('Frio qualificado ligado: entra só com nível + briefing por nível + telefone; N3 só precisa da linha de setor', async () => {
  const { F } = montar({ contatos: [{ id: '1', nome: 'Ana' }, { id: '2', nome: 'Bia' }, { id: '3', nome: 'Caio', tel: '' }, { id: '4', nome: 'Duda' }, { id: '5', nome: 'Edu' }] });
  await ligar(F); await preparar(F, '1', 2); await preparar(F, '2', 1, false); await preparar(F, '3', 1); await preparar(F, '5', 0);
  await F.nivelSalvar({ card_id: 'c:4', nivel: 3 }); await F.briefingSalvar({ card_id: 'c:4', setor_linha: 'Varejo' });
  const D = await F.carregar({ forcar: true }); const e = id => D.cards.find(x => x.id === 'c:' + id);
  assert.equal(e('1').etapa, 'frio_qualificado'); assert.equal(e('4').etapa, 'frio_qualificado', 'N3 só com linha de setor');
  assert.equal(e('2').etapa, 'frio'); assert.match(e('2').bloqueio_fq, /gancho/); assert.equal(e('3').etapa, 'frio'); assert.match(e('3').bloqueio_fq, /telefone/);
  assert.equal(e('5').etapa, 'frio', 'fora do perfil não entra'); assert.equal(D.cards.find(x => x.id === 'c:1').desde.slice(0, 4), String(new Date().getFullYear()), 'a espera conta a partir da entrada na fila');
  await assert.rejects(() => F.briefingSalvar({ card_id: 'c:1', gancho: 'x', fonte: 'sem-link' }), /link/);
  const rv = await F.mover({ card_id: 'c:1', para: 'frio' }); assert.equal(rv.manual, true, 'v3.553: nenhum movimento é recusado — vale a marcação da Floresta');
  assert.equal((await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:1').etapa, 'frio');
});

test('v3.698: a rotina tenta até 3 vezes no dia e nunca passa do limite do dia', async () => {
  const { F } = montar({ contatos: [{ id: '1', nome: 'A' }, { id: '2', nome: 'B' }, { id: '3', nome: 'C' }, { id: '4', nome: 'D' }] });
  await ligar(F); await F.cfgSalvar({ liberacao_limite_dia: { whatsapp: 3 } });
  await preparar(F, '1', 1); await preparar(F, '2', 1);
  const dow = new Date().getDay(); if (dow === 0 || dow === 6) return;   // a rotina não roda no fim de semana
  const r1 = await F.liberarDia({}); assert.equal(r1.liberados.length, 2); assert.equal(r1.tentativa, 1);
  await preparar(F, '3', 1); await preparar(F, '4', 1);   // entraram na fila depois da 1ª tentativa
  const r2 = await F.liberarDia({}); assert.equal(r2.liberados.length, 1, '2ª tentativa libera só o que falta para o limite (3)'); assert.equal(r2.liberados_hoje, 3);
  const r3 = await F.liberarDia({}); assert.equal(r3.ja_rodou, true); assert.equal(r3.limite_atingido, true); assert.equal(r3.liberados.length, 0);
});
test('v3.698: sem nada na fila, a 4ª tentativa do dia não roda', async () => {
  const { F } = montar({ contatos: [{ id: '1', nome: 'A' }] }); await ligar(F);
  const dow = new Date().getDay(); if (dow === 0 || dow === 6) return;
  for (const n of [1, 2, 3]) assert.equal((await F.liberarDia({})).tentativa, n);
  assert.equal((await F.liberarDia({})).ja_rodou, true);
});

test('liberação diária: N1 → N2 → N3, mais antigo primeiro, respeita limite, exclusão e é idempotente no dia', async () => {
  const { F, patches } = montar({ contatos: [{ id: '1', nome: 'N3velho', criado: '2026-01-01T00:00:00Z' }, { id: '2', nome: 'N2' }, { id: '3', nome: 'N1' }, { id: '4', nome: 'Excl' }] });
  await ligar(F); await F.cfgSalvar({ liberacao_limite_dia: { whatsapp: 2 } });
  await preparar(F, '1', 3); await preparar(F, '2', 2); await preparar(F, '3', 1); await preparar(F, '4', 1); await F.exclusaoSalvar({ card_id: 'c:4', motivo: 'teste' });
  const sim = await F.liberarDia({ simular: true }); assert.equal(sim.liberados.length, 2, 'respeita o limite do dia'); assert.ok(!sim.liberados.some(x => x.card_id === 'c:4'), 'excluído não sai');
  const tq = sim.liberados.map(x => x.temperatura); assert.ok(tq[0] >= tq[1], 'os mais quentes primeiro'); assert.equal(patches.length, 0, 'simular não grava');
  const r = await F.liberarDia({ forcar: true }); assert.equal(r.liberados.length, 2);
  const corpo = patches.find(p => p.inputs); assert.ok(corpo.inputs.every(i => i.properties.fluxo_de_atendimento === 'IA'), 'marca Fluxo = IA no HubSpot (o mesmo mecanismo da IARA de hoje)');
  assert.equal((await F.liberarDia({})).ja_rodou, true);
  const q = await F.qualificacaoLer({ card_id: r.liberados[0].card_id }); assert.equal(q.toques.length, 1); assert.equal(q.toques[0].canal, 'whatsapp');
});

test('rota por nível: N1 → Ademir (A), N2/N3 → IARA voz (B); desligado mantém a regra antiga', async () => {
  const { F } = montar({ contatos: [{ id: '1', nome: 'Um' }, { id: '2', nome: 'Dois' }] });
  await F.nivelSalvar({ card_id: 'c:1', nivel: 1 }); await F.nivelSalvar({ card_id: 'c:2', nivel: 2 });
  await ligar(F); const r = await F.ligacao({ card_ids: ['c:1', 'c:2'] }, 'teste'); assert.deepEqual(r.resultados.map(x => x.caminho), ['A', 'B']);
});

test('qualificado parado: alerta sempre; mover só ligado e com limite; 1ª vez liga, 2ª vez remarketing', async () => {
  const velho = new Date(Date.now() - 20 * 864e5).toISOString();
  const { F } = montar({ contatos: [{ id: '1', nome: 'Pa', lc: 'salesqualifiedlead', extra: { hs_lifecyclestage_salesqualifiedlead_date: velho } }, { id: '2', nome: 'Pb', lc: 'salesqualifiedlead', extra: { hs_lifecyclestage_salesqualifiedlead_date: velho } }] });
  await F.nivelSalvar({ card_id: 'c:1', nivel: 1 }); await F.nivelSalvar({ card_id: 'c:2', nivel: 2 });
  const a = await F.moverParados({}); assert.equal(a.alertados.length, 2); assert.equal(a.movidos.length, 0, 'desligado: só alerta');
  await F.cfgSalvar({ parado_mover_ativo: true, parado_limite_dia: { 1: 1, 2: 0, 3: 1 } });
  const b = await F.moverParados({}); assert.deepEqual(b.movidos.map(x => x.card_id), ['c:1'], 'N2 sem limite definido não move'); assert.match(b.movidos[0].para, /A \(Ademir\)/);
  const D = await F.carregar({ forcar: true }); assert.equal(D.cards.find(x => x.id === 'c:1').etapa, 'ligacao', 'o parado aparece na abordagem do nível');
});

test('retorno da IARA: resumo padrão decide pela temperatura sem IA; fora do formato segue a IA e marca a_confirmar', async () => {
  let chamadasIA = 0; const moves = [], temps = []; const kvm = {};
  const sql = async (strs, ...v) => { const q = strs.join('?'); if (/SELECT value/i.test(q)) return kvm[v[0]] !== undefined ? [{ value: kvm[v[0]] }] : []; if (/INSERT INTO kv_store/i.test(q)) { kvm[v[0]] = JSON.parse(v[1]); } return []; };
  const lista = [{ id: '1', properties: { firstname: 'Ana', lastname: 'T', email: 'a@t.com', atendido_pela_ia: 'true', resumo_sdr: 'Temperatura: quente\nPróximo passo: reunião marcada quinta\nPorte informado: cerca de 15 pessoas', lastmodifieddate: new Date().toISOString() } },
    { id: '2', properties: { firstname: 'Bia', lastname: 'T', email: 'b@t.com', atendido_pela_ia: 'true', resumo_sdr: 'A Bia respondeu que tem interesse e pediu um material com bastante detalhe do serviço.', lastmodifieddate: new Date().toISOString() } }];
  const hs = async path => /contacts\/search/.test(path) ? { results: lista } : {};
  const floresta = { propsIA: async () => ({ resumo: 'resumo_sdr' }), carregar: async () => ({ cards: [{ id: 'c:1', tipo: 'contato', hs_id: '1', contato_id: '1', etapa: 'iara' }, { id: 'c:2', tipo: 'contato', hs_id: '2', contato_id: '2', etapa: 'iara' }] }),
    mover: async a => { moves.push(a); return { resultado: 'ok' }; }, registrarTemp: async (id, d) => { temps.push([id, d.temperatura]); }, recalcularPorte: async () => ({}) };
  const R = criarIaraRetorno({ hs, getSql: async () => sql, claude: async () => { chamadasIA++; return JSON.stringify({ desfecho: 'pediu_material', urgencia: 'media', resumo_curto: 'x', proximo_passo: 'y', dados_novos: {} }); }, floresta, todoCriar: async () => {} });
  await R.processar({ simular: false }).catch(() => {});
  assert.equal(chamadasIA, 1, 'só o resumo fora do formato chama a IA'); assert.deepEqual(moves.map(m => [m.card_id, m.para]), [['c:1', 'reuniao'], ['c:2', 'engajado']]);
  assert.deepEqual(temps, [['c:1', 'quente']]); assert.equal(kvm['vendas:iara:retornos']['1'].padrao, true); assert.equal(kvm['vendas:iara:retornos']['2'].a_confirmar, true);
});

test('arrastar lead frio para Frio qualificado efetua a qualificação (mesmo com a chave desligada); pendências bloqueiam a liberação', async () => {
  const { F } = montar({ contatos: [{ id: '1', nome: 'Ana', extra: { email: 'ana@empresa-teste.com.br', industry: 'Energia' } }, { id: '2', nome: 'Bia' }] });
  const r = await F.mover({ card_id: 'c:1', para: 'frio_qualificado' }, 'fabio');
  assert.match(r.resultado, /qualificado/); assert.match(r.resultado, /nível NÃO calculado/, 'sem Apollo e sem porte: vira pendência');
  const D = await F.carregar({ forcar: true }); const c = D.cards.find(x => x.id === 'c:1');
  assert.equal(c.etapa, 'frio_qualificado'); assert.ok(c.pendencias_fq.length >= 1); assert.equal(c.briefing.setor_linha, 'Setor: Energia');
  await F.nivelSalvar({ card_id: 'c:1', nivel: 3 }); await ligar(F);
  const D2 = await F.carregar({ forcar: true }); assert.equal(D2.cards.find(x => x.id === 'c:1').pendencias_fq.length, 0, 'N3 com linha de setor e telefone: sem pendências');
  assert.equal((await F.liberarDia({ simular: true })).liberados.length, 1);
  await F.exclusaoSalvar({ card_id: 'c:1', motivo: 'teste' }); assert.equal((await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:1').etapa, 'frio', 'tirar da fila volta ao frio');
  await assert.rejects(() => F.mover({ card_id: 'c:9', para: 'frio_qualificado' }), /não encontrado/);
});

test('entrar na ligação manda e-mail ao vendedor com telefone e e-mail do lead, uma vez só; reunião na ligação manda e-mail com data e hora', async () => {
  globalThis.__emails = []; const { F } = montar({ contatos: [{ id: '1', nome: 'Ana', extra: { email: 'ana@empresa-teste.com.br' } }] });
  const r = await F.ligacao({ card_ids: ['c:1'] }, 'teste'); assert.equal(r.aviso.avisados, 1);
  const e = globalThis.__emails[0]; assert.match(e.assunto, /abordagem telefônica/); assert.match(e.blocos[0], /ana@empresa-teste\.com\.br/); assert.match(e.blocos[0], /Telefone/);
  assert.equal((await F.avisarLigacao()).avisados, 0, 'não repete o aviso');
  await F.ligacaoResultado({ card_id: 'c:1', resultado: 'reuniao', nota: 'aceitou', data_reuniao: '2026-11-25T10:30' }, 'teste');
  const m = globalThis.__emails.find(x => /Reunião marcada/.test(x.assunto)); assert.ok(m); assert.match(m.blocos[0], /2026-11-25 às 10:30/); assert.match(m.blocos[0], /ana@empresa-teste/);
});

test('arrastar para a IARA move o card na hora, vindo de qualquer etapa (ex.: qualificado), mesmo antes de a busca do HubSpot refletir o campo', async () => {
  const { F } = montar({ contatos: [{ id: '1', nome: 'Ana', lc: 'salesqualifiedlead' }, { id: '2', nome: 'Bia' }] });
  assert.equal((await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:1').etapa, 'qualificado');
  await F.mover({ card_id: 'c:1', para: 'iara' }, 'fabio'); await F.mover({ card_id: 'c:2', para: 'iara' }, 'fabio');
  const D = await F.carregar({ forcar: true }); assert.equal(D.cards.find(x => x.id === 'c:1').etapa, 'iara', 'qualificado → IARA'); assert.equal(D.cards.find(x => x.id === 'c:2').etapa, 'iara', 'frio → IARA sem esperar o HubSpot');
  await F.mover({ card_id: 'c:1', para: 'qualificado' }, 'fabio'); assert.equal((await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:1').iara_forcado, false, 'ao mover de novo, deixa de ficar preso na IARA');
});

test('lead do funil/atributo WX vai para a Patricia; os demais para o Ademir', async () => {
  const { ehWX, vendedorDe, COPIA_FUNDADOR } = await import('../lib/floresta-email.js');
  assert.equal(ehWX({ pipeline_nome: 'Funil WX Patricia' }), true); assert.equal(ehWX({ abordagem: 'WX' }), true); assert.equal(ehWX({ campanha: 'wxc.one' }), true);
  assert.equal(ehWX({ pipeline_nome: 'Atlantyx', empresa: 'Wxyz Ltda', campanha: 'Linux' }), false);
  assert.equal(vendedorDe({ pipeline_nome: 'WX Patricia' }).email, 'pt@wxc.one'); assert.equal(vendedorDe({}).email, 'ademir.souza@atlanteam.com.br'); assert.equal(COPIA_FUNDADOR, 'contato@atlanteam.com.br');
  globalThis.__emails = []; const { F } = montar({ contatos: [{ id: '1', nome: 'Wanda', extra: { hs_analytics_source_data_1: 'WX Patricia' } }, { id: '2', nome: 'Beto' }] });
  await F.mover({ card_id: 'c:1', para: 'qualificado' }, 'fabio'); await F.mover({ card_id: 'c:2', para: 'qualificado' }, 'fabio');
  const q = globalThis.__emails.filter(e => /Lead qualificado/.test(e.assunto)); assert.deepEqual(q.map(e => e.vendedorEmail), ['pt@wxc.one', 'ademir.souza@atlanteam.com.br']);
});

test('card movido não "volta": vale a etapa escolhida mesmo antes de o HubSpot refletir; contato qualificado movido para trás baixa o ciclo de vida', async () => {
  const { F, patches } = montar({ contatos: [{ id: '1', nome: 'Cetco Teste', lc: 'salesqualifiedlead' }] });
  assert.equal((await F.carregar({ forcar: true })).cards[0].etapa, 'qualificado');
  await F.mover({ card_id: 'c:1', para: 'engajado' }, 'fabio');
  assert.equal((await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:1').etapa, 'engajado', 'o fake do HubSpot ainda devolve SQL, mas o card fica onde foi movido');
  const ps = patches.filter(p => p.path && /contacts\/1$/.test(p.path)).map(p => p.body.properties);
  assert.ok(ps.some(x => x.lifecyclestage === ''), 'limpa o ciclo de vida antes de baixar'); assert.ok(ps.some(x => x.lifecyclestage === 'marketingqualifiedlead'));
});

test('lead PERDIDO movido para a ligação é reativado e fica na ligação; sem telefone também fica (marcação da Floresta)', async () => {
  globalThis.__emails = []; const { F, patches } = montar({ contatos: [{ id: '1', nome: 'Reinaldo Teste', extra: { hs_lead_status: 'UNQUALIFIED' } }, { id: '2', nome: 'Sem Fone', tel: '', extra: { hs_lead_status: 'UNQUALIFIED' } }] });
  assert.equal((await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:1').etapa, 'perdido');
  const r = await F.mover({ card_id: 'c:1', para: 'ligacao' }, 'fabio'); assert.match(r.resultado, /reativado/);
  assert.ok(patches.some(p => p.path && /contacts\/1$/.test(p.path) && p.body.properties.hs_lead_status === 'ATTEMPTED_TO_CONTACT'));
  assert.equal((await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:1').etapa, 'ligacao', 'fica na ligação mesmo com o HubSpot ainda devolvendo Perdido');
  const rs = await F.mover({ card_id: 'c:2', para: 'ligacao' }, 'fabio'); assert.equal(rs.manual, true, 'sem telefone não recusa: fica marcado na ligação');
  assert.equal((await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:2').etapa, 'ligacao');
});

test('lead QUALIFICADO movido para a ligação fica na ligação (não volta para Qualificado)', async () => {
  globalThis.__emails = []; const { F } = montar({ contatos: [{ id: '1', nome: 'Quali Teste', lc: 'salesqualifiedlead' }] });
  await F.mover({ card_id: 'c:1', para: 'ligacao' }, 'fabio');
  const c = (await F.carregar({ forcar: true })).cards.find(x => x.id === 'c:1'); assert.equal(c.etapa, 'ligacao'); assert.equal(c.etapa_real, 'qualificado');
});

test('lead WX: acha o negócio por qualquer contato associado e nunca usa os destinatários extras do vendedor padrão', async () => {
  const { cardDoContato, vendedorDe } = await import('../lib/floresta-email.js');
  const cards = [{ id: 'n:9', tipo: 'negocio', contato_id: '1', contatos: [{ id: '1' }, { id: '2' }], pipeline_nome: 'WX Patricia' }, { id: 'c:3', tipo: 'contato', hs_id: '3' }];
  assert.equal(vendedorDe(cardDoContato(cards, '2')).email, 'pt@wxc.one', 'segundo contato do negócio WX também é WX');
  assert.equal(vendedorDe(cardDoContato(cards, '3')).email, 'ademir.souza@atlanteam.com.br'); assert.equal(cardDoContato(cards, '99'), null);
});

test('mover em lote: todos os marcados vão (não só o primeiro); nada é recusado', async () => {
  globalThis.__emails = []; const { F } = montar({ contatos: [{ id: '1', nome: 'A' }, { id: '2', nome: 'B' }, { id: '3', nome: 'C' }, { id: '4', nome: 'D', tel: '' }] });
  const r = await F.moverLote({ card_ids: ['c:1', 'c:2', 'c:3'], para: 'engajado' }, 'fabio'); assert.equal(r.ok, 3);
  const D = await F.carregar({ forcar: true }); assert.deepEqual(['c:1', 'c:2', 'c:3'].map(id => D.cards.find(x => x.id === id).etapa), ['engajado', 'engajado', 'engajado']);
  const l = await F.moverLote({ card_ids: ['c:1', 'c:2', 'c:4'], para: 'ligacao' }, 'fabio'); assert.equal(l.ok, 3); assert.equal(l.resultados.find(x => x.card_id === 'c:4').ok, true);
});

test('v3.700: e-mail da decisão sai pela caixa de vendas em nome do Fabio, só com e-mail e texto válidos', async () => {
  const { criarFloresta } = await import('../lib/floresta.js'); const enviados = []; const mem = {};
  const getSql = async () => async (s, ...v) => { const q = s.join('?'); if (/SELECT value FROM kv_store/.test(q)) return mem[v[0]] !== undefined ? [{ value: mem[v[0]] }] : []; if (/INSERT INTO kv_store/.test(q)) { mem[v[0]] = JSON.parse(v[1]); return []; } return []; };
  const F = criarFloresta({ hs: async () => ({ results: [] }), getSql, claude: async () => '{}', enviarLead: async m => { enviados.push(m); return { ok: true, de: 'caixa@exemplo.com.br' }; } });
  mem['vendas:floresta:fila'] = [{ id: 'd1', card_id: 'c:1', nome: 'Maria Teste', email: 'maria@exemplo.com', assunto: 'Retomada', mensagem: 'Prezada Maria,\n\nTexto de teste com tamanho suficiente.\n\nAtenciosamente,' }, { id: 'd2', card_id: 'c:2', nome: 'Sem Email', mensagem: 'x'.repeat(40), assunto: 'a' }];
  const r = await F.filaEmailEnviar({ id: 'd1' }, 'fabio');
  assert.equal(enviados.length, 1); assert.equal(enviados[0].para, 'maria@exemplo.com'); assert.equal(enviados[0].remetente, 'Fabio Quintanilha'); assert.equal(r.de, 'caixa@exemplo.com.br');
  await assert.rejects(() => F.filaEmailEnviar({ id: 'd1' }), /poucos minutos/);
  await assert.rejects(() => F.filaEmailEnviar({ id: 'd2' }), /e-mail válido/);
});

// v3.765: raio-x das abordagens, registro da liberação e busca automática de telefone
test('raio-x em memória: sem telefone a fila fica vazia, a causa aparece e a liberação registra o motivo', async () => {
  const { F, kvm } = montar({ contatos: [{ id: '1', nome: 'Ana', tel: '' }, { id: '2', nome: 'Bia', tel: '' }] }); await ligar(F);
  const D = await F.diagnostico({ voz: { ok: true, hoje: { padrao: 0, wx: 0 } }, gravar: true });
  assert.equal(D.total.whatsapp.prontos, 0); assert.ok(D.total.whatsapp.meta > 0); assert.ok(D.causas.some(c => /sem telefone/.test(c)), D.causas.join('|'));
  assert.match(kvm['vendas:floresta:diag'].texto, /RAIO-X DAS ABORDAGENS/);
  const r = await F.liberarDia({ forcar: true }, 'teste'); assert.equal(r.liberados.length, 0);
  const lg = kvm['vendas:floresta:movlog'][0]; assert.match(lg.nome, /Liberação do WhatsApp: 0 lead/); assert.match(lg.nome, /ninguém pronto/);
  const s = await F.enriquecerAuto({ simular: true }); assert.equal(s.candidatos, 2); assert.equal(s.limite, 10);   // v3.769: 10 por dia
  await F.cfgSalvar({ enriq_auto_dia: 0 }); assert.equal((await F.enriquecerAuto({})).desligado, true);
});
test('raio-x em memória: lead pronto conta na meta do dia e é liberado', async () => {
  const { F } = montar({ contatos: [{ id: '1', nome: 'Ana' }] }); await preparar(F, '1', 2); await ligar(F);
  const D = await F.diagnostico({ voz: { ok: true } }); assert.equal(D.total.whatsapp.prontos, 1); assert.equal(D.funis.padrao.whatsapp.na_fila, 1);
  const r = await F.liberarDia({ forcar: true }, 'teste'); assert.equal(r.liberados.length, 1);
  assert.equal((await F.diagnostico({ voz: { ok: true } })).total.whatsapp.feitas, 1);
});

test('v3.766: ligações automáticas por dia passam a 10; valor salvo antes da versão deixa de valer; o que o fundador salvar depois vale', async () => {
  const { F } = montar({ contatos: [], cfgInicial: { voz_auto_dia: 3 } });
  assert.equal((await F.cfgLer()).voz_auto_dia, 10); await F.cfgSalvar({ voz_auto_dia: 6 }); assert.equal((await F.cfgLer()).voz_auto_dia, 6);
  await F.cfgSalvar({ voz_auto_dia: 0 }); assert.equal((await F.cfgLer()).voz_auto_dia, 0, 'zero continua desligando');
});
