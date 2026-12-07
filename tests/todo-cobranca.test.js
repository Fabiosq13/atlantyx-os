// v3.725: cobrança automática do To-do (dados sintéticos)
import test from 'node:test';
import assert from 'node:assert/strict';
import { planoCobranca, mensagemWhats, emailPessoa, resumoFundador, cfgNormalizar, soDigitos, diasEntre, chaveLog } from '../lib/todo-cobranca.js';

const HOJE = '2026-12-08';
const M = [{ nome: 'Tiago Técnico', papel: 'cto', email: 'tiago@exemplo.test', whatsapp: '(21) 90000-0001' }, { nome: 'Gabi Gestora', papel: 'gp', email: '', whatsapp: '' }, { nome: 'Fausto Fundador', papel: 'fundador', email: 'fausto@exemplo.test' }];
const I = [
  { id: 'a', texto: 'Publicar a versão do painel', membro: 'Tiago Técnico', data: '2026-12-03', concluido: false },
  { id: 'b', texto: 'Revisar a arquitetura', membro: 'Tiago Técnico', data: HOJE, concluido: false },
  { id: 'c', texto: 'Escrever o manual', membro: 'Tiago Técnico', data: '2026-12-12', concluido: false },
  { id: 'd', texto: 'Tarefa já feita', membro: 'Tiago Técnico', data: '2026-12-01', concluido: true },
  { id: 'e', texto: 'Enviar status report', membro: 'Gabi Gestora', data: '2026-12-07', concluido: false },
  { id: 'f', texto: 'Sem dono da equipe', membro: null, data: '2026-12-01', concluido: false }];

test('telefone: aceita com DDD, põe o 55 e recusa número curto', () => { assert.equal(soDigitos('(21) 90000-0001'), '5521900000001'); assert.equal(soDigitos('5521900000001'), '5521900000001'); assert.equal(soDigitos('9000'), ''); assert.equal(diasEntre('2026-12-03', HOJE), 5); });
test('configuração nasce desligada, com WhatsApp e e-mail', () => { const c = cfgNormalizar(null); assert.equal(c.ativa, false); assert.deepEqual(c.canais, { whatsapp: true, email: true }); assert.equal(c.atraso_tarde_dias, 2); });
test('manhã: cobra quem tem atraso ou tarefa para hoje; concluída e sem dono ficam fora', () => {
  const P = planoCobranca({ itens: I, membros: M, hoje: HOJE, turno: 'manha' });
  assert.deepEqual(P.map(p => p.membro), ['Tiago Técnico', 'Gabi Gestora']);
  const t = P[0]; assert.equal(t.abertas, 3); assert.equal(t.atrasadas.length, 1); assert.equal(t.atrasadas[0].dias, 5); assert.equal(t.hoje.length, 1); assert.equal(t.proximas.length, 1); assert.equal(t.cobrar, true); assert.equal(t.whatsapp, '5521900000001');
  assert.equal(P[1].whatsapp, ''); assert.equal(P[1].cobrar, true);
});
test('tarde: só quem tem atraso acima do limite (2 dias)', () => {
  const P = planoCobranca({ itens: I, membros: M, hoje: HOJE, turno: 'tarde' });
  assert.equal(P.find(p => p.membro === 'Tiago Técnico').cobrar, true);      // 5 dias
  assert.equal(P.find(p => p.membro === 'Gabi Gestora').cobrar, false);      // 1 dia
});
test('lista de pessoas na configuração restringe a cobrança', () => { assert.deepEqual(planoCobranca({ itens: I, membros: M, hoje: HOJE, cfg: { pessoas: ['Gabi Gestora'] } }).map(p => p.membro), ['Gabi Gestora']); });
test('mensagens: WhatsApp e e-mail trazem atrasadas e as de hoje; o resumo aponta quem está sem contato', () => {
  const P = planoCobranca({ itens: I, membros: M, hoje: HOJE }), w = mensagemWhats(P[0], { link: 'https://exemplo.test/' });
  assert.match(w, /^Bom dia, Tiago\. Seu To-do na Atlantyx hoje:/); assert.match(w, /ATRASADAS \(1\):\n• Publicar a versão do painel \(venceu 03\/12, 5 dias de atraso\)/); assert.match(w, /VENCEM HOJE \(1\):\n• Revisar a arquitetura \(08\/12\)/); assert.match(w, /Próximos 7 dias: 1 tarefa\./);
  const e = emailPessoa(P[0]); assert.match(e.assunto, /2 tarefas para hoje ou em atraso/); assert.match(e.html, /Atrasadas \(1\)/);
  const tarde = planoCobranca({ itens: I, membros: M, hoje: HOJE, turno: 'tarde' })[0]; assert.match(mensagemWhats(tarde, { turno: 'tarde' }), /segundo aviso do dia: 1 tarefa com mais de/);
  const r = resumoFundador(P, { hoje: HOJE, concluidasOntem: [I[3]] }); assert.match(r.assunto, /2 em atraso, 1 para hoje/); assert.match(r.html, /Gabi Gestora[\s\S]*SEM contato cadastrado/); assert.match(r.html, /Concluídas desde ontem \(1\)/);
  assert.equal(chaveLog(HOJE, 'manha', 'Tiago Técnico', 'whatsapp'), '2026-12-08|manha|Tiago Técnico|whatsapp');
});
